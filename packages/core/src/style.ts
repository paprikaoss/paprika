import {
  ignoresLayout,
  listShadows,
  resolveAsset,
  type BlendMode,
  type ConnectorNode,
  type Document,
  type Gradient,
  type Layout,
  type Node,
  type PaintLayer,
  type PathNode,
  type ShadowSpec,
  type ShapeNode,
  type TextNode,
  type TextRun,
  type Size,
  type Stroke,
  type StrokePosition,
  type StrokeStyle,
  type TokenTypeName,
  isOval,
  contourPathOf,
  type ContourPath,
  type FrameNode,
  type GridPlace,
} from "./schema.js";
import { variantHidden } from "./component.js";
import { resolveResponsiveNode } from "./responsive.js";
import { NOTE_FOLD_FILL, shapeOutline, shapePadding } from "./diagram.js";
import { dataUriDimensions, NOISE_TILE_SIZE, noiseDataURI } from "./noise.js";
import { halftoneDataURI, halftoneLattice, meshDataURI, warpDataURI, type RgbaColor } from "./procedural.js";
import { parseColor } from "./lint.js";
import { parseShadowToken } from "./shadowToken.js";
import { sketchPath, sketchSeed } from "./sketch.js";
import { calcToCSSVars, colorMixToCSSVars, evalCalcExpr, expandColorMixRefs, isCalcExpr, isColorMixExpr } from "./tokenExpr.js";

export type CSS = Record<string, string | number>;

export function modeOf(doc: Document, node: Node | undefined): string | undefined {
  for (let n = node, depth = 0; n && depth < 1000; n = n.parentId ? doc.nodes[n.parentId] : undefined, depth++) {
    if ((n.type === "frame" || n.type === "page") && n.mode) return n.mode;
  }
  return undefined;
}

export function tokenValue(doc: Document, name: string, mode?: string): string | number | undefined {
  const m = mode && doc.modes && Object.hasOwn(doc.modes, mode) ? doc.modes[mode]! : undefined;
  if (m && Object.hasOwn(m, name)) return m[name];
  return Object.hasOwn(doc.tokens, name) ? doc.tokens[name] : undefined;
}

function resolveValueAt(doc: Document, v: string | number | undefined, mode: string | undefined, depth: number): string | number | undefined {
  let cur: string | number | undefined = v;
  let hops = depth;
  for (; hops < 8 && typeof cur === "string" && cur.startsWith("$"); hops++) {
    const next = tokenValue(doc, cur.slice(1), mode);
    if (next === undefined) return cur;
    cur = next;
  }
  if (typeof cur === "string" && hops < 8) {
    if (isCalcExpr(cur)) {
      const evaluated = evalCalcExpr(cur, (name) => {
        const r = resolveValueAt(doc, `$${name}`, mode, hops + 1);
        return typeof r === "number" && Number.isFinite(r) ? r : undefined;
      });
      if (evaluated !== undefined) return evaluated;
    } else if (isColorMixExpr(cur) && cur.includes("$")) {
      const expanded = expandColorMixRefs(cur, (name) => {
        const r = resolveValueAt(doc, `$${name}`, mode, hops + 1);
        return typeof r === "string" && !r.startsWith("$") ? r : undefined;
      });
      if (expanded !== undefined) return expanded;
    }
  }
  return cur;
}

export function resolveValue<T extends string | number | undefined>(doc: Document, v: T, mode?: string): T | string | number {
  return resolveValueAt(doc, v, mode, 0) as T | string | number;
}

export function resolveLength(doc: Document, v: number | string | undefined, mode?: string): number | undefined {
  if (typeof v !== "number" && typeof v !== "string") return undefined;
  const r = typeof v === "number" ? v : resolveValue(doc, v, mode);
  return typeof r === "number" && Number.isFinite(r) ? r : undefined;
}

export function tokenTypeOf(doc: Document, name: string, depth = 0): TokenTypeName | undefined {
  if (depth > 8) return;
  const direct = doc.tokenMeta?.[name]?.type;
  if (direct) return direct;
  const base = Object.hasOwn(doc.tokens, name) ? doc.tokens[name] : undefined;
  if (typeof base === "string" && base.startsWith("$")) return tokenTypeOf(doc, base.slice(1), depth + 1);
  return;
}

export function shadowsOf(doc: Document, shadow: ShadowSpec | readonly ShadowSpec[] | string | undefined | null, mode?: string): ShadowSpec[] {
  if (typeof shadow !== "string") return listShadows(shadow);
  const r = resolveValue(doc, shadow, mode);
  if (typeof r !== "string" || r.startsWith("$")) return [];
  return parsedShadowList(doc, r);
}

function parsedShadowList(doc: Document, text: string): ShadowSpec[] {
  const parsed = parseShadowToken(text, doc);
  return "shadows" in parsed ? parsed.shadows : [];
}

export function nodeShadows(doc: Document, n: Node): ShadowSpec[] {
  return "shadow" in n ? shadowsOf(doc, n.shadow, modeOf(doc, n)) : [];
}

export function resolvedFontFamily(doc: Document, v: string, mode?: string): string {
  const r = resolveValue(doc, v, mode);
  return typeof r === "string" ? r : v;
}

export function resolvedFontWeight(doc: Document, v: number | string, mode?: string): number {
  if (typeof v === "number") return v;
  const r = resolveValue(doc, v, mode);
  return typeof r === "number" ? r : 400;
}

const GENERIC_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji", "fangsong"]);
const SERIF_NAME = /(^|[\s-])(serif|georgia|times|garamond|palatino|merriweather|playfair|lora|cambria|baskerville|didot|bodoni|caslon|charter)/i;
const MONO_NAME = /mono|code|courier|consolas|menlo|monaco/i;

function splitFamilies(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of list) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function withGenericFamily(list: string): string {
  const parts = splitFamilies(list);
  if (parts.some((p) => GENERIC_FAMILIES.has(p.toLowerCase()))) return list;
  const names = parts.filter((p) => !p.startsWith("var(")).join(" ");
  const generic = MONO_NAME.test(names) ? "monospace" : SERIF_NAME.test(names) && !/sans/i.test(names) ? "serif" : "sans-serif";
  return list.trim() ? `${list}, ${generic}` : generic;
}

function fontFamilyCSS(doc: Document, v: string, mode: string | undefined, vars: boolean | undefined): string {
  if (vars && v.startsWith("$") && isKnownToken(doc, v.slice(1))) {
    const type = tokenTypeOf(doc, v.slice(1));
    const raw = tokenValue(doc, v.slice(1), mode);
    if (type === "fontFamily" || (type === undefined && typeof raw === "string")) {
      const resolved = resolvedFontFamily(doc, v, mode);
      return `var(${cssVarName(v.slice(1))})${withGenericFamily(resolved).slice(resolved.length)}`;
    }
  }
  return withGenericFamily(resolvedFontFamily(doc, v, mode));
}

function fontWeightCSS(doc: Document, v: number | string, mode: string | undefined, vars: boolean | undefined): string | number {
  if (vars && typeof v === "string" && v.startsWith("$") && isKnownToken(doc, v.slice(1)) && tokenTypeOf(doc, v.slice(1)) === "fontWeight") {
    return `var(${cssVarName(v.slice(1))})`;
  }
  return resolvedFontWeight(doc, v, mode);
}

function lengthCSS(doc: Document, v: number | string, mode: string | undefined, vars: boolean | undefined, unit: "px" | "num"): string | number {
  if (vars && typeof v === "string" && v.startsWith("$") && isKnownToken(doc, v.slice(1))) {
    const ref = `var(${cssVarName(v.slice(1))})`;
    if (unit === "num" && tokenTypeOf(doc, v.slice(1)) === "lineHeight") return ref;
    return unit === "num" ? `calc(${ref} / 1px)` : ref;
  }
  const n = resolveLength(doc, v, mode);
  if (n === undefined) return typeof v === "string" ? v : unit === "px" ? "0px" : 0;
  return unit === "px" ? px(n) : n;
}

export function cssVarName(token: string): string {
  return `--${token.replace(/[\\.]/g, "\\$&")}`;
}

const isKnownToken = (doc: Document, name: string) =>
  Object.hasOwn(doc.tokens, name) || Object.values(doc.modes ?? {}).some((m) => Object.hasOwn(m, name));

function paintValue(doc: Document, v: string | number, mode: string | undefined, vars: boolean | undefined): string | number {
  if (vars && typeof v === "string" && v.startsWith("$") && isKnownToken(doc, v.slice(1))) return `var(${cssVarName(v.slice(1))})`;
  const resolved = resolveValue(doc, v, mode);
  return typeof resolved === "string" ? cssValue(resolved) : resolved;
}

function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function nodeBlendMode(node: Node): BlendMode | undefined {
  if (!("blendMode" in node) || !node.blendMode || node.blendMode === "normal") return undefined;
  return node.blendMode;
}

export function hasExplicitFills(node: Node): boolean {
  return "fills" in node && Array.isArray(node.fills) && node.fills.length > 0;
}

export function nodeFills(node: Node): PaintLayer[] {
  if (hasExplicitFills(node)) return (node as { fills: PaintLayer[] }).fills;
  const g = nodeGradient(node);
  if (g) return [{ kind: "gradient", gradient: g, opacity: 1, blendMode: "normal", visible: true }];
  if ("fill" in node && node.fill) return [{ kind: "solid", color: node.fill, opacity: 1, blendMode: "normal", visible: true }];
  return [];
}

export function visibleFills(node: Node): PaintLayer[] {
  return nodeFills(node).filter((l) => l.visible !== false);
}

export function nodeGradient(node: Node): Gradient | undefined {
  if (node.type === "group" || node.type === "connector" || node.type === "sprite_layer") return undefined;
  return node.gradient;
}

function colorWithOpacity(doc: Document, color: string, opacity: number, mode: string | undefined, vars: boolean | undefined): string {
  const c = String(paintValue(doc, color, mode, vars));
  if (opacity >= 1) return c;
  if (opacity <= 0) return "transparent";
  return `color-mix(in srgb, ${c} ${round(opacity * 100)}%, transparent)`;
}

