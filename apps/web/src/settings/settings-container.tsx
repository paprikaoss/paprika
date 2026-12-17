import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Settings, type AgentScope, type Outcome, type SettingsSection } from "@/components/frontends/settings";
import { toBackupStatus, toTeamSummary } from "@/adapters/settings";
import { errorText } from "@/data/api";
import {
  agentsQuery,
  authRefusal,
  backupDocsUrl,
  backupStatusQuery,
  mcpEndpoint,
  sessionsQuery,
  settingsTeamQuery,
  useAuthState,
  useBackupActions,
  useSecurityActions,
  useSettingsActions,
} from "@/data/queries/auth";
import { RegionProfiler } from "@/perf";
import { ConsentDialog } from "@/components/frontends/community";
import { useCommunity, useCommunityActions, type CommunityFeature } from "@/data/queries/community";
import { toCommunitySummary } from "@/adapters/community";
import { fetchUserFontGlyph, fetchUserFontGlyphs, userFontDownloadUrl, userFontsQuery, useUserFontActions } from "@/data/queries/user-fonts";

const recoveryCodesTotal = 6;
const fontsOnlySections: readonly SettingsSection[] = ["fonts"];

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

/** `/settings` (PAP-A-184). Without login there is nothing to set here, so the page only renders for the signed-in owner. */
export function SettingsContainer({ section, onSectionChange, onBack, onOpenWorkspaces }: SettingsContainerProps) {
  const { t } = useTranslation();
  const auth = useAuthState();
  const signedIn = auth.data?.login === true && auth.data.state === "unlocked" && auth.data.authenticated;
  const canUseFonts = signedIn || auth.data?.login === false;
  const agents = useQuery({ ...agentsQuery(), enabled: signedIn });
  const sessions = useQuery({ ...sessionsQuery(), enabled: signedIn && section === "security" });
  const team = useQuery({ ...settingsTeamQuery(), enabled: signedIn });
  const backup = useQuery({ ...backupStatusQuery(), enabled: signedIn });
  const userFonts = useQuery({ ...userFontsQuery(), enabled: canUseFonts && section === "fonts" });
  const fontActions = useUserFontActions();
  const actions = useSettingsActions();
  const backupActions = useBackupActions();
  const security = useSecurityActions();
  const backupStatus = useMemo(() => toBackupStatus(backup.data), [backup.data]);
  const teamSummary = useMemo(() => (team.isSuccess ? toTeamSummary(team.data) : undefined), [team.isSuccess, team.data]);
  const fingerprint = team.data && typeof team.data.fingerprint === "string" && team.data.fingerprint ? team.data.fingerprint : undefined;
  const mcpUrl = useMemo(() => mcpEndpoint(), []);
  const community = useCommunity(signedIn && section === "community");
  const communityActions = useCommunityActions();
  const [consenting, setConsenting] = useState<CommunityFeature | null>(null);
  const communitySummary = useMemo(() => (community.data ? toCommunitySummary(community.data) : undefined), [community.data]);
  const onCommunityTurnOff = useCallback((feature: CommunityFeature) => done(() => communityActions.turnOff(feature)), [communityActions]);
  const onBlocklistAdd = useCallback((url: string, key: string) => done(() => communityActions.subscribeBlocklist(url, key)), [communityActions]);
  const onBlocklistRemove = useCallback((url: string) => done(() => communityActions.unsubscribeBlocklist(url)), [communityActions]);
  const onExploreUnblock = useCallback((kind: "publisher" | "library", value: string) => done(() => communityActions.exploreUnblock(kind, value)), [communityActions]);
  const onConsentChange = useCallback((open: boolean) => {
    if (!open) setConsenting(null);
  }, []);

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
  if (!data || (!signedIn && !(data.login === false && section === "fonts"))) {
    if (data && !data.login)
      return (
        <main className="mx-auto flex min-h-(--app-height,100dvh) max-w-xl flex-col items-start justify-center gap-3 px-4">
          <h1 className="text-2xl font-semibold tracking-tight">{t("app.settings.noLoginTitle")}</h1>
          <p className="text-sm text-muted">{t("app.settings.noLoginText")}</p>
          <div className="flex items-center gap-4">
            <button type="button" onClick={onBack} className="text-sm font-semibold text-select-ink underline underline-offset-4">
              {t("app.settings.back")}
            </button>
            <button type="button" onClick={() => onSectionChange("fonts")} className="text-sm font-semibold text-select-ink underline underline-offset-4">
              {t("frontends.settings.sections.fonts")}
            </button>
          </div>
        </main>
      );
    return null;
  }
  const fontsOnly = !signedIn;
  return (
    <div className="h-(--app-height,100dvh)">
      <RegionProfiler id="settings">
        <Settings
          section={section}
          {...(fontsOnly ? { visibleSections: fontsOnlySections } : {})}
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
          onOpenWorkspaces={onOpenWorkspaces}
          backup={backupStatus}
          backupError={backup.isError ? errorText(backup.error) : null}
          onBackupNow={onBackupNow}
          backupDocsUrl={backupDocsUrl}
          onOpenBackupsFolder={onOpenBackupsFolder}
          community={communitySummary}
          onCommunityTurnOn={setConsenting}
          onCommunityTurnOff={onCommunityTurnOff}
          onBlocklistAdd={onBlocklistAdd}
          onBlocklistRemove={onBlocklistRemove}
          onExploreUnblock={onExploreUnblock}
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
