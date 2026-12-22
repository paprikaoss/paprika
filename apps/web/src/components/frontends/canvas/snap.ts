import { firstPage, type Document, type Node, type PathNode } from "@paprika/core";
import { coveredBox } from "./geometry";
import type { Corner, Lock } from "./transform";
import type { Box, NodeBox, Pt } from "./types";

/** Snap attraction radius in screen pixels (converted to world units via zoom). */
export const SNAP_THRESHOLD_PX = 6;

/** Hard cap on collected snap candidates so gesture start stays O(1) on huge documents. */
const MAX_CANDIDATES = 300;

/** Tolerance (in world px) for matching secondary guides/gaps once the snapped box is settled. */
const MATCH_EPS = 0.5;

export type SnapCandidate = {
  id: string;
  box: Box;
  parentId: string | null;
  /** True when the candidate is the container that owns the dragged/resized node(s). */
  isParent?: boolean;
  /** True when the candidate shares the same immediate parent as the dragged/resized node(s). */
  isSibling?: boolean;
};

export type SnapAnchor = { x: number; y: number };

export type SnapAlignGuide = {
  /** `"x"` is a vertical line at `value` spanning `start..end` along Y; `"y"` is horizontal at `value` spanning `start..end` along X. */
  axis: "x" | "y";
  value: number;
  start: number;
  end: number;
  anchors: readonly SnapAnchor[];
};

export type SnapGapGuide = {
  /** `"x"` is a horizontal gap spanning `from..to` along X across vertical band `bandStart..bandEnd`; `"y"` is vertical. */
  axis: "x" | "y";
  from: number;
  to: number;
  bandStart: number;
  bandEnd: number;
  distance: number;
};

export type SnapOverlayData = {
  guides: readonly SnapAlignGuide[];
  gaps: readonly SnapGapGuide[];
};

export type SnapMoveResult = SnapOverlayData & {
  dx: number;
  dy: number;
};

export type SnapResizeResult = SnapOverlayData & {
  box: Box;
};

export type SnapPointOptions = {
  /** Snap free coordinates to half-pixel increments (`0.5` px) for crisp odd-width strokes. */
  halfPixel?: boolean;
  /** Explicit grid step override in local units (`0` disables grid rounding). */
  gridStep?: number;
  /** Set `false` to disable all point snapping (e.g. while holding Ctrl/Meta). */
  enabled?: boolean;
};

export type SnapPointResult = SnapOverlayData & {
  point: Pt;
  snappedX: boolean;
  snappedY: boolean;
};

/** Snaps a coordinate to the nearest multiple of `step` (e.g. `1` for whole pixels, `0.5` for half-pixels). */
export function snapGrid(value: number, step: number): number {
  if (step <= 0 || !Number.isFinite(step)) return value;
  const snapped = Math.round(value / step) * step;
  return Object.is(snapped, -0) ? 0 : snapped;
}

/** True when a path's odd-width centered stroke aligns cleanly on half-pixel coordinates. */
export function preferHalfPixel(node: Pick<PathNode, "stroke"> | undefined): boolean {
  if (!node?.stroke || typeof node.stroke.width !== "number") return false;
  const w = node.stroke.width;
  if (w <= 0) return false;
  return (node.stroke.position ?? "center") === "center" && Math.round(w) % 2 === 1;
}

/** World-unit snap threshold for the current camera zoom. */
export function snapThreshold(zoom: number): number {
  return Math.max(1, Math.min(24, SNAP_THRESHOLD_PX / Math.max(zoom, 0.1)));
}

const isSnappableNode = (node: Node | undefined): node is Node =>
  !!node &&
  node.type !== "page" &&
  node.type !== "connector" &&
  node.type !== "sprite_layer" &&
  !("visible" in node && node.visible === false);

