import { describe, expect, it, vi } from "vitest";
import { applyOps, createDocument, exportSVG, layout, lintDocument, measureRichText, measureText, type TextMeasureSpan, type TextWidthMeasurer } from "../src/index.js";

/** Synthetic proportional font where 'i' is narrow (0.25em) and 'W' is wide (1.0em). */
const fakeProportionalMeasurer: TextWidthMeasurer = ({ text, fontSize, fontWeight }: TextMeasureSpan) => {
  const weightScale = fontWeight >= 700 ? 1.08 : 1;
  let w = 0;
  for (const ch of text) {
    if (ch === "i" || ch === "l" || ch === " ") w += 0.25 * fontSize;
    else if (ch === "W" || ch === "M") w += 1.0 * fontSize;
    else w += 0.55 * fontSize;
  }
  return w * weightScale;
};

describe("real-font text measurement hook (PAP-A-133)", () => {
  it("falls back to deterministic built-in metrics when measurer returns null (pre-font-load)", () => {
    const beforeLoad: TextWidthMeasurer = () => null;
    const est = measureText("WWWWWWWWWW", 16, { fontFamily: "Barlow, sans-serif", fontWeight: 400 });
    const withNull = measureText("WWWWWWWWWW", 16, { fontFamily: "Barlow, sans-serif", fontWeight: 400, measureWidth: beforeLoad });
    expect(withNull).toEqual(est);
  });

  it("uses real advances for hug text, wrapping, long words, letterSpacing, and rich runs", () => {
    const narrow = measureText("iiiiiiiiii", 16, { fontFamily: "Barlow", measureWidth: fakeProportionalMeasurer });
    const wide = measureText("WWWWWWWWWW", 16, { fontFamily: "Barlow", measureWidth: fakeProportionalMeasurer });
    expect(narrow.width).toBeCloseTo(40, 4);
    expect(wide.width).toBeCloseTo(160, 4);

    // Letter spacing adds once per code point.
    const spaced = measureText("WWWW", 16, { fontFamily: "Barlow", letterSpacing: 2, measureWidth: fakeProportionalMeasurer });
    expect(spaced.width).toBeCloseTo(4 * 16 + 4 * 2, 4);

    // Word wrapping uses real widths.
    const wrapped = measureText("WWWW WWWW WWWW", 16, { fontFamily: "Barlow", maxWidth: 80, lineHeight: 1.5, measureWidth: fakeProportionalMeasurer });
    expect(wrapped.lines).toBe(3);
    expect(wrapped.height).toBeCloseTo(3 * 24, 4);

    // Overlong single word breaks mid-word.
    const longWord = measureText("WWWWWWWWWW", 16, { fontFamily: "Barlow", maxWidth: 64, lineHeight: 1.4, measureWidth: fakeProportionalMeasurer });
    expect(longWord.lines).toBe(3); // 4 + 4 + 2 chars at 16px each

    // Multi-paragraph preserves empty lines.
    const paras = measureText("W\n\nW", 10, { fontFamily: "Barlow", lineHeight: 1.4, measureWidth: fakeProportionalMeasurer });
    expect(paras.lines).toBe(3);
    expect(paras.height).toBeCloseTo(42, 4);

    // Rich text runs use run fontSize & fontWeight.
    const rich = measureRichText("ii WW", 16, {
      fontFamily: "Barlow",
      lineHeight: 1.5,
      measureWidth: fakeProportionalMeasurer,
      runs: [{ start: 3, end: 5, fontSize: 32, fontWeight: 700 }],
    });
    expect(rich.height).toBeCloseTo(48, 4);
    // "ii " = 3 * 4 = 12; "WW" at 32px bold = 2 * 32 * 1.08 = 69.12 => 81.12
    expect(rich.width).toBeCloseTo(81.12, 4);
  });

  it("keeps Inter Latin on the built-in kerning table and delegates non-Latin Inter to the measurer", () => {
    const spy = vi.fn(fakeProportionalMeasurer);
    measureText("Hello world", 16, { fontFamily: "Inter, sans-serif", measureWidth: spy });
    expect(spy).not.toHaveBeenCalled();

    measureText("مرحبا", 16, { fontFamily: "Inter, sans-serif", measureWidth: spy });
    expect(spy).toHaveBeenCalled();
  });

  it("drives layout, lintDocument overflow/text-clip, and exportSVG from the same real-font measurer", () => {
    const { doc } = applyOps(createDocument("t", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "row",
          name: "Row",
          x: 0,
          y: 0,
          width: "hug",
          height: "hug",
          layout: { mode: "row", gap: 8, padding: 0 },
          children: [
            { type: "text", id: "narrow", text: "iiiiiiiiii", fontFamily: "Barlow", fontSize: 16, width: "hug", height: "hug" },
            { type: "text", id: "wide", text: "WWWWWWWWWW", fontFamily: "Barlow", fontSize: 16, width: "hug", height: "hug" },
          ],
        },
      },
      {
        op: "create",
        node: {
          type: "frame",
          id: "card",
          name: "Card",
          x: 0,
          y: 80,
          width: 110,
          height: 40,
          fill: "#ffffff",
          layout: { mode: "row", padding: 4 },
          children: [
            { type: "text", id: "over", name: "Over", text: "WWWWWWWWWW", fontFamily: "Barlow", fontSize: 16, color: "#111111", width: "hug", height: "hug" },
          ],
        },
      },
      {
        op: "create",
        node: {
          type: "frame",
          id: "clip",
          name: "Clip",
          x: 0,
          y: 160,
          width: 110,
          height: 26,
          clip: true,
          fill: "#ffffff",
          children: [
            { type: "text", id: "clipped", name: "Clipped", text: "WWWW WWWW", fontFamily: "Barlow", fontSize: 16, lineHeight: 1.4, color: "#111111", x: 0, y: 0, width: 100, height: 24 },
          ],
        },
      },
    ]);

    const est = layout(doc);
    const real = layout(doc, { measureWidth: fakeProportionalMeasurer });
    expect(est.narrow!.width).toBeCloseTo(est.wide!.width, 4);
    expect(real.narrow!.width).toBeCloseTo(40, 4);
    expect(real.wide!.width).toBeCloseTo(160, 4);
    expect(real.row!.width).toBeCloseTo(208, 4);

    // Estimate lint misses the real overflow and clip; real-font lint catches both.
    const estRules = lintDocument(doc).map((i) => `${i.rule}:${i.nodeId}`);
    expect(estRules).not.toContain("layout-overflow:card");
    expect(estRules).not.toContain("text-clip:clipped");

    const realRules = lintDocument(doc, { measureWidth: fakeProportionalMeasurer }).map((i) => `${i.rule}:${i.nodeId}`);
    expect(realRules).toContain("layout-overflow:card");
    expect(realRules).toContain("text-clip:clipped");

    // exportSVG uses the real-font measured box.
    const svg = exportSVG(doc, { rootId: "row", measureWidth: fakeProportionalMeasurer });
    expect(svg.width).toBeCloseTo(208, 4);
  });
});
