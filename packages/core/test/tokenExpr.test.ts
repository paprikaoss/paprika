import { describe, expect, it } from "vitest";
import {
  applyOps,
  calcToCSSVars,
  colorMixToCSSVars,
  createDocument,
  displayList,
  evalCalcExpr,
  exportTokenBundle,
  isCalcExpr,
  isColorMixExpr,
  layout,
  parseColor,
  parseTokenBundle,
  planCopyTokensOps,
  renderHTML,
  resolveLength,
  resolveValue,
  tokenStylesheet,
} from "../src/index.js";

describe("computed tokens: calc() and color-mix()", () => {
  it("evaluates arithmetic calc() expressions with token refs, parentheses, and px units", () => {
    const refs: Record<string, number> = { "space.sm": 8, "space.md": 16, ratio: 1.5 };
    const resolve = (name: string) => refs[name];

    expect(isCalcExpr("calc($space.md * 2)")).toBe(true);
    expect(isCalcExpr("calc(10 + 2) + 1")).toBe(false);
    expect(evalCalcExpr("calc($space.md * 2)", resolve)).toBe(32);
    expect(evalCalcExpr("calc(($space.md + 4px) / 2)", resolve)).toBe(10);
    expect(evalCalcExpr("calc($space.sm * $ratio + 2)", resolve)).toBe(14);
    expect(evalCalcExpr("calc(-$space.sm + 20)", resolve)).toBe(12);
    expect(evalCalcExpr("calc(10 / 0)", resolve)).toBeUndefined();
    expect(evalCalcExpr("calc($missing + 4)", resolve)).toBeUndefined();
    expect(evalCalcExpr("calc(12em + 4)", resolve)).toBeUndefined();
  });

  it("formats calc() and color-mix() into valid CSS custom properties", () => {
    const cssVar = (name: string) => `--${name.replace(/[\\.]/g, "\\$&")}`;
    const known = (name: string) => name === "space.md" || name === "accent" || name === "bg";

    expect(calcToCSSVars("calc($space.md * 2)", cssVar, known, true)).toBe("calc(var(--space\\.md) * 2)");
    expect(calcToCSSVars("calc(2 * $space.md)", cssVar, known, true)).toBe("calc(2 * var(--space\\.md))");
    expect(calcToCSSVars("calc($space.md + 8)", cssVar, known, true)).toBe("calc(var(--space\\.md) + 8px)");
    expect(calcToCSSVars("calc($space.md + 8px)", cssVar, known, true)).toBe("calc(var(--space\\.md) + 8px)");
    expect(calcToCSSVars("calc($space.md / 2)", cssVar, known, false)).toBe("calc(var(--space\\.md) / 2)");

    expect(isColorMixExpr("color-mix(in srgb, $accent 25%, $bg)")).toBe(true);
    expect(colorMixToCSSVars("color-mix(in srgb, $accent 25%, $bg)", cssVar, known)).toBe(
      "color-mix(in srgb, var(--accent) 25%, var(--bg))",
    );
  });

  it("resolves chained calc() and color-mix() tokens across modes, CSS stylesheet, HTML, and displayList", () => {
    let doc = createDocument("Computed Tokens");
    doc = applyOps(doc, [
      { op: "set_tokens", tokens: { "space.base": 8, "space.md": "calc($space.base * 2)", "space.lg": "calc($space.md + $space.base)" }, type: "length", collection: "spacing" },
      { op: "set_tokens", tokens: { bg: "#ffffff", accent: "#e23b2e", "accent.soft": "color-mix(in srgb, $accent 25%, $bg)", "accent.deep": "color-mix(in oklch, $accent 80%, black)" }, type: "color", collection: "brand" },
      { op: "set_tokens", mode: "dark", tokens: { bg: "#141827", accent: "#ff6b57" } },
      {
        op: "create",
        node: {
          id: "card",
          type: "frame",
          name: "Card",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          fill: "$accent.soft",
          radius: "$space.md",
          layout: { mode: "column", gap: "$space.lg", padding: "$space.md" },
        },
      },
      {
        op: "create",
        node: {
          id: "darkCard",
          type: "frame",
          name: "Dark Card",
          x: 220,
          y: 0,
          width: 200,
          height: 120,
          mode: "dark",
          fill: "$accent.soft",
          radius: "$space.lg",
        },
      },
    ]).doc;

    expect(resolveLength(doc, "$space.md")).toBe(16);
    expect(resolveLength(doc, "$space.lg")).toBe(24);
    expect(resolveValue(doc, "$accent.soft")).toBe("color-mix(in srgb, #e23b2e 25%, #ffffff)");
    expect(resolveValue(doc, "$accent.soft", "dark")).toBe("color-mix(in srgb, #ff6b57 25%, #141827)");
    expect(parseColor(String(resolveValue(doc, "$accent.soft")))).toBeDefined();
    expect(parseColor(String(resolveValue(doc, "$accent.deep")))).toBeDefined();

    const css = tokenStylesheet(doc);
    expect(css).toContain("--space\\.md:calc(var(--space\\.base) * 2)");
    expect(css).toContain("--accent\\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))");

    const { html } = renderHTML(doc, { cssVariables: true });
    expect(html).toContain("--space\\.md:calc(var(--space\\.base) * 2)");
    expect(html).toContain("--accent\\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))");

    const dl = displayList(doc, new Map(Object.entries(layout(doc))));
    expect(dl.painted.has("card")).toBe(true);
    expect(dl.painted.has("darkCard")).toBe(true);
  });

  it("rejects invalid calc(), circular refs, and unresolved color-mix() in set_tokens", () => {
    const doc = createDocument("Invalid Computed");
    expect(() => applyOps(doc, [{ op: "set_tokens", tokens: { bad: "calc($missing * 2)" }, type: "length" }])).toThrow(/does not resolve to a length/);
    expect(() => applyOps(doc, [{ op: "set_tokens", tokens: { bad: "calc(10 / 0)" } }])).toThrow(/invalid calc\(\) expression/);
    expect(() => applyOps(doc, [{ op: "set_tokens", tokens: { a: "calc($b + 1)", b: "calc($a + 1)" }, type: "length" }])).toThrow(/does not resolve to a length/);
    expect(() => applyOps(doc, [{ op: "set_tokens", tokens: { bad: "color-mix(in srgb, $missing 50%, white)" }, type: "color" }])).toThrow(/does not resolve to a color/);
    expect(() => applyOps(doc, [{ op: "set_tokens", tokens: { bad: "color-mix(in bogus, #fff 50%, #000)" } }])).toThrow(/invalid color-mix\(\) expression/);
  });
});

