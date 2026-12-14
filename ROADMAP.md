🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-14. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 1.x canvas precision and interactive demos (non-breaking)

`v1.3.0` shipped on 2026-12-14 with motion tokens and canvas micro-interactions (PAP-A-162..164), workspace chat on the canvas and over team sync (PAP-A-157..160), visual verification rounds + canvas report overlay (PAP-A-153), and proportional server write cost with enforced budgets (PAP-A-060) (see the [changelog](CHANGELOG.md)). Work continues on 1.x-compatible (non-breaking) slices in the [post-1.0 priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11):

- **Canvas precision & authoring:** smart snap points and alignment/spacing guides (PAP-A-219), aspect-ratio lock during creation and inspector/canvas resize (PAP-A-220), and switchable device frames/bezels for desktop, notebook, and mobile demos (PAP-A-107).
- **Interactive flows & animation preview:** clickable frame flows and demo mode (PAP-A-221) plus screen/flow transition and keyframe animation preview on the canvas (PAP-A-222).

## Next (1.x)

- **Desktop app and updates:** the Tauri app (ADR 0017, accepted) with bundled sidecars, a signed updater and rollback ([section AH](docs/en-US/backlog.md#ah-desktop-app-with-tauri-2026-12-03), PAP-A-161).

## Later

- **Everything else marked P3** in the [backlog](docs/en-US/backlog.md): overview leftovers, MCP ergonomics, performance, style, typography and pixel art follow-ups.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-10-2026-12-11). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
