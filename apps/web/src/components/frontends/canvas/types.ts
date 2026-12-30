import type { ComponentDrag } from "../_shared";
import type { BooleanOp, ConnectorEnd, Document, Layout, Op } from "@paprika/core";
import type { ComponentType } from "react";
import type { CanvasCollabFeed } from "./collab";
import type { CanvasRuntime } from "./runtime";
import type { CanvasRendererStatus, WasmLoader, WasmMode } from "./wasm/types";

export type { CanvasRuntime, CanvasRendererStatus, WasmLoader };

/** The tools of the editor (the same names as the toolbar); the canvas reads the one in use and a gesture decides what it does. */
export type CanvasTool = "select" | "frame" | "rect" | "ellipse" | "text" | "pen" | "shape" | "diamond" | "triangle" | "cylinder" | "parallelogram" | "cloud" | "note" | "connector" | "pin";

export type CanvasRenderer = "dom" | "cpu" | "gpu" | "native-gpu";

export const pixelTools = [
  "pencil",
  "dither",
  "shade",
  "eraser",
  "bucket",
  "eyedropper",
  "line",
  "rect",
  "marquee",
  "lasso",
] as const;
export type PixelTool = (typeof pixelTools)[number];

export const pixelDitherPatterns = ["checker", "bayer2", "bayer4"] as const;
export type PixelDitherPattern = (typeof pixelDitherPatterns)[number];

export type PixelSelection = {
  width: number;
  height: number;
  mask: Uint8Array;
  bounds: { x: number; y: number; w: number; h: number };
};

export type PixelOnionSettings = {
  before: number;
  after: number;
  opacity: number;
  tint: boolean;
  loop: boolean;
};

export const DEFAULT_PIXEL_ONION: PixelOnionSettings = {
  before: 1,
  after: 1,
  opacity: 0.35,
  tint: true,
  loop: false,
};

export type CanvasPixelEdit = {
  spriteId: string;
  layerId: string;
  frame: number;
  tool: PixelTool;
  primary: number | null;
  secondary: number | null;
  brush: number;
  grid: boolean;
  onion: boolean;
  rig?: boolean;
  boneId?: string | null;
  onionSettings?: PixelOnionSettings;
  symmetryX?: boolean;
  symmetryY?: boolean;
  ditherPattern?: PixelDitherPattern;
  selection?: PixelSelection | null;
};

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
/** A node box in world units (the unrotated rectangle and the angle it is turned by around its centre). */
export type NodeBox = Box & { rotation: number };
/** The camera: where the world origin is on the screen (px) and the scale. */
export type View = { x: number; y: number; zoom: number };

/** Everything the canvas reads from its owner. It changes often, so it never travels as a React prop (see `CanvasFeed`). */
export type CanvasInput = {
  doc: Document | null;
  /** `null` is the first page. */
  pageId: string | null;
  selection: readonly string[];
  hoveredId: string | null;
  tool: CanvasTool;
  /** 1 is 100%. The canvas applies it when it changes and mirrors its own back through `onZoomChange`. */
  zoom: number;
  /** A counter: every bump asks the canvas to fit the page. */
  fitRequest: number;
  renderer: CanvasRenderer;
  /** The eyedropper is armed: the next click on the canvas reads the colour under the pointer (see `gestures/eyedropper.ts`). */
  sampling?: boolean;
  /** The node picker is armed: the next click on the canvas hands the layer under the pointer to `onPick` (see `gestures/node-pick.ts`). */
  picking?: boolean;
  pixel?: CanvasPixelEdit | null;
  /** Every new object asks the canvas to take the camera to something (an agent, a pin, nodes); see `CanvasFocusRequest`. */
  focusRequest?: CanvasFocusRequest | null;
  /** The document is a library (ADR 0007): component labels say Shared, or Hidden for `libraryHidden`. */
  library?: boolean;
  /** Whether interactive flow links and Start pills are drawn on the canvas. */
  showFlows?: boolean;
  /** Smart snap to edges, centers and equal spacing during drag and resize (default `true`). */
  snap?: boolean;
  /** Persistent aspect-ratio lock for canvas corner resizes (default `false`). */
  ratioLocked?: boolean;
  /** Live animation preview overrides (`null` whenever timeline is closed/idle for zero render cost). */
  animationPreview?: Readonly<Record<string, PreviewPatch>> | null;
};