function descendantsOf(doc: Document, roots: ReadonlySet<string>): Set<string> {
  const excluded = new Set(roots);
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = doc.nodes[id];
    if (!node || !("children" in node) || !Array.isArray(node.children)) continue;
    for (const childId of node.children) {
      if (!excluded.has(childId)) {
        excluded.add(childId);
        stack.push(childId);
      }
    }
  }
  return excluded;
}

/**
 * Collects snap candidates once at gesture start: the owning container (if not the page), direct siblings,
 * and top-level elements on the active page. Excludes the dragged/resized nodes and their descendants.
 */
export function collectSnapCandidates(
  doc: Document,
  pageId: string | null,
  excludeIds: ReadonlySet<string>,
  parentId: string | null,
  measure: (id: string) => NodeBox | null,
): SnapCandidate[] {
  const page = (pageId ? doc.nodes[pageId] : null) ?? firstPage(doc);
  if (!page || page.type !== "page") return [];
  const excluded = descendantsOf(doc, excludeIds);
  const out: SnapCandidate[] = [];
  const seen = new Set<string>();

  const push = (id: string, isParent: boolean, isSibling: boolean) => {
    if (out.length >= MAX_CANDIDATES || seen.has(id) || excluded.has(id)) return;
    const node = doc.nodes[id];
    if (!isSnappableNode(node)) return;
    const measured = measure(id);
    if (!measured) return;
    const box = coveredBox(measured);
    if (box.width <= 0 && box.height <= 0) return;
    seen.add(id);
    out.push({ id, box, parentId: node.parentId ?? null, isParent, isSibling });
  };

  // 1. Container parent (when inside a frame/group rather than directly on the page).
  if (parentId && parentId !== page.id) push(parentId, true, false);

  // 2. Direct siblings inside the same parent.
  const owner = parentId ? doc.nodes[parentId] : page;
  if (owner && "children" in owner && Array.isArray(owner.children)) {
    for (const childId of owner.children) push(childId, false, true);
  }

  // 3. Top-level nodes on the same page (when dragging inside a frame, still allows snapping to peer frames/elements).
  if (parentId !== page.id) {
    for (const childId of page.children) {
      if (childId === parentId) continue;
      push(childId, false, false);
    }
  }

  return out;
}

type Axis = "x" | "y";

const axisStart = (b: Box, axis: Axis) => (axis === "x" ? b.x : b.y);
const axisSize = (b: Box, axis: Axis) => (axis === "x" ? b.width : b.height);
const axisEnd = (b: Box, axis: Axis) => axisStart(b, axis) + axisSize(b, axis);
const axisCenter = (b: Box, axis: Axis) => axisStart(b, axis) + axisSize(b, axis) / 2;
const crossOf = (axis: Axis): Axis => (axis === "x" ? "y" : "x");

function crossOverlap(a: Box, b: Box, axis: Axis): [number, number] | null {
  const c = crossOf(axis);
  const start = Math.max(axisStart(a, c), axisStart(b, c));
  const end = Math.min(axisEnd(a, c), axisEnd(b, c));
  return end > start ? [start, end] : null;
}

function crossDistance(a: Box, b: Box, axis: Axis): number {
  const c = crossOf(axis);
  const gap = Math.max(axisStart(a, c) - axisEnd(b, c), axisStart(b, c) - axisEnd(a, c));
  return Math.max(0, gap);
}

type AxisCandidateDelta = {
  delta: number;
  priority: number; // lower is better (0 = sibling/parent, 1 = page-level)
  crossDist: number;
};

function isBetter(next: AxisCandidateDelta, best: AxisCandidateDelta | null): boolean {
  if (!best) return true;
  const da = Math.abs(next.delta);
  const db = Math.abs(best.delta);
  if (Math.abs(da - db) > 0.25) return da < db;
  if (next.priority !== best.priority) return next.priority < best.priority;
  return next.crossDist < best.crossDist;
}

