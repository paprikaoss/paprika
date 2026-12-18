import { clampZoom, sameView, viewTransform } from "./geometry";
import type { View } from "./types";

/** How long the camera must stay still to count as at rest (the owner's zoom is updated then, not before). */
export const SETTLE_MS = 140;

export type ViewTargets = {
  /** The element that holds the nodes: it gets `transform` straight from the store. */
  world: HTMLElement | null;
  /** The layer of overlays: it gets `--view-x`, `--view-y`, `--view-zoom` (custom properties) so a marker can stay the same size on screen with plain CSS. */
  overlay?: HTMLElement | null;
};

export type ViewStore = {
  /** The camera as it is on screen now. */
  get: () => View;
  /** Where the camera is going (what the next frame will show). Compute the next step from this one. */
  getTarget: () => View;
  /** Asks for a camera; it is applied in the next animation frame (or now with `immediate`). Zoom is clamped. */
  set: (next: View | ((current: View) => View), immediate?: boolean) => void;
  /** Applies the pending camera now. */
  flush: () => void;
  attach: (targets: ViewTargets | null) => void;
  /**
   * WebKit workaround for DOM-painted CSS `filter` / `backdrop-filter` at zoom > 1: when enabled, once the camera settles above 1x
   * the world uses CSS `zoom` for its base scale so WebKit rasterizes filters and composited layers at full zoomed resolution instead of 1x.
   * Active pan/zoom frames always keep mutating only `transform` so frame times stay flat.
   */
  setRasterZoom: (enabled: boolean) => void;
  /** Called with the camera after every frame that moved it. */
  onFrame: (listener: (view: View) => void) => () => void;
  /** Called when the camera has not moved for `SETTLE_MS`. */
  onSettled: (listener: (view: View) => void) => () => void;
  dispose: () => void;
};

const HOME_VIEW: View = { x: 0, y: 0, zoom: 1 };
const RASTER_ZOOM_MIN = 1.001;

/**
 * The camera of ONE canvas, outside React: pan and zoom write `transform` on the world element and never set state, so
 * not one node renders. `set` coalesces into one write per animation frame.
 */
export function createViewStore(initial: View = HOME_VIEW): ViewStore {
  let applied = initial;
  let target = initial;
  let targets: ViewTargets | null = null;
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The camera the settle listeners were last told about. */
  let settled = initial;
  let rasterZoom = false;
  let baseZoom = 1;
  const frames = new Set<(view: View) => void>();
  const settles = new Set<(view: View) => void>();

  const writeWorld = (v: View, nextBaseZoom: number) => {
    baseZoom = nextBaseZoom;
    if (!targets?.world) return;
    if (baseZoom === 1) {
      if (targets.world.style.zoom) targets.world.style.zoom = "";
      targets.world.style.transform = viewTransform(v);
    } else {
      targets.world.style.zoom = String(baseZoom);
      targets.world.style.transform = `translate(${v.x / baseZoom}px, ${v.y / baseZoom}px) scale(${v.zoom / baseZoom})`;
    }
  };

  const syncBaseZoom = () => {
    const want = rasterZoom && applied.zoom > RASTER_ZOOM_MIN ? applied.zoom : 1;
    if ((want === 1) !== (baseZoom === 1) || Math.abs(want - baseZoom) > 1e-4) writeWorld(applied, want);
  };

  const paint = (v: View) => {
    if (!targets) return;
    writeWorld(v, baseZoom);
    const overlay = targets.overlay;
    if (overlay) {
      overlay.style.setProperty("--view-x", `${v.x}px`);
      overlay.style.setProperty("--view-y", `${v.y}px`);
      overlay.style.setProperty("--view-zoom", String(v.zoom));
    }
  };

  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      settled = applied;
      syncBaseZoom();
      for (const listener of [...settles]) listener(applied);
    }, SETTLE_MS);
  };

  const flush = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (sameView(target, applied)) return;
    applied = target;
    paint(applied);
    for (const listener of [...frames]) listener(applied);
    arm();
  };

  return {
    get: () => applied,
    getTarget: () => target,
    set: (next, immediate = false) => {
      const raw = typeof next === "function" ? next(target) : next;
      const v = raw.zoom === clampZoom(raw.zoom) ? raw : { ...raw, zoom: clampZoom(raw.zoom) };
      if (sameView(v, target)) return;
      target = v;
      if (immediate) {
        flush();
        syncBaseZoom();
      } else if (!frame) frame = requestAnimationFrame(flush);
    },
    flush,
    attach: (next) => {
      targets = next;
      if (!next) return;
      const want = rasterZoom && applied.zoom > RASTER_ZOOM_MIN ? applied.zoom : 1;
      baseZoom = want;
      paint(applied);
      // A remount (StrictMode runs the effects twice) must not lose what the first mount had in flight.
      if (!sameView(target, applied)) {
        if (!frame) frame = requestAnimationFrame(flush);
      } else if (!sameView(applied, settled) && timer === undefined) arm();
    },
    setRasterZoom: (enabled) => {
      if (rasterZoom === enabled) return;
      rasterZoom = enabled;
      syncBaseZoom();
    },
    onFrame: (listener) => {
      frames.add(listener);
      return () => void frames.delete(listener);
    },
    onSettled: (listener) => {
      settles.add(listener);
      return () => void settles.delete(listener);
    },
    dispose: () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clearTimeout(timer);
      timer = undefined;
      targets = null;
    },
  };
}
