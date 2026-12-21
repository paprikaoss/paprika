import { copyOwner, instanceOwner } from "./component.js";
import type { Op } from "./ops.js";
import { round4 } from "./num.js";
import { resolveLength, modeOf, strokePositionOf } from "./style.js";
import { knownKeys, type ContourPath, type Document, type FrameNode, type Node, type PathNode } from "./schema.js";

export type FlatShape = "rect" | "ellipse" | "path";
type Flat = Extract<Node, { type: FlatShape }>;
type Boxed = Flat | FrameNode;

const CONTOUR_KEYS = new Set(["children", "clip", "contour", "contourPath"]);
const PATH_KEYS = ["d", "fillRule", "strokeCap", "strokeJoin", "viewBox", "preserveAspectRatio"] as const;

const FRAME_ONLY = (() => {
  const shape = knownKeys("rect");
  return [...knownKeys("frame")].filter((k) => !shape.has(k) && !CONTOUR_KEYS.has(k));
})();

export function isFlatShape(type: string): type is FlatShape {
  return type === "rect" || type === "ellipse" || type === "path";
}

export function isFlatNode(n: Node): n is Flat {
  return isFlatShape(n.type);
}

export function siblingList(doc: Document, parentId: string | null): readonly string[] {
  if (parentId === null) return doc.rootIds;
  const p = doc.nodes[parentId];
  return p && "children" in p ? p.children : [];
}

export function inFlow(doc: Document, parentId: string | null): boolean {
  const p = parentId ? doc.nodes[parentId] : undefined;
  return p?.type === "frame" && !!p.layout && p.layout.mode !== "none";
}

const sameAspect = (w: number, h: number, vw: number, vh: number) => Math.abs(w * vh - h * vw) <= 1e-9 * Math.max(w * vh, h * vw);

function boxOf(node: Boxed, what: string): { w: number; h: number } {
  if (typeof node.width !== "number" || typeof node.height !== "number")
    throw new Error(`"${node.id}" is sized ${String(node.width)} × ${String(node.height)}; give it a width and height in px before ${what}`);
  return { w: node.width, h: node.height };
}

function scaledStroke(node: Boxed, s: number, what: string): number | string {
  const width = node.stroke!.width;
  if (s === 1) return width;
  if (typeof width !== "number")
    throw new Error(`"${node.id}" has the stroke width ${width}, and its viewBox scales the stroke by ${round4(s)}; set the width as a number before ${what}`);
  return round4(width * s);
}

function fitViewBox(path: PathNode, w: number, h: number): { viewBox: [number, number, number, number]; s: number } {
  if (!path.viewBox) return { viewBox: [0, 0, w, h], s: 1 };
  const [vx, vy, vw, vh] = path.viewBox;
  const s = Math.min(w / vw, h / vh);
  const viewBox: [number, number, number, number] = path.preserveAspectRatio === "none" || sameAspect(w, h, vw, vh)
    ? path.viewBox
    : [round4(vx - (w / s - vw) / 2), round4(vy - (h / s - vh) / 2), round4(w / s), round4(h / s)];
  return { viewBox, s };
}

export function contourPathFromPath(path: PathNode, box?: { width: unknown; height: unknown }): ContourPath {
  const own = typeof path.width === "number" && typeof path.height === "number" ? ([0, 0, path.width, path.height] as [number, number, number, number]) : undefined;
  const source = path.viewBox ?? own;
  if (!source) throw new Error(`"${path.id}" is sized ${String(path.width)} × ${String(path.height)} and has no viewBox; give it a width and height in px first`);
  const fitted = box && typeof box.width === "number" && typeof box.height === "number" && box.width > 0 && box.height > 0 ? fitViewBox({ ...path, viewBox: source }, box.width, box.height).viewBox : source;
  return { d: path.d, viewBox: fitted, fillRule: path.fillRule, strokeCap: path.strokeCap, strokeJoin: path.strokeJoin };
}

function frameFromPath(node: PathNode): Record<string, unknown> {
  const { w, h } = boxOf(node, "it becomes a frame");
  const { viewBox, s } = fitViewBox(node, w, h);
  const next: Record<string, unknown> = { ...node, type: "frame", children: [], clip: true, contour: "path" };
  for (const k of PATH_KEYS) delete next[k];
  next.contourPath = { d: node.d, viewBox, fillRule: node.fillRule, strokeCap: node.strokeCap, strokeJoin: node.strokeJoin };
  if (node.stroke) {
    const position = strokePositionOf(node) === "outside" && node.fill ? "outside" : "center";
    next.stroke = { ...node.stroke, position, width: scaledStroke(node, s, "it becomes a frame") };
  }
  return next;
}

export function frameFromShape(doc: Document, node: Node): Record<string, unknown> {
  if (!isFlatNode(node)) throw new Error(`"${node.id}" is ${node.type}; only a rect, ellipse or path can become a frame`);
  const owner = copyOwner(doc, node);
  if (owner) throw new Error(`"${node.id}" is a copy inside the instance "${owner.id}"; edit the component or detach it`);
  const host = instanceOwner(doc, node.id);
  if (host) throw new Error(`"${host.id}" is an instance: its content comes from the component; edit the component, use overrides or detach it`);
  if (node.type === "path") return frameFromPath(node);
  const next: Record<string, unknown> = { ...node, type: "frame", children: [], clip: true };
  if (node.type === "ellipse") next.contour = "ellipse";
  return next;
}

