import { escapeHtml } from "./render.js";
import {
  type Document,
  type Node,
} from "./schema.js";
import { hasShaderFilter, modeOf, nodeShadows, resolveLength, resolveValue, shaderFilterPrimitives } from "./style.js";
import { formatSvgNumber as f, roundedRectD } from "./pathOutline.js";

type Radii = [number, number, number, number];

export interface BoxGeometry {
  w: number;
  h: number;
  radii: Radii;
  oval: boolean;
  border: number;
}

type EffectFilter = NonNullable<Extract<Node, { type: "rect" }>["filter"]>;

function len(doc: Document, n: Node, v: number | string | undefined): number {
  return resolveLength(doc, v, modeOf(doc, n)) ?? 0;
}

function ovalD(x: number, y: number, w: number, h: number): string {
  const rx = w / 2;
  const ry = h / 2;
  return `M${f(x)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 1 ${f(x + w)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 1 ${f(x)} ${f(y + ry)} Z`;
}

export function boxD(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: Radii,
  oval: boolean,
): string {
  if (w <= 0 || h <= 0) return "";
  return oval ? ovalD(x, y, w, h) : roundedRectD(x, y, w, h, radii);
}

function grow(radii: Radii, by: number): Radii {
  return radii.map((r) => (r > 0 ? Math.max(0, r + by) : 0)) as Radii;
}

function rectD(x: number, y: number, w: number, h: number): string {
  return `M${f(x)} ${f(y)} V${f(y + h)} H${f(x + w)} V${f(y)} Z`;
}

function blurDef(id: string, std: number, m: number, g: BoxGeometry): string {
  return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${f(-m)}" y="${f(-m)}" width="${f(g.w + m * 2)}" height="${f(g.h + m * 2)}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${f(std)}"/></filter>`;
}

export function svgBoxShadows(
  doc: Document,
  n: Node,
  id: string,
  g: BoxGeometry,
): { defs: string; outer: string; inner: string } {
  const shadows = nodeShadows(doc, n);
  if (!shadows.length) return { defs: "", outer: "", inner: "" };
  const mode = modeOf(doc, n);
  let defs = "";
  const outer: string[] = [];
  const inner: string[] = [];
  const box = boxD(0, 0, g.w, g.h, g.radii, g.oval);
  const pw = g.w - g.border * 2;
  const ph = g.h - g.border * 2;
  const padRadii = grow(g.radii, -g.border);
  let outerClip = false;
  let innerClip = false;
  shadows.forEach((s, k) => {
    const x = len(doc, n, s.x);
    const y = len(doc, n, s.y);
    const blur = Math.max(0, len(doc, n, s.blur));
    const sp = len(doc, n, s.spread);
    const color = escapeHtml(String(resolveValue(doc, s.color, mode)));
    const m = Math.abs(x) + Math.abs(y) + blur * 2 + Math.abs(sp) + 2;
    const fid = `bs-${id}-${k}`;
    const filter = blur > 0 ? ` filter="url(#${fid})"` : "";
    if (blur > 0) defs += blurDef(fid, blur / 2, m, g);
    const move = x || y ? ` transform="translate(${f(x)} ${f(y)})"` : "";
    if (!s.inner) {
      const d = boxD(
        -sp,
        -sp,
        g.w + sp * 2,
        g.h + sp * 2,
        grow(g.radii, sp),
        g.oval,
      );
      if (!d || !box) return;
      outerClip = true;
      outer.unshift(`<path d="${d}" fill="${color}"${move}${filter}/>`);
      return;
    }
    if (pw <= 0 || ph <= 0) return;
    const hole = boxD(
      g.border + sp,
      g.border + sp,
      pw - sp * 2,
      ph - sp * 2,
      grow(padRadii, -sp),
      g.oval,
    );
    innerClip = true;
    inner.unshift(
      `<path d="${rectD(-m, -m, g.w + m * 2, g.h + m * 2)} ${hole}" fill-rule="evenodd" fill="${color}"${move}${filter}/>`,
    );
  });
  if (outerClip) {
    const m = shadows.reduce(
      (acc, s) =>
        Math.max(
          acc,
          Math.abs(len(doc, n, s.x)) +
            Math.abs(len(doc, n, s.y)) +
            len(doc, n, s.blur) * 2 +
            Math.abs(len(doc, n, s.spread)) +
            2,
        ),
      0,
    );
    defs += `<clipPath id="bso-${id}"><path d="${rectD(-m, -m, g.w + m * 2, g.h + m * 2)} ${box}" clip-rule="evenodd"/></clipPath>`;
  }
  if (innerClip)
    defs += `<clipPath id="bsi-${id}"><path d="${boxD(g.border, g.border, pw, ph, padRadii, g.oval)}"/></clipPath>`;
  return {
    defs,
    outer: outer.length
      ? `<g clip-path="url(#bso-${id})">${outer.join("")}</g>`
      : "",
    inner: inner.length
      ? `<g clip-path="url(#bsi-${id})">${inner.join("")}</g>`
      : "",
  };
}

