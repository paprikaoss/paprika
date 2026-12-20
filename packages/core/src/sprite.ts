import { parseColor } from "./lint.js";
import { SPRITE_MAX_LAYER_DATA, SPRITE_MAX_LAYERS, type BlendMode, type Document, type Node, type SpriteCel, type SpriteLayerNode, type SpriteNode, type SpriteTileset } from "./schema.js";
import { isSpriteGroupVisible } from "./spriteMeta.js";
import { rigLayerTransforms, rotSpriteSampleReady, scale3xCel, transformedCelBounds } from "./spriteRig.js";
import { modeOf, resolveValue } from "./style.js";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_CODES = Uint8Array.from(B64, (c) => c.charCodeAt(0));
const B64_LUT = (() => {
  const lut = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) lut[B64.charCodeAt(i)] = i;
  return lut;
})();

export function base64Encode(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return "";
  const outLen = Math.ceil(len / 3) * 4;
  const codes = new Uint8Array(outLen);
  let o = 0;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1]!;
    const c = bytes[i + 2]!;
    codes[o++] = B64_CODES[a >> 2]!;
    codes[o++] = B64_CODES[((a & 3) << 4) | (b >> 4)]!;
    codes[o++] = B64_CODES[((b & 15) << 2) | (c >> 6)]!;
    codes[o++] = B64_CODES[c & 63]!;
  }
  if (i < len) {
    const a = bytes[i]!;
    const b = i + 1 < len ? bytes[i + 1]! : 0;
    codes[o++] = B64_CODES[a >> 2]!;
    codes[o++] = B64_CODES[((a & 3) << 4) | (b >> 4)]!;
    codes[o++] = i + 1 < len ? B64_CODES[(b & 15) << 2]! : 61;
    codes[o++] = 61;
  }
  if (outLen <= 32768) return String.fromCharCode(...codes);
  let out = "";
  for (let p = 0; p < outLen; p += 32768) {
    out += String.fromCharCode(...codes.subarray(p, Math.min(p + 32768, outLen)));
  }
  return out;
}

export function base64Decode(s: string): Uint8Array | undefined {
  const len = s.length;
  if (len % 4 !== 0) return undefined;
  if (len === 0) return new Uint8Array(0);
  const pad = s.charCodeAt(len - 1) === 61 ? (s.charCodeAt(len - 2) === 61 ? 2 : 1) : 0;
  const outLen = (len >>> 2) * 3 - pad;
  const out = new Uint8Array(outLen);
  const fullEnd = pad > 0 ? len - 4 : len;
  let o = 0;
  for (let i = 0; i < fullEnd; i += 4) {
    const c0 = s.charCodeAt(i);
    const c1 = s.charCodeAt(i + 1);
    const c2 = s.charCodeAt(i + 2);
    const c3 = s.charCodeAt(i + 3);
    if ((c0 | c1 | c2 | c3) >= 128) return undefined;
    const v0 = B64_LUT[c0]!;
    const v1 = B64_LUT[c1]!;
    const v2 = B64_LUT[c2]!;
    const v3 = B64_LUT[c3]!;
    if ((v0 | v1 | v2 | v3) < 0) return undefined;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[o++] = (n >>> 16) & 255;
    out[o++] = (n >>> 8) & 255;
    out[o++] = n & 255;
  }
  if (pad > 0) {
    const i = fullEnd;
    const c0 = s.charCodeAt(i);
    const c1 = s.charCodeAt(i + 1);
    const c2 = s.charCodeAt(i + 2);
    if ((c0 | c1) >= 128) return undefined;
    const v0 = B64_LUT[c0]!;
    const v1 = B64_LUT[c1]!;
    if ((v0 | v1) < 0) return undefined;
    const v2 = pad === 2 ? 0 : c2 < 128 ? B64_LUT[c2]! : -1;
    if (v2 < 0) return undefined;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6);
    out[o++] = (n >>> 16) & 255;
    if (pad === 1) out[o++] = (n >>> 8) & 255;
  }
  return out;
}

export function bytesPerPixel(sprite: SpriteNode): number {
  return sprite.colorMode === "indexed" ? 1 : 4;
}

function samePixel(px: Uint8Array, a: number, b: number, bpp: number): boolean {
  const ao = a * bpp;
  const bo = b * bpp;
  if (bpp === 1) return px[ao] === px[bo];
  return px[ao] === px[bo] && px[ao + 1] === px[bo + 1] && px[ao + 2] === px[bo + 2] && px[ao + 3] === px[bo + 3];
}

