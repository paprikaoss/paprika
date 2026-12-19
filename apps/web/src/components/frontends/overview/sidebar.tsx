import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { Archive, Briefcase, ChevronsUpDown, Clock, Download, Globe, Languages, Layers, Library, Lightbulb, LogOut, Network, Plug, Plus, Settings, Star, Upload } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui/avatar";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { NavItem } from "@/components/ui/nav-item";
import { Profile } from "@/components/ui/profile";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeader } from "@/components/ui/section-header";
import { ThemeSwitch } from "@/components/ui/theme-switch";
import { Tooltip } from "@/components/ui/tooltip";
import { TextField } from "@/components/ui/text-field";
import { cn, focusRing } from "@/lib/utils";
import { favoriteWorkspacesCount, recentWorkspacesCount, sameView } from "./model";
import { rootDropId } from "./use-workspace-drag";
import type { ActionResult, CommunityStatus, OverviewLanguage, OverviewProfile, OverviewTheme, OverviewView, ProjectEntry, WorkspaceEntry } from "./types";

const dropTargetClasses = "rounded-lg transition-colors motion-reduce:transition-none data-[drop-target=true]:bg-drop-active data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-select";

export type SidebarProps = {
  view: OverviewView;
  workspaces: readonly WorkspaceEntry[];
  projects: readonly ProjectEntry[];
  libraryCount?: number;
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
  theme?: OverviewTheme;
  onThemeChange?: (theme: OverviewTheme) => void;
  language?: string;
  languages?: readonly OverviewLanguage[];
  onLanguageChange?: (language: string) => void;
  version?: string;
  onOpenAbout?: () => void;
  newVersion?: string | null;
  onOpenNewVersion?: () => void;
  onOpenSuggestion?: () => void;
  onOpenSettings?: () => void;
  onSignOut?: () => ActionResult;
  community?: { explore: CommunityStatus; federation: CommunityStatus };
  onOpenCommunity?: (feature: "explore" | "federation") => void;
};

export function Sidebar({
  view,
  workspaces,
  projects,
  libraryCount,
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
  theme,
  onThemeChange,
  language,
  languages,
  onLanguageChange,
  version,
  onOpenAbout,
  newVersion,
  onOpenNewVersion,
  onOpenSuggestion,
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
  const options: readonly OverviewLanguage[] = languages ?? [
    { value: "en", label: t("language.en"), short: "EN" },
    { value: "pt-BR", label: t("language.pt-BR"), short: "PT" },
  ];
  const short = language === undefined ? "" : (options.find((option) => option.value === language)?.short ?? language.slice(0, 2).toUpperCase());
  const showLanguage = language !== undefined && onLanguageChange !== undefined;
  const showTheme = theme !== undefined && onThemeChange !== undefined;
  const showVersion = version !== undefined && onOpenAbout !== undefined;
  const settingsAction = onOpenSettings ?? onOpenProfile;
  const showSettings = settingsAction !== undefined;
  const hasProfileMenu = Boolean(profile && (onOpenConnectAgent || onOpenImport || settingsAction || onSignOut));
  const showUtilitySettings = !profile && showSettings;
  const settingsButton = settingsAction ? (
    <Tooltip content={t("frontends.overview.sidebar.settingsShortcut")} side="top">
      <IconButton size="xs" aria-label={t("frontends.overview.sidebar.settings")} aria-keyshortcuts="Control+Comma" onClick={settingsAction}>
        <Settings aria-hidden="true" />
      </IconButton>
    </Tooltip>
  ) : null;
  const live = workspaces.filter((workspace) => workspace.archived !== true);
  const recentCount = recentWorkspacesCount(workspaces);
  const favoritesCount = favoriteWorkspacesCount(workspaces);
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
          <NavItem
            icon={<Library />}
            label={t("frontends.overview.sidebar.libraries")}
            trailing={libraryCount}
            active={view.kind === "libraries"}
            onClick={() => onViewChange({ kind: "libraries" })}
          />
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
            const expanded = open.has(project.id);
            return (
              <div key={project.id} className="flex flex-col gap-0.5">
                <div data-project-drop-id={project.id} className={dropTargetClasses}>
                  <NavItem
                    icon={<Briefcase />}
                    label={project.name}
                    trailing={inside.length}
                    expanded={expanded}
                    active={sameView(view, { kind: "project", id: project.id })}
                    onClick={() => {
                      toggle(project.id);
                      onViewChange({ kind: "project", id: project.id });
                    }}
                  />
                </div>
                {expanded
                  ? inside.map((workspace) => (
                      <NavItem key={workspace.id} level={1} icon={<Layers />} label={workspace.name} onClick={() => onOpen(workspace.id)} />
                    ))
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
      </div>
      <div className="flex-1" />
      {onOpenConnectAgent || onOpenImport || profile || showLanguage || showTheme || showVersion || showSettings || onSignOut ? (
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
                  aria-label={t("frontends.overview.sidebar.profileMenu", { name: profile.name })}
                  className={cn(
                    "group w-full cursor-pointer rounded-lg text-start transition-colors motion-reduce:transition-none hover:bg-surface data-[open]:bg-surface data-[open]:ring-1 data-[open]:ring-select",
                    focusRing,
                  )}
                >
                  <Profile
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
          {showLanguage || showTheme || showVersion || showUtilitySettings ? (
            <div className="flex items-center justify-between gap-2 px-1">
              {showLanguage ? (
                <Menu pendingAnnouncement={t("common.working")}>
                  <MenuTrigger
                    aria-label={t("frontends.overview.sidebar.languageCurrent", { code: short })}
                    className={cn("inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-panel px-2.5 text-xs font-semibold text-muted hover:bg-surface", focusRing)}
                  >
                    <Languages aria-hidden="true" className="size-3.5" />
                    {short}
                  </MenuTrigger>
                  <MenuContent align="start">
                    <MenuRadioGroup value={language} onValueChange={(next) => typeof next === "string" && onLanguageChange(next)}>
                      {options.map((option) => (
                        <MenuRadioItem key={option.value} value={option.value}>
                          {option.label}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuContent>
                </Menu>
              ) : (
                <span />
              )}
              {showVersion ? (
                <button
                  type="button"
                  aria-label={t("frontends.overview.sidebar.versionLabel", { version })}
                  onClick={onOpenAbout}
                  className={cn("shrink-0 cursor-pointer rounded-sm px-1 text-xs font-semibold whitespace-nowrap text-muted underline-offset-2 hover:text-fg hover:underline", focusRing)}
                >
                  {t("frontends.overview.sidebar.version", { version: (version ?? "").split("+", 1)[0] ?? "" })}
                </button>
              ) : null}
              {showTheme ? (
                <ThemeSwitch
                  compact
                  value={theme}
                  onValueChange={onThemeChange}
                  labels={{ label: t("theme.label"), system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
                />
              ) : null}
              {showUtilitySettings ? settingsButton : null}
            </div>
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
