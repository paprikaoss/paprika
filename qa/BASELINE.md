# Baseline documentado do `pnpm check` e `pnpm test:perf`

Registro dos runs do gate completo (`pnpm check` = build && typecheck &&
go:golden && diff de goldens && test && go:test && test:api && test:e2e) e da
suíte de performance de pior caso (`pnpm test:perf`).
Formato: um registro por run, mais recente primeiro.

---

## Run de 2026-12-21 — Performance `pnpm test:perf` (v2.2.0) — VERDE (exit 0)

**Contexto**: base `qa/phase-3-coverage` @ `550448c3` (branch `qa/wave2-perf-ci`),
worktree isolado, `pnpm build` (core + web + WASM `wasm-bindgen` + servidor Go)
concluído antes do run. Node 24.22.1, pnpm 10.0.0, Go 1.25.14 (`linux/amd64`),
Playwright Chromium. Documento sintético de pior caso: **15.086 nós**, **1.000
instâncias**, **3.500 nós** na página pesada (`heavyDom`: 4.211 nós de documento /
5.775 elementos DOM).

**Resumo do Vitest**: 3 arquivos passaram (`budgets.test.ts` 5/5,
`desktop-perf.test.ts` 4/4, `perf.test.ts` 11/11) — **20/20 testes** em **53,17 s**,
**33/33 budgets `ok`** (todos enforced).

**Nota de contenção**: uma execução anterior sob contenção de CPU no mesmo host
(outros builds paralelos ativos) elevou `serverWriteMasterMs` para `86 ms`
(`85,6 ms` relativo > `50 ms`); na re-execução limpa abaixo ficou em `41 ms`
relativo (`42 ms - 1 ms`), confirmando que não há regressão no código.

