import type { ReactNode } from "react";

export type SettingsSection = "profile" | "security" | "agents" | "fonts" | "backups" | "team" | "community";

export const settingsSections: readonly SettingsSection[] = ["profile", "security", "agents", "fonts", "backups", "team", "community"];

export type UserFontEntry = {
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  format: string;
  fileName: string;
  bytes: number;
  sha256: string;
  fsType?: number;
  embedding?: string;
  noSubsetting?: boolean;
  glyphCount: number;
  upem: number;
  warnings: readonly string[];
  createdAt: string;
};

export type FontMetrics = {
  upem: number;
  glyphCount: number;
  isMonospace: boolean;
  ascender: number;
  descender: number;
  lineGap: number;
  xHeight: number;
  capHeight: number;
  underlinePosition: number;
  underlineThickness: number;
};

export type VariationAxis = {
  tag: string;
  min: number;
  default: number;
  max: number;
};

export type GlyphSummary = {
  gid: number;
  codepoints?: readonly number[];
  name?: string;
  advance: number;
  hasOutline: boolean;
};

export type FontGlyphsData = {
  font: UserFontEntry;
  glyphInspectionSupported: boolean;
  metrics: FontMetrics;
  features: readonly string[];
  axes: readonly VariationAxis[];
  glyphs: readonly GlyphSummary[];
};

export type GlyphDetailData = {
  gid: number;
  codepoints?: readonly number[];
  name?: string;
  hasOutline: boolean;
  advance: number;
  lsb: number;
  rsb: number;
  width: number;
  height: number;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  path: string;
};

/** One opt-in community feature in Settings > Community (ADR 0020 section 7). */
export type CommunityFeatureSummary = {
  on: boolean;
  canChange: boolean;
  consent: { by: string; at: number; version: number; current: boolean } | null;
  /** Federation: the active listener address ("" when stopped). */
  listening?: string;
  /** Federation: configured public HTTPS URL ("" when none). */
  publicUrl?: string;
  /** Federation: configured listen address override ("" = default). */
  listenAddr?: string;
  /** Federation: default listen address used when listenAddr is empty. */
  defaultListenAddr?: string;
  /** Federation: last listener startup error, if any. */
  listenError?: string;
  /** Explore: how many libraries this instance announces and how many peers it talks to. */
  announced?: number;
  peers?: number;
  /** Explore: custom bootstrap peers ("" = default). */
  bootstrap?: string;
  /** Explore: the signed block lists followed, and the person's own blocks. */
  blocklists?: readonly CommunityBlocklist[];
  blocks?: readonly CommunityBlock[];
};

export type WebFontsSettings = {
  enabled: boolean;
  canChange: boolean;
};

export type CommunityBlocklist = { url: string; name: string; entries: number; fetchedAt?: number; lastError?: string };
export type CommunityBlock = { kind: "publisher" | "library"; value: string; reason?: string };

export type AgentScope = "viewer" | "commenter" | "editor";

export type AgentTokenEntry = {
  id: string;
  name: string;
  hint: string;
  scope: AgentScope;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
  active: boolean;
};

export type SessionEntry = { id: string; agent: string; from: string; createdAt: string; lastSeenAt: string; current: boolean };

export type SettingsFailure = { kind: "wrong-password" | "wrong-code" | "weak-password" | "rate-limited" | "conflict" | "other"; message?: string; retryAfter?: number };

/** A step that went through gives its value; a refused one, what to show. */
export type Outcome<T = undefined> = { ok: true; value: T } | { ok: false; failure: SettingsFailure };

export type TeamSummary = {
  name: string;
  founder: boolean;
  role: "admin" | "editor" | "commenter" | "viewer" | null;
  members: number;
  online: number;
  agentCap: "editor" | "commenter" | "viewer" | null;
};

export type VersionedBackupEntry = {
  file: string;
  fromVersion: string;
  toVersion: string;
  kind: "pre-update" | "migration";
  createdAt: string;
  sizeBytes: number;
  usedForRollback?: boolean;
};

/** `GET /api/backup/status`; `configured: false` without `serve --backup-to`. */
export type BackupStatus = {
  configured: boolean;
  destination?: string;
  everySeconds?: number;
  retention?: { daily: number; weekly: number };
  running: boolean;
  next?: string;
  last?: { at: string; ok: boolean; file?: string; size?: number; error?: string };
  versioned?: VersionedBackupEntry[];
};

/** `plainCopy`: the file name of the plain copy the migration left next to the database. */
export type EncryptionSummary = { state: "plain" | "encrypted" | "migrating"; canEncrypt: boolean; plainCopy?: string };

/** "Remember on this computer" (PAP-A-189); only the desktop app window gets it. */
export type ComputerSummary = { keychain: "macos" | "windows" | "secret-service" | "none"; remembered: boolean };