/**
 * Asks the camera to go somewhere. `seq` makes each request new (the same target twice still moves the camera). `nodes`: the union of
 * those nodes' boxes, read from the DOM once they are painted (after a page change the canvas waits for them); `box`: a box in world units.
 */
export type CanvasFocusRequest = { seq: number; nodes?: readonly string[]; box?: Box };

/**
 * Where the canvas reads its input. Like `useSyncExternalStore`'s pair: `get` is the current value (the same object while
 * nothing changed) and `subscribe` calls the listener after every change. The canvas subscribes itself and writes what changed
 * into its own stores, so a delta or a click commits only the nodes and overlays it touches and never the owner.
 */
export type CanvasFeed = {
  get: () => CanvasInput;
  subscribe: (listener: () => void) => () => void;
};

/** What an owner turns a paste or a dropped file into: the canvas only reads the event and says where it landed. */
export type CanvasInputRequest = {
  /** `component`: a component dragged from the Libraries panel (`component` says which). */
  kind: "paste" | "drop" | "component";
  /** Clipboard texts (paste only). */
  plain: string;
  html: string;
  files: readonly File[];
  component?: ComponentDrag;
  /** The container the things go into (`null` is the page) and the point in ITS coordinates (world units for the page). */
  parentId: string | null;
  at: Pt;
};

/** A point of the pin tool: a node (`nodeId`, its box as `region`) or an area dragged (or a point, with a size of 0). */
export type CanvasPinPoint = { nodeId: string | null; region: Box };

export type CanvasProps = {
  feed: CanvasFeed;
  /** Presence, pins and the build replay (see `collab.ts`). Without it the canvas shows none. */
  collab?: CanvasCollabFeed;
  /** `?capture=<id>`: the screenshot mode (zoom 1, the node at the origin, nothing but the page; see `canvas.tsx`). */
  capture?: string | null;
  /** A paste or a drop the canvas did not handle itself (an owner converts it and sends the ops). */
  onInput?: (request: CanvasInputRequest) => void;
  /** The pin tool pointed at a node or an area. */
  onPinPoint?: (point: CanvasPinPoint) => void;
  /** A pin badge was clicked. */
  onPinSelect?: (id: string) => void;
  /** The eyedropper read a colour (or found none: `null`). */
  onSample?: (color: string | null) => void;
  /** The node picker got a click: the deepest layer under the pointer, or `null` on empty canvas. */
  onPick?: (id: string | null) => void;
  onEditSprite?: (spriteId: string, layerId: string | null) => void;
  onPixelSample?: (index: number | null, secondary: boolean) => void;
  onPixelSelectionChange?: (selection: PixelSelection | null) => void;
  onPixelLocked?: (layerId: string, name: string) => void;
  onPixelLinked?: (frame: number, link: number) => Promise<boolean>;
  /** Launches Present / Demo mode starting at the given root frame. */
  onStartPresent?: (frameId: string) => void;
  /** Opens the live JSX code preview panel for a frame an agent is building. */
  onInspectBuildCode?: (frameId: string) => void;
  /** Selection chosen by a gesture. The owner stores it; the canvas sees it back through the feed. */
  onSelect: (ids: readonly string[]) => void;
  onHover?: (id: string | null) => void;
  /** Throttled pointer position in world coordinates while moving over the canvas (`null` when the pointer leaves). */
  onCursorMove?: (point: Pt | null) => void;
  /** The zoom at rest (140 ms after the last camera change). */
  onZoomChange?: (zoom: number) => void;
  /** The person moved the camera: the wheel (pan or zoom) or a drag with Space or the middle button. Once per event or drag. */
  onCameraGesture?: () => void;
  /** Sends ops; resolves `false` when the server did not take them (the owner already told the person). */
  onApply?: (ops: Op[], label: string) => Promise<boolean>;
  onToolDone?: () => void;
  onError?: (message: string) => void;
  /** The layers menu asked to turn these layers (a rectangle or an ellipse) into a path. */
  onConvertToPath?: (ids: readonly string[]) => void;
  /** The layers menu asked to combine 2+ selected shapes with a boolean operation. */
  onCombinePaths?: (ids: readonly string[], operation: BooleanOp) => void;
  /** The layers menu asked to centre the content of these layers. */
  onCenterContent?: (ids: readonly string[]) => void;
  onCopyLink?: (ids: readonly string[]) => void;
  /** "Open in library" for an instance of a library component (ADR 0007). Absent, no item. */
  onOpenLibrary?: (id: string) => void;
  /** What the nodes the canvas creates carry (see `CanvasDefaults`). */
  defaults: CanvasDefaults;
  /** Loads the WASM renderer (`crates/render`). Absent when the build has none: the canvas paints with the DOM and reports `unavailable`. */
  wasm?: WasmLoader | null;
  /** Where the WASM renderer stands (loading, the backend that draws, an error); called when it changes. */
  onRendererStatus?: (status: CanvasRendererStatus) => void;
  /** The WASM renderer failed and the DOM paints again (the message is the cause). The owner tells the person and may take the choice back to DOM. */
  onRendererError?: (message: string, mode: WasmMode) => void;
  /** Optional camera (`x`, `y`, `zoom`) restored on mount instead of fitting the page (e.g. when returning to an open tab). */
  initialView?: View | null;
  /** Called when the camera settles at rest (never per animation frame), so the owner can preserve per-tab viewport state. */
  onViewChange?: (view: View) => void;
  className?: string;
};

