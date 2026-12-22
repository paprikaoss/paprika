import { applyOps, createDocument, type Node } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { collectSnapCandidates, preferHalfPixel, snapGrid, snapMove, snapResize, snapThreshold, snapVectorPoint, type SnapCandidate } from "./snap";

const cand = (id: string, x: number, y: number, width: number, height: number, extra: Partial<SnapCandidate> = {}): SnapCandidate => ({
  id,
  box: { x, y, width, height },
  parentId: "page",
  isSibling: true,
  ...extra,
});

describe("snapThreshold", () => {
  it("scales inversely with zoom and clamps to safe bounds", () => {
    expect(snapThreshold(1)).toBe(6);
    expect(snapThreshold(2)).toBe(3);
    expect(snapThreshold(0.5)).toBe(12);
    expect(snapThreshold(8)).toBe(1);
    expect(snapThreshold(0.1)).toBe(24);
  });
});

describe("snapMove", () => {
  it("snaps left edge to a sibling's left edge and emits a vertical guide with reference anchors", () => {
    const res = snapMove({ x: 67, y: 180, width: 120, height: 60 }, [cand("a", 64, 40, 200, 80)], 6);
    expect(res.dx).toBe(-3);
    expect(res.dy).toBe(0);
    expect(res.guides).toHaveLength(1);
    expect(res.guides[0]).toMatchObject({ axis: "x", value: 64, start: 40, end: 240 });
    expect(res.guides[0]!.anchors).toEqual([
      { x: 64, y: 40 },
      { x: 64, y: 120 },
    ]);
  });

  it("snaps horizontal and vertical centers simultaneously", () => {
    // Reference center is (200, 150); moving box is 100×60 so centered at (150, 120).
    const res = snapMove({ x: 153, y: 117, width: 100, height: 60 }, [cand("ref", 100, 100, 200, 100)], 6);
    expect(res.dx).toBe(-3);
    expect(res.dy).toBe(3);
    expect(res.guides.map((g) => `${g.axis}:${g.value}`)).toEqual(["x:200", "y:150"]);
  });

  it("snaps to container parent edges and center", () => {
    const parent = cand("frame", 0, 0, 400, 300, { isParent: true, isSibling: false });
    const res = snapMove({ x: 152, y: 103, width: 100, height: 100 }, [parent], 6);
    expect(res.dx).toBe(-2); // centerX 200
    expect(res.dy).toBe(-3); // centerY 150
    expect(res.guides).toHaveLength(2);
  });

  it("does not snap when beyond threshold", () => {
    const res = snapMove({ x: 80, y: 180, width: 120, height: 60 }, [cand("a", 64, 40, 200, 80)], 6);
    expect(res.dx).toBe(0);
    expect(res.dy).toBe(0);
    expect(res.guides).toHaveLength(0);
    expect(res.gaps).toHaveLength(0);
  });

  it("snaps to equal horizontal spacing between two siblings (L —gap— [M] —gap— R)", () => {
    // L: 0..100, R: 248..348, M width 100 -> equal gap is (248 - 100 - 100) / 2 = 24, so M.x = 124.
    const candidates = [cand("L", 0, 50, 100, 100), cand("R", 248, 50, 100, 100)];
    const res = snapMove({ x: 127, y: 52, width: 100, height: 100 }, candidates, 6);
    expect(res.dx).toBe(-3);
    expect(res.dy).toBe(-2); // top aligned too!
    expect(res.gaps).toHaveLength(2);
    expect(res.gaps[0]).toMatchObject({ axis: "x", from: 100, to: 124, distance: 24 });
    expect(res.gaps[1]).toMatchObject({ axis: "x", from: 224, to: 248, distance: 24 });
  });

  it("snaps to equal vertical spacing extending a sequence (A —16— B —16— [M])", () => {
    // A: y=0..40, B: y=56..96 (gap 16) -> M should snap to y=112.
    const candidates = [cand("A", 10, 0, 100, 40), cand("B", 10, 56, 100, 40)];
    const res = snapMove({ x: 12, y: 115, width: 100, height: 40 }, candidates, 6);
    expect(res.dx).toBe(-2);
    expect(res.dy).toBe(-3);
    expect(res.gaps).toHaveLength(2);
    expect(res.gaps[0]).toMatchObject({ axis: "y", from: 40, to: 56, distance: 16 });
    expect(res.gaps[1]).toMatchObject({ axis: "y", from: 96, to: 112, distance: 16 });
  });

  it("snaps to equal spacing before a sequence ([M] —20— B —20— C)", () => {
    // B: x=200..300, C: x=320..420 (gap 20) -> M (width 80) snaps to x=100 (end=180 -> 200).
    const candidates = [cand("B", 200, 0, 100, 80), cand("C", 320, 0, 100, 80)];
    const res = snapMove({ x: 97, y: 0, width: 80, height: 80 }, candidates, 6);
    expect(res.dx).toBe(3);
    expect(res.gaps).toHaveLength(2);
    expect(res.gaps[0]).toMatchObject({ axis: "x", from: 180, to: 200, distance: 20 });
    expect(res.gaps[1]).toMatchObject({ axis: "x", from: 300, to: 320, distance: 20 });
  });
});

