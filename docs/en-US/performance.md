# Performance

> Português: [docs/pt-BR/desempenho.md](../pt-BR/desempenho.md)

Paprika measures performance on a real-sized workspace so changes do not regress outside the small demo. Performance rules live in rule 7 of [AGENTS.md](../../AGENTS.md), and the work for each budget is tracked in section W of the [backlog](backlog.md).

## Running the suite

```sh
pnpm build
pnpm test:perf
```

Browser scenarios require the web build (`apps/web/dist/client`) and Playwright Chromium (see [development](development.md), or set `PAPRIKA_CHROMIUM` to use another Chrome binary). Without the web build, only the server scenarios run.

The runner prints a `scenario | budget | measured | limit | status` table and writes the same results as JSON to `$PAPRIKA_PERF_REPORT`. By default, it writes `report.json` inside a fresh `paprika-perf-report-*` directory under the OS temp directory and prints the path. The performance suite is not part of `pnpm check`.

## Worst case

The worst-case profile is based on the maintainer's real workspace (14,752 nodes, 7.2 MB, main `17c9fac`). The suite never uses that private export; instead, `packages/e2e/test/perf/synthetic.ts` builds a deterministic synthetic document with the same shape:

- About 15,000 nodes across 7 pages
- One heavy page opened first with about 3,500 nodes made of nested auto-layout frames with strokes, text, paths, and ellipses
- 1,000 component instances
- Several agents writing at the same time
- One slow tab (a WebSocket consumer that stops reading)

## Budgets

All budget limits live in `packages/e2e/test/perf/budgets.ts`.

| Budget | Limit | Today | Ticket |
|---|---|---|---|
| WS bytes per one-prop write | 2 KB | 608 B (enforced; was 7.23 MB) | PAP-A-057 |
| Doc snapshots on open | 1 | 1 (enforced; was 2) | PAP-A-057 |
| Wire bytes of the snapshot on open, as % of its JSON | 25% | 9% on the worst case (enforced; was 100%) | PAP-A-070 |
| Server time per one-prop write (plain node) | 50 ms | 2 to 7 ms over a small document (enforced; was 1.08 s) | PAP-A-060 |
| Server time per one-prop write on a component master with 1,000 instances | 50 ms | 27 to 35 ms over a small document (enforced; was 0.29 to 0.34 s / 2.2 s) | PAP-A-060 |
| Server time to create a frame with 200 children | 50 ms | 23 ms over a small document (enforced; was about 450 ms) | PAP-A-060 |
| Server time to delete a frame with 200 children | 50 ms | 8 to 14 ms over a small document (enforced; was about 430 ms) | PAP-A-060 |
| Script time in the tab on one incoming write | 50 ms | 7 to 26 ms over a small document (enforced) | PAP-A-068 |
| p95 frame on scroll, zoom, and pan | 20 ms | 17 ms, met (was 33 to 83 ms) | PAP-A-062 |
| Panel resize step | 20 ms | 17 ms over a small document, met (was 750 ms) | PAP-A-063 |
| Time until an agent-created 200-node frame is visible (small document) | 1 s | 180 ms (enforced; was a 200-step replay) | PAP-A-064 |
| Time until an agent-created 200-node frame is visible (heavy page of the worst case) | 1 s | 106 to 146 ms (enforced) | PAP-A-068 |
| Slow tab ends on the latest version | always | no (481 of 485) | PAP-A-058 |
| `spriteRaster` of one frame, 256×256 sprite, 8 layers (p95 of 24 frames) | 33 ms | 46 ms in Node (report-only; the canvas will cache composed frames) | PAP-A-112 |
| Server time for one 200-pixel `paint` stroke on that sprite (8 layers × 24 frames) | 50 ms | 20–21 ms (enforced; was ~30 ms locally / ~95 ms on CI before PAP-A-124) | PAP-A-124 |
| WS bytes per 200-pixel stroke (the painted cel is 98 KB) | 128 KB | 96 KB (was 18.9 MB before PAP-A-123) | PAP-A-123 |
| Cached `GET /api/document` on the 15k-node worst case (per-version cache, median of 8 hits) | 25 ms | 7–8 ms (enforced; was 58 ms before PAP-A-074) | PAP-A-074 |
| 5,000-node layer tree mount script time (no >50 ms long task) | 50 ms | 13 ms, 0 long tasks (enforced) | PAP-A-085 |
| 5,000-node layer tree script time per branch collapse/expand toggle | 30 ms | 9–12 ms/toggle (enforced; was 13 ms/toggle) | PAP-A-085 |
| 5,000-node layer tree script time per single-layer rename | 30 ms | 8–9 ms/rename (enforced; was 11 ms/rename, 0 tree rebuilds) | PAP-A-085 |
| 5,000-node layer tree p95 frame time on wheel scroll | 24 ms | 17 ms p95 (enforced; 0 unchanged visible row re-renders) | PAP-A-085 |

