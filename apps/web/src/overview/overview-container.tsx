import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ConnectAgentDialog } from "@/components/frontends/connect-agent";
import { Overview, type OverviewImportInput, type OverviewTeam, type OverviewView } from "@/components/frontends/overview";
import { initialsOf } from "@/components/frontends/settings";
import { BrandPattern } from "@/components/ui/brand-pattern";
import { SuggestionDialog, type SuggestionEnvironment } from "@/components/frontends/suggestion";
import { AboutDialog, shownUpdate, UpdateDialog } from "@/components/frontends/update-notice";
import { headerTeam, toTeamStatus } from "@/adapters/team";
import { toVersionInfo } from "@/adapters/version";
import { toLibraryEntries } from "@/adapters/libraries";
import { toProjectEntries, toWorkspaceEntries } from "@/adapters/workspaces";
import { errorText } from "@/data/api";
import { showStatusToast } from "@/lib/notify";
import { useLive, useLiveClient, type LiveClient } from "@/data/live";
import { useLibraries, useLibraryActions } from "@/data/queries/libraries";
import { fetchRawWorkspace, openWorkspace, useWorkspaceActions, useWorkspaces, useWorkspacesFollow, type PreviewShape } from "@/data/queries/workspaces";
import { useVersion, useVersionActions } from "@/data/queries/version";
import { useDesktopUpdater } from "@/data/desktop-updater";
import { defaultMcpPath, isOwnerSignedIn, mcpEndpoint, settingsTeamQuery, teamStatusKey, useAuthState, useBackupActions, useSettingsActions } from "@/data/queries/auth";
import { paprikaRepository } from "@/lib/issue-url";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { usePersistedState } from "@/lib/use-persisted-state";
import { agentParts } from "@/lib/user-agent";
import { useThemePreference } from "@/lib/use-theme-preference";
import { RegionProfiler } from "@/perf";
import { readDesktopChrome } from "@/routes/-desktop-frame";
import { ConsentDialog, ExplorePage, FederationsPage } from "@/components/frontends/community";
import { toCommunityStatus, toExploreAnnounced, toExploreCards, toExploreInfo, toFederationInfo, toPublishableLibraries } from "@/adapters/community";
import { useCommunity, useCommunityActions, useExplore, type CommunityFeature } from "@/data/queries/community";
import { coverBody } from "./cover-image";
import { previewFor } from "./workspace-preview";
import { showOpenFailure } from "./open-failure";
import { OverviewNotice } from "./overview-notice";
import { openWithTransition } from "./open-transition";
import { type OpenTransitionMode, readOpenTransitionMode } from "./open-transition-mode";

const librariesView = { kind: "libraries" } as const;
const paprikaXUrl = "https://x.com/paprikaoss";
const paprikaYouTubeUrl = "https://www.youtube.com/@paprikaoss";

function openTransitionMode(): OpenTransitionMode {
  return readOpenTransitionMode();
}

/** Resolves `true` once the live store shows workspace `id`, `false` after `ms` or when the server refuses the `view`. */
function documentShown(client: LiveClient, id: string, view: Promise<void>, ms: number): Promise<boolean> {
  const shown = () => client.store.state.doc?.id === id;
  if (shown()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (value: boolean) => {
      clearTimeout(timer);
      sub.unsubscribe();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), ms);
    const sub = client.store.subscribe(() => {
      if (shown()) finish(true);
    });
    view.catch(() => finish(false));
  });
}

/** Resolves once the canvas route (its opening state or the editor) is in the DOM, or after `ms`. */
function routeCommitted(ms: number): Promise<void> {
  const until = performance.now() + ms;
  return new Promise((resolve) => {
    const check = () => {
      if (document.querySelector("[data-workspace-route]") || performance.now() >= until) resolve();
      else setTimeout(check, 16);
    };
    check();
  });
}

const skipCodec = { parse: (raw: string) => raw, serialize: (value: string) => value };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * `/`: the workspaces the server lists (active and archived in one list, the frontend filters by view and search),
 * the folders as projects, and every action of the cards. It never reads the live document: the list follows the
 * server through `useWorkspacesFollow`, which renders nothing, so a stream of deltas does not touch the grid.
 */
export type OverviewContainerProps = { /** `/?view=libraries`: start on the libraries. */ initialView?: "libraries" };

