import {
  type AnimationEasing,
  type AnimationKeyframe,
  type AnimationTrack,
  type Document,
  type FrameAnimation,
  type FrameNode,
  type Node,
} from "./schema.js";
import { findOwningRootFrame } from "./flows.js";

export const ANIMATION_EASINGS: readonly AnimationEasing[] = ["linear", "ease-out", "ease-in", "ease-in-out", "spring"];

export const ANIMATION_NUMERIC_PROPS = ["x", "y", "width", "height", "rotation", "opacity", "scale"] as const;
export type AnimationNumericProp = (typeof ANIMATION_NUMERIC_PROPS)[number];

export const VIDEO_DEFAULT_FPS = 24;
export const VIDEO_MIN_FPS = 1;
export const VIDEO_MAX_FPS = 60;
export const VIDEO_MAX_FRAMES = 300;
export const VIDEO_MAX_SIDE = 1920;

export type VideoFramePlan = {
  readonly durationMs: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly frameCount: number;
  readonly exceedsCap: boolean;
  readonly timestampsMs: readonly number[];
  readonly delayMs: number;
};

export type AnimatedNodeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  scale?: number;
};

export type SmartAnimatePair = {
  readonly name: string;
  readonly fromId: string;
  readonly toId: string;
  /** Delta from `to` position back to `from` position so `to` can animate FROM `(dx, dy)` to `(0, 0)`. */
  readonly dx: number;
  readonly dy: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly dRotation: number;
  readonly fromOpacity: number;
  readonly toOpacity: number;
};

/** Evaluates a deterministic easing curve for normalized time `t` in `[0, 1]`. */
export function evaluateEasing(easing: AnimationEasing | undefined, t: number): number {
  if (!Number.isFinite(t) || t <= 0) return 0;
  if (t >= 1) return 1;
  switch (easing ?? "ease-out") {
    case "linear":
      return t;
    case "ease-in":
      return t * t * t;
    case "ease-out": {
      const inv = 1 - t;
      return 1 - inv * inv * inv;
    }
    case "ease-in-out":
      return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
    case "spring": {
      // Normalized damped harmonic oscillator: f(0) = 0, f(1) = 1, subtle overshoot (~1.05) around t = 0.55.
      const raw = (u: number) => 1 - Math.exp(-6 * u) * Math.cos(Math.PI * 2 * u);
      const end = raw(1);
      return end === 0 ? t : raw(t) / end;
    }
  }
}

/** Returns a CSS timing-function string corresponding to an `AnimationEasing`. */
export function easingCssTiming(easing: AnimationEasing | undefined): string {
  switch (easing ?? "ease-out") {
    case "linear":
      return "linear";
    case "ease-in":
      return "cubic-bezier(0.64, 0, 0.78, 0)";
    case "ease-out":
      return "cubic-bezier(0.22, 1, 0.36, 1)";
    case "ease-in-out":
      return "cubic-bezier(0.65, 0, 0.35, 1)";
    case "spring":
      return "cubic-bezier(0.22, 1.24, 0.36, 1)";
  }
}

function clampAnimatedProp(prop: AnimationNumericProp, value: number): number {
  if (prop === "opacity") return Math.min(1, Math.max(0, value));
  if (prop === "width" || prop === "height") return Math.max(0, value);
  if (prop === "scale") return Math.max(0.01, value);
  return value;
}

/** Samples a single animation track deterministically at `timeMs`. */
export function sampleTrackAt(track: AnimationTrack, timeMs: number): AnimatedNodeProps {
  if (!track.keyframes.length) return {};
  const sorted = track.keyframes.slice().sort((a, b) => a.atMs - b.atMs);
  const out: AnimatedNodeProps = {};
  for (const prop of ANIMATION_NUMERIC_PROPS) {
    let prev: AnimationKeyframe | null = null;
    let next: AnimationKeyframe | null = null;
    let first: AnimationKeyframe | null = null;
    for (const kf of sorted) {
      if (kf[prop] === undefined) continue;
      if (!first) first = kf;
      if (kf.atMs <= timeMs) prev = kf;
      if (kf.atMs >= timeMs && !next) next = kf;
    }
    if (!first) continue;
    if (!prev) {
      out[prop] = clampAnimatedProp(prop, first[prop]!);
    } else if (!next || prev === next || next.atMs <= prev.atMs) {
      out[prop] = clampAnimatedProp(prop, prev[prop]!);
    } else {
      const span = next.atMs - prev.atMs;
      const ratio = (timeMs - prev.atMs) / span;
      const eased = evaluateEasing(next.easing ?? prev.easing, ratio);
      const val = prev[prop]! + (next[prop]! - prev[prop]!) * eased;
      out[prop] = clampAnimatedProp(prop, val);
    }
  }
  return out;
}

