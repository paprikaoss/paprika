import type { CanvasPlacement, WasmRenderer } from "./types";

export interface DesktopGpuInfo {
  enabled: boolean;
  supported: boolean;
  adapterName: string;
  backend: string;
  deviceType: string;
  driver: string;
  reason: string;
}

export interface DesktopGpuTimings {
  sceneUs: number;
  sceneCacheHit: boolean;
  appendUs: number;
  submitUs: number;
  readbackUs: number;
  width: number;
  height: number;
}

/**
 * Injected native GPU bridge (provided by the editor shell on Linux Tauri desktop).
 * Keeping this as a pure interface inside `frontends/canvas` preserves the Rule 8 boundary.
 */
export interface DesktopGpuTransport {
  info(): Promise<DesktopGpuInfo>;
  setScene(packet: Uint8Array): Promise<boolean>;
  renderView(packet: Uint8Array): Promise<ArrayBuffer>;
  addImage(packet: Uint8Array): Promise<void>;
  removeImage(id: number): Promise<void>;
  addFont(packet: Uint8Array): Promise<void>;
  timings?(): Promise<DesktopGpuTimings>;
  reset?(): Promise<void>;
}

export interface NativeGpuStats {
  blitter: "webgl2" | "2d";
  frames: number;
  lastIpcMs: number;
  lastUploadMs: number;
  lastTotalMs: number;
  lastSceneUploadMs: number;
}

/**
 * Encodes `setScene` into the little-endian binary packet read by `crates/render/src/native_gpu.rs`:
 * `[u32 data_len][f32 * data_len][u32 paths_len][utf8][u32 texts_len][utf8][u32 gradients_len][utf8][u32 images_len][u32 * images_len]`.
 */
const textEncoder = new TextEncoder();

export function encodeScenePacket(data: Float32Array, paths: string, texts: string, gradients: string, images: Uint32Array): Uint8Array {
  const pathsBytes = textEncoder.encode(paths);
  const textsBytes = textEncoder.encode(texts);
  const gradientsBytes = textEncoder.encode(gradients);
  const total = 4 + data.byteLength + 4 + pathsBytes.byteLength + 4 + textsBytes.byteLength + 4 + gradientsBytes.byteLength + 4 + images.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let pos = 0;

  view.setUint32(pos, data.length, true);
  pos += 4;
  out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), pos);
  pos += data.byteLength;

  for (const chunk of [pathsBytes, textsBytes, gradientsBytes]) {
    view.setUint32(pos, chunk.byteLength, true);
    pos += 4;
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }

  view.setUint32(pos, images.length, true);
  pos += 4;
  out.set(new Uint8Array(images.buffer, images.byteOffset, images.byteLength), pos);
  return out;
}

/** Encodes `addImage` into `[u32 id][u32 width][u32 height][rgba bytes]`. */
export function encodeImagePacket(id: number, width: number, height: number, rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + rgba.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, id, true);
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  out.set(rgba, 12);
  return out;
}

/** Encodes `addFont` into `[u32 weight][font bytes]`. */
export function encodeFontPacket(weight: number, bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + bytes.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, weight, true);
  out.set(bytes, 4);
  return out;
}

/**
 * Encodes `renderView` into a fixed 48-byte little-endian packet:
 * `[f64 tx][f64 ty][f64 zoom][u32 width][u32 height][f32 r][f32 g][f32 b][f32 a]`.
 */
export function encodeRenderViewPacket(tx: number, ty: number, zoom: number, width: number, height: number, bg: readonly [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(48);
  const view = new DataView(out.buffer);
  view.setFloat64(0, tx, true);
  view.setFloat64(8, ty, true);
  view.setFloat64(16, zoom, true);
  view.setUint32(24, width, true);
  view.setUint32(28, height, true);
  view.setFloat32(32, bg[0], true);
  view.setFloat32(36, bg[1], true);
  view.setFloat32(40, bg[2], true);
  view.setFloat32(44, bg[3], true);
  return out;
}

interface CanvasBlitter {
  readonly kind: "webgl2" | "2d";
  blit(rgba: Uint8Array<ArrayBuffer>, width: number, height: number): void;
  dispose(): void;
}

const VERT_SRC = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = vec2(pos.x, 1.0 - pos.y);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

// vello's fine stage outputs straight (unpremultiplied) alpha, while the WebGL2 canvas
// uses premultipliedAlpha: true. Premultiply RGB by A here to mirror `crates/render/src/present.rs`.
const FRAG_SRC = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 out_color;
void main() {
  vec4 c = texture(u_tex, v_uv);
  out_color = vec4(c.rgb * c.a, c.a);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function tryWebGl2Blitter(canvas: HTMLCanvasElement): CanvasBlitter | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      // Keep the last blitted frame visible while async IPC renders a resized viewport.
      preserveDrawingBuffer: true,
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const tex = gl.createTexture();
  if (!tex) {
    gl.deleteProgram(program);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, "u_tex"), 0);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.SCISSOR_TEST);

  let texW = 0;
  let texH = 0;
  const ctx = gl;

  return {
    kind: "webgl2",
    blit(rgba, width, height) {
      if (ctx.isContextLost()) {
        throw new Error("WebGL2 blitter context lost");
      }
      ctx.viewport(0, 0, width, height);
      ctx.bindTexture(ctx.TEXTURE_2D, tex);
      if (width !== texW || height !== texH) {
        ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA8, width, height, 0, ctx.RGBA, ctx.UNSIGNED_BYTE, rgba);
        texW = width;
        texH = height;
      } else {
        ctx.texSubImage2D(ctx.TEXTURE_2D, 0, 0, 0, width, height, ctx.RGBA, ctx.UNSIGNED_BYTE, rgba);
      }
      ctx.drawArrays(ctx.TRIANGLES, 0, 3);
    },
    dispose() {
      ctx.deleteTexture(tex);
      ctx.deleteProgram(program);
    },
  };
}

