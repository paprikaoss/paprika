import { variantHidden } from "./component.js";
import { hasResponsiveFrames, responsiveStylesheet } from "./responsive.js";
import { firstPage, frameFluid, paintRootId, isRootFrame, pageRoots, resolveAsset, type Document, type Node } from "./schema.js";
import {
  SHAPE_SVG_CSS,
  SHAPE_TEXT_CSS,
  connectorAttrs,
  connectorLabelAttrs,
  cssToString,
  cssValue,
  fillsCSS,
  gradientCSS,
  hasExplicitFills,
  modeOf,
  nodeGradient,
  nodeStyle,
  pathAttrs,
  resolveValue,
  safeStyleCSS,
  shaderFilterDefs,
  shapeAttrs,
  textRunCSS,
  tokenStylesheet,
  type CSS,
} from "./style.js";
import { textPieces } from "./textRuns.js";
import { spriteDataURL } from "./sprite.js";
import { exportFontPlan, type ExportFontsMode } from "./exportFonts.js";

const kebab = (k: string) => k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
export const svgAttrs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k === "viewBox" || k === "preserveAspectRatio" ? k : kebab(k)}="${escapeHtml(String(v))}"`)
    .join("");

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rootBounds(doc: Document, id: string): Bounds {
  const n = doc.nodes[id];
  if (!n) throw new Error(`node "${id}" does not exist`);
  if (n.type === "page" || n.type === "sprite_layer") return canvasBounds(doc, id);
  const w = typeof n.width === "number" ? n.width : 1;
  const h = typeof n.height === "number" ? n.height : 1;
  return { x: n.x, y: n.y, width: Math.max(1, w), height: Math.max(1, h) };
}

export function canvasBounds(doc: Document, pageId?: string): Bounds {
  const roots = pageRoots(doc, pageId);
  if (roots.length === 0) return { x: 0, y: 0, width: 800, height: 600 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const id of roots) {
    const b = rootBounds(doc, id);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function modeAttr(node: Node): string {
  return (node.type === "frame" || node.type === "page") && node.mode ? ` data-paprika-mode="${escapeHtml(node.mode)}"` : "";
}

export type StyleEmitter = (css: CSS, owner: Node | string) => string;

export const htmlStyleAttr: StyleEmitter = (css) => ` style="${escapeHtml(cssToString(css))}"`;

export const jsxStyleAttr: StyleEmitter = (css) => ` style=${jsxStyle(css)}`;

function useFluid(doc: Document, node: Node, asRoot: boolean): boolean {
  return !!frameFluid(node, doc) && (asRoot || isRootFrame(doc, node));
}

function applyFluid(doc: Document, css: CSS, node: Node) {
  const f = frameFluid(node, doc);
  if (!f) return;
  css.width = "100%";
  css.minWidth = `${f.min}px`;
  css.maxWidth = `${f.max}px`;
  delete css.flexShrink;
}

function fluidData(doc: Document, node: Node): string {
  const f = frameFluid(node, doc);
  if (!f || node.type !== "frame" || typeof node.width !== "number") return "";
  return ` data-paprika-width="${node.width}" data-paprika-min-width="${f.min}" data-paprika-max-width="${f.max}"`;
}

function aggregateFluid(doc: Document, nodes: Node[]): { min: number; max: number } | null {
  const fluids = nodes.map((n) => frameFluid(n, doc)).filter((f): f is { min: number; max: number } => !!f);
  if (!fluids.length) return null;
  return { min: Math.min(...fluids.map((f) => f.min)), max: Math.max(...fluids.map((f) => f.max)) };
}

export function bodySizeCSS(bounds: Bounds, fluid: { min: number; max: number } | null, auto?: { w: boolean; h: boolean }): string {
  const height = auto?.h ? "min-height:1px" : `height:${bounds.height}px`;
  if (!fluid) return `${auto?.w ? "" : `width:${bounds.width}px;`}${height}`;
  return `width:100%;min-width:${fluid.min}px;max-width:${fluid.max}px;margin-left:auto;margin-right:auto;${height}`;
}

export interface LinkCtx {
  z: number;
  pe: boolean;
  inA: boolean;
  ha: boolean;
}

export const LINK_ROOT: LinkCtx = { z: 0, pe: false, inA: false, ha: false };

const JSX_ENTITY = /\\|&[#A-Za-z0-9]+;/;

export function jsxAttrValue(s: string): string {
  const j = JSON.stringify(s);
  return JSX_ENTITY.test(j) ? `{${j}}` : j;
}

function isHidden(doc: Document, node: Node): boolean {
  return node.type === "page" ? false : !node.visible || variantHidden(doc, node);
}

const CONTEXT_KEYS = ["opacity", "transform", "filter", "backdropFilter", "mixBlendMode", "isolation", "clipPath", "mask", "perspective"];

function createsContext(css: CSS): boolean {
  return CONTEXT_KEYS.some((k) => k in css);
}

function hasRunLink(node: Extract<Node, { type: "text" }>): boolean {
  return !!node.runs?.length && textPieces(node.text, node.runs).some((p) => !!p.run?.href);
}

function selfAnchor(node: Node): boolean {
  return (node.type === "frame" || node.type === "text") && !!node.href;
}

// True when some descendant (any depth) is emitted as an <a>: a frame/text with href or a text run with href.
function anchorInside(doc: Document, node: Node): boolean {
  if (node.type === "text") return hasRunLink(node);
  if (node.type !== "frame" && node.type !== "group" && node.type !== "page") return false;
  return node.children.some((id) => {
    const c = doc.nodes[id];
    return !!c && !isHidden(doc, c) && (selfAnchor(c) || anchorInside(doc, c));
  });
}

// A block with href that holds another link cannot be an <a> (nested <a> is invalid HTML): it becomes a <div> plus a
// clickable-card overlay <a> as its first child. `lk.z` is the z-index of the enclosing overlay (0 when there is none):
// every link below it is lifted above it so it stays clickable.
function needsOverlay(doc: Document, node: Node): boolean {
  return selfAnchor(node) && anchorInside(doc, node);
}

function trimSpaces(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s[a] === " ") a++;
  while (b > a && s[b - 1] === " ") b--;
  return s.slice(a, b);
}

// Accessible name of the overlay link: the node name, else the text content (text nodes), else the href itself.
function overlayLabel(node: Node): string {
  if (node.name) return node.name;
  if (node.type === "text") {
    // ASCII-only normalisation keeps the Go mirror byte-identical (no Unicode whitespace or UTF-16 slicing differences).
    const t = trimSpaces(node.text.replace(/[\r\n\t]+/g, " "));
    if (t) return t;
  }
  return (node as { href?: string }).href ?? "";
}

function overlayCSS(z: number, pe: boolean): CSS {
  const css: CSS = { position: "absolute", inset: "0", zIndex: z, outlineOffset: "-2px" };
  if (pe) css.pointerEvents = "auto";
  return css;
}

interface NodeLinks {
  sup: boolean;
  overlay: boolean;
  plain: boolean;
  kids: LinkCtx;
}

// Decides how `node` takes part in the link layering and records it in `css`. `sup`: its links are dropped (hidden inside
// an <a>). `lifted`: an ancestor of a link that creates a stacking context would trap the link below the card overlay, so it
// is raised above the overlay and made click-through, and the links below it opt back in.
function layerLinks(doc: Document, node: Node, css: CSS, lk: LinkCtx): NodeLinks {
  const sup = lk.ha || (lk.inA && isHidden(doc, node));
  const overlay = !sup && needsOverlay(doc, node);
  const plain = !sup && selfAnchor(node) && !overlay;
  const lifted = lk.z > 0 && !lk.pe && !sup && !plain && anchorInside(doc, node) && createsContext(css);
  if (lk.z > 0 && plain) css.zIndex = lk.z + 1;
  if (lifted) {
    css.zIndex = lk.z + 1;
    css.pointerEvents = "none";
  }
  if (lk.pe && plain) css.pointerEvents = "auto";
  return { sup, overlay, plain, kids: { z: overlay ? lk.z + 1 : lk.z, pe: lk.pe || lifted, inA: lk.inA || plain, ha: sup } };
}

function richText(doc: Document, node: Extract<Node, { type: "text" }>, vars: boolean, jsx: boolean, lk: LinkCtx = LINK_ROOT): string {
  if (!node.runs?.length) return jsx ? jsxText(node.text) : escapeHtml(node.text);
  return textPieces(node.text, node.runs)
    .map((piece) => {
      const body = jsx ? jsxText(piece.text) : escapeHtml(piece.text);
      if (!piece.run) return body;
      const css = textRunCSS(doc, node, piece.run, vars);
      const linked = !!piece.run.href && !lk.ha;
      if (lk.z > 0 && linked) {
        css.position = "relative";
        css.zIndex = lk.z + 1;
      }
      if (lk.pe && linked) css.pointerEvents = "auto";
      const style = jsx ? ` style=${jsxStyle(css)}` : ` style="${escapeHtml(cssToString(css))}"`;
      if (linked) {
        const href = jsx ? jsxAttrValue(piece.run.href!) : `"${escapeHtml(piece.run.href!)}"`;
        return `<a href=${href}${style}>${body}</a>`;
      }
      return `<span${style}>${body}</span>`;
    })
    .join("");
}

function overlayOwner(z: number, pe: boolean): string {
  return `linkOverlay${pe ? "Auto" : ""}${z > 1 ? z : ""}`;
}

function overlayHtml(node: Node, emit: StyleEmitter, z: number, pe: boolean): string {
  const href = (node as { href: string }).href;
  return `<a href="${escapeHtml(href)}" aria-label="${escapeHtml(overlayLabel(node))}"${emit(overlayCSS(z, pe), overlayOwner(z, pe))}></a>`;
}

function overlayJsx(node: Node, emit: StyleEmitter, z: number, pe: boolean, indent: string): string {
  const href = (node as { href: string }).href;
  return `${indent}<a${emit(overlayCSS(z, pe), overlayOwner(z, pe))} href=${jsxAttrValue(href)} aria-label=${jsxAttrValue(overlayLabel(node))}></a>`;
}

function renderNode(doc: Document, node: Node, asRoot: boolean, vars: boolean, emit: StyleEmitter, offset?: { x: number; y: number }, lk: LinkCtx = LINK_ROOT): string {
  const css: CSS = nodeStyle(doc, node, { asRoot, vars, responsiveBase: hasResponsiveFrames(doc) });
  const { overlay, plain, kids: kk } = layerLinks(doc, node, css, lk);
  const kz = kk.z;
  if (offset && !asRoot && node.type !== "page" && node.type !== "sprite_layer") {
    css.left = `${node.x - offset.x}px`;
    css.top = `${node.y - offset.y}px`;
  }
  const fluid = useFluid(doc, node, asRoot);
  if (fluid) applyFluid(doc, css, node);
  const attrs = `data-paprika-id="${escapeHtml(node.id)}" data-paprika-type="${node.type}"${
    node.name ? ` data-name="${escapeHtml(node.name)}"` : ""
  }${fluid ? fluidData(doc, node) : ""}${modeAttr(node)}${emit(css, node)}`;
  switch (node.type) {
    case "frame":
    case "group":
    case "page": {
      const kids = node.children
        .map((c) => doc.nodes[c])
        .filter((c): c is Node => !!c)
        .map((c) => renderNode(doc, c, false, vars, emit, undefined, kk))
        .join("");
      if (overlay) return `<div ${attrs}>${overlayHtml(node, emit, kz, kk.pe)}${kids}</div>`;
      const href = plain && node.type === "frame" ? ` href="${escapeHtml(node.href ?? "")}"` : "";
      const tag = href ? "a" : "div";
      return `<${tag} ${attrs}${href}>${kids}</${tag}>`;
    }
    case "text": {
      if (overlay) return `<div ${attrs}>${overlayHtml(node, emit, kz, kk.pe)}${richText(doc, node, vars, false, kk)}</div>`;
      const tag = plain ? "a" : "div";
      const href = plain ? ` href="${escapeHtml(node.href ?? "")}"` : "";
      return `<${tag} ${attrs}${href}>${richText(doc, node, vars, false, kk)}</${tag}>`;
    }
    case "image": {
      const alt = node.decorative ? "" : node.alt;
      const hidden = node.decorative ? ` alt="" aria-hidden="true" data-paprika-decorative="true"` : ` alt="${escapeHtml(alt)}"`;
      return `<img ${attrs} src="${escapeHtml(resolveAsset(doc, node.src))}"${hidden}>`;
    }
    case "embed": {
      const src = resolveAsset(doc, node.src);
      const poster = node.poster ? resolveAsset(doc, node.poster) : "";
      const titleAttr = node.title ? ` aria-label="${escapeHtml(node.title)}"` : "";
      if (node.kind === "video") {
        const flags = [
          node.autoplay ? " autoplay" : "",
          node.loop ? " loop" : "",
          node.muted ? " muted" : "",
          node.controls ? " controls" : "",
          " playsinline",
        ].join("");
        const posterAttr = poster ? ` poster="${escapeHtml(poster)}"` : "";
        const speedAttr = node.speed !== 1 ? ` data-speed="${node.speed}"` : "";
        return `<video ${attrs} data-paprika-embed="video" src="${escapeHtml(src)}"${posterAttr}${flags}${speedAttr}${titleAttr}></video>`;
      }
      if (node.kind === "code") {
        const compAttr = node.component ? ` data-component="${escapeHtml(node.component)}"` : "";
        const modAttr = node.modulePath ? ` data-module-path="${escapeHtml(node.modulePath)}"` : "";
        const propKeys = node.props ? Object.keys(node.props).sort() : [];
        let propsAttr = "";
        if (propKeys.length > 0 && node.props) {
          const ordered: Record<string, unknown> = {};
          for (const k of propKeys) ordered[k] = node.props[k];
          propsAttr = ` data-props="${escapeHtml(JSON.stringify(ordered))}"`;
        }
        return `<iframe ${attrs} data-paprika-embed="code" src="${escapeHtml(src)}" sandbox="allow-scripts" referrerpolicy="no-referrer"${compAttr}${modAttr}${propsAttr}${titleAttr}></iframe>`;
      }
      const dataAttrs = [
        ` data-paprika-embed="${node.kind}"`,
        ` data-src="${escapeHtml(src)}"`,
        ` data-fit="${node.fit}"`,
        ` data-autoplay="${node.autoplay}"`,
        ` data-loop="${node.loop}"`,
        node.speed !== 1 ? ` data-speed="${node.speed}"` : "",
        node.artboard ? ` data-artboard="${escapeHtml(node.artboard)}"` : "",
        node.stateMachine ? ` data-state-machine="${escapeHtml(node.stateMachine)}"` : "",
      ].join("");
      const inner = poster
        ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(node.title || node.name)}" style="width:100%;height:100%;object-fit:${node.fit};display:block">`
        : `<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font:600 12px/1.2 system-ui,sans-serif;opacity:0.75">${escapeHtml(node.kind.toUpperCase())}${node.title ? ` · ${escapeHtml(node.title)}` : ""}</span>`;
      return `<figure ${attrs}${dataAttrs}${titleAttr}>${inner}</figure>`;
    }
    case "sprite":
      return `<img ${attrs} src="${spriteDataURL(doc, node.id)}" alt="${escapeHtml(node.name ?? "")}">`;
    case "path": {
      const a = pathAttrs(doc, node, { vars });
      return `<svg ${attrs} xmlns="http://www.w3.org/2000/svg"${svgAttrs(a.svg)}>${a.svgInner}<path${svgAttrs(a.path)}/></svg>`;
    }
    case "connector": {
      const label = connectorLabelAttrs(doc, node, { vars });
      const text = label ? `<text${svgAttrs(label)}>${escapeHtml(node.label!)}</text>` : "";
      return `<svg ${attrs} xmlns="http://www.w3.org/2000/svg"><path${svgAttrs(connectorAttrs(doc, node, { vars }))}/>${text}</svg>`;
    }
    case "shape": {
      const a = shapeAttrs(doc, node, { vars });
      const fold = a.fold ? `<path${svgAttrs(a.fold)}/>` : "";
      return `<div ${attrs}><svg xmlns="http://www.w3.org/2000/svg"${svgAttrs(a.svg)}${emit(SHAPE_SVG_CSS, "shapeSvg")}>${a.svgInner}<path${svgAttrs(a.path)}/>${fold}</svg><div${emit(SHAPE_TEXT_CSS, "shapeText")}>${escapeHtml(node.text)}</div></div>`;
    }
    default:
      return `<div ${attrs}></div>`;
  }
}