function gradientStopsCSS(doc: Document, g: Gradient, mode: string | undefined, vars: boolean | undefined, opacity = 1): string {
  return [...g.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${colorWithOpacity(doc, s.color, opacity, mode, vars)} ${round(s.offset * 100)}%`)
    .join(", ");
}

export function gradientCSS(doc: Document, g: Gradient, mode: string | undefined, vars?: boolean, opacity = 1): string {
  const stops = gradientStopsCSS(doc, g, mode, vars, opacity);
  const angle = round(g.angle);
  const cx = round(g.cx * 100);
  const cy = round(g.cy * 100);
  if (g.type === "radial") return `radial-gradient(ellipse ${round(g.radius * 100)}% ${round(g.radius * 100)}% at ${cx}% ${cy}%, ${stops})`;
  if (g.type === "conic") return `conic-gradient(from ${angle}deg at ${cx}% ${cy}%, ${stops})`;
  return `linear-gradient(${angle}deg, ${stops})`;
}

function cssUrl(src: string): string {
  return `url("${src.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, "")}")`;
}

function resolveLayerRgba(doc: Document, color: string, mode: string | undefined): RgbaColor {
  const css = String(resolveValue(doc, color, mode));
  const parsed = parseColor(css);
  return parsed ?? { r: 0, g: 0, b: 0, a: 1 };
}

function proceduralLayerRender(
  doc: Document,
  layer: Extract<PaintLayer, { kind: "mesh" | "halftone" | "warp" }>,
  mode: string | undefined,
  opacity: number,
): { uri: string; tiled: boolean; tileSize: number } | undefined {
  if (layer.kind === "mesh") {
    const pts = layer.points.map((p) => ({ x: p.x, y: p.y, color: resolveLayerRgba(doc, p.color, mode) }));
    const uri = meshDataURI(pts, layer.smoothness ?? 2, opacity);
    return uri ? { uri, tiled: false, tileSize: 0 } : undefined;
  }
  if (layer.kind === "halftone") {
    const fg = resolveLayerRgba(doc, layer.color ?? "#000000", mode);
    const bg = layer.background !== undefined ? resolveLayerRgba(doc, layer.background, mode) : null;
    const angle = layer.angle ?? 45;
    const uri = halftoneDataURI(fg, bg, layer.shape ?? "dot", layer.density ?? 0.45, angle, opacity);
    if (!uri) return undefined;
    const { scale } = halftoneLattice(angle);
    return { uri, tiled: true, tileSize: round((layer.size ?? 12) * scale) };
  }
  const cols = layer.colors.map((c) => resolveLayerRgba(doc, c, mode));
  const uri = warpDataURI(cols, layer.style ?? "fluid", layer.amplitude ?? 0.45, layer.frequency ?? 2, layer.seed ?? 1, opacity);
  return uri ? { uri, tiled: false, tileSize: 0 } : undefined;
}

export interface FillsCSSResult {
  backgroundImage: string;
  backgroundBlendMode?: string;
  backgroundSize?: string;
  backgroundRepeat?: string;
  backgroundPosition?: string;
}

export function fillsCSS(
  doc: Document,
  fills: readonly PaintLayer[],
  mode: string | undefined,
  vars?: boolean,
): FillsCSSResult | undefined {
  const vis = fills.filter((l) => l.visible !== false);
  if (vis.length === 0) return undefined;
  const rev = [...vis].reverse();
  const images: string[] = [];
  const modes: string[] = [];
  const sizes: string[] = [];
  const repeats: string[] = [];
  const positions: string[] = [];
  let hasImageOrNoise = false;
  let hasBlend = false;
  for (const layer of rev) {
    const op = layer.opacity ?? 1;
    const bm = layer.blendMode ?? "normal";
    if (layer.kind === "solid") {
      const c = colorWithOpacity(doc, layer.color, op, mode, vars);
      images.push(`linear-gradient(${c}, ${c})`);
      sizes.push("100% 100%");
      repeats.push("no-repeat");
      positions.push("0 0");
    } else if (layer.kind === "gradient") {
      images.push(gradientCSS(doc, layer.gradient, mode, vars, op));
      sizes.push("100% 100%");
      repeats.push("no-repeat");
      positions.push("0 0");
    } else if (layer.kind === "image") {
      const resolved = resolveAsset(doc, layer.src);
      if (!resolved) continue;
      hasImageOrNoise = true;
      images.push(cssUrl(resolved));
      if (layer.fit === "tile") {
        sizes.push(layer.tileSize !== undefined ? `${round(layer.tileSize)}px auto` : "auto");
        repeats.push("repeat");
        positions.push("0 0");
      } else {
        sizes.push(layer.fit === "contain" ? "contain" : "cover");
        repeats.push("no-repeat");
        positions.push("center");
      }
    } else if (layer.kind === "noise") {
      const uri = noiseDataURI(layer.amount, layer.monochrome, layer.seed, op);
      if (!uri) continue;
      hasImageOrNoise = true;
      const tile = round(NOISE_TILE_SIZE * layer.scale);
      images.push(`url("${uri}")`);
      sizes.push(`${tile}px ${tile}px`);
      repeats.push("repeat");
      positions.push("0 0");
    } else if (layer.kind === "mesh" || layer.kind === "halftone" || layer.kind === "warp") {
      const pr = proceduralLayerRender(doc, layer, mode, op);
      if (!pr) continue;
      hasImageOrNoise = true;
      images.push(`url("${pr.uri}")`);
      if (pr.tiled) {
        sizes.push(`${pr.tileSize}px ${pr.tileSize}px`);
        repeats.push("repeat");
      } else {
        sizes.push("100% 100%");
        repeats.push("no-repeat");
      }
      positions.push("0 0");
    }
    if (bm !== "normal") hasBlend = true;
    modes.push(bm);
  }
  if (images.length === 0) return undefined;
  const out: FillsCSSResult = { backgroundImage: images.join(", ") };
  if (hasBlend) out.backgroundBlendMode = modes.join(", ");
  if (hasImageOrNoise) {
    out.backgroundSize = sizes.join(", ");
    out.backgroundRepeat = repeats.join(", ");
    out.backgroundPosition = positions.join(", ");
  }
  return out;
}

export function gradientLine(angle: number, w: number, h: number): { x1: number; y1: number; x2: number; y2: number } {
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const tx = dx === 0 ? Infinity : w / 2 / Math.abs(dx);
  const ty = dy === 0 ? Infinity : h / 2 / Math.abs(dy);
  const t = Math.min(tx, ty);
  return {
    x1: (w / 2 - dx * t) / w,
    y1: (h / 2 - dy * t) / h,
    x2: (w / 2 + dx * t) / w,
    y2: (h / 2 + dy * t) / h,
  };
}

function gradientStopXML(doc: Document, g: Gradient, mode: string | undefined, vars: boolean | undefined): string {
  return [...g.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `<stop offset="${round(s.offset * 100)}%" stop-color="${xmlEscape(String(paintValue(doc, s.color, mode, vars)))}"/>`)
    .join("");
}

export function svgGradientDef(doc: Document, g: Gradient, id: string, w: number, h: number, mode: string | undefined, vars?: boolean): string {
  const stops = gradientStopXML(doc, g, mode, vars);
  const bw = w > 0 ? w : 1;
  const bh = h > 0 ? h : 1;
  const line = gradientLine(g.angle, bw, bh);
  return g.type === "linear"
    ? `<linearGradient id="${id}" gradientUnits="objectBoundingBox" x1="${round(line.x1)}" y1="${round(line.y1)}" x2="${round(line.x2)}" y2="${round(line.y2)}">${stops}</linearGradient>`
    : `<radialGradient id="${id}" gradientUnits="objectBoundingBox" cx="${round(g.cx)}" cy="${round(g.cy)}" r="${round(g.radius)}">${stops}</radialGradient>`;
}

export function svgImagePatternDef(
  doc: Document,
  layer: Extract<PaintLayer, { kind: "image" | "noise" | "mesh" | "halftone" | "warp" }>,
  id: string,
  w: number,
  h: number,
  mode?: string,
): string | undefined {
  if (layer.kind === "noise") {
    const uri = noiseDataURI(layer.amount, layer.monochrome, layer.seed, layer.opacity ?? 1);
    if (!uri) return undefined;
    const tile = round(NOISE_TILE_SIZE * layer.scale);
    return `<pattern id="${id}" width="${tile}" height="${tile}" patternUnits="userSpaceOnUse"><image href="${uri}" width="${tile}" height="${tile}" preserveAspectRatio="none"/></pattern>`;
  }
  if (layer.kind === "mesh" || layer.kind === "halftone" || layer.kind === "warp") {
    const pr = proceduralLayerRender(doc, layer, mode, layer.opacity ?? 1);
    if (!pr) return undefined;
    if (pr.tiled) {
      return `<pattern id="${id}" width="${pr.tileSize}" height="${pr.tileSize}" patternUnits="userSpaceOnUse"><image href="${pr.uri}" width="${pr.tileSize}" height="${pr.tileSize}" preserveAspectRatio="none"/></pattern>`;
    }
    const bw = round(w > 0 ? w : 1);
    const bh = round(h > 0 ? h : 1);
    return `<pattern id="${id}" width="${bw}" height="${bh}" patternUnits="userSpaceOnUse"><image href="${pr.uri}" width="${bw}" height="${bh}" preserveAspectRatio="none"/></pattern>`;
  }
  const resolved = resolveAsset(doc, layer.src);
  if (!resolved) return undefined;
  const href = xmlEscape(resolved);
  if (layer.fit === "tile") {
    const dims = dataUriDimensions(resolved);
    const tw = layer.tileSize ?? (dims ? dims[0] : 64);
    const th = layer.tileSize !== undefined ? (dims ? (layer.tileSize * dims[1]) / dims[0] : layer.tileSize) : (dims ? dims[1] : 64);
    return `<pattern id="${id}" width="${round(tw)}" height="${round(th)}" patternUnits="userSpaceOnUse"><image href="${href}" width="${round(tw)}" height="${round(th)}" preserveAspectRatio="none"/></pattern>`;
  }
  const bw = round(w > 0 ? w : 1);
  const bh = round(h > 0 ? h : 1);
  const par = layer.fit === "contain" ? "xMidYMid meet" : "xMidYMid slice";
  return `<pattern id="${id}" width="${bw}" height="${bh}" patternUnits="userSpaceOnUse"><image href="${href}" width="${bw}" height="${bh}" preserveAspectRatio="${par}"/></pattern>`;
}

export function svgFillsInner(
  doc: Document,
  node: Node,
  w: number,
  h: number,
  pathD: string,
  fillRule?: string,
  vars?: boolean,
  prefix?: string,
): { fill: string; inner: string } | undefined {
  if (!hasExplicitFills(node)) return undefined;
  const vis = visibleFills(node);
  if (vis.length === 0) return { fill: "none", inner: "" };
  const mode = modeOf(doc, node);
  const baseId = xmlEscape(prefix ?? `paprika-f-${node.id}`);
  const dEsc = xmlEscape(pathD);
  const frAttr = fillRule ? ` fill-rule="${fillRule}"` : "";
  let defs = "";
  let body = "";
  let hasBlend = false;
  vis.forEach((layer, idx) => {
    const op = layer.opacity ?? 1;
    const bm = layer.blendMode ?? "normal";
    if (bm !== "normal") hasBlend = true;
    const opAttr = op < 1 ? ` fill-opacity="${round(op)}"` : "";
    const bmAttr = bm !== "normal" ? ` style="mix-blend-mode:${bm}"` : "";
    if (layer.kind === "solid") {
      const c = xmlEscape(String(paintValue(doc, layer.color, mode, vars)));
      body += `<path d="${dEsc}" fill="${c}"${frAttr}${opAttr}${bmAttr}/>`;
      return;
    }
    if (layer.kind === "image" || layer.kind === "noise" || layer.kind === "mesh" || layer.kind === "halftone" || layer.kind === "warp") {
      const pid = `${baseId}-p-${idx}`;
      const def = svgImagePatternDef(doc, layer, pid, w, h, mode);
      if (!def) return;
      defs += def;
      const layerOp = layer.kind === "image" ? opAttr : "";
      body += `<path d="${dEsc}" fill="url(#${pid})"${frAttr}${layerOp}${bmAttr}/>`;
      return;
    }
    const g = layer.gradient;
    if (g.type === "linear" || g.type === "radial") {
      const gid = `${baseId}-${idx}`;
      defs += svgGradientDef(doc, g, gid, w, h, mode, vars);
      body += `<path d="${dEsc}" fill="url(#${gid})"${frAttr}${opAttr}${bmAttr}/>`;
      return;
    }
    const maskId = `${baseId}-m-${idx}`;
    defs += `<mask id="${maskId}"><path d="${dEsc}" fill="white"${frAttr}/></mask>`;
    const css = xmlEscape(gradientCSS(doc, g, mode, vars, op));
    body += `<foreignObject x="0" y="0" width="100%" height="100%" mask="url(#${maskId})"${bmAttr}><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:${css}"></div></foreignObject>`;
  });
  const layers = hasBlend ? `<g style="isolation:isolate">${body}</g>` : body;
  return { fill: "none", inner: `${defs ? `<defs>${defs}</defs>` : ""}${layers}` };
}

