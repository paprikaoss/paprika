/**
 * What the canvas needs of the renderer module of `crates/render` (a `wasm-bindgen` build). The frontend never imports it: its
 * owner hands a loader in (`CanvasProps.wasm`), so a build without the artifact still builds and the canvas paints with the DOM.
 */
export type CanvasPlacement = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export interface WasmRenderer {
  readonly backend: string;
  readonly adapterInfo: string;
  readonly fallbackReason: string;
  readonly deviceError: string;
  finish(): Promise<void>;
  setBackground(r: number, g: number, b: number, a: number): void;
  setScene(data: Float32Array, paths: string, texts: string, gradients: string, images: Uint32Array): void;
  addImage(id: number, width: number, height: number, rgba: Uint8Array): void;
  removeImage(id: number): void;
  addFont(weight: number, bytes: Uint8Array): void;
  resize(width: number, height: number): void;
  /**
   * Optional async-safe resize hook: when implemented (e.g. Linux desktop native GPU over IPC), the renderer records
   * the target pixel size and CSS placement and applies them to the `<canvas>` atomically when a rendered frame is
   * blitted, avoiding clearing the `<canvas>` mid-resize while IPC is in flight.
   */
  setTargetSize?(width: number, height: number, placement: CanvasPlacement): boolean;
  render(tx: number, ty: number, zoom: number): void;
  free(): void;
}

/** What `createRenderer` is asked for: CPU rasteriser, WebGPU, or Linux desktop native Vulkan GPU (ADR 0026). */
export type WasmMode = "cpu" | "gpu" | "native-gpu";

export type DecodedImage = { width: number; height: number; data: Uint8Array };

export interface WasmModule {
  createRenderer(canvas: HTMLCanvasElement, mode: WasmMode): Promise<WasmRenderer>;
  fonts?: () => Promise<[number, Uint8Array][]>;
  decodeImage?: (src: string) => Promise<DecodedImage>;
}

/** Resolves the module with its binary already instantiated. A rejection means the module cannot run here. */
export type WasmLoader = () => Promise<WasmModule>;

/**
 * Where the WASM renderer stands. `idle`: nobody asked for it yet. `loading`: the module, the adapter and the device are
 * being made. `webgpu` / `native-gpu` / `cpu`: the backend that draws. `unavailable`: this build has no renderer. `error`: it failed (the DOM paints again).
 */
export type CanvasRendererStatus = { backend: "idle" | "loading" | "webgpu" | "native-gpu" | "cpu" | "unavailable" | "error"; detail: string };