function findMoveAlignDelta(moving: Box, candidates: readonly SnapCandidate[], axis: Axis, threshold: number): AxisCandidateDelta | null {
  const mStart = axisStart(moving, axis);
  const mCenter = axisCenter(moving, axis);
  const mEnd = axisEnd(moving, axis);
  let best: AxisCandidateDelta | null = null;

  for (const cand of candidates) {
    const cStart = axisStart(cand.box, axis);
    const cCenter = axisCenter(cand.box, axis);
    const cEnd = axisEnd(cand.box, axis);
    const priority = cand.isParent || cand.isSibling ? 0 : 1;
    const crossDist = crossDistance(moving, cand.box, axis);

    const pairs: readonly [number, number][] = cand.isParent
      ? [
          [mStart, cStart],
          [mCenter, cCenter],
          [mEnd, cEnd],
        ]
      : [
          [mStart, cStart],
          [mStart, cEnd],
          [mEnd, cStart],
          [mEnd, cEnd],
          [mCenter, cCenter],
        ];

    for (const [from, to] of pairs) {
      const delta = to - from;
      if (Math.abs(delta) > threshold) continue;
      const entry: AxisCandidateDelta = { delta, priority, crossDist };
      if (isBetter(entry, best)) best = entry;
    }
  }
  return best;
}

function findEqualGapMoveDelta(moving: Box, candidates: readonly SnapCandidate[], axis: Axis, threshold: number): AxisCandidateDelta | null {
  const mStart = axisStart(moving, axis);
  const mSize = axisSize(moving, axis);
  const mEnd = mStart + mSize;

  // Only non-parent candidates that overlap along the perpendicular axis participate in equal spacing.
  const peers = candidates.filter((c) => !c.isParent && crossOverlap(moving, c.box, axis) !== null);
  if (peers.length < 2) return null;

  const before = peers
    .filter((c) => axisEnd(c.box, axis) <= mStart + threshold)
    .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis));
  const after = peers
    .filter((c) => axisStart(c.box, axis) >= mEnd - threshold)
    .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis));

  let best: AxisCandidateDelta | null = null;
  const consider = (targetStart: number, priority: number) => {
    const delta = targetStart - mStart;
    if (Math.abs(delta) > threshold) return;
    const entry: AxisCandidateDelta = { delta, priority, crossDist: 0 };
    if (isBetter(entry, best)) best = entry;
  };

  // Case A: centered between immediate neighbor L and immediate neighbor R (L —gap— [M] —gap— R).
  const L = before[0];
  const R = after[0];
  if (L && R) {
    const space = axisStart(R.box, axis) - axisEnd(L.box, axis) - mSize;
    if (space >= 2) {
      const targetStart = axisEnd(L.box, axis) + space / 2;
      const priority = L.isSibling && R.isSibling ? 0 : 1;
      consider(targetStart, priority);
    }
  }

  // Case B: extending a sequence to the right/bottom (A —gap— L —gap— [M]).
  if (L) {
    const lStart = axisStart(L.box, axis);
    const lEnd = axisEnd(L.box, axis);
    const prev = peers
      .filter((c) => c.id !== L.id && axisEnd(c.box, axis) <= lStart - 1 && crossOverlap(L.box, c.box, axis) !== null)
      .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis))[0];
    if (prev) {
      const gap = lStart - axisEnd(prev.box, axis);
      if (gap >= 1) consider(lEnd + gap, L.isSibling && prev.isSibling ? 0 : 1);
    }
  }

  // Case C: extending a sequence to the left/top ([M] —gap— R —gap— B).
  if (R) {
    const rStart = axisStart(R.box, axis);
    const rEnd = axisEnd(R.box, axis);
    const next = peers
      .filter((c) => c.id !== R.id && axisStart(c.box, axis) >= rEnd + 1 && crossOverlap(R.box, c.box, axis) !== null)
      .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis))[0];
    if (next) {
      const gap = axisStart(next.box, axis) - rEnd;
      if (gap >= 1) consider(rStart - gap - mSize, R.isSibling && next.isSibling ? 0 : 1);
    }
  }

  return best;
}

