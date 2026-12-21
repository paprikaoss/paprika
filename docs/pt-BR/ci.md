# CI

> English: [docs/en-US/ci.md](../en-US/ci.md)

O CI do Paprika roda apenas em pull requests (`opened`, `synchronize`, `reopened`, `ready_for_review`). A execução da PR funciona como gate de merge; depois do merge, rodam apenas verificações leves e workflows de deploy ou cache. Um novo push na mesma PR cancela a execução que ainda estiver em andamento.

Todo o CI de PR fica em [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), junto com o [`.github/dependabot.yml`](../../.github/dependabot.yml).

## Jobs

| Job | O que verifica | Roda quando a PR mexe em |
| --- | --- | --- |
| Plan | Roda os testes dos scripts do CI ([`.github/scripts/test/`](../../.github/scripts/test/)), confere se toda action de terceiros está fixada por SHA de commit ([`check-actions-pinned.mjs`](../../.github/scripts/check-actions-pinned.mjs)), valida a rastreabilidade de QA e as referências de testes (`node qa/coverage-report.mjs --check`), lista os arquivos alterados e decide quais jobs rodam ([`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs)). | sempre |
| TS build + tscheck | Roda `pnpm build` (core, web, o renderizador WASM do canvas em `crates/render` com `PAPRIKA_REQUIRE_WASM=1` e o binário do servidor Go) e `pnpm typecheck` (incluindo as suítes de `packages/e2e` e `packages/bdd`). Publica `dist/` (incluindo `apps/web/dist`), `apps/web/src/wasm` e o binário Go como o artefato `build` para os jobs seguintes, para que a suíte e2e também rode os testes do renderizador WASM. | código TS (incluindo `apps/web`), código Go não-teste do servidor, WASM Rust ou qualquer job que consome o artefato `build` |
| Unit `<pkg>` (shard n/2) | Roda Vitest para `@paprika/core` e/ou `@paprika/web`, dividido em 2 shards. | `@paprika/core`: `packages/core` (ou suas deps); `@paprika/web`: `apps/web`, código-fonte de `packages/core` ou `crates/render` |
| e2e / api vs Go server | Roda as suítes black-box de `packages/e2e` contra o binário Go em 2 jobs paralelos: `test:e2e` (canvas no Playwright) e `test:api` (MCP via HTTP e stdio, API HTTP, WebSocket). | e2e: código-fonte de core/web/server, `crates/render`, arquivos de navegador/fixtures/compartilhados de `packages/e2e`; api: código-fonte de core/server, `packages/e2e/test/api.test.ts` ou harness compartilhado |
| bdd vs Go server | Roda a camada BDD com Cucumber (`pnpm test:bdd` → `packages/bdd`): as specs Gherkin de `qa/features/` dirigem o canvas semeado pelo Playwright e o agente MCP via HTTP. | bdd: `packages/bdd`, `qa/`, os helpers de e2e e a fixture `demo.paprika.json` que as specs importam, ou as actions de setup |
| Go fixtures up to date | Roda `pnpm go:golden` e depois `git diff --exit-code` em `server/internal/core/testdata` e `server/contract` (o script de medida). | código-fonte de `packages/core`, `packages/e2e/fixtures/*.paprika.json`, `server/scripts`, `server/internal/core/testdata`, `server/contract` |
| golangci-lint | Roda golangci-lint v2 ([`server/.golangci.yml`](../../server/.golangci.yml)) e `go vet`. | `server` (exceto `server/README*.md` e `server/scripts`), `.github/scripts/go-affected.sh` |
| govulncheck | Verifica vulnerabilidades conhecidas alcançáveis pelo código Go. | `server` (exceto `server/README*.md` e `server/scripts`), `.github/scripts/go-affected.sh` |
| Go test (shard n/2) | Roda `go test -shuffle=on` nos pacotes afetados, dividido em 2 shards. | `server` (exceto `server/README*.md` e `server/scripts`), `.github/scripts/go-affected.sh` |
| Rust lint / test | Roda `cargo fmt --check`, `cargo-audit` (release com checksum fixado via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)), clippy (nativo, nativo com `--features server` e `wasm32-unknown-unknown`, `-D warnings`), `buf lint` em `proto/` mais uma checagem de que o código Go versionado em `server/internal/render/renderv1` bate com ele, `cargo test --features server` e o sidecar `paprika-render` compilado em release contra o cliente Go (`go test ./internal/render/`). | `crates/render`, `proto`, `server/internal/render`, `server/internal/export/fonts`, `setup-cargo-audit` |
| Team sync | Roda `cargo fmt --check`, `cargo-audit` (release com checksum fixado via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)), clippy (`-D warnings`) e `cargo test` em `crates/sync` (dois sidecars pelo loopback), depois `go test ./internal/team` com `PAPRIKA_SYNC` apontando para o sidecar compilado: duas instâncias reais (store + sidecar) se conectam e compartilham presença. Veja [sincronizacao-time.md](sincronizacao-time.md). | `crates/sync`, código não-teste de `server`, `server/internal/{team,explore}/*_test.go`, `setup-cargo-audit` |
| Team mode in the browser | Compila o `paprika-sync` e roda `pnpm --filter @paprika/e2e test:team`: dois servidores Go em modo time, cada um com seu sidecar, pelo loopback sem relays; dois navegadores criam o time, convidam, entram pelo link, compartilham o workspace e editam o canvas nos dois sentidos (`packages/e2e/test/team`). | `crates/sync`, código não-teste de `server`/`apps/web`/`packages/core`, `packages/e2e/test/team`, helpers compartilhados de navegador/harness, `setup-playwright` |
| WebGPU in the browser (SwiftShader) | Roda `pnpm --filter @paprika/e2e test:gpu` com `PAPRIKA_GPU_HEADLESS=1`: Chromium do Playwright em modo headless no adaptador SwiftShader do Vulkan, comparando a camada WebGPU (device, superfície, shaders do vello, composição sobre o DOM) com o vello_cpu e o DOM a cada mudança. Leva cerca de 26 minutos e sobe o relatório como artefato quando falha. A rodada com janela numa GPU real continua no checklist de release (e também pode rodar automaticamente na CI via `PAPRIKA_GPU_RUNNER` abaixo). | `crates/render`, `packages/core/src/displayList.ts`, `packages/core/src/style.ts`, a camada WASM do canvas em `apps/web`, `packages/e2e/test/gpu` (e seus helpers compartilhados), `setup-playwright`, `setup-rust-wasm`, `setup-node-pnpm` |
| WebGPU in the browser (GPU de hardware, opt-in) | Roda `pnpm --filter @paprika/e2e test:gpu` com janela (usando `xvfb-run -a` quando não há display) contra um adaptador WebGPU de hardware em PRs do mesmo repositório que não sejam do Dependabot quando a variável `PAPRIKA_GPU_RUNNER` estiver definida com um rótulo ou array JSON de rótulos de runner (por exemplo `paprika-gpu` ou `["self-hosted","linux","gpu"]`). Sobe `gpu-hardware-report` em caso de falha; pulado quando `PAPRIKA_GPU_RUNNER` está vazia. | Mesmo que `WebGPU in the browser (SwiftShader)`, condicionado a `vars.PAPRIKA_GPU_RUNNER` |
| CodeQL `<linguagem>` | Roda consultas `security-and-quality` para `actions`, `javascript-typescript`, `go` e `rust`, configuradas em [`.github/codeql/codeql-config.yml`](../../.github/codeql/codeql-config.yml) (ignorando scripts fora do bundle, boards de design, testes e spikes). Os resultados vão para o code scanning da PR. | arquivos não ignorados da linguagem (`actions`: `.github/{workflows,actions}/`; `javascript-typescript`: código-fonte de `packages/core` ou `apps/web`; `go`: código-fonte de `server`; `rust`: `crates/{render,sync}` ou `apps/desktop/src-tauri`) ou `.github/codeql/` |
| Docker image | Faz o build do `Dockerfile` no Docker Build Cloud quando `DOCKER_CLOUD_BUILDER` está definida (caindo automaticamente para o runner do GitHub com cache de camadas do GitHub Actions em PRs de fork/Dependabot, sem credenciais, em indisponibilidades ou ao acabar a cota mensal de minutos), roda o [`docker-smoke.sh`](../../.github/scripts/docker-smoke.sh) contra a imagem (canvas e asset WASM, `Host` estranho recusado, MCP em `/mcp` com `render_screenshot` e `export_image` desenhados pelo `paprika-render`, banco mantido após restart e modo time), barra CVEs `CRITICAL`/`HIGH` com correção via Trivy e grava no resumo do job uma comparação informativa do Docker Scout contra a última imagem publicada no Docker Hub (pulada em PRs de fork e do Dependabot, ou quando `DOCKERHUB_IMAGE` não está definida). Valida os dois arquivos do Compose com `docker compose config`. Veja [docker.md](docker.md). | `Dockerfile`, `.dockerignore`, `compose.yaml`, `compose.team.yaml`, `.github/workflows/docker-cache.yml`, `.github/scripts/docker-smoke.sh`, código não-teste de core/`apps/web`/`server`, `crates/render`, `proto`, `crates/sync`, config do workspace JS ou alterações no lockfile que afetem `.`/core/web |
| Site build | Roda `astro build` e Pagefind sobre o `apps/site` ([ADR 0006](adr/0006-site-astro.md)): a landing page renderizada do documento do Paprika e todas as páginas das docs. Mudanças só de docs pulam este job; o workflow do Pages gera o site depois do merge. | `apps/site`, `scripts/brand`, código-fonte de `packages/core`, `.github/workflows/pages.yml`, config do workspace JS ou alterações no lockfile que afetem `apps/site` |
| Secret leak scan | Roda [gitleaks](https://github.com/gitleaks/gitleaks) em todo o histórico do git (release com checksum fixado, achados mascarados no log, relatório SARIF enviado como artefato em caso de falha). | sempre |
| CI OK | Falha se algum job falhou ou foi cancelado. Este é o único check a exigir na proteção de branch: fica verde quando todos os jobs agendados passaram e os demais foram pulados pelo plano. | sempre |

### Execuções completas, infra com escopo e PRs só de documentação

Apenas mudanças em `.github/workflows/ci.yml`, `.github/scripts/ci-plan*.mjs`, arquivos desconhecidos em `.github/actions/` ou `.github/scripts/`, ou no `package.json` da raiz (exceto bumps puros de `"version"` em PRs de release) disparam uma execução completa. Outros workflows (`.github/workflows/pages.yml`, `docker-cache.yml`, `release-*.yml`, `fuzz.yml`, `main-health.yml`, `perf.yml`, `scorecard.yml`, `visual-verify.yml`), actions compostas conhecidas, scripts específicos (`docker-smoke.sh`, `go-affected.sh`, `check-actions-pinned.mjs`, `.github/scripts/test/`) e `.github/codeql/` disparam apenas os jobs que realmente os usam (além de `CodeQL actions` para workflows e actions compostas).

Arquivos de workspace JS/TS (`pnpm-workspace.yaml`, `tsconfig.base.json`, `.npmrc` e `pnpm-lock.yaml`) nunca disparam Go, Rust, Team sync, Desktop, WebGPU ou CodeQL de outras linguagens. Para `pnpm-lock.yaml`, o `ci-plan.mjs` compara o grafo resolvido de dependências por importer do workspace (`packages/core`, `apps/web`, `packages/e2e`, `packages/bdd`, `apps/site`), de modo que uma atualização restrita a um pacote (por exemplo `astro` em `apps/site` ou `@ui-sdk/*` em `apps/web`) rode apenas os jobs daquele pacote; mudanças globais no lockfile (`settings`, `overrides`, raiz `.` ou diff fora do esperado) caem com segurança para todos os pacotes JS/TS do workspace. Alterações só de teste (`packages/core/test/`, `apps/web/**/*.test.ts(x)`, `server/**/*_test.go`) rodam apenas as suítes unitárias/Go correspondentes e pulam Docker, CodeQL e suítes de navegador não relacionadas.

Mudanças em `apps/desktop/src-tauri/` rodam o job rápido `Desktop shell` (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) e CodeQL Rust sem empacotar os 4 SOs. A label `ci:full` continua disparando uma execução completa a partir do próximo push na PR. PRs só de documentação (incluindo `server/README*.md`) ou de bump puro de versão rodam apenas Plan (incluindo `server-json.test.mjs`), Secret leak scan e CI OK.

### Versão do Go no CI

Os jobs Go instalam o patch mais recente da minor definida em `GO_VERSION` (no topo do `ci.yml`), em vez de usar a linha `go` exata do `server/go.mod`. Essa linha define o mínimo exigido pelos módulos (por exemplo, `go 1.26.0`), e a biblioteca padrão dessa versão reprovaria no `govulncheck`. Atualize `GO_VERSION` quando o `go.mod` passar para uma nova minor.

## Rodar só o que mudou

O CI filtra o que precisa rodar em três níveis:

1. Seleção por área ([`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs)) pula qualquer job cuja área não teve alterações, conforme a tabela de Jobs acima.
2. Seleção por arquivo de teste TS roda `vitest --changed <base-sha>` quando só um pacote mudou, executando apenas os arquivos de teste cujo grafo de imports alcança um arquivo alterado (hoje só o `@paprika/core` roda com `--changed`). Quando uma dependência mudou, o dependente roda todos os testes, porque o Vitest não acompanha mudanças através do `dist/` compilado da dependência. O `@paprika/web` (`apps/web`) sempre roda a suíte inteira porque seu teste de arquitetura lê arquivos-fonte que nenhum teste importa, e também roda quando só `packages/core` ou `crates/render` muda, já que o renderizador WASM entra nele.
3. Seleção por pacote Go ([`go-affected.sh`](../../.github/scripts/go-affected.sh)) inclui os pacotes com arquivos alterados (um arquivo em `testdata/` pertence ao seu pacote) e todos os pacotes que os importam, testes incluídos. Mudanças em `go.mod` ou `go.sum` selecionam todos os pacotes.

