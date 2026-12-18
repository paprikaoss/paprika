import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VersionInfo } from "@/components/frontends/update-notice";
import { useDesktopUpdater, type DesktopUpdaterCapabilities } from "./desktop-updater";
import type { VersionedBackupRow } from "./queries/auth";

type TauriGlobal = {
  __PAPRIKA_DESKTOP_UPDATER__?: DesktopUpdaterCapabilities;
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

const desktopInfo: VersionInfo = {
  version: "1.6.1",
  install: "desktop",
  channel: "stable",
  enabled: true,
  locked: "",
  latest: { version: "1.7.0", url: "https://github.com/paprikaoss/paprika/releases/tag/v1.7.0" },
  updateAvailable: true,
};

const backupRow: VersionedBackupRow = {
  file: "paprika.db.pre-update-v1.6.1-to-v1.7.0.20261217T220000Z.bak",
  kind: "pre-update",
  fromVersion: "1.6.1",
  toVersion: "1.7.0",
  createdAt: "2026-12-17T22:00:00Z",
  sizeBytes: 4096,
};

afterEach(() => {
  delete (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__;
  delete (globalThis as TauriGlobal).__TAURI_INTERNALS__;
});

describe("useDesktopUpdater", () => {
  it("runs pre-update backup, invokes Tauri updater with backupFile, tracks live progress, and enters restarting", async () => {
    let resolveInstall: ((value: unknown) => void) | undefined;
    const invoke = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveInstall = resolve;
        }),
    );
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__ = {
      supported: true,
      configured: true,
      bundleType: "deb",
      reason: null,
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const createPreUpdate = vi.fn(async () => backupRow);
    const { result } = renderHook(() => useDesktopUpdater(desktopInfo, { createPreUpdate }));

    expect(result.current.desktopUpdater.mode).toBe("signed");
    expect(result.current.desktopUpdater.phase).toBe("idle");

    let pendingPromise: Promise<void>;
    act(() => {
      pendingPromise = result.current.onDesktopUpdate("1.7.0");
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(createPreUpdate).toHaveBeenCalledWith("1.7.0", "1.6.1");
    expect(invoke).toHaveBeenCalledWith("desktop_updater_install", {
      channel: "stable",
      backupFile: backupRow.file,
    });
    expect(result.current.desktopUpdater.phase).toBe("checking");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("paprika:updater-progress", {
          detail: { phase: "downloading", downloaded: 20_000_000, total: 40_000_000, percent: 50 },
        }),
      );
    });
    expect(result.current.desktopUpdater.phase).toBe("downloading");
    expect(result.current.desktopUpdater.percent).toBe(50);
    expect(result.current.desktopUpdater.downloaded).toBe(20_000_000);
    expect(result.current.desktopUpdater.total).toBe(40_000_000);

    await act(async () => {
      resolveInstall?.({ status: "restarting", version: "1.7.0" });
      await pendingPromise!;
    });

    expect(result.current.desktopUpdater.phase).toBe("restarting");
    expect(result.current.desktopUpdater.percent).toBe(100);
  });

  it("falls back cleanly to manual backup mode on unsigned builds without invoking Tauri updater", async () => {
    const invoke = vi.fn();
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__ = {
      supported: false,
      configured: false,
      bundleType: "deb",
      reason: "unsigned-build",
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const createPreUpdate = vi.fn(async () => backupRow);
    const { result } = renderHook(() => useDesktopUpdater(desktopInfo, { createPreUpdate }));

    expect(result.current.desktopUpdater.mode).toBe("manual");
    expect(result.current.desktopUpdater.unavailableReason).toBe("unsigned-build");

    await act(async () => {
      await result.current.onDesktopUpdate("1.7.0");
    });

    expect(createPreUpdate).toHaveBeenCalledWith("1.7.0", "1.6.1");
    expect(invoke).not.toHaveBeenCalled();
    expect(result.current.desktopUpdater.phase).toBe("backup-ready");
    expect(result.current.desktopUpdater.percent).toBe(100);
  });

  it("stops before invoking updater if pre-update backup fails", async () => {
    const invoke = vi.fn();
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__ = {
      supported: true,
      configured: true,
      bundleType: "appimage",
      reason: null,
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const createPreUpdate = vi.fn(async () => {
      throw new Error("disk full");
    });
    const { result } = renderHook(() => useDesktopUpdater(desktopInfo, { createPreUpdate }));

    await act(async () => {
      await result.current.onDesktopUpdate("1.7.0");
    });

    expect(invoke).not.toHaveBeenCalled();
    expect(result.current.desktopUpdater.phase).toBe("error");
    expect(result.current.desktopUpdater.errorStage).toBe("backup");
    expect(result.current.desktopUpdater.error).toBe("disk full");
  });

  it("records update error when Tauri updater rejects (e.g. signature failure or cancelled pkexec)", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("signature verification failed");
    });
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__ = {
      supported: true,
      configured: true,
      bundleType: "deb",
      reason: null,
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const createPreUpdate = vi.fn(async () => backupRow);
    const { result } = renderHook(() => useDesktopUpdater(desktopInfo, { createPreUpdate }));

    await act(async () => {
      await result.current.onDesktopUpdate("1.7.0");
    });

    expect(result.current.desktopUpdater.phase).toBe("error");
    expect(result.current.desktopUpdater.errorStage).toBe("update");
    expect(result.current.desktopUpdater.error).toBe("signature verification failed");
  });
});