export function svgGradientInner(doc: Document, node: Node, w: number, h: number, vars?: boolean): { fill: string; inner: string } | undefined {
  const g = nodeGradient(node);
  if (!g) return undefined;
  const mode = modeOf(doc, node);
  const id = xmlEscape(`paprika-g-${node.id}`);
  if (g.type === "linear" || g.type === "radial") {
    const el = svgGradientDef(doc, g, id, w, h, mode, vars);
    return { fill: `url(#${id})`, inner: `<defs>${el}</defs>` };
  }
  const css = xmlEscape(gradientCSS(doc, g, mode, vars));
  const maskId = xmlEscape(`paprika-gm-${node.id}`);
  let mask = "";
  let maskAttr = "";
  if (node.type === "path") {
    const pd = node.handDrawn ? sketchPath(node.d, sketchSeed(node.id), node.roughness) : node.d;
    mask = `<mask id="${maskId}"><path d="${xmlEscape(pd)}" fill="white" fill-rule="${node.fillRule}"/></mask>`;
    maskAttr = ` mask="url(#${maskId})"`;
  } else if (node.type === "shape") {
    const radius = resolveLength(doc, node.radius, mode) ?? 0;
    const sw = node.stroke ? (resolveLength(doc, node.stroke.width, mode) ?? 0) : 0;
    const o = shapeOutline({ ...node, radius, stroke: node.stroke ? { ...node.stroke, width: sw } : undefined });
    const sd = node.handDrawn ? sketchPath(o.d, sketchSeed(node.id), node.roughness) : o.d;
    mask = `<mask id="${maskId}"><path d="${xmlEscape(sd)}" fill="white"/></mask>`;
    maskAttr = ` mask="url(#${maskId})"`;
  } else if (isOval(node)) {
    mask = `<mask id="${maskId}"><ellipse cx="50%" cy="50%" rx="50%" ry="50%" fill="white"/></mask>`;
    maskAttr = ` mask="url(#${maskId})"`;
  }
  const under = `<foreignObject x="0" y="0" width="100%" height="100%"${maskAttr}><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:${css}"></div></foreignObject>`;
  return { fill: "none", inner: `${mask ? `<defs>${mask}</defs>` : ""}${under}` };
}

export function cssValue(v: string): string {
  return v.replace(/[<>{};\\]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
}

function tokenDecls(doc: Document, tokens: Record<string, string | number>): string {
  return Object.entries(tokens)
    .map(([k, v]) => {
      const type = doc.tokenMeta?.[k]?.type;
      const shadow = type === "shadow" && typeof v === "string" && !v.startsWith("$") ? parsedShadowList(doc, v) : undefined;
      const value = shadow
        ? shadow.length
          ? shadowBoxes(doc, shadow, undefined, true, (c) => paintValue(doc, c, undefined, true))
          : "none"
        : typeof v === "number"
          ? type === "fontWeight" || type === "lineHeight"
            ? String(round(v))
            : `${round(v)}px`
          : v.startsWith("$") && isKnownToken(doc, v.slice(1))
            ? `var(${cssVarName(v.slice(1))})`
            : isCalcExpr(v)
              ? (calcToCSSVars(v, cssVarName, (name) => isKnownToken(doc, name), type !== "fontWeight" && type !== "lineHeight") ?? cssValue(v))
              : isColorMixExpr(v) && v.includes("$")
                ? (colorMixToCSSVars(v, cssVarName, (name) => isKnownToken(doc, name)) ?? cssValue(v))
                : cssValue(v);
      return `${cssVarName(k)}:${value}`;
    })
    .join(";");
}

export function tokenStylesheet(doc: Document): string {
  let out = `:root{${tokenDecls(doc, doc.tokens)}}`;
  for (const [mode, tokens] of Object.entries(doc.modes ?? {})) out += `[data-paprika-mode="${mode}"]{${tokenDecls(doc, tokens)}}`;
  return out;
}

const px = (n: number) => `${round(n)}px`;
const round = (n: number) => Math.round(n * 100) / 100;

export function strokeStyleOf(stroke: Pick<Stroke, "style"> | undefined): StrokeStyle {
  return stroke?.style ?? "solid";
}

export function strokePositionOf(node: Pick<Node, "type"> & { stroke?: Pick<Stroke, "position"> | null }): StrokePosition {
  if (node.stroke?.position) return node.stroke.position;
  return node.type === "path" ? "center" : "inside";
}

export function strokeDasharray(width: number, style: StrokeStyle): string | undefined {
  if (style === "dashed") return `${round(width * 3)} ${round(width * 2.5)}`;
  if (style === "dotted") return `${round(width)} ${round(width * 1.5)}`;
  return undefined;
}

function dashOf(doc: Document, raw: number | string, vars: boolean | undefined, width: number, style: StrokeStyle): string | undefined {
  if (vars && typeof raw === "string" && raw.startsWith("$") && isKnownToken(doc, raw.slice(1))) {
    const ref = `var(${cssVarName(raw.slice(1))})`;
    if (style === "dashed") return `calc(${ref} * 3) calc(${ref} * 2.5)`;
    if (style === "dotted") return `calc(${ref} * 1) calc(${ref} * 1.5)`;
    return undefined;
  }
  return strokeDasharray(width, style);
}

function paddingCSS(doc: Document, p: Layout["padding"], mode: string | undefined, vars: boolean | undefined): string {
  const one = (v: number | string) => String(lengthCSS(doc, v, mode, vars, "px"));
  return Array.isArray(p) ? p.map(one).join(" ") : one(p);
}

export type CornerRadii = [number, number, number, number];

export function resolveCorners(doc: Document, radius: number | string | readonly (number | string)[], mode?: string): CornerRadii {
  const list = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
  return [0, 1, 2, 3].map((i) => resolveLength(doc, list[i], mode) ?? 0) as CornerRadii;
}

export function usedCornerRadii(w: number, h: number, radii: CornerRadii): CornerRadii {
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, r)) as CornerRadii;
  const fit = (sum: number, limit: number) => (sum > limit && limit > 0 ? limit / sum : 1);
  const factor = Math.min(fit(tl + tr, w), fit(bl + br, w), fit(tl + bl, h), fit(tr + br, h));
  return [tl * factor, tr * factor, br * factor, bl * factor];
}

export function uniformCorner(radii: CornerRadii): number | undefined {
  return radii[0] === radii[1] && radii[1] === radii[2] && radii[2] === radii[3] ? radii[0] : undefined;
}

function radiusCSS(doc: Document, radius: number | string | readonly (number | string)[], mode: string | undefined, vars: boolean | undefined): string | undefined {
  if (Array.isArray(radius)) {
    const parts = radius.map((v) => String(lengthCSS(doc, v, mode, vars, "px")));
    if (parts.every((p) => p === "0px")) return;
    return parts.join(" ");
  }
  if (typeof radius !== "number" && typeof radius !== "string") return;
  if (radius === 0) return;
  return String(lengthCSS(doc, radius, mode, vars, "px"));
}

function sizeProps(axis: "width" | "height", size: Size, parentMode: Layout["mode"] | null): CSS {
  if (typeof size === "number") return { [axis]: px(size), flexShrink: 0 };
  if (size === "hug") return { [axis]: "max-content" };
  if (parentMode === "grid") return { [axis === "width" ? "justifySelf" : "alignSelf"]: "stretch" };
  if (parentMode === "row" || parentMode === "column") {
    const main = (parentMode === "row" && axis === "width") || (parentMode === "column" && axis === "height");
    return main ? { flex: "1 1 0", [axis === "width" ? "minWidth" : "minHeight"]: 0 } : { alignSelf: "stretch" };
  }
  return { [axis]: "100%" };
}

