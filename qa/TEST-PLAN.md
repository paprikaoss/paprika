# Test Plan — Paprika

| Field | Value |
|---|---|
| Product | Paprika — local-first design tool (web canvas + Go/MCP server + Tauri desktop app) |
| Product version | 2.4.1 (includes v2.4.0/v2.4.1 PRs #752–#756, #758, #768, #770, #772, #773) |
| Plan version | 1.6 — 2026-12-30 |
| Author | QA (Hermes `qa` profile), from code + documentation audit |
| Target tools | Playwright, Cucumber (BDD layer), debug-instrumented desktop app |
| Scope | Software behavior (business rules) **and** graphical interface |

Sources used to write this plan (all inspected in `paprikaoss/paprika`, branch `main`):

- Behavioral documentation: `docs/en-US/canvas.md`, `docs/en-US/mcp.md`, `docs/en-US/team-sync.md`, `docs/en-US/docker.md`, `docs/en-US/visual-verification.md`, `docs/en-US/performance.md`, `docs/en-US/agent-feedback.md`, `docs/en-US/backlog.md`, `ROADMAP.md`, `ACCESSIBILITY.md`, `SECURITY.md`, `AGENTS.md`.
- Existing code and tests: `server/` (Go), `apps/web/`, `apps/desktop/`, `crates/`, `packages/core/`, `packages/e2e/`.

---

## 1. Objective

Verify that Paprika behaves according to its documented business rules, both in
**software behavior** (atomic operations, undo/redo, MCP, sync, security, export)
and in the **graphical interface** (canvas, panels, shortcuts, accessibility,
rendering). This plan defines the test suites, per-domain scenarios, per-layer
tooling, known gaps, and implementation roadmap.

Guiding principle (from the repository itself): Paprika is a **single-owner
local tool** with a Go server as the sole source of truth (`applyOps` as the
only mutation path), a React canvas that reflects state over WebSocket, and an
MCP server exposed to agents. Every test must respect that boundary: **agents
act over MCP; verification inspects the canvas/API**.

## 2. Application under test — architecture summary

| Component | Role | Location |
|---|---|---|
| Go server (`paprika serve`) | Sole source of truth: MCP (stdio + HTTP `/mcp`), HTTP API, WebSocket `/ws`, screenshots via `paprika-render` sidecar, CLI | `server/` (binary `server/bin/paprika`) |
| Web canvas | React + TanStack Start (SPA), WASM renderer (vello) + DOM, i18next pt-BR/en | `apps/web/` (static output in `dist/client`) |
| Desktop app | Tauri 2 shell running Go as a sidecar; OTA updater; native menu | `apps/desktop/` |
| `paprika-sync` | Team sync sidecar (Iroh QUIC, Loro CRDT, keys) | `crates/sync/` |
| Shared core | Zod model, `applyOps`, `History`, `nodeStyle`, lint, export | `packages/core/` |
| MCP | 73 unified tools served verbatim from `server/contract/mcp.json` (PR #745; absorbed legacy tools kept as hidden aliases) | `server/internal/server/mcp.go` |

Repository invariants that tests must uphold (`AGENTS.md`):

1. Every mutation goes through `applyOps` — never mutate `doc.nodes` outside `packages/core/src/ops.ts`.
2. Canvas, screenshot, and export must render identically (visual styling lives only in `nodeStyle`; pixel-by-pixel WASM/DOM parity in `wasm.e2e.test.ts`).
3. Any new MCP tool requires: contract + Go handler + Go test + scenario in `api.test.ts` + EN/pt-BR doc tables.
4. Any feature adding a hot path requires a scenario and budget in the `perf` suite.
5. Never mark a failing test as `test.fails`/`it.fails` to keep a suite green.

## 3. Strategy: test layers

### 3.1 Existing layers (baseline — already in repo)

| Layer | Tool | Current volume | Command |
|---|---|---|---|
| Go unit | `go test` | **264 `_test.go` files** (server: internal/server 136, internal/core 40 + goldens, team 13, export 8, vision 15, backup 4, fonts 4, cmd 20…) | `pnpm go:test` / `go test ./...` |
| TS unit | Vitest | **276 files** (64 in `packages/core/test` + 212 in `apps/web/src`) | `pnpm test` |
| API/integration | Vitest + MCP client | `packages/e2e/test/api.test.ts` (6,088 lines): MCP over HTTP and stdio, HTTP API, WebSocket, two protocol eras | `pnpm test:api` |
| Browser E2E | **Playwright 1.66** (Chromium + WebKit) | **58 suites** in `packages/e2e/test/e2e/*.e2e.test.ts` | `pnpm test:e2e`, `test:e2e:webkit` |
| Render parity | Vitest + Playwright | `wasm.e2e.test.ts` (pixel-by-pixel WASM vs DOM, including overlap); `gpu-parity.test.ts` (WebGPU vs vello_cpu vs DOM, SwiftShader) | `test:parity:webkit`, `test:gpu` |
| Performance | `perf` suite | `packages/e2e/test/perf/` — synthetic worst case with enforced budgets and JSON report | `pnpm test:perf` |
| Team/sync | Vitest + Playwright | `test/team/team.e2e.test.ts` (two team-mode servers, two browsers) | `pnpm test:team` (`PAPRIKA_TEAM=1` gate) |
| Visual verification | CLI + goldens | `paprika verify refs/loop` (SHA-256 manifests, ≤3 rounds); goldens in `server/internal/core/testdata/golden.json` | `pnpm go:golden` |
| Docker | Smoke script | `docker-smoke.sh` in CI (canvas/WASM, foreign Host rejected, MCP with render, DB survives restart, team mode) | CI "Docker image" job |

### 3.2 New layers introduced by QA

| Layer | Tool | Why |
|---|---|---|
| **Behavioral BDD** | **Cucumber-js + Playwright** (`packages/bdd`, features in `qa/features/`) | Business rules live as prose in `docs/`; Cucumber turns them into **executable, product-readable specs**, reusing the existing E2E harness as World/fixtures. See §5. |
| **Instrumented desktop** | Tauri debug + DevTools, sidecar logs, `pnpm desktop:perf`, `?perf=1`, `PAPRIKA_E2E_SHOTS` | The desktop app previously had zero automated tests (CI only built it on release). Instrumentation enables GUI debugging, OTA updater testing, and renderer matrix verification. See §6. |
| **Full automated a11y** | axe-core layered on top of Playwright sessions | Previously only targeted checks existed in `a11y.e2e.test.ts` (limitation 5 in `ACCESSIBILITY.md`). |

### 3.3 Responsibility split across layers

- **Go tests**: server rules, operations, zod/Go validation, MCP contract, cryptography, CLI.
- **Web Vitest**: reducers, adapters, panel models, i18n, editor logic.
- **`api.test.ts`**: end-to-end HTTP/WS/MCP protocol contract against the Go binary (no browser).
- **Playwright E2E**: anything requiring a live canvas — gestures, keyboard, rendering, WebGL/WASM.
- **Cucumber (BDD)**: business scenarios written in product language ("Given an open canvas… When the agent creates… Then the human sees…"). **Does not replace** `api.test.ts` or `perf`; it is the behavioral specification layer that drives rule→test traceability and serves as a living contract for product/engineering.

## 4. Tooling

### 4.1 Playwright

Playwright (1.66, Chromium + WebKit installed) is the E2E backbone. **Mandatory** conventions to preserve (verified in code):

- **Harness**: `startServer({seed, webRoot, env, args})` starts the Go binary on a random port (`--port 0`, URL parsed from stderr via `canvas: (http://…)`), importing a fixture with `paprika import`; `doc()`/`version()` read external state via `GET /api/document`; `stdioCommand()` exposes MCP stdio; `log()` returns stderr for diagnostics. Requires `pnpm go:build` (fails loudly if missing).
- **Selectors**: ARIA-first using **pt-BR accessible names** (default app locale is pt-BR; `pinLocale` pins the locale); `data-testid` only for canvas overlays; nodes/layers via `[data-paprika-id]` / `[data-layer-id]`.
- **Async assertions**: `expect.poll` (expect timeout = 8s; testTimeout 30s).
- **Guards**: browser suites skip silently if `apps/web/dist/client` does not exist → run `pnpm build` first.
- **Env vars**: `PAPRIKA_E2E_SHOTS`, `PAPRIKA_HISTORY_SHOTS` (optional debug screenshots, never baselines), `PAPRIKA_E2E_CPU_THROTTLE`, `PAPRIKA_GPU`, `PAPRIKA_TEAM`, `PAPRIKA_BROWSER=webkit` (selects the WebKit engine in `packages/e2e/test/browser.ts`; `PAPRIKA_WEBKIT` is an executable-path override, not an engine toggle), `PAPRIKA_PERF_BROWSER_ONLY`, `PAPRIKA_CHROMIUM`.

### 4.2 Cucumber

- **Package**: `packages/bdd` (`@paprika/bdd`) with `@cucumber/cucumber` + Playwright, importing helpers from `packages/e2e`.
- **Layout**:
  ```
  qa/features/*.feature          # specs in English Gherkin
  packages/bdd/src/world.ts      # World = { session: CanvasSession, clients, agent, doc() }
  packages/bdd/src/steps/        # step definitions grouped by domain (editor, mcp, overview, …)
  packages/bdd/src/hooks.ts      # Before: openSeededCanvas; After: closeSeededCanvas (no leaked processes/pageerrors)
  packages/bdd/cucumber.mjs      # config: paths, require, format
  ```
- **Design rules**:
  1. **Agent action** steps use MCP (`callTool`); **verification** steps inspect the DOM + `doc()`/`version()` — matching the E2E separation.
  2. Steps reuse `startServer`/`openSeededCanvas`/`closeSeededCanvas`; avoid adding new fixtures unnecessarily.
  3. Screenshots only via debug env vars, never as baselines.
  4. One scenario = one testable business rule (the 173 rules extracted from the docs form the inventory — §7).
  5. Integrated into CI (`suites` matrix job `bdd`, blocking alongside `e2e` and `api`).

### 4.3 Debug-instrumented desktop app

Current state: `apps/desktop` is a Tauri 2 shell running the Go server as a sidecar; `tauri.conf.json` and `Cargo.toml` do not enable release devtools; release bundles are built by `release-desktop.yml`, while the Rust shell unit suite runs on PRs in the `Desktop shell` CI job. Instrumentation areas (QA + desktop):

1. **Debug build with DevTools** enabled (default Tauri v2 debug behavior) to inspect the WebView on each OS (WebKitGTK on Linux, WKWebView on macOS, WebView2 on Windows).
2. **Sidecar log capture**: `paprika serve` stderr + `paprika-render` warnings (e.g. unsupported feature `warnings`) piped to the parent terminal; `PAPRIKA_DESKTOP_TIMINGS=1` logs lifecycle timings.
3. **`pnpm desktop:perf`** (existing script) as the measurement harness, complemented by `?perf=1` in the web canvas.
4. **Renderer matrix**: native Vulkan on Linux by default (ADR 0026), vello_cpu fallback, WebGPU outside Linux, platform renderer menu — instrument which backend is active (the canvas header already reports `renderer:` in MCP outline).
5. **OTA updater** (1.8.0): inspect `pending-update.json`, origin-checked `desktop_updater_*` IPC, minisign verification; downgrade/rejection scenarios.
6. **GUI debugging via canvas**: `PAPRIKA_E2E_SHOTS` + MCP `render_screenshot` for visual defect evidence.

## 5. BDD layer — domain mapping

The 12 business domains below (`RF-01`…`RF-12`, plus `RF-VV` for Visual Verification) are derived from the 173 testable rules extracted from the documentation (`docs/en-US/*`). Each suite below references its source rules, and `qa/features/*.feature` holds the executable BDD specifications for each domain.

## 6. Suites by business domain

Priorities: **P0** = release-blocking / core behavior; **P1** = important; **P2** = complementary.

### RF-01 Canvas & Editor (P0)

Key rules (source `docs/en-US/canvas.md`):

- Single-key shortcuts V/F/R/O/T/P **do not fire** inside input/textarea/select/contenteditable; "Single-key shortcuts" toggle is on by default (WCAG 2.1.4) and persisted.
- Ctrl+D duplicates, Delete removes, arrow keys nudge (Shift = 10px, configurable via `paprika.nudge` 1/10px), Esc selects parent, Enter selects children.
- Ctrl+G / Ctrl+Shift+G / Ctrl+Alt+G group/ungroup/wrap in frame; Page Up/Down and Ctrl+PageUp/Down reorder Z (one operation = one undo step; ignored inside text fields).
- Selection: Shift/Cmd-click toggles, Ctrl-click drills through groups/instances, marquee on empty space.
- Smart snap (red guides + px pills, Ctrl bypass, persisted `paprika.snap` toggle); lock aspect ratio (`paprika.ratioLock`, Shift unlocks, Shift+Alt = 1:1); 4-corner resize (opposite corner anchored, one undo per resize, Shift 15° rotation snap, rotation handle above top edge); Alt / Alt+Ctrl measurement; **spacing handles** (per-side padding, Alt equalizes all 4, gap edits `layout.gap`, commit = **one** undo, click without drag does not write, hidden on locked frames/instances/component copies); Center button (Alt+C batch in one undo; removes auto-layout if all are already centered); shape→frame conversion preserving id/geometry/style; inline text editing (Enter inserts newline, Esc/Ctrl+Enter confirms); links inherit text color and render underlined identically across editor/canvas/screenshot/export; theme modes (`dark: bg = #14161f`); panels (collapse preserves order, divider min 92px, Up/Down 8px, Shift 40px, Enter/double-click resets); Ctrl+K/F search ignores accents with "In other pages"; drag&drop imports PNG/JPEG/WebP/AVIF/GIF/SVG/HTML/Aseprite (paste rejects .fig and PDF); up to 16 interactions per node, `flowStart` "Start" pills, Present (Shift+P); shadow effects ≤8 layers (SVG omits inner/spread shadows with warning); handle previews (150ms hover or Tab).

Existing coverage: `canvas.e2e.test.ts`, `drag`, `smart-snap`, `aspect-ratio-lock`, `measure-alt`, `center-content`, `grid-bounds`, `grid-inspector`, `handle-hints`, `text-bounds`, `path-box`, `wrap-bounds`, `frame-contour`, `interactive-flows`, `device-frames`, `custom-bezel`, `image-scaling`, `panels`, `inspector-collapse`, `panel-collapse-overflow`, `left-panel-search`, `animations-preview`, `page-snapshot`. Unit: `apps/web/src/editor/*` (212 web test files).

BDD specs & historical gap items:

- [P1] Keyboard Z-order (Page Up/Down, Ctrl+PageUp/Down) verifying single undo step (`editor-canvas-shortcuts.feature`).
- [P1] Theme modes applied from frame/page to all nested content (render + export).
- [P1] Shape→frame conversion and undo reversal (`surfaces-2-2.feature`).
- [P2] Links without explicit color: editor/canvas/screenshot/export parity.
- [P2] Drag&drop/paste matrix by format (including .fig/PDF rejection).
- [P2] Spacing handles: 4 independent sides, Alt equalizes all 4, single undo, click without drag (`spacing-handles.feature`).

### RF-02 History & Undo (P0)

Rules (sources `canvas.md`, `mcp.md`):

- Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z; **author-aware undo**: Ctrl+Z only undoes the human's own steps in that tab, never an agent step (toasts distinguish outcomes; footprint conflict opens a destructive confirmation dialog).
- History panel (Ctrl+H): ≤500 steps grouped by author, All / Only mine filter, per-step menu (Undo / Redo / Select / Copy label); undoing an agent step asks for confirmation.
- Selective undo: stores actor + footprint in `history.meta`, applies the inverse as a normal write **only** if no newer applied step overlaps its footprint; otherwise returns `conflict`; undone steps move to the redo list tagged with who undid them.
- WS protocol: `{"type":"undo","mode":"own"}` and `{"type":"undo"|"redo","mode":"step","step":id}`; outcomes `undone`/`redone`/`nothing`/`conflict`/`missing`; `GET /api/workspaces/<id>/history` feeds the panel; team peer edits are **not** history steps.
- MCP: every MCP write is undone via `step_history {direction}`, except `delete_workspace` and `unload_library`; every write tool accepts `batch` (same key = single undo step).

Existing coverage: `history-undo.e2e.test.ts`, `history` goldens in `golden.json`, `internal/core` (37 tests), `api.test.ts` (`step_history`), `author-aware-undo-history.feature`.

### RF-03 Components & Design System (P1)

Rules (`canvas.md`, `mcp.md`):

- Make component / New instance; clicking selects the whole instance; double-clicking a child overrides text/colors/opacity/visibility; master edits propagate; Detach reverts to plain nodes.
- Pinned "Design system" page (cannot be renamed, deleted, or dragged), renders `get_design_system` data without creating canvas nodes; editable rules ("Save rule" = single `set_design_system` op); library rules are read-only with a badge; Review panel findings ("Use $token" fixes in one update; "See rule" navigates to the Design system page).
- MCP: `create_component` (text/boolean/variant props; binds validated at end of transaction), `create_instance` (overrides, propValues, slots, slotNodes, compact), `detach` (instances/tokens with `skipped`), `propose_tokens` (CSS/Tailwind/DTCG; rejects filesystem paths), `set_tokens` (`$name`, shadow ≤8 layers, per-theme `mode`, `export_code cssVariables`), `set_assets` (`$name` → URL/data, null removes), `get_design_system` (everything in one call, ADR 0019).
- Design System fonts (1.7.0): SQLite migration 19 `user_fonts` with SHA-256 dedup, `/api/user-fonts/*` routes, propagation across library publish/load/update.
- v2.3 additions (PRs #723, #725, #727): computed tokens (`calc()`, `color-mix()`), cross-workspace token copy (`TokenBundle`, `GET /api/workspaces/:id/tokens`, `Import tokens…` dialog), proportional `$token` sizing in scaled component instances, and responsive frames (`container`/`breakpoint` tokens, `containerName`, `responsive[]` overrides, `@container` export).

Existing coverage: `design-system-preview`, `design-system-fonts`, `fonts`, `settings-fonts`, `library-canvas`, token/export goldens, `components-design-system.feature`, `responsive-tokens.feature`.

### RF-04 Workspaces & Pages (P0)

Rules (`canvas.md`, `mcp.md`):

- Overview: single click or Enter opens `/w/<id>`; F2 renames; Delete removes **after confirmation** (PAP-B-026); a single active workspace is shared between overview and agents.
- Transition: document loaded ≤300ms animates card expansion over 250ms; reduced-motion uses a 150ms fade; if no document arrives after 5s the route takes over.
- Deep link Alt+L / "Copy link" `/w/<ws>?page=<p>&node=<id>`; opens in the current tab; clears `page`/`node` from the URL after opening.
- Page reordering (1.7.0): drag&drop respecting `prefers-reduced-motion`, Alt+Arrow keyboard shortcuts, Move up/down menu, guards (active search, single page, rename), pinned Design system entry, single undoable commit.
- Favorites/Recent (1.8.0): SQLite migration 20, All/Favorites/Archived filters; Move across projects with post-move undo; **Damaged** cards (`GET /api/workspaces/:id/raw`, open/drag disabled, restricted menu); atomic import `POST /api/workspaces/import` (failure never leaves an orphaned workspace).
- MCP: `manage_workspace` (`open` unarchives; `archive` hands the active slot to the most recently updated non-archived workspace; `favorite` is a local unsynced bookmark; `set_cover` with `live: true` auto-updates cover on frame edits), two-step `delete_workspace` with ~2 min scoped single-use token, last workspace cannot be deleted, `list_workspace_ops` (delete entries survive), `set_workspace_cover` (`rootId`|`image`|`clear`; PNG/JPEG/WebP/GIF ≤2 MiB; rejects SVG).
- HTTP: `GET/POST /api/workspaces`, import, open, PATCH/DELETE (409 if only workspace).
- Open-file tabs & official X link (PRs #772, #773): tab strip above the editor header for open workspaces and component libraries (`Mod+Shift+]`/`Mod+Shift+[` cycle, `Alt+W` close, `Ctrl+\` focus mode hide/restore), searchable quick switcher (`Aberto` badge, empty state, Escape/Enter), in-memory per-tab session state (active page, selection, zoom), ID-only `paprika.openTabs` persistence across reload, accessible `<nav>`/`<ul>` roving keyboard navigation + `Delete` close, and official X (`@paprikaoss`) sidebar link with `target="_blank"` + `rel="noopener noreferrer"`.

Existing coverage: `view-workspace`, `open-transition`, `copy-link`, `reorder-pages`, `view-gesture`, `reconnect-page`, `page-snapshot`, `stale-panel`, `open-file-tabs`, overview delete confirmation (PAP-B-026), `overview-workspaces.feature`, `open-file-tabs.feature`.

### RF-05 Sprites & Animation (P1)

Rules (`canvas.md`, `mcp.md`):

- Pixel edit mode enters via double-click or Enter; exits via Esc / Done / another selection / page switch.
- Tools: Pencil B (Alt = eyedropper), Eraser E, Bucket G, Eyedropper I, Line L (Shift 45°), Rectangle U (Shift square); left click paints primary, right click secondary; X swaps.
- Stroke previews live and commits as **one** paint op on release (single Ctrl+Z undoes the whole stroke); paint targets the topmost unlocked visible layer; locked layer shows a warning toast.
- Linked cel: "Separate and paint" (`unlink: true`, one undo) vs "Cancel".
- Editing a palette color repaints all pixels of that index across all frames in a single update.
- Timeline: solid dot = normal cel, ring = linked cel; per-layer eye/lock toggles (one update each); playback honors frame durations; `,`/`.` step frames; Enter toggles play/pause; D edits duration.
- MCP: `create_sprite` (grid ≤1024, palette with transparent index 0, default `pixelScale` ≥256px side), `paint_pixels` (one undo per call, rejects out-of-palette colors, requires `unlink: true` on linked cels), `get_pixels` (`rows` ≤128×128, `png` scale 1–32), `reframe_sprite`, `bake_rig`, `pose_rig`, `interpolate_rig`, `transform_pixels`, `edit_sprite_meta`, `export_sprite` (including `.ase` round-trip).
- Shift+A opens the Animation timeline (playback/scrub without mutating the document).

Existing coverage: `sprite-canvas`, `sprite-edit`, `sprite-import`, `animations-preview`, goldens `spriteCodec`/`spriteRasters`/`spriteFrames`/`riggedFrames`/`spriteAnimCases`/`strokeCases` in `golden.json`, `sprites-animation.feature`, `surfaces-2-2.feature`.

### RF-06 MCP & Agents (P0)

Rules (`mcp.md`):

- Contract: 73 unified tools served verbatim from `server/contract/mcp.json` (PR #745; previously 89 in v2.2 and 87 in 1.8, with absorbed legacy tools kept as hidden aliases), 4 hints (readOnly/destructive/idempotent/openWorld), description on every parameter — enforced by `TestEveryToolCarriesAnnotations`, `TestEveryToolParamHasDescription`, and `qa/features/mcp-unified-surface.feature`.
- `readOnlyHint: true` never modifies documents, workspaces, or the filesystem; `render_screenshot`, `compare_reference`, and `export_sprite` declare `false` (they can write files); `openWorldHint: true` covers filesystem/sidecar/remote fonts.
- Recommended read ladder: `get_document_outline` → `find_nodes` → `get_nodes` → `get_bounds` (to avoid blowing up context).
- `get_document_outline`: starts with `workspace <id> "<name>"`, version, counts, `renderer:` line (wasm/dom/none per tab), page content box, and next free space.
- `find_nodes` (type/name substring; `exact: true` case-sensitive; text; cursor pagination) returns `{nodes:[…], truncated}`; `get_nodes` returns `missing` and fails only if no id exists (supports `resolve: true`); `get_bounds` returns post-auto-layout bounds with post-rotation corners, `painted: true`, and `unplaced` with reason.
- `create_nodes`: `place` modes `free`/`below`/`right`/`{near,side}`/`none` (`free` = right of existing content, gap 80, wraps after 2400); overlaps emit a warning with suggested free space; copied connectors with explicit boxes emit a warning; children on rect/ellipse/path create a frame with contour reported in `converted`; `pageId` targets a page without switching active page; `upsert` merges in one undo; `prune` deletes omitted listed children.
- Paths & vector tools: `path_info` (exact bounds, origin, normalized `d`, anchors), `edit_path` (rejects locked/instance-copy/out-of-range index), `create_shape_path` (star/polygon/ring/arc/sector; clockwise angles from 12 o'clock), `combine_paths` (union/subtract/intersect/exclude, one undo), `normalize_paths`, `outline_stroke`, `round_path_corners`, `mirror_nodes`, `shape_builder`, vector networks (`PathNode.network`), `handDrawn`/`roughness`.
- `draw_diagram` (flowchart/architecture/mind map; direction; `straight`/`elbow`/`rounded`/`curve` routing; `elbow`/`rounded` route around sibling shapes; `relayout: true` in one undo).
- Presence: per-agent cursor/name/color; idle fades after 15s and disappears after 2min; every tool call moves the cursor; follow mode ≤1 node every 300ms; `release_nodes` clears presence immediately.
- MCP chat/pins: `post_chat` ≤4,000 chars, ≤12 nodeIds/links, rejects `viewer` role; `read_chat` limit 50/200; `wait_for_chat` blocks until `rev > since`; `list_pins`, pin routes (`/api/pins*`, WS `{type:"pins",rev}`), related pins and automatic region snapshots.
- Render/export: `render_screenshot` (background = page fill or white; transparent PNG/WebP/AVIF, flattened white for JPEG; `<data>/screenshots` or `PAPRIKA_SCREENSHOTS`; compare/grid/region/mode/frame/onion; 4096px cap; default painter `paprika-render` sidecar with `warnings` for unsupported features; PDF keeps vectors while frames with shadow/filter/backdrop/gradient rasterize at 2×), `export_image`, `export_code` (HTML/React/SVG/React+Tailwind/HTML+Tailwind/React+CSS Modules/Angular/Svelte; `fonts` link/embed/none PAP-A-155), `export_sprite`.
- Import/vision: `import_image` (>3.5 MB, .fig, PDF rejected; animated GIF/WebP/AVIF preserve bytes; post-EXIF crop; `asReference` locks at 50% opacity), `analyze_image` (OKLab k-means, blobs with IoU, regions, grids), `trace_image` (smoothness 50, tolerance 1, maxPaths 60, dryRun), `fit_to_reference` (deterministic IoU, writes only when not worse, requires screenshot renderer), `import_html` (`computed: true` with built-in CSS parser), `import_svg`, `import_document`, `import_sprite`, `import_font`.
- Libraries: `kind: "library"`; deleting a loaded library → 409 with `loadedBy`; `publish_library` rejects no-op publish, `dryRun` reports `notComponents`; `search_components` FTS5 case/accent-insensitive, local first; `load_library` pins a version, reports `conflicts` without copying, saves policy; `create_instance` from a library copies into the Libraries system page as read-only linked copies with `libraryRef` in one undo; external libraries carry `readOnly: true` + `origin` (PAP-A-168).
- v2.3 MCP surface (PRs #745, #725): hardened `apply_ops` batch (`dryRun`, `$ref:<name>`, `unknown_field` hints, `best_effort`, `openBatch`), opaque cursor pagination, MCP `2026-07-28` extensions (`server/discover`, `skills/*`, `resources/*`, `events/*`, `tasks/get` capability gate), and read-only `:memory:` `sql_query`.

Existing coverage: `api.test.ts` (6,088 lines — MCP HTTP+stdio, two eras, HTTP+WS), `connect-agent`, `agent-focus`, `roster`, `chat`, `pins`, `incoming-write`, `parallel-write`, `build`/`build-visible`, `export`/`export-link`, `verify-report`, `visual-capture`, `path-box`, `mcp-agent-canvas.feature`, `mcp-advanced-flows.feature`, `mcp-unified-surface.feature`.

### RF-07 Team Collaboration (P1)

Rules (`team-sync.md`, ADRs 0018/0004):

- Roles: `admin` (canvas + pins/chat + invites + removals + roles), `editor` (canvas + pins/chat), `commenter` (pins/chat only), `viewer` (read-only); every peer verifies the sender's role when accepting an envelope.
- Enforcement: the local Go server rejects disallowed writes before the sidecar; `viewer` blocks all writes to a shared workspace; `commenter` blocks everything except pins/chat; HTTP returns 403, MCP/WS return an error naming the role; unshared local workspaces remain writable.
- Pins/chat live in separate Loro subdocuments (`<doc>/pins`, `<doc>/chat`) (PAP-A-160).
- Invites (admin only): single-use link with QR code, role, expiry (15m/1h/24h/7d) with countdown, team fingerprint, revocation; inviter stores only SHA-256 of the secret; format `paprika://join/<teamId>?n=&a=&s=&e=`; joining via ALPN `paprika/join/1` (secret, expiry, single-use, format).
- Signed role changes/removals/rotations (`paprika-role/1`, `paprika-remove/1` with `upto` cutoff, `paprika-rotate/1` requires another online member and revokes active invites); current founder cannot be removed or leave before handing off the role.
- Protocol: ALPN `paprika/sync/1`, single QUIC stream, u32 BE length-prefixed JSON frames ≤64 MiB; mismatched format → application error 3; envelope `sig` covers `paprika-env/1`, doc, author, seq, SHA-256; peers discard non-member envelopes and increment `status.rejected`.
- Agent certificates `{member,agent,name,cap?,sig}` signed by the member; effective cap ≤ member role; scoped tokens sign with token scope as cap.
- Change sets: moves precede deletes; `null` deletes; derived data never crosses the wire.
- Shared library versions travel in `<doc>/versions` (editors/admins only; non-removable; tie-break by `createdAt` + key).
- Local undo reverts only local transactions; rejected CRDT merge falls back to op-by-op application and reports failures.

Existing coverage: `test/team/team.e2e.test.ts` (two servers + sidecars + two browsers), `internal/team` (13 Go test files), CI jobs "Team sync" + "Team mode in browser", `team-collaboration.feature`.

### RF-08 Import & Export (P1)

Rules (`canvas.md`, `mcp.md`):

- Drag&drop: PNG/JPEG/WebP/AVIF/GIF/SVG/HTML/Aseprite; `.ase`/`.aseprite` via `POST /api/sprite/import` (raw ≤3.5 MB); paste accepts SVG/HTML/raster and rejects .fig and PDF.
- `import_html` with `computed: true` (selectors, specificity, `!important`, `var()`, `rem`/`em`) with no Chromium or network access; `flex-grow` maps to `layoutGrow` in TS and Go with lossless round-trip and goldens.
- Export: 8 built-in device presets; Custom category uploads PNG/SVG/WebP to `doc.assets`; bezels are canvas overlays only and omitted from code exports.
- `export_code`: standalone HTML, React TSX, vector SVG (computed from `layout(doc)`, no headless Chromium), React+Tailwind, HTML+Tailwind, React+CSS Modules, Angular, Svelte; `fonts` link/embed/none.
- SVG warns about and omits inner shadows and spread.

Existing coverage: `export`, `export-link`, `custom-bezel`, `device-frames`, `svgExports`/`imports`/`structure` goldens in `golden.json`, `internal/export` (8 Go tests), `code-export.feature`.

### RF-09 Security & Auth (P0)

Rules (`SECURITY.md`, `mcp.md`, `docker.md`, backlog AK PAP-A-178..189/207/211/212/224):

- **Authentication**: mandatory in v2.0 (ADR 0028: owner login + scoped `ppk_…` agent tokens via `PAPRIKA_AGENT_TOKEN`) across `/mcp`, `/api/*`, `/ws`, and web app; `/mcp` without credentials → 401 with `WWW-Authenticate: Bearer`; `GET /api/health` stays open and returns only `{"ok":true}`; startup logs never print credentials.
- **DNS rebinding**: only accepts Host/Origin `localhost:4777`, `127.0.0.1:4777`, `[::1]:4777`; publishing `-p 8080:4777` → 403; CSP `default-src 'none'` on `/api/render` (`http.go:1194`).
- **Owner login**: server starts locked (423); password + TOTP/recovery; `HttpOnly SameSite=Strict` cookie (24h idle / 7d max; `Secure` on remote/proxied/TLS); backoff after 5 failures; max 2 concurrent Argon2id hashes (t=3, 64 MiB, p=4); first setup reserved to first loopback browser for 30 min (Docker: `paprika setup-link`, single-use 10 min link, cancels previous); lock ends sessions and stops agents.
- **2FA/TOTP** (RFC 6238): 6 digits/30s, 1-step skew, code replay rejected; `/api/auth/2fa/setup|enable|disable`; disabling requires password; recovery codes unlock.
- **Scoped agent tokens** (PAP-A-183): hashed `ppk_…`, shown once, `viewer`/`commenter`/`editor` scope ≤ member role, optional expiry, enforced on every MCP call, restrict tools via `readOnlyHint` (`commenter` adds pin/chat tools), history signs with token name; in team mode scope enters the certificate (`paprika-cert/2`); per-member cap (`PUT /api/team/agents/cap`); identical actor name across stdio and HTTP (PAP-A-207).
- **CLI sessions** (PAP-A-224): ephemeral token (in-memory hash, `0600` `<db>.cli-session`), allowlisted keys (db, publisher, backup) via `/api/auth/cli/session|keys` (loopback-only, no-store, rate-limited, anti-replay); invalidated by lock/restart/password/2FA/recovery change; raw vault master key never leaves over HTTP.
- **Keystore/encryption** (ADR 0015/0021): `0600` `<db>.keys`, XChaCha20-Poly1305 vault wrapped by Argon2id(password) and HKDF of 6 recovery codes; password is never the key; Adiantum VFS does not detect tampering; team folder sealed with `team.data` bound to filename.
- **Legacy DB migration**: `POST /api/auth/encrypt` (`.plain-*.bak` copy, `VACUUM INTO`, verify, swap; failure keeps plain DB); known plain artifacts: `addrs.json`, capability file, `<db>.backup-key`.
- **Backups**: `paprika-backup/1` age-encrypted, SHA-256 manifest, restore verifies and never overwrites; retention 7 daily + 4 weekly; S3-compatible; `--backup-to`; ed25519 publisher key + rotation (`POST /api/auth/publisher-key/rotate`, password+2FA loopback).
- **Key file / Remember** (desktop): `0600` key file accepted only for configured encrypted DB; password change does not revoke it; Remember off by default, key stored in OS keychain, passed over pipes never disk/logs.
- **CSP/Tauri**: `default-src 'none'; script-src 'self'; img-src 'self' data:`; capabilities + `is_allowed_navigation` (`main.rs:87`) allow `about:blank`/`about:srcdoc` for component previews while blocking out-of-allowlist navigation; sidecars have no network access (except optional first-time Google Fonts outside Inter).
- **Injection/parsers**: threat model covers crafted `.paprika.json`, MCP/WS calls → code execution, out-of-doc/DB access, script injection in canvas/exported HTML/TSX, data-corrupting crashes, path traversal/arbitrary write, SSRF/local file read in screenshots, SQL injection; validated inputs (TS zod + Go), transactional writes; **weekly fuzzing** (`fuzz.yml`, 6 targets: SVG/HTML/document parsers, Aseprite decoder, raster sniffer, library package verification).
- **Federation/Explore (opt-in)**: explicit human consent screen (never via agent/token); external content read-only + `untrusted: true` for agents; public HTTPS-only; signed `.paprika-lib` packages (no external fetches; key rotation via `--accept-new-key`).

Existing coverage: `access-token.e2e.test.ts`, `internal/keystore`, `internal/totp`, `cmd/paprika` (20 test files), `internal/team/hardening_test.go` + `hardening_wave2_test.go`, weekly fuzzing, CodeQL, govulncheck, gitleaks, `docker-smoke.sh`, `access-security.feature`, `cli-security.feature`, `federation-explore.feature`.

### RF-10 Accessibility (P1)

Target: **WCAG 2.2 AA** for the web app and site (current status: non-conformant, no claim; WCAG 2.1 AA review in Nov 2026, PR #70). Canvas artwork itself is out of scope (limitations 1–3 of `ACCESSIBILITY.md`).

Testable requirements (`ACCESSIBILITY.md` + `a11y.e2e.test.ts` + `accessibility-audit.feature`):

- 2.1.1 Keyboard: toolbar = single tab stop; arrows switch tools; Enter/Space selects; shortcuts ignored while typing and inside dialogs/menus (`apps/web/src/editor/shortcuts.ts`).
- 2.1.2 Focus: F2 renames focused layer; Ctrl+Shift+H hides/shows; Esc closes menus; export dialog traps focus and closes on Esc; active page has `aria-current="page"`.
- 2.4.7 visible focus ring; 1.4.13 tooltips on focus/hover, dismissible with Esc.
- 4.1.2: icon-only buttons carry `aria-label`; shortcuts carry `aria-keyshortcuts`; `h1` holds workspace name; panels are named landmarks; canvas is a named region; history/undo toast/roster carry roles and accessible names.
- Numeric fields: reject text, set `aria-invalid`, announce valid range as alert; connection status uses a live `status` region.
- 1.4.3/1.4.11: text contrast ≥4.5:1 (accent, agent colors, primary/danger buttons at rest and hover, both themes; roster ≥4.5:1); non-text ≥3:1 with visible focus.
- Motion: `prefers-reduced-motion` skips creation animation; workspace transition becomes a 150ms fade.
- Automated audit: axe-core 4.14.1 (`wcag2a`/`2aa`/`21a`/`21aa`, zero serious/critical violations on overview and canvas), dynamic `<html lang>` per locale, live `status` region in editor-header, and horizontal-scroll-free reflow at narrow 500px viewport (`accessibility-audit.feature`).

### RF-11 Performance (P1)

Rules (`performance.md`, `docker.md`, `AGENTS.md` rule 7):

- The `perf` suite runs against a synthetic worst-case document and fails when any enforced budget is exceeded; passing budgets flip `enforce: true`; features adding hot paths add scenarios.
- Browser block: wheel pan/zoom (p95 frame), panel resize step, script time on incoming write, agent-created 200-node frame becoming visible, 5,000-node layer tree scroll/mount/toggle/rename.
- Container memory: active workspace + 2 most recently read stay in memory; 5 min idle evicts back to DB; 15,000 nodes ≈ 75 MiB Go heap; screenshot holds 4 bytes/px; soft limit 60% of memory limit with warning >80% at most 1×/10 min.
- Scheduled CI workflow: `.github/workflows/perf.yml` runs weekly (Sunday 05:17 UTC) + `workflow_dispatch` (with optional `webkit`), uploads `perf-report` artifact.

Existing coverage: `packages/e2e/test/perf/` (budgets, synthetic, desktop-perf, JSON report at `$PAPRIKA_PERF_REPORT`), `pnpm test:perf` (+ `:webkit`), `textMetrics`/`displayLists` goldens, `.github/workflows/perf.yml`, `memory-eviction.feature` (black-box `GOMEMLIMIT`, >2-slot LRU aside-cache eviction with undo preservation, and 2,000-node SIGTERM/WAL stability).

### RF-12 Installation & Distribution (P1)

Rules (`docker.md`, `release.md`, CHANGELOG 1.8.0–2.2.0):

- Docker: internal `0.0.0.0` bind with `PAPRIKA_BIND_INTERNAL=1`; owner login and SQLite encryption always active from v2.0; publishing beyond loopback requires TLS in front; hardened run (`--read-only`, `--cap-drop=ALL`, only `/data` and `/tmp` writable, `0555` binaries, `USER 65532:65532`; bind mount requires `chown`); `HEALTHCHECK` runs `/app/paprika health` on `/api/health`; `SIGTERM` exits 0 in <1s (smoke <8s); path import uses `PAPRIKA_IMPORT_DIRS` (paths outside rejected; data URLs up to 3.5 MB); GHCR + Docker Hub images tagged per release, major/minor/latest move only on newest stable; `cosign verify` + attestation (SPDX SBOM).
- Desktop 1.8.0: signed OTA updater (minisign, `install-id` bucketing, `pending-update.json` closing rollback loops, sidecar/WAL shutdown before `app.restart()`; unsigned builds show Manual badge).
- Desktop 2.0+: native Linux Vulkan by default (ADR 0026) without `PAPRIKA_DESKTOP_NATIVE_GPU`; vello_cpu fallback; platform renderer menu; flicker-free panel resize (deferred backing buffer, WebGL2 `preserveDrawingBuffer`).
- CLI: `serve`, `mcp` (stdio), `import`, `export`, `list`, `backup`, `restore`, `lib`, `federation`, `explore`, `setup-link`, `login`, `health`, `completion`.

Existing coverage: CI "Docker image" job (build + `docker-smoke.sh` + Trivy CVE gate + Scout + compose files), `cmd/paprika` 20 Go test files, `release-desktop.yml` (4-OS bundles, checksums/SBOM/SLSA), CI `Desktop shell` job (40 Rust unit tests), `distribution-cli.feature`, `ota-updater.feature`.

## 7. Rule → test traceability

The complete living traceability matrix is generated at **`qa/COVERAGE-MATRIX.md`** from the structured inventory **`qa/EXTRACTED-RULES.json`** (**173 rules**, `R-001`…`R-173`, covering v1.8…v2.4.1 + PRs #770/#772/#773) and an automatic scan of `qa/features/*.feature`.

Deterministic tool (Node ESM, zero external dependencies):

```bash
node qa/coverage-report.mjs          # validate test paths on disk and print summary by RF
node qa/coverage-report.mjs --write  # regenerate qa/COVERAGE-MATRIX.md
node qa/coverage-report.mjs --check  # fail (exit != 0) if any referenced file is missing or matrix is stale
node qa/coverage-report.mjs --json   # structured JSON summary
```

Each rule in `qa/EXTRACTED-RULES.json` carries `id` (`R-001`…), `rf` (`RF-01`…`RF-12` + `RF-VV`), `area`, `rule`, `source`, `since`, disk-verified per-layer arrays (`bdd`, `e2e`, `api`, `unit`), and `status` (`covered` | `partial` | `manual` | `gap`).

Integrated snapshot (v2.4.1, 2026-12-30 — post-Wave 7 coverage of PRs #770, #772, #773, R-112 memory/eviction, and 100% WebKit BDD parity):

| Metric | Value |
|---|---|
| Total mapped rules | **173** (`R-001`…`R-173`) |
| Covered (full automation) | **169** (97.7%) |
| Partial (partial automation / `@todo` BDD) | **3** (1.7% — `R-112` container memory soak, `R-140` signed OTA, `R-147` live Tauri WebView Vulkan/`about:srcdoc`) |
| With any automation (`covered` + `partial`) | **172** (99.4%) |
| Manual (outside CI scope) | **1** (0.6% — `R-111`, post-release cosign/SBOM verification) |
| Gaps (no automated test) | **0** (0.0% — all gaps G1–G10 closed) |
| BDD scenarios (`qa/features/*.feature`) | **156** executable, **7** `@todo`, **0** `@todo-ui` (163 total across 27 features; **156/156** passing on both Chromium and `PAPRIKA_BROWSER=webkit`) |

## 8. Environments, test data, and execution

### 8.1 Test data

Fixtures in `packages/e2e/fixtures/`: `demo.paprika.json` (canonical), `brand`, `bezier`, `styles`, `knight.aseprite` + 14 `wasm-*.paprika.json` (rendering). Rule: add a new fixture only when necessary; reuse `openSeededCanvas`.

### 8.2 Local prerequisites

- `pnpm install` (pnpm 10, Node ≥22 — current machine: Node 24, pnpm 10, Go 1.25, Cargo 1.100).
- `pnpm build` (TS + WASM + Go binary) — **without `apps/web/dist/client` browser suites skip silently**.
- `pnpm go:build` (harness fails loudly without `server/bin/paprika`).
- Playwright: `chromium-1259` and `webkit-2405` installed; if lockfile diverges run `pnpm --filter @paprika/e2e exec playwright install chromium` or set `PAPRIKA_CHROMIUM`.
- WASM E2E runs only when the renderer is built (Rust + `wasm-bindgen-cli` 0.2.130).

### 8.3 Execution matrix

| Command | Scope | When |
|---|---|---|
| `pnpm check` | build + typecheck + goldens + TS unit + Go + API + E2E | pre-PR (local gate) |
| `pnpm test:api` | MCP/HTTP/WS vs Go binary | fast, always |
| `pnpm test:e2e` / `:webkit` | Playwright canvas (2 engines) | PR |
| `pnpm test:bdd` | Cucumber BDD behavioral suite (156 executable scenarios; add `PAPRIKA_BROWSER=webkit` for WebKit parity) | PR |
| `pnpm test:parity:webkit` | pixel-by-pixel WASM vs DOM | PR (if renderer built) |
| `pnpm test:gpu` | WebGPU vs vello_cpu vs DOM (SwiftShader, ~26 min) | CI/manual |
| `PAPRIKA_TEAM=1 pnpm --filter @paprika/e2e test:team` | two servers + two browsers | dedicated CI job |
| `pnpm test:perf` | worst-case budgets | scheduled CI (`.github/workflows/perf.yml`) & release |
| `pnpm go:test` / `pnpm test` | Go/TS unit suites | always |
| `cd server && golangci-lint run` | Go lint | always |
| `node .github/scripts/ci-plan.mjs origin/main HEAD` | jobs triggered by the diff | pre-PR |
| `tb verify run` / `tb stack verify guard` | toolbelt gate (reads config from base ref) | pre-PR |

### 8.4 Entry/exit criteria

- **Entry**: `pnpm check` green; fixtures up to date (`pnpm go:golden` clean); branch synced with `origin/main`.
- **Exit (release)**: all PR gates green; `test:perf` executed in the release checklist; Docker smoke green; zero open P0/P1 failures; CHANGELOG Unreleased updated (every user-visible change).
- **Target metrics**: % of business rules with at least one automated test (target ≥90% P0/P1 — currently 99.4%); BDD suite runtime (target <10 min); flakiness (max 2 retries, investigate >2%).

## 9. Consolidated gaps and risks

| # | Gap | Risk | Priority |
|---|---|---|---|
| G1 | Desktop OTA updater untested (1.8.0) | security/distribution regression on release | P0 |
| G2 | `test:perf` not in CI | budget regressions go unnoticed in PRs | P1 |
| G3 | No full axe scan; `status` region and `lang` uncovered; 200% zoom/reflow unverified | WCAG 2.2 AA non-conformance | P1 |
| G4 | Unreleased surfaces without consolidated regression coverage (`about:srcdoc` desktop, default Linux Vulkan, Focus mode, configurable nudge, selection colors, `combine_paths`, `flex-grow`) | sensitive changes without regression tests | P1 |
| G5 | Missing BDD layer → business rules verified only in prose/scattered unit tests | docs↔code drift goes unnoticed | P1 |
| G6 | Login/TOTP/keystore/backup/restore only covered by piece-level Go tests | full security flows not exercised end-to-end | P1 |
| G7 | Federation/Explore without E2E (0 Go tests in `internal/federation`) | new opt-in surface without coverage | P2 |
| G8 | `internal/opgen` and `internal/zod` without direct Go tests | agent input validation gaps | P2 |
| G9 | Docker/deploy untested beyond CI smoke | hardening regressions | P2 |
| G10 | Desktop app without any automated tests (release build only) | desktop GUI unexercised | P2 |

**Update 2026-12-20 (QA backlog items 3 and 5):**

- **G1 (OTA updater)**: layered coverage added — 4 Rust tests in `apps/desktop/src-tauri/src/updater.rs` (monotonic downgrade, deterministic rollout bucket, safe percentage parsing, pubkey/capability reflection) + wiring contract in `.github/scripts/test/updater-contract.test.mjs` (CI Plan job: 123/123). Gherkin scenarios specified in `qa/features/ota-updater.feature` (`@todo @updater` — require a signed build with a real pubkey, outside CI scope).
- **G3 (accessibility)**: **axe-core 4.14.1** audit added to the BDD layer (`qa/features/accessibility-audit.feature` + `packages/bdd/src/steps/a11y.ts`): `wcag2a`/`2aa`/`21a`/`21aa` violations restricted to serious/critical impact, `<html lang>` per locale, live `status` region in editor-header, and horizontal-scroll-free reflow at 500px viewport (stricter than the "200% zoom" gap). **Two real bugs found** — BUG-1/BUG-2 in `qa/BUGS-FOUND.md` (`label-content-name-mismatch`, serious): the 2 strict scenarios stayed `@todo` until labels were fixed; `lang` ×2, `status`, and reflow passed immediately.
- **G4 (v2.0 surfaces)**: `qa/features/surfaces-2-0.feature` covers focus mode (`Ctrl+\` + exit pill), configurable nudge (`nudge-step-trigger` popover + arrows), selection colors (Ctrl+click multi-select + batch replacement), `layoutGrow` (zoom-invariant rendered box ratio assertion), and `combine_paths` (geometry + undo) — 5 executable scenarios. Note: CHANGELOG `## Unreleased` was empty at the time, so coverage targeted unexercised 2.0.0/1.8.0 surfaces. `about:srcdoc` and Vulkan remained without live WebView E2E (`@todo`).
- **Sprites/Animation (Coverage Phase 1, 2026-12-20)**: `qa/features/sprites-animation.feature` — 8 `@sprites` scenarios against the real server: pixel mode + tools (B/E/G), cels and frame linking (frames require content — server rejects empty cels), timeline, palette, and `get_pixels` read from `structuredContent.rows` (falling back to the readable block after skipping the header). Steps in `packages/bdd/src/steps/sprites.ts`, anchored in `sprite-edit.e2e.test.ts` and `legendAlphabet` (index 1 = `"1"`).
- **Export + Visual Verification (Coverage Phase 2, 2026-12-20)**: `qa/features/code-export.feature` (4 scenarios: all 8 `export_code` formats with device frame bezel excluded from code output; `fonts` link vs none; `import_html` computed with `var()`/`rem`/`:hover` without Chromium — anchored in `display:flex` because outside flex the importer flattens inline text descendants onto the container style (`htmlimport.go` l.744 + `htmlInline`), intentional behavior documented in the feature) and `qa/features/visual-verification.feature` (2 executable scenarios via real `server/bin/paprika` CLI: positive `verify refs --write` + tampered board 390→391 as deterministic `frameHash` negative; `verify loop` initially `@todo`). Canonical suite on 2026-12-20: **55/55 scenarios, 527/527 steps green** (up from 49/49; +8 sprites, +6 export/verification).

**Update 2026-12-21 (v2.2.0 — closing G3/BUG-1..4, G6, RF-03, v2.2 surfaces, and traceability):**

- **G3 (accessibility — resolved) & spacing-handles**: fixed all 4 WCAG 2.5.3 (`label-content-name-mismatch`, serious) bugs documented in `qa/BUGS-FOUND.md` (**BUG-1** `versionLabel` EN/pt-BR in `OverviewHeader`, **BUG-2** `presentLabel` pt-BR in editor-header, **BUG-3** profile `MenuTrigger` in `sidebar.tsx`, and **BUG-4** `[data-chat-trigger]` button in `chat-dock.tsx`); removed `@todo` from both strict axe-core scenarios in `qa/features/accessibility-audit.feature` (**6/6 executable**) and activated the hidden handles scenario for locked frames/instances in `qa/features/spacing-handles.feature` (**6/6 executable**, with async WS commit polling in `packages/bdd/src/steps/spacing.ts`).
- **RF-03 (Components, Design System & Libraries)**: added `qa/features/components-design-system.feature` + `packages/bdd/src/steps/design-system.ts` (**7 executable scenarios**: creation/instantiation with propagation, overrides + `detach`, pinned Design system page, creating/saving a rule from the UI, `propose_tokens` across all 3 formats + path rejection, `set_tokens` with theme mode, and full library lifecycle including 409 `loadedBy` refusal).
- **G6 (Access security & agent tokens — automated)**: removed all 4 `@todo` tags and added 3 new scenarios in `qa/features/access-security.feature` + `packages/bdd/src/steps/access-security.ts` (**7 executable `@security` scenarios** against the real binary: `setup-link`, 429 backoff after 5 failures, RFC 6238 6-digit/30s TOTP with replay rejection, non-overwriting `key-file`, `ppk_…` `viewer` and `commenter` tokens, `/mcp` 401 + `/api/health` + `paprika health`).
- **v2.1/v2.2 surfaces**: added `qa/features/surfaces-2-2.feature` (**9 executable `@v22` scenarios**: multi-fills + `blendMode` PAP-A-102, tile image fills + procedural noise PAP-A-103, 3D transforms + perspective + undo PAP-A-104/ADR 0029, advanced typography `fontAxes`/`fontFeatures`/`lineHeight: "auto"`, v2.2 pixel art `transform_pixels`/component/group and `.ase` round-trip PAP-A-116, `OverviewHeader` PAP-A-076, related pins + region snapshot PAP-A-044, and shape→frame conversion with undo PAP-A-069).
- **Traceability (v2.2.0)**: expanded `qa/EXTRACTED-RULES.json` from 124 to **149 rules** (`R-001`…`R-149`) with IDs, RF areas, disk-verified per-layer mappings (`bdd`/`e2e`/`api`/`unit`), and `status`; added deterministic script `qa/coverage-report.mjs` and matrix `qa/COVERAGE-MATRIX.md`.

**Update 2026-12-21 (v2.2.0 — Wave 2: RF-07 Team Collaboration, G2 Performance CI, RF-04 Damaged/MCP, RF-VV `verify loop`, and RF-06 Advanced MCP):**

- **RF-07 (Team Collaboration + peer edits excluded from history)**: added `qa/features/team-collaboration.feature` + `packages/bdd/src/steps/team.ts` (**5 executable `@collaboration` scenarios** against real `server/bin/paprika serve --team` instances coupled to a loopback `PAPRIKA_SYNC` sidecar without needing `paprika-sync` in the CI `bdd` job: team creation/sharing/`paprika://join/...` invite/revocation, `viewer` enforcement preserving local workspaces, `commenter` allowing pins/chat while blocking canvas writes, `PUT /api/team/agents/cap` + token scopes, and 2-peer canvas/chat sync) and activated the `@todo` remote peer history exclusion scenario in `qa/features/author-aware-undo-history.feature` (`R-103` → `covered`).
- **RF-04, RF-VV, and RF-06 (closing remaining BDD gaps)**: activated the last `@todo-ui` scenario in `qa/features/overview-workspaces.feature` (`Damaged` card against an isolated server + corrupted SQLite + Playwright, `R-143` → `covered`, **0 `@todo-ui` remaining**) + 2 MCP scenarios (`delete_workspace` with single-use scoped token + last-workspace guard, and `set_workspace_cover` PNG/SVG); activated the `@todo` `paprika verify loop` scenario in `qa/features/visual-verification.feature` (`R-122` → `covered`, 3 rounds + `needs_human` end-to-end); added `qa/features/mcp-advanced-flows.feature` (**4 scenarios**: `create_nodes` with `place`, `draw_diagram` + `relayout` in 1 undo, deterministic `fit_to_reference` with IoU regression guard, and `create_shape_path` + `round_path_corners` + `normalize_paths`).
- **G2 (Performance CI & Coverage Gate)**: created `.github/workflows/perf.yml` (weekly Sunday 05:17 UTC + `workflow_dispatch` with `webkit` option, `PAPRIKA_REQUIRE_WASM=1`, `perf-report` artifact upload, `R-146` → `covered`), recorded the v2.2.0 `pnpm test:perf` baseline (**33/33 budgets `ok`** on 15,086 nodes) in `qa/BASELINE.md`, wired `node qa/coverage-report.mjs --check` into the `plan` job of `.github/workflows/ci.yml`, added 10 unit tests in `qa/coverage-report.test.mjs`, and updated `docs/en-US/ci.md` + `docs/pt-BR/ci.md`. Integrated coverage at the end of Wave 2: **144/149 covered (96.6%)**, **95 executable BDD scenarios** across **17 features**.

**Update 2026-12-21 (v2.2.0 — Wave 3: closing G7 Federation/Explore, G8 Go `opgen`/`zod`, G9 RF-12 Distribution/CLI, and G10 Rust Desktop Shell):**

- **G8 (Go `internal/opgen` & `internal/zod`)**: added `server/internal/opgen/opgen_test.go` (416 lines, **99.2%** statement coverage — all 21 op types, 9 node types, 23 prop generators, determinism, and actionable rejection of unknown field `"bogus"`) and `server/internal/zod/zod_test.go` (1,051 lines, **99.7%** statement coverage — all combinators, `ParallelRecord` below/above 4096 under `-race` and `__proto__` guard, strict `Catchall`, and error formatting).
- **G10 (Tauri Desktop Shell — `R-148` → `covered`, `R-147` deepened)**: added Rust unit tests in `apps/desktop/src-tauri/src/{main.rs,native_gpu.rs,updater.rs}` (**40/40 tests** running in the CI `Desktop shell` job with `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo test --locked`): navigation guards (`is_allowed_navigation` allowing `about:srcdoc` [R-147] and blocking external origins/spoofs/`javascript:`/`file:`), `tauri.conf.json`/`capabilities`/`permissions`/`Cargo.toml` invariants, sidecar lifecycle/`0700`/`0600` permissions, native Linux Vulkan default + fallback (`native_gpu.rs`), and 11 updater tests (`updater.rs`). Runbook updated in `qa/DESKTOP-QA.md` §3.5.
- **G9 & G7 (RF-12 Distribution/Hardening/CLI + RF-09 Federation/Explore & `.paprika-lib`)**: added `qa/features/distribution-cli.feature` + `packages/bdd/src/steps/distribution.ts` (**6 executable `@distribution @cli` scenarios**: DNS rebinding 403/200+headers, `0.0.0.0` bind keeping 423 login + `0644`/unconfigured key-file rejected, `PAPRIKA_IMPORT_DIRS` blocking out-of-dir/traversal/symlink, `SIGTERM` <3s clean WAL + persistence + `paprika health`, CLI `import`/`list`/`export` round-trip, `paprika mcp` requiring `PAPRIKA_AGENT_TOKEN`) and `qa/features/federation-explore.feature` + `packages/bdd/src/steps/federation.ts` (**6 executable `@federation @cli` scenarios**: off by default 409 + MCP/CLI refusal, `ppk_…` token rejected 403 on consent/config, independent consent + immediate revocation, public HTTPS + loopback vs `PAPRIKA_BIND_INTERNAL=1`, signed `.paprika-lib` `readOnly`+`untrusted`, tampered package or unknown key rejected without rotation).
- **Integrated coverage (Wave 3)**: **145/149 covered (97.3%)**, **3 partial (2.0%)**, **148/149 (99.3%) with any automation**, **1 manual (0.7%)**, **0 gaps (0.0%)**; **107 executable BDD scenarios**, **7 `@todo`** (5 signed OTA + 2 live Tauri WebView Vulkan/`about:srcdoc`), **0 `@todo-ui`** across **19 features** (RF-12 now has 6 executable BDD scenarios).

**Update 2026-12-23 (Unreleased v2.3 — Wave 4: Unified MCP Surface, Advanced Vectors/Hand-Drawn, and Computed Tokens/Responsive Frames):**

- **RF-06 / RF-04 (Unified MCP Surface & Conveniences — PRs #745, #725)**: added `qa/features/mcp-unified-surface.feature` (**6 executable `@mcp-v23` scenarios**: `tools/list` contract with exactly **73** unified tools + hidden legacy aliases, hardened `apply_ops` batch [`dryRun`, `$ref:`, `unknown_field` hints, `best_effort`] + `openBatch` in 1 undo, opaque cursor pagination + MCP `2026-07-28` extensions [`server/discover`, `skills/*`, `resources/*`, `events/*`, `tasks/*` gate], workspace-isolated read-only `sql_query` rejecting mutations/internal tables, `create_nodes` with `pageId` + `get_nodes` with `dark`-mode-aware `resolve: true`, and `live: true` workspace covers + export/import round-trip via `manage_workspace`).
- **RF-01 (Advanced Vectors, Vector Snapping & Hand-Drawn Style — PRs #744, #741)**: added `qa/features/vectors-handdrawn.feature` (**6 executable scenarios**: horizontal in-place `mirror_nodes` inverting arcs/rotation/auto-layout child order in 1 undo, vertical `mirror_nodes` copy with `gap`, `shape_builder` `inspect`/`build` with subtract/union/`keepSources` + undo, `PathNode.network` branched vector networks with shared vertices/tangents/closed region + recompute + SVG export + invalid segment index rejection, deterministic `handDrawn`/`roughness` on diagram/path + SVG export + undo, and vector-point/half-pixel snapping on a 1px stroke on the live canvas with snap toggle).
- **RF-03 (Computed Tokens, Cross-Workspace Copy, Scaling & Responsive Frames — PRs #723, #725, #727)**: added `qa/features/responsive-tokens.feature` (**7 executable scenarios**: computed `calc()` and `color-mix()` tokens with `dark` mode, canvas, Design system page, and HTML `cssVariables` export; rejection of cycles/divide-by-zero/bad units/invalid expressions; cross-workspace token copy via MCP + `GET /api/workspaces/:id/tokens` + undo; UI **Import tokens…** dialog on the Design system page honoring conflicts; scaled component instances with `$token` sizing rescaling on token edit; responsive frame with `container`/`breakpoint` tokens toggling layout/visibility on resize + undo; and HTML/React/Tailwind `export_code` emitting `container-type` and `@container`). Two real bugs found in PR #727 are recorded in `qa/BUGS-FOUND.md` (**BUG-5** `derivedScope.webSemanticsError` in `server/internal/core/derived.go:404-412` and **BUG-6** `OWN_ONLY` containing `"width"` in `apps/web/src/components/frontends/canvas/render-index.ts:26-41`).
- **Integrated coverage (Wave 4 & Wave 5)**: inventory expanded from 149 to **161 rules** (`R-001`…`R-161`, with `R-046` updated to 73 unified tools); **157/161 covered (97.5%)**, **3 partial (1.9%)**, **160/161 (99.4%) with any automation**, **1 manual (0.6%)**, **0 gaps (0.0%)**; **126 executable BDD scenarios**, **7 `@todo`**, **0 `@todo-ui`** across **22 features**.

**Update 2026-12-30 (v2.4.1 — Wave 6: Procedural Shaders & Surface Filters, Native EmbedNode, Pure-Go Video Export, Library Favorites & Project Scoping, Perf/Keyring Refresh):**

- **RF-01 (Procedural Shader Fills, Surface Filters & Native EmbedNode — PRs #752, #756)**: added `qa/features/shaders-and-embeds.feature` + `packages/bdd/src/steps/shaders-and-embeds.ts` (**7 executable `@shaders-media` scenarios**: `mesh`/`halftone`/`warp` shader fills with `$token` resolution, `detach`, HTML/SVG export, and single-step undo; invalid shader payload rejection; `texture`/`glass`/`distortion` surface filters mounting in-document SVG `<filter>` defs, HTML/React `svgFilterDefs`/SVG screenshot export, and undo; invalid surface filter rejection without mutating the node; native `EmbedNode` `video`/`lottie`/`rive` rendering with zoom-invariant bounds, properties panel inspection, interactive Present mode controls, HTML/React/SVG export, and undo; and rejection of unsafe schemes/missing assets/invalid props plus safe fallback cards for malformed inline payloads). One real product bug found in PR #756 is recorded in `qa/BUGS-FOUND.md` (**BUG-7** — `server/internal/server/pageview.go:165-179` `computeClosure` missing `case "embed":` for `src`/`poster` and `server/internal/server/changelog.go:208-211` `resumeMessage` missing `poster` `$asset` sync over live WS).
- **RF-08 (Pure-Go Video Export of Animated Frames — PR #755)**: added `qa/features/video-export.feature` + `packages/bdd/src/steps/video-export.ts` (**6 executable `@video-export` scenarios**: multi-frame GIF89a and animated WebP (`ANIM`/`ANMF`) via MCP and HTTP; pure-Go faststart AV1 MP4 (`ftyp`/`av01`/`av1C`/`moov < mdat`) and EBML AV1 WebM (`V_AV1`) inline and to disk; HTTP/MCP invalid parameter rejection without mutating the document; 300-frame cap enforcement on HTTP and MCP; Export dialog **Video** tab format/FPS switching, metadata preview, and valid GIF89a download; and 300-frame cap warning/disabled button clearing when FPS is lowered).
- **RF-03 (Component Library Favorites & Project Scoping — PRs #753, #754)**: added `qa/features/library-favorites-and-scoping.feature` + `packages/bdd/src/steps/library-favorites-and-scoping.ts` (**7 executable `@libraries-v24` scenarios**: MCP/HTTP library favoriting without polluting undo history + validation; Overview Favorites filter, reload persistence, and favorite-first sorting in **Load library**; project-scoped library usability inside its project and `403`/scope isolation outside; workspace move preserving loaded libraries and `409 loadedBy` deletion protection until unload; un-scoping and re-scoping libraries preserving existing loads; extracting pages into a new library inheriting project scope with global override and cross-project refusal; and Overview scope badges, **Project libraries** section, **Load library** filtering, and card menu move to no project).
- **RF-11 & RF-09 (v2.4.1 Hardening — PRs #758, #768)**: recorded the fresh v2.4.1 `pnpm test:perf` baseline (**35/35 enforced budgets `ok`**, including PR #758 gains `serverWriteMasterMs` `41 ms → 21 ms` and `serverApplyBatch200Ms`/`serverDryRun200Ms` at `2 ms`) in `qa/BASELINE.md`, and mapped PR #758 (`R-169`) and PR #768 `keyring-core` desktop migration (`R-170`) into `qa/EXTRACTED-RULES.json`.
- **Integrated coverage (Wave 6, v2.4.1)**: inventory expanded from 161 to **170 rules** (`R-001`…`R-170`); **166/170 covered (97.6%)**, **3 partial (1.8%)**, **169/170 (99.4%) with any automation**, **1 manual (0.6%)**, **0 gaps (0.0%)**; **146 executable BDD scenarios**, **7 `@todo`**, **0 `@todo-ui`** across **25 features**.

**Update 2026-12-30 (v2.4.1 — Wave 7: PR #770 BUG-5/BUG-6 Verification, PR #772 Open-File Tabs & PR #773 X Link, R-112 Memory/Eviction, and 100% WebKit BDD Parity):**

- **RF-03 / RF-10 (PR #770 BUG-5/BUG-6 Verification & `@a11y` Check)**: verified PR #770 (`8d7e6160`) resolved both responsive frame bugs in `qa/BUGS-FOUND.md` — added an explicit incremental `update_nodes` BDD scenario (*Incremental updates rejecting inverted token bounds and invalid responsive rule bounds preserve the document*) to `qa/features/responsive-tokens.feature` (**8/8 `@responsive` scenarios**) and stamped a live-document marker (`data-bdd-resp-live-ws`) in `packages/bdd/src/steps/responsive-tokens.ts` proving live WS updates without page reload; re-verified `BUG-7` (`pageview.go` `computeClosure` / `changelog.go` `resumeMessage` embed `$asset` sync) remains open on `451a3e7a`; confirmed `6/6` `@a11y` scenarios pass with 0 new WCAG 2.2 AA violations after PR #772 and PR #773.
- **RF-04 (Open-File Tabs, Quick Switcher, Per-Tab Session State & Official X Link — PRs #772, #773)**: added `qa/features/open-file-tabs.feature` + `packages/bdd/src/steps/open-file-tabs.ts` (**6 executable `@tabs` scenarios**, 0 `@todo`): multi-tab workspace/library switching + `Mod+Shift+]`/`Mod+Shift+[` cycling + `Ctrl+\` focus mode hide/restore; background, `Alt+W` active, and final tab close returning to `/` and clearing `paprika.openTabs`; per-tab in-memory active page, selection, and zoom preservation; quick switcher filtering (`Aberto` badge, empty state, Escape clear/dismiss, Enter jump); reload persistence with ID-only storage + accessible `<nav>`/`<ul>` roving keyboard navigation and `Delete` close; and overview sidebar official X `@paprikaoss` link (`https://x.com/paprikaoss`, `target="_blank"`, `rel` containing `noopener`/`noreferrer`). Mapped as `R-171`…`R-173`.
- **RF-11 (R-112 Black-Box Memory & Eviction Suite)**: added `qa/features/memory-eviction.feature` + `packages/bdd/src/steps/memory-eviction.ts` (**3 executable `@memory @cli` scenarios** against `server/bin/paprika`): `GOMEMLIMIT="128MiB"` startup/health/restart persistence, multi-workspace LRU aside-cache eviction (>2 slots preserving writes & undo history across 6 workspaces), and 2,000-node synthetic import/read/live-update/clean SIGTERM (exit 0, no lingering WAL). Kept `R-112` honestly `partial` because `asideIdle=5m`, `WatchMemory` 30s/10m timers, and 15k-node real-cgroup container soak remain in Go unit tests / manual soak.
- **Cross-Engine WebKit BDD Parity (`PAPRIKA_BROWSER=webkit` — 156/156 = 100%)**: discovered `packages/e2e/test/browser.ts` selects WebKit via `PAPRIKA_BROWSER=webkit` (not `PAPRIKA_WEBKIT=1`); audited all BDD features on Playwright WebKit 27.2 (`webkit-2413`). Initial run passed 134/146 with **0 product bugs** and 2 test-step assumptions (11/12 from macOS-spoofed WebKit UA binding `@tanstack/hotkeys` `Mod+*` to `Meta+*` vs hardcoded `Control+*`, 1/12 from WebKit fractional pointer truncation on zoomed spacing drags). Added `modModifier`/`pressMod` in `packages/bdd/src/steps/editor-common.ts` (used in `editor-common.ts`, `history.ts`, `shortcuts.ts`, `team.ts`, `sprites.ts`, `open-file-tabs.ts`) and integer pixel drag rounding + `zoom >= 1` in `spacing.ts`, achieving **156/156 (100%)** passing on both Chromium (`2m 18.1s`) and WebKit (`3m 10.9s`), recorded in `qa/BASELINE.md`.
- **Integrated coverage (Wave 7, v2.4.1)**: inventory expanded from 170 to **173 rules** (`R-001`…`R-173`); **169/173 covered (97.7%)**, **3 partial (1.7%)**, **172/173 (99.4%) with any automation**, **1 manual (0.6%)**, **0 gaps (0.0%)**; **156 executable BDD scenarios**, **7 `@todo`**, **0 `@todo-ui`** across **27 features**.

Plan-level risks: (a) browser suites skip silently without a build — always run `pnpm build`; (b) WASM E2E depends on the Rust toolchain — conditional gates are in place; (c) Cucumber must not duplicate `api.test.ts` — BDD specs cover **product behavior**, not low-level protocol contracts.

## 10. Implementation roadmap

**Phase 1 — Baseline and P0/P1 gaps (2–3 sprints)**
1. Run `pnpm check` + existing suites as a documented baseline (record flakiness). — **Done** (2026-12-19): **green** run (exit 0) recorded in `qa/BASELINE.md` (clean worktree at `3e980d2a`; unit 3,162, Go 21 packages, API 105, E2E 56 files/311 tests/70 s). Flakiness: **measured on 2026-12-20** with `packages/bdd/flakiness.sh` (versioned harness; configurable `RUNS`/`SUITE`) — 5 runs of the canonical BDD suite: **5/5 PASS, 0 failures, 0 flaky** (~50 s/run; 12:02–12:05 UTC).
2. Create scenarios for G1 (updater), G3 (axe + status/lang + zoom), G4 (v2.0 surfaces: focus mode, nudge, selection colors, `combine_paths`, `flex-grow`, `srcdoc`). — **Done** (2026-12-20): see "Update 2026-12-20" in §9; accessibility bugs documented in `qa/BUGS-FOUND.md` and resolved on 2026-12-21; live WebView `srcdoc`/Vulkan remain `@todo`.
3. Add `test:perf` to CI (scheduled workflow with enforced budgets) — G2. — **Done (2026-12-21)**: scheduled + `workflow_dispatch` workflow in `.github/workflows/perf.yml` (with `perf-report` artifact upload and `webkit` option) and v2.2.0 `pnpm test:perf` baseline (**33/33 budgets `ok`**) recorded in `qa/BASELINE.md`.

**Phase 2 — BDD layer (Cucumber + Playwright)** — *implemented and validated on 2026-12-19*
1. ~~Create `packages/bdd` with `@cucumber/cucumber`, World reusing `startServer`/`openSeededCanvas`/`closeSeededCanvas` and MCP client.~~ **Done**: `packages/bdd` (cucumber-js 13 + tsx) with `PaprikaWorld`, per-scenario session hooks, and domain step definitions reusing the `packages/e2e` harness via dynamic import. Run with: `pnpm test:bdd`.
2. Write feature specs for `RF-01`…`RF-12` + `RF-VV` + v2.2/v2.3/v2.4 from the mapped rules. **Done (2026-12-30, Wave 7)**: **156 executable BDD scenarios** across **27 features** (up from 146 in 25: +1 RF-03 incremental BUG-5 regression in `responsive-tokens.feature`, +6 RF-04 `open-file-tabs.feature`, +3 RF-11 `memory-eviction.feature`; see "Update 2026-12-30 (Wave 7)" in §9), passing **156/156** on both Chromium and `PAPRIKA_BROWSER=webkit`. Only **7 `@todo`** remain (5 signed OTA, 2 live Tauri WebView `about:srcdoc`/Vulkan) and **0 `@todo-ui`**.
3. CI job & rule coverage metrics: **Done** — the `bdd` suite runs in the `suites` job matrix (`pnpm test:bdd`, blocking alongside `e2e`/`api`) and the zero-dep gate `node qa/coverage-report.mjs --check` runs on every PR in the `plan` job of `.github/workflows/ci.yml`. Routing in `ci-plan-lib.mjs`: `packages/bdd`, `qa/`, imported e2e helpers/fixtures (`harness.ts`, `browser.ts`, `seededCanvas.ts`, `locale.ts`, `demo.paprika.json`), lockfile importer `packages/bdd` (in `KNOWN_LOCKFILE_IMPORTERS`), and setup actions; `packages/bdd` code also triggers `tscheck` (covered by root `pnpm typecheck` via `pnpm -r`). Passing tests: **126/126** in `.github/scripts/test/` + **10/10** in `qa/coverage-report.test.mjs`, with EN/pt-BR `ci.md` updated in the same change. Integrated coverage (v2.4.1, Wave 7): **169/173 covered (97.7%)**, **3 partial (1.7%)**, **1 manual**, **0 gaps** (**99.4%** with any automation); **156 executable BDD scenarios**, **7 `@todo`**, **0 `@todo-ui`** across 27 features.

**Phase 3 — Instrumented desktop and end-to-end security**
1. Debug DevTools + sidecar log capture + renderer matrix + Rust desktop shell test suite (G10, RF-12). — **Done (2026-12-21, Wave 3)**: `qa/DESKTOP-QA.md` runbook (incl. §3.5) + **40 Rust unit tests** in `apps/desktop/src-tauri/src/{main.rs,native_gpu.rs,updater.rs,keychain.rs}` executed in CI (`Desktop shell`), closing Gap G10 (`R-148` → `covered`) and covering `about:srcdoc`/Vulkan fallback (`R-147`). Only live native WebView/GPU visual inspection remains on the manual checklist.
2. Automated CLI/BDD scenarios for login/TOTP/backup/restore/tokens/distribution (G6, G9). — **Done (2026-12-21, Wave 3)**: backup/restore (`qa/features/cli-security.feature` — 4 scenarios), login/TOTP/setup-link/key-file/scopes/401/`paprika health` (`qa/features/access-security.feature` — 7 scenarios), and distribution/hardening/DNS-rebinding/`PAPRIKA_IMPORT_DIRS`/`SIGTERM`/CLI round-trip (`qa/features/distribution-cli.feature` — 6 scenarios), all executable against the real `server/bin/paprika` binary.
3. Federation/Explore and signed `.paprika-lib` packages (G7). — **Done (2026-12-21, Wave 3)**: `qa/features/federation-explore.feature` (**6 executable `@federation @cli` scenarios** covering off-by-default opt-in, 403 refusal to agent tokens, independent consent/revocation, HTTPS+loopback/`PAPRIKA_BIND_INTERNAL=1`, and signed/tampered/unknown-key `.paprika-lib` packages), complementing existing Go/API tests.

---

*Attachments in this folder: `README.md` (how to use this folder and run Cucumber), `features/*.feature` (BDD specs), `EXTRACTED-RULES.json` (structured inventory of 173 testable rules `R-001`…`R-173`), `coverage-report.mjs` (validator and matrix generator), `COVERAGE-MATRIX.md` (generated traceability matrix), and `BUGS-FOUND.md` (QA bug findings BUG-1…BUG-7).*