### Measurement notes

- Snapshot compression (PAP-A-070): `/ws` previously had no permessage-deflate. On the maintainer's real workspace (17,139 nodes), compression cuts the open snapshot from 8.4 MB to 1.25 MB.
- Component master write with 1,000 instances (PAP-A-060): dropped from 2.2 s to 0.29–0.34 s, and now to 27–35 ms (enforced, <= 50 ms budget) by replacing stringify-based `jsonEqual` with structural `jsonv.Equal`, reusing unchanged instance roots and leaf copies, caching parsed leaf copy templates per master edit, journaling only changed copies, keeping `ScopeIndex` across non-structural master edits, and preparing SQLite statements in `writeJournaled`. Plain-node updates stay scoped even in documents with connectors or groups inside components/slots, `RouteConnectors` iterates indexed connectors and skips paint-only edits, and `ApplyRemote` now persists via the journaled write path instead of rewriting every row.
- Incoming write script time (PAP-A-068): 11 runs on `main` 3502274 measured 7 to 26 ms over the small document, down from about 0.1 s on the old app and 2.5 s before that (when the inspector linted the whole document on the main thread for every version).
- Agent-created 200-node frame on the heavy page (PAP-A-068): 11 runs on `main` 3502274 finished in 106 to 146 ms, down from 0.7 to 0.97 s on the old app and 25 s before that.
- Sprite `paint` stroke server time (PAP-A-124): `sprite_layer` cels are now stored one row per cel in `sprite_cels` (migration 18) while keeping `nodes.data` stripped to `cels: {}` and preserving the exact in-memory/exported document model. A paint stroke writes only the single modified cel row (~98 KB instead of rewriting the 2.4 MB layer row + WAL), cutting end-to-end stroke time from 29.8 ms to 20.6 ms (enforced, `<= 50 ms` budget) and `undo` from 13.9 ms to 6.8 ms.
- Sprite `paint` stroke wire size (PAP-A-123): sends the painted cel as a key patch instead of the whole document (18.9 MB before PAP-A-123).
- Per-version snapshot serialization cache (PAP-A-074): `server/internal/server/snapshot_cache.go` caches the serialized document JSON per `(workspace, version)` (shared across `GET /api/document` and full WebSocket `doc` messages) and caches partial page closures + serialized partial documents per `(workspace, version, sortedPages)`. On a 5,000-node Go benchmark, `docMessage` dropped from `8.79 ms/op` (259,961 allocs) to `0.070 ms/op` (37 allocs) and `partialDocMessage` from `10.79 ms/op` to `0.080 ms/op`; end-to-end `GET /api/document` on the 15k-node worst case dropped from `58.4 ms` to `7–8 ms` median (enforced, `<= 25 ms` budget).
- 5,000-node layer tree (PAP-A-085): `sameStructure` in `apps/web/src/components/frontends/layers-panel/tree-data.ts` now ignores layer names and updates cached `TreeItemData.label` entries in place (`syncTreeLabels`), keeping the `items` reference and `@ui-sdk/core` tree collection intact across renames; `computeVisibleRows` replaces per-row `visibleTreeRows` object allocations with flat index scans (O(1) when nothing is collapsed); `LayerTreeRows` isolates `useVirtualizer` inside `LayerTree` so wheel scrolling skips re-rendering `LayersPanelView`, `SectionHeader`, `Menu`, and `LayerTree`; and `LayerItem` / `LayerRow` stabilize icon elements and render only the active hide/lock icon per toggle. On a 5,000-node page in production Chromium, isolated tree mount takes `13 ms` (`0` long tasks), collapse drops to `9–12 ms/toggle`, rename to `8–9 ms/rename` (with only the 1 renamed row re-rendering), and wheel scroll holds `17 ms` p95 (`layers-5k` budgets enforced).

### How budgets are checked

Count budgets (bytes, messages, snapshots, and versions) are exact. Time budgets are relative: the suite runs the same action on a small document during the same run and checks the difference, so a slow or busy machine does not cause false failures. Agent-build times are the exception because they are absolute product limits measured as is. Created nodes stay visible while the agent outline walks them, so any extra time on the heavy page comes from the tab rendering the write.

Each budget starts as report-only (`enforce: false`). When exceeded, the runner prints `known-failing` with its ticket and the run still passes. The PR that meets a budget sets `enforce: true`, and any excess after that fails the suite. A feature that adds a hot path adds its scenario and budget in the same PR.

## The app (`apps/web`)

### Browser scenarios

The `browser` block in `packages/e2e/test/perf/perf.test.ts` opens `/w/<doc>` from `apps/web/dist/client` on both the worst case and a small document in the same run, then applies the budgets above to the difference. It is skipped when no web build is present.

