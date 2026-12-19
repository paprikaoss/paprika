# Baseline documentado do `pnpm check`

Registro dos runs do gate completo (`pnpm check` = build && typecheck &&
go:golden && diff de goldens && test && go:test && test:api && test:e2e).
Formato: um registro por run, mais recente primeiro.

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