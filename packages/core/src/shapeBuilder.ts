import {
  COMBINE_TYPES,
  multiBounds,
  multiToPath,
  nodeGeometry,
  ringArea,
  styleFrom,
  type BoolMulti,
  type BoolPoly,
} from "./boolean.js";
import { newId } from "./id.js";
import { round4 } from "./num.js";
import type { Op } from "./ops.js";
import type { Point } from "./path.js";
import { isContainer, type Document, type Node as NodeT, type PathNode } from "./schema.js";

const EPS = 1e-6;
const MIN_REGION_AREA = 0.5;
const MAX_BUILDER_INPUTS = 12;

export interface ShapeBuilderRegion {
  index: number;
  d: string;
  bbox: { x: number; y: number; width: number; height: number };
  area: number;
  centroid: { x: number; y: number };
  sources: string[];
}

export interface ShapeBuilderInspectResult {
  regions: ShapeBuilderRegion[];
  total: number;
}

export interface ShapeBuilderSpec {
  ids: readonly string[];
  keep?: readonly number[];
  remove?: readonly number[];
  merge?: boolean;
  keepSources?: boolean;
  name?: string;
}

export interface ShapeBuilderPlan {
  ops: Op[];
  created: string[];
  regions: ShapeBuilderRegion[];
}

type Ring = Point[];

type InternalRegion = {
  poly: BoolPoly;
  sources: string[];
  bbox: { x: number; y: number; width: number; height: number };
  area: number;
  centroid: { x: number; y: number };
  d: string;
};

function samePt(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS;
}

function ptKey(p: Point): string {
  const x = Object.is(p.x, -0) ? 0 : p.x;
  const y = Object.is(p.y, -0) ? 0 : p.y;
  return `${x},${y}`;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function pointOnSegmentInterior(p: Point, a: Point, b: Point): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS * EPS) return null;
  const cr = Math.abs(cross(dx, dy, p.x - a.x, p.y - a.y));
  if (cr > EPS * Math.sqrt(len2)) return null;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  if (t <= EPS || t >= 1 - EPS) return null;
  return t;
}

function segCross(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const den = cross(dax, day, dbx, dby);
  if (Math.abs(den) < EPS) return null;
  const t = cross(b1.x - a1.x, b1.y - a1.y, dbx, dby) / den;
  const u = cross(b1.x - a1.x, b1.y - a1.y, dax, day) / den;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return { x: round4(a1.x + t * dax), y: round4(a1.y + t * day) };
}

function pointInRing(p: Point, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const hit = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (hit) inside = !inside;
  }
  return inside;
}

function pointInPoly(p: Point, poly: BoolPoly): boolean {
  if (!pointInRing(p, poly.outer)) return false;
  for (const h of poly.holes) if (pointInRing(p, h)) return false;
  return true;
}

function pointInMulti(p: Point, multi: BoolMulti): boolean {
  for (const poly of multi) if (pointInPoly(p, poly)) return true;
  return false;
}

function cleanRing(ring: Ring): Ring {
  const out: Ring = [];
  for (const p of ring) {
    const q = { x: round4(p.x), y: round4(p.y) };
    if (!out.length || !samePt(out[out.length - 1]!, q)) out.push(q);
  }
  if (out.length > 1 && samePt(out[0]!, out[out.length - 1]!)) out.pop();
  if (out.length < 3) return [];
  let min = 0;
  for (let i = 1; i < out.length; i++) {
    const a = out[i]!;
    const b = out[min]!;
    if (a.x < b.x || (a.x === b.x && a.y < b.y)) min = i;
  }
  if (min) out.push(...out.splice(0, min));
  return out;
}