const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const;
const GRID_JUSTIFY = { start: "start", center: "center", end: "end", between: "space-between" } as const;
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const;

export function has3DTransform(node: Node): boolean {
  if (!("rotation" in node)) return false;
  return Boolean((node.rotateX && node.rotateX !== 0) || (node.rotateY && node.rotateY !== 0) || (node.translateZ && node.translateZ !== 0));
}

export function has3DSpace(node: Node): boolean {
  return node.type === "frame" && (Boolean(node.perspective) || node.transformStyle === "preserve-3d");
}

export function nodeTransformCSS(node: Node): string | undefined {
  if (!("rotation" in node)) return undefined;
  const parts: string[] = [];
  if (node.translateZ) parts.push(`translateZ(${round(node.translateZ)}px)`);
  if (node.rotateX) parts.push(`rotateX(${round(node.rotateX)}deg)`);
  if (node.rotateY) parts.push(`rotateY(${round(node.rotateY)}deg)`);
  if (node.rotation) parts.push(`rotate(${round(node.rotation)}deg)`);
  return parts.length ? parts.join(" ") : undefined;
}

export function nodeStyle(doc: Document, rawNode: Node, opts: { asRoot?: boolean; vars?: boolean; responsiveBase?: boolean } = {}): CSS {
  if (rawNode.type === "page" || rawNode.type === "sprite_layer") return {};
  const node = opts.responsiveBase ? rawNode : resolveResponsiveNode(doc, rawNode);
  const mode = modeOf(doc, node);
  const vis = node.visible && !variantHidden(doc, node);
  const paint = (v: string | number) => paintValue(doc, v, mode, opts.vars);
  const rawParent = node.parentId ? doc.nodes[node.parentId] : undefined;
  const parent = rawParent ? (opts.responsiveBase ? rawParent : resolveResponsiveNode(doc, rawParent)) : undefined;
  const parentMode = parent?.type === "frame" && parent.layout && parent.layout.mode !== "none" ? parent.layout.mode : null;
  const absoluteChild = !!parentMode && !opts.asRoot && ignoresLayout(node);
  const css: CSS = { boxSizing: "border-box" };

  const autoRoot = !!opts.asRoot && node.type !== "connector" && (typeof node.width !== "number" || typeof node.height !== "number");
  if ((parentMode && !opts.asRoot && node.type !== "connector" && !absoluteChild) || autoRoot) {
    css.position = "relative";
  } else {
    css.position = "absolute";
    css.left = px(opts.asRoot ? 0 : node.x);
    css.top = px(opts.asRoot ? 0 : node.y);
  }
  const sizeMode = opts.asRoot || absoluteChild ? null : parentMode;
  Object.assign(css, sizeProps("width", node.width, sizeMode));
  Object.assign(css, sizeProps("height", node.height, sizeMode));
  if (sizeMode === "grid") {
    const area = (p: GridPlace | undefined) => (!p || (p.start === undefined && p.span === undefined) ? undefined : p.start === undefined ? `span ${p.span}` : p.span === undefined || p.span === 1 ? String(p.start) : `${p.start} / span ${p.span}`);
    const col = area("gridColumn" in node ? node.gridColumn : undefined);
    const row = area("gridRow" in node ? node.gridRow : undefined);
    if (col) css.gridColumn = col;
    if (row) css.gridRow = row;
  }
  if ((sizeMode === "row" || sizeMode === "column") && "layoutGrow" in node && node.layoutGrow) {
    const mainSize = sizeMode === "row" ? node.width : node.height;
    if (mainSize !== "fill") css.flexGrow = node.layoutGrow;
  }

  if (node.type === "group") {
    if (node.opacity !== 1) css.opacity = node.opacity;
    const bm = nodeBlendMode(node);
    if (bm) css.mixBlendMode = bm;
    if (!vis) css.display = "none";
    return css;
  }
  if (node.type === "connector") {
    if (node.opacity !== 1) css.opacity = node.opacity;
    const bm = nodeBlendMode(node);
    if (bm) css.mixBlendMode = bm;
    css.overflow = "visible";
    css.display = vis ? "block" : "none";
    return css;
  }
  const transform = nodeTransformCSS(node);
  if (transform) css.transform = transform;
  if (node.backfaceVisible === false) css.backfaceVisibility = "hidden";
  if (node.opacity !== 1) css.opacity = node.opacity;
  const bm = nodeBlendMode(node);
  if (bm) css.mixBlendMode = bm;
  if ((node.type === "frame" || node.type === "text") && node.href) {
    css.cursor = "pointer";
    css.textDecoration = "none";
    if (node.type === "frame") css.color = "inherit";
  }
  if (!vis) css.display = "none";
  if (node.type === "path") {
    css.overflow = "visible";
    css.display = vis ? "block" : "none";
    applyShapeEffects(css, doc, node, mode, opts.vars, paint);
    return css;
  }
  if (node.type === "shape") {
    css.display = vis ? "flex" : "none";
    css.alignItems = node.shape === "note" ? "flex-start" : "center";
    css.justifyContent = "center";
    css.padding = shapePadding(node).map(px).join(" ");
    applyShapeEffects(css, doc, node, mode, opts.vars, paint);
    Object.assign(css, textCss(doc, node, mode, opts.vars, paint));
    return css;
  }
  const cp = contourPathOf(node);
  if (cp && node.type === "frame") {
    const m = contourMarkup(doc, node, cp);
    if (m.paint) {
      css.backgroundImage = contourURL(m.paint, cp);
      css.backgroundSize = "100% 100%";
      css.backgroundRepeat = "no-repeat";
    }
  } else paintBox(css, doc, node, mode, opts.vars, paint);
  applyOutline(css, doc, node, mode, opts.vars, paint);
  applyLayerFilter(css, doc, node, mode, opts.vars);
  applyBackdrop(css, doc, node, mode, opts.vars);
  return frameCSS(css, doc, node, mode, vis, opts, paint);
}

function paintBox(css: CSS, doc: Document, node: Exclude<Node, { type: "group" | "connector" | "path" | "shape" | "page" | "sprite_layer" }>, mode: string | undefined, vars: boolean | undefined, paint: (v: string | number) => string | number) {
  if (hasExplicitFills(node)) {
    const layered = fillsCSS(doc, node.fills!, mode, vars);
    if (layered) {
      css.backgroundImage = layered.backgroundImage;
      if (layered.backgroundBlendMode) css.backgroundBlendMode = layered.backgroundBlendMode;
      if (layered.backgroundSize) css.backgroundSize = layered.backgroundSize;
      if (layered.backgroundRepeat) css.backgroundRepeat = layered.backgroundRepeat;
      if (layered.backgroundPosition) css.backgroundPosition = layered.backgroundPosition;
    }
  } else {
    const gradient = nodeGradient(node);
    if (gradient) css.background = gradientCSS(doc, gradient, mode, vars);
    else if (node.fill) css.background = String(paint(node.fill));
  }
  if (node.stroke) {
    const style = strokeStyleOf(node.stroke);
    const pos = strokePositionOf(node);
    const w = String(lengthCSS(doc, node.stroke.width, mode, vars, "px"));
    const c = paint(node.stroke.color);
    if (pos === "inside") css.border = `${w} ${style} ${c}`;
    else {
      css.outline = `${w} ${style} ${c}`;
      if (pos === "center") {
        const n = resolveLength(doc, node.stroke.width, mode) ?? 0;
        css.outlineOffset = w.startsWith("var(") ? `calc(${w} / -2)` : `-${round(n / 2)}px`;
      } else css.outlineOffset = "0px";
    }
  }
  if (isOval(node)) css.borderRadius = "50%";
  else {
    const cssR = radiusCSS(doc, node.radius, mode, vars);
    if (cssR) css.borderRadius = cssR;
  }
  if (vars && typeof node.shadow === "string" && isKnownToken(doc, node.shadow.slice(1)) && tokenTypeOf(doc, node.shadow.slice(1)) === "shadow") css.boxShadow = `var(${cssVarName(node.shadow.slice(1))})`;
  else if (shadowsOf(doc, node.shadow, mode).length) css.boxShadow = shadowBoxes(doc, shadowsOf(doc, node.shadow, mode), mode, vars, paint);
}

const SVG_URL_ESCAPES: Record<string, string> = { "%": "%25", "#": "%23", "<": "%3C", ">": "%3E", '"': "%22" };

function contourURL(inner: string, cp: ContourPath): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${cp.viewBox.map(round).join(" ")}" preserveAspectRatio="none">${inner}</svg>`;
  return `url("data:image/svg+xml,${svg.replace(/[%#<>"]/g, (c) => SVG_URL_ESCAPES[c]!)}")`;
}

export function contourMarkup(doc: Document, node: FrameNode, cp: ContourPath, prefix = ""): { paint: string; mask: string } {
  const mode = modeOf(doc, node);
  const d = xmlEscape(cp.d);
  const rule = cp.fillRule;
  const w = typeof node.width === "number" ? node.width : 1;
  const h = typeof node.height === "number" ? node.height : 1;
  let defs = "";
  let body = "";
  if (hasExplicitFills(node)) {
    const layered = svgFillsInner(doc, node, w, h, cp.d, rule, false, `${prefix}f-${node.id}`);
    if (layered?.inner) body += layered.inner;
  } else {
    const painted = svgGradientInner(doc, node, w, h);
    const fill = painted ? painted.fill : node.fill ? xmlEscape(String(resolveValue(doc, node.fill, mode))) : "none";
    defs = painted?.inner ?? "";
    body = fill === "none" ? "" : `<path d="${d}" fill="${fill}" fill-rule="${rule}"/>`;
  }
  let mask = `<path d="${d}" fill="#000" fill-rule="${rule}"/>`;
  const sw = node.stroke ? (resolveLength(doc, node.stroke.width, mode) ?? 0) : 0;
  if (node.stroke && sw > 0) {
    const pos = strokePositionOf(node);
    const width = round(pos === "center" ? sw : sw * 2);
    const dash = strokeDasharray(sw, strokeStyleOf(node.stroke));
    const ends = ` stroke-linecap="${cp.strokeCap}" stroke-linejoin="${cp.strokeJoin}"`;
    const line = `<path d="${d}" fill="none" stroke="${xmlEscape(String(resolveValue(doc, node.stroke.color, mode)))}" stroke-width="${width}"${ends}${dash ? ` stroke-dasharray="${dash}"` : ""} vector-effect="non-scaling-stroke"`;
    if (pos === "inside") {
      defs += `<clipPath id="${prefix}c"><path d="${d}" clip-rule="${rule}"/></clipPath>`;
      body += `${line} clip-path="url(#${prefix}c)"/>`;
    } else {
      if (pos === "outside") {
        const big = `x="-100000" y="-100000" width="200000" height="200000"`;
        defs += `<mask id="${prefix}m" maskUnits="userSpaceOnUse" ${big}><rect ${big} fill="#fff"/><path d="${d}" fill="#000" fill-rule="${rule}"/></mask>`;
        body += `${line} mask="url(#${prefix}m)"/>`;
      } else body += `${line}/>`;
      mask += `<path d="${d}" fill="none" stroke="#000" stroke-width="${width}"${ends} vector-effect="non-scaling-stroke"/>`;
    }
  }
  return { paint: body ? `${defs}${body}` : "", mask };
}

