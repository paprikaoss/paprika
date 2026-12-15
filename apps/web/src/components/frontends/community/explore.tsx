import { Globe, Library, Search, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusLine } from "@/components/ui/status-line";
import { Tag } from "@/components/ui/tag";
import { useAsyncAction } from "@/lib/use-async-action";
import { cn, focusRing } from "@/lib/utils";
import type { ExploreCard, ExplorePageProps, PublishableLibrary } from "./types";

const maxTags = 8;
const maxAnnounceTags = 8;
const tagRe = /^[a-z0-9][a-z0-9-]{0,31}$/;
const licenses = ["CC-BY-4.0", "CC0-1.0", "MIT", "Apache-2.0", "ISC"] as const;

type View = "gallery" | "yours";

/** The most frequent tags of the results, for the filter chips. */
export function topTags(entries: readonly ExploreCard[]): string[] {
  const count = new Map<string, number>();
  for (const entry of entries) for (const tag of entry.tags) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxTags)
    .map(([tag]) => tag);
}

function useSize() {
  const { i18n } = useTranslation();
  return (bytes: number) => {
    if (bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    const nf = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
    return mb >= 1 ? `${nf.format(mb)} MB` : `${nf.format(Math.max(1, Math.round(bytes / 1024)))} KB`;
  };
}

function useAgo(now: number) {
  const { i18n } = useTranslation();
  return (ms: number) => {
    const rtf = new Intl.RelativeTimeFormat(i18n.language, { numeric: "auto" });
    const minutes = Math.round((ms - now) / 60000);
    if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
    return rtf.format(Math.round(hours / 24), "day");
  };
}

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
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-panel/40 px-4 py-8 text-center">
      <IconBadge tone="neutral">{icon}</IconBadge>
      <p className="max-w-lg text-sm text-muted">{text}</p>
    </div>
  );
}

/**
 * The Explore page of the overview (PAP-A-174, redesigned in board "Hierarquia visual · 4 telas"): search the
 * libraries other people announce, filter by tag, open one, install it read only or block its publisher.
 */
