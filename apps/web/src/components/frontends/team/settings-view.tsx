import { Bot, Check, Copy, KeyRound, Layers, Library, Link2, Share2, UserPlus, Users } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { NoticeCard } from "@/components/ui/notice-card";
import { StatusLine } from "@/components/ui/status-line";
import { Switch } from "@/components/ui/switch";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { copyText } from "@/lib/copy-text";
import { errorMessageOr, errorOrFallback, useAsyncAction } from "@/lib/use-async-action";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { TeamRegion } from "./store";
import type { TeamInvitePreview, TeamProps, TeamRole, TeamSharedItem, TeamStatus } from "./types";

const teamStartCommand = "paprika serve --team";

function SettingsCard({
  labelledBy,
  leading,
  title,
  subtitle,
  description,
  aside,
  children,
  testId,
}: {
  labelledBy: string;
  leading?: ReactNode;
  title: string;
  subtitle?: string;
  description?: string;
  aside?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      data-testid={testId}
      className="flex flex-col gap-3.5 rounded-xl border border-line bg-panel p-5"
    >
      <div className="flex flex-wrap items-center gap-3">
        {leading}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 id={labelledBy} className="m-0 text-base font-bold text-fg">
            {title}
          </h3>
          {subtitle ? <span className="text-xs text-muted">{subtitle}</span> : null}
        </div>
        {aside}
      </div>
      {description ? <p className="m-0 text-sm leading-[1.45] text-muted">{description}</p> : null}
      {children}
    </section>
  );
}

function IconBadge({ active, icon }: { active: boolean; icon: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line",
        active ? "bg-green-soft text-green-soft-ink" : "bg-surface text-muted",
      )}
    >
      {icon}
    </span>
  );
}

export function SettingsUnavailableView() {
  const { t } = useTranslation();
  const id = useId();
  const [copied, setCopied] = useState(false);
  return (
    <SettingsCard
      labelledBy={id}
      leading={<IconBadge active={false} icon={<Users className="size-4" />} />}
      title={t("frontends.team.settings.unavailableTitle")}
      description={t("frontends.team.settings.unavailableBody")}
      testId="team-unavailable"
    >
      <div className="flex h-9 items-center gap-2 rounded-lg border border-line bg-surface ps-3 pe-1">
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{teamStartCommand}</code>
        <Button size="sm" variant="ghost" className="px-2 text-select-ink" onClick={async () => setCopied(await copyText(teamStartCommand))}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t("frontends.team.settings.copied") : t("frontends.team.settings.copy")}
        </Button>
      </div>
    </SettingsCard>
  );
}

type Inspection = { link: string; preview: TeamInvitePreview | null; error: string | null };

