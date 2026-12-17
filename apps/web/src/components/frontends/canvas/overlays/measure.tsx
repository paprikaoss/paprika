import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MeasureLabel } from "@/components/ui/measure-label";
import { coveredBox, unionBox } from "../geometry";
import { measure, measureLabel, measureTarget } from "../measure";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import type { Box } from "../types";
import { typing } from "../vector/page";
import { placeScreenBox } from "./place";
import { screenRing } from "./stroke";
import { useDocVersion } from "./use-doc-version";

/** Overlay-bus key: `true` while the measure is shown. */
export const UI_MEASURING = "measuring";
const LINES = 4;
const GUIDES = 2;
const TARGET = screenRing(1, "var(--color-select-brand)");
const unit = "calc(1px / var(--view-zoom, 1))";
const DASH = `repeating-linear-gradient(var(--dash-angle), var(--color-red) 0 calc(3px / var(--view-zoom, 1)), transparent calc(3px / var(--view-zoom, 1)) calc(6px / var(--view-zoom, 1)))`;

type Keys = { alt: boolean; ctrl: boolean };
const NO_KEYS: Keys = { alt: false, ctrl: false };

/** Alt and Ctrl held (outside a text field) and no button down: the keys come from the keyboard and every pointer event. */
function useMeasureKeys(): Keys {
  const rt = useCanvasRuntime();
  const [keys, setKeys] = useState<Keys>(NO_KEYS);
  useEffect(() => {
    let pressed = false;
    let current = NO_KEYS;
    // Most pointer events change nothing: only a real change reaches React, so a drag or a click costs no render here.
    const write = (alt: boolean, ctrl: boolean) => {
      const next = alt ? { alt, ctrl } : NO_KEYS;
      if (next.alt === current.alt && next.ctrl === current.ctrl) return;
      current = next;
      setKeys(next);
    };
    const fromKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return write(false, false);
      if (e.key === "Alt" && e.type === "keyup" && rt.selection().length > 0) e.preventDefault();
      write(e.altKey && !pressed, e.ctrlKey);
    };
    const fromPointer = (e: PointerEvent) => {
      pressed = e.buttons !== 0;
      write(e.altKey && !pressed && !typing(document.activeElement), e.ctrlKey);
    };
    const clear = () => {
      pressed = false;
      write(false, false);
    };
    window.addEventListener("keydown", fromKey);
    window.addEventListener("keyup", fromKey);
    window.addEventListener("pointermove", fromPointer);
    window.addEventListener("pointerdown", fromPointer);
    window.addEventListener("pointerup", fromPointer);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", fromKey);
      window.removeEventListener("keyup", fromKey);
      window.removeEventListener("pointermove", fromPointer);
      window.removeEventListener("pointerdown", fromPointer);
      window.removeEventListener("pointerup", fromPointer);
      window.removeEventListener("blur", clear);
    };
  }, [rt]);
  return keys;
}

const show = (el: HTMLElement | null | undefined, on: boolean) => {
  if (el) el.style.display = on ? "block" : "none";
};

/**
 * Alt held with a selection: the distances from the selection to the node under the pointer, as red lines with their value in
 * document px (the measuring of other design editors). The target gets the hover ring. Everything is measured from the DOM boxes
 * both renderers share and written to a fixed set of elements, so a new target costs no render of the page.
 */
