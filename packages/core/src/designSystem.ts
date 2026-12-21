import type { Document, DesignCheck, DesignFontProvider, DesignSystem, Node, TokenValue } from "./schema.js";
import { isContainer } from "./schema.js";

export type DesignSource = "local" | { libraryId: string; version: number };

export interface InheritedDesignSystem {
  libraryId: string;
  version: number;
  designSystem?: DesignSystem | null;
}

export interface DesignSystemToken {
  name: string;
  value: TokenValue;
  type?: string;
  collection?: string;
  modes?: Record<string, TokenValue>;
  source: DesignSource;
}

export interface DesignSystemComponent {
  id: string;
  name: string;
  page?: string;
  group?: string;
  width?: unknown;
  height?: unknown;
  props: unknown[];
  slots: string[];
  source: DesignSource;
}

export interface DesignSystemRule {
  id: string;
  text: string;
  check?: DesignCheck;
  source: DesignSource;
}

export interface DesignSystemFont {
  id: string;
  family: string;
  role?: string;
  token?: string;
  fontKeys?: string[];
  fallback?: string;
  provider?: DesignFontProvider;
  embedded: boolean;
  source: DesignSource;
}

export interface DesignSystemView {
  tokens: DesignSystemToken[];
  components: DesignSystemComponent[];
  rules: DesignSystemRule[];
  fonts: DesignSystemFont[];
  groups: { name: string; components: string[] }[];
  pages: { id: string; name: string }[];
  warnings: string[];
}

type Bag = Record<string, unknown>;

function librarySource(v: unknown): DesignSource {
  if (!v || typeof v !== "object") return "local";
  const o = v as Bag;
  if (typeof o.libraryId !== "string" || typeof o.version !== "number") return "local";
  return { libraryId: o.libraryId, version: o.version };
}

function pageOf(doc: Document, node: Node): string | undefined {
  let pid = node.parentId;
  for (let hops = 0; pid && hops < 4096; hops++) {
    const p = doc.nodes[pid];
    if (!p) return undefined;
    if (p.type === "page") return p.id;
    pid = p.parentId;
  }
  return undefined;
}

function slotNames(doc: Document, compId: string): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    const n = doc.nodes[id];
    if (!n || !isContainer(n)) return;
    for (const c of n.children) {
      const ch = doc.nodes[c] as (Node & Bag) | undefined;
      if (!ch || "sourceId" in ch) continue;
      const slot = typeof ch.slot === "string" ? ch.slot : "";
      if (slot && !out.includes(slot)) out.push(slot);
      if (!((ch.type === "frame" || ch.type === "sprite") && typeof ch.instanceOf === "string")) walk(c);
    }
  };
  walk(compId);
  return out;
}

function isComponent(n: Node): boolean {
  const b = n as Node & Bag;
  return (n.type === "frame" || n.type === "sprite") && b.component === true && !("sourceId" in b);
}

