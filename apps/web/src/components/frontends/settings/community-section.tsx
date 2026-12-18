import { Globe, Network, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusLine } from "@/components/ui/status-line";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { cn } from "@/lib/utils";
import { Card, useFailureText } from "./parts";
import type { CommunityFeatureSummary, Outcome, SettingsFailure, SettingsProps } from "./types";

type Feature = "explore" | "federation";

/** Settings > Community (PAP-A-173, redesigned in board "Configurações · comunidade"): live status, moderation lists, and admin switches. */
type SectionProps = {
  community: SettingsProps["community"];
  onTurnOn: SettingsProps["onCommunityTurnOn"];
  onTurnOff: SettingsProps["onCommunityTurnOff"];
  onSaveFederationConfig?: SettingsProps["onSaveFederationConfig"];
  onSaveExploreConfig?: SettingsProps["onSaveExploreConfig"];
  onBlocklistAdd?: SettingsProps["onBlocklistAdd"];
  onBlocklistRemove?: SettingsProps["onBlocklistRemove"];
  onExploreUnblock?: SettingsProps["onExploreUnblock"];
};

export function CommunitySection({ community, onTurnOn, onTurnOff, onSaveFederationConfig, onSaveExploreConfig, ...explore }: SectionProps) {
  if (community === undefined)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    );
  return (
    <>
      {community.explore ? (
        <FeatureCard feature="explore" info={community.explore} onTurnOn={onTurnOn} onTurnOff={onTurnOff}>
          {community.explore.canChange && onSaveExploreConfig ? <ExploreConfigForm info={community.explore} onSave={onSaveExploreConfig} /> : null}
          {community.explore.on ? <ExploreModeration info={community.explore} {...explore} /> : null}
        </FeatureCard>
      ) : null}
      {community.federation ? (
        <FeatureCard feature="federation" info={community.federation} onTurnOn={onTurnOn} onTurnOff={onTurnOff}>
          {community.federation.canChange && onSaveFederationConfig ? <FederationConfigForm info={community.federation} onSave={onSaveFederationConfig} /> : null}
        </FeatureCard>
      ) : null}
    </>
  );
}

