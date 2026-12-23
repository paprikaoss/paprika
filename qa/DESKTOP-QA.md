# Desktop App QA and CLI Security — Runbook

Phase 3 of `qa/TEST-PLAN.md` (G10, RF-12, G6). This runbook covers:
desktop app (Tauri) instrumentation, the renderer matrix, and access/CLI
security scenarios that are not yet fully automated.

Last verified: 2026-12-21 (repo at `qa/wave3-desktop-g10`, Paprika 2.2.0).

## 1. Desktop architecture (verified in code)

`apps/desktop/src-tauri` — Tauri **2.13.0**, strict CSP
(`default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src 'self' data:`),
`frontendDist: ../splash` (splash screen while the server starts).

Bundled sidecars (`externalBin`): `paprika` (Go server), `paprika-render`
(native render sidecar), and `paprika-sync` (live team sync).

`main.rs` launches the server like this (`src/main.rs:306-331`):

```
paprika serve --exit-on-stdin-close --token-stdin --login --desktop-stdin
  --db <data_dir>/paprika.db --port <4777 or 0> --host 127.0.0.1
```

- Port: `PREFERRED_PORT = 4777`; if already in use, falls back to `0` (ephemeral).
- Sidecar env vars: `PAPRIKA_INSTALL=desktop`, `PAPRIKA_RENDER` (native
  renderer binary), `PAPRIKA_SYNC`, `PAPRIKA_IMPORT_DIRS`.
- Server stdin/stdout/stderr are **piped** by the desktop process.
- Timing metrics (opt-in): `PAPRIKA_DESKTOP_TIMINGS=1` → prints to desktop
  stderr: `[paprika-desktop] timing shutdown_ms=… server_ready_ms=…
  window_navigate_ms=…`.
- `native_gpu::DesktopGpuState.shutdown()` is called on stop (`main.rs:456`).

## 2. Build and execution

| Target | Command |
| --- | --- |
| Desktop packages (deb/AppImage) | `pnpm desktop:package` (build + `prepare.mjs` + `tauri build --bundles deb,appimage --locked`) |
| Development build | `pnpm build && cd apps/desktop/src-tauri && pnpm dlx @tauri-apps/cli@2.13.0 dev` |
| Desktop perf | `pnpm desktop:perf` (`apps/desktop/scripts/perf.mjs`) |
| Updater manifest | `node apps/desktop/scripts/make-updater-manifest.mjs` (has its own test: `make-updater-manifest.test.mjs`) |

`prepare.mjs` detects the host triple (or `TAURI_TARGET_TRIPLE`), respects a
shared `CARGO_TARGET_DIR`, and stages the Go/Rust sidecars for the target.

### DevTools in debug builds (G10)

Default Tauri v2 behavior: **debug builds have the webview inspector
enabled** (Linux: WebKitGTK Inspector; macOS: Safari Develop menu;
Windows: WebView2 DevTools). Release builds do **not** — they would require the
`tauri/devtools` feature, which this repo does **not** enable in `src-tauri/Cargo.toml`.

> ⚠️ PENDING REAL-RUNTIME VERIFICATION: open the app via `tauri dev`
> on this host (GUI) and confirm on each OS how the inspector is opened
> (context menu, shortcut, or `WEBKIT_INSPECTOR_SERVER`). Record the result here.

### Capturing sidecar logs

1. Launch the desktop binary **from a terminal** — sidecar stdout/stderr
   stream to the parent process terminal (they are piped, not discarded).
2. Set `PAPRIKA_DESKTOP_TIMINGS=1` for lifecycle metrics.
3. Go server logs: `paprika serve` writes to stderr (e.g., the
   `canvas: http://…` line parsed by the E2E harness).

## 3. Renderer matrix (RF-12)