describe("snapResize", () => {
  it("snaps SE moving edges to sibling right and bottom edges", () => {
    const candidates = [cand("head", 50, 20, 300, 40), cand("side", 400, 80, 120, 140)];
    // Proposed box: x=50, y=80, w=297 (right=347 vs 350), h=143 (bottom=223 vs 220).
    const res = snapResize({ x: 50, y: 80, width: 297, height: 143 }, "se", candidates, 6, null, 2);
    expect(res.box).toEqual({ x: 50, y: 80, width: 300, height: 140 });
    expect(res.guides.map((g) => `${g.axis}:${g.value}`)).toEqual(["x:350", "y:220"]);
  });

  it("preserves square lock when snapping during resize", () => {
    const candidates = [cand("ref", 100, 0, 200, 40)]; // right = 300
    // Resizing SE from (100, 100) with proposed 197×197 (right=297 -> snaps to 300 => w=200, h=200).
    const res = snapResize({ x: 100, y: 100, width: 197, height: 197 }, "se", candidates, 6, "square", 1);
    expect(res.box).toEqual({ x: 100, y: 100, width: 200, height: 200 });
    expect(res.guides.map((g) => `${g.axis}:${g.value}`)).toEqual(["x:300"]);
  });

  it("snaps moving right edge to match an equal horizontal gap", () => {
    // L: 0..100, box fixed left at 120 (gap=20), R: 260..360 -> right edge should snap to 240 (gap=20).
    const candidates = [cand("L", 0, 0, 100, 80), cand("R", 260, 0, 100, 80)];
    const res = snapResize({ x: 120, y: 0, width: 117, height: 80 }, "se", candidates, 6, null, 1.5);
    expect(res.box).toEqual({ x: 120, y: 0, width: 120, height: 80 });
    expect(res.gaps).toHaveLength(2);
    expect(res.gaps.every((g) => g.distance === 20)).toBe(true);
  });
});

describe("collectSnapCandidates", () => {
  it("excludes dragged nodes, their descendants, hidden nodes and connectors, and includes parent + siblings", () => {
    let doc = createDocument("d", "Doc");
    const pageId = "page";
    doc = applyOps(doc, [
      { op: "create", parentId: null, node: { id: pageId, type: "page", name: "Page 1" } as Node },
      { op: "create", parentId: pageId, node: { id: "frame", type: "frame", name: "F", x: 0, y: 0, width: 500, height: 400 } as Node },
      { op: "create", parentId: "frame", node: { id: "dragged", type: "frame", name: "D", x: 20, y: 20, width: 100, height: 100 } as Node },
      { op: "create", parentId: "dragged", node: { id: "child", type: "rect", name: "C", x: 5, y: 5, width: 20, height: 20 } as Node },
      { op: "create", parentId: "frame", node: { id: "sib", type: "rect", name: "S", x: 200, y: 20, width: 80, height: 80 } as Node },
      { op: "create", parentId: "frame", node: { id: "hidden", type: "rect", name: "H", x: 300, y: 20, width: 80, height: 80, visible: false } as Node },
      { op: "create", parentId: pageId, node: { id: "peer", type: "frame", name: "P", x: 600, y: 0, width: 200, height: 200 } as Node },
    ]).doc;

    const boxes: Record<string, { x: number; y: number; width: number; height: number; rotation: number }> = {
      frame: { x: 0, y: 0, width: 500, height: 400, rotation: 0 },
      dragged: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
      child: { x: 25, y: 25, width: 20, height: 20, rotation: 0 },
      sib: { x: 200, y: 20, width: 80, height: 80, rotation: 0 },
      hidden: { x: 300, y: 20, width: 80, height: 80, rotation: 0 },
      peer: { x: 600, y: 0, width: 200, height: 200, rotation: 0 },
    };

    const result = collectSnapCandidates(doc, pageId, new Set(["dragged"]), "frame", (id) => boxes[id] ?? null);
    expect(result.map((c) => `${c.id}:${c.isParent ? "P" : c.isSibling ? "S" : "G"}`)).toEqual(["frame:P", "sib:S", "peer:G"]);
  });
});

