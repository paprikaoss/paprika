import { describe, expect, it } from "vitest";
import { applyOps, combinePathsOps, createDocument, displayList, exportSVG, outline, pathAttrs, renderHTML } from "../src/index.js";
import type { PathNode } from "../src/index.js";

describe("path preserveAspectRatio (PAP-A-045)", () => {
  it("defaults to xMidYMid meet and stretches non-uniformly when preserveAspectRatio is none", () => {
    const doc = applyOps(createDocument("Aspect", "par001"), [
      {
        op: "create",
        node: {
          type: "path",
          id: "meet",
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          viewBox: [0, 0, 100, 100],
          d: "M0 0H100V100H0Z",
          fill: "#111111",
        },
      },
      {
        op: "create",
        node: {
          type: "path",
          id: "stretch",
          x: 0,
          y: 120,
          width: 200,
          height: 100,
          viewBox: [0, 0, 100, 100],
          preserveAspectRatio: "none",
          d: "M0 0H100V100H0Z",
          fill: "#2563eb",
        },
      },
    ]).doc;

    expect(pathAttrs(doc, doc.nodes.meet as PathNode).svg.preserveAspectRatio).toBe("xMidYMid meet");
    expect(pathAttrs(doc, doc.nodes.stretch as PathNode).svg.preserveAspectRatio).toBe("none");

    const svg = exportSVG(doc, "stretch").svg;
    expect(svg).toContain('preserveAspectRatio="none"');

    const html = renderHTML(doc, { rootId: "stretch" }).html;
    expect(html).toContain('preserveAspectRatio="none"');

    const dl = displayList(doc, new Map([["stretch", { x: 0, y: 120, w: 200, h: 100 }]]));
    expect(dl.paths).toContain(" none|");

    expect(outline(doc)).toContain("preserveAspectRatio=none");

    // Boolean operations honor non-uniform stretching: subtracting [160..220] trims the stretched 200×100 path to width 160 (whereas "meet" sits in [50..150]).
    const boolDoc = applyOps(doc, [
      { op: "create", node: { type: "rect", id: "cut", x: 160, y: 110, width: 60, height: 120, fill: "#ff0000" } },
    ]).doc;
    const combined = combinePathsOps(boolDoc, { operation: "subtract", ids: ["stretch", "cut"], id: "res" });
    const after = applyOps(boolDoc, combined.ops).doc;
    const res = after.nodes.res as PathNode;
    expect(Number(res.width)).toBeCloseTo(160, 1);
    expect(Number(res.height)).toBeCloseTo(100, 1);
  });
});
