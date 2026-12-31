import { ArrowUpRight, Circle, Cloud, Contrast, Cpu, Cylinder, Diamond, Eraser, Frame, Grid2x2, Lasso, MapPin, Minimize2, Monitor, MousePointer2, PaintBucket, Pencil, PenTool, Pipette, Shapes, Slash, Square, SquareDashed, StickyNote, Triangle, Type } from "lucide-react";
import { pixelTools, type PixelTool } from "@/components/frontends/canvas";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Toolbar, type ToolbarTool } from "@/components/frontends/toolbar";
import { ZoomBar, type ZoomNudgeStep, type ZoomRenderer } from "@/components/frontends/zoom-bar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { NoticeCard } from "@/components/ui/notice-card";
import { Spinner } from "@/components/ui/spinner";
import { useLive, useLiveActions } from "@/data/live";
import { resolvePageId } from "@/adapters/pages";
import { RegionProfiler } from "@/perf";
import { writeNudgePreference } from "../nudge-preference";
import { resolveAutoRenderer, writeRendererPreference } from "../renderer-preference";
import { writeSnapPreference } from "../snap-preference";
import { editorTools, MAX_ZOOM, MIN_ZOOM, useEditor, useEditorActions, useEditorStore, type EditorTool } from "../editor-store";
import { pixelHotkeys, toolHotkeys, useEditorShortcuts } from "../shortcuts";
import { useHistoryActions } from "../use-history-actions";
import { wasmAvailable } from "../wasm-module";
import { useActivePageReady } from "../use-active-page";
import { AnimationTimelineRegion } from "./animation-timeline";
import { BuildCodeRegion } from "./build-code";
import { CanvasRegion } from "./canvas";
import { ChatRegion } from "./chat";
import { DesignSystemRegion } from "./design-system";
import { FollowOverlay } from "./follow";
import { PixelBarRegion, PixelGuard, PixelPreviewRegion, PixelTimelineRegion, PixelUnlinkRegion } from "./pixel";
import { VerifyRegion } from "./verify";
import { useSingleKeyShortcuts } from "@/lib/single-key-shortcuts";

/** The page in view is on its way from the server (ADR 0008): the strip of the design, over an empty canvas. */
const PageLoading = memo(function PageLoading() {
  const { t } = useTranslation();
  const ready = useActivePageReady();
  const chosen = useEditor((s) => s.pageId);
  const name = useLive((s) => {
    const id = resolvePageId(s.doc, chosen);
    const page = id ? s.doc?.nodes[id] : undefined;
    return page?.type === "page" ? page.name || page.id : "";
  });
  if (ready) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-6 z-10 flex justify-center px-4">
      <NoticeCard
        variant="band"
        status="neutral"
        role="status"
        aria-live="polite"
        leading={<Spinner className="size-4.5 border-[2.5px]" />}
        title={t("app.pageLoading.title", { name })}
        className="max-w-[520px] py-2.5 [&>div:first-of-type]:font-bold"
        actions={<span className="text-sm font-normal text-muted">{t("app.pageLoading.description")}</span>}
      />
    </div>
  );
});

const hotkeyOf = (tool: EditorTool) => Object.entries(toolHotkeys).find(([, id]) => id === tool)?.[0];

const isTool = (id: string): id is EditorTool => (editorTools as readonly string[]).includes(id);

/** Editor canvas tools and single-key shortcuts; diagram shapes share one button. */
function useTools(keys: boolean): ToolbarTool[] {
  const { t } = useTranslation();
  return useMemo(() => {
    const key = (id: EditorTool) => (keys ? hotkeyOf(id) : undefined);
    const one = (id: EditorTool, label: string, icon: ToolbarTool["icon"], extra: Partial<ToolbarTool> = {}): ToolbarTool => ({ id, label, icon, hotkey: key(id), ...extra });
    const option = (id: EditorTool, label: string, icon: ToolbarTool["icon"]) => ({ id, label, icon, hotkey: key(id) });
    return [
      one("select", t("app.shell.tools.select"), <MousePointer2 />),
      one("frame", t("app.shell.tools.frame"), <Frame />),
      one("rect", t("app.shell.tools.rect"), <Square />),
      one("ellipse", t("app.shell.tools.ellipse"), <Circle />),
      one("text", t("app.shell.tools.text"), <Type />),
      one("pen", t("app.shell.tools.pen"), <PenTool />),
      {
        id: "diagram",
        label: t("app.shell.tools.diagram"),
        icon: <Shapes />,
        options: [
          option("shape", t("app.shell.tools.shape"), <Square />),
          option("diamond", t("app.shell.tools.diamond"), <Diamond />),
          option("triangle", t("app.shell.tools.triangle"), <Triangle />),
          option("cylinder", t("app.shell.tools.cylinder"), <Cylinder />),
          option("parallelogram", t("app.shell.tools.parallelogram"), <Square className="-skew-x-12" />),
          option("cloud", t("app.shell.tools.cloud"), <Cloud />),
          option("note", t("app.shell.tools.note"), <StickyNote />),
        ],
      },
      one("connector", t("app.shell.tools.connector"), <ArrowUpRight />),
      one("pin", t("app.shell.tools.pin"), <MapPin />, { separatorBefore: true }),
    ];
  }, [t, keys]);
}

