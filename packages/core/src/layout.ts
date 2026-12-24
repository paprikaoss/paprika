import { variantHidden } from "./component.js";
import { resolveResponsiveDoc } from "./responsive.js";
import { AUTO_LINE_HEIGHT, modeOf, resolvedFontFamily, resolveLength, resolveValue, strokePositionOf } from "./style.js";
import { contourPathOf, firstPage, ignoresLayout, isContainer, isScene, pageRoots, type Document, type Layout, type Node, type SceneNode, type Size } from "./schema.js";
import { round4 } from "./num.js";
import {
  breakLines,
  breakLinesWithMeasurer,
  INTER_ASCENT,
  INTER_DESCENT,
  interCovers,
  matchInterWeight,
  textFace,
  type MeasuredSpanStyle,
  type TextFace,
  type TextStyleAt,
  type TextWidthMeasurer,
} from "./textMetrics.js";

export type { TextMeasureSpan, TextWidthMeasurer } from "./textMetrics.js";

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
  origin: { x: number; y: number };
  corners: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
}

export { FONT_AVG } from "./textMetrics.js";

export interface TextMetrics {
  width: number;
  height: number;
  lines: number;
}

export interface TextMeasureOptions {
  fontFamily?: string;
  fontWeight?: number;
  lineHeight?: number;
  letterSpacing?: number;
  maxWidth?: number;
  measureWidth?: TextWidthMeasurer;
}

export function measureText(text: string, fontSize: number, opts: TextMeasureOptions = {}): TextMetrics {
  return measureRichText(text, fontSize, opts);
}

export interface RichSpan {
  start: number;
  end: number;
  fontSize: number;
  fontWeight: number;
  italic?: boolean;
}

export function measureRichText(text: string, fontSize: number, opts: TextMeasureOptions & { runs?: RichSpan[] } = {}): TextMetrics {
  const weight = opts.fontWeight ?? 400;
  const lineHeight = opts.lineHeight ?? 1.4;
  const letterSpacing = opts.letterSpacing ?? 0;
  const runs = opts.runs ?? [];
  const faces = new Map<number, TextFace>();
  const faceOf = (w: number) => {
    let f = faces.get(w);
    if (!f) faces.set(w, (f = textFace(opts.fontFamily, w)));
    return f;
  };
  const baseFace = faceOf(weight);
  if (opts.measureWidth && text.length > 0 && !(baseFace.kind === "inter" && interCovers(text) && !runs.some((r) => r.italic))) {
    const baseSpan: MeasuredSpanStyle = { fontSize, fontWeight: weight, italic: false };
    const spanAt = (i: number): MeasuredSpanStyle => {
      for (const run of runs) {
        if (i >= run.start && i < run.end) return { fontSize: run.fontSize, fontWeight: run.fontWeight, italic: !!run.italic };
      }
      return baseSpan;
    };
    const measured = breakLinesWithMeasurer(text, opts.fontFamily, spanAt, letterSpacing, opts.maxWidth, fontSize, opts.measureWidth);
    if (measured) {
      let height = 0;
      for (const line of measured.lines) height += line.maxSize * lineHeight;
      return { width: round4(measured.width), height: round4(height), lines: measured.lines.length };
    }
  }
  const base: TextStyleAt = { face: baseFace, fontSize };
  const styleAt = (i: number): TextStyleAt => {
    for (const run of runs) if (i >= run.start && i < run.end) return { face: faceOf(run.fontWeight), fontSize: run.fontSize };
    return base;
  };
  const m = breakLines(text, styleAt, letterSpacing, opts.maxWidth, fontSize);
  let height = 0;
  for (const line of m.lines) height += line.maxSize * lineHeight;
  return { width: round4(m.width), height: round4(height), lines: m.lines.length };
}

export interface TextGlyphRun {
  weight: number;
  fontSize: number;
  lines: { baseline: number; glyphs: number[] }[];
}

export function textGlyphRun(doc: Document, n: Extract<Node, { type: "text" }>, boxWidth: number, scale = 1, geometric = false): TextGlyphRun | null {
  const mode = modeOf(doc, n);
  const fs = resolveValue(doc, n.fontSize, mode);
  const fontSize = typeof fs === "number" ? fs : Number.parseFloat(String(fs)) || 16;
  const w = resolveValue(doc, n.fontWeight, mode);
  const fontWeight = typeof w === "number" ? w : 400;
  const face = textFace(resolvedFontFamily(doc, n.fontFamily, mode), fontWeight);
  if (face.kind !== "inter") return null;
  const lineHeight = n.lineHeight === "auto" ? AUTO_LINE_HEIGHT : lengthOr(doc, n.lineHeight, mode, 1.4);
  const letterSpacing = lengthOr(doc, n.letterSpacing, mode, 0);
  const style: TextStyleAt = { face, fontSize };
  const m = breakLines(n.text, () => style, letterSpacing, n.width === "hug" ? undefined : boxWidth, fontSize, true);
  // Under `text-rendering: geometricPrecision`, Chromium lays out lines in CSS pixels (independent of DPR) and uses
  // `content - ceil(descent)` as the alphabetic ascent, which is 1 CSS px higher whenever `descent` has a fraction < 0.5.
  const s = geometric ? 1 : scale;
  const roundedAscent = Math.round(INTER_ASCENT * fontSize * s) / s;
  const content = roundedAscent + Math.round(INTER_DESCENT * fontSize * s) / s;
  const ascent = geometric ? content - Math.ceil(INTER_DESCENT * fontSize) : roundedAscent;
  const lines: TextGlyphRun["lines"] = [];
  let top = 0;
  for (const line of m.lines) {
    const lh = Math.floor(line.maxSize * lineHeight * s * 64 + 1e-6) / (s * 64);
    const baseline = top + Math.floor(((lh - content) / 2) * s + 1e-6) / s + ascent;
    const offset = n.textAlign === "center" ? (boxWidth - line.width) / 2 : n.textAlign === "right" ? boxWidth - line.width : 0;
    const glyphs = line.glyphs ?? [];
    const placed: number[] = [];
    for (let i = 0; i < glyphs.length; i += 2) placed.push(glyphs[i]!, round4(glyphs[i + 1]! + offset));
    if (placed.length) lines.push({ baseline: round4(baseline), glyphs: placed });
    top += lh;
  }
  return { weight: matchInterWeight(fontWeight), fontSize, lines };
}

