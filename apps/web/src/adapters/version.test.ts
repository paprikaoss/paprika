import { describe, expect, it } from "vitest";
import { toVersionInfo } from "./version";

describe("toVersionInfo", () => {
  it("maps the server status", () => {
    expect(
      toVersionInfo({
        version: "0.1.0+src",
        install: "compose",
        check: { enabled: true, locked: "" },
        latest: { version: "0.2.0", url: "https://github.com/paprikaoss/paprika/releases/tag/v0.2.0" },
        checkedAt: "2026-12-03T12:00:00Z",
        updateAvailable: true,
      }),
    ).toEqual({
      version: "0.1.0+src",
      install: "compose",
      channel: "stable",
      enabled: true,
      locked: "",
      latest: { version: "0.2.0", url: "https://github.com/paprikaoss/paprika/releases/tag/v0.2.0" },
      checkedAt: Date.parse("2026-12-03T12:00:00Z"),
      updateAvailable: true,
    });
  });

  it("maps desktop install, beta channel, sidecars, and rollback metadata", () => {
    expect(
      toVersionInfo({
        version: "1.4.0",
        install: "desktop",
        channel: "beta",
        sidecars: { render: true, sync: true },
        rollback: {
          failedVersion: "1.5.0",
          restoredVersion: "1.4.0",
          reason: "startup timed out",
          at: "2026-12-16T11:05:00Z",
          backupFile: "paprika.db.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak",
        },
        check: { enabled: true, locked: "" },
        updateAvailable: false,
      }),
    ).toEqual({
      version: "1.4.0",
      install: "desktop",
      channel: "beta",
      sidecars: { render: true, sync: true },
      rollback: {
        failedVersion: "1.5.0",
        restoredVersion: "1.4.0",
        reason: "startup timed out",
        at: "2026-12-16T11:05:00Z",
        backupFile: "paprika.db.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak",
      },
      enabled: true,
      locked: "",
      updateAvailable: false,
    });
  });

  it("drops a link that is not GitHub and falls back on unknown values", () => {
    const info = toVersionInfo({
      version: "0.1.0",
      install: "spaceship",
      check: { enabled: true, locked: "???" },
      latest: { version: "0.2.0", url: "https://evil.example/paprika" },
      updateAvailable: true,
    });
    expect(info).toMatchObject({ install: "source", locked: "dev", updateAvailable: false });
    expect(info?.latest).toBeUndefined();
  });

  it("maps mcpPath when it starts with a slash and ignores invalid paths", () => {
    expect(
      toVersionInfo({
        version: "2.2.0",
        install: "source",
        mcpPath: "/mcp",
        check: { enabled: false, locked: "" },
        updateAvailable: false,
      })?.mcpPath,
    ).toBe("/mcp");
    expect(
      toVersionInfo({
        version: "2.2.0",
        install: "source",
        mcpPath: "https://evil.example/mcp",
        check: { enabled: false, locked: "" },
        updateAvailable: false,
      })?.mcpPath,
    ).toBeUndefined();
  });

  it("has nothing without a version", () => {
    expect(toVersionInfo(undefined)).toBeUndefined();
  });
});