const isPixelTool = (id: string): id is PixelTool => (pixelTools as readonly string[]).includes(id);
const pixelHotkeyOf = (tool: PixelTool) => Object.entries(pixelHotkeys).find(([, id]) => id === tool)?.[0];

function usePixelTools(keys: boolean): ToolbarTool[] {
  const { t } = useTranslation();
  return useMemo(() => {
    const icons: Record<PixelTool, ToolbarTool["icon"]> = {
      pencil: <Pencil />,
      dither: <Grid2x2 />,
      shade: <Contrast />,
      eraser: <Eraser />,
      bucket: <PaintBucket />,
      eyedropper: <Pipette />,
      line: <Slash />,
      rect: <Square />,
      marquee: <SquareDashed />,
      lasso: <Lasso />,
    };
    return pixelTools.map((id) => ({ id, label: t(`app.shell.pixelTools.${id}`), icon: icons[id], hotkey: keys ? pixelHotkeyOf(id) : undefined }));
  }, [t, keys]);
}

/** Tools, undo/redo, history, import/export and the dock. Reads the tool, `canUndo` and `canRedo`: nothing else of the document. */
const StageToolbar = memo(function StageToolbar() {
  const [keys] = useSingleKeyShortcuts();
  const designTools = useTools(keys);
  const pixelToolList = usePixelTools(keys);
  const pixelTool = useEditor((s) => s.pixel?.tool ?? null);
  const designTool = useEditor((s) => s.tool);
  const tools = pixelTool ? pixelToolList : designTools;
  const tool = pixelTool ?? designTool;
  const canUndo = useLive((s) => s.canUndo);
  const canRedo = useLive((s) => s.canRedo);
  const editor = useEditorActions();
  const history = useHistoryActions();
  const store = useEditorStore();
  const onValueChange = useCallback((id: string) => (store.state.pixel ? isPixelTool(id) && store.actions.setPixel({ tool: id }) : isTool(id) && store.actions.setTool(id)), [store]);
  const onHistory = useCallback(() => editor.toggleDialog("history"), [editor]);
  const onLiveData = useCallback(() => editor.openDialog("liveData"), [editor]);
  const onCodeComponents = useCallback(() => editor.openDialog("codeComponents"), [editor]);
  const onScripts = useCallback(() => editor.toggleDialog("scripts"), [editor]);
  const onImport = useCallback(() => editor.openDialog("import"), [editor]);
  const onExport = useCallback(() => editor.openDialog("export"), [editor]);
  return (
    <Toolbar
      tools={tools}
      value={tool}
      onValueChange={onValueChange}
      canUndo={canUndo}
      canRedo={canRedo}
      onUndo={() => void history.undoOwn()}
      onRedo={() => void history.redoOwn()}
      onHistory={onHistory}
      onLiveData={onLiveData}
      onCodeComponents={onCodeComponents}
      onScripts={onScripts}
      onImport={onImport}
      onExport={onExport}
      onDockChange={editor.setToolbarDock}
      storageKey="toolbar.dock"
      shortcuts={false}
    />
  );
});

/**
 * Zoom lives in the editor store: the canvas reads the bar's commands from it (zoom in and out, fit) and writes its own zoom
 * back once the camera rests. The renderer menu offers two user-facing modes: Automatic (native Vulkan -> WebGPU -> DOM)
 * and Compatibility mode (DOM). The active backend is displayed on the zoom bar trigger, persisted under `paprika.renderer`,
 * and announced to the server (`dom` or `wasm`) via `hello`.
 */
