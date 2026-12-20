import { describe, expect, it } from "vitest";
import { applyOps, createDocument, exportFontPlan, exportSVG, exportTailwind, nodeStyle, renderHTML, wasmPaintable } from "../src/index.js";

describe("Advanced typography: variable font axes, OpenType features, fontStyle, and auto lineHeight", () => {
  it("emits CSS, Tailwind, SVG, and Google Fonts italic for variable axes, OpenType features, fontStyle, and auto lineHeight", () => {
    let doc = createDocument("Type", "t1");
    doc = applyOps(doc, [
      { op: "create", node: { type: "page", id: "p1", name: "Page 1" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "text",
          id: "hero",
          name: "Hero",
          x: 0,
          y: 0,
          text: "0123456789 fi fl",
          fontFamily: "Plus Jakarta Sans, sans-serif",
          fontSize: 32,
          fontWeight: 600,
          fontStyle: "italic",
          lineHeight: "auto",
          fontAxes: { wdth: 112, opsz: 32, GRAD: 50 },
          fontFeatures: { tnum: true, liga: true, kern: false, ss01: 2 },
        },
      },
    ]).doc;

    const css = nodeStyle(doc, doc.nodes.hero!);
    expect(css.fontStyle).toBe("italic");
    expect(css.lineHeight).toBe("normal");
    expect(css.fontVariationSettings).toBe('"GRAD" 50, "opsz" 32, "wdth" 112');
    expect(css.fontFeatureSettings).toBe('"kern" 0, "liga" 1, "ss01" 2, "tnum" 1');
    expect(wasmPaintable(doc, doc.nodes.hero!)).toBe(false);

    const tw = exportTailwind(doc, "hero");
    expect(tw).toContain("italic");
    expect(tw).toContain("leading-normal");
    expect(tw).toContain('fontVariationSettings: "\\"GRAD\\" 50, \\"opsz\\" 32, \\"wdth\\" 112"');
    expect(tw).toContain('fontFeatureSettings: "\\"kern\\" 0, \\"liga\\" 1, \\"ss01\\" 2, \\"tnum\\" 1"');

    const { html } = renderHTML(doc, { rootId: "hero" });
    expect(html).toContain("font-style:italic");
    expect(html).toContain("line-height:normal");
    expect(html).toContain("font-variation-settings:");
    expect(html).toContain("font-feature-settings:");

    const { svg } = exportSVG(doc, { rootId: "hero" });
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain("font-variation-settings:");
    expect(svg).toContain("font-feature-settings:");

    const plan = exportFontPlan(doc, { rootId: "hero", fonts: "link" });
    expect(plan.googleUrl).toContain("ital,wght@1,600");
  });

  it("rejects invalid OpenType tags while keeping existing lineHeight error message", () => {
    let doc = createDocument("Bad", "b1");
    doc = applyOps(doc, [{ op: "create", node: { type: "page", id: "p1", name: "Page 1" } }]).doc;
    expect(() =>
      applyOps(doc, [
        { op: "create", parentId: "p1", node: { type: "text", id: "t1", text: "Hi", fontAxes: { tooLong: 1 } } },
      ]),
    ).toThrow(/fontAxes\.tooLong/);

    expect(() =>
      applyOps(doc, [
        { op: "create", parentId: "p1", node: { type: "text", id: "t2", text: "Hi", lineHeight: 24 } },
      ]),
    ).toThrow(/unitless multiplier of fontSize/);
  });
});