function collectAlignGuides(
  box: Box,
  candidates: readonly SnapCandidate[],
  axis: Axis,
  edges: readonly ("start" | "center" | "end")[],
): SnapAlignGuide[] {
  const cross = crossOf(axis);
  const bCrossStart = axisStart(box, cross);
  const bCrossEnd = axisEnd(box, cross);
  const bCrossMid = axisCenter(box, cross);

  const byValue = new Map<number, { value: number; start: number; end: number; anchors: SnapAnchor[] }>();

  const pointOf = (b: Box, kind: "start" | "center" | "end") =>
    kind === "start" ? axisStart(b, axis) : kind === "center" ? axisCenter(b, axis) : axisEnd(b, axis);

  const anchorFor = (val: number, crossPos: number): SnapAnchor =>
    axis === "x" ? { x: val, y: crossPos } : { x: crossPos, y: val };

  const addMatch = (val: number, cand: SnapCandidate, kind: "start" | "center" | "end") => {
    const key = Math.round(val * 2);
    const cCrossStart = axisStart(cand.box, cross);
    const cCrossEnd = axisEnd(cand.box, cross);
    const cCrossMid = axisCenter(cand.box, cross);
    let entry = byValue.get(key);
    if (!entry) {
      entry = {
        value: val,
        start: Math.min(bCrossStart, cCrossStart),
        end: Math.max(bCrossEnd, cCrossEnd),
        anchors: [],
      };
      if (kind === "center") entry.anchors.push(anchorFor(val, bCrossMid));
      byValue.set(key, entry);
    } else {
      entry.start = Math.min(entry.start, cCrossStart);
      entry.end = Math.max(entry.end, cCrossEnd);
    }
    if (kind === "center") {
      entry.anchors.push(anchorFor(val, cCrossMid));
    } else {
      entry.anchors.push(anchorFor(val, cCrossStart), anchorFor(val, cCrossEnd));
    }
  };

  for (const kind of edges) {
    const targetVal = pointOf(box, kind);
    for (const cand of candidates) {
      const candKinds: readonly ("start" | "center" | "end")[] = cand.isParent
        ? [kind]
        : kind === "center"
          ? ["center"]
          : ["start", "end"];
      for (const ck of candKinds) {
        const cv = pointOf(cand.box, ck);
        if (Math.abs(cv - targetVal) <= MATCH_EPS) {
          addMatch(cv, cand, kind);
        }
      }
    }
  }

  return [...byValue.values()].map((g) => ({
    axis,
    value: g.value,
    start: g.start,
    end: g.end,
    anchors: g.anchors,
  }));
}

