import type { Document, FontEmbedding, FontFormat, Node } from "@paprika/core";

export type WorkspaceFontItem = {
  key: string;
  family: string;
  weight: number;
  italic: boolean;
  format: FontFormat;
  bytes: number;
  fileName?: string;
  fsType?: number;
  embedding?: FontEmbedding;
  noSubsetting?: boolean;
};

const perNode = new WeakMap<Node, string>();
const perNodes = new WeakMap<Document["nodes"], readonly string[]>();

const familyOf = (node: Node): string => {
  let family = perNode.get(node);
  if (family === undefined) {
    const value = "fontFamily" in node ? node.fontFamily : undefined;
    family = typeof value === "string" ? value.trim() : "";
    perNode.set(node, family);
  }
  return family;
};

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, i) => value === b[i]);

function nodeFonts(nodes: Document["nodes"]): readonly string[] {
  const cached = perNodes.get(nodes);
  if (cached) return cached;
  const seen = new Set<string>();
  for (const id in nodes) {
    const family = familyOf(nodes[id] as Node);
    if (family) seen.add(family);
  }
  const list = [...seen].sort((a, b) => a.localeCompare(b));
  perNodes.set(nodes, list);
  return list;
}

/**
 * The font families the document uses or imports (`doc.fonts`), sorted. Memoized per `nodes` map and per node
 * (a delta keeps the untouched nodes by reference, so a re-scan after one change is one lookup per node and a
 * recompute for the changed one). Pure: the result depends only on the arguments. The caller that wants the
 * identity kept while the list is the same passes the list it holds as `previous` (or compares with `shallow`, as `useLive` does).
 */
export function documentFonts(doc: Document | null, previous?: readonly string[]): readonly string[] {
  if (!doc) return [];
  const fromNodes = nodeFonts(doc.nodes);
  const imported = doc.fonts;
  if (!imported) return previous && sameList(previous, fromNodes) ? previous : fromNodes;
  const seen = new Set<string>(fromNodes);
  let added = false;
  for (const key in imported) {
    const family = imported[key]?.family?.trim();
    if (family && !seen.has(family)) {
      seen.add(family);
      added = true;
    }
  }
  const list = added ? [...seen].sort((a, b) => a.localeCompare(b)) : fromNodes;
  return previous && sameList(previous, list) ? previous : list;
}

/** Distinct sorted family names embedded in `doc.fonts`. */
export function workspaceFontFamilies(doc: Document | null, previous?: readonly string[]): readonly string[] {
  const imported = doc?.fonts;
  if (!imported) return previous && previous.length === 0 ? previous : [];
  const seen = new Set<string>();
  for (const key in imported) {
    const family = imported[key]?.family?.trim();
    if (family) seen.add(family);
  }
  const list = [...seen].sort((a, b) => a.localeCompare(b));
  return previous && sameList(previous, list) ? previous : list;
}

function approxBase64Bytes(src: string): number {
  const comma = src.indexOf(",");
  if (comma < 0) return 0;
  const payloadLen = src.length - comma - 1;
  if (payloadLen <= 0) return 0;
  const padding = src.endsWith("==") ? 2 : src.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payloadLen * 3) / 4) - padding);
}

/** Sorted list of workspace-imported font faces (`doc.fonts`) for the management dialog. */
export function workspaceFontItems(doc: Document | null): WorkspaceFontItem[] {
  const imported = doc?.fonts;
  if (!imported) return [];
  const items: WorkspaceFontItem[] = [];
  for (const key of Object.keys(imported)) {
    const asset = imported[key];
    if (!asset) continue;
    items.push({
      key,
      family: asset.family,
      weight: asset.weight,
      italic: asset.italic,
      format: asset.format,
      bytes: approxBase64Bytes(asset.src),
      fileName: asset.fileName,
      fsType: asset.fsType,
      embedding: asset.embedding,
      noSubsetting: asset.noSubsetting,
    });
  }
  items.sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight || Number(a.italic) - Number(b.italic) || a.key.localeCompare(b.key));
  return items;
}
