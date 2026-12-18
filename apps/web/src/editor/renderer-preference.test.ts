import { afterEach, describe, expect, it } from "vitest";
import { parseRenderer, readRendererMode, readRendererPreference, resolveAutoRenderer, resetGpuAvailabilityForTests } from "./renderer-preference";

const go = (search: string) => window.history.replaceState(null, "", `/${search}`);

afterEach(() => {
  go("");
  window.localStorage.removeItem("paprika.renderer");
  resetGpuAvailabilityForTests();
  delete (navigator as unknown as { gpu?: unknown }).gpu;
  delete (globalThis as { __PAPRIKA_DESKTOP_NATIVE_GPU__?: boolean }).__PAPRIKA_DESKTOP_NATIVE_GPU__;
  delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("resolveAutoRenderer", () => {
  it("prefers native Vulkan, then WebGPU, then DOM (never software WASM CPU automatically)", () => {
    expect(resolveAutoRenderer(false)).toBe("dom");
    expect(resolveAutoRenderer(true)).toBe("dom");
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    expect(resolveAutoRenderer(true)).toBe("gpu");
    expect(resolveAutoRenderer(false)).toBe("dom");
    (globalThis as { __PAPRIKA_DESKTOP_NATIVE_GPU__?: boolean }).__PAPRIKA_DESKTOP_NATIVE_GPU__ = true;
    (globalThis as { __TAURI_INTERNALS__?: { invoke: () => Promise<void> } }).__TAURI_INTERNALS__ = { invoke: async () => undefined };
    expect(resolveAutoRenderer(true)).toBe("native-gpu");
    expect(resolveAutoRenderer(false)).toBe("native-gpu");
  });
});

describe("parseRenderer", () => {
  it("knows the supported modes and nothing else", () => {
    expect(parseRenderer("dom")).toBe("dom");
    expect(parseRenderer("cpu")).toBe("cpu");
    expect(parseRenderer("gpu")).toBe("gpu");
    expect(parseRenderer("native-gpu")).toBe("native-gpu");
    expect(parseRenderer("auto", false, true)).toBe("dom");
    expect(parseRenderer("auto", false, false)).toBe("dom");
    expect(parseRenderer("wasm")).toBeNull();
    expect(parseRenderer(null)).toBeNull();
  });

  it("gpu from the URL stays gpu without WebGPU: the canvas tells the person and goes to the CPU", () => {
    expect(parseRenderer("gpu", false)).toBe("gpu");
  });

  it("a capture is cpu whatever was asked", () => {
    expect(parseRenderer("gpu", true, true)).toBe("cpu");
    expect(parseRenderer("native-gpu", true, true)).toBe("cpu");
    expect(parseRenderer("auto", true, true)).toBe("cpu");
    expect(parseRenderer("cpu", true, true)).toBe("cpu");
  });
});

describe("readRendererPreference", () => {
  it("defaults to automatic, respects saved compatibility mode (dom), and lets ?renderer= override", () => {
    expect(readRendererPreference(true)).toBe("dom");
    expect(readRendererMode()).toBe("auto");
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    expect(readRendererPreference(true)).toBe("gpu");
    expect(readRendererPreference(false)).toBe("dom");
    window.localStorage.setItem("paprika.renderer", "dom");
    expect(readRendererPreference(true)).toBe("dom");
    expect(readRendererMode()).toBe("dom");
    go("?renderer=gpu");
    expect(readRendererPreference(true)).toBe("gpu");
    expect(readRendererMode()).toBe("auto");
    go("?renderer=native-gpu");
    expect(readRendererPreference(true)).toBe("native-gpu");
    go("?renderer=auto");
    expect(readRendererPreference(true)).toBe("gpu");
    expect(readRendererMode()).toBe("auto");
    go("?renderer=dom");
    expect(readRendererPreference(true)).toBe("dom");
    expect(readRendererMode()).toBe("dom");
  });

  it("uses WebGPU automatically when available, except during capture", () => {
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    expect(readRendererPreference(true)).toBe("gpu");
    go("?capture=n1");
    expect(readRendererPreference(true)).toBe("cpu");
  });

  it("ignores legacy wasm and invalid values without throwing", () => {
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    window.localStorage.setItem("paprika.renderer", "wasm");
    go("?renderer=bogus");
    expect(readRendererPreference(true)).toBe("gpu");
    go("?renderer=wasm");
    expect(readRendererPreference(true)).toBe("gpu");
    window.localStorage.setItem("paprika.renderer", "dom");
    expect(readRendererPreference(true)).toBe("dom");
  });
});
