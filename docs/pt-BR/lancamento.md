[🇺🇸 English](../en-US/release.md) | 🇧🇷 Português

# Lançamentos

O Paprika é lançado manualmente. Nenhum workflow cria tag, publica ou envia imagem sozinho; uma versão só sai depois que o mantenedor aprova explicitamente aquela versão.

## Versões

As versões seguem o [Versionamento Semântico](https://semver.org/lang/pt-BR/). As tags Git usam o formato `v<versão>` (`v1.0.0`), enquanto o build embute o mesmo número sem o `v`.

O [`CHANGELOG.md`](CHANGELOG.md) mantém uma seção **Unreleased** (não lançado) para toda mudança visível para quem usa. Cortar uma versão transforma essa seção na entrada da versão no changelog.

### Como os builds recebem a versão

- O binário Go define `server.Version` em `server/internal/server/mcp.go` como `"dev"`, a menos que o build passe `-ldflags "-X github.com/paprikaoss/paprika/server/internal/server.Version=<versão>"`. O comando `paprika --version` imprime esse valor, e a resposta do `initialize` do MCP o informa em `serverInfo.version`.
- A imagem Docker recebe a versão pelo argumento de build `VERSION`, que preenche tanto a versão do binário quanto o rótulo `org.opencontainers.image.version` ([docker](docker.md)). Se um build da imagem omitir `VERSION` (como em `docker compose up --build`), ele lê `version` do [`package.json`](../../package.json) da raiz e adiciona `+src` no fim (`0.2.0+src`). Assim o [aviso de versão nova](instalar.md#ser-avisado-quando-houver-versão-nova) consegue comparar o build com as releases publicadas (os metadados de build não contam na comparação).
- O `pnpm build` e todo outro build informam `dev`, que nunca verifica se há versão nova.

## Antes do corte

Rode a lista inteira no commit que vai receber a tag. Se algum passo falhar, corrija antes de seguir.

1. Confirme que o portão da versão está fechado. Todo item que a ordem de prioridade do backlog coloca antes da versão precisa estar concluído (na 1.0.0, veja o [portão da 1.0](backlog.md#ordem-de-prioridade-portão-da-10-2026-12-09); na v0.1.0 foi o [portão da v0.1.0](backlog.md#ordem-de-prioridade-reconciliada-em-2026-11-28)).
2. Abra um único PR de versão que mova a seção **Unreleased** do `CHANGELOG.md` (e da [cópia em inglês](../../CHANGELOG.md)) para `## <versão> - <data>` e atualize `version` em todo `package.json` (o `release-image.yml` recusa uma tag cujo `package.json` da raiz diga outra coisa) e no [`server.json`](../../server.json). PRs de bump puro de versão validam `server.json` + segredos sem reconstruir em dobro a imagem Docker nem os pacotes desktop nos 4 SOs (que são compilados uma única vez de forma hermética na tag `v*`). Adicione o rótulo `ci:full` apenas quando quiser forçar uma varredura completa da CI antes do merge ([CI](ci.md)). Só faça merge com a CI verde.
3. Rode `pnpm check` nesse commit, em um checkout limpo (`pnpm install --frozen-lockfile`).
4. Verifique a paridade de GPU em hardware real. Faça o build do renderizador WASM e do app antes (`pnpm --filter ./apps/web build:wasm` e depois `pnpm build`; sem eles a rodada falha) e então rode `pnpm test:gpu` em uma máquina com adaptador WebGPU de hardware e navegador com janela (a CI não tem nenhum dos dois). Nenhuma cena pode terminar como `gpu-divergent`. Veja como rodar e ler o relatório na [rodada de paridade de GPU](research/gpu-parity-2026-11-28/README.md).
5. Rode `pnpm test:perf`. Nenhum orçamento com `enforce: true` pode falhar ([desempenho](desempenho.md)).
6. Monte a imagem Docker com a versão do lançamento e confira tanto a versão informada quanto o smoke test:

   ```bash
   VERSION=1.0.0   # a versão que você está cortando
   docker build \
     --build-arg VERSION=$VERSION \
     --build-arg REVISION=$(git rev-parse HEAD) \
     --build-arg CREATED=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
     -t paprika:$VERSION .
   docker run --rm --no-healthcheck paprika:$VERSION --version        # mostra a versão, não "dev"
   .github/scripts/docker-smoke.sh paprika:$VERSION                   # o mesmo smoke test da CI
   ```

7. Peça a aprovação do mantenedor, enviando os resultados da lista. Sem um sim explícito para esta versão, pare aqui.

## O corte

Crie a tag no commit de merge do PR de versão e envie para o repositório:

```bash
VERSION=1.0.0                     # a versão que você está cortando
git fetch origin main
git switch --detach origin/main   # o commit de merge do PR de versão
git tag -a v$VERSION -m "Paprika $VERSION"
git push origin v$VERSION
```

Crie a release no GitHub a partir dessa tag, usando a seção da versão do `CHANGELOG.md` como notas.

### Imagens Docker e Official MCP Registry

Enviar a tag dispara o [`release-image.yml`](../../.github/workflows/release-image.yml), que monta a imagem a partir da tag, roda o smoke test, analisa com Trivy e publica no GHCR e no Docker Hub, assinada e com SBOM ([imagens publicadas](docker.md#imagens-publicadas)). Assim que a imagem é publicada e verificada, o job `publish-mcp-registry` valida o [`server.json`](../../server.json) e publica `io.github.paprikaoss/paprika` no [Official MCP Registry](https://registry.modelcontextprotocol.io) via GitHub Actions OIDC (verificado pelo rótulo OCI `io.modelcontextprotocol.server.name` no `Dockerfile`). Confira que a execução terminou verde e que todas as tags listadas no resumo existem antes de anunciar o lançamento.

Se a release do GitHub para a tag já existir quando o workflow terminar, ele anexa automaticamente `sbom*.spdx.json`, `digests.txt` e `SHA256SUMS-image` à release; caso contrário, baixe-os do artefato `paprika-<versão>-image` e anexe-os ao criar a release.

Para publicar uma tag cortada antes de o workflow existir (v0.1.0), rode manualmente no GitHub em **Actions → Release image → Run workflow**, informe a tag e deixe **dry run** desligado.

### Pacotes desktop (prévia)

O app desktop ([ADR 0017](adr/0017-app-desktop-tauri.md), aceito) é gerado pelo [`release-desktop.yml`](../../.github/workflows/release-desktop.yml). Esse workflow roda apenas na tag `v*` enviada (ou `workflow_dispatch` manual), construindo os pacotes nos 4 SOs uma única vez de forma hermética por lançamento; PRs que alteram `apps/desktop/src-tauri/` rodam o job rápido `Desktop shell` (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) em [`ci.yml`](../../.github/workflows/ci.yml).

Ele gera pacotes com a versão do lançamento para três plataformas:

- Linux: `.deb` e AppImage
- macOS: `.dmg` para Apple Silicon e `.dmg` para Intel
- Windows: instalador NSIS (`-setup.exe`, x64)

Cada pacote passa por um smoke test no próprio sistema (no Linux, sob Xvfb): uma instalação nova aguarda a primeira configuração, o servidor empacotado informa a versão do lançamento e matar o app não deixa servidor para trás. Em um push de tag, o job `finalize` gera `SHA256SUMS` unificado + SBOM SPDX (`sbom-desktop.spdx.json`), assina ambos sem chave com Sigstore (`SHA256SUMS.sigstore.json` e `sbom-desktop.spdx.json.sigstore.json`) e cria um attestation SLSA de proveniência de build no GitHub exportado junto aos pacotes como `paprika-desktop-<versão>.intoto.jsonl`.

Se a release do GitHub para a tag já existir quando o job `finalize` terminar, o job `attach` anexa automaticamente os pacotes, `SHA256SUMS`, `SHA256SUMS.sigstore.json`, `sbom-desktop.spdx.json`, `sbom-desktop.spdx.json.sigstore.json` e `paprika-desktop-<versão>.intoto.jsonl` à release; caso contrário, baixe-os do artefato `paprika-desktop-<versão>-release` e anexe-os ao criar a release. Quem baixar os pacotes pode verificá-los antes de abrir:

```bash
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json \
  --certificate-identity-regexp '^https://github\.com/paprikaoss/paprika/\.github/workflows/release-desktop\.yml@refs/tags/v.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
sha256sum -c --ignore-missing SHA256SUMS
gh attestation verify <arquivo-do-pacote> --repo paprikaoss/paprika
```

Entre lançamentos, você pode empacotar localmente com `pnpm desktop:package` (precisa de Go, Rust e dos headers do WebKitGTK; veja `apps/desktop/README.pt-BR.md`).

Os pacotes de macOS e Windows ainda não são assinados (PAP-A-141). Avise isso nas notas da release para quem instalar saber o que esperar na primeira abertura:

- O macOS pede confirmação na primeira abertura. É possível abrir com **botão direito › Abrir** ou em **Ajustes do Sistema › Privacidade e Segurança › Abrir Mesmo Assim** (o app leva uma assinatura ad hoc para rodar no Apple Silicon).
- O SmartScreen do Windows mostra um aviso. É possível seguir em **Mais informações › Executar assim mesmo**.

## Depois do corte

- No PR seguinte, adicione novamente uma seção **Unreleased** vazia no topo dos dois changelogs.
- Se uma versão sair com problema, corrija em uma nova versão de patch. Nunca mova nem reaproveite uma tag.
