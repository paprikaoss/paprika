import { afterEach, describe, expect, it, vi } from "vitest";
import { hasHardwareGraphics, readOpenTransitionMode, resolveOpenTransitionMode } from "./open-transition-mode";

type ChromeGlobal = {
  __PAPRIKA_DESKTOP_CHROME__?: { softwareRendering?: boolean };
};

describe("open transition mode", () => {
  afterEach(() => {
    delete (globalThis as ChromeGlobal).__PAPRIKA_DESKTOP_CHROME__;
    vi.restoreAllMocks();
  });

  it("uses view transitions only with hardware graphics and never under desktop software rendering", () => {
    expect(resolveOpenTransitionMode(true, false)).toBe("view");
    expect(resolveOpenTransitionMode(false, false)).toBe("simple");
    expect(resolveOpenTransitionMode(true, true)).toBe("simple");
  });

  it("counts WebGPU, or a WebGL context drawn by a GPU, as hardware graphics", () => {
    const loseContext = vi.fn();
    const gl = (renderer: string, debug = true) =>
      ({
        RENDERER: 0x1f01,
        getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext } : debug && name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null),
        getParameter: (key: number) => (key === (debug ? 0x9246 : 0x1f01) ? renderer : null),
      }) as unknown as WebGLRenderingContext;
    expect(hasHardwareGraphics({ gpu: true, webgl: () => null })).toBe(true);
    expect(hasHardwareGraphics({ gpu: false, webgl: () => gl("ANGLE (NVIDIA GeForce RTX 3060)") })).toBe(true);
    expect(hasHardwareGraphics({ gpu: false, webgl: () => gl("Mesa Intel(R) UHD Graphics 620", false) })).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(2);
    expect(hasHardwareGraphics({ gpu: false, webgl: () => gl("llvmpipe (LLVM 19.1.1, 256 bits)") })).toBe(false);
    expect(hasHardwareGraphics({ gpu: false, webgl: () => gl("Google SwiftShader", false) })).toBe(false);
    expect(hasHardwareGraphics({ gpu: false, webgl: () => null })).toBe(false);
  });

  it("respects the desktop chrome softwareRendering flag before probing WebGL", () => {
    const webgl = vi.fn(() => null);
    (globalThis as ChromeGlobal).__PAPRIKA_DESKTOP_CHROME__ = { softwareRendering: true };
    expect(readOpenTransitionMode({ gpu: true, webgl })).toBe("simple");
    expect(webgl).not.toHaveBeenCalled();

    (globalThis as ChromeGlobal).__PAPRIKA_DESKTOP_CHROME__ = { softwareRendering: false };
    expect(readOpenTransitionMode({ gpu: true, webgl })).toBe("view");
  });
});