function lengthOr(doc: Document, v: number | string | undefined, mode: string | undefined, fallback: number): number {
  return resolveLength(doc, v, mode) ?? fallback;
}

/** The width of a frame's inside stroke: HTML draws it as a CSS border, which moves the content inwards (a path contour draws it in SVG instead). */
function borderInset(doc: Document, n: Node): number {
  if (n.type !== "frame" || !n.stroke || contourPathOf(n) || strokePositionOf(n) !== "inside") return 0;
  return Math.max(0, resolveLength(doc, n.stroke.width, modeOf(doc, n)) ?? 0);
}

/** Frame inside-stroke and raw layout padding (without stroke folded in), used by lint overflow breakdowns. */
export function frameInsets(
  doc: Document,
  n: Extract<Node, { type: "frame" }>,
): { border: number; padT: number; padR: number; padB: number; padL: number } {
  const mode = modeOf(doc, n);
  const border = borderInset(doc, n);
  const p = n.layout?.padding;
  const one = (v: number | string | undefined) => (v === undefined ? 0 : Math.max(0, lengthOr(doc, v, mode, 0)));
  if (Array.isArray(p)) return { border, padT: one(p[0]), padR: one(p[1]), padB: one(p[2]), padL: one(p[3]) };
  const pad = one(p);
  return { border, padT: pad, padR: pad, padB: pad, padL: pad };
}

function padOf(doc: Document, n: Extract<Node, { type: "frame" }>, p: Layout["padding"]): [number, number, number, number] {
  const mode = modeOf(doc, n);
  const b = borderInset(doc, n);
  const one = (v: number | string) => lengthOr(doc, v, mode, 0) + b;
  return Array.isArray(p) ? [one(p[0]), one(p[1]), one(p[2]), one(p[3])] : [one(p), one(p), one(p), one(p)];
}

function gapOf(doc: Document, n: Extract<Node, { type: "frame" }>): number {
  return lengthOr(doc, n.layout?.gap, modeOf(doc, n), 0);
}

function sizeNum(s: Size | undefined): number | null {
  return typeof s === "number" ? s : null;
}

function cornersOf(x: number, y: number, w: number, h: number, rotation: number): [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const pts = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  if (!rotation) return pts.map((p) => ({ x: round4(p.x), y: round4(p.y) })) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    return { x: round4(cx + dx * cos - dy * sin), y: round4(cy + dx * sin + dy * cos) };
  }) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
}

export interface PerspectiveOrigin {
  d: number;
  cx: number;
  cy: number;
}

export function project3DCorners(
  x: number,
  y: number,
  w: number,
  h: number,
  rotateX: number,
  rotateY: number,
  rotation: number,
  translateZ: number,
  persp?: PerspectiveOrigin,
): [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = (rotateX * Math.PI) / 180;
  const ry = (rotateY * Math.PI) / 180;
  const rz = (rotation * Math.PI) / 180;
  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const local: [number, number][] = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
  return local.map(([lx, ly]) => {
    const x1 = lx * cosZ - ly * sinZ;
    const y1 = lx * sinZ + ly * cosZ;
    const x2 = x1 * cosY;
    const y2 = y1;
    const z2 = -x1 * sinY;
    const x3 = x2;
    const y3 = y2 * cosX - z2 * sinX;
    const z3 = y2 * sinX + z2 * cosX;
    const wx = cx + x3;
    const wy = cy + y3;
    const wz = z3 + translateZ;
    if (persp && persp.d > 0) {
      const s = persp.d / Math.max(1e-3, persp.d - wz);
      return { x: round4(persp.cx + (wx - persp.cx) * s), y: round4(persp.cy + (wy - persp.cy) * s) };
    }
    return { x: round4(wx), y: round4(wy) };
  }) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
}

function boxAt(x: number, y: number, w: number, h: number, rotation: number, rx = 0, ry = 0, tz = 0, persp?: PerspectiveOrigin): LayoutBox {
  const ox = round4(x);
  const oy = round4(y);
  const ow = round4(Math.max(0, w));
  const oh = round4(Math.max(0, h));
  const origin = { x: round4(ox + ow / 2), y: round4(oy + oh / 2) };
  const corners = rx || ry || tz ? project3DCorners(ox, oy, ow, oh, rx, ry, rotation, tz, persp) : cornersOf(ox, oy, ow, oh, rotation);
  return { x: ox, y: oy, width: ow, height: oh, origin, corners };
}

type WH = { w: number; h: number };

interface LayoutCtx {
  measureWidth: TextWidthMeasurer;
  cache: Map<string, TextMetrics>;
}

export function measureTextNode(doc: Document, n: Extract<Node, { type: "text" }>, maxW?: number, measureWidth?: TextWidthMeasurer): TextMetrics {
  const mode = modeOf(doc, n);
  const fs = resolveValue(doc, n.fontSize, mode);
  const fontSize = typeof fs === "number" ? fs : Number.parseFloat(String(fs)) || 16;
  const weight = resolveValue(doc, n.fontWeight, mode);
  const fontWeight = typeof weight === "number" ? weight : 400;
  const measureOpts: TextMeasureOptions = {
    fontFamily: resolvedFontFamily(doc, n.fontFamily, mode),
    fontWeight,
    lineHeight: n.lineHeight === "auto" ? AUTO_LINE_HEIGHT : lengthOr(doc, n.lineHeight, mode, 1.4),
    letterSpacing: lengthOr(doc, n.letterSpacing, mode, 0),
    maxWidth: maxW,
    measureWidth,
  };
  const spans: RichSpan[] = (n.runs ?? []).map((run) => ({
    start: run.start,
    end: run.end,
    fontSize: run.fontSize === undefined ? fontSize : lengthOr(doc, run.fontSize, mode, fontSize),
    fontWeight: run.fontWeight === undefined ? fontWeight : typeof run.fontWeight === "number" ? run.fontWeight : lengthOr(doc, run.fontWeight, mode, fontWeight),
    italic: run.italic,
  }));
  return spans.length ? measureRichText(n.text, fontSize, { ...measureOpts, runs: spans }) : measureText(n.text, fontSize, measureOpts);
}

