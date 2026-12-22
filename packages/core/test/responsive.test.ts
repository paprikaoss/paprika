import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  displayList,
  exportReact,
  exportSVG,
  exportTailwind,
  layout,
  matchingResponsiveRules,
  nodeStyle,
  renderHTML,
  responsiveStylesheet,
  type FrameNode,
} from "../src/index.js";

function buildResponsiveDoc(width: number) {
  return applyOps(createDocument("Responsive", "d"), [
    { op: "set_tokens", type: "container", tokens: { "container.sm": 320, "container.lg": 1200 } },
    { op: "set_tokens", type: "breakpoint", tokens: { "bp.sm": 640, "bp.md": 900 } },
    {
      op: "create",
      node: {
        type: "frame",
        id: "shell",
        name: "Shell",
        x: 0,
        y: 0,
        width,
        height: "hug",
        minWidth: "$container.sm",
        maxWidth: "$container.lg",
        containerName: "shell",
        fill: "#ffffff",
        layout: { mode: "row", gap: 24, padding: 20, align: "center", justify: "between" },
        responsive: [
          {
            name: "mobile",
            maxWidth: "$bp.sm",
            layout: { mode: "column", gap: 12, padding: 12, align: "stretch", justify: "start" },
            children: {
              aside: { visible: false },
              title: { fontSize: 18 },
              main: { width: "fill" },
            },
          },
        ],
        children: [
          { type: "text", id: "title", text: "Dashboard", fontSize: 28, color: "#111111" },
          { type: "rect", id: "main", width: 220, height: 60, fill: "#c43d27" },
          { type: "rect", id: "aside", width: 120, height: 60, fill: "#1e2336" },
        ],
      },
    },
  ]).doc;
}

describe("container & breakpoint tokens + responsive frames", () => {
  it("switches layout and child overrides across a $breakpoint token threshold", () => {
    const desktop = buildResponsiveDoc(1000);
    const mobile = buildResponsiveDoc(480);

    expect(matchingResponsiveRules(desktop, desktop.nodes.shell as FrameNode)).toHaveLength(0);
    expect(matchingResponsiveRules(mobile, mobile.nodes.shell as FrameNode)).toHaveLength(1);

    // nodeStyle
    const deskStyle = nodeStyle(desktop, desktop.nodes.shell!);
    expect(deskStyle.containerType).toBe("inline-size");
    expect(deskStyle.containerName).toBe("shell");
    expect(deskStyle.flexDirection).toBe("row");
    expect(nodeStyle(desktop, desktop.nodes.aside!).display).not.toBe("none");
    expect(nodeStyle(desktop, desktop.nodes.title!).fontSize).toBe("28px");

    const mobStyle = nodeStyle(mobile, mobile.nodes.shell!);
    expect(mobStyle.flexDirection).toBe("column");
    expect(mobStyle.gap).toBe("12px");
    expect(nodeStyle(mobile, mobile.nodes.aside!).display).toBe("none");
    expect(nodeStyle(mobile, mobile.nodes.title!).fontSize).toBe("18px");

    // layout (get_bounds)
    const deskBoxes = layout(desktop);
    const mobBoxes = layout(mobile);
    expect(deskBoxes.aside).toBeDefined();
    expect(mobBoxes.aside).toBeUndefined();
    expect(mobBoxes.main!.width).toBe(456); // 480 - 2*12 padding (width: "fill")
    expect(mobBoxes.main!.y).toBeGreaterThan(mobBoxes.title!.y);

    // SVG & displayList honor active responsive state
    const svg = exportSVG(mobile, { rootId: "shell" }).svg;
    expect(svg).toContain('font-size="18"');
    const boxes = new Map(Object.entries(mobBoxes).map(([k, b]) => [k, { x: b.x, y: b.y, w: b.width, h: b.height }]));
    const dl = displayList(mobile, boxes);
    expect(dl.painted.has("aside")).toBe(false);
    expect(dl.painted.has("main")).toBe(true);
  });

  it("emits real @container CSS rules in HTML, React, and Tailwind exports", () => {
    const doc = buildResponsiveDoc(1000);
    const sheet = responsiveStylesheet(doc, "shell");
    expect(sheet).toContain("@container shell (max-width:640px)");
    expect(sheet).toContain("flex-direction:column!important");
    expect(sheet).toContain('[data-paprika-id="aside"]{display:none!important}');
    expect(sheet).toContain('[data-paprika-id="title"]{font-size:18px!important}');

    const html = renderHTML(doc, { rootId: "shell" }).html;
    expect(html).toContain("@container shell (max-width:640px)");
    expect(html).toContain("min-width:320px");
    expect(html).toContain("max-width:1200px");

    const react = exportReact(doc, "shell");
    expect(react).toContain("export const responsiveCss =");
    expect(react).toContain('data-paprika-id="shell"');

    const tw = exportTailwind(doc, "shell");
    expect(tw).toContain("@container");
    expect(tw).toContain("@container/shell");
    expect(tw).toContain("export const responsiveCss =");
  });

  it("validates container/breakpoint token types and minWidth <= maxWidth", () => {
    const doc = applyOps(createDocument("V", "d"), [
      { op: "set_tokens", type: "color", tokens: { brand: "#ff0000" } },
      { op: "set_tokens", type: "breakpoint", tokens: { "bp.sm": 400, "bp.lg": 1000 } },
    ]).doc;

    // Color token rejected in minWidth / responsive.maxWidth
    expect(() =>
      applyOps(doc, [{ op: "create", node: { type: "frame", id: "f1", minWidth: "$brand" } }]),
    ).toThrow(/expected length \| container \| breakpoint/);

    expect(() =>
      applyOps(doc, [
        { op: "create", node: { type: "frame", id: "f2", responsive: [{ maxWidth: "$brand" }] } },
      ]),
    ).toThrow(/expected length \| container \| breakpoint/);

    // minWidth > maxWidth rejected
    expect(() =>
      applyOps(doc, [
        { op: "create", node: { type: "frame", id: "f3", responsive: [{ minWidth: "$bp.lg", maxWidth: "$bp.sm" }] } },
      ]),
    ).toThrow(/minWidth cannot be greater than maxWidth/);

    // Non-positive container/breakpoint token rejected
    expect(() =>
      applyOps(doc, [{ op: "set_tokens", type: "breakpoint", tokens: { "bp.bad": 0 } }]),
    ).toThrow(/positive number/);
  });
});
