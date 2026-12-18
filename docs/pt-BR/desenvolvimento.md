# Desenvolvimento

Como rodar o Paprika a partir do código, a estrutura do repositório e as verificações antes de um pull request. Voltar ao [README](README.md).

English: [../development.md](../en-US/development.md).

## Rodar sem Docker

Requisitos: Node 22+, pnpm 10+ e Go 1.26+.

```bash
pnpm install
pnpm build                                   # canvas + binário do servidor (server/bin/paprika)
server/bin/paprika import packages/e2e/fixtures/demo.paprika.json --db design.db
server/bin/paprika serve --db design.db
# canvas: http://127.0.0.1:4777   ·   MCP: http://127.0.0.1:4777/mcp
```

### Screenshots via MCP

Tirar screenshots pelo MCP precisa do Chromium. O export SVG usa o `layout(doc)` do core e não precisa de navegador.

O servidor encontra os navegadores do Playwright sozinho. Se não houver nenhum instalado, instale o Chromium do Playwright ou aponte `PAPRIKA_CHROMIUM` para qualquer Chrome:

```bash
pnpm --filter @paprika/e2e exec playwright install chromium
```

## Estrutura

```
packages/core     modelo (zod), applyOps atômico, History, nodeStyle, render/export, lint, outline
server/        o servidor (Go + SQLite): MCP (stdio e HTTP), WebSocket, API HTTP, screenshot, CLI
packages/e2e      suítes black-box contra o binário do servidor: API MCP/HTTP/WS e E2E do canvas (Playwright); fixtures/ guarda os documentos de exemplo (demo gerada via MCP por scripts/seed-demo.mjs)
apps/web          o app web que o servidor serve por padrão (SPA do TanStack Start, build em `apps/web/dist/client`, entrada `_shell.html`): rotas `/` e `/w/$workspaceId` sobre a camada de dados ao vivo (`src/data/`)
apps/site         landing page (desenhada no Paprika) + site de docs, publicados em paprikaspice.org
```

### Idioma do canvas

Na primeira visita, a UI do canvas acompanha o idioma do navegador (`en` ou `pt-BR`). Você pode trocar o idioma na barra superior, e a escolha fica salva no `localStorage` (`paprika.locale`).

- Nomes padrão de página ("Page 1" / "Página 1") e de workspaces em branco seguem esse idioma quando criados pela UI.
- Os fallbacks de MCP e HTTP ficam em inglês, assim como as mensagens de erro da API HTTP e do MCP.
- As suítes E2E fixam `pt-BR` via `packages/e2e/test/e2e/locale.ts`, salvo quando o teste cobre o inglês.

## Servidor (Go + SQLite)

O servidor Go fica em `server/` e guarda documentos, tokens e o histórico de undo/redo em SQLite. Use `paprika import` e `paprika export` para mover arquivos `.paprika.json` para dentro e fora do banco (para versionar um design, por exemplo). Veja [server/README.pt-BR.md](../../server/README.pt-BR.md) para comandos, estrutura do banco e testes, e o [ADR 0001](adr/0001-servidor-go-sqlite.md) para o registro da decisão.

O lint em Go (`cd server && golangci-lint run`) inclui o analisador `modernize`, para que a CI verifique reescritas no estilo do gopls, como `errors.AsType` e `slices.Contains`.

## Comandos

```bash
pnpm check        # build + typecheck + fixtures em dia + testes unitários e Go + suítes da API e E2E
pnpm dev          # servidor com o demo (dev.db, recriado ao iniciar); em outro terminal: pnpm --filter @paprika/web dev (faz proxy de /api, /ws, /mcp e /fonts para o servidor; `PAPRIKA_URL` muda o alvo)
pnpm test:api     # suíte black-box MCP/HTTP/WS contra server/bin/paprika
pnpm test:e2e     # E2E do canvas (Playwright) contra server/bin/paprika
pnpm test:gpu     # paridade DOM × WASM numa GPU real (Chrome com janela; manual, antes de uma release); PAPRIKA_GPU_HEADLESS=1 roda headless no SwiftShader, como a CI
pnpm --filter @paprika/e2e test:team  # modo time em dois navegadores (precisa de `cargo build` em crates/sync ou PAPRIKA_SYNC)
pnpm test:render  # renderizador Rust (crates/render): testes nativos com vello_cpu, depois o sidecar paprika-render contra o cliente Go
```

### Reproduzir problemas de timing no E2E

