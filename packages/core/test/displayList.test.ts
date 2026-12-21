import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DISPLAY_STRIDE, displayList, parseDocument, solidColor, wasmPaintable, type Box, type Document } from "../src/index.js";

const doc = parseDocument({
  format: "paprika/1",
  id: "d",
  tokens: { brand: "#ff0000", soft: "$brand" },
  rootIds: ["f"],
  nodes: {
    f: { id: "f", type: "frame", x: 10, y: 20, width: 200, height: 100, fill: "$soft", radius: 8, clip: true, children: ["r", "t", "g", "p", "h"] },
    r: { id: "r", type: "rect", parentId: "f", x: 5, y: 5, width: 20, height: 10, fill: "rgba(0, 0, 255, 0.5)", stroke: { color: "#000", width: 2 }, opacity: 0.5, shadow: { x: 1, y: 2, blur: 4, color: "#00000080" } },
    t: { id: "t", type: "text", parentId: "f", text: "hi" },
    g: { id: "g", type: "rect", parentId: "f", fill: "linear-gradient(#fff, #000)" },
    p: { id: "p", type: "path", parentId: "f", d: "M0 0 L10 10", viewBox: [0, 0, 10, 10], fill: "#00ff00" },
    h: { id: "h", type: "ellipse", parentId: "f", visible: false, fill: "#fff" },
  },
});
const boxes = new Map<string, Box>([
  ["f", { x: 10, y: 20, w: 200, h: 100 }],
  ["r", { x: 15, y: 25, w: 20, h: 10 }],
  ["t", { x: 10, y: 20, w: 50, h: 20 }],
  ["g", { x: 10, y: 20, w: 100, h: 100 }],
  ["p", { x: 10, y: 20, w: 40, h: 20 }],
]);

describe("displayList", () => {
  const list = displayList(doc, boxes, undefined, { text: false });
  const entry = (i: number) => Array.from(list.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE));

  it("emits clip and shapes in paint order, sending an overlapped path back to the DOM", () => {
    expect(list.count).toBe(3);
    expect(entry(0)[0]).toBe(2);
    expect(entry(1)[0]).toBe(0);
    expect(entry(2)[0]).toBe(3);
    expect([...list.painted].sort()).toEqual(["f", "r"]);
    expect([...list.domPainted]).toEqual(["g", "p"]);
  });

  it("resolves tokens and packs colors, stroke, opacity and shadow", () => {
    const f = entry(0);
    expect(f.slice(1, 9)).toEqual([10, 20, 200, 100, 8, 0, 1, 1]);
    expect(f.slice(8, 12)).toEqual([1, 0, 0, 1]);
    const r = entry(1);
    expect(r[7]).toBe(0.5);
    expect(r.slice(8, 12)).toEqual([0, 0, 1, 0.5]);
    expect(r.slice(12, 17)).toEqual([2, 0, 0, 0, 1]);
    expect(r.slice(17, 21)).toEqual([1, 2, 4, 0]);
    expect(r[24]).toBeCloseTo(128 / 255);
  });

  it("indexes the path table from the entry", () => {
    const only = parseDocument({
      format: "paprika/1",
      id: "d",
      rootIds: ["p"],
      nodes: {
        p: { id: "p", type: "path", d: "M0 0 L10 10", viewBox: [0, 0, 10, 10], fill: "#00ff00", width: 40, height: 20 },
      },
    });
    const one = displayList(only, new Map([["p", { x: 10, y: 20, w: 40, h: 20 }]]));
    expect(Array.from(one.data.slice(0, DISPLAY_STRIDE))[5]).toBe(0);
    expect(one.paths).toBe("0 0 10 10 nonzero round round|M0 0 L10 10");
    expect(one.painted.has("p")).toBe(true);
  });

  it("knows which paints it cannot reproduce", () => {
    expect(solidColor(doc, "transparent")).toEqual([0, 0, 0, 0]);
    expect(solidColor(doc, "linear-gradient(#fff, #000)")).toBeNull();
    expect(wasmPaintable(doc, doc.nodes.t!)).toBe(true);
    expect(wasmPaintable(doc, { ...doc.nodes.t!, fontFamily: "Georgia" } as typeof doc.nodes.t)).toBe(false);
    const shadowPath = { ...doc.nodes.p!, shadow: { x: 0, y: 0, blur: 2, spread: 0, color: "#000" } } as typeof doc.nodes.p;
    expect(wasmPaintable(doc, shadowPath!)).toBe(false);
    const dashed = { ...doc.nodes.r!, stroke: { color: "#000", width: 2, style: "dashed" as const } };
    expect(wasmPaintable(doc, dashed)).toBe(true);
    const outside = { ...doc.nodes.r!, stroke: { color: "#000", width: 2, position: "outside" as const } };
    expect(wasmPaintable(doc, outside)).toBe(true);
    const outsidePath = { ...doc.nodes.p!, stroke: { color: "#000", width: 2, position: "outside" as const } } as typeof doc.nodes.p;
    expect(wasmPaintable(doc, outsidePath!)).toBe(false);
  });
});