| Renderer | Where | How it is built/enabled |
| --- | --- | --- |
| WASM (`paprika_render`) | browser | `crates/render/build.mjs` → `wasm-bindgen --target web` → `apps/web/src/wasm/` (gitignored). `PAPRIKA_REQUIRE_WASM=1` fails the build if the toolchain is missing; otherwise the canvas falls back to the DOM renderer. |
| Native `paprika-render` sidecar | desktop | compiled with the `native-gpu` feature (`server` feature in the sidecar build); desktop sets `PAPRIKA_RENDER` to the binary. |
| Browser GPU | WIP | `apps/web/src/components/frontends/canvas/wasm/native-gpu.ts` (work in progress by another agent — monitor; not yet on `main`). |

Useful env vars: `PAPRIKA_SKIP_RENDER_SIDECAR=1` (skips the sidecar build),
`CARGO_TARGET_DIR` (shared cache across worktrees — note that `build.mjs`
expects the crate's **local** target: use a symlink rather than the env var).

## 3.5. Automated Rust test suite for the desktop shell (`apps/desktop/src-tauri`, G10 / R-147 / R-148)

The Tauri shell has a Rust unit test suite executed in CI by the **`Desktop shell (cargo fmt, clippy, test)`** job in `.github/workflows/ci.yml` (triggered automatically on PRs touching `apps/desktop/src-tauri/`, running `cargo fmt --check`, `cargo-audit`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo test --locked`).

### Automated coverage by module

- `src/main.rs`: strict loopback server URL validation (`127.0.0.1:<port>`), navigation guards (`is_allowed_navigation` — allows splash `tauri://`/`asset://`/`http://tauri.localhost`, server origin, `about:blank`, and `about:srcdoc` [R-147]; blocks external origins, subdomain/userinfo spoofs, wrong ports, `javascript:`, `file://`, `data:`, `blob:`), external browser URL filter (`is_external_browser_url`), origin confinement in `PAPRIKA_DESKTOP_PATH` (`start_url`), window parameters (`with_window`), sibling sidecar resolution (`paprika`, `paprika-render`, `paprika-sync`), graceful shutdown on `stdin` close (`stop_server`), occupied-port detection (`port_free`), `0700`/`0600` permissions and atomic writes (`ensure_private_dir`, `write_private`, `write_private_overwrite`), secret generation (`new_token`), updater concurrency guard (`UpdaterBusyGuard`), `LIBGL_ALWAYS_SOFTWARE` and `PAPRIKA_DESKTOP_TIMINGS` flags, JSON escaping (`serde_json_string`), init scripts (`__PAPRIKA_DESKTOP_CHROME__`, `__PAPRIKA_DESKTOP_NATIVE_GPU__`, `__PAPRIKA_DESKTOP_UPDATER__`), and security invariants in `tauri.conf.json`, `capabilities/default.json`, `permissions/desktop-commands.toml`, and `Cargo.toml`.
- `src/native_gpu.rs`: native Vulkan default on Linux (`enabled()`), idempotent lifecycle (`DesktopGpuState`, `shutdown`, `reset`, `timings`), camelCase JSON contract (`DesktopGpuInfo`, `DesktopGpuTimings`), graceful detection/fallback without a Vulkan GPU (`info`, R-147 / ADR 0026), and IPC binary packet validation (`decode_{scene,image,font,render_view}_packet`).
- `src/updater.rs`: monotonic SemVer comparison (including `v` prefix, build metadata, pre-releases, and invalid inputs), deterministic staged rollout bucketing (`install-id`), per-channel endpoint resolution/validation, per-bundle/pubkey capabilities, and `pending-update.json` state machine → automatic SQLite rollback with `-wal`/`-shm` cleanup and `0600` permissions (R-140).
- `src/keychain.rs`: OS keychain IPC protocol (`probe`, `remember`, `forget`, and error handling).

### Running locally

`tauri::generate_context!()` requires the `externalBin` paths and `apps/web/dist/client` to exist at compile time (CI creates temporary placeholders; **never commit `binaries/` or `target/`**). On Linux, the WebKitGTK/GTK/DBus development headers are required (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev libdbus-1-dev`):

```sh
# With WebKitGTK/GTK/DBus headers installed on the host:
triple=$(rustc --print host-tuple)
mkdir -p apps/desktop/src-tauri/binaries apps/web/dist/client
touch "apps/desktop/src-tauri/binaries/paprika-$triple" \
      "apps/desktop/src-tauri/binaries/paprika-render-$triple" \
      "apps/desktop/src-tauri/binaries/paprika-sync-$triple"
cd apps/desktop/src-tauri
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

On Linux hosts without the WebKitGTK/DBus `-dev` packages installed, the same suite can run in isolation inside a container (`rust:1.93-bookworm`) by mounting the repo `:ro`, installing the packages listed above, and copying `apps/desktop` and `crates/render` into a temporary directory inside the container.

## 4. Access security (manual procedure — G6)

Scenarios specified in `qa/features/access-security.feature` (automated against
the real `server/bin/paprika` binary as of Wave 1/2026-12-21; also covered by
component-level Go unit tests in
`server/cmd/paprika/{login,cli_auth,setuplink,mcpauth,access,encrypted}_test.go`,
`keystore/`, and `internal/totp/`).

Minimum manual verification procedure (login-enabled instance):

1. **Setup link**: `paprika setup-link --db <db>` with the server stopped →
   prints a single-use link (valid for 10 min; 30-min loopback reservation
   window in Docker). Open in a browser and finish password setup (Argon2id
   t=3, 64 MiB, p=4).
2. **Login**: 5× wrong password → `423 Locked` + backoff; 24h/7d session
   cookie; `127.0.0.1` bind + Host/Origin validation.
3. **TOTP**: 6 digits, 30 s window; verify acceptance inside the window and
   rejection outside it (plus replay rejection).
4. **Key file**: `paprika key-file --db <db> --out <file>` — prompts for
   password or recovery code (interactive); writes `0600` and **never overwrites**.
   With the file: `paprika serve --login --key-file …` starts unlocked (the
   browser still prompts for the password).
5. **Backup/restore**: automated by `qa/features/cli-security.feature`
   (`@cli @smoke`, 4 scenarios green as of 2026-12-19): age-encrypted
   `.paprika-backup` artifact, `0600` `<db>.backup-key`, restore into a fresh
   database, refusal to overwrite an existing database, failure with an invalid
   key. Run with `pnpm test:bdd`.
   Agent tokens (`ppk_…`, `viewer`/`commenter`/`editor` scopes): see
   `mcpauth_test.go` / `access_test.go`.

## 5. Desktop manual checklist (RF-12)

- [ ] Splash → login → canvas opens with zero console errors (`pageerror` clean).
- [ ] Closing the window stops all sidecars (`shutdown_ms` present with timings).
- [ ] Port 4777 occupied → app binds an ephemeral port without breaking the canvas.
- [ ] `PAPRIKA_IMPORT_DIRS` imports documents properly.
- [ ] Inspector available in debug builds (section 2 — verify per OS).
- [ ] Updater: `make-updater-manifest` generates a valid manifest — **end-to-end
  signed OTA has no automated E2E test yet (partial P0 gap)**; test manually
  against a signed test release.

## 6. Known gaps (Phase 3)

1. **End-to-end OTA updater with a signed build (partial P0)** — the Rust logic (`updater.rs`), manifest generator (`make-updater-manifest.test.mjs`), and CI contract are automatically tested, but end-to-end OTA download/install with a real minisign public key remains manual (`@todo` in `ota-updater.feature`).
2. **No automated E2E inside a live Tauri WebView window** — Rust shell security, navigation (`about:srcdoc`), CSP/capabilities, Vulkan/fallback renderer, keychain, updater, and sidecar lifecycle are now covered by `cargo test` in `apps/desktop/src-tauri/` (and the `Desktop shell` CI job); only native visual WebView interactions (macOS menu, debug DevTools, real Vulkan GPU) remain on the manual checklist above.
3. **Federation/Explore (G7)** — opt-in/experimental; CLI/HTTP scenarios automated in `qa/features/federation-explore.feature`; real multi-instance federation remains outside the desktop scope.
4. **`access-security.feature` automation (resolved)** — the 7 scenarios covering `setup-link`, login backoff, TOTP replay rejection, `key-file`, `ppk_…` `viewer`/`commenter` scopes, `/mcp` 401, and `paprika health` are now automated against the real `server/bin/paprika` binary.
