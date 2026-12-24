import { variantHidden } from "./component.js";
import { resolveResponsiveDoc } from "./responsive.js";
import { parseColor } from "./lint.js";
import { contourPathOf, isOval, pageRoots, resolveAsset, type Document, type Node, type SceneNode, type ShadowSpec } from "./schema.js";
import { textGlyphRun } from "./layout.js";
import { textFace } from "./textMetrics.js";
import { has3DSpace, has3DTransform, hasExplicitFills, modeOf, nodeBlendMode, nodeGradient, outlineBleed, resolvedFontFamily, nodeShadows, resolveCorners, resolveLength, resolveValue, strokePositionOf, strokeStyleOf, uniformCorner, visibleFills } from "./style.js";

export const DISPLAY_STRIDE = 33;
const STROKE_POSITION = { inside: 0, center: 1, outside: 2 } as const;
const KIND = { rect: 0, ellipse: 1, pushClip: 2, popClip: 3, path: 4, text: 5, shadow: 6, innerShadow: 7, image: 8, pushFilter: 9, backdrop: 10 } as const;
const FIT = { cover: 0, contain: 1, fill: 2 } as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DisplayList {
  data: Float32Array;
  paths: string;
  texts: string;
  gradients: string;
  images: string[];
  count: number;
  painted: Set<string>;
  domPainted: Set<string>;
}

type RGBA4 = [number, number, number, number];

type FilterObj = { blur?: number | string; saturate?: number; grayscale?: number; brightness?: number; sepia?: number; invert?: number; hueRotate?: number; texture?: number; glass?: number; distortion?: number };

function shaderEffects(f: FilterObj | undefined): boolean {
  return !!f && ((f.texture ?? 0) > 0 || (f.glass ?? 0) > 0 || (f.distortion ?? 0) > 0);
}

function hasEffects(f: FilterObj | undefined): boolean {
  return !!f && (f.blur !== undefined || f.saturate !== undefined || f.grayscale !== undefined || f.brightness !== undefined || f.sepia !== undefined || f.invert !== undefined || f.hueRotate !== undefined || shaderEffects(f));
}

function colorEffects(f: FilterObj | undefined): boolean {
  return !!f && (f.saturate !== undefined || f.grayscale !== undefined || f.brightness !== undefined || f.sepia !== undefined || f.invert !== undefined || f.hueRotate !== undefined);
}

function colorFilterTuple(f: FilterObj | undefined): [number, number, number, number, number, number] | null {
  if (!colorEffects(f) || !f) return null;
  return [f.saturate ?? 1, f.grayscale ?? 0, f.brightness ?? 1, f.sepia ?? 0, f.invert ?? 0, f.hueRotate ?? 0];
}

function layerBlur(doc: Document, n: Node): number {
  if (!("filter" in n) || n.filter?.blur === undefined) return 0;
  return Math.max(0, resolveLength(doc, n.filter.blur, modeOf(doc, n)) ?? 0);
}

function backdropBlur(doc: Document, n: Node): number {
  if (!("backdropFilter" in n) || n.backdropFilter?.blur === undefined) return 0;
  return Math.max(0, resolveLength(doc, n.backdropFilter.blur, modeOf(doc, n)) ?? 0);
}

export function solidColor(doc: Document, value: string | undefined, mode?: string): RGBA4 | null {
  if (value === undefined) return [0, 0, 0, 0];
  const css = String(resolveValue(doc, value, mode)).trim().toLowerCase();
  if (css === "transparent" || css === "none") return [0, 0, 0, 0];
  const c = parseColor(css);
  return c ? [c.r / 255, c.g / 255, c.b / 255, c.a] : null;
}

type Shape = Exclude<SceneNode, { type: "group" | "text" | "shape" | "connector" | "embed" }>;
const SHAPES = new Set<Node["type"]>(["frame", "rect", "ellipse", "path", "image", "sprite"]);
const RASTER_SRC = /^data:image\/(png|jpeg|webp|avif)[;,]/i;
const isShape = (n: Node): n is Shape => SHAPES.has(n.type);
const imageLike = (t: Node["type"]) => t === "image" || t === "sprite";
type ImageLike = Extract<Node, { type: "image" | "sprite" }>;

export const spriteImageSrc = (id: string, frame: number) => `sprite:${id}@${frame}`;

function unevenCorners(doc: Document, n: Node): boolean {
  if ((n.type !== "frame" && n.type !== "rect" && !imageLike(n.type)) || !("radius" in n) || !Array.isArray(n.radius)) return false;
  return uniformCorner(resolveCorners(doc, n.radius, modeOf(doc, n))) === undefined;
}

function underAncestor(doc: Document, n: Node, test: (p: Node) => boolean): boolean {
  const seen = new Set<string>();
  let id = n.parentId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const p = doc.nodes[id];
    if (!p) return false;
    if (test(p)) return true;
    id = p.parentId;
  }
  return false;
}