export interface RenderOptions {
  rootId?: string;
  background?: string;
  cssVariables?: boolean;
  fonts?: ExportFontsMode;
}

function renderCanvas(doc: Document, pageId: string | undefined, vars: boolean, emit: StyleEmitter): { body: string; bounds: Bounds } {
  const bounds = canvasBounds(doc, pageId);
  const body = pageRoots(doc, pageId)
    .map((id) => doc.nodes[id])
    .filter((n): n is Node => !!n)
    .map((n) => renderNode(doc, n, false, vars, emit, { x: bounds.x, y: bounds.y }))
    .join("");
  return { body, bounds };
}

export interface ExportParts {
  body: string;
  bounds: Bounds;
  background: string;
  backgroundBlendMode?: string;
  backgroundSize?: string;
  backgroundRepeat?: string;
  backgroundPosition?: string;
  bodyMode: string;
  vars: boolean;
  fluid: { min: number; max: number } | null;
  auto: { w: boolean; h: boolean };
}

export function exportParts(doc: Document, opts: RenderOptions, emit: StyleEmitter): ExportParts {
  const vars = !!opts.cssVariables;
  let body: string;
  let bounds: Bounds;
  const node = opts.rootId ? doc.nodes[paintRootId(doc, opts.rootId)] : undefined;
  if (opts.rootId && !node) throw new Error(`node "${opts.rootId}" does not exist`);
  const page = node ? (node.type === "page" ? node : undefined) : firstPage(doc);
  let fluidNodes: Node[];
  let auto = { w: false, h: false };
  if (node && node.type !== "page" && node.type !== "sprite_layer") {
    if (node.type !== "connector") auto = { w: typeof node.width !== "number", h: typeof node.height !== "number" };
    bounds = rootBounds(doc, node.id);
    body = renderNode(doc, node, true, vars, emit);
    fluidNodes = [node];
  } else {
    ({ body, bounds } = renderCanvas(doc, page?.id, vars, emit));
    fluidNodes = pageRoots(doc, page?.id)
      .map((id) => doc.nodes[id])
      .filter((n): n is Node => !!n);
  }
  const fluid = aggregateFluid(doc, fluidNodes);
  const pageGradient = page ? nodeGradient(page) : undefined;
  const pageFills = page && hasExplicitFills(page) ? fillsCSS(doc, page.fills!, page.mode, vars) : undefined;
  const background =
    opts.background ??
    (pageFills
      ? pageFills.backgroundImage
      : pageGradient
        ? gradientCSS(doc, pageGradient, page?.mode, vars)
        : page?.fill
          ? cssValue(String(resolveValue(doc, page.fill, page.mode)))
          : "#ffffff");
  const backgroundBlendMode = !opts.background ? pageFills?.backgroundBlendMode : undefined;
  const backgroundSize = !opts.background ? pageFills?.backgroundSize : undefined;
  const backgroundRepeat = !opts.background ? pageFills?.backgroundRepeat : undefined;
  const backgroundPosition = !opts.background ? pageFills?.backgroundPosition : undefined;
  const inherited = node && node.type !== "page" && !modeAttr(node) ? modeOf(doc, node) : page?.mode;
  const bodyMode = vars && inherited ? ` data-paprika-mode="${escapeHtml(inherited)}"` : "";
  return { body, bounds, background, backgroundBlendMode, backgroundSize, backgroundRepeat, backgroundPosition, bodyMode, vars, fluid, auto };
}

