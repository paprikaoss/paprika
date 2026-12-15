import { Library, Network, RefreshCw, Send, Shield } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { StatusLine } from "@/components/ui/status-line";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { useAsyncAction } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import type { FederationsPageProps, PublishableLibrary } from "./types";

type Tab = "following" | "published" | "blocks";

const licenses = ["CC-BY-4.0", "CC0-1.0", "MIT", "Apache-2.0", "ISC"] as const;

/** A suggested handle: the library name in lower case, letters, digits and _ only (the server checks it again). */
export const handleFor = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);

function IconBadge({ tone = "neutral", children }: { tone?: "green" | "select" | "neutral"; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line [&_svg]:size-4",
        tone === "green"
          ? "bg-green-soft text-green-soft-ink"
          : tone === "select"
            ? "bg-select-soft text-select-soft-ink"
            : "bg-surface text-muted",
      )}
    >
      {children}
    </span>
  );
}

function EmptyCard({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-panel/40 px-4 py-6 text-center">
      <IconBadge tone="neutral">{icon}</IconBadge>
      <p className="text-sm text-muted">{text}</p>
    </div>
  );
}

/**
 * The Federations (F2P) page of the overview (PAP-A-173, redesigned in board "Comunidade · Federações (F2P)"):
 * the listener's state, follow by handle, the libraries followed, the ones published outside and the blocks.
 */
export function FederationsPage(props: FederationsPageProps) {
  const { t, i18n } = useTranslation();
  const { info } = props;
  const headingId = useId();
  const turnOffButton = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<Tab>("following");
  const [confirmOff, setConfirmOff] = useState(false);
  const off = useAsyncAction();
  const date = (ms?: number) => (ms ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(ms) : "");
  const following = info.following.filter((entry) => entry.state !== "unfollow");
  const published = info.published.filter((entry) => !entry.withdrawnAt);

  return (
    <section aria-labelledby={headingId} className="flex max-w-3xl flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <IconBadge tone={info.on ? "green" : "neutral"}>
            <Network />
          </IconBadge>
          <div className="flex min-w-0 flex-col gap-1.5">
            <h1 id={headingId} className="flex flex-wrap items-center gap-2.5 text-[26px] leading-tight font-bold tracking-tight">
              {t("frontends.community.federation.name")}
              <Tag tone={info.on ? "green" : "neutral"}>{info.on ? t("frontends.community.federation.on") : t("frontends.community.federation.off")}</Tag>
            </h1>
            <p className="max-w-xl text-sm leading-[1.45] text-muted">{t("frontends.community.federation.lead")}</p>
          </div>
        </div>
        {info.on && info.canChange ? (
          <Button ref={turnOffButton} size="sm" variant="destructive" onClick={() => setConfirmOff(true)}>
            {t("frontends.community.turnOff")}
          </Button>
        ) : null}
      </div>

      {!info.on ? (
        <div className="flex flex-col gap-3.5 rounded-xl border border-line bg-panel p-5">
          {info.locked ? (
            <InlineNotice tone="warning">{t("frontends.community.federation.lockedStatus")}</InlineNotice>
          ) : (
            <div className="rounded-lg border border-line bg-bg px-3.5 py-2.5">
              <StatusLine on={false} text={t("frontends.community.federation.offStatus")} className="font-medium" />
            </div>
          )}
          <p className="text-sm leading-[1.45] text-muted">{t("frontends.community.federation.offText")}</p>
          {!info.locked ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3.5">
              <Button size="sm" onClick={props.onTurnOn}>
                {t("frontends.community.seeRisks")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
            <StatusLine
              on={info.listening !== ""}
              text={
                info.listening
                  ? t("frontends.community.federation.listening", { address: info.listening, url: info.publicUrl })
                  : t("frontends.community.federation.notListening")
              }
              className="font-medium"
            />
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5 text-xs">
              <Send aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
              <span className="font-semibold text-muted">{t("frontends.community.federation.queue")}</span>
              <Tag tone={info.queued > 0 ? "yellow" : "neutral"}>{t("frontends.community.federation.queued", { count: info.queued })}</Tag>
            </div>
          </div>

          <SegmentedControl stretch aria-label={t("frontends.community.federation.tabs")} value={tab} onValueChange={(value) => value && setTab(value as Tab)}>
            <SegmentedControlItem value="following">{t("frontends.community.federation.following", { count: following.length })}</SegmentedControlItem>
            <SegmentedControlItem value="published">{t("frontends.community.federation.published", { count: published.length })}</SegmentedControlItem>
            <SegmentedControlItem value="blocks">{t("frontends.community.federation.blocks", { count: info.blocks.length })}</SegmentedControlItem>
          </SegmentedControl>

          {tab === "following" ? <FollowingTab {...props} date={date} /> : null}
          {tab === "published" ? <PublishedTab {...props} /> : null}
          {tab === "blocks" ? <BlocksTab {...props} date={date} /> : null}
        </>
      )}

      <AlertDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        pendingAnnouncement={t("common.working")}
        title={t("frontends.community.federation.offTitle")}
        description={t("frontends.community.federation.offBody")}
        cancelLabel={t("frontends.community.cancel")}
        confirmLabel={t("frontends.community.turnOff")}
        confirmDisabled={off.pending}
        contentProps={{ finalFocus: () => turnOffButton.current }}
        onConfirm={() =>
          void off.run(async () => {
            await props.onTurnOff();
            setConfirmOff(false);
          })
        }
      >
        <p className="text-sm text-muted">{t("frontends.community.againRisks")}</p>
        {off.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: off.error })}</InlineNotice> : null}
      </AlertDialog>
    </section>
  );
}

