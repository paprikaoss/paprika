import type { BackupStatus, TeamSummary } from "@/components/frontends/settings";
import type { BackupStatusRow } from "@/data/queries/auth";
import type { RawTeamStatus } from "@/data/live/protocol";
import { toTeamStatus } from "./team";

/** The team status reduced to what the settings page shows; `null` without team mode, `{team: null}` before creating or joining one. */
export function toTeamSummary(raw: RawTeamStatus | null | undefined): { team: TeamSummary | null } | null | undefined {
  if (raw === undefined) return undefined;
  const status = toTeamStatus(raw, { docId: "" });
  if (!status) return null;
  const info = status.team;
  if (!info) return { team: null };
  const you = info.members.find((member) => member.you);
  return {
    team: {
      name: info.name,
      founder: you?.founder === true,
      role: info.role,
      members: info.members.length,
      online: info.members.filter((member) => member.connection === "local" || member.connection === "direct" || member.connection === "relay").length,
      agentCap: info.agentCap,
    },
  };
}

/** The backup status as the page shows it; `waiting` (before the first unlock) never reaches a signed-in owner. */
export function toBackupStatus(raw: BackupStatusRow | undefined): BackupStatus | undefined {
  if (!raw) return undefined;
  return {
    configured: raw.configured,
    destination: raw.destination,
    everySeconds: raw.everySeconds,
    retention: raw.retention,
    running: raw.running === true,
    next: raw.next,
    last: raw.last,
    ...(Array.isArray(raw.versioned) && raw.versioned.length > 0 ? { versioned: raw.versioned } : {}),
  };
}
