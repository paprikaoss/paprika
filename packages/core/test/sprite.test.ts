import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  applyOps,
  base64Decode,
  base64Encode,
  copyId,
  createDocument,
  decodeCel,
  describeDesignSystem,
  describeNode,
  duplicateOps,
  encodeCel,
  encodePNG,
  exportSVG,
  frameComposer,
  exportReact,
  parseDocument,
  renderHTML,
  rleDecode,
  rleEncode,
  spriteDataURL,
  spriteFrameDoc,
  spritePNG,
  spriteRaster,
  type Document,
} from "../src/index.js";

const idx = (...v: number[]) => Uint8Array.from(v);
const cel = (x: number, y: number, w: number, h: number, px: Uint8Array, bpp = 1) => ({ x, y, w, h, data: encodeCel(px, bpp) });

function sprite(extra: Record<string, unknown> = {}, layers: Record<string, unknown>[] = []): Document {
  return applyOps(createDocument("t", "d"), [
    {
      op: "create",
      node: {
        type: "sprite",
        id: "s",
        gridWidth: 4,
        gridHeight: 2,
        width: 64,
        height: 32,
        palette: [{ color: "#00000000" }, { color: "#ff0000" }, { color: "#00ff0080" }, { color: "$brand" }],
        frames: [{ duration: 100 }, { duration: 50 }],
        ...extra,
        children: layers,
      },
    },
    { op: "set_tokens", tokens: { brand: "#0000ff" } },
  ]).doc;
}

const pixel = (doc: Document, frame: number, x: number, y: number) => {
  const r = spriteRaster(doc, "s", frame);
  return [...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];
};

describe("cel codec", () => {
  it("round-trips base64 of every length", () => {
    for (let n = 0; n < 7; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97) & 255);
      expect([...base64Decode(base64Encode(bytes))!]).toEqual([...bytes]);
    }
    expect(base64Encode(idx(255, 254, 253, 1))).toBe("//79AQ==");
    expect(base64Decode("ab$=")).toBeUndefined();
    expect(base64Decode("abc")).toBeUndefined();
  });

  it("packs runs of up to 129 pixels and literals of up to 128", () => {
    const run = new Uint8Array(130).fill(7);
    expect([...rleEncode(run, 1)]).toEqual([255, 7, 0, 7]);
    const lit = Uint8Array.from({ length: 129 }, (_, i) => i);
    const packed = rleEncode(lit, 1);
    expect(packed[0]).toBe(127);
    expect(packed[129]).toBe(0);
    expect([...(rleDecode(packed, 1, 129) as Uint8Array)]).toEqual([...lit]);
    const rgba = Uint8Array.from([1, 2, 3, 4, 1, 2, 3, 4, 9, 9, 9, 9]);
    expect([...(rleDecode(rleEncode(rgba, 4), 4, 3) as Uint8Array)]).toEqual([...rgba]);
  });

  it("reports a short, long or cut stream", () => {
    expect(rleDecode(idx(130, 1), 1, 5)).toBe("data holds 4 pixels; it needs 5");
    expect(rleDecode(idx(130, 1), 1, 3)).toBe("data holds more than 3 pixels");
    expect(rleDecode(idx(3, 1), 1, 4)).toBe("data ends inside a run");
    expect(decodeCel({ x: 0, y: 0, w: 1, h: 1, data: "@@@@" }, 1)).toBe("data is not base64");
  });
});

