import type { DesktopGpuInfo, DesktopGpuTimings, DesktopGpuTransport } from "@/components/frontends/canvas";

type TauriInvoke = <T = unknown>(cmd: string, args?: unknown) => Promise<T>;

type DesktopGpuGlobal = {
  __PAPRIKA_DESKTOP_NATIVE_GPU__?: boolean;
  __TAURI_INTERNALS__?: {
    invoke?: TauriInvoke;
  };
};

/** Whether the Linux desktop shell opted into the native Vulkan GPU bridge (`PAPRIKA_DESKTOP_NATIVE_GPU=1`). */
export function hasDesktopNativeGpu(): boolean {
  if (typeof globalThis === "undefined") return false;
  const g = globalThis as DesktopGpuGlobal;
  return Boolean(g.__PAPRIKA_DESKTOP_NATIVE_GPU__) && typeof g.__TAURI_INTERNALS__?.invoke === "function";
}

/**
 * Builds the Tauri binary IPC transport for `NativeGpuBackend` (ADR 0026).
 * Returns `null` everywhere outside an opt-in Linux desktop shell.
 */
export function createDesktopGpuTransport(): DesktopGpuTransport | null {
  if (!hasDesktopNativeGpu()) return null;
  const invoke = (globalThis as DesktopGpuGlobal).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") return null;
  return {
    info: () => invoke<DesktopGpuInfo>("desktop_gpu_info"),
    setScene: (packet) => invoke<boolean>("desktop_gpu_set_scene", packet),
    renderView: (packet) => invoke<ArrayBuffer>("desktop_gpu_render_view", packet),
    addImage: (packet) => invoke<void>("desktop_gpu_add_image", packet),
    removeImage: (id) => invoke<void>("desktop_gpu_remove_image", { id }),
    addFont: (packet) => invoke<void>("desktop_gpu_add_font", packet),
    timings: () => invoke<DesktopGpuTimings>("desktop_gpu_timings"),
    reset: () => invoke<void>("desktop_gpu_reset"),
  };
}