function FeatureIcon({ feature, on }: { feature: Feature; on: boolean }) {
  const Icon = feature === "explore" ? Globe : Network;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line",
        on ? "bg-green-soft text-green-soft-ink" : "bg-surface text-muted",
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

function FeatureCard({
  feature,
  info,
  onTurnOn,
  onTurnOff,
  children,
}: {
  feature: Feature;
  info: CommunityFeatureSummary;
  onTurnOn: SettingsProps["onCommunityTurnOn"];
  onTurnOff: SettingsProps["onCommunityTurnOff"];
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const failureText = useFailureText();
  const turnOffButton = useRef<HTMLButtonElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | undefined>();
  const k = `frontends.settings.community.${feature}` as const;
  const when = info.consent ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(info.consent.at) : "";
  const consentLine = info.on && info.consent ? t("frontends.settings.community.onBy", { by: info.consent.by, when, version: info.consent.version }) : null;
  const termsChanged = !info.on && Boolean(info.consent && !info.consent.current);
  const status = info.on
    ? info.announced !== undefined
      ? { live: true, text: t("frontends.settings.community.explore.announcing", { count: info.announced, peers: info.peers ?? 0 }) }
      : info.listening !== undefined
        ? {
            live: Boolean(info.listening),
            text: info.listening ? t("frontends.settings.community.listening", { address: info.listening }) : t("frontends.settings.community.noListener"),
          }
        : null
    : null;
  const canAct = info.canChange;
  const hasFooterLeft = Boolean(consentLine || !info.canChange);
  const hasFooter = hasFooterLeft || canAct;

  return (
    <Card
      labelledBy={id}
      leading={<FeatureIcon feature={feature} on={info.on} />}
      title={t(`${k}.title`)}
      aside={<Tag tone={info.on ? "green" : "neutral"}>{info.on ? t("frontends.settings.community.on") : t("frontends.settings.community.off")}</Tag>}
    >
      {termsChanged ? <InlineNotice tone="warning">{t(`${k}.changed`)}</InlineNotice> : null}
      {!info.on && !termsChanged ? <p className="text-sm leading-[1.45] text-muted">{t(`${k}.offText`)}</p> : null}
      {status ? (
        <div className="rounded-lg border border-line bg-bg px-3.5 py-2.5">
          <StatusLine on={status.live} text={status.text} className="font-medium" />
        </div>
      ) : null}
      {info.listenError ? <InlineNotice tone="error">{t("frontends.settings.community.federation.listenError", { error: info.listenError })}</InlineNotice> : null}
      {children}
      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
      {hasFooter ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
          {hasFooterLeft ? (
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {consentLine ? <p className="text-xs text-muted">{consentLine}</p> : null}
              {!info.canChange ? <p className="text-xs text-muted">{t("frontends.settings.community.adminOnly")}</p> : null}
            </div>
          ) : null}
          {canAct ? (
            info.on ? (
              <Button ref={turnOffButton} size="sm" variant="destructive" onClick={() => setConfirm(true)}>
                {t("frontends.settings.community.turnOff")}
              </Button>
            ) : (
              <Button size="sm" onClick={() => onTurnOn(feature)}>
                {t("frontends.settings.community.seeRisks")}
              </Button>
            )
          ) : null}
        </div>
      ) : null}
      <AlertDialog
        open={confirm}
        onOpenChange={setConfirm}
        pendingAnnouncement={t("frontends.settings.working")}
        title={t(`${k}.offTitle`)}
        description={t(`${k}.offBody`)}
        cancelLabel={t("frontends.settings.community.cancel")}
        confirmLabel={t("frontends.settings.community.turnOff")}
        confirmDisabled={pending}
        contentProps={{ finalFocus: () => turnOffButton.current }}
        onConfirm={async () => {
          setPending(true);
          const outcome = await onTurnOff(feature);
          setPending(false);
          setFailure(outcome.ok ? undefined : outcome.failure);
          setConfirm(false);
        }}
      >
        <p className="text-sm text-muted">{t("frontends.settings.community.againRisks")}</p>
      </AlertDialog>
    </Card>
  );
}

/** Explore's custom bootstrap configuration (hot-restarts the sidecar). */
function ExploreConfigForm({ info, onSave }: { info: CommunityFeatureSummary; onSave: (bootstrap: string) => Promise<Outcome> }) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [bootstrap, setBootstrap] = useState(info.bootstrap ?? "");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | undefined>();
  useEffect(() => {
    setBootstrap(info.bootstrap ?? "");
  }, [info.bootstrap]);
  const k = "frontends.settings.community.explore" as const;
  const submit = async (next: string) => {
    setPending(true);
    setSaved(false);
    setFailure(undefined);
    const outcome = await onSave(next.trim());
    setPending(false);
    if (outcome.ok) setSaved(true);
    else setFailure(outcome.failure);
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit(bootstrap);
      }}
    >
      <h4 className="text-xs font-bold tracking-wide text-fg uppercase">{t(`${k}.bootstrapHeading`)}</h4>
      <TextField
        label={t(`${k}.bootstrapLabel`)}
        placeholder={t(`${k}.bootstrapPlaceholder`)}
        value={bootstrap}
        onChange={(event) => {
          setBootstrap(event.target.value);
          setSaved(false);
        }}
        disabled={pending}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-xs leading-[1.45] text-muted">{t(`${k}.bootstrapHint`)}</p>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={pending || bootstrap === ""}
            onClick={() => {
              setBootstrap("");
              void submit("");
            }}
          >
            {t(`${k}.bootstrapRestore`)}
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={pending}>
            {t(`${k}.bootstrapSave`)}
          </Button>
        </div>
      </div>
      {saved ? <InlineNotice tone="info">{t(`${k}.bootstrapSaved`)}</InlineNotice> : null}
      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
    </form>
  );
}

