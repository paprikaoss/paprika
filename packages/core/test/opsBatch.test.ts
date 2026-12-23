import { describe, expect, it } from "vitest";
import {
  CANONICAL_OPS,
  History,
  MAX_COLLECTED_ERRORS,
  MAX_CREATED_NODES,
  MAX_EXPANDED_OPS,
  MAX_OPS,
  OpError,
  applyOps,
  createDocument,
  validateOps,
  type Op,
} from "../src/index.js";

describe("canonical ops unification & legacy aliases", () => {
  it("exports exactly 16 canonical ops", () => {
    expect(CANONICAL_OPS).toHaveLength(16);
    expect(new Set(CANONICAL_OPS).size).toBe(16);
  });

  it("unifies group (group/wrap/ungroup) and keeps legacy wrap/ungroup aliases", () => {
    const base = applyOps(createDocument("g"), [
      { op: "create", node: { type: "rect", id: "r1", x: 10, y: 10, width: 40, height: 40 } },
      { op: "create", node: { type: "rect", id: "r2", x: 60, y: 10, width: 40, height: 40 } },
    ]).doc;

    const grouped = applyOps(base, [{ op: "group", ids: ["r1", "r2"], id: "g1", name: "Pair" }]);
    expect(grouped.doc.nodes.g1?.type).toBe("group");
    const ungrouped = applyOps(grouped.doc, [{ op: "group", action: "ungroup", ids: ["g1"] }]);
    expect(ungrouped.doc.nodes.g1).toBeUndefined();
    expect(ungrouped.doc.nodes.r1?.parentId).toBeNull();

    const wrapped = applyOps(base, [{ op: "group", action: "wrap", ids: ["r1", "r2"], id: "f1" }]);
    expect(wrapped.doc.nodes.f1?.type).toBe("frame");
    expect(wrapped.doc.nodes.r1?.parentId).toBe("f1");

    // Legacy aliases still work identically
    const legacyWrap = applyOps(base, [{ op: "wrap", ids: ["r1", "r2"], id: "f1" }]);
    expect(legacyWrap.doc).toEqual(wrapped.doc);
    const legacyUngroup = applyOps(grouped.doc, [{ op: "ungroup", ids: ["g1"] }]);
    expect(legacyUngroup.doc).toEqual(ungrouped.doc);
  });

  it("unifies arrange (align/distribute) and rejects mismatched fields", () => {
    const base = applyOps(createDocument("a"), [
      { op: "create", node: { type: "rect", id: "r1", x: 0, y: 0, width: 20, height: 20 } },
      { op: "create", node: { type: "rect", id: "r2", x: 10, y: 30, width: 20, height: 20 } },
      { op: "create", node: { type: "rect", id: "r3", x: 100, y: 60, width: 20, height: 20 } },
    ]).doc;

    const aligned = applyOps(base, [{ op: "arrange", action: "align", ids: ["r1", "r2"], edge: "left" }]);
    const legacyAligned = applyOps(base, [{ op: "align", ids: ["r1", "r2"], edge: "left" }]);
    expect(aligned.doc).toEqual(legacyAligned.doc);

    const distributed = applyOps(base, [{ op: "arrange", action: "distribute", ids: ["r1", "r2", "r3"], axis: "horizontal" }]);
    const legacyDist = applyOps(base, [{ op: "distribute", ids: ["r1", "r2", "r3"], axis: "horizontal" }]);
    expect(distributed.doc).toEqual(legacyDist.doc);

    expect(() => applyOps(base, [{ op: "arrange", action: "align", ids: ["r1", "r2"], axis: "horizontal" }])).toThrow(OpError);
    expect(() => applyOps(base, [{ op: "arrange", action: "distribute", ids: ["r1", "r2"], axis: "horizontal" }])).toThrow(OpError);
  });

  it("unifies detach (instances/tokens) and keeps detach_tokens alias", () => {
    const base = applyOps(createDocument("d"), [
      { op: "set_tokens", tokens: { brand: "#112233" } },
      { op: "create", node: { type: "rect", id: "r1", width: 40, height: 40, fill: "$brand" } },
      { op: "create", node: { type: "frame", id: "comp", component: true, width: 80, height: 40 } },
      { op: "create", node: { type: "frame", id: "inst", instanceOf: "comp" } },
    ]).doc;

    const detTok = applyOps(base, [{ op: "detach", target: "tokens", ids: ["r1"], fields: ["fill"] }]);
    expect((detTok.doc.nodes.r1 as { fill?: string }).fill).toBe("#112233");
    const legacyDetTok = applyOps(base, [{ op: "detach_tokens", ids: ["r1"], fields: ["fill"] }]);
    expect(legacyDetTok.doc).toEqual(detTok.doc);

    const detInst = applyOps(base, [{ op: "detach", ids: ["inst"] }]);
    expect((detInst.doc.nodes.inst as { instanceOf?: string }).instanceOf).toBeUndefined();
  });

  it("unifies convert (path/frame/shape) with clean undo round-trip", () => {
    const h = new History(createDocument("c"));
    h.apply([{ op: "create", node: { type: "rect", id: "r1", width: 80, height: 40, fill: "#224466" } }], "agent", "init");

    h.apply([{ op: "convert", to: "frame", id: "r1" }], "agent", "to-frame");
    expect(h.doc.nodes.r1?.type).toBe("frame");
    h.undo();
    expect(h.doc.nodes.r1?.type).toBe("rect");

    h.apply([{ op: "convert", to: "frame", id: "r1" }], "agent", "to-frame-2");
    h.apply([{ op: "convert", to: "shape", id: "r1", shape: "rect" }], "agent", "to-shape");
    expect(h.doc.nodes.r1?.type).toBe("rect");
    h.undo();
    expect(h.doc.nodes.r1?.type).toBe("frame");

    h.apply([{ op: "convert", to: "shape", id: "r1", shape: "rect" }], "agent", "back");
    h.apply([{ op: "convert", to: "path", ids: ["r1"] }], "agent", "to-path");
    expect(h.doc.nodes.r1?.type).toBe("path");
  });

  it("unifies update_document across name/assets/fonts/designSystem with null-delete & undo", () => {
    const h = new History(createDocument("Old"));
    h.apply(
      [
        {
          op: "update_document",
          name: "New Name",
          assets: { hero: "data:image/png;base64,iVBORw0KGgo=" },
          fonts: { Custom: { family: "Custom", format: "woff2", src: "data:font/woff2;base64,AAAA" } },
          designSystem: { pages: ["p1"] },
        },
      ],
      "agent",
      "doc-meta",
    );
    expect(h.doc.name).toBe("New Name");
    expect(h.doc.assets?.hero).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(h.doc.fonts?.Custom?.family).toBe("Custom");
    expect(h.doc.designSystem?.pages).toEqual(["p1"]);

    // Null-delete assets & designSystem
    h.apply([{ op: "update_document", assets: { hero: null }, designSystem: null }], "agent", "clear");
    expect(h.doc.assets).toBeUndefined();
    expect(h.doc.designSystem).toBeUndefined();
    expect(h.doc.name).toBe("New Name");

    h.undo();
    expect(h.doc.assets?.hero).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(h.doc.designSystem?.pages).toEqual(["p1"]);

    // Empty update_document fails
    expect(() => applyOps(h.doc, [{ op: "update_document" }])).toThrow(OpError);
  });

  it("supports bulk update { ids }, bulk delete { ids, ignoreMissing }, and reveal { kind: 'all' }", () => {
    const base = applyOps(createDocument("bulk"), [
      { op: "create", node: { type: "rect", id: "r1", width: 20, height: 20, visible: false } },
      { op: "create", node: { type: "rect", id: "r2", width: 20, height: 20, locked: true } },
      { op: "create", node: { type: "rect", id: "r3", width: 20, height: 20 } },
    ]).doc;

    const updated = applyOps(base, [{ op: "update", ids: ["r1", "r2"], props: { opacity: 0.4 } }]);
    expect(updated.doc.nodes.r1?.opacity).toBe(0.4);
    expect(updated.doc.nodes.r2?.opacity).toBe(0.4);

    const revealed = applyOps(updated.doc, [{ op: "reveal", kind: "all" }]);
    expect(revealed.doc.nodes.r1?.visible).toBe(true);
    expect(revealed.doc.nodes.r2?.locked).toBe(false);

    const deleted = applyOps(revealed.doc, [{ op: "delete", ids: ["r1", "nope", "r3"], ignoreMissing: true }]);
    expect(deleted.doc.nodes.r1).toBeUndefined();
    expect(deleted.doc.nodes.r3).toBeUndefined();
    expect(deleted.doc.nodes.r2).toBeDefined();

    // Without ignoreMissing, missing node fails
    expect(() => applyOps(revealed.doc, [{ op: "delete", ids: ["r1", "nope"] }])).toThrow(OpError);
  });
});