/** What a workspace's design system holds, read from its tokens, components and `designSystem` (ADR 0019), plus the rules it inherits. */
export function describeDesignSystem(doc: Document, inherited: readonly InheritedDesignSystem[] = []): DesignSystemView {
  const ds = doc.designSystem;
  const warnings: string[] = [];
  const tokens: DesignSystemToken[] = [];
  const meta = (doc.tokenMeta ?? {}) as Record<string, Bag>;
  for (const name of Object.keys(doc.tokens)) {
    const m = Object.hasOwn(meta, name) ? meta[name] : undefined;
    const t = { name, value: doc.tokens[name]! } as DesignSystemToken;
    if (m && typeof m.type === "string") t.type = m.type;
    if (m && typeof m.collection === "string") t.collection = m.collection;
    const modes: Record<string, TokenValue> = {};
    let any = false;
    for (const [mode, values] of Object.entries(doc.modes ?? {})) {
      if (Object.hasOwn(values, name)) {
        modes[mode] = values[name]!;
        any = true;
      }
    }
    if (any) t.modes = modes;
    t.source = librarySource(m?.library);
    tokens.push(t);
  }

  const groupOf = new Map<string, string>();
  const groups: { name: string; components: string[] }[] = [];
  for (const g of ds?.groups ?? []) {
    groups.push({ name: g.name, components: [...g.components] });
    for (const id of g.components) {
      const n = doc.nodes[id];
      if (!n || !isComponent(n)) warnings.push(`group "${g.name}": "${id}" is not a component`);
      else if (!groupOf.has(id)) groupOf.set(id, g.name);
    }
  }

  const pages: { id: string; name: string }[] = [];
  const pageSet = new Set<string>();
  for (const id of ds?.pages ?? []) {
    const n = doc.nodes[id];
    if (!n || n.type !== "page") {
      warnings.push(`pages: "${id}" is not a page`);
      continue;
    }
    pages.push({ id, name: n.name ?? "" });
    pageSet.add(id);
  }

  const components: DesignSystemComponent[] = [];
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id]!;
    if (!isComponent(n)) continue;
    const page = pageOf(doc, n);
    const group = groupOf.get(id);
    if (pageSet.size > 0 && !group && !(page && pageSet.has(page))) continue;
    const b = n as Node & Bag;
    const c = { id, name: n.name ?? "" } as DesignSystemComponent;
    if (page) c.page = page;
    if (group) c.group = group;
    if (b.width !== undefined) c.width = b.width;
    if (b.height !== undefined) c.height = b.height;
    c.props = Array.isArray(b.componentProps) ? [...b.componentProps] : [];
    c.slots = slotNames(doc, id);
    c.source = librarySource(b.libraryRef);
    components.push(c);
  }

  const rules: DesignSystemRule[] = [];
  const pushRules = (list: DesignSystem["rules"], source: DesignSource) => {
    for (const r of list ?? []) {
      rules.push(r.check ? { id: r.id, text: r.text, check: r.check, source } : { id: r.id, text: r.text, source });
    }
  };
  for (const lib of inherited) pushRules(lib.designSystem?.rules, { libraryId: lib.libraryId, version: lib.version });
  pushRules(ds?.rules, "local");

  const docFonts = doc.fonts ?? {};
  const embeddedFamilies = new Set(Object.values(docFonts).map((f) => f.family.trim().toLowerCase()));
  const fonts: DesignSystemFont[] = [];
  const pushFonts = (list: DesignSystem["fonts"], source: DesignSource) => {
    for (const f of list ?? []) {
      const embedded = Boolean(f.fontKeys?.some((k) => Object.hasOwn(docFonts, k))) || embeddedFamilies.has(f.family.trim().toLowerCase());
      const entry: DesignSystemFont = { id: f.id, family: f.family, embedded, source };
      if (f.role) entry.role = f.role;
      if (f.token) entry.token = f.token;
      if (f.fontKeys && f.fontKeys.length > 0) entry.fontKeys = [...f.fontKeys];
      if (f.fallback) entry.fallback = f.fallback;
      if (f.provider) entry.provider = f.provider;
      // Preserve canonical key order matching Go: id, family, role?, token?, fontKeys?, fallback?, provider?, embedded, source
      const ordered: DesignSystemFont = {
        id: entry.id,
        family: entry.family,
        ...(entry.role ? { role: entry.role } : {}),
        ...(entry.token ? { token: entry.token } : {}),
        ...(entry.fontKeys ? { fontKeys: entry.fontKeys } : {}),
        ...(entry.fallback ? { fallback: entry.fallback } : {}),
        ...(entry.provider ? { provider: entry.provider } : {}),
        embedded: entry.embedded,
        source: entry.source,
      };
      fonts.push(ordered);
    }
  };
  for (const lib of inherited) pushFonts(lib.designSystem?.fonts, { libraryId: lib.libraryId, version: lib.version });
  pushFonts(ds?.fonts, "local");

  const known = new Set(Object.keys(doc.tokens));
  for (const r of rules) {
    const c = r.check;
    if (!c) continue;
    if (c.kind === "prefer-component") {
      const n = doc.nodes[c.component];
      if (!n || !isComponent(n)) warnings.push(`rule "${r.id}": component "${c.component}" does not exist`);
    } else if (c.kind === "font" || (c.kind === "scale" && c.tokens)) {
      for (const t of c.tokens ?? []) if (!known.has(t)) warnings.push(`rule "${r.id}": token "${t}" does not exist`);
    }
    if (c.kind === "scale" && c.collection && !tokens.some((t) => t.collection === c.collection)) {
      warnings.push(`rule "${r.id}": no token in collection "${c.collection}"`);
    }
  }
  for (const f of fonts) {
    if (f.token && !known.has(f.token)) warnings.push(`font "${f.id}": token "${f.token}" does not exist`);
    for (const k of f.fontKeys ?? []) {
      if (!Object.hasOwn(docFonts, k)) warnings.push(`font "${f.id}": font asset "${k}" does not exist`);
    }
  }

  return { tokens, components, rules, fonts, groups, pages, warnings };
}
