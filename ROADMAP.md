🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-15. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x desktop app and signed updates (non-breaking)

`v1.4.0` shipped on 2026-12-15 with smart snap points and alignment/spacing guides (PAP-A-219), aspect-ratio lock (PAP-A-220), frame presets and switchable built-in + user-supplied custom device bezels (PAP-A-107, PAP-A-223), clickable interactive flows and Present / Demo mode (PAP-A-221), and screen/flow animation authoring with live canvas timeline scrubbing and smart-animate transitions (PAP-A-222) (see the [changelog](CHANGELOG.md)). Work continues on 1.x-compatible (non-breaking) slices in the [post-1.0 priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11):

- **Desktop app and updates:** the Tauri app (ADR 0017, accepted) with bundled sidecars, a signed updater and rollback ([section AH](docs/en-US/backlog.md#ah-desktop-app-with-tauri-2026-12-03), PAP-A-161).

## Next (1.x)

- **P3 canvas, overview, MCP, and typography polish:** overview leftovers, MCP ergonomics, performance, style, typography and pixel art follow-ups ([backlog](docs/en-US/backlog.md)).

## Later

- **2.0 (breaking):** removing deprecated MCP aliases and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