/** Federation's public HTTPS URL and ActivityPub listener address (hot-reloads the listener). */
function FederationConfigForm({ info, onSave }: { info: CommunityFeatureSummary; onSave: (publicUrl: string, listenAddr: string) => Promise<Outcome> }) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [publicUrl, setPublicUrl] = useState(info.publicUrl ?? "");
  const [listenAddr, setListenAddr] = useState(info.listenAddr ?? "");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | undefined>();
  useEffect(() => {
    setPublicUrl(info.publicUrl ?? "");
    setListenAddr(info.listenAddr ?? "");
  }, [info.publicUrl, info.listenAddr]);
  const k = "frontends.settings.community.federation" as const;
  const defaultAddr = info.defaultListenAddr || "127.0.0.1:4778";
  const submit = async (nextUrl: string, nextListen: string) => {
    setPending(true);
    setSaved(false);
    setFailure(undefined);
    const outcome = await onSave(nextUrl.trim(), nextListen.trim());
    setPending(false);
    if (outcome.ok) setSaved(true);
    else setFailure(outcome.failure);
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit(publicUrl, listenAddr);
      }}
    >
      <TextField
        label={t(`${k}.publicUrlLabel`)}
        placeholder={t(`${k}.publicUrlPlaceholder`)}
        description={t(`${k}.publicUrlHint`)}
        value={publicUrl}
        onChange={(event) => {
          setPublicUrl(event.target.value);
          setSaved(false);
        }}
        disabled={pending}
      />
      <TextField
        label={t(`${k}.listenAddrLabel`)}
        placeholder={defaultAddr}
        description={t(`${k}.listenAddrHint`, { defaultAddr })}
        value={listenAddr}
        onChange={(event) => {
          setListenAddr(event.target.value);
          setSaved(false);
        }}
        disabled={pending}
      />
      <InlineNotice tone="info">{t(`${k}.hotReloadHint`)}</InlineNotice>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={pending}>
          {t(`${k}.saveConfig`)}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={pending || publicUrl === ""}
          onClick={() => {
            setPublicUrl("");
            void submit("", listenAddr);
          }}
        >
          {t(`${k}.clearPublicUrl`)}
        </Button>
      </div>
      {saved ? <InlineNotice tone="info">{t(`${k}.configSaved`)}</InlineNotice> : null}
      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
    </form>
  );
}

