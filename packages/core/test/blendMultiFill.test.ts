import { describe, expect, it } from "vitest";
import {
  applyOps,
  describeNode,
  createDocument,
  exportSVG,
  exportTailwind,
  lintDocument,
  nodeFills,
  nodeStyle,
  renderHTML,
  wasmFallbackRule,
  wasmPaintable,
} from "../src/index.js";

describe("PAP-A-102: blend modes and multiple fills", () => {
  it("emits mixBlendMode CSS, Tailwind class, and SVG style only for non-normal blend modes", () => {
    let doc = createDocument("blend-test");
    doc = applyOps(doc, [
      { op: "create", node: { id: "r1", type: "rect", x: 0, y: 0, width: 100, height: 80, fill: "#ff0000", blendMode: "multiply" } },
      { op: "create", node: { id: "r2", type: "rect", x: 40, y: 20, width: 100, height: 80, fill: "#00ff00", blendMode: "normal" } },
      { op: "create", node: { id: "g1", type: "group", x: 0, y: 0, blendMode: "screen" } },
    ]).doc;

    expect(nodeStyle(doc, doc.nodes.r1!).mixBlendMode).toBe("multiply");
    expect(nodeStyle(doc, doc.nodes.r2!).mixBlendMode).toBeUndefined();
    expect(nodeStyle(doc, doc.nodes.g1!).mixBlendMode).toBe("screen");

    const tw = exportTailwind(doc, "r1");
    expect(tw).toContain("mix-blend-multiply");

    const svg = exportSVG(doc, { rootId: "r1" });
    expect(svg.svg).toContain('style="mix-blend-mode:multiply"');
    expect(describeNode(doc.nodes.r1!)).toContain("blend=multiply");
    expect(describeNode(doc.nodes.r2!)).not.toContain("blend=");
  });

  it("renders multi-fill stacks in CSS (top-to-bottom), HTML, and SVG with opacity, blendMode, and visibility", () => {
    let doc = createDocument("fills-test");
    doc = applyOps(doc, [
      { op: "set_tokens", tokens: { accent: "#f59e0b" }, tokenMeta: { accent: { type: "color" } } },
      {
        op: "create",
        node: {
          id: "card",
          type: "frame",
          width: 240,
          height: 160,
          fills: [
            {
              kind: "gradient",
              gradient: { type: "linear", angle: 135, stops: [{ color: "#1a1f31", offset: 0 }, { color: "#7c2d12", offset: 1 }] },
              opacity: 1,
              blendMode: "normal",
              visible: true,
            },
            {
              kind: "solid",
              color: "#000000",
              opacity: 0.5,
              blendMode: "multiply",
              visible: false,
            },
            {
              kind: "solid",
              color: "$accent",
              opacity: 0.35,
              blendMode: "overlay",
              visible: true,
            },
          ],
        },
      },
    ]).doc;

    const css = nodeStyle(doc, doc.nodes.card!);
    expect(css.background).toBeUndefined();
    expect(css.backgroundImage).toBe(
      "linear-gradient(color-mix(in srgb, #f59e0b 35%, transparent), color-mix(in srgb, #f59e0b 35%, transparent)), linear-gradient(135deg, #1a1f31 0%, #7c2d12 100%)",
    );
    expect(css.backgroundBlendMode).toBe("overlay, normal");

    const cssVars = nodeStyle(doc, doc.nodes.card!, { vars: true });
    expect(cssVars.backgroundImage).toContain("color-mix(in srgb, var(--accent) 35%, transparent)");

    const svg = exportSVG(doc, { rootId: "card" });
    expect(svg.svg).toContain('style="isolation:isolate"');
    expect(svg.svg).toContain('fill-opacity="0.35"');
    expect(svg.svg).toContain('style="mix-blend-mode:overlay"');
    expect(svg.svg).not.toContain('fill="#000000"');

    expect(wasmPaintable(doc, doc.nodes.card!)).toBe(false);
    expect(wasmFallbackRule(doc, doc.nodes.card!)?.id).toBe("multi-fill");
    expect(describeNode(doc.nodes.card!)).toContain("fills=3");
    expect(nodeFills(doc.nodes.card!)).toHaveLength(3);
  });

  it("supports multi-fill on paths, detaches tokens in fills, validates contour conic, and propagates on component instances", () => {
    let doc = createDocument("fills-ops");
    doc = applyOps(doc, [
      { op: "set_tokens", tokens: { brand: "#c43d27", glow: "#4cc7d8" }, tokenMeta: { brand: { type: "color" }, glow: { type: "color" } } },
      {
        op: "create",
        node: {
          id: "p1",
          type: "path",
          width: 40,
          height: 40,
          d: "M0 0 H40 V40 H0 Z",
          fills: [
            { kind: "solid", color: "$brand", opacity: 1, blendMode: "normal" },
            { kind: "gradient", gradient: { type: "radial", stops: [{ color: "$glow", offset: 0 }, { color: "#00000000", offset: 1 }] }, opacity: 0.8, blendMode: "screen" },
          ],
        },
      },
      {
        op: "create",
        node: {
          id: "master",
          type: "frame",
          width: 100,
          height: 60,
          component: true,
          blendMode: "multiply",
          fills: [{ kind: "solid", color: "$brand", opacity: 0.75, blendMode: "normal" }],
        },
      },
      {
        op: "create",
        node: {
          id: "inst",
          type: "frame",
          width: 100,
          height: 60,
          instanceOf: "master",
        },
      },
    ]).doc;

    expect(renderHTML(doc, { rootId: "p1" }).html).toContain('style="mix-blend-mode:screen"');
    expect((doc.nodes.inst as { blendMode?: string; fills?: unknown[] }).blendMode).toBe("multiply");
    expect((doc.nodes.inst as { fills?: unknown[] }).fills).toHaveLength(1);

    // detach_tokens resolves $brand and $glow inside fills
    const detached = applyOps(doc, [{ op: "detach_tokens", ids: ["p1"], fields: ["fills"] }]).doc;
    const pf = (detached.nodes.p1 as { fills?: Array<{ kind: string; color?: string; gradient?: { stops: { color: string }[] } }> }).fills!;
    expect(pf[0]!.color).toBe("#c43d27");
    expect(pf[1]!.gradient!.stops[0]!.color).toBe("#4cc7d8");

    // lint detects literal colors inside fills when color tokens exist
    const issues = lintDocument(detached, { rootId: "p1" });
    expect(issues.some((i) => i.rule === "raw-color" && i.nodeId === "p1")).toBe(true);

    // path-contour frame rejects conic gradient inside fills
    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          node: {
            id: "bad",
            type: "frame",
            width: 80,
            height: 80,
            contour: "path",
            contourPath: { d: "M0 0 H80 V80 H0 Z", viewBox: [0, 0, 80, 80] },
            fills: [{ kind: "gradient", gradient: { type: "conic", stops: [{ color: "#fff", offset: 0 }, { color: "#000", offset: 1 }] } }],
          },
        },
      ]),
    ).toThrow(/conic gradient is not supported/);

    // combine_paths & convert_to_path preserve fills and blendMode
    const conv = applyOps(doc, [
      { op: "create", node: { id: "r1", type: "rect", x: 0, y: 0, width: 50, height: 50, blendMode: "darken", fills: [{ kind: "solid", color: "#123456" }] } },
      { op: "convert_to_path", ids: ["r1"] },
    ]).doc;
    const convPath = Object.values(conv.nodes).find((n) => n.type === "path" && n.id !== "p1") as { blendMode?: string; fills?: unknown[] } | undefined;
    expect(convPath?.blendMode).toBe("darken");
    expect(convPath?.fills).toHaveLength(1);
  });
});
