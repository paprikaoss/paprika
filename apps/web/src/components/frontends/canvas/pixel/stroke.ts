import {
  bytesPerPixel,
  celFor,
  decodeCel,
  paletteRGBA,
  type Document,
  type Op,
  type PaintRun,
  type SpriteLayerNode,
  type SpriteNode,
} from "@paprika/core";
import type { NodeBox, PixelDitherPattern, PixelSelection, Pt } from "../types";

export type Cell = { x: number; y: number };

export type PixelTarget = { sprite: SpriteNode; layer: SpriteLayerNode };

export function pixelTarget(
  doc: Document,
  spriteId: string,
  layerId: string,
): PixelTarget | null {
  const sprite = doc.nodes[spriteId];
  const layer = doc.nodes[layerId];
  if (
    sprite?.type !== "sprite" ||
    layer?.type !== "sprite_layer" ||
    !sprite.children.includes(layerId)
  )
    return null;
  return { sprite, layer };
}

export function cellAt(
  box: NodeBox,
  gridWidth: number,
  gridHeight: number,
  p: Pt,
): Cell {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const a = (-box.rotation * Math.PI) / 180;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a) + box.width / 2;
  const ly = dx * Math.sin(a) + dy * Math.cos(a) + box.height / 2;
  return {
    x: Math.floor((lx / box.width) * gridWidth),
    y: Math.floor((ly / box.height) * gridHeight),
  };
}