function sepiaMatrix(a: number): number[] {
  const k = 1 - a;
  return [
    0.393 + 0.607 * k,
    0.769 - 0.769 * k,
    0.189 - 0.189 * k,
    0,
    0,
    0.349 - 0.349 * k,
    0.686 + 0.314 * k,
    0.168 - 0.168 * k,
    0,
    0,
    0.272 - 0.272 * k,
    0.534 - 0.534 * k,
    0.131 + 0.869 * k,
    0,
    0,
    0,
    0,
    0,
    1,
    0,
  ];
}

export function filterPrimitives(
  doc: Document,
  n: Node,
  fx: EffectFilter,
): string {
  const p: string[] = [];
  if (fx.blur !== undefined) {
    const b = len(doc, n, fx.blur);
    if (b > 0) p.push(`<feGaussianBlur stdDeviation="${f(b)}"/>`);
  }
  if (fx.saturate !== undefined)
    p.push(`<feColorMatrix type="saturate" values="${f(fx.saturate)}"/>`);
  if (fx.grayscale !== undefined)
    p.push(`<feColorMatrix type="saturate" values="${f(1 - fx.grayscale)}"/>`);
  if (fx.brightness !== undefined) {
    const s = f(fx.brightness);
    p.push(
      `<feComponentTransfer><feFuncR type="linear" slope="${s}"/><feFuncG type="linear" slope="${s}"/><feFuncB type="linear" slope="${s}"/></feComponentTransfer>`,
    );
  }
  if (fx.sepia !== undefined)
    p.push(
      `<feColorMatrix type="matrix" values="${sepiaMatrix(fx.sepia)
        .map((v) => f(v))
        .join(" ")}"/>`,
    );
  if (fx.invert !== undefined) {
    const t = `${f(fx.invert)} ${f(1 - fx.invert)}`;
    p.push(
      `<feComponentTransfer><feFuncR type="table" tableValues="${t}"/><feFuncG type="table" tableValues="${t}"/><feFuncB type="table" tableValues="${t}"/></feComponentTransfer>`,
    );
  }
  if (fx.hueRotate !== undefined)
    p.push(`<feColorMatrix type="hueRotate" values="${f(fx.hueRotate)}"/>`);
  if (hasShaderFilter(fx)) {
    let sourceIn = "SourceGraphic";
    if (p.length > 0) {
      p.push(`<feOffset dx="0" dy="0" result="paprika-fx-in"/>`);
      sourceIn = "paprika-fx-in";
    }
    p.push(shaderFilterPrimitives(fx, sourceIn));
  }
  return p.join("");
}

export function svgLayerFilter(
  doc: Document,
  n: Node,
  id: string,
  w: number,
  h: number,
): { defs: string; open: string; close: string } {
  const fx = "filter" in n ? (n.filter as EffectFilter | undefined) : undefined;
  if (!fx) return { defs: "", open: "", close: "" };
  const prims = filterPrimitives(doc, n, fx);
  if (!prims) return { defs: "", open: "", close: "" };
  const b = fx.blur !== undefined ? len(doc, n, fx.blur) * 3 : 0;
  const disp = (fx.distortion ?? 0) * 48 + (fx.glass ?? 0) * 26;
  const mx = w / 2 + b + disp;
  const my = h / 2 + b + disp;
  return {
    defs: `<filter id="fx-${id}" filterUnits="userSpaceOnUse" x="${f(-mx)}" y="${f(-my)}" width="${f(w + mx * 2)}" height="${f(h + my * 2)}" color-interpolation-filters="sRGB">${prims}</filter>`,
    open: `<g filter="url(#fx-${id})">`,
    close: "</g>",
  };
}

export function svgBackdrop(
  doc: Document,
  n: Node,
  id: string,
  g: BoxGeometry,
  behind: string,
): { defs: string; body: string } {
  const fx =
    "backdropFilter" in n
      ? (n.backdropFilter as EffectFilter | undefined)
      : undefined;
  if (!fx || !behind) return { defs: "", body: "" };
  const prims = filterPrimitives(doc, n, fx);
  const box = boxD(0, 0, g.w, g.h, g.radii, g.oval);
  if (!prims || !box) return { defs: "", body: "" };
  const m = (fx.blur !== undefined ? len(doc, n, fx.blur) * 3 : 0) + (fx.distortion ?? 0) * 48 + (fx.glass ?? 0) * 26;
  return {
    defs: `<clipPath id="bdc-${id}"><path d="${box}"/></clipPath><filter id="bd-${id}" filterUnits="userSpaceOnUse" x="${f(-m)}" y="${f(-m)}" width="${f(g.w + m * 2)}" height="${f(g.h + m * 2)}" color-interpolation-filters="sRGB">${prims}</filter>`,
    body: `<g clip-path="url(#bdc-${id})"><g filter="url(#bd-${id})">${behind}</g></g>`,
  };
}
