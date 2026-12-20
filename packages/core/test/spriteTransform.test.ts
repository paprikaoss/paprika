import { describe, expect, it } from "vitest";
import {
  applyOps,
  BLEND_MODES,
  createDocument,
  frameComposer,
  paletteRampFromTokens,
  spriteRaster,
  tokenColorGroups,
  transformSpritePixels,
  type BlendMode,
  type Op,
} from "../src/index.js";

function makeIndexedSprite() {
  let doc = createDocument("Pixel Test", "doc1");
  doc = applyOps(doc, [
    {
      op: "create",
      node: {
        id: "sp1",
        type: "sprite",
        name: "Knight",
        x: 0,
        y: 0,
        width: 128,
        height: 128,
        gridWidth: 6,
        gridHeight: 6,
        colorMode: "indexed",
        transparentIndex: 0,
        palette: [
          { color: "#00000000", name: "Transparent" },
          { color: "#204080", name: "Base" },
          { color: "#e06040", name: "Accent" },
          { color: "#111111", name: "Outline" },
        ],
        frames: [{ duration: 100 }],
      },
    } as Op,
    {
      op: "create",
      parentId: "sp1",
      node: {
        id: "l1",
        type: "sprite_layer",
        name: "Base",
      },
    } as Op,
    {
      op: "create",
      parentId: "sp1",
      node: {
        id: "l2",
        type: "sprite_layer",
        name: "Top",
      },
    } as Op,
  ]).doc;
  return doc;
}

describe("sprite layer blendMode", () => {
  it("matches between spriteRaster and frameComposer across all 16 blend modes", () => {
    const baseDoc = applyOps(makeIndexedSprite(), [
      { op: "paint", id: "l1", frame: 0, runs: [{ x: 1, y: 1, values: [1, 1] }] } as Op,
      { op: "paint", id: "l2", frame: 0, runs: [{ x: 1, y: 1, values: [2] }] } as Op,
    ]).doc;

    const normalRaster = spriteRaster(baseDoc, "sp1", 0);
    for (const mode of BLEND_MODES) {
      const doc = applyOps(baseDoc, [
        { op: "update", id: "l2", props: { blendMode: mode as BlendMode, opacity: 0.75 } } as Op,
      ]).doc;
      const r = spriteRaster(doc, "sp1", 0);
      const fc = frameComposer(doc, "sp1", 0);
      const out = new Uint8Array(r.width * r.height * 4);
      fc.pixel(1, 1, "l2", [2], out);
      const o = (1 * r.width + 1) * 4;
      expect([...out.subarray(o, o + 4)], `frameComposer parity for ${mode}`).toEqual([...r.data.subarray(o, o + 4)]);
      if (mode === "multiply") {
        // Multiply should darken relative to opaque normal over base
        expect(r.data[o]!).toBeLessThan(normalRaster.data[o]!);
      }
      if (mode === "screen") {
        // Screen should brighten blue channel relative to base
        expect(r.data[o + 2]!).toBeGreaterThan(0x40);
      }
    }
  });
});