export function rleEncode(px: Uint8Array, bpp: number): Uint8Array {
  const n = px.length / bpp;
  if (n === 0) return new Uint8Array(0);
  const out = new Uint8Array(px.length + n);
  let o = 0;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 129 && samePixel(px, i, i + run, bpp)) run++;
    if (run >= 2) {
      out[o++] = run + 126;
      const base = i * bpp;
      for (let k = 0; k < bpp; k++) out[o++] = px[base + k]!;
      i += run;
      continue;
    }
    const start = i;
    while (i < n && i - start < 128) {
      if (i + 1 < n && samePixel(px, i, i + 1, bpp)) break;
      i++;
    }
    out[o++] = i - start - 1;
    const srcStart = start * bpp;
    const srcEnd = i * bpp;
    out.set(px.subarray(srcStart, srcEnd), o);
    o += srcEnd - srcStart;
  }
  return out.slice(0, o);
}

export function rleDecode(data: Uint8Array, bpp: number, pixels: number): Uint8Array | string {
  const outLen = pixels * bpp;
  const out = new Uint8Array(outLen);
  const dataLen = data.length;
  let o = 0;
  let i = 0;
  while (i < dataLen) {
    const h = data[i++]!;
    if (h < 128) {
      const need = (h + 1) * bpp;
      if (i + need > dataLen) return "data ends inside a run";
      if (o + need > outLen) return `data holds more than ${pixels} pixels`;
      out.set(data.subarray(i, i + need), o);
      o += need;
      i += need;
    } else {
      const count = h - 126;
      const bytes = count * bpp;
      if (i + bpp > dataLen) return "data ends inside a run";
      if (o + bytes > outLen) return `data holds more than ${pixels} pixels`;
      if (bpp === 1) {
        out.fill(data[i]!, o, o + count);
        o += count;
      } else {
        const b0 = data[i]!;
        const b1 = data[i + 1]!;
        const b2 = data[i + 2]!;
        const b3 = data[i + 3]!;
        const end = o + bytes;
        for (; o < end; o += 4) {
          out[o] = b0;
          out[o + 1] = b1;
          out[o + 2] = b2;
          out[o + 3] = b3;
        }
      }
      i += bpp;
    }
  }
  if (o !== outLen) return `data holds ${o / bpp} pixels; it needs ${pixels}`;
  return out;
}

export function encodeCel(px: Uint8Array, bpp: number): string {
  return base64Encode(rleEncode(px, bpp));
}

export function decodeCel(cel: SpriteCel, bpp: number): Uint8Array | string {
  if (cel.data === undefined || cel.w === undefined || cel.h === undefined) return "the cel has no pixels";
  const raw = base64Decode(cel.data);
  if (!raw) return "data is not base64";
  return rleDecode(raw, bpp, cel.w * cel.h);
}

export function spriteOf(doc: Document, layer: SpriteLayerNode): SpriteNode | undefined {
  const p = layer.parentId ? doc.nodes[layer.parentId] : undefined;
  return p?.type === "sprite" ? p : undefined;
}

function celLabel(layer: SpriteLayerNode, key: string): string {
  return `cel ${key} of "${layer.id}"`;
}

function layerShapeError(sprite: SpriteNode, layer: SpriteLayerNode): string | null {
  let size = 0;
  for (const [key, cel] of Object.entries(layer.cels)) {
    if (Number(key) >= sprite.frames.length) return `${celLabel(layer, key)} is past the last frame (the sprite has ${sprite.frames.length} frame(s))`;
    if (cel.link !== undefined) {
      const target = layer.cels[String(cel.link)];
      if (!target || target.link !== undefined) return `${celLabel(layer, key)} links to frame ${cel.link}, which has no pixels in this layer`;
      continue;
    }
    size += cel.data!.length;
    if (cel.x! + cel.w! > 1024 || cel.y! + cel.h! > 1024) return `${celLabel(layer, key)} reaches past 1024 pixels`;
  }
  if (size > SPRITE_MAX_LAYER_DATA) return `sprite layer "${layer.id}" holds ${size} characters of cel data; the cap is ${SPRITE_MAX_LAYER_DATA}`;
  return null;
}

function layerPixelError(sprite: SpriteNode, layer: SpriteLayerNode): string | null {
  const bpp = bytesPerPixel(sprite);
  for (const [key, cel] of Object.entries(layer.cels)) {
    if (cel.link !== undefined) continue;
    const px = decodeCel(cel, bpp);
    if (typeof px === "string") return `${celLabel(layer, key)}: ${px}`;
  }
  return null;
}

function componentHost(doc: Document, n: Node): string | undefined {
  for (let id = n.parentId, depth = 0; id && depth < 1000; depth++) {
    const p: Node | undefined = doc.nodes[id];
    if (!p) return undefined;
    if (p.type === "frame" && (p.component || p.instanceOf !== undefined)) return p.id;
    id = p.parentId;
  }
  return undefined;
}

function spritesUnder(doc: Document, id: string, out: Set<string>) {
  const n = doc.nodes[id];
  if (!n) return;
  if (n.type === "sprite") out.add(id);
  else if (n.type === "frame" || n.type === "group" || n.type === "page") for (const c of n.children) spritesUnder(doc, c, out);
}

