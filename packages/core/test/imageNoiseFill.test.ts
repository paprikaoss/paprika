import { describe, expect, it } from "vitest";
import { applyOps, createDocument, dataUriDimensions, exportSVG, nodeStyle, noiseDataURI, renderHTML } from "../src/index.js";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGP4z8DAwMAAABcAAwF+Q5q7AAAAAElFTkSuQmCC";

describe("PAP-A-103: image, pattern, and procedural noise fills", () => {
  it("generates deterministic valid 64x64 noise PNG data URIs", () => {
    const a = noiseDataURI(0.25, true, 1, 1);
    const b = noiseDataURI(0.25, true, 1, 1);
    const c = noiseDataURI(0.25, false, 1, 1);
    const d = noiseDataURI(0.25, true, 2, 1);
    expect(a).toBe(b);
    expect(a).toMatch(/^data:image\/png;base64,/);
    expect(dataUriDimensions(a)).toEqual([64, 64]);
    expect(c).not.toBe(a);
    expect(d).not.toBe(a);
    expect(noiseDataURI(0, true, 1, 1)).toBe("");
    expect(noiseDataURI(0.5, true, 1, 0)).toBe("");
    expect(dataUriDimensions(TINY_PNG)).toEqual([4, 3]);
  });

  it("emits CSS background-image/size/repeat/position/blend-mode for stacked image, tile, and noise fills", () => {
    let doc = createDocument("Materials", "m1");
    doc = applyOps(doc, [
      { op: "set_assets", assets: { tex: TINY_PNG } },
      { op: "create", node: { type: "page", id: "p1", name: "Page 1" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "frame",
          id: "card",
          name: "Card",
          x: 0,
          y: 0,
          width: 240,
          height: 160,
          radius: 12,
          fills: [
            { kind: "solid", color: "#1e1b4b" },
            { kind: "image", src: "$tex", fit: "tile", tileSize: 32, opacity: 0.8, blendMode: "soft-light" },
            { kind: "noise", amount: 0.25, scale: 1.5, monochrome: true, seed: 7, blendMode: "overlay" },
          ],
        },
      },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "rect",
          id: "photo",
          name: "Photo",
          x: 260,
          y: 0,
          width: 120,
          height: 80,
          fills: [{ kind: "image", src: "$tex", fit: "contain" }],
        },
      },
    ]).doc;

    const css = nodeStyle(doc, doc.nodes.card!);
    expect(String(css.backgroundImage)).toContain("data:image/png;base64,");
    expect(css.backgroundSize).toBe("96px 96px, 32px auto, 100% 100%");
    expect(css.backgroundRepeat).toBe("repeat, repeat, no-repeat");
    expect(css.backgroundPosition).toBe("0 0, 0 0, 0 0");
    expect(css.backgroundBlendMode).toBe("overlay, soft-light, normal");

    const photoCss = nodeStyle(doc, doc.nodes.photo!);
    expect(photoCss.backgroundSize).toBe("contain");
    expect(photoCss.backgroundRepeat).toBe("no-repeat");
    expect(photoCss.backgroundPosition).toBe("center");

    const { svg } = exportSVG(doc, { rootId: "card" });
    expect(svg).toContain('patternUnits="userSpaceOnUse"');
    expect(svg).toContain('width="32" height="24"');
    expect(svg).toContain('width="96" height="96"');
    expect(svg).toContain("isolation:isolate");

    const { html } = renderHTML(doc, { rootId: "card" });
    expect(html).toContain("background-size:96px 96px, 32px auto, 100% 100%");
    expect(html).toContain("background-repeat:repeat, repeat, no-repeat");
  });

  it("rejects unsafe image fill URLs", () => {
    let doc = createDocument("Bad", "b1");
    doc = applyOps(doc, [{ op: "create", node: { type: "page", id: "p1", name: "Page 1" } }]).doc;
    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          parentId: "p1",
          node: {
            type: "rect",
            id: "bad",
            x: 0,
            y: 0,
            width: 50,
            height: 50,
            fills: [{ kind: "image", src: "javascript:alert(1)" }],
          },
        },
      ]),
    ).toThrow(/src must be/);
  });
});
