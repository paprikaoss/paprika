import { parseColor } from "./lint.js";
import type { Op } from "./ops.js";
import type { Document, SpriteLayerNode, SpriteNode } from "./schema.js";
import { bytesPerPixel, celFor, decodeCel } from "./sprite.js";
import type { PaintRun } from "./spriteOps.js";
import { modeOf, resolveValue } from "./style.js";

export interface PixelRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SpritePixelTransform =
  | { kind: "shift"; dx: number; dy: number; wrap?: boolean }
  | { kind: "outline"; color: readonly number[]; connectivity?: 4 | 8; inside?: boolean }
  | { kind: "recolor"; map: ReadonlyArray<{ from: readonly number[]; to: readonly number[] }> };

export interface SpriteTransformOptions {
  region?: PixelRegion;
  /** Optional W*H mask (1 = selected, 0 = unselected). */
  mask?: Uint8Array;
  unlink?: boolean;
}

export interface SpriteTransformResult {
  runs: PaintRun[];
  changed: number;
  box: PixelRegion | null;
  op: Op | null;
}

function transparentBytes(sprite: SpriteNode): Uint8Array {
  if (sprite.colorMode === "rgba") return new Uint8Array([0, 0, 0, 0]);
  return new Uint8Array([sprite.transparentIndex ?? 0]);
}

function isOpaqueAt(px: Uint8Array, offset: number, bpp: number, transparentIdx: number | null): boolean {
  if (bpp === 1) return transparentIdx === null || px[offset] !== transparentIdx;
  return px[offset + 3]! > 0;
}

function bytesEqual(a: Uint8Array, ao: number, b: ArrayLike<number>, bo: number, bpp: number): boolean {
  for (let k = 0; k < bpp; k++) if (a[ao + k] !== b[bo + k]) return false;
  return true;
}