function intrinsicText(doc: Document, n: Extract<Node, { type: "text" }>, maxW?: number, ctx?: LayoutCtx): WH {
  if (ctx) {
    const key = `${n.id}\0${maxW === undefined ? "" : maxW}`;
    let m = ctx.cache.get(key);
    if (!m) {
      m = measureTextNode(doc, n, maxW, ctx.measureWidth);
      ctx.cache.set(key, m);
    }
    return { w: m.width, h: m.height };
  }
  const m = measureTextNode(doc, n, maxW);
  return { w: m.width, h: m.height };
}

function flowChildren(doc: Document, n: Node): SceneNode[] {
  if (!isContainer(n)) return [];
  const out: SceneNode[] = [];
  for (const id of n.children) {
    const c = doc.nodes[id];
    if (c && isScene(c) && c.type !== "connector" && c.visible !== false && !variantHidden(doc, c)) out.push(c);
  }
  return out;
}

function flowItems(doc: Document, n: Node): SceneNode[] {
  return flowChildren(doc, n).filter((c) => !ignoresLayout(c));
}

function hasFlow(n: Node): n is Extract<Node, { type: "frame" }> & { layout: Layout & { mode: "row" | "column" } } {
  return n.type === "frame" && !!n.layout && (n.layout.mode === "row" || n.layout.mode === "column");
}

type GridFrame = Extract<Node, { type: "frame" }> & { layout: Layout & { mode: "grid" } };

function hasGrid(n: Node): n is GridFrame {
  return n.type === "frame" && !!n.layout && n.layout.mode === "grid";
}

const LINE_EPS = 1e-9;

