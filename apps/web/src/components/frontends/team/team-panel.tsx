import { Bot, Ellipsis, KeyRound, Link2, Share2, UserPlus, Users } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppT } from "@/i18n/resources";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { MemberRow } from "@/components/ui/member-row";
import { NoticeCard } from "@/components/ui/notice-card";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { useAsyncAction, errorMessageOr, errorOrFallback } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import { InviteDialog } from "./invite-dialog";
import { JoinDialog } from "./join-dialog";
import { KeysDialog } from "./keys-dialog";
import { DemoteDialog, HandoverDialog, LeaveTeamDialog, RemoveMemberDialog, RotateKeyDialog } from "./confirm-dialogs";
import { SettingsActiveTeamView, SettingsNoTeamView, SettingsUnavailableView } from "./settings-view";
import { TeamRegion, initialTeamState } from "./store";
import { summarizeTeam } from "./team-model";
import type { TeamAgentCap, TeamConnection, TeamInfo, TeamMemberEntry, TeamProps, TeamRole, TeamStatus } from "./types";

type TeamPanelProps = TeamProps & { store?: ReturnType<typeof TeamRegion.useCreateRegionStore> };

export function Team({ store, ...props }: TeamPanelProps) {
  return (
    <TeamRegion.Provider store={store} initial={initialTeamState}>
      <TeamView {...props} />
    </TeamRegion.Provider>
  );
}

const chipTone: Record<TeamConnection, "select" | "green" | "yellow" | "neutral"> = {
  local: "select",
  direct: "green",
  relay: "yellow",
  connecting: "select",
  offline: "neutral",
};

const roleTone: Record<TeamRole, "select" | "green" | "yellow" | "neutral"> = {
  admin: "select",
  editor: "green",
  commenter: "yellow",
  viewer: "neutral",
};

const roleOrder: readonly TeamRole[] = ["admin", "editor", "commenter", "viewer"];
const roleRank = (role: TeamRole) => roleOrder.length - roleOrder.indexOf(role);

function TeamView(props: TeamProps) {
  const { status, layout = "panel", unavailable = false, className, now, clock } = props;
  const { t } = useTranslation();
  const dialog = TeamRegion.useRegion((s) => s.dialog);
  const memberId = TeamRegion.useRegion((s) => s.memberId);
  const pendingRole = TeamRegion.useRegion((s) => s.role);
  const actions = TeamRegion.useRegionActions();
  const root = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    const open = dialog !== null;
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (!active || active === document.body || !root.current?.contains(active)) root.current?.focus();
    }
    wasOpen.current = open;
  }, [dialog]);

  const team = status?.team ?? null;
  const rootProps = {
    ref: root,
    tabIndex: -1,
    "aria-label": t("frontends.team.title"),
    "data-testid": "team-panel",
    className: cn(layout === "settings" ? "flex flex-col gap-4 outline-none" : "flex flex-col gap-3.5 p-3.5 outline-none", className),
  } as const;

  if (!status) {
    if (layout === "settings" && unavailable) {
      return (
        <section {...rootProps}>
          <SettingsUnavailableView />
        </section>
      );
    }
    return (
      <section {...rootProps}>
        <p className="m-0 text-sm text-muted">{t("frontends.team.connecting")}</p>
      </section>
    );
  }

  const removing = team?.members.find((member) => member.id === memberId);
  const you = team?.members.find((member) => member.you);
  return (
    <section {...rootProps}>
      {layout === "settings" ? (
        team ? (
          <SettingsActiveTeamView
            status={status}
            sharedItems={props.sharedItems}
            onShareDoc={props.onShareDoc}
            onUnshareDoc={props.onUnshareDoc}
            renderMembers={() => <MembersList team={team} onSetRole={props.onSetRole} />}
            renderAgentCap={() => <AgentCap cap={team.agentCap} onSetAgentCap={props.onSetAgentCap} showTitle={false} />}
          />
        ) : (
          <SettingsNoTeamView
            status={status}
            onCreateTeam={props.onCreateTeam}
            onInspectInvite={props.onInspectInvite}
            onJoin={props.onJoin}
            now={now}
            clock={clock}
          />
        )
      ) : team ? (
        <Overview status={status} onShareWorkspace={props.onShareWorkspace} onSetRole={props.onSetRole} onSetAgentCap={props.onSetAgentCap} />
      ) : (
        <NoTeam onCreateTeam={props.onCreateTeam} />
      )}
      {dialog === "join" ? <JoinDialog key="join" device={status.device} onInspectInvite={props.onInspectInvite} onJoin={props.onJoin} onClose={actions.close} now={now} clock={clock} /> : null}
      {team && dialog === "invite" ? <InviteDialog team={team} onCreateInvite={props.onCreateInvite} onRevokeInvites={props.onRevokeInvites} onClose={actions.close} now={now} clock={clock} /> : null}
      {team && dialog === "keys" ? (
        <KeysDialog
          team={team}
          rejected={status.rejected}
          lastRejectedReason={status.lastRejectedReason}
          onInvite={() => actions.open("invite")}
          onRemove={(id) => actions.open("remove", id)}
          onLeave={() => actions.open("leave")}
          onRotate={() => actions.open("rotate")}
          onClose={actions.close}
        />
      ) : null}
      {team && dialog === "remove" && removing ? <RemoveMemberDialog member={removing} onRemoveMember={props.onRemoveMember} onClose={actions.close} /> : null}
      {team && dialog === "demote" && removing && pendingRole ? <DemoteDialog member={removing} role={pendingRole} onSetRole={props.onSetRole} onClose={actions.close} /> : null}
      {team && dialog === "handover" && removing ? <HandoverDialog member={removing} onHandover={props.onHandover} onClose={actions.close} /> : null}
      {team && dialog === "leave" ? <LeaveTeamDialog onLeave={props.onLeave} onClose={actions.close} /> : null}
      {team && dialog === "rotate" ? <RotateKeyDialog fingerprint={you?.fingerprint ?? status.device.fingerprint} onRotateKey={props.onRotateKey} onClose={actions.close} /> : null}
    </section>
  );
}

