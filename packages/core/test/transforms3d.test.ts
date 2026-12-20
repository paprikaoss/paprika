import { describe, expect, it } from "vitest";
import { applyOps, createDocument, exportSVG, exportTailwind, layout, nodeStyle, renderHTML, wasmFallbackRule } from "../src/index.js";

describe("3D transforms and perspective (PAP-A-104)", () => {
  it("emits CSS 3D transform, perspective, transformStyle, backfaceVisibility, projected corners, and SVG approximation", () => {
    const base = createDocument("Spatial UI", "doc1");
    const { doc } = applyOps(base, [
      {
        op: "create",
        node: {
          type: "frame",
          id: "stage",
          name: "Spatial Stage",
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          clip: false,
          perspective: 800,
          transformStyle: "preserve-3d",
          fill: "#111827",
          children: [
            {
              type: "rect",
              id: "card",
              name: "Tilted Card",
              x: 100,
              y: 50,
              width: 200,
              height: 200,
              rotateX: 15,
              rotateY: -30,
              rotation: 5,
              translateZ: 40,
              backfaceVisible: false,
              fill: "#3b82f6",
            },
          ],
        },
      },
    ]);

    const stageCss = nodeStyle(doc, doc.nodes.stage!);
    expect(stageCss.perspective).toBe("800px");
    expect(stageCss.transformStyle).toBe("preserve-3d");

    const cardCss = nodeStyle(doc, doc.nodes.card!);
    expect(cardCss.transform).toBe("translateZ(40px) rotateX(15deg) rotateY(-30deg) rotate(5deg)");
    expect(cardCss.backfaceVisibility).toBe("hidden");

    // 3D nodes and their perspective stage fall back cleanly to browser DOM in WASM.
    expect(wasmFallbackRule(doc, doc.nodes.stage!)?.id).toBe("transform-3d");
    expect(wasmFallbackRule(doc, doc.nodes.card!)?.id).toBe("transform-3d");

    // Projected corners reflect 3D tilt + perspective foreshortening (left/right edges differ in projected height).
    const boxes = layout(doc);
    const corners = boxes.card!.corners;
    const leftEdgeH = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
    const rightEdgeH = Math.hypot(corners[2].x - corners[1].x, corners[2].y - corners[1].y);
    expect(Math.abs(leftEdgeH - rightEdgeH)).toBeGreaterThan(5);

    // HTML & Tailwind export preserve 3D styles.
    const { html } = renderHTML(doc, { rootId: "stage" });
    expect(html).toContain("perspective:800px");
    expect(html).toContain("transform-style:preserve-3d");
    expect(html).toContain("translateZ(40px) rotateX(15deg) rotateY(-30deg) rotate(5deg)");
    expect(html).toContain("backface-visibility:hidden");

    const tw = exportTailwind(doc, "stage");
    expect(tw).toContain("perspective");
    expect(tw).toContain("transformStyle");
    expect(tw).toContain("backfaceVisibility");

    // SVG export approximates with a 2D affine matrix and emits a warning.
    const svg = exportSVG(doc, { rootId: "stage" });
    expect(svg.svg).toContain("matrix(");
    expect(svg.warnings.some((w) => w.includes("3D transform"))).toBe(true);
  });

  it("validates 3D ranges and clears optional fields with null", () => {
    const base = createDocument("Validation", "doc2");
    const { doc } = applyOps(base, [
      { op: "create", node: { type: "frame", id: "f1", width: 200, height: 200, perspective: 600, transformStyle: "preserve-3d", rotateX: 20, rotateY: 10, translateZ: 50, backfaceVisible: false } },
    ]);
    expect(() => applyOps(doc, [{ op: "update", id: "f1", props: { perspective: 0 } }])).toThrow();
    expect(() => applyOps(doc, [{ op: "update", id: "f1", props: { rotateX: 5000 } }])).toThrow();
    expect(() => applyOps(doc, [{ op: "update", id: "f1", props: { transformStyle: "bad" } }])).toThrow();

    const cleared = applyOps(doc, [
      { op: "update", id: "f1", props: { perspective: null, transformStyle: null, rotateX: null, rotateY: null, translateZ: null, backfaceVisible: null } },
    ]).doc;
    const f1 = cleared.nodes.f1 as Record<string, unknown>;
    expect(f1.perspective).toBeUndefined();
    expect(f1.transformStyle).toBeUndefined();
    expect(f1.rotateX).toBeUndefined();
    expect(f1.rotateY).toBeUndefined();
    expect(f1.translateZ).toBeUndefined();
    expect(f1.backfaceVisible).toBeUndefined();
  });
});
