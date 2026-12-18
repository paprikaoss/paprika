#!/usr/bin/env node
/**
 * Builds a Tauri v2 static updater manifest (`latest.json`) from signed release
 * artifacts in a directory (`.AppImage`, `.deb`, `.app.tar.gz`, `-setup.exe` plus
 * their matching `.sig` minisign signatures).
 *
 * Usage:
 *   node apps/desktop/scripts/make-updater-manifest.mjs \
 *     --dir dist-all \
 *     --version 1.7.1 \
 *     --tag v1.7.1 \
 *     --repo paprikaoss/paprika \
 *     --out dist-all/latest.json \
 *     [--rollout 100]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      args[key] = "true";
    } else {
      args[key] = value;
      i += 1;
    }
  }
  return args;
}

export function buildUpdaterManifest({ dir, version, tag, repo, rollout = 100, pubDate = new Date().toISOString() }) {
  const files = new Set(readdirSync(dir));
  const baseUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}`;

  const findSigned = (predicate) => {
    const match = [...files].sort().find((name) => !name.endsWith(".sig") && predicate(name) && files.has(`${name}.sig`));
    if (!match) return null;
    const signature = readFileSync(join(dir, `${match}.sig`), "utf8").trim();
    if (!signature) return null;
    return {
      url: `${baseUrl}/${encodeURIComponent(match)}`,
      signature,
    };
  };

  const platforms = {};

  const appImage = findSigned((f) => f.endsWith(".AppImage"));
  if (appImage) {
    platforms["linux-x86_64-appimage"] = appImage;
    platforms["linux-x86_64"] = appImage;
  }

  const deb = findSigned((f) => f.endsWith(".deb"));
  if (deb) {
    platforms["linux-x86_64-deb"] = deb;
  }

  const macArm = findSigned((f) => f.endsWith(".app.tar.gz") && /aarch64|arm64/i.test(f));
  if (macArm) {
    platforms["darwin-aarch64"] = macArm;
  }

  const macX64 = findSigned((f) => f.endsWith(".app.tar.gz") && /x86_64|x64|amd64/i.test(f));
  if (macX64) {
    platforms["darwin-x86_64"] = macX64;
  }

  const winNsis = findSigned((f) => /-setup\.exe$/i.test(f));
  if (winNsis) {
    platforms["windows-x86_64-nsis"] = winNsis;
    platforms["windows-x86_64"] = winNsis;
  }

  if (Object.keys(platforms).length === 0) {
    return null;
  }

  const clampedRollout = Math.max(0, Math.min(100, Math.trunc(Number(rollout))));
  return {
    version,
    notes: `https://github.com/${repo}/releases/tag/${tag}`,
    pub_date: pubDate,
    rollout: Number.isFinite(clampedRollout) ? clampedRollout : 100,
    platforms,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const { dir, version, tag, repo, out, rollout = "100" } = args;
  if (!dir || !version || !tag || !repo || !out) {
    console.error("Usage: make-updater-manifest.mjs --dir <dir> --version <ver> --tag <tag> --repo <owner/repo> --out <file> [--rollout 0..100]");
    process.exit(1);
  }
  const manifest = buildUpdaterManifest({ dir, version, tag, repo, rollout: Number(rollout) });
  if (!manifest) {
    console.log("No signed updater artifacts (.sig) found; skipping latest.json generation.");
    process.exit(0);
  }
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Wrote ${out} with platforms: ${Object.keys(manifest.platforms).join(", ")}`);
}