function try2dBlitter(canvas: HTMLCanvasElement): CanvasBlitter | null {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    // `willReadFrequently` keeps the 2D canvas in software so WebKitGTK does not promote `<canvas data-testid="wasm-layer">`
    // to an accelerated `GraphicsLayer` that overlap-promotes `[data-canvas-world]` into a 1x-rasterized backing store when zoomed
    // (mirroring `vello_cpu` in `crates/render/src/web.rs` and `SpriteCanvas` in `node-view.tsx`).
    // In WebKitGTK, software 2D `putImageData` also uploads straight-alpha RGBA from Vulkan faster than WebGL2 `texSubImage2D` (ADR 0026).
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  } catch {
    return null;
  }
  if (!ctx) return null;
  return {
    kind: "2d",
    blit(rgba, width, height) {
      const clamped = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
      const img = new ImageData(clamped, width, height);
      ctx.putImageData(img, 0, 0);
    },
    dispose() {},
  };
}

export function createCanvasBlitter(canvas: HTMLCanvasElement): CanvasBlitter {
  const blitter = try2dBlitter(canvas) ?? tryWebGl2Blitter(canvas);
  if (!blitter) {
    throw new Error("canvas has neither 2d nor WebGL2 context");
  }
  return blitter;
}

type CanvasWithStats = HTMLCanvasElement & { __paprikaNativeGpuStats?: NativeGpuStats };

/**
 * Native Vulkan offscreen GPU backend for Linux desktop (ADR 0026).
 * Plugs into the exact `WasmRenderer` interface consumed by `WasmLayer`.
 */
