🇺🇸 English | [🇧🇷 Português](docs/pt-BR/ROADMAP.md)

# Roadmap

Where Paprika is going, in three horizons. This page is the short version: every line points to the [backlog](docs/en-US/backlog.md), which holds the scope, the slices and the status. Releases are cut by hand, only with the maintainer's ok, so there are no dates here. Last revised on 2026-12-27. The same items are on the [Paprika roadmap project](https://github.com/users/leonardo-moraes360/projects/1), with a Roadmap view.

## Shipped in 2.x

- **`v2.0.0` (2026-12-18):** zero product feature flags (ADR 0028), mandatory owner login and Adiantum SQLite encryption at rest, per-agent scoped tokens (`ppk_…`), UI-first Community / Web Fonts / Update Check settings, Automatic canvas renderer (`Linux Vulkan → WebGPU → DOM`) with Compatibility mode (DOM), Settings › Team management, the official Go MCP SDK (ADR 0027), canvas & inspector UX polish (PAP-A-053, PAP-A-054, PAP-A-090, PAP-A-094), and 100% enforced performance budgets ([upgrading to v2.0](docs/en-US/upgrading-v2.md)).
- **`v2.1.0` (2026-12-20):** Overview profile dropdown & Sign out with encrypted DB lock (PAP-A-228), per-version server snapshot cache (PAP-A-074), 5,000-node layer tree performance (PAP-A-085), MCP ergonomics (PAP-A-028, PAP-A-030, PAP-A-038, PAP-A-043..046, PAP-A-048, PAP-A-050), related pins with region snapshots (PAP-A-044), and QUIC/WebTransport evaluation (PAP-A-075).
- **`v2.2.0` (2026-12-21):** blend modes & multi-fill paint layers (PAP-A-102), image/pattern/noise fills (PAP-A-103), variable font axes, OpenType features, italic & `auto` line height, 3D transforms & perspective (PAP-A-104, ADR 0029), sprites in groups and components, and the complete post-MVP pixel art suite — tools, `.aseprite` round-trip, groups/slices/tilesets, WASM nearest-neighbor painting & 16×16 per-tile CRDT merge (PAP-A-116).
- **`v2.3.0` (2026-12-23):** Overview top header (PAP-A-076), built-in `paprika health` & Docker/CI polish (PAP-A-091) plus opt-in hardware GPU CI workflow (PAP-A-106), computed tokens (`calc()` / `color-mix()`) & cross-workspace token copy, container/breakpoint tokens & responsive frames with `@container` exports, vector point/half-pixel snapping & deterministic hand-drawn style, mirror (`mirror_nodes`), shape builder (`shape_builder`) & vector networks (`PathNode.network`), small conveniences (`sql_query`, `get_nodes {resolve}`, `create_nodes {pageId}`, scaled `$token` sizes, live & exported covers, `openBatch`), and MCP `2026-07-28` hardening (unified 73-tool surface, batch engine, cursor pagination, Skills, Events, Tasks).
- **`v2.4.0` / `v2.4.1` (2026-12-24 / 2026-12-30):** procedural shader fills (`mesh`, `halftone`, `warp`) & image/surface filters (`texture`, `glass`, `distortion`), component library favorites & project scoping, pure-Go video export of animated frames (`MP4 (AV1)`, `WebM (AV1)`, `GIF`, `Animated WebP`), native embeds (`video`, `lottie`, `rive`), expanded English BDD suites, and desktop keychain security fix (`RUSTSEC-2026-0724`).
- **`v2.5.0` (2026-12-31):** complete developer & workspace workflow track — tabs for open files (`FileTabs`), headless CI visual diff (`paprika diff`), live data in designs (JSON/CSV/TSV & Google Sheets + SSRF-hardened proxy), real code components from the repo (`EmbedNode kind: "code"`, sandboxed preview & JSX export), and draggable Script / plugin pane (zero-`eval` sandboxed JS engine, 5 presets, and local plugins). See the [changelog](CHANGELOG.md).

## Now: desktop signing & OTA, and hardware GPU runner (2.x)

100% of the P0/P1/P2 backlog, P3 Tracks 2–4, Overview polish (`PAP-A-076..084`, `PAP-A-098`, `PAP-A-226..228`), Docker/CI polish (`PAP-A-091`), and the layout, vector, shader, video export, and embed capability tracks have shipped. Remaining active 2.x tracks in the [backlog](docs/en-US/backlog.md) are maintainer-gated infrastructure/credentials items:

- **Desktop signing, signed OTA & distribution (maintainer credentials):** provisioning `TAURI_SIGNING_PRIVATE_KEY` + `PAPRIKA_UPDATER_PUBKEY` for signed OTA manifests (remainder of PAP-A-161); macOS notarization, Windows code signing, Windows on ARM, Homebrew tap & winget (remainder of PAP-A-141); Linux WebKit GPU check (PAP-A-139).
- **Hardware GPU CI runner (maintainer infrastructure):** optional self-hosted/cloud GPU runner registration via `PAPRIKA_GPU_RUNNER` for the wired `gpu-hardware` CI job (remainder of PAP-A-106).

## Next (2.x — P3 capability pool)

Remaining exploratory workflow, developer, and ecosystem capabilities from the [backlog](docs/en-US/backlog.md) capability tables, pulled in as prioritized:

- **Ecosystem, capture & generative helpers:** icon packs / UI kit starters, browser extension to capture web elements into nodes, generative SVG/image/remix helpers, and CJK word-keep / combining marks / multi-codepoint emoji checks beyond browser defaults.

## Later

- **3.0 (breaking):** removing the 47 remaining hidden legacy/folded MCP tool aliases and evaluating unmaterialized lazy component copies when warranted.

## How this page changes

The order comes from the [backlog's priority order](docs/en-US/backlog.md#priority-order-post-24-2026-12-27). When the backlog is reprioritized, this page changes in the same pull request, and the project's items are updated to match. Ideas and bugs go through [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
