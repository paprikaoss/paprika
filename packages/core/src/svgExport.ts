import { variantHidden } from "./component.js";
import { resolveResponsiveDoc } from "./responsive.js";
import { contourPathOf, firstPage, pageRoots, paintRootId, resolveAsset, isContainer, isOval, type Document, type Node, type ShadowSpec, type TextNode } from "./schema.js";
import { canvasBounds, escapeHtml, svgAttrs } from "./render.js";
import {
  AUTO_LINE_HEIGHT,
  connectorAttrs,
  connectorLabelAttrs,
  fontAxesCSS,
  fontFeaturesCSS,
  hasExplicitFills,
  modeOf,
  nodeBlendMode,
  nodeGradient,
  nodeShadows,
  outlineBleed,
  pathAttrs,
  svgGradientDef,
  svgGradientInner,
  svgImagePatternDef,
  visibleFills,
  resolveCorners,
  resolveLength,
  resolveValue,
  resolvedFontFamily,
  resolvedFontWeight,
  usedCornerRadii,
  uniformCorner,
  shapeAttrs,
  contourMarkup,
  strokeDasharray,
  strokePositionOf,
  strokeStyleOf,
  gradientCSS,
  LINK_UNDERLINE_OFFSET,
  LINK_UNDERLINE_THICKNESS,
} from "./style.js";
import { shapePadding } from "./diagram.js";
import { layout, type TextWidthMeasurer } from "./layout.js";
import { formatSvgNumber as f, roundedRectD } from "./pathOutline.js";
import { piecesInRange } from "./textRuns.js";
import { svgBackdrop, svgBoxShadows, svgLayerFilter } from "./svgEffects.js";
import { spriteDataURL } from "./sprite.js";

function len(doc: Document, n: Node, v: number | string | undefined): number {
  return resolveLength(doc, v, modeOf(doc, n)) ?? 0;
}

function svgShadowFilter(
  doc: Document,
  n: Node,
  id: string,
  warn: (m: string) => void,
): { defs: string; attr: string } {
  const shadows = nodeShadows(doc, n);
  if (!shadows.length) return { defs: "", attr: "" };
  const mode = modeOf(doc, n);
  const outers: ShadowSpec[] = [];
  for (const s of shadows) {
    if (s.inner) warn("inner shadow: SVG uses only offset, blur and color");
    else outers.push(s);
    if (len(doc, n, s.spread)) warn("shadow with spread: SVG uses only offset, blur and color");
  }
  if (!outers.length) return { defs: "", attr: "" };
  const prims = outers
    .map(
      (s) =>
        `<feDropShadow dx="${f(len(doc, n, s.x))}" dy="${f(len(doc, n, s.y))}" stdDeviation="${f(len(doc, n, s.blur) / 2)}" flood-color="${escapeHtml(String(resolveValue(doc, s.color, mode)))}"/>`,
    )
    .join("");
  return {
    defs: `<filter id="shadow-${id}" x="-50%" y="-50%" width="200%" height="200%">${prims}</filter>`,
    attr: ` filter="url(#shadow-${id})"`,
  };
}

export interface Measure {
  boxes: Record<string, [number, number, number, number]>;
  lines?: Record<string, { t: string; x: number; y: number }[]>;
}

export const MEASURE_SCRIPT = `(() => {
  const r2 = (v) => Math.round(v * 100) / 100;
  const trimSpaces = (t) => {
    let end = t.length;
    while (end > 0 && t[end - 1] === " ") end--;
    return t.slice(0, end);
  };
  const els = Array.from(document.querySelectorAll("[data-paprika-id]"));
  for (const el of els) el.style.transform = "none";
  const boxes = {};
  const lines = {};
  for (const el of els) {
    if (!el.getClientRects().length) continue;
    const id = el.getAttribute("data-paprika-id");
    const b = el.getBoundingClientRect();
    boxes[id] = [r2(b.left + scrollX), r2(b.top + scrollY), r2(b.width), r2(b.height)];
    const type = el.getAttribute("data-paprika-type");
    const host = type === "text" ? el : type === "shape" ? el.lastElementChild : null;
    if (!host) continue;
    const node = host.firstChild;
    if (!node || node.nodeType !== 3 || node.data.length > 5000) continue;
    const probe = document.createElement("span");
    probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
    host.insertBefore(probe, node);
    const base = probe.getBoundingClientRect().bottom;
    host.removeChild(probe);
    const range = document.createRange();
    const out = [];
    let cur = null;
    for (let i = 0; i < node.data.length; i++) {
      const ch = node.data[i];
      if (ch === "\\n") { cur = null; continue; }
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rs = range.getClientRects();
      if (!rs.length) continue;
      const r = rs[rs.length - 1];
      if (!cur || Math.abs(r.top - cur.top) > 1) { cur = { t: "", x: r.left, top: r.top }; out.push(cur); }
      cur.t += ch;
    }
    if (!out.length) continue;
    const offset = base - out[0].top;
    lines[id] = out
      .map((l) => ({ t: trimSpaces(l.t), x: r2(l.x - b.left), y: r2(l.top + offset - b.top) }))
      .filter((l) => l.t);
  }
  return { boxes, lines };
})()`;

