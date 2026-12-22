import { describe, expect, it } from "vitest";
import {
  applyOps,
  compileVectorNetwork,
  createDocument,
  mirrorOps,
  mirrorPathD,
  parsePath,
  shapeBuilderInspect,
  shapeBuilderOps,
  type PathNode,
} from "../src/index.js";

describe("vector networks", () => {
  it("compiles closed regions plus branching T-junctions and bezier tangents to canonical SVG d", () => {
    const d = compileVectorNetwork({
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
        { x: 50, y: 50 },
        { x: 140, y: 50 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 },
        { start: 4, end: 1, tangentStart: { x: 15, y: -10 }, tangentEnd: { x: -10, y: 15 } },
        { start: 4, end: 5 },
      ],
      regions: [{ loops: [[0, 1, 2, 3]] }],
    });
    expect(d).toContain("Z");
    expect(d).toContain("C");
    expect(() => parsePath(d)).not.toThrow();
  });

  it("auto-compiles and normalizes path.network on applyOps create and update", () => {
    const base = createDocument("Net", "n");
    const created = applyOps(base, [
      {
        op: "create",
        node: {
          type: "path",
          id: "vn1",
          x: 10,
          y: 20,
          network: {
            vertices: [
              { x: 20, y: 30 },
              { x: 120, y: 30 },
              { x: 70, y: 110 },
            ],
            segments: [
              { start: 0, end: 1 },
              { start: 1, end: 2 },
              { start: 2, end: 0 },
            ],
          },
        } as unknown as Parameters<typeof applyOps>[1][number] extends { op: "create"; node: infer N } ? N : never,
      },
    ]).doc;
    const vn1 = created.nodes.vn1 as PathNode;
    expect(vn1.x).toBe(30);
    expect(vn1.y).toBe(50);
    expect(vn1.width).toBe(100);
    expect(vn1.height).toBe(80);
    expect(vn1.d).toBe("M0 0 L100 0 L50 80 L0 0 Z");
    expect(vn1.network?.vertices[0]).toEqual({ x: 0, y: 0 });

    const updated = applyOps(created, [
      {
        op: "update",
        id: "vn1",
        props: {
          network: {
            vertices: [
              { x: 0, y: 0 },
              { x: 60, y: 0 },
              { x: 30, y: 40 },
            ],
            segments: [
              { start: 0, end: 1 },
              { start: 1, end: 2 },
              { start: 2, end: 0 },
            ],
          },
        },
      },
    ]).doc;
    expect((updated.nodes.vn1 as PathNode).d).toBe("M0 0 L60 0 L30 40 L0 0 Z");
    expect((updated.nodes.vn1 as PathNode).width).toBe(60);
  });

  it("rejects out-of-range segment indices in schema validation", () => {
    const base = createDocument("BadNet", "bn");
    expect(() =>
      applyOps(base, [
        {
          op: "create",
          node: {
            type: "path",
            id: "bad",
            d: "M0 0 L10 10",
            network: {
              vertices: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
              segments: [{ start: 0, end: 5 }],
            },
          },
        },
      ]),
    ).toThrow(/out of range/);
  });
});

describe("mirrorOps", () => {
  it("flips paths (including arcs), rotations, and child order in place and with copy: true", () => {
    const base = createDocument("Mirror", "m");
    const doc = applyOps(base, [
      {
        op: "create",
        node: {
          type: "path",
          id: "arrow",
          x: 10,
          y: 20,
          width: 40,
          height: 20,
          rotation: 15,
          d: "M0 10 L30 10 A10 10 0 0 1 40 20",
        },
      },
      {
        op: "create",
        node: {
          type: "frame",
          id: "row",
          x: 0,
          y: 100,
          width: 200,
          height: 50,
          layout: { mode: "row", gap: 8, padding: 0 },
          children: [
            { type: "rect", id: "c1", width: 40, height: 40 },
            { type: "rect", id: "c2", width: 40, height: 40 },
          ],
        },
      },
    ]).doc;

    const flipped = mirrorPathD("M0 10 L30 10 A10 10 0 0 1 40 20", "horizontal", 40, 20);
    expect(flipped).toBe("M40 10 L10 10 A10 10 0 0 0 0 20");

    const inPlace = mirrorOps(doc, ["arrow"], { axis: "horizontal" });
    const d1 = applyOps(doc, inPlace.ops).doc;
    expect((d1.nodes.arrow as PathNode).d).toBe("M40 10 L10 10 A10 10 0 0 0 0 20");
    expect((d1.nodes.arrow as PathNode).rotation).toBe(-15);

    const copied = mirrorOps(doc, ["arrow"], { axis: "horizontal", copy: true, gap: 10 });
    const d2 = applyOps(doc, copied.ops).doc;
    expect(copied.ids).toHaveLength(1);
    const copyNode = d2.nodes[copied.ids[0]!] as PathNode;
    // Original x=10, w=40 => maxX=50 => copy.x = 50 + 10 + 0 = 60
    expect(copyNode.x).toBe(60);
    expect(copyNode.y).toBe(20);
    expect(copyNode.d).toBe("M40 10 L10 10 A10 10 0 0 0 0 20");

    const rowFlip = mirrorOps(doc, ["row"], { axis: "horizontal" });
    const d3 = applyOps(doc, rowFlip.ops).doc;
    expect((d3.nodes.row as { children: string[] }).children).toEqual(["c2", "c1"]);
  });
});

