import { displayList, resolveAsset, sameInputs, spriteRaster, spriteRasterInputs, type Box, type Document } from "@paprika/core";
import { patchedDocument } from "../preview-node";
import { NO_PAINTED } from "../region";
import type { CanvasRuntime } from "../runtime";
import { measureBoxes } from "./measure";
import type { CanvasRendererStatus, DecodedImage, WasmLoader, WasmMode, WasmRenderer } from "./types";

export type WasmLayerOptions = {
  rt: CanvasRuntime;
  /** The renderer module's loader, read at the time of each boot; `null` when this build has none. */
  loader: () => WasmLoader | null | undefined;
  /** The status changed (loading, the backend, an error). Called only when it differs from the last one. */
  onStatus: (status: CanvasRendererStatus) => void;
  /** The renderer failed and the DOM paints again. Called once per failure, with the mode that failed. */
  onError: (message: string, mode: WasmMode) => void;
};

export type WasmLayer = {
  /**
   * The owner's choice: `null` for the DOM, `cpu` or `gpu` for WASM. Turning it on boots the renderer once and keeps it alive when it goes
   * off again; going from one backend to the other frees it and boots the other on the new `<canvas>` (a canvas keeps its first context type).
   */
  setRequested: (mode: WasmMode | null) => void;
  /** The `<canvas>` the layer draws on (a ref callback). It stays mounted after the first use so the device is not made again. */
  setCanvas: (canvas: HTMLCanvasElement | null) => void;
  /** The canvas is on screen (an effect); `stop` frees the renderer. Safe to run twice (StrictMode). */
  start: () => void;
  stop: () => void;
  status: () => CanvasRendererStatus;
  /** Measures the boxes and draws the scene now (what a frame does, without waiting for it). */
  refresh: () => void;
};

type WorldHook = HTMLElement & { __paprikaBoxes?: ReadonlyMap<string, Box>; __paprikaMeasureMs?: number; __paprikaMeasure?: () => Map<string, Box>; __paprikaMeasures?: number };

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const SPARE_IMAGES = 32;

/**
 * The WASM layer of ONE canvas: a renderer (vello on WebGPU, or on the CPU) that paints the nodes `displayList` hands it on a
 * `<canvas>` under the DOM, which keeps the rest (and an image until its picture is decoded), selection and hit testing. It lives outside React: the camera draws it
 * frame by frame (`view.onFrame`), a changed document or preview measures the boxes again once per animation frame, and
 * the only thing React sees is `painted`, the ids the nodes drop their paint for.
 *
 * Handing over is safe at both ends: the DOM stops painting a node only AFTER the layer drew it, and any error (the module, the
 * adapter, a lost device, a render that throws) frees the renderer and gives every node back to the DOM at once.
 */
