export type UpdateInstall = "desktop" | "compose" | "image" | "source";

export type UpdateChannel = "stable" | "beta";

export type UpdateLock = "" | "dev";

export type DesktopSidecars = {
  render: boolean;
  sync: boolean;
};

export type DesktopRollback = {
  failedVersion: string;
  restoredVersion: string;
  reason: string;
  at: string;
  backupFile?: string;
};

export type VersionInfo = {
  version: string;
  install: UpdateInstall;
  channel?: UpdateChannel;
  mcpPath?: string;
  sidecars?: DesktopSidecars;
  rollback?: DesktopRollback;
  enabled: boolean;
  locked: UpdateLock;
  latest?: { version: string; url: string };
  checkedAt?: number;
  error?: string;
  updateAvailable: boolean;
};

export type AboutDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  info: VersionInfo;
  onEnabledChange: (enabled: boolean) => Promise<unknown>;
  onCheckNow: () => Promise<unknown>;
  onChannelChange?: (channel: UpdateChannel) => Promise<unknown>;
  onDismissRollback?: () => Promise<unknown>;
  onOpenUpdate?: () => void;
  /** Opens the suggestion dialog; without it the block is not shown. */
  onOpenSuggestion?: () => void;
};

export type DesktopUpdaterMode = "signed" | "manual";

export type DesktopUpdaterPhase =
  | "idle"
  | "backing-up"
  | "checking"
  | "downloading"
  | "verifying"
  | "installing"
  | "restarting"
  | "backup-ready"
  | "rollout-deferred"
  | "up-to-date"
  | "error";

export type DesktopUpdaterState = {
  mode: DesktopUpdaterMode;
  unavailableReason?: string | null;
  phase: DesktopUpdaterPhase;
  percent: number;
  downloaded?: number;
  total?: number | null;
  error?: string | null;
  errorStage?: "backup" | "update";
};

export type UpdateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  info: VersionInfo;
  onSkip: (version: string) => void;
  /** Controlled desktop updater state when wired to the Tauri updater bridge. */
  desktopUpdater?: DesktopUpdaterState;
  /** Starts the desktop update flow (versioned backup + signed OTA install when supported). */
  onDesktopUpdate?: (targetVersion: string) => Promise<unknown>;
  /** Resets transient desktop updater error/completion state when the dialog closes. */
  onDesktopReset?: () => void;
  /** Optional legacy pre-update backup callback when no controlled desktopUpdater state is supplied. */
  onPrepareDesktopUpdate?: (targetVersion: string) => Promise<unknown>;
};
