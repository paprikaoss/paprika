import { resolveDeviceBezel, type Node } from "@paprika/core";
import { memo, useCallback, useSyncExternalStore } from "react";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import { FrameRename } from "./frame-rename";

type FrameNode = Extract<Node, { type: "frame" }>;

/** Where the label goes: the top-left of the frame (or above its device bezel), or of its bounding box when it is turned. */
function anchorOf(node: FrameNode, x: number, y: number, width: unknown, height: unknown) {
  const bezelTop = node.deviceFrame ? resolveDeviceBezel(node.deviceFrame).inset.top : 0;
  if (!node.rotation || typeof width !== "number" || typeof height !== "number") return { x, y: y - bezelTop };
  const a = (node.rotation * Math.PI) / 180;
  const w = Math.abs(width * Math.cos(a)) + Math.abs(height * Math.sin(a));
  const h = Math.abs(width * Math.sin(a)) + Math.abs(height * Math.cos(a));
  return { x: x + width / 2 - w / 2, y: y + height / 2 - h / 2 - bezelTop };
}

const FrameLabel = memo(function FrameLabel({ id }: { id: string }) {
  const rt = useCanvasRuntime();
  const subscribe = useCallback((listener: () => void) => rt.index.subscribe(id, listener), [rt, id]);
  const read = useCallback(() => rt.index.snapshot(id), [rt, id]);
  const { node } = useSyncExternalStore(subscribe, read, read);
  const patch = useCanvasState((s) => s.preview[id]);
  const selected = useCanvasState((s) => s.selected.has(id));
  const editing = useCanvasState((s) => s.editingId === id);
  if (!node || node.type !== "frame") return null;
  const at = anchorOf(node, patch?.x ?? node.x, patch?.y ?? node.y, patch?.width ?? node.width, patch?.height ?? node.height);
  return (
    <div
      data-frame-label={id}
      data-selected={selected ? "" : undefined}
      className="pointer-events-auto absolute cursor-default text-xs leading-4 font-medium whitespace-nowrap text-label select-none data-[selected]:text-select-ink"
      // The layer is scaled by the camera: counter-scaling about the label's own corner keeps its size and its gap to the frame on screen.
      style={{ left: at.x, top: at.y, transformOrigin: "0 0", transform: "scale(calc(1 / var(--view-zoom))) translateY(calc(-100% - 6px))" }}
      title={editing ? undefined : rt.text("editors.renameHint")}
      onDoubleClick={(event) => {
        event.stopPropagation();
        rt.store.actions.setEditing(id);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const additive = event.shiftKey || event.metaKey || event.ctrlKey;
        const have = rt.selection();
        rt.select(additive ? (have.includes(id) ? have.filter((s) => s !== id) : [...have, id]) : [id]);
      }}
    >
      {editing ? <FrameRename id={id} name={node.name} /> : node.name || node.id}
      {node.component && !editing ? (
        // Shown only in a library (the viewport's `data-library`), so a workspace never re-renders labels for it.
        <span data-library-badge={node.libraryHidden ? "hidden" : "shared"} className="ms-2 hidden font-semibold text-fg in-data-library:inline">
          {rt.text(node.libraryHidden ? "labels.libraryHidden" : "labels.libraryShared")}
        </span>
      ) : null}
    </div>
  );
});

/** The name of each root frame above its top-left corner, as in the design (Figma-style). */
export function FrameLabels() {
  const { index } = useCanvasRuntime();
  const roots = useSyncExternalStore(index.subscribeRoots, index.roots, index.roots);
  return (
    <>
      {roots.map((id) => (
        <FrameLabel key={id} id={id} />
      ))}
    </>
  );
}
