import { useHotkey } from "@tanstack/react-hotkeys";
import { Archive, Check, ChevronDown, FolderInput } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { EmptyIllustration, type EmptyIllustrationKind } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { errorMessageOr } from "@/lib/use-async-action";
import { NoticeCard } from "@/components/ui/notice-card";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { CreateForm } from "./create-form";
import { DeleteDialog, type DeleteDialogProps } from "./delete-dialog";
import { OverviewImportDialog } from "./import-dialog";
import { favoriteLibrariesCount, filterLibraries, filterProjectLibraries, filterWorkspaces, matchesLibrary, sameView, workspacesView } from "./model";
import { LibraryItem } from "./library-item";
import { OverviewHeader } from "./overview-header";
import { Sidebar } from "./sidebar";
import { initialOverviewState, OverviewRegion } from "./store";
import type { ActionResult, LibraryEntry, LibraryFilter, OverviewFilter, OverviewProps, OverviewView, ProjectEntry, WorkspaceEntry } from "./types";
import { useWorkspaceDrag } from "./use-workspace-drag";
import { WorkspaceItem } from "./workspace-item";

export function Overview(props: OverviewProps) {
  return (
    <OverviewRegion.Provider initial={initialOverviewState}>
      <OverviewView {...props} />
    </OverviewRegion.Provider>
  );
}

type FailureKind = "create" | "createLibrary" | "rename" | "delete" | "archive" | "restore" | "favorite" | "cover" | "move" | "project" | "exportRaw";
type PendingFocus = { removedId: string; targetId: string | null };
type DeletingEntry = DeleteDialogProps["workspace"];
type MoveUndoEntry = { id: string; name: string; projectId: string | null };
type MoveNotice = { entries: readonly MoveUndoEntry[]; toProjectId: string | null };

const staleFocusMs = 1000;
const noProjects: readonly ProjectEntry[] = [];
const noLibraries: readonly LibraryEntry[] = [];
const gridClasses = "grid list-none grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-6";