/** Finds a point guaranteed strictly inside a polygon (handling non-convex shapes and holes). */
function interiorPoint(poly: BoolPoly): Point {
  const rings = [poly.outer, ...poly.holes];
  const ys: number[] = [];
  for (const r of rings) for (const p of r) ys.push(p.y);
  ys.sort((a, b) => a - b);
  const uniqueY: number[] = [];
  for (const y of ys) {
    if (!uniqueY.length || y - uniqueY[uniqueY.length - 1]! > 1e-4) uniqueY.push(y);
  }
  for (let i = 0; i < uniqueY.length - 1; i++) {
    const yMid = (uniqueY[i]! + uniqueY[i + 1]!) / 2;
    const xs: number[] = [];
    for (const r of rings) {
      for (let k = 0, n = r.length; k < n; k++) {
        const a = r[k]!;
        const b = r[(k + 1) % n]!;
        if ((a.y <= yMid && b.y > yMid) || (b.y <= yMid && a.y > yMid)) {
          xs.push(a.x + ((yMid - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1]! - xs[k]! > 1e-4) {
        const cand = { x: (xs[k]! + xs[k + 1]!) / 2, y: yMid };
        if (pointInPoly(cand, poly)) return cand;
      }
    }
  }
  return poly.outer[0]!;
}

function polySignedArea(poly: BoolPoly): number {
  let total = Math.abs(ringArea(poly.outer));
  for (const h of poly.holes) total -= Math.abs(ringArea(h));
  return Math.max(0, total);
}

function ringCentroid(ring: readonly Point[]): Point {
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % n]!;
    const c = p.x * q.y - q.x * p.y;
    a2 += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a2) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (const p of ring) {
      sx += p.x;
      sy += p.y;
    }
    return { x: round4(sx / Math.max(1, n)), y: round4(sy / Math.max(1, n)) };
  }
  return { x: round4(cx / (3 * a2)), y: round4(cy / (3 * a2)) };
}

function siblingsOf(doc: Document, parentId: string | null): string[] {
  if (parentId === null) return doc.rootIds;
  const p = doc.nodes[parentId];
  return isContainer(p) ? p.children : [];
}

/** Splits all segments at crossings, T-junctions, and collinear overlaps, returning unique undirected segments. */
function buildPlanarEdges(geoms: readonly { id: string; multi: BoolMulti }[]): { a: Point; b: Point }[] {
  const raw: { a: Point; b: Point }[] = [];
  const addRing = (r: Ring) => {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = { x: round4(r[i]!.x), y: round4(r[i]!.y) };
      const b = { x: round4(r[(i + 1) % n]!.x), y: round4(r[(i + 1) % n]!.y) };
      if (!samePt(a, b)) raw.push({ a, b });
    }
  };
  for (const g of geoms) {
    for (const poly of g.multi) {
      addRing(poly.outer);
      for (const h of poly.holes) addRing(h);
    }
  }

  const split: { a: Point; b: Point }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const e = raw[i]!;
    const cuts: { t: number; p: Point }[] = [];
    for (let j = 0; j < raw.length; j++) {
      if (i === j) continue;
      const o = raw[j]!;
      const p = segCross(e.a, e.b, o.a, o.b);
      if (p && !samePt(p, e.a) && !samePt(p, e.b)) {
        const t =
          Math.abs(e.b.x - e.a.x) >= Math.abs(e.b.y - e.a.y)
            ? (p.x - e.a.x) / (e.b.x - e.a.x || 1)
            : (p.y - e.a.y) / (e.b.y - e.a.y || 1);
        cuts.push({ t, p });
      } else {
        const ta = pointOnSegmentInterior(o.a, e.a, e.b);
        if (ta !== null) cuts.push({ t: ta, p: o.a });
        const tb = pointOnSegmentInterior(o.b, e.a, e.b);
        if (tb !== null) cuts.push({ t: tb, p: o.b });
      }
    }
    cuts.sort((x, y) => x.t - y.t);
    let prev = e.a;
    for (const c of cuts) {
      if (samePt(prev, c.p)) continue;
      split.push({ a: prev, b: c.p });
      prev = c.p;
    }
    if (!samePt(prev, e.b)) split.push({ a: prev, b: e.b });
  }

  const seen = new Set<string>();
  const unique: { a: Point; b: Point }[] = [];
  for (const s of split) {
    const ka = ptKey(s.a);
    const kb = ptKey(s.b);
    if (ka === kb) continue;
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s);
  }
  return unique;
}

