import { canvasBounds, nodeShadows, pageRoots, type Document, type Node } from "@paprika/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCamera } from "./camera";
import { runDoubleClick } from "./gestures/double-click";
import { startGesture } from "./gestures/run";
import { gestures } from "./gestures";
import { coveredBox, gridStyle, unionBox } from "./geometry";
import { useCanvasInput } from "./input";
import { useLayerMenu } from "./layer-menu";
import { RenderStoreContext, RootViews } from "./node-view";
import { overlays } from "./overlays";
import { createPreviewController } from "./preview";
import { CanvasProvider, initialCanvasState, useCanvasStore } from "./region";
import { createRenderStore } from "./render-index";
import { CanvasRuntimeContext, createRuntime, type CanvasRuntime } from "./runtime";
import type { Box, CanvasFocusRequest, CanvasInput, CanvasInputRequest, CanvasProps, Gesture, PreviewPatch } from "./types";
import { createViewStore } from "./view-store";
import { createWasmLayer, WasmCanvas } from "./wasm";
import { cn } from "@/lib/utils";

const keyOf = (input: CanvasInput) => `${input.doc?.id ?? ""}/${input.pageId ?? ""}`;
const CURSOR_EMIT_MS = 50;

/** True on WebKit engines (WebKitGTK desktop app, Safari, WKWebView), false on Blink/Gecko/jsdom. */
export function isWebKitEngine(ua: string = typeof navigator !== "undefined" ? navigator.userAgent : ""): boolean {
  return /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS|Android|jsdom/i.test(ua);
}

function hasFilterKeys(fx: object | undefined): boolean {
  if (!fx) return false;
  for (const key in fx) {
    if ((fx as Record<string, unknown>)[key] !== undefined) return true;
  }
  return false;
}

/** Whether the visible page holds at least one DOM-painted node with a CSS `filter` or `backdrop-filter`. */
export function hasDomRasterEffect(doc: Document | null, pageId: string | null, painted: ReadonlySet<string>): boolean {
  if (!doc) return false;
  let roots: readonly string[];
  try {
    roots = pageRoots(doc, pageId ?? undefined);
  } catch {
    return false;
  }
  const seen = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n: Node | undefined = doc.nodes[id];
    if (!n || n.type === "page" || !n.visible) continue;
    if (!painted.has(id)) {
      if ("backdropFilter" in n && hasFilterKeys(n.backdropFilter)) return true;
      if ("filter" in n && hasFilterKeys(n.filter)) return true;
      if ((n.type === "path" || n.type === "shape") && nodeShadows(doc, n).some((s) => !s.inner)) return true;
    }
    if ("children" in n) {
      for (const child of n.children) stack.push(child);
    }
  }
  return false;
}

/**
 * The canvas: the page in view drawn by the DOM, a camera, the gestures and the overlays. It takes its input from a feed it
 * subscribes to itself and writes into stores that each node, outline and label reads by slice, so what changes (a delta, a
 * click, a hover, a zoom) renders only what shows it. The camera is written straight to the elements (`view-store.ts`).
 */
export function Canvas(props: CanvasProps) {
  const { feed } = props;
  return (
    <CanvasProvider
      initial={() => {
        const input = feed.get();
        return initialCanvasState({ selection: input.selection, hoveredId: input.hoveredId, tool: input.tool, renderer: input.renderer, pixel: input.pixel ?? null });
      }}
    >
      <CanvasBody {...props} />
    </CanvasProvider>
  );
}

