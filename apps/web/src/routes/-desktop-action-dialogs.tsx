import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { toVersionInfo } from "@/adapters/version";
import { ConnectAgentDialog } from "@/components/frontends/connect-agent";
import { SuggestionDialog, type SuggestionEnvironment } from "@/components/frontends/suggestion";
import { AboutDialog, UpdateDialog } from "@/components/frontends/update-notice";
import { useDesktopUpdater } from "@/data/desktop-updater";
import { authStateQuery, mcpEndpoint, useBackupActions } from "@/data/queries/auth";
import { useVersion, useVersionActions } from "@/data/queries/version";
import { paprikaRepository } from "@/lib/issue-url";
import { writePersisted } from "@/lib/persist";
import { agentParts } from "@/lib/user-agent";

type DesktopDialog = "about" | "updates" | "update" | "suggest" | "connectAgent";

/**
 * Root host for dialogs opened from the desktop menu bar (Help → Check for Updates / About Paprika,
 * File → Connect Agent, and macOS system menu equivalents). Mounted inside `AuthGate` so every
 * route (`/`, `/w/$workspaceId`, `/settings`) responds to desktop menu actions without duplicating
 * listeners or dialogs per screen.
 */
export function DesktopActionDialogs() {
  const [dialog, setDialog] = useState<DesktopDialog | null>(null);

  useEffect(() => {
    const onDesktopAction = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "about") setDialog("about");
      else if (action === "updates") setDialog("updates");
      else if (action === "connect-agent") setDialog("connectAgent");
    };
    window.addEventListener("paprika:desktop-action", onDesktopAction);
    return () => window.removeEventListener("paprika:desktop-action", onDesktopAction);
  }, []);

  if (dialog === null) return null;
  return <DesktopActionDialogsHost dialog={dialog} onDialogChange={setDialog} />;
}

function DesktopActionDialogsHost({
  dialog,
  onDialogChange,
}: Readonly<{
  dialog: DesktopDialog;
  onDialogChange: Dispatch<SetStateAction<DesktopDialog | null>>;
}>) {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const versionQuery = useVersion();
  const versionActions = useVersionActions();
  const backupActions = useBackupActions();
  const versionInfo = useMemo(() => toVersionInfo(versionQuery.data), [versionQuery.data]);
  const auth = useQuery({ ...authStateQuery(), enabled: dialog === "connectAgent" });
  const authRequired = auth.data?.login === true;
  const ownerSignedIn = auth.data?.login === true && auth.data.state === "unlocked" && auth.data.authenticated;
  const mcpUrl = useMemo(() => mcpEndpoint(), []);
  const language = i18n.resolvedLanguage ?? "en";

  useEffect(() => {
    if (dialog === "updates" && versionInfo) {
      onDialogChange(versionInfo.updateAvailable && versionInfo.latest ? "update" : "about");
    } else if ((dialog === "about" || dialog === "updates") && versionQuery.isError && !versionQuery.isFetching) {
      onDialogChange((current) => (current === "about" || current === "updates" ? null : current));
    }
  }, [dialog, versionInfo, versionQuery.isError, versionQuery.isFetching, onDialogChange]);

  const onOpenNewVersion = useCallback(() => onDialogChange("update"), [onDialogChange]);
  const onOpenSuggestion = useCallback(() => onDialogChange("suggest"), [onDialogChange]);
  const onAboutChange = useCallback(
    (open: boolean) => {
      if (!open) onDialogChange((current) => (current === "about" ? null : current));
    },
    [onDialogChange],
  );
  const onUpdateChange = useCallback(
    (open: boolean) => {
      if (!open) onDialogChange((current) => (current === "update" ? null : current));
    },
    [onDialogChange],
  );
  const onSuggestionChange = useCallback(
    (open: boolean) => {
      if (!open) onDialogChange((current) => (current === "suggest" ? null : current));
    },
    [onDialogChange],
  );
  const onConnectAgentChange = useCallback(
    (open: boolean) => {
      if (!open) onDialogChange((current) => (current === "connectAgent" ? null : current));
    },
    [onDialogChange],
  );
  const onSkip = useCallback((version: string) => {
    writePersisted("update.skipped", version);
    window.dispatchEvent(new CustomEvent("paprika:update-skipped", { detail: { version } }));
  }, []);
  const { desktopUpdater, onDesktopUpdate, onDesktopReset } = useDesktopUpdater(versionInfo, backupActions);
  const onOpenAgentTokens = useCallback(() => void navigate({ to: "/settings", search: { section: "agents" } }), [navigate]);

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
    <>
      {versionInfo ? (
        <AboutDialog
          open={dialog === "about"}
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
          open={dialog === "update"}
          onOpenChange={onUpdateChange}
          info={versionInfo}
          onSkip={onSkip}
          desktopUpdater={versionInfo.install === "desktop" ? desktopUpdater : undefined}
          onDesktopUpdate={versionInfo.install === "desktop" ? onDesktopUpdate : undefined}
          onDesktopReset={versionInfo.install === "desktop" ? onDesktopReset : undefined}
        />
      ) : null}
      <SuggestionDialog open={dialog === "suggest"} onOpenChange={onSuggestionChange} repository={paprikaRepository} environment={suggestionEnvironment} />
      <ConnectAgentDialog
        open={dialog === "connectAgent"}
        onOpenChange={onConnectAgentChange}
        mcpUrl={mcpUrl}
        authRequired={authRequired}
        desktop={versionInfo?.install === "desktop"}
        onOpenAgentTokens={ownerSignedIn ? onOpenAgentTokens : undefined}
      />
    </>
  );
}