function frameCSS(css: CSS, doc: Document, node: Node, mode: string | undefined, vis: boolean, opts: { asRoot?: boolean; vars?: boolean }, paint: PaintFn): CSS {
  switch (node.type) {
    case "frame": {
      if (node.perspective) css.perspective = px(round(node.perspective));
      if (node.transformStyle === "preserve-3d") css.transformStyle = "preserve-3d";
      if (node.clip) {
        const bleed = outlineBleed(doc, node, mode);
        if (bleed > 0) {
          css.overflow = "clip";
          css.overflowClipMargin = `${bleed}px`;
        } else css.overflow = "hidden";
        const cp = contourPathOf(node);
        if (cp) {
          css.maskImage = contourURL(contourMarkup(doc, node, cp).mask, cp);
          css.maskSize = "100% 100%";
          css.maskRepeat = "no-repeat";
        }
      }
      if (node.containerName || (node.responsive && node.responsive.length > 0)) {
        css.containerType = "inline-size";
        if (node.containerName) css.containerName = node.containerName;
      }
      const l = node.layout;
      if (l && l.mode === "grid") {
        const track = (v: number | string) => (v === "hug" ? "auto" : typeof v === "string" && !v.startsWith("$") ? `minmax(0, ${v})` : String(lengthCSS(doc, v, mode, opts.vars, "px")));
        css.display = vis ? "grid" : "none";
        css.gridTemplateColumns = (l.columns ?? ["1fr"]).map(track).join(" ");
        if (l.rows) css.gridTemplateRows = l.rows.map(track).join(" ");
        css.gap = lengthCSS(doc, l.gap, mode, opts.vars, "px");
        if (l.columnGap !== undefined) css.columnGap = lengthCSS(doc, l.columnGap, mode, opts.vars, "px");
        if (l.rowGap !== undefined) css.rowGap = lengthCSS(doc, l.rowGap, mode, opts.vars, "px");
        css.padding = paddingCSS(doc, l.padding, mode, opts.vars);
        css.justifyItems = l.align;
        css.alignItems = l.align;
        css.justifyContent = GRID_JUSTIFY[l.justify];
        css.alignContent = "start";
      } else if (l && l.mode !== "none") {
        css.display = vis ? "flex" : "none";
        css.flexDirection = l.mode;
        css.gap = lengthCSS(doc, l.gap, mode, opts.vars, "px");
        css.padding = paddingCSS(doc, l.padding, mode, opts.vars);
        css.alignItems = ALIGN[l.align];
        css.justifyContent = JUSTIFY[l.justify];
        if (l.wrap) css.flexWrap = "wrap";
      }
      break;
    }
    case "text": {
      Object.assign(css, textCss(doc, node, mode, opts.vars, paint));
      css.margin = 0;
      break;
    }
    case "image":
      css.objectFit = node.fit;
      if (node.rendering === "pixelated") css.imageRendering = "pixelated";
      css.display = vis ? "block" : "none";
      break;
    case "embed":
      css.overflow = "hidden";
      css.display = vis ? "block" : "none";
      if (node.kind === "video") css.objectFit = node.fit;
      break;
    case "sprite":
      css.objectFit = "fill";
      css.imageRendering = "pixelated";
      css.display = vis ? "block" : "none";
      break;
    default:
      break;
  }
  return css;
}

function shadowOffsets(doc: Document, s: { x: number | string; y: number | string; blur: number | string }, mode: string | undefined, vars: boolean | undefined): string {
  return `${lengthCSS(doc, s.x, mode, vars, "px")} ${lengthCSS(doc, s.y, mode, vars, "px")} ${lengthCSS(doc, s.blur, mode, vars, "px")}`;
}

type PaintFn = (v: string | number) => string | number;

function shadowFilter(
  doc: Document,
  s: { x: number | string; y: number | string; blur: number | string; color: string },
  mode: string | undefined,
  vars: boolean | undefined,
  paint: PaintFn,
): string {
  return `drop-shadow(${shadowOffsets(doc, s, mode, vars)} ${paint(s.color)})`;
}

function shadowBoxOne(doc: Document, s: ShadowSpec, mode: string | undefined, vars: boolean | undefined, paint: PaintFn): string {
  const inset = s.inner ? "inset " : "";
  return `${inset}${shadowOffsets(doc, s, mode, vars)} ${lengthCSS(doc, s.spread, mode, vars, "px")} ${paint(s.color)}`;
}

function shadowBoxes(
  doc: Document,
  shadow: ShadowSpec | readonly ShadowSpec[] | undefined,
  mode: string | undefined,
  vars: boolean | undefined,
  paint: PaintFn,
): string {
  return listShadows(shadow).map((s) => shadowBoxOne(doc, s, mode, vars, paint)).join(", ");
}

function effectNum(n: number): string {
  return String(round(n));
}

type EffectFilter = NonNullable<Extract<Node, { type: "rect" }>["filter"]>;

export function hasShaderFilter(filter: EffectFilter | undefined): boolean {
  if (!filter) return false;
  return (filter.texture ?? 0) > 0 || (filter.glass ?? 0) > 0 || (filter.distortion ?? 0) > 0;
}

export function svgShaderFilterId(filter: EffectFilter | undefined): string {
  if (!filter) return "";
  const t = Math.round(Math.max(0, Math.min(1, filter.texture ?? 0)) * 100);
  const g = Math.round(Math.max(0, Math.min(1, filter.glass ?? 0)) * 100);
  const d = Math.round(Math.max(0, Math.min(1, filter.distortion ?? 0)) * 100);
  if (t <= 0 && g <= 0 && d <= 0) return "";
  return `paprika-fx-t${t}-g${g}-d${d}`;
}

export function shaderFilterPrimitives(filter: EffectFilter | undefined, sourceIn = "SourceGraphic"): string {
  if (!filter) return "";
  const t = Math.round(Math.max(0, Math.min(1, filter.texture ?? 0)) * 100);
  const g = Math.round(Math.max(0, Math.min(1, filter.glass ?? 0)) * 100);
  const d = Math.round(Math.max(0, Math.min(1, filter.distortion ?? 0)) * 100);
  if (t <= 0 && g <= 0 && d <= 0) return "";
  const parts: string[] = [];
  let cur = sourceIn;
  if (d > 0) {
    const dv = d / 100;
    const bf = effectNum(0.012 + dv * 0.028);
    const sc = effectNum(dv * 48);
    parts.push(`<feTurbulence type="turbulence" baseFrequency="${bf}" numOctaves="2" seed="42" result="paprika-dist-n"/>`);
    parts.push(`<feDisplacementMap in="${cur}" in2="paprika-dist-n" scale="${sc}" xChannelSelector="R" yChannelSelector="B" result="paprika-dist-o"/>`);
    cur = "paprika-dist-o";
  }
  if (g > 0) {
    const gv = g / 100;
    const sd = effectNum(0.5 + gv * 2.5);
    const sc = effectNum(gv * 26);
    parts.push(`<feTurbulence type="turbulence" baseFrequency="0.025 0.08" numOctaves="2" seed="19" result="paprika-glass-n"/>`);
    parts.push(`<feGaussianBlur in="${cur}" stdDeviation="${sd}" result="paprika-glass-b"/>`);
    parts.push(`<feDisplacementMap in="paprika-glass-b" in2="paprika-glass-n" scale="${sc}" xChannelSelector="R" yChannelSelector="G" result="paprika-glass-o"/>`);
    cur = "paprika-glass-o";
  }
  if (t > 0) {
    const tv = t / 100;
    const ss = effectNum(0.4 + tv * 2.4);
    parts.push(`<feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="7" result="paprika-tex-n"/>`);
    parts.push(`<feDiffuseLighting in="paprika-tex-n" surfaceScale="${ss}" lighting-color="#ffffff" result="paprika-tex-l"><feDistantLight azimuth="45" elevation="58"/></feDiffuseLighting>`);
    parts.push(`<feComposite in="paprika-tex-l" in2="SourceAlpha" operator="in" result="paprika-tex-m"/>`);
    parts.push(`<feBlend in="${cur}" in2="paprika-tex-m" mode="multiply" result="paprika-tex-o"/>`);
  }
  return parts.join("");
}

/**
 * Collects unique in-document SVG `<filter>` defs for nodes using `texture`, `glass`,
 * or `distortion` filters so CSS `url(#paprika-fx-...)` resolves reliably across
 * Chromium, Firefox, and WebKitGTK. Returns `""` when no node uses shader filters.
 */
export function shaderFilterDefs(doc: Document, rootId?: string): string {
  const seen = new Set<string>();
  const defs: string[] = [];
  const visitFilter = (fx: EffectFilter | undefined) => {
    const id = svgShaderFilterId(fx);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const prims = shaderFilterPrimitives(fx, "SourceGraphic");
    if (prims) {
      defs.push(`<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">${prims}</filter>`);
    }
  };
  const visited = new Set<string>();
  const walk = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const n = doc.nodes[id];
    if (!n) return;
    if ("filter" in n) visitFilter(n.filter);
    if ("backdropFilter" in n) visitFilter(n.backdropFilter);
    if ("children" in n && Array.isArray(n.children)) {
      for (const c of n.children) walk(c);
    }
  };
  if (rootId) walk(rootId);
  else for (const id of doc.rootIds) walk(id);
  return defs.join("");
}

