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

**Baseline documentado**: `qa/BASELINE.md` — run de 2026-12-19 **verde**
(exit 0): unit 3.162 testes, go 21 pacotes, API 105, E2E 56 arquivos/311
testes em 70 s. Inclui a pegadinha do `CARGO_TARGET_DIR` com o
`crates/render/build.mjs` e o comando de reprodução em worktree.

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

## Camada Cucumber (`packages/bdd`) — implementada e validada

Specs executáveis vivem em `qa/features/` (Gherkin pt-BR); o runner é o
`@paprika/bdd` (cucumber-js 13 + tsx), reaproveitando o harness de `packages/e2e`
por import relativo — sem duplicar `startServer`/`openSeededCanvas`.
Validado em 2026-12-19: 9/9 cenários `@smoke` verdes (72/72 passos, ~5 s),
`typecheck` limpo, zero processos/dirs órfãos após o run.

```bash
pnpm test:bdd                                              # tudo, exceto @todo/@todo-ui
pnpm --filter @paprika/bdd test -- --tags "@smoke"        # só smoke
pnpm --filter @paprika/bdd exec cucumber-js --dry-run --tags "not @todo"   # valida wire/step match
```

Estrutura:

| Arquivo | Papel |
|---|---|
| `cucumber.mjs` | Config: paths → `qa/features`, format `progress` |
| `src/world.ts` | `PaprikaWorld`: sessão (servidor+browser), clientes MCP, `data` por cenário |
| `src/hooks.ts` | `Before` → `openSeededCanvas("paprika-bdd-")`; `After` → `closeSeededCanvas` |
| `src/steps/overview.ts` | Steps da tela de overview (abrir, F2, Delete confirmado por nome, 409, import atômico) |
| `src/steps/mcp.ts` | Steps do agente MCP (create_nodes, batch/undo via `step_history`, escada de `get_document_outline`) |

Tags: `@smoke` = executável hoje; `@todo` = feature ainda sem steps;
`@todo-ui` = depende de seletores de UI/presença ainda não mapeados.
Cenários `@todo*` ficam fora do `pnpm test:bdd` até terem steps — nunca viram
teste "falando em verde".

Pegadinhas já resolvidas (não reintroduzir):

1. O cucumber-js carrega step definitions via `require()` (CJS) e o vitest
   recusa `require()`. Por isso `seededCanvas.ts` entra por **dynamic import()**
   em `hooks.ts`/`steps/mcp.ts` — mantém o harness reutilizável sem cópia.
2. Em Cucumber Expression `/` é separador de alternância: steps com URL
   (`/api/...`, `/w/<id>`) usam **regex literal**, não string.
3. Keywords pt-BR exigem acento (`Cenário`, não `Cenario`) — sem acento o
   Gherkin rejeita como keyword desconhecida.
4. **`setWorldConstructor(PaprikaWorld)` é obrigatório** em `hooks.ts`: sem ele o
   cucumber-js usa a `World` padrão e `this.session`/`this.page`/`this.url` ficam
   `undefined` nos steps (falha silenciosa por scenario, não erro de hook).
5. Step com `{string}`/`{int}` na feature **precisa declarar o parâmetro** na
   assinatura — cucumber valida aridade na chamada ("function has 0 arguments,
   should have 1"), não no carregamento.
6. Import relativo de `seededCanvas.ts` a partir de `src/steps/` sobe **três**
   níveis (`../../../e2e/...`); de `src/` sobe dois (`../../e2e/...`).
7. `packages/bdd/tsconfig.json` não define `rootDir` (imports cross-package o
   violariam) e fixa `"types": ["node"]` — sem isso `process`/`import.meta.dirname`
   não resolvem nos arquivos do `packages/e2e` importados.
8. O `After` envolve `closeSeededCanvas` em try/catch com `console.error`: se o
   cleanup falhar, servers/browser órfãos com pipes abertos **mantêm o processo do
   cucumber vivo e o run "trava" ao terminar** (síntoma: exit code nunca chega,
   sem output). Nunca engolir a falha em silêncio.
9. A fixture `demo.paprika.json` semeia o workspace **"Demo Paprika"** (não
   "Demo"); o card é `[data-workspace-id="<id>"]` com botão de nome acessível
   dentro — focar/clique sempre escopados pelo card (padrão de
   `canvas.e2e.test.ts`). Após cancelar um diálogo, refocar o card antes do
   próximo Delete.

Regra de ouro: Cucumber cobre **comportamento de produto** (regras de negócio), não
contrato de protocolo — isso fica em `packages/e2e/test/api.test.ts`. Não duplicar.

## Divergências docs↔código (achados de QA, 2026-12-18)

1. **Abrir workspace no overview**: `docs/en-US/canvas.md:15` diz "Click a card to
   select it, or double-click (or press Enter) to open", mas o comportamento atual
   (`canvas.e2e.test.ts:1138`) abre com **um clique**. As specs seguem o
   comportamento observável; a doc precisa de correção.
2. **Undo de passo de agente**: Ctrl+Z do humano não desfaz passo de agente (RF-02,
   `docs/en-US/canvas.md:80`). A regra "batch = um único passo de undo" é verificada
   via `step_history` (undo do próprio agente), não via Ctrl+Z do humano.

## Instrumentação do app desktop (debug)

Runbook completo em **`qa/DESKTOP-QA.md`** (Fase 3, 2026-12-19). Resumo:

- Devtools: comportamento padrão do Tauri v2 — builds **debug** têm inspetor do
  webview (WebKitGTK/Safari/WebView2 conforme o SO); release exigiria a feature
  `tauri/devtools`, não habilitada no repo. Pendente de verificação em execução
  real por SO (anotar no DESKTOP-QA.md §2).
- Logs dos sidecars: o desktop pipa stdout/stderr do servidor — rodar o binário
  a partir de um terminal para capturar; `PAPRIKA_DESKTOP_TIMINGS=1` emite
  `shutdown_ms`/`server_ready_ms`/`window_navigate_ms` no stderr.
- Matriz de renderizadores (RF-12): WASM (`build.mjs` → `apps/web/src/wasm`)
  vs sidecar nativo `paprika-render` (feature `native-gpu`, via `PAPRIKA_RENDER`)
  vs GPU no browser (`native-gpu.ts`, WIP de outro agente).
- Segurança de acesso/CLI: backup/restore **automatizados** (`seguranca-cli.feature`,
  `@cli @smoke`); login/TOTP/setup-link/key-file especificados
  (`seguranca-acesso.feature`, `@todo`) com procedimento manual em DESKTOP-QA.md §4.
- `pnpm desktop:perf` (já existe) + `?perf=1` no canvas web para medição.
- `PAPRIKA_E2E_SHOTS` / `PAPRIKA_HISTORY_SHOTS` para evidência de falhas gráficas.