export function lineCells(a: Cell, b: Cell): Cell[] {
  const out: Cell[] = [];
  const dx = Math.abs(b.x - a.x);
  const dy = -Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let err = dx + dy;
  let { x, y } = a;
  for (;;) {
    out.push({ x, y });
    if (x === b.x && y === b.y) return out;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

export function brushCells(c: Cell, size: number): Cell[] {
  const n = Math.max(1, Math.floor(size));
  const start = -Math.floor((n - 1) / 2);
  const out: Cell[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      out.push({ x: c.x + start + x, y: c.y + start + y });
  return out;
}

export function pixelValue(
  doc: Document,
  sprite: SpriteNode,
  index: number | null,
): number[] {
  if (sprite.colorMode === "indexed")
    return [index ?? sprite.transparentIndex ?? 0];
  if (index === null) return [0, 0, 0, 0];
  return [...(paletteRGBA(doc, sprite)[index] ?? [0, 0, 0, 255])];
}

export class Stroke {
  readonly cells = new Map<number, number[]>();
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  add(cells: Iterable<Cell>, value: number[]): boolean {
    let changed = false;
    for (const { x, y } of cells) {
      if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
      const key = y * this.width + x;
      const have = this.cells.get(key);
      if (have && have.every((v, i) => v === value[i])) continue;
      this.cells.set(key, value);
      changed = true;
    }
    return changed;
  }

  runs(): PaintRun[] {
    const keys = [...this.cells.keys()].sort((a, b) => a - b);
    const runs: PaintRun[] = [];
    let run: PaintRun | null = null;
    let next = -1;
    for (const key of keys) {
      const x = key % this.width;
      const y = (key - x) / this.width;
      if (!run || key !== next || x === 0) {
        run = { x, y, values: [] };
        runs.push(run);
      }
      run.values.push(...this.cells.get(key)!);
      next = key + 1;
    }
    return runs;
  }
}

export function paintOp(
  layerId: string,
  frame: number,
  runs: PaintRun[],
  unlink = false,
): Op {
  return {
    op: "paint",
    id: layerId,
    frame,
    runs,
    ...(unlink ? { unlink: true } : {}),
  } as Op;
}

export function linkedTo(layer: SpriteLayerNode, frame: number): number | null {
  return layer.cels[String(frame)]?.link ?? null;
}

export function layerPixel(
  doc: Document,
  sprite: SpriteNode,
  layer: SpriteLayerNode,
  frame: number,
  c: Cell,
): number[] | null {
  if (c.x < 0 || c.y < 0 || c.x >= sprite.gridWidth || c.y >= sprite.gridHeight)
    return null;
  const bpp = bytesPerPixel(sprite);
  const cel = celFor(layer, frame);
  const inside =
    cel &&
    cel.data !== undefined &&
    c.x >= cel.x! &&
    c.y >= cel.y! &&
    c.x < cel.x! + cel.w! &&
    c.y < cel.y! + cel.h!;
  if (!inside) return pixelValue(doc, sprite, null);
  const px = decodeCel(cel, bpp);
  if (typeof px === "string") return null;
  const p = ((c.y - cel.y!) * cel.w! + (c.x - cel.x!)) * bpp;
  return [...px.subarray(p, p + bpp)];
}

export function paletteIndexOf(
  doc: Document,
  sprite: SpriteNode,
  value: number[],
): number | null {
  if (sprite.colorMode === "indexed") return value[0] ?? null;
  if (value[3] === 0) return null;
  const i = paletteRGBA(doc, sprite).findIndex(
    (c) => c !== null && c.every((v, k) => v === value[k]),
  );
  return i < 0 ? null : i;
}

export function defaultLayer(doc: Document, sprite: SpriteNode): string | null {
  for (let i = sprite.children.length - 1; i >= 0; i--) {
    const layer = doc.nodes[sprite.children[i]!];
    if (
      layer?.type === "sprite_layer" &&
      layer.visible &&
      !layer.locked &&
      !layer.reference
    )
      return layer.id;
  }
  const any = sprite.children.find(
    (id) => doc.nodes[id]?.type === "sprite_layer",
  );
  return any ?? null;
}

export function layerGrid(
  doc: Document,
  sprite: SpriteNode,
  layer: SpriteLayerNode,
  frame: number,
): Uint8Array {
  const bpp = bytesPerPixel(sprite);
  const W = sprite.gridWidth;
  const out = new Uint8Array(W * sprite.gridHeight * bpp);
  const fill = pixelValue(doc, sprite, null);
  if (fill.some((v) => v !== 0))
    for (let i = 0; i < W * sprite.gridHeight; i++) out.set(fill, i * bpp);
  const cel = celFor(layer, frame);
  if (!cel || cel.data === undefined) return out;
  const px = decodeCel(cel, bpp);
  if (typeof px === "string") return out;
  for (let y = 0; y < cel.h!; y++) {
    const gy = cel.y! + y;
    if (gy >= sprite.gridHeight) break;
    const w = Math.min(cel.w!, W - cel.x!);
    if (w <= 0) break;
    out.set(
      px.subarray(y * cel.w! * bpp, (y * cel.w! + w) * bpp),
      (gy * W + cel.x!) * bpp,
    );
  }
  return out;
}

export function floodCells(
  grid: Uint8Array,
  width: number,
  height: number,
  bpp: number,
  start: Cell,
): Cell[] {
  if (start.x < 0 || start.y < 0 || start.x >= width || start.y >= height)
    return [];
  const at = (i: number) => grid.subarray(i * bpp, i * bpp + bpp);
  const target = at(start.y * width + start.x).slice();
  const same = (i: number) => {
    const v = at(i);
    for (let k = 0; k < bpp; k++) if (v[k] !== target[k]) return false;
    return true;
  };
  const seen = new Uint8Array(width * height);
  const out: Cell[] = [];
  const stack = [start.y * width + start.x];
  seen[stack[0]!] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    const y = (i - x) / width;
    out.push({ x, y });
    const next = [
      x > 0 ? i - 1 : -1,
      x < width - 1 ? i + 1 : -1,
      y > 0 ? i - width : -1,
      y < height - 1 ? i + width : -1,
    ];
    for (const n of next) {
      if (n < 0 || seen[n] || !same(n)) continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return out;
}

export function snapLine(a: Cell, b: Cell): Cell {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax > 2 * ay) return { x: b.x, y: a.y };
  if (ay > 2 * ax) return { x: a.x, y: b.y };
  const d = Math.max(ax, ay);
  return { x: a.x + Math.sign(dx) * d, y: a.y + Math.sign(dy) * d };
}

export function snapSquare(a: Cell, b: Cell): Cell {
  const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  return { x: a.x + (b.x < a.x ? -d : d), y: a.y + (b.y < a.y ? -d : d) };
}

export function rectCells(a: Cell, b: Cell): Cell[] {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const out: Cell[] = [];
  for (let x = x0; x <= x1; x++) {
    out.push({ x, y: y0 });
    if (y1 !== y0) out.push({ x, y: y1 });
  }
  for (let y = y0 + 1; y < y1; y++) {
    out.push({ x: x0, y });
    if (x1 !== x0) out.push({ x: x1, y });
  }
  return out;
}

export function mirrorCells(
  cells: Iterable<Cell>,
  width: number,
  height: number,
  symX: boolean,
  symY: boolean,
): Cell[] {
  const out: Cell[] = [];
  for (const c of cells) {
    out.push(c);
    const mx = width - 1 - c.x;
    const my = height - 1 - c.y;
    if (symX) out.push({ x: mx, y: c.y });
    if (symY) out.push({ x: c.x, y: my });
    if (symX && symY) out.push({ x: mx, y: my });
  }
  return out;
}

const BAYER2 = [
  [0, 2],
  [3, 1],
] as const;

const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

/** Returns true when (x, y) should receive the primary color under the chosen dithering pattern. */
export function ditherPick(
  x: number,
  y: number,
  pattern: PixelDitherPattern,
): boolean {
  const px = ((x % 4) + 4) % 4;
  const py = ((y % 4) + 4) % 4;
  if (pattern === "bayer2") return BAYER2[py % 2]![px % 2]! < 2;
  if (pattern === "bayer4") return BAYER4[py]![px]! < 8;
  return (px + py) % 2 === 0;
}

/** Computes a luminance-sorted list of opaque palette indexes (dark -> light) for shading. */
export function paletteLuminanceRamp(
  doc: Document,
  sprite: SpriteNode,
): number[] {
  const rgba = paletteRGBA(doc, sprite);
  const transp = sprite.colorMode === "indexed" ? sprite.transparentIndex : null;
  const items: { idx: number; lum: number }[] = [];
  for (let i = 0; i < rgba.length; i++) {
    if (i === transp) continue;
    const c = rgba[i];
    if (!c || c[3] === 0) continue;
    items.push({ idx: i, lum: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] });
  }
  items.sort((a, b) => (a.lum !== b.lum ? a.lum - b.lum : a.idx - b.idx));
  return items.map((e) => e.idx);
}

/** Shifts one pixel lighter or darker along the sprite palette ramp (indexed) or RGB luminance (RGBA). */
export function shadePixelValue(
  sprite: SpriteNode,
  ramp: readonly number[],
  current: ArrayLike<number>,
  lighten: boolean,
): number[] | null {
  if (sprite.colorMode === "indexed") {
    const idx = current[0]!;
    if (idx === sprite.transparentIndex) return null;
    const pos = ramp.indexOf(idx);
    if (pos < 0) return null;
    const next = Math.min(ramp.length - 1, Math.max(0, pos + (lighten ? 1 : -1)));
    return next === pos ? null : [ramp[next]!];
  }
  const a = current[3] ?? 0;
  if (a === 0) return null;
  const delta = lighten ? 24 : -24;
  const clamp = (v: number) => Math.min(255, Math.max(0, v));
  const r = clamp((current[0] ?? 0) + delta);
  const g = clamp((current[1] ?? 0) + delta);
  const b = clamp((current[2] ?? 0) + delta);
  if (r === current[0] && g === current[1] && b === current[2]) return null;
  return [r, g, b, a];
}

export function selectionFromMask(
  mask: Uint8Array,
  width: number,
  height: number,
): PixelSelection | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 1) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    width,
    height,
    mask,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  };
}