describe("sprite nodes", () => {
  const base = () =>
    sprite({}, [
      { type: "sprite_layer", id: "l0", name: "base", cels: { "0": cel(0, 0, 4, 2, idx(0, 1, 1, 1, 2, 0, 0, 3)), "1": { link: 0 } } },
      { type: "sprite_layer", id: "l1", opacity: 0.5, cels: { "0": cel(0, 0, 1, 1, idx(3)) } },
    ]);

  it("composes visible layers bottom to top through the palette", () => {
    const doc = base();
    expect(pixel(doc, 0, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(doc, 0, 0, 1)).toEqual([0, 255, 0, 128]);
    expect(pixel(doc, 0, 3, 1)).toEqual([0, 0, 255, 255]);
    expect(pixel(doc, 0, 0, 0)).toEqual([0, 0, 255, 128]);
    expect(pixel(doc, 1, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(doc, 1, 3, 1)).toEqual([0, 0, 255, 255]);
  });

  it("blends a half-transparent layer over an opaque one", () => {
    const doc = applyOps(base(), [{ op: "update", id: "l1", props: { cels: { "0": cel(1, 0, 1, 1, idx(3)) } } }]).doc;
    expect(pixel(doc, 0, 1, 0)).toEqual([127, 0, 128, 255]);
  });

  it("leaves out hidden and reference layers, and a theme mode swaps token colors", () => {
    let doc = applyOps(base(), [{ op: "update", id: "l0", props: { reference: true } }]).doc;
    expect(pixel(doc, 0, 1, 0)).toEqual([0, 0, 0, 0]);
    doc = applyOps(base(), [{ op: "update", id: "l0", props: { visible: false } }]).doc;
    expect(pixel(doc, 0, 3, 1)).toEqual([0, 0, 0, 0]);
    doc = applyOps(base(), [
      { op: "set_tokens", mode: "night", tokens: { brand: "#112233" } },
      { op: "update", id: "s", props: { gridWidth: 4 } },
    ]).doc;
    doc = applyOps(doc, [{ op: "create", node: { type: "frame", id: "f", mode: "night" } }, { op: "move", id: "s", parentId: "f" }]).doc;
    expect(pixel(doc, 0, 3, 1)).toEqual([17, 34, 51, 255]);
  });

  it("reads rgba cels and clips them to the grid", () => {
    const doc = sprite({ colorMode: "rgba", gridWidth: 1, gridHeight: 1 }, [
      { type: "sprite_layer", id: "l0", cels: { "0": cel(0, 0, 2, 1, idx(10, 20, 30, 255, 1, 2, 3, 4), 4) } },
    ]);
    const r = spriteRaster(doc, "s", 0);
    expect([r.width, r.height, ...r.data]).toEqual([1, 1, 10, 20, 30, 255]);
    expect(() => spriteRaster(doc, "s", 2)).toThrow('frame 2 does not exist; sprite "s" has 2 frame(s)');
    expect(() => spriteRaster(doc, "l0")).toThrow('"l0" is not a sprite');
  });

  it("keeps layers inside their sprite", () => {
    const doc = base();
    expect(() => applyOps(doc, [{ op: "create", parentId: "s", node: { type: "rect", id: "x" } }])).toThrow("a sprite only takes sprite_layer children (got rect)");
    expect(() => applyOps(doc, [{ op: "create", node: { type: "sprite_layer", id: "x" } }])).toThrow("a sprite_layer can only be a child of a sprite");
    expect(() => applyOps(doc, [{ op: "move", id: "l0", parentId: null }])).toThrow("a sprite_layer can only be a child of a sprite");
    const other = applyOps(doc, [{ op: "create", node: { type: "sprite", id: "s2" } }]).doc;
    expect(() => applyOps(other, [{ op: "move", id: "l0", parentId: "s2" }])).toThrow('a sprite_layer cannot leave its sprite "s"');
    expect(applyOps(doc, [{ op: "move", id: "l0", parentId: "s", index: 1 }]).doc.nodes.s).toMatchObject({ children: ["l1", "l0"] });
  });

  it("checks cels against frames, links and the color mode", () => {
    const doc = base();
    const layer = (cels: unknown) => [{ op: "create" as const, parentId: "s", node: { type: "sprite_layer" as const, id: "x", cels } }];
    expect(() => applyOps(doc, layer({ "5": cel(0, 0, 1, 1, idx(1)) }))).toThrow('cel 5 of "x" is past the last frame (the sprite has 2 frame(s))');
    expect(() => applyOps(doc, layer({ "0": cel(0, 0, 2, 1, idx(1)) }))).toThrow('cel 0 of "x": data holds 1 pixels; it needs 2');
    expect(() => applyOps(doc, layer({ "0": { link: 1 } }))).toThrow('cel 0 of "x" links to frame 1, which has no pixels in this layer');
    expect(() => applyOps(doc, layer({ "0": { x: 0, link: 1 } }))).toThrow("a cel is {x, y, w, h, data} or {link: frame}");
    expect(() => applyOps(doc, layer({ "01": { link: 1 } }))).toThrow("cels.01: Invalid key in record");
    expect(() => applyOps(doc, [{ op: "update", id: "s", props: { colorMode: "rgba" } }])).toThrow('sprite "s" has pixels; colorMode can change only while its layers are empty');
    expect(() => applyOps(doc, [{ op: "update", id: "s", props: { frames: [{ duration: 1 }] } }])).toThrow('cel 1 of "l0" is past the last frame (the sprite has 1 frame(s))');
    expect(() => applyOps(doc, [{ op: "update", id: "s", props: { tags: [{ name: "walk", from: 1, to: 2 }] } }])).toThrow('tag "walk" ends at frame 2; the sprite has 2 frame(s)');
    expect(() => applyOps(doc, [{ op: "update", id: "s", props: { tags: [{ name: "walk", from: 1, to: 0 }] } }])).toThrow('tag "walk" starts after it ends (from 1, to 0)');
    const empty = sprite();
    expect(applyOps(empty, [{ op: "update", id: "s", props: { colorMode: "rgba" } }]).doc.nodes.s).toMatchObject({ colorMode: "rgba" });
  });

  it("caps the layers of a sprite", () => {
    const layers = Array.from({ length: 65 }, (_, i) => ({ type: "sprite_layer", id: `l${i}` }));
    expect(() => sprite({}, layers)).toThrow('sprite "s" has 65 layers; the limit is 64');
  });

  it("undoes a delete and duplicates a sprite or a layer with its cels", () => {
    const doc = base();
    const del = applyOps(doc, [{ op: "delete", id: "s" }]);
    expect(Object.keys(del.doc.nodes)).toEqual([]);
    expect(applyOps(del.doc, del.inverse).doc.nodes).toEqual(doc.nodes);
    const copy = applyOps(doc, duplicateOps(doc, ["s"]).ops).doc;
    const twin = Object.values(copy.nodes).find((n) => n.type === "sprite" && n.id !== "s")!;
    expect(twin.type === "sprite" && twin.children.map((c) => copy.nodes[c]?.type)).toEqual(["sprite_layer", "sprite_layer"]);
    const layer = applyOps(doc, duplicateOps(doc, ["l0"]).ops).doc;
    const kids = layer.nodes.s?.type === "sprite" ? layer.nodes.s.children : [];
    expect(kids).toHaveLength(3);
    expect(kids[0]).toBe("l0");
    expect(layer.nodes[kids[1]!]).toMatchObject({ type: "sprite_layer", cels: doc.nodes.l0?.type === "sprite_layer" ? doc.nodes.l0.cels : {} });
  });

  it("groups and ungroups sprites, and refuses grouping sprite layers", () => {
    const doc = applyOps(base(), [
      {
        op: "create",
        node: {
          type: "sprite",
          id: "s2",
          x: 80,
          y: 20,
          width: 32,
          height: 32,
          gridWidth: 4,
          gridHeight: 2,
          palette: [{ color: "#00000000" }, { color: "#ff0000" }],
          children: [{ type: "sprite_layer", id: "s2l0" }],
        },
      },
    ]).doc;
    const grouped = applyOps(doc, [{ op: "group", ids: ["s", "s2"], id: "g1", name: "Sprites" }]);
    const g = grouped.doc.nodes.g1;
    expect(g?.type === "group" && g.children).toEqual(["s", "s2"]);
    expect(g?.type === "group" && g.width).toBe(112);
    expect(g?.type === "group" && g.height).toBe(52);
    const ungrouped = applyOps(grouped.doc, [{ op: "ungroup", ids: ["g1"] }]);
    expect(ungrouped.doc.nodes.g1).toBeUndefined();
    expect(ungrouped.doc.nodes.s?.parentId).toBeNull();
    expect(ungrouped.doc.nodes.s2?.type === "sprite" && ungrouped.doc.nodes.s2.x).toBe(80);
    expect(() => applyOps(doc, [{ op: "group", ids: ["l0"] }])).toThrow('sprite_layer');
  });

  it("supports sprites inside frame components and instances (including groups, scaling, overrides, and detach)", () => {
    const baseDoc = base();
    const comp = applyOps(baseDoc, [
      { op: "create", node: { type: "frame", id: "f", name: "HUD", width: 200, height: 120, component: true } },
      { op: "move", id: "s", parentId: "f" },
      { op: "group", ids: ["s"], id: "g", name: "Icons" },
      { op: "create", node: { type: "frame", id: "i1", instanceOf: "f", x: 240, y: 0, scale: 2 } },
    ]).doc;

    const gCopyId = copyId("i1", "g");
    const sCopyId = copyId("i1", "s");
    const l0CopyId = copyId("i1", "l0");
    expect(comp.nodes[gCopyId]?.type).toBe("group");
    const sCopy = comp.nodes[sCopyId];
    expect(sCopy?.type).toBe("sprite");
    expect(sCopy?.type === "sprite" && sCopy.children).toEqual([l0CopyId, copyId("i1", "l1")]);
    expect(sCopy?.type === "sprite" && sCopy.width).toBe(128);
    expect(sCopy?.type === "sprite" && sCopy.height).toBe(64);
    expect(comp.nodes[l0CopyId]).toMatchObject({ type: "sprite_layer", parentId: sCopyId, sourceId: "l0" });
    expect(spriteRaster(comp, sCopyId, 0)).toEqual(spriteRaster(comp, "s", 0));

    // Painting master sprite syncs into the instance copy
    const painted = applyOps(comp, [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 0, y: 0, values: [2] }] }]);
    expect(spriteRaster(painted.doc, sCopyId, 0)).toEqual(spriteRaster(painted.doc, "s", 0));
    expect(applyOps(painted.doc, painted.inverse).doc.nodes[l0CopyId]).toEqual(comp.nodes[l0CopyId]);

    // Read-only pixels/layers on copied sprite; scene overrides allowed
    expect(() => applyOps(painted.doc, [{ op: "paint", id: l0CopyId, frame: 0, runs: [{ x: 0, y: 0, values: [1] }] }])).toThrow(/"i1" is an instance/);
    expect(() => applyOps(painted.doc, [{ op: "sprite_frames", id: sCopyId, action: "insert", at: 0 }])).toThrow(/"i1" is an instance/);
    expect(() => applyOps(painted.doc, [{ op: "update", id: l0CopyId, props: { visible: false } }])).toThrow(/"i1" is an instance/);
    expect(() => applyOps(painted.doc, [{ op: "update", id: sCopyId, props: { palette: [{ color: "#000000" }] } }])).toThrow(/is a copy inside the instance "i1"/);
    const overridden = applyOps(painted.doc, [{ op: "update", id: sCopyId, props: { opacity: 0.5, visible: false, fill: "#112233" } }]).doc;
    expect(overridden.nodes[sCopyId]).toMatchObject({ opacity: 0.5, visible: false, fill: "#112233" });

    // Detaching unlocks sprite layers for independent painting
    const detached = applyOps(overridden, [{ op: "detach", ids: ["i1"] }]).doc;
    expect(detached.nodes[l0CopyId]?.type === "sprite_layer" && detached.nodes[l0CopyId].sourceId).toBeUndefined();
    const afterDetachPaint = applyOps(detached, [{ op: "paint", id: l0CopyId, frame: 0, runs: [{ x: 0, y: 0, values: [1] }] }]).doc;
    expect(spriteRaster(afterDetachPaint, sCopyId, 0).data).not.toEqual(spriteRaster(afterDetachPaint, "s", 0).data);
  });

  it("supports a sprite itself as a component, direct instances, nested instances, slots, design system, and detach", () => {
    const doc = applyOps(base(), [
      { op: "update", id: "s", props: { name: "Hero", component: true } },
      { op: "create", node: { type: "sprite", id: "si1", name: "Hero copy", instanceOf: "s", x: 160, y: 0, scale: 2, fill: "#223344" } },
    ]).doc;

    const si1 = doc.nodes.si1;
    expect(si1?.type).toBe("sprite");
    if (si1?.type !== "sprite") throw new Error("expected sprite");
    expect(si1.instanceOf).toBe("s");
    expect(si1.width).toBe(128);
    expect(si1.height).toBe(64);
    expect(si1.fill).toBe("#223344");
    expect(si1.overrides).toEqual({ s: { fill: "#223344" } });
    expect(si1.children).toEqual([copyId("si1", "l0"), copyId("si1", "l1")]);
    expect(spriteRaster(doc, "si1", 0)).toEqual(spriteRaster(doc, "s", 0));

    // Outline and design system recognize sprite components and instances
    expect(describeNode(doc.nodes.s!)).toContain("component");
    expect(describeNode(si1)).toContain("instanceOf=s");
    expect(describeNode(si1)).toContain("scale=2");
    expect(describeDesignSystem(doc).components.map((c) => c.id)).toEqual(["s"]);

    // Painting master sprite syncs to sprite instance; editing sprite instance pixels/frames/derived fields fails
    const painted = applyOps(doc, [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 3, y: 1, values: [2] }] }]).doc;
    expect(spriteRaster(painted, "si1", 0)).toEqual(spriteRaster(painted, "s", 0));
    expect(() => applyOps(painted, [{ op: "paint", id: copyId("si1", "l0"), frame: 0, runs: [{ x: 0, y: 0, values: [1] }] }])).toThrow(/"si1" is an instance/);
    expect(() => applyOps(painted, [{ op: "sprite_frames", id: "si1", action: "insert", at: 0 }])).toThrow(/"si1" is an instance/);
    expect(() => applyOps(painted, [{ op: "update", id: "si1", props: { palette: [{ color: "#ffffff" }] } }])).toThrow(/come from the component "s"/);
    expect(() => applyOps(painted, [{ op: "update", id: "si1", props: { gridWidth: 8 } }])).toThrow(/come from the component "s"/);
    expect(() => applyOps(painted, [{ op: "update", id: "si1", props: { component: true } }])).toThrow(/cannot be a component/);
    expect(() => applyOps(painted, [{ op: "create", node: { type: "frame", id: "bad", instanceOf: "s" } }])).toThrow(/is a frame, but component "s" is a sprite/);

    // Scene props (opacity, visible, fill, x, y, scale) work on sprite instance
    const styled = applyOps(painted, [{ op: "update", id: "si1", props: { opacity: 0.7, visible: false, fill: "#334455" } }]).doc;
    expect(styled.nodes.si1).toMatchObject({ opacity: 0.7, visible: false, fill: "#334455" });

    // Nested sprite instance inside a frame component + slot containing a sprite
    const nested = applyOps(styled, [
      {
        op: "create",
        node: {
          type: "frame",
          id: "card",
          width: 300,
          height: 200,
          component: true,
          children: [
            { type: "sprite", id: "nestedHero", instanceOf: "s", x: 10, y: 10 },
            { type: "frame", id: "slotBox", slot: "icon", x: 120, y: 10, width: 100, height: 100 },
          ],
        },
      },
      { op: "create", node: { type: "frame", id: "cardInst", instanceOf: "card", x: 400, y: 0, slots: { icon: ["s"] } } },
    ]).doc;
    const nestedHeroCopy = copyId("cardInst", "nestedHero");
    expect(nested.nodes[nestedHeroCopy]?.type).toBe("sprite");
    expect(spriteRaster(nested, nestedHeroCopy, 0)).toEqual(spriteRaster(nested, "s", 0));
    const slotSpriteCopy = copyId("cardInst", "slotBox/s");
    expect(nested.nodes[slotSpriteCopy]?.type).toBe("sprite");
    expect(spriteRaster(nested, slotSpriteCopy, 0)).toEqual(spriteRaster(nested, "s", 0));

    // Detaching sprite instance makes it independent and undoable
    const detached = applyOps(styled, [{ op: "detach", ids: ["si1"] }]);
    expect(detached.doc.nodes.si1?.type === "sprite" && detached.doc.nodes.si1.instanceOf).toBeUndefined();
    expect(detached.doc.nodes[copyId("si1", "l0")]?.type === "sprite_layer" && detached.doc.nodes[copyId("si1", "l0")]?.sourceId).toBeUndefined();
    const repainted = applyOps(detached.doc, [{ op: "paint", id: copyId("si1", "l0"), frame: 0, runs: [{ x: 0, y: 0, values: [3] }] }]).doc;
    expect(spriteRaster(repainted, "si1", 0).data).not.toEqual(spriteRaster(repainted, "s", 0).data);
    const undone = applyOps(detached.doc, detached.inverse).doc;
    expect(undone.nodes.si1?.type === "sprite" && undone.nodes.si1.instanceOf).toBe("s");
  });

  it("refuses a document with a loose layer", () => {
    const doc = structuredClone(base()) as unknown as { rootIds: string[]; nodes: Record<string, { parentId: string | null }> };
    doc.rootIds.push("l1");
    doc.nodes.l1!.parentId = null;
    const s = doc.nodes.s as unknown as { children: string[] };
    s.children = ["l0"];
    expect(() => parseDocument(doc)).toThrow('inconsistent document: a sprite_layer can only be a child of a sprite ("l1")');
  });
});

