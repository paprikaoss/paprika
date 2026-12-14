import { useLayoutEffect, useRef, useState, type RefObject } from "react";

type Snapshot = { tops: Map<string, number>; focused: HTMLElement | null };

const items = (root: HTMLElement) =>
  root.querySelectorAll<HTMLElement>(":scope > [data-motion-key]");

export const MOTION_SLOW_MS = 220;
export const MOTION_EASE_STANDARD = "cubic-bezier(0.2, 0, 0, 1)";

const reducedMotion = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

function readDurationMs(el: HTMLElement, token: string, fallback: number): number {
  if (typeof getComputedStyle !== "function") return fallback;
  const raw = getComputedStyle(el).getPropertyValue(token).trim();
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return raw.endsWith("ms") ? parsed : raw.endsWith("s") ? parsed * 1000 : parsed;
}

export function useReorderMotion(
  root: RefObject<HTMLElement | null>,
  order: string,
  scope = "",
) {
  const previous = useRef<{ order: string; scope: string } | null>(null);
  const pending = useRef<Snapshot | null>(null);
  const el = root.current;
  if (
    el &&
    previous.current &&
    previous.current.order !== order &&
    previous.current.scope === scope &&
    !pending.current
  ) {
    const tops = new Map<string, number>();
    for (const item of items(el))
      tops.set(item.dataset.motionKey ?? "", item.getBoundingClientRect().top);
    const active = el.ownerDocument.activeElement;
    pending.current = {
      tops,
      focused:
        active instanceof HTMLElement && el.contains(active) ? active : null,
    };
  }

  useLayoutEffect(() => {
    previous.current = { order, scope };
    const move = pending.current;
    pending.current = null;
    const list = root.current;
    if (!move || !list) return;
    if (
      move.focused?.isConnected &&
      move.focused.ownerDocument.activeElement !== move.focused
    )
      move.focused.focus();
    if (reducedMotion()) return;
    const duration = readDurationMs(list, "--motion-slow", MOTION_SLOW_MS);
    if (duration <= 0) return;
    for (const item of items(list)) {
      const before = move.tops.get(item.dataset.motionKey ?? "");
      if (before === undefined) continue;
      const delta = before - item.getBoundingClientRect().top;
      if (Math.abs(delta) >= 1)
        item.animate?.(
          [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
          { duration, easing: MOTION_EASE_STANDARD },
        );
    }
  }, [root, order, scope]);
}

export function usePlacedOpen(open: boolean, closeMs = MOTION_SLOW_MS) {
  const [placed, setPlaced] = useState(open);
  useLayoutEffect(() => {
    if (open === placed) return;
    if (open || reducedMotion()) {
      setPlaced(open);
      return;
    }
    const timer = setTimeout(() => setPlaced(false), closeMs);
    return () => clearTimeout(timer);
  }, [open, placed, closeMs]);
  return open || placed;
}
