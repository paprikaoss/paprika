import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildUpdaterManifest } from "./make-updater-manifest.mjs";

test("buildUpdaterManifest returns null when no .sig files are present", () => {
  const dir = mkdtempSync(join(tmpdir(), "paprika-manifest-empty-"));
  try {
    writeFileSync(join(dir, "Paprika_1.7.1_amd64.AppImage"), "binary");
    const manifest = buildUpdaterManifest({ dir, version: "1.7.1", tag: "v1.7.1", repo: "paprikaoss/paprika" });
    assert.equal(manifest, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildUpdaterManifest collects all signed desktop platforms into latest.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "paprika-manifest-full-"));
  try {
    const pairs = [
      ["Paprika_1.7.1_amd64.AppImage", "sig-appimage"],
      ["Paprika_1.7.1_amd64.deb", "sig-deb"],
      ["Paprika_1.7.1_aarch64.app.tar.gz", "sig-mac-arm"],
      ["Paprika_1.7.1_x64.app.tar.gz", "sig-mac-x64"],
      ["Paprika_1.7.1_x64-setup.exe", "sig-win-nsis"],
    ];
    for (const [name, sig] of pairs) {
      writeFileSync(join(dir, name), "payload");
      writeFileSync(join(dir, `${name}.sig`), `${sig}\n`);
    }

    const manifest = buildUpdaterManifest({
      dir,
      version: "1.7.1",
      tag: "v1.7.1",
      repo: "paprikaoss/paprika",
      rollout: 25,
      pubDate: "2026-12-18T01:00:00Z",
    });

    assert.ok(manifest);
    assert.equal(manifest.version, "1.7.1");
    assert.equal(manifest.rollout, 25);
    assert.equal(manifest.pub_date, "2026-12-18T01:00:00Z");
    assert.equal(manifest.platforms["linux-x86_64-appimage"]?.signature, "sig-appimage");
    assert.equal(manifest.platforms["linux-x86_64"]?.signature, "sig-appimage");
    assert.equal(manifest.platforms["linux-x86_64-deb"]?.signature, "sig-deb");
    assert.equal(manifest.platforms["darwin-aarch64"]?.signature, "sig-mac-arm");
    assert.equal(manifest.platforms["darwin-x86_64"]?.signature, "sig-mac-x64");
    assert.equal(manifest.platforms["windows-x86_64-nsis"]?.signature, "sig-win-nsis");
    assert.equal(manifest.platforms["windows-x86_64"]?.signature, "sig-win-nsis");
    assert.match(manifest.platforms["linux-x86_64-deb"]?.url ?? "", /\/releases\/download\/v1\.7\.1\/Paprika_1\.7\.1_amd64\.deb$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
