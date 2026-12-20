import { copyOwner, isContainer, modeOf, resolveValue, type Document, type Node, type Op } from "@paprika/core";

export type SelectionColorEntry = {
  /** Exact stored value (hex, rgb/oklch, or $token). */
  value: string;
  /** Resolved CSS color for preview (null if unresolved token). */
  resolved: string | null;
  /** Number of color slots across the selection subtree using this value. */
  count: number;
  /** Mode of the first node using this color (used for token preview). */
  mode?: string;
};

const MAX_WALK = 2000;

function collectEditableSubtree(doc: Document, rootIds: readonly string[]): Node[] {
  const seen = new Set<string>();
  const out: Node[] = [];
  const stack = [...rootIds].reverse();
  while (stack.length > 0 && out.length < MAX_WALK) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = doc.nodes[id];
    if (!node || node.type === "page" || node.type === "sprite_layer") continue;
    if (copyOwner(doc, node)) continue;
    out.push(node);
    if (isContainer(node)) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
  }
  return out;
}

function colorsOfNode(node: Node): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string" && v.trim()) out.push(v);
  };
  if ("fill" in node) push(node.fill);
  if ("stroke" in node && node.stroke) push(node.stroke.color);
  if ("color" in node) push(node.color);
  if ("outline" in node && node.outline) push(node.outline.color);
  if ("shadow" in node && node.shadow) {
    const list = Array.isArray(node.shadow) ? node.shadow : [node.shadow];
    for (const item of list) {
      if (typeof item === "object" && item !== null) push(item.color);
    }
  }
  if ("gradient" in node && node.gradient) {
    for (const stop of node.gradient.stops) push(stop.color);
  }
  if ("fills" in node && Array.isArray(node.fills)) {
    for (const layer of node.fills) {
      if (layer.kind === "solid") push(layer.color);
      else if (layer.kind === "gradient") {
        for (const stop of layer.gradient.stops) push(stop.color);
      }
    }
  }
  if ("runs" in node && Array.isArray(node.runs)) {
    for (const run of node.runs) push(run.color);
  }
  return out;
}

/** Collects every distinct color used across the selected nodes and their descendants, ordered by frequency. */
export function collectSelectionColors(doc: Document, rootIds: readonly string[]): SelectionColorEntry[] {
  const nodes = collectEditableSubtree(doc, rootIds);
  const map = new Map<string, SelectionColorEntry>();
  for (const node of nodes) {
    const mode = modeOf(doc, node);
    for (const value of colorsOfNode(node)) {
      const existing = map.get(value);
      if (existing) {
        existing.count += 1;
        continue;
      }
      const resolvedRaw = resolveValue(doc, value, mode);
      const resolved = typeof resolvedRaw === "string" && !resolvedRaw.startsWith("$") ? resolvedRaw : null;
      map.set(value, { value, resolved, count: 1, mode });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Builds atomic update ops replacing every occurrence of `fromColor` with `toColor` across the selection subtree. */
export function replaceSelectionColorOps(doc: Document, rootIds: readonly string[], fromColor: string, toColor: string): Op[] {
  const nextColor = toColor.trim();
  if (!nextColor || nextColor === fromColor) return [];
  const ops: Op[] = [];
  for (const node of collectEditableSubtree(doc, rootIds)) {
    const props: Record<string, unknown> = {};
    if ("fill" in node && node.fill === fromColor) props.fill = nextColor;
    if ("stroke" in node && node.stroke && node.stroke.color === fromColor) {
      props.stroke = { ...node.stroke, color: nextColor };
    }
    if ("color" in node && node.color === fromColor) props.color = nextColor;
    if ("outline" in node && node.outline && node.outline.color === fromColor) {
      props.outline = { ...node.outline, color: nextColor };
    }
    if ("shadow" in node && node.shadow) {
      if (Array.isArray(node.shadow)) {
        if (node.shadow.some((s) => typeof s === "object" && s !== null && s.color === fromColor)) {
          props.shadow = node.shadow.map((s) => (typeof s === "object" && s !== null && s.color === fromColor ? { ...s, color: nextColor } : s));
        }
      } else if (typeof node.shadow === "object" && node.shadow !== null && node.shadow.color === fromColor) {
        props.shadow = { ...node.shadow, color: nextColor };
      }
    }
    if ("gradient" in node && node.gradient && node.gradient.stops.some((stop) => stop.color === fromColor)) {
      props.gradient = {
        ...node.gradient,
        stops: node.gradient.stops.map((stop) => (stop.color === fromColor ? { ...stop, color: nextColor } : stop)),
      };
    }
    if ("fills" in node && Array.isArray(node.fills)) {
      let changed = false;
      const nextFills = node.fills.map((layer) => {
        if (layer.kind === "solid" && layer.color === fromColor) {
          changed = true;
          return { ...layer, color: nextColor };
        }
        if (layer.kind === "gradient" && layer.gradient.stops.some((stop) => stop.color === fromColor)) {
          changed = true;
          return {
            ...layer,
            gradient: {
              ...layer.gradient,
              stops: layer.gradient.stops.map((stop) => (stop.color === fromColor ? { ...stop, color: nextColor } : stop)),
            },
          };
        }
        return layer;
      });
      if (changed) props.fills = nextFills;
    }
    if ("runs" in node && Array.isArray(node.runs) && node.runs.some((run) => run.color === fromColor)) {
      props.runs = node.runs.map((run) => (run.color === fromColor ? { ...run, color: nextColor } : run));
    }
    if (Object.keys(props).length > 0) ops.push({ op: "update", id: node.id, props });
  }
  return ops;
}