/** Traces all minimal positive-area faces of a planar graph via sorted half-edges. */
function extractMinimalFaces(edges: readonly { a: Point; b: Point }[]): Ring[] {
  type HE = { id: number; u: Point; v: Point; uk: string; vk: string; ang: number; twin: number; used: boolean };
  const hes: HE[] = [];
  const out = new Map<string, number[]>();
  const pushOut = (k: string, id: number) => {
    const list = out.get(k);
    if (list) list.push(id);
    else out.set(k, [id]);
  };
  for (const e of edges) {
    const uk = ptKey(e.a);
    const vk = ptKey(e.b);
    const id0 = hes.length;
    const id1 = id0 + 1;
    hes.push(
      { id: id0, u: e.a, v: e.b, uk, vk, ang: Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x), twin: id1, used: false },
      { id: id1, u: e.b, v: e.a, uk: vk, vk: uk, ang: Math.atan2(e.a.y - e.b.y, e.a.x - e.b.x), twin: id0, used: false },
    );
    pushOut(uk, id0);
    pushOut(vk, id1);
  }
  for (const list of out.values()) {
    list.sort((a, b) => hes[a]!.ang - hes[b]!.ang);
  }
  const posInOut = new Map<number, number>();
  for (const list of out.values()) {
    list.forEach((id, idx) => posInOut.set(id, idx));
  }

  const faces: Ring[] = [];
  for (const start of hes) {
    if (start.used) continue;
    const ring: Ring = [];
    let cur: HE = start;
    let closed = false;
    for (let guard = 0; guard <= hes.length; guard++) {
      if (cur.used) break;
      cur.used = true;
      ring.push(cur.u);
      const list = out.get(cur.vk)!;
      const twinPos = posInOut.get(cur.twin)!;
      const nextId = list[(twinPos - 1 + list.length) % list.length]!;
      const next = hes[nextId]!;
      if (next.id === start.id) {
        closed = true;
        break;
      }
      cur = next;
    }
    if (!closed || ring.length < 3) continue;
    if (ringArea(ring) > MIN_REGION_AREA) {
      const cleaned = cleanRing(ring);
      if (cleaned.length >= 3 && ringArea(cleaned) > MIN_REGION_AREA) {
        faces.push(cleaned);
      }
    }
  }
  return faces;
}

/** Merges selected planar polygons by cancelling opposite shared directed edges and relinking boundaries. */
function mergeFaces(polys: readonly BoolPoly[]): BoolMulti {
  type DE = { a: Point; b: Point; ak: string; bk: string };
  const counts = new Map<string, number>();
  const edgeByKey = new Map<string, DE>();

  const addRing = (r: Ring) => {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % n]!;
      const ak = ptKey(a);
      const bk = ptKey(b);
      if (ak === bk) continue;
      const rev = `${bk}>${ak}`;
      const revCnt = counts.get(rev) ?? 0;
      if (revCnt > 0) {
        if (revCnt === 1) {
          counts.delete(rev);
          edgeByKey.delete(rev);
        } else {
          counts.set(rev, revCnt - 1);
        }
      } else {
        const fwd = `${ak}>${bk}`;
        counts.set(fwd, (counts.get(fwd) ?? 0) + 1);
        edgeByKey.set(fwd, { a, b, ak, bk });
      }
    }
  };

  for (const p of polys) {
    const outer = ringArea(p.outer) < 0 ? p.outer.slice().reverse() : p.outer;
    addRing(outer);
    for (const h of p.holes) {
      const hole = ringArea(h) > 0 ? h.slice().reverse() : h;
      addRing(hole);
    }
  }

  const adj = new Map<string, { to: Point; tk: string; used: boolean }[]>();
  const ptByKey = new Map<string, Point>();
  for (const [k, cnt] of counts) {
    const e = edgeByKey.get(k)!;
    ptByKey.set(e.ak, e.a);
    ptByKey.set(e.bk, e.b);
    for (let c = 0; c < cnt; c++) {
      const list = adj.get(e.ak) ?? [];
      list.push({ to: e.b, tk: e.bk, used: false });
      adj.set(e.ak, list);
    }
  }

  const loops: Ring[] = [];
  for (const [sk, list] of adj) {
    for (const link of list) {
      if (link.used) continue;
      const startPt = ptByKey.get(sk)!;
      const ring: Ring = [startPt];
      let cur = startPt;
      let next = link.to;
      let nextK = link.tk;
      link.used = true;
      for (let guard = 0; guard < 100_000; guard++) {
        if (nextK === sk && ring.length >= 3) break;
        ring.push(next);
        const options = (adj.get(nextK) ?? []).filter((l) => !l.used);
        if (!options.length) break;
        let pick = options[0]!;
        if (options.length > 1) {
          const inX = next.x - cur.x;
          const inY = next.y - cur.y;
          let bestAng = Infinity;
          for (const opt of options) {
            const outX = opt.to.x - next.x;
            const outY = opt.to.y - next.y;
            const ang = Math.atan2(cross(inX, inY, outX, outY), inX * outX + inY * outY);
            if (ang < bestAng) {
              bestAng = ang;
              pick = opt;
            }
          }
        }
        pick.used = true;
        cur = next;
        next = pick.to;
        nextK = pick.tk;
      }
      const cleaned = cleanRing(ring);
      if (cleaned.length >= 3 && Math.abs(ringArea(cleaned)) > MIN_REGION_AREA) {
        loops.push(cleaned);
      }
    }
  }

  const outers: BoolPoly[] = [];
  const holes: Ring[] = [];
  for (const r of loops) {
    if (ringArea(r) > 0) outers.push({ outer: r, holes: [] });
    else holes.push(r);
  }
  outers.sort((a, b) => Math.abs(ringArea(a.outer)) - Math.abs(ringArea(b.outer)));
  for (const h of holes) {
    for (const o of outers) {
      if (pointInRing(h[0]!, o.outer)) {
        o.holes.push(h);
        break;
      }
    }
  }
  outers.sort((a, b) => Math.abs(ringArea(b.outer)) - Math.abs(ringArea(a.outer)));
  return outers;
}