const StageZoom = memo(function StageZoom() {
  const { t } = useTranslation();
  const zoom = useEditor((s) => s.zoom);
  const snap = useEditor((s) => s.snap);
  const nudge = useEditor((s) => s.nudge);
  const focusMode = useEditor((s) => s.focusMode);
  const renderer = useEditor((s) => s.renderer);
  const rendererMode = useEditor((s) => s.rendererMode);
  const backend = useEditor((s) => s.rendererStatus.backend);
  const editor = useEditorActions();
  const live = useLiveActions();
  const autoShortLabel = useMemo(() => {
    if (renderer === "dom") return t("app.shell.renderers.autoDom");
    if (backend === "native-gpu") return t("app.shell.renderers.autoVulkan");
    if (backend === "webgpu") return t("app.shell.renderers.autoGpu");
    if (backend === "cpu") return t("app.shell.renderers.autoCpu");
    if (renderer === "native-gpu") return t("app.shell.renderers.autoVulkan");
    if (renderer === "gpu") return t("app.shell.renderers.autoGpu");
    if (renderer === "cpu") return t("app.shell.renderers.autoCpu");
    return t("app.shell.renderers.autoDom");
  }, [backend, renderer, t]);
  const renderers = useMemo<ZoomRenderer[]>(
    () => [
      { id: "auto", label: t("app.shell.renderers.autoMenu"), shortLabel: autoShortLabel, icon: <Cpu /> },
      { id: "dom", label: t("app.shell.renderers.domMenu"), shortLabel: t("app.shell.renderers.dom"), icon: <Monitor /> },
    ],
    [autoShortLabel, t],
  );
  // Announce `wasm` only once a WASM/GPU backend is actually painting (not while probing a missing hardware adapter).
  const activeWasm = renderer !== "dom" && (backend === "cpu" || backend === "webgpu" || backend === "native-gpu");
  useEffect(() => live.setRenderer(activeWasm ? "wasm" : "dom"), [live, activeWasm]);
  const onRendererChange = useCallback(
    (id: string) => {
      if (id === "dom") {
        writeRendererPreference("dom");
        editor.setRendererMode("dom");
        editor.setRenderer("dom");
        return;
      }
      if (id === "auto") {
        writeRendererPreference("auto");
        editor.setRendererMode("auto");
        editor.setRenderer(resolveAutoRenderer(wasmAvailable));
      }
    },
    [editor],
  );
  const onSnapChange = useCallback(
    (on: boolean) => {
      writeSnapPreference(on);
      editor.setSnap(on);
    },
    [editor],
  );
  const onNudgeChange = useCallback(
    (next: ZoomNudgeStep) => {
      writeNudgePreference(next);
      editor.setNudge(next);
    },
    [editor],
  );
  const onFocusModeChange = useCallback((on: boolean) => editor.setFocusMode(on), [editor]);
  return (
    <ZoomBar
      zoom={zoom}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      onZoomOut={editor.zoomOut}
      onZoomIn={editor.zoomIn}
      onFit={editor.fit}
      snap={snap}
      onSnapChange={onSnapChange}
      nudge={nudge}
      onNudgeChange={onNudgeChange}
      focusMode={focusMode}
      onFocusModeChange={onFocusModeChange}
      renderers={renderers}
      renderer={rendererMode}
      switching={renderer !== "dom" && backend === "loading"}
      onRendererChange={onRendererChange}
      className="absolute bottom-3 end-3 z-10"
    />
  );
});

const FocusModePill = memo(function FocusModePill() {
  const { t } = useTranslation();
  const focusMode = useEditor((s) => s.focusMode);
  const { setFocusMode } = useEditorActions();
  if (!focusMode) return null;
  return (
    <div
      data-testid="focus-mode-pill"
      className="absolute top-3 end-3 z-20 flex items-center gap-2 rounded-full border border-line bg-panel ps-3 pe-2 py-1 shadow-md"
    >
      <Minimize2 aria-hidden="true" className="size-3.5 text-select" />
      <span className="text-xs font-semibold text-fg">{t("app.focusMode.active")}</span>
      <Button type="button" variant="secondary" size="sm" className="h-6 rounded-full px-2.5 text-xs" onClick={() => setFocusMode(false)} data-testid="focus-mode-exit">
        {t("app.focusMode.exit")}
      </Button>
      <Kbd>{t("app.focusMode.shortcut")}</Kbd>
    </div>
  );
});

/** Toolbar and zoom bar, hidden while the Design system page covers the canvas. */
const StageChrome = memo(function StageChrome() {
  const designSystem = useEditor((s) => s.designSystemOpen);
  const focusMode = useEditor((s) => s.focusMode);
  if (designSystem) return null;
  return (
    <>
      {focusMode ? null : <StageToolbar />}
      <FocusModePill />
      <BuildCodeRegion />
      <RegionProfiler id="verify">
        <VerifyRegion />
      </RegionProfiler>
      <RegionProfiler id="chat">
        <ChatRegion />
      </RegionProfiler>
      <AnimationTimelineRegion />
      <StageZoom />
    </>
  );
});

/**
 * The stage: the canvas (its own region) in a focusable region, with the toolbar and the zoom bar over it, and the
 * editor's global keys. It selects only the workspace id: a delta that changes one node never re-renders it.
 */
export function Stage() {
  const { t } = useTranslation();
  const id = useLive((s) => s.doc?.id ?? "");
  const stage = useRef<HTMLDivElement>(null);
  useEditorShortcuts();
  return (
    <div className="relative h-full min-h-0 flex-1 bg-canvas">
      <div ref={stage} tabIndex={0} role="region" aria-label={t("app.stage")} data-workspace={id} className="absolute inset-0 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-select">
        <RegionProfiler id="canvas">
          <CanvasRegion />
        </RegionProfiler>
      </div>
      <FollowOverlay />
      <PageLoading />
      <PixelGuard />
      <PixelBarRegion />
      <PixelPreviewRegion />
      <PixelTimelineRegion />
      <PixelUnlinkRegion />
      <StageChrome />
      <DesignSystemRegion />
    </div>
  );
}