const FONT_CSS_FORMAT: Record<string, string> = {
  ttf: "truetype",
  otf: "opentype",
  woff: "woff",
  woff2: "woff2",
};

const SAFE_FONT_SRC = /^data:font\/(ttf|otf|woff|woff2);base64,[A-Za-z0-9+/=]+$/;

function escapeCssString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r|\n/g, " ");
}

export function workspaceFontStylesheet(doc: Pick<Document, "fonts"> | null | undefined): string {
  const fonts = doc?.fonts;
  if (!fonts) return "";
  let out = "";
  for (const key of Object.keys(fonts)) {
    const f = fonts[key];
    if (!f || typeof f.family !== "string" || !f.family.trim() || typeof f.src !== "string" || !SAFE_FONT_SRC.test(f.src)) continue;
    const fmt = FONT_CSS_FORMAT[f.format];
    if (!fmt) continue;
    const weight = typeof f.weight === "number" && Number.isFinite(f.weight) && f.weight >= 100 && f.weight <= 900 ? Math.round(f.weight) : 400;
    const style = f.italic ? "italic" : "normal";
    out += `@font-face{font-family:"${escapeCssString(f.family.trim())}";font-weight:${weight};font-style:${style};font-display:swap;src:url("${f.src}") format("${fmt}");}`;
  }
  return out;
}

