import { Check, Copy, ExternalLink, FolderOpen, History } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Tag } from "@/components/ui/tag";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";
import { backupEvery, backupSize, nearDay, restoreCommand } from "./model";
import { Card, useFailureText } from "./parts";
import type { BackupStatus, SettingsFailure, SettingsProps, VersionedBackupEntry } from "./types";

type BackupsProps = Pick<SettingsProps, "backup" | "backupError" | "onBackupNow" | "backupDocsUrl" | "onOpenBackupsFolder"> & { now: number };

const envLines = [
  "PAPRIKA_BACKUP_TO=s3://bucket/paprika",
  "PAPRIKA_BACKUP_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com",
  "PAPRIKA_BACKUP_S3_ACCESS_KEY_ID=…",
  "PAPRIKA_BACKUP_S3_SECRET_ACCESS_KEY=…",
];

function Code({ lines }: { lines: readonly string[] }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-[1.6] text-fg">
      <code>{lines.join("\n")}</code>
    </pre>
  );
}

function Fact({ label, value, sub, mono }: { label: string; value: string; sub?: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:gap-3">
      <dt className="w-36 shrink-0 text-xs font-semibold text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("break-words text-sm text-fg", mono && "font-mono text-xs")}>{value}</span>
        {sub ? <span className="text-xs text-muted">{sub}</span> : null}
      </dd>
    </div>
  );
}

function useMoment(now: number) {
  const { t, i18n } = useTranslation();
  return (iso: string) => {
    const at = Date.parse(iso);
    const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit" }).format(at);
    const near = nearDay(at, now);
    if (near) return t(`frontends.settings.backups.${near}`, { time });
    const day = new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: "numeric", month: "short" }).format(at);
    return t("frontends.settings.backups.on", { day, time });
  };
}

export function BackupsSection({ backup, backupError, onBackupNow, backupDocsUrl, onOpenBackupsFolder, now }: BackupsProps) {
  const { t } = useTranslation();
  const id = useId();
  if (backupError) return <InlineNotice tone="error">{backupError}</InlineNotice>;
  if (!backup) return null;
  return (
    <div className="flex flex-col gap-4">
      {backup.versioned && backup.versioned.length > 0 ? (
        <VersionedList id={`${id}-versioned`} entries={backup.versioned} onOpenFolder={onOpenBackupsFolder} now={now} />
      ) : null}
      {backup.configured ? <Schedule id={`${id}-status`} backup={backup} onBackupNow={onBackupNow} now={now} /> : <Off id={`${id}-status`} docsUrl={backupDocsUrl} />}
      <Restore id={`${id}-restore`} file={backup.last?.ok ? backup.last.file : undefined} />
      <span className="sr-only" aria-live="polite">
        {backup.running ? t("frontends.settings.backups.running") : ""}
      </span>
    </div>
  );
}

