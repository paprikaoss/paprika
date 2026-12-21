import { defaultPageName, firstPage, type Document, type NameLocale, type Op } from "@paprika/core";
import type { PageEntry, PageMove } from "@/components/frontends/pages-panel";

export type PageBase = { id: string; name: string; hasContent: boolean };

/** A page people open: every page but a system one (the "Libraries" page that holds a workspace's linked copies, ADR 0007). */
function isOpenable(doc: Document, id: string | null | undefined): id is string {
  const node = id ? doc.nodes[id] : undefined;
  return node?.type === "page" && !node.system;
}

/** The page in view: the one chosen when it still exists, else the first page; `null` for a document without pages. A system page is never in view. */
export function resolvePageId(doc: Document | null, chosen: string | null): string | null {
  if (!doc) return null;
  if (isOpenable(doc, chosen)) return chosen;
  const first = firstPage(doc)?.id;
  if (first === undefined || isOpenable(doc, first)) return first ?? null;
  return doc.rootIds.find((id) => isOpenable(doc, id)) ?? null;
}

/** Pages of the document in order (system pages left out), with what the panel needs. A selector for `useLive`: compare with `samePages`. */
export function pageBases(doc: Document | null): PageBase[] {
  if (!doc) return [];
  const out: PageBase[] = [];
  for (const id of doc.rootIds) {
    const node = doc.nodes[id];
    if (node?.type === "page" && !node.system) out.push({ id, name: node.name || node.id, hasContent: node.children.length > 0 });
  }
  return out;
}

export function samePages(a: readonly PageBase[], b: readonly PageBase[]) {
  return a.length === b.length && a.every((page, i) => page.id === b[i]?.id && page.name === b[i]?.name && page.hasContent === b[i]?.hasContent);
}

const entries = new WeakMap<PageBase, Map<number, PageEntry>>();

/** Panel entries: the same base and agent count give the same entry object, so an unchanged row does not re-render. */
export function toPageEntries(bases: readonly PageBase[], agentsByPage: ReadonlyMap<string, number>): PageEntry[] {
  return bases.map((base) => {
    const agents = agentsByPage.get(base.id) ?? 0;
    let byCount = entries.get(base);
    if (!byCount) entries.set(base, (byCount = new Map()));
    let entry = byCount.get(agents);
    if (!entry) {
      entry = { id: base.id, name: base.name, hasContent: base.hasContent, ...(agents > 0 ? { agents } : {}) };
      byCount.set(agents, entry);
    }
    return entry;
  });
}

/**
 * The op that adds a page: a document whose layers sit straight under the root gets its first
 * page ("firstName") around them, and the new page is named after how many pages there will be.
 */
export function addPageOp(doc: Document, id: string, locale: NameLocale): Op {
  const count = pageBases(doc).length;
  const adopting = count === 0 && doc.rootIds.length > 0;
  const op: Op = { op: "add_page", id, name: defaultPageName(adopting ? 2 : count + 1, locale) };
  if (adopting) (op as { firstName?: string }).firstName = defaultPageName(1, locale);
  return op;
}

/**
 * Moves an openable page before or after another openable page in `doc.rootIds`.
 * Returns `null` when either page is missing/system or when the visible page order would not change.
 */
export function reorderPageOp(doc: Document | null, move: PageMove): Op | null {
  if (!doc || move.id === move.targetId) return null;
  if (!isOpenable(doc, move.id) || !isOpenable(doc, move.targetId)) return null;
  const visible = doc.rootIds.filter((id) => isOpenable(doc, id));
  const fromVisible = visible.indexOf(move.id);
  const toVisible = visible.indexOf(move.targetId);
  if (fromVisible < 0 || toVisible < 0) return null;
  if (move.position === "before" && toVisible === fromVisible + 1) return null;
  if (move.position === "after" && toVisible === fromVisible - 1) return null;
  const without = doc.rootIds.filter((id) => id !== move.id);
  const targetIndex = without.indexOf(move.targetId);
  if (targetIndex < 0) return null;
  const index = move.position === "before" ? targetIndex : targetIndex + 1;
  return { op: "move", id: move.id, parentId: null, index };
}

/** A page and how many components it would share in a new library (ADR 0007): frames marked as components, neither derived copies nor linked copies of a library, nor hidden from libraries. */
export type MovablePageBase = { id: string; name: string; components: number };

export function toMovablePages(doc: Document | null): MovablePageBase[] {
  if (!doc) return [];
  const count = (id: string): number => {
    const node = doc.nodes[id];
    if (!node) return 0;
    const own = (node.type === "frame" || node.type === "sprite") && node.component === true && !("sourceId" in node) && !("libraryRef" in node) && node.libraryHidden !== true ? 1 : 0;
    const children = "children" in node && Array.isArray(node.children) ? (node.children as string[]) : [];
    return children.reduce((sum, child) => sum + count(child), own);
  };
  return pageBases(doc).map((page) => ({ id: page.id, name: page.name, components: count(page.id) }));
}