function contourMismatch(node: FrameNode, shape: FlatShape): string | undefined {
  const contour = node.contour ?? "rect";
  if (shape === "ellipse" && contour === "rect" && typeof node.width === "number" && node.width === node.height && node.radius === node.width / 2) return;
  if (contour === shape) return;
  return `"${node.id}" has the contour "${contour}", so it converts back to a ${contour}, not a ${shape}`;
}

function pathFromFrame(node: FrameNode, next: Record<string, unknown>): void {
  const cp = node.contourPath!;
  const { w, h } = boxOf(node, "it becomes a path");
  const [, , vw, vh] = cp.viewBox;
  if (!sameAspect(w, h, vw, vh))
    throw new Error(`"${node.id}" is ${w} × ${h} but its contour viewBox is ${vw} × ${vh}; a path keeps the proportions of its viewBox, so give the frame the same proportions first`);
  Object.assign(next, { d: cp.d, fillRule: cp.fillRule, strokeCap: cp.strokeCap, strokeJoin: cp.strokeJoin, viewBox: cp.viewBox });
  if (!node.stroke) return;
  if (strokePositionOf(node) === "inside")
    throw new Error(`"${node.id}" has an inside stroke, and a path has no inside; set stroke.position to "center" or "outside" first`);
  next.stroke = { ...node.stroke, width: scaledStroke(node, vw / w, "it becomes a path") };
}

export function shapeFromFrame(
  doc: Document,
  node: Node,
  shape: FlatShape,
  radius: number | string | undefined,
  props?: Record<string, unknown>,
): Record<string, unknown> {
  if (node.type !== "frame") throw new Error(`"${node.id}" is ${node.type}; convert_to_shape needs a frame`);
  const plain = node as FrameNode & Record<string, unknown>;
  const owner = copyOwner(doc, node);
  if (owner) throw new Error(`"${node.id}" is a copy inside the instance "${owner.id}"; edit the component or detach it`);
  const busy = FRAME_ONLY.filter((k) => plain[k] !== undefined);
  if (node.children.length || node.clip !== true || busy.length)
    throw new Error(
      `"${node.id}" has frame content (${[node.children.length ? "children" : "", node.clip !== true ? "clip off" : "", ...busy].filter(Boolean).join(", ")}); empty it first, only a plain frame converts back to a ${shape}`,
    );
  const mismatch = contourMismatch(node, shape);
  if (mismatch) throw new Error(mismatch);
  if (radius !== undefined && shape !== "ellipse") throw new Error(`radius only restores an ellipse`);
  const next: Record<string, unknown> = { ...node, type: shape };
  for (const k of CONTOUR_KEYS) delete next[k];
  if (shape === "ellipse" && (node.contour ?? "rect") === "rect") next.radius = radius ?? 0;
  else if (radius !== undefined) next.radius = radius;
  if (shape === "path") pathFromFrame(node, next);
  if (props) {
    const allowed = knownKeys(shape);
    const bad = Object.keys(props).filter((k) => !allowed.has(k) || k === "id" || k === "type" || k === "parentId");
    if (bad.length) throw new Error(`props cannot set ${bad.join(", ")} on a ${shape}`);
    for (const [k, v] of Object.entries(props)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
  }
  return next;
}

export function shapeInverse(node: Node): Op {
  const op: Record<string, unknown> = { op: "convert", to: "shape", id: node.id, shape: node.type };
  if (node.type === "path") {
    const props: Record<string, unknown> = { viewBox: node.viewBox ?? null };
    if (node.stroke) props.stroke = node.stroke;
    op.props = props;
  }
  return op as Op;
}

export function adoptPlan(doc: Document, shape: Flat, adopt: readonly string[], frame: Record<string, unknown>): Op[] {
  if (!adopt.length) return [];
  if (shape.rotation) throw new Error(`"${shape.id}" is rotated; adopting content into it would move the content, rotate it back first`);
  if (inFlow(doc, shape.parentId)) throw new Error(`"${shape.parentId}" has a layout: its children follow the flow, so content cannot be adopted into "${shape.id}"`);
  const siblings = siblingList(doc, shape.parentId);
  const unique = [...new Set(adopt)];
  const picked = unique.map((id) => {
    const n = doc.nodes[id];
    if (!n) throw new Error(`node "${id}" does not exist`);
    if (id === shape.id) throw new Error(`"${id}" cannot adopt itself`);
    if (n.type === "page" || n.type === "sprite_layer") throw new Error(`"${id}" is a ${n.type}`);
    if (n.type === "connector") throw new Error(`"${id}" is a connector; its position follows its ends`);
    if (n.parentId !== shape.parentId) throw new Error(`"${id}" is not a sibling of "${shape.id}" (same parent required)`);
    const owner = copyOwner(doc, n);
    if (owner) throw new Error(`"${id}" is a copy inside the instance "${owner.id}"; edit the instance instead`);
    return n;
  });
  picked.sort((a, b) => siblings.indexOf(a.id) - siblings.indexOf(b.id));
  const f = frame as FrameNode;
  const stroke = f.contour !== "path" && f.stroke && strokePositionOf(f) === "inside" ? (resolveLength(doc, f.stroke.width, modeOf(doc, shape)) ?? 0) : 0;
  const ops: Op[] = [];
  for (const n of picked) {
    ops.push({ op: "move", id: n.id, parentId: shape.id });
    ops.push({ op: "update", id: n.id, props: { x: round4(n.x - shape.x - stroke), y: round4(n.y - shape.y - stroke) } });
  }
  return ops;
}