function splitLines(mains: readonly number[], avail: number | undefined, gap: number): number[][] {
  const lines: number[][] = [];
  let cur: number[] = [];
  let sum = 0;
  for (let i = 0; i < mains.length; i++) {
    const add = mains[i]! + (cur.length ? gap : 0);
    if (avail !== undefined && cur.length && sum + add > avail + LINE_EPS) {
      lines.push(cur);
      cur = [];
      sum = 0;
    }
    sum += mains[i]! + (cur.length ? gap : 0);
    cur.push(i);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

function hasWrap(doc: Document, n: Node): boolean {
  if ((hasFlow(n) && n.layout.wrap) || hasGrid(n)) return true;
  if (!isContainer(n)) return false;
  for (const id of n.children) {
    const c = doc.nodes[id];
    if (c && hasWrap(doc, c)) return true;
  }
  return false;
}

function reflows(doc: Document, n: Node): boolean {
  return (hasFlow(n) || hasGrid(n)) && hasWrap(doc, n);
}

function growOf(c: SceneNode, row: boolean): number {
  if ((row ? c.width : c.height) === "fill") return 0;
  return "layoutGrow" in c ? (c.layoutGrow ?? 0) : 0;
}

function preferred(doc: Document, n: Node, hint?: { maxW?: number; maxH?: number } | WH, force?: { w?: number; h?: number }, ctx?: LayoutCtx): WH {
  if (n.type === "page" || n.type === "sprite_layer") return { w: 0, h: 0 };
  const maxW = hint && "maxW" in hint ? hint.maxW : hint && "w" in hint ? hint.w : undefined;
  const maxH = hint && "maxH" in hint ? hint.maxH : hint && "h" in hint ? hint.h : undefined;
  const sizedHint = { maxW, maxH };
  const fw = sizeNum(n.width);
  const fh = sizeNum(n.height);
  if (n.type === "text") {
    const tw = fw ?? sizedHint.maxW;
    const t = intrinsicText(doc, n, typeof tw === "number" ? tw : undefined, ctx);
    return { w: fw ?? t.w, h: fh ?? t.h };
  }
  if (n.type === "group") return { w: fw ?? n.width, h: fh ?? n.height };
  if (n.type === "connector") return { w: fw ?? n.width, h: fh ?? n.height };
  if (n.type === "shape" || n.type === "rect" || n.type === "ellipse" || n.type === "image" || n.type === "embed" || n.type === "path" || n.type === "sprite") {
    return { w: fw ?? 0, h: fh ?? 0 };
  }
  if (hasGrid(n)) {
    const [pt, pr, pb, pl] = padOf(doc, n, n.layout.padding);
    const baseW = force?.w ?? fw ?? (n.width === "fill" ? sizedHint.maxW : undefined);
    const baseH = force?.h ?? fh ?? (n.height === "fill" ? sizedHint.maxH : undefined);
    const g = gridSizes(doc, n, baseW === undefined ? undefined : Math.max(0, baseW - pl - pr), baseH === undefined ? undefined : Math.max(0, baseH - pt - pb), ctx);
    return {
      w: force?.w ?? fw ?? g.width + pl + pr,
      h: force?.h ?? fh ?? g.height + pt + pb,
    };
  }
  if (n.type === "frame") {
    if (!hasFlow(n)) {
      if (fw !== null && fh !== null) return { w: fw, h: fh };
      const kids = flowChildren(doc, n);
      let maxX = 0,
        maxY = 0;
      for (const c of kids) {
        if (!isScene(c)) continue;
        const s = preferred(doc, c, undefined, undefined, ctx);
        maxX = Math.max(maxX, c.x + s.w);
        maxY = Math.max(maxY, c.y + s.h);
      }
      const b = borderInset(doc, n);
      return { w: fw ?? maxX + 2 * b, h: fh ?? maxY + 2 * b };
    }
    const [pt, pr, pb, pl] = padOf(doc, n, n.layout.padding);
    const gap = gapOf(doc, n);
    const kids = flowItems(doc, n);
    const row = n.layout.mode === "row";
    const sizes = kids.map((c) => preferred(doc, c, row ? { maxH: sizedHint.maxH } : { maxW: sizedHint.maxW }, undefined, ctx));
    const wrap = !!n.layout.wrap;
    const baseW = force?.w ?? fw ?? (n.width === "fill" ? sizedHint.maxW : undefined);
    const baseH = force?.h ?? fh ?? (n.height === "fill" ? sizedHint.maxH : undefined);
    const availW = baseW === undefined ? undefined : Math.max(0, baseW - pl - pr);
    const availH = baseH === undefined ? undefined : Math.max(0, baseH - pt - pb);
    const mainsOf = () => kids.map((c, i) => ((row ? c.width : c.height) === "fill" ? 0 : row ? sizes[i]!.w : sizes[i]!.h));
    const rowLines = row ? splitLines(mainsOf(), wrap ? availW : undefined, gap) : [];
    kids.forEach((c, i) => {
      if (c.height !== "hug" || c.width !== "fill" || availW === undefined) return;
      if (c.type !== "text" && !reflows(doc, c)) return;
      let w = availW;
      if (row) {
        const mains = mainsOf();
        const line = rowLines.find((l) => l.includes(i))!;
        const fixed = line.reduce((s, k, j) => s + mains[k]! + (j > 0 ? gap : 0), 0);
        const fills = line.filter((k) => kids[k]!.width === "fill").length;
        w = Math.max(0, availW - fixed) / fills;
      } else if (wrap) return;
      sizes[i] = { w: sizes[i]!.w, h: preferred(doc, c, { maxW: w }, { w }, ctx).h };
    });
    let main = 0;
    let cross = 0;
    for (let i = 0; i < sizes.length; i++) {
      const s = sizes[i]!;
      if (row) {
        main += s.w;
        cross = Math.max(cross, s.h);
      } else {
        main += s.h;
        cross = Math.max(cross, s.w);
      }
      if (i > 0) main += gap;
    }
    if (wrap && (row ? availW : availH) !== undefined) {
      const lines = splitLines(mainsOf(), row ? availW : availH, gap);
      cross = 0;
      lines.forEach((line, li) => {
        cross += Math.max(0, ...line.map((i) => (row ? sizes[i]!.h : sizes[i]!.w))) + (li > 0 ? gap : 0);
      });
    }
    const contentW = row ? main : cross;
    const contentH = row ? cross : main;
    return {
      w: force?.w ?? fw ?? contentW + pl + pr,
      h: force?.h ?? fh ?? contentH + pt + pb,
    };
  }
  return { w: fw ?? 0, h: fh ?? 0 };
}

interface Place {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

function placeSized(doc: Document, n: Node, absX: number, absY: number, w: number, h: number, out: Place[], ctx?: LayoutCtx): void {
  if (n.type === "page" || n.type === "connector") {
    placeTree(doc, n.id, absX, absY, out, undefined, ctx);
    return;
  }
  if (hasFlow(n)) {
    placeFlowFrame(doc, n, absX, absY, w, h, out, ctx);
    return;
  }
  if (hasGrid(n)) {
    placeGridFrame(doc, n, absX, absY, w, h, out, ctx);
    return;
  }
  const rotation = n.type === "group" ? 0 : "rotation" in n ? n.rotation : 0;
  out.push({ id: n.id, x: absX, y: absY, w, h, rotation });
  if (isContainer(n)) {
    const b = borderInset(doc, n);
    for (const c of n.children) {
      const child = doc.nodes[c];
      if (!child) continue;
      if (child.type === "connector") {
        placeTree(doc, c, absX, absY, out, undefined, ctx);
        continue;
      }
      if (!isScene(child)) continue;
      placeTree(doc, c, absX + b + child.x, absY + b + child.y, out, { w, h }, ctx);
    }
  }
}

function placeFlowFrame(doc: Document, n: Extract<Node, { type: "frame" }> & { layout: Layout }, absX: number, absY: number, frameW: number, frameH: number, out: Place[], ctx?: LayoutCtx): void {
  const [pt, pr, pb, pl] = padOf(doc, n, n.layout.padding);
  out.push({ id: n.id, x: absX, y: absY, w: frameW, h: frameH, rotation: n.rotation });

  const kids = flowItems(doc, n);
  const row = n.layout.mode === "row";
  const innerW = Math.max(0, frameW - pl - pr);
  const innerH = Math.max(0, frameH - pt - pb);
  const gap = gapOf(doc, n);
  const bases = kids.map((c) => {
    const p = preferred(doc, c, row ? { maxH: innerH } : { maxW: innerW }, undefined, ctx);
    return {
      n: c,
      prefW: p.w,
      prefH: p.h,
      baseW: sizeNum(c.width) ?? (c.width === "fill" ? 0 : p.w),
      baseH: sizeNum(c.height) ?? (c.height === "fill" ? 0 : p.h),
      fillMain: row ? c.width === "fill" : c.height === "fill",
      fillCross: row ? c.height === "fill" : c.width === "fill",
      grow: growOf(c, row),
      reflow: reflows(doc, c),
    };
  });
  type Base = (typeof bases)[number];
  const mainOf = (b: Base) => (row ? b.baseW : b.baseH);
  const mainInner = row ? innerW : innerH;
  const crossInner = row ? innerH : innerW;
  const wrap = !!n.layout.wrap;
  const lines = splitLines(bases.map(mainOf), wrap ? mainInner : undefined, gap);

  const sizeItem = (b: Base, fillEach: number, crossAvail: number | null): { n: Node; w: number; h: number } => {
    let w = b.baseW;
    let h = b.baseH;
    const extra = b.grow * fillEach;
    if (b.fillMain) {
      if (row) w = fillEach;
      else h = fillEach;
    } else if (extra) {
      if (row) w += extra;
      else h += extra;
    }
    if (b.fillCross) {
      if (crossAvail === null) {
        if (row) h = b.prefH;
        else w = b.prefW;
      } else if (row) h = crossAvail;
      else w = crossAvail;
    } else if (n.layout.align === "stretch" && crossAvail !== null) {
      const crossHug = row ? b.n.height === "hug" : b.n.width === "hug";
      if (crossHug) {
      } else if (row && sizeNum(b.n.height) === null) h = crossAvail;
      else if (!row && sizeNum(b.n.width) === null) w = crossAvail;
    }
    if (b.n.type === "text") {
      const tw = b.n.width === "fill" || typeof b.n.width === "number" ? w : undefined;
      const t = intrinsicText(doc, b.n, tw, ctx);
      if (b.n.width === "hug") w = t.w + (row ? extra : 0);
      if (b.n.height === "hug" || typeof b.n.height !== "number") h = t.h + (row ? 0 : extra);
    }
    if (b.reflow) {
      if (b.n.height === "hug") h = preferred(doc, b.n, { maxW: w }, { w }, ctx).h + (row ? 0 : extra);
      if (b.n.width === "hug" && hasFlow(b.n) && b.n.layout.mode === "column") w = preferred(doc, b.n, { maxH: h }, { h }, ctx).w + (row ? extra : 0);
    }
    return { n: b.n, w: Math.max(0, w), h: Math.max(0, h) };
  };

  const lineItems = lines.map((idx) => {
    const members = idx.map((i) => bases[i]!);
    const fixedMain = members.reduce((sum, b, i) => sum + mainOf(b) + (i > 0 ? gap : 0), 0);
    const weight = members.reduce((s, b) => s + (b.fillMain ? 1 : b.grow), 0);
    const free = Math.max(0, mainInner - fixedMain) * Math.min(1, weight);
    const fillEach = weight ? free / weight : 0;
    return { members, fillEach };
  });

  const lineCross: number[] = lineItems.map(() => crossInner);
  if (wrap) {
    lineItems.forEach((l, li) => {
      lineCross[li] = Math.max(
        0,
        ...l.members.map((b) => {
          const it = sizeItem(b, l.fillEach, null);
          return row ? it.h : it.w;
        }),
      );
    });
    const extra = crossInner - (lineCross.reduce((s, v) => s + v, 0) + gap * (lineCross.length - 1));
    if (extra > 0 && lineCross.length) for (let li = 0; li < lineCross.length; li++) lineCross[li]! += extra / lineCross.length;
  }

  const justify = n.layout.justify;
  const align = n.layout.align;
  let crossCursor = 0;
  lineItems.forEach((l, li) => {
    const placed = l.members.map((b) => sizeItem(b, l.fillEach, lineCross[li]!));
    const totalMain = placed.reduce((s, p, i) => s + (row ? p.w : p.h) + (i > 0 ? gap : 0), 0);
    const spare = mainInner - totalMain;
    let main0 = 0;
    if (justify === "center") main0 = spare / 2;
    else if (justify === "end") main0 = spare;
    const betweenGap = justify === "between" && placed.length > 1 ? gap + Math.max(0, spare) / (placed.length - 1) : gap;
    let cursor = main0;
    for (const p of placed) {
      let cross = 0;
      const crossSpare = lineCross[li]! - (row ? p.h : p.w);
      if (align === "center") cross = crossSpare / 2;
      else if (align === "end") cross = crossSpare;
      cross += crossCursor;
      const lx = row ? pl + cursor : pl + cross;
      const ly = row ? pt + cross : pt + cursor;
      placeSized(doc, p.n, absX + lx, absY + ly, p.w, p.h, out, ctx);
      cursor += (row ? p.w : p.h) + betweenGap;
    }
    crossCursor += lineCross[li]! + gap;
  });

  for (const id of n.children) {
    const child = doc.nodes[id];
    if (!child || !isScene(child) || child.visible === false || variantHidden(doc, child) || child.type === "connector" || !ignoresLayout(child)) continue;
    placeTree(doc, id, absX + borderInset(doc, n) + child.x, absY + borderInset(doc, n) + child.y, out, { w: frameW, h: frameH }, ctx);
  }

  for (const c of n.children) {
    const child = doc.nodes[c];
    if (child?.type === "connector") placeTree(doc, c, absX, absY, out, undefined, ctx);
  }
}

type Track = { kind: "fixed"; size: number } | { kind: "hug" } | { kind: "fr"; fr: number };

function trackOf(doc: Document, v: number | string, mode: string | undefined): Track {
  if (v === "hug") return { kind: "hug" };
  if (typeof v === "string" && !v.startsWith("$") && v.endsWith("fr")) return { kind: "fr", fr: Number.parseFloat(v) };
  return { kind: "fixed", size: Math.max(0, lengthOr(doc, v, mode, 0)) };
}

interface GridCell {
  n: SceneNode;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

function gridCells(items: readonly SceneNode[], explicitCols: number): { cells: GridCell[]; cols: number; rows: number } {
  const taken: boolean[][] = [];
  const free = (r: number, c: number, rs: number, cs: number) => {
    for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) if (taken[i]?.[j]) return false;
    return true;
  };
  const take = (r: number, c: number, rs: number, cs: number) => {
    for (let i = r; i < r + rs; i++) {
      const line = (taken[i] ??= []);
      for (let j = c; j < c + cs; j++) line[j] = true;
    }
  };
  const specs = items.map((n) => {
    const gc = "gridColumn" in n ? n.gridColumn : undefined;
    const gr = "gridRow" in n ? n.gridRow : undefined;
    return {
      n,
      col: gc?.start === undefined ? undefined : gc.start - 1,
      row: gr?.start === undefined ? undefined : gr.start - 1,
      colSpan: gc?.span ?? 1,
      rowSpan: gr?.span ?? 1,
    };
  });
  const placed = new Map<number, GridCell>();
  const put = (i: number, row: number, col: number) => {
    const s = specs[i]!;
    take(row, col, s.rowSpan, s.colSpan);
    placed.set(i, { n: s.n, col, row, colSpan: s.colSpan, rowSpan: s.rowSpan });
  };
  specs.forEach((s, i) => {
    if (s.col !== undefined && s.row !== undefined) put(i, s.row, s.col);
  });
  const rowCursor = new Map<number, number>();
  specs.forEach((s, i) => {
    if (s.row === undefined || s.col !== undefined) return;
    let c = rowCursor.get(s.row) ?? 0;
    while (!free(s.row, c, s.rowSpan, s.colSpan)) c++;
    put(i, s.row, c);
    rowCursor.set(s.row, c + s.colSpan);
  });
  let cols = explicitCols;
  specs.forEach((s, i) => {
    const p = placed.get(i);
    if (p) cols = Math.max(cols, p.col + p.colSpan);
    else if (s.col !== undefined) cols = Math.max(cols, s.col + s.colSpan);
    else cols = Math.max(cols, s.colSpan);
  });
  let cr = 0;
  let cc = 0;
  specs.forEach((s, i) => {
    if (placed.has(i)) return;
    if (s.col !== undefined) {
      if (s.col < cc) cr++;
      cc = s.col;
      while (!free(cr, cc, s.rowSpan, s.colSpan)) cr++;
      put(i, cr, cc);
      return;
    }
    for (;;) {
      while (cc + s.colSpan <= cols && !free(cr, cc, s.rowSpan, s.colSpan)) cc++;
      if (cc + s.colSpan <= cols) break;
      cr++;
      cc = 0;
    }
    put(i, cr, cc);
  });
  let rows = 0;
  for (const p of placed.values()) rows = Math.max(rows, p.row + p.rowSpan);
  return { cells: specs.map((_, i) => placed.get(i)!), cols, rows };
}

interface Contribution {
  start: number;
  span: number;
  size: number;
}

interface TrackState {
  t: Track;
  base: number;
  limit: number;
  infinitelyGrowable: boolean;
}

function distribute(space: number, affected: TrackState[], sizeOf: (t: TrackState) => number, limitOf: (t: TrackState) => number): number[] {
  const inc = affected.map(() => 0);
  let left = space;
  let open = affected.map((_, i) => i);
  while (left > LINE_EPS && open.length) {
    const share = left / open.length;
    const next: number[] = [];
    let used = 0;
    for (const i of open) {
      const room = limitOf(affected[i]!) - sizeOf(affected[i]!) - inc[i]!;
      if (room <= share) {
        const add = Math.max(0, room);
        inc[i]! += add;
        used += add;
      } else {
        inc[i]! += share;
        used += share;
        next.push(i);
      }
    }
    left -= used;
    if (next.length === open.length) break;
    open = next;
  }
  if (left > LINE_EPS && affected.length) for (let i = 0; i < affected.length; i++) inc[i]! += left / affected.length;
  return inc;
}

function sizeTracks(tracks: readonly Track[], gap: number, avail: number | undefined, items: readonly Contribution[]): number[] {
  const ts: TrackState[] = tracks.map((t) => (t.kind === "fixed" ? { t, base: t.size, limit: t.size, infinitelyGrowable: false } : { t, base: 0, limit: Infinity, infinitelyGrowable: false }));
  const crossesFr = (it: Contribution) => ts.slice(it.start, it.start + it.span).some((s) => s.t.kind === "fr");
  const intrinsic = items.filter((it) => !crossesFr(it));
  for (const it of intrinsic) {
    if (it.span !== 1) continue;
    const s = ts[it.start]!;
    if (s.t.kind !== "hug") continue;
    s.base = Math.max(s.base, it.size);
    s.limit = s.limit === Infinity ? it.size : Math.max(s.limit, it.size);
  }
  for (const s of ts) if (s.limit < s.base) s.limit = s.base;
  const spans = [...new Set(intrinsic.filter((it) => it.span > 1).map((it) => it.span))].sort((a, b) => a - b);
  for (const span of spans) {
    const group = intrinsic.filter((it) => it.span === span);
    const pass = (growLimits: boolean) => {
      const planned = new Map<TrackState, number>();
      for (const it of group) {
        const spanned = ts.slice(it.start, it.start + it.span);
        const affected = spanned.filter((s) => s.t.kind === "hug");
        if (!affected.length) continue;
        const sizeOf = (s: TrackState) => (growLimits ? (s.limit === Infinity ? s.base : s.limit) : s.base);
        const space = Math.max(0, it.size - spanned.reduce((sum, s) => sum + sizeOf(s), 0) - gap * (it.span - 1));
        const limitOf = (s: TrackState) => (growLimits ? (s.limit === Infinity || s.infinitelyGrowable ? Infinity : s.limit) : s.limit);
        const inc = distribute(space, affected, sizeOf, limitOf);
        affected.forEach((s, i) => planned.set(s, Math.max(planned.get(s) ?? 0, inc[i]!)));
      }
      for (const [s, add] of planned) {
        if (!growLimits) s.base += add;
        else if (s.limit === Infinity) {
          s.limit = s.base + add;
          s.infinitelyGrowable = true;
        } else s.limit += add;
      }
      for (const s of ts) if (s.limit < s.base) s.limit = s.base;
    };
    pass(false);
    pass(true);
    pass(true);
  }
  for (const s of ts) if (s.limit === Infinity) s.limit = s.base;
  const gaps = gap * Math.max(0, ts.length - 1);
  if (avail === undefined) for (const s of ts) s.base = s.limit;
  else {
    const freeSpace = avail - gaps - ts.reduce((sum, s) => sum + s.base, 0);
    if (freeSpace > 0) {
      const inc = distribute(freeSpace, ts, (s) => s.base, (s) => s.limit);
      ts.forEach((s, i) => {
        s.base += Math.min(inc[i]!, Math.max(0, s.limit - s.base));
      });
    }
  }
  const flex = ts.filter((s) => s.t.kind === "fr");
  if (flex.length) {
    const frOf = (s: TrackState) => (s.t.kind === "fr" ? s.t.fr : 0);
    const frSize = (spanned: TrackState[], space: number) => {
      const fixed = spanned.reduce((sum, s) => sum + (s.t.kind === "fr" ? 0 : s.base), 0);
      const sum = spanned.reduce((acc, s) => acc + frOf(s), 0);
      return (space - fixed) / Math.max(1, sum);
    };
    let fraction: number;
    if (avail !== undefined) fraction = frSize(ts, avail - gaps);
    else {
      fraction = 0;
      for (const it of items) {
        const spanned = ts.slice(it.start, it.start + it.span);
        if (!spanned.some((s) => s.t.kind === "fr")) continue;
        fraction = Math.max(fraction, frSize(spanned, it.size - gap * (it.span - 1)));
      }
    }
    for (const s of flex) s.base = Math.max(s.base, fraction * frOf(s));
  }
  return ts.map((s) => s.base);
}

interface GridSizes {
  cells: GridCell[];
  cols: number[];
  rows: number[];
  colGap: number;
  rowGap: number;
  width: number;
  height: number;
}

function gridItemWidth(doc: Document, c: SceneNode, areaW: number, ctx?: LayoutCtx): number {
  if (typeof c.width === "number") return c.width;
  if (c.width === "fill") return areaW;
  if (c.type === "text") return intrinsicText(doc, c, undefined, ctx).w;
  return preferred(doc, c, undefined, undefined, ctx).w;
}

function gridItemHeight(doc: Document, c: SceneNode, w: number, areaH: number | undefined, ctx?: LayoutCtx): number {
  if (typeof c.height === "number") return c.height;
  if (c.height === "fill" && areaH !== undefined) return areaH;
  if (c.type === "text") return intrinsicText(doc, c, w, ctx).h;
  return preferred(doc, c, { maxW: w }, { w }, ctx).h;
}

function gridSizes(doc: Document, n: GridFrame, availW: number | undefined, availH: number | undefined, ctx?: LayoutCtx): GridSizes {
  const mode = modeOf(doc, n);
  const l = n.layout;
  const gap = gapOf(doc, n);
  const colGap = l.columnGap === undefined ? gap : lengthOr(doc, l.columnGap, mode, 0);
  const rowGap = l.rowGap === undefined ? gap : lengthOr(doc, l.rowGap, mode, 0);
  const explicitCols = (l.columns ?? ["1fr"]).map((v) => trackOf(doc, v, mode));
  const explicitRows = (l.rows ?? []).map((v) => trackOf(doc, v, mode));
  const { cells, cols: nCols, rows: nRows } = gridCells(flowItems(doc, n), explicitCols.length);
  const colTracks: Track[] = Array.from({ length: nCols }, (_, i) => explicitCols[i] ?? { kind: "hug" });
  const rowTracks: Track[] = Array.from({ length: Math.max(nRows, explicitRows.length) }, (_, i) => explicitRows[i] ?? { kind: "hug" });
  const cols = sizeTracks(
    colTracks,
    colGap,
    availW,
    cells.map((c) => ({ start: c.col, span: c.colSpan, size: typeof c.n.width === "number" ? c.n.width : c.n.type === "text" ? intrinsicText(doc, c.n, undefined, ctx).w : preferred(doc, c.n, undefined, undefined, ctx).w })),
  );
  const spanSize = (sizes: number[], start: number, span: number, g: number) => sizes.slice(start, start + span).reduce((s, v) => s + v, 0) + g * (span - 1);
  const rows = sizeTracks(
    rowTracks,
    rowGap,
    availH,
    cells.map((c) => {
      const w = gridItemWidth(doc, c.n, spanSize(cols, c.col, c.colSpan, colGap), ctx);
      return { start: c.row, span: c.rowSpan, size: gridItemHeight(doc, c.n, w, undefined, ctx) };
    }),
  );
  const total = (sizes: number[], g: number) => sizes.reduce((s, v) => s + v, 0) + g * Math.max(0, sizes.length - 1);
  return { cells, cols, rows, colGap, rowGap, width: total(cols, colGap), height: total(rows, rowGap) };
}

interface GridFrameGeometry {
  g: GridSizes;
  pt: number;
  pl: number;
  colX: number[];
  rowY: number[];
  colGap: number;
}

function gridFrameGeometry(doc: Document, n: GridFrame, frameW: number, frameH: number, ctx?: LayoutCtx): GridFrameGeometry {
  const [pt, pr, pb, pl] = padOf(doc, n, n.layout.padding);
  const innerW = Math.max(0, frameW - pl - pr);
  const innerH = Math.max(0, frameH - pt - pb);
  const definiteH = typeof n.height === "number" || n.height === "fill";
  const g = gridSizes(doc, n, innerW, definiteH ? innerH : undefined, ctx);
  const spare = innerW - g.width;
  let x0 = 0;
  let colGap = g.colGap;
  const justify = n.layout.justify;
  if (justify === "center") x0 = spare / 2;
  else if (justify === "end") x0 = spare;
  else if (justify === "between" && g.cols.length > 1 && spare > 0) colGap += spare / (g.cols.length - 1);
  const starts = (sizes: number[], g0: number, gp: number) => {
    const out: number[] = [];
    let cur = g0;
    for (const v of sizes) {
      out.push(cur);
      cur += v + gp;
    }
    return out;
  };
  return { g, pt, pl, colX: starts(g.cols, x0, colGap), rowY: starts(g.rows, 0, g.rowGap), colGap };
}

export interface GridTrackBox {
  start: number;
  size: number;
  label: string;
  explicit: boolean;
}

export interface GridArea {
  column: number;
  row: number;
  columnSpan: number;
  rowSpan: number;
}

export interface GridGeometry {
  columns: GridTrackBox[];
  rows: GridTrackBox[];
  columnGap: number;
  rowGap: number;
  areas: Record<string, GridArea>;
}

const trackLabel = (v: number | string | undefined) => (v === undefined ? "hug" : typeof v === "number" ? String(Math.round(v * 100) / 100) : v);

export function gridGeometry(doc: Document, id: string, size: { width: number; height: number }, shown?: Node): GridGeometry | null {
  const n = shown ?? doc.nodes[id];
  if (!n || !hasGrid(n)) return null;
  const { g, pt, pl, colX, rowY, colGap } = gridFrameGeometry(doc, n, size.width, size.height);
  const declaredCols = n.layout.columns ?? ["1fr"];
  const declaredRows = n.layout.rows ?? [];
  const areas: Record<string, GridArea> = {};
  for (const c of g.cells) areas[c.n.id] = { column: c.col + 1, row: c.row + 1, columnSpan: c.colSpan, rowSpan: c.rowSpan };
  return {
    columns: g.cols.map((s, i) => ({ start: pl + colX[i]!, size: s, label: trackLabel(declaredCols[i]), explicit: i < declaredCols.length })),
    rows: g.rows.map((s, i) => ({ start: pt + rowY[i]!, size: s, label: trackLabel(declaredRows[i]), explicit: i < declaredRows.length })),
    columnGap: colGap,
    rowGap: g.rowGap,
    areas,
  };
}

function placeGridFrame(doc: Document, n: GridFrame, absX: number, absY: number, frameW: number, frameH: number, out: Place[], ctx?: LayoutCtx): void {
  out.push({ id: n.id, x: absX, y: absY, w: frameW, h: frameH, rotation: n.rotation });
  const { g, pt, pl, colX, rowY, colGap } = gridFrameGeometry(doc, n, frameW, frameH, ctx);
  const align = n.layout.align;
  const offset = (spareCell: number) => (align === "center" ? spareCell / 2 : align === "end" ? spareCell : 0);
  for (const c of g.cells) {
    const areaW = g.cols.slice(c.col, c.col + c.colSpan).reduce((s, v) => s + v, 0) + colGap * (c.colSpan - 1);
    const areaH = g.rows.slice(c.row, c.row + c.rowSpan).reduce((s, v) => s + v, 0) + g.rowGap * (c.rowSpan - 1);
    const w = Math.max(0, gridItemWidth(doc, c.n, areaW, ctx));
    const h = Math.max(0, gridItemHeight(doc, c.n, w, areaH, ctx));
    const x = pl + colX[c.col]! + (c.n.width === "fill" ? 0 : offset(areaW - w));
    const y = pt + rowY[c.row]! + (c.n.height === "fill" ? 0 : offset(areaH - h));
    placeSized(doc, c.n, absX + x, absY + y, w, h, out, ctx);
  }
  for (const id of n.children) {
    const child = doc.nodes[id];
    if (!child || !isScene(child) || child.visible === false || variantHidden(doc, child) || child.type === "connector" || !ignoresLayout(child)) continue;
    placeTree(doc, id, absX + borderInset(doc, n) + child.x, absY + borderInset(doc, n) + child.y, out, { w: frameW, h: frameH }, ctx);
  }
  for (const c of n.children) {
    const child = doc.nodes[c];
    if (child?.type === "connector") placeTree(doc, c, absX, absY, out, undefined, ctx);
  }
}

function placeTree(doc: Document, id: string, absX: number, absY: number, out: Place[], parentInner?: WH, ctx?: LayoutCtx): void {
  const n = doc.nodes[id];
  if (!n || n.type === "page" || n.type === "sprite_layer") {
    if (n?.type === "page") {
      for (const c of n.children) placeTree(doc, c, 0, 0, out, undefined, ctx);
    }
    return;
  }
  if (n.type === "connector") {
    out.push({ id, x: absX + n.x, y: absY + n.y, w: typeof n.width === "number" ? n.width : 0, h: typeof n.height === "number" ? n.height : 0, rotation: 0 });
    return;
  }

  if (hasFlow(n) || hasGrid(n)) {
    const pref = preferred(doc, n, parentInner ? { maxW: parentInner.w, maxH: parentInner.h } : undefined, undefined, ctx);
    const frameW = sizeNum(n.width) ?? (n.width === "fill" && parentInner ? parentInner.w : pref.w);
    const frameH = sizeNum(n.height) ?? (n.height === "fill" && parentInner ? parentInner.h : pref.h);
    if (hasGrid(n)) placeGridFrame(doc, n, absX, absY, frameW, frameH, out, ctx);
    else placeFlowFrame(doc, n, absX, absY, frameW, frameH, out, ctx);
    return;
  }

  const pref = preferred(doc, n, parentInner ? { maxW: parentInner.w, maxH: parentInner.h } : undefined, undefined, ctx);
  let w = sizeNum(n.width) ?? (n.width === "fill" && parentInner ? parentInner.w : pref.w);
  let h = sizeNum(n.height) ?? (n.height === "fill" && parentInner ? parentInner.h : pref.h);
  if (n.type === "text") {
    const t = intrinsicText(doc, n, typeof n.width === "number" ? n.width : parentInner?.w, ctx);
    if (n.width === "hug") w = t.w;
    if (n.height === "hug") h = t.h;
  }
  const rotation = n.type === "group" ? 0 : n.rotation;
  out.push({ id, x: absX, y: absY, w, h, rotation });

  if (isContainer(n)) {
    const b = borderInset(doc, n);
    for (const c of n.children) {
      const child = doc.nodes[c];
      if (!child) continue;
      if (child.type === "connector") {
        placeTree(doc, c, absX, absY, out, undefined, ctx);
        continue;
      }
      if (!isScene(child)) continue;
      placeTree(doc, c, absX + b + child.x, absY + b + child.y, out, undefined, ctx);
    }
  }
}

export interface LayoutOptions {
  rootId?: string;
  ids?: readonly string[];
  measureWidth?: TextWidthMeasurer;
}

function subtreeIds(doc: Document, rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  const walk = (id: string) => {
    const n = doc.nodes[id];
    if (!isContainer(n)) return;
    for (const c of n.children) {
      out.add(c);
      walk(c);
    }
  };
  walk(rootId);
  return out;
}

function pageIdOf(doc: Document, id: string): string | undefined {
  let cur: Node | undefined = doc.nodes[id];
  while (cur) {
    if (cur.type === "page") return cur.id;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return firstPage(doc)?.id;
}

export function layout(rawDoc: Document, opts: LayoutOptions = {}): Record<string, LayoutBox> {
  const doc = resolveResponsiveDoc(rawDoc);
  if (opts.rootId && !doc.nodes[opts.rootId]) throw new Error(`node "${opts.rootId}" does not exist`);
  const ctx: LayoutCtx | undefined = opts.measureWidth ? { measureWidth: opts.measureWidth, cache: new Map() } : undefined;
  const placed: Place[] = [];
  const pageIds = new Set<string | undefined>();
  if (opts.rootId) pageIds.add(doc.nodes[opts.rootId]?.type === "page" ? opts.rootId : pageIdOf(doc, opts.rootId));
  else if (opts.ids?.some((id) => doc.nodes[id])) {
    for (const id of opts.ids) if (doc.nodes[id]) pageIds.add(doc.nodes[id]!.type === "page" ? id : pageIdOf(doc, id));
  } else pageIds.add(firstPage(doc)?.id);
  for (const pageId of pageIds) {
    for (const id of pageRoots(doc, pageId)) {
      const n = doc.nodes[id];
      if (!n || n.type === "page" || !isScene(n)) continue;
      placeTree(doc, id, n.x, n.y, placed, undefined, ctx);
    }
  }

  let keep: Set<string> | null = null;
  if (opts.rootId) keep = subtreeIds(doc, opts.rootId);
  if (opts.ids) {
    const ids = new Set(opts.ids);
    keep = keep ? new Set([...keep].filter((id) => ids.has(id))) : ids;
  }

  const shown = keep ? placed.filter((p) => keep.has(p.id)) : placed;
  let byId: Map<string, Place> | undefined;
  const perspOf = (id: string): PerspectiveOrigin | undefined => {
    let cur = doc.nodes[id]?.parentId ?? null;
    while (cur) {
      const anc = doc.nodes[cur];
      if (!anc) break;
      if (anc.type === "frame" && anc.perspective && anc.perspective > 0) {
        if (!byId) byId = new Map(placed.map((p) => [p.id, p]));
        const ap = byId.get(anc.id);
        if (ap) return { d: anc.perspective, cx: round4(ap.x + ap.w / 2), cy: round4(ap.y + ap.h / 2) };
        return undefined;
      }
      cur = anc.parentId;
    }
    return undefined;
  };
  return Object.fromEntries(
    shown.map((p): [string, LayoutBox] => {
      const n = doc.nodes[p.id];
      const rx = n && "rotateX" in n ? (n.rotateX ?? 0) : 0;
      const ry = n && "rotateY" in n ? (n.rotateY ?? 0) : 0;
      const tz = n && "translateZ" in n ? (n.translateZ ?? 0) : 0;
      return [p.id, boxAt(p.x, p.y, p.w, p.h, p.rotation, rx, ry, tz, rx || ry || tz ? perspOf(p.id) : undefined)];
    }),
  );
}