const ovalFrame = (n: Node) => n.type === "frame" && isOval(n);
const underOvalFrame = (doc: Document, n: Node) => underAncestor(doc, n, (p) => p.type === "frame" && p.clip && ovalFrame(p));
const pathFrame = (n: Node) => !!contourPathOf(n);
const underPathFrame = (doc: Document, n: Node) => underAncestor(doc, n, (p) => p.type === "frame" && p.clip && pathFrame(p));
const underRotated = (doc: Document, n: Node) => underAncestor(doc, n, (p) => rotationOf(p) !== 0);

export interface WasmRule {
  id: string;
  reason: string;
  blocks: (doc: Document, n: Node) => boolean;
}

const strokeWidthOf = (doc: Document, n: Node): number => ("stroke" in n && n.stroke ? (resolveLength(doc, n.stroke.width, modeOf(doc, n)) ?? 0) : 0);

function hasWorkspaceFont(doc: Document, fontFamily: string): boolean {
  const fonts = doc.fonts;
  if (!fonts) return false;
  const primary = fontFamily.split(",")[0]?.trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (!primary) return false;
  for (const key of Object.keys(fonts)) {
    const f = fonts[key];
    if (f && typeof f.family === "string" && f.family.trim().toLowerCase() === primary) return true;
  }
  return false;
}