export function MeasureOverlay() {
  const rt = useCanvasRuntime();
  const keys = useMeasureKeys();
  const selection = useCanvasState((s) => s.selection);
  const editing = useCanvasState((s) => s.editingId !== null);
  const target = useCanvasState((s) => (keys.alt && !editing && s.tool === "select" ? measureTarget(rt.doc(), s.hoveredId, s.selection, keys.ctrl) : null));
  const preview = useCanvasState((s) => s.preview);
  const docVersion = useDocVersion();
  const root = useRef<HTMLDivElement>(null);
  const targetBox = useRef<HTMLDivElement>(null);
  const lines = useRef<(HTMLDivElement | null)[]>([]);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const values = useRef<(HTMLSpanElement | null)[]>([]);
  const guides = useRef<(HTMLDivElement | null)[]>([]);

  const place = useCallback(() => {
    const boxes = target === null ? [] : selection.map((id) => rt.measure(id)).filter((b) => b !== null);
    const a = unionBox(boxes.map(coveredBox));
    const measured = target === null ? null : rt.measure(target);
    const b: Box | null = measured ? coveredBox(measured) : null;
    show(root.current, !!a && !!b);
    if (!a || !b || !root.current) return;
    placeScreenBox(targetBox.current, { ...b, rotation: 0 });
    const m = measure(a, b);
    root.current.dataset.count = String(m.lines.length);
    for (let i = 0; i < LINES; i++) {
      const line = m.lines[i];
      const el = lines.current[i];
      const label = labels.current[i];
      show(el, !!line);
      show(label, !!line);
      if (!line || !el || !label) continue;
      const horizontal = line.axis === "x";
      el.style.left = horizontal ? `${line.x1}px` : `calc(${line.x1}px - ${unit} / 2)`;
      el.style.top = horizontal ? `calc(${line.y1}px - ${unit} / 2)` : `${line.y1}px`;
      el.style.width = horizontal ? `${line.value}px` : unit;
      el.style.height = horizontal ? unit : `${line.value}px`;
      label.style.left = `${(line.x1 + line.x2) / 2}px`;
      label.style.top = `${(line.y1 + line.y2) / 2}px`;
      label.dataset.axis = line.axis;
      const text = values.current[i];
      if (text) text.textContent = measureLabel(line.value);
    }
    for (let i = 0; i < GUIDES; i++) {
      const g = m.guides[i];
      const el = guides.current[i];
      const length = g ? Math.abs(g.x2 - g.x1) + Math.abs(g.y2 - g.y1) : 0;
      show(el, !!g && length > 0);
      if (!g || !el || length === 0) continue;
      const horizontal = g.y1 === g.y2;
      el.style.left = horizontal ? `${Math.min(g.x1, g.x2)}px` : `calc(${g.x1}px - ${unit} / 2)`;
      el.style.top = horizontal ? `calc(${g.y1}px - ${unit} / 2)` : `${Math.min(g.y1, g.y2)}px`;
      el.style.width = horizontal ? `${length}px` : unit;
      el.style.height = horizontal ? unit : `${length}px`;
      el.style.setProperty("--dash-angle", horizontal ? "90deg" : "180deg");
    }
  }, [rt, selection, target]);
  useLayoutEffect(place, [place, preview, docVersion]);
  const active = target !== null && selection.length > 0;
  useLayoutEffect(() => {
    rt.overlay.set(UI_MEASURING, active || null);
    return () => rt.overlay.set(UI_MEASURING, null);
  }, [rt, active]);

  if (!active) return null;
  return (
    <div ref={root} data-testid="measure" data-target={target} className="pointer-events-none hidden" aria-hidden="true">
      <div ref={targetBox} data-measure-target="" className="absolute" style={TARGET} />
      {Array.from({ length: GUIDES }, (_, i) => (
        <div key={`g${i}`} ref={(el) => void (guides.current[i] = el)} data-measure-guide="" className="absolute hidden" style={{ backgroundImage: DASH }} />
      ))}
      {Array.from({ length: LINES }, (_, i) => (
        <div key={`l${i}`} ref={(el) => void (lines.current[i] = el)} data-measure-line="" className="absolute hidden bg-red" />
      ))}
      {Array.from({ length: LINES }, (_, i) => (
        <div
          key={`v${i}`}
          ref={(el) => void (labels.current[i] = el)}
          data-measure-value=""
          className="absolute hidden size-0 origin-top-left"
          style={{ transform: "scale(calc(1 / var(--view-zoom, 1)))" }}
        >
          <MeasureLabel className="absolute -translate-x-1/2 -translate-y-1/2">
            <span ref={(el) => void (values.current[i] = el)} />
          </MeasureLabel>
        </div>
      ))}
    </div>
  );
}
