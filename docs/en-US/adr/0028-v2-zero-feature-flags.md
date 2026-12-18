🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0028-v2-sem-feature-flags.md)

# ADR 0028: Paprika v2.0 — Zero feature flags and UI-first runtime configuration

- Status: Accepted (2026-12-18)
- Date: 2026-12-18
- Builds on: [ADR 0002](0002-canvas-renderer-rust-wasm.md), [ADR 0004](0004-p2p-team-sync.md), [ADR 0015](0015-access-encryption-backups.md), [ADR 0017](0017-desktop-app-tauri.md), [ADR 0020](0020-community-federation.md), [ADR 0021](0021-account-keys-backups.md), [ADR 0026](0026-desktop-native-gpu-canvas-linux.md)
- Design boards: `docs/en-US/assets/boards/v2-zero-flags/` (source workspace: `"Paprika v2.0 · Zero Feature Flags"`)

## Context

Throughout the 1.x cycle, major capabilities shipped incrementally behind environment variables, CLI flags, URL query parameters, and compatibility aliases so existing installations were never disrupted:

- **Login and encryption at rest** stayed behind `--login` / `PAPRIKA_LOGIN=1` in the CLI and Docker (marked "Experimental"), while already enabled by default in the desktop app, alongside a parallel static-token auth model (`PAPRIKA_TOKEN`, `PAPRIKA_MCP_TOKEN`, `?token=`).
- **Team mode** exposed `--team`, `--team-name`, `--team-no-relay`, `--team-bind`, and `compose.team.yaml`, even though `paprika serve` already starts `paprika-sync` lazily whenever the binary is present.
- **Explore (P2P) and Federation (ActivityPub)** combined explicit in-app consent with environment-variable locks (`PAPRIKA_EXPLORE=off`, `PAPRIKA_FEDERATION=off`), boot-only network configuration (`--federation-listen`, `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL`, `PAPRIKA_EXPLORE_BOOTSTRAP`), and lab/test knobs (`PAPRIKA_FEDERATION_ALLOW_PRIVATE`, `PAPRIKA_EXPLORE_NO_RELAY`, `PAPRIKA_EXPLORE_BIND`).
- **Update check and Google Fonts** exposed server-level env overrides (`PAPRIKA_UPDATE_CHECK`, `PAPRIKA_WEB_FONTS`) instead of being managed strictly through Settings.
- **Canvas renderer and open transitions** carried four manual renderer options plus the legacy `?renderer=wasm` alias, desktop native-GPU env overrides, and `?transition=auto|view|simple` persisted in `localStorage`.
- **Legacy 1.x aliases** accumulated across the CLI and MCP (`PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `PAPRIKA_PORT`, top-level MCP `label` alias for `historyLabel`).

Maintaining two or more runtime modes per subsystem multiplies test combinations, complicates documentation, and makes a local-first tool feel like a server configured through dozens of environment variables.

## Decision

For **Paprika v2.0**, eliminate all product feature flags and legacy 1.x aliases, move every user-facing feature setting into the UI backed by SQLite, and retain environment variables only for infrastructure concerns (disk paths, headless unlock key file, stdio agent token, backups, and internal packaging hooks):

### 1. Remove legacy 1.x aliases and debug workarounds (PR 1)
- Drop `PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `PAPRIKA_PORT`, `?renderer=wasm`, and the deprecated top-level MCP `label` alias (rejecting `"label"` with a `"did you mean historyLabel?"` hint).
- Drop `?transition=auto|view|simple` and `localStorage["paprika.open-transition"]`; the Linux desktop shell reports `softwareRendering` internally inside `__PAPRIKA_DESKTOP_CHROME__`.
- Restrict desktop runtime overrides (`PAPRIKA_DESKTOP_PATH`, `PAPRIKA_UPDATER_ENDPOINT`) to `#[cfg(debug_assertions)]` (`PAPRIKA_DESKTOP_TIMINGS` remains available for `pnpm desktop:perf` release benchmarks).

### 2. Move Community (Explore & Federation), Team, Fonts, and Update Check 100% into the UI (PR 2)
- **Team mode:** always active automatically whenever `paprika-sync` is bundled or found (eager when `<db>.team/team.json` exists, on-demand from the UI otherwise). Member name comes from the owner profile. Remove `--team`, `--team-name`, `--team-no-relay`, `--team-bind`, `PAPRIKA_TEAM_NAME`, and `compose.team.yaml`.
- **Explore and Federation (zero env vars, hot-reload):**
  - Store `federation_public_url`, `federation_listen_addr` (default `127.0.0.1:4778`, or `0.0.0.0:4778` in Docker), and `explore_bootstrap` in SQLite's existing `meta` table (no schema migration required).
  - Hot-start / hot-stop the ActivityPub listener (`ap.Listener`) and hot-restart the Explore sidecar whenever Settings › Community changes, with no server restart.
  - Keep explicit consent in the UI (ADR 0020) and keep loopback-only enforcement outside Docker so TLS termination remains at a reverse proxy.
  - Remove `--federation-listen`, `PAPRIKA_FEDERATION*`, `PAPRIKA_EXPLORE*`, and the UI `locked` state. Test/lab overrides (`AllowPrivate`, `NoRelay`, `Bind`) move strictly into Go test structs/helpers.
- **Update check and Google Fonts (zero env vars):**
  - Remove `PAPRIKA_UPDATE_CHECK` and the UI env-locked banner; update checks remain opt-in via Settings (`meta.update_check`).
  - Remove `PAPRIKA_WEB_FONTS`; read `meta.web_fonts` (`on` by default, `off` for local-only fonts) dynamically and expose a toggle in **Settings › Fonts**.

### 3. Automatic canvas renderer as the default (PR 3)
- Default the canvas to automatic selection: Linux desktop native Vulkan (ADR 0026) → browser WebGPU → WASM `vello_cpu` → DOM, with transparent fallback on adapter/device failure.
- Simplify the ZoomBar renderer selector to **Automatic** (displaying the active backend) vs. **Compatibility mode (DOM)**; keep `?renderer=dom|cpu|gpu` only for automated capture/E2E/diagnostics.
- Remove `PAPRIKA_DESKTOP_GPU_ALLOW_SOFTWARE` and `PAPRIKA_DESKTOP_GPU_TIMINGS` from release runtime behavior, and evaluate deduplicating the Linux Vulkan renderer against `paprika-render` before release.

### 4. Login + encryption at rest as the single runtime mode (PR 4)
- Remove `--login`, `PAPRIKA_LOGIN`, `PAPRIKA_TOKEN`, `?token=`, `--insecure-no-auth`, and `--token-stdin` (the desktop window perimeter secret moves inside the hidden `--desktop-stdin` payload).
- Remove all "(experimental)" labels from login/encryption logs, CLI help, and UI.
- Headless servers and Docker unlock unattended via `--key-file` / `PAPRIKA_KEY_FILE` (only on an already-configured instance); agents authenticate exclusively with scoped `ppk_…` tokens (`Authorization: Bearer` over HTTP or `PAPRIKA_AGENT_TOKEN` via `paprika mcp` stdio proxy).
- **1.x → 2.0 database upgrade:** when opening an existing plain-text 1.x SQLite database without `<db>.keys`, `paprika serve` creates a mode-`0600` pre-encryption backup (`<db>.v1-pre-encrypt.bak`), starts in `needs-setup`, and encrypts the database live (`encryptLive`) once the owner finishes setup.
- **Test suites without backdoors:** `packages/e2e/test/harness.ts` caches one Argon2id-initialized encrypted template directory (`db` + `.keys` + `--key-file` + editor `ppk_…` token) per test run and clones it per server instance, exercising the real v2.0 production auth path.

### 5. Pre-release v2.0 hardening rounds (PRs 5–8)
After the structural cut (PRs 1–4), four focused quality rounds run before tagging `v2.0.0`:
1. **Declarative core & adapters (PR 5):** isolate pure domain/core logic from SQLite, cryptography, GPU/Vulkan/WebGPU, network/Iroh/ActivityPub, and OS keychain/Tauri behind narrow adapter interfaces.
2. **Code simplification (PR 6):** remove dead branches, unnecessary indirection, and clever/obfuscated code while preserving every invariant and architecture test.
3. **Web & Desktop performance (PR 7):** profile-guided speed, allocation, and memory pass across web (`displayList`, WASM linear memory, React commits, `slowTabVersionLag`, `spriteScrubFrameMs`) and desktop/server (cold start, process-tree RSS, Go `pprof` CPU/allocs under encrypted SQLite, Rust staging buffers).
4. **Comment cleanup (PR 8):** remove redundant, obvious, historical, or outdated comments, retaining only comments explaining the *how* of genuinely complex mechanics plus mandatory tool directives.

## Final v2.0 environment variable surface

| Category | Variables kept | Purpose |
| --- | --- | --- |
| Operations | `PAPRIKA_DB`, `PAPRIKA_KEY_FILE`, `PAPRIKA_AGENT_TOKEN` | Database path, unattended server unlock, stdio MCP agent token |
| Disk paths | `PAPRIKA_IMPORT_DIRS`, `PAPRIKA_SCREENSHOTS`, `PAPRIKA_FONT_DIRS` | Allowed import roots, screenshot output, local font folders |
| Backups | `PAPRIKA_BACKUP_TO`, `PAPRIKA_BACKUP_S3_*` (`AWS_*`) | Local/S3 backup target and credentials |
| Internal packaging | `PAPRIKA_INSTALL`, `PAPRIKA_BIND_INTERNAL`, `PAPRIKA_WEB_ROOT`, `PAPRIKA_RENDER`, `PAPRIKA_SYNC`, `PAPRIKA_HEALTH_PORT`, `GOMEMLIMIT` | Internal Dockerfile / Tauri sidecar contract |

## Consequences

- **Major breaking release (`2.0.0`):** removing `PAPRIKA_TOKEN`, `PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `--login`, `--team`, `--federation-listen`, `PAPRIKA_EXPLORE*`, `PAPRIKA_FEDERATION*`, `PAPRIKA_UPDATE_CHECK`, `PAPRIKA_WEB_FONTS`, and the MCP `label` alias requires a clear upgrade guide (`upgrading-v2.md`) and a `2.0.0` semver bump.
- **Simpler mental model:** every feature is on or configured directly in Settings, persisted in the encrypted SQLite database, and backed up automatically.
- **No env-based admin locks:** operators who want a completely isolated instance rely on network isolation (loopback default, container networking) and in-app settings rather than environment-variable kill-switches.
- **Encrypted SQLite becomes universal:** performance budgets in `packages/e2e/test/perf` must be re-verified under the encrypting VFS in PR 4 and tuned in PR 7 if needed.
