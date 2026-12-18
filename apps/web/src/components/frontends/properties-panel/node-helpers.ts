import { copyOwner, ignoresLayout, instanceOwner, isInstance, type Document, type Node } from "@paprika/core";

export function isFlowChild(doc: Document, node: Node): boolean {
  const parent = node.parentId ? doc.nodes[node.parentId] : undefined;
  return parent?.type === "frame" && !!parent.layout && parent.layout.mode !== "none" && node.type !== "page" && node.type !== "connector";
}

export function flexParentMode(doc: Document, node: Node): "row" | "column" | null {
  if (node.type === "page" || node.type === "connector") return null;
  const parent = node.parentId ? doc.nodes[node.parentId] : undefined;
  if (parent?.type !== "frame" || !parent.layout) return null;
  return parent.layout.mode === "row" || parent.layout.mode === "column" ? parent.layout.mode : null;
}

const COMBINE_TYPES = new Set<Node["type"]>(["rect", "ellipse", "path", "shape"]);

export function combinableIds(doc: Document, ids: readonly string[]): string[] | null {
  const unique = [...new Set(ids)];
  if (unique.length < 2) return null;
  let parentId: string | null | undefined;
  for (const id of unique) {
    const node = doc.nodes[id];
    if (!node || !COMBINE_TYPES.has(node.type)) return null;
    if (copyOwner(doc, node) || instanceOwner(doc, node.parentId)) return null;
    if (parentId === undefined) parentId = node.parentId;
    else if (node.parentId !== parentId) return null;
  }
  return unique;
}

export function showsConstraints(doc: Document, node: Node): boolean {
  if (node.type === "page" || node.type === "connector") return false;
  const parent = node.parentId ? doc.nodes[node.parentId] : undefined;
  if (!parent || parent.type !== "frame" || isInstance(parent)) return false;
  return !isFlowChild(doc, node) || ignoresLayout(node);
}

export type Constraints = { horizontal: "left" | "right" | "center" | "scale"; vertical: "top" | "bottom" | "center" | "scale" };

export function constraintsOf(node: Node): Constraints {
  if ("constraints" in node && node.constraints) return { horizontal: node.constraints.horizontal, vertical: node.constraints.vertical };
  return { horizontal: "left", vertical: "top" };
}

export { linkedCopyRoot, type LibraryLink } from "../_shared";