function collectEqualGapGuides(box: Box, candidates: readonly SnapCandidate[], axis: Axis): SnapGapGuide[] {
  const mStart = axisStart(box, axis);
  const mEnd = axisEnd(box, axis);
  const peers = candidates.filter((c) => !c.isParent && crossOverlap(box, c.box, axis) !== null);
  if (peers.length < 2) return [];

  const before = peers
    .filter((c) => axisEnd(c.box, axis) <= mStart - 1 + MATCH_EPS)
    .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis));
  const after = peers
    .filter((c) => axisStart(c.box, axis) >= mEnd + 1 - MATCH_EPS)
    .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis));

  const out: SnapGapGuide[] = [];
  const makeGap = (a: Box, b: Box): SnapGapGuide | null => {
    const from = axisEnd(a, axis);
    const to = axisStart(b, axis);
    const distance = Math.round((to - from) * 100) / 100;
    if (distance < 1) return null;
    const band = crossOverlap(a, b, axis);
    if (!band) return null;
    return { axis, from, to, bandStart: band[0], bandEnd: band[1], distance };
  };

  const L = before[0];
  const R = after[0];

  // Case A: L —gap— [M] —gap— R
  if (L && R) {
    const gL = makeGap(L.box, box);
    const gR = makeGap(box, R.box);
    if (gL && gR && Math.abs(gL.distance - gR.distance) <= MATCH_EPS) {
      out.push(gL, gR);
      return out;
    }
  }

  // Case B: A —gap— L —gap— [M]
  if (L) {
    const lStart = axisStart(L.box, axis);
    const prev = peers
      .filter((c) => c.id !== L.id && axisEnd(c.box, axis) <= lStart - 1 && crossOverlap(L.box, c.box, axis) !== null)
      .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis))[0];
    if (prev) {
      const g1 = makeGap(prev.box, L.box);
      const g2 = makeGap(L.box, box);
      if (g1 && g2 && Math.abs(g1.distance - g2.distance) <= MATCH_EPS) {
        out.push(g1, g2);
        return out;
      }
    }
  }

  // Case C: [M] —gap— R —gap— B
  if (R) {
    const rEnd = axisEnd(R.box, axis);
    const next = peers
      .filter((c) => c.id !== R.id && axisStart(c.box, axis) >= rEnd + 1 && crossOverlap(R.box, c.box, axis) !== null)
      .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis))[0];
    if (next) {
      const g1 = makeGap(box, R.box);
      const g2 = makeGap(R.box, next.box);
      if (g1 && g2 && Math.abs(g1.distance - g2.distance) <= MATCH_EPS) {
        out.push(g1, g2);
        return out;
      }
    }
  }

  return out;
}

/**
 * Computes smart snapping for a move gesture given the proposed world bounding box of the selection.
 * Returns the snap delta `(dx, dy)` to add to the proposed position plus the active alignment and gap guides.
 */
export function snapMove(movingBox: Box, candidates: readonly SnapCandidate[], threshold: number): SnapMoveResult {
  if (candidates.length === 0 || threshold <= 0) return { dx: 0, dy: 0, guides: [], gaps: [] };

  const resolveAxis = (axis: Axis): { delta: number; snapped: boolean } => {
    const align = findMoveAlignDelta(movingBox, candidates, axis, threshold);
    const gap = findEqualGapMoveDelta(movingBox, candidates, axis, threshold);
    let winner: AxisCandidateDelta | null = align;
    if (gap && isBetter(gap, winner)) winner = gap;
    if (!winner) return { delta: 0, snapped: false };
    // Keep integer coordinates when rounding stays within 0.5 px of the exact target.
    const start = axisStart(movingBox, axis);
    const rounded = Math.round(start + winner.delta) - start;
    const delta = Math.abs(rounded - winner.delta) <= 0.5 ? rounded : winner.delta;
    return { delta, snapped: true };
  };

  const rx = resolveAxis("x");
  const ry = resolveAxis("y");
  const snappedBox: Box = {
    x: movingBox.x + rx.delta,
    y: movingBox.y + ry.delta,
    width: movingBox.width,
    height: movingBox.height,
  };

  const guides: SnapAlignGuide[] = [];
  const gaps: SnapGapGuide[] = [];
  if (rx.snapped) {
    guides.push(...collectAlignGuides(snappedBox, candidates, "x", ["start", "center", "end"]));
    gaps.push(...collectEqualGapGuides(snappedBox, candidates, "x"));
  }
  if (ry.snapped) {
    guides.push(...collectAlignGuides(snappedBox, candidates, "y", ["start", "center", "end"]));
    gaps.push(...collectEqualGapGuides(snappedBox, candidates, "y"));
  }

  return { dx: rx.delta, dy: ry.delta, guides, gaps };
}

