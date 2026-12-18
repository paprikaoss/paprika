import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Settings, type AgentScope, type Outcome, type SettingsSection } from "@/components/frontends/settings";
import { Team, type TeamAgentCap, type TeamRole } from "@/components/frontends/team";
import { toBackupStatus, toTeamSummary } from "@/adapters/settings";
import { toInvitePreview, toTeamInvite, toTeamSharedItems, toTeamStatus } from "@/adapters/team";
import { errorText } from "@/data/api";
import { useLive } from "@/data/live";
import {
  agentsQuery,
  authRefusal,
  backupDocsUrl,
  backupStatusQuery,
  mcpEndpoint,
  sessionsQuery,
  settingsTeamQuery,
  teamStatusKey,
  useAuthState,
  useBackupActions,
  useSecurityActions,
  useSettingsActions,
} from "@/data/queries/auth";
import { librariesQuery } from "@/data/queries/libraries";
import { teamCommands } from "@/data/queries/team";
import { refreshWorkspaces, workspacesQuery } from "@/data/queries/workspaces";
import { RegionProfiler } from "@/perf";
import { ConsentDialog } from "@/components/frontends/community";
import { useCommunity, useCommunityActions, type CommunityFeature } from "@/data/queries/community";
import { toCommunitySummary } from "@/adapters/community";
import { fetchUserFontGlyph, fetchUserFontGlyphs, fontSettingsQuery, userFontDownloadUrl, userFontsQuery, useUserFontActions } from "@/data/queries/user-fonts";

const recoveryCodesTotal = 6;
const noLoginSections: readonly SettingsSection[] = ["fonts", "team", "community"];

async function outcome<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, failure: authRefusal(error) };
  }
}

const done = async (run: () => Promise<unknown>): Promise<Outcome> => {
  const result = await outcome(run);
  return result.ok ? { ok: true, value: undefined } : result;
};

const withCode = async (run: () => Promise<unknown>): Promise<Outcome> => {
  const result = await done(run);
  return !result.ok && result.failure.kind === "wrong-password" ? { ok: false, failure: { ...result.failure, kind: "wrong-code" } } : result;
};

export type SettingsContainerProps = {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onBack: () => void;
  onOpenWorkspaces: () => void;
};