function filterCSS(doc: Document, filter: EffectFilter | undefined, mode: string | undefined, vars: boolean | undefined): string {
  if (!filter) return "";
  const parts: string[] = [];
  if (filter.blur !== undefined) parts.push(`blur(${lengthCSS(doc, filter.blur, mode, vars, "px")})`);
  if (filter.saturate !== undefined) parts.push(`saturate(${effectNum(filter.saturate)})`);
  if (filter.grayscale !== undefined) parts.push(`grayscale(${effectNum(filter.grayscale)})`);
  if (filter.brightness !== undefined) parts.push(`brightness(${effectNum(filter.brightness)})`);
  if (filter.sepia !== undefined) parts.push(`sepia(${effectNum(filter.sepia)})`);
  if (filter.invert !== undefined) parts.push(`invert(${effectNum(filter.invert)})`);
  if (filter.hueRotate !== undefined) parts.push(`hue-rotate(${effectNum(filter.hueRotate)}deg)`);
  const fxId = svgShaderFilterId(filter);
  if (fxId) parts.push(`url(#${fxId})`);
  return parts.join(" ");
}

function applyLayerFilter(css: CSS, doc: Document, node: Extract<Node, { filter?: EffectFilter }>, mode: string | undefined, vars: boolean | undefined) {
  const fx = filterCSS(doc, node.filter, mode, vars);
  if (!fx) return;
  css.filter = css.filter ? `${css.filter} ${fx}` : fx;
}

function applyBackdrop(css: CSS, doc: Document, node: Extract<Node, { backdropFilter?: EffectFilter }>, mode: string | undefined, vars: boolean | undefined) {
  const fx = filterCSS(doc, node.backdropFilter, mode, vars);
  if (fx) css.backdropFilter = fx;
}

export function outlineBleed(doc: Document, frame: Extract<Node, { type: "frame" }>, mode: string | undefined): number {
  let bleed = 0;
  const seen = new Set<string>();
  const visit = (ids: readonly string[]) => {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const n = doc.nodes[id];
      if (!n) continue;
      if ("outline" in n && n.outline) {
        const w = resolveLength(doc, n.outline.width, mode) ?? 0;
        const off = n.outline.offset === undefined ? 0 : (resolveLength(doc, n.outline.offset, mode) ?? 0);
        bleed = Math.max(bleed, Math.ceil(w + off));
      }
      if (n.type === "group" || (n.type === "frame" && !n.clip)) visit(n.children);
    }
  };
  visit(frame.children);
  return bleed;
}

function applyOutline(css: CSS, doc: Document, node: Extract<Node, { outline?: { color: string; width: number | string; style?: "solid" | "dashed" | "dotted"; offset?: number | string } }>, mode: string | undefined, vars: boolean | undefined, paint: PaintFn) {
  const o = node.outline;
  if (!o) return;
  const w = String(lengthCSS(doc, o.width, mode, vars, "px"));
  const decl = `${w} ${o.style ?? "solid"} ${paint(o.color)}`;
  if (!css.outline) {
    css.outline = decl;
    if (o.offset !== undefined) css.outlineOffset = String(lengthCSS(doc, o.offset, mode, vars, "px"));
    return;
  }
  const ring = `0px 0px 0px ${w} ${paint(o.color)}`;
  css.boxShadow = css.boxShadow ? `${css.boxShadow}, ${ring}` : ring;
}

function applyShapeEffects(css: CSS, doc: Document, node: Extract<Node, { type: "path" | "shape" }>, mode: string | undefined, vars: boolean | undefined, paint: PaintFn) {
  const shadows = shadowsOf(doc, node.shadow, mode);
  const drop = shadows.filter((s) => !s.inner).map((s) => shadowFilter(doc, s, mode, vars, paint)).join(" ");
  if (drop) css.filter = drop;
  const inners = shadows.filter((s) => s.inner);
  if (inners.length) css.boxShadow = inners.map((s) => shadowBoxOne(doc, s, mode, vars, paint)).join(", ");
  applyLayerFilter(css, doc, node, mode, vars);
  applyOutline(css, doc, node, mode, vars, paint);
  applyBackdrop(css, doc, node, mode, vars);
}

export const AUTO_LINE_HEIGHT = 1.2;

export function fontAxesCSS(axes: Record<string, number> | undefined): string | undefined {
  if (!axes) return undefined;
  const keys = Object.keys(axes).sort();
  if (keys.length === 0) return undefined;
  return keys.map((k) => `"${k}" ${round(axes[k]!)}`).join(", ");
}

export function fontFeaturesCSS(features: Record<string, boolean | number> | undefined): string | undefined {
  if (!features) return undefined;
  const keys = Object.keys(features).sort();
  if (keys.length === 0) return undefined;
  return keys
    .map((k) => {
      const v = features[k]!;
      return `"${k}" ${typeof v === "boolean" ? (v ? 1 : 0) : v}`;
    })
    .join(", ");
}

function textCss(
  doc: Document,
  node: Pick<ShapeNode, "color" | "fontFamily" | "fontSize" | "fontWeight" | "fontStyle" | "lineHeight" | "fontAxes" | "fontFeatures" | "textAlign"> & { letterSpacing?: number | string },
  mode: string | undefined,
  vars: boolean | undefined,
  paint: (v: string | number) => string | number,
): CSS {
  const css: CSS = {};
  css.color = String(paint(node.color));
  css.fontFamily = fontFamilyCSS(doc, node.fontFamily, mode, vars);
  css.fontSize = lengthCSS(doc, node.fontSize, mode, vars, "px");
  css.fontWeight = fontWeightCSS(doc, node.fontWeight, mode, vars);
  if (node.fontStyle === "italic") css.fontStyle = "italic";
  css.lineHeight = node.lineHeight === "auto" ? "normal" : lengthCSS(doc, node.lineHeight, mode, vars, "num");
  if (node.letterSpacing) css.letterSpacing = lengthCSS(doc, node.letterSpacing, mode, vars, "px");
  const axes = fontAxesCSS(node.fontAxes);
  if (axes) css.fontVariationSettings = axes;
  const features = fontFeaturesCSS(node.fontFeatures);
  if (features) css.fontFeatureSettings = features;
  css.textAlign = node.textAlign;
  css.whiteSpace = "pre-wrap";
  css.overflowWrap = "anywhere";
  return css;
}

export const LINK_UNDERLINE_THICKNESS = "max(1px, 0.06em)";
export const LINK_UNDERLINE_OFFSET = "0.15em";

export function textRunCSS(doc: Document, node: TextNode, run: TextRun, vars?: boolean): CSS {
  const css: CSS = {};
  const mode = modeOf(doc, node);
  if (run.fontWeight !== undefined) css.fontWeight = fontWeightCSS(doc, run.fontWeight, mode, vars);
  if (run.color !== undefined) css.color = String(paintValue(doc, run.color, mode, vars));
  if (run.fontSize !== undefined) css.fontSize = lengthCSS(doc, run.fontSize, mode, vars, "px");
  if (run.italic) css.fontStyle = "italic";
  if (run.href) {
    if (run.color === undefined) css.color = "inherit";
    css.textDecoration = "underline";
    css.textDecorationThickness = LINK_UNDERLINE_THICKNESS;
    css.textUnderlineOffset = LINK_UNDERLINE_OFFSET;
    css.textDecorationSkipInk = "auto";
  }
  return css;
}

function strokeWidthAttr(doc: Document, v: number | string, vars: boolean | undefined, resolved: number): number | string {
  if (vars && typeof v === "string" && v.startsWith("$") && isKnownToken(doc, v.slice(1))) return `var(${cssVarName(v.slice(1))})`;
  return resolved;
}

export const SHAPE_SVG_CSS: CSS = { position: "absolute", left: 0, top: 0, overflow: "visible" };
export const SHAPE_TEXT_CSS: CSS = { position: "relative", width: "100%" };

export function shapeAttrs(doc: Document, node: ShapeNode, opts: { vars?: boolean } = {}): {
  svg: { width: number; height: number };
  path: { d: string; fill: string; stroke?: string; strokeWidth?: number | string; strokeLinejoin: string; strokeDasharray?: string };
  fold?: { d: string; fill: string };
  svgInner: string;
} {
  const mode = modeOf(doc, node);
  const radius = resolveLength(doc, node.radius, mode) ?? 0;
  const sw = node.stroke ? (resolveLength(doc, node.stroke.width, mode) ?? 0) : 0;
  const o = shapeOutline({ ...node, radius, stroke: node.stroke ? { ...node.stroke, width: sw } : undefined });
  const d = node.handDrawn ? sketchPath(o.d, sketchSeed(node.id), node.roughness) : o.d;
  const painted = hasExplicitFills(node)
    ? svgFillsInner(doc, node, node.width, node.height, d, undefined, opts.vars)
    : svgGradientInner(doc, node, node.width, node.height, opts.vars);
  const path: ReturnType<typeof shapeAttrs>["path"] = {
    d,
    fill: painted ? painted.fill : node.fill ? String(paintValue(doc, node.fill, mode, opts.vars)) : "none",
    strokeLinejoin: "round",
  };
  if (node.stroke && sw > 0) {
    path.stroke = String(paintValue(doc, node.stroke.color, mode, opts.vars));
    path.strokeWidth = strokeWidthAttr(doc, node.stroke.width, opts.vars, sw);
    const dash = dashOf(doc, node.stroke.width, opts.vars, sw, strokeStyleOf(node.stroke));
    if (dash) path.strokeDasharray = dash;
  }
  const out: ReturnType<typeof shapeAttrs> = { svg: { width: node.width, height: node.height }, path, svgInner: painted?.inner ?? "" };
  if (o.fold) {
    const fd = node.handDrawn ? sketchPath(o.fold, sketchSeed(`${node.id}:fold`), node.roughness) : o.fold;
    out.fold = { d: fd, fill: NOTE_FOLD_FILL };
  }
  return out;
}