function CanvasBody(props: CanvasProps) {
  const { feed, className } = props;
  const { t } = useTranslation();
  const store = useCanvasStore();
  const viewportRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const textRef = useRef(t);
  textRef.current = t;
  const pageRef = useRef(feed.get().pageId);
  /** The zoom the owner holds (what it gave us last, or what we told it last). */
  const ownerZoom = useRef(feed.get().zoom);
  const samplingRef = useRef(feed.get().sampling === true);
  const pickingRef = useRef(feed.get().picking === true);
  const snapRef = useRef(feed.get().snap !== false);
  const ratioLockedRef = useRef(feed.get().ratioLocked === true);
  const capturing = !!props.capture;
  const initialView = useRef(!capturing ? (props.initialView ?? null) : null);

  const [rt] = useState<CanvasRuntime>(() => {
    const input = feed.get();
    const index = createRenderStore(input.doc, input.pageId);
    const preview = createPreviewController(store.actions, () => ({ state: store.state, doc: index.doc() }));
    const runtime = createRuntime({
      view: createViewStore(initialView.current ?? undefined),
      index,
      store,
      preview,
      viewport: () => viewportRef.current,
      world: () => viewportRef.current?.querySelector<HTMLElement>("[data-canvas-world]") ?? null,
      pageId: () => pageRef.current,
      collab: () => latest.current.collab,
      sampling: () => samplingRef.current,
      picking: () => pickingRef.current,
      snap: () => snapRef.current,
      ratioLocked: () => ratioLockedRef.current,
      callbacks: () => {
        const p = latest.current;
        return { select: p.onSelect, hover: p.onHover, apply: p.onApply, toolDone: p.onToolDone, error: p.onError, defaults: p.defaults, pinPoint: p.onPinPoint, pinSelect: p.onPinSelect, sample: p.onSample, cameraGesture: p.onCameraGesture, pick: p.onPick, editSprite: p.onEditSprite, pixelSample: p.onPixelSample, pixelSelectionChange: p.onPixelSelectionChange, pixelLocked: p.onPixelLocked, pixelLinked: p.onPixelLinked, startPresent: p.onStartPresent, inspectBuildCode: p.onInspectBuildCode, text: (path, options) => (textRef.current as unknown as (key: string, options?: object) => string)(`frontends.canvas.${path}`, options) };
      },
    });
    return runtime;
  });

  // The WASM layer: made once, driven by the feed's `renderer`; it reports to the owner through the latest callbacks.
  const [wasm] = useState(() =>
    createWasmLayer({
      rt,
      loader: () => latest.current.wasm,
      onStatus: (status) => latest.current.onRendererStatus?.(status),
      onError: (message, mode) => latest.current.onRendererError?.(message, mode),
    }),
  );

  const camera = useCamera(
    rt,
    viewportRef,
    useCallback((zoom: number) => {
      // Only a zoom the owner does not have yet: a pan, or a fit that lands on the zoom it already holds, says nothing.
      if (Math.abs(zoom - ownerZoom.current) < 1e-9) return;
      ownerZoom.current = zoom;
      latest.current.onZoomChange?.(zoom);
    }, []),
    {
      initialMoved: initialView.current !== null,
      onSettledView: useCallback((view) => latest.current.onViewChange?.(view), []),
    },
  );

  // Taking the camera somewhere: a box in world units, or nodes whose boxes are read once they are painted (after a page change they are not there yet, so it tries for a few frames).
  // Nodes on a page the tab is still loading arrive with a later document: the request waits for it (`retryFocus`) until it lands, another one replaces it or the page changes.
  const focusFrame = useRef(0);
  const pendingFocus = useRef<{ nodes: readonly string[]; pageId: string | null } | null>(null);
  const cancelFocus = useCallback(() => {
    if (focusFrame.current) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = 0;
  }, []);
  const tryNodes = useCallback(
    (ids: readonly string[]) => {
      cancelFocus();
      let attempts = 0;
      const attempt = () => {
        focusFrame.current = 0;
        const boxes: Box[] = [];
        for (const id of ids) {
          const box = rt.measure(id);
          if (box) boxes.push(coveredBox(box));
        }
        const all = unionBox(boxes);
        if (all) {
          pendingFocus.current = null;
          camera.focus(all);
        } else if (++attempts < 40) focusFrame.current = requestAnimationFrame(attempt);
      };
      focusFrame.current = requestAnimationFrame(attempt);
    },
    [camera, rt, cancelFocus],
  );
  const startFocus = useCallback(
    (request: CanvasFocusRequest, pageId: string | null) => {
      cancelFocus();
      pendingFocus.current = null;
      if (request.box) {
        camera.focus(request.box);
        return;
      }
      const ids = request.nodes ?? [];
      if (ids.length === 0) return;
      pendingFocus.current = { nodes: ids, pageId };
      tryNodes(ids);
    },
    [camera, cancelFocus, tryNodes],
  );
  const retryFocus = useCallback(
    (pageId: string | null) => {
      const pending = pendingFocus.current;
      if (!pending) return;
      if (pending.pageId !== pageId) {
        pendingFocus.current = null;
        return;
      }
      if (!focusFrame.current) tryNodes(pending.nodes);
    },
    [tryNodes],
  );

  // The feed: what changed goes to the store that shows it. The first fit waits for the viewport to have a size (a resize observer fits again until the camera is moved).
  useLayoutEffect(() => {
    let last = feed.get();
    let key = keyOf(last);
    let fitSeen = last.fitRequest;
    let zoomSeen = last.zoom;
    let focusSeen = last.focusRequest ?? null;
    let animSeen = last.animationPreview ?? null;
    let animIds: string[] = [];
    wasm.setRequested(last.renderer === "dom" ? null : last.renderer);
    const viewport = viewportRef.current;
    if (viewport) viewport.dataset.tool = last.tool;
    if (viewport && last.pixel) viewport.dataset.pixel = last.pixel.tool;
    if (viewport && last.library) viewport.dataset.library = "";
    const arm = (on: boolean) => {
      samplingRef.current = on;
      if (!viewport) return;
      if (on) viewport.dataset.sampling = "";
      else delete viewport.dataset.sampling;
    };
    arm(samplingRef.current);
    const armPick = (on: boolean) => {
      pickingRef.current = on;
      if (!viewport) return;
      if (on) viewport.dataset.picking = "";
      else delete viewport.dataset.picking;
    };
    armPick(pickingRef.current);
    if (!latest.current.capture && initialView.current === null) camera.fit();
    const sync = () => {
      const next = feed.get();
      if (next === last) return;
      const before = last;
      last = next;
      pageRef.current = next.pageId;
      if (next.doc && (next.doc !== before.doc || next.pageId !== before.pageId)) {
        rt.index.setDoc(next.doc, next.pageId);
        rt.preview.reconcile(next.doc);
        // An editor is open on a node that was in the document and is now gone (another client deleted it) or that is no longer in
        // view (another page or document): the edit ends, or `editingId` would point at nothing and hide the handles of every
        // selection. A freshly created node whose `ack` arrived before its `delta` flushed is not yet in `before.doc` and stays open.
        const editing = store.state.editingId;
        if (editing && ((Boolean(before.doc?.nodes[editing]) && !next.doc.nodes[editing]) || next.pageId !== before.pageId || next.doc.id !== before.doc?.id)) store.actions.setEditing(null);
      }
      const nextKey = keyOf(next);
      if (nextKey !== key) {
        key = nextKey;
        if (!latest.current.capture && initialView.current === null) camera.fit();
      }
      if ((next.sampling === true) !== samplingRef.current) arm(next.sampling === true);
      if (viewport && next.library !== before.library) {
        if (next.library) viewport.dataset.library = "";
        else delete viewport.dataset.library;
      }
      if ((next.picking === true) !== pickingRef.current) armPick(next.picking === true);
      snapRef.current = next.snap !== false;
      ratioLockedRef.current = next.ratioLocked === true;
      if (next.renderer !== before.renderer) {
        store.actions.setRenderer(next.renderer);
        wasm.setRequested(next.renderer === "dom" ? null : next.renderer);
      }
      store.actions.setSelection(next.selection);
      store.actions.setHovered(next.hoveredId);
      store.actions.setPixel(next.pixel ?? null);
      store.actions.setShowFlows(next.showFlows ?? true);
      const nextAnim = next.animationPreview ?? null;
      if (nextAnim !== animSeen) {
        animSeen = nextAnim;
        if (!nextAnim) {
          if (animIds.length > 0) {
            rt.preview.clear(animIds);
            animIds = [];
          }
        } else {
          const nextIds = Object.keys(nextAnim);
          const patches: Record<string, PreviewPatch | null> = {};
          for (const oldId of animIds) {
            if (!(oldId in nextAnim)) patches[oldId] = null;
          }
          for (const id of nextIds) patches[id] = nextAnim[id]!;
          rt.preview.set(patches);
          animIds = nextIds;
        }
      }
      if (viewport) {
        if (next.pixel) viewport.dataset.pixel = next.pixel.tool;
        else delete viewport.dataset.pixel;
      }
      if (next.tool !== before.tool) {
        store.actions.setTool(next.tool);
        if (viewport) viewport.dataset.tool = next.tool;
      }
      const asked = next.focusRequest ?? null;
      if (asked !== focusSeen) {
        focusSeen = asked;
        if (asked) startFocus(asked, next.pageId);
      } else if (next.doc !== before.doc || next.pageId !== before.pageId) retryFocus(next.pageId);
      if (next.fitRequest !== fitSeen) {
        fitSeen = next.fitRequest;
        if (!latest.current.capture && initialView.current === null) camera.fit();
      }
      if (next.zoom !== zoomSeen) {
        zoomSeen = next.zoom;
        ownerZoom.current = next.zoom;
        if (!latest.current.capture && Math.abs(next.zoom - rt.view.getTarget().zoom) > 1e-6) camera.setZoom(next.zoom);
      }
    };
    sync();
    const off = feed.subscribe(sync);
    return () => {
      off();
      cancelFocus();
    };
  }, [feed, rt, store, camera, wasm, startFocus, retryFocus, cancelFocus]);

  // The count of node renders, readable from the page (`?perf=1` measures, the tests count): the world element answers for it.
  useLayoutEffect(() => {
    const world = viewportRef.current?.querySelector<HTMLElement>("[data-canvas-world]");
    if (!world) return;
    Object.defineProperty(world, "__paprikaNodeRenders", { get: rt.index.renders, configurable: true });
    // Every write to the canvas store wakes each node that reads it (a selector each): a value that only an overlay reads must not make one.
    let writes = 0;
    const off = rt.store.subscribe(() => void (writes += 1));
    Object.defineProperty(world, "__paprikaStateWrites", { get: () => writes, configurable: true });
    return () => off.unsubscribe();
  }, [rt]);

  const stopGesture = useRef<(() => void) | null>(null);
  useEffect(() => {
    rt.preview.attach();
    wasm.start();
    return () => {
      wasm.stop();
      stopGesture.current?.();
      rt.preview.dispose();
      rt.view.dispose();
    };
  }, [rt, wasm]);

  // On WebKit (WebKitGTK desktop app / Safari), any DOM-painted `filter` or `backdrop-filter` inside `[data-canvas-world]`
  // rasterizes at 1x under `transform: scale(zoom)`. Enable settled CSS `zoom` only when such an effect is actually DOM-painted.
  useEffect(() => {
    if (capturing || !isWebKitEngine()) {
      rt.view.setRasterZoom(false);
      return;
    }
    const sync = () => rt.view.setRasterZoom(hasDomRasterEffect(rt.index.doc(), rt.pageId(), rt.store.state.painted));
    sync();
    const offDoc = rt.index.subscribeDoc(sync);
    let lastPainted = rt.store.state.painted;
    const sub = rt.store.subscribe(() => {
      const next = rt.store.state.painted;
      if (next === lastPainted) return;
      lastPainted = next;
      sync();
    });
    return () => {
      offDoc();
      sub.unsubscribe();
      rt.view.setRasterZoom(false);
    };
  }, [rt, capturing]);

  const layerMenu = useLayerMenu(rt, latest);

  // `?capture=<id>`: what the server's screenshot reads. Zoom 1 with the node's corner at the origin of the screen, and its box on the viewport.
  useLayoutEffect(() => {
    const id = props.capture;
    const viewport = viewportRef.current;
    if (!id || !viewport) return;
    const place = () => {
      const doc = rt.doc();
      const node = doc.nodes[id];
      if (!node) return;
      let box: Box | null = null;
      if (node.type === "page") {
        try {
          box = canvasBounds(doc, node.id);
        } catch {
          box = null;
        }
      } else {
        const measured = rt.measure(id);
        box = measured ? coveredBox(measured) : null;
      }
      if (!box) return;
      const v = rt.view.get();
      if (!(v.zoom === 1 && v.x === -box.x && v.y === -box.y)) rt.view.set({ zoom: 1, x: -box.x, y: -box.y }, true);
      viewport.dataset.captureBox = `${box.x},${box.y},${box.width},${box.height}`;
    };
    place();
    const off = rt.index.subscribeDoc(place);
    return () => {
      off();
      delete viewport.dataset.captureBox;
    };
  }, [props.capture, rt]);

  const onInput = useCallback((request: CanvasInputRequest) => latest.current.onInput?.(request), []);
  useCanvasInput(rt, viewportRef, onInput);

  const hovered = useRef<string | null>(null);
  const cursorSentAt = useRef(0);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cursorPending = useRef<{ clientX: number; clientY: number } | null>(null);
  const cursorLast = useRef<{ x: number; y: number } | null>(null);
  const cursorActive = useRef(false);

  const flushCursor = useCallback(() => {
    if (cursorTimer.current !== undefined) {
      clearTimeout(cursorTimer.current);
      cursorTimer.current = undefined;
    }
    const pending = cursorPending.current;
    cursorPending.current = null;
    const cb = latest.current.onCursorMove;
    if (!pending || !cb) return;
    const world = rt.toWorld(pending.clientX, pending.clientY);
    const x = Math.round(world.x * 10) / 10;
    const y = Math.round(world.y * 10) / 10;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    cursorSentAt.current = performance.now();
    if (cursorActive.current && cursorLast.current && cursorLast.current.x === x && cursorLast.current.y === y) return;
    cursorLast.current = { x, y };
    cursorActive.current = true;
    cb({ x, y });
  }, [rt]);

  const clearCursor = useCallback(() => {
    if (cursorTimer.current !== undefined) {
      clearTimeout(cursorTimer.current);
      cursorTimer.current = undefined;
    }
    cursorPending.current = null;
    cursorLast.current = null;
    if (!cursorActive.current) return;
    cursorActive.current = false;
    latest.current.onCursorMove?.(null);
  }, []);

  useEffect(() => () => clearCursor(), [clearCursor]);

  const grid = gridStyle(rt.view.get());

  return (
    <RenderStoreContext value={rt.index}>
      <CanvasRuntimeContext value={rt}>
        <div
          ref={viewportRef}
          tabIndex={-1}
          role="presentation"
          data-testid="viewport"
          data-viewport=""
          className={cn(
            "absolute inset-0 overflow-hidden bg-canvas contain-layout contain-paint outline-none touch-none",
            "data-[tool=frame]:cursor-crosshair data-[tool=rect]:cursor-crosshair data-[tool=ellipse]:cursor-crosshair data-[tool=text]:cursor-crosshair data-[tool=pen]:cursor-crosshair",
            "data-[sampling]:cursor-crosshair data-[sampling]:**:cursor-crosshair! data-[picking]:cursor-crosshair data-[picking]:**:cursor-crosshair! data-[tool=pin]:cursor-crosshair data-[file-over]:outline-2 data-[file-over]:outline-solid data-[file-over]:-outline-offset-2 data-[file-over]:outline-select-brand",
            "data-[pixel]:cursor-crosshair data-[pixel]:**:cursor-crosshair!",
            "data-[capture]:fixed data-[capture]:z-[100000] data-[capture]:bg-transparent",
            "data-[pan=ready]:**:cursor-grab! data-[pan=ready]:cursor-grab data-[pan=panning]:**:cursor-grabbing! data-[pan=panning]:cursor-grabbing",
            className,
          )}
          data-capture={capturing ? "" : undefined}
          style={
            capturing
              ? undefined
              : {
                  backgroundImage: "linear-gradient(to right, var(--color-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--color-grid) 1px, transparent 1px)",
                  backgroundSize: grid.size,
                  backgroundPosition: grid.position,
                }
          }
          onMouseDown={(event) => {
            // The middle button would start the browser's autoscroll. A press anywhere but in a text field or an editor would also
            // start the browser's text selection over the overlays (a double click selects a word, a drag selects a range), and
            // a pointer that then drags a handle inside that selection is cancelled by the browser's own drag of it. The focus
            // goes to the viewport by hand (`onPointerDown`); the fields and editors keep their own selection.
            const text = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]") !== null;
            if (event.button === 1 || (event.button === 0 && !text)) event.preventDefault();
          }}
          onPointerDown={(event) => {
            viewportRef.current?.focus({ preventScroll: true });
            stopGesture.current?.();
            stopGesture.current = startGesture(rt, gestures as readonly Gesture[], event.nativeEvent);
          }}
          onPointerMove={(event) => {
            if (latest.current.onCursorMove) {
              cursorPending.current = { clientX: event.clientX, clientY: event.clientY };
              const wait = CURSOR_EMIT_MS - (performance.now() - cursorSentAt.current);
              if (wait <= 0) flushCursor();
              else if (cursorTimer.current === undefined) cursorTimer.current = setTimeout(flushCursor, wait);
            }
            // A button down means a gesture is running (or the press went to something else): hover waits for the release.
            if (event.buttons !== 0) return;
            const id = rt.nodeAt(event.target);
            if (id === hovered.current) return;
            hovered.current = id;
            rt.hover(id);
          }}
          onDoubleClick={(event) => void runDoubleClick(rt, event.nativeEvent)}
          onContextMenu={layerMenu.onContextMenu}
          onPointerLeave={() => {
            clearCursor();
            if (hovered.current === null) return;
            hovered.current = null;
            rt.hover(null);
          }}
        >
          {/* The WASM layer, under the world: what it paints sits below the DOM's text, images and selection. */}
          <WasmCanvas layer={wasm} />
          {/* The page, painted by the DOM. `scheme-light`: a document is drawn the same in a dark app. */}
          <div data-canvas-world="" data-testid="canvas-world" className="absolute top-0 left-0 origin-top-left scheme-light [line-height:normal] [text-rendering:geometricPrecision] [&_[data-paprika-id]]:select-none">
            <RootViews />
          </div>
          <div
            data-canvas-overlays=""
            data-testid="canvas-overlays"
            data-webkit={isWebKitEngine() ? "" : undefined}
            className={cn("pointer-events-none absolute top-0 left-0 origin-top-left", capturing && "hidden")}
            style={{ transform: "translate(var(--view-x, 0px), var(--view-y, 0px)) scale(var(--view-zoom, 1))" }}
          >
            {overlays.map(({ id, Component }) => (
              <Component key={id} />
            ))}
          </div>
        </div>
        {layerMenu.element}
      </CanvasRuntimeContext>
    </RenderStoreContext>
  );
}
