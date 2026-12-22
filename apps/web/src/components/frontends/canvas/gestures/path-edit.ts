import { copyOwner, insertAnchor, moveAnchor, moveHandle, nearestOnPath, parsePath, pathEditProps, toggleSmooth, type PathNode, type Subpath } from "@paprika/core";
import type { CanvasRuntime, DoubleClickHandler, Gesture, PreviewPatch, Pt } from "../types";
import { SNAP_GUIDES_KEY } from "../overlays/smart-guides";
import { withPatch } from "../preview-node";
import { collectSnapCandidates, preferHalfPixel, snapThreshold, snapVectorPoint, type SnapCandidate } from "../snap";
import { pageOf } from "../vector/page";
import { isAbsolute, pathHit, screenMatrix, subpathsOf, toSvgPoint } from "../vector/path-edit";
import { readUi, UI_PATH_EDIT, writeUi } from "../vector/ui";

/** The history labels of path editing (paths under `frontends.canvas`, said by `rt.text`). */
export const PATH_LABELS = {
  movePoint: "history.movePoint",
  moveHandle: "history.moveHandle",
  toggleSmooth: "history.toggleSmooth",
  insertPoint: "history.insertPoint",
  removePoint: "history.removePoint",
  deleteVector: "history.deleteVector",
} as const;

/** A press moves a point only after the pointer went this far (screen px). */
const DRAG_PX = 3;

/** Puts a path that is selected in edit mode (not a locked one, a copy inside an instance, or one whose outline does not parse). */
export function startPathEdit(rt: CanvasRuntime, node: PathNode): boolean {
  if (node.locked || copyOwner(rt.doc(), node)) return false;
  try {
    parsePath(node.d);
  } catch {
    return false;
  }
  writeUi(rt, UI_PATH_EDIT, { id: node.id, sel: null, draft: null });
  return true;
}

/**
 * Sends an edited outline: the path shows it at once (a preview patch kept until the document has it) and one `update` goes out.
 * A path left without segments is deleted instead.
 */
export function commitPath(rt: CanvasRuntime, subs: Subpath[], label: string) {
  const state = readUi(rt, UI_PATH_EDIT);
  const doc = rt.doc();
  const node = state && doc.nodes[state.id];
  if (!state || !node || node.type !== "path") return;
  const abs = isAbsolute(doc, node);
  const props = pathEditProps(node, subs, abs);
  if (!props) {
    writeUi(rt, UI_PATH_EDIT, null);
    rt.select([]);
    void rt.apply([{ op: "delete", id: node.id }], rt.text(PATH_LABELS.deleteVector));
    return;
  }
  const patch: Record<string, unknown> = { ...props };
  if (!abs && !node.viewBox) {
    const shifted = pathEditProps({ x: 0, y: 0 }, subs, true);
    const dx = shifted?.x ?? 0;
    const dy = shifted?.y ?? 0;
    if (dx !== 0 || dy !== 0) {
      const box = rt.measure(node.id);
      const parentBox = node.parentId ? rt.measure(node.parentId) : null;
      if (box && parentBox) {
        patch.layoutPositioning = "absolute";
        patch.x = Math.round((box.x - parentBox.x + dx) * 1e4) / 1e4;
        patch.y = Math.round((box.y - parentBox.y + dy) * 1e4) / 1e4;
      }
    }
  }
  rt.preview.set({ [node.id]: patch as PreviewPatch });
  writeUi(rt, UI_PATH_EDIT, { ...state, draft: null });
  rt.preview.commit([node.id], rt.apply([{ op: "update", id: node.id, props: patch }], rt.text(label)));
}