export function spriteError(doc: Document, touched: Iterable<string>): string | null {
  const sprites = new Set<string>();
  const layers = new Set<string>();
  for (const id of touched) {
    const n = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (n?.type === "frame" && (n.component || n.instanceOf !== undefined)) spritesUnder(doc, id, sprites);
    if (n?.type === "sprite") sprites.add(id);
    if (n?.type === "sprite_layer") {
      layers.add(id);
      if (n.parentId) sprites.add(n.parentId);
    }
  }
  for (const id of sprites) {
    const sprite = doc.nodes[id];
    if (sprite?.type !== "sprite") continue;
    if (sprite.children.length > SPRITE_MAX_LAYERS) return `sprite "${id}" has ${sprite.children.length} layers; the limit is ${SPRITE_MAX_LAYERS}`;
    const host = componentHost(doc, sprite);
    if (host) return `sprite "${id}" cannot be inside a component or an instance yet ("${host}")`;
    const boneIds = sprite.rig ? new Set(sprite.rig.bones.map((b) => b.id)) : null;
    const groupIds = sprite.layerGroups ? new Set(sprite.layerGroups.map((g) => g.id)) : null;
    const tilesetById = sprite.tilesets ? new Map(sprite.tilesets.map((ts) => [ts.id, ts])) : null;
    for (const lid of sprite.children) {
      const layer = doc.nodes[lid];
      if (layer?.type !== "sprite_layer") return `sprite "${id}" only takes sprite_layer children (got ${layer?.type ?? "nothing"} "${lid}")`;
      if (layer.boneId !== undefined && (!boneIds || !boneIds.has(layer.boneId))) {
        return `sprite layer "${lid}" references unknown bone "${layer.boneId}"`;
      }
      if (layer.groupId !== undefined && (!groupIds || !groupIds.has(layer.groupId))) {
        return `sprite layer "${lid}" references unknown layer group "${layer.groupId}"`;
      }
      if (layer.tilemap !== undefined) {
        const ts = tilesetById?.get(layer.tilemap.tilesetId);
        if (!ts) return `sprite layer "${lid}" references unknown tileset "${layer.tilemap.tilesetId}"`;
      }
      const shape = layerShapeError(sprite, layer);
      if (shape) return shape;
      if (layers.has(lid)) {
        const pixels = layerPixelError(sprite, layer);
        if (pixels) return pixels;
      }
    }
  }
  return null;
}

export function spriteHasPixels(doc: Document, sprite: SpriteNode): boolean {
  return sprite.children.some((id) => {
    const l = doc.nodes[id];
    return l?.type === "sprite_layer" && Object.keys(l.cels).length > 0;
  });
}

type RGBA8 = [number, number, number, number];

const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

export function paletteRGBA(doc: Document, sprite: SpriteNode): (RGBA8 | null)[] {
  const mode = modeOf(doc, sprite);
  return sprite.palette.map((entry) => {
    const value = entry.color.startsWith("$") ? String(resolveValue(doc, entry.color, mode)) : entry.color;
    const c = parseColor(value);
    return c ? [byte(c.r), byte(c.g), byte(c.b), byte(c.a * 255)] : null;
  });
}

const div255 = (x: number) => Math.floor((x + 127) / 255);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function lum(r: number, g: number, b: number): number {
  return 0.3 * r + 0.59 * g + 0.11 * b;
}

function clipColor(r: number, g: number, b: number): [number, number, number] {
  const l = lum(r, g, b);
  const n = Math.min(r, g, b);
  const x = Math.max(r, g, b);
  if (n < 0) {
    const d = l - n;
    r = l + ((r - l) * l) / d;
    g = l + ((g - l) * l) / d;
    b = l + ((b - l) * l) / d;
  }
  if (x > 1) {
    const d = x - l;
    r = l + ((r - l) * (1 - l)) / d;
    g = l + ((g - l) * (1 - l)) / d;
    b = l + ((b - l) * (1 - l)) / d;
  }
  return [clamp01(r), clamp01(g), clamp01(b)];
}

function setLum(r: number, g: number, b: number, l: number): [number, number, number] {
  const d = l - lum(r, g, b);
  return clipColor(r + d, g + d, b + d);
}