function scene(nodes: Record<string, unknown>, rootIds: string[], boxList: Record<string, Box>) {
  const doc = parseDocument({ format: "paprika/1", id: "d", rootIds, nodes });
  return displayList(doc, new Map(Object.entries(boxList)), undefined, { text: false });
}

function absBoxes(doc: Document): Map<string, Box> {
  const boxes = new Map<string, Box>();
  const walk = (id: string, ox: number, oy: number) => {
    const n = doc.nodes[id];
    if (!n || n.type === "page") return;
    const x = ox + n.x;
    const y = oy + n.y;
    const w = typeof n.width === "number" ? n.width : 0;
    const h = typeof n.height === "number" ? n.height : 0;
    boxes.set(id, { x, y, w, h });
    if ("children" in n) for (const c of n.children) walk(c, x, y);
  };
  for (const id of doc.rootIds) walk(id, 0, 0);
  return boxes;
}

describe("displayList paint order", () => {
  it("keeps a shape on WASM only when no earlier DOM paint overlaps it", () => {
    const list = scene(
      {
        frame: { id: "frame", type: "frame", width: 200, height: 300, fill: "#fff", children: ["label", "over", "far"] },
        label: { id: "label", type: "text", parentId: "frame", x: 10, y: 10, width: 80, height: 20, text: "hi" },
        over: { id: "over", type: "rect", parentId: "frame", x: 10, y: 10, width: 80, height: 20, fill: "#00f" },
        far: { id: "far", type: "rect", parentId: "frame", x: 10, y: 200, width: 80, height: 20, fill: "#f00" },
      },
      ["frame"],
      {
        frame: { x: 0, y: 0, w: 200, h: 300 },
        label: { x: 10, y: 10, w: 80, h: 20 },
        over: { x: 10, y: 10, w: 80, h: 20 },
        far: { x: 10, y: 200, w: 80, h: 20 },
      },
    );
    expect([...list.painted].sort()).toEqual(["far", "frame"]);
    expect(list.domPainted.has("over")).toBe(true);
  });

  it("demotes a solid child of a DOM-painted ancestor, and the nodes after that child", () => {
    const list = scene(
      {
        dash: { id: "dash", type: "rect", x: 0, y: 0, width: 80, height: 80, fill: "#ccc", stroke: { color: "#000", width: 4 }, backdropFilter: { saturate: 2 } },
        frame: { id: "frame", type: "frame", x: 40, y: 40, width: 80, height: 80, fill: "#fff", children: ["kid"] },
        kid: { id: "kid", type: "rect", parentId: "frame", x: 10, y: 10, width: 20, height: 20, fill: "#f00" },
        aside: { id: "aside", type: "rect", x: 200, y: 0, width: 20, height: 20, fill: "#0f0" },
      },
      ["dash", "frame", "aside"],
      {
        dash: { x: 0, y: 0, w: 80, h: 80 },
        frame: { x: 40, y: 40, w: 80, h: 80 },
        kid: { x: 50, y: 50, w: 20, h: 20 },
        aside: { x: 200, y: 0, w: 20, h: 20 },
      },
    );
    expect(list.painted.has("frame")).toBe(false);
    expect(list.painted.has("kid")).toBe(false);
    expect(list.painted.has("aside")).toBe(true);
    expect([...list.domPainted].sort()).toEqual(["dash", "frame", "kid"]);
  });

  it("counts stroke, shadow and rotation in the painted bounds", () => {
    const stroke = scene(
      {
        edge: { id: "edge", type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#fff", stroke: { color: "#000", width: 10, position: "outside" }, backdropFilter: { saturate: 2 } },
        hit: { id: "hit", type: "rect", x: 22, y: 2, width: 6, height: 6, fill: "#f00" },
        miss: { id: "miss", type: "rect", x: 34, y: 2, width: 6, height: 6, fill: "#0f0" },
      },
      ["edge", "hit", "miss"],
      {
        edge: { x: 0, y: 0, w: 20, h: 20 },
        hit: { x: 22, y: 2, w: 6, h: 6 },
        miss: { x: 34, y: 2, w: 6, h: 6 },
      },
    );
    expect(stroke.painted.has("hit")).toBe(false);
    expect(stroke.painted.has("miss")).toBe(true);

    const shadow = scene(
      {
        sh: { id: "sh", type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#fff", backdropFilter: { saturate: 2 }, shadow: { x: 40, y: 0, blur: 0, spread: 0, color: "#000" } },
        hit: { id: "hit", type: "rect", x: 45, y: 2, width: 10, height: 10, fill: "#f00" },
        miss: { id: "miss", type: "rect", x: 70, y: 2, width: 10, height: 10, fill: "#0f0" },
      },
      ["sh", "hit", "miss"],
      {
        sh: { x: 0, y: 0, w: 20, h: 20 },
        hit: { x: 45, y: 2, w: 10, h: 10 },
        miss: { x: 70, y: 2, w: 10, h: 10 },
      },
    );
    expect(shadow.painted.has("hit")).toBe(false);
    expect(shadow.painted.has("miss")).toBe(true);

    const rotated = scene(
      {
        spin: { id: "spin", type: "rect", x: 0, y: 0, width: 100, height: 10, rotation: 90, fill: "#fff", backdropFilter: { saturate: 2 } },
        hit: { id: "hit", type: "rect", x: 46, y: 30, width: 8, height: 10, fill: "#f00" },
        miss: { id: "miss", type: "rect", x: 0, y: 30, width: 20, height: 10, fill: "#0f0" },
      },
      ["spin", "hit", "miss"],
      {
        spin: { x: 0, y: 0, w: 100, h: 10 },
        hit: { x: 46, y: 30, w: 8, h: 10 },
        miss: { x: 0, y: 30, w: 20, h: 10 },
      },
    );
    expect(rotated.painted.has("hit")).toBe(false);
    expect(rotated.painted.has("miss")).toBe(true);
  });

  it("ignores DOM paint that an ancestor clip cuts away from a later shape", () => {
    const clipCase = (clip: boolean) =>
      scene(
        {
          frame: { id: "frame", type: "frame", x: 0, y: 0, width: 100, height: 100, clip, children: ["dash"] },
          dash: { id: "dash", type: "rect", parentId: "frame", x: 70, y: 10, width: 50, height: 20, fill: "#f00", backdropFilter: { saturate: 2 } },
          front: { id: "front", type: "rect", x: 110, y: 10, width: 30, height: 30, fill: "#0f0" },
        },
        ["frame", "front"],
        {
          frame: { x: 0, y: 0, w: 100, h: 100 },
          dash: { x: 70, y: 10, w: 50, h: 20 },
          front: { x: 110, y: 10, w: 30, h: 30 },
        },
      );
    expect(clipCase(true).painted.has("front")).toBe(true);
    expect(clipCase(false).painted.has("front")).toBe(false);
  });

  it("matches the three overlap cases in packages/e2e/fixtures/wasm-layers.paprika.json", () => {
    const doc = parseDocument(JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../packages/e2e/fixtures/wasm-layers.paprika.json"), "utf8")));
    const list = displayList(doc, absBoxes(doc), undefined, { text: false });
    expect([...list.painted].sort()).toEqual(["back", "board", "card"]);
    expect([...list.domPainted].sort()).toEqual(["child", "cover", "dash", "front", "nest"]);
  });

  it("paints every shape of the flat-board logo (PAP-A-012) on WASM, in paint order", () => {
    const doc = parseDocument(JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../packages/e2e/fixtures/wasm-gpu-blank.paprika.json"), "utf8")));
    const list = displayList(doc, absBoxes(doc), undefined, { text: false });
    expect(list.count).toBe(14);
    expect([...list.painted].sort()).toEqual(["board", "cell0", "cell1", "cell2", "cell3", "cell4", "cell5", "cell6", "cell7", "cell8", "eye", "fluke", "hull"].sort());
    expect([...list.domPainted]).toEqual([]);
    const at = (i: number) => Array.from(list.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE));
    expect(at(0).slice(0, 5)).toEqual([2, 0, 0, 1200, 900]);
    expect(at(0).slice(8, 12).map((v) => Math.round(v * 255))).toEqual([0x62, 0x71, 0xff, 255]);
    for (let i = 1; i <= 9; i++) {
      const e = at(i);
      expect(e[0]).toBe(0);
      expect(e.slice(3, 6)).toEqual([13, 13, 2]);
      expect(e.slice(8, 12).map((v) => Math.round(v * 255))).toEqual([0x0b, 0x0b, 0x0b, 255]);
    }
    expect(at(10)[0]).toBe(4);
    expect(at(10)[5]).toBe(0);
    expect(at(11)[0]).toBe(4);
    expect(at(11)[5]).toBe(1);
    expect(list.paths.split("\n")).toHaveLength(2);
    expect(at(12)[0]).toBe(1);
    expect(at(13)[0]).toBe(3);
  });
});

describe("displayList path stroke", () => {
  const make = (width: number) =>
    parseDocument({
      format: "paprika/1",
      id: "d",
      rootIds: ["f"],
      nodes: {
        f: { id: "f", type: "frame", x: 0, y: 0, width: 200, height: 100, children: ["t", "p"] },
        t: { id: "t", type: "text", parentId: "f", text: "hi" },
        p: { id: "p", type: "path", parentId: "f", d: "M0 50 H100", viewBox: [0, 0, 100, 100], stroke: { color: "#fff", width }, width: 20, height: 20 },
      },
    });
  const boxes = new Map<string, Box>([
    ["f", { x: 0, y: 0, w: 200, h: 100 }],
    ["t", { x: 22, y: 0, w: 30, h: 20 }],
    ["p", { x: 0, y: 0, w: 20, h: 20 }],
  ]);

  it("keeps the stroke width in viewBox units in the entry", () => {
    const list = displayList(make(10), boxes, undefined, { text: false });
    const at = Array.from({ length: list.count }, (_, i) => i).find((i) => list.data[i * DISPLAY_STRIDE] === 4)!;
    expect(list.data[at * DISPLAY_STRIDE + 12]).toBe(10);
  });

  it("measures the painted bounds with the stroke scaled by the viewBox", () => {
    const list = displayList(make(10), boxes, undefined, { text: false });
    expect(list.painted.has("p")).toBe(true);
    const wide = displayList(make(80), boxes, undefined, { text: false });
    expect(wide.painted.has("p")).toBe(false);
  });
});

describe("displayList text", () => {
  const textDoc = (extra: Record<string, unknown>) =>
    parseDocument({
      format: "paprika/1",
      id: "d",
      rootIds: ["t"],
      nodes: { t: { id: "t", type: "text", text: "Hi you", fontSize: 20, lineHeight: 1.5, color: "#ff0000", ...extra } },
    });

  it("emits a text entry with glyphs on the Inter baseline and the color packed", () => {
    const list = displayList(textDoc({ fontWeight: 600 }), new Map([["t", { x: 10, y: 20, w: 100, h: 30 }]]));
    expect(list.count).toBe(1);
    const e = Array.from(list.data.slice(0, DISPLAY_STRIDE));
    expect(e.slice(0, 6)).toEqual([5, 10, 20, 100, 30, 0]);
    expect(e.slice(8, 12)).toEqual([1, 0, 0, 1]);
    expect([...list.painted]).toEqual(["t"]);
    const [head, line] = list.texts.split("|") as [string, string];
    expect(head).toBe("600 20");
    const nums = line.split(" ").map(Number);
    const ascent = Math.round((20 * 1984) / 2048);
    const descent = Math.round((20 * 494) / 2048);
    expect(nums[0]).toBe(Math.floor((30 - ascent - descent) / 2) + ascent);
    expect(nums.slice(1, 3)).toEqual(["H".codePointAt(0), 0]);
    expect(nums.filter((_, i) => i % 2 === 1)).not.toContain(" ".codePointAt(0));
    expect((nums.length - 1) / 2).toBe(5);
  });

  it("rounds ascent, descent and half-leading as Chromium does, on the device pixel grid", () => {
    const at = (deviceScale: number) => Number(displayList(textDoc({ fontSize: 13 }), new Map([["t", { x: 0, y: 0, w: 100, h: 20 }]]), undefined, { deviceScale }).texts.split("|")[1]!.split(" ")[0]);
    expect(at(1)).toBe(14);
    expect(at(2)).toBe(14.5);
  });

  it("matches Chromium geometricPrecision CSS-pixel baselines and local rounding before zoom (PAP-A-202)", () => {
    const baselines = (extra: Record<string, unknown>, y: number, deviceScale = 1) =>
      displayList(textDoc(extra), new Map([["t", { x: 0, y, w: 200, h: 120 }]]), undefined, { deviceScale, geometricText: true })
        .texts.split("|")
        .slice(1)
        .map((l) => Number(l.split(" ")[0]));
    // 14px / 1.4: geometricPrecision uses ascent = content - ceil(descent) = 17 - 4 = 13 -> baseline 14 (independent of DPR).
    expect(baselines({ fontSize: 14, lineHeight: 1.4 }, 0, 1)).toEqual([14]);
    expect(baselines({ fontSize: 14, lineHeight: 1.4 }, 0, 2)).toEqual([14]);
    // Fractional box.y: Blink rounds each line's (box.y + baseline) in CSS px before the world scale transform.
    expect(baselines({ fontSize: 14, lineHeight: 1.4 }, 503.171875, 1)).toEqual([517 - 503.171875]);
    // Multi-line fractional line-height (16px * 1.7 = 27.1875): each line snaps independently in world CSS px.
    const multi = baselines({ text: "A\nB\nC", fontSize: 16, lineHeight: 1.7 }, 200.4, 1);
    expect(multi.map((b) => Math.round((200.4 + b) * 1e4) / 1e4)).toEqual([219, 247, 274]);
  });

  it("wraps at the box width, aligns each line and skips hidden or fontless text", () => {
    const doc = textDoc({ width: 40, textAlign: "right" });
    const list = displayList(doc, new Map([["t", { x: 0, y: 0, w: 40, h: 60 }]]));
    const lines = list.texts.split("|").slice(1).map((l) => l.split(" ").map(Number));
    expect(lines).toHaveLength(2);
    expect(lines[1]![0]! - lines[0]![0]!).toBeCloseTo(30, 4);
    expect(lines[1]![2]!).toBeGreaterThan(0);
    expect(displayList(doc, new Map([["t", { x: 0, y: 0, w: 40, h: 60 }]]), undefined, { text: false }).count).toBe(0);
    const hidden = displayList(doc, new Map([["t", { x: 0, y: 0, w: 40, h: 60 }]]), undefined, { hidden: new Set(["t"]) });
    expect(hidden.count).toBe(0);
    expect(hidden.painted.size).toBe(0);
  });

  it("paints the box of a filled text node under its glyphs", () => {
    const list = displayList(textDoc({ fill: "#00ff00" }), new Map([["t", { x: 0, y: 0, w: 60, h: 30 }]]));
    expect(list.count).toBe(2);
    expect(list.data[0]).toBe(0);
    expect(list.data[DISPLAY_STRIDE]).toBe(5);
  });
});

describe("displayList shadows", () => {
  const card = (shadow: unknown) =>
    parseDocument({
      format: "paprika/1",
      id: "s",
      tokens: {},
      rootIds: ["c"],
      nodes: { c: { id: "c", type: "frame", x: 0, y: 0, width: 80, height: 40, fill: "#fff", radius: 6, stroke: { color: "#000", width: 3 }, shadow } },
    });
  const kinds = (d: Document) => {
    const l = displayList(d, new Map([["c", { x: 0, y: 0, w: 80, h: 40 }]]));
    return { l, kinds: Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE]) };
  };

  it("draws the first outer shadow with the box and the others below it, last first", () => {
    const { l, kinds: k } = kinds(card([{ x: 0, y: 2, blur: 4, color: "#000" }, { x: 0, y: 8, blur: 16, color: "#f00" }, { x: 0, y: 16, blur: 32, color: "#0f0" }]));
    expect(k).toEqual([6, 6, 2, 3]);
    expect(l.data[18]).toBe(16);
    expect(l.data[DISPLAY_STRIDE + 18]).toBe(8);
    expect(l.data[2 * DISPLAY_STRIDE + 18]).toBe(2);
  });

  it("splits fill and stroke around inset shadows, which know the border width", () => {
    const { l, kinds: k } = kinds(card([{ x: 0, y: 2, blur: 4, color: "#000", inner: true }, { x: 1, y: 1, blur: 0, color: "#f00", inner: true }]));
    expect(k).toEqual([0, 7, 7, 2, 3]);
    expect(l.data[12]).toBe(0);
    expect(l.data[11]).toBe(1);
    expect(l.data[DISPLAY_STRIDE + 12]).toBe(3);
    expect(l.data[DISPLAY_STRIDE + 17]).toBe(1);
    expect(l.data[2 * DISPLAY_STRIDE + 18]).toBe(2);
    expect(l.data[3 * DISPLAY_STRIDE + 11]).toBe(0);
    expect(l.data[3 * DISPLAY_STRIDE + 12]).toBe(3);
  });
});

describe("displayList gradients", () => {
  it("writes one gradient line per filled node and points the item at it", () => {
    const d = parseDocument({
      format: "paprika/1",
      id: "g",
      tokens: { warm: "#ff0000" },
      rootIds: ["a", "b"],
      nodes: {
        a: { id: "a", type: "rect", x: 0, y: 0, width: 40, height: 20, fill: "#00ff00", gradient: { type: "linear", angle: 90, stops: [{ color: "#0000ff", offset: 1 }, { color: "$warm", offset: 0 }] } },
        b: { id: "b", type: "ellipse", x: 50, y: 0, width: 20, height: 20, gradient: { type: "radial", cx: 0.25, radius: 0.75, stops: [{ color: "#fff", offset: 0 }, { color: "#00000000", offset: 1 }] } },
      },
    });
    const l = displayList(d, new Map([["a", { x: 0, y: 0, w: 40, h: 20 }], ["b", { x: 50, y: 0, w: 20, h: 20 }]]));
    expect(l.gradients.split("\n")).toEqual(["linear 90 0.5 0.5 0.5|0 1 0 0 1|1 0 0 1 1", "radial 180 0.25 0.5 0.75|0 1 1 1 1|1 0 0 0 0"]);
    expect(l.data[32]).toBe(1);
    expect(Array.from(l.data.slice(8, 12))).toEqual([0, 0, 0, 0]);
    expect(l.data[DISPLAY_STRIDE + 32]).toBe(2);
    expect([...l.painted].sort()).toEqual(["a", "b"]);
  });
});

describe("displayList outlines", () => {
  const one = (node: Record<string, unknown>) => {
    const d = parseDocument({ format: "paprika/1", id: "o", tokens: {}, rootIds: ["n"], nodes: { n: { id: "n", x: 10, y: 10, width: 40, height: 20, fill: "#fff", ...node } } });
    const l = displayList(d, new Map([["n", { x: 10, y: 10, w: 40, h: 20 }]]));
    return Array.from({ length: l.count }, (_, i) => Array.from(l.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE)));
  };

  it("draws an outline as an outside stroke on the box grown by its offset, after the node", () => {
    const [box, line] = one({ type: "rect", radius: 4, outline: { color: "#ff0000", width: 2, offset: 3, style: "dashed" } });
    expect(box![12]).toBe(0);
    expect(line!.slice(0, 6)).toEqual([0, 7, 7, 46, 26, 7]);
    expect(line!.slice(8, 17)).toEqual([0, 0, 0, 0, 2, 1, 0, 0, 1]);
    expect(line!.slice(25, 32)).toEqual([7, 7, 7, 2, 6, 4, 0]);
  });

  it("draws the outline of a frame after its children", () => {
    const d = parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["f"],
      nodes: { f: { id: "f", type: "frame", width: 40, height: 40, clip: true, outline: { color: "#000", width: 1 }, children: ["c"] }, c: { id: "c", type: "rect", parentId: "f", width: 10, height: 10, fill: "#f00" } },
    });
    const l = displayList(d, new Map([["f", { x: 0, y: 0, w: 40, h: 40 }], ["c", { x: 0, y: 0, w: 10, h: 10 }]]));
    expect(Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE])).toEqual([2, 0, 3, 0]);
    expect(l.data[3 * DISPLAY_STRIDE + 12]).toBe(1);
  });

  it("turns the outline into a ring shadow when an outside stroke already uses the CSS outline", () => {
    const items = one({ type: "rect", stroke: { color: "#000", width: 2, position: "outside" }, outline: { color: "#ff0000", width: 3 } });
    expect(items).toHaveLength(1);
    expect(items[0]!.slice(17, 25)).toEqual([0, 0, 0, 3, 1, 0, 0, 1]);
  });
});

