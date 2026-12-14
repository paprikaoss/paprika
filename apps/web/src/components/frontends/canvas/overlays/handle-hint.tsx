import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { SelectionSize } from "@/components/ui/selection-size";

export const HINT_DELAY_MS = 150;

const RESIZE_CURSORS = [
  "ew-resize",
  "nwse-resize",
  "ns-resize",
  "nesw-resize",
] as const;

export function resizeCursor(deg: number): (typeof RESIZE_CURSORS)[number] {
  const step = Math.round((((deg % 180) + 180) % 180) / 45) % 4;
  return RESIZE_CURSORS[step]!;
}

const CORNER_DEG = { nw: 225, ne: 315, se: 45, sw: 135 } as const;

export const cornerCursor = (
  corner: keyof typeof CORNER_DEG,
  rotation: number,
) => resizeCursor(CORNER_DEG[corner] + rotation);

export const axisCursor = (axis: "x" | "y", rotation: number) =>
  resizeCursor((axis === "x" ? 0 : 90) + rotation);

export type HintBinding = {
  onPointerEnter: (event: PointerEvent<Element>) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onFocus: (event: FocusEvent<Element>) => void;
  onBlur: () => void;
};

export function useHandleHint(delayMs = HINT_DELAY_MS) {
  const [hint, setHint] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hovered = useRef<string | null>(null);
  const held = useRef<string | null>(null);
  const focused = useRef<string | null>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const settle = useCallback(
    () => setHint(held.current ?? hovered.current ?? focused.current),
    [],
  );

  useEffect(() => {
    if (hint === null) return;
    const release = () => {
      if (held.current === null) return;
      held.current = null;
      settle();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [hint, settle]);

  const bind = useCallback(
    (id: string): HintBinding => ({
      onPointerEnter: (event) => {
        if (event.pointerType === "touch") return;
        hovered.current = id;
        clearTimeout(timer.current);
        timer.current = setTimeout(settle, delayMs);
      },
      onPointerLeave: () => {
        if (hovered.current === id) hovered.current = null;
        clearTimeout(timer.current);
        settle();
      },
      onPointerDown: () => {
        clearTimeout(timer.current);
        held.current = id;
        settle();
      },
      onFocus: (event) => {
        if (!event.currentTarget.matches(":focus-visible")) return;
        focused.current = id;
        settle();
      },
      onBlur: () => {
        if (focused.current === id) focused.current = null;
        settle();
      },
    }),
    [delayMs, settle],
  );

  return { hint, bind };
}

export function HintLabel({
  x,
  y,
  children,
  testId = "handle-hint",
}: {
  x: number;
  y: number;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className="pointer-events-none absolute size-0 origin-top-left"
      style={{
        left: x,
        top: y,
        transform: "scale(calc(1 / var(--view-zoom, 1)))",
      }}
    >
      <SelectionSize
        data-testid={testId}
        aria-hidden="true"
        className="absolute left-3.5 -translate-y-1/2 [animation:paprika-fade-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none"
      >
        {children}
      </SelectionSize>
    </div>
  );
}