export function renderHTML(doc: Document, opts: RenderOptions = {}): { html: string; bounds: Bounds } {
  const p = exportParts(doc, opts, htmlStyleAttr);
  let headLinks = "";
  let fontsCSS = "";
  if (opts.fonts === undefined) {
    fontsCSS = safeStyleCSS(workspaceFontStylesheet(doc));
  } else if (opts.fonts !== "none") {
    const plan = exportFontPlan(doc, { rootId: opts.rootId, fonts: opts.fonts });
    if (plan.headLinks) headLinks = `${plan.headLinks}\n`;
    fontsCSS = safeStyleCSS(plan.workspaceCss);
  }
  const tokensCSS = p.vars ? safeStyleCSS(tokenStylesheet(doc)) : "";
  const respCSS = safeStyleCSS(responsiveStylesheet(doc, opts.rootId, p.vars));
  const fxDefsRaw = shaderFilterDefs(doc, opts.rootId);
  const fxDefsSvg = fxDefsRaw ? `<svg width="0" height="0" aria-hidden="true" style="position:absolute;pointer-events:none"><defs>${fxDefsRaw}</defs></svg>` : "";
  const bgBlend = p.backgroundBlendMode ? `;background-blend-mode:${safeStyleCSS(escapeHtml(p.backgroundBlendMode))}` : "";
  const bgSize = p.backgroundSize ? `;background-size:${safeStyleCSS(escapeHtml(p.backgroundSize))}` : "";
  const bgRepeat = p.backgroundRepeat ? `;background-repeat:${safeStyleCSS(escapeHtml(p.backgroundRepeat))}` : "";
  const bgPos = p.backgroundPosition ? `;background-position:${safeStyleCSS(escapeHtml(p.backgroundPosition))}` : "";
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(doc.name)}</title>
${headLinks}<style>html,body{margin:0;padding:0}body{position:relative;${bodySizeCSS(p.bounds, p.fluid, p.auto)};background:${safeStyleCSS(escapeHtml(p.background))}${bgBlend}${bgSize}${bgRepeat}${bgPos};font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}${fontsCSS}${tokensCSS}${respCSS}</style>
</head><body${p.bodyMode}>${fxDefsSvg}${p.body}</body></html>`;
  return { html, bounds: p.bounds };
}

function jsxStyle(css: CSS): string {
  return `{{ ${Object.entries(css)
    .map(([k, v]) => `${k}: ${typeof v === "number" ? v : JSON.stringify(v)}`)
    .join(", ")} }}`;
}

export function jsxAttrs(o: Record<string, string | number | undefined>): string {
  return Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}=${typeof v === "number" ? `{${v}}` : jsxAttrValue(String(v))}`)
    .join("");
}

