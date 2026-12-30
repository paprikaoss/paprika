import type { BooleanOp } from "@paprika/core";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Canvas, type CanvasPinPoint, type CanvasRendererStatus, type PixelSelection, type View, type WasmMode } from "@/components/frontends/canvas";
import { isTeamWorkspaceShared } from "@/adapters/canvas-collab";
import { resolvePageId } from "@/adapters/pages";
import { useLiveClient } from "@/data/live";
import { showStatusToast } from "@/lib/notify";
import { canvasDefaults } from "../canvas-defaults";
import { createEditorFeed } from "../canvas-feed";
import { useCanvasCollab } from "../canvas-collab";
import { useCanvasInputHandler } from "../canvas-input";
import { readCaptureParams } from "../capture";
import { useEditorStore } from "../editor-store";
import { useOpenTabsActions } from "../open-tabs-store";
import { createWasmLoader } from "../wasm-module";
import { isExplicitRendererUrl, markGpuUnavailable, writeRendererPreference } from "../renderer-preference";
import { useApplyOps } from "../use-apply";
import { useOpenInLibrary } from "../use-open-library";
import { usePixelEdit } from "../use-pixel-edit";
import { useSelectionActions } from "../use-selection-actions";
import { useCopyLink } from "../use-node-link";

/**
 * The canvas of the editor. It reads NOTHING through React state: the document and the editor's selection, hover, tool, page
 * and zoom reach the canvas as a feed it subscribes to itself, so this component renders once and a delta, a click or a zoom
 * commits only the nodes and overlays that show it. Presence (agent cursors, the build replay) comes in a second feed kept
 * outside React; the pins come from the same query as the pins panel through a component that renders nothing. Its callbacks are stable.
 */
