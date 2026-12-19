🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-18. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Now: 2.x polish, desktop signing & OTA, and MCP ergonomics

`v2.0.0` shipped on 2026-12-18 with zero product feature flags (ADR 0028), mandatory owner login and Adiantum SQLite encryption at rest, per-agent scoped tokens (`ppk_…`), UI-first Community (Explore & Federation) / Web Fonts / Update Check settings, Automatic canvas renderer (`Linux Vulkan → WebGPU → DOM`) with Compatibility mode (DOM), Settings › Team management, the official Go MCP SDK (ADR 0027), and 100% enforced performance budgets (see the [changelog](CHANGELOG.md) and [upgrading to v2.0](docs/en-US/upgrading-v2.md)). Work continues on 2.x-compatible tracks in the [backlog](docs/en-US/backlog.md):

- **Desktop signing & external updater keys:** provisioning `TAURI_SIGNING_PRIVATE_KEY` for signed updater manifests (PAP-A-161), plus platform code-signing/notarization certificates, Windows on ARM, Homebrew tap & winget (PAP-A-141).
- **MCP ergonomics & performance:** snapshot serialization cache per `(workspace, version)` (PAP-A-074), 5,000-node layer tree re-renders & open long task (PAP-A-085), `export_image` contact sheets & SVG `structuredContent` (PAP-A-046, PAP-A-048), child order in structure results (PAP-A-030), related pins & region snapshots (PAP-A-044), and `lintIgnore` hints (PAP-A-050).

## Next (2.x)

- **Richer styling, materials & pixel art follow-ups:** blend modes, multi-fill paint layers (PAP-A-102), image/pattern/noise fills (PAP-A-103), 3D perspective ADR (PAP-A-104), variable font axes & OpenType features, and post-MVP pixel art tools (selection/lasso, symmetry, dithering, `.ase` export, PAP-A-116).
- **Optional overview & infra polish:** overview top header (PAP-A-076), Docker/CI follow-ups (PAP-A-091), and optional GPU runner for CI `test:gpu` (PAP-A-106).

## Later

- **3.0 (breaking):** removing remaining hidden folded single-action MCP tool aliases and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-17-2026-12-18). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