export type SettingsProps = {
  section: SettingsSection;
  /** Optional subset of sections shown in the sidebar (defaults to all `settingsSections`). */
  visibleSections?: readonly SettingsSection[];
  onSectionChange: (section: SettingsSection) => void;
  onBack: () => void;
  profileName: string;
  onRenameProfile: (name: string) => Promise<Outcome>;
  /** Fingerprint of this instance's key in the team; absent without team mode. */
  deviceFingerprint?: string;
  minPassword: number;
  recoveryCodesLeft: number;
  recoveryCodesTotal: number;
  onChangePassword: (current: string, next: string) => Promise<Outcome>;
  onRegenerateCodes: (password: string) => Promise<Outcome<string[]>>;
  /** Two-step verification (PAP-A-188); `undefined` while unknown. */
  twoFactor?: boolean;
  onStartTwoFactor: () => Promise<Outcome<{ secret: string; uri: string }>>;
  onEnableTwoFactor: (code: string) => Promise<Outcome>;
  onDisableTwoFactor: (password: string) => Promise<Outcome>;
  /** Encryption at rest (PAP-A-187); absent when the server does not report it. */
  encryption?: EncryptionSummary;
  onEncrypt: (password: string) => Promise<Outcome>;
  onDeletePlainCopy: () => Promise<Outcome>;
  /** The "This computer" card; absent outside the desktop app. */
  computer?: ComputerSummary;
  onRememberHere: (password: string) => Promise<Outcome>;
  onForgetHere: () => Promise<Outcome>;
  sessions?: readonly SessionEntry[];
  sessionsError?: string | null;
  onEndSession: (id: string) => Promise<Outcome>;
  onEndOtherSessions: () => Promise<Outcome>;
  onLockNow: () => Promise<Outcome>;
  agents?: readonly AgentTokenEntry[];
  agentsError?: string | null;
  onCreateAgent: (name: string, scope: AgentScope, expiresInDays: number) => Promise<Outcome<{ token: string; agent: AgentTokenEntry }>>;
  onRevokeAgent: (id: string) => Promise<Outcome>;
  /** Address agents use over HTTP, shown in the configuration that comes with a new token. */
  mcpUrl: string;
  /** `undefined` while unknown; `null` when the server runs without `--team`; `team: null` when there is no team yet. */
  team?: { team: TeamSummary | null } | null;
  /** Slot for the full Team frontend rendered by the container (keeps `frontends/settings` decoupled from `frontends/team`). */
  renderTeam?: () => ReactNode;
  onOpenWorkspaces: () => void;
  /** `undefined` while loading. */
  backup?: BackupStatus;
  backupError?: string | null;
  onBackupNow: () => Promise<Outcome>;
  /** Where the backup docs live, for "How to set it up". */
  backupDocsUrl: string;
  /** Desktop-only callback to open the local backups/data directory in the OS file manager. */
  onOpenBackupsFolder?: () => void;
  /** Settings > Community; `undefined` while loading. Each feature appears only when given. */
  community?: { explore?: CommunityFeatureSummary; federation?: CommunityFeatureSummary };
  /** Opens the consent screen of a feature. */
  onCommunityTurnOn: (feature: "explore" | "federation") => void;
  onCommunityTurnOff: (feature: "explore" | "federation") => Promise<Outcome>;
  /** Saves federation public URL & listen address (hot-reloads the listener). */
  onSaveFederationConfig?: (publicUrl: string, listenAddr: string) => Promise<Outcome>;
  /** Saves Explore custom bootstrap list (hot-restarts the sidecar). */
  onSaveExploreConfig?: (bootstrap: string) => Promise<Outcome>;
  /** Explore's block lists and the person's own blocks (admin only in team mode). */
  onBlocklistAdd?: (url: string, key: string) => Promise<Outcome>;
  onBlocklistRemove?: (url: string) => Promise<Outcome>;
  onExploreUnblock?: (kind: "publisher" | "library", value: string) => Promise<Outcome>;
  /** Web fonts (Google Fonts) toggle in Settings > Fonts. */
  webFonts?: WebFontsSettings;
  onWebFontsChange?: (enabled: boolean) => Promise<Outcome>;
  /** User font library in Settings > Fonts (PAP-A-226). */
  fonts?: readonly UserFontEntry[];
  fontsError?: string | null;
  onImportFont?: (file: File) => Promise<Outcome<UserFontEntry>>;
  onDeleteFont?: (id: string) => Promise<Outcome>;
  getFontExportUrl?: (id: string) => string;
  onLoadFontGlyphs?: (id: string) => Promise<Outcome<FontGlyphsData>>;
  onLoadGlyphDetail?: (fontId: string, gid: number) => Promise<Outcome<GlyphDetailData>>;
  now?: number;
};
