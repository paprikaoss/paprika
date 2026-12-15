import { bindDrag, definePrimitive, dragThreshold } from "@ui-sdk/core";

export type FloatingPosition = { x: number; y: number };

export type FloatingDragBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export type FloatingDragPlan = {
  target: HTMLElement;
  x: number;
  y: number;
  bounds: FloatingDragBounds;
};

export type FloatingDragOptions = {
  begin?: () => FloatingDragPlan | null;
  onPositionCommit?: (position: FloatingPosition) => void;
  onReset?: () => void;
  step?: number;
  largeStep?: number;
  disabled?: boolean;
};

export const floatingXVar = "--floating-x";
export const floatingYVar = "--floating-y";
export const floatingDefaultMargin = 12;

const interactiveSelector = "button, a, input, textarea, select, [role='button'], [data-no-drag]";

const clamp = (value: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, value)));

export function clampFloatingPosition(position: FloatingPosition, bounds: FloatingDragBounds): FloatingPosition {
  return {
    x: clamp(position.x, bounds.minX, bounds.maxX),
    y: clamp(position.y, bounds.minY, bounds.maxY),
  };
}

export function measureFloatingPlan(target: HTMLElement, margin = floatingDefaultMargin): FloatingDragPlan {
  const rect = target.getBoundingClientRect();
  const viewW = typeof window !== "undefined" ? window.innerWidth : 0;
  const viewH = typeof window !== "undefined" ? window.innerHeight : 0;
  const maxX = Math.max(margin, Math.round(viewW - rect.width - margin));
  const clampedHeight = Math.min(rect.height, Math.max(0, viewH - margin * 2));
  const maxY = Math.max(margin, Math.round(viewH - clampedHeight - margin));
  return {
    target,
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    bounds: { minX: margin, maxX, minY: margin, maxY },
  };
}

function isInteractiveChild(event: Event, handle: HTMLElement): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const hit = target.closest(interactiveSelector);
  return hit !== null && hit !== handle;
}

function applyPosition(target: HTMLElement, position: FloatingPosition) {
  target.style.setProperty(floatingXVar, `${position.x}px`);
  target.style.setProperty(floatingYVar, `${position.y}px`);
  target.setAttribute("data-positioned", "");
}

export function clearFloatingPosition(target: HTMLElement) {
  target.style.removeProperty(floatingXVar);
  target.style.removeProperty(floatingYVar);
  target.removeAttribute("data-positioned");
}

export const floatingDrag = definePrimitive({
  name: "floating-drag",
  options: {
    begin: "action",
    onPositionCommit: "callback",
    onReset: "callback",
    step: "number",
    largeStep: "number",
    disabled: "boolean",
  },
  state: (options: FloatingDragOptions) => ({
    dragging: false,
    disabled: options.disabled ?? false,
  }),
  sync: (options) => ({ disabled: options.disabled ?? false }),
  api: (context) => {
    let stop: (() => void) | undefined;
    context.onDestroy(() => stop?.());

    const plan = () => (context.store.get().disabled ? null : (context.options().begin?.() ?? null));
    const commit = (position: FloatingPosition) => context.options().onPositionCommit?.(position);
    const reset = () => {
      if (context.store.get().disabled) return;
      const next = plan();
      if (next) clearFloatingPosition(next.target);
      context.options().onReset?.();
    };

    return {
      dblclick(event: MouseEvent, el: HTMLElement) {
        if (isInteractiveChild(event, el)) return;
        reset();
      },
      keydown(event: KeyboardEvent, el: HTMLElement) {
        if (event.target !== el) return;
        if (event.key === "Enter" || event.key === "Home") {
          event.preventDefault();
          reset();
          return;
        }
        const next = plan();
        if (!next) return;
        const { step = 16, largeStep = 48 } = context.options();
        const by = event.shiftKey ? largeStep : step;
        const delta =
          event.key === "ArrowLeft"
            ? { dx: -by, dy: 0 }
            : event.key === "ArrowRight"
              ? { dx: by, dy: 0 }
              : event.key === "ArrowUp"
                ? { dx: 0, dy: -by }
                : event.key === "ArrowDown"
                  ? { dx: 0, dy: by }
                  : null;
        if (!delta) return;
        event.preventDefault();
        const moved = clampFloatingPosition({ x: next.x + delta.dx, y: next.y + delta.dy }, next.bounds);
        applyPosition(next.target, moved);
        if (moved.x !== next.x || moved.y !== next.y) commit(moved);
      },
      pointerdown(event: PointerEvent, el: HTMLElement) {
        if (event.button !== 0 || isInteractiveChild(event, el)) return;
        const next = plan();
        if (!next) return;
        stop?.();
        const startX = event.clientX;
        const startY = event.clientY;
        const original = {
          x: next.target.style.getPropertyValue(floatingXVar),
          y: next.target.style.getPropertyValue(floatingYVar),
          positioned: next.target.getAttribute("data-positioned"),
        };
        let last: FloatingPosition = { x: next.x, y: next.y };
        const restore = () => {
          if (original.x) next.target.style.setProperty(floatingXVar, original.x);
          else next.target.style.removeProperty(floatingXVar);
          if (original.y) next.target.style.setProperty(floatingYVar, original.y);
          else next.target.style.removeProperty(floatingYVar);
          if (original.positioned === null) next.target.removeAttribute("data-positioned");
          else next.target.setAttribute("data-positioned", original.positioned);
        };
        stop = bindDrag(el, event, {
          threshold: dragThreshold,
          cancelOnEscape: true,
          onStart: () => {
            context.store.set({ dragging: true });
            next.target.setAttribute("data-dragging", "");
          },
          onMove: ({ x, y }) => {
            last = clampFloatingPosition({ x: next.x + x - startX, y: next.y + y - startY }, next.bounds);
            applyPosition(next.target, last);
          },
          onEnd: (_event, canceled) => {
            stop = undefined;
            const moved = context.store.get().dragging;
            context.store.set({ dragging: false });
            next.target.removeAttribute("data-dragging");
            if (!moved) return;
            if (canceled || (last.x === next.x && last.y === next.y)) {
              restore();
              return;
            }
            applyPosition(next.target, last);
            commit(last);
          },
        });
      },
    };
  },
  slots: (slot) => ({
    root: slot({
      role: "group",
      focus: "tab-stop",
      keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "Enter"],
      attrs: (state) => ({
        tabindex: state.disabled ? undefined : "0",
        "aria-disabled": state.disabled ? "true" : undefined,
        "data-dragging": state.dragging ? "" : undefined,
        "data-disabled": state.disabled ? "" : undefined,
      }),
      on: {
        keydown: (event, { el, api }) => {
          if (el) api.keydown(event as KeyboardEvent, el);
        },
        pointerdown: (event, { el, api }) => {
          if (el) api.pointerdown(event as PointerEvent, el);
        },
        dblclick: (event, { el, api }) => {
          if (el) api.dblclick(event as MouseEvent, el);
        },
      },
    }),
  }),
});
