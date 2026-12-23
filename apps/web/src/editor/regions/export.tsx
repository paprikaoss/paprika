import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExportDialog, type ExportCodeFile, type ExportMode, type ExportRequest } from "@/components/frontends/export-dialog";
import { spriteFrameDoc } from "@paprika/core";
import { activePageId, codeRootId, exportCode, exportCodeFormats, exportFileName, exportImageFormats, exportRootId, exportScales, exportSize, exportSprite, exportSpriteFrames, exportSvgText, exportVideoFrames, hasExportSelection, serverImageFormats } from "@/adapters/export";
import { ApiError } from "@/data/api";
import { useLiveClient } from "@/data/live";
import { fetchImage, fetchSprite, fetchVideo } from "@/data/queries/export";
import { createBrowserTextMeasurer } from "@/lib/browser-text-metrics";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";

/**
 * The dialog is made while it is open, from what the editor holds at that moment (the selection, the page and the
 * document), so a delta never re-renders it. SVG and code are made here with `@paprika/core`; PNG, JPEG, WebP, AVIF and PDF come from the server, which reads this workspace by its id (export never opens a workspace).
 */
function ExportContainer() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorStore();
  const { closeDialog } = useEditorActions();
  const [opened] = useState(() => ({
    doc: client.store.state.doc,
    selection: editor.state.selection,
    pageId: editor.state.pageId,
    initialMode: editor.state.exportInitialMode,
    videoFrameId: editor.state.exportVideoFrameId,
  }));
  const { doc, selection, pageId, initialMode, videoFrameId } = opened;
  const selected = doc ? hasExportSelection(doc, selection) : false;
  const scopes = useMemo(
    () => [
      ...(selected ? [{ value: "selection", label: t("app.collab.export.scopeSelection") }] : []),
      { value: "page", label: doc && activePageId(doc, pageId) ? t("app.collab.export.scopePage") : t("app.collab.export.scopeCanvas") },
    ],
    [selected, doc, pageId, t],
  );
  // The dialog has one size and does not say when the scope changes: with two scopes the size is left out.
  const size = useMemo(() => (doc && !selected ? exportSize(doc, exportRootId(doc, "page", selection, pageId), pageId) : undefined), [doc, selected, selection, pageId]);
  const frames = useMemo(() => {
    if (!doc) return [];
    const list = exportSpriteFrames(doc, selection);
    return list.map(({ index, tags }) => {
      const n = index + 1;
      const count = list.length;
      return { value: String(index), label: tags.length > 0 ? t("app.collab.export.frameOptionTags", { n, count, tags: tags.join(", ") }) : t("app.collab.export.frameOption", { n, count }) };
    });
  }, [doc, selection, t]);
  const sprite = useMemo(() => (doc ? exportSprite(doc, selection) : undefined), [doc, selection]);
  const videoFrames = useMemo(() => (doc ? exportVideoFrames(doc, selection, pageId) : []), [doc, selection, pageId]);
  const modes = useMemo<readonly ExportMode[]>(
    () => (videoFrames.length > 0 || initialMode === "video" ? ["image", "video", "code"] : ["image", "code"]),
    [videoFrames.length, initialMode],
  );
  const fileName = doc ? exportFileName(doc, exportRootId(doc, selected ? "selection" : "page", selection, pageId)) : "paprika";
  const textMeasurer = useMemo(() => createBrowserTextMeasurer(), []);
  const onOpenChange = useCallback((next: boolean) => !next && closeDialog("export"), [closeDialog]);
  const onRequestExport = useCallback(
    async (request: ExportRequest): Promise<Blob | string | ExportCodeFile[]> => {
      const current = client.store.state.doc;
      if (!current) throw new Error(t("app.offline"));
      if (request.kind === "code") {
        const root = codeRootId(current, selection, pageId);
        if (!root) throw new Error(t("app.collab.export.noFrame"));
        return exportCode(current, root, request.format, request.tokens, textMeasurer.measureWidth);
      }
      if (request.kind === "sprite") {
        if (!sprite) throw new Error(t("app.collab.export.noFrame"));
        const { kind: _kind, ...query } = request;
        try {
          return await fetchSprite(current.id, { ...query, id: sprite.id });
        } catch (error) {
          if (error instanceof ApiError && error.code === "http") throw new Error(t("app.collab.export.imageFailed", { format: t(`frontends.exportDialog.image.sprite.formats.${request.format}`), reason: error.message }));
          throw error;
        }
      }
      if (request.kind === "video") {
        try {
          return await fetchVideo(current.id, {
            root: request.frameId,
            format: request.format,
            fps: request.fps,
            scale: request.scale,
            loop: request.loop,
            name: request.name,
          });
        } catch (error) {
          if (error instanceof ApiError && error.code === "http") throw new Error(t("app.collab.export.imageFailed", { format: t(`frontends.exportDialog.video.formats.${request.format}`), reason: error.message }));
          throw error;
        }
      }
      const root = exportRootId(current, request.scope, selection, pageId);
      if (!serverImageFormats.has(request.format)) return exportSvgText(spriteFrameDoc(current, request.frame), root, textMeasurer.measureWidth);
      try {
        return await fetchImage(current.id, root, request.format, request.scale, undefined, request.frame);
      } catch (error) {
        // The server's sentence is English and has no code: the app says it in its language and keeps that sentence as the detail. The connection errors already have app texts.
        const label = exportImageFormats.find((f) => f.value === request.format)?.label ?? request.format.toUpperCase();
        if (error instanceof ApiError && error.code === "http") throw new Error(t("app.collab.export.imageFailed", { format: label, reason: error.message }));
        throw error;
      }
    },
    [client, selection, pageId, sprite, t, textMeasurer],
  );
  return (
    <ExportDialog
      open
      onOpenChange={onOpenChange}
      onRequestExport={onRequestExport}
      fileName={fileName}
      modes={modes}
      defaultMode={initialMode}
      imageFormats={exportImageFormats}
      codeFormats={exportCodeFormats}
      scales={exportScales}
      scopes={scopes}
      frames={frames}
      videoFrames={videoFrames}
      defaultVideoFrameId={videoFrameId ?? undefined}
      sprite={sprite}
      size={size}
    />
  );
}

export function Export() {
  const open = useEditor((s) => s.dialogs.export);
  return open ? <ExportContainer /> : null;
}