describe("sprite ops", () => {
  const base = () =>
    sprite({ tags: [{ name: "walk", from: 0, to: 1 }] }, [
      { type: "sprite_layer", id: "l0", cels: { "0": cel(1, 0, 2, 1, idx(1, 2)), "1": { link: 0 } } },
      { type: "sprite_layer", id: "l1", cels: { "1": cel(0, 1, 1, 1, idx(3)) } },
    ]);

  const roundTrip = (doc: Document, ops: Parameters<typeof applyOps>[1]) => {
    const r = applyOps(doc, ops);
    const back = applyOps(r.doc, r.inverse);
    expect(back.doc.nodes).toEqual(doc.nodes);
    expect(applyOps(back.doc, back.inverse).doc.nodes).toEqual(r.doc.nodes);
    return r;
  };

  const celOf = (doc: Document, layer: string, frame: number) => {
    const l = doc.nodes[layer];
    return l?.type === "sprite_layer" ? l.cels[String(frame)] : undefined;
  };

  it("paints runs and a rect, grows the cel and undoes only the touched pixels", () => {
    const r = roundTrip(base(), [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 0, y: 1, values: [3, 3] }], rect: { x: 3, y: 0, w: 1, h: 1, data: encodeCel(idx(1), 1) } }]);
    expect(celOf(r.doc, "l0", 0)).toMatchObject({ x: 0, y: 0, w: 4, h: 2 });
    expect(pixel(r.doc, 0, 0, 1)).toEqual([0, 0, 255, 255]);
    expect(pixel(r.doc, 0, 3, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(r.doc, 1, 0, 1)).toEqual([0, 0, 255, 255]);
    expect(r.inverse).toEqual([{ op: "paint", id: "l0", frame: 0, cel: { x: 1, y: 0, w: 2, h: 1 } }]);
    const small = applyOps(base(), [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 1, y: 0, values: [3] }] }]);
    expect(small.inverse).toEqual([{ op: "paint", id: "l0", frame: 0, runs: [{ x: 1, y: 0, values: [1] }] }]);
  });

  it("creates, removes and relinks cels, and needs unlink to paint a linked cel", () => {
    const made = roundTrip(base(), [{ op: "paint", id: "l1", frame: 0, runs: [{ x: 2, y: 1, values: [1] }] }]);
    expect(celOf(made.doc, "l1", 0)).toMatchObject({ x: 2, y: 1, w: 1, h: 1 });
    expect(made.inverse).toEqual([{ op: "paint", id: "l1", frame: 0, cel: null }]);
    roundTrip(base(), [{ op: "paint", id: "l0", frame: 0, cel: null }, { op: "paint", id: "l0", frame: 1, cel: null }]);
    roundTrip(base(), [{ op: "paint", id: "l1", frame: 0, cel: { link: 1 } }]);
    roundTrip(base(), [{ op: "paint", id: "l1", frame: 1, cel: { x: 0, y: 0, w: 4, h: 2 } }]);
    expect(() => applyOps(base(), [{ op: "paint", id: "l0", frame: 1, runs: [{ x: 0, y: 0, values: [1] }] }])).toThrow('cel 1 of "l0" links to frame 0; pass unlink: true to paint it');
    const un = roundTrip(base(), [{ op: "paint", id: "l0", frame: 1, unlink: true, runs: [{ x: 0, y: 0, values: [3] }] }]);
    expect(celOf(un.doc, "l0", 1)).toMatchObject({ x: 0, y: 0, w: 3, h: 1 });
    expect(pixel(un.doc, 0, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(un.inverse).toEqual([{ op: "paint", id: "l0", frame: 1, cel: { link: 0 } }]);
    const relink = roundTrip(un.doc, [{ op: "paint", id: "l0", frame: 1, cel: { link: 0 } }]);
    expect(relink.inverse).toEqual([{ op: "paint", id: "l0", frame: 1, runs: [{ x: 0, y: 0, values: [3] }], unlink: true, cel: { x: 0, y: 0, w: 3, h: 1 } }]);
  });

  it("restores pixels a cel keeps past the grid", () => {
    const wide = sprite({}, [{ type: "sprite_layer", id: "w", cels: { "0": cel(3, 0, 2, 2, idx(1, 1, 3, 3)) } }]);
    roundTrip(wide, [{ op: "paint", id: "w", frame: 0, cel: { x: 2, y: 0, w: 1, h: 1 } }]);
    roundTrip(wide, [{ op: "paint", id: "w", frame: 0, runs: [{ x: 4, y: 1, values: [2] }] }]);
    expect(() => applyOps(wide, [{ op: "paint", id: "w", frame: 0, runs: [{ x: 5, y: 0, values: [2] }] }])).toThrow("run 0 reaches past the 4×2 grid");
  });

  it("checks paint against the grid, the frames and the color mode", () => {
    const doc = base();
    expect(() => applyOps(doc, [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 3, y: 0, values: [1, 1] }] }])).toThrow("run 0 reaches past the 4×2 grid");
    expect(() => applyOps(doc, [{ op: "paint", id: "l0", frame: 0, rect: { x: 0, y: 1, w: 1, h: 2, data: encodeCel(idx(1, 1), 1) } }])).toThrow("rect reaches past the 4×2 grid");
    expect(() => applyOps(doc, [{ op: "paint", id: "l0", frame: 2, runs: [] }])).toThrow('frame 2 does not exist; sprite "s" has 2 frame(s)');
    expect(() => applyOps(doc, [{ op: "paint", id: "s", frame: 0, runs: [] }])).toThrow('"s" is not a sprite layer');
    expect(() => applyOps(doc, [{ op: "paint", id: "l0", frame: 0, rect: { x: 0, y: 0, w: 2, h: 1, data: encodeCel(idx(1), 1) } }])).toThrow("rect: data holds 1 pixels; it needs 2");
    expect(() => applyOps(doc, [{ op: "paint", id: "l1", frame: 0, cel: { link: 0 } }])).toThrow('cel 0 of "l1" links to frame 0, which has no pixels in this layer');
    const rgba = sprite({ colorMode: "rgba", gridWidth: 2, gridHeight: 1 }, [{ type: "sprite_layer", id: "c" }]);
    expect(() => applyOps(rgba, [{ op: "paint", id: "c", frame: 0, runs: [{ x: 0, y: 0, values: [1, 2, 3] }] }])).toThrow("run 0: rgba values come in fours (r, g, b, a)");
    const painted = roundTrip(rgba, [{ op: "paint", id: "c", frame: 0, runs: [{ x: 1, y: 0, values: [9, 8, 7, 255] }] }]);
    expect(pixel(painted.doc, 0, 1, 0)).toEqual([9, 8, 7, 255]);
  });

  it("inserts, duplicates, moves and deletes frames with their cels, links and tags", () => {
    const ins = roundTrip(base(), [{ op: "sprite_frames", id: "s", action: "insert", at: 1, count: 2, durations: [10, 20] }]);
    const s = ins.doc.nodes.s;
    expect(s?.type === "sprite" && [s.frames.map((f) => f.duration), s.tags[0]]).toEqual([[100, 10, 20, 50], expect.objectContaining({ from: 0, to: 3 })]);
    expect(celOf(ins.doc, "l0", 3)).toEqual({ link: 0 });
    expect(ins.inverse).toEqual([{ op: "sprite_frames", id: "s", action: "delete", at: 1, count: 2 }]);
    const dup = roundTrip(base(), [{ op: "sprite_frames", id: "s", action: "duplicate", at: 0, count: 2 }]);
    expect([0, 1, 2, 3].map((f) => celOf(dup.doc, "l0", f)?.link)).toEqual([undefined, 0, undefined, 2]);
    expect(pixel(dup.doc, 3, 0, 1)).toEqual([0, 0, 255, 255]);
    const mv = roundTrip(base(), [{ op: "sprite_frames", id: "s", action: "move", at: 0, to: 1 }]);
    expect(celOf(mv.doc, "l0", 0)).toEqual({ link: 1 });
    expect(mv.inverse).toEqual([{ op: "sprite_frames", id: "s", action: "move", at: 1, count: 1, to: 0 }]);
    const del = roundTrip(base(), [{ op: "sprite_frames", id: "s", action: "delete", at: 0 }]);
    expect(celOf(del.doc, "l0", 0)).toMatchObject({ x: 1, y: 0, w: 2, h: 1 });
    expect(del.doc.nodes.s).toMatchObject({ frames: [{ duration: 50 }], tags: [{ name: "walk", from: 0, to: 0 }] });
    roundTrip(base(), [{ op: "sprite_frames", id: "s", action: "delete", at: 1 }]);
  });

  it("undoes and redoes random paint and frame edits exactly", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    let doc = base();
    let applied = 0;
    for (let step = 0; step < 300; step++) {
      const s = doc.nodes.s;
      const frames = s?.type === "sprite" ? s.frames.length : 1;
      const layer = rnd(2) ? "l0" : "l1";
      const kind = rnd(6);
      let ops: Parameters<typeof applyOps>[1];
      if (kind === 0) ops = [{ op: "sprite_frames", id: "s", action: (["insert", "delete", "move", "duplicate"] as const)[rnd(4)], at: rnd(frames), to: undefined }];
      else if (kind === 1) ops = [{ op: "paint", id: layer, frame: rnd(frames), cel: rnd(3) ? { x: rnd(3), y: rnd(2), w: 1 + rnd(2), h: 1 } : rnd(2) ? null : { link: rnd(frames) } }];
      else ops = [{ op: "paint", id: layer, frame: rnd(frames), unlink: true, runs: [{ x: rnd(3), y: rnd(2), values: [rnd(4), rnd(4)].slice(0, 1 + rnd(2)) }] }];
      if (ops[0]!.op === "sprite_frames" && ops[0]!.action === "move") ops = [{ ...ops[0]!, at: 0, to: frames - 1 }];
      let r: ReturnType<typeof applyOps>;
      try {
        r = applyOps(doc, ops);
      } catch {
        continue;
      }
      const back = applyOps(r.doc, r.inverse);
      expect(back.doc.nodes).toEqual(doc.nodes);
      expect(applyOps(back.doc, back.inverse).doc.nodes).toEqual(r.doc.nodes);
      doc = r.doc;
      applied++;
    }
    expect(applied).toBeGreaterThan(150);
  });

  it("refuses frame edits that do not fit", () => {
    const doc = base();
    const sf = (o: Record<string, unknown>) => () => applyOps(doc, [{ op: "sprite_frames", id: "s", ...o } as never]);
    expect(sf({ action: "insert", at: 3 })).toThrow('insert at 3: sprite "s" has 2 frame(s)');
    expect(sf({ action: "delete", at: 0, count: 2 })).toThrow('sprite "s" needs at least one frame');
    expect(sf({ action: "delete", at: 1, count: 2 })).toThrow('frames 1..2 do not exist; sprite "s" has 2 frame(s)');
    expect(sf({ action: "move", at: 0 })).toThrow("move needs to (the first index of the frames after the move)");
    expect(sf({ action: "move", at: 0, to: 2 })).toThrow("move to 2: with 1 frame(s) moved, the last start is 1");
    expect(sf({ action: "delete", at: 0, to: 1 })).toThrow("to is only for move");
    expect(sf({ action: "insert", at: 0, count: 2, durations: [1] })).toThrow("durations has 1 entries; count is 2");
    expect(sf({ action: "insert", at: 0, count: 511 })).toThrow('sprite "s" would have 513 frames; the limit is 512');
    expect(() => applyOps(doc, [{ op: "sprite_frames", id: "l0", action: "insert", at: 0 }])).toThrow('"l0" is not a sprite');
  });
});