/** Normalizes playback time against `durationMs` and `loop`. */
export function normalizeAnimationTime(animation: FrameAnimation, timeMs: number): number {
  const dur = Math.max(1, animation.durationMs);
  if (!Number.isFinite(timeMs) || timeMs <= 0) return 0;
  if (animation.loop) {
    if (timeMs === dur) return dur;
    return timeMs % dur;
  }
  return Math.min(dur, timeMs);
}

/**
 * Samples every valid track of `frameId`'s `animation` at `timeMs` into a deterministic `Record<nodeId, AnimatedNodeProps>`.
 * Pure and side-effect free: drives both live canvas/Present playback and future deterministic video/frame export.
 */
export function sampleFrameAnimation(doc: Document, frameId: string, timeMs: number): Record<string, AnimatedNodeProps> {
  const frame = doc.nodes[frameId];
  if (!frame || frame.type !== "frame" || !frame.animation || frame.animation.tracks.length === 0) return {};
  const t = normalizeAnimationTime(frame.animation, timeMs);
  const out: Record<string, AnimatedNodeProps> = {};
  for (const track of frame.animation.tracks) {
    if (!doc.nodes[track.nodeId]) continue;
    const sampled = sampleTrackAt(track, t);
    if (Object.keys(sampled).length > 0) {
      out[track.nodeId] = out[track.nodeId] ? { ...out[track.nodeId], ...sampled } : sampled;
    }
  }
  return out;
}

/**
 * Computes deterministic frame timestamps for exporting an animated frame at `fps`.
 * Mirrors `core.PlanFrameAnimationVideo` in Go so UI previews and server video encoding stay aligned.
 */
export function planFrameAnimationVideo(
  animation: FrameAnimation,
  fps = VIDEO_DEFAULT_FPS,
  loopOverride?: boolean,
): VideoFramePlan {
  const durationMs = Math.max(100, Math.round(animation.durationMs));
  const clampedFps = Math.min(VIDEO_MAX_FPS, Math.max(VIDEO_MIN_FPS, Math.round(Number.isFinite(fps) ? fps : VIDEO_DEFAULT_FPS)));
  const loop = loopOverride ?? Boolean(animation.loop);
  const frameCount = Math.max(2, Math.round((durationMs * clampedFps) / 1000));
  const exceedsCap = frameCount > VIDEO_MAX_FRAMES;
  const count = exceedsCap ? VIDEO_MAX_FRAMES : frameCount;
  const timestampsMs: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = loop
      ? Math.round((i * durationMs) / count)
      : Math.round((i * durationMs) / (count - 1));
    timestampsMs.push(t);
  }
  const delayMs = Math.max(1, Math.round(1000 / clampedFps));
  return { durationMs, fps: clampedFps, loop, frameCount, exceedsCap, timestampsMs, delayMs };
}

/**
 * Returns a shallow-cloned `Document` with `frameId`'s animation sampled at `timeMs` applied to its nodes.
 * Pure and side-effect free: never mutates the input document.
 */