export function connectorAttrs(doc: Document, node: ConnectorNode, opts: { vars?: boolean } = {}): {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: number | string;
  strokeLinecap: string;
  strokeLinejoin: string;
  strokeDasharray?: string;
} {
  const mode = modeOf(doc, node);
  const sw = resolveLength(doc, node.stroke.width, mode) ?? 0;
  const a: ReturnType<typeof connectorAttrs> = {
    d: node.handDrawn ? sketchPath(node.d, sketchSeed(node.id), node.roughness) : node.d,
    fill: "none",
    stroke: String(paintValue(doc, node.stroke.color, mode, opts.vars)),
    strokeWidth: strokeWidthAttr(doc, node.stroke.width, opts.vars, sw),
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
  if (node.dashed) a.strokeDasharray = dashOf(doc, node.stroke.width, opts.vars, sw, "dashed");
  return a;
}

function sampleCubic(p0: { x: number; y: number }, p1: { x: number; y: number }, p2: { x: number; y: number }, p3: { x: number; y: number }, out: { x: number; y: number }[]) {
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    const u = 1 - t;
    out.push({
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    });
  }
}

export function connectorMidpoint(d: string): { x: number; y: number } | null {
  const line = d.split(" M")[0] ?? "";
  const pts: { x: number; y: number }[] = [];
  let cur = { x: 0, y: 0 };
  const re = /([MLCA])\s*([^MLCA]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const cmd = m[1]!.toUpperCase();
    const nums = (m[2]!.match(/-?[\d.]+/g) ?? []).map(Number);
    if (cmd === "M" || cmd === "L") {
      for (let i = 0; i + 1 < nums.length; i += 2) {
        cur = { x: nums[i]!, y: nums[i + 1]! };
        pts.push(cur);
      }
    } else if (cmd === "C" && nums.length >= 6) {
      for (let i = 0; i + 5 < nums.length; i += 6) {
        const c1 = { x: nums[i]!, y: nums[i + 1]! };
        const c2 = { x: nums[i + 2]!, y: nums[i + 3]! };
        const end = { x: nums[i + 4]!, y: nums[i + 5]! };
        sampleCubic(cur, c1, c2, end, pts);
        cur = end;
      }
    } else if (cmd === "A" && nums.length >= 7) {
      for (let i = 0; i + 6 < nums.length; i += 7) {
        const end = { x: nums[i + 5]!, y: nums[i + 6]! };
        pts.push({ x: (cur.x + end.x) / 2, y: (cur.y + end.y) / 2 }, end);
        cur = end;
      }
    }
  }
  if (!pts.length) return null;
  const seg = (k: number) => Math.sqrt((pts[k + 1]!.x - pts[k]!.x) ** 2 + (pts[k + 1]!.y - pts[k]!.y) ** 2);
  let total = 0;
  for (let k = 0; k < pts.length - 1; k++) total += seg(k);
  let left = total / 2;
  for (let k = 0; k < pts.length - 1; k++) {
    const l = seg(k);
    if (left <= l && l > 0) {
      const t = left / l;
      return { x: round(pts[k]!.x + (pts[k + 1]!.x - pts[k]!.x) * t), y: round(pts[k]!.y + (pts[k + 1]!.y - pts[k]!.y) * t) };
    }
    left -= l;
  }
  return pts[0]!;
}

function connectorHalo(doc: Document, node: ConnectorNode, vars?: boolean): string {
  let cur = node.parentId ? doc.nodes[node.parentId] : undefined;
  while (cur) {
    if ((cur.type === "frame" || cur.type === "page" || cur.type === "rect" || cur.type === "ellipse") && (cur.gradient || hasExplicitFills(cur))) {
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
      continue;
    }
    const fill = cur.type === "frame" || cur.type === "page" || cur.type === "rect" || cur.type === "ellipse" ? cur.fill : undefined;
    if (fill && fill !== "transparent" && !/gradient|url\(/i.test(fill)) return String(paintValue(doc, fill, modeOf(doc, cur), vars));
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return "#ffffff";
}

export function connectorLabelAttrs(
  doc: Document,
  node: ConnectorNode,
  opts: { vars?: boolean } = {},
): { x: number; y: number; fill: string; stroke: string; strokeWidth: number; strokeLinejoin: "round"; paintOrder: string; fontFamily: string; fontSize: number; fontWeight: number; textAnchor: "middle"; dominantBaseline: "central" } | null {
  if (!node.label) return null;
  const at = connectorMidpoint(node.d);
  if (!at) return null;
  return {
    x: at.x,
    y: at.y,
    fill: String(paintValue(doc, node.stroke.color, modeOf(doc, node), opts.vars)),
    stroke: connectorHalo(doc, node, opts.vars),
    strokeWidth: 6,
    strokeLinejoin: "round",
    paintOrder: "stroke",
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: 12,
    fontWeight: 600,
    textAnchor: "middle",
    dominantBaseline: "central",
  };
}

export function pathAttrs(doc: Document, node: PathNode, opts: { vars?: boolean } = {}): {
  svg: { viewBox?: string; preserveAspectRatio?: string };
  path: {
    d: string;
    fill: string;
    fillRule: string;
    stroke?: string;
    strokeWidth?: number | string;
    strokeLinecap: string;
    strokeLinejoin: string;
    strokeDasharray?: string;
    paintOrder?: string;
  };
  svgInner: string;
} {
  const mode = modeOf(doc, node);
  const svg: { viewBox?: string; preserveAspectRatio?: string } = {};
  if (node.viewBox) {
    svg.viewBox = node.viewBox.map(round).join(" ");
    svg.preserveAspectRatio = node.preserveAspectRatio ?? "xMidYMid meet";
  }
  const pw = typeof node.width === "number" ? node.width : 1;
  const ph = typeof node.height === "number" ? node.height : 1;
  const d = node.handDrawn ? sketchPath(node.d, sketchSeed(node.id), node.roughness) : node.d;
  const painted = hasExplicitFills(node)
    ? svgFillsInner(doc, node, pw, ph, d, node.fillRule, opts.vars)
    : svgGradientInner(doc, node, pw, ph, opts.vars);
  const path: ReturnType<typeof pathAttrs>["path"] = {
    d,
    fill: painted ? painted.fill : node.fill ? String(paintValue(doc, node.fill, mode, opts.vars)) : "none",
    fillRule: node.fillRule,
    strokeLinecap: node.strokeCap,
    strokeLinejoin: node.strokeJoin,
  };
  const sw = node.stroke ? (resolveLength(doc, node.stroke.width, mode) ?? 0) : 0;
  if (node.stroke && sw > 0) {
    const pos = strokePositionOf(node);
    const shown = strokeWidthAttr(doc, node.stroke.width, opts.vars, sw);
    path.stroke = String(paintValue(doc, node.stroke.color, mode, opts.vars));
    if (pos === "outside" && (node.fill || hasExplicitFills(node))) {
      path.strokeWidth = typeof shown === "string" ? `calc(${shown} * 2)` : shown * 2;
      path.paintOrder = "stroke fill";
    } else path.strokeWidth = shown;
    const dash = dashOf(doc, node.stroke.width, opts.vars, sw, strokeStyleOf(node.stroke));
    if (dash) path.strokeDasharray = dash;
  }
  return { svg, path, svgInner: painted?.inner ?? "" };
}

const UNITLESS = new Set(["opacity", "fontWeight", "lineHeight", "flexShrink", "flexGrow", "zIndex"]);

export function cssToString(css: CSS): string {
  return Object.entries(css)
    .map(([k, v]) => {
      const prop = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      const val = typeof v === "number" && !UNITLESS.has(k) && v !== 0 ? `${v}px` : String(v);
      return `${prop}:${val}`;
    })
    .join(";");
}

type LengthBound = { min?: number; max?: number };

export function safeStyleCSS(css: string): string {
  return css.replace(/<\//g, "\\3c /").replace(/<!--/g, "\\3c !--");
}

function colorTokenProblem(doc: Document, id: string, field: string, value: unknown, mode?: string): string | undefined {
  const mismatch = typeMismatch(doc, id, field, value, "color");
  if (mismatch) return mismatch;
  if (typeof value !== "string" || !value.startsWith("$")) return;
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) return;
  if (
    typeof resolved !== "string" ||
    resolved.length === 0 ||
    resolved.length > 200 ||
    /[;{}<>\\]/.test(resolved) ||
    /(gradient|url|image-set)\s*\(/i.test(resolved)
  )
    return `node "${id}" ${field}: token "${value}" resolved to ${JSON.stringify(resolved)}, expected a color`;
}

function shadowTokenProblem(doc: Document, id: string, value: string, mode?: string): string | undefined {
  const mismatch = typeMismatch(doc, id, "shadow", value, "shadow");
  if (mismatch) return mismatch;
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) return;
  if (typeof resolved !== "string") return `node "${id}" shadow: token "${value}" resolved to ${JSON.stringify(resolved)}, expected a shadow`;
  const parsed = parseShadowToken(resolved, doc);
  if ("error" in parsed) return `node "${id}" shadow: token "${value}": ${parsed.error}`;
}

function fontFamilyProblem(doc: Document, id: string, value: unknown, mode?: string): string | undefined {
  const mismatch = typeMismatch(doc, id, "fontFamily", value, "fontFamily");
  if (mismatch) return mismatch;
  if (typeof value !== "string" || !value.startsWith("$")) return;
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) return;
  if (typeof resolved !== "string" || resolved.length === 0 || resolved.length > 200 || /[;{}<>()]/.test(resolved))
    return `node "${id}" fontFamily: token "${value}" resolved to ${JSON.stringify(resolved)}, expected a font family`;
}

function fontWeightProblem(doc: Document, id: string, value: unknown, mode?: string): string | undefined {
  const mismatch = typeMismatch(doc, id, "fontWeight", value, "fontWeight");
  if (mismatch) return mismatch;
  if (typeof value !== "string" || !value.startsWith("$")) return;
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) return;
  const shown = JSON.stringify(resolved);
  if (typeof resolved !== "number" || !Number.isInteger(resolved) || resolved < 100 || resolved > 900)
    return `node "${id}" fontWeight: token "${value}" is ${shown}, expected an integer >= 100 and <= 900`;
}