export function jsxText(s: string): string {
  return s.replace(/[{}<>]/g, (c) => `{${JSON.stringify(c)}}`).replace(/\n/g, "{'\\n'}");
}

function fluidJsx(doc: Document, node: Node): string {
  const f = frameFluid(node, doc);
  if (!f || node.type !== "frame" || typeof node.width !== "number") return "";
  return ` data-paprika-width={${node.width}} data-paprika-min-width={${f.min}} data-paprika-max-width={${f.max}}`;
}

export function jsxNode(doc: Document, node: Node, asRoot: boolean, indent: string, vars: boolean, emit: StyleEmitter, lk: LinkCtx = LINK_ROOT): string {
  const hasResp = hasResponsiveFrames(doc);
  const css = nodeStyle(doc, node, { asRoot, vars, responsiveBase: hasResp });
  const { overlay, plain, kids: kk } = layerLinks(doc, node, css, lk);
  const kz = kk.z;
  const fluid = useFluid(doc, node, asRoot);
  if (fluid) applyFluid(doc, css, node);
  const style = emit(css, node);
  const mode = (node.type === "frame" || node.type === "page") && node.mode ? node.mode : asRoot && vars ? modeOf(doc, node) : undefined;
  const idAttr = hasResp ? ` data-paprika-id=${jsxAttrValue(node.id)}` : "";
  const name = `${idAttr}${node.name ? ` data-name=${jsxAttrValue(node.name)}` : ""}${fluid ? fluidJsx(doc, node) : ""}${mode ? ` data-paprika-mode=${jsxAttrValue(mode)}` : ""}`;
  switch (node.type) {
    case "frame":
    case "group":
    case "page": {
      const kids = node.children
        .map((c) => doc.nodes[c])
        .filter((c): c is Node => !!c)
        .map((c) => jsxNode(doc, c, false, indent + "  ", vars, emit, kk))
        .join("\n");
      if (overlay) {
        const all = `${overlayJsx(node, emit, kz, kk.pe, indent + "  ")}${kids ? `\n${kids}` : ""}`;
        return `${indent}<div${name}${style}>\n${all}\n${indent}</div>`;
      }
      const href = plain && node.type === "frame" ? ` href=${jsxAttrValue(node.href ?? "")}` : "";
      const tag = href ? "a" : "div";
      return kids
        ? `${indent}<${tag}${name}${href}${style}>\n${kids}\n${indent}</${tag}>`
        : `${indent}<${tag}${name}${href}${style} />`;
    }
    case "text": {
      if (overlay) return `${indent}<div${name}${style}>\n${overlayJsx(node, emit, kz, kk.pe, indent + "  ")}${richText(doc, node, vars, true, kk)}\n${indent}</div>`;
      const tag = plain ? "a" : "div";
      const href = plain ? ` href=${jsxAttrValue(node.href ?? "")}` : "";
      return `${indent}<${tag}${name}${href}${style}>${richText(doc, node, vars, true, kk)}</${tag}>`;
    }
    case "image": {
      const alt = node.decorative ? "" : node.alt;
      const hidden = node.decorative ? ` alt="" aria-hidden data-paprika-decorative="true"` : ` alt=${jsxAttrValue(alt)}`;
      return `${indent}<img${name}${style} src=${jsxAttrValue(resolveAsset(doc, node.src))}${hidden} />`;
    }
    case "embed": {
      const src = resolveAsset(doc, node.src);
      const poster = node.poster ? resolveAsset(doc, node.poster) : "";
      const titleAttr = node.title ? ` aria-label=${jsxAttrValue(node.title)}` : "";
      if (node.kind === "video") {
        const flags = [
          node.autoplay ? " autoPlay" : "",
          node.loop ? " loop" : "",
          node.muted ? " muted" : "",
          node.controls ? " controls" : "",
          " playsInline",
        ].join("");
        const posterAttr = poster ? ` poster=${jsxAttrValue(poster)}` : "";
        const speedAttr = node.speed !== 1 ? ` data-speed=${jsxAttrValue(String(node.speed))}` : "";
        return `${indent}<video${name}${style} data-paprika-embed="video" src=${jsxAttrValue(src)}${posterAttr}${flags}${speedAttr}${titleAttr} />`;
      }
      if (node.kind === "code") {
        if (node.component) {
          const propKeys = node.props ? Object.keys(node.props).sort() : [];
          const propParts = propKeys.map((k) => {
            const v = node.props![k];
            if (typeof v === "string") return ` ${k}=${jsxAttrValue(v)}`;
            if (typeof v === "boolean") return v ? ` ${k}` : ` ${k}={false}`;
            if (typeof v === "number") return ` ${k}={${v}}`;
            return ` ${k}={null}`;
          });
          const importNote = node.modulePath ? `${indent}{/* ${node.modulePath} */}\n` : "";
          return `${importNote}${indent}<${node.component}${propParts.join("")}${style} />`;
        }
        return `${indent}<iframe${name}${style} data-paprika-embed="code" src=${jsxAttrValue(src)} sandbox="allow-scripts" referrerPolicy="no-referrer"${titleAttr} />`;
      }
      const dataAttrs = [
        ` data-paprika-embed=${jsxAttrValue(node.kind)}`,
        ` data-src=${jsxAttrValue(src)}`,
        ` data-fit=${jsxAttrValue(node.fit)}`,
        ` data-autoplay=${jsxAttrValue(String(node.autoplay))}`,
        ` data-loop=${jsxAttrValue(String(node.loop))}`,
        node.speed !== 1 ? ` data-speed=${jsxAttrValue(String(node.speed))}` : "",
        node.artboard ? ` data-artboard=${jsxAttrValue(node.artboard)}` : "",
        node.stateMachine ? ` data-state-machine=${jsxAttrValue(node.stateMachine)}` : "",
      ].join("");
      if (poster) {
        return `${indent}<figure${name}${style}${dataAttrs}${titleAttr}>\n${indent}  <img src=${jsxAttrValue(poster)} alt=${jsxAttrValue(node.title || node.name)} style={{ width: "100%", height: "100%", objectFit: ${JSON.stringify(node.fit)}, display: "block" }} />\n${indent}</figure>`;
      }
      return `${indent}<figure${name}${style}${dataAttrs}${titleAttr} />`;
    }
    case "sprite":
      return `${indent}<img${name}${style} src=${jsxAttrValue(spriteDataURL(doc, node.id))} alt=${jsxAttrValue(node.name ?? "")} />`;
    case "path": {
      const a = pathAttrs(doc, node, { vars });
      const jsx = (o: Record<string, string | number | undefined>) =>
        Object.entries(o)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => ` ${k}=${typeof v === "number" ? `{${v}}` : jsxAttrValue(String(v))}`)
          .join("");
      return `${indent}<svg${name}${style}${jsx(a.svg)}>\n${indent}  ${a.svgInner}<path${jsx(a.path)} />\n${indent}</svg>`;
    }
    case "connector": {
      const label = connectorLabelAttrs(doc, node, { vars });
      const text = label ? `\n${indent}  <text${jsxAttrs(label)}>{${JSON.stringify(node.label)}}</text>` : "";
      return `${indent}<svg${name}${style}>\n${indent}  <path${jsxAttrs(connectorAttrs(doc, node, { vars }))} />${text}\n${indent}</svg>`;
    }
    case "shape": {
      const a = shapeAttrs(doc, node, { vars });
      const fold = a.fold ? `\n${indent}    <path${jsxAttrs(a.fold)} />` : "";
      return `${indent}<div${name}${style}>\n${indent}  <svg${jsxAttrs(a.svg)}${emit(SHAPE_SVG_CSS, "shapeSvg")}>\n${indent}    ${a.svgInner}<path${jsxAttrs(a.path)} />${fold}\n${indent}  </svg>\n${indent}  <div${emit(SHAPE_TEXT_CSS, "shapeText")}>${jsxText(node.text)}</div>\n${indent}</div>`;
    }
    default:
      return `${indent}<div${name}${style} />`;
  }
}

