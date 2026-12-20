import { has3DSpace, has3DTransform, type Document, type Node, type Op } from "@paprika/core";
import type { Store } from "@tanstack/react-store";
import { createContext, useContext } from "react";
import { elementOf, measureElement, nodeIdOf, toWorld } from "./geometry";
import type { CanvasCollabFeed } from "./collab";
import { createOverlayBus, type OverlayBus } from "./overlay-bus";
import type { PreviewController } from "./preview";
import type { CanvasActions, CanvasState } from "./region";
import type { RenderStore } from "./render-index";
import type { CanvasInputState, CanvasPinPoint, CanvasPixelEdit, CanvasTool, NodeBox, PixelSelection, Pt, CanvasDefaults } from "./types";
import type { ViewStore } from "./view-store";

export type PanMode = "off" | "ready" | "panning";

/**
 * What a gesture or an overlay gets, all stable for the life of the canvas. The `on*` callbacks go to the owner and always
 * reach the latest ones; `doc()`, `selection()` and `tool()` read the latest values, so keep a gesture from holding a copy.
 */
export type CanvasRuntime = {
  view: ViewStore;
  index: RenderStore;
  /** State and actions of the canvas region (`store.state`, `store.actions`). In a component, read it with `useCanvasState`. */
  store: Store<CanvasState, CanvasActions>;
  preview: PreviewController;
  /** Transient values only overlays read (a marquee, a drop marker): see `overlay-bus.ts`. */
  overlay: OverlayBus;
  /** Keys held down. */
  input: CanvasInputState;
  viewport: () => HTMLElement | null;
  world: () => HTMLElement | null;
  doc: () => Document;
  /** The page in view (`null` is the first page). */
  pageId: () => string | null;
  tool: () => CanvasTool;
  selection: () => readonly string[];
  /** Screen (client) point to world. */
  toWorld: (clientX: number, clientY: number) => Pt;
  /** Box of a node in world units, read from the DOM. Reads layout: group the calls and read before you write. */
  measure: (id: string) => NodeBox | null;
  /** The element a node is painted in (a lookup). */
  element: (id: string) => HTMLElement | null;
  /** The node an event target belongs to, if the document has it. */
  nodeAt: (target: EventTarget | null) => string | null;
  setPan: (mode: PanMode) => void;
  /** The person moved the camera (wheel pan or zoom, or a drag): the owner hears it once per gesture or wheel event. */
  cameraGesture: () => void;
  select: (ids: readonly string[]) => void;
  hover: (id: string | null) => void;
  /** `true` once the server took the ops. Never throws. */
  apply: (ops: Op[], label: string) => Promise<boolean>;
  toolDone: () => void;
  error: (message: string) => void;
  /** A string of this frontend (`frontends.canvas.<path>`) in the language of the app: history labels, aria-labels. */
  text: (path: string, options?: Record<string, unknown>) => string;
  /** What the nodes the canvas creates carry (document data: the owner's). */
  defaults: () => CanvasDefaults;
  /** Presence, pins and the build replay, when the owner gives them. */
  collab: CanvasCollabFeed | undefined;
  /** The eyedropper is armed. */
  sampling: () => boolean;
  /** The node picker is armed. */
  picking: () => boolean;
  /** Smart snap points and guides are enabled. */
  snap: () => boolean;
  /** Persistent aspect-ratio lock from the inspector. */
  ratioLocked: () => boolean;
  pinPoint: (point: CanvasPinPoint) => void;
  pinSelect: (id: string) => void;
  sample: (color: string | null) => void;
  pick: (id: string | null) => void;
  pixel: () => CanvasPixelEdit | null;
  editSprite: (spriteId: string, layerId: string | null) => void;
  pixelSample: (index: number | null, secondary: boolean) => void;
  setPixelSelection: (selection: PixelSelection | null) => void;
  pixelLocked: (layerId: string, name: string) => boolean;
  confirmUnlink: (frame: number, link: number) => Promise<boolean> | null;
  startPresent: (frameId: string) => void;
  inspectBuildCode: ((frameId: string) => void) | undefined;
};

export type RuntimeParts = {
  view: ViewStore;
  index: RenderStore;
  store: Store<CanvasState, CanvasActions>;
  preview: PreviewController;
  viewport: () => HTMLElement | null;
  world: () => HTMLElement | null;
  pageId: () => string | null;
  collab?: () => CanvasCollabFeed | undefined;
  sampling?: () => boolean;
  picking?: () => boolean;
  snap?: () => boolean;
  ratioLocked?: () => boolean;
  /** The owner's callbacks, read at call time. */
  callbacks: () => {
    select: (ids: readonly string[]) => void;
    hover?: (id: string | null) => void;
    apply?: (ops: Op[], label: string) => Promise<boolean>;
    toolDone?: () => void;
    error?: (message: string) => void;
    text?: (path: string, options?: Record<string, unknown>) => string;
    defaults: CanvasDefaults;
    pinPoint?: (point: CanvasPinPoint) => void;
    pinSelect?: (id: string) => void;
    sample?: (color: string | null) => void;
    cameraGesture?: () => void;
    pick?: (id: string | null) => void;
    editSprite?: (spriteId: string, layerId: string | null) => void;
    pixelSample?: (index: number | null, secondary: boolean) => void;
    pixelSelectionChange?: (selection: PixelSelection | null) => void;
    pixelLocked?: (layerId: string, name: string) => void;
    pixelLinked?: (frame: number, link: number) => Promise<boolean>;
    startPresent?: (frameId: string) => void;
    inspectBuildCode?: (frameId: string) => void;
  };
};

