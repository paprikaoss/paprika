[🇺🇸 English](upgrading-v2.md) | [🇧🇷 Português](../pt-BR/atualizando-v2.md)

# Upgrading from Paprika 1.x to 2.0

Paprika 2.0 removes product feature flags and unifies every installation (desktop app, CLI, and Docker) onto a single runtime model: **owner login + encryption at rest always on**, **UI-first settings** for Community, Web Fonts, and Update Checks, and an **Automatic** canvas renderer. See [ADR 0028](adr/0028-v2-zero-feature-flags.md) for the full design rationale.

## What changed

### 1. Login and encryption at rest are now the only mode

- `paprika serve` always runs with owner authentication and SQLite Adiantum encryption at rest.
- **Removed flags & env vars:** `--login`, `PAPRIKA_LOGIN`, `--insecure-no-auth`, `--token-stdin`, `PAPRIKA_TOKEN`, and `?token=`.
- **Upgrading an existing 1.x plain-text database:**
  1. Start Paprika 2.0 pointing at your existing `paprika.db` (e.g., `paprika serve --db paprika.db`).
  2. Open the canvas in your browser (in Docker, run `docker compose exec paprika /app/paprika setup-link` and open the printed link).
  3. Complete the owner setup wizard: Paprika creates `<db>.keys`, encrypts `paprika.db` in place, verifies integrity and document count, and keeps a `0600` pre-encryption backup (`paprika.db.plain-<timestamp>.bak`) until you delete it in **Settings › Security**.
- **Headless / unattended restarts:** run `paprika key-file --out /path/to/paprika.key --db paprika.db` once and start with `paprika serve --key-file /path/to/paprika.key` (or `PAPRIKA_KEY_FILE`).

### 2. Per-agent tokens replace `PAPRIKA_TOKEN`

- Create scoped per-agent tokens (`ppk_…`, scope `viewer`, `commenter`, or `editor`) in **Settings › Agents**.
- HTTP MCP clients send `Authorization: Bearer <ppk_…>` to `/mcp`.
- `paprika mcp` (stdio proxy) always forwards to a running server (`--url` or `http://127.0.0.1:<port>/mcp`) using `PAPRIKA_AGENT_TOKEN`. Removed `--no-ui`, `--insecure-no-auth`, `--db`, `--doc`, `--host`, and `--web` from `paprika mcp`.
- `paprika verify --publish` and `paprika verify publish` read `PAPRIKA_AGENT_TOKEN` by default (instead of `PAPRIKA_TOKEN`).

### 3. Community, Web Fonts, and Update Check are 100% UI-controlled

- **Removed flags & env vars:** `--federation-listen`, `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL`, `PAPRIKA_FEDERATION`, `PAPRIKA_FEDERATION_ALLOW_PRIVATE`, `PAPRIKA_EXPLORE`, `PAPRIKA_EXPLORE_BOOTSTRAP`, `PAPRIKA_WEB_FONTS`, `PAPRIKA_UPDATE_CHECK`.
- Configure Federation and Explore in **Settings › Community** (hot-reloaded live without restart), Web Fonts in **Settings › Fonts**, and Update Check in **Help › About Paprika**.

### 4. Automatic canvas renderer & legacy cleanup

- The canvas renderer menu now offers **Automatic** (default: Linux desktop Vulkan → browser hardware WebGPU → DOM) and **Compatibility mode (DOM)**.
- Removed `PAPRIKA_DESKTOP_GPU_ALLOW_SOFTWARE`, `PAPRIKA_DESKTOP_GPU_TIMINGS`, `?transition=`, `?renderer=wasm`, and legacy 1.x CLI aliases (`import-file`, `--dir`, etc.).
