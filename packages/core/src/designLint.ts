import type { DesignSource, InheritedDesignSystem } from "./designSystem.js";
import { listShadows, type DesignCheck, type Document, type Node } from "./schema.js";
import { parseColor, type RGBA } from "./lint.js";
import { resolveValue } from "./style.js";

/** A finding of the design-rule lint: which rule, from where, which prop of which node, the value found and what to use instead. */
export interface DesignFinding {
  nodeId: string;
  ruleId: string;
  check: DesignCheck["kind"];
  prop?: string;
  value?: string | number;
  source: DesignSource;
  text: string;
  suggest?: string;
  message: string;
}

type Bag = Record<string, unknown>;

const COLOR_PROPS = new Set(["fill", "stroke", "color", "shadow"]);
const SKIP_TYPES = new Set(["page", "group", "sprite_layer"]);
const RADIUS_TYPES = new Set(["frame", "rect", "image", "embed", "sprite"]);
/** The token types that can stand for a prop; a token without a type fits any. */
const PROP_TYPES: Record<string, readonly string[]> = {
  fill: ["color"],
  stroke: ["color"],
  color: ["color"],
  shadow: ["color"],
  fontFamily: ["fontFamily"],
  fontSize: ["fontSize", "length"],
  fontWeight: ["fontWeight"],
  lineHeight: ["lineHeight", "length"],
  letterSpacing: ["letterSpacing", "length"],
  radius: ["length"],
  gap: ["length"],
  padding: ["length"],
  strokeWidth: ["length"],
};

/** A token's value with its aliases followed. */
const valueOf = (doc: Document, name: string) => resolveValue(doc, `$${name}`);

/** The values a node holds for one design prop, in a fixed order (both cores walk the same way). */
export function designPropValues(node: Node, prop: string): unknown[] {
  const n = node as Node & Bag;
  const out: unknown[] = [];
  const text = n.type === "text" || n.type === "shape";
  switch (prop) {
    case "fill":
      if (n.type !== "connector" && typeof n.fill === "string") out.push(n.fill);
      break;
    case "stroke":
      if (n.stroke && typeof n.stroke === "object") out.push((n.stroke as Bag).color);
      break;
    case "strokeWidth":
      if (n.stroke && typeof n.stroke === "object") out.push((n.stroke as Bag).width);
      break;
    case "color":
      if (text) out.push(n.color);
      if (n.type === "text" && Array.isArray(n.runs)) for (const r of n.runs as Bag[]) out.push(r.color);
      break;
    case "fontFamily":
    case "fontSize":
    case "fontWeight":
    case "lineHeight":
      if (text) out.push(n[prop]);
      if (prop === "fontSize" && n.type === "text" && Array.isArray(n.runs)) for (const r of n.runs as Bag[]) out.push(r.fontSize);
      break;
    case "letterSpacing":
      if (n.type === "text") out.push(n.letterSpacing);
      break;
    case "radius":
      if (RADIUS_TYPES.has(n.type)) {
        if (Array.isArray(n.radius)) out.push(...n.radius);
        else out.push(n.radius);
      }
      break;
    case "gap":
    case "padding": {
      const layout = n.type === "frame" ? (n.layout as Bag | undefined) : undefined;
      if (!layout || layout.mode === "none") break;
      const v = layout[prop];
      if (Array.isArray(v)) out.push(...v);
      else out.push(v);
      break;
    }
    case "shadow":
      if (typeof n.shadow === "string") out.push(n.shadow);
      else for (const s of listShadows(n.shadow as never)) out.push(s.color);
      break;
  }
  return out.filter((v) => v !== undefined && v !== null);
}

/** A literal that says nothing about the system: 0, transparent, none, auto, normal. */
function neutral(v: unknown): boolean {
  if (typeof v === "number") return v === 0;
  if (typeof v !== "string") return true;
  const s = v.trim().toLowerCase();
  return s === "" || s === "transparent" || s === "none" || s === "auto" || s === "normal" || s === "0";
}

const isRef = (v: unknown): v is string => typeof v === "string" && v.startsWith("$");

const colorOf = (v: unknown): RGBA | undefined => (typeof v === "string" ? parseColor(v) : undefined);

