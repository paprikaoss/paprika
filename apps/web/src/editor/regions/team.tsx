import { useCallback, useMemo, useRef } from "react";
import { Team as TeamFrontend } from "@/components/frontends/team";
import { headerTeam, toInvitePreview, toTeamInvite, toTeamStatus, type HeaderTeam } from "@/adapters/team";
import type { TeamAgentCap, TeamRole } from "@/components/frontends/team";
import { useLive, type LiveState } from "@/data/live";
import { teamCommands } from "@/data/queries/team";
import { useEditorActions } from "../editor-store";

const sameChip = (a: HeaderTeam | null, b: HeaderTeam | null) => a === b || (a !== null && b !== null && a.name === b.name && a.online === b.online && a.access === b.access);

/** For `header.tsx`: `team` and `onTeamClick` of `EditorHeader`. `team` is `null` without team mode, so nothing shows; the click picks the team tab of the right panel and expands it if hidden. */
export function useTeamHeader() {
  const { openRightTab } = useEditorActions();
  // The chip shows the name and the online count: a status that changes neither (a heartbeat, a doc list) does not re-render the header.
  // The selector runs on every store update (every delta): the chip is made again only when the raw status is another object.
  // The doc in view decides the read-only badge (it shows only in a shared workspace), so it is part of the cache key.
  const last = useRef<{ raw: LiveState["team"]; docId: string; chip: ReturnType<typeof headerTeam> } | null>(null);
  const select = useCallback((s: LiveState) => {
    const cached = last.current;
    const docId = s.doc?.id ?? "";
    if (cached && cached.raw === s.team && cached.docId === docId) return cached.chip;
    const chip = headerTeam(toTeamStatus(s.team, { docId }));
    last.current = { raw: s.team, docId, chip };
    return chip;
  }, []);
  const team = useLive(select, sameChip);
  const onTeamClick = useCallback(() => openRightTab("team"), [openRightTab]);
  return { team, onTeamClick };
}

/**
 * The team panel with its commands wired (`/api/team*`). It reads the presence of the agents, so mount it only while
 * it is on screen (the right panel mounts it only while the team tab is picked).
 */
export function TeamPanel({ className }: { className?: string }) {
  const raw = useLive((s) => s.team);
  const docId = useLive((s) => s.doc?.id ?? "");
  const agents = useLive((s) => s.agents);
  const status = useMemo(() => toTeamStatus(raw, { docId, agents }), [raw, docId, agents]);
  const onShareWorkspace = useCallback(() => teamCommands.share(docId), [docId]);
  const onCreateTeam = useCallback((name: string) => teamCommands.createTeam(name), []);
  const onCreateInvite = useCallback((ttlSecs: number, role: Exclude<TeamRole, "admin">) => teamCommands.createInvite(ttlSecs, role).then(toTeamInvite), []);
  const onRevokeInvites = useCallback(() => teamCommands.revokeInvites(), []);
  const onInspectInvite = useCallback((link: string) => teamCommands.inspectInvite(link).then(toInvitePreview), []);
  const onJoin = useCallback((link: string) => teamCommands.join(link), []);
  const onRemoveMember = useCallback((key: string) => teamCommands.removeMember(key), []);
  const onSetRole = useCallback((key: string, role: TeamRole) => teamCommands.setRole(key, role), []);
  const onHandover = useCallback((key: string) => teamCommands.handover(key), []);
  const onSetAgentCap = useCallback((cap: TeamAgentCap) => teamCommands.setAgentCap(cap), []);
  const onLeave = useCallback(() => teamCommands.leave(), []);
  const onRotateKey = useCallback(() => teamCommands.rotateKey(), []);
  return (
    <TeamFrontend
      status={status}
      className={className}
      onShareWorkspace={onShareWorkspace}
      onCreateTeam={onCreateTeam}
      onCreateInvite={onCreateInvite}
      onRevokeInvites={onRevokeInvites}
      onInspectInvite={onInspectInvite}
      onJoin={onJoin}
      onRemoveMember={onRemoveMember}
      onSetRole={onSetRole}
      onHandover={onHandover}
      onSetAgentCap={onSetAgentCap}
      onLeave={onLeave}
      onRotateKey={onRotateKey}
    />
  );
}