export function frameAnimationDocAt(doc: Document, frameId: string, timeMs: number): Document {
  const sampled = sampleFrameAnimation(doc, frameId, timeMs);
  const ids = Object.keys(sampled);
  if (ids.length === 0) return doc;
  const nodes: Record<string, Node> = { ...doc.nodes };
  for (const id of ids) {
    const cur = nodes[id];
    const patch = sampled[id];
    if (!cur || !patch) continue;
    const next = { ...cur } as Record<string, unknown>;
    if (patch.x !== undefined) next.x = patch.x;
    if (patch.y !== undefined) next.y = patch.y;
    if (patch.opacity !== undefined) next.opacity = patch.opacity;
    if (patch.width !== undefined && "width" in cur && typeof cur.width === "number") next.width = patch.width;
    if (patch.height !== undefined && "height" in cur && typeof cur.height === "number") next.height = patch.height;
    if (patch.rotation !== undefined && "rotation" in cur && typeof cur.rotation === "number") next.rotation = patch.rotation;
    if (patch.scale !== undefined && patch.scale !== 1 && typeof next.width === "number" && typeof next.height === "number") {
      const w0 = next.width;
      const h0 = next.height;
      const w1 = Math.max(0.01, w0 * patch.scale);
      const h1 = Math.max(0.01, h0 * patch.scale);
      if (typeof next.x === "number") next.x = next.x + (w0 - w1) / 2;
      if (typeof next.y === "number") next.y = next.y + (h0 - h1) / 2;
      next.width = w1;
      next.height = h1;
    }
    nodes[id] = next as Node;
  }
  return { ...doc, nodes };
}

/** Finds the owning root frame of `nodeId` if it exists (used by the inspector & timeline to attach animations). */
export function findAnimatedFrameForNode(doc: Document, nodeId: string): FrameNode | null {
  const node = doc.nodes[nodeId];
  if (!node) return null;
  if (node.type === "frame" && (!node.parentId || doc.nodes[node.parentId]?.type === "page")) {
    return node;
  }
  return findOwningRootFrame(doc, nodeId);
}