function findResizeEdgeDelta(
  box: Box,
  edge: "start" | "end",
  candidates: readonly SnapCandidate[],
  axis: Axis,
  threshold: number,
): AxisCandidateDelta | null {
  const edgeVal = edge === "start" ? axisStart(box, axis) : axisEnd(box, axis);
  const fixedVal = edge === "start" ? axisEnd(box, axis) : axisStart(box, axis);
  let best: AxisCandidateDelta | null = null;

  const tryTarget = (targetVal: number, priority: number, crossDist: number) => {
    // Never collapse the box below 1 px.
    if (edge === "start" && fixedVal - targetVal < 1) return;
    if (edge === "end" && targetVal - fixedVal < 1) return;
    const delta = targetVal - edgeVal;
    if (Math.abs(delta) > threshold) return;
    const entry: AxisCandidateDelta = { delta, priority, crossDist };
    if (isBetter(entry, best)) best = entry;
  };

  for (const cand of candidates) {
    const priority = cand.isParent || cand.isSibling ? 0 : 1;
    const crossDist = crossDistance(box, cand.box, axis);
    tryTarget(axisStart(cand.box, axis), priority, crossDist);
    tryTarget(axisCenter(cand.box, axis), priority, crossDist);
    tryTarget(axisEnd(cand.box, axis), priority, crossDist);
  }

  // Equal-spacing snap on the moving edge: e.g. stretching right edge until M–R equals L–M (or R–B).
  const peers = candidates.filter((c) => !c.isParent && crossOverlap(box, c.box, axis) !== null);
  if (peers.length >= 2) {
    if (edge === "end") {
      const leftNeighbor = peers
        .filter((c) => axisEnd(c.box, axis) <= fixedVal - 1)
        .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis))[0];
      const rightNeighbor = peers
        .filter((c) => axisStart(c.box, axis) >= edgeVal - threshold)
        .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis))[0];
      if (leftNeighbor && rightNeighbor) {
        const leftGap = fixedVal - axisEnd(leftNeighbor.box, axis);
        if (leftGap >= 1) tryTarget(axisStart(rightNeighbor.box, axis) - leftGap, 0, 0);
      }
      if (rightNeighbor) {
        const next = peers
          .filter((c) => c.id !== rightNeighbor.id && axisStart(c.box, axis) >= axisEnd(rightNeighbor.box, axis) + 1 && crossOverlap(rightNeighbor.box, c.box, axis) !== null)
          .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis))[0];
        if (next) {
          const gap = axisStart(next.box, axis) - axisEnd(rightNeighbor.box, axis);
          if (gap >= 1) tryTarget(axisStart(rightNeighbor.box, axis) - gap, 0, 0);
        }
      }
    } else {
      const rightNeighbor = peers
        .filter((c) => axisStart(c.box, axis) >= fixedVal + 1)
        .sort((a, b) => axisStart(a.box, axis) - axisStart(b.box, axis))[0];
      const leftNeighbor = peers
        .filter((c) => axisEnd(c.box, axis) <= edgeVal + threshold)
        .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis))[0];
      if (leftNeighbor && rightNeighbor) {
        const rightGap = axisStart(rightNeighbor.box, axis) - fixedVal;
        if (rightGap >= 1) tryTarget(axisEnd(leftNeighbor.box, axis) + rightGap, 0, 0);
      }
      if (leftNeighbor) {
        const prev = peers
          .filter((c) => c.id !== leftNeighbor.id && axisEnd(c.box, axis) <= axisStart(leftNeighbor.box, axis) - 1 && crossOverlap(leftNeighbor.box, c.box, axis) !== null)
          .sort((a, b) => axisEnd(b.box, axis) - axisEnd(a.box, axis))[0];
        if (prev) {
          const gap = axisStart(leftNeighbor.box, axis) - axisEnd(prev.box, axis);
          if (gap >= 1) tryTarget(axisEnd(leftNeighbor.box, axis) + gap, 0, 0);
        }
      }
    }
  }

  return best;
}