export function pascalName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ""))
    .replace(/^[^A-Za-z]+/, "");
}

export function componentName(s: string): string {
  const base = pascalName(s);
  return base ? base[0]!.toUpperCase() + base.slice(1) : "Design";
}

export function exportReact(doc: Document, rootId: string, opts: { cssVariables?: boolean; fonts?: ExportFontsMode } = {}): string {
  const node = doc.nodes[paintRootId(doc, rootId)];
  if (!node) throw new Error(`node "${rootId}" does not exist`);
  if (node.type === "page") throw new Error(`"${rootId}" is a page; export one of its frames (export_code with the frame id)`);
  const name = componentName(node.name || node.id);
  const vars = !!opts.cssVariables;
  const plan = exportFontPlan(doc, { rootId, fonts: opts.fonts });
  const fonts = plan.css ? `export const fontsCss = ${JSON.stringify(plan.css)};\n\n` : "";
  const css = vars ? `export const tokensCss = ${JSON.stringify(tokenStylesheet(doc))};\n\n` : "";
  const respRaw = responsiveStylesheet(doc, rootId, vars);
  const resp = respRaw ? `export const responsiveCss = ${JSON.stringify(respRaw)};\n\n` : "";
  const fxDefsRaw = shaderFilterDefs(doc, rootId);
  const fxDefs = fxDefsRaw ? `export const svgFilterDefs = ${JSON.stringify(fxDefsRaw)};\n\n` : "";
  return `${fonts}${css}${resp}${fxDefs}export function ${name}() {\n  return (\n${jsxNode(doc, node, true, "    ", vars, jsxStyleAttr)}\n  );\n}\n`;
}
