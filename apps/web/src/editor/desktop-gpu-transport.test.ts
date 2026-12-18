import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopGpuTransport, hasDesktopNativeGpu } from "./desktop-gpu-transport";

type G = {
  __PAPRIKA_DESKTOP_NATIVE_GPU__?: boolean;
  __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> };
};

afterEach(() => {
  delete (globalThis as G).__PAPRIKA_DESKTOP_NATIVE_GPU__;
  delete (globalThis as G).__TAURI_INTERNALS__;
});

describe("desktop-gpu-transport", () => {
  it("returns false and null when the desktop native GPU bridge or Tauri IPC is absent", () => {
    expect(hasDesktopNativeGpu()).toBe(false);
    expect(createDesktopGpuTransport()).toBeNull();

    (globalThis as G).__PAPRIKA_DESKTOP_NATIVE_GPU__ = true;
    expect(hasDesktopNativeGpu()).toBe(false);
    expect(createDesktopGpuTransport()).toBeNull();
  });

  it("forwards binary and metadata calls to the desktop_gpu_* Tauri commands", async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === "desktop_gpu_info") {
        return { enabled: true, supported: true, adapterName: "RTX 5090", backend: "Vulkan", deviceType: "DiscreteGpu", driver: "NVIDIA", reason: "" };
      }
      if (cmd === "desktop_gpu_set_scene") return true;
      if (cmd === "desktop_gpu_render_view") return new ArrayBuffer(16);
      if (cmd === "desktop_gpu_timings") return { sceneUs: 100, sceneCacheHit: false, appendUs: 10, submitUs: 150, readbackUs: 600, width: 2, height: 2 };
      return undefined;
    });
    (globalThis as G).__PAPRIKA_DESKTOP_NATIVE_GPU__ = true;
    (globalThis as G).__TAURI_INTERNALS__ = { invoke };

    expect(hasDesktopNativeGpu()).toBe(true);
    const transport = createDesktopGpuTransport()!;
    expect(transport).not.toBeNull();

    const info = await transport.info();
    expect(info.supported).toBe(true);

    const scene = new Uint8Array([1, 2, 3]);
    expect(await transport.setScene(scene)).toBe(true);
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_set_scene", scene);

    const view = new Uint8Array(48);
    const buf = await transport.renderView(view);
    expect(buf.byteLength).toBe(16);
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_render_view", view);

    const img = new Uint8Array([4, 5]);
    await transport.addImage(img);
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_add_image", img);

    await transport.removeImage(7);
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_remove_image", { id: 7 });

    const font = new Uint8Array([6, 7]);
    await transport.addFont(font);
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_add_font", font);

    const timings = await transport.timings?.();
    expect(timings?.readbackUs).toBe(600);

    await transport.reset?.();
    expect(invoke).toHaveBeenCalledWith("desktop_gpu_reset");
  });
});
