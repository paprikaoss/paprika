import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { SelectionHandles, type SelectionCorner, type SelectionHandleKey } from "@/components/ui/selection-handles";
import { SelectionSize } from "@/components/ui/selection-size";
import { boxCorners, type Lock } from "../transform";
import { unionBox } from "../geometry";
import { useOverlayValue } from "../overlay-bus";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import { isTransformable } from "../target";
import type { Box, NodeBox } from "../types";
import { UI_PATH_EDIT, type PathEditUi } from "../vector/ui";
import { UI_DUPLICATE_DRAG } from "../gestures/move";
import { UI_MEASURING } from "./measure";
import { cornerCursor, useHandleHint } from "./handle-hint";
import { useDocVersion } from "./use-doc-version";
import { useFontsLoaded } from "./visible-box";

/** The kinds with an editor drawn over the node (a frame's name is edited on its label, which hides nothing). */
const EDITED_TYPES: ReadonlySet<string> = new Set(["text", "shape", "connector"]);

/** The bounding box of a node that may be turned (its four corners). */
function boundsOf(box: NodeBox): Box {
  if (!box.rotation) return box;
  const corners = boxCorners(box.x, box.y, box.width, box.height, box.rotation);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * The handles of the selection (design: four corner squares on the outline and the size under it): one node that is a plain
 * box gets the corners (the outline itself is `selection-outline`'s) (they resize), the turning knob and the size; several, a group or a locked node get the size only.
 * The elements keep their size on screen whatever the zoom (the layer is scaled, so they counter-scale about their own centre),
 * and everything is measured after the commit that moved the node and written to the elements, never to React state.
 */
export function SelectionHandlesOverlay() {
  const rt = useCanvasRuntime();
  const selection = useCanvasState((s) => s.selection);
  const preview = useCanvasState((s) => s.preview);
  const lock = useOverlayValue<Lock>("lock");
  const duplicateDrag = useOverlayValue<boolean>(UI_DUPLICATE_DRAG) === true;
  // Alt measuring puts its values where the size sits: the size steps aside meanwhile.
  const measuring = useOverlayValue<boolean>(UI_MEASURING) === true && !duplicateDrag;
  // The points of a path, and the editor of a text, a shape or an arrow, are drawn over the node: its resize corners and turning knob would sit on them. The size stays.
  const editingPath = useOverlayValue<PathEditUi>(UI_PATH_EDIT) !== null;
  const editingContent = useCanvasState((s) => s.editingId !== null && EDITED_TYPES.has(rt.doc().nodes[s.editingId]?.type ?? ""));
  const editingPixels = useCanvasState((s) => s.pixel !== null);
  const docVersion = useDocVersion();
  const doc = rt.doc();
  const single = selection.length === 1 ? doc.nodes[selection[0]!] : undefined;
  const handles = isTransformable(doc, single) && !editingPath && !editingContent && !editingPixels;
  const turn = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const { hint: hovered, bind } = useHandleHint();
  const hot = handles ? (hovered as SelectionHandleKey | null) : null;
  const hintBox = useRef<HTMLDivElement>(null);
  const hintLabel = useRef<HTMLSpanElement>(null);
  const place = useCallback(() => {
    const boxes = selection.map((id) => rt.measure(id)).filter((b): b is NodeBox => b !== null);
    const all = unionBox(boxes.map(boundsOf));
    const show = (el: HTMLElement | null, on: boolean) => {
      if (el) el.style.display = on ? "block" : "none";
    };
    show(badge.current, !!all && !measuring);
    if (all && badge.current) {
      badge.current.style.left = `${all.x + all.width / 2}px`;
      badge.current.style.top = `${all.y + all.height}px`;
      // One box: its own size (turned or not). Several: the box around them all.
      const size = boxes.length === 1 ? boxes[0]! : all;
      if (text.current) text.current.textContent = `${Math.round(size.width)} × ${Math.round(size.height)}`;
    }
    const one = boxes.length === 1 ? boxes[0]! : null;
    show(turn.current, handles && !!one);
    if (one && turn.current && frame.current) {
      turn.current.style.left = `${one.x + one.width / 2}px`;
      turn.current.style.top = `${one.y + one.height / 2}px`;
      turn.current.style.transform = `rotate(${one.rotation}deg) scale(calc(1 / var(--view-zoom)))`;
      frame.current.style.width = `calc(${one.width}px * var(--view-zoom))`;
      frame.current.style.height = `calc(${one.height}px * var(--view-zoom))`;
      frame.current.style.left = `calc(${one.width}px * var(--view-zoom) / -2)`;
      frame.current.style.top = `calc(${one.height}px * var(--view-zoom) / -2)`;
      for (const el of frame.current.querySelectorAll<HTMLElement>("[data-handle]")) el.style.cursor = cornerCursor(el.dataset.handle as SelectionCorner, one.rotation);
    }
    show(hintBox.current, !!hot && !!one);
    if (hot && one && hintBox.current && hintLabel.current) {
      const rad = (one.rotation * Math.PI) / 180;
      const turnBy = (x: number, y: number) => ({ x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) });
      const cx = one.x + one.width / 2;
      const cy = one.y + one.height / 2;
      let anchor: { x: number; y: number };
      let offset: string;
      if (hot === "rotate") {
        anchor = turnBy(0, -one.height / 2);
        const knob = turnBy(0, -22);
        offset = `translate(${knob.x + 14}px, ${knob.y}px) translateY(-50%)`;
        hintLabel.current.textContent = rt.text("select.hint.rotate", { value: Math.round(((one.rotation % 360) + 360) % 360) });
      } else {
        const sx = hot.endsWith("e") ? 1 : -1;
        const sy = hot.startsWith("s") ? 1 : -1;
        anchor = turnBy((sx * one.width) / 2, (sy * one.height) / 2);
        const out = turnBy(sx * 12, sy * 12);
        offset = `translate(${out.x}px, ${out.y}px) translate(${out.x < 0 ? -100 : 0}%, ${out.y < 0 ? -100 : 0}%)`;
        hintLabel.current.textContent = rt.text("select.hint.size", { width: Math.round(one.width), height: Math.round(one.height) });
      }
      hintBox.current.style.left = `${cx + anchor.x}px`;
      hintBox.current.style.top = `${cy + anchor.y}px`;
      hintLabel.current.style.transform = offset;
    }
  }, [rt, selection, handles, measuring, hot]);
  useLayoutEffect(place, [place, preview, docVersion]);
  // The viewport is attached after its children's first layout pass: a selection that is there from the start is measured once more.
  useEffect(place, [place]);
  useFontsLoaded(place, selection.length > 0);
  if (selection.length === 0) return null;
  return (
    <div data-selection-handles="">
      {handles ? (
        <div ref={turn} className="pointer-events-none absolute hidden size-0 origin-top-left">
          <SelectionHandles ref={frame as never} className="[&>span:first-child]:hidden" rotate={{ label: rt.text("select.rotateHint") }} hot={hot} bindHandle={bind} />
        </div>
      ) : null}
      {handles ? (
        <div ref={hintBox} className="pointer-events-none absolute hidden size-0 origin-top-left" style={{ transform: "scale(calc(1 / var(--view-zoom)))" }}>
          <SelectionSize
            ref={hintLabel as never}
            data-testid="handle-hint"
            aria-hidden="true"
            className="absolute top-0 left-0 [animation:paprika-hint-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
          />
        </div>
      ) : null}
      <div ref={badge} className="pointer-events-none absolute hidden size-0 origin-top-left" style={{ transform: "scale(calc(1 / var(--view-zoom)))" }}>
        <div className="absolute top-2.5 left-0 flex -translate-x-1/2 flex-col items-center gap-1">
          <SelectionSize aria-label={rt.text("select.size")}>
            <span ref={text} />
          </SelectionSize>
          {lock ? (
            <SelectionSize
              ref={hint as never}
              data-testid="resize-lock-hint"
              data-lock={lock}
              className="[animation:paprika-hint-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
            >
              {rt.text(lock === "square" ? "select.ratioLockAlt" : rt.ratioLocked() ? "select.ratioLockPersistent" : "select.ratioLock")}
            </SelectionSize>
          ) : null}
          {duplicateDrag ? (
            <SelectionSize
              data-testid="duplicate-drag-hint"
              className="[animation:paprika-hint-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
            >
              {rt.text("select.duplicateDrag")}
            </SelectionSize>
          ) : null}
        </div>
      </div>
    </div>
  );
}