function clampRegion(region: PixelRegion | undefined, W: number, H: number): PixelRegion {
  if (!region) return { x: 0, y: 0, w: W, h: H };
  const x0 = Math.max(0, Math.min(W, Math.floor(region.x)));
  const y0 = Math.max(0, Math.min(H, Math.floor(region.y)));
  const x1 = Math.max(x0, Math.min(W, Math.floor(region.x + region.w)));
  const y1 = Math.max(y0, Math.min(H, Math.floor(region.y + region.h)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function readLayerGrid(sprite: SpriteNode, layer: SpriteLayerNode, frame: number): Uint8Array {
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const bpp = bytesPerPixel(sprite);
  const out = new Uint8Array(W * H * bpp);
  const clear = transparentBytes(sprite);
  if (bpp === 1 && clear[0] !== 0) out.fill(clear[0]!);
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

function diffToRuns(before: Uint8Array, after: Uint8Array, W: number, H: number, bpp: number): { runs: PaintRun[]; changed: number; box: PixelRegion | null } {
  const runs: PaintRun[] = [];
  let changed = 0;
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < H; y++) {
    let run: PaintRun | null = null;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * bpp;
      let same = true;
      for (let k = 0; k < bpp; k++) {
        if (before[o + k] !== after[o + k]) {
          same = false;
          break;
        }
      }
      if (same) {
        run = null;
        continue;
      }
      changed++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (!run) {
        run = { x, y, values: [] };
        runs.push(run);
      }
      for (let k = 0; k < bpp; k++) run.values.push(after[o + k]!);
    }
  }
  const box = changed > 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;
  return { runs, changed, box };
}

export function transformSpritePixels(
  doc: Document,
  spriteId: string,
  layerId: string,
  frame: number,
  action: SpritePixelTransform,
  opts: SpriteTransformOptions = {},
): SpriteTransformResult {
  const sprite = Object.hasOwn(doc.nodes, spriteId) ? doc.nodes[spriteId] : undefined;
  const layer = Object.hasOwn(doc.nodes, layerId) ? doc.nodes[layerId] : undefined;
  if (sprite?.type !== "sprite") throw new Error(`"${spriteId}" is not a sprite`);
  if (layer?.type !== "sprite_layer" || layer.parentId !== spriteId) throw new Error(`"${layerId}" is not a layer of sprite "${spriteId}"`);
  if (!Number.isInteger(frame) || frame < 0 || frame >= sprite.frames.length) {
    throw new Error(`frame ${frame} does not exist; sprite "${spriteId}" has ${sprite.frames.length} frame(s)`);
  }
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const bpp = bytesPerPixel(sprite);
  const clear = transparentBytes(sprite);
  const transparentIdx = sprite.colorMode === "indexed" ? sprite.transparentIndex : null;
  const before = readLayerGrid(sprite, layer, frame);
  const after = before.slice();
  const reg = clampRegion(opts.region, W, H);
  const mask = opts.mask && opts.mask.length === W * H ? opts.mask : undefined;
  const inScope = (x: number, y: number): boolean => {
    if (x < reg.x || y < reg.y || x >= reg.x + reg.w || y >= reg.y + reg.h) return false;
    return !mask || mask[y * W + x] === 1;
  };

  if (reg.w > 0 && reg.h > 0) {
    if (action.kind === "shift") {
      const dx = Math.trunc(action.dx);
      const dy = Math.trunc(action.dy);
      if (dx !== 0 || dy !== 0) {
        // Clear scoped source pixels first
        for (let y = reg.y; y < reg.y + reg.h; y++) {
          for (let x = reg.x; x < reg.x + reg.w; x++) {
            if (!inScope(x, y)) continue;
            after.set(clear, (y * W + x) * bpp);
          }
        }
        // Write shifted pixels
        for (let y = reg.y; y < reg.y + reg.h; y++) {
          for (let x = reg.x; x < reg.x + reg.w; x++) {
            if (!inScope(x, y)) continue;
            let nx = x + dx;
            let ny = y + dy;
            if (action.wrap && !mask) {
              nx = reg.x + ((((nx - reg.x) % reg.w) + reg.w) % reg.w);
              ny = reg.y + ((((ny - reg.y) % reg.h) + reg.h) % reg.h);
            } else if (mask) {
              if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            } else {
              if (nx < reg.x || ny < reg.y || nx >= reg.x + reg.w || ny >= reg.y + reg.h) continue;
            }
            const so = (y * W + x) * bpp;
            if (mask && !isOpaqueAt(before, so, bpp, transparentIdx)) continue;
            after.set(before.subarray(so, so + bpp), (ny * W + nx) * bpp);
          }
        }
      }
    } else if (action.kind === "outline") {
      if (action.color.length !== bpp) throw new Error(`outline color needs ${bpp} byte(s)`);
      const dirs: readonly [number, number][] =
        action.connectivity === 8
          ? [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ]
          : [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
            ];
      const inside = action.inside === true;
      for (let y = reg.y; y < reg.y + reg.h; y++) {
        for (let x = reg.x; x < reg.x + reg.w; x++) {
          if (!inScope(x, y)) continue;
          const o = (y * W + x) * bpp;
          const solid = isOpaqueAt(before, o, bpp, transparentIdx);
          if (inside) {
            if (!solid) continue;
            let touchesEmpty = false;
            for (const [dx, dy] of dirs) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= W || ny >= H || !isOpaqueAt(before, (ny * W + nx) * bpp, bpp, transparentIdx)) {
                touchesEmpty = true;
                break;
              }
            }
            if (touchesEmpty) {
              for (let k = 0; k < bpp; k++) after[o + k] = action.color[k]!;
            }
          } else {
            if (solid) continue;
            let touchesSolid = false;
            for (const [dx, dy] of dirs) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx >= 0 && ny >= 0 && nx < W && ny < H && isOpaqueAt(before, (ny * W + nx) * bpp, bpp, transparentIdx)) {
                touchesSolid = true;
                break;
              }
            }
            if (touchesSolid) {
              for (let k = 0; k < bpp; k++) after[o + k] = action.color[k]!;
            }
          }
        }
      }
    } else if (action.kind === "recolor") {
      if (action.map.length > 0) {
        for (const pair of action.map) {
          if (pair.from.length !== bpp || pair.to.length !== bpp) {
            throw new Error(`recolor entries need ${bpp} byte(s)`);
          }
        }
        for (let y = reg.y; y < reg.y + reg.h; y++) {
          for (let x = reg.x; x < reg.x + reg.w; x++) {
            if (!inScope(x, y)) continue;
            const o = (y * W + x) * bpp;
            for (const pair of action.map) {
              if (bytesEqual(before, o, pair.from, 0, bpp)) {
                for (let k = 0; k < bpp; k++) after[o + k] = pair.to[k]!;
                break;
              }
            }
          }
        }
      }
    }
  }

  const { runs, changed, box } = diffToRuns(before, after, W, H, bpp);
  const op: Op | null =
    runs.length > 0
      ? ({
          op: "paint",
          id: layerId,
          frame,
          runs,
          ...(opts.unlink ? { unlink: true } : {}),
        } as Op)
      : null;
  return { runs, changed, box, op };
}

