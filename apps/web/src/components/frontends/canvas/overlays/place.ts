import type { CSSProperties } from "react";
import type { Box, NodeBox } from "../types";

/** Puts an overlay element over a box in world units by writing its style directly: a measured box never goes through React state. */
export function placeBox(el: HTMLElement | null, box: NodeBox | null) {
  if (!el) return;
  if (!box) {
    el.style.display = "none";
    return;
  }
  el.style.display = "block";
  el.style.left = `${box.x}px`;
  el.style.top = `${box.y}px`;
  el.style.width = `${box.width}px`;
  el.style.height = `${box.height}px`;
  el.style.transform = box.rotation ? `rotate(${box.rotation}deg)` : "";
}

/**
 * Places an overlay element in screen pixels (`width * zoom` by `height * zoom`) and counter-scales it by `1 / zoom` inside
 * `[data-canvas-overlays]`. Rings, dashes and clip-paths then run at real screen pixels (`1.5px`, `4px`) instead of sub-pixel
 * CSS lengths (`0.1875px` at 800 %), which WebKit snaps to integer CSS pixels or drops altogether.
 */
export function placeScreenBox(el: HTMLElement | null, box: NodeBox | null) {
  if (!el) return;
  if (!box) {
    el.style.display = "none";
    return;
  }
  el.style.display = "block";
  el.style.width = `calc(${box.width}px * var(--view-zoom, 1))`;
  el.style.height = `calc(${box.height}px * var(--view-zoom, 1))`;
  el.style.transformOrigin = "0 0";
  if (box.rotation) {
    el.style.left = `${box.x + box.width / 2}px`;
    el.style.top = `${box.y + box.height / 2}px`;
    el.style.transform = `rotate(${box.rotation}deg) scale(calc(1 / var(--view-zoom, 1))) translate(-50%, -50%)`;
  } else {
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    el.style.transform = "scale(calc(1 / var(--view-zoom, 1)))";
  }
}

/** Inline style form of `placeScreenBox` for overlays rendered through React. */
export function screenBoxStyle(box: Box & { rotation?: number }): CSSProperties {
  if (box.rotation) {
    return {
      left: `${box.x + box.width / 2}px`,
      top: `${box.y + box.height / 2}px`,
      width: `calc(${box.width}px * var(--view-zoom, 1))`,
      height: `calc(${box.height}px * var(--view-zoom, 1))`,
      transformOrigin: "0 0",
      transform: `rotate(${box.rotation}deg) scale(calc(1 / var(--view-zoom, 1))) translate(-50%, -50%)`,
    };
  }
  return {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `calc(${box.width}px * var(--view-zoom, 1))`,
    height: `calc(${box.height}px * var(--view-zoom, 1))`,
    transformOrigin: "0 0",
    transform: "scale(calc(1 / var(--view-zoom, 1)))",
  };
}