function sat(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function setSat(r: number, g: number, b: number, s: number): [number, number, number] {
  const c: [number, number, number] = [r, g, b];
  const idx: [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [0, 1, 2];
  if (c[idx[0]] > c[idx[1]]) [idx[0], idx[1]] = [idx[1], idx[0]];
  if (c[idx[1]] > c[idx[2]]) [idx[1], idx[2]] = [idx[2], idx[1]];
  if (c[idx[0]] > c[idx[1]]) [idx[0], idx[1]] = [idx[1], idx[0]];
  const iMin = idx[0];
  const iMid = idx[1];
  const iMax = idx[2];
  if (c[iMax] > c[iMin]) {
    c[iMid] = ((c[iMid] - c[iMin]) * s) / (c[iMax] - c[iMin]);
    c[iMax] = s;
  } else {
    c[iMid] = 0;
    c[iMax] = 0;
  }
  c[iMin] = 0;
  return c;
}

function blendChannel(mode: BlendMode, cb: number, cs: number): number {
  switch (mode) {
    case "multiply":
      return cb * cs;
    case "screen":
      return cb + cs - cb * cs;
    case "overlay":
      return cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
    case "darken":
      return cb < cs ? cb : cs;
    case "lighten":
      return cb > cs ? cb : cs;
    case "color-dodge":
      return cb === 0 ? 0 : cs === 1 ? 1 : Math.min(1, cb / (1 - cs));
    case "color-burn":
      return cb === 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs);
    case "hard-light":
      return cs <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
    case "soft-light": {
      if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb);
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
      return cb + (2 * cs - 1) * (d - cb);
    }
    case "difference":
      return Math.abs(cb - cs);
    case "exclusion":
      return cb + cs - 2 * cb * cs;
    default:
      return cs;
  }
}

function blendRGB(mode: BlendMode, br: number, bg: number, bb: number, sr: number, sg: number, sb: number): [number, number, number] {
  switch (mode) {
    case "hue": {
      const [hr, hg, hb] = setSat(sr, sg, sb, sat(br, bg, bb));
      return setLum(hr, hg, hb, lum(br, bg, bb));
    }
    case "saturation": {
      const [hr, hg, hb] = setSat(br, bg, bb, sat(sr, sg, sb));
      return setLum(hr, hg, hb, lum(br, bg, bb));
    }
    case "color":
      return setLum(sr, sg, sb, lum(br, bg, bb));
    case "luminosity":
      return setLum(br, bg, bb, lum(sr, sg, sb));
    default:
      return [blendChannel(mode, br, sr), blendChannel(mode, bg, sg), blendChannel(mode, bb, sb)];
  }
}

function compositePixelBlend(out: Uint8Array | Uint8ClampedArray, d: number, sr: number, sg: number, sb: number, a: number, mode: BlendMode): void {
  const da = out[d + 3]!;
  if (da === 0) {
    out[d] = sr;
    out[d + 1] = sg;
    out[d + 2] = sb;
    out[d + 3] = a;
    return;
  }
  const as = a / 255;
  const ab = da / 255;
  const br = out[d]! / 255;
  const bg = out[d + 1]! / 255;
  const bb = out[d + 2]! / 255;
  const csr = sr / 255;
  const csg = sg / 255;
  const csb = sb / 255;
  const [mr, mg, mb] = blendRGB(mode, br, bg, bb, csr, csg, csb);
  const ao = as + ab * (1 - as);
  const wSrc = (1 - ab) * as;
  const wMix = ab * as;
  const wDst = (1 - as) * ab;
  out[d] = byte(((wSrc * csr + wMix * mr + wDst * br) / ao) * 255);
  out[d + 1] = byte(((wSrc * csg + wMix * mg + wDst * bg) / ao) * 255);
  out[d + 2] = byte(((wSrc * csb + wMix * mb + wDst * bb) / ao) * 255);
  out[d + 3] = byte(ao * 255);
}

export interface SpriteRaster {
  width: number;
  height: number;
  data: Uint8Array;
}

export function celFor(layer: SpriteLayerNode, frame: number): SpriteCel | undefined {
  const cel = layer.cels[String(frame)];
  if (cel?.link !== undefined) return layer.cels[String(cel.link)];
  return cel;
}

export function spriteRasterInputs(doc: Document, spriteId: string): readonly unknown[] {
  const s = Object.hasOwn(doc.nodes, spriteId) ? doc.nodes[spriteId] : undefined;
  if (s?.type !== "sprite") return [s];
  return [s.gridWidth, s.gridHeight, s.colorMode, s.transparentIndex, JSON.stringify(paletteRGBA(doc, s)), s.frames.length, s.rig, s.layerGroups, s.tilesets, s.children.join("\u0000"), ...s.children.map((c) => doc.nodes[c])];
}