export function OverviewContainer({ initialView }: OverviewContainerProps = {}) {
  const { t, i18n } = useTranslation();
  const [theme, setTheme] = useThemePreference();
  const navigate = useNavigate();
  const query = useWorkspaces();
  const actions = useWorkspaceActions();
  useWorkspacesFollow();
  // Back on `/` the socket follows the active workspace again (not the last one seen in the editor).
  const live = useLiveClient();
  useEffect(() => {
    live.view(null).catch(() => {});
  }, [live]);
  const workspaces = useMemo(() => toWorkspaceEntries(query.data?.workspaces ?? []), [query.data]);
  const librariesQuery = useLibraries();
  const libraryActions = useLibraryActions();
  const libraries = useMemo(() => toLibraryEntries(librariesQuery.data ?? []), [librariesQuery.data]);
  const folders = query.data?.folders;
  const projects = useMemo(() => toProjectEntries(folders ?? []), [folders]);
  const previews = useMemo(() => {
    const map = new Map<string, readonly PreviewShape[]>();
    for (const workspace of query.data?.workspaces ?? []) if (workspace.preview?.length) map.set(workspace.id, workspace.preview);
    for (const library of librariesQuery.data ?? []) if (library.preview?.length) map.set(library.id, library.preview);
    return map;
  }, [query.data, librariesQuery.data]);
  const renderPreview = useCallback(
    (workspace: { id: string }): ReactNode => {
      const shapes = previews.get(workspace.id);
      return shapes ? previewFor(shapes) : undefined;
    },
    [previews],
  );
  const { refetch } = query;
  const refetchLibraries = librariesQuery.refetch;
  const onRetry = useCallback(() => {
    void refetch();
    void refetchLibraries();
  }, [refetch, refetchLibraries]);

  const [opening, setOpening] = useState(false);
  const transitionMode = useRef<OpenTransitionMode | null>(null);
  const inFlight = useRef<{ id: string; navigated: boolean } | null>(null);
  const onOpen = useCallback(
    (id: string) => {
      const pending = inFlight.current;
      // A second press on the way to the canvas is the same request. Once the route was asked for, another card means the
      // person came back before the canvas showed (the overview stays mounted while the route loads): that one opens.
      if (pending && (!pending.navigated || pending.id === id)) return;
      const current = { id, navigated: false };
      inFlight.current = current;
      openWorkspace(id).catch((error: unknown) => showOpenFailure(t, error));
      const view = live.view(id);
      view.catch(() => {});
      const root = document.documentElement;
      const start = typeof document.startViewTransition === "function" ? (update: () => Promise<void>) => document.startViewTransition(update) : null;
      void openWithTransition({
        startViewTransition: start,
        mode: (transitionMode.current ??= openTransitionMode()),
        reducedMotion: prefersReducedMotion(),
        root,
        card: document.querySelector<HTMLElement>(`[data-workspace-id="${CSS.escape(id)}"]`),
        ready: (ms) => documentShown(live, id, view, ms),
        navigate: () => {
          current.navigated = true;
          return navigate({ to: "/w/$workspaceId", params: { workspaceId: id } });
        },
        committed: routeCommitted,
        showPattern: () => setOpening(true),
        now: () => performance.now(),
        sleep,
      }).finally(() => {
        if (inFlight.current === current) inFlight.current = null;
      });
    },
    [live, navigate, t],
  );
  const onCreate = useCallback(
    async (name: string, projectId?: string | null) => onOpen((await actions.create(name, projectId)).id),
    [actions, onOpen],
  );
  const onImportWorkspace = useCallback(
    async (input: OverviewImportInput) => {
      const folderId = input.projectId ?? null;
      const payload =
        input.kind === "document"
          ? { kind: "document" as const, document: input.document, ...(input.name ? { name: input.name } : {}), ...(folderId ? { folderId } : {}) }
          : input.kind === "svg"
            ? { kind: "svg" as const, svg: input.svg, ...(input.name ? { name: input.name } : {}), ...(folderId ? { folderId } : {}) }
            : { kind: "html" as const, html: input.html, ...(input.name ? { name: input.name } : {}), ...(folderId ? { folderId } : {}) };
      const created = await actions.importWorkspace(payload);
      onOpen(created.workspace.id);
    },
    [actions, onOpen],
  );
  const onExportRaw = useCallback(async (id: string, name: string) => {
    const blob = await fetchRawWorkspace(id);
    const safe = name.trim().replace(/[^a-zA-Z0-9._-]+/g, "-") || id;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${safe}.paprika.json`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, []);
  const onCreateLibrary = useCallback(
    async (name: string, projectId?: string | null) => onOpen((await libraryActions.create(name, projectId)).id),
    [libraryActions, onOpen],
  );
  const onRename = useCallback((id: string, name: string) => actions.rename(id, name), [actions]);
  const onDelete = useCallback((id: string) => actions.remove(id), [actions]);
  const onArchive = useCallback((id: string) => actions.archive(id), [actions]);
  const onRestore = useCallback((id: string) => actions.unarchive(id), [actions]);
  const libraryIds = useMemo(() => new Set((librariesQuery.data ?? []).map((library) => library.id)), [librariesQuery.data]);
  const libraryIdsRef = useRef(libraryIds);
  libraryIdsRef.current = libraryIds;
  const onToggleFavorite = useCallback(
    (id: string, favorited: boolean) => (libraryIdsRef.current.has(id) ? libraryActions.favorite(id, favorited) : actions.favorite(id, favorited)),
    [actions, libraryActions],
  );
  const onChangeCover = useCallback(
    async (id: string, file: File | null) => {
      if (!file) return actions.clearCover(id);
      return actions.setCover(id, await coverBody(file, t("app.overview.coverConvertFailed")));
    },
    [actions, t],
  );
  const onMoveToProject = useCallback((id: string, projectId: string | null) => actions.move(id, projectId), [actions]);
  const onLanguageChange = useCallback((language: string) => void i18n.changeLanguage(language), [i18n]);
  const onSubmitProject = useCallback((name: string) => actions.createFolder(name), [actions]);
  const versionQuery = useVersion();
  const versionActions = useVersionActions();
  const backupActions = useBackupActions();
  const versionInfo = useMemo(() => toVersionInfo(versionQuery.data), [versionQuery.data]);
  const [skipped, setSkipped] = usePersistedState("update.skipped", "", skipCodec);
  const newVersion = shownUpdate(versionInfo, skipped);
  const [versionDialog, setVersionDialog] = useState<"about" | "update" | "suggest" | "connectAgent" | null>(null);
  const onOpenAbout = useCallback(() => setVersionDialog("about"), []);
  const onOpenNewVersion = useCallback(() => setVersionDialog("update"), []);
  const onAboutChange = useCallback((open: boolean) => {
    if (!open) setVersionDialog((current) => (current === "about" ? null : current));
  }, []);
  const onUpdateChange = useCallback((open: boolean) => {
    if (!open) setVersionDialog((current) => (current === "update" ? null : current));
  }, []);
  const onOpenSuggestion = useCallback(() => setVersionDialog("suggest"), []);
  const onSuggestionChange = useCallback((open: boolean) => {
    if (!open) setVersionDialog((current) => (current === "suggest" ? null : current));
  }, []);
  const onOpenConnectAgent = useCallback(() => setVersionDialog("connectAgent"), []);
  const onConnectAgentChange = useCallback((open: boolean) => {
    if (!open) setVersionDialog((current) => (current === "connectAgent" ? null : current));
  }, []);
  const { desktopUpdater, onDesktopUpdate, onDesktopReset } = useDesktopUpdater(versionInfo, backupActions);
  useEffect(() => {
    const onSkipped = (event: Event) => {
      const version = (event as CustomEvent<{ version?: string }>).detail?.version;
      if (typeof version === "string") setSkipped(version);
    };
    window.addEventListener("paprika:update-skipped", onSkipped);
    return () => window.removeEventListener("paprika:update-skipped", onSkipped);
  }, [setSkipped]);
  const mcpUrl = useMemo(() => mcpEndpoint(), []);
  const language = i18n.resolvedLanguage ?? "en";
  const auth = useAuthState();
  const owner = isOwnerSignedIn(auth.data) ? auth.data : null;
  const communityQuery = useCommunity();
  const communityActions = useCommunityActions();
  const community = useMemo(() => toCommunityStatus(communityQuery.data), [communityQuery.data]);
  const [consenting, setConsenting] = useState<CommunityFeature | null>(null);
  const onConsentChange = useCallback((open: boolean) => {
    if (!open) setConsenting(null);
  }, []);
  const federationInfo = useMemo(() => (communityQuery.data ? toFederationInfo(communityQuery.data) : undefined), [communityQuery.data]);
  const publishable = useMemo(() => toPublishableLibraries(librariesQuery.data ?? []), [librariesQuery.data]);
  const onTurnOnFederation = useCallback(() => setConsenting("federation"), []);
  const onTurnOnExplore = useCallback(() => setConsenting("explore"), []);
  const exploreInfo = useMemo(() => (communityQuery.data ? toExploreInfo(communityQuery.data) : undefined), [communityQuery.data]);
  const [exploreSearch, setExploreSearch] = useState("");
  const deferredSearch = useDeferredValue(exploreSearch);
  const exploreQuery = useExplore(deferredSearch, "", exploreInfo?.on === true);
  const exploreAnnounced = useMemo(() => (communityQuery.data ? toExploreAnnounced(communityQuery.data) : []), [communityQuery.data]);
  const onAnnounce = useCallback(
    async (libraryId: string, tags: string[], license: string) => {
      await communityActions.announce(libraryId, tags, license);
      const name = publishable.find((library) => library.id === libraryId)?.name ?? "";
      showStatusToast({ status: "info", title: t("frontends.community.explore.announcedToast", { name }), description: t("frontends.community.explore.announcedToastBody") });
    },
    [communityActions, publishable, t],
  );
  const exploreCards = useMemo(() => (exploreQuery.data ? toExploreCards(exploreQuery.data) : undefined), [exploreQuery.data]);
  const renderCommunity = useCallback(
    (view: OverviewView) =>
      view.kind === "explore" ? (
        exploreInfo ? (
          <ExplorePage
            info={exploreInfo}
            entries={exploreCards}
            error={exploreQuery.isError ? errorText(exploreQuery.error) || t("app.overview.loadFailed") : null}
            query={exploreSearch}
            onQueryChange={setExploreSearch}
            onInstall={communityActions.install}
            onBlockPublisher={(publisher) => communityActions.exploreBlock("publisher", publisher)}
            onTurnOff={() => communityActions.turnOff("explore")}
            onTurnOn={onTurnOnExplore}
            libraries={publishable}
            announced={exploreAnnounced}
            onAnnounce={onAnnounce}
            onWithdraw={communityActions.exploreWithdraw}
          />
        ) : null
      ) : federationInfo ? (
        <FederationsPage
          info={federationInfo}
          libraries={publishable}
          onFollow={communityActions.follow}
          onUnfollow={communityActions.unfollow}
          onPoll={communityActions.poll}
          onPublish={(id, handle, license) => communityActions.publish(id, handle, license, owner?.profile?.name ?? "")}
          onWithdraw={communityActions.withdraw}
          onBlock={communityActions.block}
          onUnblock={communityActions.unblock}
          onTurnOff={() => communityActions.turnOff("federation")}
          onTurnOn={onTurnOnFederation}
        />
      ) : null,
    [federationInfo, publishable, communityActions, onTurnOnFederation, owner?.profile?.name, exploreInfo, exploreCards, exploreQuery.isError, exploreQuery.error, exploreSearch, onTurnOnExplore, t, exploreAnnounced, onAnnounce],
  );
  const canOpenSettings = Boolean(owner) || auth.data?.login === false;
  const onOpenSettings = useCallback(
    () => void navigate({ to: "/settings", search: owner ? {} : { section: "team" } }),
    [navigate, owner],
  );
  const onOpenTeam = useCallback(() => void navigate({ to: "/settings", search: { section: "team" } }), [navigate]);
  const queryClient = useQueryClient();
  const teamQuery = useQuery(settingsTeamQuery());
  const liveTeam = useLive((s) => s.team);
  useEffect(() => {
    if (liveTeam !== undefined) {
      queryClient.setQueryData(teamStatusKey, liveTeam);
    }
  }, [liveTeam, queryClient]);
  const rawTeam = teamQuery.isSuccess ? teamQuery.data : liveTeam;
  const team = useMemo<OverviewTeam | null>(() => {
    const chip = headerTeam(toTeamStatus(rawTeam, { docId: "" }));
    return chip ? { name: chip.name, online: chip.online } : null;
  }, [rawTeam]);
  const hasDesktopChrome = readDesktopChrome() !== null;
  const onOpenAgentTokens = useCallback(() => void navigate({ to: "/settings", search: { section: "agents" } }), [navigate]);
  const settingsActions = useSettingsActions();
  const signingOut = useRef(false);
  const onSignOut = useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    try {
      await settingsActions.lock();
    } catch (error) {
      showStatusToast({
        status: "danger",
        title: t("app.overview.signOutFailed"),
        description: errorText(error) || undefined,
      });
    } finally {
      signingOut.current = false;
    }
  }, [settingsActions, t]);
  const profile = useMemo(
    () => (owner?.profile ? { name: owner.profile.name, detail: t("app.overview.owner"), initials: initialsOf(owner.profile.name) } : undefined),
    [owner?.profile, t],
  );
  const suggestionEnvironment = useMemo<SuggestionEnvironment>(() => {
    const agent = typeof navigator === "undefined" ? { browser: "", system: "" } : agentParts(navigator.userAgent);
    return {
      ...(versionInfo ? { version: versionInfo.version, install: versionInfo.install } : {}),
      ...(agent.browser ? { browser: agent.browser } : {}),
      ...(agent.system ? { system: agent.system } : {}),
      language,
    };
  }, [versionInfo, language]);

  return (
    <div className="h-(--app-height,100dvh)">
      <RegionProfiler id="overview">
        <Overview
          workspaces={workspaces}
          projects={projects}
          loading={query.isPending}
          error={query.isError ? errorText(query.error) || t("app.overview.loadFailed") : null}
          renderPreview={renderPreview}
          libraries={libraries}
          librariesLoading={librariesQuery.isPending}
          librariesError={librariesQuery.isError ? errorText(librariesQuery.error) || t("app.overview.loadFailed") : null}
          onCreateLibrary={onCreateLibrary}
          renderLibraryPreview={renderPreview}
          defaultView={initialView === "libraries" ? librariesView : undefined}
          onRetry={onRetry}
          onOpen={onOpen}
          onCreate={onCreate}
          onRename={onRename}
          onDelete={onDelete}
          onArchive={onArchive}
          onRestore={onRestore}
          onToggleFavorite={onToggleFavorite}
          onChangeCover={onChangeCover}
          onMoveToProject={onMoveToProject}
          onSubmitProject={onSubmitProject}
          onImportWorkspace={onImportWorkspace}
          onExportRaw={onExportRaw}
          language={i18n.resolvedLanguage ?? "en"}
          onLanguageChange={onLanguageChange}
          theme={theme}
          onThemeChange={setTheme}
          showBrand={!hasDesktopChrome}
          team={team}
          onOpenTeam={team ? onOpenTeam : undefined}
          mcpPath={versionInfo ? (versionInfo.mcpPath ?? defaultMcpPath) : undefined}
          version={versionInfo?.version}
          onOpenAbout={versionInfo ? onOpenAbout : undefined}
          newVersion={newVersion}
          onOpenNewVersion={onOpenNewVersion}
          onOpenSuggestion={onOpenSuggestion}
          xUrl={paprikaXUrl}
          youtubeUrl={paprikaYouTubeUrl}
          onOpenConnectAgent={onOpenConnectAgent}
          profile={profile}
          onOpenSettings={canOpenSettings ? onOpenSettings : undefined}
          onSignOut={owner ? onSignOut : undefined}
          community={community}
          onOpenCommunity={setConsenting}
          renderCommunity={renderCommunity}
        />
      </RegionProfiler>
      <RegionProfiler id="overview-notice">
        <OverviewNotice />
      </RegionProfiler>
      {versionInfo ? (
        <AboutDialog
          open={versionDialog === "about"}
          onOpenChange={onAboutChange}
          info={versionInfo}
          onEnabledChange={versionActions.setEnabled}
          onCheckNow={versionActions.checkNow}
          onChannelChange={versionInfo.install === "desktop" ? versionActions.setChannel : undefined}
          onDismissRollback={versionInfo.rollback ? versionActions.dismissRollback : undefined}
          onOpenUpdate={versionInfo.install === "desktop" && versionInfo.updateAvailable ? onOpenNewVersion : undefined}
          onOpenSuggestion={onOpenSuggestion}
        />
      ) : null}
      {versionInfo?.latest ? (
        <UpdateDialog
          open={versionDialog === "update"}
          onOpenChange={onUpdateChange}
          info={versionInfo}
          onSkip={setSkipped}
          desktopUpdater={versionInfo.install === "desktop" ? desktopUpdater : undefined}
          onDesktopUpdate={versionInfo.install === "desktop" ? onDesktopUpdate : undefined}
          onDesktopReset={versionInfo.install === "desktop" ? onDesktopReset : undefined}
        />
      ) : null}
      <SuggestionDialog open={versionDialog === "suggest"} onOpenChange={onSuggestionChange} repository={paprikaRepository} environment={suggestionEnvironment} />
      <ConnectAgentDialog
        open={versionDialog === "connectAgent"}
        onOpenChange={onConnectAgentChange}
        mcpUrl={mcpUrl}
        desktop={versionInfo?.install === "desktop"}
        onOpenAgentTokens={owner ? onOpenAgentTokens : undefined}
      />
      {consenting && communityQuery.data ? (
        <ConsentDialog
          feature={consenting}
          open
          onOpenChange={onConsentChange}
          info={communityQuery.data[consenting]}
          listening={communityQuery.data.federation.listening}
          publicUrl={communityQuery.data.federation.publicUrl}
          onAccept={(version) => communityActions.consent(consenting, version)}
        />
      ) : null}
      {opening ? <BrandPattern label={t("app.open.title")} className="fixed inset-0 z-50" /> : null}
    </div>
  );
}
