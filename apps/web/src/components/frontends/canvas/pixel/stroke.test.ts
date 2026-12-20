import {
  applyOps,
  createDocument,
  encodeCel,
  type Document,
  type Op,
} from "@paprika/core";
import { describe, expect, it } from "vitest";
import {
  brushCells,
  cellAt,
  clearSelectionOp,
  defaultLayer,
  ditherPick,
  floodCells,
  layerGrid,
  layerPixel,
  lineCells,
  mirrorCells,
  moveSelectedStroke,
  paletteIndexOf,
  paletteLuminanceRamp,
  pixelValue,
  rasterizeLassoSelection,
  rasterizeRectSelection,
  rectCells,
  shadePixelValue,
  snapLine,
  snapSquare,
  Stroke,
  translateSelection,
} from "./stroke";

const cel = (x: number, y: number, w: number, h: number, px: number[]) => ({
  x,
  y,
  w,
  h,
  data: encodeCel(Uint8Array.from(px), 1),
});

function spriteDoc(mode: "indexed" | "rgba" = "indexed"): Document {
  const ops: Op[] = [
    { op: "add_page", id: "page", name: "Page" } as unknown as Op,
    {
      op: "create",
      parentId: "page",
      node: {
        type: "sprite",
        id: "s",
        name: "Hero",
        x: 0,
        y: 0,
        width: 80,
        height: 40,
        gridWidth: 4,
        gridHeight: 2,
        colorMode: mode,
        palette: [
          { color: "#00000000" },
          { color: "#ff0000" },
          { color: "#0000ff", name: "blue" },
        ],
        frames: [{ duration: 100 }, { duration: 100 }],
      },
    } as unknown as Op,
    {
      op: "create",
      parentId: "s",
      node: {
        type: "sprite_layer",
        id: "l0",
        name: "base",
        cels:
          mode === "indexed"
            ? { "0": cel(0, 0, 2, 1, [1, 2]), "1": { link: 0 } }
            : {},
      },
    } as unknown as Op,
    {
      op: "create",
      parentId: "s",
      node: { type: "sprite_layer", id: "l1", name: "top", locked: true },
    } as unknown as Op,
  ];
  return applyOps(createDocument("Sprites", "doc-s"), ops).doc;
}

