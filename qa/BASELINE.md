# Documented Baseline for `pnpm check` and `pnpm test:perf`

Log of runs of the full verification gate (`pnpm check` = build && typecheck &&
go:golden && golden diff && test && go:test && test:api && test:e2e) and the
worst-case performance suite (`pnpm test:perf`).
Format: one entry per run, newest first.

---

## Run of 2026-12-30 — Performance `pnpm test:perf` (v2.4.1, post-PR #758) — GREEN (exit 0)

**Context**: base `origin/main` @ `baae60b6` (tag `v2.4.1`, branch
`qa/wave6-integration`), isolated worktree, clean `pnpm build` (core + web +
WASM `wasm-bindgen` + `paprika-render` sidecar + Go server) completed before the
run. Node 24.22.1, pnpm 10.0.0, Go 1.25.14 (`linux/amd64`), Playwright Chromium.
Synthetic worst-case document: **15,086 nodes**, **1,000 instances**, **3,500
nodes** on the heavy page (`heavyDom`: 4,211 document nodes / 5,775 DOM
elements).

**Vitest summary**: 3 files passed (`budgets.test.ts` 5/5,
`desktop-perf.test.ts` 4/4, `perf.test.ts` 12/12) — **21/21 tests** in
**52.56 s**, **35/35 budgets `ok`** (all enforced, including the 2 v2.3/v2.4
batch budgets `serverApplyBatch200Ms` and `serverDryRun200Ms`).

**PR #758 gains vs v2.2.0 baseline**: `serverWriteMasterMs` dropped from `41 ms`
to **`21 ms`** relative (`22.3 - 1.2 ms`), `serverCreate200Ms` dropped from
`23 ms` to **`0 ms`** relative (`6.8 - 6.8 ms`), `serverSnapshotCachedMs` stayed
fast at **`7.6 ms`** (`cold: 10.9 ms`), new `serverApplyBatch200Ms` and
`serverDryRun200Ms` measured **`2 ms`** relative each, and `layers-5k` mount /
collapse / rename improved to **`2 ms` / `5 ms` / `2.8 ms`**.

**Contention note**: the first run immediately after sibling worktree teardown
had transient host jitter on two server timings (`serverSnapshotCachedMs`
`27.1 ms > 25 ms`, `serverWriteMasterMs` `51.4 ms > 50 ms`); the immediate clean
re-run below passed all 35/35 budgets with wide headroom (`7.6 ms` and
`21.2 ms`).