export function measureFromLayout(doc: Document, rootId?: string, measureWidth?: TextWidthMeasurer): Measure {
  if (rootId) rootId = paintRootId(doc, rootId);
  const laid = layout(doc, { ...(rootId ? { rootId } : {}), ...(measureWidth ? { measureWidth } : {}) });
  const node = rootId ? doc.nodes[rootId] : undefined;
  if (rootId && !node) throw new Error(`node "${rootId}" does not exist`);
  const page = node ? (node.type === "page" ? node : undefined) : firstPage(doc);
  const single = node && node.type !== "page" ? node : undefined;
  let ox = 0;
  let oy = 0;
  if (single) {
    const b = laid[single.id];
    if (b) {
      ox = b.x;
      oy = b.y;
    }
  } else {
    const cb = canvasBounds(doc, page?.id);
    ox = cb.x;
    oy = cb.y;
  }
  const boxes: Record<string, [number, number, number, number]> = {};
  for (const [id, b] of Object.entries(laid)) {
    boxes[id] = [b.x - ox, b.y - oy, b.width, b.height];
  }
  return { boxes };
}

type Box = [number, number, number, number];

function paint(doc: Document, v: string | undefined, mode: string | undefined, warn: (w: string) => void): string | undefined {
  if (v === undefined) return undefined;
  const s = String(resolveValue(doc, v, mode)).trim();
  if (/gradient\(/i.test(s) || /url\(/i.test(s)) {
    warn("gradients and background images do not go into SVG; the fill was left out");
    return undefined;
  }
  return s;
}

export function exportSVG(
  rawDoc: Document,
  opts: { rootId?: string; measure?: Measure; measureWidth?: TextWidthMeasurer } = {},
): { svg: string; width: number; height: number; warnings: string[] } {
  const doc = resolveResponsiveDoc(rawDoc);
  const warnings: string[] = [];
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };
  const node = opts.rootId ? doc.nodes[paintRootId(doc, opts.rootId)] : undefined;
  if (opts.rootId && !node) throw new Error(`node "${opts.rootId}" does not exist`);
  const page = node ? (node.type === "page" ? node : undefined) : firstPage(doc);
  const single = node && node.type !== "page" ? node : undefined;
  const roots = single ? [single.id] : pageRoots(doc, page?.id);
  const cb = single ? undefined : canvasBounds(doc, page?.id);
  const measure = opts.measure ?? measureFromLayout(doc, opts.rootId, opts.measureWidth);
  const measured = measure.boxes;
  const boxes = new Map<string, Box>();

  const boxOf = (n: Node, _parent: Box, _inFlow: boolean, _root: boolean): Box | undefined => {
    if (n.type === "page") return undefined;
    return measured[n.id];
  };

  const shapeSVG = (n: Extract<Node, { type: "shape" }>, w: number, h: number): string => {
    const mode = modeOf(doc, n);
    const id = escapeHtml(n.id);
    const a = shapeAttrs(doc, n);
    const sh = svgShadowFilter(doc, n, id, warn);
    const defs = sh.defs;
    const shadowAttr = sh.attr;
    const fill = a.path.fill === "none" || a.path.fill.startsWith("url(") ? a.path.fill : (paint(doc, n.fill, mode, warn) ?? "none");
    let body = `<g${shadowAttr}>${a.svgInner}<path${svgAttrs({ ...a.path, fill })}/>`;
    if (a.fold) body += `<path${svgAttrs(a.fold)}/>`;
    body += "</g>";
    const fs = resolveValue(doc, n.fontSize, mode);
    const size = typeof fs === "number" ? fs : Number.parseFloat(String(fs)) || 16;
    const measuredLines = measure.lines?.[n.id];
    let tspans = "";
    let anchor = "";
    if (measuredLines) tspans = measuredLines.map((l) => `<tspan x="${f(l.x)}" y="${f(l.y)}">${escapeHtml(l.t)}</tspan>`).join("");
    else if (n.text) {
      const [pv, ph] = shapePadding(n);
      const lh = (n.lineHeight === "auto" ? AUTO_LINE_HEIGHT : len(doc, n, n.lineHeight)) * size;
      const lines = n.text.split("\n");
      const top = n.shape === "note" ? pv : (h - lines.length * lh) / 2;
      const ax = n.textAlign === "center" ? w / 2 : n.textAlign === "right" ? w - ph : ph;
      if (n.textAlign !== "left") anchor = ` text-anchor="${n.textAlign === "center" ? "middle" : "end"}"`;
      tspans = lines.map((t, k) => (t ? `<tspan x="${f(ax)}" y="${f(top + k * lh + (lh - size) / 2 + size * 0.8)}">${escapeHtml(t)}</tspan>` : "")).join("");
    }
    if (tspans) {
      const color = escapeHtml(String(resolveValue(doc, n.color, mode)));
      const fsAttr = n.fontStyle === "italic" ? ` font-style="italic"` : "";
      const stParts: string[] = [];
      const axes = fontAxesCSS(n.fontAxes);
      if (axes) stParts.push(`font-variation-settings:${axes}`);
      const feats = fontFeaturesCSS(n.fontFeatures);
      if (feats) stParts.push(`font-feature-settings:${feats}`);
      const stAttr = stParts.length ? ` style="${escapeHtml(stParts.join(";"))}"` : "";
      body += `<text xml:space="preserve" font-family="${escapeHtml(resolvedFontFamily(doc, n.fontFamily, mode))}" font-size="${f(size)}" font-weight="${resolvedFontWeight(doc, n.fontWeight, mode)}"${fsAttr} fill="${color}"${anchor}${stAttr}>${tspans}</text>`;
    }
    return `${defs ? `<defs>${defs}</defs>` : ""}${body}`;
  };

  const origin: Box = [0, 0, 0, 0];
  const emitted = new Map<string, string>();
  const rootSet = new Set(roots);
  let pageBackdrop = "";
  const stripIds = (m: string) => m.replace(/ data-paprika-id="[^"]*"| data-name="[^"]*"/g, "");
  const behindOf = (n: Node, b: Box): string => {
    const chain: Node[] = [];
    let cur = n.parentId ? doc.nodes[n.parentId] : undefined;
    let top: Node = n;
    while (cur && cur.type !== "page" && !rootSet.has(top.id)) {
      chain.unshift(cur);
      top = cur;
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    }
    const at = (p: Box, m: string) => (m ? `<g transform="translate(${f(p[0] - b[0])} ${f(p[1] - b[1])})">${stripIds(m)}</g>` : "");
    const parts: string[] = [];
    if (pageBackdrop) parts.push(at(origin, pageBackdrop));
    for (const r of roots) {
      if (r === top.id) break;
      parts.push(at(origin, emitted.get(r) ?? ""));
    }
    chain.forEach((a, i) => {
      const pa = i === 0 ? origin : boxes.get(chain[i - 1]!.id);
      if (!pa) return;
      parts.push(at(pa, emit(a, pa, i === 0, true)));
      const next = chain[i + 1] ?? n;
      const ab = boxes.get(a.id);
      if (!ab || !isContainer(a)) return;
      for (const c of a.children) {
        if (c === next.id) break;
        parts.push(at(ab, emitted.get(c) ?? ""));
      }
    });
    return parts.join("");
  };

  const emit = (n: Node, parent: Box, root: boolean, bodyOnly = false): string => {
    const out = emitNode(n, parent, root, bodyOnly);
    if (!bodyOnly) emitted.set(n.id, out);
    return out;
  };

  const emitNode = (n: Node, parent: Box, root: boolean, bodyOnly: boolean): string => {
    if (n.type === "page" || n.type === "sprite_layer") return "";
    const pn = n.parentId ? doc.nodes[n.parentId] : undefined;
    const inFlow = !root && pn?.type === "frame" && !!pn.layout && pn.layout.mode !== "none";
    const b = boxOf(n, parent, inFlow, root);
    if (!b || !n.visible || variantHidden(doc, n)) return "";
    boxes.set(n.id, b);
    const [x, y, w, h] = b;
    let tr = `translate(${f(x - parent[0])} ${f(y - parent[1])})`;
    const rotation = n.type === "group" || n.type === "connector" ? 0 : n.rotation;
    const rx = "rotateX" in n ? (n.rotateX ?? 0) : 0;
    const ry = "rotateY" in n ? (n.rotateY ?? 0) : 0;
    const tz = "translateZ" in n ? (n.translateZ ?? 0) : 0;
    if (rx || ry || tz) {
      let perspD = 0;
      for (let pid = n.parentId; pid; pid = doc.nodes[pid]?.parentId ?? null) {
        const anc = doc.nodes[pid];
        if (anc?.type === "frame" && anc.perspective && anc.perspective > 0) {
          perspD = anc.perspective;
          break;
        }
      }
      const radX = (rx * Math.PI) / 180;
      const radY = (ry * Math.PI) / 180;
      const radZ = (rotation * Math.PI) / 180;
      const cosX = Math.cos(radX);
      const sinX = Math.sin(radX);
      const cosY = Math.cos(radY);
      const sinY = Math.sin(radY);
      const cosZ = Math.cos(radZ);
      const sinZ = Math.sin(radZ);
      const s = perspD > 0 ? perspD / Math.max(1e-3, perspD - tz) : 1;
      const a = cosY * cosZ * s;
      const b = (sinZ * cosX + cosZ * sinY * sinX) * s;
      const c = -cosY * sinZ * s;
      const d = (cosZ * cosX - sinZ * sinY * sinX) * s;
      const ox = w / 2;
      const oy = h / 2;
      const e = ox - a * ox - c * oy;
      const fm = oy - b * ox - d * oy;
      tr += ` matrix(${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(e)} ${f(fm)})`;
      warn("3D transform (rotateX/rotateY/translateZ) on node is approximated as 2D affine in SVG");
    } else if (rotation) {
      tr += ` rotate(${f(rotation)} ${f(w / 2)} ${f(h / 2)})`;
    }
    const id = escapeHtml(n.id);
    let open = `<g data-paprika-id="${id}"${n.name ? ` data-name="${escapeHtml(n.name)}"` : ""} transform="${tr}"`;
    if (n.opacity !== 1) open += ` opacity="${f(n.opacity)}"`;
    const bm = nodeBlendMode(n);
    if (bm) open += ` style="mix-blend-mode:${bm}"`;
    open += ">";
    const kids = () => (!bodyOnly && isContainer(n) ? n.children.map((c) => doc.nodes[c]).filter((c): c is Node => !!c).map((c) => emit(c, b, false)).join("") : "");
    if (n.type === "group") return `${open}${kids()}</g>`;
    if (n.type === "connector") {
      const a = connectorAttrs(doc, n);
      const label = connectorLabelAttrs(doc, n);
      const text = label ? `<text${svgAttrs(label)}>${escapeHtml(n.label!)}</text>` : "";
      return `${open}<path${svgAttrs(a)}/>${text}</g>`;
    }
    if (n.type === "shape") {
      const lf = svgLayerFilter(doc, n, id, w, h);
      if (n.backdropFilter) warn("backdropFilter on diagram shapes does not go into SVG");
      return `${open}${lf.defs ? `<defs>${lf.defs}</defs>` : ""}${lf.open}${shapeSVG(n, w, h)}${lf.close}</g>`;
    }

    const mode = modeOf(doc, n);
    const cssBox = n.type !== "text" && n.type !== "path" && !(n.type === "frame" && contourPathOf(n));
    const sh = n.type === "text" || cssBox ? { defs: "", attr: "" } : svgShadowFilter(doc, n, id, warn);
    let defs = sh.defs;
    const shadowAttr = sh.attr;
    const explicitFills = hasExplicitFills(n);
    const painted = !explicitFills && nodeGradient(n) ? svgGradientInner(doc, n, w, h, false) : undefined;
    const fill = n.type === "path" || explicitFills ? undefined : painted ? (painted.fill === "none" ? undefined : painted.fill) : paint(doc, n.fill, mode, warn);
    const sw = n.type !== "path" && n.stroke && len(doc, n, n.stroke.width) > 0 ? len(doc, n, n.stroke.width) : 0;
    const pos = sw && n.stroke ? strokePositionOf(n) : "inside";
    const style = sw && n.stroke ? strokeStyleOf(n.stroke) : "solid";
    const dash = sw && n.stroke ? strokeDasharray(sw, style) : undefined;
    const dashAttr = dash ? ` stroke-dasharray="${escapeHtml(dash)}"` : "";
    const strokeAttr = sw
      ? ` stroke="${escapeHtml(String(resolveValue(doc, n.stroke!.color, mode)))}" stroke-width="${f(sw)}"${dashAttr}`
      : "";
    const fillAttr = ` fill="${escapeHtml(fill ?? "none")}"`;
    const insetBy = pos === "inside" ? sw / 2 : pos === "outside" ? -sw / 2 : 0;
    const inset = `x="${f(insetBy)}" y="${f(insetBy)}" width="${f(Math.max(0, w - insetBy * 2))}" height="${f(Math.max(0, h - insetBy * 2))}"`;
    const cp = contourPathOf(n);
    const boxRadius =
      cp || isOval(n) || n.type === "path" || !("radius" in n)
        ? undefined
        : usedCornerRadii(w, h, resolveCorners(doc, n.radius, mode));
    const even = !boxRadius || uniformCorner(boxRadius) !== undefined;
    const r = boxRadius && even ? boxRadius[0] : 0;
    const radius = r ? ` rx="${f(Math.max(0, r - insetBy))}"` : "";
    const clipRadius = r ? ` rx="${f(r)}"` : "";
    const cornerPath = () => {
      const insetR = boxRadius!.map((c) => Math.max(0, c - insetBy)) as [number, number, number, number];
      return roundedRectD(insetBy, insetBy, Math.max(0, w - insetBy * 2), Math.max(0, h - insetBy * 2), insetR);
    };
    const bleed = n.type === "frame" && n.clip ? outlineBleed(doc, n, mode) : 0;
    const cpTransform = cp ? ` transform="matrix(${f(w / cp.viewBox[2])} 0 0 ${f(h / cp.viewBox[3])} ${f((-cp.viewBox[0] * w) / cp.viewBox[2])} ${f((-cp.viewBox[1] * h) / cp.viewBox[3])})"` : "";
    const clipDef = (clipId: string) => {
      if (cp) return `<clipPath id="${clipId}"><path d="${escapeHtml(cp.d)}" clip-rule="${cp.fillRule}"${cpTransform}/></clipPath>`;
      if (isOval(n)) {
        return `<clipPath id="${clipId}"><ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(w / 2 + bleed)}" ry="${f(h / 2 + bleed)}"/></clipPath>`;
      }
      if (!bleed) {
        return even
          ? `<clipPath id="${clipId}"><rect width="${f(w)}" height="${f(h)}"${clipRadius}/></clipPath>`
          : `<clipPath id="${clipId}"><path d="${roundedRectD(0, 0, w, h, boxRadius!)}"/></clipPath>`;
      }
      const grown = (boxRadius ?? [0, 0, 0, 0]).map((c) => (c > 0 ? c + bleed : 0)) as [number, number, number, number];
      return `<clipPath id="${clipId}"><path d="${roundedRectD(-bleed, -bleed, w + bleed * 2, h + bleed * 2, grown)}"/></clipPath>`;
    };
    let body = "";
    const layeredFills = (shapeKind: "rect" | "path" | "ellipse"): string => {
      const vis = visibleFills(n);
      if (vis.length === 0) return "";
      let layers = "";
      let hasBlend = false;
      vis.forEach((layer, idx) => {
        const op = layer.opacity ?? 1;
        const lbm = layer.blendMode ?? "normal";
        if (lbm !== "normal") hasBlend = true;
        const opAttr = op < 1 ? ` fill-opacity="${f(op)}"` : "";
        const bmAttr = lbm !== "normal" ? ` style="mix-blend-mode:${lbm}"` : "";
        const geom = (fillSpec: string, useOp = true) => {
          const oa = useOp ? opAttr : "";
          if (shapeKind === "ellipse") {
            return `<ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(Math.max(0, (w - insetBy * 2) / 2))}" ry="${f(Math.max(0, (h - insetBy * 2) / 2))}" fill="${fillSpec}"${oa}${bmAttr}/>`;
          }
          if (shapeKind === "path") {
            return `<path d="${cornerPath()}" fill="${fillSpec}"${oa}${bmAttr}/>`;
          }
          return `<rect ${inset}${radius} fill="${fillSpec}"${oa}${bmAttr}/>`;
        };
        if (layer.kind === "solid") {
          const c = paint(doc, layer.color, mode, warn);
          if (c) layers += geom(escapeHtml(c));
          return;
        }
        if (layer.kind === "image" || layer.kind === "noise" || layer.kind === "mesh" || layer.kind === "halftone" || layer.kind === "warp") {
          const pid = escapeHtml(`paprika-flp-${id}-${idx}`);
          const def = svgImagePatternDef(doc, layer, pid, w, h, mode);
          if (!def) return;
          defs += def;
          layers += geom(`url(#${pid})`, layer.kind === "image");
          return;
        }
        const g = layer.gradient;
        if (g.type === "linear" || g.type === "radial") {
          const gid = escapeHtml(`paprika-fl-${id}-${idx}`);
          defs += svgGradientDef(doc, g, gid, w, h, mode, false);
          layers += geom(`url(#${gid})`);
          return;
        }
        const maskId = escapeHtml(`paprika-flm-${id}-${idx}`);
        const maskShape =
          shapeKind === "ellipse"
            ? `<ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(Math.max(0, (w - insetBy * 2) / 2))}" ry="${f(Math.max(0, (h - insetBy * 2) / 2))}" fill="white"/>`
            : shapeKind === "path"
              ? `<path d="${cornerPath()}" fill="white"/>`
              : `<rect ${inset}${radius} fill="white"/>`;
        defs += `<mask id="${maskId}">${maskShape}</mask>`;
        const css = escapeHtml(gradientCSS(doc, g, mode, false, op));
        layers += `<foreignObject x="0" y="0" width="${f(w)}" height="${f(h)}" mask="url(#${maskId})"${bmAttr}><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:${css}"></div></foreignObject>`;
      });
      return hasBlend ? `<g style="isolation:isolate">${layers}</g>` : layers;
    };
    const ovalBody = () => {
      if (explicitFills) {
        const layers = layeredFills("ellipse");
        const strokeEl = sw || shadowAttr ? `<ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(Math.max(0, (w - insetBy * 2) / 2))}" ry="${f(Math.max(0, (h - insetBy * 2) / 2))}" fill="none"${strokeAttr}${shadowAttr}/>` : "";
        return `${layers}${strokeEl}`;
      }
      return `<ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(Math.max(0, (w - insetBy * 2) / 2))}" ry="${f(Math.max(0, (h - insetBy * 2) / 2))}"${fillAttr}${strokeAttr}${shadowAttr}/>`;
    };
    const boxBody = () => {
      if (explicitFills) {
        const kind = !even && boxRadius ? "path" : "rect";
        body += layeredFills(kind);
        if (sw || shadowAttr) {
          if (kind === "path") body += `<path d="${cornerPath()}" fill="none"${strokeAttr}${shadowAttr}/>`;
          else body += `<rect ${inset}${radius} fill="none"${strokeAttr}${shadowAttr}/>`;
        }
        return;
      }
      if (!even && boxRadius) {
        if (fill || sw || shadowAttr) body += `<path d="${cornerPath()}"${fillAttr}${strokeAttr}${shadowAttr}/>`;
      } else if (fill || sw) body += `<rect ${inset}${radius}${fillAttr}${strokeAttr}${shadowAttr}/>`;
      else if (shadowAttr) body += `<rect width="${f(w)}" height="${f(h)}"${radius} fill="none"${shadowAttr}/>`;
    };
    switch (n.type) {
      case "frame":
        if (cp && n.type === "frame") {
          const m = contourMarkup(doc, n, cp, `paprika-cp-${id}-`);
          if (m.paint) body += `<svg width="${f(w)}" height="${f(h)}" viewBox="${cp.viewBox.map(f).join(" ")}" preserveAspectRatio="none" overflow="visible">${m.paint}</svg>`;
        } else if (!isOval(n)) boxBody();
        else if (explicitFills || fill || sw || shadowAttr) body += ovalBody();
        break;
      case "rect":
      case "text":
      case "image":
      case "embed":
      case "sprite":
        boxBody();
        break;
      case "ellipse":
        body += ovalBody();
        break;
      case "path": {
        const a = pathAttrs(doc, n);
        const pfill = a.path.fill === "none" || a.path.fill.startsWith("url(") ? a.path.fill : paint(doc, n.fill, mode, warn) ?? "none";
        body += `<svg width="${f(w)}" height="${f(h)}"${svgAttrs(a.svg)} overflow="visible">${a.svgInner}<path${svgAttrs({ ...a.path, fill: pfill })}${shadowAttr}/></svg>`;
        break;
      }
    }
    if (painted && n.type !== "path") body = painted.inner + body;
    let under = "";
    if (cssBox) {
      const g = { w, h, radii: boxRadius ?? ([0, 0, 0, 0] as [number, number, number, number]), oval: isOval(n), border: pos === "inside" ? sw : 0 };
      const bs = svgBoxShadows(doc, n, id, g);
      defs += bs.defs;
      body += bs.inner;
      const bd = "backdropFilter" in n && n.backdropFilter ? svgBackdrop(doc, n, id, g, bodyOnly ? "" : behindOf(n, b)) : { defs: "", body: "" };
      defs += bd.defs;
      under = bs.outer + bd.body;
    } else if ("backdropFilter" in n && n.backdropFilter) warn("backdropFilter on paths and outlined frames does not go into SVG");
    const lf = n.type === "text" ? { defs: "", open: "", close: "" } : svgLayerFilter(doc, n, id, w, h);
    defs += lf.defs;
    if (n.type === "text") {
      const fs = resolveValue(doc, n.fontSize, mode);
      const size = typeof fs === "number" ? fs : Number.parseFloat(String(fs)) || 16;
      const color = escapeHtml(String(resolveValue(doc, n.color, mode)));
      const measuredLines = measure.lines?.[n.id];
      let tspans = "";
      let anchor = "";
      if (measuredLines) {
        tspans = measuredLines.map((l) => `<tspan x="${f(l.x)}" y="${f(l.y)}">${escapeHtml(l.t)}</tspan>`).join("");
      } else {
        const mult = n.lineHeight === "auto" ? AUTO_LINE_HEIGHT : len(doc, n, n.lineHeight);
        const ax = n.textAlign === "center" ? w / 2 : n.textAlign === "right" ? w : 0;
        if (n.textAlign !== "left") anchor = ` text-anchor="${n.textAlign === "center" ? "middle" : "end"}"`;
        if (!n.runs?.length) {
          const lh = mult * size;
          tspans = n.text
            .split("\n")
            .map((t, k) => (t ? `<tspan x="${f(ax)}" y="${f(k * lh + (lh - size) / 2 + size * 0.8)}">${escapeHtml(t)}</tspan>` : ""))
            .join("");
        } else {
          let abs = 0;
          let top = 0;
          tspans = n.text
            .split("\n")
            .map((t) => {
              const sizeL = lineRunSize(doc, n, t, abs, size, mode);
              const lh = mult * sizeL;
              const y = top + (lh - sizeL) / 2 + sizeL * 0.8;
              const piece = t ? `<tspan x="${f(ax)}" y="${f(y)}">${richLineInner(doc, n, t, abs, mode, f)}</tspan>` : "";
              top += lh;
              abs += t.length + 1;
              return piece;
            })
            .join("");
        }
      }
      const ls = n.letterSpacing ? ` letter-spacing="${f(len(doc, n, n.letterSpacing))}"` : "";
      const fsAttr = n.fontStyle === "italic" ? ` font-style="italic"` : "";
      const stParts: string[] = [];
      const axes = fontAxesCSS(n.fontAxes);
      if (axes) stParts.push(`font-variation-settings:${axes}`);
      const feats = fontFeaturesCSS(n.fontFeatures);
      if (feats) stParts.push(`font-feature-settings:${feats}`);
      const stAttr = stParts.length ? ` style="${escapeHtml(stParts.join(";"))}"` : "";
      body += `<text xml:space="preserve" font-family="${escapeHtml(resolvedFontFamily(doc, n.fontFamily, mode))}" font-size="${f(size)}" font-weight="${resolvedFontWeight(doc, n.fontWeight, mode)}"${fsAttr} fill="${color}"${ls}${anchor}${stAttr}>${tspans}</text>`;
    }
    if (n.type === "image" || n.type === "sprite") {
      const sprite = n.type === "sprite";
      const fit = sprite ? "none" : n.fit === "cover" ? "xMidYMid slice" : n.fit === "contain" ? "xMidYMid meet" : "none";
      const pix = sprite || n.rendering === "pixelated" ? ` style="image-rendering:pixelated"` : "";
      const href = sprite ? spriteDataURL(doc, n.id) : escapeHtml(resolveAsset(doc, n.src));
      if (boxRadius && boxRadius.some((c) => c > 0)) {
        defs += clipDef(`clip-${id}`);
        body += `<image href="${href}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="${fit}"${pix} clip-path="url(#clip-${id})"/>`;
      } else body += `<image href="${href}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="${fit}"${pix}/>`;
    }
    if (n.type === "embed") {
      const poster = n.poster ? resolveAsset(doc, n.poster) : "";
      if (poster) {
        const fit = n.fit === "cover" ? "xMidYMid slice" : n.fit === "contain" ? "xMidYMid meet" : "none";
        const href = escapeHtml(poster);
        if (boxRadius && boxRadius.some((c) => c > 0)) {
          defs += clipDef(`clip-${id}`);
          body += `<image href="${href}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="${fit}" clip-path="url(#clip-${id})"/>`;
        } else body += `<image href="${href}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="${fit}"/>`;
      } else {
        const detail = n.kind === "code" && n.component ? `<${n.component} />` : n.title;
        const label = escapeHtml(`${n.kind.toUpperCase()}${detail ? ` · ${detail}` : ""}`);
        body += `<text x="${f(w / 2)}" y="${f(h / 2)}" text-anchor="middle" dominant-baseline="central" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="600" fill="#64748b">${label}</text>`;
      }
    }
    if (n.type === "frame") {
      const inner = kids();
      if (n.clip && inner) {
        defs += clipDef(`clip-${id}`);
        body += `<g clip-path="url(#clip-${id})">${inner}</g>`;
      } else body += inner;
    }
    const ring = n.type === "text" ? "" : outlineRing(doc, n, w, h, boxRadius, mode);
    return `${open}${defs ? `<defs>${defs}</defs>` : ""}${lf.open}${under}${body}${ring}${lf.close}</g>`;
  };

  let bg = "";
  if (!single) {
    if (page && hasExplicitFills(page)) {
      const vis = visibleFills(page);
      let pDefs = "";
      let pLayers = "";
      let pHasBlend = false;
      vis.forEach((layer, idx) => {
        const op = layer.opacity ?? 1;
        const lbm = layer.blendMode ?? "normal";
        if (lbm !== "normal") pHasBlend = true;
        const opAttr = op < 1 ? ` fill-opacity="${f(op)}"` : "";
        const bmAttr = lbm !== "normal" ? ` style="mix-blend-mode:${lbm}"` : "";
        if (layer.kind === "solid") {
          const c = String(resolveValue(doc, layer.color, page.mode));
          pLayers += `<rect width="${f(cb!.width)}" height="${f(cb!.height)}" fill="${escapeHtml(c)}"${opAttr}${bmAttr}/>`;
        } else if (layer.kind === "image" || layer.kind === "noise" || layer.kind === "mesh" || layer.kind === "halftone" || layer.kind === "warp") {
          const pid = escapeHtml(`paprika-pgp-${page.id}-${idx}`);
          const def = svgImagePatternDef(doc, layer, pid, cb!.width, cb!.height, page.mode);
          if (def) {
            pDefs += def;
            const oa = layer.kind === "image" ? opAttr : "";
            pLayers += `<rect width="${f(cb!.width)}" height="${f(cb!.height)}" fill="url(#${pid})"${oa}${bmAttr}/>`;
          }
        } else if (layer.gradient.type === "linear" || layer.gradient.type === "radial") {
          const gid = escapeHtml(`paprika-pg-${page.id}-${idx}`);
          pDefs += svgGradientDef(doc, layer.gradient, gid, cb!.width, cb!.height, page.mode, false);
          pLayers += `<rect width="${f(cb!.width)}" height="${f(cb!.height)}" fill="url(#${gid})"${opAttr}${bmAttr}/>`;
        } else {
          const css = escapeHtml(gradientCSS(doc, layer.gradient, page.mode, false, op));
          pLayers += `<foreignObject x="0" y="0" width="${f(cb!.width)}" height="${f(cb!.height)}"${bmAttr}><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:${css}"></div></foreignObject>`;
        }
      });
      bg = `${pDefs ? `<defs>${pDefs}</defs>` : ""}${pHasBlend ? `<g style="isolation:isolate">${pLayers}</g>` : pLayers}`;
    } else {
      const pagePaint = page && nodeGradient(page) ? svgGradientInner(doc, page, cb?.width ?? 1, cb?.height ?? 1, false) : undefined;
      bg = `${pagePaint?.inner ?? ""}<rect width="${f(cb!.width)}" height="${f(cb!.height)}" fill="${escapeHtml(pagePaint ? pagePaint.fill : page?.fill ? String(resolveValue(doc, page.fill, page.mode)) : "#ffffff")}"/>`;
    }
  }
  pageBackdrop = bg;
  const content = roots
    .map((r) => doc.nodes[r])
    .filter((n): n is Node => !!n)
    .map((n) => emit(n, origin, true))
    .join("");
  let width: number, height: number;
  if (single) {
    const b = boxes.get(single.id);
    width = b ? b[2] : 1;
    height = b ? b[3] : 1;
  } else {
    width = cb!.width;
    height = cb!.height;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${f(width)}" height="${f(height)}" viewBox="0 0 ${f(width)} ${f(height)}">${bg}${content}</svg>`;
  return { svg, width, height, warnings };
}

function outlineRing(doc: Document, n: Node, w: number, h: number, radii: [number, number, number, number] | undefined, mode: string | undefined): string {
  if (!("outline" in n) || !n.outline) return "";
  const o = n.outline;
  const ow = resolveLength(doc, o.width, mode) ?? 0;
  if (ow <= 0) return "";
  const off = o.offset === undefined ? 0 : (resolveLength(doc, o.offset, mode) ?? 0);
  const out = off + ow / 2;
  const style = o.style ?? "solid";
  const dash = strokeDasharray(ow, style);
  const attrs = ` fill="none" stroke="${escapeHtml(String(resolveValue(doc, o.color, mode)))}" stroke-width="${f(ow)}"${dash ? ` stroke-dasharray="${escapeHtml(dash)}"` : ""}`;
  const x = -out;
  const y = -out;
  const rw = Math.max(0, w + out * 2);
  const rh = Math.max(0, h + out * 2);
  if (isOval(n)) return `<ellipse cx="${f(w / 2)}" cy="${f(h / 2)}" rx="${f(rw / 2)}" ry="${f(rh / 2)}"${attrs}/>`;
  if (radii && uniformCorner(radii) === undefined) {
    const grown = radii.map((c) => (c > 0 ? Math.max(0, c + out) : 0)) as [number, number, number, number];
    return `<path d="${roundedRectD(x, y, rw, rh, grown)}"${attrs}/>`;
  }
  const r = radii && radii[0] > 0 ? ` rx="${f(Math.max(0, radii[0] + out))}"` : "";
  return `<rect x="${f(x)}" y="${f(y)}" width="${f(rw)}" height="${f(rh)}"${r}${attrs}/>`;
}

function numSize(doc: Document, value: TextNode["fontSize"], fallback: number, mode: string | undefined): number {
  const fs = resolveValue(doc, value, mode);
  const size = typeof fs === "number" ? fs : Number.parseFloat(String(fs));
  return Number.isFinite(size) && size !== 0 ? size : fallback;
}

function lineRunSize(doc: Document, n: TextNode, line: string, abs: number, base: number, mode: string | undefined): number {
  let size = base;
  const end = abs + line.length;
  for (const run of n.runs ?? []) {
    if (run.fontSize === undefined || run.end <= abs || run.start >= end) continue;
    size = Math.max(size, numSize(doc, run.fontSize, base, mode));
  }
  return size;
}

function richLineInner(
  doc: Document,
  n: TextNode,
  line: string,
  abs: number,
  mode: string | undefined,
  f: (n: number) => string,
): string {
  return piecesInRange(line, abs, n.runs)
    .map((p) => {
      if (!p.run) return escapeHtml(p.text);
      const attrs: string[] = [];
      if (p.run.fontWeight !== undefined) attrs.push(` font-weight="${p.run.fontWeight}"`);
      if (p.run.color !== undefined) attrs.push(` fill="${escapeHtml(String(resolveValue(doc, p.run.color, mode)))}"`);
      if (p.run.fontSize !== undefined) attrs.push(` font-size="${f(numSize(doc, p.run.fontSize, 16, mode))}"`);
      if (p.run.italic) attrs.push(` font-style="italic"`);
      if (p.run.href) {
        attrs.push(` text-decoration="underline"`);
        attrs.push(` style="text-decoration-thickness:${LINK_UNDERLINE_THICKNESS.replace(", ", ",")};text-underline-offset:${LINK_UNDERLINE_OFFSET};text-decoration-skip-ink:auto"`);
      }
      const inner = `<tspan${attrs.join("")}>${escapeHtml(p.text)}</tspan>`;
      if (p.run.href) return `<a href="${escapeHtml(p.run.href)}">${inner}</a>`;
      return inner;
    })
    .join("");
}
