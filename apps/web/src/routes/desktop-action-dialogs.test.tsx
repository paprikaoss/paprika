import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import { createQueryClient } from "@/data/query-client";
import type { ServerVersion } from "@/data/queries/version";
import { readPersisted, writePersisted } from "@/lib/persist";
import { DesktopActionDialogs } from "./-desktop-action-dialogs";
import { DesktopFrame, type DesktopChromeConfig } from "./-desktop-frame";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

type TauriGlobal = {
  __PAPRIKA_DESKTOP_CHROME__?: DesktopChromeConfig;
  __PAPRIKA_DESKTOP_UPDATER__?: {
    supported: boolean;
    configured: boolean;
    bundleType: string;
    reason?: string | null;
  };
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

const baseVersion: ServerVersion = {
  version: "0.9.0",
  install: "desktop",
  channel: "stable",
  sidecars: { render: true, sync: true },
  check: { enabled: true, locked: "" },
  checkedAt: "2026-12-17T18:00:00Z",
  updateAvailable: false,
};

function mountDesktopShell(version: ServerVersion, onRequest?: (url: string, init?: RequestInit) => Promise<Response> | undefined) {
  const invoke = vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>(async () => false);
  (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__ = {
    platform: "linux",
    customTitlebar: true,
    controls: "custom",
    resizeEdges: true,
  };
  (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const custom = onRequest?.(url, init);
    if (custom) return custom;
    if (url === "/api/version") return json(version);
    if (url === "/api/auth/state") return json({ login: false });
    return json({ error: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);

  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <DesktopFrame>
        <div data-testid="workspace-view">Workspace</div>
        <DesktopActionDialogs />
      </DesktopFrame>
    </QueryClientProvider>,
  );
  return { fetchMock, invoke, queryClient };
}

afterEach(() => {
  cleanup();
  navigateMock.mockReset();
  writePersisted("update.skipped", null);
  vi.unstubAllGlobals();
  delete (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__;
  delete (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__;
  delete (globalThis as TauriGlobal).__TAURI_INTERNALS__;
});

describe("DesktopActionDialogs", () => {
  it("opens About Paprika from the Help menu while in a workspace and supports Check now", async () => {
    const checkNowReply: ServerVersion = {
      ...baseVersion,
      checkedAt: "2026-12-17T19:00:00Z",
    };
    const { fetchMock } = mountDesktopShell(baseVersion, (url, init) => {
      if (url === "/api/version/check" && init?.method === "POST") return json(checkNowReply);
      return undefined;
    });

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /About Paprika/i }));

    expect(await screen.findByRole("dialog", { name: "About Paprika" })).toBeTruthy();
    expect(screen.getByText(/0\.9\.0/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/version/check", expect.objectContaining({ method: "POST" })));

    fireEvent.click(screen.getByRole("button", { name: /Send a suggestion/i }));
    expect(await screen.findByRole("dialog", { name: /Send a suggestion/i })).toBeTruthy();
  });

  it("opens About Paprika from Help -> Check for Updates when already up to date", async () => {
    mountDesktopShell(baseVersion);

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Check for Updates/i }));

    expect(await screen.findByRole("dialog", { name: "About Paprika" })).toBeTruthy();
  });

  it("opens UpdateDialog from Help -> Check for Updates when a newer version is available and persists skip", async () => {
    const updateVersion: ServerVersion = {
      ...baseVersion,
      updateAvailable: true,
      latest: { version: "0.10.0", url: "https://github.com/paprikaoss/paprika/releases/tag/v0.10.0" },
    };
    mountDesktopShell(updateVersion);

    const skippedEvents: string[] = [];
    const onSkipped = (event: Event) => {
      const version = (event as CustomEvent<{ version?: string }>).detail?.version;
      if (version) skippedEvents.push(version);
    };
    window.addEventListener("paprika:update-skipped", onSkipped);

    try {
      fireEvent.click(screen.getByRole("button", { name: "Help" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Check for Updates/i }));

      expect(await screen.findByRole("dialog", { name: /0\.10\.0/ })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /Skip/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(readPersisted("update.skipped")).toBe("0.10.0");
      expect(skippedEvents).toEqual(["0.10.0"]);
    } finally {
      window.removeEventListener("paprika:update-skipped", onSkipped);
    }
  });

  it("opens Connect Agent from the File menu on any route", async () => {
    mountDesktopShell(baseVersion);

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Connect Agent/i }));

    expect(await screen.findByRole("dialog", { name: /Connect your agent/i })).toBeTruthy();
  });

  it("creates pre-update backup and invokes desktop_updater_install when signed updater is supported", async () => {
    const updateVersion: ServerVersion = {
      ...baseVersion,
      updateAvailable: true,
      latest: { version: "0.10.0", url: "https://github.com/paprikaoss/paprika/releases/tag/v0.10.0" },
    };
    const { invoke } = mountDesktopShell(updateVersion, (url, init) => {
      if (url === "/api/backup/pre-update" && init?.method === "POST") {
        return json(
          {
            file: "paprika.db.pre-update-v0.9.0-to-v0.10.0.20261217T220000Z.bak",
            kind: "pre-update",
            fromVersion: "0.9.0",
            toVersion: "0.10.0",
            createdAt: "2026-12-17T22:00:00Z",
            sizeBytes: 2048,
          },
          201,
        );
      }
      return undefined;
    });
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_UPDATER__ = {
      supported: true,
      configured: true,
      bundleType: "appimage",
      reason: null,
    };
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "desktop_updater_install") return { status: "restarting", version: "0.10.0" };
      return false;
    });

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Check for Updates/i }));

    expect(await screen.findByRole("dialog", { name: /0\.10\.0/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Install & restart" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("desktop_updater_install", {
        channel: "stable",
        backupFile: "paprika.db.pre-update-v0.9.0-to-v0.10.0.20261217T220000Z.bak",
      }),
    );
    expect(await screen.findByText(/Restarting Paprika to apply 0\.10\.0/)).toBeTruthy();
  });

  it("does not fetch version info until a desktop menu action is triggered", () => {
    const { fetchMock } = mountDesktopShell(baseVersion);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/version", expect.anything());
  });
});