describe("displayList images", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const one = (node: Record<string, unknown>, assets?: Record<string, string>) => {
    const d = parseDocument({ format: "paprika/1", id: "o", tokens: {}, assets, rootIds: ["n"], nodes: { n: { id: "n", type: "image", x: 10, y: 10, width: 40, height: 20, src: PNG, ...node } } });
    const l = displayList(d, new Map([["n", { x: 10, y: 10, w: 40, h: 20 }]]));
    return { l, items: Array.from({ length: l.count }, (_, i) => Array.from(l.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE))) };
  };

  it("draws the picture between the fill and the stroke, in the content box inside an inside border", () => {
    const { l, items } = one({ fit: "contain", radius: 6, fill: "#ffffff", stroke: { color: "#000000", width: 2 } });
    expect(items.map((it) => it[0])).toEqual([0, 8, 0]);
    expect(items[0]![12]).toBe(0);
    expect(items[2]![12]).toBe(2);
    expect(items[1]!.slice(0, 9)).toEqual([8, 12, 12, 36, 16, 4, 0, 1, 1]);
    expect(items[1]!.slice(25, 28)).toEqual([4, 4, 4]);
    expect(items[1]![32]).toBe(1);
    expect(l.images).toEqual([PNG]);
    expect(l.painted.has("n")).toBe(true);
  });

  it("marks a pixelated image so the renderer samples the nearest pixel", () => {
    const flag = (node: Record<string, unknown>) => one(node).items.find((it) => it[0] === 8)![9];
    expect(flag({})).toBe(0);
    expect(flag({ rendering: "smooth" })).toBe(0);
    expect(flag({ rendering: "pixelated" })).toBe(1);
  });

  it("resolves an asset and shares one table entry between images with the same source", () => {
    const d = parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      assets: { photo: PNG },
      rootIds: ["a", "b"],
      nodes: { a: { id: "a", type: "image", width: 10, height: 10, src: "$photo" }, b: { id: "b", type: "image", width: 10, height: 10, src: PNG, fit: "fill" } },
    });
    const l = displayList(d, new Map([["a", { x: 0, y: 0, w: 10, h: 10 }], ["b", { x: 20, y: 0, w: 10, h: 10 }]]));
    const pics = Array.from({ length: l.count }, (_, i) => Array.from(l.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE))).filter((it) => it[0] === 8);
    expect(pics.map((it) => [it[8], it[32]])).toEqual([[0, 1], [2, 1]]);
    expect(l.images).toEqual([PNG]);
  });

  it("leaves a hidden image to the DOM", () => {
    const d = parseDocument({ format: "paprika/1", id: "o", tokens: {}, rootIds: ["n"], nodes: { n: { id: "n", type: "image", width: 40, height: 20, src: PNG } } });
    const l = displayList(d, new Map([["n", { x: 0, y: 0, w: 40, h: 20 }]]), undefined, { hidden: new Set(["n"]) });
    expect(l.count).toBe(0);
    expect(l.images).toEqual([]);
    expect(l.domPainted.has("n")).toBe(true);
  });

  it("leaves a remote image to the DOM", () => {
    const { l } = one({ src: "https://example.com/a.png" });
    expect(l.count).toBe(0);
    expect(l.domPainted.has("n")).toBe(true);
  });

  it("emits a sprite as a nearest-neighbor image and honors spriteFrames", () => {
    const d = parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["sp"],
      nodes: {
        sp: {
          id: "sp",
          type: "sprite",
          x: 0,
          y: 0,
          width: 64,
          height: 64,
          gridWidth: 4,
          gridHeight: 4,
          frames: [{ duration: 100 }, { duration: 100 }],
          children: ["l0"],
        },
        l0: { id: "l0", type: "sprite_layer", parentId: "sp" },
      },
    });
    const boxes = new Map([["sp", { x: 0, y: 0, w: 64, h: 64 }]]);
    const l0 = displayList(d, boxes);
    const items0 = Array.from({ length: l0.count }, (_, i) => Array.from(l0.data.slice(i * DISPLAY_STRIDE, (i + 1) * DISPLAY_STRIDE)));
    const img0 = items0.find((it) => it[0] === 8)!;
    expect(img0[8]).toBe(2); // FIT.fill
    expect(img0[9]).toBe(1); // pixelated / nearest sampling
    expect(l0.images).toEqual(["sprite:sp@0"]);
    expect(l0.painted.has("sp")).toBe(true);

    const l1 = displayList(d, boxes, undefined, { spriteFrames: new Map([["sp", 1]]) });
    expect(l1.images).toEqual(["sprite:sp@1"]);
  });
});