### Ver o plano localmente

Veja o que o CI rodaria para a sua branch:

```bash
node .github/scripts/ci-plan.mjs origin/main HEAD
.github/scripts/go-affected.sh origin/main          # todos os pacotes Go afetados
.github/scripts/go-affected.sh origin/main 1 2      # só o shard 1 de 2
```

### Testar os seletores

Uma regra errada pode fazer uma PR pular um job sem ninguém perceber. A lógica de decisão fica em [`ci-plan-lib.mjs`](../../.github/scripts/ci-plan-lib.mjs) como função pura (entram os arquivos alterados e `CI_FULL`, saem as linhas `key=value`). O [`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs) é apenas o CLI em volta dela, lidando com `git diff`, o ambiente, `GITHUB_OUTPUT` e `GITHUB_STEP_SUMMARY`.

Os testes em [`.github/scripts/test/`](../../.github/scripts/test/) descrevem essas regras. O job Plan os roda antes de planejar, sem precisar instalar dependências:

```bash
node --test .github/scripts/test/*.mjs
```

Passe o glob `*.mjs` em vez do diretório, porque o `node --test` parou de aceitar um diretório como argumento no Node 24.

## Paralelismo e sharding

- Jobs sem dependência entre si começam juntos depois do Plan: build TS, lint Go, govulncheck, testes Go, Rust e CodeQL rodam ao mesmo tempo. Os testes unitários, as suítes black-box e a verificação de fixtures começam assim que o artefato `build` existe.
- O Vitest usa `--shard=n/2` por pacote; o Go divide a lista ordenada de pacotes em round-robin entre 2 shards.
- As suítes e2e, api e bdd rodam como jobs separados, todas contra o binário Go.
- O Rust roda lint e test como 2 jobs paralelos.

Para aumentar os shards, troque `shard: [1, 2]` na matrix e ajuste o `/2` (Vitest) ou o `2` passado ao `go-affected.sh` no mesmo job.

## Caches

| O quê | Como | Chave |
| --- | --- | --- |
| Store do pnpm | `actions/setup-node` com `cache: pnpm` (action composta [`setup-node-pnpm`](../../.github/actions/setup-node-pnpm/action.yml)) | `pnpm-lock.yaml` |
| Módulos Go + cache de build/teste | `actions/setup-go` | `server/go.sum` |
| golangci-lint | `golangci-lint-action` | chave própria |
| `target/` e registry do Rust | `Swatinem/rust-cache`, um por tarefa, mais um para o build WASM de release (action composta [`setup-rust-wasm`](../../.github/actions/setup-rust-wasm/action.yml), que também instala o CLI `wasm-bindgen` fixado por checksum) | `Cargo.lock` + toolchain |
| Chromium do Playwright (suítes e2e, api e bdd) | `actions/cache` em `~/.cache/ms-playwright` (action composta [`setup-playwright`](../../.github/actions/setup-playwright/action.yml)) | versão do Playwright |
| Saída do build | artefato `build` (`dist/` + binário Go), gerado uma vez e reutilizado por 7+ jobs | por execução |
| Camadas do Docker | Cache remoto persistente no Docker Build Cloud quando `DOCKER_CLOUD_BUILDER` está definida; execuções de fallback, fork e Dependabot leem o cache do GitHub Actions gravado na `main` pelo [`docker-cache.yml`](../../.github/workflows/docker-cache.yml) (`cache-to: type=gha,scope=docker,mode=max`, `outputs: type=cacheonly`). Um estágio só é refeito quando as entradas dele mudam (o build release do `paprika-sync` sozinho leva ~340 s a frio no runner do GitHub) | entradas de cada camada |

O GitHub deixa um PR ler os caches da própria ref e da branch base, nunca os de outro PR. Gravar o cache do Docker na `main` permite que todo PR leia dele; gravá-lo em cada PR custava ~210 s por execução para entradas que nenhum outro PR usaria.

## Outros workflows

Estes workflows rodam fora do gate de PR, cuidando de verificações pós-merge, deploys, caches e lançamentos:

| Workflow | Gatilho | O que faz |
| --- | --- | --- |
| [`main-health.yml`](../../.github/workflows/main-health.yml) | Todo push na `main`, semanalmente (segunda, 06:17 UTC) ou à mão | Roda CodeQL (actions, JavaScript/TypeScript, Go, Rust), `go vet`, `govulncheck`, `cargo-audit` (release com checksum fixado via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)) e `pnpm audit`. Dá à `main` uma linha de base própria de code scanning e um status de checagem, que diretórios de MCP como o Glama leem para a nota de manutenção. Não bloqueia merges. |
| [`scorecard.yml`](../../.github/workflows/scorecard.yml) | Todo push na `main`, alterações na proteção de branch, semanalmente (segunda, 06:23 UTC) ou à mão na `main` | Roda o [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika) (`ossf/scorecard-action`), publica a nota via OIDC para o badge do README (`publish_results: true`) e envia os alertas SARIF para o code scanning do GitHub. Fica em workflow próprio para atender às restrições de publicação do Scorecard. Não bloqueia merges. |
| [`fuzz.yml`](../../.github/workflows/fuzz.yml) | Semanalmente (domingo, 04:37 UTC) ou à mão (entrada `fuzztime`, padrão `30s`) | Roda o fuzzer nativo `testing.F` do Go nos 6 alvos do servidor (parsers de SVG/HTML/documento, decodificador Aseprite, detector de raster e validação de conteúdo de pacote), persiste o corpus via `actions/cache` e envia entradas com falha como artefato. Não bloqueia merges. |
| [`perf.yml`](../../.github/workflows/perf.yml) | Semanalmente (domingo, 05:17 UTC) ou à mão (entrada booleana opcional `webkit`) | Compila o Paprika (core, web, renderizador WASM e servidor Go), roda `pnpm test:perf` no documento sintético de pior caso com 15 mil nós (e opcionalmente `pnpm test:perf:webkit` em modo apenas relatório) e envia o relatório JSON como o artefato `perf-report` ([desempenho.md](desempenho.md)). Não bloqueia merges. |
| [`pages.yml`](../../.github/workflows/pages.yml) | Push na `main` que altera o site ou as docs | Workflow de deploy que gera o `apps/site` e publica no GitHub Pages ([apps/site/README.pt-BR.md](../../apps/site/README.pt-BR.md)). |
| [`docker-cache.yml`](../../.github/workflows/docker-cache.yml) | Push que muda arquivos empacotados na imagem Docker (pula bumps puros de `"version"` de release), semanalmente (segunda, 03:41 UTC) ou à mão | Grava o cache de camadas do Docker lido pelo job do PR (veja [Caches](#caches)) e mantém o cache de 7 dias do GitHub Actions aquecido em semanas sem push. |
| [`release-image.yml`](../../.github/workflows/release-image.yml) | Tag `v*` enviada ou à mão | Publica a imagem de container de uma versão, assinada e com SBOM ([docker.md](docker.md#imagens-publicadas)). |
| [`release-desktop.yml`](../../.github/workflows/release-desktop.yml) | Tag `v*` enviada ou à mão | Monta os pacotes desktop de Linux, macOS e Windows uma única vez por release, assina checksums/SBOM + proveniência SLSA e anexa automaticamente à release correspondente no GitHub quando ela existir. Não roda em PRs e não bloqueia merges ([lançamento](lancamento.md#o-corte)). |
| [`visual-verify.yml`](../../.github/workflows/visual-verify.yml) | À mão (`workflow_dispatch`, entradas `manifest`, `max_rounds`, `min_similarity`, `publish_url` opcional) | Compila o Paprika e o `paprika-render`, roda `paprika verify loop` (até 3 rodadas) e sobe `session.json`, `report.json`, capturas e PNGs de diff anotados como artefatos ([verificacao-visual.md](verificacao-visual.md)). Não bloqueia merges. |

## Segurança do workflow

- As permissões padrão são `permissions: contents: read` (ou `permissions: {}` no `scorecard.yml`); apenas o CodeQL recebe `security-events: write`, e o job `analysis` do Scorecard recebe `security-events: write` e `id-token: write` para envio do SARIF e publicação dos resultados via OIDC.
- Toda action de terceiros fica fixada por SHA de commit com a versão em comentário, e o Dependabot atualiza os dois. O job Plan cobra isso com o [`check-actions-pinned.mjs`](../../.github/scripts/check-actions-pinned.mjs), que imprime um `file:line` para cada `uses:` apontando para tag, branch, SHA curto ou SHA sem comentário de versão (actions locais `./…` e imagens `docker://…` são aceitas). Rode localmente:

  ```bash
  node .github/scripts/check-actions-pinned.mjs
  ```
- `actions/checkout` roda com `persist-credentials: false`.
- Os workflows usam o gatilho `pull_request` (nunca `pull_request_target`), assim PRs de forks rodam sem secrets e com token somente leitura.

## Secrets

O job Secret leak scan falha a PR quando o gitleaks encontra uma credencial em qualquer commit alcançável por ela, inclusive uma que um commit posterior removeu. Remover o secret do commit mais recente não basta: revogue ou rotacione a credencial primeiro e reescreva o histórico do git se for necessário.

Para um falso positivo, adicione `gitleaks:allow` em um comentário nessa linha, ou coloque o fingerprint do achado (impresso no log do job) em um arquivo `.gitleaksignore` na raiz do repositório. Rode a mesma checagem localmente:

```bash
gitleaks git --redact -v .
```

O **secret scanning** e o **push protection** do próprio GitHub (gratuitos em repositórios públicos) complementam o job porque bloqueiam pushes com token de provedor conhecido antes de chegarem à PR: **Settings → Code security → Secret Protection**.

## Dependabot

O Dependabot roda semanalmente (segunda-feira) com `cooldown` de 3 dias para npm (workspace pnpm), módulos Go (`server` e `proto/tools`), Cargo (`crates/render`, `crates/sync` e `apps/desktop/src-tauri`), imagens base do `Dockerfile`, imagens de serviços do `docker-compose` e GitHub Actions (workflows e actions compostas em `.github/actions/*`). Bumps minor e patch ficam agrupados por ecossistema, e famílias acopladas sobem juntas (`@ui-sdk/*`, `@tanstack/*`, `vello_cpu` + `vello_common`, `iroh*`/`n0-*` e `tauri*`). `wasm-bindgen` fica de fora porque está fixado com `=` para casar com o `wasm-bindgen-cli` em `crates/render/build.mjs` e no `setup-rust-wasm`, e `wgpu` ignora bumps semver-major para permanecer alinhado ao `vello`. As PRs do Dependabot passam pelo mesmo CI.

Atualizações de segurança (PRs para dependências vulneráveis fora do calendário) ficam configuradas em **Settings → Code security → Dependabot security updates**.

## Proteção de branch

Para bloquear merges com CI vermelho, crie uma regra ou ruleset para a `main` em **Settings → Rules** exigindo o status check **CI OK**. Os alertas do CodeQL também aparecem como o check `CodeQL` quando o code scanning está ativo.