export function CanvasRegion() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorStore();
  const openTabs = useOpenTabsActions();
  const apply = useApplyOps();
  const selection = useSelectionActions();
  const feed = useMemo(() => createEditorFeed(client.store, editor), [client, editor]);
  const initialView = useMemo<View | null>(() => {
    const doc = client.store.state.doc;
    if (!doc) return null;
    const saved = openTabs.getSnapshot(doc.id);
    if (!saved?.camera) return null;
    if (saved.pageId !== null && doc.nodes[saved.pageId]?.type !== "page") return null;
    return saved.camera;
  }, [client, openTabs]);
  const onViewChange = useCallback(
    (view: View) => {
      const id = client.store.state.doc?.id;
      if (id) openTabs.saveSnapshot(id, { camera: view, zoom: view.zoom });
    },
    [client, openTabs],
  );
  const { collab, source } = useCanvasCollab();
  const onInput = useCanvasInputHandler();
  const capture = useMemo(readCaptureParams, []);
  const wasm = useMemo(createWasmLoader, []);
  const onSelect = useCallback((ids: readonly string[]) => editor.actions.select(ids), [editor]);
  const onHover = useCallback((id: string | null) => editor.actions.setHovered(id), [editor]);
  const cursorDocRef = useRef<string | null>(null);
  const onCursorMove = useCallback(
    (point: { x: number; y: number } | null) => {
      const { doc, team } = client.store.state;
      if (!point) {
        const lastDoc = cursorDocRef.current;
        if (!lastDoc) return;
        cursorDocRef.current = null;
        client.actions.sendCursor({ workspaceId: lastDoc, left: true });
        return;
      }
      if (!doc || !isTeamWorkspaceShared(team, doc.id)) {
        if (cursorDocRef.current) {
          const lastDoc = cursorDocRef.current;
          cursorDocRef.current = null;
          client.actions.sendCursor({ workspaceId: lastDoc, left: true });
        }
        return;
      }
      cursorDocRef.current = doc.id;
      const pageId = resolvePageId(doc, editor.state.pageId);
      client.actions.sendCursor({ workspaceId: doc.id, pageId, x: point.x, y: point.y });
    },
    [client, editor],
  );
  useEffect(() => {
    const leave = () => {
      const lastDoc = cursorDocRef.current;
      if (!lastDoc) return;
      cursorDocRef.current = null;
      client.actions.sendCursor({ workspaceId: lastDoc, left: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      leave();
    };
  }, [client]);
  const onZoomChange = useCallback((zoom: number) => editor.actions.setZoom(zoom), [editor]);
  const onCameraGesture = useCallback(() => editor.actions.follow(null), [editor]);
  const onToolDone = useCallback(() => editor.actions.setTool("select"), [editor]);
  const onError = useCallback((message: string) => showStatusToast({ status: "danger", title: t("app.shell.actionFailedTitle"), description: message }), [t]);
  // The renderer reports to the editor's store, where the zoom bar's menu reads it. A build without the renderer cannot hold the choice;
  // a failure gives the nodes back to the DOM (the canvas already did) and tells the person, through the same toast as any failed action.
  // The mode that last painted (the status says which backend drew): where a failed mode goes back to, instead of straight to DOM.
  const working = useRef<WasmMode | null>(null);
  const onRendererStatus = useCallback(
    (status: CanvasRendererStatus) => {
      editor.actions.setRendererStatus(status);
      if (status.backend === "webgpu") working.current = "gpu";
      else if (status.backend === "native-gpu") working.current = "native-gpu";
      else if (status.backend === "cpu") working.current = "cpu";
      if (status.backend === "unavailable") editor.actions.setRenderer("dom");
    },
    [editor],
  );
  const onRendererError = useCallback(
    (message: string, mode: WasmMode) => {
      if (working.current === mode) working.current = null;
      const isGpu = mode === "gpu" || mode === "native-gpu";
      if (isGpu) markGpuUnavailable(mode);
      // In Automatic mode, a missing or rejected hardware GPU adapter falls back silently to DOM
      // while keeping the user's preference on Automatic (`Auto · DOM`).
      if (isGpu && !isExplicitRendererUrl(mode)) {
        editor.actions.setRenderer(working.current ?? "dom");
        return;
      }
      // Explicit `?renderer=gpu` / `?renderer=native-gpu` falls back to CPU if available; CPU falls back to DOM.
      const back = working.current ?? (isGpu && wasm ? "cpu" : "dom");
      editor.actions.setRenderer(back);
      // The exception ("Failed to fetch dynamically imported module: ...") is for the console; the person gets a sentence.
      console.warn(`[paprika] WASM renderer (${mode}) stopped:`, message);
      if (back === "dom" && !isExplicitRendererUrl(mode)) {
        editor.actions.setRendererMode("dom");
        writeRendererPreference("dom");
      }
      const backKey = back === "native-gpu" ? "gpu" : back;
      const backLabel = t(`app.shell.renderers.${backKey}`);
      showStatusToast({
        status: "danger",
        title: t(isGpu ? "app.canvas.renderer.gpuFailedTitle" : "app.canvas.renderer.failedTitle"),
        description: t(isGpu ? "app.canvas.renderer.gpuFailed" : "app.canvas.renderer.failed", { back: backLabel }),
      });
    },
    [editor, t, wasm],
  );
  // The layers menu acts on the ids it was opened on.
  const onConvertToPath = useCallback((ids: readonly string[]) => void selection.convert(ids), [selection]);
  const onCombinePaths = useCallback((ids: readonly string[], operation: BooleanOp) => void selection.combine(operation, ids), [selection]);
  const onCenterContent = useCallback((ids: readonly string[]) => void selection.center(ids), [selection]);
  const copyLink = useCopyLink();
  const onCopyLink = useCallback((ids: readonly string[]) => void copyLink.nodes(ids), [copyLink]);
  const { openNode } = useOpenInLibrary();
  const onOpenLibrary = useCallback((id: string) => void openNode(id), [openNode]);
  // The form for the pin opens (and, being the first field, takes the focus) before the pointer's own event ends. React would
  // render it a task later, and a key typed in that gap lands on the canvas, whose letters are shortcuts (r, i, h...).
  const onPinPoint = useCallback(
    (point: CanvasPinPoint) => {
      flushSync(() => {
        editor.actions.setPinPoint(point);
        if (point.nodeId) editor.actions.select([point.nodeId]);
      });
    },
    [editor],
  );
  const onPinSelect = useCallback(
    (id: string) => {
      editor.actions.openDialog("pins");
      editor.actions.setPin(id);
    },
    [editor],
  );
  const onSample = useCallback(
    (color: string | null) => {
      const pick = editor.state.sampler;
      if (!color || !pick) return;
      editor.actions.endSampling();
      pick(color);
    },
    [editor],
  );

  const pixels = usePixelEdit();
  const onEditSprite = useCallback((spriteId: string, layerId: string | null) => void pixels.enter(spriteId, layerId), [pixels]);
  const onPixelSample = useCallback((index: number | null, secondary: boolean) => editor.actions.setPixel(secondary ? { secondary: index } : { primary: index }), [editor]);
  const onPixelSelectionChange = useCallback((selection: PixelSelection | null) => editor.actions.setPixel({ selection }), [editor]);
  const onPixelLocked = useCallback(
    (layerId: string, name: string) =>
      void showStatusToast({ status: "warning", id: `pixel-locked:${layerId}`, title: t("app.canvas.pixel.lockedTitle", { name }), description: t("app.canvas.pixel.lockedHint") }),
    [t],
  );
  const onPixelLinked = useCallback(
    (frame: number, link: number) =>
      new Promise<boolean>((resolve) => {
        if (!editor.state.pixel) resolve(false);
        else editor.actions.askUnlink({ frame, link, answer: resolve });
      }),
    [editor],
  );

  const onPick = useCallback(
    (id: string | null) => {
      const pick = editor.state.picker;
      if (pick && pick(id)) editor.actions.endPicking();
    },
    [editor],
  );
  const onStartPresent = useCallback((frameId: string) => editor.actions.openPresent(frameId), [editor]);
  const onInspectBuildCode = useCallback((frameId: string) => editor.actions.setBuildCodeFrame(frameId), [editor]);

  // The screenshot asks for a page along with the node.
  useEffect(() => {
    if (capture?.page) editor.actions.setPage(capture.page);
  }, [capture, editor]);
  // The eyedropper and the node picker have no other way out than a click they take: Escape disarms them.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (editor.state.sampler === null && editor.state.picker === null)) return;
      event.preventDefault();
      // The picker was started from the panel: its Escape is only the picker's, and keeps the selection.
      if (editor.state.picker !== null) event.stopPropagation();
      editor.actions.endSampling();
      editor.actions.endPicking();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  return (
    <>
      <Canvas
        feed={feed}
        collab={collab}
        capture={capture?.id ?? null}
        onSelect={onSelect}
        onHover={onHover}
        onCursorMove={onCursorMove}
        onZoomChange={onZoomChange}
        initialView={initialView}
        onViewChange={onViewChange}
        onCameraGesture={onCameraGesture}
        onApply={apply}
        defaults={canvasDefaults}
        wasm={wasm}
        onRendererStatus={onRendererStatus}
        onRendererError={onRendererError}
        onConvertToPath={onConvertToPath}
        onCombinePaths={onCombinePaths}
        onCenterContent={onCenterContent}
        onCopyLink={onCopyLink}
        onOpenLibrary={onOpenLibrary}
        onToolDone={onToolDone}
        onError={onError}
        onInput={onInput}
        onPinPoint={onPinPoint}
        onPinSelect={onPinSelect}
        onSample={onSample}
        onPick={onPick}
        onEditSprite={onEditSprite}
        onPixelSample={onPixelSample}
        onPixelSelectionChange={onPixelSelectionChange}
        onPixelLocked={onPixelLocked}
        onPixelLinked={onPixelLinked}
        onStartPresent={onStartPresent}
        onInspectBuildCode={onInspectBuildCode}
      />
      {source}
    </>
  );
}