Para reproduzir condições de corrida que só aparecem em um runner de CI ocupado, defina `PAPRIKA_E2E_CPU_THROTTLE=4` (que deixa a CPU da página quatro vezes mais lenta via CDP) e rode duas suítes em paralelo. Definir `CI=1` roda dois workers, como na CI.

Todo `expect.poll` em `packages/e2e` espera até 8 s (o timeout de ação do Playwright), substituindo o padrão de 1 s do Vitest. Quando um teste falha, `canvas.e2e` restaura o workspace demo para que essa falha não derrube o restante do arquivo.

### CI e harness de verificação

A CI roda apenas em pull requests e escolhe os jobs conforme os arquivos alterados na PR. Veja mais em [docs/pt-BR/ci.md](ci.md).

Este repositório usa o [toolbelt](https://github.com/leonardo-moraes360/toolbelt) (`tb`) como harness de agentes. As invariantes ficam em `.toolbelt/invariants.yaml` (`tb mem list`), e você roda `tb verify run` ou `tb stack verify guard` antes de concluir o trabalho. Sessões do Claude Code na nuvem instalam o `tb` fixado ao iniciar ([docs/pt-BR/sessoes-agentes.md](sessoes-agentes.md)).

### Protobuf do sidecar de renderização

O sidecar de renderização (`paprika-render`, [ADR 0012](adr/0012-render-no-servidor-sem-chromium.md)) fala gRPC por um socket Unix usando o contrato em `proto/render/v1/render.proto`. O Rust gera o lado dele no build com `protox` (sem `protoc`), enquanto o código Go em `server/internal/render/renderv1` fica versionado.

Depois de editar `proto/render/v1/render.proto`, gere novamente o código Go (a CI falha quando ele está desatualizado):

1. Compile as ferramentas fixadas (versões e checksums ficam em `proto/tools/go.mod`):
   `go -C proto/tools build -o <dir>/ github.com/bufbuild/buf/cmd/buf google.golang.org/protobuf/cmd/protoc-gen-go google.golang.org/grpc/cmd/protoc-gen-go-grpc`
2. Coloque `<dir>` no `PATH`.
3. Rode `buf lint && buf generate` em `proto/`.

### Métricas de fonte

A medição de texto usa tabelas de avanços e kerning geradas a partir dos arquivos embutidos da fonte Inter. Não edite essas tabelas à mão.

Depois de trocar uma fonte em `server/internal/export/fonts`:

1. Gere novamente `packages/core/src/fontMetrics.ts` e `server/internal/core/fontmetrics_data.go`:
   `python3 -m venv /tmp/paprika-fonts && /tmp/paprika-fonts/bin/pip install -r scripts/fonts/requirements.txt && /tmp/paprika-fonts/bin/python scripts/fonts/gen-metrics.py`
2. Rode `pnpm go:golden`.

## CLI

O binário `paprika` usa [Cobra](https://cobra.dev/), com um comando por subcomando (`serve`, `mcp`, `import`, `export`, `list`, `backup`, `restore`, `key-file`, `lib`, `version`). Cada subcomando tem suas próprias flags e `paprika <comando> --help`.

```bash
server/bin/paprika --help
server/bin/paprika export --help
source <(server/bin/paprika completion bash)    # também zsh e fish
```

`server/cmd/paprika/cli_test.go` testa a superfície da CLI:

- Saída golden do `--help` e tabela de flags em `server/cmd/paprika/testdata/`. Atualize com `cd server && go test ./cmd/paprika -update` quando alterar uma flag de propósito.
- As invocações usadas por `Dockerfile`, `compose.team.yaml`, `package.json` e `packages/e2e/test/harness.ts`.
- Códigos de saída: 2 para comando desconhecido e 1 para flag inválida ou erro em execução.

## Segurança

- O servidor escuta em `127.0.0.1` por padrão e valida Host e Origin para bloquear DNS rebinding e CSRF de páginas abertas no navegador.
- O login do dono e a criptografia em repouso estão sempre ativos na v2.0. Agentes autenticam com tokens por agente (`ppk_…`, criados em **Configurações › Agentes**; veja [mcp](mcp.md#conectar-um-agente)).
- A imagem Docker escuta em `0.0.0.0` dentro do contêiner. Publique no loopback do host (`-p 127.0.0.1:4777:4777`, como faz o `compose.yaml`) e coloque TLS na frente antes de expor em outro lugar ([docker.md](docker.md)).
- O Chromium baixa imagens `https://` ao tirar screenshots.

Para reportar uma vulnerabilidade, veja [docs/pt-BR/SECURITY.md](SECURITY.md).
