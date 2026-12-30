import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { Archive, Briefcase, ChevronsUpDown, Clock, Download, ExternalLink, Globe, Layers, Library, Lightbulb, LogOut, Network, Plug, Plus, Settings, Star, Upload } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui/avatar";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { NavItem } from "@/components/ui/nav-item";
import { Profile } from "@/components/ui/profile";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeader } from "@/components/ui/section-header";
import { Tooltip } from "@/components/ui/tooltip";
import { TextField } from "@/components/ui/text-field";
import { cn, focusRing } from "@/lib/utils";
import { favoriteWorkspacesCount, recentWorkspacesCount, sameView } from "./model";
import { rootDropId } from "./use-workspace-drag";
import type { ActionResult, CommunityStatus, LibraryEntry, OverviewProfile, OverviewView, ProjectEntry, WorkspaceEntry } from "./types";

const dropTargetClasses = "rounded-lg transition-colors motion-reduce:transition-none data-[drop-target=true]:bg-drop-active data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-select";

export type SidebarProps = {
  view: OverviewView;
  workspaces: readonly WorkspaceEntry[];
  libraries?: readonly LibraryEntry[];
  projects: readonly ProjectEntry[];
  libraryCount?: number;
  /** Favorited libraries, counted under Favorites with the favorited workspaces. */
  favoriteLibraryCount?: number;
  /** Archived libraries, counted under Archived with the archived workspaces. */
  archivedLibraryCount?: number;
  profile?: OverviewProfile;
  query: string;
  searchRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  onViewChange: (view: OverviewView) => void;
  onOpen: (id: string) => void;
  onCreateProject?: () => void;
  onSubmitProject?: (name: string) => Promise<boolean>;
  onOpenImport?: () => void;
  onOpenConnectAgent?: () => void;
  onOpenProfile?: () => void;
  newVersion?: string | null;
  onOpenNewVersion?: () => void;
  onOpenSuggestion?: () => void;
  xUrl?: string;
  youtubeUrl?: string;
  onOpenSettings?: () => void;
  onSignOut?: () => ActionResult;
  community?: { explore: CommunityStatus; federation: CommunityStatus };
  onOpenCommunity?: (feature: "explore" | "federation") => void;
};