/** A press on an anchor or a handle of the path in edit mode selects it, and dragging it moves it (Alt lets a handle go without its twin). */
export const pathEditDrag: Gesture = {
  id: "path-edit-drag",
  accepts: (rt, event) => {
    if (event.button !== 0 || rt.tool() !== "select" || !readUi(rt, UI_PATH_EDIT)) return false;
    const hit = pathHit(event.target);
    return !!hit && hit.kind !== "outline";
  },
  start: (rt, event) => {
    const state = readUi(rt, UI_PATH_EDIT);
    const hit = pathHit(event.target);
    const svg = (event.target as Element).closest<SVGSVGElement>("svg[data-path-edit]");
    const node = state && rt.doc().nodes[state.id];
    const matrix = svg && screenMatrix(svg);
    if (!state || !hit || hit.kind === "outline" || !matrix || !node || node.type !== "path") return undefined;
    const subs0: Subpath[] = state.draft ?? subsFor(rt, state.id);
    const sel = hit.ref;
    writeUi(rt, UI_PATH_EDIT, { ...state, sel });
    const anchor = subs0[sel.sub]?.anchors[sel.index];
    if (!anchor) return undefined;
    const { clientX: sx, clientY: sy } = event;
    const p0 = toSvgPoint(matrix, sx, sy);
    const origin = hit.kind === "anchor" ? { x: anchor.x, y: anchor.y } : anchor[hit.side]!;
    const nodeBox = !node.viewBox ? rt.measure(node.id) : null;
    const worldOrigin: Pt = nodeBox ? { x: nodeBox.x, y: nodeBox.y } : { x: 0, y: 0 };
    const snapAnchors: Pt[] = [];
    if (hit.kind === "anchor") {
      subs0.forEach((sub, si) => {
        sub.anchors.forEach((a, ai) => {
          if (si !== sel.sub || ai !== sel.index) snapAnchors.push({ x: a.x, y: a.y });
        });
      });
    } else {
      snapAnchors.push({ x: anchor.x, y: anchor.y });
    }
    let snapCandidates: SnapCandidate[] | null = null;
    const getCandidates = (): SnapCandidate[] => {
      if (snapCandidates) return snapCandidates;
      snapCandidates = node.viewBox
        ? []
        : collectSnapCandidates(rt.doc(), pageOf(rt), new Set([node.id]), node.parentId ?? null, rt.measure);
      return snapCandidates;
    };
    const defaultHalfPixel = preferHalfPixel(node);
    let moved = false;
    let last: Subpath[] = subs0;
    return {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_PX) return;
        moved = true;
        const p = toSvgPoint(matrix, ev.clientX, ev.clientY);
        const raw = { x: origin.x + p.x - p0.x, y: origin.y + p.y - p0.y };
        const snapEnabled = rt.snap() && !(ev.ctrlKey || ev.metaKey);
        const snapped = snapVectorPoint(
          raw,
          worldOrigin,
          snapAnchors,
          snapEnabled ? getCandidates() : [],
          snapThreshold(rt.view.get().zoom),
          { enabled: snapEnabled, halfPixel: ev.shiftKey || defaultHalfPixel },
        );
        rt.overlay.set(SNAP_GUIDES_KEY, snapped.guides.length > 0 ? { guides: snapped.guides, gaps: [] } : null);
        last = hit.kind === "anchor" ? moveAnchor(subs0, sel, snapped.point) : moveHandle(subs0, sel, hit.side, snapped.point, !ev.altKey);
        const current = readUi(rt, UI_PATH_EDIT);
        if (current) writeUi(rt, UI_PATH_EDIT, { ...current, draft: last });
      },
      up: () => {
        rt.overlay.set(SNAP_GUIDES_KEY, null);
        const current = readUi(rt, UI_PATH_EDIT);
        if (moved) commitPath(rt, last, hit.kind === "anchor" ? PATH_LABELS.movePoint : PATH_LABELS.moveHandle);
        else if (current?.draft) writeUi(rt, UI_PATH_EDIT, { ...current, draft: null });
      },
      cancel: () => {
        rt.overlay.set(SNAP_GUIDES_KEY, null);
        const current = readUi(rt, UI_PATH_EDIT);
        if (current?.draft) writeUi(rt, UI_PATH_EDIT, { ...current, draft: null });
      },
    };
  },
};

/** The outline the edit layer is showing (the document's, with the preview over it). */
export function subsFor(rt: CanvasRuntime, id: string): Subpath[] {
  const node = rt.doc().nodes[id];
  if (!node || node.type !== "path") return [];
  const patch = rt.store.state.preview[id];
  return subpathsOf((patch ? withPatch(node, patch) : node).d) ?? [];
}

/** The rest of a press in the edit layer (the outline, or the path itself) does nothing: the node stays selected and in edit mode. */
export const pathEditHold: Gesture = {
  id: "path-edit-hold",
  accepts: (rt, event) => {
    const state = readUi(rt, UI_PATH_EDIT);
    if (event.button !== 0 || rt.tool() !== "select" || !state) return false;
    if (pathHit(event.target)) return true;
    return rt.nodeAt(event.target) === state.id;
  },
  start: () => undefined,
};

/**
 * The double click of a path: inside the edit mode on a point it toggles corner and smooth, on the outline it inserts a point
 * (a double click anywhere else on the path does nothing, and nothing below it runs); outside the mode, on a path that is
 * already selected, it enters the mode. The first handler of `double-click.ts`.
 */
export const editPath: DoubleClickHandler = (rt, event) => {
  if (rt.tool() !== "select") return false;
  const current = readUi(rt, UI_PATH_EDIT);
  if (current) {
    const hit = pathHit(event.target);
    const svg = event.target instanceof Element ? event.target.closest<SVGSVGElement>("svg[data-path-edit]") : null;
    const matrix = svg && screenMatrix(svg);
    if (!hit || !matrix) return rt.nodeAt(event.target) === current.id;
    const from = subsFor(rt, current.id);
    if (hit.kind === "anchor") {
      commitPath(rt, toggleSmooth(from, hit.ref), PATH_LABELS.toggleSmooth);
      writeUi(rt, UI_PATH_EDIT, { ...(readUi(rt, UI_PATH_EDIT) ?? current), sel: hit.ref });
    } else if (hit.kind === "outline") {
      const near = nearestOnPath(from, toSvgPoint(matrix, event.clientX, event.clientY));
      if (!near) return true;
      const inserted = insertAnchor(from, near.ref, near.t);
      commitPath(rt, inserted.subs, PATH_LABELS.insertPoint);
      writeUi(rt, UI_PATH_EDIT, { ...(readUi(rt, UI_PATH_EDIT) ?? current), sel: inserted.ref });
    }
    return true;
  }
  const target = rt.nodeAt(event.target);
  const found = target ? rt.doc().nodes[target] : undefined;
  return found?.type === "path" && rt.selection().includes(found.id) && startPathEdit(rt, found);
};
