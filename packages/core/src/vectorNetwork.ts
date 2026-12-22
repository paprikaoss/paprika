import { round4 } from "./num.js";
import { serializePath, type Point, type Segment } from "./path.js";

export interface VectorVertex {
  x: number;
  y: number;
  cornerRadius?: number;
}

export interface VectorTangent {
  x: number;
  y: number;
}

export interface VectorSegment {
  start: number;
  end: number;
  tangentStart?: VectorTangent;
  tangentEnd?: VectorTangent;
}

export interface VectorRegion {
  loops: number[][];
  fillRule?: "nonzero" | "evenodd";
}

export interface VectorNetwork {
  vertices: VectorVertex[];
  segments: VectorSegment[];
  regions?: VectorRegion[];
}

export function vectorNetworkError(net: VectorNetwork): string | null {
  const vc = net.vertices.length;
  const sc = net.segments.length;
  if (vc < 2) return "vector network needs at least 2 vertices";
  if (sc < 1) return "vector network needs at least 1 segment";
  for (let i = 0; i < sc; i++) {
    const s = net.segments[i]!;
    if (!Number.isInteger(s.start) || s.start < 0 || s.start >= vc) {
      return `segment ${i} start (${s.start}) out of range [0, ${vc - 1}]`;
    }
    if (!Number.isInteger(s.end) || s.end < 0 || s.end >= vc) {
      return `segment ${i} end (${s.end}) out of range [0, ${vc - 1}]`;
    }
    if (s.start === s.end) {
      return `segment ${i} start and end cannot be the same vertex (${s.start})`;
    }
  }
  if (net.regions) {
    for (let ri = 0; ri < net.regions.length; ri++) {
      const r = net.regions[ri]!;
      for (let li = 0; li < r.loops.length; li++) {
        const loop = r.loops[li]!;
        if (loop.length < 2) return `region ${ri} loop ${li} needs at least 2 segments`;
        for (const si of loop) {
          if (!Number.isInteger(si) || si < 0 || si >= sc) {
            return `region ${ri} loop ${li} references segment ${si} out of range [0, ${sc - 1}]`;
          }
        }
      }
    }
  }
  return null;
}

function hasTangent(t: VectorTangent | undefined): boolean {
  return !!t && (t.x !== 0 || t.y !== 0);
}

function emitDirectedSegment(
  net: VectorNetwork,
  segIdx: number,
  fromVertex: number,
  out: Segment[],
): number {
  const seg = net.segments[segIdx]!;
  const forward = seg.start === fromVertex;
  const toVertex = forward ? seg.end : seg.start;
  const a = net.vertices[fromVertex]!;
  const b = net.vertices[toVertex]!;
  const ts = forward ? seg.tangentStart : seg.tangentEnd;
  const te = forward ? seg.tangentEnd : seg.tangentStart;
  if (hasTangent(ts) || hasTangent(te)) {
    const c1: Point = { x: a.x + (ts?.x ?? 0), y: a.y + (ts?.y ?? 0) };
    const c2: Point = { x: b.x + (te?.x ?? 0), y: b.y + (te?.y ?? 0) };
    out.push({ cmd: "C", c1, c2, to: { x: b.x, y: b.y } });
  } else {
    out.push({ cmd: "L", to: { x: b.x, y: b.y } });
  }
  return toVertex;
}

function loopStartVertex(net: VectorNetwork, loop: readonly number[]): number {
  const s0 = net.segments[loop[0]!]!;
  if (loop.length < 2) return s0.start;
  const s1 = net.segments[loop[1]!]!;
  if (s0.end === s1.start || s0.end === s1.end) return s0.start;
  if (s0.start === s1.start || s0.start === s1.end) return s0.end;
  return s0.start;
}

/**
 * Compiles a planar VectorNetwork (supporting vertices of arbitrary degree, T-junctions,
 * shared edges, and closed regions) deterministically into a canonical SVG path `d`.
 * Produces byte-identical output to Go's `CompileVectorNetwork`.
 */
export function compileVectorNetwork(net: VectorNetwork): string {
  const err = vectorNetworkError(net);
  if (err) throw new Error(err);

  const out: Segment[] = [];
  const used = new Array<boolean>(net.segments.length).fill(false);

  if (net.regions) {
    for (const region of net.regions) {
      for (const loop of region.loops) {
        if (loop.length < 2) continue;
        const startV = loopStartVertex(net, loop);
        const p0 = net.vertices[startV]!;
        out.push({ cmd: "M", to: { x: p0.x, y: p0.y } });
        let cur = startV;
        for (const si of loop) {
          const seg = net.segments[si]!;
          if (seg.start !== cur && seg.end !== cur) {
            const np = net.vertices[seg.start]!;
            out.push({ cmd: "M", to: { x: np.x, y: np.y } });
            cur = seg.start;
          }
          cur = emitDirectedSegment(net, si, cur, out);
          used[si] = true;
        }
        if (cur === startV) out.push({ cmd: "Z" });
      }
    }
  }

  // Emit remaining open or branching segments in deterministic chains.
  for (let i = 0; i < net.segments.length; i++) {
    if (used[i]) continue;
    const first = net.segments[i]!;
    const startV = first.start;
    const p0 = net.vertices[startV]!;
    out.push({ cmd: "M", to: { x: p0.x, y: p0.y } });
    let cur = emitDirectedSegment(net, i, startV, out);
    used[i] = true;

    while (cur !== startV) {
      let nextIdx = -1;
      for (let j = 0; j < net.segments.length; j++) {
        if (used[j]) continue;
        const cand = net.segments[j]!;
        if (cand.start === cur || cand.end === cur) {
          nextIdx = j;
          break;
        }
      }
      if (nextIdx < 0) break;
      cur = emitDirectedSegment(net, nextIdx, cur, out);
      used[nextIdx] = true;
    }
    if (cur === startV) out.push({ cmd: "Z" });
  }

  return serializePath(out);
}

export function translateVectorNetwork(net: VectorNetwork, dx: number, dy: number): VectorNetwork {
  if (dx === 0 && dy === 0) return net;
  return {
    vertices: net.vertices.map((v) => ({
      ...v,
      x: round4(v.x + dx),
      y: round4(v.y + dy),
    })),
    segments: net.segments.map((s) => ({ ...s })),
    ...(net.regions ? { regions: net.regions.map((r) => ({ ...r, loops: r.loops.map((l) => l.slice()) })) } : {}),
  };
}

export function mirrorVectorNetwork(
  net: VectorNetwork,
  axis: "horizontal" | "vertical",
  width: number,
  height: number,
): VectorNetwork {
  const flipH = axis === "horizontal";
  const vertices = net.vertices.map((v) => ({
    ...v,
    x: flipH ? round4(width - v.x) : v.x,
    y: flipH ? v.y : round4(height - v.y),
  }));
  const flipTan = (t: VectorTangent | undefined): VectorTangent | undefined => {
    if (!t) return undefined;
    return flipH ? { x: round4(-t.x), y: t.y } : { x: t.x, y: round4(-t.y) };
  };
  const segments = net.segments.map((s) => ({
    start: s.start,
    end: s.end,
    ...(s.tangentStart ? { tangentStart: flipTan(s.tangentStart) } : {}),
    ...(s.tangentEnd ? { tangentEnd: flipTan(s.tangentEnd) } : {}),
  }));
  return {
    vertices,
    segments,
    ...(net.regions ? { regions: net.regions.map((r) => ({ ...r, loops: r.loops.map((l) => l.slice()) })) } : {}),
  };
}
