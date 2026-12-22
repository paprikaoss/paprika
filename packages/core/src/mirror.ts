import { copyOwner } from "./component.js";
import { round4 } from "./num.js";
import type { Op } from "./ops.js";
import { parsePath, serializePath, type Point, type Segment } from "./path.js";
import { isContainer, type Document, type Node as NodeT, type PathNode } from "./schema.js";
import { duplicateOps } from "./structure.js";
import { mirrorVectorNetwork } from "./vectorNetwork.js";

export type MirrorAxis = "horizontal" | "vertical";

export interface MirrorOptions {
  axis: MirrorAxis;
  copy?: boolean;
  gap?: number;
}

export interface MirrorPlan {
  ops: Op[];
  ids: string[];
}

export function mirrorPathD(
  d: string,
  axis: MirrorAxis,
  width: number,
  height: number,
  viewBox?: readonly [number, number, number, number],
): string {
  const segs = parsePath(d);
  const flipH = axis === "horizontal";
  const cx = viewBox ? viewBox[0] + viewBox[2] / 2 : width / 2;
  const cy = viewBox ? viewBox[1] + viewBox[3] / 2 : height / 2;
  const flip = (pt: Point): Point =>
    flipH ? { x: round4(2 * cx - pt.x), y: pt.y } : { x: pt.x, y: round4(2 * cy - pt.y) };

  const out: Segment[] = segs.map((s) => {
    switch (s.cmd) {
      case "M":
      case "L":
        return { cmd: s.cmd, to: flip(s.to) };
      case "C":
        return { cmd: "C", c1: flip(s.c1), c2: flip(s.c2), to: flip(s.to) };
      case "Q":
        return { cmd: "Q", c: flip(s.c), to: flip(s.to) };
      case "A":
        return {
          cmd: "A",
          rx: s.rx,
          ry: s.ry,
          rotation: round4(-s.rotation),
          largeArc: s.largeArc,
          sweep: !s.sweep,
          to: flip(s.to),
        };
      default:
        return s;
    }
  });
  return serializePath(out);
}

function mirrorNodeFields(node: Record<string, unknown>, axis: MirrorAxis): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const w = typeof node.width === "number" ? node.width : 0;
  const h = typeof node.height === "number" ? node.height : 0;
  if (typeof node.rotation === "number" && node.rotation !== 0) {
    props.rotation = round4(-node.rotation);
  }
  if (node.type === "path" && typeof node.d === "string") {
    const vb = Array.isArray(node.viewBox) ? (node.viewBox as [number, number, number, number]) : undefined;
    props.d = mirrorPathD(node.d, axis, w, h, vb);
    if (node.network && typeof node.network === "object") {
      props.network = mirrorVectorNetwork(node.network as PathNode["network"] & object, axis, w, h);
    }
  }
  if (node.type === "frame" && node.contourPath && typeof node.contourPath === "object") {
    const cp = node.contourPath as { d: string; viewBox: [number, number, number, number] };
    props.contourPath = {
      ...cp,
      d: mirrorPathD(cp.d, axis, cp.viewBox[2], cp.viewBox[3], cp.viewBox),
    };
  }
  return props;
}

function mirrorCreateTree(node: Record<string, unknown>, axis: MirrorAxis): void {
  const fields = mirrorNodeFields(node, axis);
  Object.assign(node, fields);
  const children = Array.isArray(node.children) ? (node.children as Record<string, unknown>[]) : null;
  if (!children || !children.length) return;
  const w = typeof node.width === "number" ? node.width : 0;
  const h = typeof node.height === "number" ? node.height : 0;
  const layout = node.layout as { mode?: string } | undefined;
  const flowRow = node.type === "frame" && layout?.mode === "row";
  const flowCol = node.type === "frame" && layout?.mode === "column";
  for (const child of children) {
    const abs = !flowRow && !flowCol || child.layoutPositioning === "absolute";
    if (abs) {
      const cx = typeof child.x === "number" ? child.x : 0;
      const cy = typeof child.y === "number" ? child.y : 0;
      const cw = typeof child.width === "number" ? child.width : 0;
      const ch = typeof child.height === "number" ? child.height : 0;
      if (axis === "horizontal" && w > 0) child.x = round4(w - cx - cw);
      if (axis === "vertical" && h > 0) child.y = round4(h - cy - ch);
    }
    mirrorCreateTree(child, axis);
  }
  if ((axis === "horizontal" && flowRow) || (axis === "vertical" && flowCol)) {
    children.reverse();
  }
}

