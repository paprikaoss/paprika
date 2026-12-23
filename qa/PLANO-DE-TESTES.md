# Plano de Testes — Paprika

| Campo | Valor |
|---|---|
| Produto | Paprika — ferramenta de design local (canvas web + servidor Go/MCP + app desktop Tauri) |
| Versão do produto | 2.2.0 + Unreleased (v2.3: PRs #723, #725, #727, #741, #744, #745) |
| Versão do plano | 1.4 — 2026-12-23 |
| Autoria | QA (perfil Hermes `qa`), com varredura de código + documentação |
| Ferramentas-alvo | Playwright, Cucumber (camada BDD nova), app desktop instrumentado para debug |
| Escopo | Comportamento de software (regras de negócio) **e** interface gráfica |

Fontes usadas para escrever este plano (tudo inspecionado no repositório `paprikaoss/paprika`, branch `main`):

- Documentação de comportamento: `docs/en-US/canvas.md`, `docs/en-US/mcp.md`, `docs/en-US/team-sync.md`, `docs/en-US/docker.md`, `docs/en-US/visual-verification.md`, `docs/en-US/performance.md`, `docs/en-US/agent-feedback.md`, `docs/en-US/backlog.md`, `ROADMAP.md`, `ACCESSIBILITY.md`, `SECURITY.md`, `AGENTS.md`.
- Código e testes existentes: `server/` (Go), `apps/web/`, `apps/desktop/`, `crates/`, `packages/core/`, `packages/e2e/`.

---

## 1. Objetivo

Garantir que o Paprika se comporta conforme as regras de negócio documentadas, tanto no **comportamento de software** (operação atômica, undo/redo, MCP, sync, segurança, export) quanto na **interface gráfica** (canvas, painéis, atalhos, acessibilidade, renderização). O plano define as suítes, os cenários por área de negócio, as ferramentas de cada camada, os gaps conhecidos e o roadmap de implementação.

Princípio orientador (extraído do próprio repositório): o Paprika é uma **ferramenta local de um dono** com um servidor Go que é a única fonte de verdade (`applyOps` como única via de mutação), um canvas React que apenas reflete estado via WebSocket, e um MCP exposto a agentes. Todo teste deve respeitar essa separação: **agente age pelo MCP, verificação pelo canvas/API**.

## 2. A aplicação sob teste — arquitetura resumida

| Componente | Papel | Onde |
|---|---|---|
| Servidor Go (`paprika serve`) | Única fonte de verdade: MCP (stdio + HTTP `/mcp`), HTTP API, WebSocket `/ws`, screenshot via sidecar `paprika-render`, CLI | `server/` (binário `server/bin/paprika`) |
| Canvas web | React + TanStack Start (SPA), renderizador WASM (vello) + DOM, i18next pt-BR/en | `apps/web/` (estática em `dist/client`) |
| App desktop | Tauri 2, roda o Go como sidecar; updater OTA; menu nativo | `apps/desktop/` |
| `paprika-sync` | Sidecar de sync de time (Iroh QUIC, Loro CRDT, chaves) | `crates/sync/` |
| Núcleo compartilhado | Modelo zod, `applyOps`, History, nodeStyle, lint, export | `packages/core/` |
| MCP | 73 ferramentas unificadas servidas verbatim de `server/contract/mcp.json` (PR #745; aliases legados ocultos) | `server/internal/server/mcp.go` |

Invariantes do repositório que os testes devem preservar (AGENTS.md):

1. Toda mutação passa por `applyOps` — nunca mutar `doc.nodes` fora de `packages/core/src/ops.ts`.
2. Canvas, screenshot e export devem pintar idêntico (styling só em `nodeStyle`; paridade WASM/DOM pixel a pixel em `wasm.e2e.test.ts`).
3. Nova tool MCP exige: contrato + handler Go + teste Go + cenário em `api.test.ts` + tabelas de docs EN/pt-BR.
4. Toda feature que adiciona hot path exige cenário no suite `perf` com budget.
5. Nunca marcar teste como `test.fails`/`it.fails` para manter suíte verde.

## 3. Estratégia: camadas de teste

### 3.1 Camadas existentes (baseline — já no repo)

| Camada | Ferramenta | Volume atual | Comando |
|---|---|---|---|
| Unit Go | `go test` | **264 arquivos** `_test.go` (server: internal/server 136, internal/core 40 + goldens, team 13, export 8, vision 15, backup 4, fonts 4, cmd 20…) | `pnpm go:test` / `go test ./...` |
| Unit TS | Vitest | **276 arquivos** (64 em `packages/core/test` + 212 em `apps/web/src`) | `pnpm test` |
| API/integração | Vitest + cliente MCP | `packages/e2e/test/api.test.ts` (6.088 linhas): MCP over HTTP e stdio, HTTP API, WebSocket, "duas eras" de protocolo | `pnpm test:api` |
| E2E browser | **Playwright 1.66** (Chromium + WebKit) | **58 suítes** em `packages/e2e/test/e2e/*.e2e.test.ts` | `pnpm test:e2e`, `test:e2e:webkit` |
| Paridade render | Vitest + Playwright | `wasm.e2e.test.ts` (WASM vs DOM pixel a pixel, incluindo overlap); `gpu-parity.test.ts` (WebGPU vs vello_cpu vs DOM, SwiftShader) | `test:parity:webkit`, `test:gpu` |
| Performance | suite `perf` | `packages/e2e/test/perf/` — worst-case sintético com budgets (`enforce`), relatório JSON | `pnpm test:perf` |
| Time/sync | Vitest + Playwright | `test/team/team.e2e.test.ts` (dois servidores em team mode, dois browsers) | `pnpm test:team` (gate `PAPRIKA_TEAM=1`) |
| Verificação visual | CLI + golden | `paprika verify refs/loop` (manifests SHA-256, ≤3 rodadas); goldens em `server/internal/core/testdata/golden.json` | `pnpm go:golden` |
| Docker | smoke script | `docker-smoke.sh` no CI (canvas/WASM, Host estrangeiro recusado, MCP com render, DB sobrevive restart, team mode) | job "Docker image" da CI |

### 3.2 Camadas novas propostas

| Camada | Ferramenta | Por quê |
|---|---|---|
| **BDD de comportamento** | **Cucumber-js + Playwright** (package nova `packages/bdd`, feats em `qa/features/`) | As regras de negócio vivem em prosa em `docs/`; Cucumber as transforma em specs **executáveis e legíveis por produto**, reutilizando o harness e2e existente como world/construtores. Ver §5. |
| **Desktop instrumentado** | Tauri debug + devtools, logs de sidecars, `pnpm desktop:perf`, `?perf=1`, `PAPRIKA_E2E_SHOTS` | O app desktop não tem nenhum teste hoje (CI só o builda em release). Instrumentação permite debug de GUI, updater OTA e matriz de renderizador. Ver §6. |
| **A11y automatizada completa** | axe-core em cima das suítes existentes | Hoy só há checks direcionados em `a11y.e2e.test.ts` (limitação 5 do ACCESSIBILITY.md). |

### 3.3 Divisão de responsabilidade entre camadas

- **Go test**: regras de servidor, operações, validação zod/equivalente, contrato MCP, criptografia, CLI.
- **Vitest web**: reducers, adapters, modelos de painel, i18n, lógica de editor.
- **api.test.ts**: contrato HTTP/WS/MCP ponta a ponta contra o binário Go (sem browser).
- **Playwright e2e**: tudo que exige canvas real — gestos, teclado, render, WebGL/WASM.
- **Cucumber (novo)**: cenários de negócio escritos na linguagem do produto ("Dado um canvas com… Quando o agente cria… Então o humano vê…"). **Não substitui** api.test.ts nem perf; é a camada de specs comportamentais que gera rastreabilidade regra→teste e serve de contrato vivo para product/eng.

## 4. Ferramentas

### 4.1 Playwright

Já é a espinha dorsal e2e (1.66, Chromium + WebKit instalados). Convenções **obrigatórias** a manter (verificadas no código):

- **Harness**: `startServer({seed, webRoot, env, args})` sobe o binário Go em porta aleatória (`--port 0`, URL capturada do stderr via regex `canvas: (http://…)`), importando fixture com `paprika import`; `doc()`/`version()` leem estado externo via `GET /api/document`; `stdioCommand()` dá o MCP stdio; `log()` entrega o stderr para diagnóstico. Exige `pnpm go:build` (falha alto se ausente).
- **Seletores**: ARIA-first com **nome acessível em pt-BR** (default do app é pt-BR; `pinLocale` fixa idioma); `data-testid` apenas para overlays de canvas; nós/camadas por `[data-paprika-id]` / `[data-layer-id]`.
- **Asserções assíncronas**: `expect.poll` (timeout de expect = 8s; testTimeout 30s).
- **Guardas**: suítes de browser pulam se `apps/web/dist/client` não existir → rodar `pnpm build` antes.
- **Env vars**: `PAPRIKA_E2E_SHOTS`, `PAPRIKA_HISTORY_SHOTS` (screenshots opcionais, nunca baselines), `PAPRIKA_E2E_CPU_THROTTLE`, `PAPRIKA_GPU`, `PAPRIKA_TEAM`, `PAPRIKA_WEBKIT=1`, `PAPRIKA_PERF_BROWSER_ONLY`, `PAPRIKA_CHROMIUM`.

### 4.2 Cucumber

- **Instalação**: nenhuma no repo hoje (grep em todos os `package.json` não achou nada) → criar `packages/bdd` (ou `qa/cucumber/`) com `@cucumber/cucumber` + Playwright, importando os helpers de `@paprika/e2e` (workspace já existente).
- **Estrutura proposta**:
  ```
  qa/features/*.feature          # specs em pt-BR (Gherkin)
  packages/bdd/src/world.ts      # World = { server: ExternalServer, page: Page, mcp: MCP client, doc() }
  packages/bdd/src/steps/        # steps agrupados por domínio (editor, mcp, overview, …)
  packages/bdd/src/hooks.ts      # Before: startServer+openSeededCanvas; After: closeSeededCanvas (não vazar processo/pageerror)
  packages/bdd/cucumber.mjs      # profile: formato, paths, retry
  ```
- **Regras de desenho**:
  1. Steps de **ação do agente** usam MCP (`callTool`); steps de **verificação** usam DOM + `doc()`/`version()` — mesma divisão já usada nos e2e.
  2. Steps reutilizam `startServer`/`openSeededCanvas`/`closeSeededCanvas`; nada de fixture nova sem necessidade.
  3. Screenshots opcionais por env var (debug), nunca como baseline.
  4. Um cenário = uma regra de negócio testável (as ~125 regras extraídas da documentação são o inventário de candidatos — §7).
  5. Rodar em CI como job novo **não bloqueante** no início; virar gate quando a suíte estabilizar.

### 4.3 App desktop instrumentado para debug

Estado atual: `apps/desktop` é shell Tauri 2 que roda o Go como sidecar; `tauri.conf.json` e `Cargo.toml` **não têm** nenhuma configuração de devtools/inspeção hoje; CI só builda em release (`release-desktop.yml`). Proposta de instrumentação (trabalho de QA + desktop):

1. **Build de debug com devtools** habilitado (feature/config do Tauri) para inspecionar o WebView em cada SO (WebKitGTK no Linux, WKWebView no macOS, WebView2 no Windows).
2. **Captura de logs dos sidecars**: `paprika serve` stderr + avisos do `paprika-render` (ex.: `warnings` de recursos não suportados) gravados em arquivo rotativo ao lado do app.
3. **`pnpm desktop:perf`** (script já existente) como harness de medição; completar com `?perf=1` do canvas web.
4. **Matriz de renderizador** (Unreleased): Vulkan nativo no Linux (ADR 0026), fallback vello_cpu, WebGPU fora do Linux, menu de renderer por plataforma — instrumentar qual backend está ativo (header do canvas já expõe `renderer:` no outline MCP).
5. **Updater OTA** (1.8.0): inspecionar `pending-update.json`, IPC `desktop_updater_*` (origin-check), minisign; cenários de downgrade/recusa.
6. **Debug de GUI via canvas**: `PAPRIKA_E2E_SHOTS` + `capture_screenshots` do MCP para evidência de falhas gráficas.

## 5. Camada BDD — mapeamento de domínio

As 12 áreas de negócio abaixo (RF-01…RF-12) derivam das ~125 regras testáveis extraídas da documentação (`docs/en-US/*`). Cada suíte do plano referencia as regras por fonte. Os arquivos `qa/features/*.feature` desta pasta são as **primeiras specs** de cada domínio novo.

## 6. Suítes por área de negócio

Prioridades: **P0** = bloqueia release / comportamento central; **P1** = importante; **P2** = complementares.

### RF-01 Canvas & Editor (P0)

Regras-chave (fonte `docs/en-US/canvas.md`):

- Atalhos de tecla única V/F/R/O/T/P **não disparam** dentro de input/textarea/select/contenteditable; toggle "Single-key shortcuts" ligado por padrão (WCAG 2.1.4), persistido.
- Ctrl+D duplica, Delete remove, setas movem (Shift = 10px, configurável via `paprika.nudge` 1/10px no Unreleased), Esc seleciona pai, Enter seleciona filhos.
- Ctrl+G/Shift+G/Alt+G agrupam/desagrupam/embrulham; Page Up/Down e Ctrl+PageUp/Down reordenam Z (uma operação = um passo de undo; não disparam em campos de texto).
- Seleção: Shift/Cmd-click alterna, Ctrl-click atravessa grupos/instâncias, marquee em área vazia.
- Smart snap (guias vermelhas + pills px, Ctrl bypass, toggle `paprika.snap` persistido); lock aspect ratio (`paprika.ratioLock`, Shift desbloqueia, Shift+Alt = 1:1); resize 4 alças (canto oposto fixo, undo por resize, Shift snap 15°, alça de rotação acima da borda); medição com Alt/Alt+Ctrl; **spacing handles** (padding por lado, Alt iguala 4, gap edita `layout.gap`, commit = **um** undo, clique sem arrasto não escreve, ocultos em frame travado/instância/cópia de componente); botão Center (Alt+C em lote num undo; remove auto-layout se todos já centralizados); conversão forma→frame preservando id/geometria/estilo; edição inline de texto (Enter quebra linha, Esc/Ctrl+Enter confirma); links herdam cor do texto e renderizam sublinhado idêntico em editor/canvas/screenshot/export; theme modes (`dark: bg = #14161f`); painéis (colapso preserva ordem, divisor mín 92px, Up/Down 8px, Shift 40px, reset por Enter/duplo clique); busca Ctrl+K/F ignora acentos com "In other pages"; drag&drop importa PNG/JPEG/WebP/AVIF/GIF/SVG/HTML/Aseprite (paste recusa .fig e PDF); até 16 interações por nó, flowStart com pílulas "Start", Present (Shift+P); efeitos shadow ≤8 camadas (SVG omite sombras internas/spread com aviso); handle previews (hover 150ms ou Tab).

Cobertura existente: `canvas.e2e.test.ts`, `drag`, `smart-snap`, `aspect-ratio-lock`, `measure-alt`, `center-content`, `grid-bounds`, `grid-inspector`, `handle-hints`, `text-bounds`, `path-box`, `wrap-bounds`, `frame-contour`, `interactive-flows`, `device-frames`, `custom-bezel`, `image-scaling`, `panels`, `inspector-collapse`, `panel-collapse-overflow`, `left-panel-search`, `animations-preview`, `page-snapshot`. Unit: `apps/web/src/editor/*` (210 arquivos de teste web).

Gaps a criar (Cucumber/e2e):

- [P1] Z-order por teclado (Page Up/Down, Ctrl+PageUp/Down) com verificação de passo único de undo.
- [P1] Theme modes aplicados de frame/página para todo o conteúdo (render + export).
- [P1] Conversão forma→frame e reversão por undo.
- [P2] Links sem cor explícita: paridade editor/canvas/screenshot/export (candidato a `compare_reference`).
- [P2] Matriz drag&drop/paste por formato (inclusive recusa .fig/PDF).
- [P2] Spacing handles: os 4 lados independentes, Alt iguala, um undo, clique sem drag.

### RF-02 Histórico & Undo (P0)

Regras (fontes `canvas.md`, `mcp.md`):

- Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z; **undo por autor**: Ctrl+Z só desfaz passos do humano naquela aba, nunca passo de agente (toasts distinguem, conflito de footprint vira dialog destrutivo).
- Painel Ctrl+H: ≤500 passos agrupados por autor, filtro All/Only mine, menu por passo (Undo/Redo/Select/Copy label); desfazer passo de agente pede confirmação.
- Undo seletivo: grava actor+footprint em `history.meta`, aplica inversa como escrita normal **somente** se nenhum passo mais novo se sobrepõe; senão `conflict`; passo desfeito vai para a lista de redo marcada com quem desfez.
- Protocolo WS: `{"type":"undo","mode":"own"}` e `{"type":"undo"|"redo","mode":"step","step":id}`; resultados `undone/redone/nothing/conflict/missing`; `GET /api/workspaces/<id>/history` alimenta o painel; alterações de peer de time **não** são passos de histórico.
- MCP: toda escrita MCP é desfeita com `step_history {direction}`, exceto `delete_workspace` e `unload_library`; toda tool de escrita aceita `batch` (mesma chave = um passo de undo).

Cobertura existente: `history-undo.e2e.test.ts`, goldens `history` em `golden.json`, `internal/core` (37 testes), `api.test.ts` (step_history).

Gaps: cenários BDD de undo por autor com agente concorrente (P1); conflict por footprint sobreposto (P1); batch MCP como passo único (P2); alterações de peer ausentes do histórico (P2).

### RF-03 Componentes & Design System (P1)

Regras (`canvas.md`, `mcp.md`):

- Make component / New instance; clique seleciona a instância inteira; duplo clique no filho sobrescreve texto/cores/opacidade/visibilidade; edições no componente propagam; Detach reverte.
- Página "Design system" fixada (não renomeia/exclui/arrasta), renderiza `get_design_system` sem criar nós; regras editáveis ("Save rule" = um op `set_design_system`); regras de biblioteca são read-only com badge; achados no painel Review ("Use $token" corrige num update; "See rule" navega).
- MCP: `create_component` (props text/boolean/variant; binds validados no fim da transação), `create_instance` (overrides, propValues, slots, slotNodes, compact), `detach` (instances/tokens com `skipped`), `propose_tokens` (CSS/Tailwind/DTCG; recusa path de filesystem), `set_tokens` ($name, shadow ≤8 camadas, mode por theme, `export_code cssVariables`), `set_assets` ($name → URL/data, null remove), `get_design_system` (tudo num call, ADR 0019).
- Fonts do Design System (1.7.0): migração 19 user_fonts com dedup SHA-256, rotas `/api/user-fonts/*`, propagação em publish/load/update de biblioteca.

Cobertura existente: `design-system-preview`, `design-system-fonts`, `fonts`, `settings-fonts`, `library-canvas`, goldens de tokens/export.

Gaps: overrides de instância via UI com propagação reversa (P1); detach de tokens com herança (`skipped`) (P2); `propose_tokens` com os 3 formatos de entrada (P2).

### RF-04 Workspaces & Páginas (P0)

Regras (`canvas.md`, `mcp.md`):

- Overview: duplo clique/Enter abre `/w/<id>`; F2 renomeia; Delete exclui **após confirmação** (PAP-B-026); único workspace ativo compartilhado entre overview e agentes.
- Transição: doc carregado ≤300ms anima expansão 250ms; reduced-motion fade 150ms; sem doc após 5s a rota assume.
- Deep link Alt+L / "Copy link" `/w/<ws>?page=<p>&node=<id>`; abre na aba atual; limpa page/node da URL após abrir.
- Reordenação de páginas (1.7.0): drag&drop com `prefers-reduced-motion`, teclado Alt+setas, menu Move up/down, guards (busca ativa, página única, rename), entrada Design system fixada, um commit undoável.
- Favorites/Recent (1.8.0): migração SQLite 20, filtros All/Favorites/Archived; Move entre projetos com undo pós-move; cartões **Damaged** (`GET /api/workspaces/:id/raw`, abrir/drag desabilitados, menu restrito); Import atômico `POST /api/workspaces/import` (falha nunca deixa workspace órfão).
- MCP: `manage_workspace` (open dessarquiva; archive entrega o slot ativo ao mais recentemente atualizado; favorite é bookmark local não sincronizado), `delete_workspace` em duas etapas com token de uso único ~2min escopado, último workspace não deletável, `list_workspace_ops` (delete sobrevive), `set_workspace_cover` (rootId|image|clear; PNG/JPEG/WebP/GIF ≤2MiB; rejeita SVG).
- HTTP: `GET/POST /api/workspaces`, import, open, PATCH/DELETE (409 se único).

Cobertura existente: `view-workspace`, `open-transition`, `copy-link`, `reorder-pages`, `view-gesture`, `reconnect-page`, `page-snapshot`, `stale-panel`, confirmação de exclusão do overview (PAP-B-026, describe em e2e).

Gaps: cartões Damaged (1.8.0, P1); import atômico com fixture corrompida (P1); undo de move em lote (P2); `delete_workspace` de duas etapas via MCP (P2).

### RF-05 Sprites & Animação (P1)

Regras (`canvas.md`, `mcp.md`):

- Edição de pixels entra por duplo clique ou Enter; sai por Esc/Done/outra seleção/troca de página.
- Ferramentas: Pencil B (Alt = gota), Eraser E, Bucket G, Eyedropper I, Line L (Shift 45°), Rectangle U (Shift quadrado); esquerdo pinta primária, direito secundária; X troca.
- Stroke faz preview e commita como **um** paint op ao soltar (um Ctrl+Z desfaz o traço inteiro); pintura vai para a camada destravada mais visível; camada travada dispara toast.
- Cel vinculada: "Separate and paint" (`unlink: true`, um undo) vs "Cancel".
- Editar cor da paleta repinta todos os pixels daquele índice em todos os frames, um único update por edição.
- Timeline: cel normal vs vinculada (anel), olho/cadeado por camada (um update cada), playback respeita duração, `,`/`.` avançam, Enter play/pause, D edita duração.
- MCP: `create_sprite` (grade ≤1024, paleta com transparente no índice 0, pixelScale garante lado ≥256px), `paint_pixels` (um undo por chamada, recusa fora da paleta, exige `unlink:true` em cels vinculadas), `get_pixels` (rows ≤128×128, png scale 1–32), `reframe_sprite`, `bake_rig`, `pose_rig`, `interpolate_rig`, `export_sprite`.
- Shift+A abre Animation timeline (playback/scrub sem mutar o documento).

Cobertura existente: `sprite-canvas`, `sprite-edit`, `sprite-import`, `animations-preview`, goldens `spriteCodec/spriteRasters/spriteFrames/riggedFrames/spriteAnimCases/strokeCases` em `golden.json`.

Gaps: repintura global de paleta com verificação de update único (P1); "Separate and paint" (P1); rig tools via MCP (P2); timeline keyboard (P2).

### RF-06 MCP & Agentes (P0)

Regras (`mcp.md`):

- Contrato: 73 ferramentas unificadas servidas verbatim de `server/contract/mcp.json` (PR #745; antes 89 em v2.2 e 87 em 1.8, com ferramentas legadas absorvidas preservadas como aliases ocultos), 4 hints (readOnly/destructive/idempotent/openWorld), description em todo parâmetro — já travado por `TestEveryToolCarriesAnnotations`, `TestEveryToolParamHasDescription` e `qa/features/mcp-superficie-unificada.feature`.
- `readOnlyHint:true` nunca modifica doc/workspaces/filesystem; `render_screenshot`, `compare_reference`, `export_sprite` declaram `false` (gravam arquivos); `openWorldHint:true` cobre filesystem/sidecar/fontes remotas.
- Escada de leitura recomendada: `get_document_outline` → `find_nodes` → `get_nodes` → `get_bounds` (evitar estouro de contexto).
- `get_document_outline`: linha `workspace <id> "<name>"`, versão, contagens, linha `renderer:` (wasm/dom/none por aba), content box da página, próximo espaço livre.
- `find_nodes` (tipo/nome substring; `exact:true` case-sensitive; texto) retorna `{nodes:[…], truncated}`; `get_nodes` retorna `missing` e só falha se nenhum id existir; `get_bounds` pós-auto-layout com cantos pós-rotação, `painted:true`, `unplaced` com motivo.
- `create_nodes`: `place` free/below/right/{near,side}/none (free = direita do conteúdo, gap 80, quebra após 2400); overlap gera warning com espaço sugerido; conector copiado com caixa gera warning; children em rect/ellipse/path criam frame com contorno em `converted`; upsert mergeia num único undo; `prune` apaga filhos listados removidos.
- Paths: `path_info` (bounds exatos, origin, d normalizado, anchors), `edit_path` (recusa travado/cópia em instância/índice fora), `create_shape_path` (star/polygon/ring/arc/sector; ângulos horário a partir das 12h), `combine_paths` (union/subtract/intersect/exclude, só MCP/apply_ops, um undo), `normalize_paths`, `outline_stroke`, `round_path_corners`.
- `draw_diagram` (flowchart/arquitetura/mind map; direction; route straight/elbow/rounded/curve; elbow/rounded contornam; `relayout:true` num undo).
- Presença: cursor/nome/cor por agente; ocioso desvanece 15s, some 2min; toda tool call move o cursor; follow mode ≤1 nó a cada 300ms; `release_nodes` limpa presença imediatamente.
- Chat/pins MCP: `post_chat` ≤4000 chars, ≤12 nodeIds/links, recusa papel viewer; `read_chat` limit 50/200; `wait_for_chat` bloqueia até rev > since; `list_pins`, pin routes (`/api/pins*`, WS `{type:"pins",rev}`).
- Render/export: `render_screenshot` (fundo = fill da página ou branco; transparente PNG/WebP/AVIF, esmaece JPEG; `<data>/screenshots` ou `PAPRIKA_SCREENSHOTS`; compare/grid/region/mode/frame/onion; cap 4096px; painter padrão sidecar `paprika-render` com `warnings` de recursos não suportados; PDF mantém vetores, frames com shadow/filter/backdrop/gradient viram imagem 2x), `export_image`, `export_code` (HTML/React/SVG/React+Tailwind/HTML+Tailwind/React+CSS Modules/Angular/Svelte; fonts link/embed/none PAP-A-155), `export_sprite`.
- Import/vision: `import_image` (>3.5MB, .fig, PDF recusados; GIF/WebP/AVIF animados preservam bytes; crop pós-EXIF; `asReference` trava 50%), `analyze_image` (k-means OKLab, blobs com iou, regions, grids), `trace_image` (smoothness 50, tolerance 1, maxPaths 60, dryRun), `fit_to_reference` (IoU determinístico, só grava se não piora, exige screenshot renderer), `import_html` (`computed:true` com parser CSS próprio), `import_svg`, `import_document`, `import_sprite`, `import_font`.
- Bibliotecas: kind library; deletar carregada → 409 com `loadedBy`; `publish_library` recusa sem mudança, `dryRun` reporta `notComponents`; `search_components` FTS5 case/accent-insensitive, locais primeiro; `load_library` trava versão, reporta `conflicts` sem copiar, política salva; `create_instance` de biblioteca copia para página Libraries como cópias vinculadas read-only com `libraryRef` num undo; externas trazem `readOnly:true`+`origin` (PAP-A-168).
- Time: papéis admin/editor/commenter/viewer (RF-07).

Cobertura existente: `api.test.ts` (5.437 linhas — MCP HTTP+stdio, duas eras, HTTP+WS), `connect-agent`, `agent-focus`, `roster`, `chat`, `pins`, `incoming-write`, `parallel-write`, `build`/`build-visible` (BuildCodeRegion), `export`/`export-link`, `verify-report`, `visual-capture`, `path-box`.

Gaps: presença (fade 15s/2min, follow mode) com agente real (P1); `place` modes da criação via canvas visível (P2); bibliotecas: ciclo load→conflict→update→publish (P1); `fit_to_reference` não-grava-quando-piora (P2); hints como contrato vivo (já em Go — replicar em BDD como spec de contrato, P2).

### RF-07 Colaboração & Time (P1)

Regras (`team-sync.md`, ADRs 0018/0004):

- Papéis: admin (canvas+pins/chat+convites+removals+papéis), editor (canvas+pins/chat), commenter (só pins/chat), viewer (nada); cada peer verifica papel do remetente ao aceitar envelope.
- Enforcement: servidor Go local rejeita antes do sidecar; viewer bloqueia toda escrita em workspace compartilhado; commenter tudo exceto canvas; HTTP 403, MCP/WS erro nomeando papel; workspaces locais não compartilhados seguem graváveis.
- Pins/chat em subdocumentos Loro separados (`<doc>/pins`, `<doc>/chat`) (PAP-A-160).
- Convites (só admin): link de uso único com QR, papel, expiração (15min/1h/24h/7d) com contagem regressiva, fingerprint do time, revogação; guardado só SHA-256 do segredo; formato `paprika://join/<teamId>?n=&a=&s=&e=`; entrada via ALPN `paprika/join/1` (segredo, expiração, uso único, formato).
- Papéis/remoção/rotação assinados (`paprika-role/1`, `paprika-remove/1` com corte upto, `paprika-rotate/1` exige outro membro online e revoga convites); fundador não removível/saível antes de entregar papel.
- Protocolo: ALPN `paprika/sync/1`, stream QUIC, frames u32 BE + JSON ≤64MiB; format divergente → application error 3; envelope `sig` cobrindo `paprika-env/1`, doc, author, seq, SHA-256; peer descarta envelope não-membro incrementando `status.rejected`.
- Certificados de agente `{member,agent,name,cap?,sig}` assinados pelo membro; cap efetivo ≤ papel; token próprio assina com escopo do token.
- Change set: moves precedem deletes; null remove; dados derivados não cruzam o wire.
- Versões de biblioteca em `<doc>/versions` (só editores/admins; não removíveis; empate por createdAt+chave).
- Undo local reverte só transações locais; merge CRDT rejeitado → aplica op a op e reporta.

Cobertura existente: `test/team/team.e2e.test.ts` (dois servidores + sidecars + dois browsers: criar time, convidar, entrar, compartilhar, editar nos dois sentidos), `internal/team` (13 testes Go: invite, keys, scope, hardening, chat/pin/library/versionsync, transport, unshare), CI job "Team sync" + "Team mode no browser".

Gaps: enforcement por papel via **MCP** (403/erro nomeando papel) como cenário BDD (P1); expiração/uso único de convite (P2); envelope malformado/fora de membro → `status.rejected` (P2 — já há hardening_test.go em Go; replicar como spec).

### RF-08 Importação & Exportação (P1)

Regras (`canvas.md`, `mcp.md`):

- Drag&drop: PNG/JPEG/WebP/AVIF/GIF/SVG/HTML/Aseprite; `.ase/.aseprite` via `POST /api/sprite/import` (crudo ≤3,5MB); paste aceita SVG/HTML/raster, recusa .fig e PDF.
- `import_html` com `computed:true` (seletores, especificidade, !important, `var()`, rem/em) sem Chromium/rede; flex-grow mapeado a `layoutGrow` no TS e Go com round-trip lossless e goldens (Unreleased).
- Export: 8 presets de dispositivo; categoria Custom com upload PNG/SVG/WebP para `doc.assets`; bezels só overlay do canvas, omitidos em exports de código.
- `export_code`: HTML standalone, React TSX, SVG vetorial (computado de `layout(doc)`, sem Chromium), React+Tailwind, HTML+Tailwind, React+CSS Modules, Angular, Svelte; fonts link/embed/none.
- SVG avisa e omite sombras internas e spread.

Cobertura existente: `export`, `export-link`, `custom-bezel`, `device-frames`, goldens `svgExports/imports/structure` em `golden.json`, `internal/export` (7 testes Go), e2e "export tailwind vs html".

Gaps: matriz completa de formatos `export_code` como spec (P1); round-trip import_html→export com goldens (P1); presets + custom bezel nos exports (P2).

### RF-09 Segurança & Auth (P0)

Regras (`SECURITY.md`, `mcp.md`, `docker.md`, backlog AK PAP-A-178..189/207/211/212/224):

- **Token**: com `PAPRIKA_TOKEN`, auth exigida em `/mcp`, `/api/*`, `/ws` e app; `/mcp` sem token → 401 com `WWW-Authenticate: Bearer`; browser abre `?token=` uma vez → cookie HttpOnly derivado (Secure em remoto/proxied/TLS) e token removido da URL; `GET /api/health` aberto responde só `{"ok":true}`; `serve` recusa `--host` não-loopback sem token; log de startup nunca imprime token.
- **DNS-rebinding**: só aceita Host/Origin `localhost:4777`, `127.0.0.1:4777`, `[::1]:4777`; publicar `-p 8080:4777` → 403; CSP `default-src 'none'` em `/api/render` (http.go:1194).
- **Login owner (experimental)**: servidor inicia locked (423); senha + TOTP/recovery; cookie HttpOnly SameSite=Strict (24h idle/7d máx); backoff após 5 falhas; máx 2 Argon2id simultâneos (t=3, 64MiB, p=4); first setup reservado ao primeiro browser loopback por 30min (Docker: `paprika setup-link`, link único 10min, cancela anterior); lock encerra sessões e para agentes.
- **2FA/TOTP** (RFC 6238): 6 dígitos/30s, 1 passo de skew, código reutilizado é rejeitado; `/api/auth/2fa/setup|enable|disable`; disable exige senha; recovery code desbloqueia.
- **Tokens de agente com escopo** (PAP-A-183): `ppk_…` com hash, mostrados uma vez, escopo viewer/commenter/editor ≤ papel do membro, expiry opcional, verificados em toda chamada MCP, limitam tools por `readOnlyHint` (commenter adiciona tools de pins), histórico assina com nome do token; em team mode o escopo entra no certificado (`paprika-cert/2`); cap por membro (`PUT /api/team/agents/cap`); actor name igual em stdio e HTTP (PAP-A-207).
- **CLI sessions** (PAP-A-224): token efêmero (hash em memória, 0600 em `<db>.cli-session`), chaves allowlisted (db, publisher, backup) via `/api/auth/cli/session|keys` (loopback-only, no-store, rate-limited, anti-replay); invalidado por lock/restart/troca de senha/2FA/recovery; raw vault master key nunca por HTTP.
- **Keystore/criptografia** (ADR 0015/0021): `<db>.keys` 0600, vault XChaCha20-Poly1305, wrapped por Argon2id(senha) e HKDF dos 6 recovery codes; senha nunca é chave; VFS Adiantum não detecta tampering; team folder selado com `team.data` bound ao nome do arquivo.
- **Migração de DB legado**: `POST /api/auth/encrypt` (cópia `.plain-*.bak`, VACUUM INTO, verificação, swap; falha mantém plain); gaps: addrs.json, capability file e `<db>.backup-key` ficam plain.
- **Backups**: `paprika-backup/1` criptografado com age, manifest SHA-256, restore verifica + nunca sobrescreve; retenção 7 diárias + 4 semanais; S3-compatível; `--backup-to`; publisher key ed25519 + rotação (`POST /api/auth/publisher-key/rotate`, senha+2FA loopback); bug 1.6.1 corrigido (backup pré-update de DB criptografado).
- **Key file / Remember** (desktop): key-file 0600 aceito só para instância configurada com DB criptografado; troca de senha não revoga; Remember off por padrão, chave em OS keychain, viaja por pipes nunca disco/logs.
- **CSP/Tauri**: `default-src 'none'; script-src 'self'; img-src 'self' data:`; capabilities + `is_allowed_navigation` (main.rs:87) agora aceita `about:blank`/`about:srcdoc` (Unreleased) para previews → testar payloads e que navegação fora da allowlist continua bloqueada; sidecars sem rede (só Google Fonts na primeira vez fora de Inter, desligável).
- **Injeção/parsers**: escopo declarado = `.paprika.json` forjado, chamada MCP/WS → execução de código, acesso fora do doc/DB, script injection em canvas/HTML/TSX exportado, crash que corrompe dados, path traversal/arbitrary write, SSRF/leitura de arquivo local no screenshot, SQL injection; entradas validadas (zod TS + Go), escrita transacional; **fuzzing semanal** (fuzz.yml, 6 alvos: SVG/HTML/document parsers, decoder Aseprite, sniffer raster, checagem de pacote).
- **Federation/Explore (opt-in)**: consent screen obrigatória (pessoa, não agente/token); `PAPRIKA_FEDERATION=off`/`PAPRIKA_EXPLORE=off`; conteúdo externo read-only + `untrusted:true` para agentes; HTTPS-only público; bibliotecas `.paprika-lib` assinadas (nada busca de fora; rotação com `--accept-new-key`).

Cobertura existente: `access-token.e2e.test.ts`, `internal/keystore` (2), `internal/totp` (1), `cmd/paprika` (18: encrypted, cli_auth, shutdown, verify…), `internal/team/hardening_test.go` + `hardening_wave2_test.go`, fuzz semanal, CodeQL, govulncheck, gitleaks, docker-smoke (Host estrangeiro recusado).

Gaps (prioridade do time de segurança):

- [P0] Updater OTA (1.8.0): origin-check do IPC, sem downgrade, minisign inválido, `pending-update.json` — **sem teste hoje**.
- [P1] Escopo de token de agente via MCP (viewer só read tools; commenter só pins) como cenário BDD de contrato.
- [P1] Login/TOTP/keystore/backup/restore como cenários CLI automatizados (hoje só testes Go unitários de peça).
- [P1] `about:srcdoc` do desktop: payloads maliciosos em preview de componente.
- [P2] Federation: agente não liga federation; untrusted não tratada como instrução; pacote adulterado rejeitado.

### RF-10 Acessibilidade (P1)

Alvo: **WCAG 2.2 AA** para web app e site (status atual: não conforme, sem reivindicação; revisão WCAG 2.1 AA em nov/2026, PR #70). Conteúdo do canvas fora do escopo (limits 1–3 do ACCESSIBILITY.md).

Requisitos testáveis (ACCESSIBILITY.md + `a11y.e2e.test.ts`):

- 2.1.1 Teclado: toolbar = um tab stop; setas entre ferramentas; Enter/Space seleciona; atalhos ignorados durante digitação e em diálogos/menus (`apps/web/src/editor/shortcuts.ts`).
- 2.1.2 Foco: F2 renomeia camada focada; Ctrl+Shift+H oculta/exibe; menu fecha com Esc; diálogo de export mantém foco e fecha com Esc; página ativa com `aria-current=page`.
- 2.4.7 anel de foco visível; 1.4.13 tooltips em foco/hover, fecham com Esc.
- 4.1.2: botões só-ícone com `aria-label`; atalhos com `aria-keyshortcuts`; h1 com nome do workspace; painéis como landmarks nomeados; canvas como região nomeada; histórico/toast de undo/roster com nome e role.
- Campos numéricos: rejeitam texto, `aria-invalid`, faixa válida como alert; status de conexão = região `status` (**não coberto por teste hoje**).
- 1.4.3/1.4.11: contraste ≥4.5:1 (acento, cores de agente, botões primário/perigo repouso+hover, ambos temas; roster ≥4.5:1); não-textual ≥3:1 com foco visível.
- Motion: `prefers-reduced-motion` pula animação de criação; transição de workspace vira fade 150ms.

Gaps conhecidos a virar teste (não assumir cobertura existente):

- [P1] Região `status` e atributo `lang` (não cobertos).
- [P1] Zoom 200% e reflow em janela estreita (1.4.4/1.4.10/1.4.12).
- [P1] Varredura axe completa na CI (hoje só checks direcionados).
- [P2] Regra de contribuição: mudança em UI mantém tudo acima; novo controle = novo caso em `a11y.e2e.test.ts`; correção de limitação atualiza ACCESSIBILITY.md EN+pt-BR no mesmo PR.

### RF-11 Performance (P1)

Regras (`performance.md`, `docker.md`, AGENTS.md regra 7):

- Suite `perf` roda worst-case sintético e falha quando budget é excedido; budget cumprido vira `enforce: true`; feature com hot path novo adiciona cenário.
- Browser block: pan/zoom com roda (p95 frame), step de resize de painel, script time numa incoming write, frame de 200 nós criado por agente ficando visível.
- Memória em container: workspace ativo + 2 mais recentemente lidos em memória; ocioso 5min volta ao banco; 15.000 nós ≈ 75MiB heap Go; screenshot segura 4 bytes/px; soft limit 60% do limite com warning >80% no máx 1x/10min.
- `test:perf` **não está na CI** (passo 5 do release checklist; PAP-A-106 GPU runner é P3) → risco de regressionamento em PR.

Cobertura existente: `packages/e2e/test/perf/` (budgets, synthetic, desktop-perf, report JSON em `$PAPRIKA_PERF_REPORT`), `pnpm test:perf` (+ `:webkit`), goldens de textMetrics/displayLists.

Gaps: [P1] mover `test:perf` para CI (ou job noturno) com report como artifact; [P2] cenário de memória de container (15k nós) automatizado.

### RF-12 Instalação & Distribuição (P1)

Regras (`docker.md`, `release.md`, CHANGELOG 1.8.0):

- Docker: bind interno `0.0.0.0` com `PAPRIKA_BIND_INTERNAL=1` (sem token); fora de loopback exige `PAPRIKA_TOKEN`; run hardened (`--read-only`, `--cap-drop=ALL`, só /data e /tmp graváveis, binários 0555, USER 65532:65532; bind mount exige chown); HEALTHCHECK `/app/healthcheck` em `/api/health`; SIGTERM encerra exit 0 <1s (smoke <8s); import por path usa `PAPRIKA_IMPORT_DIRS` (fora das pastas recusado; data URL até 3,5MB); imagens GHCR+Docker Hub com tag exata por release, major/minor/latest só em estável mais nova; cosign verify + attestation (SBOM SPDX).
- Desktop 1.8.0: OTA updater assinado (minisign, bucketing por install-id, `pending-update.json` encerrando loop de rollback, shutdown sidecar/WAL antes de `app.restart()`; builds não assinados mostram badge Manual).
- Desktop Unreleased: Vulkan nativo Linux por padrão (ADR 0026) sem `PAPRIKA_DESKTOP_NATIVE_GPU`; fallback vello_cpu; menu de renderer por plataforma; resize de painel sem flicker (defer de backing-buffer, preserveDrawingBuffer WebGL2).
- CLI: serve, mcp (stdio), import, export, list, backup, restore, lib, federation, explore, setup-link, login, completion.

Cobertura existente: job "Docker image" (build + docker-smoke.sh + Trivy CVE gate + Scout + compose files), `cmd/paprika` 18 testes Go, release-desktop.yml (bundles 4 SO, checksums/SBOM/SLSA).

Gaps: [P1] testes do updater OTA (§RF-09); [P2] matriz de fallback de renderizador desktop (Vulkan/WebGPU/CPU) instrumentada; [P2] smoke de `setup-link` em container.

## 7. Rastreabilidade regra → teste

A matriz viva completa de rastreabilidade está gerada em **`qa/MATRIZ-COBERTURA.md`** a partir do inventário estruturado **`qa/REGRAS-EXTRAIDAS.json`** (**161 regras**, `R-001`…`R-161`, cobrindo v1.8…v2.2.0 + Unreleased v2.3) e da varredura automática de `qa/features/*.feature`.

Ferramenta determinística (Node ESM, zero dependências):

```bash
node qa/coverage-report.mjs          # valida caminhos de teste no disco e imprime resumo por RF
node qa/coverage-report.mjs --write  # regenera qa/MATRIZ-COBERTURA.md
node qa/coverage-report.mjs --check  # falha (exit != 0) se algum arquivo referenciado sumiu ou a matriz está defasada
node qa/coverage-report.mjs --json   # resumo estruturado em JSON
```

Cada regra em `qa/REGRAS-EXTRAIDAS.json` carrega `id` (`R-001`…), `rf` (`RF-01`…`RF-12` + `RF-VV`), `area`, `regra`, `fonte`, `desde`, arrays verificados por camada (`bdd`, `e2e`, `api`, `unit`) e `status` (`coberta` | `parcial` | `manual` | `gap`).

Snapshot integrado (v2.2.0 + Unreleased v2.3, 2026-12-23 — após Wave 4: cobertura das features pós-v2.2 dos PRs #723, #725, #727, #741, #744 e #745):

| Indicador | Valor |
|---|---|
| Total de regras mapeadas | **161** (`R-001`…`R-161`) |
| Cobertas (automação completa) | **157** (97,5%) |
| Parciais (automação parcial / BDD `@todo`) | **3** (1,9% — `R-112` soak de memória em container, `R-140` OTA assinado, `R-147` desktop Vulkan/`about:srcdoc` WebView real) |
| Com alguma automação (`coberta` + `parcial`) | **160** (99,4%) |
| Manuais (fora de escopo de CI) | **1** (0,6% — `R-111`, verificação cosign/SBOM pós-release) |
| Gaps (sem teste automatizado) | **0** (0,0% — todos os gaps G1–G10 fechados) |
| Cenários BDD (`qa/features/*.feature`) | **126** executáveis, **7** `@todo`, **0** `@todo-ui` (133 total em 22 features) |

## 8. Ambientes, dados e execução

### 8.1 Dados de teste

Fixtures em `packages/e2e/fixtures/`: `demo.paprika.json` (canonical), `brand`, `bezier`, `styles`, `knight.aseprite` + 14 `wasm-*.paprika.json` (renderização). Regra: fixture nova só com necessidade; reutilizar `openSeededCanvas`.

### 8.2 Pré-requisitos locais

- `pnpm install` (pnpm 10, node ≥22 — máquina atual: node 24, pnpm 10, go 1.25, cargo 1.100).
- `pnpm build` (TS + WASM + binário Go) — **sem `apps/web/dist/client` as suítes de browser pulam silenciosamente**.
- `pnpm go:build` (harness falha alto sem `server/bin/paprika`).
- Playwright: chromium-1259 e webkit-2405 já instalados; se o lockfile divergir: `pnpm --filter @paprika/e2e exec playwright install chromium` ou `PAPRIKA_CHROMIUM`.
- WASM E2E só roda com renderer construído (Rust + wasm-bindgen-cli 0.2.130).

### 8.3 Matriz de execução

| Comando | Escopo | Quando |
|---|---|---|
| `pnpm check` | build + typecheck + goldens + unit TS + Go + API + E2E | pré-PR (gate local) |
| `pnpm test:api` | MCP/HTTP/WS vs binário Go | rápido, sempre |
| `pnpm test:e2e` / `:webkit` | canvas Playwright (2 engines) | PR |
| `pnpm test:parity:webkit` | WASM vs DOM pixel a pixel | PR (se renderer buildado) |
| `pnpm test:gpu` | WebGPU vs vello_cpu vs DOM (SwiftShader, ~26min) | CI/manual |
| `PAPRIKA_TEAM=1 pnpm --filter @paprika/e2e test:team` | dois servers + dois browsers | CI job dedicado |
| `pnpm test:perf` | budgets worst-case | fora da CI hoje → proposta §RF-11 |
| `pnpm go:test` / `pnpm test` | unidades Go/TS | sempre |
| `cd server && golangci-lint run` | lint Go | sempre |
| `node .github/scripts/ci-plan.mjs origin/main HEAD` | jobs que o change dispara | pré-PR |
| `tb verify run` / `tb stack verify guard` | gate do toolbelt (lê config do ref base) | pré-PR |

### 8.4 Critérios de entrada/saída

- **Entrada**: `pnpm check` verde; fixtures up to date (`pnpm go:golden` sem diff); branch sincronizada com `origin/main`.
- **Saída (release)**: todos os gates de PR verdes; `test:perf` executado no checklist de release; smoke Docker verde; nenhuma falha conhecida P0/P1 em aberto; CHANGELOG Unreleased atualizado (toda mudança user-visible).
- **Métricas sugeridas**: % regras de negócio com pelo menos um teste automatizado (meta ≥90% P0/P1); tempo da suíte BDD (alvo < 10min com paralelização); flakiness (re-run automático máx 2, investigar >2%).

## 9. Gaps consolidados e riscos

| # | Gap | Risco | Prioridade |
|---|---|---|---|
| G1 | Updater OTA desktop sem teste (1.8.0) | regressão de segurança/distribuição em release | P0 |
| G2 | `test:perf` fora da CI | regressionamento de budget passa despercebido em PR | P1 |
| G3 | Sem varredura axe completa; região `status` e `lang` não cobertos; zoom 200%/reflow não verificados | não conforme WCAG 2.2 AA | P1 |
| G4 | Superfícies Unreleased sem release consolidada (`about:srcdoc` desktop, Vulkan default Linux, Focus mode, nudge configurável, selection colors, combine_paths, flex-grow) | mudanças sensíveis sem testes de regressão | P1 |
| G5 | Camada BDD inexistente → regras de negócio só verificadas em prosa/unitários espalhados | divergência docs↔código passa desapercebida | P1 |
| G6 | Login/TOTP/keystore/backup/restore só com testes Go de peça | fluxos completos de segurança não exercitados ponta a ponta | P1 |
| G7 | Federation/Explore sem e2e (0 testes Go em `internal/federation`) | opt-in novo sem cobertura | P2 |
| G8 | `internal/opgen` e `internal/zod` sem testes Go diretos | validação de entrada de agente | P2 |
| G9 | Docker/deploy sem testes além do smoke de CI | hardening regressiona | P2 |
| G10 | App desktop sem nenhum teste automatizado (só build em release) | GUI desktop não exercitada | P2 |

**Atualização 2026-12-20 (backlog de QA, itens 3 e 5):**

- **G1 (updater OTA)**: cobertura por camadas adequada — 4 testes Rust em `apps/desktop/src-tauri/src/updater.rs` (downgrade monotônico, bucket de rollout determinístico, extração segura do percentual, capacidades/reflexo da pubkey) + contrato de wiring em `.github/scripts/test/updater-contract.test.mjs` (job Plan da CI: 123/123). Cenários Gherkin especificados em `qa/features/atualizador-ota.feature` (`@todo @updater` — exigem build assinada com pubkey real, fora do alcance da CI).
- **G3 (acessibilidade)**: auditoria **axe-core 4.14.1** na camada BDD (`qa/features/acessibilidade-auditoria.feature` + `packages/bdd/src/steps/a11y.ts`): violações wcag2a/2aa/21a/21aa com asserção restrita a impacto serious/critical, `<html lang>` por locale, região `status` ao vivo do editor-header e reflow sem rolagem horizontal em viewport 500px (mais estrito que o "zoom 200%" do gap). **Dois bugs reais encontrados** — BUG-1/BUG-2 em `qa/BUGS-ENCONTRADOS.md` (regra `label-content-name-mismatch`, serious): os 2 cenários estritos ficam `@todo` até a correção dos rótulos; lang ×2, status e reflow são executáveis e verdes.
- **G4 (superfícies 2.0)**: `qa/features/superficies-2-0.feature` cobre focus mode (`Ctrl+\` + pill de saída), nudge configurável (popover `nudge-step-trigger` + setas), cores da seleção (multi-select Ctrl+click + substituição em lote), `layoutGrow` (asserção zoom-invariante pela proporção entre caixas renderizadas) e `combine_paths` (geometria + undo) — 5 cenários executáveis. Observação: `## Unreleased` do CHANGELOG está vazio; a cobertura foi redirecionada para as superfícies do 2.0.0/1.8.0 sem teste dedicado. `about:srcdoc` e Vulkan seguem sem cenário E2E (opt-in/ambiente-específico — pendente).
- **Sprites/Animação (Fase 1 de cobertura, 2026-12-20)**: `qa/features/sprites-animacao.feature` — 8 cenários `@sprites` contra o servidor real: modo de pixels + ferramentas (B/E/G), cels e linque p/ frame (frame precisa de conteúdo — o servidor recusa cel vazia), timeline, paleta e `get_pixels` lido de `structuredContent.rows` (fallback ao bloco legível pulando o cabeçalho). Steps em `packages/bdd/src/steps/sprites.ts`; comportamento ancorado em `sprite-edit.e2e.test.ts` e `legendAlphabet` (índice 1 = "1").
- **Exportação + Verificação Visual (Fase 2 de cobertura, 2026-12-20)**: `qa/features/exportacao.feature` (4 cenários `@exportacao`: os 8 formatos de `export_code` com bezel de device frame fora do export; `fonts` link vs none; `import_html` computed com `var()`/rem/`:hover` sem Chromium — o cenário ancora em `display:flex` porque, fora de flex, o importador achata descendentes inline textuais no estilo do contêiner (`htmlimport.go` l.744 + `htmlInline`), comportamento intencional documentado no próprio feature) e `qa/features/verificacao-visual.feature` (2 cenários `@verificacao` executáveis via CLI real com `server/bin/paprika`: `verify refs --write` positivo + board adulterado 390→391 como negativo determinístico de `frameHash`; o cenário `verify loop` fica `@todo` — exige scenario de captura registrado cuja tela bata com o board, fora do alcance das fixtures do repo). Suíte canônica 2026-12-20: **55/55 cenários, 527/527 passos verdes** (antes 49/49; +8 sprites, +6 exportação/verificação).

**Atualização 2026-12-21 (v2.2.0 — encerramento de G3/BUG-1..4, G6, RF-03, superfícies v2.2 e rastreabilidade):**

- **G3 (acessibilidade — resolvido) & spacing-handles**: corrigidos os 4 bugs WCAG 2.5.3 (`label-content-name-mismatch`, serious) documentados em `qa/BUGS-ENCONTRADOS.md` (**BUG-1** `versionLabel` EN/pt-BR no `OverviewHeader`, **BUG-2** `presentLabel` pt-BR no editor-header, **BUG-3** `MenuTrigger` do perfil na `sidebar.tsx` e **BUG-4** botão `[data-chat-trigger]` no `chat-dock.tsx`); removidos os `@todo` dos 2 cenários estritos de axe-core em `qa/features/acessibilidade-auditoria.feature` (**6/6 executáveis**) e ativado o cenário de barras ocultas em frame travado/instância em `qa/features/spacing-handles.feature` (**6/6 executáveis**, com polling assíncrono de commit WS em `packages/bdd/src/steps/spacing.ts`).
- **RF-03 (Componentes, Design System & Bibliotecas)**: nova feature `qa/features/componentes-design-system.feature` + `packages/bdd/src/steps/design-system.ts` (**7 cenários `@design-system` executáveis**: criação/instanciação com propagação, overrides + `detach`, página fixa Design system, criação/salvamento de regra pela UI, `propose_tokens` nos 3 formatos + recusa de path, `set_tokens` com modo de tema e ciclo completo de biblioteca com recusa 409 `loadedBy`).
- **G6 (Segurança de acesso & tokens de agente — automatizado)**: removidos os 4 `@todo` e adicionados 3 novos cenários em `qa/features/seguranca-acesso.feature` + `packages/bdd/src/steps/seguranca-acesso.ts` (**7 cenários `@seguranca` executáveis** contra o binário real: `setup-link`, backoff 429 após 5 falhas, TOTP RFC 6238 6 dígitos/30s com recusa de reuso, `key-file` sem sobrescrita, tokens `ppk_…` `viewer` e `commenter`, `/mcp` 401 + `/api/health` + `paprika health`).
- **Superfícies v2.1/v2.2**: nova feature `qa/features/superficies-2-2.feature` + `packages/bdd/src/steps/superficies-2-2.ts` (**9 cenários `@v22` executáveis**: múltiplos fills + `blendMode` PAP-A-102, fills de imagem tile + ruído procedural PAP-A-103, transformações 3D + perspectiva + undo PAP-A-104/ADR 0029, tipografia avançada `fontAxes`/`fontFeatures`/`lineHeight: "auto"`, pixel art v2.2 `transform_pixels`/componente/grupo e round-trip `.ase` PAP-A-116, `OverviewHeader` PAP-A-076, pins relacionados + snapshot de região PAP-A-044 e conversão forma→frame com undo PAP-A-069).
- **Rastreabilidade (v2.2.0)**: inventário `qa/REGRAS-EXTRAIDAS.json` expandido de 124 para **149 regras** (`R-001`…`R-149`) com IDs, áreas RF, mapeamento verificado no disco por camada (`bdd`/`e2e`/`api`/`unit`) e `status`; script determinístico `qa/coverage-report.mjs` e matriz `qa/MATRIZ-COBERTURA.md` adicionados.

**Atualização 2026-12-21 (v2.2.0 — Wave 2: RF-07 Colaboração/Time, G2 Performance CI, RF-04 Damaged/MCP, RF-VV `verify loop` e RF-06 MCP avançado):**

- **RF-07 (Colaboração & Time + peer fora do histórico)**: nova feature `qa/features/colaboracao-time.feature` + `packages/bdd/src/steps/team.ts` (**5 cenários `@colaboracao` executáveis** contra instâncias reais `server/bin/paprika serve --team` acopladas a sidecar loopback `PAPRIKA_SYNC` sem depender de `paprika-sync` no job `bdd` da CI: criação/compartilhamento/convite `paprika://join/...`/revogação, enforcement `viewer` preservando workspace local, `commenter` permitindo pins/chat e bloqueando canvas, `PUT /api/team/agents/cap` + escopos de token, e sincronização de canvas/chat entre 2 peers) e ativação do cenário `@todo` de peer remoto fora do histórico em `qa/features/historico-undo-por-autor.feature` (`R-103` → `coberta`).
- **RF-04, RF-VV e RF-06 (fechamento dos gaps BDD remanescentes)**: ativado o último cenário `@todo-ui` em `qa/features/overview-workspaces.feature` (card `Damaged` contra servidor isolado + SQLite corrompido + Playwright, `R-143` → `coberta`, **0 `@todo-ui` restantes**) + 2 cenários MCP (`delete_workspace` com token escopado de uso único + proteção do último workspace e `set_workspace_cover` PNG/SVG); ativado o cenário `@todo` de `paprika verify loop` em `qa/features/verificacao-visual.feature` (`R-122` → `coberta`, 3 rodadas + `needs_human` ponta a ponta); nova feature `qa/features/mcp-fluxos-avancados.feature` + `packages/bdd/src/steps/mcp-avancados.ts` (**4 cenários `@mcp-avancado`**: `create_nodes` com `place`, `draw_diagram` + `relayout` em 1 undo, `fit_to_reference` determinístico com guarda contra regressão de IoU, e `create_shape_path` + `round_path_corners` + `normalize_paths`).
- **G2 (Performance CI & Gate de Cobertura)**: criado `.github/workflows/perf.yml` (semanal domingo 05:17 UTC + `workflow_dispatch` com opção `webkit`, `PAPRIKA_REQUIRE_WASM=1`, upload do artefato `perf-report`, `R-146` → `coberta`), registrada baseline v2.2.0 de `pnpm test:perf` (**33/33 budgets `ok`** em 15.086 nós) em `qa/BASELINE.md`, plugado `node qa/coverage-report.mjs --check` no job `plan` de `.github/workflows/ci.yml`, adicionados 10 testes unitários em `qa/coverage-report.test.mjs` e atualizadas `docs/en-US/ci.md` + `docs/pt-BR/ci.md`. Cobertura integrada ao fim da Wave 2: **144/149 cobertas (96,6%)**, **95 cenários BDD executáveis** em **17 features**.

**Atualização 2026-12-21 (v2.2.0 — Wave 3: encerramento de G7 Federation/Explore, G8 Go `opgen`/`zod`, G9 RF-12 Distribuição/CLI e G10 Shell Desktop Rust):**

- **G8 (Go `internal/opgen` & `internal/zod`)**: adicionados `server/internal/opgen/opgen_test.go` (416 linhas, **99,2%** de cobertura de statements — todos os 21 tipos de op, 9 tipos de nó, 23 geradores de prop, determinismo e rejeição acionável de campo desconhecido `"bogus"`) e `server/internal/zod/zod_test.go` (1.051 linhas, **99,7%** de cobertura de statements — todos os combinadores, `ParallelRecord` abaixo/acima de 4096 com `-race` e guarda `__proto__`, `Catchall` estrito e formatação de erros).
- **G10 (Shell Desktop Tauri — `R-148` → `coberta`, `R-147` aprofundado)**: adicionados testes unitários Rust em `apps/desktop/src-tauri/src/{main.rs,native_gpu.rs,updater.rs}` (**40/40 testes** rodando no job `Desktop shell` da CI com `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` e `cargo test --locked`): guardas de navegação (`is_allowed_navigation` permitindo `about:srcdoc` [R-147] e bloqueando origens externas/spoofs/`javascript:`/`file:`), invariantes de `tauri.conf.json`/`capabilities`/`permissions`/`Cargo.toml`, ciclo de vida de sidecars/permissões `0700`/`0600`, padrão Vulkan nativo Linux + fallback (`native_gpu.rs`) e 11 testes do updater (`updater.rs`). Runbook atualizado em `qa/DESKTOP-QA.md` §3.5.
- **G9 & G7 (RF-12 Distribuição/Hardening/CLI + RF-09 Federation/Explore & `.paprika-lib`)**: adicionadas `qa/features/distribuicao-cli.feature` + `packages/bdd/src/steps/distribuicao.ts` (**6 cenários `@distribuicao @cli`**: DNS rebinding 403/200+headers, bind `0.0.0.0` mantendo login 423 + key-file `0644`/não-configurado recusados, `PAPRIKA_IMPORT_DIRS` bloqueando fora/traversal/symlink, `SIGTERM` <3s sem WAL + persistência + `paprika health`, round-trip CLI `import`/`list`/`export`, `paprika mcp` exigindo `PAPRIKA_AGENT_TOKEN`) e `qa/features/federation-explore.feature` + `packages/bdd/src/steps/federation.ts` (**6 cenários `@federation @cli`**: off por padrão 409 + recusa MCP/CLI, token `ppk_…` recusado 403 em consentimento/config, consentimento independente + revogação imediata, HTTPS público + loopback vs `PAPRIKA_BIND_INTERNAL=1`, `.paprika-lib` assinado `readOnly`+`untrusted`, rejeição de pacote adulterado ou chave desconhecida sem rotação).
- **Cobertura integrada final (Wave 3)**: **145/149 cobertas (97,3%)**, **3 parciais (2,0%)**, **148/149 (99,3%) com alguma automação**, **1 manual (0,7%)**, **0 gaps (0,0%)**; **107 cenários BDD executáveis**, **7 `@todo`** (5 OTA assinado + 2 desktop Vulkan/`about:srcdoc` WebView real), **0 `@todo-ui`** em **19 features** (RF-12 agora com 6 cenários BDD executáveis).

**Atualização 2026-12-23 (Unreleased v2.3 — Wave 4: Superfície MCP Unificada, Vetores Avançados/Hand-Drawn e Tokens Computados/Frames Responsivos):**

- **RF-06 / RF-04 (Superfície MCP Unificada & Conveniências — PRs #745, #725)**: nova feature `qa/features/mcp-superficie-unificada.feature` + `packages/bdd/src/steps/mcp-unificado.ts` (**6 cenários `@mcp-v23` executáveis**: contrato `tools/list` com exatamente **73** ferramentas unificadas + aliases legados ocultos, batch endurecido `apply_ops` [`dryRun`, `$ref:`, dicas `unknown_field`, `best_effort`] + `openBatch` em 1 undo, paginação por cursor opaco + extensões MCP `2026-07-28` [`server/discover`, `skills/*`, `resources/*`, `events/*`, gate de `tasks/*`], `sql_query` somente leitura isolado por workspace recusando mutações/tabelas internas, `create_nodes` com `pageId` + `get_nodes` com `resolve: true` ciente de modo `dark`, e capas `live: true` + round-trip export/import via `manage_workspace`).
- **RF-01 (Vetores Avançados, Snapping Vetorial & Estilo Hand-Drawn — PRs #744, #741)**: nova feature `qa/features/vetores-handdrawn.feature` + `packages/bdd/src/steps/vetores-handdrawn.ts` (**6 cenários `@vetores` executáveis**: `mirror_nodes` horizontal in-place com inversão de arco/rotação/ordem de frame em 1 undo, `mirror_nodes` vertical com cópia + `gap`, `shape_builder` `inspect`/`build` com subtração, união e `keepSources` + undo, vector networks `PathNode.network` com vértices compartilhados/tangentes/região fechada + recalculo + export SVG + validação de segmento inválido, estilo `handDrawn`/`roughness` determinístico em diagrama/path + export SVG + undo, e snapping de ponto vetorial/meio-pixel em traço 1px no canvas real com toggle de snap).
- **RF-03 (Tokens Computados, Cópia entre Workspaces, Escala & Frames Responsivos — PRs #723, #725, #727)**: nova feature `qa/features/tokens-responsivos.feature` + `packages/bdd/src/steps/tokens-responsivos.ts` (**7 cenários `@responsivo` executáveis**: tokens computados `calc()` e `color-mix()` com modo `dark`, canvas, Design system e export HTML `cssVariables`, rejeição de ciclos/divisão por zero/unidades e expressões inválidas, cópia de tokens entre workspaces via MCP + `GET /api/workspaces/:id/tokens` + undo, diálogo UI **Import tokens…** na página Design system respeitando conflitos, instâncias escaladas de componente com `$token` de tamanho reescalando ao editar o token, frame responsivo com tokens `container`/`breakpoint` alternando layout/visibilidade ao redimensionar + undo, e `export_code` HTML/React/Tailwind emitindo `container-type` e `@container`). Dois bugs reais encontrados no PR #727 registrados em `qa/BUGS-ENCONTRADOS.md` (**BUG-5** `derivedScope.webSemanticsError` em `server/internal/core/derived.go:404-412` e **BUG-6** `OWN_ONLY` contendo `"width"` em `apps/web/src/components/frontends/canvas/render-index.ts:26-41`).
- **Cobertura integrada final (Wave 4)**: inventário expandido de 149 para **161 regras** (`R-001`…`R-161`, com `R-046` atualizada para 73 tools unificadas); **157/161 cobertas (97,5%)**, **3 parciais (1,9%)**, **160/161 (99,4%) com alguma automação**, **1 manual (0,6%)**, **0 gaps (0,0%)**; **126 cenários BDD executáveis**, **7 `@todo`**, **0 `@todo-ui`** em **22 features**.

Riscos do próprio plano: (a) suítes de browser pulam silenciosamente sem build — sempre verificar `pnpm build`; (b) WASM E2E depende de toolchain Rust — gates condicionais já existem; (c) Cucumber não deve duplicar api.test.ts — specs BDD cobrem **comportamento de produto**, não contrato de protocolo.

## 10. Roadmap de implementação

**Fase 1 — Baseline e gaps P0/P1 (2–3 sprints)**
1. Executar `pnpm check` + suítes existentes como baseline documentado (registrar flakiness). — **Feito** (2026-12-19): run **verde** (exit 0) registrado em `qa/BASELINE.md` (worktree limpo em `3e980d2a`; unit 3.162, go 21 pacotes, API 105, E2E 56 arquivos/311 testes/70 s). Flakiness: **medido em 2026-12-20** com `packages/bdd/flakiness.sh` (harness agora versionado; `RUNS`/`SUITE` configuráveis) — 5 rodadas da suíte canônica BDD: **5/5 PASS, 0 falhas, 0 flaky** (~50 s/run; 12:02–12:05 UTC).
2. Criar cenários para G1 (updater), G3 (axe + status/lang + zoom), G4 (superfícies Unreleased: focus mode, nudge, selection colors, combine_paths, flex-grow, srcdoc). — **Feito** (2026-12-20): ver "Atualização 2026-12-20" na §9; 2 bugs de acessibilidade encontrados e documentados em `qa/BUGS-ENCONTRADOS.md`; srcdoc/Vulkan pendentes.
3. Propor `test:perf` na CI (job noturno ou gate com `enforce` apenas nos budgets estáveis) — G2. — **Feito (2026-12-21)**: workflow agendado + `workflow_dispatch` em `.github/workflows/perf.yml` (com upload do artefato `perf-report` e opção `webkit`) e baseline v2.2.0 de `pnpm test:perf` (**33/33 budgets `ok`**) registrada em `qa/BASELINE.md`.

**Fase 2 — Camada BDD (Cucumber + Playwright)** — *implementada e validada em 2026-12-19*
1. ~~Criar `packages/bdd` com `@cucumber/cucumber`, world reutilizando `startServer`/`openSeededCanvas`/`closeSeededCanvas` e cliente MCP.~~ **Feito**: `packages/bdd` (cucumber-js 13 + tsx) com `PaprikaWorld`, hooks de sessão por cenário e steps de overview + agente MCP; harness de `packages/e2e` reutilizado por import dinâmico. Rodar: `pnpm test:bdd`.
2. Escrever features dos domínios RF-01…RF-12 + RF-VV + v2.2/v2.3 a partir das regras mapeadas. **Feito (2026-12-23, Wave 4)**: **126 cenários BDD executáveis** em **22 features** (antes 107 em 19: +6 RF-06 `mcp-superficie-unificada.feature`, +6 RF-01 `vetores-handdrawn.feature`, +7 RF-03 `tokens-responsivos.feature`; ver "Atualização 2026-12-23 Wave 4" na §9). Restam apenas **7 `@todo`** (5 OTA assinado, 2 desktop `about:srcdoc`/Vulkan em WebView real) e **0 `@todo-ui`**.
3. Job CI & métricas de cobertura de regras: **Feito** — a suíte `bdd` entrou na matrix do job `suites` (`pnpm test:bdd`, bloqueante junto com e2e/api) e o gate zero-dep `node qa/coverage-report.mjs --check` roda em todo PR no job `plan` de `.github/workflows/ci.yml`. Roteamento em `ci-plan-lib.mjs`: `packages/bdd`, `qa/`, os helpers/fixtures que as specs importam (`harness.ts`, `browser.ts`, `seededCanvas.ts`, `locale.ts`, `demo.paprika.json`), lockfile do importer `packages/bdd` (agora em `KNOWN_LOCKFILE_IMPORTERS`) e as actions de setup; código de `packages/bdd` também dispara o tscheck (o `pnpm typecheck` da raiz já o cobre via `pnpm -r`). Testes verdes: **126/126** em `.github/scripts/test/` + **10/10** em `qa/coverage-report.test.mjs`, com docs `ci.md` EN/pt-BR atualizadas na mesma mudança. Cobertura integrada (v2.2.0 + Unreleased v2.3 Wave 4): **157/161 cobertas (97,5%)**, **3 parciais (1,9%)**, **1 manual**, **0 gaps** (**99,4%** com alguma automação); **126 cenários BDD executáveis**, **7 `@todo`**, **0 `@todo-ui`** em 22 features.

**Fase 3 — Desktop instrumentado e segurança ponta a ponta**
1. Devtools em build de debug + captura de logs de sidecars + matriz de renderizador + suíte Rust do shell desktop (G10, RF-12). — **Feito (2026-12-21, Wave 3)**: runbook `qa/DESKTOP-QA.md` (incl. §3.5) + **40 testes unitários Rust** em `apps/desktop/src-tauri/src/{main.rs,native_gpu.rs,updater.rs,keychain.rs}` executados na CI (`Desktop shell`), fechando o Gap G10 (`R-148` → `coberta`) e cobrindo `about:srcdoc`/Vulkan fallback (`R-147`). Apenas inspeção visual nativa no WebView/GPU real segue no checklist manual.
2. Cenários CLI/BDD automatizados de login/TOTP/backup/restore/tokens/distribuição (G6, G9). — **Feito (2026-12-21, Wave 3)**: backup/restore (`qa/features/seguranca-cli.feature` — 4 cenários), login/TOTP/setup-link/key-file/escopos/401/`paprika health` (`qa/features/seguranca-acesso.feature` — 7 cenários) e distribuição/hardening/DNS-rebinding/`PAPRIKA_IMPORT_DIRS`/`SIGTERM`/round-trip CLI (`qa/features/distribuicao-cli.feature` — 6 cenários), todos executáveis contra o binário real `server/bin/paprika`.
3. Federation/Explore e pacotes `.paprika-lib` assinados (G7). — **Feito (2026-12-21, Wave 3)**: `qa/features/federation-explore.feature` (**6 cenários `@federation @cli` executáveis** cobrindo opt-in off por padrão, recusa 403 a tokens de agente, consentimento independente/revogação, HTTPS+loopback/`PAPRIKA_BIND_INTERNAL=1`, e pacotes `.paprika-lib` assinados/adulterados/chave desconhecida), somando-se aos testes Go/API existentes.

---

*Anexos desta pasta: `README.md` (como usar a pasta e conectar o Cucumber), `features/*.feature` (specs BDD), `REGRAS-EXTRAIDAS.json` (inventário estruturado de 161 regras testáveis `R-001`…`R-161`), `coverage-report.mjs` (validador e gerador da matriz), `MATRIZ-COBERTURA.md` (matriz de rastreabilidade gerada) e `BUGS-ENCONTRADOS.md` (achados de QA BUG-1…BUG-6).*