/**
 * What a node a gesture creates carries that the document would not choose by itself: the fill of a frame, a rectangle and an
 * ellipse, the ink of a text and of a diagram shape, the paint of a pen path. They are DOCUMENT data (a colour written into the
 * file, whatever the theme of this interface), so the owner supplies them and the frontend has no colour, font or sample text of its own.
 */
export type CanvasDefaults = {
  vector: { stroke: string; fill: string };
  frame: { fill: string };
  rect: { fill: string };
  ellipse: { fill: string };
  text: { content: string; color: string; fontFamily: string; fontSize: number; fontWeight: number; lineHeight: number; letterSpacing: number; textAlign: "left" | "center" | "right" };
  shape: { color: string; fontFamily: string; fontSize: number; fontWeight: number; lineHeight: number };
};

/** What a gesture may show while it runs: a node moves, grows or turns on screen before any op exists. */
export type PreviewPatch = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  /** Ephemeral animation preview opacity. */
  opacity?: number;
  /** Ephemeral animation preview uniform scale. */
  scale?: number;
  /** Let the pointer through (the node being dragged). */
  inert?: boolean;
  /** A path being edited: its new outline. */
  d?: string;
  /** A connector being re-attached or bent. */
  from?: ConnectorEnd;
  to?: ConnectorEnd;
  control?: { x: number; y: number };
  /** A frame whose gap or padding is being dragged. */
  layout?: Layout;
};

/** Per-node state a node reads to paint itself (see `NodeView`). */
export type NodeFlags = { selected: boolean; hovered: boolean; editing: boolean };

/** Camera keys held down, kept outside React. */
export type CanvasInputState = { space: boolean };

export type Gesture = {
  id: string;
  /** Asked on every `pointerdown` that reaches the viewport, in the order of `gestures/index.ts`; the first `true` starts. */
  accepts: (rt: CanvasRuntime, event: PointerEvent) => boolean;
  /** Returns what to do while the pointer is down. Nothing to follow (a plain click) returns `undefined`. */
  start: (rt: CanvasRuntime, event: PointerEvent) => GestureRun | undefined;
};

export type GestureRun = {
  move?: (event: PointerEvent) => void;
  up?: (event: PointerEvent) => void;
  /** The pointer was cancelled or the canvas went away: leave nothing behind (clear the preview, remove the markers). */
  cancel?: () => void;
};

/** A double click on the viewport (the browser's own, so the person's system speed counts). Returns `true` when it took the click: the first handler of `gestures/index.ts` that does ends the list. */
export type DoubleClickHandler = (rt: CanvasRuntime, event: MouseEvent) => boolean;

export type CanvasOverlay = {
  id: string;
  /** Rendered once in the overlay layer, in WORLD coordinates (the layer carries the camera). Read the runtime with `useCanvasRuntime()`. */
  Component: ComponentType;
};