describe("copy tokens between files (TokenBundle)", () => {
  it("exports, parses, and copies tokens, modes, computed expressions, and metadata cleanly", () => {
    let source = createDocument("Source");
    source = applyOps(source, [
      { op: "set_tokens", tokens: { bg: "#ffffff", accent: "#e23b2e", soft: "color-mix(in srgb, $accent 25%, $bg)" }, type: "color", collection: "brand" },
      { op: "set_tokens", tokens: { base: 8, md: "calc($base * 2)" }, type: "length", collection: "spacing" },
      { op: "set_tokens", mode: "dark", tokens: { bg: "#141827", accent: "#ff6b57" } },
    ]).doc;

    const bundle = exportTokenBundle(source);
    const parsed = parseTokenBundle(JSON.stringify(bundle));
    expect("bundle" in parsed).toBe(true);
    if (!("bundle" in parsed)) return;

    let target = createDocument("Target");
    target = applyOps(target, [{ op: "set_tokens", tokens: { bg: "#000000" }, type: "color", collection: "local" }]).doc;

    const skipPlan = planCopyTokensOps(target, parsed.bundle, { overwrite: false });
    expect(skipPlan.skipped).toEqual(["bg"]);
    expect(skipPlan.copied).toContain("accent");
    expect(skipPlan.copied).toContain("md");
    expect(skipPlan.modes).toEqual(["dark"]);

    const merged = applyOps(target, skipPlan.ops).doc;
    expect(merged.tokens.bg).toBe("#000000");
    expect(merged.tokens.accent).toBe("#e23b2e");
    expect(resolveLength(merged, "$md")).toBe(16);
    expect(merged.tokenMeta?.md).toEqual({ type: "length", collection: "spacing" });
    expect(merged.modes?.dark?.accent).toBe("#ff6b57");
    expect(merged.modes?.dark?.bg).toBeUndefined();

    const overwritePlan = planCopyTokensOps(target, parsed.bundle, { overwrite: true });
    expect(overwritePlan.skipped).toEqual([]);
    const overwritten = applyOps(target, overwritePlan.ops).doc;
    expect(overwritten.tokens.bg).toBe("#ffffff");
    expect(overwritten.modes?.dark?.bg).toBe("#141827");
  });
});
