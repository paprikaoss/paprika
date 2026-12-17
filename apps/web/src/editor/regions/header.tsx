import { collectPageFlowLinks, collectPageRootFrames } from "@paprika/core";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ConnectAgentDialog } from "@/components/frontends/connect-agent";
import { EditorHeader, type EditorHeaderCrumb } from "@/components/frontends/editor-header";
import { resolvePageId } from "@/adapters/pages";
import { useLive } from "@/data/live";
import { authStateQuery, mcpEndpoint } from "@/data/queries/auth";
import { useVersion } from "@/data/queries/version";
import { useSingleKeyShortcuts } from "@/lib/single-key-shortcuts";
import { useThemePreference } from "@/lib/use-theme-preference";
import { readDesktopChrome } from "@/routes/-desktop-frame";
import { useAssignPresenceTones } from "../collab";
import { useEditor, useEditorActions } from "../editor-store";
import { useAgentsHeader } from "./agents";
import { useLibraryHeader } from "./library";
import { usePinsHeader } from "./pins";
import { useTeamHeader } from "./team";
import { useVerifyHeader } from "./verify";

/** Name of the page in view (`""` without pages): a leaf of the path, it changes only when that page is renamed or another one is opened. */
function usePageName() {
  const chosen = useEditor((s) => s.pageId);
  return useLive((s) => {
    const id = resolvePageId(s.doc, chosen);
    const page = id ? s.doc?.nodes[id] : undefined;
    return page?.type === "page" ? page.name || page.id : "";
  });
}

/**
 * Path (workspaces, or libraries for a library, this document, this page), the library badge and "Publish version", the pins and the team chip, the roster of the agents (its own region
 * inside the header: it counts the active ones on a clock of its own), the connection, the language and the theme.
 * Each number has ONE source: the pins and the team come from the hooks of their regions, the agents from the roster.
 */
export function Header() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const name = useLive((s) => s.doc?.name ?? "");
  const connected = useLive((s) => s.connected);
  const pageName = usePageName();
  const chosenPage = useEditor((s) => s.pageId);
  const showFlows = useEditor((s) => s.showFlows);
  const hasFrames = useLive((s) => {
    if (!s.doc) return false;
    return collectPageRootFrames(s.doc, resolvePageId(s.doc, chosenPage)).length > 0;
  });
  const flowCount = useLive((s) => {
    if (!s.doc) return 0;
    return collectPageFlowLinks(s.doc, resolvePageId(s.doc, chosenPage)).length;
  });
  const connectAgentOpen = useEditor((s) => s.dialogs.connectAgent);
  const { openDialog, closeDialog, toggleFlows, openPresent } = useEditorActions();
  const onOpenPresent = useCallback(() => openPresent(), [openPresent]);
  const flows = useMemo(
    () => (flowCount > 0 ? { count: flowCount, visible: showFlows, onToggle: toggleFlows } : null),
    [flowCount, showFlows, toggleFlows],
  );
  const onOpenConnectAgent = useCallback(() => openDialog("connectAgent"), [openDialog]);
  const onConnectAgentOpenChange = useCallback((open: boolean) => (open ? openDialog("connectAgent") : closeDialog("connectAgent")), [openDialog, closeDialog]);
  const onOpenAgentTokens = useCallback(() => void navigate({ to: "/settings", search: { section: "agents" } }), [navigate]);
  const mcpUrl = useMemo(() => mcpEndpoint(), []);
  const auth = useQuery({ ...authStateQuery(), enabled: connectAgentOpen });
  const authRequired = auth.data?.login === true;
  const ownerSignedIn = auth.data?.login === true && auth.data.state === "unlocked" && auth.data.authenticated;
  const { agents, renderAgents } = useAgentsHeader(onOpenConnectAgent);
  const { pins, pinsForYou, onPinsClick } = usePinsHeader();
  const verify = useVerifyHeader();
  const { team, onTeamClick } = useTeamHeader();
  const { library, dialog } = useLibraryHeader();
  const isLibrary = library !== null;
  const [theme, setTheme] = useThemePreference();
  const [singleKeyShortcuts, setSingleKeyShortcuts] = useSingleKeyShortcuts();
  const version = useVersion();
  const isDesktop = version.data?.install === "desktop";
  const hasDesktopChrome = readDesktopChrome() !== null;
  useEffect(() => {
    const onDesktopAction = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "connect-agent") onOpenConnectAgent();
    };
    window.addEventListener("paprika:desktop-action", onDesktopAction);
    return () => window.removeEventListener("paprika:desktop-action", onDesktopAction);
  }, [onOpenConnectAgent]);

  useAssignPresenceTones();

  const path = useMemo<EditorHeaderCrumb[]>(() => {
    const crumbs: EditorHeaderCrumb[] = [
      isLibrary
        ? {
            label: t("app.libraries.title"),
            href: "/?view=libraries",
            onSelect: (event) => {
              event.preventDefault();
              void navigate({ to: "/", search: { view: "libraries" } });
            },
          }
        : {
            label: t("app.workspaces"),
            href: "/",
            onSelect: (event) => {
              event.preventDefault();
              void navigate({ to: "/" });
            },
          },
      { label: name || t("app.untitled") },
    ];
    if (pageName) crumbs.push({ label: pageName });
    return crumbs;
  }, [t, name, pageName, navigate, isLibrary]);

  return (
    <>
      {/* The page's one h1 is the workspace's name (the breadcrumb shows it as a plain item); the old app had it too. */}
      <h1 className="sr-only">{name || t("app.untitled")}</h1>
      <EditorHeader
        showBrand={!hasDesktopChrome}
        path={path}
        pins={pins}
        pinsForYou={pinsForYou}
        onPinsClick={onPinsClick}
        verify={verify}
        flows={flows}
        onPresent={!isLibrary && hasFrames ? onOpenPresent : undefined}
        agents={connected ? agents : 0}
        renderAgents={renderAgents}
        onConnectAgent={onOpenConnectAgent}
        library={library}
        team={team}
        onTeamClick={onTeamClick}
        connected={connected}
        connectionLabel={connected ? t("app.shell.mcpOn") : undefined}
        language={i18n.resolvedLanguage ?? "en"}
        onLanguageChange={(language) => void i18n.changeLanguage(language)}
        theme={theme}
        onThemeChange={setTheme}
        singleKeyShortcuts={singleKeyShortcuts}
        onSingleKeyShortcutsChange={setSingleKeyShortcuts}
      />
      {dialog}
      <ConnectAgentDialog
        open={connectAgentOpen}
        onOpenChange={onConnectAgentOpenChange}
        mcpUrl={mcpUrl}
        authRequired={authRequired}
        desktop={isDesktop}
        onOpenAgentTokens={ownerSignedIn ? onOpenAgentTokens : undefined}
      />
    </>
  );
}