function FollowingTab({ info, onFollow, onUnfollow, onPoll, date }: FederationsPageProps & { date: (ms?: number) => string }) {
  const { t } = useTranslation();
  const [acct, setAcct] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const follow = useAsyncAction();
  const row = useAsyncAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = acct.trim();
    if (!value) return;
    void follow.run(async () => {
      await onFollow(value);
      setAcct("");
    });
  };
  const following = info.following.filter((entry) => entry.state !== "unfollow");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-panel p-4">
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <TextField
            ref={inputRef}
            fieldClassName="min-w-56 flex-1"
            label={t("frontends.community.federation.followLabel")}
            placeholder="@biblioteca@servidor.org"
            value={acct}
            onValueChange={setAcct}
            disabled={!info.canChange || follow.pending}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" disabled={!info.canChange || follow.pending || acct.trim() === ""} data-pending={follow.pending || undefined} pendingAnnouncement={t("common.working")}>
            {t("frontends.community.federation.follow")}
          </Button>
        </form>
        <p className="text-xs leading-[1.45] text-muted">{t("frontends.community.federation.followHint")}</p>
        {follow.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: follow.error })}</InlineNotice> : null}
      </div>

      {row.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: row.error })}</InlineNotice> : null}

      {following.length === 0 ? (
        <EmptyCard icon={<Library />} text={t("frontends.community.federation.noFollowing")} />
      ) : (
        <ul aria-label={t("frontends.community.federation.followingList")} className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
          {following.map((entry) => (
            <li key={entry.actor} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <IconBadge tone="select">
                <Library />
              </IconBadge>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-mono text-sm font-semibold text-fg">{entry.acct}</span>
                  {entry.lastVersion > 0 ? <Tag>{`v${entry.lastVersion}`}</Tag> : null}
                  <Tag tone={entry.withdrawnAt ? "neutral" : entry.state === "accepted" ? "select" : "yellow"}>
                    {entry.withdrawnAt
                      ? t("frontends.community.federation.withdrawn")
                      : entry.state === "accepted"
                        ? t("frontends.community.federation.fromOutside")
                        : t("frontends.community.federation.pending")}
                  </Tag>
                </div>
                <span className={cn("text-xs", entry.lastError ? "text-red-ink" : "text-muted")}>
                  {entry.lastError
                    ? t("frontends.community.federation.lastError", { error: entry.lastError })
                    : entry.polledAt
                      ? t("frontends.community.federation.polledAt", { when: date(entry.polledAt) })
                      : t("frontends.community.federation.notPolled")}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" variant="secondary" disabled={!info.canChange || row.pending} onClick={() => void row.run(() => onPoll(entry.actor))}>
                  <RefreshCw aria-hidden="true" />
                  {t("frontends.community.federation.poll")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!info.canChange || row.pending}
                  onClick={async () => {
                    if (await row.run(() => onUnfollow(entry.actor))) requestAnimationFrame(() => inputRef.current?.focus());
                  }}
                >
                  {t("frontends.community.federation.unfollow")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PublishedTab({ info, libraries, onPublish, onWithdraw }: FederationsPageProps) {
  const { t } = useTranslation();
  const [publishing, setPublishing] = useState<PublishableLibrary | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const row = useAsyncAction();
  const outside = new Map(info.published.filter((entry) => !entry.withdrawnAt).map((entry) => [entry.libraryId, entry]));

  return (
    <div className="flex flex-col gap-4">
      {row.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: row.error })}</InlineNotice> : null}
      {libraries.length === 0 ? (
        <EmptyCard icon={<Library />} text={t("frontends.community.federation.noLibraries")} />
      ) : (
        <ul aria-label={t("frontends.community.federation.publishedList")} className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
          {libraries.map((library) => {
            const entry = outside.get(library.id);
            return (
              <li key={library.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <IconBadge tone={entry ? "green" : "neutral"}>
                  <Library />
                </IconBadge>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-fg">{library.version > 0 ? `${library.name} · v${library.version}` : library.name}</span>
                  </div>
                  <span className="text-xs text-muted">
                    {entry
                      ? t("frontends.community.federation.publishedAs", { handle: entry.handle, count: entry.followers })
                      : library.version > 0
                        ? t("frontends.community.federation.onlyHere")
                        : t("frontends.community.federation.neverPublished")}
                  </span>
                </div>
                {entry ? (
                  <Button size="sm" variant="destructive" disabled={!info.canChange || row.pending} onClick={() => void row.run(() => onWithdraw(library.id))}>
                    {t("frontends.community.federation.withdraw")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={!info.canChange || library.version === 0}
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setPublishing(library);
                    }}
                  >
                    {t("frontends.community.federation.publishOutside")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {publishing ? (
        <PublishDialog
          library={publishing}
          publicUrl={info.publicUrl}
          onClose={() => setPublishing(null)}
          onPublish={onPublish}
          finalFocus={() => triggerRef.current}
        />
      ) : null}
    </div>
  );
}

function PublishDialog({
  library,
  publicUrl,
  onClose,
  onPublish,
  finalFocus,
}: {
  library: PublishableLibrary;
  publicUrl: string;
  onClose: () => void;
  onPublish: FederationsPageProps["onPublish"];
  finalFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(() => handleFor(library.name));
  const [license, setLicense] = useState<string>("CC-BY-4.0");
  const publish = useAsyncAction();
  const valid = /^[a-z0-9_]{1,30}$/.test(handle);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || publish.pending) return;
    void publish.run(async () => {
      await onPublish(library.id, handle, license);
      onClose();
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.community.federation.publishTitle", { name: library.name })}
      description={publicUrl ? t("frontends.community.federation.publishBody", { url: publicUrl }) : t("frontends.community.federation.publishBodyNoUrl")}
      closeLabel={t("frontends.community.close")}
      contentProps={{ finalFocus }}
      className="w-110 max-w-[calc(100vw-2rem)]"
    >
      <form className="flex flex-col gap-3.5" onSubmit={submit} noValidate>
        <TextField
          label={t("frontends.community.federation.handle")}
          description={t("frontends.community.federation.handleHint")}
          value={handle}
          onValueChange={setHandle}
          invalid={!valid}
          autoComplete="off"
          spellCheck={false}
          autoFocus
        />
        <Select label={t("frontends.community.federation.license")} options={licenses.map((value) => ({ value, label: value }))} value={license} onValueChange={(value) => value && setLicense(value)} />
        <p className="text-xs leading-[1.45] text-muted">{t("frontends.community.federation.withdrawNote")}</p>
        {publish.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: publish.error })}</InlineNotice> : null}
        <div className="flex items-center justify-end gap-2 pt-1">
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.community.cancel")}</DialogClose>
          <Button type="submit" disabled={!valid || publish.pending} data-pending={publish.pending || undefined} pendingAnnouncement={t("common.working")}>
            {t("frontends.community.federation.publishOutside")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function BlocksTab({ info, onBlock, onUnblock, date }: FederationsPageProps & { date: (ms?: number) => string }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<"domain" | "actor">("domain");
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const action = useAsyncAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const v = value.trim();
    if (!v) return;
    void action.run(async () => {
      await onBlock(kind, v);
      setValue("");
    });
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-panel p-4">
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <SegmentedControl aria-label={t("frontends.community.federation.blockKind")} value={kind} onValueChange={(next) => next && setKind(next as "domain" | "actor")}>
            <SegmentedControlItem value="domain">{t("frontends.community.federation.domain")}</SegmentedControlItem>
            <SegmentedControlItem value="actor">{t("frontends.community.federation.actor")}</SegmentedControlItem>
          </SegmentedControl>
          <TextField
            ref={inputRef}
            fieldClassName="min-w-56 flex-1"
            aria-label={t("frontends.community.federation.blockValue")}
            placeholder={kind === "domain" ? "spam.example" : "https://spam.example/users/x"}
            value={value}
            onValueChange={setValue}
            disabled={!info.canChange || action.pending}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" variant="secondary" disabled={!info.canChange || action.pending || value.trim() === ""}>
            {t("frontends.community.federation.block")}
          </Button>
        </form>
        {action.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: action.error })}</InlineNotice> : null}
      </div>

      {info.blocks.length === 0 ? (
        <EmptyCard icon={<Shield />} text={t("frontends.community.federation.noBlocks")} />
      ) : (
        <ul aria-label={t("frontends.community.federation.blockList")} className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
          {info.blocks.map((block) => (
            <li key={`${block.kind}:${block.value}`} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <IconBadge tone="neutral">
                <Shield />
              </IconBadge>
              <Tag>{t(`frontends.community.federation.${block.kind}`)}</Tag>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{block.value}</span>
              <span className="text-xs text-muted">{date(block.at)}</span>
              <Button
                size="sm"
                variant="secondary"
                disabled={!info.canChange || action.pending}
                onClick={async () => {
                  if (await action.run(() => onUnblock(block.kind, block.value))) requestAnimationFrame(() => inputRef.current?.focus());
                }}
              >
                {t("frontends.community.federation.unblock")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