function OverviewView({
  workspaces,
  projects = noProjects,
  libraries,
  librariesLoading = false,
  librariesError = null,
  onCreateLibrary,
  renderLibraryPreview,
  profile,
  loading: workspacesLoading = false,
  error: workspacesError = null,
  view: controlledView,
  defaultView = workspacesView,
  confirmDeleteByName = true,
  now: nowProp,
  renderPreview,
  onViewChange,
  onRetry,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onArchive,
  onRestore,
  onToggleFavorite,
  onChangeCover,
  onMoveToProject,
  onCreateProject,
  onSubmitProject,
  onOpenImport,
  onImportWorkspace,
  onExportRaw,
  onOpenConnectAgent,
  onOpenProfile,
  theme,
  onThemeChange,
  language,
  languages,
  onLanguageChange,
  showBrand = true,
  team,
  onOpenTeam,
  mcpPath,
  version,
  onOpenAbout,
  newVersion,
  onOpenNewVersion,
  onOpenSuggestion,
  xUrl,
  youtubeUrl,
  onOpenSettings,
  onSignOut,
  community,
  onOpenCommunity,
  renderCommunity,
  className,
}: OverviewProps) {
  const { t } = useTranslation();
  const actions = OverviewRegion.useRegionActions();
  const creating = OverviewRegion.useRegion((s) => s.creating);
  const deletingId = OverviewRegion.useRegion((s) => s.deletingId);
  const [innerView, setInnerView] = useState<OverviewView>(defaultView);
  const [projectFilter, setProjectFilter] = useState<OverviewFilter>("all");
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>("all");
  const [createKind, setCreateKind] = useState<"workspace" | "library">("workspace");
  const [query, setQuery] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [moveNotice, setMoveNotice] = useState<MoveNotice | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const lastSelectedId = useRef<string | null>(null);
  const requestedView = controlledView ?? innerView;
  const view = requestedView.kind === "libraries" && libraries === undefined ? workspacesView : requestedView;
  const libraryView = view.kind === "libraries";
  const communityView = view.kind === "federations" || view.kind === "explore";
  const archivedView = view.kind === "archived";
  const recentView = view.kind === "recent";
  const favoritesView = view.kind === "favorites";
  const projectView = view.kind === "project";
  const showFilter = view.kind === "workspaces" || favoritesView || archivedView || projectView;
  const activeFilter: OverviewFilter = projectView ? projectFilter : favoritesView ? "favorites" : archivedView ? "archived" : "all";
  const effectiveArchived = archivedView || (projectView && projectFilter === "archived");
  const effectiveFavorites = favoritesView || (projectView && projectFilter === "favorites");
  const loading = libraryView ? librariesLoading : workspacesLoading;
  const listError = libraryView ? librariesError : workspacesError;
  const error = listError === null ? null : listError.trim() || t("frontends.overview.unknownError");
  const root = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const coverFor = useRef<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<PendingFocus | null>(null);
  const returnToCreate = useRef(false);
  const confirmed = useRef(false);
  const staleFocus = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(staleFocus.current), []);
  const headingId = useId();

  const clearSelection = useCallback(() => {
    setSelectedIds((current) => (current.size === 0 ? current : new Set()));
    lastSelectedId.current = null;
  }, []);

  const changeView = (next: OverviewView) => {
    if (!sameView(view, next)) {
      setProjectFilter("all");
      setLibraryFilter("all");
      clearSelection();
    }
    if (controlledView === undefined) setInnerView(next);
    if (!sameView(view, next)) onViewChange?.(next);
  };

  const changeFilter = (next: OverviewFilter) => {
    clearSelection();
    if (projectView) {
      setProjectFilter(next);
      return;
    }
    if (next === "all") changeView({ kind: "workspaces" });
    else if (next === "favorites") changeView({ kind: "favorites" });
    else changeView({ kind: "archived" });
  };

  const run = useCallback(
    async (kind: FailureKind, action: () => ActionResult): Promise<boolean> => {
      try {
        await action();
        setFailure(null);
        return true;
      } catch (reason) {
        setFailure(t(`frontends.overview.failures.${kind}`, { reason: errorMessageOr(reason, t("frontends.overview.unknownError")) }));
        return false;
      }
    },
    [t],
  );

  const visible = useMemo(
    () => (libraryView ? [] : filterWorkspaces(workspaces, view, query, projectView ? projectFilter : "all")),
    [workspaces, view, query, libraryView, projectView, projectFilter],
  );
  const visibleLibraries = useMemo(() => (libraryView ? filterLibraries(libraries ?? noLibraries, query, libraryFilter) : noLibraries), [libraries, query, libraryView, libraryFilter]);
  const projectLibraries = useMemo(
    () => (projectView && libraries ? filterProjectLibraries(libraries, projectView ? view.id : "", query, projectFilter) : noLibraries),
    [projectView, libraries, view, query, projectFilter],
  );
  const projectNames = useMemo(() => new Map(projects.map((entry) => [entry.id, entry.name])), [projects]);
  const libraryCount = useMemo(() => (libraries === undefined ? undefined : libraries.filter((library) => library.archived !== true).length), [libraries]);
  const favoriteLibraryCount = useMemo(() => favoriteLibrariesCount(libraries ?? noLibraries), [libraries]);
  // The cards are memoized: what they receive must keep its identity while their own data does not change, so the owner's
  // callbacks are read through a ref and the handlers below depend only on `run`.
  const owner = useRef({ onRename, onArchive, onRestore, onToggleFavorite, onChangeCover, onMoveToProject, onExportRaw, workspaces, libraries });
  owner.current = { onRename, onArchive, onRestore, onToggleFavorite, onChangeCover, onMoveToProject, onExportRaw, workspaces, libraries };
  const visibleRef = useRef<readonly { id: string }[]>(visible);
  const renameCard = useCallback((id: string, name: string) => void run("rename", () => owner.current.onRename(id, name)), [run]);
  const archiveCard = useCallback((id: string) => void run("archive", () => owner.current.onArchive(id)), [run]);
  const restoreCard = useCallback((id: string) => void run("restore", () => owner.current.onRestore(id)), [run]);
  const toggleFavoriteCard = useCallback(
    (id: string, favorited: boolean) => {
      if (owner.current.onToggleFavorite) void run("favorite", () => owner.current.onToggleFavorite?.(id, favorited));
    },
    [run],
  );
  const favoriteHandler = onToggleFavorite ? toggleFavoriteCard : undefined;
  const exportRawCard = useCallback(
    (id: string, name: string) => {
      if (owner.current.onExportRaw) void run("exportRaw", () => owner.current.onExportRaw?.(id, name));
    },
    [run],
  );
  const exportRawHandler = onExportRaw ? exportRawCard : undefined;
  const dropCover = useCallback((id: string, file: File) => void run("cover", () => owner.current.onChangeCover(id, file)), [run]);
  const removeCover = useCallback((id: string) => void run("cover", () => owner.current.onChangeCover(id, null)), [run]);

  const moveWorkspaces = useCallback(
    async (ids: readonly string[], targetProjectId: string | null, recordUndo = true) => {
      const byId = new Map<string, { id: string; name: string; projectId?: string | null }>();
      for (const w of owner.current.workspaces) byId.set(w.id, w);
      for (const l of owner.current.libraries ?? noLibraries) byId.set(l.id, l);
      const entries: MoveUndoEntry[] = [];
      for (const id of ids) {
        const entry = byId.get(id);
        if (!entry) continue;
        const prev = entry.projectId ?? null;
        if (prev === targetProjectId) continue;
        entries.push({ id: entry.id, name: entry.name, projectId: prev });
      }
      if (entries.length === 0) return;
      const ok = await run("move", async () => {
        for (const entry of entries) {
          await owner.current.onMoveToProject(entry.id, targetProjectId);
        }
      });
      if (!ok) return;
      clearSelection();
      if (recordUndo) setMoveNotice({ entries, toProjectId: targetProjectId });
    },
    [clearSelection, run],
  );

  const moveCard = useCallback((id: string, projectId: string | null) => void moveWorkspaces([id], projectId, true), [moveWorkspaces]);

  const undoMove = useCallback(async () => {
    if (!moveNotice) return;
    const batch = moveNotice;
    setMoveNotice(null);
    await run("move", async () => {
      for (const entry of batch.entries) {
        await owner.current.onMoveToProject(entry.id, entry.projectId);
      }
    });
  }, [moveNotice, run]);

  const toggleSelectCard = useCallback((id: string, shiftKey: boolean) => {
    const anchor = lastSelectedId.current;
    lastSelectedId.current = id;
    setSelectedIds((current) => {
      const next = new Set(current);
      if (shiftKey && anchor) {
        const list = visibleRef.current;
        const from = list.findIndex((item) => item.id === anchor);
        const to = list.findIndex((item) => item.id === id);
        if (from >= 0 && to >= 0) {
          const [start, end] = from < to ? [from, to] : [to, from];
          for (let i = start; i <= end; i += 1) next.add(list[i]!.id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const canSelectOrDrag = !libraryView && !communityView && projects.length > 0;
  const canDrag = !communityView && projects.length > 0;
  const selectHandler = canSelectOrDrag ? toggleSelectCard : undefined;
  const { draggingIds, onPointerDown: onDragPointerDown, onClickCapture: onDragClickCapture } = useWorkspaceDrag({
    root,
    selectedIds,
    canDrag,
    dragLabel: (n) => t("frontends.overview.selection.dragCount", { count: n }),
    onDropMove: (ids, targetProjectId) => void moveWorkspaces(ids, targetProjectId, true),
  });
  const favoriteLibraries = useMemo(() => {
    if (!libraries) return noLibraries;
    if (favoritesView) return libraries.filter((library) => library.archived !== true && library.favorited === true && matchesLibrary(library, query));
    if (projectView && projectFilter === "favorites") return projectLibraries;
    return noLibraries;
  }, [favoritesView, projectView, projectFilter, projectLibraries, libraries, query]);
  const archivedLibraries = useMemo(() => {
    if (!libraries) return noLibraries;
    if (archivedView) return libraries.filter((library) => library.archived === true && matchesLibrary(library, query));
    if (projectView && projectFilter === "archived") return projectLibraries;
    return noLibraries;
  }, [archivedView, projectView, projectFilter, projectLibraries, libraries, query]);
  const activeProjectLibraries = projectView && projectFilter === "all" ? projectLibraries : noLibraries;
  visibleRef.current = libraryView
    ? visibleLibraries
    : activeProjectLibraries.length > 0
      ? [...visible, ...activeProjectLibraries]
      : favoriteLibraries.length > 0
        ? [...visible, ...favoriteLibraries]
        : archivedLibraries.length > 0
          ? [...visible, ...archivedLibraries]
          : visible;
  const archivedLibraryCount = useMemo(() => (libraries ?? noLibraries).filter((library) => library.archived === true).length, [libraries]);
  const deletingEntry = useRef<DeletingEntry | null>(null);
  const deletingLibrary = libraries?.find((library) => library.id === deletingId);
  const found: DeletingEntry | undefined = deletingLibrary ? { ...deletingLibrary, kind: "library" } : workspaces.find((workspace) => workspace.id === deletingId);
  if (found) deletingEntry.current = found;
  const deleting = found ?? (deletingEntry.current?.id === deletingId ? deletingEntry.current : undefined);

  useHotkey("Mod+K", () => searchRef.current?.focus(), { target: root });
  useHotkey("Escape", clearSelection, { target: root, enabled: selectedIds.size > 0 && !creating && deletingId === null });

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const present = new Set(visible.map((w) => w.id));
    let changed = false;
    const pruned = new Set<string>();
    for (const id of selectedIds) {
      if (present.has(id)) pruned.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(pruned);
  }, [visible, selectedIds]);

  useLayoutEffect(() => {
    if (creating || !returnToCreate.current) return;
    returnToCreate.current = false;
    createButton.current?.focus();
  }, [creating]);

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || deletingId !== null || workspaces.some((workspace) => workspace.id === pending.removedId) || libraries?.some((library) => library.id === pending.removedId)) return;
    pendingFocus.current = null;
    const neighbour = pending.targetId === null ? undefined : buttons.current.get(pending.targetId);
    (neighbour ?? createButton.current ?? searchRef.current)?.focus();
  }, [workspaces, libraries, deletingId]);

  useEffect(() => {
    if (deletingId !== null && !deleting) actions.cancelDelete();
  }, [deletingId, deleting, actions]);

  const closeCreate = () => {
    returnToCreate.current = true;
    actions.closeCreate();
  };

  const requestDelete = useCallback(
    (id: string) => {
      const list = visibleRef.current;
      const index = list.findIndex((workspace) => workspace.id === id);
      const neighbour = list[index + 1] ?? list[index - 1];
      pendingFocus.current = { removedId: id, targetId: neighbour?.id ?? null };
      actions.askDelete(id);
    },
    [actions],
  );

  const confirmDelete = async (id: string) => {
    const ok = await run("delete", () => onDelete(id));
    if (!ok) {
      pendingFocus.current = null;
      return;
    }
    const pending = pendingFocus.current;
    clearTimeout(staleFocus.current);
    staleFocus.current = setTimeout(() => {
      if (pendingFocus.current === pending) pendingFocus.current = null;
    }, staleFocusMs);
  };

  const pickCover = useCallback((id: string) => {
    coverFor.current = id;
    coverInput.current?.click();
  }, []);

  const libraryCard = (library: LibraryEntry, showProjectBadge = !projectView) => (
    <LibraryItem
      key={library.id}
      library={library}
      projects={projects}
      projectName={showProjectBadge && library.projectId ? (projectNames.get(library.projectId) ?? null) : null}
      dragging={draggingIds.has(library.id)}
      preview={renderLibraryPreview?.(library)}
      buttons={buttons}
      onOpen={onOpen}
      onRename={renameCard}
      onRequestDelete={requestDelete}
      onArchive={archiveCard}
      onRestore={restoreCard}
      onToggleFavorite={favoriteHandler}
      onPickCover={pickCover}
      onRemoveCover={removeCover}
      onMove={moveCard}
    />
  );

  const count = libraryView ? visibleLibraries.length : visible.length + activeProjectLibraries.length + favoriteLibraries.length + archivedLibraries.length;
  const project = view.kind === "project" ? projects.find((entry) => entry.id === view.id) : undefined;
  const heading = libraryView
    ? t("frontends.overview.libraries.title")
    : recentView
      ? t("frontends.overview.recentTitle")
      : favoritesView
        ? t("frontends.overview.favoritesTitle")
        : archivedView
          ? t("frontends.overview.archivedTitle")
          : (project?.name ?? t("frontends.overview.title"));
  const lead = libraryView
    ? libraryFilter === "favorites"
      ? t("frontends.overview.libraries.leadFavorites", { count: visibleLibraries.length })
      : t("frontends.overview.libraries.lead")
    : recentView
      ? t("frontends.overview.leadRecent", { count: visible.length })
      : effectiveFavorites
        ? [
            visible.length > 0 || favoriteLibraries.length === 0 ? t("frontends.overview.leadFavorites", { count: visible.length }) : "",
            favoriteLibraries.length > 0 ? t("frontends.overview.libraries.leadFavorites", { count: favoriteLibraries.length }) : "",
          ]
            .filter(Boolean)
            .join(" ")
        : effectiveArchived
          ? [
              visible.length > 0 || archivedLibraries.length === 0 ? t("frontends.overview.leadArchived", { count: visible.length }) : "",
              archivedLibraries.length > 0 ? t("frontends.overview.libraries.leadArchived", { count: archivedLibraries.length }) : "",
            ]
              .filter(Boolean)
              .join(" ")
          : projectView && activeProjectLibraries.length > 0
            ? [
                visible.length > 0 ? t("frontends.overview.leadWorkspaces", { count: visible.length }) : "",
                t("frontends.overview.libraries.leadProject", { count: activeProjectLibraries.length }),
              ]
                .filter(Boolean)
                .join(" ")
            : t("frontends.overview.leadWorkspaces", { count });
  const searching = query.trim() !== "";
  const showList = !loading && count > 0;
  // With nothing to list the line is only noise ("0 workspaces. Click to open; F2 renames."): the empty state says it.
  const supportText = loading ? t("frontends.overview.states.loading") : count === 0 && (!libraryView || libraryFilter === "favorites") ? null : lead;

  const emptyTitle = libraryView
    ? searching
      ? t("frontends.overview.libraries.noResults")
      : libraryFilter === "favorites"
        ? t("frontends.overview.libraries.emptyFavorites")
        : t("frontends.overview.libraries.empty")
    : searching
      ? t("frontends.overview.states.noResults")
      : recentView
        ? t("frontends.overview.states.emptyRecent")
        : effectiveFavorites
          ? t("frontends.overview.states.emptyFavorites")
          : effectiveArchived
            ? t("frontends.overview.states.emptyArchived")
            : project
              ? t("frontends.overview.states.emptyProject")
              : t("frontends.overview.states.empty");

  const emptyIllustration: EmptyIllustrationKind = searching
    ? "no-results"
    : libraryView && libraryFilter === "favorites"
      ? "favorites"
      : !libraryView && recentView
        ? "recent"
        : !libraryView && effectiveFavorites
          ? "favorites"
          : !libraryView && effectiveArchived
            ? "archived"
            : "first-use";

  const emptyDescription =
    !searching && libraryView && libraryFilter === "favorites"
      ? t("frontends.overview.libraries.emptyFavoritesHint")
      : !searching && !libraryView
        ? recentView
          ? t("frontends.overview.states.emptyRecentHint")
          : effectiveFavorites
            ? t("frontends.overview.states.emptyFavoritesHint")
            : effectiveArchived
              ? t("frontends.overview.states.emptyArchivedHint")
              : undefined
        : undefined;

  const showEmptyAction = !searching && !recentView && !effectiveFavorites && !effectiveArchived && !(libraryView && libraryFilter === "favorites") && !creating;

  const canCreate = !effectiveArchived && (!libraryView || onCreateLibrary !== undefined);
  const openCreateWorkspace = () => {
    setCreateKind("workspace");
    actions.openCreate();
  };
  const openCreateLibrary = () => {
    setCreateKind("library");
    actions.openCreate();
  };
  const activeCreateKind = libraryView ? "library" : createKind;
  const newLabel = libraryView ? t("frontends.overview.libraries.new") : t("frontends.overview.newWorkspace");
  const newButton = canCreate ? (
    <div className="flex items-center gap-2">
      {projectView && !effectiveFavorites && onCreateLibrary ? (
        <Button variant="secondary" onClick={openCreateLibrary} className="h-9">
          {t("frontends.overview.libraries.new")}
        </Button>
      ) : null}
      <Button ref={createButton} onClick={libraryView ? openCreateLibrary : openCreateWorkspace} className="h-9">
        {newLabel}
      </Button>
    </div>
  ) : null;
  const submitCreate = (name: string, projectId?: string | null) =>
    activeCreateKind === "library" && onCreateLibrary
      ? run("createLibrary", () => (projectId ? onCreateLibrary(name, projectId) : onCreateLibrary(name)))
      : run("create", () => (projectId ? onCreate(name, projectId) : onCreate(name)));

  const moveNoticeText = useMemo(() => {
    if (!moveNotice) return null;
    const targetName = moveNotice.toProjectId ? (projects.find((p) => p.id === moveNotice.toProjectId)?.name ?? moveNotice.toProjectId) : null;
    if (moveNotice.entries.length === 1) {
      const only = moveNotice.entries[0]!;
      return targetName
        ? t("frontends.overview.moveNotice.movedOne", { name: only.name, project: targetName })
        : t("frontends.overview.moveNotice.movedOneRoot", { name: only.name });
    }
    return targetName
      ? t("frontends.overview.moveNotice.movedMany", { count: moveNotice.entries.length, project: targetName })
      : t("frontends.overview.moveNotice.movedManyRoot", { count: moveNotice.entries.length });
  }, [moveNotice, projects, t]);

  return (
    <div
      ref={root}
      onPointerDown={onDragPointerDown}
      onClickCapture={onDragClickCapture}
      className={cn("flex h-full min-h-0 flex-col bg-bg text-fg", className)}
    >
      {showBrand || team || version || mcpPath || (language !== undefined && onLanguageChange !== undefined) || (theme !== undefined && onThemeChange !== undefined) ? (
        <OverviewHeader
          showBrand={showBrand}
          team={team}
          onOpenTeam={onOpenTeam}
          version={version}
          onOpenAbout={onOpenAbout}
          mcpPath={mcpPath}
          onOpenConnectAgent={onOpenConnectAgent}
          language={language}
          languages={languages}
          onLanguageChange={onLanguageChange}
          theme={theme}
          onThemeChange={onThemeChange}
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
      <Sidebar
        view={view}
        workspaces={workspaces}
        libraries={libraries}
        projects={projects}
        libraryCount={libraryCount}
        favoriteLibraryCount={favoriteLibraryCount}
        archivedLibraryCount={archivedLibraryCount}
        profile={profile}
        query={query}
        searchRef={searchRef}
        onQueryChange={setQuery}
        onViewChange={changeView}
        onOpen={onOpen}
        onCreateProject={onCreateProject}
        onSubmitProject={onSubmitProject ? (name) => run("project", () => onSubmitProject(name)) : undefined}
        onOpenImport={onImportWorkspace ? () => setImportOpen(true) : onOpenImport}
        onOpenConnectAgent={onOpenConnectAgent}
        onOpenProfile={onOpenProfile}
        newVersion={newVersion}
        onOpenNewVersion={onOpenNewVersion}
        onOpenSuggestion={onOpenSuggestion}
        xUrl={xUrl}
        youtubeUrl={youtubeUrl}
        onOpenSettings={onOpenSettings}
        onSignOut={onSignOut}
        community={community}
        onOpenCommunity={onOpenCommunity}
      />
      <main aria-labelledby={communityView ? undefined : headingId} aria-busy={(!communityView && loading) || undefined} className="flex min-w-0 flex-1 flex-col gap-6 overflow-auto px-10 py-7">
        {communityView ? renderCommunity?.(view) : (
        <>
        <div className="flex flex-col gap-3">
          {project ? (
            <Breadcrumb
              label={t("frontends.overview.path")}
              items={[{ label: t("frontends.overview.pathProjects"), onSelect: () => changeView(workspacesView) }, { label: project.name }]}
            />
          ) : null}
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className={cn("flex min-w-0 gap-3", archivedView ? (supportText ? "items-start" : "items-center") : "flex-col gap-2")}>
              {archivedView ? (
                <span aria-hidden="true" className="flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-muted">
                  <Archive className="size-4" />
                </span>
              ) : null}
              <div className="flex min-w-0 flex-col gap-1.5">
                <h1 id={headingId} className="truncate text-[28px] leading-tight font-bold tracking-tight">
                  {heading}
                </h1>
                {supportText ? <p className="max-w-xl text-base leading-[1.5] text-muted">{supportText}</p> : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {libraryView && !creating ? (
                <SegmentedControl
                  size="md"
                  aria-label={t("frontends.overview.libraries.filterLabel")}
                  value={libraryFilter}
                  onValueChange={(value) => {
                    if (value === "all" || value === "favorites") setLibraryFilter(value);
                  }}
                >
                  <SegmentedControlItem value="all">{t("frontends.overview.filter.all")}</SegmentedControlItem>
                  <SegmentedControlItem value="favorites">{t("frontends.overview.filter.favorites")}</SegmentedControlItem>
                </SegmentedControl>
              ) : null}
              {showFilter && !creating ? (
                <SegmentedControl
                  size="md"
                  aria-label={t("frontends.overview.filter.label")}
                  value={activeFilter}
                  onValueChange={(value) => {
                    if (value === "all" || value === "favorites" || value === "archived") changeFilter(value);
                  }}
                >
                  <SegmentedControlItem value="all">{t("frontends.overview.filter.all")}</SegmentedControlItem>
                  <SegmentedControlItem value="favorites">{t("frontends.overview.filter.favorites")}</SegmentedControlItem>
                  <SegmentedControlItem value="archived">{t("frontends.overview.filter.archived")}</SegmentedControlItem>
                </SegmentedControl>
              ) : null}
              {creating ? (
                <CreateForm
                  kind={activeCreateKind}
                  projects={projects}
                  defaultProjectId={project?.id ?? null}
                  onSubmit={async (name, projectId) => {
                    const ok = await submitCreate(name, projectId);
                    if (ok) closeCreate();
                    return ok;
                  }}
                  onCancel={closeCreate}
                />
              ) : (
                newButton
              )}
            </div>
          </div>
        </div>
        {error !== null ? (
          <NoticeCard
            variant="band"
            status="danger"
            role="alert"
            title={t("frontends.overview.states.listFail", { reason: error })}
            actions={
              onRetry ? (
                <Button size="sm" variant="secondary" onClick={onRetry}>
                  {t("frontends.overview.states.retry")}
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {failure ? <NoticeCard variant="band" status="danger" role="alert" title={failure} /> : null}
        {moveNotice && moveNoticeText ? (
          <NoticeCard
            variant="band"
            status="neutral"
            role="status"
            leading={<FolderInput aria-hidden="true" className="size-4 shrink-0 text-muted" />}
            title={moveNoticeText}
            closeLabel={t("frontends.overview.moveNotice.dismiss")}
            onClose={() => setMoveNotice(null)}
            actions={
              <Button size="sm" variant="secondary" onClick={() => void undoMove()}>
                {t("frontends.overview.moveNotice.undo")}
              </Button>
            }
          />
        ) : null}
        {selectedIds.size > 0 && canSelectOrDrag ? (
          <NoticeCard
            variant="band"
            status="info"
            role="region"
            aria-label={t("frontends.overview.selection.count", { count: selectedIds.size })}
            leading={<Check aria-hidden="true" className="size-4 shrink-0" />}
            title={t("frontends.overview.selection.count", { count: selectedIds.size })}
            actions={
              <>
                <Menu pendingAnnouncement={t("common.working")}>
                  <MenuTrigger
                    render={
                      <Button size="sm" variant="secondary">
                        {t("frontends.overview.selection.moveToProject")}
                        <ChevronDown aria-hidden="true" className="size-3.5" />
                      </Button>
                    }
                  />
                  <MenuContent align="end" className="w-56">
                    <MenuItem onSelect={() => void moveWorkspaces([...selectedIds], null, true)}>
                      {t("frontends.overview.card.noProject")}
                    </MenuItem>
                    {projects.map((entry) => (
                      <MenuItem key={entry.id} onSelect={() => void moveWorkspaces([...selectedIds], entry.id, true)}>
                        {entry.name}
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>
                <Button size="sm" variant="ghost" onClick={clearSelection}>
                  {t("frontends.overview.selection.clear")}
                </Button>
              </>
            }
          />
        ) : null}
        {loading ? (
          <div role="status" aria-label={t("frontends.overview.states.loadingList")} className={gridClasses}>
            {[0, 1, 2].map((index) => (
              <div key={index} className="overflow-hidden rounded-xl border border-line bg-panel">
                <Skeleton className="h-42 rounded-none" />
                <div className="flex flex-col gap-2 p-3.5">
                  <Skeleton className="h-3 w-36" />
                  <Skeleton className="h-2.5 w-24" />
                </div>
              </div>
            ))}
            <Spinner className="sr-only" />
          </div>
        ) : null}
        {showList && libraryView ? (
          <ul aria-label={t("frontends.overview.libraries.list")} className={gridClasses}>
            {visibleLibraries.map((library) => libraryCard(library, true))}
          </ul>
        ) : null}
        {showList && !libraryView && visible.length > 0 ? (
          <div className="flex flex-col gap-3">
            {(effectiveArchived && archivedLibraries.length > 0) || (effectiveFavorites && favoriteLibraries.length > 0) || activeProjectLibraries.length > 0 ? (
              <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.overview.title")}</h2>
            ) : null}
            <ul aria-label={t("frontends.overview.list")} className={gridClasses}>
              {visible.map((workspace) => (
                <WorkspaceItem
                  key={workspace.id}
                  workspace={workspace}
                  projects={projects}
                  preview={renderPreview?.(workspace)}
                  showOpenedAt={recentView}
                  selected={selectedIds.has(workspace.id)}
                  selectionActive={selectedIds.size > 0}
                  dragging={draggingIds.has(workspace.id)}
                  now={nowProp}
                  buttons={buttons}
                  onOpen={onOpen}
                  onToggleSelect={selectHandler}
                  onRename={renameCard}
                  onRequestDelete={requestDelete}
                  onArchive={archiveCard}
                  onRestore={restoreCard}
                  onToggleFavorite={favoriteHandler}
                  onPickCover={pickCover}
                  onDropCover={dropCover}
                  onRemoveCover={removeCover}
                  onMove={moveCard}
                  onExportRaw={exportRawHandler}
                />
              ))}
            </ul>
          </div>
        ) : null}
        {showList && activeProjectLibraries.length > 0 ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.overview.libraries.projectSectionTitle")}</h2>
              {project ? <span className="text-xs text-muted">{t("frontends.overview.libraries.projectSectionHint", { project: project.name })}</span> : null}
            </div>
            <ul aria-label={t("frontends.overview.libraries.list")} className={gridClasses}>
              {activeProjectLibraries.map((library) => libraryCard(library, false))}
            </ul>
          </div>
        ) : null}
        {showList && favoriteLibraries.length > 0 ? (
          <div className="flex flex-col gap-3">
            {effectiveFavorites && visible.length > 0 ? (
              <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.overview.libraries.title")}</h2>
            ) : null}
            <ul aria-label={t("frontends.overview.libraries.favoritesList")} className={gridClasses}>
              {favoriteLibraries.map((library) => libraryCard(library, !projectView))}
            </ul>
          </div>
        ) : null}
        {showList && archivedLibraries.length > 0 ? (
          <div className="flex flex-col gap-3">
            {effectiveArchived && visible.length > 0 ? (
              <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.overview.libraries.title")}</h2>
            ) : null}
            <ul aria-label={t("frontends.overview.libraries.archivedList")} className={gridClasses}>
              {archivedLibraries.map((library) => libraryCard(library, !projectView))}
            </ul>
          </div>
        ) : null}
        {!loading && count === 0 && error === null ? (
          <EmptyState
            illustration={<EmptyIllustration kind={emptyIllustration} />}
            title={emptyTitle}
            description={emptyDescription}
            action={showEmptyAction && canCreate ? <Button onClick={libraryView ? openCreateLibrary : openCreateWorkspace}>{newLabel}</Button> : undefined}
          />
        ) : null}
        <input
          ref={coverInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          aria-label={t("frontends.overview.card.coverInput")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            const id = coverFor.current;
            if (file && id) void run("cover", () => onChangeCover(id, file));
          }}
        />
        </>
        )}
      </main>
      </div>
      {deleting ? (
        <DeleteDialog
          workspace={deleting}
          requireName={confirmDeleteByName}
          finalFocus={() => buttons.current.get(deleting.id) ?? createButton.current ?? searchRef.current}
          onCancel={() => {
            if (!confirmed.current) pendingFocus.current = null;
            confirmed.current = false;
            actions.cancelDelete();
          }}
          onConfirm={async (id) => {
            confirmed.current = true;
            await confirmDelete(id);
          }}
        />
      ) : null}
      {importOpen && onImportWorkspace ? (
        <OverviewImportDialog
          open
          onOpenChange={setImportOpen}
          projects={projects}
          defaultProjectId={project?.id ?? null}
          onImport={onImportWorkspace}
        />
      ) : null}
    </div>
  );
}