describe("snapGrid & preferHalfPixel", () => {
  it("snaps coordinates to integer or half-pixel increments without negative zero", () => {
    expect(snapGrid(12.3, 1)).toBe(12);
    expect(snapGrid(12.3, 0.5)).toBe(12.5);
    expect(snapGrid(12.74, 0.5)).toBe(12.5);
    expect(snapGrid(12.76, 0.5)).toBe(13);
    expect(Object.is(snapGrid(-0.1, 0.5), 0)).toBe(true);
    expect(snapGrid(12.345, 0)).toBe(12.345);
  });

  it("prefers half-pixel snapping for odd-width centered strokes", () => {
    expect(preferHalfPixel({ stroke: { color: "#000", width: 1 } })).toBe(true);
    expect(preferHalfPixel({ stroke: { color: "#000", width: 3, position: "center" } })).toBe(true);
    expect(preferHalfPixel({ stroke: { color: "#000", width: 2, position: "center" } })).toBe(false);
    expect(preferHalfPixel({ stroke: { color: "#000", width: 1, position: "inside" } })).toBe(false);
    expect(preferHalfPixel(undefined)).toBe(false);
  });
});

describe("snapVectorPoint", () => {
  it("snaps a dragged point to sibling anchors on the same path and emits alignment guides", () => {
    const anchors = [
      { x: 40, y: 10 },
      { x: 120, y: 80 },
    ];
    const res = snapVectorPoint({ x: 43, y: 78 }, { x: 100, y: 200 }, anchors, [], 6);
    expect(res.point).toEqual({ x: 40, y: 80 });
    expect(res.snappedX).toBe(true);
    expect(res.snappedY).toBe(true);
    expect(res.guides).toHaveLength(2);
    expect(res.guides[0]).toMatchObject({ axis: "x", value: 140, start: 210, end: 280 });
    expect(res.guides[1]).toMatchObject({ axis: "y", value: 280, start: 140, end: 220 });
  });

  it("snaps to sibling node edges/centers in world space and half-pixel grid on free axes", () => {
    const candidates = [cand("box", 200, 100, 100, 60)];
    const res = snapVectorPoint({ x: 147.2, y: 42.3 }, { x: 100, y: 100 }, [], candidates, 6, { halfPixel: true });
    expect(res.point).toEqual({ x: 150, y: 42.5 });
    expect(res.snappedX).toBe(true);
    expect(res.snappedY).toBe(false);
    expect(res.guides).toHaveLength(1);
    expect(res.guides[0]).toMatchObject({ axis: "x", value: 250 });
  });

  it("returns raw point and no guides when snapping is disabled", () => {
    const res = snapVectorPoint({ x: 42.37, y: 18.62 }, { x: 0, y: 0 }, [{ x: 42, y: 19 }], [], 6, { enabled: false });
    expect(res.point).toEqual({ x: 42.37, y: 18.62 });
    expect(res.guides).toEqual([]);
    expect(res.snappedX).toBe(false);
    expect(res.snappedY).toBe(false);
  });
});