export const sameInputs = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export function spriteRaster(doc: Document, spriteId: string, frame = 0): SpriteRaster {
  const sprite: Node | undefined = Object.hasOwn(doc.nodes, spriteId) ? doc.nodes[spriteId] : undefined;
  if (sprite?.type !== "sprite") throw new Error(`"${spriteId}" is not a sprite`);
  if (!Number.isInteger(frame) || frame < 0 || frame >= sprite.frames.length)
    throw new Error(`frame ${frame} does not exist; sprite "${spriteId}" has ${sprite.frames.length} frame(s)`);
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const out = new Uint8Array(W * H * 4);
  const bpp = bytesPerPixel(sprite);
  const palette = sprite.colorMode === "indexed" ? paletteRGBA(doc, sprite) : [];
  const transforms = sprite.rig && sprite.rig.bones.length > 0 ? rigLayerTransforms(sprite.rig, frame) : null;
  const useRotSprite = sprite.rig?.rotationFilter === "rotsprite";
  const transparentIdx = sprite.transparentIndex;
  const blendRGBA = (d: number, r: number, g: number, b: number, sa: number, op: number, mode: BlendMode | undefined) => {
    const a = op === 255 ? sa : (((sa * op + 127) / 255) | 0);
    if (a === 0) return;
    if (mode && mode !== "normal") {
      compositePixelBlend(out, d, r, g, b, a, mode);
      return;
    }
    const da = out[d + 3]!;
    if (a === 255 || da === 0) {
      out[d] = r;
      out[d + 1] = g;
      out[d + 2] = b;
      out[d + 3] = a;
      return;
    }
    const t = ((da * (255 - a) + 127) / 255) | 0;
    const oa = a + t;
    const half = oa >> 1;
    out[d] = ((r * a + out[d]! * t + half) / oa) | 0;
    out[d + 1] = ((g * a + out[d + 1]! * t + half) / oa) | 0;
    out[d + 2] = ((b * a + out[d + 2]! * t + half) / oa) | 0;
    out[d + 3] = oa;
  };
  const blendAt = (x: number, y: number, px: Uint8Array, p: number, op: number, mode: BlendMode | undefined) => {
    const d = (y * W + x) * 4;
    if (bpp === 1) {
      const v = px[p]!;
      if (v === transparentIdx) return;
      const c = palette[v];
      if (!c) return;
      blendRGBA(d, c[0], c[1], c[2], c[3], op, mode);
    } else {
      blendRGBA(d, px[p]!, px[p + 1]!, px[p + 2]!, px[p + 3]!, op, mode);
    }
  };
  const tilesetById = sprite.tilesets && sprite.tilesets.length > 0 ? new Map<string, SpriteTileset>(sprite.tilesets.map((ts) => [ts.id, ts])) : null;
  for (const lid of sprite.children) {
    const layer = doc.nodes[lid];
    if (layer?.type !== "sprite_layer" || !layer.visible || layer.reference || !isSpriteGroupVisible(sprite, layer.groupId)) continue;
    const op = byte(layer.opacity * 255);
    const mode = layer.blendMode && layer.blendMode !== "normal" ? layer.blendMode : undefined;
    if (layer.tilemap && tilesetById) {
      const ts = tilesetById.get(layer.tilemap.tilesetId);
      if (ts) {
        const decoded = new Map<number, Uint8Array | null>();
        const tw = ts.tileWidth;
        const th = ts.tileHeight;
        const tm = layer.tilemap;
        for (let r = 0; r < tm.rows; r++) {
          const by = r * th;
          if (by >= H) break;
          for (let c = 0; c < tm.cols; c++) {
            const bx = c * tw;
            if (bx >= W) break;
            const tid = tm.cells[r * tm.cols + c]!;
            if (tid <= 0 || tid >= ts.tiles.length) continue;
            let tpx = decoded.get(tid);
            if (tpx === undefined) {
              const raw = ts.tiles[tid]!;
              if (!raw) {
                tpx = null;
              } else {
                const dec = decodeCel({ x: 0, y: 0, w: tw, h: th, data: raw }, bpp);
                tpx = typeof dec === "string" ? null : dec;
              }
              decoded.set(tid, tpx);
            }
            if (!tpx) continue;
            const maxTy = Math.min(th, H - by);
            const maxTx = Math.min(tw, W - bx);
            for (let ty = 0; ty < maxTy; ty++) {
              for (let tx = 0; tx < maxTx; tx++) {
                blendAt(bx + tx, by + ty, tpx, (ty * tw + tx) * bpp, op, mode);
              }
            }
          }
        }
      }
    }
    const cel = celFor(layer, frame);
    if (!cel || cel.data === undefined) continue;
    const px = decodeCel(cel, bpp);
    if (typeof px === "string") continue;
    const t = layer.boneId && transforms ? transforms.get(layer.boneId) : undefined;
    if (t && !t.identity) {
      const bounds = transformedCelBounds(cel.x!, cel.y!, cel.w!, cel.h!, t, W, H);
      if (!bounds) continue;
      const cx0 = cel.x!;
      const cy0 = cel.y!;
      const cw = cel.w!;
      const ch = cel.h!;
      if (useRotSprite && rotSpriteSampleReady(t)) {
        const up = scale3xCel(sprite, px, cw, ch, bpp);
        const uw = cw * 3;
        const uh = ch * 3;
        for (let y = bounds.minY; y <= bounds.maxY; y++) {
          const dy = y + 0.5 - t.py;
          const dySin = dy * t.sin;
          const dyCos = dy * t.cos;
          for (let x = bounds.minX; x <= bounds.maxX; x++) {
            const dx = x + 0.5 - t.px;
            const fx = t.rx + dx * t.cos + dySin;
            const fy = t.ry - dx * t.sin + dyCos;
            const ux = Math.floor((fx - cx0) * 3 + 1e-9);
            const uy = Math.floor((fy - cy0) * 3 + 1e-9);
            if (ux < 0 || uy < 0 || ux >= uw || uy >= uh) continue;
            blendAt(x, y, up, (uy * uw + ux) * bpp, op, mode);
          }
        }
        continue;
      }
      for (let y = bounds.minY; y <= bounds.maxY; y++) {
        const dy = y + 0.5 - t.py;
        const dySin = dy * t.sin;
        const dyCos = dy * t.cos;
        for (let x = bounds.minX; x <= bounds.maxX; x++) {
          const dx = x + 0.5 - t.px;
          const sx = Math.floor(t.rx + dx * t.cos + dySin + 1e-9);
          const sy = Math.floor(t.ry - dx * t.sin + dyCos + 1e-9);
          if (sx < cx0 || sy < cy0 || sx >= cx0 + cw || sy >= cy0 + ch) continue;
          blendAt(x, y, px, ((sy - cy0) * cw + (sx - cx0)) * bpp, op, mode);
        }
      }
      continue;
    }
    const celX = cel.x!;
    const celY = cel.y!;
    const celW = cel.w!;
    const maxY = Math.min(cel.h!, H - celY);
    const maxX = Math.min(celW, W - celX);
    if (mode) {
      for (let cy = 0; cy < maxY; cy++) {
        for (let cx = 0; cx < maxX; cx++) {
          blendAt(celX + cx, celY + cy, px, (cy * celW + cx) * bpp, op, mode);
        }
      }
      continue;
    }
    if (bpp === 1) {
      for (let cy = 0; cy < maxY; cy++) {
        let p = cy * celW;
        let d = ((celY + cy) * W + celX) * 4;
        for (let cx = 0; cx < maxX; cx++, p++, d += 4) {
          const v = px[p]!;
          if (v === transparentIdx) continue;
          const c = palette[v];
          if (!c) continue;
          const a = op === 255 ? c[3] : (((c[3] * op + 127) / 255) | 0);
          if (a === 0) continue;
          const da = out[d + 3]!;
          if (a === 255 || da === 0) {
            out[d] = c[0];
            out[d + 1] = c[1];
            out[d + 2] = c[2];
            out[d + 3] = a;
          } else {
            const t = ((da * (255 - a) + 127) / 255) | 0;
            const oa = a + t;
            const half = oa >> 1;
            out[d] = ((c[0] * a + out[d]! * t + half) / oa) | 0;
            out[d + 1] = ((c[1] * a + out[d + 1]! * t + half) / oa) | 0;
            out[d + 2] = ((c[2] * a + out[d + 2]! * t + half) / oa) | 0;
            out[d + 3] = oa;
          }
        }
      }
    } else {
      for (let cy = 0; cy < maxY; cy++) {
        let p = cy * celW * 4;
        let d = ((celY + cy) * W + celX) * 4;
        for (let cx = 0; cx < maxX; cx++, p += 4, d += 4) {
          const sa = px[p + 3]!;
          if (sa === 0) continue;
          const a = op === 255 ? sa : (((sa * op + 127) / 255) | 0);
          if (a === 0) continue;
          const da = out[d + 3]!;
          if (a === 255 || da === 0) {
            out[d] = px[p]!;
            out[d + 1] = px[p + 1]!;
            out[d + 2] = px[p + 2]!;
            out[d + 3] = a;
          } else {
            const t = ((da * (255 - a) + 127) / 255) | 0;
            const oa = a + t;
            const half = oa >> 1;
            out[d] = ((px[p]! * a + out[d]! * t + half) / oa) | 0;
            out[d + 1] = ((px[p + 1]! * a + out[d + 1]! * t + half) / oa) | 0;
            out[d + 2] = ((px[p + 2]! * a + out[d + 2]! * t + half) / oa) | 0;
            out[d + 3] = oa;
          }
        }
      }
    }
  }
  return { width: W, height: H, data: out };
}