describe("displayList layer blur", () => {
  const doc = () =>
    parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["f"],
      nodes: {
        f: { id: "f", type: "frame", width: 40, height: 40, fill: "#ffffff", clip: true, filter: { blur: 6 }, children: ["c"] },
        c: { id: "c", type: "rect", parentId: "f", width: 10, height: 10, fill: "#ff0000" },
      },
    });
  const boxes = new Map([["f", { x: 0, y: 0, w: 40, h: 40 }], ["c", { x: 0, y: 0, w: 10, h: 10 }]]);

  it("wraps a blurred node and its children in a filter layer", () => {
    const l = displayList(doc(), boxes);
    const kinds = Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE]);
    expect(kinds).toEqual([9, 2, 0, 3, 3]);
    expect(l.data[19]).toBe(6);
    expect(l.painted.has("f")).toBe(true);
  });

  it("leaves a blurred node to the DOM for a renderer without filters", () => {
    const l = displayList(doc(), boxes, undefined, { blur: false });
    expect(l.domPainted.has("f")).toBe(true);
    expect(Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE])).not.toContain(9);
  });
});

describe("displayList backdrop blur", () => {
  const doc = () =>
    parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["b", "g"],
      nodes: {
        b: { id: "b", type: "rect", width: 40, height: 40, fill: "#ff0000" },
        g: { id: "g", type: "rect", x: 10, y: 10, width: 20, height: 20, radius: 4, fill: "#ffffff40", backdropFilter: { blur: 5 } },
      },
    });
  const boxes = new Map([["b", { x: 0, y: 0, w: 40, h: 40 }], ["g", { x: 10, y: 10, w: 20, h: 20 }]]);

  it("puts a backdrop item with the node's box and blur before its paint", () => {
    const l = displayList(doc(), boxes);
    const kinds = Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE]);
    expect(kinds).toEqual([0, 10, 0]);
    const at = DISPLAY_STRIDE;
    expect([l.data[at + 1], l.data[at + 2], l.data[at + 3], l.data[at + 4], l.data[at + 5], l.data[at + 19]]).toEqual([10, 10, 20, 20, 4, 5]);
    expect(l.data[at + 11]).toBe(0);
    expect(l.painted.has("g")).toBe(true);
  });

  it("leaves a frosted node to the DOM for a renderer without filters, and nothing above it can be painted under it", () => {
    const l = displayList(doc(), boxes, undefined, { blur: false });
    expect(l.domPainted.has("g")).toBe(true);
    expect(Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE])).not.toContain(10);
  });
});

