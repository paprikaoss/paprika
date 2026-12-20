# Desempenho

> English: [docs/en-US/performance.md](../en-US/performance.md)

O Paprika mede desempenho em um workspace de tamanho real para evitar regressões fora do demo pequeno. As regras estão na regra 7 do [AGENTS.md](../../AGENTS.md), e o trabalho para colocar cada métrica dentro do orçamento está na seção W do [backlog](backlog.md).

## Rodar a suíte

```sh
pnpm build
pnpm test:perf
```

Os cenários de navegador precisam do build da web (`apps/web/dist/client`) e do Chromium do Playwright (veja [desenvolvimento](desenvolvimento.md), ou aponte `PAPRIKA_CHROMIUM` para outro executável do Chrome). Sem o build da web, só os cenários do servidor rodam.

A execução imprime uma tabela `cenário | orçamento | medido | limite | status` e grava os mesmos dados em JSON em `$PAPRIKA_PERF_REPORT`. Por padrão, o arquivo salvo é `report.json` dentro de um diretório novo `paprika-perf-report-*` na pasta temporária do sistema, e o caminho aparece na saída. A suíte de desempenho não faz parte do `pnpm check`.

## Pior caso

O perfil de pior caso parte do workspace real do mantenedor (14.752 nós, 7,2 MB, main `17c9fac`). A suíte nunca usa esse export privado; em vez disso, `packages/e2e/test/perf/synthetic.ts` monta um documento sintético determinístico com a mesma forma:

- Cerca de 15.000 nós distribuídos em 7 páginas
- Uma página pesada aberta primeiro, com cerca de 3.500 nós feitos de frames aninhados com auto-layout e bordas, textos, paths e elipses
- 1.000 instâncias de componente
- Vários agentes escrevendo ao mesmo tempo
- Uma aba lenta (um consumidor do WebSocket que para de ler)

## Orçamentos

Todos os limites ficam em `packages/e2e/test/perf/budgets.ts`.

| Orçamento | Limite | Hoje | Ticket |
|---|---|---|---|
| Bytes no WS por escrita de 1 prop | 2 KB | 608 B (exigido; eram 7,23 MB) | PAP-A-057 |
| Snapshots do documento ao abrir | 1 | 1 (exigido; eram 2) | PAP-A-057 |
| Bytes no fio do snapshot de abertura, em % do JSON | 25% | 9% no pior caso (exigido; era 100%) | PAP-A-070 |
| Tempo do servidor por escrita de 1 prop (nó comum) | 50 ms | 2 a 7 ms acima de um documento pequeno (exigido; era 1,08 s) | PAP-A-060 |
| Tempo do servidor por escrita de 1 prop em um componente-mestre com 1.000 instâncias | 50 ms | 27 a 35 ms acima de um documento pequeno (exigido; era 0,29 a 0,34 s / 2,2 s) | PAP-A-060 |
| Tempo do servidor para criar um frame com 200 filhos | 50 ms | 23 ms acima de um documento pequeno (exigido; era cerca de 450 ms) | PAP-A-060 |
| Tempo do servidor para apagar um frame com 200 filhos | 50 ms | 8 a 14 ms acima de um documento pequeno (exigido; era cerca de 430 ms) | PAP-A-060 |
| Tempo de script na aba numa escrita recebida | 50 ms | 7 a 26 ms acima do documento pequeno (exigido) | PAP-A-068 |
| Quadro p95 em scroll, zoom e pan | 20 ms | 17 ms, cumprido (era 33 a 83 ms) | PAP-A-062 |
| Passo de redimensionar painel | 20 ms | 17 ms acima do documento pequeno, cumprido (era 750 ms) | PAP-A-063 |
| Tempo até um frame de 200 nós criado pelo agente ficar visível (documento pequeno) | 1 s | 180 ms (exigido; era um replay de 200 passos) | PAP-A-064 |
| Tempo até um frame de 200 nós criado pelo agente ficar visível (página pesada do pior caso) | 1 s | 106 a 146 ms (exigido) | PAP-A-068 |
| A aba lenta termina sempre na última versão | sempre | não (481 de 485) | PAP-A-058 |
| `spriteRaster` de um frame, sprite 256×256, 8 camadas (p95 de 24 frames) | 33 ms | 46 ms no Node (só relatório; o canvas vai guardar os frames compostos) | PAP-A-112 |
| Tempo do servidor para um traço `paint` de 200 pixels nesse sprite (8 camadas × 24 frames) | 50 ms | 20–21 ms (exigido; era ~30 ms localmente / ~95 ms na CI antes do PAP-A-124) | PAP-A-124 |
| Bytes no WS por traço de 200 pixels (o cel pintado tem 98 KB) | 128 KB | 96 KB (eram 18,9 MB antes do PAP-A-123) | PAP-A-123 |
| `GET /api/document` cacheado no pior caso de 15k nós (cache por versão, mediana de 8 hits) | 25 ms | 7–8 ms (exigido; era 58 ms antes do PAP-A-074) | PAP-A-074 |
| Tempo de script ao montar a árvore de camadas de 5.000 nós (sem long task >50 ms) | 50 ms | 13 ms, 0 long tasks (exigido) | PAP-A-085 |
| Tempo de script por alternância de colapso/expansão na árvore de 5.000 nós | 30 ms | 9–12 ms/toggle (exigido; era 13 ms/toggle) | PAP-A-085 |
| Tempo de script por renomeação de 1 camada na árvore de 5.000 nós | 30 ms | 8–9 ms/rename (exigido; era 11 ms/rename, 0 reconstruções da árvore) | PAP-A-085 |
| Quadro p95 no scroll com roda na árvore de camadas de 5.000 nós | 24 ms | 17 ms p95 (exigido; 0 re-renderizações de linhas visíveis inalteradas) | PAP-A-085 |