/**
 * Computes smart snapping for an upright corner resize gesture.
 * Respects active aspect-ratio (`ratio`) and 1:1 (`square`) locks by snapping the closer axis and deriving the other.
 */
export function snapResize(
  proposed: Box,
  corner: Corner,
  candidates: readonly SnapCandidate[],
  threshold: number,
  lock: Lock,
  ratio0: number,
): SnapResizeResult {
  if (candidates.length === 0 || threshold <= 0) return { box: proposed, guides: [], gaps: [] };

  const west = corner === "nw" || corner === "sw";
  const north = corner === "nw" || corner === "ne";
  const xEdge: "start" | "end" = west ? "start" : "end";
  const yEdge: "start" | "end" = north ? "start" : "end";

  let left = proposed.x;
  let top = proposed.y;
  let right = proposed.x + proposed.width;
  let bottom = proposed.y + proposed.height;

  const rx = findResizeEdgeDelta(proposed, xEdge, candidates, "x", threshold);
  const ry = findResizeEdgeDelta(proposed, yEdge, candidates, "y", threshold);

  let snappedX = false;
  let snappedY = false;

  if (lock) {
    const ratio = lock === "square" ? 1 : Math.max(ratio0, 1e-6);
    const pickX = rx !== null && (ry === null || Math.abs(rx.delta) <= Math.abs(ry.delta));
    const pickY = !pickX && ry !== null;
    if (pickX && rx) {
      if (west) left = Math.round(left + rx.delta);
      else right = Math.round(right + rx.delta);
      const width = Math.max(1, right - left);
      const height = Math.max(1, Math.round(width / ratio));
      if (north) top = bottom - height;
      else bottom = top + height;
      snappedX = true;
    } else if (pickY && ry) {
      if (north) top = Math.round(top + ry.delta);
      else bottom = Math.round(bottom + ry.delta);
      const height = Math.max(1, bottom - top);
      const width = Math.max(1, Math.round(height * ratio));
      if (west) left = right - width;
      else right = left + width;
      snappedY = true;
    }
  } else {
    if (rx) {
      if (west) left = Math.round(left + rx.delta);
      else right = Math.round(right + rx.delta);
      snappedX = true;
    }
    if (ry) {
      if (north) top = Math.round(top + ry.delta);
      else bottom = Math.round(bottom + ry.delta);
      snappedY = true;
    }
  }

  const box: Box = {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };

  const guides: SnapAlignGuide[] = [];
  const gaps: SnapGapGuide[] = [];
  if (snappedX) {
    guides.push(...collectAlignGuides(box, candidates, "x", [xEdge]));
    gaps.push(...collectEqualGapGuides(box, candidates, "x"));
  }
  if (snappedY) {
    guides.push(...collectAlignGuides(box, candidates, "y", [yEdge]));
    gaps.push(...collectEqualGapGuides(box, candidates, "y"));
  }

  return { box, guides, gaps };
}

type PointAxisTarget = {
  value: number;
  delta: number;
  priority: number; // 0 = same-path anchor, 1 = sibling/parent box, 2 = page box
  crossDist: number;
};

function isBetterPointTarget(next: PointAxisTarget, best: PointAxisTarget | null): boolean {
  if (!best) return true;
  const da = Math.abs(next.delta);
  const db = Math.abs(best.delta);
  if (Math.abs(da - db) > 0.25) return da < db;
  if (next.priority !== best.priority) return next.priority < best.priority;
  return next.crossDist < best.crossDist;
}

/**
 * Computes smart snapping for a vector anchor or control handle in local coordinates.
 * Snaps against sibling anchors on the same path, sibling/parent node edges & centers,
 * and falls back to integer or half-pixel (`0.5` px) grid snapping on unsnapped axes.
 */
