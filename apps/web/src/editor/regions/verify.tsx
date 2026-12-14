import { memo, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CanvasCollab, CanvasVerifyOverlay } from "@/components/frontends/canvas";
import { VerifyLegendBar, VerifyReportPanel, type VerifyReportScreen, type VerifyReportSession } from "@/components/frontends/verify-report";
import { pageOfNode } from "@/adapters/agents";
import { headerTeam, toTeamStatus } from "@/adapters/team";
import { toCanvasVerifyOverlays, toHeaderVerify, toVerifyReportSession } from "@/adapters/verify";
import { useLive, useLiveClient } from "@/data/live";
import { useVerifyActions, useVerifyLiveSync, useVerifySession } from "@/data/queries/verify";
import { useEditor, useEditorActions } from "../editor-store";

const NO_VERIFY: readonly CanvasVerifyOverlay[] = [];

/** Header status pill for visual verification (PAP-A-153); returns null when no report is published for this workspace. */
export function useVerifyHeader() {
  const docId = useLive((s) => s.doc?.id ?? "");
  useVerifyLiveSync(docId);
  const query = useVerifySession(docId);
  const { toggleDialog } = useEditorActions();
  const onClick = useCallback(() => toggleDialog("verify"), [toggleDialog]);
  const session = useMemo(() => toVerifyReportSession(query.data?.session), [query.data?.session]);
  return useMemo(() => toHeaderVerify(session, onClick), [session, onClick]);
}

const VerifyRegionActive = memo(function VerifyRegionActive({ docId, session }: { docId: string; session: VerifyReportSession }) {
  const open = useEditor((s) => s.dialogs.verify);
  const verifyView = useEditor((s) => s.verifyView);
  const toolbarAtBottom = useEditor((s) => s.toolbarDock === "bottom");
  const team = useLive((s) => s.team);
  const client = useLiveClient();
  const actions = useVerifyActions(docId);
  const { closeDialog, setVerifyRound, setVerifyLayer, setVerifyOpacity, setVerifyActiveFrame, setPage, select, focus } = useEditorActions();

  const readOnly = useMemo(() => {
    const access = headerTeam(toTeamStatus(team, { docId }))?.access;
    return access === "viewer" || access === "commenter";
  }, [team, docId]);

  const selectedRound = verifyView.round ?? session.latestRound;
  const activeRound = useMemo(
    () => session.rounds.find((r) => r.round === selectedRound) ?? session.rounds[session.rounds.length - 1],
    [session.rounds, selectedRound],
  );
  const hasVisibleDiff = useMemo(() => {
    if (verifyView.layer !== "diff" || !activeRound) return false;
    const toggled = new Set(verifyView.toggledFrames);
    return activeRound.screens.some((sc) => {
      if (!sc.diffUrl) return false;
      const defaultOn = !sc.ok;
      return toggled.has(sc.frameId) ? !defaultOn : defaultOn;
    });
  }, [verifyView.layer, verifyView.toggledFrames, activeRound]);

  const onSelectScreen = useCallback(
    (screen: VerifyReportScreen) => {
      setVerifyActiveFrame(screen.frameId);
      const doc = client.store.state.doc;
      if (doc && doc.nodes[screen.frameId]) {
        const pid = pageOfNode(doc, screen.frameId);
        if (pid) setPage(pid);
        select([screen.frameId]);
        focus({ nodes: [screen.frameId] });
      }
    },
    [client, setVerifyActiveFrame, setPage, select, focus],
  );

  const onClose = useCallback(() => closeDialog("verify"), [closeDialog]);
  const onDecide = useCallback(
    async (outcome: "approved" | "rejected", note: string) => {
      await actions.decide(outcome, note);
    },
    [actions],
  );
  const onClear = useCallback(async () => {
    await actions.clear();
    closeDialog("verify");
  }, [actions, closeDialog]);

  return (
    <>
      {open ? (
        <div className="pointer-events-none absolute end-3 top-14 z-20 flex justify-end">
          <VerifyReportPanel
            session={session}
            selectedRound={selectedRound}
            onSelectRound={setVerifyRound}
            layer={verifyView.layer}
            onLayerChange={setVerifyLayer}
            opacity={verifyView.opacity}
            onOpacityChange={setVerifyOpacity}
            activeFrameId={verifyView.activeFrameId}
            onSelectScreen={onSelectScreen}
            onDecide={onDecide}
            deciding={actions.deciding}
            onClear={onClear}
            clearing={actions.clearing}
            readOnly={readOnly}
            onClose={onClose}
          />
        </div>
      ) : null}
      {hasVisibleDiff ? (
        <div
          className={`pointer-events-none absolute inset-x-0 z-10 flex justify-center px-3 ${
            toolbarAtBottom ? "bottom-28" : "bottom-14"
          }`}
        >
          <VerifyLegendBar opacity={verifyView.opacity} onOpacityChange={setVerifyOpacity} />
        </div>
      ) : null}
    </>
  );
});

/** Visual verification panel & diff legend over the stage; renders nothing with zero extra subscriptions when no report exists. */
export const VerifyRegion = memo(function VerifyRegion() {
  const docId = useLive((s) => s.doc?.id ?? "");
  const query = useVerifySession(docId);
  const session = useMemo(() => toVerifyReportSession(query.data?.session), [query.data?.session]);
  if (!session || !docId) return null;
  return <VerifyRegionActive docId={docId} session={session} />;
});

type CollabSetter = { set: (patch: Partial<CanvasCollab>) => void };

function VerifyCanvasSourceActive({ collab, session }: { collab: CollabSetter; session: VerifyReportSession }) {
  const { t } = useTranslation();
  const doc = useLive((s) => s.doc);
  const verifyView = useEditor((s) => s.verifyView);
  const { toggleVerifyFrame } = useEditorActions();

  const labels = useMemo(
    () => ({
      light: t("frontends.verifyReport.modeLight"),
      dark: t("frontends.verifyReport.modeDark"),
      diff: t("frontends.verifyReport.badgeDiff"),
      diffOpacity: (percent: number) => t("frontends.verifyReport.badgeDiffOpacity", { percent }),
      capture: t("frontends.verifyReport.badgeCapture"),
      toggleOn: (screen: string, mode: string) => t("frontends.verifyReport.toggleDiffOn", { screen, mode }),
      toggleOff: (screen: string, mode: string) => t("frontends.verifyReport.toggleDiffOff", { screen, mode }),
    }),
    [t],
  );

  useEffect(() => {
    const overlays = toCanvasVerifyOverlays(
      session,
      doc,
      verifyView.round,
      verifyView.layer,
      verifyView.opacity,
      verifyView.toggledFrames,
      labels,
    );
    collab.set({ verify: overlays, onVerifyToggle: toggleVerifyFrame });
  }, [collab, session, doc, verifyView, labels, toggleVerifyFrame]);

  useEffect(
    () => () => {
      collab.set({ verify: NO_VERIFY, onVerifyToggle: undefined });
    },
    [collab],
  );

  return null;
}

/** Feeds published verification overlays into the canvas external collab store (zero work when no report exists). */
export function VerifyCanvasSource({ collab }: { collab: CollabSetter }) {
  const docId = useLive((s) => s.doc?.id ?? "");
  const query = useVerifySession(docId);
  const session = useMemo(() => toVerifyReportSession(query.data?.session), [query.data?.session]);
  useEffect(() => {
    if (!session) collab.set({ verify: NO_VERIFY, onVerifyToggle: undefined });
  }, [collab, session]);
  if (!session) return null;
  return <VerifyCanvasSourceActive collab={collab} session={session} />;
}
