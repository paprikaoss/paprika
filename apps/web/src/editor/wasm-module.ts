import { createNativeGpuRenderer, type DesktopGpuTransport, type WasmLoader, type WasmModule } from "@/components/frontends/canvas";
import { loadInterFaces } from "@/data/fonts";
import { decodeImage } from "@/data/images";
import { createDesktopGpuTransport } from "./desktop-gpu-transport";

/** What `wasm-bindgen --target web` writes (`crates/render/build.mjs` -> `src/wasm/paprika_render.js`): the binary is fetched by `default()`, then `createRenderer` is ready. */
type Glue = WasmModule & { default: () => Promise<unknown> };

/**
 * The artifact is gitignored and exists only where Rust built it. `import.meta.glob` finds nothing without it, so a build
 * (and a test) of a checkout without it still works and the canvas paints with the DOM; with it, the module becomes its
 * own chunk and its binary an asset, fetched when WASM is first asked for.
 */
const found = import.meta.glob<Glue>("../wasm/paprika_render.js");
const open = Object.values(found)[0];

/** Whether this build carries the renderer. */
export const wasmAvailable = open !== undefined;

/**
 * The loader of the renderer module, or `null` when this build has neither WASM nor desktop native GPU.
 * Each call makes its own cache: the module is instantiated once per editor and the same instance serves every toggle.
 */
export function createWasmLoader(desktopGpu: DesktopGpuTransport | null = createDesktopGpuTransport()): WasmLoader | null {
  if (!open && !desktopGpu) return null;
  let pendingWasm: Promise<Glue> | null = null;
  const loadWasm = () => {
    if (!open) return Promise.reject(new Error("WASM renderer is not included in this build"));
    if (!pendingWasm) {
      const attempt = open().then(async (mod) => {
        await mod.default();
        return mod;
      });
      pendingWasm = attempt;
      // A failure is not kept: the next try (the person picks WASM again) loads anew.
      attempt.catch(() => {
        if (pendingWasm === attempt) pendingWasm = null;
      });
    }
    return pendingWasm;
  };

  return async (): Promise<WasmModule> => ({
    createRenderer: async (canvas, mode) => {
      if (mode === "native-gpu") {
        if (!desktopGpu) throw new Error("Native Vulkan GPU backend is not enabled in this environment");
        return createNativeGpuRenderer(canvas, desktopGpu);
      }
      const mod = await loadWasm();
      return mod.createRenderer(canvas, mode);
    },
    fonts: loadInterFaces,
    decodeImage,
  });
}
