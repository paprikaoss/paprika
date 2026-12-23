import { newId, type NameLocale } from "@paprika/core";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { LibraryMoveDialog } from "@/components/frontends/library-move";
import { PagesPanel, type PageMove } from "@/components/frontends/pages-panel";
import { addPageOp, pageBases, reorderPageOp, samePages, toMovablePages, toPageEntries } from "@/adapters/pages";
import { filterPages, matchesDesignSystem, normalizeSearchText } from "@/adapters/left-panel-search";
import { hasDesignSystem } from "@/adapters/design-system";
import { errorText } from "@/data/api";
import { useLive, useLiveClient } from "@/data/live";
import { useLibraryActions } from "@/data/queries/libraries";
import { useWorkspaces } from "@/data/queries/workspaces";
import { showStatusToast } from "@/lib/notify";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";
import { useActiveAgents } from "../use-active-agents";
import { useActivePageId, useActivePageReady, useCorrectPage, useShowActivePage } from "../use-active-page";
import { useApplyOps } from "../use-apply";
import { useCopyLink } from "../use-node-link";

/** Pages of the document: open, create, rename and delete by ops. The page in view lives in the editor store and is corrected when it disappears. Whether the section is open comes from the left panel. */
export type PagesProps = { open: boolean; onOpenChange: (open: boolean) => void; fill: boolean; headingId: string };

export function Pages({ open, onOpenChange, fill, headingId }: PagesProps) {
  const { t, i18n } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorActions();
  const store = useEditorStore();
  const apply = useApplyOps();
  const link = useCopyLink();
  const bases = useLive((s) => pageBases(s.doc), samePages);
  const byPage = useActiveAgents((a) => a.pages);
  const pageInView = useActivePageId();
  const designSystemOpen = useEditor((s) => s.designSystemOpen);
  const searchQuery = useEditor((s) => s.leftSearchQuery);
  const searching = normalizeSearchText(searchQuery).length > 0;
  const activePageId = designSystemOpen ? null : pageInView;
  const showDesignSystem = useLive((s) => hasDesignSystem(s.doc));
  const ready = useActivePageReady();
  useCorrectPage();
  useShowActivePage();

  const entries = useMemo(() => toPageEntries(bases, byPage), [bases, byPage]);
  const allPages = useMemo(() => (ready ? entries : entries.map((entry) => (entry.id === activePageId ? { ...entry, loading: true } : entry))), [entries, ready, activePageId]);
  const pages = useMemo(() => (searching ? filterPages(allPages, searchQuery) : allPages), [allPages, searching, searchQuery]);
  const locale = (i18n.resolvedLanguage === "pt-BR" ? "pt-BR" : "en") satisfies NameLocale;

  const onOpen = useCallback((id: string) => editor.setPage(id), [editor]);
  const onCreate = useCallback(() => {
    const doc = client.store.state.doc;
    if (!doc) return;
    const id = newId();
    editor.setPage(id);
    void apply([addPageOp(doc, id, locale)], t("app.shell.labels.createPage")).then((ok) => {
      if (!ok && store.state.pageId === id) editor.setPage(null);
    });
  }, [client, editor, store, apply, locale, t]);
  const onRename = useCallback((id: string, name: string) => void apply([{ op: "update", id, props: { name } }], t("app.shell.labels.renamePage")), [apply, t]);
  const onDelete = useCallback(
    (id: string) => {
      if (store.state.pageId === id) editor.setPage(null);
      void apply([{ op: "delete", id }], t("app.shell.labels.deletePage"));
    },
    [apply, editor, store, t],
  );
  const onReorder = useCallback(
    (move: PageMove) => {
      const op = reorderPageOp(client.store.state.doc, move);
      if (op) void apply([op], t("app.shell.labels.reorderPage"));
    },
    [client, apply, t],
  );

  const onCopyLink = useCallback((id: string) => void link.page(id), [link]);
  const designSystemLabel = t("frontends.pagesPanel.designSystem");
  const designSystemMatches = !searching || matchesDesignSystem(searchQuery, designSystemLabel);
  const designSystem = useMemo(
    () => ((showDesignSystem || designSystemOpen) && designSystemMatches ? { active: designSystemOpen, onOpen: editor.openDesignSystem } : undefined),
    [showDesignSystem, designSystemOpen, designSystemMatches, editor],
  );

  const isLibrary = useEditor((s) => s.library);
  const move = useLibraryMove();

  return (
    <>
      <PagesPanel
        pages={pages}
        activePageId={activePageId}
        onOpen={onOpen}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
        onReorder={searching ? undefined : onReorder}
        onCopyLink={onCopyLink}
        {...(isLibrary ? {} : { onMoveToLibrary: move.start })}
        designSystem={designSystem}
        open={open}
        onOpenChange={onOpenChange}
        fill={fill}
        headingId={headingId}
        badge={searching ? `${pages.length} / ${allPages.length}` : undefined}
        emptyLabel={searching ? t("frontends.leftPanelSearch.noPages") : undefined}
      />
      {move.dialog}
    </>
  );
}

/** "Move to a new library" (ADR 0007): the dialog opened from a page's menu, the call, and the toast that opens the new library. */
function useLibraryMove() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const actions = useLibraryActions();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const pages = useLive((s) => (selected === null ? null : s.doc));
  const movable = useMemo(() => toMovablePages(pages), [pages]);
  const workspaces = useWorkspaces(selected !== null);
  const currentProject = useMemo(() => {
    const id = pages?.id;
    if (!id || !workspaces.data) return null;
    const ws = workspaces.data.workspaces.find((entry) => entry.id === id);
    if (!ws?.folderId) return null;
    const folder = workspaces.data.folders.find((entry) => entry.id === ws.folderId);
    return folder ? { id: folder.id, name: folder.name } : null;
  }, [pages?.id, workspaces.data]);

  const start = useCallback((id: string) => {
    setError(undefined);
    setSelected([id]);
  }, []);
  const close = useCallback((open: boolean) => {
    if (!open) setSelected(null);
  }, []);
  const run = useCallback(
    (name: string, ids: string[], projectId?: string | null) => {
      const workspaceId = client.store.state.doc?.id;
      if (!workspaceId) return;
      setPending(true);
      setError(undefined);
      actions
        .move(name, workspaceId, ids, projectId)
        .then(({ library, move }) => {
          setSelected(null);
          showStatusToast({
            status: "success",
            title: t("app.libraryMoved", { name: library.name, count: move.components.length }),
            action: { label: t("app.openLibrary"), onAction: () => navigate({ to: "/w/$workspaceId", params: { workspaceId: library.id } }) },
          });
        })
        .catch((e: unknown) => setError(errorText(e) || t("app.overview.loadFailed")))
        .finally(() => setPending(false));
    },
    [client, actions, navigate, t],
  );

  const first = movable.find((page) => page.id === selected?.[0]);
  const dialog =
    selected === null ? null : (
      <LibraryMoveDialog
        open
        onOpenChange={close}
        pages={movable}
        selected={selected}
        onSelectedChange={setSelected}
        defaultName={first?.name ?? ""}
        project={currentProject}
        {...(error ? { error } : {})}
        pending={pending}
        onMove={run}
      />
    );
  return { start, dialog };
}
