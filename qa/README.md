# qa/ — Plano de Testes e Specs de Comportamento

Esta pasta concentra o trabalho de QA do Paprika: o plano de testes, o inventário de regras
de negócio extraídas da documentação e as specs BDD (Gherkin) que o tornam executável.

| Arquivo | O que é |
|---|---|
| `PLANO-DE-TESTES.md` | Plano completo: camadas, suítes RF-01…RF-12, gaps, riscos, roadmap |
| `REGRAS-EXTRAIDAS.json` | ~125 regras testáveis extraídas de `docs/en-US/*` (cada uma com área + fonte) |
| `features/*.feature` | Primeiras specs Cucumber (Gherkin pt-BR), uma por domínio prioritário |

## Como rodar o baseline existente (antes de qualquer coisa nova)

```bash
pnpm install
pnpm build        # TS + WASM + binário Go — sem dist/client os testes de browser pulam
pnpm go:build     # o harness falha alto sem server/bin/paprika
pnpm check        # build + typecheck + goldens + unit + Go + API + E2E
```

Suítes individuais: `pnpm test:api`, `pnpm test:e2e`, `pnpm test:e2e:webkit`,
`pnpm test:parity:webkit`, `pnpm test:gpu`, `pnpm test:perf`,
`PAPRIKA_TEAM=1 pnpm --filter @paprika/e2e test:team`.

Convenções de e2e que as novas specs devem herdar (ver `packages/e2e/test/harness.ts`):

- `startServer({seed,…})` sobe o binário Go em porta aleatória e importa a fixture;
  `doc()`/`version()` leem o estado externo; `stdioCommand()` dá o MCP stdio.
- Seletores: ARIA-first com nome acessível em **pt-BR** (`pinLocale`); `data-testid` só
  para overlays de canvas; nós por `[data-paprika-id]`, camadas por `[data-layer-id]`.
- Asserções assíncronas com `expect.poll`; screenshots só por env var (debug), nunca baseline.
- Agente age pelo MCP; verificação pelo DOM + estado externo. Nunca o contrário.

## Conectando o Cucumber (Fase 2 do plano)

Hoje o monorepo não tem Cucumber (grep em todos os `package.json` não achou nada).
Proposta mínima:

1. Novo workspace `packages/bdd` com `@cucumber/cucumber` + Playwright, dependente de
   `@paprika/e2e` para reutilizar `startServer`/`openSeededCanvas`/`closeSeededCanvas`.
2. `src/world.ts`: `World = { server: ExternalServer; page: Page; mcp: MCPClient }`.
3. `src/hooks.ts`: `Before` → `startServer` + abrir canvas com fixture seed;
   `After` → `closeSeededCanvas` (sem vazamento de processo/pageerror entre cenários).
4. `src/steps/` agrupado por domínio (editor, mcp, overview, histórico, sprites…).
5. Script `test:bdd` na raiz; CI como job não bloqueante no início (Fase 2 do plano).
6. Features vivem em `qa/features/` (pt-BR); steps em inglês ou pt-BR, consistente.

Regra de ouro: Cucumber cobre **comportamento de produto** (regras de negócio), não
contrato de protocolo — isso fica em `packages/e2e/test/api.test.ts`. Não duplicar.

## Instrumentação do app desktop (debug)

- `tauri.conf.json`/`Cargo.toml` não têm devtools configuradas hoje — habilitar em
  build de debug (trabalho desktop+QA, ver §4.3 do plano).
- Logs dos sidecars (`paprika serve` stderr, avisos do `paprika-render`) em arquivo.
- `pnpm desktop:perf` (já existe) + `?perf=1` no canvas web para medição.
- `PAPRIKA_E2E_SHOTS` / `PAPRIKA_HISTORY_SHOTS` para evidência de falhas gráficas.
