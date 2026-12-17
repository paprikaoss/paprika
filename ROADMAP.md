🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-17. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x polish, desktop signing, and P3 tracks (non-breaking)

`v1.6.0` shipped on 2026-12-17 with unified branded desktop window chrome across Linux, Windows, and macOS (#632), Inter drawn through Go HarfBuzz shaping in `paprika-render` (PAP-A-134), per-cel SQLite storage for sprite strokes with `spriteStrokeMs <= 50 ms` enforced (PAP-A-124), CLI password + 2FA with unlock-cycle session reuse (PAP-A-224), WebKit zoom fixes (#633), and faster clean-room desktop release builds (#629) — building on `v1.1`–`v1.5` (page/layer search, adversarial visual verification, fonts in exports, canvas + team chat, motion tokens, smart snap, aspect-ratio lock, interactive flows/Present mode, frame animations, custom device bezels, and the Tauri desktop shell; see the [changelog](CHANGELOG.md)). Work continues on 1.x-compatible (non-breaking) tracks in the [post-1.6 priority order](docs/en-US/backlog.md#priority-order-post-16-2026-12-17):

- **Desktop signing & external updater keys:** provisioning `TAURI_SIGNING_PRIVATE_KEY` for signed updater manifests (PAP-A-161) and platform code-signing / notarization certificates + Homebrew tap / winget (PAP-A-141).
- **Overview & workspace organization (design-first):** overview header with release/MCP/team info (PAP-A-076), Recent & Favorites (`lastOpenedAt`, favorites flag & filter, PAP-A-077..079), drag-and-drop & multi-select project moves (PAP-A-098), and overview leftovers (PAP-A-080..084).

## Next (1.x)

- **Canvas & inspector UX (design-first):** boolean operations UI (`combine_paths`, PAP-A-094), `layoutGrow` inspector control + `htmlImport` `flex-grow` (PAP-A-053, PAP-A-054), focus mode (hide UI), and modifier-drag duplication.
- **MCP ergonomics & server perf:** snapshot serialization cache per `(workspace, version)` (PAP-A-074), `export_image` contact sheets & SVG `structuredContent` (PAP-A-046, PAP-A-048), child order in structure results (PAP-A-030), related pins & region snapshots (PAP-A-044), and `lintIgnore` hints (PAP-A-050).
- **Richer styling, materials & pixel art follow-ups:** blend modes, multi-fill paint layers (PAP-A-102), image/pattern/noise fills (PAP-A-103), 3D perspective ADR (PAP-A-104), and post-MVP pixel art tools (selection/lasso, symmetry, dithering, `.ase` export, PAP-A-116).

## Later

- **2.0 (breaking):** removing deprecated MCP aliases (`label`, legacy folded single-action tool names) and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-16-2026-12-17). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
