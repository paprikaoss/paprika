import type { Document } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { centerPlan, combinableSelection, combinePathsPlan, convertToFramePlan, convertToFrameTarget, convertToPathPlan, deletePlan, duplicatePlan, escapeSelection, groupPlan, nudgePlan, rememberNudges, selectAllIds, stepFontSizePlan, stepFontWeightPlan, toggleBoldPlan, toggleItalicPlan, ungroupPlan, wrapPlan } from "./selection-ops";

const n = (id: string, type: string, parentId: string, extra: Record<string, unknown> = {}) => ({ id, name: id, type, parentId, visible: true, locked: false, x: 5, y: 6, width: 10, height: 10, rotation: 0, opacity: 1, ...extra });
const doc = {
  format: "paprika/1",
  id: "d",
  name: "d",
  tokens: {},
  rootIds: ["p"],
  nodes: {
    p: { id: "p", name: "P", type: "page", parentId: null, children: ["f", "g"] },
    f: n("f", "frame", "p", { children: ["r1", "r2"] }),
    r1: n("r1", "rect", "f"),
    r2: n("r2", "rect", "f", { locked: true }),
    g: n("g", "group", "p", { children: ["r3"] }),
    r3: n("r3", "rect", "g"),
  },
} as unknown as Document;
let counter = 0;
const ids = () => `new${++counter}`;

