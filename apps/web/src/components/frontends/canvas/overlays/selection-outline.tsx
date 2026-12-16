import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { unionBox } from "../geometry";
import { useOverlayValue } from "../overlay-bus";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import { isTransformable } from "../target";
import type { NodeBox } from "../types";
import { UI_PATH_EDIT, type PathEditUi } from "../vector/ui";
import { placeBox } from "./place";
import { useDocVersion } from "./use-doc-version";
import { dashedRing, ring } from "./stroke";

const SOLID = ring(1.5, "var(--color-select-brand)");
const DASHED = dashedRing(1.5, "var(--color-select-brand)");
const EDITED_TYPES: ReadonlySet<string> = new Set(["text", "shape", "connector"]);
const CORNER = "min(4px / var(--view-zoom, 1), 50%)";
const FAR = "max(50%, 100% - 4px / var(--view-zoom, 1))";
const CUT_CORNERS = `polygon(${CORNER} 0, ${FAR} 0, ${FAR} ${CORNER}, 100% ${CORNER}, 100% ${FAR}, ${FAR} ${FAR}, ${FAR} 100%, ${CORNER} 100%, ${CORNER} ${FAR}, 0 ${FAR}, 0 ${CORNER}, ${CORNER} ${CORNER})`;

/**
 * The outline of the selection: one box per selected node and, with several, the dashed box around all of them. Boxes are
 * measured from the DOM after each commit that painted something and written to the elements directly, so a node that moves
 * or grows moves its outline in the same frame without a second render, and the camera never touches it (the layer carries it).
 */
export function SelectionOutline() {
  const rt = useCanvasRuntime();
  const selection = useCanvasState((s) => s.selection);
  const preview = useCanvasState((s) => s.preview);
  const editingPath = useOverlayValue<PathEditUi>(UI_PATH_EDIT) !== null;
  const editingContent = useCanvasState((s) => s.editingId !== null && EDITED_TYPES.has(rt.doc().nodes[s.editingId]?.type ?? ""));
  const editingPixels = useCanvasState((s) => s.pixel !== null);
  const docVersion = useDocVersion();
  const doc = rt.doc();
  const single = selection.length === 1 ? doc.nodes[selection[0]!] : undefined;
  const hasHandles = isTransformable(doc, single) && !editingPath && !editingContent && !editingPixels;
  const nodes = useRef(new Map<string, HTMLElement>());
  const group = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const boxes: NodeBox[] = [];
    for (const id of selection) {
      const box = rt.measure(id);
      placeBox(nodes.current.get(id) ?? null, box);
      if (box) boxes.push(box);
    }
    const all = unionBox(boxes);
    placeBox(group.current, all && boxes.length > 1 ? { ...all, rotation: 0 } : null);
  }, [rt, selection]);
  useLayoutEffect(place, [place, preview, docVersion]);
  // The viewport is attached after its children's first layout pass: a selection that is there from the start is measured once more.
  useEffect(place, [place]);

  if (selection.length === 0) return null;
  return (
    <div data-testid="selection" data-count={selection.length}>
      {selection.map((id) => (
        <div
          key={id}
          ref={(el) => {
            if (el) nodes.current.set(id, el);
            else nodes.current.delete(id);
          }}
          data-selection-box={id}
          className="pointer-events-none absolute hidden [animation:paprika-select-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
          style={{ ...SOLID, transformOrigin: "center", clipPath: hasHandles ? CUT_CORNERS : undefined }}
        />
      ))}
      <div
        ref={group}
        data-selection-group=""
        className="pointer-events-none absolute hidden [animation:paprika-select-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
        style={DASHED}
      />
    </div>
  );
}