function decomposeRegions(
  doc: Document,
  ids: readonly string[],
): { parentId: string | null; unique: string[]; items: InternalRegion[] } {
  if (ids.length < 2) throw new Error("shape_builder needs at least two ids");
  if (ids.length > MAX_BUILDER_INPUTS) throw new Error(`shape_builder accepts at most ${MAX_BUILDER_INPUTS} ids`);
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new Error("shape_builder needs at least two distinct ids");
  const missing = unique.filter((id) => !doc.nodes[id]);
  if (missing.length) throw new Error(`nodes do not exist: ${missing.join(", ")}`);

  let parentId: string | null | undefined;
  let anchor = "";
  const geoms: { id: string; multi: BoolMulti }[] = [];
  for (const id of unique) {
    const n = doc.nodes[id]!;
    if (!COMBINE_TYPES.has(n.type)) {
      throw new Error(`"${n.id}" is ${n.type}; shape_builder only accepts path, rect, ellipse or shape`);
    }
    if (parentId === undefined) {
      parentId = n.parentId;
      anchor = id;
    } else if (n.parentId !== parentId) {
      throw new Error(
        `only nodes with the same parent can be combined ("${n.id}" is in ${n.parentId ?? "canvas"}, "${anchor}" in ${parentId ?? "canvas"})`,
      );
    }
    const g = nodeGeometry(doc, n);
    if (g.length > 0) geoms.push({ id, multi: g });
  }
  if (!geoms.length) return { parentId: parentId ?? null, unique, items: [] };

  const edges = buildPlanarEdges(geoms);
  const rawFaces = extractMinimalFaces(edges);

  // Assign nested inner faces as holes of their immediate enclosing face (handles concentric shapes).
  const facePolys: BoolPoly[] = rawFaces
    .map((r) => ({ outer: r, holes: [] as Ring[], area: Math.abs(ringArea(r)) }))
    .sort((a, b) => b.area - a.area)
    .map(({ outer, holes }) => ({ outer, holes }));

  for (let i = 0; i < facePolys.length; i++) {
    const p = facePolys[i]!.outer[0]!;
    let parentIdx = -1;
    for (let j = i - 1; j >= 0; j--) {
      if (pointInRing(p, facePolys[j]!.outer)) {
        parentIdx = j;
        break;
      }
    }
    if (parentIdx >= 0) {
      const holeRing = facePolys[i]!.outer.slice().reverse();
      facePolys[parentIdx]!.holes.push(holeRing);
    }
  }

  const items: InternalRegion[] = [];
  for (const poly of facePolys) {
    const a = round4(polySignedArea(poly));
    if (a < MIN_REGION_AREA) continue;
    const sample = interiorPoint(poly);
    const sources: string[] = [];
    for (const g of geoms) {
      if (pointInMulti(sample, g.multi)) sources.push(g.id);
    }
    if (sources.length === 0) continue;
    const single: BoolMulti = [poly];
    const path = multiToPath(single);
    const bbox = multiBounds(single);
    items.push({
      poly,
      sources,
      bbox,
      area: Math.round(a * 100) / 100,
      centroid: ringCentroid(poly.outer),
      d: path.d,
    });
  }

  items.sort((a, b) => {
    const dy = Math.round(a.bbox.y * 100) - Math.round(b.bbox.y * 100);
    if (dy !== 0) return dy;
    const dx = Math.round(a.bbox.x * 100) - Math.round(b.bbox.x * 100);
    if (dx !== 0) return dx;
    return b.area - a.area;
  });

  return { parentId: parentId ?? null, unique, items };
}