export function rasterizeRectSelection(
  a: Cell,
  b: Cell,
  width: number,
  height: number,
): PixelSelection | null {
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const x1 = Math.min(width - 1, Math.max(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const y1 = Math.min(height - 1, Math.max(a.y, b.y));
  if (x1 < x0 || y1 < y0) return null;
  const mask = new Uint8Array(width * height);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) mask[y * width + x] = 1;
  }
  return selectionFromMask(mask, width, height);
}

/** Rasterizes a freehand polygon (lasso) onto the sprite grid via even-odd scanline fill. */
export function rasterizeLassoSelection(
  points: readonly Cell[],
  width: number,
  height: number,
): PixelSelection | null {
  if (points.length === 0) return null;
  const mask = new Uint8Array(width * height);
  const n = points.length;
  if (n >= 3) {
    let minY = height - 1;
    let maxY = 0;
    for (const p of points) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const yStart = Math.max(0, minY);
    const yEnd = Math.min(height - 1, maxY);
    for (let y = yStart; y <= yEnd; y++) {
      const py = y + 0.5;
      const xs: number[] = [];
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = points[i]!.y + 0.5;
        const yj = points[j]!.y + 0.5;
        if ((yi > py) !== (yj > py)) {
          const xi = points[i]!.x + 0.5;
          const xj = points[j]!.x + 0.5;
          xs.push(xi + ((py - yi) * (xj - xi)) / (yj - yi));
        }
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.floor(xs[k]!));
        const x1 = Math.min(width - 1, Math.floor(xs[k + 1]!));
        for (let x = x0; x <= x1; x++) mask[y * width + x] = 1;
      }
    }
  }
  // Also include the drawn boundary pixels so thin loops still select what the user traced.
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    for (const c of lineCells(a, b)) {
      if (c.x >= 0 && c.y >= 0 && c.x < width && c.y < height) {
        mask[c.y * width + c.x] = 1;
      }
    }
  }
  return selectionFromMask(mask, width, height);
}

