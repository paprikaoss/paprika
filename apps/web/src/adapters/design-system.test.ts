import { applyOps, createDocument, type Document } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { componentPreview, deleteRuleOp, designSystemData, hasDesignSystem, nextRuleId, ruleFindingCounts, saveRuleOp } from "./design-system";

function build(): Document {
  const base = createDocument("DS", "d1");
  return applyOps(base, [
    { op: "set_tokens", tokens: { "color.brand": "#e5484d", "space.2": 8 }, collection: "core" },
    { op: "set_tokens", tokens: { "font.body": "Inter" }, type: "fontFamily" },
    { op: "create", node: { id: "btn", type: "frame", name: "Button", width: 120, height: 32, component: true, fill: "#e5484d" } },
    { op: "set_design_system", designSystem: { groups: [{ name: "Actions", components: ["btn"] }], rules: [{ id: "r1", text: "Use tokens for color", check: { kind: "token-only", props: ["fill"] } }] } },
  ]).doc;
}

describe("design system adapter", () => {
  it("knows whether a workspace has a design system", () => {
    const empty = createDocument("Empty", "d0");
    expect(hasDesignSystem(null)).toBe(false);
    expect(hasDesignSystem(empty)).toBe(false);
    const withComponent = applyOps(empty, [{ op: "create", node: { id: "c", type: "frame", name: "Card", width: 10, height: 10, component: true } }]).doc;
    expect(hasDesignSystem(withComponent)).toBe(true);
    expect(hasDesignSystem(build())).toBe(true);
  });

  it("groups tokens by collection and kind, components by group, and lists local rules as editable", () => {
    const data = designSystemData(build(), [], false);
    expect(data.counts).toEqual({ tokens: 3, components: 1, rules: 1, localRules: 1 });
    const local = data.sections[0]!;
    expect(local.key).toBe("local");
    const groups = local.tokenGroups.map((g) => [g.title, g.kind, g.tokens.map((t) => t.name)]);
    expect(groups).toEqual(
      expect.arrayContaining([
        ["core", "color", ["color.brand"]],
        ["core", "scale", ["space.2"]],
        ["Tokens", "type", ["font.body"]],
      ]),
    );
    expect(local.tokenGroups.find((g) => g.kind === "scale")?.tokens[0]?.length).toBe(8);
    expect(local.componentGroups).toEqual([{ title: "Actions", components: [{ id: "btn", name: "Button", props: [], slots: [], size: "120 × 32" }] }]);
    expect(local.rules).toEqual([{ id: "r1", text: "Use tokens for color", editable: true, check: { kind: "token-only", props: ["fill"] } }]);
    expect(data.ruleOptions).toMatchObject({ collections: ["core"], fontTokens: ["font.body"], components: [{ id: "btn", name: "Button" }] });
  });

  it("writes, replaces and removes local rules with one op each, dropping an empty design system", () => {
    let doc = build();
    expect(nextRuleId(doc)).toBe("r2");
    doc = applyOps(doc, [saveRuleOp(doc, { id: "r2", text: "Spacing from the scale" }, null)]).doc;
    expect(doc.designSystem?.rules?.map((r) => r.id)).toEqual(["r1", "r2"]);
    doc = applyOps(doc, [saveRuleOp(doc, { id: "r1", text: "Colors only from tokens" }, "r1")]).doc;
    expect(doc.designSystem?.rules?.[0]).toEqual({ id: "r1", text: "Colors only from tokens" });
    expect(doc.designSystem?.groups).toHaveLength(1);
    doc = applyOps(doc, [deleteRuleOp(doc, "r1"), deleteRuleOp({ ...doc, designSystem: { ...doc.designSystem, rules: [{ id: "r2", text: "x" }] } }, "r2")]).doc;
    expect(doc.designSystem?.rules).toBeUndefined();
    const bare = applyOps(createDocument("x", "d2"), [{ op: "set_design_system", designSystem: { rules: [{ id: "r1", text: "only" }] } }]).doc;
    expect(deleteRuleOp(bare, "r1")).toEqual({ op: "set_design_system", designSystem: null });
  });

  it("counts the findings of each local rule with a check", () => {
    const doc = applyOps(build(), [{ op: "create", node: { id: "raw", type: "frame", name: "Raw", width: 10, height: 10, fill: "#123456" } }]).doc;
    expect(ruleFindingCounts(doc)).toEqual({ r1: 2 });
    expect(ruleFindingCounts(createDocument("x", "d3"))).toEqual({});
  });

  it("computes laid-out preview dimensions for hug and fill components instead of 1px bounds", () => {
    const doc = applyOps(createDocument("Auto", "d4"), [
      {
        op: "create",
        node: {
          id: "input",
          type: "frame",
          name: "Text Input",
          width: 320,
          height: "hug",
          component: true,
          layout: { mode: "column", gap: 6, padding: 8 },
          fill: "#1a1d2a",
        },
      },
      { op: "create", parentId: "input", node: { id: "input-label", type: "text", text: "Email", width: "fill", height: "hug", fontSize: 13 } },
      { op: "create", parentId: "input", node: { id: "input-box", type: "frame", width: "fill", height: 40, fill: "#ffffff" } },
      {
        op: "create",
        node: {
          id: "pill",
          type: "frame",
          name: "Pill",
          width: "hug",
          height: "hug",
          component: true,
          layout: { mode: "row", padding: [8, 16] },
          fill: "#2563eb",
        },
      },
      { op: "create", parentId: "pill", node: { id: "pill-text", type: "text", text: "Save", width: "hug", height: "hug", fontSize: 14 } },
      {
        op: "create",
        node: {
          id: "shelf",
          type: "frame",
          name: "Shelf",
          width: 400,
          height: 200,
          layout: { mode: "column", padding: 20 },
        },
      },
      {
        op: "create",
        parentId: "shelf",
        node: {
          id: "toast",
          type: "frame",
          name: "Toast",
          width: "fill",
          height: "hug",
          component: true,
          layout: { mode: "column", padding: 12 },
          fill: "#111827",
        },
      },
      { op: "create", parentId: "toast", node: { id: "toast-title", type: "text", text: "Saved", width: "fill", height: "hug", fontSize: 14 } },
      { op: "create", node: { id: "empty-fill", type: "frame", name: "Divider", width: "fill", height: 4, component: true, fill: "#cbd5e1" } },
      { op: "create", node: { id: "empty-hug", type: "frame", name: "Empty", width: "hug", height: "hug", component: true } },
    ]).doc;

    const data = designSystemData(doc, [], true);
    const byId = Object.fromEntries(data.sections[0]!.componentGroups.flatMap((g) => g.components).map((c) => [c.id, c]));

    // Fixed width + hug height must reflect laid-out content height (padding 16 + label ~18 + gap 6 + box 40 = ~80), never 1px.
    expect(byId.input!.preview?.width).toBe(320);
    expect(byId.input!.preview?.height).toBeGreaterThanOrEqual(75);
    expect(byId.input!.preview?.html).toContain("html,body{height:100%;overflow:hidden}");

    // Hug × hug resolves both axes from children + padding.
    expect(byId.pill!.preview?.width).toBeGreaterThan(40);
    expect(byId.pill!.preview?.height).toBeGreaterThan(28);

    // Fill width inside a 400px padded parent resolves to 360px, hug height resolves from children.
    expect(byId.toast!.preview?.width).toBe(360);
    expect(byId.toast!.preview?.height).toBeGreaterThan(35);

    // Root-level empty fill component falls back to a usable fill width rather than collapsing to 1px or disappearing.
    expect(byId["empty-fill"]!.preview).toMatchObject({ width: 200, height: 4 });

    // Truly empty 0×0 hug component has no preview.
    expect(byId["empty-hug"]!.preview).toBeUndefined();

    // Direct componentPreview(doc, id) matches designSystemData without precomputed boxes.
    expect(componentPreview(doc, "input")).toEqual(byId.input!.preview);
  });
});