export function shapeBuilderInspect(doc: Document, ids: readonly string[]): ShapeBuilderInspectResult {
  const { items } = decomposeRegions(doc, ids);
  const regions: ShapeBuilderRegion[] = items.map((r, index) => ({
    index,
    d: r.d,
    bbox: r.bbox,
    area: r.area,
    centroid: r.centroid,
    sources: r.sources,
  }));
  return { regions, total: regions.length };
}

export function shapeBuilderOps(doc: Document, spec: ShapeBuilderSpec): ShapeBuilderPlan {
  if (spec.keep !== undefined && spec.remove !== undefined) {
    throw new Error("shape_builder takes either keep or remove, not both");
  }
  const { parentId, unique, items } = decomposeRegions(doc, spec.ids);
  if (!items.length) throw new Error("shape_builder found no non-empty regions");

  let selectedIndices: number[];
  if (spec.keep !== undefined) {
    const set = new Set<number>();
    for (const idx of spec.keep) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) {
        throw new Error(`region index ${idx} out of range [0, ${items.length - 1}]`);
      }
      set.add(idx);
    }
    selectedIndices = [...set].sort((a, b) => a - b);
  } else if (spec.remove !== undefined) {
    const drop = new Set<number>();
    for (const idx of spec.remove) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) {
        throw new Error(`region index ${idx} out of range [0, ${items.length - 1}]`);
      }
      drop.add(idx);
    }
    selectedIndices = items.map((_, i) => i).filter((i) => !drop.has(i));
  } else {
    selectedIndices = items.map((_, i) => i);
  }

  if (!selectedIndices.length) throw new Error("shape_builder selection produced an empty path");

  const siblings = siblingsOf(doc, parentId);
  const byZ = [...unique].sort((a, b) => siblings.indexOf(a) - siblings.indexOf(b));
  const index = Math.max(0, siblings.indexOf(byZ[0]!));
  const merge = spec.merge !== false;
  const ops: Op[] = [];
  const created: string[] = [];

  const makePathNode = (multi: BoolMulti, sourceId: string, nameSuffix?: string) => {
    const base = doc.nodes[sourceId] as Extract<NodeT, { type: "rect" | "ellipse" | "path" | "shape" }>;
    const style = styleFrom(base);
    if (spec.name !== undefined) style.name = nameSuffix ? `${spec.name} ${nameSuffix}` : spec.name;
    if (multi.some((p) => p.holes.length > 0)) {
      style.fillRule = base.type === "path" ? (base as PathNode).fillRule : "evenodd";
    }
    const path = multiToPath(multi);
    const id = newId();
    return {
      type: "path" as const,
      id,
      x: path.x,
      y: path.y,
      width: path.width,
      height: path.height,
      d: path.d,
      ...style,
    };
  };

  if (merge) {
    const merged = mergeFaces(selectedIndices.map((ri) => items[ri]!.poly));
    if (!merged.length) throw new Error("shape_builder merge produced an empty path");
    const node = makePathNode(merged, byZ[0]!);
    ops.push({ op: "create", parentId, index, node });
    created.push(node.id);
  } else {
    selectedIndices.forEach((ri, k) => {
      const item = items[ri]!;
      const node = makePathNode([item.poly], item.sources[0] ?? byZ[0]!, String(k + 1));
      ops.push({ op: "create", parentId, index: index + k, node });
      created.push(node.id);
    });
  }

  if (!spec.keepSources) {
    for (const sid of byZ) ops.push({ op: "delete", id: sid });
  }

  const regions: ShapeBuilderRegion[] = selectedIndices.map((ri) => ({
    index: ri,
    d: items[ri]!.d,
    bbox: items[ri]!.bbox,
    area: items[ri]!.area,
    centroid: items[ri]!.centroid,
    sources: items[ri]!.sources,
  }));

  return { ops, created, regions };
}