describe("shapeBuilder", () => {
  it("decomposes two overlapping rects into 3 elementary regions and merges or splits selected ones", () => {
    const base = createDocument("SB", "sb");
    const doc = applyOps(base, [
      { op: "create", node: { type: "rect", id: "a", x: 0, y: 0, width: 100, height: 100, fill: "#ef4444" } },
      { op: "create", node: { type: "rect", id: "b", x: 50, y: 0, width: 100, height: 100, fill: "#3b82f6" } },
    ]).doc;

    const info = shapeBuilderInspect(doc, ["a", "b"]);
    expect(info.total).toBe(3);
    // Sorted left-to-right at y=0: [0..50] (a), [50..100] (a+b), [100..150] (b)
    expect(info.regions.map((r) => r.sources)).toEqual([["a"], ["a", "b"], ["b"]]);
    expect(info.regions.map((r) => r.area)).toEqual([5000, 5000, 5000]);

    // Remove the middle overlap (index 1), merge remaining two into one path
    const plan = shapeBuilderOps(doc, { ids: ["a", "b"], remove: [1], merge: true, name: "Split" });
    const built = applyOps(doc, plan.ops).doc;
    expect(built.nodes.a).toBeUndefined();
    expect(built.nodes.b).toBeUndefined();
    expect(plan.created).toHaveLength(1);
    const out = built.nodes[plan.created[0]!] as PathNode;
    expect(out.type).toBe("path");
    expect(out.width).toBe(150);
    expect(out.height).toBe(100);

    // Extract regions individually (merge: false, keepSources: true)
    const pieces = shapeBuilderOps(doc, { ids: ["a", "b"], keep: [0, 1], merge: false, keepSources: true });
    const dPieces = applyOps(doc, pieces.ops).doc;
    expect(pieces.created).toHaveLength(2);
    expect(dPieces.nodes.a).toBeDefined();
    expect(dPieces.nodes[pieces.created[0]!]?.type).toBe("path");

    // Merge two adjacent regions (0 and 1): shared vertical edge cancels cleanly -> single 100x100 square
    const mergedAdj = shapeBuilderOps(doc, { ids: ["a", "b"], keep: [0, 1], merge: true, keepSources: true });
    const dAdj = applyOps(doc, mergedAdj.ops).doc;
    const adjPath = dAdj.nodes[mergedAdj.created[0]!] as PathNode;
    expect(adjPath.width).toBe(100);
    expect(adjPath.height).toBe(100);
  });

  it("handles concentric shapes with holes cleanly", () => {
    const base = createDocument("Ring", "rg");
    const doc = applyOps(base, [
      { op: "create", node: { type: "rect", id: "outer", x: 0, y: 0, width: 100, height: 100, fill: "#111" } },
      { op: "create", node: { type: "rect", id: "inner", x: 20, y: 20, width: 60, height: 60, fill: "#fff" } },
    ]).doc;
    const info = shapeBuilderInspect(doc, ["outer", "inner"]);
    expect(info.total).toBe(2);
    expect(info.regions.map((r) => ({ area: r.area, sources: r.sources }))).toEqual([
      { area: 6400, sources: ["outer"] },
      { area: 3600, sources: ["outer", "inner"] },
    ]);
  });
});
