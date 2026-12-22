import {
  pageRoots,
  paintRootId,
  type Document,
  type FrameNode,
  type Layout,
  type Node,
  type ResponsiveChildOverride,
  type ResponsiveRule,
} from "./schema.js";
import { modeOf, resolveLength } from "./style.js";

const responsiveCache = new WeakMap<Document, boolean>();

/** O(1) cached check for whether a document has any frame with responsive rules. */
export function hasResponsiveFrames(doc: Document): boolean {
  const cached = responsiveCache.get(doc);
  if (cached !== undefined) return cached;
  let found = false;
  for (const n of Object.values(doc.nodes)) {
    if (n && n.type === "frame" && n.responsive && n.responsive.length > 0) {
      found = true;
      break;
    }
  }
  responsiveCache.set(doc, found);
  return found;
}

/** Resolves a responsive rule's minWidth / maxWidth bounds against the document tokens and frame mode. */
export function resolveRuleBounds(
  doc: Document,
  rule: ResponsiveRule,
  mode?: string,
): { min?: number; max?: number } {
  const min = rule.minWidth !== undefined ? resolveLength(doc, rule.minWidth, mode) : undefined;
  const max = rule.maxWidth !== undefined ? resolveLength(doc, rule.maxWidth, mode) : undefined;
  return { min, max };
}

/** Returns all responsive rules on `frame` that match `width` (in declaration order). */
export function matchingResponsiveRules(
  doc: Document,
  frame: FrameNode,
  width?: number,
): ResponsiveRule[] {
  if (!frame.responsive?.length) return [];
  const w = width ?? (typeof frame.width === "number" ? frame.width : undefined);
  if (w === undefined || !Number.isFinite(w)) return [];
  const mode = modeOf(doc, frame);
  const out: ResponsiveRule[] = [];
  for (const rule of frame.responsive) {
    const { min, max } = resolveRuleBounds(doc, rule, mode);
    if (min === undefined && max === undefined) continue;
    if (min !== undefined && w < min) continue;
    if (max !== undefined && w > max) continue;
    out.push(rule);
  }
  return out;
}

function applyChildOverride<T extends Node>(node: T, ov: ResponsiveChildOverride): T {
  const next = { ...node } as Record<string, unknown>;
  if (ov.visible !== undefined && "visible" in next) next.visible = ov.visible;
  if (ov.width !== undefined && "width" in next) next.width = ov.width;
  if (ov.height !== undefined && "height" in next) next.height = ov.height;
  if (ov.fontSize !== undefined && (node.type === "text" || node.type === "shape")) next.fontSize = ov.fontSize;
  if (ov.layoutGrow !== undefined && "layoutGrow" in next) next.layoutGrow = ov.layoutGrow;
  return next as T;
}

/**
 * Returns `node` with active responsive rules applied (both its own `responsive` layout
 * overrides when it is a frame, and any `children[node.id]` overrides from matching
 * ancestor responsive frames). Fast-paths with zero allocations when the document has
 * no responsive frames.
 */
export function resolveResponsiveNode<T extends Node>(doc: Document, node: T): T {
  if (!hasResponsiveFrames(doc) || node.type === "page" || node.type === "sprite_layer") return node;
  let cur: Node = node;
  let changed = false;

  // Apply ancestor responsive child overrides (outermost to innermost so closer ancestors win).
  const ancestors: FrameNode[] = [];
  for (let pid = node.parentId, depth = 0; pid && depth < 200; depth++) {
    const anc = doc.nodes[pid];
    if (!anc) break;
    if (anc.type === "frame" && anc.responsive?.length) ancestors.push(anc);
    pid = anc.parentId;
  }
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const anc = ancestors[i]!;
    for (const rule of matchingResponsiveRules(doc, anc)) {
      const ov = rule.children && Object.hasOwn(rule.children, node.id) ? rule.children[node.id] : undefined;
      if (ov) {
        cur = applyChildOverride(cur, ov);
        changed = true;
      }
    }
  }

  // Apply own responsive layout overrides when `node` is a responsive frame.
  if (cur.type === "frame" && cur.responsive?.length) {
    const effW = typeof cur.width === "number" ? cur.width : undefined;
    const matched = matchingResponsiveRules(doc, cur, effW);
    if (matched.length > 0) {
      let nextLayout = cur.layout;
      for (const rule of matched) {
        if (rule.layout) nextLayout = rule.layout;
      }
      if (nextLayout !== cur.layout) {
        cur = { ...cur, layout: nextLayout };
        changed = true;
      }
    }
  }

  return (changed ? cur : node) as T;
}

/**
 * Materializes a lightweight document view with active responsive overrides applied.
 * Returns `doc` unchanged when the document contains no responsive frames.
 */
export function resolveResponsiveDoc(doc: Document): Document {
  if (!hasResponsiveFrames(doc)) return doc;
  let overrides: Map<string, Node> | undefined;
  for (const [id, raw] of Object.entries(doc.nodes)) {
    if (!raw) continue;
    const eff = resolveResponsiveNode(doc, raw);
    if (eff !== raw) {
      if (!overrides) overrides = new Map();
      overrides.set(id, eff);
    }
  }
  if (!overrides) return doc;
  const resolvedOverrides = overrides;
  const nodes = Object.fromEntries(
    Object.entries(doc.nodes).map(([id, raw]) => [id, resolvedOverrides.get(id) ?? raw] as const),
  );
  const out = { ...doc, nodes };
  // Resolved view already has responsive values baked in.
  responsiveCache.set(out, false);
  return out;
}

const JUSTIFY_MAP: Record<Layout["justify"], string> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  between: "space-between",
};
const GRID_JUSTIFY_MAP: Record<Layout["justify"], string> = {
  start: "start",
  center: "center",
  end: "end",
  between: "space-between",
};
const ALIGN_MAP: Record<Layout["align"], string> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
};