export function snapVectorPoint(
  pt: Pt,
  origin: Pt,
  anchors: readonly Pt[],
  candidates: readonly SnapCandidate[],
  threshold: number,
  opts: SnapPointOptions = {},
): SnapPointResult {
  if (opts.enabled === false) return { point: pt, guides: [], gaps: [], snappedX: false, snappedY: false };

  const step = opts.gridStep ?? (opts.halfPixel ? 0.5 : 1);
  const wx0 = origin.x + pt.x;
  const wy0 = origin.y + pt.y;

  const findAxis = (axis: Axis): PointAxisTarget | null => {
    if (threshold <= 0) return null;
    const cur = axis === "x" ? wx0 : wy0;
    const crossCur = axis === "x" ? wy0 : wx0;
    let best: PointAxisTarget | null = null;

    const consider = (value: number, priority: number, crossDist: number) => {
      const delta = value - cur;
      if (Math.abs(delta) > threshold) return;
      const entry: PointAxisTarget = { value, delta, priority, crossDist };
      if (isBetterPointTarget(entry, best)) best = entry;
    };

    for (const a of anchors) {
      const ax = origin.x + a.x;
      const ay = origin.y + a.y;
      const val = axis === "x" ? ax : ay;
      const crossDist = Math.abs((axis === "x" ? ay : ax) - crossCur);
      consider(val, 0, crossDist);
    }

    for (const cand of candidates) {
      const priority = cand.isParent || cand.isSibling ? 1 : 2;
      const cross = crossOf(axis);
      const cStart = axisStart(cand.box, cross);
      const cEnd = axisEnd(cand.box, cross);
      const crossDist = crossCur < cStart ? cStart - crossCur : crossCur > cEnd ? crossCur - cEnd : 0;
      consider(axisStart(cand.box, axis), priority, crossDist);
      consider(axisCenter(cand.box, axis), priority, crossDist);
      consider(axisEnd(cand.box, axis), priority, crossDist);
    }

    return best;
  };

  const bestX = findAxis("x");
  const bestY = findAxis("y");

  const wx = bestX ? bestX.value : origin.x + snapGrid(pt.x, step);
  const wy = bestY ? bestY.value : origin.y + snapGrid(pt.y, step);

  const guides: SnapAlignGuide[] = [];
  const collectPointGuide = (axis: Axis, val: number) => {
    const cross = crossOf(axis);
    const pointCross = axis === "x" ? wy : wx;
    let start = pointCross;
    let end = pointCross;
    const guideAnchors: SnapAnchor[] = [{ x: wx, y: wy }];
    let matched = false;

    for (const a of anchors) {
      const ax = origin.x + a.x;
      const ay = origin.y + a.y;
      const av = axis === "x" ? ax : ay;
      if (Math.abs(av - val) <= MATCH_EPS) {
        const ac = axis === "x" ? ay : ax;
        start = Math.min(start, ac);
        end = Math.max(end, ac);
        guideAnchors.push({ x: ax, y: ay });
        matched = true;
      }
    }

    for (const cand of candidates) {
      const vals = [axisStart(cand.box, axis), axisCenter(cand.box, axis), axisEnd(cand.box, axis)];
      if (vals.some((cv) => Math.abs(cv - val) <= MATCH_EPS)) {
        const cStart = axisStart(cand.box, cross);
        const cEnd = axisEnd(cand.box, cross);
        start = Math.min(start, cStart);
        end = Math.max(end, cEnd);
        guideAnchors.push(
          axis === "x" ? { x: val, y: cStart } : { x: cStart, y: val },
          axis === "x" ? { x: val, y: cEnd } : { x: cEnd, y: val },
        );
        matched = true;
      }
    }

    if (matched) guides.push({ axis, value: val, start, end, anchors: guideAnchors });
  };

  if (bestX) collectPointGuide("x", wx);
  if (bestY) collectPointGuide("y", wy);

  return {
    point: { x: wx - origin.x, y: wy - origin.y },
    guides,
    gaps: [],
    snappedX: bestX !== null,
    snappedY: bestY !== null,
  };
}
