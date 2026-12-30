import { buildLiveDataOps, inspectLiveDataBindings, pageRoots, type LiveDataDataset } from "@paprika/core";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { resolvePageId } from "@/adapters/pages";
import { LiveDataDialog, type LiveDataApplyPayload, type LiveDataUrlLoadParams } from "@/components/frontends/live-data";
import { useLive, useLiveActions, useLiveClient } from "@/data/live";
import { loadLiveDataFromUrl } from "@/data/live-data";
import { showStatusToast } from "@/lib/notify";
import { useEditor, useEditorActions } from "../editor-store";

function LiveDataContainer() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const doc = useLive((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const { apply } = useLiveActions();
  const { closeDialog } = useEditorActions();

  const targetIds = useMemo(() => {
    if (!doc) return [];
    const selected = selection.filter((id) => Boolean(doc.nodes[id]));
    if (selected.length > 0) return selected;
    const activePage = resolvePageId(doc, pageId);
    return pageRoots(doc, activePage);
  }, [doc, selection, pageId]);

  const targetLabel = useMemo(() => {
    if (!doc || targetIds.length === 0) return null;
    if (targetIds.length === 1) {
      const onlyId = targetIds[0];
      const node = onlyId ? doc.nodes[onlyId] : undefined;
      return node?.name || node?.id || null;
    }
    return `${targetIds.length}`;
  }, [doc, targetIds]);

  const onOpenChange = useCallback((next: boolean) => {
    if (!next) closeDialog("liveData");
  }, [closeDialog]);

  const inspectBindings = useCallback(
    (dataset: LiveDataDataset, startRow: number) => {
      const currentDoc = client.store.state.doc;
      if (!currentDoc || targetIds.length === 0) {
        return { bindings: [], containerMode: "single" as const, itemCount: 0, canRepeat: false };
      }
      return inspectLiveDataBindings(currentDoc, targetIds, dataset, startRow);
    },
    [client, targetIds],
  );

  const onLoadUrl = useCallback(async ({ url, allowLocal, authorization }: LiveDataUrlLoadParams) => {
    const res = await loadLiveDataFromUrl({
      url,
      allowLocal,
      ...(authorization ? { headers: { Authorization: authorization } } : {}),
    });
    return { body: res.body, resolvedUrl: res.resolvedUrl, contentType: res.contentType };
  }, []);

  const onApply = useCallback(
    async ({ dataset, mode, startRow, maxRepeat }: LiveDataApplyPayload) => {
      const currentDoc = client.store.state.doc;
      if (!currentDoc || targetIds.length === 0) return;
      const result = buildLiveDataOps(currentDoc, targetIds, dataset, { mode, startRow, maxRepeat });
      if (result.ops.length === 0) {
        throw new Error(result.warnings[0] ?? t("frontends.liveData.unknownError"));
      }
      await apply(result.ops, t("frontends.liveData.title"));
      showStatusToast({
        status: result.warnings.length > 0 ? "warning" : "success",
        title: t("frontends.liveData.actions.applied", {
          rows: result.rowsApplied,
          updated: result.updatedNodes,
          created: result.createdNodes,
        }),
        ...(result.warnings.length > 0
          ? { description: t("frontends.liveData.actions.warnings", { count: result.warnings.length }) }
          : {}),
      });
    },
    [apply, client, t, targetIds],
  );

  return (
    <LiveDataDialog
      open
      onOpenChange={onOpenChange}
      targetLabel={targetLabel}
      hasTarget={targetIds.length > 0}
      inspectBindings={inspectBindings}
      onLoadUrl={onLoadUrl}
      onApply={onApply}
    />
  );
}

/** Only mounted while `dialogs.liveData` is open so normal canvas edits incur 0 commits. */
export function LiveData() {
  const open = useEditor((s) => s.dialogs.liveData);
  return open ? <LiveDataContainer /> : null;
}