### Notas das medições

- Compressão do snapshot (PAP-A-070): o `/ws` antes não tinha permessage-deflate. No workspace real do mantenedor (17.139 nós), a compressão reduz o snapshot de abertura de 8,4 MB para 1,25 MB.
- Escrita em componente-mestre com 1.000 instâncias (PAP-A-060): caiu de 2,2 s para 0,29–0,34 s, e agora para 27–35 ms (exigido, orçamento <= 50 ms) trocando `jsonEqual` via `Stringify` por `jsonv.Equal` estrutural, reaproveitando raízes e cópias-folha intactas, cacheando o template validado de folhas alteradas por edição do mestre, registrando no journal apenas as cópias alteradas, preservando o `ScopeIndex` em edições não estruturais do mestre e usando statements preparados do SQLite em `writeJournaled`. Edições de nós comuns permanecem escopadas mesmo em documentos com conectores ou grupos dentro de componentes/slots, `RouteConnectors` percorre apenas os conectores indexados e pula edições só de pintura, e `ApplyRemote` passou a persistir pelo caminho de journal em vez de regravar todas as linhas.
- Tempo de script numa escrita recebida (PAP-A-068): 11 execuções na `main` 3502274 ficaram entre 7 e 26 ms acima do documento pequeno, abaixo de cerca de 0,1 s no app antigo e de 2,5 s antes disso (quando o inspetor rodava o lint do documento inteiro na thread principal a cada versão).
- Frame de 200 nós criado pelo agente na página pesada (PAP-A-068): 11 execuções na `main` 3502274 levaram de 106 a 146 ms, abaixo dos 0,7 a 0,97 s no app antigo e dos 25 s antes disso.
- Tempo do servidor num traço `paint` no sprite (PAP-A-124): os cels de `sprite_layer` agora ficam em uma linha por cel na tabela `sprite_cels` (migração 18), mantendo `nodes.data` enxuto com `cels: {}` e preservando exatamente o mesmo modelo em memória e nos exports. Um traço grava apenas a única linha do cel alterado (~98 KB em vez de regravar a linha inteira de 2,4 MB da camada + WAL), reduzindo o tempo ponta a ponta de 29,8 ms para 20,6 ms (exigido, orçamento `<= 50 ms`) e o `undo` de 13,9 ms para 6,8 ms.
- Bytes no WS por traço `paint` (PAP-A-123): envia o cel pintado como patch por chave em vez do documento inteiro (18,9 MB antes do PAP-A-123).
- Cache de serialização do snapshot por versão (PAP-A-074): `server/internal/server/snapshot_cache.go` guarda o JSON serializado do documento por `(workspace, version)` (compartilhado entre `GET /api/document` e mensagens `doc` completas do WebSocket) e guarda fechamentos parciais de página + JSON parcial por `(workspace, version, sortedPages)`. No benchmark Go de 5.000 nós, `docMessage` caiu de `8,79 ms/op` (259.961 alocações) para `0,070 ms/op` (37 alocações) e `partialDocMessage` de `10,79 ms/op` para `0,080 ms/op`; ponta a ponta, `GET /api/document` no pior caso de 15k nós caiu de `58,4 ms` para `7–8 ms` de mediana (exigido, orçamento `<= 25 ms`).
- Árvore de camadas de 5.000 nós (PAP-A-085): `sameStructure` em `apps/web/src/components/frontends/layers-panel/tree-data.ts` ignora nomes de camadas e atualiza `TreeItemData.label` in-place (`syncTreeLabels`), preservando a referência de `items` e a coleção do `@ui-sdk/core` em renomeações; `computeVisibleRows` substitui as alocações por nó de `visibleTreeRows` por índices planos (O(1) quando nada está recolhido); `LayerTreeRows` isola `useVirtualizer` dentro de `LayerTree` para o scroll não re-renderizar `LayersPanelView`, `SectionHeader`, `Menu` nem `LayerTree`; e `LayerItem` / `LayerRow` estabilizam os elementos de ícone e renderizam apenas o ícone ativo de cada toggle. Numa página de 5.000 nós no Chromium em produção, o mount isolado da árvore leva `13 ms` (`0` long tasks), o colapso cai para `9–12 ms/toggle`, a renomeação para `8–9 ms/rename` (re-renderizando apenas a 1 linha alterada) e o scroll mantém `17 ms` p95 (orçamentos `layers-5k` exigidos).

