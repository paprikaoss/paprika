import { applyOps, createDocument, type Op } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { collectSelectionColors, replaceSelectionColorOps } from "./selection-colors";

function sampleDoc() {
  const base = createDocument("Colors", "c1");
  return applyOps(base, [
    { op: "set_tokens", tokens: { brand: "#c43d27" }, type: "color" },
    { op: "create", node: { type: "page", id: "p1", name: "Page 1" } },
    { op: "create", parentId: "p1", node: { type: "frame", id: "f1", name: "Card", x: 0, y: 0, width: 200, height: 120, fill: "#ffffff", stroke: { color: "$brand", width: 1 } } },
    { op: "create", parentId: "f1", node: { type: "rect", id: "r1", name: "Badge", x: 10, y: 10, width: 40, height: 20, fill: "$brand", shadow: { x: 0, y: 2, blur: 4, color: "#141827" } } },
    { op: "create", parentId: "f1", node: { type: "text", id: "t1", name: "Title", x: 10, y: 40, text: "Hello", color: "$brand", runs: [{ start: 0, end: 2, color: "#1fa3b5" }] } },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "rect",
        id: "r2",
        name: "Grad",
        x: 240,
        y: 0,
        width: 80,
        height: 80,
        gradient: { type: "linear", angle: 90, stops: [{ color: "#1fa3b5", offset: 0 }, { color: "#141827", offset: 1 }] },
      },
    },
  ] as Op[]).doc;
}

describe("selection-colors", () => {
  it("collects distinct colors across fill, stroke, text, shadow, gradient, and runs sorted by count", () => {
    const doc = sampleDoc();
    const entries = collectSelectionColors(doc, ["f1", "r2"]);
    expect(entries.map((e) => [e.value, e.count])).toEqual([
      ["$brand", 3],
      ["#141827", 2],
      ["#1fa3b5", 2],
      ["#ffffff", 1],
    ]);
    expect(entries[0]?.resolved).toBe("#c43d27");
  });

  it("replaces a color across all matching slots in one atomic batch", () => {
    const doc = sampleDoc();
    const ops = replaceSelectionColorOps(doc, ["f1", "r2"], "$brand", "#2266aa");
    expect(ops).toHaveLength(3);
    const next = applyOps(doc, ops).doc;
    expect((next.nodes.f1 as { stroke?: { color: string } }).stroke?.color).toBe("#2266aa");
    expect((next.nodes.r1 as { fill?: string }).fill).toBe("#2266aa");
    expect((next.nodes.t1 as { color?: string }).color).toBe("#2266aa");

    // Gradient stop + text run replacement
    const ops2 = replaceSelectionColorOps(next, ["f1", "r2"], "#1fa3b5", "#00aa88");
    const next2 = applyOps(next, ops2).doc;
    expect((next2.nodes.t1 as { runs?: { color?: string }[] }).runs?.[0]?.color).toBe("#00aa88");
    expect((next2.nodes.r2 as { gradient?: { stops: { color: string }[] } }).gradient?.stops[0]?.color).toBe("#00aa88");
  });

  it("collects and replaces colors inside multi-fill stacks (solid + gradient stops)", () => {
    const base = createDocument("MultiFills", "c2");
    const doc = applyOps(base, [
      { op: "set_tokens", tokens: { accent: "#e8553d" }, type: "color" },
      { op: "create", node: { type: "page", id: "p1", name: "Page 1" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "rect",
          id: "m1",
          name: "Aurora",
          x: 0,
          y: 0,
          width: 120,
          height: 80,
          fills: [
            { kind: "solid", color: "$accent", opacity: 1, visible: true },
            {
              kind: "gradient",
              gradient: {
                type: "linear",
                angle: 45,
                stops: [
                  { color: "$accent", offset: 0 },
                  { color: "#1fa3b5", offset: 1 },
                ],
              },
              opacity: 0.7,
              blendMode: "screen",
              visible: true,
            },
          ],
        },
      },
    ] as Op[]).doc;

    const entries = collectSelectionColors(doc, ["m1"]);
    expect(entries.map((e) => [e.value, e.count])).toEqual([
      ["$accent", 2],
      ["#1fa3b5", 1],
    ]);

    const ops = replaceSelectionColorOps(doc, ["m1"], "$accent", "#2266aa");
    expect(ops).toHaveLength(1);
    const next = applyOps(doc, ops).doc;
    const fills = (next.nodes.m1 as { fills?: { kind: string; color?: string; gradient?: { stops: { color: string }[] } }[] }).fills!;
    expect(fills[0]?.color).toBe("#2266aa");
    expect(fills[1]?.gradient?.stops[0]?.color).toBe("#2266aa");
    expect(fills[1]?.gradient?.stops[1]?.color).toBe("#1fa3b5");
  });
});