describe("transformSpritePixels", () => {
  it("shifts pixels with and without wrap", () => {
    let doc = applyOps(makeIndexedSprite(), [
      { op: "paint", id: "l1", frame: 0, runs: [{ x: 4, y: 2, values: [1, 2] }] } as Op,
    ]).doc;

    const wrapped = transformSpritePixels(doc, "sp1", "l1", 0, { kind: "shift", dx: 2, dy: 0, wrap: true });
    expect(wrapped.changed).toBe(4);
    expect(wrapped.op).not.toBeNull();
    doc = applyOps(doc, [wrapped.op!]).doc;
    const rWrap = spriteRaster(doc, "sp1", 0);
    // (4,2) -> (0,2) color 1 (#204080), (5,2) -> (1,2) color 2 (#e06040)
    expect([...rWrap.data.subarray((2 * 6 + 0) * 4, (2 * 6 + 0) * 4 + 4)]).toEqual([0x20, 0x40, 0x80, 255]);
    expect([...rWrap.data.subarray((2 * 6 + 1) * 4, (2 * 6 + 1) * 4 + 4)]).toEqual([0xe0, 0x60, 0x40, 255]);

    const clamped = transformSpritePixels(doc, "sp1", "l1", 0, { kind: "shift", dx: -1, dy: 0, wrap: false });
    doc = applyOps(doc, [clamped.op!]).doc;
    const rClamp = spriteRaster(doc, "sp1", 0);
    // (0,2) dropped, (1,2) -> (0,2) color 2
    expect([...rClamp.data.subarray((2 * 6 + 0) * 4, (2 * 6 + 0) * 4 + 4)]).toEqual([0xe0, 0x60, 0x40, 255]);
    expect(rClamp.data[(2 * 6 + 1) * 4 + 3]).toBe(0);
  });

  it("outlines 4-connected, 8-connected, and inside", () => {
    const doc = applyOps(makeIndexedSprite(), [
      { op: "paint", id: "l1", frame: 0, runs: [{ x: 2, y: 2, values: [1] }] } as Op,
    ]).doc;

    const out4 = transformSpritePixels(doc, "sp1", "l1", 0, { kind: "outline", color: [3], connectivity: 4 });
    expect(out4.changed).toBe(4);

    const out8 = transformSpritePixels(doc, "sp1", "l1", 0, { kind: "outline", color: [3], connectivity: 8 });
    expect(out8.changed).toBe(8);

    const outIn = transformSpritePixels(doc, "sp1", "l1", 0, { kind: "outline", color: [3], connectivity: 4, inside: true });
    expect(outIn.changed).toBe(1);
  });

  it("recolors simultaneously without cascading swaps and respects region/mask", () => {
    const doc = applyOps(makeIndexedSprite(), [
      { op: "paint", id: "l1", frame: 0, runs: [{ x: 0, y: 0, values: [1, 2, 1, 2] }] } as Op,
    ]).doc;

    const swap = transformSpritePixels(
      doc,
      "sp1",
      "l1",
      0,
      {
        kind: "recolor",
        map: [
          { from: [1], to: [2] },
          { from: [2], to: [1] },
        ],
      },
      { region: { x: 0, y: 0, w: 2, h: 1 } },
    );
    expect(swap.changed).toBe(2);
    const next = applyOps(doc, [swap.op!]).doc;
    const r = spriteRaster(next, "sp1", 0);
    // Swapped at x=0,1; untouched at x=2,3
    expect(r.data[0]).toBe(0xe0);
    expect(r.data[4]).toBe(0x20);
    expect(r.data[8]).toBe(0x20);
    expect(r.data[12]).toBe(0xe0);
  });
});

describe("paletteRampFromTokens", () => {
  it("extracts color tokens by prefix sorted by luminance and groups them", () => {
    let doc = createDocument("Tokens", "doc1");
    doc = applyOps(doc, [
      {
        op: "set_tokens",
        tokens: {
          "brand.light": "#dbeafe",
          "brand.dark": "#1e3a8a",
          "brand.mid": "#3b82f6",
          "space.md": 16,
          "accent.base": "#dc2626",
        },
      } as Op,
    ]).doc;

    const ramp = paletteRampFromTokens(doc, { prefix: "brand" });
    expect(ramp.map((e) => e.color)).toEqual(["$brand.dark", "$brand.mid", "$brand.light"]);
    expect(ramp[0]!.luminance).toBeLessThan(ramp[1]!.luminance);
    expect(ramp[1]!.luminance).toBeLessThan(ramp[2]!.luminance);

    const groups = tokenColorGroups(doc);
    expect(groups.some((g) => g.prefix === "brand" && g.entries.length === 3)).toBe(true);
  });
});