export function Sidebar({
  view,
  workspaces,
  libraries = [],
  projects,
  libraryCount,
  favoriteLibraryCount = 0,
  archivedLibraryCount = 0,
  profile,
  query,
  searchRef,
  onQueryChange,
  onViewChange,
  onOpen,
  onCreateProject,
  onSubmitProject,
  onOpenImport,
  onOpenConnectAgent,
  onOpenProfile,
  newVersion,
  onOpenNewVersion,
  onOpenSuggestion,
  xUrl,
  youtubeUrl,
  onOpenSettings,
  onSignOut,
  community,
  onOpenCommunity,
}: SidebarProps) {
  const { t } = useTranslation();
  const formatForDisplay = useFormatForDisplay();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(view.kind === "project" ? [view.id] : []));
  const [projectName, setProjectName] = useState<string | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const plusButton = useRef<HTMLButtonElement>(null);
  const closeProjectForm = () => {
    setProjectName(null);
    requestAnimationFrame(() => plusButton.current?.focus());
  };
  const submitProject = async (event: FormEvent) => {
    event.preventDefault();
    const name = (projectName ?? "").trim();
    if (!onSubmitProject || savingProject) return;
    if (!name) return closeProjectForm();
    setSavingProject(true);
    const ok = await onSubmitProject(name);
    setSavingProject(false);
    if (ok) closeProjectForm();
  };
  const onProjectKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") closeProjectForm();
  };
  const settingsAction = onOpenSettings ?? onOpenProfile;
  const showSettings = settingsAction !== undefined;
  const hasProfileMenu = Boolean(profile && (onOpenConnectAgent || onOpenImport || settingsAction || onSignOut));
  const showUtilitySettings = !profile && showSettings;
  const showFooter = Boolean((!profile && (onOpenConnectAgent || onOpenImport || showSettings)) || (newVersion && onOpenNewVersion) || profile);
  const settingsButton = settingsAction ? (
    <Tooltip content={t("frontends.overview.sidebar.settingsShortcut")} side="top">
      <IconButton size="xs" aria-label={t("frontends.overview.sidebar.settings")} aria-keyshortcuts="Control+Comma" onClick={settingsAction}>
        <Settings aria-hidden="true" />
      </IconButton>
    </Tooltip>
  ) : null;
  const live = workspaces.filter((workspace) => workspace.archived !== true);
  const liveLibraries = libraries.filter((library) => library.archived !== true);
  const recentCount = recentWorkspacesCount(workspaces);
  const favoritesCount = favoriteWorkspacesCount(workspaces) + favoriteLibraryCount;
  const archivedCount = workspaces.length - live.length + archivedLibraryCount;
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <aside aria-label={t("frontends.overview.sidebar.label")} className="flex w-64 shrink-0 flex-col border-e border-line bg-panel">
      <div className="flex flex-col gap-0.5 px-2.5 pt-3 pb-2">
        <SearchField
          ref={searchRef}
          aria-label={t("frontends.overview.sidebar.search")}
          placeholder={t("frontends.overview.sidebar.search")}
          shortcut={formatForDisplay("Mod+K", { parts: true })}
          clearLabel={t("frontends.overview.sidebar.clearSearch")}
          value={query}
          onValueChange={onQueryChange}
          className="mb-1.5"
        />
        <div data-project-drop-id={rootDropId} className={dropTargetClasses}>
          <NavItem
            icon={<Layers />}
            label={t("frontends.overview.sidebar.workspaces")}
            trailing={live.length}
            active={view.kind === "workspaces"}
            onClick={() => onViewChange({ kind: "workspaces" })}
          />
        </div>
        <NavItem
          icon={<Clock />}
          label={t("frontends.overview.sidebar.recent")}
          trailing={recentCount}
          active={view.kind === "recent"}
          onClick={() => onViewChange({ kind: "recent" })}
        />
        <NavItem
          icon={<Star />}
          label={t("frontends.overview.sidebar.favorites")}
          trailing={favoritesCount}
          active={view.kind === "favorites"}
          onClick={() => onViewChange({ kind: "favorites" })}
        />
        {libraryCount !== undefined ? (
          <div data-project-drop-id={rootDropId} className={dropTargetClasses}>
            <NavItem
              icon={<Library />}
              label={t("frontends.overview.sidebar.libraries")}
              trailing={libraryCount}
              active={view.kind === "libraries"}
              onClick={() => onViewChange({ kind: "libraries" })}
            />
          </div>
        ) : null}
        <NavItem
          icon={<Archive />}
          label={t("frontends.overview.sidebar.archived")}
          trailing={archivedCount}
          active={view.kind === "archived"}
          onClick={() => onViewChange({ kind: "archived" })}
        />
      </div>
      <div className="border-t border-line" />
      <SectionHeader
        title={t("frontends.overview.sidebar.projects")}
        headingLevel={2}
        actions={
          onCreateProject || onSubmitProject ? (
            <Tooltip content={t("frontends.overview.sidebar.newProject")} side="bottom">
              <IconButton
                ref={plusButton}
                size="xs"
                aria-label={t("frontends.overview.sidebar.newProject")}
                onClick={() => {
                  onCreateProject?.();
                  if (onSubmitProject) setProjectName("");
                }}
              >
                <Plus aria-hidden="true" />
              </IconButton>
            </Tooltip>
          ) : undefined
        }
      />
      {projectName !== null ? (
        <form className="px-2.5 pb-2" onSubmit={submitProject} onKeyDown={onProjectKey}>
          <TextField
            autoFocus
            aria-label={t("frontends.overview.sidebar.projectName")}
            placeholder={t("frontends.overview.sidebar.projectName")}
            value={projectName}
            onValueChange={setProjectName}
            maxLength={120}
            autoComplete="off"
            disabled={savingProject}
            className="h-8 text-sm"
          />
        </form>
      ) : null}
      <ScrollArea className="min-h-0 shrink">
        <nav aria-label={t("frontends.overview.sidebar.projectList")} className="flex flex-col gap-0.5 px-2.5 pb-2">
          {projects.map((project) => {
            const inside = live.filter((workspace) => workspace.projectId === project.id);
            const insideLibraries = liveLibraries.filter((library) => library.projectId === project.id);
            const expanded = open.has(project.id);
            return (
              <div key={project.id} className="flex flex-col gap-0.5">
                <div data-project-drop-id={project.id} className={dropTargetClasses}>
                  <NavItem
                    icon={<Briefcase />}
                    label={project.name}
                    trailing={inside.length + insideLibraries.length}
                    expanded={expanded}
                    active={sameView(view, { kind: "project", id: project.id })}
                    onClick={() => {
                      toggle(project.id);
                      onViewChange({ kind: "project", id: project.id });
                    }}
                  />
                </div>
                {expanded
                  ? (
                    <>
                      {inside.map((workspace) => (
                        <NavItem key={workspace.id} level={1} icon={<Layers />} label={workspace.name} onClick={() => onOpen(workspace.id)} />
                      ))}
                      {insideLibraries.map((library) => (
                        <NavItem key={library.id} level={1} icon={<Library />} label={library.name} onClick={() => onOpen(library.id)} />
                      ))}
                    </>
                  )
                  : null}
              </div>
            );
          })}
        </nav>
      </ScrollArea>
      <div className="border-t border-line" />
      <SectionHeader title={t("frontends.overview.sidebar.community")} headingLevel={2} />
      <div className="flex flex-col gap-0.5 px-2.5 pb-2">
        <CommunityItem
          icon={<Globe />}
          label={t("frontends.overview.sidebar.explore")}
          status={community?.explore ?? "soon"}
          active={view.kind === "explore"}
          onClick={onOpenCommunity ? () => (community?.explore === "on" ? onViewChange({ kind: "explore" }) : onOpenCommunity("explore")) : undefined}
        />
        <CommunityItem
          icon={<Network />}
          label={t("frontends.overview.sidebar.federations")}
          status={community?.federation ?? "soon"}
          active={view.kind === "federations"}
          onClick={onOpenCommunity ? () => (community?.federation === "on" ? onViewChange({ kind: "federations" }) : onOpenCommunity("federation")) : undefined}
          feminine
        />
        {onOpenSuggestion ? <NavItem icon={<Lightbulb />} label={t("frontends.overview.sidebar.suggest")} onClick={onOpenSuggestion} /> : null}
        {xUrl ? (
          <NavItem
            render={<a href={xUrl} target="_blank" rel="noopener noreferrer" />}
            icon={<XMarkIcon />}
            label={t("frontends.overview.sidebar.socialX")}
            aria-label={t("frontends.overview.sidebar.socialXLabel")}
            trailing={<ExternalLink aria-hidden="true" className="size-3.5" />}
          />
        ) : null}
        {youtubeUrl ? (
          <NavItem
            render={<a href={youtubeUrl} target="_blank" rel="noopener noreferrer" />}
            icon={<YouTubeMarkIcon />}
            label={t("frontends.overview.sidebar.socialYouTube")}
            aria-label={t("frontends.overview.sidebar.socialYouTubeLabel")}
            trailing={<ExternalLink aria-hidden="true" className="size-3.5" />}
          />
        ) : null}
      </div>
      <div className="flex-1" />
      {showFooter ? (
        <div className="flex flex-col gap-1.5 border-t border-line px-2.5 py-2">
          {!profile && onOpenConnectAgent ? <NavItem icon={<Plug />} label={t("frontends.overview.sidebar.connectAgent")} onClick={onOpenConnectAgent} /> : null}
          {!profile && onOpenImport ? <NavItem icon={<Upload />} label={t("frontends.overview.sidebar.importFiles")} onClick={onOpenImport} /> : null}
          {newVersion && onOpenNewVersion ? (
            <NavItem
              icon={<Download />}
              label={t("frontends.overview.sidebar.newVersion")}
              aria-label={t("frontends.overview.sidebar.newVersionLabel", { version: newVersion })}
              trailing={newVersion}
              onClick={onOpenNewVersion}
            />
          ) : null}
          {profile ? (
            hasProfileMenu ? (
              <Menu pendingAnnouncement={t("common.working")}>
                <MenuTrigger
                  className={cn(
                    "group w-full cursor-pointer rounded-lg text-start transition-colors motion-reduce:transition-none hover:bg-surface data-[open]:bg-surface data-[open]:ring-1 data-[open]:ring-select",
                    focusRing,
                  )}
                >
                  <span className="sr-only">{t("frontends.overview.sidebar.profileMenu", { name: profile.name })}</span>
                  <Profile
                    aria-hidden="true"
                    name={profile.name}
                    detail={profile.detail}
                    avatar={<Avatar initials={profile.initials} tone="select-pill" />}
                    trailing={<ChevronsUpDown aria-hidden="true" className="size-4 text-muted transition-colors group-hover:text-fg group-data-[open]:text-fg" />}
                  />
                </MenuTrigger>
                <MenuContent side="top" align="start" sideOffset={6}>
                  {onOpenConnectAgent ? (
                    <MenuItem icon={<Plug aria-hidden="true" />} onSelect={onOpenConnectAgent}>
                      {t("frontends.overview.sidebar.connectAgent")}
                    </MenuItem>
                  ) : null}
                  {onOpenImport ? (
                    <MenuItem icon={<Upload aria-hidden="true" />} onSelect={onOpenImport}>
                      {t("frontends.overview.sidebar.importFiles")}
                    </MenuItem>
                  ) : null}
                  {settingsAction ? (
                    <MenuItem icon={<Settings aria-hidden="true" />} shortcut="mod+," onSelect={settingsAction}>
                      {t("frontends.overview.sidebar.settings")}
                    </MenuItem>
                  ) : null}
                  {onSignOut && (onOpenConnectAgent || onOpenImport || settingsAction) ? <MenuSeparator /> : null}
                  {onSignOut ? (
                    <MenuItem destructive icon={<LogOut aria-hidden="true" />} onSelect={() => void onSignOut()}>
                      {t("frontends.overview.sidebar.signOut")}
                    </MenuItem>
                  ) : null}
                </MenuContent>
              </Menu>
            ) : (
              <Profile
                name={profile.name}
                detail={profile.detail}
                avatar={<Avatar initials={profile.initials} tone="select-pill" />}
              />
            )
          ) : null}
          {showUtilitySettings ? (
            <div className="flex items-center justify-end px-1">{settingsButton}</div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

/** Explore or Federations in the sidebar: the trailing text says whether it is on; "soon" items are disabled. */
function CommunityItem({ icon, label, status, active, onClick, feminine = false }: { icon: ReactNode; label: string; status: CommunityStatus; active: boolean; onClick?: () => void; feminine?: boolean }) {
  const { t } = useTranslation();
  const soon = status === "soon" || onClick === undefined;
  const trailing = soon ? t("frontends.overview.sidebar.soon") : t(`frontends.overview.sidebar.community${status === "on" ? "On" : "Off"}${feminine ? "F" : ""}`);
  return <NavItem icon={icon} label={label} trailing={trailing} active={active} disabled={soon} onClick={soon ? undefined : onClick} />;
}

function XMarkIcon() {
  return (
    <svg viewBox="-1 -1 26 26" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function YouTubeMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M21.582 6.186a2.506 2.506 0 0 0-1.768-1.768C18.254 4 12 4 12 4s-6.254 0-7.814.418c-.86.23-1.538.908-1.768 1.768C2 7.746 2 12 2 12s0 4.254.418 5.814c.23.86.908 1.538 1.768 1.768C5.746 20 12 20 12 20s6.254 0 7.814-.418a2.506 2.506 0 0 0 1.768-1.768C22 16.254 22 12 22 12s0-4.254-.418-5.814ZM10 15.464V8.536L16 12l-6 3.464Z"
      />
    </svg>
  );
}
