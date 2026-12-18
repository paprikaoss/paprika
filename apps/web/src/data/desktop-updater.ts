import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DesktopUpdaterPhase, DesktopUpdaterState, UpdateChannel, VersionInfo } from "@/components/frontends/update-notice";
import type { VersionedBackupRow } from "./queries/auth";

export type DesktopUpdaterCapabilities = {
  supported: boolean;
  configured: boolean;
  bundleType: string;
  reason?: string | null;
};

export type DesktopUpdaterProgressEvent = {
  phase: "checking" | "downloading" | "verifying" | "installing" | "restarting" | "error";
  downloaded?: number;
  total?: number | null;
  percent?: number;
  version?: string | null;
  error?: string | null;
};

export type DesktopUpdaterInstallResult = {
  status: "restarting" | "up-to-date" | "rollout-deferred";
  version?: string | null;
};

type TauriUpdaterGlobal = {
  __PAPRIKA_DESKTOP_UPDATER__?: DesktopUpdaterCapabilities;
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

export function readDesktopUpdaterCapabilities(): DesktopUpdaterCapabilities | null {
  const caps = (globalThis as TauriUpdaterGlobal).__PAPRIKA_DESKTOP_UPDATER__;
  if (!caps || typeof caps.supported !== "boolean") return null;
  return caps;
}

export function hasDesktopUpdaterBridge(): boolean {
  return typeof (globalThis as TauriUpdaterGlobal).__TAURI_INTERNALS__?.invoke === "function";
}

export async function installDesktopUpdate(args: {
  channel: UpdateChannel;
  backupFile?: string;
}): Promise<DesktopUpdaterInstallResult> {
  const invoke = (globalThis as TauriUpdaterGlobal).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") {
    throw new Error("desktop updater bridge is unavailable");
  }
  const result = await invoke("desktop_updater_install", {
    channel: args.channel,
    backupFile: args.backupFile ?? null,
  });
  return result as DesktopUpdaterInstallResult;
}

type BackupCreator = {
  createPreUpdate: (toVersion: string, fromVersion?: string) => Promise<VersionedBackupRow>;
};

const ACTIVE_PHASES: ReadonlySet<DesktopUpdaterPhase> = new Set([
  "backing-up",
  "checking",
  "downloading",
  "verifying",
  "installing",
  "restarting",
]);

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return String(err);
}

/**
 * Coordinates pre-update SQLite backups and the Tauri signed updater IPC flow.
 * Subscribes to `paprika:updater-progress` only while an install is active so idle screens incur zero overhead.
 */
export function useDesktopUpdater(versionInfo: VersionInfo | undefined, backupActions: BackupCreator) {
  const caps = readDesktopUpdaterCapabilities();
  const canAutoUpdate = Boolean(caps?.supported && hasDesktopUpdaterBridge());
  const mode: DesktopUpdaterState["mode"] = canAutoUpdate ? "signed" : "manual";
  const unavailableReason = canAutoUpdate ? null : (caps?.reason ?? null);

  const [flow, setFlow] = useState<{
    phase: DesktopUpdaterPhase;
    percent: number;
    downloaded?: number;
    total?: number | null;
    error?: string | null;
    errorStage?: "backup" | "update";
  }>({ phase: "idle", percent: 0 });

  const listening = canAutoUpdate && ACTIVE_PHASES.has(flow.phase);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!listening) return;
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<DesktopUpdaterProgressEvent>).detail;
      if (!detail || !mountedRef.current) return;
      if (detail.phase === "error") {
        setFlow({
          phase: "error",
          percent: 0,
          error: detail.error ?? "update failed",
          errorStage: "update",
        });
        return;
      }
      setFlow({
        phase: detail.phase,
        percent: typeof detail.percent === "number" ? detail.percent : 0,
        downloaded: detail.downloaded,
        total: detail.total,
        error: null,
      });
    };
    window.addEventListener("paprika:updater-progress", onProgress);
    return () => window.removeEventListener("paprika:updater-progress", onProgress);
  }, [listening]);

  const onReset = useCallback(() => {
    setFlow((prev) => (ACTIVE_PHASES.has(prev.phase) ? prev : { phase: "idle", percent: 0 }));
  }, []);

  const onUpdate = useCallback(
    async (targetVersion: string) => {
      setFlow({ phase: "backing-up", percent: canAutoUpdate ? 4 : 45, error: null });
      let backup: VersionedBackupRow;
      try {
        backup = await backupActions.createPreUpdate(targetVersion, versionInfo?.version);
      } catch (err) {
        if (mountedRef.current) {
          setFlow({ phase: "error", percent: 0, error: errorMessage(err), errorStage: "backup" });
        }
        return;
      }

      if (!canAutoUpdate) {
        if (mountedRef.current) {
          setFlow({ phase: "backup-ready", percent: 100, error: null });
        }
        return;
      }

      if (mountedRef.current) {
        setFlow({ phase: "checking", percent: 8, error: null });
      }
      try {
        const channel: UpdateChannel = versionInfo?.channel === "beta" ? "beta" : "stable";
        const result = await installDesktopUpdate({ channel, backupFile: backup.file });
        if (!mountedRef.current) return;
        if (result?.status === "rollout-deferred") {
          setFlow({ phase: "rollout-deferred", percent: 100, error: null });
        } else if (result?.status === "up-to-date") {
          setFlow({ phase: "up-to-date", percent: 100, error: null });
        } else {
          setFlow({ phase: "restarting", percent: 100, error: null });
        }
      } catch (err) {
        if (mountedRef.current) {
          setFlow({ phase: "error", percent: 0, error: errorMessage(err), errorStage: "update" });
        }
      }
    },
    [backupActions, canAutoUpdate, versionInfo?.channel, versionInfo?.version],
  );

  const desktopUpdater = useMemo<DesktopUpdaterState>(
    () => ({
      mode,
      unavailableReason,
      phase: flow.phase,
      percent: flow.percent,
      downloaded: flow.downloaded,
      total: flow.total,
      error: flow.error,
      errorStage: flow.errorStage,
    }),
    [flow.downloaded, flow.error, flow.errorStage, flow.percent, flow.phase, flow.total, mode, unavailableReason],
  );

  return { desktopUpdater, onDesktopUpdate: onUpdate, onDesktopReset: onReset };
}
