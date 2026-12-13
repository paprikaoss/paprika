🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-13. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x collaboration and verification (non-breaking)

`v1.2.0` shipped on 2026-12-13 with canvas page and layer search (PAP-A-213), MCP agent ergonomics (PAP-A-214..217), comment composer ergonomics and external references (PAP-A-218), real font metrics beyond Inter (PAP-A-133), workspace fonts and font embedding/outlines across code, SVG, and PDF exports (PAP-A-154..156), and adversarial visual verification (PAP-A-150..152) (see the [changelog](CHANGELOG.md)). Work continues on 1.x-compatible (non-breaking) slices in the [post-1.0 priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11):

- **Chat on the canvas:** a workspace channel shared by people and the agents connected through the MCP; no model or API key inside Paprika (PAP-A-157..159).
- **Visual verification rounds and canvas report:** track rounds and inspect pass/fail diffs directly in the workspace (PAP-A-153).

## Next (1.x)

- **Write cost:** what is left of the server write cost that fits within 1.x compatibility (PAP-A-060).
- **Team mode for the new features:** chat over team sync (PAP-A-160; libraries shipped in PAP-A-149).

## Later

- **Desktop app and updates:** the Tauri app (ADR 0017, accepted) with bundled sidecars, a signed updater and rollback ([section AH](docs/en-US/backlog.md#ah-desktop-app-with-tauri-2026-12-03), PAP-A-161).
- **Motion:** motion tokens and animations in the app interface, with reduced motion respected (PAP-A-162..164).
- **Everything else marked P3** in the [backlog](docs/en-US/backlog.md): overview leftovers, MCP ergonomics, performance, style, typography and pixel art follow-ups.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
