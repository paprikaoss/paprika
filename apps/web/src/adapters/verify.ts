import type { Document } from "@paprika/core";
import type { CanvasVerifyOverlay } from "@/components/frontends/canvas";
import type { EditorHeaderVerify } from "@/components/frontends/editor-header/types";
import type { VerifyOverlayMode, VerifyReportRound, VerifyReportScreen, VerifyReportSession } from "@/components/frontends/verify-report";
import type { ServerVerifyRound, ServerVerifyScreen, ServerVerifySession } from "@/data/queries/verify";
import { pageOfNode } from "./agents";

function toScreen(raw: ServerVerifyScreen): VerifyReportScreen {
  const mode = raw.mode === "dark" ? "dark" : "light";
  return {
    id: `${raw.screen}|${mode}`,
    screen: raw.screen,
    mode,
    frameId: raw.frameId,
    ok: raw.ok,
    similarity: raw.similarity,
    diffUrl: raw.diffUrl ?? null,
    captureUrl: raw.captureUrl ?? null,
    metrics: raw.diff
      ? {
          diffPixels: raw.diff.diffPixels,
          antiAliased: raw.diff.antiAliased,
          masked: raw.diff.masked,
          sizeMismatch: raw.diff.sizeMismatch,
        }
      : null,
    contrastFailures: (raw.contrast ?? []).filter((c) => !c.pass).map((c) => ({ label: c.label, ratio: c.ratio, minRatio: c.minRatio, pass: c.pass })),
    failures: raw.failures ?? [],
  };
}

function toRound(raw: ServerVerifyRound): VerifyReportRound {
  const screens = (raw.screens ?? []).map(toScreen);
  const avg = screens.length > 0 ? screens.reduce((sum, s) => sum + s.similarity, 0) / screens.length : 0;
  return {
    round: raw.round,
    ok: raw.ok,
    minSimilarity: raw.minSimilarity > 0 ? raw.minSimilarity : 0.95,
    passed: raw.summary?.passed ?? screens.filter((s) => s.ok).length,
    total: raw.summary?.total ?? screens.length,
    cheating: raw.summary?.cheating ?? 0,
    regressions: raw.summary?.regressions ?? 0,
    contrastFailures: raw.summary?.contrastFailures ?? 0,
    averageSimilarity: avg,
    globalFailures: raw.globalFailures ?? [],
    screens,
  };
}

export function toVerifyReportSession(raw: ServerVerifySession | null | undefined): VerifyReportSession | null {
  if (!raw || !Array.isArray(raw.rounds) || raw.rounds.length === 0) return null;
  const rounds = raw.rounds.map(toRound);
  return {
    maxRounds: raw.maxRounds > 0 ? raw.maxRounds : 3,
    status: raw.status === "passed" ? "passed" : "needs_human",
    latestRound: raw.latestRound > 0 ? raw.latestRound : rounds[rounds.length - 1]!.round,
    rounds,
    decision: raw.decision
      ? { outcome: raw.decision.outcome, note: raw.decision.note, decidedAt: raw.decision.decidedAt }
      : null,
  };
}

export function toHeaderVerify(session: VerifyReportSession | null, onClick?: () => void): EditorHeaderVerify | null {
  if (!session || session.rounds.length === 0) return null;
  const latest = session.rounds[session.rounds.length - 1]!;
  return {
    round: latest.round,
    maxRounds: session.maxRounds,
    passed: latest.passed,
    total: latest.total,
    ok: session.status === "passed" || session.decision?.outcome === "approved",
    onClick,
  };
}

export type CanvasVerifyLabels = {
  light: string;
  dark: string;
  diff: string;
  diffOpacity: (percent: number) => string;
  capture: string;
  toggleOn: (screen: string, mode: string) => string;
  toggleOff: (screen: string, mode: string) => string;
};

export function toCanvasVerifyOverlays(
  session: VerifyReportSession | null,
  doc: Document | null,
  selectedRound: number | null,
  layer: VerifyOverlayMode,
  opacity: number,
  toggledFrames: readonly string[],
  labels: CanvasVerifyLabels,
): CanvasVerifyOverlay[] {
  if (!session || session.rounds.length === 0) return [];
  const round = session.rounds.find((r) => r.round === selectedRound) ?? session.rounds[session.rounds.length - 1]!;
  const toggled = new Set(toggledFrames);
  const pct = Math.round(opacity * 100);
  return round.screens.map((sc) => {
    const modeLabel = sc.mode === "dark" ? labels.dark : labels.light;
    const imageUrl = layer === "capture" ? sc.captureUrl : sc.diffUrl;
    const defaultActive = layer === "capture" ? true : layer === "diff" ? !sc.ok : false;
    const overlayActive = layer !== "off" && imageUrl !== null && (toggled.has(sc.frameId) ? !defaultActive : defaultActive);
    const layerLabel =
      layer === "capture"
        ? labels.capture
        : overlayActive
          ? labels.diffOpacity(pct)
          : labels.diff;
    return {
      frameId: sc.frameId,
      pageId: doc ? pageOfNode(doc, sc.frameId) : null,
      screen: sc.screen,
      mode: sc.mode,
      ok: sc.ok,
      similarity: sc.similarity,
      imageUrl,
      opacity,
      overlayActive,
      layerLabel,
      modeLabel,
      toggleLabel: overlayActive ? labels.toggleOff(sc.screen, modeLabel) : labels.toggleOn(sc.screen, modeLabel),
    };
  });
}
