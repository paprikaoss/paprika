import {
  centerContentOps,
  combinePathsOps,
  copyOwner,
  instanceOwner,
  isFlatNode,
  groupOps,
  isContainer,
  isInstance,
  isScene,
  modeOf,
  newId,
  resolveLength,
  resolvedFontWeight,
  ungroupOps,
  wrapOps,
  type BooleanOp,
  type ConnectorEnd,
  type Document,
  type Node,
  type NodeInput,
  type Op,
  type SceneNode,
} from "@paprika/core";

/** What the editor does with the selection (menu and keyboard share it): the ops, the label of the history step, and the selection after. */

export type SelectionLabel =
  | "group"
  | "wrap"
  | "ungroup"
  | "duplicate"
  | "delete"
  | "nudge"
  | "center"
  | "convert"
  | "toFrame"
  | "combineUnion"
  | "combineSubtract"
  | "combineIntersect"
  | "combineExclude"
  | "toggleBold"
  | "toggleItalic"
  | "stepFontSize"
  | "stepFontWeight";

export type SelectionPlan = { ops: Op[]; label: SelectionLabel; select?: string[] };

export type SelectionResult = SelectionPlan | { error: string } | null;

export const NUDGE = 1;
export const NUDGE_BIG = 10;
export const DUPLICATE_OFFSET = 20;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function sceneNodes(doc: Document, ids: readonly string[]): SceneNode[] {
  return ids.map((id) => doc.nodes[id]).filter(isScene);
}

export const siblingsOf = (doc: Document, parentId: string | null): readonly string[] => {
  const parent = parentId ? doc.nodes[parentId] : undefined;
  return isContainer(parent) ? parent.children : doc.rootIds;
};

const COMBINE_TYPES = new Set<Node["type"]>(["rect", "ellipse", "path", "shape"]);

const COMBINE_LABELS: Record<BooleanOp, SelectionLabel> = {
  union: "combineUnion",
  subtract: "combineSubtract",
  intersect: "combineIntersect",
  exclude: "combineExclude",
};