export function selectionContains(
  selection: PixelSelection | null | undefined,
  c: Cell,
): boolean {
  if (!selection) return true;
  if (c.x < 0 || c.y < 0 || c.x >= selection.width || c.y >= selection.height)
    return false;
  return selection.mask[c.y * selection.width + c.x] === 1;
}

export function translateSelection(
  selection: PixelSelection,
  dx: number,
  dy: number,
): PixelSelection | null {
  const { width, height, mask } = selection;
  const next = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] !== 1) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height) {
        next[ny * width + nx] = 1;
      }
    }
  }
  return selectionFromMask(next, width, height);
}

export function selectionOutlinePath(
  selection: PixelSelection,
  dx = 0,
  dy = 0,
): string {
  const { width, height, mask } = selection;
  const parts: string[] = [];
  const has = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!has(x, y)) continue;
      const px = x + dx;
      const py = y + dy;
      if (!has(x, y - 1)) parts.push(`M${px} ${py}h1`);
      if (!has(x, y + 1)) parts.push(`M${px} ${py + 1}h1`);
      if (!has(x - 1, y)) parts.push(`M${px} ${py}v1`);
      if (!has(x + 1, y)) parts.push(`M${px + 1} ${py}v1`);
    }
  }
  return parts.join("");
}

export function moveSelectedStroke(
  before: Uint8Array,
  selection: PixelSelection,
  dx: number,
  dy: number,
  bpp: number,
  clear: number[],
  transparentIdx: number | null,
): Stroke {
  const { width, height, mask } = selection;
  const stroke = new Stroke(width, height);
  if (dx === 0 && dy === 0) return stroke;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] !== 1) continue;
      stroke.add([{ x, y }], clear);
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] !== 1) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const o = (y * width + x) * bpp;
      const opaque =
        bpp === 1
          ? transparentIdx === null || before[o] !== transparentIdx
          : before[o + 3]! > 0;
      if (!opaque) continue;
      stroke.add([{ x: nx, y: ny }], [...before.subarray(o, o + bpp)]);
    }
  }
  return stroke;
}

export function clearSelectionOp(
  doc: Document,
  spriteId: string,
  layerId: string,
  frame: number,
  selection: PixelSelection,
): Op | null {
  const target = pixelTarget(doc, spriteId, layerId);
  if (!target) return null;
  const { sprite } = target;
  const clear = pixelValue(doc, sprite, null);
  const stroke = new Stroke(sprite.gridWidth, sprite.gridHeight);
  for (let y = 0; y < selection.height; y++) {
    for (let x = 0; x < selection.width; x++) {
      if (selection.mask[y * selection.width + x] === 1) {
        stroke.add([{ x, y }], clear);
      }
    }
  }
  const runs = stroke.runs();
  return runs.length > 0 ? paintOp(layerId, frame, runs) : null;
}
