import { parsePath, serializePath, type Point, type Segment } from "./path.js";

export const DEFAULT_ROUGHNESS = 1;
export const MIN_ROUGHNESS = 0.2;
export const MAX_ROUGHNESS = 3;

/** Deterministic 32-bit FNV-1a hash used to seed hand-drawn jitter from a node id. */
export function sketchSeed(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h;
}

function clampRoughness(roughness: number | undefined): number {
  if (typeof roughness !== "number" || !Number.isFinite(roughness)) return DEFAULT_ROUGHNESS;
  return Math.max(MIN_ROUGHNESS, Math.min(MAX_ROUGHNESS, roughness));
}

/**
 * Transforms an SVG path `d` into a deterministic hand-drawn variant using seeded organic cubic
 * curves and subtle endpoint/arc wobble. Produces byte-identical output to Go's `SketchPath`.
 */
export function sketchPath(d: string, seed: number, roughness?: number): string {
  if (!d) return d;
  let segs: Segment[];
  try {
    segs = parsePath(d);
  } catch {
    return d;
  }
  const r = clampRoughness(roughness);
  let state = seed >>> 0;
  if (state === 0) state = 1;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rand = (mag: number): number => (next() * 2 - 1) * mag;

  const out: Segment[] = [];
  let cur: Point = { x: 0, y: 0 };
  let start: Point = { x: 0, y: 0 };
  let startJitter: Point = { x: 0, y: 0 };

  const sketchLine = (from: Point, to: Point) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 0.5) {
      out.push({ cmd: "L", to });
      return;
    }
    const nx = -dy / len;
    const ny = dx / len;
    const amp = Math.min(len * 0.08, 2.4 * r);
    const ep = Math.min(len * 0.025, 0.7 * r);
    const bow = rand(amp);
    const t1 = 0.33 + rand(0.06);
    const t2 = 0.67 + rand(0.06);
    const b1 = bow + rand(amp * 0.55);
    const b2 = bow + rand(amp * 0.55);
    out.push({
      cmd: "C",
      c1: { x: from.x + dx * t1 + nx * b1, y: from.y + dy * t1 + ny * b1 },
      c2: { x: from.x + dx * t2 + nx * b2, y: from.y + dy * t2 + ny * b2 },
      to: { x: to.x + rand(ep), y: to.y + rand(ep) },
    });
  };

  for (const seg of segs) {
    switch (seg.cmd) {
      case "M": {
        const off = 0.6 * r;
        const j = { x: seg.to.x + rand(off), y: seg.to.y + rand(off) };
        out.push({ cmd: "M", to: j });
        cur = seg.to;
        start = seg.to;
        startJitter = j;
        break;
      }
      case "L": {
        sketchLine(cur, seg.to);
        cur = seg.to;
        break;
      }
      case "C": {
        const dx = seg.to.x - cur.x;
        const dy = seg.to.y - cur.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        const wob = Math.min(Math.max(len * 0.04, 0.5), 2.0 * r);
        const ep = Math.min(len * 0.02, 0.6 * r);
        out.push({
          cmd: "C",
          c1: { x: seg.c1.x + rand(wob), y: seg.c1.y + rand(wob) },
          c2: { x: seg.c2.x + rand(wob), y: seg.c2.y + rand(wob) },
          to: { x: seg.to.x + rand(ep), y: seg.to.y + rand(ep) },
        });
        cur = seg.to;
        break;
      }
      case "Q": {
        const dx = seg.to.x - cur.x;
        const dy = seg.to.y - cur.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        const wob = Math.min(Math.max(len * 0.04, 0.5), 2.0 * r);
        const ep = Math.min(len * 0.02, 0.6 * r);
        out.push({
          cmd: "Q",
          c: { x: seg.c.x + rand(wob), y: seg.c.y + rand(wob) },
          to: { x: seg.to.x + rand(ep), y: seg.to.y + rand(ep) },
        });
        cur = seg.to;
        break;
      }
      case "A": {
        const dx = seg.to.x - cur.x;
        const dy = seg.to.y - cur.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        const sx = Math.max(0.85, 1 + rand(0.03 * r));
        const sy = Math.max(0.85, 1 + rand(0.03 * r));
        const rot = seg.rotation + rand(2.0 * r);
        const ep = Math.min(Math.max(len, seg.rx, seg.ry) * 0.02, 0.7 * r);
        out.push({
          cmd: "A",
          rx: Math.max(0.1, seg.rx * sx),
          ry: Math.max(0.1, seg.ry * sy),
          rotation: rot,
          largeArc: seg.largeArc,
          sweep: seg.sweep,
          to: { x: seg.to.x + rand(ep), y: seg.to.y + rand(ep) },
        });
        cur = seg.to;
        break;
      }
      case "Z": {
        const dx = start.x - cur.x;
        const dy = start.y - cur.y;
        if (Math.sqrt(dx * dx + dy * dy) >= 0.5) {
          sketchLine(cur, startJitter);
        }
        out.push({ cmd: "Z" });
        cur = start;
        break;
      }
    }
  }
  return serializePath(out);
}