const primaryFamily = (v: unknown) =>
  typeof v === "string"
    ? (v.split(",")[0] ?? "")
        .trim()
        .replace(/^["']|["']$/g, "")
        .toLowerCase()
    : "";

/** The token among `names` closest to `value` (same kind: color, number or font), or undefined. Ties keep the first. */
function nearest(doc: Document, names: readonly string[], value: unknown, prop: string): string | undefined {
  const font = prop === "fontFamily";
  const color = COLOR_PROPS.has(prop) ? colorOf(value) : undefined;
  const fits = PROP_TYPES[prop] ?? [];
  const meta = (doc.tokenMeta ?? {}) as Record<string, Bag>;
  let best: string | undefined;
  let bestD = Infinity;
  for (const name of names) {
    const type = Object.hasOwn(meta, name) ? meta[name]!.type : undefined;
    if (typeof type === "string" && !fits.includes(type)) continue;
    const t = valueOf(doc, name);
    let d: number;
    if (font) {
      if (typeof t !== "string" || t.startsWith("$") || colorOf(t)) continue;
      d = primaryFamily(t) === primaryFamily(value) ? 0 : 1;
    } else if (COLOR_PROPS.has(prop)) {
      const c = colorOf(t);
      if (!c) continue;
      if (!color) d = 1e9;
      else d = (c.r - color.r) ** 2 + (c.g - color.g) ** 2 + (c.b - color.b) ** 2 + ((c.a - color.a) * 255) ** 2;
    } else {
      if (typeof t !== "number") continue;
      d = typeof value === "number" ? Math.abs(t - value) : 1e9;
    }
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best === undefined ? undefined : `$${best}`;
}

function show(v: unknown): string {
  return typeof v === "number" ? String(v) : `"${String(v)}"`;
}

function scaleNames(doc: Document, check: Extract<DesignCheck, { kind: "scale" }>): string[] {
  if (check.tokens) return check.tokens.filter((t) => Object.hasOwn(doc.tokens, t));
  const meta = (doc.tokenMeta ?? {}) as Record<string, Bag>;
  return Object.keys(doc.tokens).filter((t) => Object.hasOwn(meta, t) && meta[t]!.collection === check.collection);
}

function skipped(n: Node): boolean {
  const b = n as Node & Bag;
  return SKIP_TYPES.has(n.type) || "sourceId" in b || "libraryRef" in b;
}

function insideComponent(doc: Document, node: Node, compId: string): boolean {
  let cur: Node | undefined = node;
  for (let hops = 0; cur && hops < 4096; hops++) {
    const b = cur as Node & Bag;
    if (cur.id === compId || b.instanceOf === compId) return true;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return false;
}

/**
 * The design-rule findings (ADR 0019): every rule with a check, inherited first then local, run over `ids`.
 * token-only: the props must hold `$tokens`. scale: the props must hold a value of the scale (a token in it, or its value).
 * font: text must use one of the font tokens' families. prefer-component: a frame named like `match` should be an instance.
 */
export function designLint(doc: Document, ids: readonly string[], inherited: readonly InheritedDesignSystem[] = []): DesignFinding[] {
  const rules: { id: string; text: string; check: DesignCheck; source: DesignSource }[] = [];
  for (const lib of inherited) for (const r of lib.designSystem?.rules ?? []) if (r.check) rules.push({ id: r.id, text: r.text, check: r.check, source: { libraryId: lib.libraryId, version: lib.version } });
  for (const r of doc.designSystem?.rules ?? []) if (r.check) rules.push({ id: r.id, text: r.text, check: r.check, source: "local" });
  if (rules.length === 0) return [];
  const out: DesignFinding[] = [];
  const allTokens = Object.keys(doc.tokens);
  for (const rule of rules) {
    const c = rule.check;
    const base = { ruleId: rule.id, check: c.kind, source: rule.source, text: rule.text };
    const head = `rule ${rule.id} (${c.kind})`;
    if (c.kind === "prefer-component") {
      const comp = doc.nodes[c.component];
      const match = c.match.toLowerCase();
      if (!comp || !match) continue;
      for (const id of ids) {
        const n = doc.nodes[id];
        if (!n || n.type !== "frame" || skipped(n)) continue;
        const b = n as Node & Bag;
        if (b.component === true || typeof b.instanceOf === "string") continue;
        if (!(n.name ?? "").toLowerCase().includes(match) || insideComponent(doc, n, c.component)) continue;
        out.push({ nodeId: id, ...base, value: n.name ?? "", suggest: c.component, message: `${head}: "${n.name}" looks like ${comp.name || c.component}; use an instance of it` });
      }
      continue;
    }
    const props: readonly string[] = c.kind === "font" ? ["fontFamily"] : c.props;
    const allowed = c.kind === "scale" ? scaleNames(doc, c) : c.kind === "font" ? c.tokens.filter((t) => Object.hasOwn(doc.tokens, t)) : allTokens;
    if (c.kind !== "token-only" && allowed.length === 0) continue;
    const allowedSet = new Set(allowed);
    const scaleValues = c.kind === "scale" ? allowed.map((t) => valueOf(doc, t)) : [];
    const families = c.kind === "font" ? allowed.map((t) => primaryFamily(valueOf(doc, t))) : [];
    for (const id of ids) {
      const n = doc.nodes[id];
      if (!n || skipped(n)) continue;
      for (const prop of props) {
        for (const v of designPropValues(n, prop)) {
          let detail: string | undefined;
          if (c.kind === "token-only") {
            if (isRef(v) || neutral(v)) continue;
            detail = `${prop} ${show(v)} is not a token`;
          } else if (c.kind === "scale") {
            if (neutral(v)) continue;
            if (isRef(v) ? allowedSet.has(v.slice(1)) : scaleValues.includes(v as never)) continue;
            detail = `${prop} ${show(v)} is off the ${c.collection ? `${c.collection}.* ` : ""}scale`;
          } else {
            if (isRef(v) ? allowedSet.has(v.slice(1)) : families.includes(primaryFamily(v))) continue;
            detail = `font ${show(v)} is not a system font`;
          }
          const resolved = isRef(v) ? valueOf(doc, v.slice(1)) : v;
          const suggest = nearest(doc, allowed, resolved, prop);
          const f: DesignFinding = { nodeId: id, ...base, prop, value: v as string | number, message: `${head}: ${detail}${suggest ? `; use ${suggest}` : ""}` };
          if (suggest) f.suggest = suggest;
          out.push(f);
        }
      }
    }
  }
  return out;
}