describe("displayList pixel snapping", () => {
  const doc = () =>
    parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["r", "p"],
      nodes: {
        r: { id: "r", type: "rect", x: 10.4, y: 3.6, width: 20.3, height: 10, fill: "#ff0000", stroke: { color: "#000", width: 0.5 } },
        p: { id: "p", type: "path", x: 0, y: 0, width: 10, height: 10, d: "M0 0 L10 10", stroke: { color: "#000", width: 0.5 } },
      },
    });
  const boxes = new Map([["r", { x: 10.4, y: 3.6, w: 20.3, h: 10 }], ["p", { x: 0, y: 0, w: 10, h: 10 }]]);
  const fields = (deviceScale: number) => {
    const l = displayList(doc(), boxes, undefined, { deviceScale });
    return { box: Array.from(l.data.slice(1, 5)), border: l.data[12], path: l.data[DISPLAY_STRIDE + 12] };
  };

  it("snaps box edges to device pixels and border widths down to whole device pixels, at least one", () => {
    expect(fields(1)).toEqual({ box: [10, 4, 21, 10], border: 1, path: 0.5 });
    expect(fields(2)).toEqual({ box: [10.5, 3.5, 20, 10], border: 0.5, path: 0.5 });
  });
});

describe("displayList color filters", () => {
  const doc = () =>
    parseDocument({
      format: "paprika/1",
      id: "o",
      tokens: {},
      rootIds: ["pic"],
      nodes: {
        pic: {
          id: "pic",
          type: "image",
          x: 0,
          y: 0,
          width: 36,
          height: 36,
          src: "data:image/png;base64,aaaa",
          filter: { blur: 2, saturate: 1.5, grayscale: 0.25, brightness: 1.1, sepia: 0.2, invert: 0.1, hueRotate: 45 },
        },
      },
    });
  const boxes = new Map([["pic", { x: 0, y: 0, w: 36, h: 36 }]]);

  it("wraps a color-filtered image in pushFilter/popClip with color slots and keeps blur-free GPU off", () => {
    const l = displayList(doc(), boxes);
    const kinds = Array.from({ length: l.count }, (_, i) => l.data[i * DISPLAY_STRIDE]);
    expect(kinds).toEqual([9, 0, 8, 0, 3]);
    expect(l.painted.has("pic")).toBe(true);
    expect(l.data[12]).toBe(1);
    expect(l.data[13]).toBeCloseTo(1.5);
    expect(l.data[14]).toBeCloseTo(0.25);
    expect(l.data[15]).toBeCloseTo(1.1);
    expect(l.data[16]).toBeCloseTo(0.2);
    expect(l.data[17]).toBeCloseTo(0.1);
    expect(l.data[18]).toBeCloseTo(45);
    expect(l.data[19]).toBeCloseTo(2);

    const gpu = displayList(doc(), boxes, undefined, { blur: false });
    expect(gpu.painted.has("pic")).toBe(false);
    expect(gpu.domPainted.has("pic")).toBe(true);
  });
});
