export type UpdateInstall = "desktop" | "compose" | "image" | "source";

export type UpdateChannel = "stable" | "beta";

export type UpdateLock = "" | "env" | "dev";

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

export type UpdateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  info: VersionInfo;
  onSkip: (version: string) => void;
  /** Optional desktop pre-update action (creates a versioned backup before opening the signed release/updater). */
  onPrepareDesktopUpdate?: (targetVersion: string) => Promise<unknown>;
};
