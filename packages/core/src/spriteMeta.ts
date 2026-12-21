import type { Op } from "./ops.js";
import type { Document, SpriteLayerNode, SpriteNode, SpriteTilemap, SpriteTileset } from "./schema.js";
import { bytesPerPixel, celFor, decodeCel, encodeCel } from "./sprite.js";

export function isSpriteGroupVisible(sprite: SpriteNode, groupId: string | undefined): boolean {
  if (!groupId || !sprite.layerGroups || sprite.layerGroups.length === 0) return true;
  const byId = new Map(sprite.layerGroups.map((g) => [g.id, g]));
  let cur: string | null | undefined = groupId;
  let guard = 0;
  while (cur && guard < 64) {
    guard++;
    const g = byId.get(cur);
    if (!g) return true;
    if (g.visible === false) return false;
    cur = g.parentId;
  }
  return true;
}

export interface ExtractTilesetOptions {
  tilesetId?: string;
  name?: string;
  /** Keep source layer cels instead of clearing them (default false: converts layer to tilemap). */
  keepCels?: boolean;
}

export interface ExtractTilesetResult {
  tileset: SpriteTileset;
  tilemap: SpriteTilemap;
  uniqueTiles: number;
  ops: Op[];
}

function tileKey(px: Uint8Array): string {
  let out = "";
  for (let i = 0; i < px.length; i++) out += String.fromCharCode(px[i]!);
  return out;
}

function isTileEmpty(px: Uint8Array, bpp: number, transparentIdx: number | null): boolean {
  if (bpp === 1) {
    if (transparentIdx === null) return false;
    for (let i = 0; i < px.length; i++) if (px[i] !== transparentIdx) return false;
    return true;
  }
  for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) return false;
  return true;
}

function readLayerPixels(sprite: SpriteNode, layer: SpriteLayerNode, frame: number): Uint8Array {
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const bpp = bytesPerPixel(sprite);
  const out = new Uint8Array(W * H * bpp);
  const transparentIdx = sprite.colorMode === "indexed" ? sprite.transparentIndex : null;
  if (bpp === 1 && transparentIdx && transparentIdx !== 0) out.fill(transparentIdx);
  const cel = celFor(layer, frame);
  if (!cel || cel.data === undefined) return out;
  const px = decodeCel(cel, bpp);
  if (typeof px === "string") return out;
  for (let cy = 0; cy < cel.h!; cy++) {
    const gy = cel.y! + cy;
    if (gy >= H) break;
    const cw = Math.min(cel.w!, W - cel.x!);
    if (cw <= 0) break;
    out.set(px.subarray(cy * cel.w! * bpp, (cy * cel.w! + cw) * bpp), (gy * W + cel.x!) * bpp);
  }
  return out;
}

/**
 * Slices a sprite layer into a deduplicated tileset + tilemap (tile 0 = empty) and returns
 * the ops to attach the tileset to the sprite and bind the tilemap to the layer in one undo step.
 */
