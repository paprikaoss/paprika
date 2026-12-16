import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error -- standalone Node script outside pnpm workspace packages
import { DESKTOP_BUDGETS, collectBundleSizes, evaluateBudget, formatTable, median, parseTimingLines, sampleProcessTreeRss } from "../../../../apps/desktop/scripts/perf.mjs";

describe("desktop perf script helpers (PAP-A-140)", () => {
  it("parses [paprika-desktop] timing lines from shell stderr", () => {
    const log = [
      "[paprika] canvas: http://127.0.0.1:4777",
      "[paprika-desktop] timing server_ready_ms=192",
      "[paprika-desktop] timing window_navigate_ms=215",
      "[paprika-desktop] timing shutdown_ms=34",
    ].join("\n");
    expect(parseTimingLines(log)).toEqual({
      server_ready_ms: 192,
      window_navigate_ms: 215,
      shutdown_ms: 34,
    });
  });

  it("evaluates enforced vs report-only desktop budgets and formats the table", () => {
    const ok = evaluateBudget(DESKTOP_BUDGETS.startToServerReadyMs, 180);
    const fail = evaluateBudget(DESKTOP_BUDGETS.shutdownIdleMs, 1500);
    const reportOnly = evaluateBudget(DESKTOP_BUDGETS.memoryIdleRssMiB, 640);
    expect(ok.status).toBe("ok");
    expect(fail.status).toBe("fail");
    expect(reportOnly.status).toBe("known-failing");

    const rendered = formatTable([ok, fail, reportOnly]);
    expect(rendered).toContain("scenario");
    expect(rendered).toContain("desktop-startup");
    expect(rendered).toContain("180 ms");
    expect(rendered).toContain("known-failing (PAP-A-140)");
  });

  it("collects bundle sizes in MiB recursively and ignores non-bundle files", () => {
    const dir = mkdtempSync(join(tmpdir(), "paprika-bundle-test-"));
    try {
      mkdirSync(join(dir, "deb"), { recursive: true });
      mkdirSync(join(dir, "appimage"), { recursive: true });
      writeFileSync(join(dir, "deb", "Paprika_1.4.0_amd64.deb"), Buffer.alloc(1024 * 1024));
      writeFileSync(join(dir, "appimage", "Paprika_1.4.0_amd64.AppImage"), Buffer.alloc(2 * 1024 * 1024));
      writeFileSync(join(dir, "deb", "ignore.txt"), "hello");
      const bundles = collectBundleSizes(dir);
      expect(bundles).toEqual([
        { file: "Paprika_1.4.0_amd64.AppImage", sizeBytes: 2 * 1024 * 1024, sizeMiB: 2 },
        { file: "Paprika_1.4.0_amd64.deb", sizeBytes: 1024 * 1024, sizeMiB: 1 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("computes median and samples current process RSS", () => {
    expect(median([300, 100, 200])).toBe(200);
    expect(median([])).toBe(0);
    const rss = sampleProcessTreeRss(process.pid);
    expect(rss.totalMiB).toBeGreaterThan(0);
    expect(rss.processes.some((p: { pid: number }) => p.pid === process.pid)).toBe(true);
  });
});