/** `/settings`: full settings when signed in with login on, or Fonts + Team + Community when running without `--login`. */
export function SettingsContainer({ section, onSectionChange, onBack, onOpenWorkspaces }: SettingsContainerProps) {
  const queryClient = useQueryClient();
  const auth = useAuthState();
  const signedIn = auth.data?.login === true && auth.data.state === "unlocked" && auth.data.authenticated;
  const noLogin = auth.data?.login === false;
  const canUsePublicSections = signedIn || noLogin;
  const effectiveSection: SettingsSection = signedIn
    ? section
    : noLoginSections.includes(section)
      ? section
      : "team";

  const agents = useQuery({ ...agentsQuery(), enabled: signedIn });
  const sessions = useQuery({ ...sessionsQuery(), enabled: signedIn && effectiveSection === "security" });
  const team = useQuery({ ...settingsTeamQuery(), enabled: canUsePublicSections });
  const backup = useQuery({ ...backupStatusQuery(), enabled: signedIn });
  const userFonts = useQuery({ ...userFontsQuery(), enabled: canUsePublicSections && effectiveSection === "fonts" });
  const fontSettings = useQuery({ ...fontSettingsQuery(), enabled: canUsePublicSections && effectiveSection === "fonts" });
  const workspaces = useQuery({ ...workspacesQuery(), enabled: canUsePublicSections && effectiveSection === "team" });
  const libraries = useQuery({ ...librariesQuery(), enabled: canUsePublicSections && effectiveSection === "team" });

  const liveTeam = useLive((s) => s.team);
  const liveAgents = useLive((s) => s.agents);
  useEffect(() => {
    if (liveTeam !== undefined) {
      queryClient.setQueryData(teamStatusKey, liveTeam);
    }
  }, [liveTeam, queryClient]);

  const rawTeam = team.isSuccess ? team.data : liveTeam;
  const teamStatus = useMemo(() => toTeamStatus(rawTeam, { docId: "", agents: liveAgents }), [rawTeam, liveAgents]);
  const sharedItems = useMemo(
    () => toTeamSharedItems(rawTeam, workspaces.data?.workspaces ?? [], libraries.data ?? []),
    [rawTeam, workspaces.data, libraries.data],
  );
  const fontActions = useUserFontActions();
  const actions = useSettingsActions();
  const backupActions = useBackupActions();
  const security = useSecurityActions();
  const backupStatus = useMemo(() => toBackupStatus(backup.data), [backup.data]);
  const teamSummary = useMemo(() => (rawTeam !== undefined ? toTeamSummary(rawTeam) : undefined), [rawTeam]);
  const fingerprint = rawTeam && typeof rawTeam.fingerprint === "string" && rawTeam.fingerprint ? rawTeam.fingerprint : undefined;
  const mcpUrl = useMemo(() => mcpEndpoint(), []);
  const community = useCommunity(canUsePublicSections && effectiveSection === "community");
  const communityActions = useCommunityActions();
  const [consenting, setConsenting] = useState<CommunityFeature | null>(null);
  const communitySummary = useMemo(() => (community.data ? toCommunitySummary(community.data) : undefined), [community.data]);
  const onCommunityTurnOff = useCallback((feature: CommunityFeature) => done(() => communityActions.turnOff(feature)), [communityActions]);
  const onSaveFederationConfig = useCallback((publicUrl: string, listenAddr: string) => done(() => communityActions.saveFederationConfig(publicUrl, listenAddr)), [communityActions]);
  const onSaveExploreConfig = useCallback((bootstrap: string) => done(() => communityActions.saveExploreConfig(bootstrap)), [communityActions]);
  const onBlocklistAdd = useCallback((url: string, key: string) => done(() => communityActions.subscribeBlocklist(url, key)), [communityActions]);
  const onBlocklistRemove = useCallback((url: string) => done(() => communityActions.unsubscribeBlocklist(url)), [communityActions]);
  const onExploreUnblock = useCallback((kind: "publisher" | "library", value: string) => done(() => communityActions.exploreUnblock(kind, value)), [communityActions]);
  const onWebFontsChange = useCallback((enabled: boolean) => done(() => fontActions.setWebFonts(enabled)), [fontActions]);
  const webFonts = useMemo(() => (fontSettings.data ? { enabled: fontSettings.data.webFonts, canChange: fontSettings.data.canChange } : undefined), [fontSettings.data]);
  const onConsentChange = useCallback((open: boolean) => {
    if (!open) setConsenting(null);
  }, []);

  const refreshTeam = useCallback(() => queryClient.invalidateQueries({ queryKey: teamStatusKey }), [queryClient]);
  const onCreateTeam = useCallback(async (name: string) => {
    const res = await teamCommands.createTeam(name);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onShareDoc = useCallback(async (id: string) => {
    const res = await teamCommands.share(id);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onUnshareDoc = useCallback(async (id: string) => {
    const res = await teamCommands.unshare(id);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onCreateInvite = useCallback((ttlSecs: number, role: Exclude<TeamRole, "admin">) => teamCommands.createInvite(ttlSecs, role).then(toTeamInvite), []);
  const onRevokeInvites = useCallback(async () => {
    const res = await teamCommands.revokeInvites();
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onInspectInvite = useCallback(async (link: string) => {
    const res = await teamCommands.inspectInvite(link).then(toInvitePreview);
    void refreshTeam();
    return res;
  }, [refreshTeam]);
  const onJoinTeam = useCallback(async (link: string) => {
    const res = await teamCommands.join(link);
    await Promise.all([refreshTeam(), refreshWorkspaces(queryClient)]);
    return res;
  }, [refreshTeam, queryClient]);
  const onRemoveMember = useCallback(async (key: string) => {
    const res = await teamCommands.removeMember(key);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onSetRole = useCallback(async (key: string, role: TeamRole) => {
    const res = await teamCommands.setRole(key, role);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onHandover = useCallback(async (key: string) => {
    const res = await teamCommands.handover(key);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onSetAgentCap = useCallback(async (cap: TeamAgentCap) => {
    const res = await teamCommands.setAgentCap(cap);
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onLeaveTeam = useCallback(async () => {
    const res = await teamCommands.leave();
    await refreshTeam();
    return res;
  }, [refreshTeam]);
  const onRotateKey = useCallback(async () => {
    const res = await teamCommands.rotateKey();
    await refreshTeam();
    return res;
  }, [refreshTeam]);

  const renderTeam = useCallback(
    () => (
      <Team
        layout="settings"
        status={teamStatus}
        unavailable={rawTeam === null}
        sharedItems={sharedItems}
        onCreateTeam={onCreateTeam}
        onShareDoc={onShareDoc}
        onUnshareDoc={onUnshareDoc}
        onCreateInvite={onCreateInvite}
        onRevokeInvites={onRevokeInvites}
        onInspectInvite={onInspectInvite}
        onJoin={onJoinTeam}
        onRemoveMember={onRemoveMember}
        onSetRole={onSetRole}
        onHandover={onHandover}
        onSetAgentCap={onSetAgentCap}
        onLeave={onLeaveTeam}
        onRotateKey={onRotateKey}
      />
    ),
    [
      teamStatus,
      rawTeam,
      sharedItems,
      onCreateTeam,
      onShareDoc,
      onUnshareDoc,
      onCreateInvite,
      onRevokeInvites,
      onInspectInvite,
      onJoinTeam,
      onRemoveMember,
      onSetRole,
      onHandover,
      onSetAgentCap,
      onLeaveTeam,
      onRotateKey,
    ],
  );

  const onRenameProfile = useCallback((name: string) => done(() => actions.renameProfile(name)), [actions]);
  const onChangePassword = useCallback((current: string, next: string) => done(() => actions.changePassword(current, next)), [actions]);
  const onRegenerateCodes = useCallback((password: string) => outcome(() => actions.regenerateCodes(password)), [actions]);
  const onEndSession = useCallback((id: string) => done(() => actions.endSession(id)), [actions]);
  const onEndOtherSessions = useCallback(() => done(() => actions.endOtherSessions()), [actions]);
  const onLockNow = useCallback(() => done(() => actions.lock()), [actions]);
  const onCreateAgent = useCallback((name: string, scope: AgentScope, days: number) => outcome(() => actions.createAgent(name, scope, days)), [actions]);
  const onRevokeAgent = useCallback((id: string) => done(() => actions.revokeAgent(id)), [actions]);
  const onBackupNow = useCallback(() => done(() => backupActions.runNow()), [backupActions]);
  const onStartTwoFactor = useCallback(() => outcome(() => security.startTwoFactor()), [security]);
  const onEnableTwoFactor = useCallback((code: string) => withCode(() => security.enableTwoFactor(code)), [security]);
  const onDisableTwoFactor = useCallback((password: string) => done(() => security.disableTwoFactor(password)), [security]);
  const onEncrypt = useCallback((password: string) => done(() => security.encrypt(password)), [security]);
  const onDeletePlainCopy = useCallback(() => done(() => security.deletePlainCopy()), [security]);
  const onRememberHere = useCallback((password: string) => done(() => security.rememberHere(password)), [security]);
  const onForgetHere = useCallback(() => done(() => security.forgetHere()), [security]);
  const onImportFont = useCallback((file: File) => outcome(() => fontActions.importFont(file)), [fontActions]);
  const onDeleteFont = useCallback((id: string) => done(() => fontActions.deleteFont(id)), [fontActions]);
  const onLoadFontGlyphs = useCallback((id: string) => outcome(() => fetchUserFontGlyphs(id)), []);
  const onLoadGlyphDetail = useCallback((fontId: string, gid: number) => outcome(() => fetchUserFontGlyph(fontId, gid)), []);
  const encryption = auth.data?.login ? auth.data.encryption : undefined;
  const desktop = auth.data?.login ? auth.data.desktop : undefined;
  const computer = useMemo(() => (desktop ? { keychain: desktop.keychain, remembered: desktop.remembered } : undefined), [desktop]);
  const encryptionSummary = useMemo(
    () => (encryption ? { state: encryption.state, canEncrypt: encryption.canEncrypt, plainCopy: encryption.plainCopy ?? undefined } : undefined),
    [encryption],
  );

  const data = auth.data;
  const onOpenBackupsFolder = useMemo(() => {
    const tauriInvoke = (globalThis as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke;
    if (typeof tauriInvoke !== "function") return undefined;
    return () => {
      void tauriInvoke("desktop_open_data_folder");
    };
  }, []);
  if (!data || !canUsePublicSections) return null;

  return (
    <div className="h-(--app-height,100dvh)">
      <RegionProfiler id="settings">
        <Settings
          section={effectiveSection}
          {...(!signedIn ? { visibleSections: noLoginSections } : {})}
          onSectionChange={onSectionChange}
          onBack={onBack}
          profileName={data.login ? (data.profile?.name ?? "") : ""}
          onRenameProfile={onRenameProfile}
          deviceFingerprint={fingerprint}
          minPassword={12}
          recoveryCodesLeft={data.login ? (data.recoveryCodesLeft ?? 0) : 0}
          recoveryCodesTotal={recoveryCodesTotal}
          onChangePassword={onChangePassword}
          onRegenerateCodes={onRegenerateCodes}
          sessions={sessions.data}
          sessionsError={sessions.isError ? errorText(sessions.error) : null}
          onEndSession={onEndSession}
          onEndOtherSessions={onEndOtherSessions}
          onLockNow={onLockNow}
          twoFactor={data.login ? data.twoFactor : undefined}
          onStartTwoFactor={onStartTwoFactor}
          onEnableTwoFactor={onEnableTwoFactor}
          onDisableTwoFactor={onDisableTwoFactor}
          encryption={encryptionSummary}
          onEncrypt={onEncrypt}
          onDeletePlainCopy={onDeletePlainCopy}
          computer={computer}
          onRememberHere={onRememberHere}
          onForgetHere={onForgetHere}
          agents={agents.data}
          agentsError={agents.isError ? errorText(agents.error) : null}
          onCreateAgent={onCreateAgent}
          onRevokeAgent={onRevokeAgent}
          mcpUrl={mcpUrl}
          team={teamSummary}
          renderTeam={renderTeam}
          onOpenWorkspaces={onOpenWorkspaces}
          backup={backupStatus}
          backupError={backup.isError ? errorText(backup.error) : null}
          onBackupNow={onBackupNow}
          backupDocsUrl={backupDocsUrl}
          onOpenBackupsFolder={onOpenBackupsFolder}
          community={communitySummary}
          onCommunityTurnOn={setConsenting}
          onCommunityTurnOff={onCommunityTurnOff}
          onSaveFederationConfig={onSaveFederationConfig}
          onSaveExploreConfig={onSaveExploreConfig}
          onBlocklistAdd={onBlocklistAdd}
          onBlocklistRemove={onBlocklistRemove}
          onExploreUnblock={onExploreUnblock}
          webFonts={webFonts}
          onWebFontsChange={onWebFontsChange}
          fonts={userFonts.data}
          fontsError={userFonts.isError ? errorText(userFonts.error) : null}
          onImportFont={onImportFont}
          onDeleteFont={onDeleteFont}
          getFontExportUrl={userFontDownloadUrl}
          onLoadFontGlyphs={onLoadFontGlyphs}
          onLoadGlyphDetail={onLoadGlyphDetail}
        />
      </RegionProfiler>
      {consenting && community.data ? (
        <ConsentDialog
          feature={consenting}
          open
          onOpenChange={onConsentChange}
          info={community.data[consenting]}
          listening={community.data.federation.listening}
          publicUrl={community.data.federation.publicUrl}
          onAccept={(version) => communityActions.consent(consenting, version)}
        />
      ) : null}
    </div>
  );
}