function isHidden(el: Element, stop: Element | null): boolean {
  for (let cur: Element | null = el; cur && cur !== stop; cur = cur.parentElement) {
    if ((cur as HTMLElement).style?.display === "none") return true;
  }
  return false;
}

function has3DContext(doc: Document, node: Node | undefined): boolean {
  if (!node) return false;
  if (has3DTransform(node)) return true;
  for (let pid = node.parentId; pid; pid = doc.nodes[pid]?.parentId ?? null) {
    const anc = doc.nodes[pid];
    if (anc && (has3DTransform(anc) || has3DSpace(anc))) return true;
  }
  return false;
}

function viewportOrigin(vp: HTMLElement | null): { left: number; top: number } {
  if (!vp) return { left: 0, top: 0 };
  const rect = vp.getBoundingClientRect();
  return { left: rect.left - (vp.scrollLeft || 0), top: rect.top - (vp.scrollTop || 0) };
}

export function createRuntime(parts: RuntimeParts): CanvasRuntime {
  const { view, index, store, preview, viewport, world, pageId, callbacks } = parts;
  const collab = parts.collab ?? (() => undefined);
  const sampling = parts.sampling ?? (() => false);
  const picking = parts.picking ?? (() => false);
  const snap = parts.snap ?? (() => true);
  const ratioLocked = parts.ratioLocked ?? (() => false);
  const input: CanvasInputState = { space: false };
  return {
    view,
    index,
    store,
    preview,
    overlay: createOverlayBus(),
    input,
    viewport,
    world,
    doc: index.doc,
    pageId,
    tool: () => store.state.tool,
    selection: () => store.state.selection,
    toWorld: (clientX, clientY) => toWorld(view.get(), viewportOrigin(viewport()), clientX, clientY),
    measure: (id) => {
      const vp = viewport();
      const el = index.element(id) ?? (vp ? elementOf(vp, id) : null);
      if (!vp || !el || isHidden(el, world())) return null;
      const doc = index.doc();
      const node = doc.nodes[id];
      const turnable = node && node.type !== "group" && node.type !== "connector" && node.type !== "page" && node.type !== "sprite_layer" ? node : null;
      // Under 3D transforms or an ancestor perspective, measureElement uses the browser-projected bounding box directly.
      const projected = has3DContext(doc, node);
      // A gesture that turns the node publishes the angle in the preview before the document has it: the outline and the handles follow it.
      const rotation = projected ? 0 : (store.state.preview[id]?.rotation ?? turnable?.rotation ?? 0);
      return measureElement(el, viewportOrigin(vp), view.get(), rotation);
    },
    element: (id) => index.element(id) ?? (viewport() ? elementOf(viewport()!, id) : null),
    nodeAt: (target) => {
      const id = nodeIdOf(target);
      return id && index.doc().nodes[id] ? id : null;
    },
    setPan: (mode) => {
      const vp = viewport();
      if (!vp) return;
      if (mode === "off") delete vp.dataset.pan;
      else vp.dataset.pan = mode;
    },
    cameraGesture: () => callbacks().cameraGesture?.(),
    select: (ids) => callbacks().select(ids),
    hover: (id) => callbacks().hover?.(id),
    apply: async (ops, label) => {
      const apply = callbacks().apply;
      if (!apply) return false;
      try {
        return await apply(ops, label);
      } catch {
        return false;
      }
    },
    toolDone: () => callbacks().toolDone?.(),
    error: (message) => callbacks().error?.(message),
    text: (path, options) => callbacks().text?.(path, options) ?? path,
    defaults: () => callbacks().defaults,
    get collab() {
      return collab();
    },
    sampling,
    picking,
    snap,
    ratioLocked,
    pinPoint: (point) => callbacks().pinPoint?.(point),
    pinSelect: (id) => callbacks().pinSelect?.(id),
    sample: (color) => callbacks().sample?.(color),
    pick: (id) => callbacks().pick?.(id),
    pixel: () => store.state.pixel,
    editSprite: (spriteId, layerId) => callbacks().editSprite?.(spriteId, layerId),
    pixelSample: (index, secondary) => callbacks().pixelSample?.(index, secondary),
    setPixelSelection: (selection) => callbacks().pixelSelectionChange?.(selection),
    pixelLocked: (layerId, name) => {
      const warn = callbacks().pixelLocked;
      warn?.(layerId, name);
      return warn !== undefined;
    },
    confirmUnlink: (frame, link) => callbacks().pixelLinked?.(frame, link) ?? null,
    startPresent: (frameId) => callbacks().startPresent?.(frameId),
    get inspectBuildCode() {
      return callbacks().inspectBuildCode;
    },
  };
}

export const CanvasRuntimeContext = createContext<CanvasRuntime | null>(null);

export function useCanvasRuntime(): CanvasRuntime {
  const rt = useContext(CanvasRuntimeContext);
  if (!rt) throw new Error("useCanvasRuntime used outside a Canvas");
  return rt;
}
