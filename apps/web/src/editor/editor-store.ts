import { createRegion, shallow } from "@/components/frontends/_shared";
import type { AgentEntry } from "@/components/frontends/agents";
import { DEFAULT_PIXEL_ONION, type CanvasPixelEdit, type CanvasRendererStatus, type PixelOnionSettings, type PreviewPatch } from "@/components/frontends/canvas";
import { DEFAULT_NUDGE_STEP, normalizeNudgeStep, type NudgeStep } from "./nudge-preference";

/**
 * State of ONE open editor (made per instance by `EditorProvider`, never shared, never at module scope).
 * It holds only what the regions share and the server does not know: the document itself lives in the live store
 * (`useLive`). Parallel work adds fields and actions and never renames or removes one; the only removal so far is `dialogs.team`, dead code left by the join of the batches (the team became the `rightTab`).
 */

export const editorTools = ["select", "frame", "rect", "ellipse", "text", "pen", "shape", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note", "connector", "pin"] as const;
export type EditorTool = (typeof editorTools)[number];

export const editorRightTabs = ["properties", "team"] as const;
export type EditorRightTab = (typeof editorRightTabs)[number];

export const editorPixelTabs = ["palette", "rig", "meta"] as const;
export type EditorPixelTab = (typeof editorPixelTabs)[number];

/** `cpu` and `gpu` are the WASM renderer with that backend forced; `native-gpu` is the Linux desktop Vulkan backend (ADR 0026). */
export type EditorRenderer = "dom" | "cpu" | "gpu" | "native-gpu";
/** User-facing renderer selection in the zoom bar menu: Automatic (hardware GPU with DOM fallback) or Compatibility mode (DOM). */
export type EditorRendererMode = "auto" | "dom";

import type { VerifyOverlayMode } from "@/components/frontends/verify-report";

/** Panels and dialogs that open over the editor. `agents` is the roster popover; the team is a tab of the right panel (`rightTab`), not a dialog. */
export const editorDialogs = ["history", "pins", "export", "import", "liveData", "codeComponents", "scripts", "agents", "fonts", "chat", "connectAgent", "verify", "present", "timeline"] as const;
export type EditorDialog = (typeof editorDialogs)[number];
export type EditorToolbarDock = "top" | "bottom" | "left" | "right";
export type EditorVerifyView = {
  round: number | null;
  layer: VerifyOverlayMode;
  opacity: number;
  activeFrameId: string | null;
  toggledFrames: readonly string[];
};

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 1.25;

export type EditorState = {
  /** Selected node ids, in selection order (the last one is the primary). */
  selection: readonly string[];
  /** Page in view; `null` means the first page of the document. */
  pageId: string | null;
  /** The Design system page (ADR 0019) is in view instead of the canvas; opening any page closes it. */
  designSystemOpen: boolean;
  /** The document is a library (ADR 0007): the canvas marks its components Shared or Hidden. */
  library: boolean;
  tool: EditorTool;
  /** 1 is 100%. The canvas reads it; until there is one, only the zoom bar writes it. */
  zoom: number;
  /** Counter the zoom bar bumps to ask the canvas to fit the selection or the page. */
  fitRequest: number;
  renderer: EditorRenderer;
  rendererMode: EditorRendererMode;
  /** Where the WASM renderer stands (the canvas reports it; the zoom bar's renderer menu shows it). */
  rendererStatus: CanvasRendererStatus;
  rightTab: EditorRightTab;
  /** Counter bumped when an action (e.g. the team chip in the header) asks to expand the right panel if collapsed. */
  rightExpandSeq: number;
  dialogs: Record<EditorDialog, boolean>;
  /** Layer under the pointer in the layers panel (so the canvas can outline it). */
  hoveredId: string | null;
  /** Pin selected in the pins list or on the canvas. */
  pinId: string | null;
  /** Tone of each agent client (`actor`), given on first sight and kept for the life of the editor. */
  agentTones: Readonly<Record<string, AgentColor>>;
  /** What the pin tool pointed at on the canvas (a node with its box, or an area), while the new-pin form is open. Cleared when the tool changes. */
  pinPoint: PinPoint | null;
  /** Where the canvas is asked to take the camera (an agent, a pin, nodes); every request is a new object with its own `seq`. */
  focusRequest: FocusRequest | null;
  /** The eyedropper armed over the canvas: the colour of the next click goes to this callback (the picker that asked for it). */
  sampler: ((color: string) => void) | null;
  /** The agent (presence id) whose work the camera follows, or `null`. A page change, a fit, a zoom step or a camera gesture by the person ends it. */
  following: string | null;
  /** The node picker armed over the canvas: the next click hands the layer under the pointer (or `null`) to this callback, which answers `true` once it took it. */
  picker: ((id: string | null) => boolean) | null;
  pixel: CanvasPixelEdit | null;
  pixelPrefs: PixelPrefs;
  pixelRightTab: EditorPixelTab;
  pixelOnion: PixelOnionSettings;
  pixelSpeed: number;
  pixelTag: string | null;
  pixelPreviewOpen: boolean;
  pixelPreviewScale: 1 | 2 | 4;
  pixelUnlink: PixelUnlinkAsk | null;
  pixelPlaying: boolean;
  pixelLoop: boolean;
  /** Filter query for the left panel (pages and layers). */
  leftSearchQuery: string;
  /** Counter bumped by Ctrl/Cmd+K or Ctrl/Cmd+F to expand the left panel (if collapsed) and focus the search bar. */
  leftSearchFocusSeq: number;
  /** Current stage toolbar edge so bottom-center overlays (chat) stay clear when the toolbar is docked at bottom. */
  toolbarDock: EditorToolbarDock;
  /** Smart snap points and guides enabled on the canvas. */
  snap: boolean;
  /** Persistent aspect-ratio lock shared by inspector W × H edits and canvas corner resizes. */
  ratioLocked: boolean;
  /** Visual verification overlay controls. */
  verifyView: EditorVerifyView;
  /** Whether interactive flow noodles & Start pills are shown on the canvas. */
  showFlows: boolean;
  /** Preferred starting root frame id when launching Present / Demo mode. */
  presentStartFrameId: string | null;
  /** Target root frame id for the canvas Animation Timeline dock. */
  timelineFrameId: string | null;
  /** Initial tab & target frame when Export Dialog opens (reset on close). */
  exportInitialMode: "image" | "video" | "code";
  exportVideoFrameId: string | null;
  /** Current timeline playhead in ms. */
  animationTimeMs: number;
  /** Ephemeral animation preview patches fed into Canvas (null when closed/idle). */
  animationPreview: Readonly<Record<string, PreviewPatch>> | null;
  /** Hide UI chrome (header, side panels, toolbar) to focus on the canvas (Mod+\). */
  focusMode: boolean;
  /** Configured keyboard arrow nudge distances in px (`small` for Arrows, `big` for Shift+Arrows). */
  nudge: NudgeStep;
  /** Root frame id whose live JSX code panel is open during/from agent build replay. */
  buildCodeFrameId: string | null;
};

export type PixelUnlinkAsk = { frame: number; link: number; answer: (ok: boolean) => void };

export type PixelPrefs = Pick<CanvasPixelEdit, "tool" | "brush" | "grid" | "onion"> & {
  rig: boolean;
  symmetryX: boolean;
  symmetryY: boolean;
  ditherPattern: NonNullable<CanvasPixelEdit["ditherPattern"]>;
};

export type PinPoint = { nodeId: string | null; region: { x: number; y: number; width: number; height: number } };
export type FocusRequest = { seq: number; nodes?: readonly string[]; box?: { x: number; y: number; width: number; height: number } };

export type EditorActions = {
  select: (ids: readonly string[]) => void;
  toggleSelected: (id: string) => void;
  addToSelection: (ids: readonly string[]) => void;
  clearSelection: () => void;
  setPage: (pageId: string | null) => void;
  openDesignSystem: () => void;
  closeDesignSystem: () => void;
  setLibrary: (library: boolean) => void;
  setTool: (tool: EditorTool) => void;
  setZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  setRenderer: (renderer: EditorRenderer) => void;
  setRendererMode: (mode: EditorRendererMode) => void;
  setRendererStatus: (status: CanvasRendererStatus) => void;
  setRightTab: (tab: EditorRightTab) => void;
  /** Picks a right-panel tab and expands the right panel if it is collapsed. */
  openRightTab: (tab: EditorRightTab) => void;
  openDialog: (dialog: EditorDialog) => void;
  closeDialog: (dialog: EditorDialog) => void;
  toggleDialog: (dialog: EditorDialog) => void;
  setHovered: (id: string | null) => void;
  setPin: (id: string | null) => void;
  /** Gives a tone to each actor that has none yet, in order of arrival, cycling through the four tones. */
  assignAgentTones: (actors: readonly string[]) => void;
  setPinPoint: (point: PinPoint | null) => void;
  /** Takes the canvas camera to nodes (their boxes) or to a box. */
  focus: (target: { nodes?: readonly string[]; box?: FocusRequest["box"] }) => void;
  /** Arms the canvas eyedropper; `onColor` is called with the colour of the click, and the eyedropper disarms. */
  beginSampling: (onColor: (color: string) => void) => void;
  endSampling: () => void;
  /** Starts following an agent (`null` stops). */
  follow: (agent: string | null) => void;
  /** A step of the follow: the agent's page and nodes, without ending the follow or touching the selection of the same page. */
  followTo: (pageId: string | null, nodes: readonly string[]) => void;
  /** Arms the canvas node picker (and disarms the eyedropper): see `picker`. Escape disarms it. */
  beginPicking: (onNode: (id: string | null) => boolean) => void;
  endPicking: () => void;
  enterPixels: (edit: Pick<CanvasPixelEdit, "spriteId" | "layerId" | "frame" | "primary" | "secondary">) => void;
  exitPixels: () => void;
  setPixel: (patch: Partial<Omit<CanvasPixelEdit, "spriteId">>) => void;
  setPixelRightTab: (tab: EditorPixelTab) => void;
  swapPixelColors: () => void;
  askUnlink: (ask: PixelUnlinkAsk) => void;
  closeUnlink: () => void;
  setPixelPlaying: (playing: boolean) => void;
  setPixelLoop: (loop: boolean) => void;
  setPixelOnion: (patch: Partial<PixelOnionSettings>) => void;
  setPixelSpeed: (speed: number) => void;
  setPixelTag: (tag: string | null) => void;
  setPixelPreviewOpen: (open: boolean) => void;
  setPixelPreviewScale: (scale: 1 | 2 | 4) => void;
  setLeftSearchQuery: (query: string) => void;
  focusLeftSearch: () => void;
  setToolbarDock: (dock: EditorToolbarDock) => void;
  setSnap: (on: boolean) => void;
  setRatioLocked: (locked: boolean) => void;
  setVerifyRound: (round: number | null) => void;
  setVerifyLayer: (layer: VerifyOverlayMode) => void;
  setVerifyOpacity: (opacity: number) => void;
  setVerifyActiveFrame: (frameId: string | null) => void;
  toggleVerifyFrame: (frameId: string) => void;
  toggleFlows: () => void;
  openPresent: (startFrameId?: string | null) => void;
  closePresent: () => void;
  openTimeline: (frameId?: string | null) => void;
  openExportVideo: (frameId?: string | null) => void;
  closeTimeline: () => void;
  toggleTimeline: () => void;
  setAnimationTime: (ms: number) => void;
  setAnimationPreview: (patches: Readonly<Record<string, PreviewPatch>> | null) => void;
  setFocusMode: (on: boolean) => void;
  toggleFocusMode: () => void;
  setNudge: (next: NudgeStep) => void;
  setBuildCodeFrame: (frameId: string | null) => void;
};

type AgentColor = AgentEntry["tone"];
const agentColors: readonly AgentColor[] = ["agent-1", "agent-2", "agent-3", "agent-4"];

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

export type EditorStateOverrides = Partial<Omit<EditorState, "dialogs">> & {
  dialogs?: Partial<EditorState["dialogs"]>;
};

export function initialEditorState(overrides: EditorStateOverrides = {}): EditorState {
  const { dialogs, ...rest } = overrides;
  return {
    selection: [],
    pageId: null,
    designSystemOpen: false,
    library: false,
    tool: "select",
    zoom: 1,
    fitRequest: 0,
    renderer: "dom",
    rendererMode: "auto",
    rendererStatus: { backend: "idle", detail: "" },
    rightTab: "properties",
    rightExpandSeq: 0,
    dialogs: { history: false, pins: false, export: false, import: false, liveData: false, codeComponents: false, scripts: false, agents: false, fonts: false, chat: false, connectAgent: false, verify: false, present: false, timeline: false, ...dialogs },
    hoveredId: null,
    pinId: null,
    agentTones: {},
    pinPoint: null,
    focusRequest: null,
    sampler: null,
    following: null,
    picker: null,
    pixel: null,
    pixelPrefs: { tool: "pencil", brush: 1, grid: true, onion: false, rig: true, symmetryX: false, symmetryY: false, ditherPattern: "checker" },
    pixelRightTab: "palette",
    pixelOnion: DEFAULT_PIXEL_ONION,
    pixelSpeed: 1,
    pixelTag: null,
    pixelPreviewOpen: false,
    pixelPreviewScale: 2,
    pixelUnlink: null,
    pixelPlaying: false,
    pixelLoop: true,
    leftSearchQuery: "",
    leftSearchFocusSeq: 0,
    toolbarDock: "top",
    snap: true,
    ratioLocked: false,
    verifyView: { round: null, layer: "diff", opacity: 0.8, activeFrameId: null, toggledFrames: [] },
    showFlows: true,
    presentStartFrameId: null,
    timelineFrameId: null,
    exportInitialMode: "image",
    exportVideoFrameId: null,
    animationTimeMs: 0,
    animationPreview: null,
    focusMode: false,
    nudge: { ...DEFAULT_NUDGE_STEP },
    buildCodeFrameId: null,
    ...rest,
  };
}

const setDialog = (state: EditorState, dialog: EditorDialog, open: boolean): EditorState =>
  state.dialogs[dialog] === open ? state : { ...state, dialogs: { ...state.dialogs, [dialog]: open } };

export const EditorRegion = createRegion<EditorState, EditorActions>("Editor", ({ setState }) => ({
  select: (ids) => setState((s) => (sameIds(s.selection, ids) ? s : { ...s, selection: [...ids] })),
  toggleSelected: (id) => setState((s) => ({ ...s, selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] })),
  addToSelection: (ids) =>
    setState((s) => {
      const fresh = ids.filter((id) => !s.selection.includes(id));
      return fresh.length === 0 ? s : { ...s, selection: [...s.selection, ...fresh] };
    }),
  clearSelection: () => setState((s) => (s.selection.length === 0 ? s : { ...s, selection: [] })),
  setPage: (pageId) =>
    setState((s) =>
      s.pageId === pageId ? (s.designSystemOpen ? { ...s, designSystemOpen: false } : s) : { ...s, pageId, designSystemOpen: false, selection: [], following: null, pixel: null, pixelUnlink: null, pixelPlaying: false },
    ),
  openDesignSystem: () => setState((s) => (s.designSystemOpen ? s : { ...s, designSystemOpen: true, selection: [], following: null, pixel: null, pixelUnlink: null, pixelPlaying: false, pinPoint: null })),
  closeDesignSystem: () => setState((s) => (s.designSystemOpen ? { ...s, designSystemOpen: false } : s)),
  setLibrary: (library) => setState((s) => (s.library === library ? s : { ...s, library })),
  setTool: (tool) => setState((s) => (s.tool === tool ? s : { ...s, tool, pinPoint: tool === "pin" ? s.pinPoint : null })),
  setZoom: (zoom) => setState((s) => (s.zoom === clampZoom(zoom) ? s : { ...s, zoom: clampZoom(zoom) })),
  zoomIn: () => setState((s) => (s.zoom >= MAX_ZOOM ? s : { ...s, zoom: clampZoom(s.zoom * ZOOM_STEP), following: null })),
  zoomOut: () => setState((s) => (s.zoom <= MIN_ZOOM ? s : { ...s, zoom: clampZoom(s.zoom / ZOOM_STEP), following: null })),
  fit: () => setState((s) => ({ ...s, fitRequest: s.fitRequest + 1, following: null })),
  setRenderer: (renderer) => setState((s) => (s.renderer === renderer ? s : { ...s, renderer })),
  setRendererMode: (rendererMode) => setState((s) => (s.rendererMode === rendererMode ? s : { ...s, rendererMode })),
  setRendererStatus: (rendererStatus) => setState((s) => (s.rendererStatus.backend === rendererStatus.backend && s.rendererStatus.detail === rendererStatus.detail ? s : { ...s, rendererStatus })),
  setRightTab: (rightTab) => setState((s) => (s.rightTab === rightTab ? s : { ...s, rightTab })),
  openRightTab: (rightTab) => setState((s) => ({ ...s, rightTab, rightExpandSeq: s.rightExpandSeq + 1 })),
  openDialog: (dialog) => setState((s) => setDialog(s, dialog, true)),
  closeDialog: (dialog) =>
    setState((s) => {
      const next = setDialog(s, dialog, false);
      if (dialog === "export" && (next.exportInitialMode !== "image" || next.exportVideoFrameId !== null)) {
        return { ...next, exportInitialMode: "image", exportVideoFrameId: null };
      }
      return next;
    }),
  toggleDialog: (dialog) => setState((s) => setDialog(s, dialog, !s.dialogs[dialog])),
  setHovered: (hoveredId) => setState((s) => (s.hoveredId === hoveredId ? s : { ...s, hoveredId })),
  setPin: (pinId) => setState((s) => (s.pinId === pinId ? s : { ...s, pinId })),
  setPinPoint: (pinPoint) => setState((s) => (s.pinPoint === pinPoint ? s : { ...s, pinPoint })),
  focus: (target) => setState((s) => ({ ...s, focusRequest: { ...target, seq: (s.focusRequest?.seq ?? 0) + 1 } })),
  beginSampling: (onColor) => setState((s) => ({ ...s, sampler: onColor, picker: null })),
  endSampling: () => setState((s) => (s.sampler === null ? s : { ...s, sampler: null })),
  follow: (following) => setState((s) => (s.following === following ? s : { ...s, following })),
  followTo: (pageId, nodes) =>
    setState((s) => ({
      ...s,
      ...(s.pageId === pageId ? {} : { pageId, selection: [] }),
      designSystemOpen: false,
      focusRequest: { nodes: [...nodes], seq: (s.focusRequest?.seq ?? 0) + 1 },
    })),
  beginPicking: (onNode) => setState((s) => ({ ...s, picker: onNode, sampler: null })),
  endPicking: () => setState((s) => (s.picker === null ? s : { ...s, picker: null })),
  enterPixels: (edit) => setState((s) => ({ ...s, pixel: { ...s.pixelPrefs, boneId: null, selection: null, onionSettings: s.pixelOnion, ...edit }, pixelTag: null, selection: [edit.spriteId], tool: "select", sampler: null, picker: null, pinPoint: null })),
  exitPixels: () => setState((s) => (s.pixel === null ? s : { ...s, pixel: null, pixelTag: null, pixelPreviewOpen: false, pixelUnlink: null, pixelPlaying: false })),
  setPixel: (patch) =>
    setState((s) => {
      if (!s.pixel || Object.entries(patch).every(([k, v]) => s.pixel![k as keyof CanvasPixelEdit] === v)) return s;
      const pixel = { ...s.pixel, ...patch };
      return {
        ...s,
        pixel,
        pixelPrefs: {
          tool: pixel.tool,
          brush: pixel.brush,
          grid: pixel.grid,
          onion: pixel.onion,
          rig: pixel.rig ?? true,
          symmetryX: pixel.symmetryX ?? false,
          symmetryY: pixel.symmetryY ?? false,
          ditherPattern: pixel.ditherPattern ?? "checker",
        },
      };
    }),
  setPixelRightTab: (pixelRightTab) => setState((s) => (s.pixelRightTab === pixelRightTab ? s : { ...s, pixelRightTab })),
  swapPixelColors: () => setState((s) => (s.pixel ? { ...s, pixel: { ...s.pixel, primary: s.pixel.secondary, secondary: s.pixel.primary } } : s)),
  askUnlink: (pixelUnlink) => setState((s) => (s.pixel ? { ...s, pixelUnlink } : s)),
  setPixelPlaying: (pixelPlaying) => setState((s) => (s.pixelPlaying === pixelPlaying || (pixelPlaying && !s.pixel) ? s : { ...s, pixelPlaying })),
  setPixelLoop: (pixelLoop) => setState((s) => (s.pixelLoop === pixelLoop ? s : { ...s, pixelLoop })),
  setPixelOnion: (patch) =>
    setState((s) => {
      const merged = { ...s.pixelOnion, ...patch };
      const next: PixelOnionSettings = {
        before: Math.min(8, Math.max(0, Math.round(merged.before))),
        after: Math.min(8, Math.max(0, Math.round(merged.after))),
        opacity: Math.min(0.95, Math.max(0.05, merged.opacity)),
        tint: Boolean(merged.tint),
        loop: Boolean(merged.loop),
      };
      return {
        ...s,
        pixelOnion: next,
        ...(s.pixel ? { pixel: { ...s.pixel, onionSettings: next } } : {}),
      };
    }),
  setPixelSpeed: (pixelSpeed) =>
    setState((s) => {
      const clamped = Math.min(4, Math.max(0.25, pixelSpeed));
      return s.pixelSpeed === clamped ? s : { ...s, pixelSpeed: clamped };
    }),
  setPixelTag: (pixelTag) => setState((s) => (s.pixelTag === pixelTag ? s : { ...s, pixelTag })),
  setPixelPreviewOpen: (pixelPreviewOpen) => setState((s) => (s.pixelPreviewOpen === pixelPreviewOpen || (pixelPreviewOpen && !s.pixel) ? s : { ...s, pixelPreviewOpen })),
  setPixelPreviewScale: (pixelPreviewScale) => setState((s) => (s.pixelPreviewScale === pixelPreviewScale ? s : { ...s, pixelPreviewScale })),
  closeUnlink: () => setState((s) => (s.pixelUnlink === null ? s : { ...s, pixelUnlink: null })),
  setLeftSearchQuery: (leftSearchQuery) => setState((s) => (s.leftSearchQuery === leftSearchQuery ? s : { ...s, leftSearchQuery })),
  focusLeftSearch: () => setState((s) => ({ ...s, leftSearchFocusSeq: s.leftSearchFocusSeq + 1 })),
  setToolbarDock: (toolbarDock) => setState((s) => (s.toolbarDock === toolbarDock ? s : { ...s, toolbarDock })),
  setSnap: (snap) => setState((s) => (s.snap === snap ? s : { ...s, snap })),
  setRatioLocked: (ratioLocked) => setState((s) => (s.ratioLocked === ratioLocked ? s : { ...s, ratioLocked })),
  setVerifyRound: (round) => setState((s) => (s.verifyView.round === round ? s : { ...s, verifyView: { ...s.verifyView, round, toggledFrames: [] } })),
  setVerifyLayer: (layer) => setState((s) => (s.verifyView.layer === layer ? s : { ...s, verifyView: { ...s.verifyView, layer, toggledFrames: [] } })),
  setVerifyOpacity: (opacity) =>
    setState((s) => {
      const clamped = Math.min(1, Math.max(0, opacity));
      return s.verifyView.opacity === clamped ? s : { ...s, verifyView: { ...s.verifyView, opacity: clamped } };
    }),
  setVerifyActiveFrame: (activeFrameId) =>
    setState((s) => (s.verifyView.activeFrameId === activeFrameId ? s : { ...s, verifyView: { ...s.verifyView, activeFrameId } })),
  toggleVerifyFrame: (frameId) =>
    setState((s) => {
      const has = s.verifyView.toggledFrames.includes(frameId);
      const toggledFrames = has ? s.verifyView.toggledFrames.filter((id) => id !== frameId) : [...s.verifyView.toggledFrames, frameId];
      return { ...s, verifyView: { ...s.verifyView, activeFrameId: frameId, toggledFrames } };
    }),
  toggleFlows: () => setState((s) => ({ ...s, showFlows: !s.showFlows })),
  openPresent: (startFrameId = null) =>
    setState((s) => ({
      ...s,
      presentStartFrameId: startFrameId ?? null,
      dialogs: s.dialogs.present ? s.dialogs : { ...s.dialogs, present: true },
    })),
  closePresent: () =>
    setState((s) =>
      !s.dialogs.present && s.presentStartFrameId === null
        ? s
        : { ...s, presentStartFrameId: null, dialogs: s.dialogs.present ? { ...s.dialogs, present: false } : s.dialogs },
    ),
  openTimeline: (frameId = null) =>
    setState((s) => ({
      ...s,
      timelineFrameId: frameId ?? s.timelineFrameId,
      dialogs: s.dialogs.timeline ? s.dialogs : { ...s.dialogs, timeline: true },
    })),
  openExportVideo: (frameId = null) =>
    setState((s) => ({
      ...s,
      exportInitialMode: "video",
      exportVideoFrameId: frameId ?? s.timelineFrameId,
      dialogs: s.dialogs.export ? s.dialogs : { ...s.dialogs, export: true },
    })),
  closeTimeline: () =>
    setState((s) =>
      !s.dialogs.timeline && s.animationPreview === null
        ? s
        : { ...s, animationPreview: null, dialogs: s.dialogs.timeline ? { ...s.dialogs, timeline: false } : s.dialogs },
    ),
  toggleTimeline: () =>
    setState((s) =>
      s.dialogs.timeline
        ? { ...s, animationPreview: null, dialogs: { ...s.dialogs, timeline: false } }
        : { ...s, dialogs: { ...s.dialogs, timeline: true } },
    ),
  setAnimationTime: (animationTimeMs) =>
    setState((s) => {
      const clamped = Math.max(0, Math.round(animationTimeMs));
      return s.animationTimeMs === clamped ? s : { ...s, animationTimeMs: clamped };
    }),
  setAnimationPreview: (animationPreview) =>
    setState((s) => (s.animationPreview === animationPreview ? s : { ...s, animationPreview })),
  setFocusMode: (focusMode) => setState((s) => (s.focusMode === focusMode ? s : { ...s, focusMode })),
  toggleFocusMode: () => setState((s) => ({ ...s, focusMode: !s.focusMode })),
  setNudge: (next) =>
    setState((s) => {
      const nudge = normalizeNudgeStep(next);
      return s.nudge.small === nudge.small && s.nudge.big === nudge.big ? s : { ...s, nudge };
    }),
  setBuildCodeFrame: (buildCodeFrameId) =>
    setState((s) => (s.buildCodeFrameId === buildCodeFrameId ? s : { ...s, buildCodeFrameId })),
  assignAgentTones: (actors) =>
    setState((s) => {
      const fresh = actors.filter((actor, i) => !(actor in s.agentTones) && actors.indexOf(actor) === i);
      if (fresh.length === 0) return s;
      const next: Record<string, AgentColor> = { ...s.agentTones };
      for (const actor of fresh) next[actor] = agentColors[Object.keys(next).length % agentColors.length]!;
      return { ...s, agentTones: next };
    }),
}));

export const EditorProvider = EditorRegion.Provider;
/** `useEditor(selector, compare?)`: read the narrowest slice, e.g. `useEditor((s) => s.dialogs.history)`. */
export const useEditor = EditorRegion.useRegion;
/** Stable for the life of the editor. */
export const useEditorActions = EditorRegion.useRegionActions;
export const useEditorStore = EditorRegion.useRegionStore;
export { shallow };