export async function createNativeGpuRenderer(canvas: HTMLCanvasElement, transport: DesktopGpuTransport): Promise<WasmRenderer> {
  const info = await transport.info();
  if (!info.enabled || !info.supported) {
    throw new Error(info.reason || "Native Vulkan GPU backend is not available");
  }

  const blitter = createCanvasBlitter(canvas);
  const stats: NativeGpuStats = {
    blitter: blitter.kind,
    frames: 0,
    lastIpcMs: 0,
    lastUploadMs: 0,
    lastTotalMs: 0,
    lastSceneUploadMs: 0,
  };
  (canvas as CanvasWithStats).__paprikaNativeGpuStats = stats;

  let width = Math.max(1, canvas.width);
  let height = Math.max(1, canvas.height);
  let placement: CanvasPlacement | null = null;
  let appliedPlacement = "";
  let background: [number, number, number, number] = [0, 0, 0, 0];
  let freed = false;
  let deviceError = "";

  // Pending ordered mutations (fonts, images) and latest scene packet flushed before the next view render.
  let pendingOps: Array<() => Promise<void>> = [];
  let pendingScene: Uint8Array | null = null;
  let pendingView: {
    tx: number;
    ty: number;
    zoom: number;
    width: number;
    height: number;
    placement: CanvasPlacement | null;
    bg: [number, number, number, number];
  } | null = null;
  let inflight: Promise<void> | null = null;

  const adapterLabel = `${info.adapterName || "Vulkan"} (${info.deviceType || "GPU"}, ${info.driver || info.backend || "Vulkan"} · ${blitter.kind})`;

  const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const placementKey = (p: CanvasPlacement) => `${p.left},${p.top},${p.width},${p.height}`;

  const applyCanvasSize = (nextW: number, nextH: number, nextPlacement: CanvasPlacement | null) => {
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    if (nextPlacement) {
      const key = placementKey(nextPlacement);
      if (key !== appliedPlacement) {
        appliedPlacement = key;
        const s = canvas.style;
        if (s) {
          s.left = `${nextPlacement.left}px`;
          s.top = `${nextPlacement.top}px`;
          s.right = "auto";
          s.bottom = "auto";
          s.width = `${nextPlacement.width}px`;
          s.height = `${nextPlacement.height}px`;
        }
      }
    }
  };

  const pump = (): Promise<void> => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        while (!freed && !deviceError && (pendingOps.length > 0 || pendingScene !== null || pendingView !== null)) {
          // Drain every queued resource mutation (fonts, images) before uploading the scene, including
          // mutations queued while earlier IPC calls (such as boot-time `addFont`) were in flight;
          // otherwise `setScene` would compile with missing pictures and render a blank canvas.
          while (pendingOps.length > 0) {
            const ops = pendingOps;
            pendingOps = [];
            for (const op of ops) {
              if (freed) return;
              await op();
            }
          }
          if (pendingScene !== null) {
            const pkt = pendingScene;
            pendingScene = null;
            const tScene = performance.now();
            await transport.setScene(pkt);
            stats.lastSceneUploadMs = performance.now() - tScene;
            if (pendingOps.length > 0 || pendingScene !== null) continue;
          }
          if (pendingView !== null) {
            const req = pendingView;
            pendingView = null;
            const pkt = encodeRenderViewPacket(req.tx, req.ty, req.zoom, req.width, req.height, req.bg);
            const t0 = performance.now();
            const raw = await transport.renderView(pkt);
            const tIpc = performance.now();
            if (freed) return;
            const rgba = new Uint8Array(raw);
            const expected = req.width * req.height * 4;
            if (rgba.byteLength !== expected) {
              throw new Error(`native GPU returned ${rgba.byteLength} bytes, expected ${expected}`);
            }
            // Resize the backing buffer and CSS placement atomically with the blit so the canvas never clears mid-resize,
            // and never drop a completed frame just because a newer resize arrived while IPC was in flight.
            applyCanvasSize(req.width, req.height, req.placement);
            blitter.blit(rgba, req.width, req.height);
            const tUpload = performance.now();
            stats.frames += 1;
            stats.lastIpcMs = tIpc - t0;
            stats.lastUploadMs = tUpload - tIpc;
            stats.lastTotalMs = tUpload - t0;
          }
        }
      } catch (e) {
        deviceError = messageOf(e);
        throw e;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  return {
    get backend() {
      return "native-gpu";
    },
    get adapterInfo() {
      return adapterLabel;
    },
    get fallbackReason() {
      return "";
    },
    get deviceError() {
      return deviceError;
    },
    finish() {
      if (deviceError) return Promise.reject(new Error(deviceError));
      return inflight ?? Promise.resolve();
    },
    setBackground(r, g, b, a) {
      background = [r, g, b, a];
    },
    setScene(data, paths, texts, gradients, images) {
      if (freed || deviceError) return;
      pendingScene = encodeScenePacket(data, paths, texts, gradients, images);
    },
    addImage(id, w, h, rgba) {
      if (freed || deviceError) return;
      const pkt = encodeImagePacket(id, w, h, rgba);
      pendingOps.push(() => transport.addImage(pkt));
    },
    removeImage(id) {
      if (freed || deviceError) return;
      pendingOps.push(() => transport.removeImage(id));
    },
    addFont(weight, bytes) {
      if (freed || deviceError) return;
      const pkt = encodeFontPacket(weight, bytes);
      pendingOps.push(() => transport.addFont(pkt));
    },
    resize(nextW, nextH) {
      width = Math.max(1, nextW);
      height = Math.max(1, nextH);
    },
    setTargetSize(nextW, nextH, nextPlacement) {
      const clampedW = Math.max(1, nextW);
      const clampedH = Math.max(1, nextH);
      const samePlacement = placement !== null && placementKey(placement) === placementKey(nextPlacement);
      const changed = clampedW !== width || clampedH !== height || !samePlacement;
      width = clampedW;
      height = clampedH;
      placement = { ...nextPlacement };
      return changed;
    },
    render(tx, ty, zoom) {
      if (freed) return;
      if (deviceError) throw new Error(deviceError);
      pendingView = {
        tx,
        ty,
        zoom,
        width,
        height,
        placement: placement ? { ...placement } : null,
        bg: [background[0], background[1], background[2], background[3]],
      };
      void pump().catch(() => {
        // Surfaced through `finish()` and `deviceError` in `WasmLayer`.
      });
    },
    free() {
      if (freed) return;
      freed = true;
      pendingOps = [];
      pendingScene = null;
      pendingView = null;
      blitter.dispose();
    },
  };
}