describe("pixel geometry", () => {
  it("maps a world point to a grid cell, turned sprites included", () => {
    const box = { x: 100, y: 50, width: 80, height: 40, rotation: 0 };
    expect(cellAt(box, 4, 2, { x: 100, y: 50 })).toEqual({ x: 0, y: 0 });
    expect(cellAt(box, 4, 2, { x: 179, y: 89 })).toEqual({ x: 3, y: 1 });
    expect(cellAt(box, 4, 2, { x: 99, y: 50 })).toEqual({ x: -1, y: 0 });
    expect(cellAt({ ...box, rotation: 180 }, 4, 2, { x: 179, y: 89 })).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("draws lines, rectangles and brushes", () => {
    expect(lineCells({ x: 0, y: 0 }, { x: 3, y: 1 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(lineCells({ x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([{ x: 2, y: 2 }]);
    expect(rectCells({ x: 0, y: 0 }, { x: 2, y: 2 })).toHaveLength(8);
    expect(rectCells({ x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([{ x: 1, y: 1 }]);
    expect(brushCells({ x: 5, y: 5 }, 2)).toEqual([
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      { x: 5, y: 6 },
      { x: 6, y: 6 },
    ]);
    expect(brushCells({ x: 5, y: 5 }, 3)[0]).toEqual({ x: 4, y: 4 });
    expect(snapLine({ x: 0, y: 0 }, { x: 9, y: 2 })).toEqual({ x: 9, y: 0 });
    expect(snapLine({ x: 0, y: 0 }, { x: 5, y: -4 })).toEqual({ x: 5, y: -5 });
    expect(snapSquare({ x: 0, y: 0 }, { x: -3, y: 1 })).toEqual({
      x: -3,
      y: 3,
    });
  });

  it("floods the area of one value, four ways", () => {
    const grid = Uint8Array.from([1, 1, 0, 1, 0, 1, 0, 0]);
    expect(floodCells(grid, 4, 2, 1, { x: 2, y: 0 }).length).toBe(3);
    expect(floodCells(grid, 4, 2, 1, { x: 0, y: 0 }).length).toBe(3);
    expect(floodCells(grid, 4, 2, 1, { x: 9, y: 0 })).toEqual([]);
  });
});

describe("a stroke", () => {
  it("keeps the last value of each pixel, clips to the grid and becomes runs", () => {
    const s = new Stroke(4, 2);
    expect(
      s.add(
        [
          { x: 3, y: 0 },
          { x: 0, y: 1 },
          { x: 1, y: 1 },
          { x: 9, y: 9 },
        ],
        [2],
      ),
    ).toBe(true);
    expect(s.add([{ x: 0, y: 1 }], [2])).toBe(false);
    s.add([{ x: 1, y: 1 }], [1]);
    expect(s.runs()).toEqual([
      { x: 3, y: 0, values: [2] },
      { x: 0, y: 1, values: [2, 1] },
    ]);
  });
});

describe("pixel values", () => {
  it("reads a layer through links and maps it back to the palette", () => {
    const doc = spriteDoc();
    const sprite = doc.nodes.s!;
    const layer = doc.nodes.l0!;
    if (sprite.type !== "sprite" || layer.type !== "sprite_layer")
      throw new Error("fixture");
    expect(layerPixel(doc, sprite, layer, 1, { x: 1, y: 0 })).toEqual([2]);
    expect(layerPixel(doc, sprite, layer, 0, { x: 3, y: 1 })).toEqual([0]);
    expect(layerPixel(doc, sprite, layer, 0, { x: 4, y: 0 })).toBeNull();
    expect([...layerGrid(doc, sprite, layer, 0)]).toEqual([
      1, 2, 0, 0, 0, 0, 0, 0,
    ]);
    expect(paletteIndexOf(doc, sprite, [2])).toBe(2);
    expect(pixelValue(doc, sprite, null)).toEqual([0]);
  });

  it("speaks RGBA for an RGBA sprite", () => {
    const doc = spriteDoc("rgba");
    const sprite = doc.nodes.s!;
    if (sprite.type !== "sprite") throw new Error("fixture");
    expect(pixelValue(doc, sprite, 2)).toEqual([0, 0, 255, 255]);
    expect(pixelValue(doc, sprite, null)).toEqual([0, 0, 0, 0]);
    expect(paletteIndexOf(doc, sprite, [255, 0, 0, 255])).toBe(1);
    expect(paletteIndexOf(doc, sprite, [1, 2, 3, 255])).toBeNull();
    expect(paletteIndexOf(doc, sprite, [0, 0, 0, 0])).toBeNull();
  });

  it("starts on the top layer that can be painted", () => {
    const doc = spriteDoc();
    const sprite = doc.nodes.s!;
    if (sprite.type !== "sprite") throw new Error("fixture");
    expect(defaultLayer(doc, sprite)).toBe("l0");
  });
});

describe("post-MVP pixel helpers (PAP-A-116)", () => {
  it("mirrors cells across X, Y, and both axes", () => {
    expect(mirrorCells([{ x: 0, y: 1 }], 4, 4, true, false)).toEqual([
      { x: 0, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(mirrorCells([{ x: 0, y: 0 }], 4, 4, true, true)).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 0, y: 3 },
      { x: 3, y: 3 },
    ]);
  });

  it("alternates dither patterns deterministically", () => {
    expect(ditherPick(0, 0, "checker")).toBe(true);
    expect(ditherPick(1, 0, "checker")).toBe(false);
    expect(ditherPick(0, 0, "bayer2")).toBe(true);
    expect(ditherPick(1, 0, "bayer2")).toBe(false);
    expect(ditherPick(0, 0, "bayer4")).toBe(true);
    expect(ditherPick(1, 0, "bayer4")).toBe(false);
  });

  it("shades pixels lighter or darker along the palette ramp and in RGBA", () => {
    const doc = spriteDoc();
    const sprite = doc.nodes.s!;
    if (sprite.type !== "sprite") throw new Error("fixture");
    const ramp = paletteLuminanceRamp(doc, sprite);
    // Blue (#0000ff, idx 2) has lower Rec. 709 luminance than Red (#ff0000, idx 1)
    expect(ramp).toEqual([2, 1]);
    expect(shadePixelValue(sprite, ramp, [2], true)).toEqual([1]);
    expect(shadePixelValue(sprite, ramp, [1], false)).toEqual([2]);
    expect(shadePixelValue(sprite, ramp, [0], true)).toBeNull();

    const rgbaDoc = spriteDoc("rgba");
    const rgbaSprite = rgbaDoc.nodes.s!;
    if (rgbaSprite.type !== "sprite") throw new Error("fixture");
    expect(shadePixelValue(rgbaSprite, [], [100, 100, 100, 255], true)).toEqual([
      124, 124, 124, 255,
    ]);
    expect(shadePixelValue(rgbaSprite, [], [0, 0, 0, 0], true)).toBeNull();
  });

  it("rasterizes rect and lasso selections, moves them, and builds clear ops", () => {
    const rect = rasterizeRectSelection({ x: 0, y: 0 }, { x: 1, y: 0 }, 4, 2);
    expect(rect?.bounds).toEqual({ x: 0, y: 0, w: 2, h: 1 });

    const lasso = rasterizeLassoSelection(
      [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 2 },
        { x: 0, y: 2 },
      ],
      4,
      4,
    );
    expect(lasso?.mask[1 * 4 + 1]).toBe(1);

    const moved = translateSelection(rect!, 2, 1);
    expect(moved?.bounds).toEqual({ x: 2, y: 1, w: 2, h: 1 });

    const before = Uint8Array.from([1, 2, 0, 0, 0, 0, 0, 0]);
    const stroke = moveSelectedStroke(before, rect!, 2, 1, 1, [0], 0);
    expect(stroke.runs()).toEqual([
      { x: 0, y: 0, values: [0, 0] },
      { x: 2, y: 1, values: [1, 2] },
    ]);

    const doc = spriteDoc();
    const clear = clearSelectionOp(doc, "s", "l0", 0, rect!);
    expect(clear).toMatchObject({
      op: "paint",
      id: "l0",
      frame: 0,
      runs: [{ x: 0, y: 0, values: [0, 0] }],
    });
  });
});