| Scenario | Budget | Measured | Limit | Status |
| --- | --- | --- | --- | --- |
| `ws-bytes` | WS bytes per one-prop write | `630 B` | `<= 2048 B` | `ok` |
| `ws-bytes` | doc snapshots on open | `1` | `<= 1` | `ok` |
| `ws-open` | bytes on the wire for the snapshot on open, as % of its JSON | `9` (`505 KB / 5.93 MB`) | `<= 25` | `ok` |
| `server-snapshot` | GET `/api/document` on 15k-node worst case (cached, median of 8 hits) | `7.6 ms` (`cold: 10.9 ms`) | `<= 25 ms` | `ok` |
| `server-write` | server time per one-prop write (plain node) | `1 ms (2.5 - 1.2 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time per one-prop write on component master (1,000 instances) | `21 ms (22.3 - 1.2 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to create a frame with 200 children | `0 ms (6.8 - 6.8 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to delete a frame with 200 children | `6 ms (9.0 - 3.2 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time for `apply_ops` batch (200 ops with `$ref`) | `2 ms (8.6 - 7.0 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time for `apply_ops` `dryRun` (200 ops via COW) | `2 ms (6.3 - 4.6 ms)` | `<= 30 ms` | `ok` |
| `sprite` | `spriteRaster` of one frame, 256×256, 8 layers (p95 of 24 frames) | `6.13 ms` | `<= 33 ms` | `ok` |
| `sprite` | `spriteRaster` of one rigged frame, 8 rotated 64×64 layers on 8-bone FK (p95) | `2.37 ms` | `<= 16 ms` | `ok` |
| `sprite` | `spriteRaster` rigged with `rotationFilter: rotsprite` (p95 of 24 frames) | `5.59 ms` | `<= 24 ms` | `ok` |
| `sprite` | `spriteOnionRaster` (before=2, after=2, tinted), 256×256, 8 layers (p95) | `31.37 ms` | `<= 150 ms` | `ok` |
| `sprite` | `spriteAuditAnimation` across 24 frames, 256×256, 8 layers (median of 3) | `142.30 ms` | `<= 800 ms` | `ok` |
| `sprite` | `reframeSpriteOps` (1.5× bottom), 256×256, 8 layers × 24 frames (median of 5) | `0.07 ms` | `<= 10 ms` | `ok` |
| `sprite` | `interpolateRigOps` across 24 frames, 8-bone FK chain (median of 5) | `0.07 ms` | `<= 10 ms` | `ok` |
| `sprite` | `POST /api/sprite/import?pixelate=auto_grid` (8-frame 256×256 sheet, median of 3) | `31.62 ms` | `<= 150 ms` | `ok` |
| `sprite` | server time for one 200-pixel paint stroke, 256×256, 8 layers × 24 frames | `11.93 ms` | `<= 50 ms` | `ok` |
| `sprite` | WS bytes per 200-pixel paint stroke (painted cel 98 KB) | `98609 B` | `<= 131072 B` | `ok` |
| `sprite` | pixel edit mode: first pixel of a stroke (`frameComposer`), 256×256, 8 layers | `3.36 ms` | `<= 50 ms` | `ok` |
| `sprite` | pixel edit mode: one `pointermove` of a 200-pixel stroke (p95) | `0.04 ms` | `<= 4 ms` | `ok` |
| `sprite` | server time for one palette color change, 256×256, 8 layers × 24 frames | `6.08 ms` | `<= 50 ms` | `ok` |
| `sprite` | WS bytes of the delta of one palette color change (sprite node only) | `1354 B` | `<= 16384 B` | `ok` |
| `slow-tab` | slow tab: versions behind after the last write (`150/150`) | `0` | `<= 0` | `ok` |
| `pan-zoom` | p95 frame on wheel pan and zoom | `0 ms (16.8 - 16.8 ms)` | `<= 20 ms` | `ok` |
| `tab-incoming-write` | script time in the tab on one incoming write | `7 ms (19.0 - 12.0 ms)` | `<= 50 ms` | `ok` |
| `panel-resize` | panel resize step | `0 ms (49.9 - 50.1 ms)` | `<= 20 ms` | `ok` |
| `alt-measure` | Alt measure step onto a new node | `0 ms (48.2 - 48.7 ms)` | `<= 20 ms` | `ok` |
| `agent-build` | time until an agent-created 200-node frame is visible (small document) | `33 ms` | `<= 1000 ms` | `ok` |
| `agent-build` | time until an agent-created 200-node frame is visible (heavy page) | `86 ms` | `<= 1000 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree p95 frame time on wheel scroll | `17 ms` | `<= 24 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree mount script time (no >50 ms long task) | `2 ms` (`0` long tasks) | `<= 50 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree script time per branch collapse/expand toggle | `5 ms` | `<= 30 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree script time per single-layer rename | `2.80 ms` | `<= 30 ms` | `ok` |

**How to reproduce**:

```bash
pnpm build
PAPRIKA_PERF_REPORT=/tmp/paprika-perf-report.json pnpm test:perf
```

---

## Run of 2026-12-21 — Performance `pnpm test:perf` (v2.2.0) — GREEN (exit 0)

**Context**: base `qa/phase-3-coverage` @ `550448c3` (branch `qa/wave2-perf-ci`),
isolated worktree, `pnpm build` (core + web + WASM `wasm-bindgen` + Go server)
completed before the run. Node 24.22.1, pnpm 10.0.0, Go 1.25.14 (`linux/amd64`),
Playwright Chromium. Synthetic worst-case document: **15,086 nodes**, **1,000
instances**, **3,500 nodes** on the heavy page (`heavyDom`: 4,211 document nodes /
5,775 DOM elements).

**Vitest summary**: 3 files passed (`budgets.test.ts` 5/5,
`desktop-perf.test.ts` 4/4, `perf.test.ts` 11/11) — **20/20 tests** in **53.17 s**,
**33/33 budgets `ok`** (all enforced).

**Contention note**: an earlier run under CPU contention on the same host
(other parallel builds running) pushed `serverWriteMasterMs` to `86 ms`
(`85.6 ms` relative > `50 ms`); on the clean re-run below it dropped to `41 ms`
relative (`42 ms - 1 ms`), confirming there is no code regression.

| Scenario | Budget | Measured | Limit | Status |
| --- | --- | --- | --- | --- |
| `ws-bytes` | WS bytes per one-prop write | `630 B` | `<= 2048 B` | `ok` |
| `ws-bytes` | doc snapshots on open | `1` | `<= 1` | `ok` |
| `ws-open` | bytes on the wire for the snapshot on open, as % of its JSON | `9` (`505 KB / 5.93 MB`) | `<= 25` | `ok` |
| `server-snapshot` | GET `/api/document` on 15k-node worst case (cached, median of 8 hits) | `8 ms` (`cold: 12.6 ms`) | `<= 25 ms` | `ok` |
| `server-write` | server time per one-prop write (plain node) | `3 ms (4 ms - 1 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time per one-prop write on component master (1,000 instances) | `41 ms (42 ms - 1 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to create a frame with 200 children | `23 ms (30 ms - 7 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to delete a frame with 200 children | `8 ms (11 ms - 4 ms)` | `<= 50 ms` | `ok` |
| `sprite` | `spriteRaster` of one frame, 256×256, 8 layers (p95 of 24 frames) | `9 ms` (`9.27 ms`) | `<= 33 ms` | `ok` |
| `sprite` | `spriteRaster` of one rigged frame, 8 rotated 64×64 layers on 8-bone FK (p95) | `3 ms` (`3.07 ms`) | `<= 16 ms` | `ok` |
| `sprite` | `spriteRaster` rigged with `rotationFilter: rotsprite` (p95 of 24 frames) | `6 ms` (`5.82 ms`) | `<= 24 ms` | `ok` |
| `sprite` | `spriteOnionRaster` (before=2, after=2, tinted), 256×256, 8 layers (p95) | `31 ms` (`30.53 ms`) | `<= 150 ms` | `ok` |
| `sprite` | `spriteAuditAnimation` across 24 frames, 256×256, 8 layers (median of 3) | `147 ms` (`146.73 ms`) | `<= 800 ms` | `ok` |
| `sprite` | `reframeSpriteOps` (1.5× bottom), 256×256, 8 layers × 24 frames (median of 5) | `0 ms` (`0.05 ms`) | `<= 10 ms` | `ok` |
| `sprite` | `interpolateRigOps` across 24 frames, 8-bone FK chain (median of 5) | `0 ms` (`0.07 ms`) | `<= 10 ms` | `ok` |
| `sprite` | `POST /api/sprite/import?pixelate=auto_grid` (8-frame 256×256 sheet, median of 3) | `34 ms` (`33.96 ms`) | `<= 150 ms` | `ok` |
| `sprite` | server time for one 200-pixel paint stroke, 256×256, 8 layers × 24 frames | `18 ms` (`18.07 ms`) | `<= 50 ms` | `ok` |
| `sprite` | WS bytes per 200-pixel paint stroke (painted cel 98 KB) | `98609 B` | `<= 131072 B` | `ok` |
| `sprite` | pixel edit mode: first pixel of a stroke (`frameComposer`), 256×256, 8 layers | `3 ms` (`3.30 ms`) | `<= 50 ms` | `ok` |
| `sprite` | pixel edit mode: one `pointermove` of a 200-pixel stroke (p95) | `0 ms` (`0.06 ms`) | `<= 4 ms` | `ok` |
| `sprite` | server time for one palette color change, 256×256, 8 layers × 24 frames | `7 ms` (`6.79 ms`) | `<= 50 ms` | `ok` |
| `sprite` | WS bytes of the delta of one palette color change (sprite node only) | `1354 B` | `<= 16384 B` | `ok` |
| `slow-tab` | slow tab: versions behind after the last write (`150/150`) | `0` | `<= 0` | `ok` |
| `pan-zoom` | p95 frame on wheel pan and zoom | `0 ms (17 ms - 17 ms)` | `<= 20 ms` | `ok` |
| `tab-incoming-write` | script time in the tab on one incoming write | `8 ms (26 ms - 18 ms)` | `<= 50 ms` | `ok` |
| `panel-resize` | panel resize step | `0 ms (50 ms - 50 ms)` | `<= 20 ms` | `ok` |
| `alt-measure` | Alt measure step onto a new node | `0 ms (48 ms - 49 ms)` | `<= 20 ms` | `ok` |
| `agent-build` | time until an agent-created 200-node frame is visible (small document) | `30 ms` | `<= 1000 ms` | `ok` |
| `agent-build` | time until an agent-created 200-node frame is visible (heavy page) | `66 ms` | `<= 1000 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree p95 frame time on wheel scroll | `17 ms` | `<= 24 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree mount script time (no >50 ms long task) | `16 ms` (`0` long tasks) | `<= 50 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree script time per branch collapse/expand toggle | `14 ms` (`13.8 ms`) | `<= 30 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree script time per single-layer rename | `9 ms` (`9.3 ms`) | `<= 30 ms` | `ok` |

**How to reproduce**:

```bash
pnpm build
PAPRIKA_PERF_REPORT=/tmp/paprika-perf-report.json pnpm test:perf
```

---

## Run of 2026-12-19 — GREEN (exit 0)

**Context**: branch `qa/test-plan` @ `3e980d2a`, clean worktree
`paprika-baseline` (detached HEAD, isolates design-system WIP from the main
checkout), `pnpm install --frozen-lockfile` in 499 ms (shared store).
Node 24.22.1, pnpm 10.0.0, Go 1.25.14, Playwright Chromium/WebKit installed.

**Infra note**: the 1st attempt failed during the web build because a shared
`CARGO_TARGET_DIR` is incompatible with `crates/render/build.mjs`
(it hardcodes `crates/render/target/`). Workaround: symlink
`paprika-baseline/crates/render/target` → the main checkout's target (Cargo
serializes access via lock). Never use the env var with this repo.

**Results by step** (all ✓):

| Step | Result |
| --- | --- |
| `pnpm build` | ✓ core (tsc), web (vite + WASM `wasm-bindgen` + `paprika-render` sidecar), `go:build` |
| `pnpm typecheck` | ✓ (`pnpm -r`, includes `packages/e2e` and `packages/bdd`) |
| `pnpm go:golden` + `git diff --exit-code` | ✓ goldens up to date (no diff in `server/internal/core/testdata`, `server/contract`) |
| `pnpm test` (unit tests) | ✓ packages/core: 57 files / 649 tests (1.79 s); apps/web: 210 files / 2,513 tests (27.26 s) |
| `pnpm go:test` | ✓ 21 packages `ok`, 0 `FAIL` (slowest: internal/server 35.5 s, internal/core 18.6 s, internal/vision 12.8 s) |
| `pnpm test:api` | ✓ 1 file / 105 tests |
| `pnpm test:e2e` | ✓ 56 files / 311 tests (70.06 s, tests 93%) |

**Flakiness**: none observed — single run 100% green. True flakiness requires
repeated runs; tracked as pending (Phase 1.1 of the test plan).

**Logs**: `~/.hermes/profiles/qa/cache/scratch/baseline-check2.log`
(the 1st attempt, `baseline-check.log`, failed during the web build — see note).

**How to reproduce**:

```bash
cd ~/workspace/pessoal/paprika
git worktree add --detach ../paprika-baseline <commit>
cd ../paprika-baseline
ln -s ~/workspace/pessoal/paprika/crates/render/target crates/render/target
pnpm install --frozen-lockfile
pnpm check   # ~4 min on this machine
git worktree remove ../paprika-baseline --force
```