export function ExplorePage(props: ExplorePageProps) {
  const { t } = useTranslation();
  const { info, entries, query, onQueryChange } = props;
  const headingId = useId();
  const turnOffButton = useRef<HTMLButtonElement>(null);
  const [tag, setTag] = useState("");
  const [open, setOpen] = useState<ExploreCard | null>(null);
  const [installed, setInstalled] = useState<{ name: string; version: number } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [view, setView] = useState<View>("gallery");
  const off = useAsyncAction();
  const now = props.now ?? Date.now();
  const tags = useMemo(() => topTags(entries ?? []), [entries]);
  const shown = useMemo(() => (entries ?? []).filter((entry) => !tag || entry.tags.includes(tag)), [entries, tag]);

  return (
    <section aria-labelledby={headingId} className="flex max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <IconBadge tone={info.on ? "green" : "neutral"}>
            <Globe />
          </IconBadge>
          <div className="flex min-w-0 flex-col gap-1.5">
            <h1 id={headingId} className="flex flex-wrap items-center gap-2.5 text-[26px] leading-tight font-bold tracking-tight">
              {t("frontends.community.explore.name")}
              <Tag tone={info.on ? "green" : "neutral"}>{info.on ? t("frontends.community.explore.on") : t("frontends.community.explore.off")}</Tag>
            </h1>
            <p className="max-w-2xl text-sm leading-[1.45] text-muted">{t("frontends.community.explore.lead")}</p>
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
            <InlineNotice tone="warning">{t("frontends.community.explore.lockedStatus")}</InlineNotice>
          ) : (
            <div className="rounded-lg border border-line bg-bg px-3.5 py-2.5">
              <StatusLine on={false} text={t("frontends.community.explore.offStatus")} className="font-medium" />
            </div>
          )}
          <p className="text-sm leading-[1.45] text-muted">{t("frontends.community.explore.offText")}</p>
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3">
            <StatusLine
              on={info.running}
              text={info.running ? t("frontends.community.explore.peers", { count: info.neighbors }) : t("frontends.community.explore.notRunning")}
              className="font-medium"
            />
          </div>
          {props.libraries ? (
            <SegmentedControl stretch aria-label={t("frontends.community.explore.tabs")} value={view} onValueChange={(value) => value && setView(value as View)}>
              <SegmentedControlItem value="gallery">{t("frontends.community.explore.gallery")}</SegmentedControlItem>
              <SegmentedControlItem value="yours">{t("frontends.community.explore.yours", { count: (props.announced ?? []).length })}</SegmentedControlItem>
            </SegmentedControl>
          ) : null}
          {view === "yours" && props.libraries ? <YoursTab {...props} libraries={props.libraries} /> : null}
          {view === "gallery" ? (
            <>
              <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
                <SearchField
                  aria-label={t("frontends.community.explore.search")}
                  placeholder={t("frontends.community.explore.searchPlaceholder")}
                  clearLabel={t("frontends.community.explore.clear")}
                  value={query}
                  onValueChange={onQueryChange}
                />
                {tags.length > 0 ? (
                  <div role="group" aria-label={t("frontends.community.explore.tags")} className="flex flex-wrap gap-2 border-t border-line pt-3">
                    {["", ...tags].map((value) => (
                      <button
                        key={value || "all"}
                        type="button"
                        aria-pressed={tag === value}
                        onClick={() => setTag(value)}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-xs font-semibold",
                          tag === value ? "bg-select-soft text-select-soft-ink" : "bg-surface text-muted hover:text-fg",
                          focusRing,
                        )}
                      >
                        {value || t("frontends.community.explore.allTags")}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {installed ? (
                <InlineNotice tone="info">{t("frontends.community.explore.installed", { name: installed.name, version: installed.version })}</InlineNotice>
              ) : null}
              {props.error ? (
                <InlineNotice tone="error">{t("frontends.community.failed", { error: props.error })}</InlineNotice>
              ) : entries === undefined ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4" aria-busy="true">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-44 rounded-xl" />
                  ))}
                </div>
              ) : shown.length === 0 ? (
                <EmptyCard
                  icon={query.trim() || tag ? <Search /> : <Globe />}
                  text={query.trim() || tag ? t("frontends.community.explore.noMatch") : t("frontends.community.explore.empty")}
                />
              ) : (
                <ul aria-label={t("frontends.community.explore.results")} className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
                  {shown.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setOpen(entry)}
                        className={cn(
                          "flex h-full w-full cursor-pointer flex-col gap-3 rounded-xl border border-line bg-panel p-4 text-start transition-colors hover:border-select",
                          focusRing,
                        )}
                      >
                        <span className="flex items-start gap-3">
                          <IconBadge tone={entry.installed ? "green" : "select"}>
                            <Library />
                          </IconBadge>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-sm font-bold text-fg">{entry.name}</span>
                            <span className="truncate text-xs text-muted">{t("frontends.community.explore.key", { key: entry.publisherShort })}</span>
                          </span>
                        </span>
                        <span className="text-xs text-muted">
                          {[t("frontends.community.explore.components", { count: entry.components }), entry.license].filter(Boolean).join(" · ")}
                        </span>
                        <span className="mt-auto flex flex-wrap gap-1.5 border-t border-line pt-2.5">
                          {entry.tags.slice(0, 2).map((value) => (
                            <Tag key={value}>{value}</Tag>
                          ))}
                          <Tag tone={entry.installed ? "green" : "select"}>
                            {entry.installed ? t("frontends.community.explore.installedTag") : t("frontends.community.explore.fromOutside")}
                          </Tag>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </>
      )}
      {open ? (
        <DetailDialog
          entry={open}
          canBlock={info.canChange}
          now={now}
          onClose={() => setOpen(null)}
          onInstall={async () => {
            const res = await props.onInstall(open.id);
            setInstalled(res);
            setOpen(null);
          }}
          onBlock={async () => {
            await props.onBlockPublisher(open.publisher);
            setOpen(null);
          }}
        />
      ) : null}
      <AlertDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        pendingAnnouncement={t("common.working")}
        title={t("frontends.community.explore.offTitle")}
        description={t("frontends.community.explore.offBody")}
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

function DetailDialog({ entry, canBlock, now, onClose, onInstall, onBlock }: { entry: ExploreCard; canBlock: boolean; now: number; onClose: () => void; onInstall: () => Promise<void>; onBlock: () => Promise<void> }) {
  const { t } = useTranslation();
  const install = useAsyncAction();
  const block = useAsyncAction();
  const size = useSize();
  const ago = useAgo(now);
  const pkg = [size(entry.size), t("frontends.community.explore.components", { count: entry.components })].filter(Boolean).join(" · ");
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      pendingAnnouncement={t("common.working")}
      title={entry.name}
      closeLabel={t("frontends.community.close")}
      className="w-120 max-w-[calc(100vw-2rem)]"
      footer={
        <>
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.community.close")}</DialogClose>
          <Button
            disabled={!entry.installable || install.pending}
            data-pending={install.pending || undefined}
            pendingAnnouncement={t("common.working")}
            onClick={() => void install.run(onInstall)}
          >
            {entry.installed ? t("frontends.community.explore.update") : t("frontends.community.explore.install")}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        <Tag>{`v${entry.version}`}</Tag>
        <Tag tone="yellow">{t("frontends.community.explore.untrusted")}</Tag>
        {entry.tags.map((value) => (
          <Tag key={value}>{value}</Tag>
        ))}
      </div>
      {entry.description ? <p className="text-base leading-normal break-words text-fg">{entry.description}</p> : null}
      <dl className="flex flex-col gap-1.5 text-sm">
        {[
          [t("frontends.community.explore.publisher"), t("frontends.community.explore.key", { key: entry.publisherShort })],
          [t("frontends.community.explore.license"), entry.license || t("frontends.community.explore.noLicense")],
          [t("frontends.community.explore.announced"), ago(entry.announcedAt)],
          [t("frontends.community.explore.package"), pkg],
        ].map(([term, value]) => (
          <div key={term} className="flex gap-2">
            <dt className="w-28 shrink-0 text-muted">{term}</dt>
            <dd className="min-w-0 font-semibold break-all text-fg">{value}</dd>
          </div>
        ))}
      </dl>
      <InlineNotice tone="warning">{t("frontends.community.explore.installNote")}</InlineNotice>
      {!entry.installable ? <InlineNotice tone="info">{t("frontends.community.explore.followInstead", { actor: entry.actor })}</InlineNotice> : null}
      {canBlock ? (
        <div>
          <Button size="sm" variant="ghost" disabled={block.pending} onClick={() => void block.run(onBlock)}>
            {t("frontends.community.explore.blockPublisher")}
          </Button>
        </div>
      ) : null}
      {install.error || block.error ? (
        <InlineNotice tone="error">{t("frontends.community.failed", { error: install.error || block.error })}</InlineNotice>
      ) : null}
    </Dialog>
  );
}

/** "Your libraries" (board "ADR 0020 · Anunciar no Explorar", redesigned in "Hierarquia visual · 4 telas"): announce a local library or withdraw it. */
function YoursTab({ info, libraries, announced = [], onAnnounce, onWithdraw }: ExplorePageProps & { libraries: readonly PublishableLibrary[] }) {
  const { t, i18n } = useTranslation();
  const [announcing, setAnnouncing] = useState<PublishableLibrary | null>(null);
  const [withdrawing, setWithdrawing] = useState<PublishableLibrary | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const withdraw = useAsyncAction();
  const byId = new Map(announced.map((entry) => [entry.libraryId, entry]));
  const date = (ms?: number) => (ms ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(ms) : "");
  const can = info.canChange;
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-sm leading-[1.45] text-muted">{t("frontends.community.explore.announceLead")}</p>
      {!can ? <InlineNotice tone="info">{t("frontends.community.explore.adminOnly")}</InlineNotice> : null}
      {libraries.length === 0 ? (
        <EmptyCard icon={<Library />} text={t("frontends.community.federation.noLibraries")} />
      ) : (
        <ul aria-label={t("frontends.community.explore.yoursList")} className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
          {libraries.map((library) => {
            const entry = byId.get(library.id);
            const detail = entry
              ? [
                  t("frontends.community.explore.announcedTag"),
                  entry.tags.join(", "),
                  entry.license,
                  entry.announcedAt ? t("frontends.community.explore.lastAnnounce", { when: date(entry.announcedAt) }) : t("frontends.community.explore.waiting"),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : library.version > 0
                ? t("frontends.community.federation.onlyHere")
                : t("frontends.community.explore.noVersion");
            return (
              <li key={library.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <IconBadge tone={entry ? "green" : "neutral"}>
                  <Library />
                </IconBadge>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-fg">{library.name}</span>
                    {library.version > 0 ? <Tag>{`v${library.version}`}</Tag> : null}
                  </div>
                  <span className="text-xs text-muted">{detail}</span>
                </div>
                {entry ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!can || !onWithdraw}
                    onClick={(event) => {
                      returnFocus.current = event.currentTarget;
                      setWithdrawing(library);
                    }}
                  >
                    {t("frontends.community.explore.withdraw")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={!can || library.version === 0 || !onAnnounce}
                    onClick={(event) => {
                      returnFocus.current = event.currentTarget;
                      setAnnouncing(library);
                    }}
                  >
                    {t("frontends.community.explore.announce")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {announcing && onAnnounce ? (
        <AnnounceDialog
          library={announcing}
          onClose={() => setAnnouncing(null)}
          onAnnounce={onAnnounce}
          finalFocus={() => returnFocus.current}
        />
      ) : null}
      <AlertDialog
        open={withdrawing !== null}
        onOpenChange={(next) => !next && setWithdrawing(null)}
        pendingAnnouncement={t("common.working")}
        title={t("frontends.community.explore.withdrawTitle", { name: withdrawing?.name ?? "" })}
        description={t("frontends.community.explore.withdrawBody")}
        cancelLabel={t("frontends.community.cancel")}
        confirmLabel={t("frontends.community.explore.withdraw")}
        confirmDisabled={withdraw.pending}
        contentProps={{ finalFocus: () => returnFocus.current }}
        onConfirm={() =>
          void withdraw.run(async () => {
            if (withdrawing && onWithdraw) await onWithdraw(withdrawing.id);
            setWithdrawing(null);
          })
        }
      >
        {withdraw.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: withdraw.error })}</InlineNotice> : null}
      </AlertDialog>
    </div>
  );
}

/** Turns typed text into a tag the server accepts ("Design System" → "design-system"), or "" when nothing is left. */
export const toTag = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

function AnnounceDialog({
  library,
  onClose,
  onAnnounce,
  finalFocus,
}: {
  library: PublishableLibrary;
  onClose: () => void;
  onAnnounce: NonNullable<ExplorePageProps["onAnnounce"]>;
  finalFocus?: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [license, setLicense] = useState<string>("CC-BY-4.0");
  const announce = useAsyncAction();
  const add = () => {
    const tag = toTag(text);
    if (tag && tagRe.test(tag) && !tags.includes(tag) && tags.length < maxAnnounceTags) setTags([...tags, tag]);
    setText("");
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.community.explore.announceTitle", { name: library.name })}
      closeLabel={t("frontends.community.close")}
      contentProps={finalFocus ? { finalFocus } : undefined}
      className="w-110 max-w-[calc(100vw-2rem)]"
      footer={
        <>
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.community.cancel")}</DialogClose>
          <Button
            disabled={announce.pending}
            data-pending={announce.pending || undefined}
            pendingAnnouncement={t("common.working")}
            onClick={() =>
              void announce.run(async () => {
                const pending = toTag(text);
                const all = pending && tagRe.test(pending) && !tags.includes(pending) && tags.length < maxAnnounceTags ? [...tags, pending] : tags;
                await onAnnounce(library.id, all, license);
                onClose();
              })
            }
          >
            {t("frontends.community.explore.announceAction")}
          </Button>
        </>
      }
    >
      <p className="text-base leading-normal text-fg">{t("frontends.community.explore.announceBody")}</p>
      <div className="flex flex-col gap-2">
        {tags.length > 0 ? (
          <ul aria-label={t("frontends.community.explore.tagList")} className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <li key={tag} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface py-0.5 ps-2.5 pe-1 text-xs font-semibold text-fg">
                {tag}
                <button
                  type="button"
                  aria-label={t("frontends.community.explore.removeTag", { tag })}
                  onClick={() => setTags(tags.filter((value) => value !== tag))}
                  className={cn("flex size-5 cursor-pointer items-center justify-center rounded-full text-muted hover:text-fg", focusRing)}
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <TextField
          label={t("frontends.community.explore.tagsLabel")}
          description={t("frontends.community.explore.tagsHint")}
          value={text}
          onValueChange={setText}
          disabled={tags.length >= maxAnnounceTags}
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add();
            }
          }}
        />
      </div>
      <Select label={t("frontends.community.explore.license")} options={licenses.map((value) => ({ value, label: value }))} value={license} onValueChange={(value) => value && setLicense(value)} />
      <InlineNotice tone="warning">{t("frontends.community.explore.withdrawNote")}</InlineNotice>
      {announce.error ? <InlineNotice tone="error">{t("frontends.community.failed", { error: announce.error })}</InlineNotice> : null}
    </Dialog>
  );
}
