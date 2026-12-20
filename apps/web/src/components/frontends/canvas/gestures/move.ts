import { isContainer, isInstance, newId, type Document, type Node, type NodeInput, type Op } from "@paprika/core";
import { dropUi, localFor, resolveDrop, sameDropUi, type DropSpot, type DropUi } from "../drop";
import { coveredBox, unionBox } from "../geometry";
import { SNAP_GUIDES_KEY } from "../overlays/smart-guides";
import { collectSnapCandidates, snapMove, snapThreshold, type SnapCandidate } from "../snap";
import { DRAG_THRESHOLD } from "../transform";
import { isAbsolute, isDeep, isToggle, movableNodes, pickTarget } from "../target";
import type { Box, Gesture, PreviewPatch } from "../types";
import { cornerOf, isRotateHandle, watchModifiers } from "./shared";

export const UI_DUPLICATE_DRAG = "duplicateDrag";

function cloneNodeInput(doc: Document, id: string): NodeInput {
  const node = doc.nodes[id] as Node;
  const { id: _id, parentId: _parent, sourceId: _source, ...rest } = node as Record<string, unknown> & { id: string; parentId: string | null; sourceId?: string };
  const input: NodeInput = { ...(rest as Omit<NodeInput, "id">), type: node.type, id: newId() };
  if ((isContainer(node) || node.type === "sprite") && !isInstance(node)) input.children = node.children.map((child) => cloneNodeInput(doc, child));
  else delete input.children;
  if (node.type === "group") {
    delete input.width;
    delete input.height;
  }
  if (node.type === "connector") for (const key of ["x", "y", "width", "height", "d"]) delete (input as Record<string, unknown>)[key];
  return input;
}

const siblingsOf = (doc: Document, parentId: string | null): readonly string[] => {
  const parent = parentId ? doc.nodes[parentId] : undefined;
  return isContainer(parent) ? parent.children : doc.rootIds;
};

/**
 * A press on a node: it selects it (the group or the instance it belongs to; Ctrl takes the node itself) and, once the pointer
 * travels 3 px, moves the selection with a preview. Over a frame or a group it reparents; over an auto-layout flow it reorders,
 * with the container lit and a bar where the node goes. Smart snap aligns edges, centers and equal spacing against siblings
 * and page elements (hold Ctrl/Cmd to bypass). One set of ops goes out on release (`update` of `x`, `y`; or `move`).
 * A press with Shift or Cmd toggles the node in the selection instead (`select-click`).
 */
