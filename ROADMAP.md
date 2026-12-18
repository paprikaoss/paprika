🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-18. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x polish, desktop signing & OTA, and Canvas UX (non-breaking)

`v1.7.0` shipped on 2026-12-17 with workspace page reordering (PAP-A-225), **Settings › Fonts** & OpenType glyph inspector (PAP-A-226), Design System fonts & workspace font picker (PAP-A-227), partial-page WebSocket delta fix (PAP-A-210), opt-in Linux Vulkan native GPU canvas rendering (ADR 0026), and desktop menu/preview polish (#647, #649, #653). Right after `v1.7.0`, the core **Overview & workspace organization** track also landed on `main` (Favorites, Recent `lastOpenedAt`, segmented filter & card menu order in #657; project drag-and-drop, multi-select, undo & create picker in #658; atomic Overview **Import…**, `?workspaceId=` on `/api/screenshot` & `/api/svg`, and **Damaged** workspace cards + raw JSON recovery in #660; see the [changelog](CHANGELOG.md)). All P0/P1/P2 backlog items are closed; work continues on 1.x-compatible P3 tracks in the [post-1.7 priority order](docs/en-US/backlog.md#priority-order-post-17-2026-12-18):

- **Desktop signing & signed OTA updates:** `tauri-plugin-updater` signed OTA flow with honest manual fallback and `TAURI_SIGNING_PRIVATE_KEY` manifest publishing (PAP-A-161, PR #661), plus platform code-signing/notarization certificates, Windows on ARM, Homebrew tap & winget (PAP-A-141).
- **Canvas & inspector UX (design-first):** boolean operations UI (`combine_paths`, PAP-A-094), `flex-grow` in `htmlImport` + `layoutGrow` inspector control (PAP-A-053, PAP-A-054), focus mode (hide UI), modifier-drag duplication, configurable nudge step, selection colors panel, and build-replay Code button (PAP-A-090).

## Next (1.x)

- **MCP ergonomics & performance:** snapshot serialization cache per `(workspace, version)` (PAP-A-074), 5,000-node layer tree re-renders & open long task (PAP-A-085), `export_image` contact sheets & SVG `structuredContent` (PAP-A-046, PAP-A-048), child order in structure results (PAP-A-030), related pins & region snapshots (PAP-A-044), and `lintIgnore` hints (PAP-A-050).
- **Richer styling, materials & pixel art follow-ups:** blend modes, multi-fill paint layers (PAP-A-102), image/pattern/noise fills (PAP-A-103), 3D perspective ADR (PAP-A-104), variable font axes & OpenType features, and post-MVP pixel art tools (selection/lasso, symmetry, dithering, `.ase` export, PAP-A-116).
- **Optional overview & infra polish:** overview top header (PAP-A-076), non-login profile identity (PAP-A-081), Docker/CI follow-ups (PAP-A-091), and optional GPU runner for CI `test:gpu` (PAP-A-106).

## Later

- **2.0 (breaking):** removing deprecated MCP aliases (`label`, legacy folded single-action tool names) and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-17-2026-12-18). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
