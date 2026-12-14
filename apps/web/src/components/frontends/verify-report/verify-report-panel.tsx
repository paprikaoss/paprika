import { AlertTriangle, Check, ShieldAlert, ShieldCheck, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Pill } from "@/components/ui/pill";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { TextField } from "@/components/ui/text-field";
import { cn, focusRing } from "@/lib/utils";
import type { VerifyOverlayMode, VerifyReportPanelProps, VerifyReportScreen } from "./types";

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export function VerifyReportPanel({
  session,
  selectedRound,
  onSelectRound,
  layer,
  onLayerChange,
  opacity,
  onOpacityChange,
  activeFrameId,
  onSelectScreen,
  onDecide,
  deciding = false,
  onClear,
  clearing = false,
  readOnly = false,
  onClose,
}: VerifyReportPanelProps) {
  const { t } = useTranslation();
  const [note, setNote] = useState(session.decision?.note ?? "");
  const round = session.rounds.find((r) => r.round === selectedRound) ?? session.rounds[session.rounds.length - 1];
  if (!round) return null;

  const hasAlerts = round.cheating > 0 || round.regressions > 0 || round.globalFailures.length > 0;
  const needsDecision = session.status === "needs_human" && !round.ok;
  const thresholdPercent = Math.round(round.minSimilarity * 100);
  const opacityPercent = Math.round(opacity * 100);

  const layerOptions: { value: VerifyOverlayMode; label: string }[] = [
    { value: "diff", label: t("frontends.verifyReport.layerDiff") },
    { value: "capture", label: t("frontends.verifyReport.layerCapture") },
    { value: "off", label: t("frontends.verifyReport.layerOff") },
  ];

  const failureLine = (screen: VerifyReportScreen): string | null => {
    const parts: string[] = [];
    if (screen.failures.some((f) => f.kind === "cheat")) parts.push(t("frontends.verifyReport.cheatTag"));
    if (screen.failures.some((f) => f.kind === "regression")) parts.push(t("frontends.verifyReport.regressionTag"));
    if (screen.similarity < round.minSimilarity) parts.push(t("frontends.verifyReport.scoreBelowBar", { percent: thresholdPercent }));
    const firstContrast = screen.contrastFailures[0];
    if (firstContrast) {
      parts.push(
        t("frontends.verifyReport.contrastFailure", {
          ratio: firstContrast.ratio.toFixed(1),
          min: firstContrast.minRatio.toFixed(1),
        }),
      );
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  };

  return (
    <section
      aria-label={t("frontends.verifyReport.title")}
      data-verify-panel
      className="pointer-events-auto flex max-h-[min(640px,calc(100%-5rem))] w-[min(420px,calc(100%-2rem))] flex-col gap-3 rounded-xl border border-line bg-panel p-4 text-fg shadow-xl"
    >
      <header className="flex items-center gap-2">
        {round.ok ? (
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-green-soft-ink" />
        ) : (
          <ShieldAlert aria-hidden="true" className="size-4 shrink-0 text-red-soft-ink" />
        )}
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold">{t("frontends.verifyReport.title")}</h2>
        <Pill tone={round.ok ? "green" : "red"} data-verify-summary>
          {t("frontends.verifyReport.passedCount", { passed: round.passed, total: round.total })}
        </Pill>
        <IconButton size="xs" aria-label={t("frontends.verifyReport.close")} onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </header>

      <div className="flex items-center gap-1.5" role="tablist" aria-label={t("frontends.verifyReport.title")}>
        {session.rounds.map((r) => {
          const active = r.round === round.round;
          return (
            <button
              key={r.round}
              type="button"
              role="tab"
              aria-selected={active}
              data-verify-round={r.round}
              onClick={() => onSelectRound(r.round)}
              className={cn(
                "flex-1 cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                focusRing,
                active
                  ? "border-action bg-action text-on-action"
                  : "border-line bg-surface text-muted hover:bg-hover hover:text-fg",
              )}
            >
              {t("frontends.verifyReport.roundLabel", { round: r.round, score: (r.averageSimilarity * 100).toFixed(1) })}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted">{t("frontends.verifyReport.layerLabel")}</span>
          <SegmentedControl
            size="sm"
            aria-label={t("frontends.verifyReport.layerLabel")}
            value={layer}
            onValueChange={(value) => {
              if (value) onLayerChange(value as VerifyOverlayMode);
            }}
          >
            {layerOptions.map((opt) => (
              <SegmentedControlItem key={opt.value} value={opt.value}>
                {opt.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <span className="text-xs text-muted">{t("frontends.verifyReport.threshold", { percent: thresholdPercent })}</span>
      </div>

      {layer !== "off" ? (
        <label className="flex items-center gap-2.5 text-xs text-muted">
          <span className="shrink-0 font-medium">{t("frontends.verifyReport.opacity", { percent: opacityPercent })}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={opacityPercent}
            aria-label={t("frontends.verifyReport.opacityLabel")}
            onChange={(event) => onOpacityChange(Number(event.target.value) / 100)}
            className="h-1.5 flex-1 cursor-pointer accent-select"
          />
        </label>
      ) : null}

      {hasAlerts ? (
        <div role="alert" data-verify-alert className="flex flex-col gap-1 rounded-lg border border-red bg-red-soft p-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-red-soft-ink">
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{t("frontends.verifyReport.cheatTitle")}</span>
          </div>
          {round.globalFailures.map((f, idx) => (
            <p key={`${f.code}-${idx}`} className="text-fg">
              {f.message}
            </p>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pe-0.5">
        {round.screens.map((screen) => {
          const active = activeFrameId === screen.frameId;
          const modeLabel = screen.mode === "dark" ? t("frontends.verifyReport.modeDark") : t("frontends.verifyReport.modeLight");
          const diag = failureLine(screen);
          return (
            <button
              key={screen.id}
              type="button"
              data-verify-screen={screen.id}
              onClick={() => onSelectScreen(screen)}
              className={cn(
                "flex w-full cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-start transition-colors",
                focusRing,
                active
                  ? "border-select bg-select-soft"
                  : "border-line bg-panel hover:bg-hover",
              )}
            >
              {screen.ok ? (
                <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-green-soft-ink" />
              ) : (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-red-soft-ink" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-fg">
                    {screen.screen} · {modeLabel}
                  </span>
                  <span className={cn("shrink-0 font-bold tabular-nums", screen.ok ? "text-green-soft-ink" : "text-red-soft-ink")}>
                    {pct(screen.similarity)}
                  </span>
                </div>
                {diag ? <p className="mt-0.5 text-xs text-red-soft-ink">{diag}</p> : null}
                {screen.metrics ? (
                  <p className="mt-0.5 text-[11px] text-muted tabular-nums">
                    {t("frontends.verifyReport.metricsLine", {
                      diff: screen.metrics.diffPixels,
                      aa: screen.metrics.antiAliased,
                      masked: screen.metrics.masked,
                    })}
                  </p>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {session.decision ? (
        <div
          data-verify-decision-badge
          className={cn(
            "flex flex-col gap-1 rounded-lg border p-2.5 text-xs",
            session.decision.outcome === "approved"
              ? "border-green bg-green-soft text-green-soft-ink"
              : "border-red bg-red-soft text-red-soft-ink",
          )}
        >
          <span className="font-semibold">
            {session.decision.outcome === "approved"
              ? t("frontends.verifyReport.decisionApproved")
              : t("frontends.verifyReport.decisionRejected")}
          </span>
          {session.decision.note ? <p className="text-fg">{session.decision.note}</p> : null}
        </div>
      ) : null}

      {needsDecision && onDecide && !readOnly ? (
        <div data-verify-decision className="flex flex-col gap-2 rounded-lg border border-yellow bg-yellow-soft p-3">
          <p className="text-xs font-semibold text-yellow-soft-ink">
            {t("frontends.verifyReport.decisionBanner", { rounds: session.rounds.length, max: session.maxRounds })}
          </p>
          <TextField
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("frontends.verifyReport.decisionNotePlaceholder")}
            aria-label={t("frontends.verifyReport.decisionNoteLabel")}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={deciding}
              onClick={() => void onDecide("approved", note)}
              className="flex-1"
            >
              {t("frontends.verifyReport.approveAnyway")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={deciding}
              onClick={() => void onDecide("rejected", note)}
              className="flex-1"
            >
              {t("frontends.verifyReport.requestChanges")}
            </Button>
          </div>
        </div>
      ) : null}

      {onClear && !readOnly ? (
        <footer className="flex justify-end border-t border-line pt-2">
          <Button size="sm" variant="ghost" disabled={clearing} onClick={() => void onClear()}>
            <Trash2 aria-hidden="true" className="size-3.5" />
            <span>{t("frontends.verifyReport.clearReport")}</span>
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