/** Generates a deterministic unique track id inside a frame animation. */
export function nextTrackId(tracks: readonly AnimationTrack[]): string {
  const taken = new Set(tracks.map((t) => t.id));
  for (let n = 1; n < 10_000; n++) {
    const candidate = `trk_${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `trk_${Date.now()}`;
}

/** Captures the current geometry/opacity state of `nodeId` as a keyframe at `atMs`. */
export function captureNodeKeyframe(
  doc: Document,
  nodeId: string,
  atMs: number,
  easing: AnimationEasing = "ease-out",
): AnimationKeyframe | null {
  const node = doc.nodes[nodeId];
  if (!node || node.type === "page" || node.type === "connector" || node.type === "sprite_layer") return null;
  const clampedAt = Math.min(60_000, Math.max(0, Math.round(atMs)));
  const kf: AnimationKeyframe = {
    atMs: clampedAt,
    x: Math.round(node.x * 100) / 100,
    y: Math.round(node.y * 100) / 100,
    opacity: Math.round(node.opacity * 1000) / 1000,
    scale: 1,
    easing,
  };
  if ("width" in node && typeof node.width === "number") kf.width = Math.round(node.width * 100) / 100;
  if ("height" in node && typeof node.height === "number") kf.height = Math.round(node.height * 100) / 100;
  if ("rotation" in node && typeof node.rotation === "number") kf.rotation = Math.round(node.rotation * 100) / 100;
  return kf;
}

/** Inserts or updates (within 1ms) a keyframe for `nodeId` inside `animation` (pure). */
export function upsertTrackKeyframe(
  animation: FrameAnimation,
  nodeId: string,
  keyframe: AnimationKeyframe,
): FrameAnimation {
  const existingIdx = animation.tracks.findIndex((t) => t.nodeId === nodeId);
  const nextDuration = Math.min(60_000, Math.max(animation.durationMs, Math.round(keyframe.atMs)));
  const tracks = animation.tracks.slice();
  if (existingIdx >= 0) {
    const prev = tracks[existingIdx]!;
    const kfs = prev.keyframes.filter((k) => Math.abs(k.atMs - keyframe.atMs) > 1);
    if (kfs.length >= 32) {
      kfs.pop();
    }
    kfs.push(keyframe);
    kfs.sort((a, b) => a.atMs - b.atMs);
    tracks[existingIdx] = { ...prev, keyframes: kfs };
  } else {
    if (tracks.length >= 64) return animation;
    tracks.push({
      id: nextTrackId(tracks),
      nodeId,
      keyframes: [keyframe],
    });
  }
  return { ...animation, durationMs: nextDuration, tracks };
}

/** Removes a keyframe at `atMs` from `trackId` (dropping empty tracks). */
export function removeTrackKeyframe(
  animation: FrameAnimation,
  trackId: string,
  atMs: number,
): FrameAnimation {
  const tracks: AnimationTrack[] = [];
  for (const track of animation.tracks) {
    if (track.id !== trackId) {
      tracks.push(track);
      continue;
    }
    const remaining = track.keyframes.filter((k) => Math.abs(k.atMs - atMs) > 1);
    if (remaining.length > 0) tracks.push({ ...track, keyframes: remaining });
  }
  return { ...animation, tracks };
}

type LayerSnapshot = {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
};

function collectFrameLayers(doc: Document, rootFrameId: string): LayerSnapshot[] {
  const root = doc.nodes[rootFrameId];
  if (!root || root.type !== "frame") return [];
  const out: LayerSnapshot[] = [];
  const visit = (nodeId: string, ox: number, oy: number, depth: number) => {
    if (depth > 64) return;
    const node = doc.nodes[nodeId];
    if (!node || node.type === "page" || node.type === "connector" || node.type === "sprite_layer") return;
    if (!node.visible) return;
    const lx = ox + node.x;
    const ly = oy + node.y;
    const w = "width" in node && typeof node.width === "number" ? node.width : 0;
    const h = "height" in node && typeof node.height === "number" ? node.height : 0;
    const rot = "rotation" in node && typeof node.rotation === "number" ? node.rotation : 0;
    const trimmed = node.name.trim();
    if (trimmed) {
      out.push({
        id: node.id,
        name: trimmed,
        x: lx,
        y: ly,
        width: w,
        height: h,
        rotation: rot,
        opacity: node.opacity,
      });
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const childId of node.children) visit(childId, lx, ly, depth + 1);
    }
  };
  for (const childId of root.children) visit(childId, 0, 0, 1);
  return out;
}

/**
 * Matches named layers between two screens (`fromFrameId` -> `toFrameId`) for `smart-animate` transitions.
 * Returns per-layer initial deltas so the incoming screen can animate each matched node from its previous
 * geometry/opacity cleanly to its final resting layout.
 */
export function computeSmartAnimatePairs(doc: Document, fromFrameId: string, toFrameId: string): SmartAnimatePair[] {
  if (!fromFrameId || !toFrameId || fromFrameId === toFrameId) return [];
  const fromLayers = collectFrameLayers(doc, fromFrameId);
  const toLayers = collectFrameLayers(doc, toFrameId);
  if (fromLayers.length === 0 || toLayers.length === 0) return [];

  const fromByName = new Map<string, LayerSnapshot[]>();
  for (const layer of fromLayers) {
    const key = layer.name.toLowerCase();
    const list = fromByName.get(key);
    if (list) list.push(layer);
    else fromByName.set(key, [layer]);
  }

  const pairs: SmartAnimatePair[] = [];
  for (const toLayer of toLayers) {
    const bucket = fromByName.get(toLayer.name.toLowerCase());
    if (!bucket || bucket.length === 0) continue;
    const fromLayer = bucket.shift()!;
    const dx = Math.round((fromLayer.x - toLayer.x) * 100) / 100;
    const dy = Math.round((fromLayer.y - toLayer.y) * 100) / 100;
    const scaleX = toLayer.width > 0 && fromLayer.width > 0 ? Math.round((fromLayer.width / toLayer.width) * 1000) / 1000 : 1;
    const scaleY = toLayer.height > 0 && fromLayer.height > 0 ? Math.round((fromLayer.height / toLayer.height) * 1000) / 1000 : 1;
    const dRotation = Math.round((fromLayer.rotation - toLayer.rotation) * 100) / 100;
    pairs.push({
      name: toLayer.name,
      fromId: fromLayer.id,
      toId: toLayer.id,
      dx,
      dy,
      scaleX,
      scaleY,
      dRotation,
      fromOpacity: fromLayer.opacity,
      toOpacity: toLayer.opacity,
    });
  }
  return pairs;
}