function VersionedList({
  id,
  entries,
  onOpenFolder,
  now,
}: {
  id: string;
  entries: VersionedBackupEntry[];
  onOpenFolder?: () => void;
  now: number;
}) {
  const { t, i18n } = useTranslation();
  const moment = useMoment(now);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <History aria-hidden="true" className="size-4 shrink-0 text-select-ink" />
          <h3 id={id} className="text-[15px] font-bold text-fg">
            {t("frontends.settings.backups.versionedTitle")}
          </h3>
          <Tag tone="select">{t("frontends.settings.backups.versionedCount", { count: entries.length })}</Tag>
        </div>
        {onOpenFolder ? (
          <Button size="sm" variant="secondary" onClick={onOpenFolder}>
            <FolderOpen aria-hidden="true" />
            {t("frontends.settings.backups.versionedOpenFolder")}
          </Button>
        ) : null}
      </div>
      <p className="text-sm leading-[1.45] text-muted">{t("frontends.settings.backups.versionedSub")}</p>
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => {
          const kindLabel = t(
            entry.kind === "pre-update"
              ? "frontends.settings.backups.versionedKindPreUpdate"
              : "frontends.settings.backups.versionedKindMigration",
          );
          const meta = `${moment(entry.createdAt)} · ${backupSize(entry.sizeBytes, i18n.resolvedLanguage)} · ${kindLabel}`;
          const cmd = restoreCommand(entry.file);
          const isCopied = copiedFile === entry.file;
          return (
            <li
              key={entry.file}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                <Tag>{`${entry.fromVersion} → ${entry.toVersion}`}</Tag>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-mono text-xs font-semibold text-fg">{entry.file}</span>
                  <span className="text-xs text-muted">{meta}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Tag tone={entry.usedForRollback ? "yellow" : "green"}>
                  {t(
                    entry.usedForRollback
                      ? "frontends.settings.backups.versionedUsedRollback"
                      : "frontends.settings.backups.versionedRestorable",
                  )}
                </Tag>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    if (await copyText(cmd)) setCopiedFile(entry.file);
                  }}
                >
                  {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {isCopied ? t("frontends.settings.copied") : t("frontends.settings.backups.versionedCopyRestore")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StateTag({ backup }: { backup: BackupStatus }) {
  const { t } = useTranslation();
  if (backup.running) return <Tag>{t("frontends.settings.backups.running")}</Tag>;
  if (backup.last && !backup.last.ok) return <Tag tone="yellow">{t("frontends.settings.backups.failed")}</Tag>;
  if (backup.last) return <Tag tone="green">{t("frontends.settings.backups.upToDate")}</Tag>;
  return <Tag>{t("frontends.settings.backups.none")}</Tag>;
}

function Schedule({ id, backup, onBackupNow, now }: { id: string; backup: BackupStatus; onBackupNow: () => Promise<{ ok: boolean; failure?: SettingsFailure }>; now: number }) {
  const { t, i18n } = useTranslation();
  const moment = useMoment(now);
  const failureText = useFailureText();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const last = backup.last;
  const every = backup.everySeconds ? backupEvery(backup.everySeconds) : undefined;
  const everyText = every ? t(`frontends.settings.backups.every.${every.unit}`, { count: every.count }) : undefined;
  const run = async () => {
    setPending(true);
    setFailure(undefined);
    const result = await onBackupNow();
    setPending(false);
    if (!result.ok) setFailure(result.failure);
  };
  const lastValue = last
    ? last.ok
      ? `${moment(last.at)}${last.size ? ` · ${backupSize(last.size, i18n.resolvedLanguage)}` : ""}`
      : t("frontends.settings.backups.notSent", { when: moment(last.at) })
    : t("frontends.settings.backups.never");
  const nextValue = backup.running ? t("frontends.settings.backups.afterThis") : backup.next ? moment(backup.next) : "—";
  const nextSub = last && !last.ok && !backup.running ? t("frontends.settings.backups.retry") : everyText;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-line bg-panel p-5">
      <div className="flex items-center gap-2">
        <h3 id={id} className="flex-1 text-[15px] font-bold text-fg">
          {t("frontends.settings.backups.card")}
        </h3>
        <StateTag backup={backup} />
      </div>
      <dl className="flex flex-col">
        <Fact label={t("frontends.settings.backups.destination")} value={backup.destination ?? "—"} mono />
        <Fact label={t("frontends.settings.backups.last")} value={lastValue} sub={last?.ok ? last.file : undefined} />
        <Fact label={t("frontends.settings.backups.next")} value={nextValue} sub={nextSub} />
        {backup.retention ? <Fact label={t("frontends.settings.backups.keeps")} value={t("frontends.settings.backups.retention", { daily: backup.retention.daily, weekly: backup.retention.weekly })} /> : null}
      </dl>
      {last && !last.ok && last.error ? <InlineNotice tone="error">{t("frontends.settings.backups.error", { message: last.error })}</InlineNotice> : null}
      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
      <div>
        <Button size="sm" variant="secondary" onClick={run} disabled={backup.running || pending} data-pending={pending ? "" : undefined} pendingAnnouncement={t("frontends.settings.working")}>
          {backup.running ? t("frontends.settings.backups.running") : t("frontends.settings.backups.now")}
        </Button>
      </div>
    </section>
  );
}

function Off({ id, docsUrl }: { id: string; docsUrl: string }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-line bg-panel p-5">
      <div className="flex items-center gap-2">
        <h3 id={id} className="flex-1 text-[15px] font-bold text-fg">
          {t("frontends.settings.backups.offTitle")}
        </h3>
        <Tag>{t("frontends.settings.backups.off")}</Tag>
      </div>
      <p className="text-sm leading-[1.45] text-muted">{t("frontends.settings.backups.offText")}</p>
      <Code lines={envLines} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" render={<a href={docsUrl} target="_blank" rel="noopener noreferrer" />}>
          {t("frontends.settings.backups.howTo")}
          <ExternalLink aria-hidden="true" />
        </Button>
        <Button size="sm" variant="secondary" disabled>
          {t("frontends.settings.backups.now")}
        </Button>
      </div>
    </section>
  );
}

function Restore({ id, file }: { id: string; file?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const command = restoreCommand(file ?? t("frontends.settings.backups.anyFile"));
  return (
    <Card labelledBy={id} title={t("frontends.settings.backups.restore")} description={t("frontends.settings.backups.restoreText")}>
      <Code lines={[command]} />
      <div>
        <Button size="sm" variant="ghost" className="px-2 text-select-ink" onClick={async () => setCopied(await copyText(command))}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t("frontends.settings.copied") : t("frontends.settings.backups.copyCommand")}
        </Button>
      </div>
    </Card>
  );
}