export function mirrorOps(doc: Document, ids: readonly string[], opts: MirrorOptions): MirrorPlan {
  if (!ids.length) throw new Error("mirror_nodes needs at least one id");
  if (ids.length > 500) throw new Error("mirror_nodes accepts at most 500 ids");
  if (opts.axis !== "horizontal" && opts.axis !== "vertical") {
    throw new Error(`unknown axis "${String(opts.axis)}"; use horizontal or vertical`);
  }
  const gap = opts.gap ?? 0;
  if (!Number.isFinite(gap)) throw new Error("gap must be a finite number");

  const unique = [...new Set(ids)];
  const missing = unique.filter((id) => !doc.nodes[id]);
  if (missing.length) throw new Error(`nodes do not exist: ${missing.join(", ")}`);

  const roots: NodeT[] = [];
  let parentId: string | null | undefined;
  for (const id of unique) {
    const n = doc.nodes[id]!;
    if (n.type === "page" || n.type === "sprite_layer" || n.type === "connector") {
      throw new Error(`"${id}" is ${n.type}; mirror_nodes cannot mirror ${n.type} nodes`);
    }
    if (!opts.copy) {
      const owner = copyOwner(doc, n);
      if (owner) throw new Error(`"${id}" is a copy inside instance "${owner.id}"; mirror with copy: true or detach it`);
    }
    if (parentId === undefined) parentId = n.parentId;
    else if (n.parentId !== parentId) {
      throw new Error(`mirror_nodes requires nodes with the same parent ("${id}" is in ${n.parentId ?? "canvas"}, expected ${parentId ?? "canvas"})`);
    }
    roots.push(n);
  }

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const n of roots) {
    const rec = n as Record<string, unknown>;
    const x = typeof rec.x === "number" ? rec.x : 0;
    const y = typeof rec.y === "number" ? rec.y : 0;
    const w = typeof rec.width === "number" ? rec.width : 0;
    const h = typeof rec.height === "number" ? rec.height : 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }

  if (opts.copy) {
    const dup = duplicateOps(doc, unique, { offset: 0 });
    for (let i = 0; i < dup.ops.length; i++) {
      const op = dup.ops[i] as { op: "create"; node: Record<string, unknown> };
      const src = roots[i] as Record<string, unknown>;
      const sx = typeof src.x === "number" ? src.x : 0;
      const sy = typeof src.y === "number" ? src.y : 0;
      const sw = typeof src.width === "number" ? src.width : 0;
      const sh = typeof src.height === "number" ? src.height : 0;
      if (opts.axis === "horizontal") {
        // Mirror across right edge maxX + gap/2 => newX = maxX + gap + (maxX - (sx + sw))
        op.node.x = round4(maxX + gap + (maxX - (sx + sw)));
        op.node.y = sy;
      } else {
        op.node.x = sx;
        op.node.y = round4(maxY + gap + (maxY - (sy + sh)));
      }
      mirrorCreateTree(op.node, opts.axis);
    }
    return { ops: dup.ops, ids: dup.copies };
  }

  const ops: Op[] = [];
  const visitInPlace = (node: NodeT, mirrorPos: { x?: number; y?: number }) => {
    const rec = node as Record<string, unknown>;
    const props = mirrorNodeFields(rec, opts.axis);
    if (mirrorPos.x !== undefined && mirrorPos.x !== rec.x) props.x = mirrorPos.x;
    if (mirrorPos.y !== undefined && mirrorPos.y !== rec.y) props.y = mirrorPos.y;
    if (Object.keys(props).length > 0) {
      if (node.type === "path" && "d" in props) props.normalize = false;
      ops.push({ op: "update", id: node.id, props });
    }
    if (isContainer(node) && node.children.length > 0) {
      const pw = typeof rec.width === "number" ? rec.width : 0;
      const ph = typeof rec.height === "number" ? rec.height : 0;
      const layout = node.type === "frame" ? node.layout : undefined;
      const flowRow = node.type === "frame" && layout?.mode === "row";
      const flowCol = node.type === "frame" && layout?.mode === "column";
      for (const cid of node.children) {
        const child = doc.nodes[cid];
        if (!child || child.type === "connector" || child.type === "page" || child.type === "sprite_layer") continue;
        const crec = child as Record<string, unknown>;
        const abs = (!flowRow && !flowCol) || crec.layoutPositioning === "absolute";
        const pos: { x?: number; y?: number } = {};
        if (abs) {
          const cx = typeof crec.x === "number" ? crec.x : 0;
          const cy = typeof crec.y === "number" ? crec.y : 0;
          const cw = typeof crec.width === "number" ? crec.width : 0;
          const ch = typeof crec.height === "number" ? crec.height : 0;
          if (opts.axis === "horizontal" && pw > 0) pos.x = round4(pw - cx - cw);
          if (opts.axis === "vertical" && ph > 0) pos.y = round4(ph - cy - ch);
        }
        visitInPlace(child, pos);
      }
      if ((opts.axis === "horizontal" && flowRow) || (opts.axis === "vertical" && flowCol)) {
        const reversed = [...node.children].reverse();
        reversed.forEach((cid, idx) => {
          ops.push({ op: "move", id: cid, parentId: node.id, index: idx });
        });
      }
    }
  };

  for (const n of roots) {
    const rec = n as Record<string, unknown>;
    const x = typeof rec.x === "number" ? rec.x : 0;
    const y = typeof rec.y === "number" ? rec.y : 0;
    const w = typeof rec.width === "number" ? rec.width : 0;
    const h = typeof rec.height === "number" ? rec.height : 0;
    const pos: { x?: number; y?: number } = {};
    if (roots.length > 1) {
      if (opts.axis === "horizontal") pos.x = round4(minX + (maxX - (x + w)));
      else pos.y = round4(minY + (maxY - (y + h)));
    }
    visitInPlace(n, pos);
  }

  return { ops, ids: unique };
}