export interface TokenRampEntry {
  /** Token reference ready for SpritePaletteEntry.color, e.g. "$color.brand.500". */
  color: string;
  /** Token name without leading "$". */
  name: string;
  /** Resolved sRGB hex color for display/sorting. */
  hex: string;
  /** Rec. 709 relative luminance in [0, 1]. */
  luminance: number;
}

export interface TokenRampOptions {
  prefix?: string;
  tokens?: readonly string[];
  mode?: string;
  sortByLuminance?: boolean;
}

const byteClamp = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
const hex2 = (v: number) => byteClamp(v).toString(16).padStart(2, "0");

function colorHex(r: number, g: number, b: number, a: number): string {
  const alpha = byteClamp(a * 255);
  return alpha === 255 ? `#${hex2(r)}${hex2(g)}${hex2(b)}` : `#${hex2(r)}${hex2(g)}${hex2(b)}${hex2(alpha)}`;
}

export function paletteRampFromTokens(doc: Document, opts: TokenRampOptions = {}): TokenRampEntry[] {
  const mode = opts.mode ?? modeOf(doc, undefined);
  const prefix = opts.prefix?.trim() ?? "";
  const explicit = opts.tokens ? opts.tokens.map((t) => (t.startsWith("$") ? t.slice(1) : t)) : null;
  const names = explicit ?? Object.keys(doc.tokens).filter((name) => !prefix || name === prefix || name.startsWith(prefix + ".") || name.startsWith(prefix + "-") || name.startsWith(prefix + "/") || name.startsWith(prefix));
  const seen = new Set<string>();
  const out: TokenRampEntry[] = [];
  for (const name of names) {
    if (seen.has(name) || !Object.hasOwn(doc.tokens, name)) continue;
    seen.add(name);
    const resolved = resolveValue(doc, `$${name}`, mode);
    if (typeof resolved !== "string") continue;
    const parsed = parseColor(resolved);
    if (!parsed) continue;
    const lum = (0.2126 * parsed.r + 0.7152 * parsed.g + 0.0722 * parsed.b) / 255;
    out.push({
      color: `$${name}`,
      name,
      hex: colorHex(parsed.r, parsed.g, parsed.b, parsed.a),
      luminance: Math.round(lum * 1_000_000) / 1_000_000,
    });
  }
  if (opts.sortByLuminance !== false) {
    out.sort((a, b) => (a.luminance !== b.luminance ? a.luminance - b.luminance : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }
  return out;
}

export interface TokenColorGroup {
  prefix: string;
  entries: TokenRampEntry[];
}

export function tokenColorGroups(doc: Document, mode?: string): TokenColorGroup[] {
  const all = paletteRampFromTokens(doc, { mode, sortByLuminance: true });
  if (all.length === 0) return [];
  const byGroup = new Map<string, TokenRampEntry[]>();
  for (const entry of all) {
    const dot = entry.name.lastIndexOf(".");
    const dash = entry.name.lastIndexOf("-");
    const cut = dot > 0 ? dot : dash > 0 ? dash : -1;
    const key = cut > 0 ? entry.name.slice(0, cut) : "all";
    const list = byGroup.get(key) ?? [];
    list.push(entry);
    byGroup.set(key, list);
  }
  const groups: TokenColorGroup[] = [];
  for (const [prefix, entries] of [...byGroup.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (entries.length >= 2) groups.push({ prefix, entries });
  }
  if (groups.length === 0 || (groups.length > 1 && all.length <= 32)) {
    groups.push({ prefix: "", entries: all });
  }
  return groups;
}