function fmtNum(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

function cssLen(doc: Document, v: number | string, mode: string | undefined, vars: boolean): string {
  if (typeof v === "string" && v.startsWith("$")) {
    if (vars) return `var(--${v.slice(1).replace(/[^A-Za-z0-9_-]/g, "-")})`;
    const r = resolveLength(doc, v, mode);
    if (r !== undefined) return `${fmtNum(r)}px`;
  }
  return typeof v === "number" ? `${fmtNum(v)}px` : v;
}

function layoutDecls(doc: Document, l: Layout, mode: string | undefined, vars: boolean): string[] {
  const decls: string[] = [];
  const pad = Array.isArray(l.padding)
    ? l.padding.map((v) => cssLen(doc, v, mode, vars)).join(" ")
    : cssLen(doc, l.padding, mode, vars);
  if (l.mode === "grid") {
    const track = (v: number | string) =>
      v === "hug" ? "auto" : typeof v === "string" && !v.startsWith("$") ? `minmax(0,${v})` : cssLen(doc, v, mode, vars);
    decls.push("display:grid!important");
    decls.push(`grid-template-columns:${(l.columns ?? ["1fr"]).map(track).join(" ")}!important`);
    if (l.rows) decls.push(`grid-template-rows:${l.rows.map(track).join(" ")}!important`);
    decls.push(`gap:${cssLen(doc, l.gap, mode, vars)}!important`);
    if (l.columnGap !== undefined) decls.push(`column-gap:${cssLen(doc, l.columnGap, mode, vars)}!important`);
    if (l.rowGap !== undefined) decls.push(`row-gap:${cssLen(doc, l.rowGap, mode, vars)}!important`);
    decls.push(`padding:${pad}!important`);
    decls.push(`justify-items:${l.align}!important`);
    decls.push(`align-items:${l.align}!important`);
    decls.push(`justify-content:${GRID_JUSTIFY_MAP[l.justify]}!important`);
  } else if (l.mode === "row" || l.mode === "column") {
    decls.push("display:flex!important");
    decls.push(`flex-direction:${l.mode}!important`);
    decls.push(`gap:${cssLen(doc, l.gap, mode, vars)}!important`);
    decls.push(`padding:${pad}!important`);
    decls.push(`align-items:${ALIGN_MAP[l.align]}!important`);
    decls.push(`justify-content:${JUSTIFY_MAP[l.justify]}!important`);
    decls.push(`flex-wrap:${l.wrap ? "wrap" : "nowrap"}!important`);
  } else {
    decls.push("display:block!important");
  }
  return decls;
}

function childDecls(doc: Document, ov: ResponsiveChildOverride, mode: string | undefined, vars: boolean): string[] {
  const decls: string[] = [];
  if (ov.visible === false) decls.push("display:none!important");
  if (ov.width !== undefined) {
    decls.push(`width:${typeof ov.width === "number" ? `${fmtNum(ov.width)}px` : ov.width === "hug" ? "max-content" : "100%"}!important`);
  }
  if (ov.height !== undefined) {
    decls.push(`height:${typeof ov.height === "number" ? `${fmtNum(ov.height)}px` : ov.height === "hug" ? "max-content" : "100%"}!important`);
  }
  if (ov.fontSize !== undefined) decls.push(`font-size:${cssLen(doc, ov.fontSize, mode, vars)}!important`);
  if (ov.layoutGrow !== undefined) decls.push(`flex-grow:${fmtNum(ov.layoutGrow)}!important`);
  return decls;
}

function collectSubtreeIds(doc: Document, rootId?: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const n = doc.nodes[id];
    if (!n) return;
    ids.push(id);
    if ("children" in n && Array.isArray(n.children)) {
      for (const c of n.children) walk(c);
    }
  };
  if (rootId) walk(paintRootId(doc, rootId));
  else for (const id of pageRoots(doc)) walk(id);
  return ids;
}

function escapeAttrId(id: string): string {
  return id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Generates `@container` CSS rules for all responsive frames in `doc` (or under `rootId`).
 */
export function responsiveStylesheet(doc: Document, rootId?: string, vars = false): string {
  if (!hasResponsiveFrames(doc)) return "";
  const ids = collectSubtreeIds(doc, rootId);
  let css = "";
  for (const id of ids) {
    const n = doc.nodes[id];
    if (!n || n.type !== "frame" || !n.responsive?.length) continue;
    const mode = modeOf(doc, n);
    const namePrefix = n.containerName ? `${n.containerName} ` : "";
    for (const rule of n.responsive) {
      const { min, max } = resolveRuleBounds(doc, rule, mode);
      const conds: string[] = [];
      if (min !== undefined) conds.push(`(min-width:${fmtNum(min)}px)`);
      if (max !== undefined) conds.push(`(max-width:${fmtNum(max)}px)`);
      if (!conds.length) continue;
      let inner = "";
      if (rule.layout) {
        const decls = layoutDecls(doc, rule.layout, mode, vars);
        if (decls.length) inner += `[data-paprika-id="${escapeAttrId(n.id)}"]{${decls.join(";")}}`;
      }
      if (rule.children) {
        for (const [cid, ov] of Object.entries(rule.children)) {
          const child = doc.nodes[cid];
          const decls = childDecls(doc, ov, child ? modeOf(doc, child) : mode, vars);
          if (decls.length) inner += `[data-paprika-id="${escapeAttrId(cid)}"]{${decls.join(";")}}`;
        }
      }
      if (inner) css += `@container ${namePrefix}${conds.join(" and ")}{${inner}}`;
    }
  }
  return css;
}