export function extractTilesetFromLayer(
  doc: Document,
  spriteId: string,
  layerId: string,
  frame: number,
  tileWidth: number,
  tileHeight: number,
  opts: ExtractTilesetOptions = {},
): ExtractTilesetResult {
  const sprite = Object.hasOwn(doc.nodes, spriteId) ? doc.nodes[spriteId] : undefined;
  const layer = Object.hasOwn(doc.nodes, layerId) ? doc.nodes[layerId] : undefined;
  if (sprite?.type !== "sprite") throw new Error(`"${spriteId}" is not a sprite`);
  if (layer?.type !== "sprite_layer" || layer.parentId !== spriteId) throw new Error(`"${layerId}" is not a layer of sprite "${spriteId}"`);
  if (!Number.isInteger(frame) || frame < 0 || frame >= sprite.frames.length) {
    throw new Error(`frame ${frame} does not exist; sprite "${spriteId}" has ${sprite.frames.length} frame(s)`);
  }
  if (!Number.isInteger(tileWidth) || tileWidth < 1 || tileWidth > 256 || !Number.isInteger(tileHeight) || tileHeight < 1 || tileHeight > 256) {
    throw new Error("tileWidth and tileHeight must be integers between 1 and 256");
  }
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const bpp = bytesPerPixel(sprite);
  const transparentIdx = sprite.colorMode === "indexed" ? sprite.transparentIndex : null;
  const grid = readLayerPixels(sprite, layer, frame);
  const cols = Math.ceil(W / tileWidth);
  const rows = Math.ceil(H / tileHeight);
  const tiles: string[] = [""]; // index 0 = empty tile
  const seen = new Map<string, number>();
  const cells = new Array<number>(cols * rows).fill(0);
  const buf = new Uint8Array(tileWidth * tileHeight * bpp);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (bpp === 1) buf.fill(transparentIdx ?? 0);
      else buf.fill(0);
      for (let ty = 0; ty < tileHeight; ty++) {
        const gy = r * tileHeight + ty;
        if (gy >= H) break;
        const copyW = Math.min(tileWidth, W - c * tileWidth);
        if (copyW <= 0) break;
        const srcOff = (gy * W + c * tileWidth) * bpp;
        buf.set(grid.subarray(srcOff, srcOff + copyW * bpp), ty * tileWidth * bpp);
      }
      if (isTileEmpty(buf, bpp, transparentIdx)) {
        cells[r * cols + c] = 0;
        continue;
      }
      const key = tileKey(buf);
      let idx = seen.get(key);
      if (idx === undefined) {
        if (tiles.length >= 512) throw new Error("tileset exceeds the 512 unique tile cap");
        idx = tiles.length;
        tiles.push(encodeCel(buf, bpp));
        seen.set(key, idx);
      }
      cells[r * cols + c] = idx;
    }
  }

  const existing = sprite.tilesets ?? [];
  let tilesetId = opts.tilesetId ?? `ts_${layerId}`;
  const usedIds = new Set(existing.map((t) => t.id));
  if (!opts.tilesetId) {
    let n = 1;
    while (usedIds.has(tilesetId)) tilesetId = `ts_${layerId}_${++n}`;
  }
  const tileset: SpriteTileset = {
    id: tilesetId,
    name: opts.name ?? `${layer.name || layer.id} tiles`,
    tileWidth,
    tileHeight,
    tiles,
  };
  const tilemap: SpriteTilemap = { tilesetId, cols, rows, cells };
  const nextTilesets = [...existing.filter((t) => t.id !== tilesetId), tileset];
  const layerProps: Record<string, unknown> = { tilemap };
  if (!opts.keepCels) layerProps.cels = {};
  const ops: Op[] = [
    { op: "update", id: spriteId, props: { tilesets: nextTilesets } } as Op,
    { op: "update", id: layerId, props: layerProps } as Op,
  ];
  return { tileset, tilemap, uniqueTiles: tiles.length - 1, ops };
}

export interface TileStamp {
  col: number;
  row: number;
  tile: number;
}

export function stampTilemapOps(doc: Document, spriteId: string, layerId: string, stamps: readonly TileStamp[]): Op[] | null {
  const sprite = Object.hasOwn(doc.nodes, spriteId) ? doc.nodes[spriteId] : undefined;
  const layer = Object.hasOwn(doc.nodes, layerId) ? doc.nodes[layerId] : undefined;
  if (sprite?.type !== "sprite" || layer?.type !== "sprite_layer" || !layer.tilemap) return null;
  const ts = sprite.tilesets?.find((t) => t.id === layer.tilemap!.tilesetId);
  if (!ts) return null;
  const tm = layer.tilemap;
  const next = [...tm.cells];
  let changed = false;
  for (const s of stamps) {
    if (s.col < 0 || s.row < 0 || s.col >= tm.cols || s.row >= tm.rows) continue;
    if (s.tile < 0 || s.tile >= ts.tiles.length) continue;
    const idx = s.row * tm.cols + s.col;
    if (next[idx] !== s.tile) {
      next[idx] = s.tile;
      changed = true;
    }
  }
  if (!changed) return null;
  return [{ op: "update", id: layerId, props: { tilemap: { ...tm, cells: next } } } as Op];
}