/** Returns the deduplicated ids when 2+ nodes are boolean-combinable shapes with the same parent outside copies/instances. */
export function combinableSelection(doc: Document, ids: readonly string[]): string[] | null {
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

export function combinePathsPlan(
  doc: Document,
  ids: readonly string[],
  operation: BooleanOp,
  makeId: () => string = newId,
): SelectionResult {
  const targets = combinableSelection(doc, ids);
  if (!targets) return null;
  try {
    combinePathsOps(doc, { ids: targets, operation });
  } catch (error) {
    return { error: message(error) };
  }
  const id = makeId();
  return { ops: [{ op: "combine_paths", ids: targets, operation, id }], label: COMBINE_LABELS[operation], select: [id] };
}

export function groupPlan(doc: Document, ids: readonly string[], makeId: () => string = newId): SelectionResult {
  const nodes = sceneNodes(doc, ids);
  if (!nodes.length) return null;
  const picked = nodes.map((n) => n.id);
  try {
    groupOps(doc, picked);
  } catch (error) {
    return { error: message(error) };
  }
  const id = makeId();
  return { ops: [{ op: "group", ids: picked, id }], label: "group", select: [id] };
}

export function wrapPlan(doc: Document, ids: readonly string[], makeId: () => string = newId): SelectionResult {
  const nodes = sceneNodes(doc, ids);
  if (!nodes.length) return null;
  const picked = nodes.map((n) => n.id);
  try {
    wrapOps(doc, picked);
  } catch (error) {
    return { error: message(error) };
  }
  const id = makeId();
  return { ops: [{ op: "wrap", ids: picked, id }], label: "wrap", select: [id] };
}

export function ungroupPlan(doc: Document, ids: readonly string[]): SelectionResult {
  const groups = sceneNodes(doc, ids)
    .filter((n) => n.type === "group")
    .map((n) => n.id);
  if (!groups.length) return null;
  try {
    const { released } = ungroupOps(doc, groups);
    return { ops: [{ op: "ungroup", ids: groups }], label: "ungroup", select: released };
  } catch (error) {
    return { error: message(error) };
  }
}

function toInput(doc: Document, id: string, makeId: () => string): NodeInput {
  const node = doc.nodes[id] as Node;
  const { id: _id, parentId: _parent, sourceId: _source, ...rest } = node as Record<string, unknown> & { id: string; parentId: string | null; sourceId?: string };
  const input: NodeInput = { ...(rest as Omit<NodeInput, "id">), type: node.type, id: makeId() };
  if ((isContainer(node) || node.type === "sprite") && !isInstance(node)) input.children = node.children.map((child) => toInput(doc, child, makeId));
  else delete input.children;
  if (node.type === "group") {
    delete input.width;
    delete input.height;
  }
  if (node.type === "connector") for (const key of ["x", "y", "width", "height", "d"]) delete (input as Record<string, unknown>)[key];
  return input;
}

/** A copy of each selected layer, 20 px down and right, right above its original (connectors free at both ends move too). */
export function duplicatePlan(doc: Document, ids: readonly string[], makeId: () => string = newId): SelectionResult {
  const nodes = sceneNodes(doc, ids);
  if (!nodes.length) return null;
  const ops: Op[] = [];
  const created: string[] = [];
  for (const node of [...nodes].reverse()) {
    const input = toInput(doc, node.id, makeId);
    if (node.type === "connector") {
      const shift = (end: ConnectorEnd): ConnectorEnd => (end.nodeId ? end : { ...end, x: (end.x ?? 0) + DUPLICATE_OFFSET, y: (end.y ?? 0) + DUPLICATE_OFFSET });
      Object.assign(input, { from: shift(node.from), to: shift(node.to) });
    } else {
      input.x = node.x + DUPLICATE_OFFSET;
      input.y = node.y + DUPLICATE_OFFSET;
    }
    ops.push({ op: "create", node: input, parentId: node.parentId, index: siblingsOf(doc, node.parentId).indexOf(node.id) + 1 });
    created.unshift(input.id as string);
  }
  return { ops, label: "duplicate", select: created };
}

/** Deletes the selected layers; one under another selected layer goes with it, so it gets no op of its own. */
export function deletePlan(doc: Document, ids: readonly string[]): SelectionResult {
  const nodes = sceneNodes(doc, ids);
  if (!nodes.length) return null;
  const set = new Set(nodes.map((n) => n.id));
  const under = (id: string) => {
    for (let parent = doc.nodes[id]?.parentId; parent; parent = doc.nodes[parent]?.parentId ?? null) if (set.has(parent)) return true;
    return false;
  };
  return { ops: nodes.filter((n) => !under(n.id)).map((n): Op => ({ op: "delete", id: n.id })), label: "delete", select: [] };
}

type Point = { x: number; y: number };

/**
 * Moves the server has acked but whose delta has not reached the document yet (the ack comes before the delta): per node, where it
 * stood and where the nudge took it, tagged with the document version they were planned at. A held arrow key plans its next
 * step on `to` while the document still shows `from` at that same version; as soon as any delta arrives the entry no longer
 * applies and the document is the truth again.
 */
export type PendingNudges = { version: number; moves: ReadonlyMap<string, { from: Point; to: Point }> };

const basePosition = (node: { id: string; x: number; y: number }, pending: PendingNudges | undefined, version: number | undefined): Point => {
  const move = pending && pending.version === version ? pending.moves.get(node.id) : undefined;
  return move && move.from.x === node.x && move.from.y === node.y ? move.to : { x: node.x, y: node.y };
};

/** Moves the selected layers by (dx, dy); locked ones and connectors stay. `pending` and `version` make a held key add up (see `PendingNudges`). */
export function nudgePlan(doc: Document, ids: readonly string[], dx: number, dy: number, pending?: PendingNudges, version?: number): SelectionPlan | null {
  const ops = sceneNodes(doc, ids)
    .filter((n) => !n.locked && n.type !== "connector")
    .map((n): Op => {
      const at = basePosition(n as SceneNode & Point, pending, version);
      return { op: "update", id: n.id, props: { x: at.x + dx, y: at.y + dy } };
    });
  return ops.length ? { ops, label: "nudge" } : null;
}

/** The pending moves after planning `plan` at `version`: the ones still valid carry over, the planned ones are added or moved on. */
export function rememberNudges(doc: Document, plan: SelectionPlan, version: number, previous?: PendingNudges): PendingNudges {
  const moves = new Map(previous && previous.version === version ? previous.moves : []);
  for (const op of plan.ops) {
    if (op.op !== "update") continue;
    const ids = op.id !== undefined ? [op.id] : (op.ids ?? []);
    const props = op.props as Partial<Point>;
    if (props.x === undefined || props.y === undefined) continue;
    for (const id of ids) {
      const node = doc.nodes[id] as (Node & Partial<Point>) | undefined;
      if (!node || node.x === undefined || node.y === undefined) continue;
      moves.set(id, { from: { x: node.x, y: node.y }, to: { x: props.x, y: props.y } });
    }
  }
  return { version, moves };
}

export function centerPlan(doc: Document, ids: readonly string[]): { plan: SelectionPlan | null; centered: boolean } {
  const { ops, centered } = centerContentOps(doc, ids);
  return { plan: ops.length ? { ops, label: "center" } : null, centered };
}

export function convertToPathPlan(doc: Document, ids: readonly string[]): SelectionPlan | null {
  const target = sceneNodes(doc, ids).find((n) => (n.type === "rect" || n.type === "ellipse") && n.sourceId === undefined);
  return target ? { ops: [{ op: "convert_to_path", ids: [target.id] }], label: "convert", select: [target.id] } : null;
}

/**
 * "Convert to frame" on the first rectangle, oval or path among the ids (ADR 0010: it becomes a frame with that contour and keeps
 * its look). `copy` when that layer is a copy inside an instance: the menu shows the item disabled, since only the component changes it.
 */
export function convertToFrameTarget(doc: Document, ids: readonly string[]): { id: string; copy: boolean } | null {
  const target = sceneNodes(doc, ids).find(isFlatNode);
  return target ? { id: target.id, copy: target.sourceId !== undefined || copyOwner(doc, target) !== undefined || instanceOwner(doc, target.id) !== undefined } : null;
}

export function convertToFramePlan(doc: Document, ids: readonly string[]): SelectionPlan | null {
  const target = convertToFrameTarget(doc, ids);
  return target && !target.copy ? { ops: [{ op: "convert_to_frame", id: target.id }], label: "toFrame", select: [target.id] } : null;
}

/** Ctrl+A: every layer next to the first selected one (or on the page in view when nothing is selected). */
export function selectAllIds(doc: Document, selection: readonly string[], pageId: string | null): string[] {
  const parent = sceneNodes(doc, selection)[0]?.parentId ?? pageId;
  return [...siblingsOf(doc, parent)];
}

/** Esc: select the parent of the first selected layer, or nothing when that parent is the page. */
export function escapeSelection(doc: Document, selection: readonly string[]): string[] {
  const parent = sceneNodes(doc, selection)[0]?.parentId;
  return parent && doc.nodes[parent]?.type !== "page" ? [parent] : [];
}

type TypographicNode = Extract<Node, { type: "text" | "shape" }>;

function typographicNodes(doc: Document, ids: readonly string[]): TypographicNode[] {
  return sceneNodes(doc, ids).filter((n): n is TypographicNode => !n.locked && (n.type === "text" || n.type === "shape"));
}

/** Mod+B: toggles bold (700 vs 400) across selected text/shape layers. */
export function toggleBoldPlan(doc: Document, ids: readonly string[]): SelectionPlan | null {
  const nodes = typographicNodes(doc, ids);
  if (!nodes.length) return null;
  const allBold = nodes.every((n) => resolvedFontWeight(doc, n.fontWeight, modeOf(doc, n)) >= 600);
  const nextWeight = allBold ? 400 : 700;
  return {
    ops: nodes.map((n): Op => ({ op: "update", id: n.id, props: { fontWeight: nextWeight } })),
    label: "toggleBold",
  };
}

/** Mod+I: toggles italic fontStyle across selected text/shape layers. */
export function toggleItalicPlan(doc: Document, ids: readonly string[]): SelectionPlan | null {
  const nodes = typographicNodes(doc, ids);
  if (!nodes.length) return null;
  const allItalic = nodes.every((n) => n.fontStyle === "italic");
  const nextStyle = allItalic ? null : "italic";
  return {
    ops: nodes.map((n): Op => ({ op: "update", id: n.id, props: { fontStyle: nextStyle } })),
    label: "toggleItalic",
  };
}

/** Mod+Shift+. / Mod+Shift+,: steps fontSize by delta (clamped 1..1000) across selected text/shape layers. */
export function stepFontSizePlan(doc: Document, ids: readonly string[], delta: number): SelectionPlan | null {
  const nodes = typographicNodes(doc, ids);
  if (!nodes.length) return null;
  const ops: Op[] = [];
  for (const n of nodes) {
    const cur = resolveLength(doc, n.fontSize, modeOf(doc, n)) ?? 16;
    const next = Math.min(1000, Math.max(1, Math.round((cur + delta) * 100) / 100));
    if (next !== cur) ops.push({ op: "update", id: n.id, props: { fontSize: next } });
  }
  return ops.length ? { ops, label: "stepFontSize" } : null;
}

/** Mod+Alt+Up / Mod+Alt+Down: steps fontWeight by delta (clamped 100..900) across selected text/shape layers. */
export function stepFontWeightPlan(doc: Document, ids: readonly string[], delta: number): SelectionPlan | null {
  const nodes = typographicNodes(doc, ids);
  if (!nodes.length) return null;
  const ops: Op[] = [];
  for (const n of nodes) {
    const cur = resolvedFontWeight(doc, n.fontWeight, modeOf(doc, n));
    const next = Math.min(900, Math.max(100, Math.round((cur + delta) / 100) * 100));
    if (next !== cur) ops.push({ op: "update", id: n.id, props: { fontWeight: next } });
  }
  return ops.length ? { ops, label: "stepFontWeight" } : null;
}