### Como os orçamentos funcionam

Os orçamentos de contagem (bytes, mensagens, snapshots e versões) são exatos. Os de tempo são relativos: a suíte mede a mesma ação num documento pequeno na mesma execução e aplica o orçamento à diferença, para que uma máquina lenta ou ocupada não cause falhas falsas. Os tempos de montagem do agente são a exceção, pois são limites absolutos de produto medidos como estão. Os nós criados permanecem visíveis enquanto o contorno do agente os percorre, então o tempo extra na página pesada vem da aba renderizando a escrita.

Cada orçamento começa apenas como relatório (`enforce: false`). Quando é ultrapassado, a suíte imprime `known-failing` com o ticket e continua passando. O PR que cumpre um orçamento muda `enforce` para `true`, e qualquer excesso posterior reprova a suíte. Uma feature que adiciona um caminho quente precisa incluir seu cenário e seu orçamento no mesmo PR.

## O app (`apps/web`)

### Cenários de navegador

O bloco `browser` de `packages/e2e/test/perf/perf.test.ts` abre `/w/<doc>` a partir de `apps/web/dist/client` no pior caso e num documento pequeno na mesma execução e aplica os orçamentos acima à diferença. Ele é pulado quando não há build web.

| Cenário | O que mede | Orçamento |
|---|---|---|
| `pan-zoom` | Pan com a roda e zoom com ctrl+roda na página pesada (p95 de quadro) | `frameP95Ms` (exigido) |
| `panel-resize` | Cinco passos de arrasto do primeiro `separator` do workspace, medidos até o segundo quadro de animação | `panelResizeStepMs` (exigido) |
| `alt-measure` | Com um nó visível selecionado (`Ctrl`+clique) e `Alt` pressionado, o ponteiro passa por até 12 outros nós visíveis, com cada passo medido até o segundo quadro de animação | `altMeasureStepMs` (exigido) |
| `tab-incoming-write` | Tempo de script na aba, pelas métricas do CDP, quando outro cliente escreve uma propriedade, junto com a tarefa mais longa e o número de tarefas longas; também confere se abrir a página recebe um snapshot | `tabWriteScriptMs` (exigido), `wsSnapshotsOnOpen` |
| `agent-build` | Tempo desde um `create_nodes` MCP de um frame de 200 nós até os 200 elementos estarem no DOM e pintados, no documento pequeno e na página pesada | `agentNodeVisibleSmallMs` (exigido), `agentNodeVisibleMs` (exigido) |
| `layers-5k` | Árvore de camadas de página única com 5.000 nós: tempo de script do mount isolado, 6 alternâncias de colapso/expansão, 6 renomeações de 1 camada e 40 passos de scroll | `layers5kMountMs`, `layers5kCollapseMs`, `layers5kRenameMs`, `layers5kScrollP95Ms` (todos exigidos) |

