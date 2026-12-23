import { encodeRgbaPngDataURI } from "./noise.js";

/** Side length (px) of deterministic procedural shader PNGs (mesh, halftone, warp). */
export const PROCEDURAL_TILE_SIZE = 64;

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface MeshSamplePoint {
  x: number;
  y: number;
  color: RgbaColor;
}

export type HalftoneShapeKind = "dot" | "line" | "diamond";
export type WarpStyleKind = "fluid" | "wave" | "swirl";

const MAX_CACHE = 64;
const proceduralCache = new Map<string, string>();

function cached(key: string, build: () => string): string {
  const hit = proceduralCache.get(key);
  if (hit !== undefined) return hit;
  const val = build();
  if (proceduralCache.size >= MAX_CACHE) {
    const first = proceduralCache.keys().next().value;
    if (first !== undefined) proceduralCache.delete(first);
  }
  proceduralCache.set(key, val);
  return val;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clampByte(v: number): number {
  const n = Math.floor(v + 0.5);
  return n <= 0 ? 0 : n >= 255 ? 255 : n;
}

function keyNum(n: number): string {
  return String(Math.round(n * 10_000));
}

function keyColor(c: RgbaColor): string {
  return `${clampByte(c.r)},${clampByte(c.g)},${clampByte(c.b)},${Math.round(clamp01(c.a) * 1000)}`;
}

/**
 * Generates a deterministic 64×64 RGBA PNG data URI of a smooth multi-point mesh gradient
 * using inverse-distance Shepard interpolation. Byte-identical with Go `MeshDataURI`.
 */
export function meshDataURI(
  points: readonly MeshSamplePoint[],
  smoothness = 2,
  opacity = 1,
): string {
  const op = clamp01(opacity);
  if (points.length === 0 || op <= 0) return "";
  const pwr = Math.max(0.5, Math.min(6, smoothness));
  const key = `mesh:${keyNum(pwr)}:${keyNum(op)}:${points.map((p) => `${keyNum(p.x)}_${keyNum(p.y)}_${keyColor(p.color)}`).join("|")}`;
  return cached(key, () => {
    const size = PROCEDURAL_TILE_SIZE;
    const rgba = new Uint8Array(size * size * 4);
    let idx = 0;
    for (let py = 0; py < size; py++) {
      const v = (py + 0.5) / size;
      for (let px = 0; px < size; px++) {
        const u = (px + 0.5) / size;
        let wSum = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let aSum = 0;
        for (let i = 0; i < points.length; i++) {
          const pt = points[i]!;
          const dx = u - pt.x;
          const dy = v - pt.y;
          const w = 1 / Math.pow(dx * dx + dy * dy + 0.0025, pwr);
          const a = clamp01(pt.color.a);
          wSum += w;
          rSum += w * pt.color.r * a;
          gSum += w * pt.color.g * a;
          bSum += w * pt.color.b * a;
          aSum += w * a;
        }
        const a = wSum > 0 ? aSum / wSum : 0;
        let r = 0;
        let g = 0;
        let b = 0;
        if (a > 1e-6 && aSum > 0) {
          r = rSum / aSum;
          g = gSum / aSum;
          b = bSum / aSum;
        }
        rgba[idx++] = clampByte(r);
        rgba[idx++] = clampByte(g);
        rgba[idx++] = clampByte(b);
        rgba[idx++] = clampByte(a * op * 255);
      }
    }
    return encodeRgbaPngDataURI(size, rgba);
  });
}

/** Integer lattice harmonics for a seamless periodic halftone tile at `angleDeg`. */
export function halftoneLattice(angleDeg: number): { kx: number; ky: number; scale: number } {
  const rad = (angleDeg * Math.PI) / 180;
  let kx = Math.round(Math.cos(rad) * 2);
  let ky = Math.round(Math.sin(rad) * 2);
  if (kx === 0 && ky === 0) kx = 2;
  return { kx, ky, scale: Math.hypot(kx, ky) };
}

/**
 * Generates a deterministic 64×64 seamlessly tileable RGBA PNG data URI of a halftone screen
 * (`dot`, `line`, or `diamond`). Byte-identical with Go `HalftoneDataURI`.
 */
export function halftoneDataURI(
  fg: RgbaColor,
  bg: RgbaColor | null,
  shape: HalftoneShapeKind = "dot",
  density = 0.45,
  angleDeg = 45,
  opacity = 1,
): string {
  const op = clamp01(opacity);
  if (op <= 0) return "";
  const den = Math.max(0.05, Math.min(0.95, density));
  const { kx, ky, scale } = halftoneLattice(angleDeg);
  const key = `ht:${shape}:${kx},${ky}:${keyNum(den)}:${keyNum(op)}:${keyColor(fg)}:${bg ? keyColor(bg) : "none"}`;
  return cached(key, () => {
    const size = PROCEDURAL_TILE_SIZE;
    const rgba = new Uint8Array(size * size * 4);
    const aa = scale / size;
    const fgA = clamp01(fg.a);
    const bgA = bg ? clamp01(bg.a) : 0;
    const bgR = bg ? bg.r : 0;
    const bgG = bg ? bg.g : 0;
    const bgB = bg ? bg.b : 0;
    const radDot = Math.sqrt(den / Math.PI);
    const radDia = Math.sqrt(den / 2);
    const radLine = den * 0.5;
    let idx = 0;
    for (let py = 0; py < size; py++) {
      const v = (py + 0.5) / size;
      for (let px = 0; px < size; px++) {
        const u = (px + 0.5) / size;
        const su = u * kx + v * ky;
        const sv = -u * ky + v * kx;
        const fu = su - Math.floor(su) - 0.5;
        const fv = sv - Math.floor(sv) - 0.5;
        let dist: number;
        if (shape === "diamond") dist = Math.abs(fu) + Math.abs(fv) - radDia;
        else if (shape === "line") dist = Math.abs(fv) - radLine;
        else dist = Math.hypot(fu, fv) - radDot;
        const cov = clamp01(0.5 - dist / aa);
        const srcA = fgA * cov;
        const outA = srcA + bgA * (1 - srcA);
        let r = 0;
        let g = 0;
        let b = 0;
        if (outA > 1e-6) {
          r = (fg.r * srcA + bgR * bgA * (1 - srcA)) / outA;
          g = (fg.g * srcA + bgG * bgA * (1 - srcA)) / outA;
          b = (fg.b * srcA + bgB * bgA * (1 - srcA)) / outA;
        }
        rgba[idx++] = clampByte(r);
        rgba[idx++] = clampByte(g);
        rgba[idx++] = clampByte(b);
        rgba[idx++] = clampByte(outA * op * 255);
      }
    }
    return encodeRgbaPngDataURI(size, rgba);
  });
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2D(ix, iy, seed);
  const n10 = hash2D(ix + 1, iy, seed);
  const n01 = hash2D(ix, iy + 1, seed);
  const n11 = hash2D(ix + 1, iy + 1, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbm2D(x: number, y: number, seed: number): number {
  return 0.65 * valueNoise2D(x, y, seed) + 0.35 * valueNoise2D(x * 2 + 5.2, y * 2 + 1.3, seed + 17);
}

/**
 * Generates a deterministic 64×64 RGBA PNG data URI of a procedural domain-warped shader
 * (`fluid`, `wave`, or `swirl`). Byte-identical with Go `WarpDataURI`.
 */
export function warpDataURI(
  colors: readonly RgbaColor[],
  style: WarpStyleKind = "fluid",
  amplitude = 0.45,
  frequency = 2,
  seed = 1,
  opacity = 1,
): string {
  const op = clamp01(opacity);
  if (colors.length < 2 || op <= 0) return "";
  const amp = Math.max(0, Math.min(2, amplitude));
  const freq = Math.max(0.5, Math.min(8, frequency));
  const s = Math.trunc(seed) | 0;
  const key = `warp:${style}:${keyNum(amp)}:${keyNum(freq)}:${s}:${keyNum(op)}:${colors.map(keyColor).join("|")}`;
  return cached(key, () => {
    const size = PROCEDURAL_TILE_SIZE;
    const rgba = new Uint8Array(size * size * 4);
    const nColors = colors.length;
    const swirlLobes = Math.max(1, Math.floor(freq + 0.5));
    let idx = 0;
    for (let py = 0; py < size; py++) {
      const v = (py + 0.5) / size;
      for (let px = 0; px < size; px++) {
        const u = (px + 0.5) / size;
        let t: number;
        if (style === "wave") {
          const wx = u + amp * 0.25 * Math.sin(v * Math.PI * 2 * freq + s);
          const wy = v + amp * 0.25 * Math.cos(u * Math.PI * 2 * freq + s * 1.7);
          t = 0.5 + 0.5 * Math.sin((wx + wy) * Math.PI * freq);
        } else if (style === "swirl") {
          const dx = u - 0.5;
          const dy = v - 0.5;
          const r = Math.hypot(dx, dy);
          const theta = Math.atan2(dy, dx) + amp * 4 * Math.exp(-r * 2.2) * freq + s * 0.37;
          t = 0.5 + 0.5 * Math.sin(theta * swirlLobes + r * 6);
        } else {
          const qx = fbm2D(u * freq, v * freq, s);
          const qy = fbm2D(u * freq + 3.1, v * freq + 7.4, s + 31);
          t = fbm2D(u * freq + amp * 2.2 * qx, v * freq + amp * 2.2 * qy, s + 59);
        }
        const scaled = clamp01(t) * (nColors - 1);
        const seg = Math.min(nColors - 2, Math.floor(scaled));
        const frac = scaled - seg;
        const c0 = colors[seg]!;
        const c1 = colors[seg + 1]!;
        const a0 = clamp01(c0.a);
        const a1 = clamp01(c1.a);
        const a = a0 + (a1 - a0) * frac;
        let r = 0;
        let g = 0;
        let b = 0;
        if (a > 1e-6) {
          r = (c0.r * a0 * (1 - frac) + c1.r * a1 * frac) / a;
          g = (c0.g * a0 * (1 - frac) + c1.g * a1 * frac) / a;
          b = (c0.b * a0 * (1 - frac) + c1.b * a1 * frac) / a;
        }
        rgba[idx++] = clampByte(r);
        rgba[idx++] = clampByte(g);
        rgba[idx++] = clampByte(b);
        rgba[idx++] = clampByte(a * op * 255);
      }
    }
    return encodeRgbaPngDataURI(size, rgba);
  });
}