/** Explore's block lists and the person's own blocks. */
function ExploreModeration({
  info,
  onBlocklistAdd,
  onBlocklistRemove,
  onExploreUnblock,
}: { info: CommunityFeatureSummary } & Omit<SectionProps, "community" | "onTurnOn" | "onTurnOff">) {
  const { t, i18n } = useTranslation();
  const failureText = useFailureText();
  const addListButton = useRef<HTMLButtonElement>(null);
  const blocksHeading = useRef<HTMLHeadingElement>(null);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | undefined>();
  const k = "frontends.settings.community.explore" as const;
  const date = (ms: number) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "short" }).format(ms);
  const run = async (action: () => Promise<Outcome>) => {
    setPending(true);
    const outcome = await action();
    setPending(false);
    setFailure(outcome.ok ? undefined : outcome.failure);
    return outcome.ok;
  };
  const lists = info.blocklists ?? [];
  const blocks = info.blocks ?? [];
  const can = info.canChange;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-bold tracking-wide text-muted uppercase">{t(`${k}.blocklists`)}</h4>
            {lists.length > 0 ? <Tag>{lists.length}</Tag> : null}
          </div>
          {can && onBlocklistAdd ? (
            <Button ref={addListButton} size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              {t(`${k}.addList`)}
            </Button>
          ) : null}
        </div>
        {lists.length === 0 ? (
          <EmptyState size="sm" illustration={<EmptyIllustration kind="empty" scale={0.6} />} title={t(`${k}.noBlocklists`)} />
        ) : (
          <ul aria-label={t(`${k}.blocklists`)} className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-bg">
            {lists.map((list) => (
              <li key={list.url} className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold text-fg">{t(`${k}.listLine`, { name: list.name, count: list.entries })}</span>
                  <span className={cn("truncate text-xs", list.lastError ? "text-red-ink" : "text-muted")}>
                    {list.lastError ? t(`${k}.listError`, { error: list.lastError }) : list.fetchedAt ? t(`${k}.fetched`, { when: date(list.fetchedAt) }) : t(`${k}.notFetched`)}
                  </span>
                </div>
                {can && onBlocklistRemove ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pending}
                    onClick={async () => {
                      if (await run(() => onBlocklistRemove(list.url))) requestAnimationFrame(() => addListButton.current?.focus());
                    }}
                  >
                    {t(`${k}.remove`)}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h4 ref={blocksHeading} tabIndex={-1} className="text-xs font-bold tracking-wide text-muted uppercase outline-none">
            {t(`${k}.blocks`)}
          </h4>
          {blocks.length > 0 ? <Tag>{blocks.length}</Tag> : null}
        </div>
        {blocks.length === 0 ? (
          <EmptyState size="sm" illustration={<EmptyIllustration kind="empty" scale={0.6} />} title={t(`${k}.noBlocks`)} />
        ) : (
          <ul aria-label={t(`${k}.blocks`)} className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-bg">
            {blocks.map((block) => (
              <li key={`${block.kind}:${block.value}`} className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm">
                <Tag>{t(`${k}.${block.kind}`)}</Tag>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{block.value}</span>
                {can && onExploreUnblock ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pending}
                    onClick={async () => {
                      if (await run(() => onExploreUnblock(block.kind, block.value))) requestAnimationFrame(() => blocksHeading.current?.focus());
                    }}
                  >
                    {t(`${k}.unblock`)}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
      {adding && onBlocklistAdd ? (
        <AddListDialog
          onClose={() => setAdding(false)}
          onAdd={(url, key) => run(() => onBlocklistAdd(url, key))}
          pending={pending}
          finalFocus={() => addListButton.current}
        />
      ) : null}
    </div>
  );
}

function AddListDialog({
  onClose,
  onAdd,
  pending,
  finalFocus,
}: {
  onClose: () => void;
  onAdd: (url: string, key: string) => Promise<boolean>;
  pending: boolean;
  finalFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const k = "frontends.settings.community.explore" as const;
  const valid = url.trim().startsWith("https://") && key.trim().length > 8;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || pending) return;
    void onAdd(url.trim(), key.trim()).then((ok) => {
      if (ok) onClose();
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      pendingAnnouncement={t("frontends.settings.working")}
      title={t(`${k}.addTitle`)}
      description={t(`${k}.addBody`)}
      closeLabel={t("frontends.settings.community.cancel")}
      contentProps={{ finalFocus }}
      className="w-110 max-w-[calc(100vw-2rem)]"
    >
      <form className="flex flex-col gap-3.5" onSubmit={submit} noValidate>
        <TextField label={t(`${k}.url`)} placeholder="https://" value={url} onValueChange={setUrl} autoComplete="off" spellCheck={false} autoFocus />
        <TextField label={t(`${k}.key`)} placeholder="ed25519:" value={key} onValueChange={setKey} autoComplete="off" spellCheck={false} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("frontends.settings.working")} />}>{t("frontends.settings.community.cancel")}</DialogClose>
          <Button type="submit" disabled={!valid || pending} data-pending={pending || undefined} pendingAnnouncement={t("frontends.settings.working")}>
            {t(`${k}.add`)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
