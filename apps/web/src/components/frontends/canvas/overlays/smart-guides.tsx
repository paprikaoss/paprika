import { useEffect, useRef } from "react";
import { MeasureLabel } from "@/components/ui/measure-label";
import { measureLabel } from "../measure";
import { useCanvasRuntime } from "../runtime";
import type { SnapOverlayData } from "../snap";

/** Overlay-bus key for live alignment and equal-spacing snap guides during drag/resize. */
export const SNAP_GUIDES_KEY = "snap-guides";

const MAX_ALIGN = 8;
const MAX_ANCHORS = 16;
const MAX_GAPS = 6;
const unit = "calc(1px / var(--view-zoom, 1))";
const tick = "calc(9px / var(--view-zoom, 1))";

const show = (el: HTMLElement | null | undefined, on: boolean) => {
  if (el) el.style.display = on ? "block" : "none";
};

/**
 * Live alignment lines, reference anchor crosses, and equal-spacing distance pills during drag and resize.
 * Subscribes straight to the overlay bus via `useEffect` and writes to a fixed pool of DOM refs, producing
 * zero React commits per `pointermove`.
 */
export function SmartGuidesOverlay() {
  const rt = useCanvasRuntime();
  const root = useRef<HTMLDivElement>(null);
  const alignLines = useRef<(HTMLDivElement | null)[]>([]);
  const anchors = useRef<(HTMLDivElement | null)[]>([]);
  const gapBands = useRef<(HTMLDivElement | null)[]>([]);
  const gapLines = useRef<(HTMLDivElement | null)[]>([]);
  const gapTickA = useRef<(HTMLDivElement | null)[]>([]);
  const gapTickB = useRef<(HTMLDivElement | null)[]>([]);
  const gapLabels = useRef<(HTMLDivElement | null)[]>([]);
  const gapValues = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    const paint = () => {
      const data = rt.overlay.get<SnapOverlayData>(SNAP_GUIDES_KEY);
      const guides = data?.guides ?? [];
      const gaps = data?.gaps ?? [];
      const active = guides.length > 0 || gaps.length > 0;
      const elRoot = root.current;
      show(elRoot, active);
      if (!elRoot || !active) return;

      elRoot.dataset.guides = String(guides.length);
      elRoot.dataset.gaps = String(gaps.length);

      let anchorIdx = 0;
      for (let i = 0; i < MAX_ALIGN; i++) {
        const g = guides[i];
        const el = alignLines.current[i];
        const len = g ? Math.max(0, g.end - g.start) : 0;
        show(el, !!g && len > 0);
        if (!g || !el || len <= 0) continue;
        const vertical = g.axis === "x";
        el.dataset.axis = g.axis;
        el.style.left = vertical ? `calc(${g.value}px - ${unit} / 2)` : `${g.start}px`;
        el.style.top = vertical ? `${g.start}px` : `calc(${g.value}px - ${unit} / 2)`;
        el.style.width = vertical ? unit : `${len}px`;
        el.style.height = vertical ? `${len}px` : unit;

        for (const pt of g.anchors) {
          if (anchorIdx >= MAX_ANCHORS) break;
          const aEl = anchors.current[anchorIdx++];
          if (!aEl) continue;
          show(aEl, true);
          aEl.style.left = `${pt.x}px`;
          aEl.style.top = `${pt.y}px`;
        }
      }
      for (let i = anchorIdx; i < MAX_ANCHORS; i++) show(anchors.current[i], false);

      for (let i = 0; i < MAX_GAPS; i++) {
        const gap = gaps[i];
        const band = gapBands.current[i];
        const line = gapLines.current[i];
        const tA = gapTickA.current[i];
        const tB = gapTickB.current[i];
        const label = gapLabels.current[i];
        const text = gapValues.current[i];
        const len = gap ? Math.max(0, gap.to - gap.from) : 0;
        const ok = !!gap && len > 0;
        show(band, ok);
        show(line, ok);
        show(tA, ok);
        show(tB, ok);
        show(label, ok);
        if (!ok || !gap || !band || !line || !tA || !tB || !label) continue;

        const horizontal = gap.axis === "x";
        const bandSize = Math.max(0, gap.bandEnd - gap.bandStart);
        const midCross = (gap.bandStart + gap.bandEnd) / 2;
        const midAxis = (gap.from + gap.to) / 2;

        band.style.left = horizontal ? `${gap.from}px` : `${gap.bandStart}px`;
        band.style.top = horizontal ? `${gap.bandStart}px` : `${gap.from}px`;
        band.style.width = horizontal ? `${len}px` : `${bandSize}px`;
        band.style.height = horizontal ? `${bandSize}px` : `${len}px`;

        line.dataset.axis = gap.axis;
        line.style.left = horizontal ? `${gap.from}px` : `calc(${midCross}px - ${unit} / 2)`;
        line.style.top = horizontal ? `calc(${midCross}px - ${unit} / 2)` : `${gap.from}px`;
        line.style.width = horizontal ? `${len}px` : unit;
        line.style.height = horizontal ? unit : `${len}px`;

        tA.style.left = horizontal ? `calc(${gap.from}px - ${unit} / 2)` : `calc(${midCross}px - ${tick} / 2)`;
        tA.style.top = horizontal ? `calc(${midCross}px - ${tick} / 2)` : `calc(${gap.from}px - ${unit} / 2)`;
        tA.style.width = horizontal ? unit : tick;
        tA.style.height = horizontal ? tick : unit;

        tB.style.left = horizontal ? `calc(${gap.to}px - ${unit} / 2)` : `calc(${midCross}px - ${tick} / 2)`;
        tB.style.top = horizontal ? `calc(${midCross}px - ${tick} / 2)` : `calc(${gap.to}px - ${unit} / 2)`;
        tB.style.width = horizontal ? unit : tick;
        tB.style.height = horizontal ? tick : unit;

        label.dataset.axis = gap.axis;
        label.style.left = horizontal ? `${midAxis}px` : `${midCross}px`;
        label.style.top = horizontal ? `${midCross}px` : `${midAxis}px`;
        if (text) text.textContent = measureLabel(gap.distance);
      }
    };

    paint();
    return rt.overlay.subscribe(SNAP_GUIDES_KEY, paint);
  }, [rt]);

  return (
    <div ref={root} data-testid="smart-guides" className="pointer-events-none hidden" aria-hidden="true">
      {Array.from({ length: MAX_GAPS }, (_, i) => (
        <div key={`gb${i}`} ref={(el) => void (gapBands.current[i] = el)} data-snap-gap-band="" className="absolute hidden bg-red/10" />
      ))}
      {Array.from({ length: MAX_ALIGN }, (_, i) => (
        <div key={`a${i}`} ref={(el) => void (alignLines.current[i] = el)} data-snap-guide="" className="absolute hidden bg-red" />
      ))}
      {Array.from({ length: MAX_ANCHORS }, (_, i) => (
        <div
          key={`x${i}`}
          ref={(el) => void (anchors.current[i] = el)}
          data-snap-anchor=""
          className="absolute hidden size-0 origin-top-left"
          style={{ transform: "scale(calc(1 / var(--view-zoom, 1)))" }}
        >
          <svg
            viewBox="0 0 10 10"
            className="absolute -translate-x-1/2 -translate-y-1/2 size-[7px] overflow-visible text-red"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5" />
          </svg>
        </div>
      ))}
      {Array.from({ length: MAX_GAPS }, (_, i) => (
        <div key={`gl${i}`} ref={(el) => void (gapLines.current[i] = el)} data-snap-gap="" className="absolute hidden bg-red" />
      ))}
      {Array.from({ length: MAX_GAPS }, (_, i) => (
        <div key={`gta${i}`} ref={(el) => void (gapTickA.current[i] = el)} className="absolute hidden bg-red" />
      ))}
      {Array.from({ length: MAX_GAPS }, (_, i) => (
        <div key={`gtb${i}`} ref={(el) => void (gapTickB.current[i] = el)} className="absolute hidden bg-red" />
      ))}
      {Array.from({ length: MAX_GAPS }, (_, i) => (
        <div
          key={`gv${i}`}
          ref={(el) => void (gapLabels.current[i] = el)}
          data-snap-gap-value=""
          className="absolute hidden size-0 origin-top-left"
          style={{ transform: "scale(calc(1 / var(--view-zoom, 1)))" }}
        >
          <MeasureLabel className="absolute -translate-x-1/2 -translate-y-1/2">
            <span ref={(el) => void (gapValues.current[i] = el)} />
          </MeasureLabel>
        </div>
      ))}
    </div>
  );
}