export const WASM_FALLBACK_RULES: readonly WasmRule[] = [
  { id: "non-shape", reason: "only frame, rect, ellipse, path, image, sprite and text are drawn by the WASM layer; group, connector and shape stay on the DOM", blocks: (_doc, n) => !isShape(n) && n.type !== "text" },
  {
    id: "image-source",
    reason: "the WASM layer draws PNG, JPEG, WebP and AVIF images embedded as data URLs; remote URLs, GIF (it may animate) and SVG stay on the DOM",
    blocks: (doc, n) => n.type === "image" && !RASTER_SRC.test(resolveAsset(doc, n.src)),
  },
  {
    id: "text-font",
    reason: "the WASM layer has the embedded Inter weights only; other font families are drawn by the browser",
    blocks: (doc, n) => {
      if (n.type !== "text") return false;
      const family = resolvedFontFamily(doc, n.fontFamily, modeOf(doc, n));
      return hasWorkspaceFont(doc, family) || textFace(family, 400).kind !== "inter";
    },
  },
  { id: "text-runs", reason: "rich text runs (per-range size, weight, color, style) are drawn by the browser", blocks: (_doc, n) => n.type === "text" && !!n.runs?.length },
  {
    id: "text-opentype",
    reason: "italic fontStyle, auto lineHeight, variable fontAxes, and OpenType fontFeatures are drawn by the browser",
    blocks: (_doc, n) =>
      n.type === "text" &&
      (n.fontStyle === "italic" ||
        n.lineHeight === "auto" ||
        (!!n.fontAxes && Object.keys(n.fontAxes).length > 0) ||
        (!!n.fontFeatures && Object.keys(n.fontFeatures).length > 0)),
  },
  { id: "text-link", reason: "a link is underlined by the browser", blocks: (_doc, n) => n.type === "text" && !!n.href },
  { id: "text-color", reason: "text color is not a color the core can resolve to sRGB", blocks: (doc, n) => n.type === "text" && !solidColor(doc, n.color, modeOf(doc, n)) },
  { id: "uneven-corner-shadow", reason: "a shadow under per-corner radii: the Rust renderer blurs a box with one radius", blocks: (doc, n) => unevenCorners(doc, n) && "shadow" in n && nodeShadows(doc, n).length > 0 },
  { id: "oval-frame", reason: "a frame with an ellipse contour paints and clips an oval; the Rust renderer draws frames as rounded rectangles", blocks: (_doc, n) => ovalFrame(n) },
  { id: "under-oval-frame", reason: "an ancestor frame has an ellipse contour and clips its content with an oval mask the WASM layer cannot draw", blocks: underOvalFrame },
  { id: "path-contour-frame", reason: "a frame with a path contour paints and clips that path; the Rust renderer draws frames as rounded rectangles", blocks: (_doc, n) => pathFrame(n) },
  { id: "under-path-contour-frame", reason: "an ancestor frame has a path contour and clips its content with a mask the WASM layer cannot draw", blocks: underPathFrame },
  { id: "under-rotated-ancestor", reason: "an ancestor is rotated: the display list rotates a box about its own centre only, so a descendant would be drawn unrotated", blocks: underRotated },
  {
    id: "transform-3d",
    reason: "3D transforms (rotateX, rotateY, translateZ, perspective, preserve-3d, hidden backface) and their descendants are drawn by the browser DOM",
    blocks: (doc, n) =>
      has3DTransform(n) ||
      has3DSpace(n) ||
      ("backfaceVisible" in n && n.backfaceVisible === false) ||
      underAncestor(doc, n, (p) => has3DTransform(p) || has3DSpace(p)),
  },
  {
    id: "gradient",
    reason: "the Rust renderer fills frames, rectangles and ellipses with gradients of colors the core resolves to sRGB; other nodes and other colors stay on the DOM",
    blocks: (doc, n) => {
      const g = nodeGradient(n);
      if (!g) return false;
      if (n.type !== "frame" && n.type !== "rect" && n.type !== "ellipse" && !imageLike(n.type)) return true;
      return g.stops.some((s) => !solidColor(doc, s.color, modeOf(doc, n)));
    },
  },
  { id: "non-solid-fill", reason: "fill is not a color the core can resolve to sRGB (a named color outside the basic set, or a CSS function it does not parse)", blocks: (doc, n) => "fill" in n && !solidColor(doc, n.fill, modeOf(doc, n)) },
  { id: "non-solid-stroke-color", reason: "stroke color is not a color the core can resolve to sRGB", blocks: (doc, n) => "stroke" in n && !!n.stroke && !solidColor(doc, n.stroke.color, modeOf(doc, n)) },
  { id: "outline", reason: "an outline on a path follows its box in CSS; the Rust renderer draws outlines on frames, rectangles, ellipses and text", blocks: (_doc, n) => n.type === "path" && !!n.outline },
  { id: "non-solid-outline-color", reason: "outline color is not a color the core can resolve to sRGB", blocks: (doc, n) => "outline" in n && !!n.outline && !solidColor(doc, n.outline.color, modeOf(doc, n)) },
  { id: "backdrop-filter", reason: "backdrop filter functions other than blur (saturate, grayscale, brightness, sepia, invert, hue-rotate), or a backdrop filter on a path or an ellipse", blocks: (_doc, n) => "backdropFilter" in n && (colorEffects(n.backdropFilter) || ((n.type === "path" || n.type === "ellipse") && hasEffects(n.backdropFilter))) },
  { id: "inner-shadow", reason: "the Rust renderer draws inset shadows in frames, rectangles and images only", blocks: (doc, n) => n.type !== "frame" && n.type !== "rect" && !imageLike(n.type) && "shadow" in n && nodeShadows(doc, n).some((s) => s.inner) },
  { id: "path-shadow", reason: "a path shadow follows the glyph outline in CSS, not the box", blocks: (doc, n) => n.type === "path" && "shadow" in n && nodeShadows(doc, n).length > 0 },
  { id: "non-solid-shadow-color", reason: "shadow color is not a color the core can resolve to sRGB", blocks: (doc, n) => "shadow" in n && nodeShadows(doc, n).some((s) => !solidColor(doc, s.color, modeOf(doc, n))) },
  {
    id: "blend-mode",
    reason: "a node with a non-normal blendMode composites against elements behind it on the DOM",
    blocks: (_doc, n) => !!nodeBlendMode(n),
  },
  {
    id: "multi-fill",
    reason: "multiple layered fills (fills[]) are painted by the DOM with CSS background-image and background-blend-mode",
    blocks: (_doc, n) => hasExplicitFills(n),
  },
  {
    id: "stroke-position",
    reason: "WASM strokes a path on its centre line only; an inside or outside path stroke is clipped by SVG",
    blocks: (doc, n) => n.type === "path" && !!n.stroke && strokeWidthOf(doc, n) > 0 && strokePositionOf(n) !== "center",
  },
  {
    id: "hand-drawn",
    reason: "a hand-drawn path is sketched into organic cubic curves on the DOM",
    blocks: (_doc, n) => n.type === "path" && n.handDrawn === true,
  },
  {
    id: "shader-filter",
    reason: "SVG surface filters (texture, glass, distortion) are drawn by the browser DOM",
    blocks: (_doc, n) =>
      ("filter" in n && shaderEffects(n.filter)) || ("backdropFilter" in n && shaderEffects(n.backdropFilter)),
  },
];

export function wasmFallbackRule(doc: Document, n: Node): WasmRule | null {
  return WASM_FALLBACK_RULES.find((r) => r.blocks(doc, n)) ?? null;
}

export function wasmPaintable(doc: Document, n: Node): boolean {
  return wasmFallbackRule(doc, n) === null;
}

interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Pivot {
  cx: number;
  cy: number;
  rad: number;
}

const BLUR_PAD = 2;

function rotationOf(n: Node): number {
  return "rotation" in n ? n.rotation : 0;
}

function spin(x: number, y: number, cx: number, cy: number, rad: number): [number, number] {
  if (!rad) return [x, y];
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
}