function NoTeam({ onCreateTeam }: Pick<TeamProps, "onCreateTeam">) {
  const { t } = useTranslation();
  const actions = TeamRegion.useRegionActions();
  const [name, setName] = useState("");
  const create = useAsyncAction();
  return (
    <>
      <h2 className="m-0 text-base font-bold text-fg">{t("frontends.team.title")}</h2>
      <p className="m-0 text-sm leading-[1.45] text-muted">{t("frontends.team.noTeam")}</p>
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
        <Button variant="secondary" className="h-8" pendingAnnouncement="" onClick={() => actions.open("join")}>
          <Link2 aria-hidden="true" />
          {t("frontends.team.joinWithInvite")}
        </Button>
      </div>
    </>
  );
}

function subtitle(t: AppT, member: TeamMemberEntry) {
  const rtt = member.rttMs ?? null;
  const where =
    member.connection === "local"
      ? t("frontends.team.thisDeviceLower")
      : member.connection === "direct"
        ? rtt === null
          ? t("frontends.team.quic")
          : t("frontends.team.quicRtt", { rtt })
        : member.connection === "relay"
          ? rtt === null
            ? t("frontends.team.viaRelay")
            : t("frontends.team.viaRelayRtt", { rtt })
          : t(`frontends.team.state.${member.connection === "connecting" ? "connecting" : "offline"}`);
  return where;
}

function MemberTags({ member }: { member: TeamMemberEntry }) {
  const { t } = useTranslation();
  return (
    <>
      <Tag tone={roleTone[member.role]} className="h-5 px-2" data-testid="member-role">
        {t(`frontends.team.role.${member.role}`)}
      </Tag>
      {member.founder ? (
        <Tag tone="action" className="h-5 px-2" data-testid="member-founder">
          {t("frontends.team.founderTag")}
        </Tag>
      ) : null}
    </>
  );
}

/**
 * The ⋯ menu of a person, only for admins and never on your own row or the founder's: the role (taking rights away asks
 * first, giving them does not), handing the founding over (only the founder, only to an admin) and removing.
 */
