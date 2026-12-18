import { afterEach, describe, expect, it } from "vitest";
import { parseRenderer, readRendererPreference } from "./renderer-preference";

const go = (search: string) => window.history.replaceState(null, "", `/${search}`);

afterEach(() => {
  go("");
  window.localStorage.removeItem("paprika.renderer");
});

describe("parseRenderer", () => {
  it("knows the supported modes and nothing else", () => {
    expect(parseRenderer("dom")).toBe("dom");
    expect(parseRenderer("cpu")).toBe("cpu");
    expect(parseRenderer("gpu")).toBe("gpu");
    expect(parseRenderer("native-gpu")).toBe("native-gpu");
    expect(parseRenderer("wasm")).toBeNull();
    expect(parseRenderer("auto")).toBeNull();
    expect(parseRenderer(null)).toBeNull();
  });

  it("gpu from the URL stays gpu without WebGPU: the canvas tells the person and goes to the CPU", () => {
    expect(parseRenderer("gpu", false)).toBe("gpu");
  });

  it("a capture is cpu whatever was asked", () => {
    expect(parseRenderer("gpu", true)).toBe("cpu");
    expect(parseRenderer("native-gpu", true)).toBe("cpu");
    expect(parseRenderer("cpu", true)).toBe("cpu");
  });
});

describe("readRendererPreference", () => {
  it("the URL wins over the saved choice, which wins over DOM", () => {
    expect(readRendererPreference()).toBe("dom");
    window.localStorage.setItem("paprika.renderer", "cpu");
    expect(readRendererPreference()).toBe("cpu");
    go("?renderer=gpu");
    expect(readRendererPreference()).toBe("gpu");
    go("?renderer=native-gpu");
    expect(readRendererPreference()).toBe("native-gpu");
    go("?renderer=dom");
    expect(readRendererPreference()).toBe("dom");
  });

  it("a saved native-gpu without desktop native GPU falls back to cpu", () => {
    window.localStorage.setItem("paprika.renderer", "native-gpu");
    expect(readRendererPreference()).toBe("cpu");
  });

  it("a saved gpu without WebGPU is read as cpu, and kept as gpu where there is WebGPU", () => {
    window.localStorage.setItem("paprika.renderer", "gpu");
    expect(readRendererPreference()).toBe("cpu");
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    try {
      expect(readRendererPreference()).toBe("gpu");
      go("?renderer=gpu&capture=n1");
      expect(readRendererPreference()).toBe("cpu");
    } finally {
      delete (navigator as unknown as { gpu?: unknown }).gpu;
    }
  });

  it("ignores legacy wasm and invalid values without throwing", () => {
    window.localStorage.setItem("paprika.renderer", "wasm");
    go("?renderer=bogus");
    expect(readRendererPreference()).toBe("dom");
    go("?renderer=wasm");
    expect(readRendererPreference()).toBe("dom");
  });
});