Os outros cenários em `perf.test.ts` (`ws-bytes`, `ws-open`, `server-snapshot`, `server-write`, `slow-tab`) testam o servidor e o protocolo de rede.

### Diagnósticos locais

Duas ferramentas dentro de `apps/web` ajudam a investigar renderizações, mas nenhuma delas conta como orçamento de desempenho.

Os testes de contagem de commits em `apps/web/src/perf/*.perf.test.tsx` (rodados com `pnpm --filter @paprika/web test`) renderizam o editor e o overview no jsdom sobre um documento gerado de N nós e verificam quantas vezes cada região faz commit para uma ação. Eles conferem se uma ação não re-renderiza regiões que não deveria tocar. Os tempos que imprimem vêm do jsdom e não representam um navegador.

Abrir um build de desenvolvimento (`vite dev`) com `?perf=1` liga o `RegionProfiler` (`apps/web/src/perf`), que registra os commits e o `actualDuration` de cada região e os expõe em `window.__paprikaPerf` para leitura pelo console ou por um script. Esse recurso fica desligado no build de produção, e os números obtidos assim vêm de um build de desenvolvimento.

### Cenários que faltam

Estes caminhos quentes ainda não têm cenário nem orçamento em `packages/e2e/test/perf` (regra 7(b) do [AGENTS.md](../../AGENTS.md)):

- Arrastar, redimensionar ou girar uma seleção na página pesada
- Editar texto
- Desfazer e refazer
- Tempo para abrir a página pesada (primeira pintura)
- Pintura da camada WASM
- Overview com muitos projetos

Uma mudança em qualquer um desses caminhos quentes precisa acrescentar seu cenário e orçamento no mesmo PR. Os testes de commits do Vitest não substituem esse orçamento.

## Como fazer profiling

### Servidor

Rode um teste ou benchmark em Go com `go test -cpuprofile cpu.out` e analise o perfil com `go tool pprof -top cpu.out`. Outra opção é cronometrar a chamada MCP contra o pior caso. Informe as funções do topo antes e depois da mudança.

### Canvas

Guie a página com o Playwright usando os helpers de `packages/e2e/test/perf/helpers.ts`:

- Leia `Performance.getMetrics` pelo CDP (`ScriptDuration`, `LayoutDuration`, `RecalcStyleDuration`) antes e depois do gesto.
- Colete entradas `longtask` com um `PerformanceObserver`.
- Registre os tempos de quadro com deltas de `requestAnimationFrame` durante pan com a roda, zoom, arraste de painel ou uma escrita recebida.

Coloque os números de antes e depois no pior caso na descrição do PR.

## WebKit e app desktop (PAP-A-140)

Para cobrir o motor WebKit usado pelo app desktop Tauri no Linux e no macOS (ADR 0017), instale o binário WebKit do Playwright uma vez (`pnpm --filter @paprika/e2e exec playwright install webkit`) e rode:

```sh
pnpm test:parity:webkit   # paridade DOM × WASM CPU (wasm.e2e.test.ts) no WebKit
pnpm test:e2e:webkit      # suíte E2E completa no WebKit
pnpm test:perf:webkit     # cenários de pior caso do canvas no WebKit (orçamentos report-only)
```

Para medir início frio, RSS da árvore de processos em repouso, encerramento limpo (em repouso e com requisição HTTP em andamento), checkpoint do WAL e tamanho dos pacotes do app desktop, rode:

```sh
pnpm desktop:perf                              # shell Tauri real (após pnpm desktop:package)
pnpm desktop:perf -- --mode=sidecar --runs=3   # benchmark de ciclo de vida e RSS do sidecar (server/bin/paprika)
```

Com `PAPRIKA_DESKTOP_TIMINGS=1` no binário desktop, `apps/desktop/src-tauri/src/main.rs` imprime linhas `[paprika-desktop] timing server_ready_ms=...`, `window_navigate_ms=...` e `shutdown_ms=...`, lidas pelo `apps/desktop/scripts/perf.mjs` para gerar a mesma tabela `scenario | budget | measured | limit | status` e o relatório JSON (`$PAPRIKA_DESKTOP_PERF_REPORT`).
