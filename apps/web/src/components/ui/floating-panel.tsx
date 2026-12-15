"use client";

import { createParts, type PartProps } from "@ui-sdk/react/primitive";
import { GripVertical } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { cn, focusRing, slot } from "@/lib/utils";
import {
  clampFloatingPosition,
  clearFloatingPosition,
  floatingDefaultMargin,
  floatingDrag,
  floatingXVar,
  floatingYVar,
  measureFloatingPlan,
  type FloatingDragPlan,
  type FloatingPosition,
} from "./floating-drag";

export { floatingDefaultMargin, floatingXVar, floatingYVar, type FloatingPosition } from "./floating-drag";

const parts = createParts(floatingDrag, { root: "div" });

type FloatingContextValue = {
  begin: () => FloatingDragPlan | null;
  onPositionCommit: (position: FloatingPosition) => void;
  onReset: () => void;
  disabled: boolean;
};

const FloatingContext = createContext<FloatingContextValue | null>(null);

export type FloatingPanelProps = Omit<ComponentProps<"div">, "style"> & {
  position?: FloatingPosition | null;
  onPositionCommit?: (position: FloatingPosition) => void;
  onPositionReset?: () => void;
  margin?: number;
  disabled?: boolean;
  style?: CSSProperties;
};

export function FloatingPanel({
  position = null,
  onPositionCommit,
  onPositionReset,
  margin = floatingDefaultMargin,
  disabled = false,
  className,
  style,
  children,
  ...props
}: FloatingPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const begin = useCallback((): FloatingDragPlan | null => {
    const el = panelRef.current;
    return el ? measureFloatingPlan(el, margin) : null;
  }, [margin]);

  const commit = useCallback(
    (next: FloatingPosition) => {
      onPositionCommit?.(next);
    },
    [onPositionCommit],
  );

  const reset = useCallback(() => {
    if (panelRef.current) clearFloatingPosition(panelRef.current);
    onPositionReset?.();
  }, [onPositionReset]);

  // Keep a saved position inside the viewport when mounted on a smaller window or when the window resizes.
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    if (position === null) {
      clearFloatingPosition(el);
      return;
    }
    const clampToViewport = () => {
      const plan = measureFloatingPlan(el, margin);
      const clamped = clampFloatingPosition(position, plan.bounds);
      el.style.setProperty(floatingXVar, `${clamped.x}px`);
      el.style.setProperty(floatingYVar, `${clamped.y}px`);
      el.setAttribute("data-positioned", "");
    };
    clampToViewport();
    window.addEventListener("resize", clampToViewport);
    return () => window.removeEventListener("resize", clampToViewport);
  }, [margin, position]);

  const contextValue = useMemo<FloatingContextValue>(
    () => ({ begin, onPositionCommit: commit, onReset: reset, disabled }),
    [begin, commit, disabled, reset],
  );

  const panelStyle: CSSProperties = {
    ...(position ? { [floatingXVar]: `${position.x}px`, [floatingYVar]: `${position.y}px` } : {}),
    ...style,
  };

  return (
    <div
      ref={panelRef}
      data-positioned={position ? "" : undefined}
      style={panelStyle}
      className={cn(
        "group/floating data-positioned:start-auto data-positioned:end-auto data-positioned:left-(--floating-x) data-positioned:top-(--floating-y)",
        className,
      )}
      {...props}
    >
      <FloatingContext.Provider value={contextValue}>{children}</FloatingContext.Provider>
    </div>
  );
}

export type FloatingPanelHandleProps = Omit<PartProps<"div">, "children" | "className" | "onReset"> & {
  label: string;
  hint?: string;
  showGrip?: boolean;
  className?: string;
  children?: ReactNode;
};

export function FloatingPanelHandle({ label, hint, showGrip = true, className, children, ...props }: FloatingPanelHandleProps) {
  const ctx = useContext(FloatingContext);
  if (!ctx) {
    return (
      <div className={className} {...(props as ComponentProps<"div">)}>
        {children}
      </div>
    );
  }
  return (
    <parts.Root
      aria-label={label}
      title={hint}
      disabled={ctx.disabled}
      begin={ctx.begin}
      onPositionCommit={ctx.onPositionCommit}
      onReset={ctx.onReset}
      className={slot(
        `group/drag cursor-grab touch-none select-none data-dragging:cursor-grabbing data-disabled:cursor-default ${focusRing}`,
        className,
      )}
      {...props}
    >
      {showGrip ? (
        <GripVertical
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted/70 transition-colors motion-reduce:transition-none group-hover/drag:text-fg group-data-dragging/drag:text-select-ink"
        />
      ) : null}
      {children}
    </parts.Root>
  );
}