describe("selection ops", () => {
  it("groups, wraps and ungroups with an op that names the new id, and selects it", () => {
    expect(groupPlan(doc, ["r1"], () => "G")).toEqual({ ops: [{ op: "group", ids: ["r1"], id: "G" }], label: "group", select: ["G"] });
    expect(wrapPlan(doc, ["r1", "r2"], () => "W")).toMatchObject({ ops: [{ op: "wrap", ids: ["r1", "r2"], id: "W" }], select: ["W"] });
    expect(ungroupPlan(doc, ["g"])).toMatchObject({ ops: [{ op: "ungroup", ids: ["g"] }], label: "ungroup", select: ["r3"] });
    expect(ungroupPlan(doc, ["f"])).toBeNull();
    expect(groupPlan(doc, [])).toBeNull();
  });

  it("reports what the core refuses instead of throwing", () => {
    expect(groupPlan(doc, ["p"])).toBeNull();
    const refused = groupPlan(doc, ["f", "r1"]);
    expect(refused === null || "error" in refused || "ops" in refused).toBe(true);
  });

  it("duplicates 20 px down and right, right after the original, deep, with new ids", () => {
    counter = 0;
    const plan = duplicatePlan(doc, ["f"], ids);
    expect(plan && "ops" in plan).toBe(true);
    if (!plan || !("ops" in plan)) return;
    const op = plan.ops[0] as { op: string; node: { x: number; y: number; id: string; children: { id: string }[] }; parentId: string; index: number };
    expect(op).toMatchObject({ op: "create", parentId: "p", index: 1 });
    expect(op.node).toMatchObject({ x: 25, y: 26 });
    expect(op.node.children.map((c) => c.id)).toEqual(["new2", "new3"]);
    expect(plan.select).toEqual([op.node.id]);
  });

  it("deletes the top layers only and clears the selection", () => {
    expect(deletePlan(doc, ["f", "r1", "r3"])).toEqual({ ops: [{ op: "delete", id: "f" }, { op: "delete", id: "r3" }], label: "delete", select: [] });
    expect(deletePlan(doc, ["p"])).toBeNull();
  });

  it("moves by the step, leaving locked layers and connectors", () => {
    expect(nudgePlan(doc, ["r1", "r2"], 10, -1)).toEqual({ ops: [{ op: "update", id: "r1", props: { x: 15, y: 5 } }], label: "nudge" });
    expect(nudgePlan(doc, ["r2"], 1, 0)).toBeNull();
  });

  it("adds up a held key: the next step starts where the previous went while the document still shows the old place", () => {
    const first = nudgePlan(doc, ["r1"], 1, 0, undefined, 7);
    expect(first?.ops).toEqual([{ op: "update", id: "r1", props: { x: 6, y: 6 } }]);
    const pending = rememberNudges(doc, first!, 7);
    const second = nudgePlan(doc, ["r1"], 1, 0, pending, 7);
    expect(second?.ops).toEqual([{ op: "update", id: "r1", props: { x: 7, y: 6 } }]);
    const third = nudgePlan(doc, ["r1"], 1, 0, rememberNudges(doc, second!, 7, pending), 7);
    expect(third?.ops).toEqual([{ op: "update", id: "r1", props: { x: 8, y: 6 } }]);
  });

  it("forgets the pending move once any delta arrives (another version) or the node is elsewhere", () => {
    const first = nudgePlan(doc, ["r1"], 1, 0, undefined, 7)!;
    const pending = rememberNudges(doc, first, 7);
    expect(nudgePlan(doc, ["r1"], 1, 0, pending, 8)?.ops).toEqual([{ op: "update", id: "r1", props: { x: 6, y: 6 } }]);
    const moved = { ...doc, nodes: { ...doc.nodes, r1: { ...doc.nodes.r1, x: 40 } } } as unknown as Document;
    expect(nudgePlan(moved, ["r1"], 1, 0, pending, 7)?.ops).toEqual([{ op: "update", id: "r1", props: { x: 41, y: 6 } }]);
  });

  it("selects all next to the selection or on the page, and Esc goes up to the parent unless it is the page", () => {
    expect(selectAllIds(doc, ["r1"], "p")).toEqual(["r1", "r2"]);
    expect(selectAllIds(doc, [], "p")).toEqual(["f", "g"]);
    expect(selectAllIds(doc, ["f"], "p")).toEqual(["f", "g"]);
    expect(escapeSelection(doc, ["r1"])).toEqual(["f"]);
    expect(escapeSelection(doc, ["f"])).toEqual([]);
    expect(escapeSelection(doc, [])).toEqual([]);
  });

  it("centers a frame's content (and says whether it was already) and converts a rect to a path", () => {
    expect(centerPlan(doc, ["f"]).plan?.label).toBe("center");
    expect(centerPlan(doc, ["r1"]).plan).toBeNull();
    expect(convertToPathPlan(doc, ["r1"])).toMatchObject({ ops: [{ op: "convert_to_path", ids: ["r1"] }] });
    expect(convertToPathPlan(doc, ["f"])).toBeNull();
  });

  it("converts the first rectangle, oval or path to a frame, and not a copy inside an instance", () => {
    const shapes = {
      ...doc,
      nodes: {
        ...doc.nodes,
        f: { ...doc.nodes.f, children: ["r1", "r2", "o", "s"] },
        o: n("o", "ellipse", "f"),
        s: n("s", "path", "f", { d: "M0 0L10 10" }),
        c: n("c", "rect", "f", { sourceId: "r1" }),
      },
    } as unknown as Document;
    expect(convertToFramePlan(shapes, ["o"])).toEqual({ ops: [{ op: "convert_to_frame", id: "o" }], label: "toFrame", select: ["o"] });
    expect(convertToFramePlan(shapes, ["f", "s"])).toMatchObject({ ops: [{ op: "convert_to_frame", id: "s" }] });
    expect(convertToFramePlan(shapes, ["f"])).toBeNull();
    expect(convertToFrameTarget(shapes, ["f"])).toBeNull();
    expect(convertToFrameTarget(shapes, ["c"])).toEqual({ id: "c", copy: true });
    expect(convertToFramePlan(shapes, ["c"])).toBeNull();
  });

  it("plans boolean combine_paths for 2+ combinable same-parent shapes and returns an error on empty result", () => {
    const shapes = {
      ...doc,
      nodes: {
        ...doc.nodes,
        f: { ...doc.nodes.f, children: ["r1", "r2", "far"] },
        r1: n("r1", "rect", "f", { x: 0, y: 0, width: 40, height: 40 }),
        r2: n("r2", "rect", "f", { x: 20, y: 0, width: 40, height: 40 }),
        far: n("far", "rect", "f", { x: 200, y: 200, width: 20, height: 20 }),
      },
    } as unknown as Document;
    expect(combinableSelection(shapes, ["r1", "r2"])).toEqual(["r1", "r2"]);
    expect(combinableSelection(shapes, ["r1"])).toBeNull();
    expect(combinableSelection(shapes, ["r1", "g"])).toBeNull();
    expect(combinePathsPlan(shapes, ["r1", "r2"], "union", () => "u1")).toEqual({
      ops: [{ op: "combine_paths", ids: ["r1", "r2"], operation: "union", id: "u1" }],
      label: "combineUnion",
      select: ["u1"],
    });
    expect(combinePathsPlan(shapes, ["r1", "far"], "intersect", () => "i1")).toMatchObject({
      error: expect.stringMatching(/empty path/i),
    });
  });

  it("plans text shortcuts (bold, italic, size and weight steps) on unlocked text and shape nodes", () => {
    const typed = {
      ...doc,
      nodes: {
        ...doc.nodes,
        f: { ...doc.nodes.f, children: ["t1", "t2", "sh", "lockedText", "r1"] },
        t1: n("t1", "text", "f", { text: "Hello", fontSize: 16, fontWeight: 400 }),
        t2: n("t2", "text", "f", { text: "Bold", fontSize: 20, fontWeight: 700, fontStyle: "italic" }),
        sh: n("sh", "shape", "f", { shape: "rect", text: "Box", fontSize: 14, fontWeight: 500 }),
        lockedText: n("lockedText", "text", "f", { text: "Locked", locked: true, fontSize: 16, fontWeight: 400 }),
      },
    } as unknown as Document;

    expect(toggleBoldPlan(typed, ["r1"])).toBeNull();
    expect(toggleBoldPlan(typed, ["lockedText"])).toBeNull();
    expect(toggleBoldPlan(typed, ["t1", "sh"])).toEqual({
      ops: [
        { op: "update", id: "t1", props: { fontWeight: 700 } },
        { op: "update", id: "sh", props: { fontWeight: 700 } },
      ],
      label: "toggleBold",
    });
    expect(toggleBoldPlan(typed, ["t2"])).toEqual({
      ops: [{ op: "update", id: "t2", props: { fontWeight: 400 } }],
      label: "toggleBold",
    });
    expect(toggleItalicPlan(typed, ["t1"])).toEqual({
      ops: [{ op: "update", id: "t1", props: { fontStyle: "italic" } }],
      label: "toggleItalic",
    });
    expect(toggleItalicPlan(typed, ["t2"])).toEqual({
      ops: [{ op: "update", id: "t2", props: { fontStyle: null } }],
      label: "toggleItalic",
    });
    expect(stepFontSizePlan(typed, ["t1", "sh"], 2)).toEqual({
      ops: [
        { op: "update", id: "t1", props: { fontSize: 18 } },
        { op: "update", id: "sh", props: { fontSize: 16 } },
      ],
      label: "stepFontSize",
    });
    expect(stepFontWeightPlan(typed, ["t1", "t2"], 100)).toEqual({
      ops: [
        { op: "update", id: "t1", props: { fontWeight: 500 } },
        { op: "update", id: "t2", props: { fontWeight: 800 } },
      ],
      label: "stepFontWeight",
    });
    expect(stepFontWeightPlan(typed, ["t2"], 300)).toEqual({
      ops: [{ op: "update", id: "t2", props: { fontWeight: 900 } }],
      label: "stepFontWeight",
    });
  });

  it("groups sprites and preserves sprite layers on duplicate while omitting children on sprite instances", () => {
    let seq = 0;
    const withSprites = {
      ...doc,
      nodes: {
        ...doc.nodes,
        p: { ...doc.nodes.p, children: ["f", "g", "sp1", "sp2", "spInst"] },
        sp1: n("sp1", "sprite", "p", { x: 0, y: 0, width: 32, height: 32, component: true, children: ["sl1"] }),
        sl1: { id: "sl1", type: "sprite_layer", name: "Base", parentId: "sp1", opacity: 1, visible: true, locked: false, cels: {} },
        sp2: n("sp2", "sprite", "p", { x: 40, y: 0, width: 32, height: 32, children: ["sl2"] }),
        sl2: { id: "sl2", type: "sprite_layer", name: "Base", parentId: "sp2", opacity: 1, visible: true, locked: false, cels: {} },
        spInst: n("spInst", "sprite", "p", { x: 80, y: 0, width: 32, height: 32, instanceOf: "sp1", children: ["slCopy"] }),
        slCopy: { id: "slCopy", type: "sprite_layer", name: "Base", parentId: "spInst", sourceId: "sl1", opacity: 1, visible: true, locked: false, cels: {} },
      },
    } as unknown as Document;
    expect(groupPlan(withSprites, ["sp1", "sp2"], () => "gSprites")).toEqual({
      ops: [{ op: "group", ids: ["sp1", "sp2"], id: "gSprites" }],
      label: "group",
      select: ["gSprites"],
    });
    const dupSprite = duplicatePlan(withSprites, ["sp2"], () => `copy${++seq}`);
    expect(dupSprite).toMatchObject({
      ops: [{ op: "create", parentId: "p", node: { type: "sprite", id: "copy1", children: [{ type: "sprite_layer", id: "copy2" }] } }],
      select: ["copy1"],
    });
    const dupInst = duplicatePlan(withSprites, ["spInst"], () => `inst${++seq}`);
    expect(dupInst && "ops" in dupInst && dupInst.ops[0]?.op === "create" ? (dupInst.ops[0].node as { children?: unknown }).children : "missing").toBeUndefined();
  });
});
