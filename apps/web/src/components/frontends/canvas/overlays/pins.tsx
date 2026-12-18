import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Pin } from "@/components/ui/pin";
import { PinBadge } from "@/components/ui/pin-bubble";
import type { AgentColor } from "@/components/ui/agent-tone";
import { useCollab, type CanvasCollab, type CanvasPin } from "../collab";
import { PIN_DRAG_KEY } from "../gestures/pin-place";
import { useOverlayValue } from "../overlay-bus";
import { useCanvasState } from "../region";
import { useCanvasRuntime, type CanvasRuntime } from "../runtime";
import type { Box } from "../types";
import { placeScreenBox, screenBoxStyle } from "./place";
import { screenDashedRing, screenRing } from "./stroke";
import { useDocVersion } from "./use-doc-version";
import { useFontsLoaded, visibleBox } from "./visible-box";

const toneVar: Record<AgentColor, string> = { "agent-1": "var(--color-agent-1)", "agent-2": "var(--color-agent-2)", "agent-3": "var(--color-agent-3)", "agent-4": "var(--color-agent-4)" };
const ACTION = "var(--color-action)";

/** The outline of a pin's mark: solid for an element, dashed for an area. */
const markEdge = (area: boolean, color: string) => (area ? screenDashedRing(2, color) : screenRing(2, color));

/** A pin shows on the page it was made on; one with no page shows on every page. */
export const pinOnPage = (pin: Pick<CanvasPin, "pageId">, pageId: string | null) => !pin.pageId || pin.pageId === pageId;

/** The box a pin points at: its node's visible box (clipped to clipping ancestors) while on the page, else where the pin was made. */
export function pinBox(rt: CanvasRuntime, pin: Pick<CanvasPin, "nodeId" | "region">, cache?: Map<string, Box | null>): Box {
  const measured = pin.nodeId ? visibleBox(rt, pin.nodeId, cache) : null;
  return measured ?? pin.region;
}

/** Writes a box onto an outline and a badge (at the top-right corner of a node, the top-left one of an area). */
function placeMark(outline: HTMLElement | null, badge: HTMLElement | null, box: Box, area: boolean) {
  if (outline) {
    const show = box.width > 0 || box.height > 0;
    placeScreenBox(outline, show ? { ...box, rotation: 0 } : null);
  }
  if (badge) {
    badge.style.left = `${area ? box.x : box.x + box.width}px`;
    badge.style.top = `${box.y}px`;
  }
}

const badgeShell = "pointer-events-none absolute z-10 origin-center -translate-x-1/2 -translate-y-1/2";
const BADGE_SCALE = { transformOrigin: "center", scale: "calc(1 / var(--view-zoom))" } as const;

function PinsActive({ shown, docVersion }: { shown: readonly CanvasPin[]; docVersion: number }) {
  const rt = useCanvasRuntime();
  const selected = useCollab(rt.collab, (c) => c.pinId);
  const preview = useCanvasState((s) => s.preview);
  const marks = useRef(new Map<string, { outline: HTMLElement | null; badge: HTMLElement | null }>());

  const place = useCallback(() => {
    const cache = new Map<string, Box | null>();
    const boxes = shown.map((pin) => pinBox(rt, pin, cache));
    shown.forEach((pin, i) => {
      const mark = marks.current.get(pin.id);
      if (mark) placeMark(mark.outline, mark.badge, boxes[i] as Box, !pin.nodeId);
    });
  }, [rt, shown]);

  useLayoutEffect(place, [place, preview, docVersion]);
  // The viewport is attached after its children's first layout pass: pins present at mount measure once more after it attaches.
  useEffect(place, [place]);
  useFontsLoaded(place, true);

  return (
    <div data-testid="pins-layer">
      {shown.map((pin) => {
        const entry = (key: "outline" | "badge") => (el: HTMLElement | null) => {
          const mark = marks.current.get(pin.id) ?? { outline: null, badge: null };
          mark[key] = el;
          if (el) marks.current.set(pin.id, mark);
          else if (!mark.outline && !mark.badge) marks.current.delete(pin.id);
        };
        return (
          <div key={pin.id} data-pin={pin.number} data-pin-status={pin.status}>
            <div
              ref={entry("outline")}
              aria-hidden="true"
              className={`pointer-events-none absolute hidden rounded-md ${pin.nodeId ? "" : "bg-action/10"}`}
              style={markEdge(!pin.nodeId, pin.tone ? toneVar[pin.tone] : ACTION)}
            />
            <div ref={entry("badge")} className={badgeShell} style={BADGE_SCALE}>
              <span className="inline-flex [animation:paprika-pin-in_var(--motion-base)_var(--motion-ease-out)] motion-reduce:animate-none">
                <Pin
                  aria-label={pin.label}
                  aria-pressed={selected === pin.id}
                  number={pin.number}
                  status={pin.status}
                  tone={pin.tone}
                  data-testid="pin-badge"
                  className={`pointer-events-auto ${selected === pin.id ? "outline-2 outline-offset-2 outline-select-brand" : ""}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => rt.pinSelect(pin.id)}
                />
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The pins of the page, as the old canvas showed them: an outline around what each points at (solid for an element, dashed for
 * an area) and a numbered badge that selects it in the list. A resolved pin is not here. Boxes are measured after each commit that
 * painted something and written to the elements, so a node that moves takes its pin along without a render of ours.
 */
export function Pins() {
  const rt = useCanvasRuntime();
  const pins = useCollab(rt.collab, (c) => c.pins);
  const docVersion = useDocVersion();
  const pageId = rt.pageId();
  const shown = pins.filter((pin) => pinOnPage(pin, pageId));
  if (shown.length === 0) return <div data-testid="pins-layer" />;
  return <PinsActive shown={shown} docVersion={docVersion} />;
}

function PinDraftActive({ draft }: { draft: NonNullable<CanvasCollab["pinDraft"]> }) {
  const rt = useCanvasRuntime();
  const docVersion = useDocVersion();
  const preview = useCanvasState((s) => s.preview);
  const outline = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    placeMark(outline.current, badge.current, pinBox(rt, draft), !draft.nodeId);
  }, [rt, draft]);

  useLayoutEffect(place, [place, preview, docVersion]);
  useEffect(place, [place]);
  useFontsLoaded(place, true);

  return (
    <div data-testid="pin-draft">
      <div ref={outline} aria-hidden="true" className={`pointer-events-none absolute hidden rounded-md ${draft.nodeId ? "" : "bg-action/10"}`} style={markEdge(!draft.nodeId, ACTION)} />
      <div ref={badge} aria-hidden="true" className={badgeShell} style={BADGE_SCALE}>
        <span className="inline-flex [animation:paprika-pin-in_var(--motion-base)_var(--motion-ease-out)] motion-reduce:animate-none">
          <PinBadge number={draft.number} />
        </span>
      </div>
    </div>
  );
}

/**
 * What the pin tool is drawing: the area while it is dragged (dashed, nothing else) and, once the person has pointed at something, the
 * outline and the badge the new pin will have (the form for it is the pins region's).
 */
export function PinDraft() {
  const rt = useCanvasRuntime();
  const drag = useOverlayValue<Box>(PIN_DRAG_KEY);
  const draft = useCollab(rt.collab, (c) => c.pinDraft);

  return (
    <>
      {drag ? <div data-testid="pin-drag" aria-hidden="true" className="pointer-events-none absolute rounded-md bg-action/10" style={{ ...markEdge(true, ACTION), ...screenBoxStyle(drag) }} /> : null}
      {draft ? <PinDraftActive draft={draft} /> : null}
    </>
  );
}
