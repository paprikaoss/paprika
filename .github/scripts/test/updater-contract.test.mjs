// Contract tests for the desktop OTA updater wiring.
//
// The updater is config-driven: tauri.conf.json ships the endpoints (with an empty pubkey
// placeholder) and .github/workflows/release-desktop.yml injects the signing pubkey from
// vars.PAPRIKA_UPDATER_PUBKEY at release time, gating `createUpdaterArtifacts` on
// secrets.TAURI_SIGNING_PRIVATE_KEY. These tests fail if that wiring drifts (missing key
// plumbing, ungated artifact creation, pubkey dropped from the release config, or endpoints
// removed), so a release can never silently ship without updater verification.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const read = (rel) => readFileSync(join(repoRoot, rel), "utf8");

describe("desktop OTA updater contract", () => {
  it("ships the tauri updater plugin", () => {
    const cargo = read("apps/desktop/src-tauri/Cargo.toml");
    assert.match(cargo, /tauri-plugin-updater\s*=/);
  });

  it("keeps https update endpoints in tauri.conf.json", () => {
    const conf = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json"));
    const updater = conf.plugins?.updater;
    assert.ok(updater, "plugins.updater missing from tauri.conf.json");
    assert.ok(Array.isArray(updater.endpoints) && updater.endpoints.length >= 1, "no updater endpoints");
    for (const url of updater.endpoints) {
      assert.match(url, /^https:\/\//, `updater endpoint is not https: ${url}`);
    }
  });

  it("wires the signing key and pubkey into both bundle jobs", () => {
    const wf = read(".github/workflows/release-desktop.yml");
    const privRefs = wf.match(/TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/g) ?? [];
    const pubRefs = wf.match(/PAPRIKA_UPDATER_PUBKEY: \$\{\{ vars\.PAPRIKA_UPDATER_PUBKEY \}\}/g) ?? [];
    assert.ok(privRefs.length >= 2, `expected the signing key in both bundle jobs, found ${privRefs.length}`);
    assert.ok(pubRefs.length >= 2, `expected the pubkey var in both bundle jobs, found ${pubRefs.length}`);
  });

  it("gates updater artifacts on the private key and injects the pubkey only when set", () => {
    const wf = read(".github/workflows/release-desktop.yml");
    // artifacts are created only when the signing key exists...
    assert.match(wf, /if \$sign then \{bundle: \{createUpdaterArtifacts: true\}/);
    // ...and the client pubkey is merged into the release config only when non-empty, so a
    // signed release always carries the key clients need to verify it.
    assert.match(wf, /if \(\$pk \| length\) > 0 then \{plugins: \{updater: \{pubkey: \$pk\}\}/);
  });

  it("signs the updater artifacts when the key is present", () => {
    const wf = read(".github/workflows/release-desktop.yml");
    assert.match(wf, /signer sign/);
  });
});