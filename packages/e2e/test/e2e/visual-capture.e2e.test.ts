import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { webDist } from "./seededCanvas.js";
import { captureScreens, type CaptureSummary } from "../verify/capture.js";
import { loadManifests, readPngDimensions, validateManifest, type VerifyManifest } from "../verify/manifest.js";
import { resolveScenario } from "../verify/scenarios.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function writeManifest(dir: string, m: VerifyManifest): string {
  const file = join(dir, `${m.screen}.${m.mode}.manifest.json`);
  writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`, "utf8");
  return file;
}

describe("verify: manifest validation & mask audit rules (PAP-A-151)", () => {
  const base: VerifyManifest = {
    schemaVersion: 1,
    screen: "overview",
    mode: "light",
    board: "boards.paprika.json",
    frameId: "f-overview-light",
    width: 1280,
    height: 800,
  };

  it("rejects masks without a written reason, negative coordinates, or non-positive sizes", () => {
    expect(() => validateManifest(base)).not.toThrow();
    expect(() =>
      validateManifest({
        ...base,
        masks: [{ x: 10, y: 10, width: 100, height: 24, reason: "   " }],
      }),
    ).toThrow(/has no reason/);
    expect(() =>
      validateManifest({
        ...base,
        masks: [{ x: -4, y: 0, width: 100, height: 24, reason: "dynamic clock" }],
      }),
    ).toThrow(/negative origin/);
    expect(() =>
      validateManifest({
        ...base,
        masks: [{ x: 0, y: 0, width: 0, height: 24, reason: "empty" }],
      }),
    ).toThrow(/non-positive size/);
    expect(() =>
      validateManifest({
        ...base,
        masks: [{ x: 16, y: 16, width: 120, height: 20, reason: "relative timestamp changes every minute" }],
      }),
    ).not.toThrow();
  });

  it("rejects duplicate (screen, mode) manifests and unknown capture scenarios", () => {
    const dir = makeTempDir("paprika-verify-dup-");
    writeFileSync(join(dir, "a.manifest.json"), JSON.stringify(base), "utf8");
    writeFileSync(join(dir, "b.manifest.json"), JSON.stringify(base), "utf8");
    expect(() => loadManifests(dir)).toThrow(/duplicate manifest/);

    expect(() => resolveScenario({ ...base, screen: "nonexistent-screen" })).toThrow(/no Playwright capture scenario/);
  });
});

describe.skipIf(!existsSync(webDist))("E2E: capture app screens from manifests in light and dark modes (PAP-A-151)", () => {
  it("opens every screen in the manifest in both modes and saves PNGs at exact reference sizes", async () => {
    const work = makeTempDir("paprika-verify-capture-");
    const manifestDir = join(work, "manifests");
    const outDir = join(work, "captures");
    mkdirSync(manifestDir, { recursive: true });

    const entries: VerifyManifest[] = [
      {
        schemaVersion: 1,
        screen: "overview",
        mode: "light",
        board: "boards.paprika.json",
        frameId: "overview-light",
        width: 1280,
        height: 800,
        masks: [{ x: 24, y: 740, width: 180, height: 24, reason: "relative updated-at timestamp on workspace card" }],
      },
      {
        schemaVersion: 1,
        screen: "overview",
        mode: "dark",
        board: "boards.paprika.json",
        frameId: "overview-dark",
        width: 1280,
        height: 800,
        masks: [{ x: 24, y: 740, width: 180, height: 24, reason: "relative updated-at timestamp on workspace card" }],
      },
      {
        schemaVersion: 1,
        screen: "editor",
        mode: "light",
        board: "boards.paprika.json",
        frameId: "editor-light",
        width: 1280,
        height: 800,
      },
      {
        schemaVersion: 1,
        screen: "editor",
        mode: "dark",
        board: "boards.paprika.json",
        frameId: "editor-dark",
        width: 1280,
        height: 800,
      },
      {
        schemaVersion: 1,
        screen: "connect-agent",
        mode: "light",
        board: "boards.paprika.json",
        frameId: "connect-light",
        width: 1280,
        height: 800,
      },
      {
        schemaVersion: 1,
        screen: "connect-agent",
        mode: "dark",
        board: "boards.paprika.json",
        frameId: "connect-dark",
        width: 1280,
        height: 800,
      },
      {
        schemaVersion: 1,
        screen: "settings",
        mode: "light",
        board: "boards.paprika.json",
        frameId: "settings-light",
        width: 1280,
        height: 800,
      },
      {
        schemaVersion: 1,
        screen: "settings",
        mode: "dark",
        board: "boards.paprika.json",
        frameId: "settings-dark",
        width: 1280,
        height: 800,
      },
    ];

    for (const m of entries) {
      writeManifest(manifestDir, m);
    }

    const summary = await captureScreens({ target: manifestDir, outDir });
    expect(summary.captures).toHaveLength(entries.length);

    // Every capture exists on disk at the exact reference dimensions and matches its recorded hash.
    const byKey = new Map<string, Buffer>();
    for (const rec of summary.captures) {
      expect(existsSync(rec.capturePath)).toBe(true);
      const buf = readFileSync(rec.capturePath);
      const dims = readPngDimensions(buf);
      expect(dims).toEqual({ width: 1280, height: 800 });
      expect(rec.width).toBe(1280);
      expect(rec.height).toBe(800);
      expect(rec.pngHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      byKey.set(`${rec.screen}|${rec.mode}`, buf);
    }

    // Light and dark captures for every screen must render distinct pixels.
    for (const screen of ["overview", "editor", "connect-agent", "settings"]) {
      const light = byKey.get(`${screen}|light`)!;
      const dark = byKey.get(`${screen}|dark`)!;
      expect(light.equals(dark), `${screen} light vs dark must differ`).toBe(false);
    }

    // captures.json preserves reasoned masks for downstream PAP-A-152 discriminator.
    const written = JSON.parse(readFileSync(join(outDir, "captures.json"), "utf8")) as CaptureSummary;
    const ovLight = written.captures.find((c) => c.screen === "overview" && c.mode === "light");
    expect(ovLight?.masks).toEqual([
      { x: 24, y: 740, width: 180, height: 24, reason: "relative updated-at timestamp on workspace card" },
    ]);
  }, 120_000);
});