| Cenário | Budget | Medido | Limite | Status |
| --- | --- | --- | --- | --- |
| `ws-bytes` | WS bytes per one-prop write | `630 B` | `<= 2048 B` | `ok` |
| `ws-bytes` | doc snapshots on open | `1` | `<= 1` | `ok` |
| `ws-open` | bytes on the wire for the snapshot on open, as % of its JSON | `9` (`505 KB / 5,93 MB`) | `<= 25` | `ok` |
| `server-snapshot` | GET `/api/document` on 15k-node worst case (cached, median of 8 hits) | `8 ms` (`cold: 12,6 ms`) | `<= 25 ms` | `ok` |
| `server-write` | server time per one-prop write (plain node) | `3 ms (4 ms - 1 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time per one-prop write on component master (1,000 instances) | `41 ms (42 ms - 1 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to create a frame with 200 children | `23 ms (30 ms - 7 ms)` | `<= 50 ms` | `ok` |
| `server-write` | server time to delete a frame with 200 children | `8 ms (11 ms - 4 ms)` | `<= 50 ms` | `ok` |
| `sprite` | `spriteRaster` of one frame, 256×256, 8 layers (p95 of 24 frames) | `9 ms` (`9,27 ms`) | `<= 33 ms` | `ok` |
| `sprite` | `spriteRaster` of one rigged frame, 8 rotated 64×64 layers on 8-bone FK (p95) | `3 ms` (`3,07 ms`) | `<= 16 ms` | `ok` |
| `sprite` | `spriteRaster` rigged with `rotationFilter: rotsprite` (p95 of 24 frames) | `6 ms` (`5,82 ms`) | `<= 24 ms` | `ok` |
| `sprite` | `spriteOnionRaster` (before=2, after=2, tinted), 256×256, 8 layers (p95) | `31 ms` (`30,53 ms`) | `<= 150 ms` | `ok` |
| `sprite` | `spriteAuditAnimation` across 24 frames, 256×256, 8 layers (median of 3) | `147 ms` (`146,73 ms`) | `<= 800 ms` | `ok` |
| `sprite` | `reframeSpriteOps` (1.5× bottom), 256×256, 8 layers × 24 frames (median of 5) | `0 ms` (`0,05 ms`) | `<= 10 ms` | `ok` |
| `sprite` | `interpolateRigOps` across 24 frames, 8-bone FK chain (median of 5) | `0 ms` (`0,07 ms`) | `<= 10 ms` | `ok` |
| `sprite` | `POST /api/sprite/import?pixelate=auto_grid` (8-frame 256×256 sheet, median of 3) | `34 ms` (`33,96 ms`) | `<= 150 ms` | `ok` |
| `sprite` | server time for one 200-pixel paint stroke, 256×256, 8 layers × 24 frames | `18 ms` (`18,07 ms`) | `<= 50 ms` | `ok` |
| `sprite` | WS bytes per 200-pixel paint stroke (painted cel 98 KB) | `98609 B` | `<= 131072 B` | `ok` |
| `sprite` | pixel edit mode: first pixel of a stroke (`frameComposer`), 256×256, 8 layers | `3 ms` (`3,30 ms`) | `<= 50 ms` | `ok` |
| `sprite` | pixel edit mode: one `pointermove` of a 200-pixel stroke (p95) | `0 ms` (`0,06 ms`) | `<= 4 ms` | `ok` |
| `sprite` | server time for one palette color change, 256×256, 8 layers × 24 frames | `7 ms` (`6,79 ms`) | `<= 50 ms` | `ok` |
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
| `layers-5k` | 5,000-node layer tree script time per branch collapse/expand toggle | `14 ms` (`13,8 ms`) | `<= 30 ms` | `ok` |
| `layers-5k` | 5,000-node layer tree script time per single-layer rename | `9 ms` (`9,3 ms`) | `<= 30 ms` | `ok` |

**Como reproduzir**:

```bash
pnpm build
PAPRIKA_PERF_REPORT=/tmp/paprika-perf-report.json pnpm test:perf
```

---

## Run de 2026-12-19 — VERDE (exit 0)

**Contexto**: branch `qa/test-plan` @ `3e980d2a`, worktree limpo
`paprika-baseline` (HEAD detached, isola o WIP de design-system do checkout
principal), `pnpm install --frozen-lockfile` em 499 ms (store compartilhado).
Node 24.22.1, pnpm 10.0.0, Go 1.25.14, Chromium/WebKit do Playwright instalados.

**Observação de infra**: a 1ª tentativa falhou no build web porque
`CARGO_TARGET_DIR` compartilhado incompatibiliza o `crates/render/build.mjs`
(ele hardcodeia `crates/render/target/`). Solução: symlink
`paprika-baseline/crates/render/target` → target do checkout principal (cargo
serializa acesso por lock). Nunca usar a env var com este repo.

**Resultados por etapa** (todas ✓):

| Etapa | Resultado |
| --- | --- |
| `pnpm build` | ✓ core (tsc), web (vite + WASM `wasm-bindgen` + sidecar `paprika-render`), `go:build` |
| `pnpm typecheck` | ✓ (`pnpm -r`, inclui `packages/e2e` e `packages/bdd`) |
| `pnpm go:golden` + `git diff --exit-code` | ✓ goldens em dia (sem diff em `server/internal/core/testdata`, `server/contract`) |
| `pnpm test` (unitários) | ✓ packages/core: 57 arquivos / 649 testes (1.79 s); apps/web: 210 arquivos / 2.513 testes (27.26 s) |
| `pnpm go:test` | ✓ 21 pacotes `ok`, 0 `FAIL` (mais lentos: internal/server 35.5 s, internal/core 18.6 s, internal/vision 12.8 s) |
| `pnpm test:api` | ✓ 1 arquivo / 105 testes |
| `pnpm test:e2e` | ✓ 56 arquivos / 311 testes (70.06 s, tests 93%) |

**Flakiness**: nenhuma observada — run único 100% verde. Flakiness real exige
runs repetidos; pendência registrada (Fase 1.1 do plano).

**Logs**: `~/.hermes/profiles/qa/cache/scratch/baseline-check2.log`
(a 1ª tentativa, `baseline-check.log`, falhou no build web — ver observação).

**Como reproduzir**:

```bash
cd ~/workspace/pessoal/paprika
git worktree add --detach ../paprika-baseline <commit>
cd ../paprika-baseline
ln -s ~/workspace/pessoal/paprika/crates/render/target crates/render/target
pnpm install --frozen-lockfile
pnpm check   # ~4 min nesta máquina
git worktree remove ../paprika-baseline --force
```