function typeMismatch(doc: Document, id: string, field: string, value: unknown, expected: TokenTypeName | readonly TokenTypeName[]): string | undefined {
  if (typeof value !== "string" || !value.startsWith("$")) return;
  const declared = tokenTypeOf(doc, value.slice(1));
  if (!declared) return;
  const ok = Array.isArray(expected) ? expected.includes(declared) : declared === expected;
  if (ok) return;
  const want = Array.isArray(expected) ? expected.join(" | ") : expected;
  return `node "${id}" ${field}: token "${value}" has type ${declared}, expected ${want}`;
}

function lengthProblem(doc: Document, id: string, field: string, value: unknown, bound: LengthBound, mode: string | undefined, expected: TokenTypeName | readonly TokenTypeName[]): string | undefined {
  const mismatch = typeMismatch(doc, id, field, value, expected);
  if (mismatch) return mismatch;
  if (typeof value !== "string" || !value.startsWith("$")) return;
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) return;
  if (typeof resolved !== "number" || !Number.isFinite(resolved))
    return `node "${id}" ${field}: token "${value}" resolved to ${JSON.stringify(resolved)}, expected a length`;
  const shown = JSON.stringify(resolved);
  if (bound.min !== undefined && bound.max !== undefined && (resolved < bound.min || resolved > bound.max))
    return `node "${id}" ${field}: token "${value}" is ${shown}, expected a number >= ${JSON.stringify(bound.min)} and <= ${JSON.stringify(bound.max)}`;
  if (bound.min !== undefined && resolved < bound.min)
    return `node "${id}" ${field}: token "${value}" is ${shown}, expected a number >= ${JSON.stringify(bound.min)}`;
  if (bound.max !== undefined && resolved > bound.max)
    return `node "${id}" ${field}: token "${value}" is ${shown}, expected a number <= ${JSON.stringify(bound.max)}`;
}

export function lengthTokenError(doc: Document): string | undefined {
  const seen = new Set<string>();
  const visit = (id: string): string | undefined => {
    if (seen.has(id)) return;
    seen.add(id);
    const n = doc.nodes[id];
    if (!n) return;
    if (n.type === "group") {
      for (const c of n.children) {
        const m = visit(c);
        if (m) return m;
      }
      return;
    }
    if (n.type === "sprite_layer") return;
    if (n.type === "page") {
      const pMode = modeOf(doc, n);
      let pageMsg = colorTokenProblem(doc, n.id, "fill", n.fill, pMode);
      if (n.gradient) {
        for (let i = 0; i < n.gradient.stops.length && !pageMsg; i++) {
          pageMsg = colorTokenProblem(doc, n.id, `gradient.stops.${i}.color`, n.gradient.stops[i]!.color, pMode);
        }
      }
      if (n.fills) {
        for (let i = 0; i < n.fills.length && !pageMsg; i++) {
          const l = n.fills[i]!;
          if (l.kind === "solid") pageMsg = colorTokenProblem(doc, n.id, `fills.${i}.color`, l.color, pMode);
          else if (l.kind === "gradient") {
            for (let j = 0; j < l.gradient.stops.length && !pageMsg; j++) {
              pageMsg = colorTokenProblem(doc, n.id, `fills.${i}.gradient.stops.${j}.color`, l.gradient.stops[j]!.color, pMode);
            }
          }
        }
      }
      if (pageMsg) return pageMsg;
      for (const c of n.children) {
        const m = visit(c);
        if (m) return m;
      }
      return;
    }
    const mode = modeOf(doc, n);
    const check = (field: string, value: unknown, bound: LengthBound, expected: TokenTypeName | readonly TokenTypeName[]) =>
      lengthProblem(doc, n.id, field, value, bound, mode, expected);
    let msg: string | undefined;
    if (n.type === "connector") {
      msg = check("stroke.width", n.stroke.width, { min: 0, max: 1000 }, "length");
      msg = msg ?? colorTokenProblem(doc, n.id, "stroke.color", n.stroke.color, mode);
    } else {
      if (Array.isArray(n.radius)) {
        for (let i = 0; i < n.radius.length && !msg; i++) msg = check(`radius.${i}`, n.radius[i], { min: 0 }, "length");
      } else msg = check("radius", n.radius, { min: 0 }, "length");
      if (n.stroke) {
        msg = msg ?? check("stroke.width", n.stroke.width, { min: 0, max: 1000 }, "length");
        msg = msg ?? colorTokenProblem(doc, n.id, "stroke.color", n.stroke.color, mode);
      }
      if (typeof n.shadow === "string") msg = msg ?? shadowTokenProblem(doc, n.id, n.shadow, mode);
      shadowsOf(doc, n.shadow, mode).forEach((s, i) => {
        const p = Array.isArray(n.shadow) ? `shadow.${i}` : "shadow";
        msg = msg ?? check(`${p}.x`, s.x, {}, "length");
        msg = msg ?? check(`${p}.y`, s.y, {}, "length");
        msg = msg ?? check(`${p}.blur`, s.blur, { min: 0 }, "length");
        msg = msg ?? check(`${p}.spread`, s.spread, {}, "length");
        msg = msg ?? colorTokenProblem(doc, n.id, `${p}.color`, s.color, mode);
      });
      if (n.outline) {
        msg = msg ?? check("outline.width", n.outline.width, { min: 0, max: 1000 }, "length");
        if (n.outline.offset !== undefined) msg = msg ?? check("outline.offset", n.outline.offset, { min: -1000, max: 1000 }, "length");
        msg = msg ?? colorTokenProblem(doc, n.id, "outline.color", n.outline.color, mode);
      }
      if (n.filter?.blur !== undefined) msg = msg ?? check("filter.blur", n.filter.blur, { min: 0, max: 1000 }, "length");
      if (n.backdropFilter?.blur !== undefined) msg = msg ?? check("backdropFilter.blur", n.backdropFilter.blur, { min: 0, max: 1000 }, "length");
      msg = msg ?? colorTokenProblem(doc, n.id, "fill", n.fill, mode);
      if (n.gradient) {
        for (let i = 0; i < n.gradient.stops.length && !msg; i++) {
          msg = colorTokenProblem(doc, n.id, `gradient.stops.${i}.color`, n.gradient.stops[i]!.color, mode);
        }
      }
      if (n.fills) {
        for (let i = 0; i < n.fills.length && !msg; i++) {
          const l = n.fills[i]!;
          if (l.kind === "solid") msg = colorTokenProblem(doc, n.id, `fills.${i}.color`, l.color, mode);
          else if (l.kind === "gradient") {
            for (let j = 0; j < l.gradient.stops.length && !msg; j++) {
              msg = colorTokenProblem(doc, n.id, `fills.${i}.gradient.stops.${j}.color`, l.gradient.stops[j]!.color, mode);
            }
          } else if (l.kind === "mesh") {
            for (let j = 0; j < l.points.length && !msg; j++) {
              msg = colorTokenProblem(doc, n.id, `fills.${i}.points.${j}.color`, l.points[j]!.color, mode);
            }
          } else if (l.kind === "halftone") {
            msg = colorTokenProblem(doc, n.id, `fills.${i}.color`, l.color, mode);
            if (!msg && l.background !== undefined) msg = colorTokenProblem(doc, n.id, `fills.${i}.background`, l.background, mode);
          } else if (l.kind === "warp") {
            for (let j = 0; j < l.colors.length && !msg; j++) {
              msg = colorTokenProblem(doc, n.id, `fills.${i}.colors.${j}`, l.colors[j]!, mode);
            }
          }
        }
      }
      if (n.type === "frame") {
        const bpTypes = ["length", "container", "breakpoint"] as const;
        if (n.minWidth !== undefined) msg = msg ?? check("minWidth", n.minWidth, { min: 0, max: 100_000 }, bpTypes);
        if (n.maxWidth !== undefined) msg = msg ?? check("maxWidth", n.maxWidth, { min: 0, max: 100_000 }, bpTypes);
        if (n.layout) {
          msg = msg ?? check("layout.gap", n.layout.gap, { min: 0 }, "length");
          const p = n.layout.padding;
          if (Array.isArray(p)) {
            for (let i = 0; i < p.length && !msg; i++) msg = check(`layout.padding.${i}`, p[i], { min: 0 }, "length");
          } else msg = msg ?? check("layout.padding", p, { min: 0 }, "length");
        }
        if (n.responsive) {
          for (let i = 0; i < n.responsive.length && !msg; i++) {
            const r = n.responsive[i]!;
            if (r.minWidth !== undefined) msg = check(`responsive.${i}.minWidth`, r.minWidth, { min: 1, max: 100_000 }, bpTypes);
            if (r.maxWidth !== undefined) msg = msg ?? check(`responsive.${i}.maxWidth`, r.maxWidth, { min: 1, max: 100_000 }, bpTypes);
            if (r.layout) {
              msg = msg ?? check(`responsive.${i}.layout.gap`, r.layout.gap, { min: 0 }, "length");
              const rp = r.layout.padding;
              if (Array.isArray(rp)) {
                for (let j = 0; j < rp.length && !msg; j++) msg = check(`responsive.${i}.layout.padding.${j}`, rp[j], { min: 0 }, "length");
              } else msg = msg ?? check(`responsive.${i}.layout.padding`, rp, { min: 0 }, "length");
            }
            if (r.children) {
              for (const [cid, ov] of Object.entries(r.children)) {
                if (msg) break;
                if (ov.fontSize !== undefined) msg = check(`responsive.${i}.children.${cid}.fontSize`, ov.fontSize, { min: 1, max: 1000 }, "fontSize");
              }
            }
          }
        }
      }
      if (n.type === "text" || n.type === "shape") {
        msg = msg ?? check("fontSize", n.fontSize, { min: 1, max: 1000 }, "fontSize");
        if (n.lineHeight !== "auto") msg = msg ?? check("lineHeight", n.lineHeight, { min: 0, max: 10 }, "lineHeight");
        msg = msg ?? colorTokenProblem(doc, n.id, "color", n.color, mode);
        msg = msg ?? fontFamilyProblem(doc, n.id, n.fontFamily, mode);
        msg = msg ?? fontWeightProblem(doc, n.id, n.fontWeight, mode);
      }
      if (n.type === "text") msg = msg ?? check("letterSpacing", n.letterSpacing, {}, "letterSpacing");
    }
    if (msg) return msg;
    if (n.type === "frame") {
      for (const c of n.children) {
        const m = visit(c);
        if (m) return m;
      }
    }
  };
  for (const id of doc.rootIds) {
    const m = visit(id);
    if (m) return m;
  }
}