function aabbOf(pts: ReadonlyArray<readonly [number, number]>): AABB {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function placed(rect: AABB, ox: number, oy: number, rotation: number, pivots: readonly Pivot[]): AABB {
  let pts: Array<[number, number]> = [
    [rect.minX, rect.minY],
    [rect.maxX, rect.minY],
    [rect.maxX, rect.maxY],
    [rect.minX, rect.maxY],
  ];
  pts = pts.map(([x, y]) => spin(x, y, ox, oy, (rotation * Math.PI) / 180));
  for (const p of pivots) pts = pts.map(([x, y]) => spin(x, y, p.cx, p.cy, p.rad));
  return aabbOf(pts);
}

function clipTo(a: AABB, clips: readonly AABB[]): AABB | null {
  let r = a;
  for (const c of clips) {
    const minX = Math.max(r.minX, c.minX);
    const minY = Math.max(r.minY, c.minY);
    const maxX = Math.min(r.maxX, c.maxX);
    const maxY = Math.min(r.maxY, c.maxY);
    if (minX >= maxX || minY >= maxY) return null;
    r = { minX, minY, maxX, maxY };
  }
  return r;
}

function overlaps(a: AABB, b: AABB): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

export function pathScale(n: Node, b: { w: number; h: number }): number {
  if (n.type !== "path" || !n.viewBox) return 1;
  const [, , vw, vh] = n.viewBox;
  if (!(vw > 0 && vh > 0)) return 1;
  return n.preserveAspectRatio === "none" ? Math.max(b.w / vw, b.h / vh) : Math.min(b.w / vw, b.h / vh);
}

function strokeOutset(doc: Document, n: Node, b: Box): number {
  if (!("stroke" in n) || !n.stroke) return 0;
  const w = (resolveLength(doc, n.stroke.width, modeOf(doc, n)) ?? 0) * pathScale(n, b);
  if (w <= 0) return 0;
  if (n.type === "connector") return w / 2;
  const pos = strokePositionOf(n);
  if (pos === "outside") return w;
  if (pos === "center") return w / 2;
  return 0;
}

function covers(doc: Document, n: Node): boolean {
  if (n.type === "group" || n.type === "page") return false;
  if (imageLike(n.type) || n.type === "shape" || n.type === "connector") return true;
  if (n.type === "text" && n.text.length > 0) return true;
  if (nodeBlendMode(n)) return true;
  if (visibleFills(n).length > 0) return true;
  if (nodeGradient(n)) return true;
  if ("fill" in n && n.fill !== undefined) {
    const css = String(resolveValue(doc, n.fill, modeOf(doc, n))).trim().toLowerCase();
    if (css !== "" && css !== "transparent" && css !== "none") return true;
  }
  if ("stroke" in n && n.stroke && (resolveLength(doc, n.stroke.width, modeOf(doc, n)) ?? 0) > 0) return true;
  if ("shadow" in n && nodeShadows(doc, n).some((s) => !s.inner)) return true;
  if ("outline" in n && n.outline && (resolveLength(doc, n.outline.width, modeOf(doc, n)) ?? 0) > 0) return true;
  if (hasEffects("filter" in n ? n.filter : undefined)) return true;
  if (hasEffects("backdropFilter" in n ? n.backdropFilter : undefined)) return true;
  return false;
}

function coverage(doc: Document, n: Node, b: Box): AABB {
  const mode = modeOf(doc, n);
  const len = (v: number | string | undefined) => resolveLength(doc, v, mode) ?? 0;
  let pad = Math.max(strokeOutset(doc, n, b), 0);
  if ("outline" in n && n.outline) {
    const w = len(n.outline.width);
    const off = n.outline.offset !== undefined ? len(n.outline.offset) : 0;
    pad = Math.max(pad, w + Math.max(0, off));
  }
  if ("filter" in n && n.filter?.blur !== undefined) pad = Math.max(pad, len(n.filter.blur) * BLUR_PAD);
  let minX = b.x - pad;
  let minY = b.y - pad;
  let maxX = b.x + b.w + pad;
  let maxY = b.y + b.h + pad;
  if ("shadow" in n) {
    for (const s of nodeShadows(doc, n)) {
      if (s.inner) continue;
      const reach = Math.max(0, len(s.spread)) + len(s.blur) * BLUR_PAD;
      const dx = len(s.x);
      const dy = len(s.y);
      minX = Math.min(minX, b.x + dx - reach);
      minY = Math.min(minY, b.y + dy - reach);
      maxX = Math.max(maxX, b.x + b.w + dx + reach);
      maxY = Math.max(maxY, b.y + b.h + dy + reach);
    }
  }
  return { minX, minY, maxX, maxY };
}

export interface DisplayListOptions {
  text?: boolean;
  hidden?: ReadonlySet<string>;
  blur?: boolean;
  deviceScale?: number;
  /** Match a DOM canvas whose world sets `text-rendering: geometricPrecision` under CSS `transform: scale(...)`. */
  geometricText?: boolean;
  /** Optional active frame index per sprite id (defaults to frame 0). */
  spriteFrames?: ReadonlyMap<string, number>;
}

const boxPainted = (n: Node): boolean => ("fill" in n && n.fill !== undefined) || ("stroke" in n && !!n.stroke) || ("shadow" in n && n.shadow !== undefined);

export function displayList(rawDoc: Document, boxes: ReadonlyMap<string, Box>, pageId?: string, opts: DisplayListOptions = {}): DisplayList {
  const doc = resolveResponsiveDoc(rawDoc);
  const out: number[] = [];
  const paths: string[] = [];
  const texts: string[] = [];
  const gradients: string[] = [];
  const images: string[] = [];
  const imageIndex = new Map<string, number>();
  const painted = new Set<string>();
  const domPainted = new Set<string>();
  const regions: AABB[] = [];
  const clips: AABB[] = [];
  const scale = opts.deviceScale ?? 1;
  const snapBox = (b: Box, rotation = 0): Box => {
    if (rotation) return { x: Math.round(b.x * scale) / scale, y: Math.round(b.y * scale) / scale, w: Math.round(b.w * scale) / scale, h: Math.round(b.h * scale) / scale };
    const x0 = Math.round(b.x * scale);
    const y0 = Math.round(b.y * scale);
    return { x: x0 / scale, y: y0 / scale, w: (Math.round((b.x + b.w) * scale) - x0) / scale, h: (Math.round((b.y + b.h) * scale) - y0) / scale };
  };
  const snapWidth = (w: number): number => (w <= 0 ? 0 : w * scale < 1 ? 1 / scale : Math.floor(w * scale + 1e-6) / scale);
  const borderDash = (w: number): number[] => (Math.round(w * scale) >= 3 ? [w * 2, w] : [w * 3, w * 2]);
  const snapOffset = (o: number): number => Math.sign(o) * snapWidth(Math.abs(o));
  const strokePlace = (pos: keyof typeof STROKE_POSITION, sw: number): number => {
    if (pos !== "center" || sw <= 0) return STROKE_POSITION[pos];
    const inset = -snapOffset(-sw / 2) - sw / 2;
    return 1 - (2 * inset) / sw;
  };

  const extras = (n: Shape, sw: number, rawSw: number, mode: string | undefined): number[] => {
    const radii = (n.type === "frame" || n.type === "rect" || imageLike(n.type)) && "radius" in n && Array.isArray(n.radius) ? resolveCorners(doc, n.radius, mode) : null;
    const style = sw > 0 && n.stroke ? strokeStyleOf(n.stroke) : "solid";
    const sharp = n.type !== "ellipse" && n.type !== "path" && !(radii ?? [cornerRadius(n, mode)]).some((r) => r > 0);
    const dash = style === "dashed" ? (n.type === "path" ? [sw * 3, sw * 2.5] : borderDash(sharp ? sw : rawSw)) : style === "dotted" ? (n.type === "path" ? [sw, sw * 1.5] : [rawSw, rawSw]) : [0, 0];
    return [radii ? radii[1] : -1, radii ? radii[2] : -1, radii ? radii[3] : -1, n.stroke ? (n.type === "path" ? STROKE_POSITION.center : strokePlace(strokePositionOf(n), sw)) : 0, ...dash, style === "dotted" ? 1 : 0];
  };

  const cornerRadius = (n: Shape, mode: string | undefined): number => {
    if (n.type === "path" || n.type === "ellipse") return 0;
    return Array.isArray(n.radius) ? resolveCorners(doc, n.radius, mode)[0]! : (resolveLength(doc, n.radius, mode) ?? 0);
  };

  const gradientIndex = (n: Shape, mode: string | undefined): number => {
    const g = nodeGradient(n);
    if (!g || n.type === "path") return 0;
    const stops = [...g.stops].sort((a, b) => a.offset - b.offset).map((s) => [s.offset, ...(solidColor(doc, s.color, mode) ?? [0, 0, 0, 0])].join(" "));
    gradients.push([`${g.type} ${g.angle} ${g.cx} ${g.cy} ${g.radius}`, ...stops].join("|"));
    return gradients.length;
  };

  const strokeOutline = (n: Shape): boolean => !!n.stroke && strokePositionOf(n) !== "inside";

  const outlineRing = (n: Shape): ShadowSpec[] => {
    if (!n.outline || !strokeOutline(n)) return [];
    return [{ x: 0, y: 0, blur: 0, spread: n.outline.width, color: n.outline.color, inner: false }];
  };

  const emit = (kind: number, n: Shape, b: Box, opacity: number, paint: boolean, part: "all" | "fill" | "stroke" = "all") => {
    const mode = modeOf(doc, n);
    const len = (v: number | string | undefined) => resolveLength(doc, v, mode) ?? 0;
    const grad = paint && part !== "stroke" ? gradientIndex(n, mode) : 0;
    const f = (paint && part !== "stroke" && !grad && solidColor(doc, n.fill, mode)) || [0, 0, 0, 0];
    const rawSw = n.stroke ? len(n.stroke.width) : 0;
    const sw = !n.stroke ? 0 : n.type === "path" ? rawSw : snapWidth(rawSw);
    const s = paint && part !== "fill" && n.stroke && sw > 0 ? solidColor(doc, n.stroke.color, mode) : null;
    const one = paint && part !== "stroke" ? [...nodeShadows(doc, n), ...outlineRing(n)].find((x) => !x.inner) : undefined;
    const sh = one ? solidColor(doc, one.color, mode) : null;
    out.push(
      kind,
      b.x,
      b.y,
      b.w,
      b.h,
      cornerRadius(n, mode),
      n.rotation,
      opacity,
      ...f,
      s ? sw : !paint && kind === KIND.pushClip && strokePositionOf(n) === "inside" ? sw : 0,
      ...(s ?? [0, 0, 0, 0]),
      sh && one ? len(one.x) : 0,
      sh && one ? len(one.y) : 0,
      sh && one ? len(one.blur) : 0,
      sh && one ? len(one.spread) : 0,
      ...(sh ?? [0, 0, 0, 0]),
      ...extras(n, s ? sw : 0, s ? rawSw : 0, mode),
      grad,
    );
  };

  const shadowItem = (kind: number, n: Shape, b: Box, opacity: number, sh: ShadowSpec) => {
    const mode = modeOf(doc, n);
    const len = (v: number | string | undefined) => resolveLength(doc, v, mode) ?? 0;
    const border = kind === KIND.innerShadow && n.stroke && strokePositionOf(n) === "inside" ? snapWidth(len(n.stroke.width)) : 0;
    const radius = n.type === "ellipse" ? Math.min(b.w, b.h) / 2 : cornerRadius(n, mode);
    const c = solidColor(doc, sh.color, mode) ?? [0, 0, 0, 0];
    out.push(kind, b.x, b.y, b.w, b.h, radius, n.rotation, opacity, 0, 0, 0, 0, border, 0, 0, 0, 0, len(sh.x), len(sh.y), len(sh.blur), len(sh.spread), ...c, -1, -1, -1, 0, 0, 0, 0, 0);
  };

  const outlineItem = (n: Shape, b: Box, opacity: number) => {
    if (!n.outline || strokeOutline(n)) return;
    const mode = modeOf(doc, n);
    const len = (v: number | string | undefined) => resolveLength(doc, v, mode) ?? 0;
    const rawW = len(n.outline.width);
    const w = snapWidth(rawW);
    const c = solidColor(doc, n.outline.color, mode);
    if (w <= 0 || !c || c[3] <= 0) return;
    const off = n.outline.offset !== undefined ? snapOffset(len(n.outline.offset)) : 0;
    const grow = (r: number) => (r > 0 ? Math.max(0, r + off) : 0);
    const radii = n.type === "ellipse" || n.type === "path" ? [0, 0, 0, 0] : Array.isArray(n.radius) ? resolveCorners(doc, n.radius, mode) : [len(n.radius), len(n.radius), len(n.radius), len(n.radius)];
    const style = n.outline.style ?? "solid";
    const sharp = n.type !== "ellipse" && !radii.some((r) => grow(r) > 0);
    const dash = style === "dashed" ? borderDash(sharp ? w : rawW) : style === "dotted" ? [rawW, rawW] : [0, 0];
    out.push(n.type === "ellipse" ? KIND.ellipse : KIND.rect, b.x - off, b.y - off, b.w + 2 * off, b.h + 2 * off, grow(radii[0]!), n.rotation, opacity, 0, 0, 0, 0, w, ...c, 0, 0, 0, 0, 0, 0, 0, 0, grow(radii[1]!), grow(radii[2]!), grow(radii[3]!), STROKE_POSITION.outside, ...dash, style === "dotted" ? 1 : 0, 0);
  };

  const paintShape = (kind: number, n: Shape, b: Box, opacity: number) => {
    const list = [...nodeShadows(doc, n), ...outlineRing(n)];
    const outers = list.filter((x) => !x.inner);
    for (const sh of outers.slice(1).reverse()) shadowItem(KIND.shadow, n, b, opacity, sh);
    const inners = list.filter((x) => x.inner);
    if (inners.length === 0) {
      emit(kind, n, b, opacity, true);
      return;
    }
    emit(KIND.rect, n, b, opacity, true, "fill");
    for (const sh of [...inners].reverse()) shadowItem(KIND.innerShadow, n, b, opacity, sh);
    emit(kind, n, b, opacity, true, "stroke");
  };

  const imageItem = (n: ImageLike, b: Box, opacity: number) => {
    const mode = modeOf(doc, n);
    const len = (v: number | string | undefined) => resolveLength(doc, v, mode) ?? 0;
    const src = n.type === "sprite" ? spriteImageSrc(n.id, opts.spriteFrames?.get(n.id) ?? 0) : resolveAsset(doc, n.src);
    let index = imageIndex.get(src);
    if (index === undefined) {
      index = images.length;
      images.push(src);
      imageIndex.set(src, index);
    }
    const border = n.stroke && strokePositionOf(n) === "inside" ? snapWidth(len(n.stroke.width)) : 0;
    const r = Array.isArray(n.radius) ? resolveCorners(doc, n.radius, mode) : [len(n.radius), len(n.radius), len(n.radius), len(n.radius)];
    const inner = r.map((v) => Math.max(0, v - border));
    out.push(KIND.image, b.x + border, b.y + border, Math.max(0, b.w - 2 * border), Math.max(0, b.h - 2 * border), inner[0]!, n.rotation, opacity, n.type === "sprite" ? FIT.fill : FIT[n.fit], n.type === "sprite" || n.rendering === "pixelated" ? 1 : 0, ...new Array<number>(15).fill(0), inner[1]!, inner[2]!, inner[3]!, 0, 0, 0, 0, index + 1);
  };

  const paintImage = (n: ImageLike, b: Box, opacity: number) => {
    const list = [...nodeShadows(doc, n), ...outlineRing(n)];
    for (const sh of list.filter((x) => !x.inner).slice(1).reverse()) shadowItem(KIND.shadow, n, b, opacity, sh);
    emit(KIND.rect, n, b, opacity, true, "fill");
    for (const sh of list.filter((x) => x.inner).reverse()) shadowItem(KIND.innerShadow, n, b, opacity, sh);
    imageItem(n, b, opacity);
    emit(KIND.rect, n, b, opacity, true, "stroke");
    outlineItem(n, b, opacity);
  };

  const blendRegions: AABB[] = [];
  let hasBlended = false;
  for (const id of boxes.keys()) {
    const n = doc.nodes[id];
    if (n && n.type !== "page" && n.visible && nodeBlendMode(n)) {
      hasBlended = true;
      break;
    }
  }
  if (hasBlended) {
    const bClips: AABB[] = [];
    const collectBlend = (id: string, pivots: readonly Pivot[], inBlend: boolean) => {
      const n = doc.nodes[id];
      const b = boxes.get(id);
      if (!n || n.type === "page" || !b || !n.visible || variantHidden(doc, n)) return;
      const blended = inBlend || !!nodeBlendMode(n);
      if (n.type === "group") {
        for (const c of n.children) collectBlend(c, pivots, blended);
        return;
      }
      const rot = rotationOf(n);
      const originX = b.x + b.w / 2;
      const originY = b.y + b.h / 2;
      const visual = placed(coverage(doc, n, b), originX, originY, rot, pivots);
      const clipped = clipTo(visual, bClips);
      if (blended && clipped) blendRegions.push(clipped);
      if (n.type === "frame") {
        const bleed = n.clip && !ovalFrame(n) ? outlineBleed(doc, n, modeOf(doc, n)) : 0;
        const childPivots = rot ? [{ cx: originX, cy: originY, rad: (rot * Math.PI) / 180 }, ...pivots] : pivots;
        if (n.clip) bClips.push(placed({ minX: b.x - bleed, minY: b.y - bleed, maxX: b.x + b.w + bleed, maxY: b.y + b.h + bleed }, originX, originY, rot, pivots));
        for (const c of n.children) collectBlend(c, childPivots, blended);
        if (n.clip) bClips.pop();
      }
    };
    for (const id of pageRoots(doc, pageId)) collectBlend(id, [], false);
  }

  const walk = (id: string, parentOpacity: number, pivots: readonly Pivot[], inBlend = false) => {
    const n = doc.nodes[id];
    const b = boxes.get(id);
    if (!n || n.type === "page" || !b || !n.visible || variantHidden(doc, n)) return;
    const o = parentOpacity * n.opacity;
    const blended = inBlend || !!nodeBlendMode(n);
    if (n.type === "group") {
      for (const c of n.children) walk(c, o, pivots, blended);
      return;
    }
    const rot = rotationOf(n);
    const originX = b.x + b.w / 2;
    const originY = b.y + b.h / 2;
    const visual = placed(coverage(doc, n, b), originX, originY, rot, pivots);
    const clipped = clipTo(visual, clips);
    const blocked = !!clipped && (regions.some((r) => overlaps(clipped, r)) || blendRegions.some((r) => overlaps(clipped, r)));
    const off = (n.type === "text" && opts.text === false) || !!opts.hidden?.has(id) || (opts.blur === false && (("filter" in n && hasEffects(n.filter)) || backdropBlur(doc, n) > 0));
    const onWasm = !off && !blended && wasmPaintable(doc, n) && clipped !== null && !blocked;
    if (isShape(n)) (onWasm ? painted : domPainted).add(id);
    else if (n.type === "text" && onWasm) painted.add(id);
    if (!onWasm && o > 0 && covers(doc, n) && clipped) regions.push(clipped);
    const childPivots = rot ? [{ cx: originX, cy: originY, rad: (rot * Math.PI) / 180 }, ...pivots] : pivots;
    const blur = onWasm ? layerBlur(doc, n) : 0;
    const colorFx = onWasm && "filter" in n ? colorFilterTuple(n.filter) : null;
    const pushFilter = blur > 0 || colorFx !== null;
    if (pushFilter) {
      const item = new Array<number>(DISPLAY_STRIDE).fill(0);
      item[0] = KIND.pushFilter;
      if (colorFx) {
        item[12] = 1;
        for (let k = 0; k < 6; k++) item[13 + k] = colorFx[k]!;
      }
      item[19] = blur;
      out.push(...item);
    }
    const pb = snapBox(b, rot);
    const backdrop = onWasm ? backdropBlur(doc, n) : 0;
    if (backdrop > 0 && isShape(n)) {
      emit(KIND.backdrop, n, pb, o, false);
      out[out.length - DISPLAY_STRIDE + 19] = backdrop;
    }
    switch (n.type) {
      case "frame": {
        const clip = n.clip && !ovalFrame(n);
        const bleed = clip ? outlineBleed(doc, n, modeOf(doc, n)) : 0;
        if (clip && bleed > 0) {
          if (onWasm) paintShape(KIND.rect, n, pb, o);
          const cb = { ...pb, x: pb.x - bleed, y: pb.y - bleed, w: pb.w + bleed * 2, h: pb.h + bleed * 2 };
          emit(KIND.pushClip, n, cb, o, false);
          const base = out.length - DISPLAY_STRIDE;
          for (const idx of [5, 25, 26, 27]) {
            if (out[base + idx]! > 0) out[base + idx] = out[base + idx]! + bleed;
          }
          out[base + 12] = 0;
        } else if (clip && onWasm) paintShape(KIND.pushClip, n, pb, o);
        else if (clip) emit(KIND.pushClip, n, pb, o, false);
        else if (onWasm) paintShape(KIND.rect, n, pb, o);
        if (n.clip) clips.push(placed({ minX: b.x - bleed, minY: b.y - bleed, maxX: b.x + b.w + bleed, maxY: b.y + b.h + bleed }, originX, originY, rot, pivots));
        for (const c of n.children) walk(c, o, childPivots, blended);
        if (n.clip) clips.pop();
        if (clip) out.push(KIND.popClip, ...new Array<number>(DISPLAY_STRIDE - 1).fill(0));
        if (onWasm) outlineItem(n, pb, o);
        break;
      }
      case "rect":
        if (onWasm) {
          paintShape(KIND.rect, n, pb, o);
          outlineItem(n, pb, o);
        }
        break;
      case "ellipse":
        if (onWasm) {
          paintShape(KIND.ellipse, n, pb, o);
          outlineItem(n, pb, o);
        }
        break;
      case "path":
        if (onWasm) {
          const vb = n.viewBox ?? [0, 0, 0, 0];
          const par = n.preserveAspectRatio === "none" ? " none" : "";
          paths.push(`${vb.join(" ")} ${n.fillRule} ${n.strokeCap} ${n.strokeJoin}${par}|${n.d.replace(/\s+/g, " ")}`);
          emit(KIND.path, n, { ...b, x: Math.round(b.x * scale) / scale, y: Math.round(b.y * scale) / scale }, o, true);
          out[out.length - DISPLAY_STRIDE + 5] = paths.length - 1;
        }
        break;
      case "image":
      case "sprite":
        if (onWasm) paintImage(n, pb, o);
        break;
      case "text":
        if (onWasm) {
          if (boxPainted(n)) paintShape(KIND.rect, n as unknown as Shape, pb, o);
          const geometric = !!opts.geometricText;
          const run = textGlyphRun(doc, n, b.w, scale, geometric);
          const color = solidColor(doc, n.color, modeOf(doc, n));
          if (run && run.lines.length > 0 && color && color[3] > 0) {
            // Blink snaps each line baseline to an integer CSS pixel before the world `transform: scale(zoom)`.
            const baselineOf = (y: number) => {
              if (!geometric) return y;
              const snapped = n.rotation ? Math.round(y) : Math.round(b.y + y) - b.y;
              return Math.round(snapped * 1e6) / 1e6;
            };
            texts.push(`${run.weight} ${run.fontSize}|${run.lines.map((l) => [baselineOf(l.baseline), ...l.glyphs].join(" ")).join("|")}`);
            out.push(KIND.text, b.x, b.y, b.w, b.h, texts.length - 1, n.rotation, o, ...color, ...new Array<number>(DISPLAY_STRIDE - 12).fill(0));
          }
          outlineItem(n as unknown as Shape, pb, o);
        }
        break;
      default:
        break;
    }
    if (pushFilter) out.push(KIND.popClip, ...new Array<number>(DISPLAY_STRIDE - 1).fill(0));
  };
  for (const id of pageRoots(doc, pageId)) walk(id, 1, []);
  return { data: new Float32Array(out), paths: paths.join("\n"), texts: texts.join("\n"), gradients: gradients.join("\n"), images, count: out.length / DISPLAY_STRIDE, painted, domPainted };
}