describe("symbolic $ref resolution", () => {
  it("resolves $ref across create, nested children, update, move, connector, group, instance & history", () => {
    const h = new History(createDocument("refs"));
    const res = h.apply(
      [
        {
          op: "create",
          ref: "card",
          node: {
            type: "frame",
            width: 300,
            height: 200,
            children: [{ type: "rect", ref: "box", x: 10, y: 10, width: 40, height: 40 }],
          },
        },
        { op: "create", ref: "title", parentId: "$ref:card", node: { type: "text", x: 60, y: 10, text: "Hello" } },
        { op: "update", ids: ["$ref:box", "$ref:title"], props: { opacity: 0.75 } },
        {
          op: "create",
          ref: "arrow",
          parentId: "$ref:card",
          node: { type: "connector", from: { nodeId: "$ref:box" }, to: { nodeId: "$ref:title" } },
        },
        { op: "group", ref: "pair", ids: ["$ref:box", "$ref:title"], name: "Pair" },
      ],
      "agent",
      "build-card",
    );

    expect(res.refs).toBeDefined();
    const cardId = res.refs!.card!;
    const boxId = res.refs!.box!;
    const titleId = res.refs!.title!;
    const pairId = res.refs!.pair!;
    expect(h.doc.nodes[cardId]?.type).toBe("frame");
    expect(h.doc.nodes[boxId]?.opacity).toBe(0.75);
    expect(h.doc.nodes[titleId]?.opacity).toBe(0.75);
    expect(h.doc.nodes[pairId]?.type).toBe("group");
    expect(h.doc.nodes[boxId]?.parentId).toBe(pairId);

    // History stores resolved concrete IDs (no $ref: strings left)
    const entryJson = JSON.stringify(h.entries()[0]!.ops);
    expect(entryJson).not.toContain("$ref:");
    expect(entryJson).toContain(cardId);

    // Undo and redo round-trip cleanly
    h.undo();
    expect(Object.keys(h.doc.nodes)).toHaveLength(0);
    h.redo();
    expect(h.doc.nodes[pairId]?.type).toBe("group");
  });

  it("reports structured errors for unresolved, duplicate, and conflicting refs", () => {
    const doc = createDocument("ref-err");
    try {
      applyOps(doc, [
        { op: "create", ref: "a", node: { type: "rect", width: 10, height: 10 } },
        { op: "update", id: "$ref:missing", props: { opacity: 0.5 } },
      ]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      const oe = e as OpError;
      expect(oe.opIndex).toBe(1);
      expect(oe.code).toBe("unresolved_ref");
      expect(oe.suggestion).toContain("a");
    }

    expect(() =>
      applyOps(doc, [
        { op: "create", ref: "dup", node: { type: "rect", width: 10, height: 10 } },
        { op: "create", ref: "dup", node: { type: "rect", width: 10, height: 10 } },
      ]),
    ).toThrow(/already declared/);

    expect(() =>
      applyOps(doc, [{ op: "create", ref: "a", node: { type: "rect", ref: "b", width: 10, height: 10 } }]),
    ).toThrow(/conflicting refs/);
  });
});

describe("structured OpError, field hints, attribution & multi-error collection", () => {
  it("suggests aliases, layout subfields, and Levenshtein typos on unknown fields", () => {
    const doc = createDocument("hints");

    const checkHint = (ops: Op[], expectedSuggestion: string, expectedField: string) => {
      try {
        applyOps(doc, ops);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(OpError);
        const oe = e as OpError;
        const d = oe.details()[0]!;
        expect(d.code).toBe("unknown_field");
        expect(d.field).toBe(expectedField);
        expect(d.suggestion).toBe(`did you mean "${expectedSuggestion}"?`);
        expect(oe.message).toContain(`unknown fields for `);
      }
    };

    checkHint([{ op: "create", node: { type: "rect", width: 10, height: 10, cornerRadius: 8 } }], "radius", "cornerRadius");
    checkHint([{ op: "create", node: { type: "frame", width: 100, height: 100, align: "center" } }], "layout.align", "align");
    checkHint([{ op: "create", node: { type: "rect", width: 10, height: 10, background: "#fff" } }], "fill", "background");
    checkHint([{ op: "create", node: { type: "rect", width: 10, height: 10, opacit: 0.5 } }], "opacity", "opacit");
  });

  it("attributes post-tx invariant failures to the offending op via lastOpByNode", () => {
    const base = applyOps(createDocument("attr"), [
      { op: "create", node: { type: "rect", id: "ok", width: 10, height: 10 } },
    ]).doc;

    // Op 0 creates an image referencing a missing asset; op 1 updates an unrelated node
    try {
      applyOps(base, [
        { op: "create", node: { type: "image", id: "badImg", width: 40, height: 40, src: "$missing" } },
        { op: "update", id: "ok", props: { opacity: 0.5 } },
      ]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      const oe = e as OpError;
      expect(oe.opIndex).toBe(0);
      expect(oe.code).toBe("web_semantics");
    }
  });

  it("collects up to MAX_COLLECTED_ERRORS static schema errors in one pass", () => {
    const doc = createDocument("multi");
    const badOps = Array.from({ length: MAX_COLLECTED_ERRORS + 5 }, () => ({ op: "not_a_real_op" }) as unknown as Op);
    try {
      applyOps(doc, badOps);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      const oe = e as OpError;
      expect(oe.details()).toHaveLength(MAX_COLLECTED_ERRORS);
      expect(oe.details()[0]!.opIndex).toBe(0);
      expect(oe.details()[19]!.opIndex).toBe(19);
    }
  });
});

describe("dryRun, best_effort & batch caps", () => {
  it("supports dryRun and validateOps without mutating document or history", () => {
    const h = new History(createDocument("dry"));
    const preview = h.apply(
      [{ op: "create", ref: "r", node: { type: "rect", width: 50, height: 50 } }],
      "agent",
      "preview",
      undefined,
      { dryRun: true },
    );
    expect(preview.created).toHaveLength(1);
    expect(preview.refs?.r).toBe(preview.created[0]);
    expect(Object.keys(h.doc.nodes)).toHaveLength(0);
    expect(h.canUndo).toBe(false);

    const valid = validateOps(h.doc, [{ op: "create", node: { type: "rect", width: 20, height: 20 } }]);
    expect(valid.valid).toBe(true);
    const invalid = validateOps(h.doc, [{ op: "update", id: "nope", props: { opacity: 0.5 } }]);
    expect(invalid.valid).toBe(false);
    if (!invalid.valid) expect(invalid.errors[0]!.code).toBe("not_found");
  });

  it("supports best_effort mode: commits valid ops, reports failures, undoes as 1 step, throws if all fail", () => {
    const h = new History(createDocument("be"));
    const res = h.apply(
      [
        { op: "create", ref: "good", node: { type: "rect", id: "r1", width: 20, height: 20 } },
        { op: "update", id: "nonexistent", props: { opacity: 0.5 } },
        { op: "update", id: "$ref:good", props: { fill: "#123456" } },
      ],
      "agent",
      "partial",
      undefined,
      { mode: "best_effort" },
    );
    expect(res.succeeded).toBe(2);
    expect(res.failed).toHaveLength(1);
    expect(res.failed![0]!.opIndex).toBe(1);
    expect(res.failed![0]!.code).toBe("not_found");
    expect((h.doc.nodes.r1 as { fill?: string }).fill).toBe("#123456");

    h.undo();
    expect(h.doc.nodes.r1).toBeUndefined();

    // All failed throws OpError with full failed list
    try {
      applyOps(h.doc, [{ op: "update", id: "m1", props: {} }, { op: "update", id: "m2", props: {} }], { mode: "best_effort" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OpError);
      expect((e as OpError).details()).toHaveLength(2);
    }
  });

  it("enforces MAX_OPS, MAX_EXPANDED_OPS, and MAX_CREATED_NODES when enforceLimits is enabled", () => {
    const doc = createDocument("caps");
    const tooManyOps: Op[] = Array.from({ length: MAX_OPS + 1 }, () => ({ op: "update_document", name: "x" }));
    expect(() => applyOps(doc, tooManyOps, { enforceLimits: true })).toThrow(/too many operations/);
    expect(() => applyOps(doc, tooManyOps)).not.toThrow();

    // 5 bulk updates * 500 ids = 2500 > MAX_EXPANDED_OPS (2000)
    const ids500 = Array.from({ length: 500 }, (_, i) => `n${i}`);
    const tooExpanded: Op[] = Array.from({ length: Math.ceil((MAX_EXPANDED_OPS + 1) / 500) }, () => ({
      op: "update",
      ids: ids500,
      props: { opacity: 0.5 },
    }));
    expect(() => applyOps(doc, tooExpanded, { enforceLimits: true })).toThrow(/too many expanded operations/);

    // Creating > MAX_CREATED_NODES in one nested create
    const kids = Array.from({ length: MAX_CREATED_NODES }, () => ({ type: "rect" as const, width: 1, height: 1 }));
    expect(() =>
      applyOps(doc, [{ op: "create", node: { type: "frame", width: 10, height: 10, children: kids } }], { enforceLimits: true }),
    ).toThrow(/batch would create more than/);
  });
});
