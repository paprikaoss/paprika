import { FORMAT, shapeDefaults, type Document, type Node, type ShapeKind, type ShapeNode } from "@paprika/core";
import type { CanvasDefaults, CanvasTool } from "./types";

/** The tools that draw a node by dragging a box (or by a click, with the default size). */
export type DraftTool = "frame" | "rect" | "ellipse" | "text" | "shape" | "diamond" | "triangle" | "cylinder" | "parallelogram" | "cloud" | "note";

const DRAFT_TOOLS: ReadonlySet<string> = new Set<DraftTool>(["frame", "rect", "ellipse", "text", "shape", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note"]);
export const isDraftTool = (tool: CanvasTool): tool is DraftTool => DRAFT_TOOLS.has(tool);

/** The diagram tools make a `shape` node; this is the `shape` kind of each one. */
export const SHAPE_KINDS = { shape: "rect", diamond: "diamond", triangle: "triangle", cylinder: "cylinder", parallelogram: "parallelogram", cloud: "cloud", note: "note" } as const satisfies Record<string, ShapeKind>;
export type ShapeTool = keyof typeof SHAPE_KINDS;
export const isShapeTool = (tool: DraftTool): tool is ShapeTool => tool in SHAPE_KINDS;

/** Width and height of a click that did not drag, as the old canvas had them. */
export const DRAFT_DEFAULTS: Readonly<Record<DraftTool, readonly [number, number]>> = {
  frame: [390, 844],
  rect: [120, 80],
  ellipse: [80, 80],
  text: [200, 32],
  shape: [160, 80],
  diamond: [160, 100],
  triangle: [160, 140],
  cylinder: [160, 120],
  parallelogram: [160, 100],
  cloud: [180, 110],
  note: [160, 160],
};

/** A drag smaller than this (in both directions, in the parent's units) is a click. */
export const CLICK_SIZE = 4;

/** The path of the i18n entry of each tool's default name (`frontends.canvas.names.<tool>`). */
export const nameKey = (tool: DraftTool) => `names.${tool}`;

/** The number a new node of `tool` gets in its name: how many nodes of its kind the document already has, plus one (as the old canvas did). */
export function nextNumber(doc: Document, tool: DraftTool): number {
  let count = 0;
  for (const node of Object.values(doc.nodes)) {
    if (isShapeTool(tool) ? node.type === "shape" && node.shape === SHAPE_KINDS[tool] : node.type === tool) count++;
  }
  return count + 1;
}

/** The fill a node of `tool` gets (the diagram shapes take theirs from the core's defaults on the server). */
const fillOf = (defaults: CanvasDefaults, tool: DraftTool): string | undefined => (tool === "frame" ? defaults.frame.fill : tool === "rect" ? defaults.rect.fill : tool === "ellipse" ? defaults.ellipse.fill : undefined);

/** The node a creation sends: only what differs from the core's defaults, as the old canvas sent it. */
export function creationNode(tool: DraftTool, props: { id: string; name: string; x: number; y: number; width: number; height: number }, defaults: CanvasDefaults): Record<string, unknown> {
  const node: Record<string, unknown> = { type: tool, ...props };
  const fill = fillOf(defaults, tool);
  if (fill) node.fill = fill;
  if (tool === "text") Object.assign(node, { text: defaults.text.content, height: "hug" });
  if (isShapeTool(tool)) Object.assign(node, { type: "shape", shape: SHAPE_KINDS[tool] });
  return node;
}

/** The node the ghost draws while the pointer is down: the node a click would create, with every property spelled out so it paints without a document. */
export function ghostNode(tool: DraftTool, width: number, height: number, defaults: CanvasDefaults): Node {
  const base = { id: "draft-ghost", name: "", parentId: null as string | null, x: 0, y: 0, width, height, rotation: 0, opacity: 1, visible: true, locked: false, radius: 0 };
  if (tool === "frame") return { ...base, type: "frame", fill: defaults.frame.fill, children: [], clip: true } as Node;
  if (tool === "rect" || tool === "ellipse") return { ...base, type: tool, fill: defaults[tool].fill } as Node;
  if (tool === "text") {
    const { content, ...look } = defaults.text;
    return { ...base, type: "text", ...look, text: content, height: "hug" } as Node;
  }
  const kind = SHAPE_KINDS[tool];
  return {
    ...base,
    type: "shape",
    shape: kind,
    text: "",
    ...defaults.shape,
    textAlign: kind === "note" ? "left" : "center",
    ...shapeDefaults(kind),
    width,
    height,
  } as ShapeNode;
}

/** A document of one node, to paint the ghost with the tokens and modes of the real one. */
export const ghostDocument = (doc: Document, node: Node): Document => ({ format: FORMAT, id: "ghost", name: "", tokens: doc.tokens, modes: doc.modes, rootIds: [node.id], nodes: { [node.id]: node } });

/** The box a drag from `a` to `b` draws, or the default size at `a` for a click. `lockSquare` constrains the drag to 1:1 from `a`. */
export function draftBox(tool: DraftTool, a: { x: number; y: number }, b: { x: number; y: number }, lockSquare = false): { x: number; y: number; width: number; height: number; clicked: boolean } {
  const clicked = Math.abs(b.x - a.x) < CLICK_SIZE && Math.abs(b.y - a.y) < CLICK_SIZE;
  if (clicked) {
    const [width, height] = DRAFT_DEFAULTS[tool];
    return { x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), width: Math.max(1, width), height: Math.max(1, height), clicked };
  }
  if (lockSquare) {
    const side = Math.max(1, Math.round(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))));
    const x = Math.round(b.x < a.x ? a.x - side : a.x);
    const y = Math.round(b.y < a.y ? a.y - side : a.y);
    return { x, y, width: side, height: side, clicked: false };
  }
  const width = Math.round(Math.abs(b.x - a.x));
  const height = Math.round(Math.abs(b.y - a.y));
  return { x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), width: Math.max(1, width), height: Math.max(1, height), clicked: false };
}