export interface FrameComposer {
  width: number;
  height: number;
  data: Uint8Array;
  pixel(x: number, y: number, layerId: string, value: ArrayLike<number> | null, out: Uint8Array | Uint8ClampedArray): void;
}

export function frameComposer(doc: Document, spriteId: string, frame: number, raster?: SpriteRaster): FrameComposer {
  const base = raster ?? spriteRaster(doc, spriteId, frame);
  const sprite = doc.nodes[spriteId] as SpriteNode;
  const W = sprite.gridWidth;
  const H = sprite.gridHeight;
  const bpp = bytesPerPixel(sprite);
  const palette = sprite.colorMode === "indexed" ? paletteRGBA(doc, sprite) : [];
  const transforms = sprite.rig && sprite.rig.bones.length > 0 ? rigLayerTransforms(sprite.rig, frame) : null;
  const useRotSprite = sprite.rig?.rotationFilter === "rotsprite";
  const tilesetById = sprite.tilesets && sprite.tilesets.length > 0 ? new Map<string, SpriteTileset>(sprite.tilesets.map((ts) => [ts.id, ts])) : null;
  const layers: { id: string; op: number; mode: BlendMode | undefined; px: Uint8Array | null; has: Uint8Array | null }[] = [];
  for (const lid of sprite.children) {
    const layer = doc.nodes[lid];
    if (layer?.type !== "sprite_layer" || !layer.visible || layer.reference || !isSpriteGroupVisible(sprite, layer.groupId)) continue;
    const entry = {
      id: lid,
      op: byte(layer.opacity * 255),
      mode: layer.blendMode && layer.blendMode !== "normal" ? layer.blendMode : undefined,
      px: null as Uint8Array | null,
      has: null as Uint8Array | null,
    };
    layers.push(entry);
    if (layer.tilemap && tilesetById) {
      const ts = tilesetById.get(layer.tilemap.tilesetId);
      if (ts) {
        entry.px ??= new Uint8Array(W * H * bpp);
        entry.has ??= new Uint8Array(W * H);
        const tw = ts.tileWidth;
        const th = ts.tileHeight;
        const tm = layer.tilemap;
        const decoded = new Map<number, Uint8Array | null>();
        for (let r = 0; r < tm.rows; r++) {
          const by = r * th;
          if (by >= H) break;
          for (let c = 0; c < tm.cols; c++) {
            const bx = c * tw;
            if (bx >= W) break;
            const tid = tm.cells[r * tm.cols + c]!;
            if (tid <= 0 || tid >= ts.tiles.length) continue;
            let tpx = decoded.get(tid);
            if (tpx === undefined) {
              const raw = ts.tiles[tid]!;
              if (!raw) tpx = null;
              else {
                const dec = decodeCel({ x: 0, y: 0, w: tw, h: th, data: raw }, bpp);
                tpx = typeof dec === "string" ? null : dec;
              }
              decoded.set(tid, tpx);
            }
            if (!tpx) continue;
            const maxTy = Math.min(th, H - by);
            const maxTx = Math.min(tw, W - bx);
            for (let ty = 0; ty < maxTy; ty++) {
              const rowStart = (by + ty) * W + bx;
              entry.px.set(tpx.subarray(ty * tw * bpp, (ty * tw + maxTx) * bpp), rowStart * bpp);
              entry.has.fill(1, rowStart, rowStart + maxTx);
            }
          }
        }
      }
    }
    const cel = celFor(layer, frame);
    if (!cel || cel.data === undefined) continue;
    const px = decodeCel(cel, bpp);
    if (typeof px === "string") continue;
    entry.px ??= new Uint8Array(W * H * bpp);
    entry.has ??= new Uint8Array(W * H);
    const t = layer.boneId && transforms ? transforms.get(layer.boneId) : undefined;
    if (t && !t.identity) {
      const bounds = transformedCelBounds(cel.x!, cel.y!, cel.w!, cel.h!, t, W, H);
      if (!bounds) continue;
      const cx0 = cel.x!;
      const cy0 = cel.y!;
      const cw = cel.w!;
      const ch = cel.h!;
      if (useRotSprite && rotSpriteSampleReady(t)) {
        const up = scale3xCel(sprite, px, cw, ch, bpp);
        const uw = cw * 3;
        const uh = ch * 3;
        for (let y = bounds.minY; y <= bounds.maxY; y++) {
          const dy = y + 0.5 - t.py;
          const dySin = dy * t.sin;
          const dyCos = dy * t.cos;
          for (let x = bounds.minX; x <= bounds.maxX; x++) {
            const dx = x + 0.5 - t.px;
            const fx = t.rx + dx * t.cos + dySin;
            const fy = t.ry - dx * t.sin + dyCos;
            const ux = Math.floor((fx - cx0) * 3 + 1e-9);
            const uy = Math.floor((fy - cy0) * 3 + 1e-9);
            if (ux < 0 || uy < 0 || ux >= uw || uy >= uh) continue;
            const sp = (uy * uw + ux) * bpp;
            const di = y * W + x;
            entry.px.set(up.subarray(sp, sp + bpp), di * bpp);
            entry.has[di] = 1;
          }
        }
        continue;
      }
      for (let y = bounds.minY; y <= bounds.maxY; y++) {
        const dy = y + 0.5 - t.py;
        const dySin = dy * t.sin;
        const dyCos = dy * t.cos;
        for (let x = bounds.minX; x <= bounds.maxX; x++) {
          const dx = x + 0.5 - t.px;
          const sx = Math.floor(t.rx + dx * t.cos + dySin + 1e-9);
          const sy = Math.floor(t.ry - dx * t.sin + dyCos + 1e-9);
          if (sx < cx0 || sy < cy0 || sx >= cx0 + cw || sy >= cy0 + ch) continue;
          const sp = ((sy - cy0) * cw + (sx - cx0)) * bpp;
          const di = y * W + x;
          entry.px.set(px.subarray(sp, sp + bpp), di * bpp);
          entry.has[di] = 1;
        }
      }
      continue;
    }
    for (let cy = 0; cy < cel.h!; cy++) {
      const y = cel.y! + cy;
      if (y >= H) break;
      const w = Math.min(cel.w!, W - cel.x!);
      if (w <= 0) break;
      entry.px.set(px.subarray(cy * cel.w! * bpp, (cy * cel.w! + w) * bpp), (y * W + cel.x!) * bpp);
      entry.has.fill(1, y * W + cel.x!, y * W + cel.x! + w);
    }
  }
  const src: RGBA8 = [0, 0, 0, 0];
  return {
    width: W,
    height: H,
    data: base.data,
    pixel(x, y, layerId, value, out) {
      const d = (y * W + x) * 4;
      out[d] = out[d + 1] = out[d + 2] = out[d + 3] = 0;
      const i = y * W + x;
      for (const layer of layers) {
        let v: ArrayLike<number>;
        let p = 0;
        if (layer.id === layerId && value) v = value;
        else if (layer.px && layer.has![i]) {
          v = layer.px;
          p = i * bpp;
        } else continue;
        if (bpp === 1) {
          const k = v[p]!;
          if (k === sprite.transparentIndex) continue;
          const c = palette[k];
          if (!c) continue;
          src[0] = c[0];
          src[1] = c[1];
          src[2] = c[2];
          src[3] = c[3];
        } else {
          src[0] = v[p]!;
          src[1] = v[p + 1]!;
          src[2] = v[p + 2]!;
          src[3] = v[p + 3]!;
        }
        const a = div255(src[3] * layer.op);
        if (a === 0) continue;
        if (layer.mode) {
          compositePixelBlend(out, d, src[0], src[1], src[2], a, layer.mode);
          continue;
        }
        const t = div255(out[d + 3]! * (255 - a));
        const oa = a + t;
        for (let k = 0; k < 3; k++) out[d + k] = Math.floor((src[k]! * a + out[d + k]! * t + (oa >> 1)) / oa);
        out[d + 3] = oa;
      }
    },
  };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function encodePNG(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const row = width * 4 + 1;
  const raw = row * height;
  const blocks = Math.max(1, Math.ceil(raw / 65535));
  const idat = 2 + raw + blocks * 5 + 4;
  const out = new Uint8Array(8 + 25 + 12 + idat + 12);
  const view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let p = 8;
  const chunk = (type: string, length: number, fill: () => void) => {
    view.setUint32(p, length);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    const start = p + 4;
    p += 8;
    fill();
    view.setUint32(p, crc32(out, start, p));
    p += 4;
  };
  chunk("IHDR", 13, () => {
    view.setUint32(p, width);
    view.setUint32(p + 4, height);
    out.set([8, 6, 0, 0, 0], p + 8);
    p += 13;
  });
  chunk("IDAT", idat, () => {
    out[p++] = 0x78;
    out[p++] = 0x01;
    let a = 1;
    let b = 0;
    let left = raw;
    let i = 0;
    for (let k = 0; k < blocks; k++) {
      const len = Math.min(65535, left);
      left -= len;
      out[p] = left === 0 ? 1 : 0;
      view.setUint16(p + 1, len, true);
      view.setUint16(p + 3, len ^ 0xffff, true);
      p += 5;
      for (let j = 0; j < len; j++, i++) {
        const x = i % row;
        const y = (i - x) / row;
        const v = x === 0 ? 0 : rgba[y * width * 4 + x - 1]!;
        out[p++] = v;
        a = (a + v) % 65521;
        b = (b + a) % 65521;
      }
    }
    view.setUint32(p, ((b << 16) | a) >>> 0);
    p += 4;
  });
  chunk("IEND", 0, () => {});
  return out;
}

export function spritePNG(doc: Document, spriteId: string, frame = 0): Uint8Array {
  const r = spriteRaster(doc, spriteId, frame);
  return encodePNG(r.width, r.height, r.data);
}

export function spriteDataURL(doc: Document, spriteId: string, frame = 0): string {
  return `data:image/png;base64,${base64Encode(spritePNG(doc, spriteId, frame))}`;
}

export function spriteFrameDoc(doc: Document, frame: number): Document {
  if (frame <= 0) return doc;
  let nodes: Document["nodes"] | undefined;
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "sprite") continue;
    const f = Math.min(frame, n.frames.length - 1);
    if (f <= 0) continue;
    nodes ??= { ...doc.nodes };
    if (n.rig) {
      const pose = n.rig.poses[String(f)];
      nodes[n.id] = { ...n, rig: { ...n.rig, poses: pose ? { "0": pose } : {} } };
    }
    for (const lid of n.children) {
      const layer = doc.nodes[lid];
      if (layer?.type !== "sprite_layer") continue;
      const cel = celFor(layer, f);
      nodes[lid] = { ...layer, cels: cel ? { "0": cel } : {} };
    }
  }
  return nodes ? { ...doc, nodes } : doc;
}
