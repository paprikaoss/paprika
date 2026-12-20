import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  extractTilesetFromLayer,
  frameComposer,
  isSpriteGroupVisible,
  spriteRaster,
  stampTilemapOps,
  type Op,
  type SpriteNode,
} from "../src/index.js";

function makeSpriteDoc() {
  let doc = createDocument("GameDev", "doc1");
  doc = applyOps(doc, [
    {
      op: "create",
      node: {
        id: "sp1",
        type: "sprite",
        name: "TileHero",
        x: 0,
        y: 0,
        width: 128,
        height: 128,
        gridWidth: 4,
        gridHeight: 4,
        colorMode: "indexed",
        transparentIndex: 0,
        palette: [
          { color: "#00000000" },
          { color: "#ff0000" },
          { color: "#00ff00" },
        ],
        frames: [{ duration: 100 }],
      },
    } as Op,
    {
      op: "create",
      parentId: "sp1",
      node: { id: "l1", type: "sprite_layer", name: "Ground" },
    } as Op,
  ]).doc;
  return doc;
}

describe("sprite layer groups, slices & tilesets", () => {
  it("hides child layers when any ancestor layerGroup has visible: false", () => {
    let doc = applyOps(makeSpriteDoc(), [
      { op: "paint", id: "l1", frame: 0, runs: [{ x: 0, y: 0, values: [1] }] } as Op,
      {
        op: "update",
        id: "sp1",
        props: {
          layerGroups: [
            { id: "g_root", name: "Root", parentId: null, visible: false },
            { id: "g_sub", name: "Sub", parentId: "g_root", visible: true },
          ],
        },
      } as Op,
      { op: "update", id: "l1", props: { groupId: "g_sub" } } as Op,
    ]).doc;

    const sp = doc.nodes.sp1 as SpriteNode;
    expect(isSpriteGroupVisible(sp, "g_sub")).toBe(false);
    const hidden = spriteRaster(doc, "sp1", 0);
    expect(hidden.data[3]).toBe(0);

    doc = applyOps(doc, [
      {
        op: "update",
        id: "sp1",
        props: {
          layerGroups: [
            { id: "g_root", name: "Root", parentId: null, visible: true },
            { id: "g_sub", name: "Sub", parentId: "g_root", visible: true },
          ],
        },
      } as Op,
    ]).doc;
    const shown = spriteRaster(doc, "sp1", 0);
    expect([...shown.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
  });

  it("extracts a deduplicated tileset + tilemap, renders identically, and stamps tiles", () => {
    let doc = applyOps(makeSpriteDoc(), [
      {
        op: "paint",
        id: "l1",
        frame: 0,
        runs: [
          { x: 0, y: 0, values: [1, 2, 1, 2] },
          { x: 0, y: 1, values: [2, 1, 2, 1] },
        ],
      } as Op,
    ]).doc;
    const before = spriteRaster(doc, "sp1", 0);

    const extracted = extractTilesetFromLayer(doc, "sp1", "l1", 0, 2, 2);
    // Top two 2x2 quadrants are identical; bottom two are empty -> 1 unique tile!
    expect(extracted.uniqueTiles).toBe(1);
    expect(extracted.tilemap.cells).toEqual([1, 1, 0, 0]);

    doc = applyOps(doc, extracted.ops).doc;
    const after = spriteRaster(doc, "sp1", 0);
    expect([...after.data]).toEqual([...before.data]);

    // frameComposer matches spriteRaster on tilemap layer
    const fc = frameComposer(doc, "sp1", 0);
    const out = new Uint8Array(after.data.length);
    fc.pixel(2, 0, "l1", null, out);
    expect([...out.subarray(8, 12)]).toEqual([255, 0, 0, 255]);

    // Stamp tile 1 into bottom-left (col 0, row 1)
    const stampOps = stampTilemapOps(doc, "sp1", "l1", [{ col: 0, row: 1, tile: 1 }]);
    expect(stampOps).not.toBeNull();
    doc = applyOps(doc, stampOps!).doc;
    const stamped = spriteRaster(doc, "sp1", 0);
    expect([...stamped.data.subarray((2 * 4 + 0) * 4, (2 * 4 + 0) * 4 + 4)]).toEqual([255, 0, 0, 255]);
  });

  it("validates slices and rejects unknown groupId / tilesetId", () => {
    const doc = applyOps(makeSpriteDoc(), [
      {
        op: "update",
        id: "sp1",
        props: {
          slices: [
            { id: "hit1", name: "sword", x: 1, y: 1, w: 2, h: 2, kind: "hitbox", pivot: { x: 2, y: 3 } },
          ],
        },
      } as Op,
    ]).doc;
    expect((doc.nodes.sp1 as SpriteNode).slices?.[0]?.pivot).toEqual({ x: 2, y: 3 });

    expect(() =>
      applyOps(doc, [{ op: "update", id: "l1", props: { groupId: "missing" } } as Op]),
    ).toThrow(/unknown layer group/);
    expect(() =>
      applyOps(doc, [
        {
          op: "update",
          id: "l1",
          props: { tilemap: { tilesetId: "missing", cols: 2, rows: 2, cells: [0, 0, 0, 0] } },
        } as Op,
      ]),
    ).toThrow(/unknown tileset/);
  });
});