export function SettingsNoTeamView({
  status,
  onCreateTeam,
  onInspectInvite,
  onJoin,
  now: nowProp,
  clock,
}: Pick<TeamProps, "onCreateTeam" | "onInspectInvite" | "onJoin" | "now" | "clock"> & { status: TeamStatus }) {
  const { t, i18n } = useTranslation();
  const createHeading = useId();
  const joinHeading = useId();
  const [name, setName] = useState("");
  const create = useAsyncAction();

  const [link, setLink] = useState("");
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [joined, setJoined] = useState(false);
  const ticket = useRef(0);
  const join = useAsyncAction();
  const now = useNow(nowProp, clock);
  const trimmed = link.trim();

  useEffect(() => {
    const mine = ++ticket.current;
    if (!trimmed) return;
    onInspectInvite(trimmed).then(
      (preview) => {
        if (ticket.current === mine) setInspection({ link: trimmed, preview, error: null });
      },
      (error: unknown) => {
        if (ticket.current === mine) setInspection({ link: trimmed, preview: null, error: errorMessageOr(error, t("frontends.team.unknownError")) });
      },
    );
  }, [trimmed, onInspectInvite, t]);

  const current = inspection && inspection.link === trimmed && trimmed ? inspection : null;
  const preview = current?.preview ?? null;
  const valid = preview !== null && !preview.expired;
  const time = (at: number) => new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }).format(at);
  const expiredFor = preview?.expired ? Math.max(1, Math.round((now - preview.expiresAt) / 60000)) : 0;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        labelledBy={createHeading}
        leading={<IconBadge active={false} icon={<Users className="size-4" />} />}
        title={t("frontends.team.settings.createTitle")}
        description={t("frontends.team.settings.createDescription")}
        testId="team-create-card"
      >
        <TextField
          label={t("frontends.team.nameLabel")}
          value={name}
          placeholder={t("frontends.team.namePlaceholder")}
          className="h-9 text-sm"
          onChange={(event) => {
            setName(event.target.value);
            create.clearError();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && name.trim()) void create.run(() => onCreateTeam(name.trim()));
          }}
        />
        {create.error !== null ? (
          <p role="alert" className="m-0 text-sm font-medium text-red-ink">
            {t("frontends.team.failed", { message: errorOrFallback(create.error, t("frontends.team.unknownError")) })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="md" className="h-8" disabled={!name.trim()} pendingAnnouncement={t("common.working")} onClick={() => create.run(() => onCreateTeam(name.trim()))}>
            <Users aria-hidden="true" />
            {t("frontends.team.create")}
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard
        labelledBy={joinHeading}
        leading={<IconBadge active={false} icon={<Link2 className="size-4" />} />}
        title={t("frontends.team.settings.joinTitle")}
        description={t("frontends.team.settings.joinDescription")}
        testId="team-join-card"
      >
        <TextField
          label={t("frontends.team.linkLabel")}
          value={link}
          placeholder={t("frontends.team.joinPlaceholder")}
          className="h-9 font-mono text-sm"
          disabled={joined}
          onChange={(event) => {
            setLink(event.target.value);
            join.clearError();
          }}
        />
        {preview && !preview.expired ? (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-bg p-3" data-testid="invite-preview">
            <div className="flex items-center gap-2.5">
              <Avatar initials={preview.name.slice(0, 2).toUpperCase()} tone="agent-4" />
              <div className="flex min-w-0 flex-col">
                <strong className="truncate text-sm text-fg">{preview.name}</strong>
                <span className="text-xs text-muted">{t("frontends.team.validUntil", { time: time(preview.expiresAt) })}</span>
              </div>
            </div>
            <strong className="font-mono text-sm text-fg">{preview.fingerprint}</strong>
            {status.device.fingerprint ? (
              <span className="text-xs text-muted">
                {t("frontends.team.yourKey", { name: status.device.name || t("frontends.team.thisDevice"), fingerprint: status.device.fingerprint })}
              </span>
            ) : null}
          </div>
        ) : null}
        {preview?.expired ? (
          <NoticeCard variant="band" status="warning" title={t("frontends.team.inviteExpired", { count: expiredFor })} role="alert">
            {t("frontends.team.inviteExpiredBody")}
          </NoticeCard>
        ) : null}
        {current?.error ? (
          <NoticeCard variant="band" status="danger" title={t("frontends.team.invalidInvite")} role="alert">
            {current.error}
          </NoticeCard>
        ) : null}
        {join.error !== null ? (
          <NoticeCard variant="band" status="danger" title={t("frontends.team.joinFailed")} role="alert">
            {errorOrFallback(join.error, t("frontends.team.unknownError"))}
          </NoticeCard>
        ) : null}
        {joined ? (
          <p role="status" className="m-0 text-sm font-medium text-green-ink">
            {t("frontends.team.joined")}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="md"
            className="h-8"
            disabled={!valid || joined}
            pendingAnnouncement={t("common.working")}
            onClick={() =>
              join.run(async () => {
                await onJoin(trimmed);
                setJoined(true);
              })
            }
          >
            <Link2 aria-hidden="true" />
            {join.pending ? t("frontends.team.joining") : t("frontends.team.settings.joinSubmit")}
          </Button>
        </div>
      </SettingsCard>
    </div>
  );
}

function SharedItemsCard({
  items,
  canEdit,
  onShareDoc,
  onUnshareDoc,
}: {
  items: readonly TeamSharedItem[];
  canEdit: boolean;
  onShareDoc?: (id: string) => Promise<unknown>;
  onUnshareDoc?: (id: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const workspaces = items.filter((item) => item.kind === "workspace");
  const libraries = items.filter((item) => item.kind === "library");
  const shareable = items.filter((item) => !item.readOnly);
  const sharedCount = shareable.filter((item) => item.shared).length;

  const toggle = async (item: TeamSharedItem, next: boolean) => {
    const handler = next ? onShareDoc : onUnshareDoc;
    if (!handler || busy.has(item.id)) return;
    setError(null);
    setBusy((prev) => new Set(prev).add(item.id));
    try {
      await handler(item.id);
    } catch (err) {
      setError(errorMessageOr(err, t("frontends.team.unknownError")));
    } finally {
      setBusy((prev) => {
        const copy = new Set(prev);
        copy.delete(item.id);
        return copy;
      });
    }
  };

  const renderGroup = (title: string, group: readonly TeamSharedItem[]) => {
    if (group.length === 0) return null;
    return (
      <div className="flex flex-col gap-2">
        <h4 className="m-0 text-xs font-bold tracking-[0.8px] text-muted uppercase">{title}</h4>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {group.map((item) => {
            const parts: string[] = [];
            if (item.kind === "workspace" && typeof item.nodes === "number") {
              parts.push(t("frontends.team.settings.sharedNodes", { count: item.nodes }));
            }
            if (item.kind === "library") {
              if (typeof item.components === "number") {
                parts.push(t("frontends.team.settings.sharedComponents", { count: item.components }));
              }
              if (typeof item.version === "number" && item.version > 0) {
                parts.push(t("frontends.team.settings.sharedVersion", { version: item.version }));
              }
            }
            if (item.archived) parts.push(t("frontends.team.settings.sharedArchived"));
            if (item.readOnly) {
              parts.push(t("frontends.team.settings.sharedReadOnly"));
            } else {
              parts.push(t(item.shared ? "frontends.team.settings.sharedSynced" : "frontends.team.settings.sharedLocal"));
            }
            const disabled = !canEdit || item.readOnly === true || busy.has(item.id) || (item.shared ? !onUnshareDoc : !onShareDoc);
            return (
              <li
                key={item.id}
                data-shared-doc={item.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bg px-3.5 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden="true" className="text-muted">
                    {item.kind === "library" ? <Library className="size-4 shrink-0" /> : <Layers className="size-4 shrink-0" />}
                  </span>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-semibold text-fg">{item.name}</span>
                    <span className="truncate text-xs text-muted">{parts.join(" · ")}</span>
                  </div>
                </div>
                <Switch
                  aria-label={t("frontends.team.settings.sharedToggleLabel", { name: item.name })}
                  checked={item.shared}
                  disabled={disabled}
                  onCheckedChange={(checked) => void toggle(item, checked === true)}
                />
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <SettingsCard
      labelledBy={headingId}
      leading={<IconBadge active={sharedCount > 0} icon={<Share2 className="size-4" />} />}
      title={t("frontends.team.settings.sharedTitle")}
      description={t("frontends.team.settings.sharedDescription")}
      aside={
        shareable.length > 0 ? (
          <Tag tone={sharedCount > 0 ? "green" : "neutral"} data-testid="team-shared-count">
            {t("frontends.team.settings.sharedCount", { shared: sharedCount, total: shareable.length })}
          </Tag>
        ) : null
      }
      testId="team-shared-card"
    >
      {items.length === 0 ? (
        <p className="m-0 text-sm text-muted">{t("frontends.team.settings.sharedEmpty")}</p>
      ) : (
        <div className="flex flex-col gap-3.5">
          {renderGroup(t("frontends.team.settings.sharedWorkspaces"), workspaces)}
          {renderGroup(t("frontends.team.settings.sharedLibraries"), libraries)}
        </div>
      )}
      {!canEdit ? <p className="m-0 text-xs text-muted">{t("frontends.team.settings.sharedNeedEditor")}</p> : null}
      {error !== null ? (
        <p role="alert" className="m-0 text-xs font-medium text-red-ink">
          {t("frontends.team.failed", { message: error })}
        </p>
      ) : null}
    </SettingsCard>
  );
}

const roleBadgeTone: Record<TeamRole, "select" | "green" | "yellow" | "neutral"> = {
  admin: "green",
  editor: "green",
  commenter: "yellow",
  viewer: "neutral",
};

export function SettingsActiveTeamView({
  status,
  sharedItems,
  onShareDoc,
  onUnshareDoc,
  renderMembers,
  renderAgentCap,
}: {
  status: TeamStatus;
  sharedItems?: readonly TeamSharedItem[];
  onShareDoc?: (id: string) => Promise<unknown>;
  onUnshareDoc?: (id: string) => Promise<unknown>;
  renderMembers: () => ReactNode;
  renderAgentCap: () => ReactNode;
}) {
  const { t } = useTranslation();
  const actions = TeamRegion.useRegionActions();
  const overviewHeading = useId();
  const peopleHeading = useId();
  const agentCapHeading = useId();

  const team = status.team as NonNullable<TeamStatus["team"]>;
  const you = team.members.find((member) => member.you);
  const limited = team.member && (team.role === "commenter" || team.role === "viewer") ? team.role : null;
  const agentCount = team.members.reduce((n, member) => n + member.agents.length, 0);
  const online = team.members.filter((m) => m.connection === "local" || m.connection === "direct" || m.connection === "relay").length;
  const canEditShared = team.member && (team.role === "admin" || team.role === "editor");

  const roleTag = team.role ? (
    <Tag tone={roleBadgeTone[team.role]}>
      {you?.founder
        ? `${t(`frontends.team.role.${team.role}`)} · ${t("frontends.team.founderTag")}`
        : t(`frontends.team.role.${team.role}`)}
    </Tag>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        labelledBy={overviewHeading}
        leading={<IconBadge active={team.member} icon={<Users className="size-4" />} />}
        title={team.name}
        subtitle={t("frontends.team.summary", { id: team.shortId, count: team.members.length, agents: agentCount })}
        aside={roleTag}
        testId="team-overview-card"
      >
        {!team.member ? (
          <NoticeCard variant="band" status="danger" title={t("frontends.team.removedYouTitle")}>
            {t("frontends.team.removedYouBody")}
          </NoticeCard>
        ) : null}
        {limited ? (
          <NoticeCard variant="band" status="warning" title={t(`frontends.team.limited.${limited}Title`)} data-testid="team-limited">
            {t(`frontends.team.limited.${limited}`)}
          </NoticeCard>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3.5 py-2.5" data-testid="team-sync">
          <StatusLine
            on={online > 0 && team.member}
            text={t("frontends.team.settings.peopleOnline", { count: team.members.length, online })}
            className="font-medium"
          />
          <span className="text-xs text-muted">{t("frontends.team.routes", { direct: status.peers.direct, relay: status.peers.relay })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
          {team.canInvite && team.member ? (
            <Button size="md" className="h-8" pendingAnnouncement="" onClick={() => actions.open("invite")}>
              <UserPlus aria-hidden="true" />
              {t("frontends.team.invite")}
            </Button>
          ) : null}
          <Button variant="secondary" className="h-8" pendingAnnouncement="" onClick={() => actions.open("keys")}>
            <KeyRound aria-hidden="true" />
            {t("frontends.team.keys")}
          </Button>
          {you && !you.founder && team.member ? (
            <Button variant="destructive" className="ms-auto h-8" pendingAnnouncement="" onClick={() => actions.open("leave")}>
              {t("frontends.team.leave")}
            </Button>
          ) : null}
        </div>
      </SettingsCard>

      {sharedItems !== undefined ? (
        <SharedItemsCard items={sharedItems} canEdit={canEditShared} onShareDoc={onShareDoc} onUnshareDoc={onUnshareDoc} />
      ) : null}

      <SettingsCard
        labelledBy={peopleHeading}
        title={t("frontends.team.people")}
        testId="team-people-card"
      >
        {renderMembers()}
      </SettingsCard>

      {team.member ? (
        <SettingsCard
          labelledBy={agentCapHeading}
          leading={<IconBadge active={false} icon={<Bot className="size-4" />} />}
          title={t("frontends.team.settings.agentCapTitle")}
          description={t("frontends.team.settings.agentCapNote")}
          testId="team-agent-cap-card"
        >
          {renderAgentCap()}
        </SettingsCard>
      ) : null}
    </div>
  );
}
