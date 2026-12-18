import type { AgentTone } from "@/components/ui/agent-tone";

export type TeamConnection = "local" | "direct" | "relay" | "connecting" | "offline";

export type TeamRole = "admin" | "editor" | "commenter" | "viewer";

/** What the agents of this instance may do: `null` is the same as the person; never admin. */
export type TeamAgentCap = Exclude<TeamRole, "admin"> | null;

export type TeamAgentEntry = { id: string; name: string; tool?: string };

export type TeamMemberEntry = {
  id: string;
  name: string;
  fingerprint: string;
  publicKey?: string;
  founder: boolean;
  role: TeamRole;
  you: boolean;
  rotated?: boolean;
  addedByName?: string | null;
  at: number;
  connection: TeamConnection;
  rttMs?: number | null;
  tone?: AgentTone;
  agents: readonly TeamAgentEntry[];
};

export type TeamRemovedEntry = {
  id: string;
  name: string;
  fingerprint: string;
  publicKey?: string;
  at: number;
  byName?: string | null;
  you: boolean;
};

export type TeamInfo = {
  id: string;
  name: string;
  shortId: string;
  voiceFingerprint: string;
  members: readonly TeamMemberEntry[];
  removed: readonly TeamRemovedEntry[];
  canRemove: boolean;
  canInvite: boolean;
  canChangeRoles: boolean;
  /** Your role; `null` once you are no longer a member. */
  role: TeamRole | null;
  agentCap: TeamAgentCap;
  member: boolean;
};

export type TeamStatus = {
  team: TeamInfo | null;
  peers: { direct: number; relay: number; connecting: number; offline: number };
  rejected: number;
  lastRejectedReason?: string | null;
  device: { name: string; fingerprint: string };
  workspace?: { id: string; shared: boolean; envelopes: number };
};

export type TeamInvite = { link: string; expiresAt: number };

export type TeamInvitePreview = {
  name: string;
  fingerprint: string;
  expiresAt: number;
  expired: boolean;
};

export type TeamSharedItem = {
  id: string;
  name: string;
  kind: "workspace" | "library";
  shared: boolean;
  envelopes: number;
  nodes?: number;
  components?: number;
  version?: number;
  archived?: boolean;
  readOnly?: boolean;
};

export type TeamActions = {
  onCreateTeam: (name: string) => Promise<unknown>;
  onShareWorkspace?: () => Promise<unknown>;
  onShareDoc?: (id: string) => Promise<unknown>;
  onUnshareDoc?: (id: string) => Promise<unknown>;
  onCreateInvite: (ttlSecs: number, role: Exclude<TeamRole, "admin">) => Promise<TeamInvite>;
  onRevokeInvites: () => Promise<unknown>;
  onInspectInvite: (link: string) => Promise<TeamInvitePreview>;
  onJoin: (link: string) => Promise<unknown>;
  onRemoveMember: (memberId: string) => Promise<unknown>;
  onSetRole: (memberId: string, role: TeamRole) => Promise<unknown>;
  onHandover: (memberId: string) => Promise<unknown>;
  onSetAgentCap: (cap: TeamAgentCap) => Promise<unknown>;
  onLeave: () => Promise<unknown>;
  onRotateKey: () => Promise<{ fingerprint: string } | void>;
};

export type TeamClock = { now?: number; clock?: () => number };

export type TeamProps = TeamActions &
  TeamClock & {
    status: TeamStatus | null;
    /** Settings page card layout vs compact panel layout. */
    layout?: "panel" | "settings";
    /** True when the server has no team binary / team mode available at all. */
    unavailable?: boolean;
    /** Local workspaces and libraries that can be toggled for team sharing. */
    sharedItems?: readonly TeamSharedItem[];
    className?: string;
  };

export type TeamChipProps = {
  status: TeamStatus | null;
  onClick: () => void;
  className?: string;
};