describe("sprite png", () => {
  function chunks(png: Uint8Array) {
    const view = new DataView(png.buffer, png.byteOffset);
    const out: { type: string; data: Uint8Array }[] = [];
    for (let p = 8; p < png.length; ) {
      const len = view.getUint32(p);
      out.push({ type: String.fromCharCode(...png.slice(p + 4, p + 8)), data: png.slice(p + 8, p + 8 + len) });
      p += 12 + len;
    }
    return out;
  }

  it("encodes rgba rows that zlib reads back, across stored blocks", () => {
    const w = 300;
    const h = 250;
    const rgba = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i * 7) & 255);
    const png = encodePNG(w, h, rgba);
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const parts = chunks(png);
    expect(parts.map((c) => c.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    const raw = inflateSync(parts[1]!.data);
    expect(raw.length).toBe((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      expect(raw[y * (w * 4 + 1)]).toBe(0);
      expect(Buffer.compare(raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1)), Buffer.from(rgba.subarray(y * w * 4, (y + 1) * w * 4)))).toBe(0);
    }
  });

  it("writes the frame as a pixelated png in html, react and svg exports", () => {
    const doc = sprite({}, [{ type: "sprite_layer", id: "l", cels: { "0": cel(0, 0, 4, 2, idx(1, 2, 1, 2, 2, 1, 2, 1)) } }]);
    const png = spritePNG(doc, "s");
    const raw = inflateSync(chunks(png)[1]!.data);
    const r = spriteRaster(doc, "s");
    expect(raw.length).toBe(2 * 17);
    expect([...raw.subarray(1, 17)]).toEqual([...r.data.subarray(0, 16)]);
    const url = spriteDataURL(doc, "s");
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const html = renderHTML(doc).html;
    expect(html).toContain(`src="${url}"`);
    expect(html).toContain("image-rendering:pixelated");
    expect(exportReact(doc, "s")).toContain(url);
    expect(exportSVG(doc).svg).toContain(`<image href="${url}"`);
  });
});

