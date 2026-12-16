🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-16. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x polish, signing, and P3 slices (non-breaking)

`v1.5.0` shipped on 2026-12-16 with bundled desktop sidecars (`paprika-render` + `paprika-sync`, PAP-A-136), branded desktop screens, native OS menu, Stable/Beta update channels, versioned pre-update backups and automatic startup rollback recovery (PAP-A-137, PAP-A-138, PAP-A-161), and Playwright WebKit parity/E2E/perf suites + `apps/desktop/scripts/perf.mjs` (PAP-A-140) (see the [changelog](CHANGELOG.md)). Work continues on 1.x-compatible (non-breaking) slices in the [post-1.0 priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11):

- **Desktop signing & external updater keys:** provisioning `TAURI_SIGNING_PRIVATE_KEY` for signed updater manifests (PAP-A-161) and platform code-signing / notarization certificates + Homebrew tap / winget (PAP-A-141).

## Next (1.x)

- **P3 canvas, overview, MCP, and typography polish:** overview leftovers, MCP ergonomics, performance, style, typography and pixel art follow-ups ([backlog](docs/en-US/backlog.md)).

## Later

- **2.0 (breaking):** removing deprecated MCP aliases and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
