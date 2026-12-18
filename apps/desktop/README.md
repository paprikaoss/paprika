🇺🇸 English | [🇧🇷 Português](README.pt-BR.md)

# Paprika desktop (preview)

A Tauri 2 shell that starts the `paprika` Go server as a sidecar and opens the web app in a window. It grew out of the prototype from the [desktop spike](../../docs/en-US/research/desktop-tauri.md); the decision is [ADR 0017](../../docs/en-US/adr/0017-desktop-app-tauri.md) (Accepted). It is not part of the pnpm workspace or `pnpm build`; CI builds it only at a release.

## Build (Linux)

Local packaging is how the app is tested between releases: `pnpm desktop:package` from the repository root runs the steps below. PRs touching `apps/desktop/src-tauri/` run the fast `Desktop shell` check (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) in `ci.yml`, while full multi-OS bundles are built once per release tag (`.github/workflows/release-desktop.yml`).

Needs Go, Rust and the WebKitGTK headers (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev`).

```sh
pnpm build
node apps/desktop/scripts/prepare.mjs
cd apps/desktop/src-tauri
pnpm dlx @tauri-apps/cli@2.13.0 build --bundles deb,appimage
```

On macOS and Windows the same steps work with `--bundles app,dmg` or `--bundles nsis` (and `--target <triple>` plus `TAURI_TARGET_TRIPLE` for another architecture); the release passes `mainBinaryName: "paprika-desktop"` so the app's binary never collides with the `paprika` sidecar on a case-insensitive disk. Those builds are not signed yet (PAP-A-141).

`GO`, `RUSTC` and `CARGO` override the tools `prepare.mjs` runs. `prepare.mjs` builds all three sidecars (`paprika`, `paprika-render`, `paprika-sync`) into `src-tauri/binaries/`. The bundles land in `src-tauri/target/release/bundle/`. `pnpm dlx @tauri-apps/cli@2.13.0 dev` runs it without bundling.

## Runtime

- Data: `paprika.db` in the app data folder (`~/.local/share/org.paprikaspice.desktop/` on Linux).
- Port 4777 when free, else a free port; the MCP URL is written to `mcp-url.txt` in the same folder.
- `PAPRIKA_DESKTOP_PATH=/w/<id>` opens a workspace directly (debug builds only).

- The server runs with `--exit-on-stdin-close`: it shuts down cleanly when the shell exits or dies.
- Login (ADR 0021, D3): the server runs with `--login`. The first launch opens the first setup in the window; later launches open the unlock screen. An older plain database goes through the encryption step at the end of the setup (PAP-A-187).
- Access token (PAP-A-178): the shell keeps a random token in `access-token` (mode 0600) in the app data folder and hands it to the server on the first line of stdin (`--token-stdin`). Agents can send `Authorization: Bearer <contents of access-token>` once the owner has unlocked; per-agent tokens from Settings › Agents are the better choice.
- The window (PAP-A-189): the second line of stdin (`--desktop-stdin`) carries a secret that is new on every launch, the keychain the OS offers and the remembered key, if any. The window opens with `?desktop=<secret>`, which the server swaps for a cookie, so only the app window can claim the first setup and use **Remember on this computer**. Other browsers on the same computer still need the password.
- Remember on this computer (PAP-A-189): off by default. When it is on, the vault key lives in the OS keychain (Keychain on macOS, Credential Manager on Windows, Secret Service on Linux) under `org.paprikaspice.desktop` / `vault-key`. The server asks the shell to store or delete it on its stdout (`paprika-desktop/1 {…}` lines) and the shell answers on stdin; the key never goes to disk, the logs or the web page. A remembered key that no longer opens the keystore is deleted and the window asks for the password. On Linux without a Secret Service the option is shown disabled.
- On Linux without a DRM render node (or with `LIBGL_ALWAYS_SOFTWARE=1`) the shell signals `softwareRendering: true` through `__PAPRIKA_DESKTOP_CHROME__`, keeping the open transition without View Transitions (F1 in the spike).

- Bundled sidecars (PAP-A-136): `paprika-render` (screenshots and raster/PDF exports, over Unix socket on Linux/macOS and authenticated loopback TCP on Windows) and `paprika-sync` (team mode and Explore P2P sync) ship alongside `paprika` and are wired automatically unless overridden via `PAPRIKA_RENDER` or `PAPRIKA_SYNC`.
- Desktop screens, branded window chrome, and signed auto-update with rollback (PAP-A-137, PAP-A-138, PAP-A-161): branded light/dark splash screen with error recovery (`apps/desktop/splash/`), unified 36 px branded titlebar across Linux/Windows (frameless with Paprika's yellow/green/red window controls and edge resize grips) and macOS (`TitleBarStyle::Overlay` with native traffic lights + system menu bar) exposing *File*, *Edit*, *View*, and *Help* menus, alternate-port notice in **Connect agent** when `:4777` is occupied, `install = "desktop"` with Stable/Beta update channels, automatic pre-update versioned backups listed in **Settings › Backups**, `tauri-plugin-updater` download/verification/install/restart bridge (`apps/desktop/src-tauri/src/updater.rs`, `apps/web/src/data/desktop-updater.ts`) with staged-rollout bucketing (`install-id`), and startup rollback recovery via `pending-update.json`.

### Signed OTA updates

When a release build has an updater public key configured (via `plugins.updater.pubkey` in `tauri.conf.json`, the `PAPRIKA_UPDATER_PUBKEY` repository variable in `release-desktop.yml`, or the `PAPRIKA_UPDATER_PUBKEY` runtime override), the desktop dialog creates a versioned SQLite backup, downloads and verifies the signed package (`AppImage`, `.deb` via `pkexec dpkg -i`, macOS `.app.tar.gz`, or Windows NSIS), writes `pending-update.json`, shuts down the sidecar cleanly, and restarts into the new version. Builds without an updater public key stay in honest manual mode (backup + GitHub Releases download link).

To enable signed releases in CI, generate a minisign keypair (`pnpm dlx @tauri-apps/cli@2.13.0 signer generate -w ~/.tauri/paprika.key`), store the private key in the `TAURI_SIGNING_PRIVATE_KEY` GitHub secret (plus `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if encrypted), and put the public key in `PAPRIKA_UPDATER_PUBKEY` (repository variable) or `apps/desktop/src-tauri/tauri.conf.json`. `release-desktop.yml` then signs every updater artifact and attaches `latest.json` (`apps/desktop/scripts/make-updater-manifest.mjs`) to the GitHub Release; optional staged-rollout manifests can also be hosted on the site at `paprikaspice.org/desktop/{stable,beta}/latest.json`.

## WebKit suites and performance (PAP-A-140)

- `pnpm test:parity:webkit` — runs DOM × WASM CPU parity (`wasm.e2e.test.ts`) in Playwright WebKit (`packages/e2e/vitest.webkit.config.ts`).
- `pnpm test:e2e:webkit` — runs the Playwright E2E suite in WebKit.
- `pnpm test:perf:webkit` — runs the worst-case canvas performance scenarios in WebKit (report-only budgets until a WebKit baseline is enforced).
- `pnpm desktop:perf` — runs `apps/desktop/scripts/perf.mjs` to measure cold startup (`PAPRIKA_DESKTOP_TIMINGS=1`), idle process-tree RSS, graceful shutdown (idle and in-flight, asserting WAL checkpoint), and release bundle sizes. Pass `-- --mode=sidecar` to benchmark the Go sidecar lifecycle directly when the Tauri binary is not built locally.