describe("sprite frame doc", () => {
  it("shows the asked frame as frame 0, follows links and stops at the last frame", () => {
    const doc = sprite({ frames: [{ duration: 100 }, { duration: 50 }, { duration: 50 }] }, [
      { type: "sprite_layer", id: "l", cels: { "0": cel(0, 0, 1, 1, idx(1)), "1": cel(0, 0, 1, 1, idx(2)), "2": { link: 0 } } },
      { type: "sprite_layer", id: "m", cels: { "0": cel(1, 0, 1, 1, idx(3)) } },
    ]);
    expect(spriteFrameDoc(doc, 0)).toBe(doc);
    for (const f of [1, 2]) expect(pixel(spriteFrameDoc(doc, f), 0, 0, 0)).toEqual(pixel(doc, f, 0, 0));
    expect(pixel(spriteFrameDoc(doc, 9), 0, 0, 0)).toEqual(pixel(doc, 2, 0, 0));
    expect(pixel(spriteFrameDoc(doc, 1), 0, 1, 0)).toEqual([0, 0, 0, 0]);
    expect(doc.nodes.l).toBe(doc.nodes.l);
    expect(spriteFrameDoc(doc, 1).nodes.l).not.toBe(doc.nodes.l);
  });
});

describe("frameComposer", () => {
  const doc = () =>
    sprite({}, [
      { type: "sprite_layer", id: "l0", cels: { "0": cel(1, 0, 3, 2, idx(1, 2, 0, 3, 3, 1)), "1": { link: 0 } } },
      { type: "sprite_layer", id: "l1", opacity: 0.5, cels: { "0": cel(0, 0, 2, 1, idx(2, 1)) } },
      { type: "sprite_layer", id: "hidden", visible: false, cels: { "0": cel(0, 0, 1, 1, idx(1)) } },
    ]);

  it("composes every pixel as spriteRaster does", () => {
    const d = doc();
    for (const frame of [0, 1]) {
      const c = frameComposer(d, "s", frame);
      const out = new Uint8Array(c.data.length);
      for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) c.pixel(x, y, "", null, out);
      expect([...out]).toEqual([...spriteRaster(d, "s", frame).data]);
    }
  });

  it("puts a value in one layer at one pixel as painting it would", () => {
    const d = doc();
    const c = frameComposer(d, "s", 0);
    const painted = applyOps(d, [{ op: "paint", id: "l0", frame: 0, runs: [{ x: 0, y: 1, values: [2, 0] }] } as never]).doc;
    const want = spriteRaster(painted, "s", 0).data;
    const out = c.data.slice();
    c.pixel(0, 1, "l0", [2], out);
    c.pixel(1, 1, "l0", [0], out);
    expect([...out]).toEqual([...want]);
    c.pixel(0, 0, "hidden", [3], out);
    expect([...out.subarray(0, 4)]).toEqual([...want.subarray(0, 4)]);
  });
});