export const move: Gesture = {
  id: "move",
  accepts: (rt, event) => event.button === 0 && rt.tool() === "select" && !isToggle(event) && rt.nodeAt(event.target) !== null && cornerOf(event.target) === null && !isRotateHandle(event.target),
  start: (rt, event) => {
    const doc = rt.doc();
    const selected = rt.selection();
    const hit = rt.nodeAt(event.target)!;
    const id = isDeep(event) ? hit : pickTarget(doc, hit, selected);
    const group = selected.includes(id) ? selected : [id];
    if (!selected.includes(id)) rt.select([id]);
    const shown = rt.store.state.preview;
    const movable = movableNodes(doc, group).map((n) => ({ id: n.id, parentId: n.parentId, x: shown[n.id]?.x ?? n.x, y: shown[n.id]?.y ?? n.y, node: n }));
    if (movable.length === 0) return undefined;
    const dragged = new Set(movable.map((n) => n.id));
    const absOnly = movable.every(({ node }) => isAbsolute(doc, node));
    const ignoreFlow = movable.every(({ node }) => "layoutPositioning" in node && node.layoutPositioning === "absolute");
    const origin = rt.toWorld(event.clientX, event.clientY);
    const zoom = rt.view.get().zoom;
    const sharedParent = movable.every((n) => n.parentId === movable[0]!.parentId) ? (movable[0]!.parentId ?? null) : null;
    let moved = false;
    let shownDrop: DropUi | null = null;
    let last: Record<string, { x: number; y: number }> = {};
    let sizes: Map<string, { width: number; height: number }> | null = null;
    let snapCandidates: SnapCandidate[] | null = null;
    let startUnion: Box | null = null;
    let lastClient = { x: event.clientX, y: event.clientY };
    let bypass = event.ctrlKey || event.metaKey;
    let altDuplicate = event.altKey;
    let shownDuplicate = false;

    const syncDuplicateHint = (next: boolean) => {
      if (shownDuplicate === next) return;
      shownDuplicate = next;
      rt.overlay.set(UI_DUPLICATE_DRAG, next ? true : null);
    };

    const spotAt = (cx: number, cy: number): DropSpot => {
      const spot = resolveDrop(rt, cx, cy, dragged);
      return ignoreFlow ? { ...spot, flow: false } : spot;
    };
    const show = (patches: Record<string, { x: number; y: number }>) => {
      const out: Record<string, PreviewPatch> = {};
      for (const [key, value] of Object.entries(patches)) out[key] = { ...value, inert: true };
      rt.preview.set(out);
    };
    const initSnap = () => {
      if (snapCandidates !== null) return;
      snapCandidates = collectSnapCandidates(doc, rt.pageId(), dragged, sharedParent, rt.measure);
      const boxes: Box[] = [];
      for (const n of movable) {
        const m = rt.measure(n.id);
        if (m) boxes.push(coveredBox(m));
      }
      startUnion = unionBox(boxes);
    };
    const updatePosition = () => {
      const p = rt.toWorld(lastClient.x, lastClient.y);
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      const spot = spotAt(lastClient.x, lastClient.y);
      const ui = dropUi(rt, spot, dragged);
      // The same container and bar as a moment ago is not a change: a store update tells every node of the page.
      if (!sameDropUi(shownDrop, ui)) rt.overlay.set("drop", (shownDrop = ui));
      if (!absOnly) {
        rt.overlay.set(SNAP_GUIDES_KEY, null);
        return;
      }
      const reparenting = Boolean(spot.highlightId && !spot.flow && movable.some((n) => n.parentId !== spot.highlightId));
      if (reparenting) {
        rt.overlay.set(SNAP_GUIDES_KEY, null);
        // Into another container, with no flow: the node is centred on the pointer, in that container's space.
        const local = localFor(rt, spot.parentId, lastClient.x, lastClient.y);
        sizes ??= new Map(
          movable.map(({ id: nid, node }) => {
            const box = rt.measure(nid);
            const own = node as { width?: unknown; height?: unknown };
            return [nid, { width: box?.width ?? (typeof own.width === "number" ? own.width : 40), height: box?.height ?? (typeof own.height === "number" ? own.height : 40) }];
          }),
        );
        last = Object.fromEntries(movable.map((n, i) => [n.id, { x: Math.round(local.x - sizes!.get(n.id)!.width / 2 + i * 8), y: Math.round(local.y - sizes!.get(n.id)!.height / 2 + i * 8) }]));
      } else {
        let sdx = 0;
        let sdy = 0;
        if (rt.snap() && !bypass) {
          initSnap();
          if (startUnion && snapCandidates && snapCandidates.length > 0) {
            const proposed: Box = { x: startUnion.x + dx, y: startUnion.y + dy, width: startUnion.width, height: startUnion.height };
            const snapped = snapMove(proposed, snapCandidates, snapThreshold(rt.view.get().zoom));
            sdx = snapped.dx;
            sdy = snapped.dy;
            rt.overlay.set(SNAP_GUIDES_KEY, snapped.guides.length > 0 || snapped.gaps.length > 0 ? { guides: snapped.guides, gaps: snapped.gaps } : null);
          } else {
            rt.overlay.set(SNAP_GUIDES_KEY, null);
          }
        } else {
          rt.overlay.set(SNAP_GUIDES_KEY, null);
        }
        last = Object.fromEntries(movable.map((n) => [n.id, { x: Math.round(n.x + dx + sdx), y: Math.round(n.y + dy + sdy) }]));
      }
      show(last);
    };
    const unwatch = watchModifiers((keys) => {
      const nextBypass = keys.ctrl || keys.meta;
      const nextAlt = keys.alt;
      if (nextAlt !== altDuplicate) {
        altDuplicate = nextAlt;
        if (moved) syncDuplicateHint(altDuplicate);
      }
      if (nextBypass === bypass) return;
      bypass = nextBypass;
      if (moved) updatePosition();
    });
    const finish = () => {
      unwatch();
      syncDuplicateHint(false);
      rt.overlay.set("drop", null);
      rt.overlay.set(SNAP_GUIDES_KEY, null);
    };
    return {
      move: (ev) => {
        const p = rt.toWorld(ev.clientX, ev.clientY);
        const dx = p.x - origin.x;
        const dy = p.y - origin.y;
        if (!moved && Math.hypot(dx, dy) * zoom < DRAG_THRESHOLD) return;
        moved = true;
        lastClient = { x: ev.clientX, y: ev.clientY };
        bypass = ev.ctrlKey || ev.metaKey;
        altDuplicate = ev.altKey;
        syncDuplicateHint(altDuplicate);
        updatePosition();
      },
      up: (ev) => {
        const duplicate = altDuplicate || ev.altKey;
        finish();
        if (!moved) return;
        const spot = spotAt(ev.clientX, ev.clientY);
        const dest = spot.highlightId;
        const ids = movable.map((n) => n.id);
        if (duplicate) {
          const ops: Op[] = [];
          const created: string[] = [];
          if (dest && spot.flow) {
            let index = spot.index ?? 0;
            for (const n of movable) {
              const input = cloneNodeInput(doc, n.id);
              ops.push({ op: "create", node: input, parentId: dest, index: index++ });
              created.push(input.id as string);
            }
          } else if (dest && movable.some((n) => n.parentId !== dest)) {
            for (const n of movable) {
              const input = cloneNodeInput(doc, n.id);
              const props = last[n.id];
              if (props) {
                input.x = props.x;
                input.y = props.y;
              } else {
                const local = localFor(rt, dest, ev.clientX, ev.clientY);
                input.x = Math.round(local.x);
                input.y = Math.round(local.y);
              }
              ops.push({ op: "create", node: input, parentId: dest });
              created.push(input.id as string);
            }
          } else if (Object.keys(last).length > 0 && absOnly) {
            for (const n of movable) {
              const props = last[n.id];
              if (!props) continue;
              const input = cloneNodeInput(doc, n.id);
              input.x = props.x;
              input.y = props.y;
              const sib = siblingsOf(doc, n.parentId);
              const idx = sib.indexOf(n.id);
              ops.push({ op: "create", node: input, parentId: n.parentId, ...(idx >= 0 ? { index: idx + 1 } : {}) });
              created.push(input.id as string);
            }
          }
          rt.preview.clear(ids);
          if (ops.length > 0) {
            void rt.apply(ops, rt.text("history.duplicate")).then((ok) => {
              if (ok && created.length > 0) rt.select(created);
            });
          }
          return;
        }
        const ops: Op[] = [];
        if (dest && spot.flow) {
          let index = spot.index ?? 0;
          for (const n of movable) ops.push({ op: "move", id: n.id, parentId: dest, index: index++ });
          rt.preview.clear(ids);
          void rt.apply(ops, rt.text(movable.every((n) => n.parentId === dest) ? "history.reorder" : "history.reparent"));
          return;
        }
        if (dest && movable.some((n) => n.parentId !== dest)) {
          for (const n of movable) {
            ops.push({ op: "move", id: n.id, parentId: dest });
            const props = last[n.id];
            if (props) ops.push({ op: "update", id: n.id, props: { x: props.x, y: props.y } });
            else {
              const local = localFor(rt, dest, ev.clientX, ev.clientY);
              ops.push({ op: "update", id: n.id, props: { x: Math.round(local.x), y: Math.round(local.y) } });
            }
          }
          // With a preview on screen (the nodes were free to move) several nodes read "move N nodes"; with none (flow children dropped into a box with no flow) it is a reparent whatever the count.
          if (Object.keys(last).length) rt.preview.commit(ids, rt.apply(ops, rt.text(movable.length > 1 ? "history.moveMany" : "history.reparent", { count: movable.length })));
          else void rt.apply(ops, rt.text("history.reparent"));
          return;
        }
        if (Object.keys(last).length === 0 || !absOnly) {
          rt.preview.clear(ids);
          return;
        }
        const updates: Op[] = Object.entries(last).map(([nid, props]) => ({ op: "update", id: nid, props }));
        rt.preview.commit(Object.keys(last), rt.apply(updates, rt.text(movable.length > 1 ? "history.moveMany" : "history.move", { count: movable.length })));
      },
      cancel: () => {
        finish();
        rt.preview.clear(movable.map((n) => n.id));
      },
    };
  },
};

