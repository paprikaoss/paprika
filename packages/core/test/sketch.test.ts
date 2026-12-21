import { describe, expect, it } from "vitest";
import {
  applyOps,
  connectorAttrs,
  createDocument,
  diagramOps,
  parsePath,
  pathAttrs,
  shapeAttrs,
  sketchPath,
  sketchSeed,
  wasmFallbackRule,
  wasmPaintable,
} from "../src/index.js";

describe("sketch (hand-drawn style)", () => {
  it("produces deterministic output for the same seed and differs across seeds", () => {
    const d = "M0 0 L160 0 L160 80 L0 80 Z";
    const a = sketchPath(d, sketchSeed("box-1"), 1);
    const b = sketchPath(d, sketchSeed("box-1"), 1);
    const c = sketchPath(d, sketchSeed("box-2"), 1);
    expect(a).toBe(b);
    expect(a).not.toBe(d);
    expect(a).not.toBe(c);
    // Converted straight lines into cubic curves and remains a valid SVG path
    expect(a).toContain("C");
    expect(() => parsePath(a)).not.toThrow();
  });

  it("handles C, Q, A, Z commands and returns invalid paths unchanged", () => {
    const complex = "M10 10 C30 0 60 20 80 10 Q100 30 80 50 A20 15 0 0 1 40 50 Z";
    const sketched = sketchPath(complex, sketchSeed("complex-1"), 1.5);
    expect(sketched).not.toBe(complex);
    expect(() => parsePath(sketched)).not.toThrow();
    expect(sketchPath("not a path", 42, 1)).toBe("not a path");
    expect(sketchPath("", 42, 1)).toBe("");
  });

  it("wires handDrawn into shapeAttrs, connectorAttrs, pathAttrs, and wasmFallbackRule", () => {
    const base = createDocument("Sketch", "sk");
    const doc = applyOps(base, [
      { op: "create", node: { type: "shape", id: "sh", shape: "note", x: 0, y: 0, width: 160, height: 120, handDrawn: true, roughness: 1.4 } },
      { op: "create", node: { type: "shape", id: "sh2", shape: "rect", x: 240, y: 0, width: 160, height: 80, handDrawn: false } },
      { op: "create", node: { type: "connector", id: "co", from: { nodeId: "sh" }, to: { nodeId: "sh2" }, handDrawn: true } },
      { op: "create", node: { type: "path", id: "pa", x: 0, y: 200, width: 100, height: 100, d: "M0 0 L100 0 L100 100 Z", stroke: { color: "#111", width: 2 }, handDrawn: true, roughness: 1.8 } },
    ]).doc;

    const sh = doc.nodes.sh!;
    const sh2 = doc.nodes.sh2!;
    const co = doc.nodes.co!;
    const pa = doc.nodes.pa!;
    if (sh.type !== "shape" || sh2.type !== "shape" || co.type !== "connector" || pa.type !== "path") throw new Error("unexpected types");

    const sa = shapeAttrs(doc, sh);
    expect(sa.path.d).toContain("C");
    expect(sa.fold?.d).toContain("C");
    const saPlain = shapeAttrs(doc, sh2);
    expect(saPlain.path.d).not.toContain("C");

    const ca = connectorAttrs(doc, co);
    expect(ca.d).not.toBe(co.d);
    expect(ca.d).toContain("C");

    const paAttrs = pathAttrs(doc, pa);
    expect(paAttrs.path.d).not.toBe(pa.d);
    expect(paAttrs.path.d).toContain("C");

    expect(wasmPaintable(doc, pa)).toBe(false);
    expect(wasmFallbackRule(doc, pa)?.id).toBe("hand-drawn");
  });

  it("propagates diagram-level handDrawn and roughness in diagramOps", () => {
    const base = createDocument("Diag", "dg");
    const plan = diagramOps(base, {
      handDrawn: true,
      roughness: 1.5,
      nodes: [
        { id: "a", text: "A" },
        { id: "b", text: "B", handDrawn: false },
      ],
      edges: [{ from: "a", to: "b", id: "e1" }],
    });
    const doc = applyOps(base, plan.ops).doc;
    expect(doc.nodes.a).toMatchObject({ handDrawn: true, roughness: 1.5 });
    expect(doc.nodes.b).toMatchObject({ handDrawn: false, roughness: 1.5 });
    expect(doc.nodes.e1).toMatchObject({ handDrawn: true, roughness: 1.5 });
  });
});