export function createWasmLayer({ rt, loader, onStatus, onError }: WasmLayerOptions): WasmLayer {
  let requested: WasmMode | null = null;
  let live = false;
  let canvas: HTMLCanvasElement | null = null;
  let renderer: WasmRenderer | null = null;
  /** The mode the live renderer was made for. */
  let rendererMode: WasmMode | null = null;
  let booting = false;
  /** A failure holds the layer off until the owner asks again (turns WASM off and on). */
  let failed = false;
  /** `unavailable` was already said for this request. */
  let toldUnavailable = false;
  let epoch = 0;
  let creates = 0;
  let painted: ReadonlySet<string> = NO_PAINTED;
  let fontsReady = false;
  let decode: ((src: string) => Promise<DecodedImage>) | null = null;
  const pictures = new Map<string, number>();
  const decoding = new Set<string>();
  const undecodable = new Set<string>();
  const spriteInputs = new Map<string, readonly unknown[]>();
  let nextPicture = 1;
  let status: CanvasRendererStatus = { backend: loader() ? "idle" : "unavailable", detail: "" };
  let frame = 0;
  let attached: (() => void) | null = null;

  const world = () => rt.world() as WorldHook | null;
  const dpr = () => (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);

  const writeAttrs = () => {
    if (!canvas) return;
    canvas.dataset.backend = status.backend;
    canvas.dataset.detail = status.detail;
    canvas.dataset.creates = String(creates);
    canvas.dataset.requested = requested ?? "dom";
  };
  const setStatus = (next: CanvasRendererStatus) => {
    if (next.backend === status.backend && next.detail === status.detail) return;
    status = next;
    writeAttrs();
    onStatus(next);
  };
  const backendStatus = (r: WasmRenderer): CanvasRendererStatus => ({
    backend: r.backend === "webgpu" ? "webgpu" : r.backend === "native-gpu" ? "native-gpu" : "cpu",
    detail: r.adapterInfo + (r.fallbackReason ? ` · ${r.fallbackReason}` : ""),
  });

  /** The layer is (or is not) the one that paints: `data-wasm-active` on the world says it to whoever watches the handover. */
  const markActive = (on: boolean) => {
    const w = world();
    if (w) w.dataset.wasmActive = on ? "1" : "0";
  };

  const setPainted = (next: ReadonlySet<string>) => {
    markActive(true);
    if (sameIds(painted, next)) return;
    painted = next.size === 0 ? NO_PAINTED : next;
    rt.store.actions.setPainted(painted);
  };

  /** Gives every node back to the DOM. */
  const handBack = () => {
    markActive(false);
    painted = NO_PAINTED;
    rt.store.actions.setPainted(NO_PAINTED);
  };

  /** How far the viewport's top-left corner lies past the device pixel the canvas starts on, in device pixels (0 ≤ x, y < 1). */
  let offset = { x: 0, y: 0 };
  let placed = "";
  let sizedDpr = 0;

  /**
   * The canvas covers the viewport with whole device pixels: it starts on the device pixel under the viewport's top-left corner
   * and ends on the one past its bottom-right corner, one canvas pixel per device pixel. A viewport at a fractional position or
   * size (a panel of 284.5 px) would otherwise stretch the canvas over it, and the compositor resamples it: a software canvas
   * blends the edge pixels and an accelerated one snaps them, so the first column and the last row came out differently on each
   * backend, and neither matched the DOM. The scene is drawn `offset` device pixels further, so it stays where the DOM puts it.
   * Returns whether the pixel size changed (a resize clears a canvas: draw again at once).
   */
  const sizeCanvas = (): boolean => {
    const vp = rt.viewport();
    if (!canvas || !vp) return false;
    const rect = vp.getBoundingClientRect();
    const k = dpr();
    const grid = (v: number) => Math.round(v * 1024) / 1024;
    const left = grid(rect.left * k);
    const top = grid(rect.top * k);
    const x0 = Math.floor(left);
    const y0 = Math.floor(top);
    const width = Math.max(1, Math.ceil(grid((rect.left + rect.width) * k)) - x0);
    const height = Math.max(1, Math.ceil(grid((rect.top + rect.height) * k)) - y0);
    offset = { x: left - x0, y: top - y0 };
    sizedDpr = k;
    if (renderer?.setTargetSize) {
      return renderer.setTargetSize(width, height, { left: -offset.x / k, top: -offset.y / k, width: width / k, height: height / k });
    }
    const place = `${offset.x},${offset.y},${width},${height},${k}`;
    if (place !== placed) {
      placed = place;
      const s = canvas.style;
      s.left = `${-offset.x / k}px`;
      s.top = `${-offset.y / k}px`;
      s.right = "auto";
      s.bottom = "auto";
      s.width = `${width / k}px`;
      s.height = `${height / k}px`;
    }
    if (width === canvas.width && height === canvas.height) return false;
    canvas.width = width;
    canvas.height = height;
    renderer?.resize(width, height);
    return true;
  };

  const release = () => {
    renderer?.free();
    renderer = null;
    rendererMode = null;
    placed = "";
    sizedDpr = 0;
    pictures.clear();
    decoding.clear();
    undecodable.clear();
    spriteInputs.clear();
  };

  const syncSprite = (doc: Document, src: string) => {
    const r = renderer;
    const at = src.lastIndexOf("@");
    const id = src.slice("sprite:".length, at);
    if (!r) return;
    const inputs = spriteRasterInputs(doc, id);
    const prev = spriteInputs.get(src);
    if (prev && pictures.has(src) && sameInputs(prev, inputs)) return;
    let raster: ReturnType<typeof spriteRaster>;
    try {
      raster = spriteRaster(doc, id, Number(src.slice(at + 1)));
    } catch {
      return;
    }
    const old = pictures.get(src);
    if (old) r.removeImage(old);
    const picture = nextPicture++;
    r.addImage(picture, raster.width, raster.height, raster.data);
    pictures.set(src, picture);
    spriteInputs.set(src, inputs);
  };

  const want = (src: string) => {
    const r = renderer;
    if (!r || !decode || src.startsWith("sprite:") || pictures.has(src) || decoding.has(src) || undecodable.has(src)) return;
    decoding.add(src);
    decode(src).then(
      (img) => {
        if (renderer !== r || !decoding.delete(src)) return;
        try {
          const id = nextPicture++;
          r.addImage(id, img.width, img.height, img.data);
          pictures.set(src, id);
        } catch {
          undecodable.add(src);
        }
        schedule();
      },
      () => {
        if (renderer !== r || !decoding.delete(src)) return;
        undecodable.add(src);
        schedule();
      },
    );
  };

  const prune = (shown: ReadonlySet<string>) => {
    let spare = pictures.size - shown.size;
    for (const [src, id] of pictures) {
      if (spare <= SPARE_IMAGES) break;
      if (shown.has(src)) continue;
      renderer?.removeImage(id);
      pictures.delete(src);
      spriteInputs.delete(src);
      spare -= 1;
    }
  };

  const waitingImages = (doc: Document, srcs: readonly string[]): Set<string> => {
    for (const src of srcs) if (src.startsWith("sprite:")) syncSprite(doc, src);
    const waiting = new Set(srcs.filter((src) => !pictures.has(src)));
    const ids = new Set<string>();
    if (waiting.size === 0) return ids;
    const waitingSprites = new Set<string>();
    for (const src of waiting) {
      if (src.startsWith("sprite:")) {
        const at = src.lastIndexOf("@");
        if (at > "sprite:".length) waitingSprites.add(src.slice("sprite:".length, at));
      } else {
        want(src);
      }
    }
    for (const id in doc.nodes) {
      const n = doc.nodes[id]!;
      if (n.type === "image" && waiting.has(resolveAsset(doc, n.src))) ids.add(id);
      else if (n.type === "sprite" && waitingSprites.has(id)) ids.add(id);
    }
    return ids;
  };

  const fail = (message: string) => {
    if (failed) return;
    const mode = requested;
    failed = true;
    epoch += 1;
    booting = false;
    detach();
    release();
    handBack();
    setStatus({ backend: "error", detail: message });
    if (mode) onError(message, mode);
  };

  const draw = (): boolean => {
    const r = renderer;
    if (!r) return false;
    const v = rt.view.get();
    const k = dpr();
    if (k !== sizedDpr) sizeCanvas();
    try {
      r.render(v.x * k + offset.x, v.y * k + offset.y, v.zoom * k);
      if (r.backend === "webgpu" || r.backend === "native-gpu") {
        // The device or native GPU IPC may fail after the call returned; the layer finds out here and gives the nodes back.
        void r.finish().then(
          () => {
            if (renderer === r && r.deviceError) fail(r.deviceError);
          },
          (e: unknown) => {
            if (renderer === r) fail(messageOf(e));
          },
        );
      }
      return true;
    } catch (e) {
      fail(messageOf(e));
      return false;
    }
  };

  /** The document as the gestures show it: a node being moved, resized, turned or edited is drawn where the pointer put it. */
  const shownDocument = () => {
    const doc = rt.index.doc();
    const preview = rt.store.state.preview;
    const linked: (string | (typeof preview)[string])[] = [];
    for (const id in preview) linked.push(id, preview[id]!);
    return linked.length === 0 ? doc : patchedDocument(doc, linked);
  };

  const refresh = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const el = world();
    if (!live || !requested || failed || !renderer || !canvas || !el) return;
    sizeCanvas();
    const t0 = performance.now();
    const boxes = measureBoxes(el, rt.view.get().zoom);
    el.__paprikaBoxes = boxes;
    el.__paprikaMeasureMs = performance.now() - t0;
    el.__paprikaMeasures = (el.__paprikaMeasures ?? 0) + 1;
    el.__paprikaMeasure = () => measureBoxes(el, rt.view.get().zoom);
    let list: ReturnType<typeof displayList>;
    try {
      const editing = rt.store.state.editingId;
      const pixelSpriteId = rt.store.state.pixel?.spriteId ?? null;
      const doc = shownDocument();
      const pageId = rt.pageId() ?? undefined;
      const hidden = new Set<string>();
      if (editing) hidden.add(editing);
      if (pixelSpriteId) hidden.add(pixelSpriteId);
      const blur = renderer.backend !== "webgpu";
      const deviceScale = dpr();
      list = displayList(doc, boxes, pageId, { text: fontsReady, hidden, blur, deviceScale, geometricText: true });
      const waiting = waitingImages(doc, list.images);
      if (waiting.size > 0) {
        for (const id of waiting) hidden.add(id);
        list = displayList(doc, boxes, pageId, { text: fontsReady, hidden, blur, deviceScale, geometricText: true });
      }
      renderer.setScene(list.data, list.paths, list.texts, list.gradients, Uint32Array.from(list.images, (src) => pictures.get(src) ?? 0));
      prune(new Set(list.images));
    } catch (e) {
      fail(messageOf(e));
      return;
    }
    // Only after the scene is on the canvas do the nodes stop painting it.
    if (!draw()) return;
    setPainted(list.painted);
    if (status.backend === "loading" || status.backend === "error") setStatus(backendStatus(renderer));
  };

  const schedule = () => {
    if (frame || !live || !requested || failed || !renderer) return;
    frame = requestAnimationFrame(refresh);
  };

  /** What keeps the scene current while WASM is on: the camera, the document, a gesture's preview, the viewport's size, the fonts. */
  const attach = () => {
    if (attached) return;
    const offs: (() => void)[] = [];
    offs.push(rt.view.onFrame(() => void draw()));
    offs.push(rt.index.subscribeDoc(schedule));
    let preview = rt.store.state.preview;
    let editing = rt.store.state.editingId;
    let pixelSpriteId = rt.store.state.pixel?.spriteId ?? null;
    const sub = rt.store.subscribe(() => {
      const nextPixelSpriteId = rt.store.state.pixel?.spriteId ?? null;
      if (rt.store.state.preview === preview && rt.store.state.editingId === editing && nextPixelSpriteId === pixelSpriteId) return;
      preview = rt.store.state.preview;
      editing = rt.store.state.editingId;
      pixelSpriteId = nextPixelSpriteId;
      schedule();
    });
    offs.push(() => sub.unsubscribe());
    const vp = rt.viewport();
    if (vp && typeof ResizeObserver !== "undefined") {
      // Drawn inside the callback, never in the next frame: a resized canvas is blank until it is drawn, and a frame would show it.
      const observer = new ResizeObserver(() => {
        if (sizeCanvas()) draw();
      });
      observer.observe(vp);
      offs.push(() => observer.disconnect());
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      // Moving the window across displays or changing OS scale changes `devicePixelRatio` without firing a viewport ResizeObserver.
      let mql: MediaQueryList | null = null;
      let listener: (() => void) | null = null;
      const watchDpr = () => {
        const current = dpr();
        const next = window.matchMedia(`(resolution: ${current}dppx)`);
        const onChange = () => {
          mql?.removeEventListener("change", onChange);
          mql = null;
          listener = null;
          if (sizeCanvas()) draw();
          schedule();
          watchDpr();
        };
        next.addEventListener("change", onChange, { once: true });
        mql = next;
        listener = onChange;
      };
      watchDpr();
      offs.push(() => {
        if (mql && listener) mql.removeEventListener("change", listener);
        mql = null;
        listener = null;
      });
    }
    if (typeof document !== "undefined" && document.fonts?.addEventListener) {
      document.fonts.addEventListener("loadingdone", schedule);
      offs.push(() => document.fonts.removeEventListener("loadingdone", schedule));
    }
    attached = () => offs.forEach((off) => off());
  };

  function detach() {
    attached?.();
    attached = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  const activate = () => {
    attach();
    refresh();
  };

  const boot = () => {
    if (!live || !requested || failed || booting || renderer || !canvas) return;
    // The canvas is of the other backend (the owner swapped modes and React has not mounted the new one yet): `setCanvas` boots again.
    if (canvas.dataset.mode !== requested) return;
    const mode = requested;
    const load = loader();
    if (!load) {
      // Said once per request, even if it was already the status: the owner must take the choice back.
      if (toldUnavailable) return;
      toldUnavailable = true;
      status = { backend: "unavailable", detail: "" };
      writeAttrs();
      onStatus(status);
      return;
    }
    const target = canvas;
    const mine = ++epoch;
    booting = true;
    setStatus({ backend: "loading", detail: "" });
    sizeCanvas();
    load()
      .then((mod) => Promise.all([mod.createRenderer(target, mode), mod.fonts ? mod.fonts().catch(() => null) : null, mod.decodeImage ?? null]))
      .then(([r, faces, decoder]) => {
        if (mine !== epoch || canvas !== target) {
          r.free();
          return;
        }
        booting = false;
        if (mode === "gpu" && r.backend !== "webgpu") {
          r.free();
          fail(r.fallbackReason || "WebGPU is not available");
          return;
        }
        if (mode === "native-gpu" && r.backend !== "native-gpu") {
          r.free();
          fail(r.fallbackReason || "Native GPU is not available");
          return;
        }
        rendererMode = mode;
        decode = decoder;
        fontsReady = false;
        if (faces) {
          try {
            for (const [weight, bytes] of faces) r.addFont(weight, bytes);
            fontsReady = true;
          } catch {
            fontsReady = false;
          }
        }
        r.setBackground(0, 0, 0, 0);
        renderer = r;
        creates += 1;
        writeAttrs();
        setStatus(backendStatus(r));
        if (requested) activate();
      })
      .catch((e: unknown) => {
        if (mine !== epoch) return;
        booting = false;
        fail(messageOf(e));
      });
  };

  return {
    setRequested: (mode) => {
      if (mode === requested) return;
      requested = mode;
      if (canvas) canvas.dataset.requested = mode ?? "dom";
      if (mode) {
        failed = false;
        toldUnavailable = false;
        if (renderer && rendererMode !== mode) {
          // The other backend: the DOM paints while it boots, and the nodes are handed over again after its first frame.
          epoch += 1;
          booting = false;
          detach();
          release();
          handBack();
        }
        if (renderer) activate();
        else boot();
        return;
      }
      // Off: the nodes paint again, the renderer (and its device) and the canvas stay for the next time.
      detach();
      handBack();
    },
    setCanvas: (next) => {
      if (next === canvas) return;
      canvas = next;
      writeAttrs();
      if (next) boot();
    },
    start: () => {
      live = true;
      if (requested) {
        if (renderer) activate();
        else boot();
      }
    },
    stop: () => {
      live = false;
      epoch += 1;
      booting = false;
      detach();
      release();
      handBack();
    },
    status: () => status,
    refresh,
  };
}
