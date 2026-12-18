import { ExternalLink, Info, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { Tag } from "@/components/ui/tag";
import { useAsyncAction } from "@/lib/use-async-action";
import { focusRing } from "@/lib/utils";
import { CopyBlock } from "./copy-block";
import { manualTabs, updateCommands } from "./model";
import type { DesktopUpdaterPhase, DesktopUpdaterState, UpdateDialogProps } from "./types";

const ACTIVE_PHASES: ReadonlySet<DesktopUpdaterPhase> = new Set([
  "backing-up",
  "checking",
  "downloading",
  "verifying",
  "installing",
  "restarting",
]);

function formatDownloadMeta(percent: number, downloaded?: number, total?: number | null): string | null {
  if (downloaded && downloaded > 0 && total && total > 0) {
    const mb = (n: number) => (n / (1024 * 1024)).toFixed(1);
    return `${percent}% · ${mb(downloaded)} / ${mb(total)} MB`;
  }
  if (percent > 0) return `${percent}%`;
  return null;
}

export function UpdateDialog({
  open,
  onOpenChange,
  info,
  onSkip,
  desktopUpdater,
  onDesktopUpdate,
  onDesktopReset,
  onPrepareDesktopUpdate,
}: UpdateDialogProps) {
  const { t } = useTranslation();
  const latest = info.latest?.version ?? "";
  const isDesktop = info.install === "desktop";
  const prepare = useAsyncAction();
  const [backupReady, setBackupReady] = useState(false);

  if (isDesktop) {
    const channelLabel = t(info.channel === "beta" ? "frontends.updateNotice.about.channelBeta" : "frontends.updateNotice.about.channelStable");
    const state: DesktopUpdaterState = desktopUpdater ?? {
      mode: "manual",
      phase: prepare.pending ? "backing-up" : prepare.error !== null ? "error" : backupReady ? "backup-ready" : "idle",
      percent: prepare.pending ? 45 : backupReady ? 100 : 0,
      error: prepare.error,
      errorStage: prepare.error !== null ? "backup" : undefined,
    };

    const isSigned = state.mode === "signed";
    const isBusy = ACTIVE_PHASES.has(state.phase);
    const showDownloadLink = state.phase === "backup-ready" || state.phase === "rollout-deferred" || state.phase === "up-to-date";
    const triggerAction = onDesktopUpdate ?? (onPrepareDesktopUpdate
      ? async (targetVersion: string) => {
          const ok = await prepare.run(() => onPrepareDesktopUpdate(targetVersion));
          if (ok) setBackupReady(true);
        }
      : undefined);

    const progressPct = Math.max(0, Math.min(100, state.percent));
    const progressMeta = formatDownloadMeta(progressPct, state.downloaded, state.total);
    const progressLabel = (() => {
      switch (state.phase) {
        case "backing-up":
          return t("frontends.updateNotice.update.desktopBackingUp", { current: info.version, latest });
        case "checking":
          return t("frontends.updateNotice.update.desktopCheckingManifest");
        case "downloading":
          return t("frontends.updateNotice.update.desktopDownloading");
        case "verifying":
          return t("frontends.updateNotice.update.desktopVerifying");
        case "installing":
          return t("frontends.updateNotice.update.desktopInstalling", { version: latest });
        case "restarting":
          return t("frontends.updateNotice.update.desktopRestarting", { version: latest });
        case "backup-ready":
          return t("frontends.updateNotice.update.desktopManualBackupReady", { version: latest });
        default:
          return isSigned
            ? t("frontends.updateNotice.update.desktopReady", { version: latest })
            : t("frontends.updateNotice.update.desktopManualReady", { version: latest });
      }
    })();

    const primaryLabel =
      state.phase === "error"
        ? t("frontends.updateNotice.update.desktopRetryAction")
        : isSigned
          ? t("frontends.updateNotice.update.desktopInstallAction")
          : t("frontends.updateNotice.update.desktopManualBackupAction");

    const errorTitle =
      state.errorStage === "backup"
        ? t("frontends.updateNotice.update.desktopBackupFailedTitle")
        : t("frontends.updateNotice.update.desktopUpdateFailedTitle");
    const errorBody =
      state.errorStage === "backup"
        ? t("frontends.updateNotice.update.desktopBackupFailedBody")
        : t("frontends.updateNotice.update.desktopUpdateFailedBody");

    return (
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            setBackupReady(false);
            prepare.clearError();
            onDesktopReset?.();
          }
          onOpenChange(next);
        }}
        pendingAnnouncement={t("common.working")}
        title={t("frontends.updateNotice.update.title", { version: latest })}
        description={t(isSigned ? "frontends.updateNotice.update.desktopBody" : "frontends.updateNotice.update.desktopManualBody", {
          current: info.version,
          channel: channelLabel,
        })}
        closeLabel={t("frontends.updateNotice.about.close")}
        className="w-132 max-w-[calc(100vw-2rem)]"
        footer={
          <>
            <Button
              variant="ghost"
              className="me-auto"
              disabled={isBusy}
              pendingAnnouncement={t("common.working")}
              onClick={() => {
                onSkip(latest);
                onOpenChange(false);
              }}
            >
              {t("frontends.updateNotice.update.skip")}
            </Button>
            <DialogClose render={<Button variant="secondary" disabled={isBusy} pendingAnnouncement={t("common.working")} />}>
              {t("frontends.updateNotice.update.desktopLater")}
            </DialogClose>
            {triggerAction && !showDownloadLink ? (
              <Button
                variant="primary"
                disabled={isBusy}
                data-pending={isBusy || undefined}
                pendingAnnouncement={t("common.working")}
                onClick={() => {
                  void triggerAction(latest);
                }}
              >
                {primaryLabel}
              </Button>
            ) : info.latest ? (
              <Button variant="primary" render={<a href={info.latest.url} target="_blank" rel="noreferrer noopener" />}>
                {t("frontends.updateNotice.update.desktopOpenDownload")}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex items-center justify-between gap-2">
          <Tag tone={isSigned ? "green" : "neutral"}>
            {t(isSigned ? "frontends.updateNotice.update.desktopSignedBadge" : "frontends.updateNotice.update.desktopManualBadge")}
          </Tag>
        </div>
        {isSigned ? (
          <NoticeCard
            variant="band"
            status="success"
            leading={<ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
            title={t("frontends.updateNotice.update.desktopTrust", { current: info.version })}
          />
        ) : (
          <NoticeCard
            variant="band"
            status="info"
            leading={<Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
            title={t(
              state.unavailableReason === "unsigned-build"
                ? "frontends.updateNotice.update.desktopManualUnsigned"
                : "frontends.updateNotice.update.desktopManualUnavailable",
            )}
          />
        )}
        {state.phase === "error" ? (
          <NoticeCard variant="band" status="danger" role="alert" title={errorTitle}>
            <div className="flex flex-col gap-2">
              <p className="text-xs leading-[1.45] text-fg">{errorBody}</p>
              <code className="block break-words rounded-md border border-line bg-bg px-2.5 py-2 font-mono text-xs leading-[1.45] text-red-ink">
                {state.error || t("frontends.updateNotice.about.saveFailed", { error: "" }).replace(/:\s*$/, "")}
              </code>
            </div>
          </NoticeCard>
        ) : state.phase === "rollout-deferred" ? (
          <NoticeCard
            variant="band"
            status="info"
            role="status"
            title={t("frontends.updateNotice.update.desktopRolloutDeferredTitle", { version: latest })}
          >
            <p className="text-xs leading-[1.45] text-fg">
              {t("frontends.updateNotice.update.desktopRolloutDeferredBody", { version: latest })}
            </p>
          </NoticeCard>
        ) : state.phase === "up-to-date" ? (
          <NoticeCard
            variant="band"
            status="info"
            role="status"
            title={t("frontends.updateNotice.update.desktopManifestPendingTitle")}
          >
            <p className="text-xs leading-[1.45] text-fg">
              {t("frontends.updateNotice.update.desktopManifestPendingBody", { version: latest })}
            </p>
          </NoticeCard>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-fg">{progressLabel}</span>
              {progressMeta ? <span className="font-mono text-muted">{progressMeta}</span> : null}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-panel" aria-hidden="true">
              <div className="h-full rounded-full bg-select transition-[width] duration-200" style={{ width: `${progressPct}%` }} />
            </div>
            <p className="text-xs leading-[1.45] text-muted">
              {t("frontends.updateNotice.update.desktopBackupHint", { current: info.version, latest })}
            </p>
          </div>
        )}
        {info.latest ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              href={info.latest.url}
              target="_blank"
              rel="noreferrer noopener"
              className={`inline-flex w-fit items-center gap-1 rounded-sm text-sm font-semibold text-select-ink underline-offset-2 hover:underline ${focusRing}`}
            >
              {t("frontends.updateNotice.update.notes", { version: latest })}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
            <a
              href={info.latest.url}
              target="_blank"
              rel="noreferrer noopener"
              className={`inline-flex w-fit items-center gap-1 rounded-sm text-xs text-muted underline-offset-2 hover:underline ${focusRing}`}
            >
              {t("frontends.updateNotice.update.desktopDownloadManual")}
            </a>
          </div>
        ) : null}
      </Dialog>
    );
  }

  const prompt = [
    t("frontends.updateNotice.update.prompt.intro", { current: info.version, latest }),
    t(`frontends.updateNotice.update.prompt.${info.install}`),
    t("frontends.updateNotice.update.prompt.guide", { url: t("frontends.updateNotice.update.docs") }),
    t("frontends.updateNotice.update.prompt.keep"),
    t("frontends.updateNotice.update.prompt.verify", { latest }),
  ].join("\n");
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.updateNotice.update.title", { version: latest })}
      description={t("frontends.updateNotice.update.body", { current: info.version })}
      closeLabel={t("frontends.updateNotice.about.close")}
      className="w-120 max-w-[calc(100vw-2rem)]"
      footer={
        <>
          <Button
            variant="secondary"
            pendingAnnouncement={t("common.working")}
            onClick={() => {
              onSkip(latest);
              onOpenChange(false);
            }}
          >
            {t("frontends.updateNotice.update.skip")}
          </Button>
          <DialogClose render={<Button pendingAnnouncement={t("common.working")} />}>{t("frontends.updateNotice.update.done")}</DialogClose>
        </>
      }
    >
      <Tabs defaultValue="agent" className="flex flex-col gap-3">
        <TabsList aria-label={t("frontends.updateNotice.update.tabs")}>
          <TabsTab value="agent">{t("frontends.updateNotice.update.agent")}</TabsTab>
          {manualTabs.map((tab) => (
            <TabsTab key={tab} value={tab}>
              {t(`frontends.updateNotice.update.${tab}`)}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="agent">
          <CopyBlock title={t("frontends.updateNotice.update.promptTitle")} copyLabel={t("frontends.updateNotice.update.copyPrompt")} text={prompt} />
        </TabsPanel>
        {manualTabs.map((tab) => (
          <TabsPanel key={tab} value={tab}>
            <CopyBlock mono title={t("frontends.updateNotice.update.terminal")} copyLabel={t("frontends.updateNotice.update.copy")} text={updateCommands(tab, latest).join("\n")} />
          </TabsPanel>
        ))}
      </Tabs>
      {info.latest ? (
        <a href={info.latest.url} target="_blank" rel="noreferrer noopener" className={`inline-flex w-fit items-center gap-1 rounded-sm text-sm font-semibold text-select-ink underline-offset-2 hover:underline ${focusRing}`}>
          {t("frontends.updateNotice.update.notes", { version: latest })}
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </a>
      ) : null}
    </Dialog>
  );
}