| Scenario | What it measures | Budget |
|---|---|---|
| `pan-zoom` | Wheel pan and ctrl+wheel zoom on the heavy page (p95 frame) | `frameP95Ms` (enforced) |
| `panel-resize` | Five steps of dragging the first `separator` of the workspace, measured to the second animation frame | `panelResizeStepMs` (enforced) |
| `alt-measure` | With a visible node selected (`Ctrl`-click) and `Alt` held, stepping the pointer onto up to 12 other visible nodes, each step measured to the second animation frame | `altMeasureStepMs` (enforced) |
| `tab-incoming-write` | Script time in the tab from CDP metrics when another client writes one property, together with the longest task and long-task count; also checks that opening the page receives one snapshot | `tabWriteScriptMs` (enforced), `wsSnapshotsOnOpen` |
| `agent-build` | Time from an MCP `create_nodes` call for a 200-node frame until all 200 elements are in the DOM and painted, on the small document and on the heavy page | `agentNodeVisibleSmallMs` (enforced), `agentNodeVisibleMs` (enforced) |
| `layers-5k` | 5,000-node single-page layer tree: isolated tree mount script time, 6 branch collapse/expand toggles, 6 single-layer renames, and 40 wheel-scroll steps | `layers5kMountMs`, `layers5kCollapseMs`, `layers5kRenameMs`, `layers5kScrollP95Ms` (all enforced) |

The remaining scenarios in `perf.test.ts` (`ws-bytes`, `ws-open`, `server-snapshot`, `server-write`, `slow-tab`) test the server and the wire protocol.

### Local diagnostics

Two tools in `apps/web` help diagnose rendering work, though neither counts as a performance budget.

Commit-count tests in `apps/web/src/perf/*.perf.test.tsx` (run with `pnpm --filter @paprika/web test`) render the editor and the overview in jsdom on a generated N-node document and assert how many times each region commits for an action. They check that an action does not re-render regions it should not touch. Any timings they print come from jsdom and say nothing about a browser.

Opening a development build (`vite dev`) with `?perf=1` turns on `RegionProfiler` (`apps/web/src/perf`), which records each region's commits and `actualDuration` and exposes them on `window.__paprikaPerf` for reading from the console or a script. It is off in production builds, and its timings reflect a development build.

### Missing scenarios

These hot paths still have no scenario and no budget in `packages/e2e/test/perf` (rule 7(b) of [AGENTS.md](../../AGENTS.md)):

- Dragging, resizing, or rotating a selection on the heavy page
- Editing text
- Undo and redo
- Time to open the heavy page (first paint)
- Painting the WASM layer
- Overview with many projects

A change to any of these hot paths adds its scenario and budget in the same PR. The Vitest commit tests do not replace that budget.

## How to profile

### Server

Run a Go test or benchmark with `go test -cpuprofile cpu.out`, then inspect it with `go tool pprof -top cpu.out`. Alternatively, time the MCP call against the worst-case document. Report the top functions before and after your change.

### Canvas

Drive the page with Playwright using the helpers in `packages/e2e/test/perf/helpers.ts`:

- Read `Performance.getMetrics` over CDP (`ScriptDuration`, `LayoutDuration`, `RecalcStyleDuration`) before and after the gesture.
- Collect `longtask` entries with a `PerformanceObserver`.
- Record frame times with `requestAnimationFrame` deltas during wheel pan, zoom, panel drag, or an incoming write.

Include the before and after worst-case numbers in the PR description.

## WebKit and desktop app (PAP-A-140)

To cover the system WebKit engine used by the Tauri desktop app on Linux and macOS (ADR 0017), install Playwright's WebKit binary once (`pnpm --filter @paprika/e2e exec playwright install webkit`) and run:

```sh
pnpm test:parity:webkit   # DOM × WASM CPU parity (wasm.e2e.test.ts) on WebKit
pnpm test:e2e:webkit      # full E2E suite on WebKit
pnpm test:perf:webkit     # worst-case browser canvas scenarios on WebKit (report-only budgets)
```

For desktop shell startup, idle process-tree RSS, graceful shutdown (idle and with an in-flight HTTP request), WAL checkpoint verification, and bundle sizes, run:

```sh
pnpm desktop:perf                              # real Tauri shell (when built via pnpm desktop:package)
pnpm desktop:perf -- --mode=sidecar --runs=3   # sidecar lifecycle & RSS benchmark using server/bin/paprika
```

When `PAPRIKA_DESKTOP_TIMINGS=1` is set on the desktop binary, `apps/desktop/src-tauri/src/main.rs` prints `[paprika-desktop] timing server_ready_ms=...`, `window_navigate_ms=...`, and `shutdown_ms=...` lines that `apps/desktop/scripts/perf.mjs` parses into the same `scenario | budget | measured | limit | status` table and JSON report (`$PAPRIKA_DESKTOP_PERF_REPORT`).