function MemberMenu({ team, member, you, onSetRole, onError }: { team: TeamInfo; member: TeamMemberEntry; you: TeamMemberEntry | undefined; onSetRole: TeamProps["onSetRole"]; onError: (error: unknown) => void }) {
  const { t } = useTranslation();
  const actions = TeamRegion.useRegionActions();
  const youFound = you?.founder === true;
  const pick = (next: TeamRole) => {
    if (next === member.role) return;
    if (roleRank(next) < roleRank(member.role)) actions.open("demote", member.id, next);
    else onSetRole(member.id, next).catch(onError);
  };
  return (
    <Menu pendingAnnouncement={t("common.working")}>
      <MenuTrigger render={<IconButton size="sm" aria-label={t("frontends.team.memberMenu", { name: member.name })} className="text-muted" />}>
        <Ellipsis aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="end" className="w-64">
        <MenuGroup>
          <MenuGroupLabel>{t("frontends.team.roleOf", { name: member.name })}</MenuGroupLabel>
          <MenuRadioGroup value={member.role} onValueChange={(next) => typeof next === "string" && pick(next as TeamRole)}>
            {roleOrder.map((role) => (
              <MenuRadioItem key={role} value={role} closeOnSelect disabled={!team.canChangeRoles} className="h-auto py-1.5">
                <span className="flex flex-col">
                  <span>{t(`frontends.team.role.${role}`)}</span>
                  <span className="text-xs font-normal text-muted">{t(`frontends.team.roleHint.${role}`)}</span>
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        {youFound ? (
          <>
            <MenuSeparator />
            <MenuItem disabled={member.role !== "admin"} onSelect={() => actions.open("handover", member.id)}>
              {t("frontends.team.handover")}
            </MenuItem>
            {member.role !== "admin" ? <p className="m-0 px-2 pb-1 text-xs text-muted">{t("frontends.team.handoverNeedsAdmin", { name: member.name })}</p> : null}
          </>
        ) : null}
        {team.canRemove ? (
          <>
            <MenuSeparator />
            <MenuItem destructive onSelect={() => actions.open("remove", member.id)}>
              {t("frontends.team.removeFromTeam")}
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

const capOptions = [
  { value: "", key: "same" },
  { value: "commenter", key: "commenter" },
  { value: "viewer", key: "viewer" },
] as const;

/** What the agents of this instance may do. It goes in the certificate of each agent, so the whole team checks it. */
function AgentCap({ cap, onSetAgentCap, showTitle = true }: { cap: TeamAgentCap; onSetAgentCap: TeamProps["onSetAgentCap"]; showTitle?: boolean }) {
  const { t } = useTranslation();
  const set = useAsyncAction();
  const value = cap === "commenter" || cap === "viewer" ? cap : "";
  return (
    <div className={cn("flex flex-col gap-1.5", showTitle && "pt-1")} data-testid="team-agent-cap">
      {showTitle ? (
        <span id="team-agent-cap-label" className="text-xs font-bold tracking-[0.8px] text-muted uppercase">
          {t("frontends.team.agentCap.title")}
        </span>
      ) : null}
      <RadioGroup
        {...(showTitle ? { "aria-labelledby": "team-agent-cap-label" } : { "aria-label": t("frontends.team.agentCap.title") })}
        value={value}
        className="gap-1.5"
        onValueChange={(next) => {
          if (typeof next !== "string" || next === value) return;
          void set.run(() => onSetAgentCap(next === "" ? null : (next as TeamAgentCap)));
        }}
      >
        {capOptions.map((option) => (
          <Radio
            key={option.value}
            value={option.value}
            labelClassName="text-sm"
            label={
              <span className="flex flex-col">
                <span className="text-fg">{t(`frontends.team.agentCap.${option.key}`)}</span>
                <span className="text-xs text-muted">{t(`frontends.team.agentCap.${option.key}Hint`)}</span>
              </span>
            }
          />
        ))}
      </RadioGroup>
      {set.error !== null ? (
        <p role="alert" className="m-0 text-xs font-medium text-red-ink">
          {t("frontends.team.failed", { message: errorOrFallback(set.error, t("frontends.team.unknownError")) })}
        </p>
      ) : null}
    </div>
  );
}

function MembersList({ team, onSetRole }: { team: TeamInfo; onSetRole: TeamProps["onSetRole"] }) {
  const { t } = useTranslation();
  const [roleError, setRoleError] = useState<string | null>(null);
  const you = team.members.find((member) => member.you);
  return (
    <div className="flex flex-col gap-2.5">
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
        {team.members.map((member) => (
          <li key={member.id}>
            <MemberRow
              data-member={member.id}
              avatar={<Avatar initials={member.name.slice(0, 2).toUpperCase()} tone={member.tone ?? (member.you ? "select-pill" : "agent-4")} />}
              name={
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{member.you ? t("frontends.team.nameYou", { name: member.name }) : member.name}</span>
                  <MemberTags member={member} />
                </span>
              }
              subtitle={subtitle(t, member)}
              status={
                <span className="flex shrink-0 items-center gap-1">
                  <Tag tone={chipTone[member.connection]}>{t(`frontends.team.state.${member.connection}`)}</Tag>
                  {team.canChangeRoles && team.member && !member.you && !member.founder ? (
                    <MemberMenu
                      team={team}
                      member={member}
                      you={you}
                      onSetRole={(id, role) => {
                        setRoleError(null);
                        return onSetRole(id, role);
                      }}
                      onError={(error) => setRoleError(errorMessageOr(error, t("frontends.team.unknownError")))}
                    />
                  ) : null}
                </span>
              }
            >
              {member.agents.map((agent) => (
                <div key={agent.id} className="flex items-center gap-2 text-xs">
                  <Bot aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
                  <span className="flex-1 truncate text-fg">{agent.name}</span>
                  <span className="text-muted">{agent.tool ?? t("frontends.team.kindAgent")}</span>
                </div>
              ))}
            </MemberRow>
          </li>
        ))}
      </ul>
      {roleError !== null ? (
        <p role="alert" className="m-0 text-xs font-medium text-red-ink">
          {t("frontends.team.failed", { message: roleError })}
        </p>
      ) : null}
      {team.member && team.role === "editor" ? <p className="m-0 text-xs text-muted">{t("frontends.team.adminsOnly")}</p> : null}
      {team.removed.length > 0 ? (
        <p className="m-0 text-xs text-muted" data-testid="team-removed-count">
          {t("frontends.team.removedCount", { count: team.removed.length, names: team.removed.map((removed) => removed.name).join(", ") })}
        </p>
      ) : null}
    </div>
  );
}

function Overview({ status, onShareWorkspace, onSetRole, onSetAgentCap }: Pick<TeamProps, "onShareWorkspace" | "onSetRole" | "onSetAgentCap"> & { status: TeamStatus }) {
  const { t } = useTranslation();
  const actions = TeamRegion.useRegionActions();
  const team = status.team as NonNullable<TeamStatus["team"]>;
  const share = useAsyncAction();
  const [roleError, setRoleError] = useState<string | null>(null);
  const you = team.members.find((member) => member.you);
  const limited = team.member && (team.role === "commenter" || team.role === "viewer") ? team.role : null;
  const summary = summarizeTeam(status);
  const agentCount = team.members.reduce((n, member) => n + member.agents.length, 0);
  const shared = status.workspace?.shared ?? false;
  const online = status.peers.direct + status.peers.relay;
  const syncLabel = !shared ? t("frontends.team.syncNotShared") : online > 0 ? t("frontends.team.syncSynced") : t("frontends.team.syncLocalNow");

  return (
    <>
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-base font-bold text-fg">{team.name}</h2>
        <p className="m-0 text-xs text-muted">{t("frontends.team.summary", { id: team.shortId, count: team.members.length, agents: agentCount })}</p>
      </div>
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
      <section aria-label={t("frontends.team.syncTitle")} className="flex flex-col gap-2 rounded-lg bg-surface p-3" data-testid="team-sync">
        <div className="flex items-center gap-2">
          <h3 className="m-0 flex-1 text-sm font-semibold text-fg">{t("frontends.team.syncTitle")}</h3>
          <Tag tone={summary.tone === "ok" ? "green" : summary.tone === "bad" ? "red" : summary.tone === "warn" ? "yellow" : "neutral"}>{syncLabel}</Tag>
        </div>
        <p className="m-0 text-xs text-muted">{t("frontends.team.routes", { direct: status.peers.direct, relay: status.peers.relay })}</p>
        {shared && status.workspace ? <p className="m-0 text-xs text-muted">{t("frontends.team.envelopes", { id: status.workspace.id, count: status.workspace.envelopes })}</p> : null}
        {!shared && onShareWorkspace && status.workspace ? (
          <Button size="sm" className="h-7 self-start" pendingAnnouncement={t("common.working")} onClick={() => share.run(onShareWorkspace)}>
            <Share2 aria-hidden="true" />
            {t("frontends.team.share")}
          </Button>
        ) : null}
        {share.error !== null ? (
          <p role="alert" className="m-0 text-xs font-medium text-red-ink">
            {t("frontends.team.failed", { message: errorOrFallback(share.error, t("frontends.team.unknownError")) })}
          </p>
        ) : null}
      </section>
      <section aria-labelledby="team-people" className="flex flex-col">
        <h3 id="team-people" className="mb-1 text-xs font-bold tracking-[0.8px] text-muted uppercase">
          {t("frontends.team.people")}
        </h3>
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {team.members.map((member) => (
            <li key={member.id}>
              <MemberRow
                data-member={member.id}
                avatar={<Avatar initials={member.name.slice(0, 2).toUpperCase()} tone={member.tone ?? (member.you ? "select-pill" : "agent-4")} />}
                name={
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{member.you ? t("frontends.team.nameYou", { name: member.name }) : member.name}</span>
                    <MemberTags member={member} />
                  </span>
                }
                subtitle={subtitle(t, member)}
                status={
                  <span className="flex shrink-0 items-center gap-1">
                    <Tag tone={chipTone[member.connection]}>{t(`frontends.team.state.${member.connection}`)}</Tag>
                    {team.canChangeRoles && team.member && !member.you && !member.founder ? (
                      <MemberMenu
                        team={team}
                        member={member}
                        you={you}
                        onSetRole={(id, role) => {
                          setRoleError(null);
                          return onSetRole(id, role);
                        }}
                        onError={(error) => setRoleError(errorMessageOr(error, t("frontends.team.unknownError")))}
                      />
                    ) : null}
                  </span>
                }
              >
                {member.agents.map((agent) => (
                  <div key={agent.id} className="flex items-center gap-2 text-xs">
                    <Bot aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
                    <span className="flex-1 truncate text-fg">{agent.name}</span>
                    <span className="text-muted">{agent.tool ?? t("frontends.team.kindAgent")}</span>
                  </div>
                ))}
                {member.you && team.member ? <AgentCap cap={team.agentCap} onSetAgentCap={onSetAgentCap} /> : null}
              </MemberRow>
            </li>
          ))}
        </ul>
      </section>
      {roleError !== null ? (
        <p role="alert" className="m-0 text-xs font-medium text-red-ink">
          {t("frontends.team.failed", { message: roleError })}
        </p>
      ) : null}
      {team.member && team.role === "editor" ? <p className="m-0 text-xs text-muted">{t("frontends.team.adminsOnly")}</p> : null}
      {team.removed.length > 0 ? (
        <p className="m-0 text-xs text-muted" data-testid="team-removed-count">
          {t("frontends.team.removedCount", { count: team.removed.length, names: team.removed.map((removed) => removed.name).join(", ") })}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {you && !you.founder && team.member ? (
          <Button variant="destructive" className="me-auto h-8" pendingAnnouncement="" onClick={() => actions.open("leave")}>
            {t("frontends.team.leave")}
          </Button>
        ) : null}
        <Button variant="secondary" className="h-8" pendingAnnouncement="" onClick={() => actions.open("keys")}>
          <KeyRound aria-hidden="true" />
          {t("frontends.team.keys")}
        </Button>
        {team.member && team.canInvite ? (
          <Button className="h-8" pendingAnnouncement="" onClick={() => actions.open("invite")}>
            <UserPlus aria-hidden="true" />
            {t("frontends.team.invite")}
          </Button>
        ) : null}
      </div>
    </>
  );
}
