import { describe, expect, it, vi } from "vitest";
import { applyOps, createDocument, layout } from "@paprika/core";
import { createBrowserTextMeasurer, type CanvasMeasureContext, type FontFaceLike, type FontFaceSetLike } from "./browser-text-metrics";

function makeFontSet(faces: FontFaceLike[], checkImpl: (font: string, text?: string) => boolean = () => true): FontFaceSetLike {
  return {
    [Symbol.iterator]: () => faces[Symbol.iterator](),
    check: checkImpl,
  };
}

function makeCanvas(widthFor: (font: string, text: string) => number) {
  const measureText = vi.fn((text: string) => ({ width: widthFor(ctx.font, text) }));
  const ctx: CanvasMeasureContext = { font: "", measureText };
  return { ctx, measureText };
}

describe("createBrowserTextMeasurer", () => {
  it("returns null before the web font is loaded and for unregistered/generic families", () => {
    const { ctx, measureText } = makeCanvas((_, t) => t.length * 10);

    // No document.fonts (SSR / non-browser)
    const noFonts = createBrowserTextMeasurer({ fonts: null, createContext: () => ctx });
    expect(noFonts.measureWidth({ text: "Hello", fontFamily: "Barlow", fontSize: 16, fontWeight: 400 })).toBeNull();

    // Generic families stay on core tables
    const loadedGeneric = createBrowserTextMeasurer({
      fonts: makeFontSet([{ family: "Barlow", status: "loaded" }]),
      createContext: () => ctx,
    });
    expect(loadedGeneric.measureWidth({ text: "Hello", fontFamily: "sans-serif", fontSize: 16, fontWeight: 400 })).toBeNull();
    expect(loadedGeneric.measureWidth({ text: "Hello", fontFamily: "monospace", fontSize: 16, fontWeight: 400 })).toBeNull();

    // Unregistered family: even if fonts.check() returns true per CSS Font Loading spec, returns null!
    const unregistered = createBrowserTextMeasurer({
      fonts: makeFontSet([{ family: "Inter", status: "loaded" }], () => true),
      createContext: () => ctx,
    });
    expect(unregistered.measureWidth({ text: "Hello", fontFamily: "UnknownFont", fontSize: 16, fontWeight: 400 })).toBeNull();

    // Registered family still loading: returns null
    const loading = createBrowserTextMeasurer({
      fonts: makeFontSet([{ family: "Barlow", status: "loading" }]),
      createContext: () => ctx,
    });
    expect(loading.measureWidth({ text: "Hello", fontFamily: "Barlow", fontSize: 16, fontWeight: 400 })).toBeNull();

    // Loaded family, but specific weight/unicode-range subset not ready (fonts.check === false)
    const subsetPending = createBrowserTextMeasurer({
      fonts: makeFontSet([{ family: '"Barlow"', status: "loaded" }], () => false),
      createContext: () => ctx,
    });
    expect(subsetPending.measureWidth({ text: "Привет", fontFamily: "Barlow, sans-serif", fontSize: 16, fontWeight: 700 })).toBeNull();

    expect(measureText).not.toHaveBeenCalled();
  });

  it("measures with Canvas 2D once loaded, caches hits, and feeds @paprika/core layout()", () => {
    const { ctx, measureText } = makeCanvas((_, text) => {
      let w = 0;
      for (const ch of text) w += ch === "W" ? 16 : ch === "i" ? 4 : 8;
      return w;
    });
    const faces: FontFaceLike[] = [{ family: '"Barlow"', status: "loading" }];
    let ready = false;
    const measurer = createBrowserTextMeasurer({
      fonts: makeFontSet(faces, () => ready),
      createContext: () => ctx,
    });

    const { doc } = applyOps(createDocument("t", "d"), [
      { op: "create", node: { type: "text", id: "n", text: "iiiiiiiiii", fontFamily: "Barlow, sans-serif", fontSize: 16, width: "hug", height: "hug" } },
      { op: "create", node: { type: "text", id: "w", text: "WWWWWWWWWW", fontFamily: "Barlow, sans-serif", fontSize: 16, width: "hug", height: "hug" } },
    ]);

    // Before load: layout falls back cleanly to deterministic estimate (equal widths).
    const before = layout(doc, { measureWidth: measurer.measureWidth });
    expect(before.n!.width).toBeCloseTo(before.w!.width, 4);
    expect(measureText).not.toHaveBeenCalled();

    // Font finishes loading.
    faces[0] = { family: '"Barlow"', status: "loaded" };
    ready = true;
    const after = layout(doc, { measureWidth: measurer.measureWidth });
    expect(after.n!.width).toBeCloseTo(40, 4);
    expect(after.w!.width).toBeCloseTo(160, 4);
    const callsAfterFirst = measureText.mock.calls.length;
    expect(callsAfterFirst).toBe(2);

    // Second layout hits cache — zero extra Canvas 2D measureText calls.
    const cached = layout(doc, { measureWidth: measurer.measureWidth });
    expect(cached.w!.width).toBeCloseTo(160, 4);
    expect(measureText.mock.calls.length).toBe(callsAfterFirst);

    // clearCache resets cache.
    measurer.clearCache();
    layout(doc, { measureWidth: measurer.measureWidth });
    expect(measureText.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });
});
