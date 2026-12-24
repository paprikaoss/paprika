import { isContainer, type Document, type Node } from "@paprika/core";
import type { LayerKind, LayerRowData } from "@/components/frontends/layers-panel";
import type { PageEntry } from "@/components/frontends/pages-panel";
import { layerKind, layerLabel } from "./layer-rows";

/**
 * Pure filtering and cross-page search for the editor's left panel.
 *
 * Accent-insensitive and case-insensitive across page names and layer names, node kinds (EN + pt-BR),
 * and full text content (`node.text`). Every walk is O(N) with zero allocations on an empty query.
 */

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const EMPTY_IDS: readonly string[] = [];

const KIND_TERMS: Record<LayerKind, string> = {
  frame: "frame quadro container",
  rect: "rect rectangle retangulo",
  ellipse: "ellipse elipse circle circulo oval",
  text: "text texto",
  image: "image imagem foto sprite pixel",
  embed: "embed video lottie rive media midia animacao",
  path: "path caminho vector vetor",
  group: "group grupo",
  component: "component componente",
  instance: "instance instancia",
  shape: "shape forma",
  connector: "connector conector arrow seta line linha",
};

export function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase().trim();
}

function nodeSearchTerms(node: Node | undefined, kind: LayerKind): string {
  const base = KIND_TERMS[kind] ?? kind;
  if (!node) return base;
  if (node.type === "sprite") return `${base} sprite animation animacao`;
  if (node.type === "sprite_layer") return `${base} sprite layer camada`;
  if (node.type === "shape") return `${base} ${node.shape}`;
  return base;
}

function nodeMatchesQuery(node: Node | undefined, label: string, kind: LayerKind, normalizedQuery: string): boolean {
  if (normalizeSearchText(label).includes(normalizedQuery)) return true;
  if (nodeSearchTerms(node, kind).includes(normalizedQuery)) return true;
  if (node && (node.type === "text" || node.type === "shape") && node.text && normalizeSearchText(node.text).includes(normalizedQuery)) {
    return true;
  }
  return false;
}

export function filterPages(pages: readonly PageEntry[], query: string): readonly PageEntry[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) return pages;
  return pages.filter((page) => normalizeSearchText(page.name).includes(normalized));
}

export function matchesDesignSystem(query: string, label: string): boolean {
  const normalized = normalizeSearchText(query);
  if (!normalized) return true;
  return (
    normalizeSearchText(label).includes(normalized) ||
    "design system sistema de design tokens".includes(normalized)
  );
}

export type LayerFilterResult = {
  rows: readonly LayerRowData[];
  matchedCount: number;
  expandedIds: readonly string[];
  active: boolean;
  firstMatchId: string | null;
};

/**
 * Filters the flat layer rows of the active page while preserving ancestor chains of matches.
 * Ancestors that do not match themselves are marked `dimmed: true` and listed in `expandedIds`
 * so the tree reveals every match without mutating the user's saved collapse state.
 */
export function filterLayerRows(
  doc: Document | null,
  rows: readonly LayerRowData[],
  query: string,
): LayerFilterResult {
  const normalized = normalizeSearchText(query);
  if (!normalized) {
    return { rows, matchedCount: rows.length, expandedIds: EMPTY_IDS, active: false, firstMatchId: null };
  }

  const count = rows.length;
  const keep = new Uint8Array(count);
  const matched = new Uint8Array(count);
  const expandMark = new Uint8Array(count);
  const stack: { index: number; level: number }[] = [];
  let matchedCount = 0;
  let firstMatchId: string | null = null;

  for (let i = 0; i < count; i += 1) {
    const row = rows[i]!;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= row.level) {
      stack.pop();
    }
    const node = doc?.nodes[row.id];
    if (nodeMatchesQuery(node, row.name, row.kind, normalized)) {
      matched[i] = 1;
      keep[i] = 1;
      matchedCount += 1;
      if (firstMatchId === null) firstMatchId = row.id;
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        const anc = stack[s]!.index;
        const alreadyMarked = expandMark[anc] === 1;
        keep[anc] = 1;
        expandMark[anc] = 1;
        if (alreadyMarked) break;
      }
    }
    if (row.hasChildren) {
      stack.push({ index: i, level: row.level });
    }
  }

  if (matchedCount === 0) {
    return { rows: [], matchedCount: 0, expandedIds: EMPTY_IDS, active: true, firstMatchId: null };
  }

  const filtered: LayerRowData[] = [];
  const expandedIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    if (!keep[i]) continue;
    const row = rows[i]!;
    if (expandMark[i]) expandedIds.push(row.id);
    filtered.push(matched[i] ? row : { ...row, dimmed: true });
  }

  return { rows: filtered, matchedCount, expandedIds, active: true, firstMatchId };
}

export type CrossPageLayerMatch = {
  id: string;
  name: string;
  kind: LayerKind;
  pageId: string;
  pageName: string;
};

export type CrossPageMatchesResult = {
  total: number;
  items: readonly CrossPageLayerMatch[];
};

const EMPTY_CROSS_PAGE: CrossPageMatchesResult = { total: 0, items: [] };

/**
 * Finds matching layers on loaded pages other than `activePageId` so users can jump
 * directly to a node living on another page.
 */
export function findCrossPageLayerMatches(
  doc: Document | null,
  activePageId: string | null,
  query: string,
  limit = 20,
): CrossPageMatchesResult {
  const normalized = normalizeSearchText(query);
  if (!normalized || !doc) return EMPTY_CROSS_PAGE;

  const items: CrossPageLayerMatch[] = [];
  let total = 0;

  for (const rootId of doc.rootIds) {
    if (rootId === activePageId) continue;
    const page = doc.nodes[rootId];
    if (!page || page.type !== "page" || page.children.length === 0) continue;
    const pageName = page.name || page.id;

    // Iterative pre-order walk over the page's loaded subtree.
    const stack: string[] = [];
    for (let i = page.children.length - 1; i >= 0; i -= 1) {
      stack.push(page.children[i]!);
    }

    while (stack.length > 0) {
      const id = stack.pop()!;
      const node = doc.nodes[id];
      if (!node || node.type === "page") continue;
      const kind = layerKind(node);
      const label = layerLabel(doc, node);
      if (nodeMatchesQuery(node, label, kind, normalized)) {
        total += 1;
        if (items.length < limit) {
          items.push({ id, name: label, kind, pageId: page.id, pageName });
        }
      }
      if (isContainer(node) && node.children.length > 0) {
        for (let i = node.children.length - 1; i >= 0; i -= 1) {
          stack.push(node.children[i]!);
        }
      }
    }
  }

  return total === 0 ? EMPTY_CROSS_PAGE : { total, items };
}
