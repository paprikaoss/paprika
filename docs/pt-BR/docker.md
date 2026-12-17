# Docker

O `Dockerfile` na raiz reúne numa imagem só tudo de que o Paprika precisa, sem Chrome e sem precisar instalar mais nada no host:

- O servidor Go (MCP por HTTP e stdio, API HTTP/WS, SQLite)
- O app web (`apps/web`, com Tailwind) e o renderizador Rust/WASM (`crates/render`)
- O `paprika-render`, sidecar que desenha `render_screenshot` e os exports raster sem navegador ([ADR 0012](adr/0012-render-no-servidor-sem-chromium.md))
- O `paprika-sync`, sidecar de sincronização de time (`crates/sync`)

English: [docs/en-US/docker.md](../en-US/docker.md).

## Rodar

```bash
docker build -t paprika .
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data paprika
# canvas: http://localhost:4777   ·   MCP: http://localhost:4777/mcp
```

Ou rode com Compose (mesmas configurações mais o endurecimento abaixo, definidos em `compose.yaml`):

```bash
docker compose up -d --build
```

Conecte um agente do mesmo jeito que num servidor local: `claude mcp add --transport http paprika http://localhost:4777/mcp`.

### Rodar endurecido

A imagem roda com o sistema de arquivos da raiz em modo somente leitura e sem privilégios. O `compose.yaml` já ativa essas opções; com `docker run`, passe as flags abaixo:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  --read-only --tmpfs /tmp:size=256m,mode=1777 \
  --cap-drop=ALL --security-opt no-new-privileges \
  --memory 2g --pids-limit 512 \
  paprika
```

#### Sistema de arquivos, privilégios e usuário

Apenas dois caminhos aceitam escrita: `/data` (o volume com o banco, tokens, histórico de desfazer e chave do time) e `/tmp` (o socket Unix privado do `paprika-render`). O restante fica somente leitura, e os binários têm permissão `0555`.

O servidor escuta a porta 4777 (acima de 1024), então não precisa de nenhuma capability do Linux. Com `--cap-drop=ALL`, `CapEff` e `CapBnd` ficam zerados.

O container roda com `USER 65532:65532` numérico, para que o `runAsNonRoot` do Kubernetes possa conferir diretamente. Volumes nomeados nascem com o dono certo; um bind mount em `/data` precisa pertencer a esse uid (`chown 65532:65532 ./data`).

Como a base é a imagem distroless `static`, não existem `sh`, `apt`, `curl` nem `tar` lá dentro. Para inspecionar um container rodando, use `docker cp` ou `docker export`; para depurar os dados, monte o volume num container descartável seu. Não adicione um shell à imagem para isso.

#### Memória e limite de processos

Com o banco vazio, o servidor consome cerca de 12 MiB. Ele mantém na memória o workspace ativo e os dois workspaces lidos mais recentemente (por uma aba ou um agente); qualquer workspace parado por cinco minutos volta para o banco.

Workspaces ocupam bem mais memória do que espaço em disco. Um com 15 mil nós (2,8 MB de JSON) consome cerca de 75 MiB de heap do Go somando o histórico de desfazer. O `render_screenshot` sobe o `paprika-render` no primeiro uso e o mantém em execução. Enquanto desenha, ele segura um pixmap por screenshot (4 bytes por pixel, ou 7,7 MB para um frame 1600x1200). Por isso os exemplos separam 2 GiB de memória e 512 pids.

Num container, o servidor define um limite suave para o heap do Go em 60% do limite de memória, fazendo o coletor de lixo trabalhar mais antes que o kernel mate o processo. O `GOMEMLIMIT` sobrescreve esse limite. Acima de 80% dele, o servidor registra um aviso no log no máximo a cada dez minutos.

#### Encerramento e verificação de saúde

O `docker stop` envia `SIGTERM`, e o servidor encerra sozinho com código de saída 0 em bem menos de um segundo.

O `HEALTHCHECK` chama `/app/healthcheck`, um cliente estático pequeno para `GET /api/health` (já que a imagem não tem `curl`). Ele verifica a porta 4777 por padrão. Se você mudar a porta do servidor (`--port 5000`), defina `-e PAPRIKA_HEALTH_PORT=5000`; no Compose, `healthcheck.test: ["CMD", "/app/healthcheck", "5000"]` também funciona. Para comandos pontuais (`mcp`, `import`, `export`), passe `--no-healthcheck`.

### Modo time

O `compose.team.yaml` ativa a sincronização de time peer-to-peer ([sincronizacao-time.md](sincronizacao-time.md)) sobre o `compose.yaml`:

```bash
PAPRIKA_TEAM_NAME=Ana docker compose -f compose.yaml -f compose.team.yaml up -d --build
```

- `PAPRIKA_TEAM_NAME` define como os outros membros veem você (padrão `paprika`).
- A chave, o arquivo do time, os convites e o log de operações ficam em `/data/paprika.team/`, no mesmo volume do banco, sobrevivendo a `docker rm` e a atualizações. Faça backup do volume; perder a chave significa precisar de um novo convite.
- O endpoint Iroh escuta a porta UDP `4778` dentro do container. Atrás do NAT do Docker, os pares ainda se conectam por relays. Descomente `4778:4778/udp` no `compose.team.yaml` para conexões diretas. Só chaves da lista de permissão do time são aceitas, mas essa porta fica aberta para quem alcançar o host.
- O `paprika-sync` fica em `/app/paprika-sync`. Se o servidor avisar que não o encontrou, a imagem está quebrada ou foi customizada.
- Rode `docker compose up -d` (sem o segundo arquivo) para voltar ao modo local sem `--team`. Os dados do time permanecem no volume.

### Federação (opt-in)

O `compose.yaml` repassa `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL` e `PAPRIKA_FEDERATION` ao servidor. Ele também traz um serviço opcional `federation-proxy` (Caddy, `caddy:2.11.9-alpine` fixado por digest, rodando sem root) que sobe só com `--profile federation` e coloca TLS na frente do listener de federação (TCP 4778 dentro da rede Docker, nunca publicado no host; o UDP 4778 do modo time usa outro socket). Defina `PAPRIKA_FEDERATION_DOMAIN` (vazio recusa iniciar) e ative `PAPRIKA_TOKEN` ou `PAPRIKA_LOGIN=1` antes de usar `--profile federation`. Nada federa até você rodar `docker compose exec paprika /app/paprika federation consent`. Veja os passos e riscos em [federação](federacao.md).

O arquivo também repassa `PAPRIKA_EXPLORE` e `PAPRIKA_EXPLORE_BOOTSTRAP` (o Explorar fica desligado até `paprika explore consent`) e inclui o serviço opcional `explore-node`, ativo só com `--profile explore-node`. Esse serviço roda um nó permanente do Explorar (`paprika-sync --explore --node`) usando a mesma imagem, com UDP 4779 publicada, volume próprio, sem banco e sem API. Construa a imagem antes com `docker compose build`. Veja [explorar](explorar.md#rodando-um-nó-permanente).

### Dados, porta, exposição

O banco SQLite fica em `/data/paprika.db` dentro do container (`PAPRIKA_DB`). Como `/data` é um volume, documentos, tokens e o histórico de desfazer/refazer sobrevivem a `docker rm` e a atualizações da imagem. Faça backup com `paprika export` ou copiando o volume.

Mantenha a porta do host em 4777. Como proteção contra DNS rebinding (para impedir que uma página web visitada faça seu navegador falar com um Paprika sob outro nome), o servidor aceita apenas requisições com `Host` ou `Origin` em `localhost:4777`, `127.0.0.1:4777` ou `[::1]:4777`. Mapear `-p 8080:4777` devolve `403`. Para usar outra porta, troque os dois lados do mapeamento e a porta do servidor: `-p 127.0.0.1:5000:5000 paprika serve --host 0.0.0.0 --port 5000`, ajustando também a verificação de saúde acima.

Dentro do container, o servidor escuta em `0.0.0.0` para que o encaminhamento de porta do Docker funcione. A imagem define `PAPRIKA_BIND_INTERNAL=1` para que o `serve` trate esse bind como interno e não exija token. Publique a porta no loopback do host (`127.0.0.1:4777:4777`). Antes de publicar em qualquer outro endereço, defina `PAPRIKA_TOKEN` ([mcp](mcp.md#conectar-um-agente)), pois o servidor não consegue ver como o Docker expõe a porta.

#### Variáveis de ambiente

| Variável | Padrão | Finalidade |
| --- | --- | --- |
| `PAPRIKA_DB` | `/data/paprika.db` | Caminho do banco SQLite dentro do container. |
| `PAPRIKA_WEB_ROOT` | `/app/web` | Pasta que serve o app web. |
| `PAPRIKA_SYNC` | `/app/paprika-sync` | Caminho do sidecar de time (encontrado ao lado do binário). |
| `PAPRIKA_RENDER` | `/app/paprika-render` | Caminho do sidecar de renderização (encontrado ao lado do binário). |
| `PAPRIKA_TOKEN` | vazio | Exige credencial em `/api`, `/ws`, `/mcp` e no app web. Agentes enviam `Authorization: Bearer <token>`; navegadores abrem `http://localhost:4777/?token=<token>` uma vez ([mcp](mcp.md#conectar-um-agente)). O `compose.yaml` repassa essa variável junto com a antiga `PAPRIKA_MCP_TOKEN`. |
| `PAPRIKA_IMPORT_DIRS` | `/import` | Diretórios de onde ferramentas MCP podem ler arquivos locais (padrão `/import` somente leitura, nunca `/data`). |
| `PAPRIKA_UPDATE_CHECK` | sem valor | Defina `on` ou `off` para ligar ou desligar o aviso de versão nova em todos os navegadores e travar a escolha no app ([atualizar](instalar.md#atualizar)). |
| `PAPRIKA_INSTALL` | `docker` | Definida pela imagem para o aviso mostrar os passos de atualização no Docker. |

## Importar, exportar e stdio

O entrypoint da imagem é a CLI `paprika`, então todos os comandos funcionam sobre o mesmo volume:

```bash
# importa um .paprika.json para o banco do volume
docker run --rm -i --no-healthcheck -v paprika-data:/data paprika import /dev/stdin < packages/e2e/fixtures/demo.paprika.json
# exporta o workspace ativo (stdout)
docker run --rm --no-healthcheck -v paprika-data:/data paprika export > design.paprika.json
# lista os workspaces
docker run --rm --no-healthcheck -v paprika-data:/data paprika list
```

Para agentes que só falam stdio:

```json
{
  "mcpServers": {
    "paprika": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "--no-healthcheck", "--read-only", "--tmpfs", "/tmp:size=256m,mode=1777,noexec,nosuid,nodev", "--cap-drop=ALL", "-v", "paprika-data:/data", "paprika", "mcp", "--no-ui"]
    }
  }
}
```

Pare o container HTTP antes se os dois puderem escrever no mesmo volume ao mesmo tempo.

### Importar arquivos por caminho

As ferramentas MCP que leem uma imagem ou sprite a partir de um caminho (`import_image`, `import_sprite`, `compare_reference`, `analyze_image` e `render_screenshot` com `compare`) acessam o disco do servidor, e o container não enxerga os arquivos do host. O `compose.yaml` monta `./import` (ao lado do `compose.yaml`) em `/import` como somente leitura e define `PAPRIKA_IMPORT_DIRS=/import:/data`:

```bash
mkdir -p import && cp ~/art/hero.aseprite import/
# depois peça ao agente para importar /import/hero.aseprite
```

- Para montar outra pasta do host, rode `PAPRIKA_IMPORT_HOST=/outra/pasta docker compose up -d`.
- Para substituir as pastas permitidas dentro do container, ajuste `PAPRIKA_IMPORT_DIRS` (lista de caminhos separados por `:`). Caminhos inexistentes ou fora dessas pastas são recusados com um erro que lista as pastas permitidas.
- Com `docker run`, acrescente `-v "$PWD/import:/import:ro" -e PAPRIKA_IMPORT_DIRS=/import:/data`.
- Data URLs funcionam sem montar nenhuma pasta, até 3.500.000 bytes.

### Backups

O `paprika backup` roda ao lado do servidor, no mesmo container, e grava no volume (com Compose, use `docker compose exec paprika /app/paprika backup …`):

```bash
docker exec paprika /app/paprika backup --to /data/backups
# sem login, guarde a chave em outro lugar: sem ela os backups não abrem
docker exec paprika /app/paprika backup export-key > paprika-backup-key.txt
docker cp paprika:/data/backups ./paprika-backups
```

#### Restaurar um backup

Com login ligado (`PAPRIKA_LOGIN=1`), dispense o arquivo da chave. O backup abre com a senha ou um código de recuperação, e `docker run --rm -it --no-healthcheck -v paprika-new:/data -v "$PWD/paprika-backups:/in:ro" paprika restore /in/<arquivo>.paprika-backup` pede um dos dois.

Sem login, restaure num volume novo passando a chave pelo stdin (`--key -`), já que o usuário do container não consegue ler um arquivo `0600` do host:

```bash
docker run --rm -i --no-healthcheck -v paprika-new:/data -v "$PWD/paprika-backups:/in:ro" \
  paprika restore /in/<arquivo>.paprika-backup --key - < paprika-backup-key.txt
```

#### Backups agendados

Para agendar backups fora da máquina, passe o destino e as credenciais do bucket ao container. O servidor faz backup uma vez por dia por padrão (`serve --backup-every` altera o intervalo):

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  -e PAPRIKA_BACKUP_TO=s3://meu-bucket/paprika \
  -e PAPRIKA_BACKUP_S3_ENDPOINT=https://<conta>.r2.cloudflarestorage.com \
  -e PAPRIKA_BACKUP_S3_ACCESS_KEY_ID=<id> -e PAPRIKA_BACKUP_S3_SECRET_ACCESS_KEY=<segredo> \
  paprika
curl -s http://127.0.0.1:4777/api/backup/status
```

Formato, retenção, variáveis do S3 e verificações estão no [README do servidor](../../server/README.pt-BR.md#backups).

### Primeira configuração com login

Ligue o login com `PAPRIKA_LOGIN=1 docker compose up -d` (o `compose.yaml` repassa a variável; com `docker run`, acrescente `-e PAPRIKA_LOGIN=1`).

Com o login ligado, a primeira configuração fica restrita a um navegador no mesmo computador do servidor. Atrás do mapeamento de porta do Docker, o servidor enxerga o navegador vindo da bridge (`172.x`), e não do loopback, então a página pede para concluir a configuração pelo terminal. Gere um link de uso único pelo container e abra no navegador:

```sh
docker compose exec paprika /app/paprika setup-link
# ou: docker exec <container> /app/paprika setup-link
```

O comando fala com o servidor pelo loopback do próprio container, então só quem tem acesso para executar comandos no container recebe um link. Cada link funciona uma vez e vale por 10 minutos; pedir outro cancela o anterior, e nenhum dado secreto vai para o log. Ao abri-lo, a configuração fica reservada para aquele navegador pelos 30 minutos de sempre. Se você usar outra porta no host, passe `--open http://localhost:<porta>` para que o link impresso aponte para ela.

### Subir sozinho com login

Com o login ligado, um container reiniciado sobe travado até alguém digitar a senha. Para um servidor que precisa voltar sozinho, grave um arquivo de chave uma vez (depois da primeira configuração no navegador) numa pasta fora do volume pertencente ao usuário do container e monte-o em modo somente leitura:

```bash
mkdir paprika-key && sudo chown 65532:65532 paprika-key
docker run --rm -it --no-healthcheck -v paprika-data:/data -v "$PWD/paprika-key:/out" paprika key-file --out /out/paprika.key
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  -e PAPRIKA_LOGIN=1 -e PAPRIKA_KEY_FILE=/run/paprika.key \
  -v "$PWD/paprika-key/paprika.key:/run/paprika.key:ro" \
  paprika
```

O servidor recusa o arquivo se outros usuários puderem lê-lo ou se a instância nunca tiver sido configurada. Quem lê o arquivo consegue abrir os dados, então mantenha-o fora dos backups. Para revogar, apague o arquivo e reinicie o container. Veja o [SECURITY.md](SECURITY.md#modelo-de-ameaça-e-escopo) e o [README do servidor](../../server/README.pt-BR.md#login-experimental).

### Rodando comandos da CLI dentro do container com login e 2FA

Quando `PAPRIKA_LOGIN=1` e a verificação em duas etapas (TOTP) estão ativos, a primeira execução de um comando da CLI dentro do container que acessa o banco cifrado ou o chaveiro (por exemplo, `docker exec -it <container> /app/paprika backup --to /data/backups`) pede tanto a senha do dono quanto o código 2FA de 6 dígitos. Depois dessa autenticação, enquanto o servidor permanecer destravado, as execuções seguintes da CLI no container reutilizam essa sessão do ciclo atual sem pedir novamente até o servidor travar ou reiniciar.

## Screenshots sem navegador

O `paprika-render` desenha `render_screenshot` (nos dois renderizadores), `/api/screenshot`, `export_image` (PNG, JPEG, WebP e AVIF), `compare_reference` e `fit_to_reference` a partir de uma display list montada pelo core Go ([ADR 0012](adr/0012-render-no-servidor-sem-chromium.md)). O resultado traz `painter: "paprika-render"` e bate com o Chrome em 0,997 ou mais em todas as pranchas de fixture. Tudo o que ele não desenha aparece em `warnings`, agrupado por regra.

### Fontes

Texto em famílias diferentes da Inter usa o arquivo de fonte da própria família ([ADR 0016](adr/0016-texto-no-servidor-alem-da-inter.md)). O `paprika-render` baixa cada fonte do Google Fonts no primeiro uso e guarda o cache em `/data/fonts/cache`. Caracteres ausentes na família caem na Inter e depois na família Noto correspondente à escrita: CJK (japonês por padrão), árabe, hebraico, escritas índicas, tailandês e assim por diante. Emoji usam a Noto Color Emoji.

Nomes genéricos usam fontes Noto: `serif` usa Noto Serif e `monospace` usa Noto Sans Mono.

Para uso offline, coloque arquivos TTF ou OTF em `/data/fonts/local` ou nas pastas listadas em `PAPRIKA_FONT_DIRS`. O casamento usa o nome da família salvo dentro do arquivo. Defina `PAPRIKA_WEB_FONTS=off` para desligar os downloads.

O campo `warnings` informa qualquer família que não carregou (com o motivo e a pasta a usar) e os caracteres sem cobertura em nenhuma fonte, desenhados como caixas vazias. Runs de rich text e links ainda não são desenhados; o tamanho das caixas (texto `hug` e quebrado) usa métricas reais da fonte carregada (PAP-A-133) e volta para a estimativa compartilhada apenas quando a fonte não pode ser carregada.

### Efeitos e formas sem suporte

- Filtros de cor (`saturate`, `grayscale`, `brightness`, `sepia`, `invert` e `hue-rotate`, em `filter` ou `backdropFilter`) saem sem o efeito de cor; o desfoque permanece.
- Backdrop filter em elipse ou path, além de imagens remotas, GIF e SVG, não são desenhados.

## Alvos

Existe uma única imagem, sobre a distroless `static-debian13:nonroot`. `runtime` é o alvo padrão, e `--target slim` continua montando a mesma imagem para scripts que passam esse nome. O tamanho atual aparece no passo "Image sizes" do job `docker` na CI (a imagem antiga com Chrome tinha 354 MB / 162 MB).

Ela roda como uid/gid 65532, assim como as imagens anteriores, mantendo compatibilidade com volumes existentes.

### Argumentos de build e rótulos

Os rótulos OCI (`org.opencontainers.image.source`, `.licenses`, `.version`, `.revision`, `.created`) vêm de build args: `docker build --build-arg VERSION=1.2.3 --build-arg REVISION=$(git rev-parse HEAD) .` (o Compose lê `PAPRIKA_VERSION` e `PAPRIKA_REVISION`).

`VERSION` também define a versão do binário (`paprika --version` e `serverInfo.version` do MCP). Sem ele, o rótulo fica `dev` e o binário usa a versão do `package.json` da raiz com `+src` (`0.2.0+src`), que o [aviso de versão nova](instalar.md#ser-avisado-quando-houver-versão-nova) compara com as releases. Veja como cortar uma versão em [lançamentos](lancamento.md).

## Imagens publicadas

Cada versão é publicada pelo [`release-image.yml`](../../.github/workflows/release-image.yml) no GitHub Container Registry e no Docker Hub, para `linux/amd64` e `linux/arm64` sob as mesmas tags (o `docker pull` escolhe a arquitetura da máquina):

| Registry | Imagem |
| --- | --- |
| GHCR | `ghcr.io/paprikaoss/paprika` |
| Docker Hub | `paprikaoss/paprika` (definido pela variável do repositório `DOCKERHUB_IMAGE`; faz parte do [Docker-Sponsored Open Source Program](https://www.docker.com/community/open-source/application/), isento do limite de taxa para pulls anônimos) |

Toda versão recebe sua tag exata (`0.1.0`). As tags `<major>.<minor>` (`0.1`), `<major>` (a partir da 1.0) e `latest` avançam só quando a versão é estável e a mais recente, então um patch numa linha antiga ou um pre-release nunca as move.

Rode uma imagem publicada em vez de montar uma:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:1.0.0
```

### Verificar uma imagem

O digest (`sha256:…`) é o checksum da imagem; baixe e rode pelo digest para usar exatamente o que foi assinado. Verifique a assinatura, a atestação do SBOM e os metadados do BuildKit antes de rodar:

```bash
IMAGE=ghcr.io/paprikaoss/paprika@sha256:<digest>   # ou :<versão>
ID='^https://github.com/paprikaoss/paprika/.github/workflows/release-image.yml@refs/(tags/v.+|heads/main)$'
cosign verify "$IMAGE" \
  --certificate-identity-regexp "$ID" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation "$IMAGE" --type spdxjson \
  --certificate-identity-regexp "$ID" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  | jq -r '.payload' | base64 -d | jq '.predicate.packages | length'   # quantos pacotes o SBOM lista
docker buildx imagetools inspect "$IMAGE" --format '{{ json .SBOM }}'   # o SBOM que o BuildKit anexou
docker buildx imagetools inspect "$IMAGE" --format '{{ json .Provenance }}'
```

### Workflow de publicação

O workflow dispara quando uma tag `v*` é enviada (veja [lançamentos](lancamento.md)), ou manualmente pela aba Actions (**Release image** > **Run workflow**) para uma tag já existente, com **dry run** ligado por padrão (monta e roda o smoke test sem enviar nada). Nada mais publica imagens.

As duas plataformas compilam nativamente no Docker Build Cloud quando `DOCKER_CLOUD_RELEASE_BUILDER` ou `DOCKER_CLOUD_BUILDER` está definida (com `no-cache: true` nos builds da tag para que releases nunca reaproveitem camadas de cache de PRs, e fallback automático para o runner do GitHub em caso de indisponibilidade ou cota mensal esgotada). No fallback do runner do GitHub, as duas plataformas saem de um runner amd64 sem emulação de build: todo estágio que compila roda na máquina de build (`--platform=$BUILDPLATFORM`) e faz cross-compile para o alvo (PAP-A-200). Veja [como a imagem é montada](#como-a-imagem-é-montada).

Em ordem, o `release-image.yml`:

1. Monta a imagem amd64 a partir da tag com `VERSION`, `REVISION` e `CREATED` (a hora do commit da tag).
2. Confere se `paprika --version` imprime a versão certa e roda o smoke test da CI ([CI](#ci)).
3. Repete a checagem de versão e o smoke test no build arm64 sob QEMU.
4. Envia as duas plataformas como um índice de imagem com SBOM (SPDX) e proveniência (`mode=max`) do BuildKit anexados, conferindo depois se cada tag aponta para o digest enviado.
5. Assina o digest em cada registry com cosign (`--recursive`: o índice e a imagem de cada plataforma), sem chave privada armazenada (Sigstore: o certificado identifica este workflow e a tag).
6. Atesta o SBOM de cada plataforma com a mesma assinatura e verifica assinatura e atestação.
7. Guarda `sbom-amd64.spdx.json`, `sbom-arm64.spdx.json` (mais `sbom.spdx.json`, o de amd64 sob o nome antigo), `digests.txt` e `SHA256SUMS` como artefato do workflow.
8. Quando `DOCKERHUB_IMAGE` está definida, gera um resumo informativo de CVEs no Docker Scout para a imagem enviada ao Docker Hub e, em lançamentos estáveis mais recentes (os mesmos que movem `latest`), registra a imagem no ambiente `production` do Docker Scout.

### Configuração do repositório

Configuração única nas configurações do repositório no GitHub:

- Em **Secrets and variables** > **Actions** > **Variables**, defina `DOCKERHUB_IMAGE` como `<namespace>/paprika`. Sem ela, o workflow publica só no GHCR e emite um warning.
- Em **Variables** (opcional), defina `DOCKER_CLOUD_BUILDER` como `<namespace>/<builder>` (por exemplo `paprikaoss/paprikaoss-ci`) para rodar tanto o job `docker` do `ci.yml` quanto o `release-image.yml` no Docker Build Cloud, com fallback automático para o runner do GitHub quando estiver indisponível ou sem minutos mensais. Deixar vazia desliga o Build Cloud. Defina `DOCKER_CLOUD_RELEASE_BUILDER` caso queira que o `release-image.yml` use um builder dedicado separado do `DOCKER_CLOUD_BUILDER`.
- Em **Secrets**, cadastre `DOCKERHUB_USERNAME` e `DOCKERHUB_TOKEN` (um personal access token do Docker Hub com permissão *Read & Write* nesse repositório, não a senha da conta; em releases reais com `DOCKERHUB_IMAGE` definida, o `release-image.yml` usa esse token tanto para o Docker Build Cloud quanto para o push no Docker Hub). Para usar privilégio mínimo no Build Cloud em PRs e dry-runs de release, você pode cadastrar opcionalmente o secret `DOCKER_CLOUD_TOKEN` (um organization access token com `cloud-connect` e leitura de repositórios públicos; se ausente, os workflows reutilizam `DOCKERHUB_TOKEN`) e, apenas se esse token for um PAT pessoal em vez de um OAT da organização, a variável `DOCKER_CLOUD_USERNAME` (padrão: o `<namespace>` do builder).
- O GHCR não precisa de secrets extras porque o `GITHUB_TOKEN` do job faz o envio. Depois do primeiro envio, mude o pacote para **Public** nas configurações do pacote (o GHCR cria como privado) para permitir pull sem login.

O `cosign-release` no workflow não é uma action, então o Dependabot não o atualiza; atualize à mão junto com o instalador.

## Como a imagem é montada

O Dockerfile usa `# syntax=docker/dockerfile:1` e BuildKit para `linux/amd64` e `linux/arm64` (`docker buildx build --platform linux/amd64,linux/arm64 .`). Todo estágio que compila roda na máquina de build e faz cross-compile para o alvo: o módulo WASM e o app web independem da arquitetura, o Go compila com `GOARCH=$TARGETARCH` e os sidecars Rust compilam para `<arch>-unknown-linux-musl` usando o gcc cruzado do Debian (`gcc-<arch>-linux-gnu`) como linker e compilador C (para o `ring`) quando alvo e host diferem. Como o último estágio só copia arquivos, nenhum estágio de build precisa de QEMU. O `wasm-bindgen` roda na máquina de build e tem um download com checksum fixado por arquitetura.

Os estágios são independentes, permitindo que Rust, Go e Node compilem em paralelo. Cada um separa dependências do código da aplicação para que editar um arquivo-fonte refaça só o último passo:

1. `wasm` (`rust`): executa `cargo build --release --target wasm32-unknown-unknown` e `wasm-bindgen` (binário da release, com checksum fixado na mesma versão e checksum de `.github/actions/setup-rust-wasm`). As dependências compilam primeiro contra um crate vazio numa camada chaveada por `Cargo.toml`, `Cargo.lock` e `.cargo/config.toml` (que liga o SIMD do WASM), depois o crate em si. O estágio falha se `WASM_BINDGEN_VERSION` divergir do pin `=` em `crates/render/Cargo.toml`.
2. `sync` (`rust` + `musl-tools`, ou gcc cruzado): compila o `paprika-sync` como binário musl estático com símbolos removidos e caminhos de build remapeados (pelo ambiente do cargo, não pelo `Cargo.toml`), usando a mesma separação de dependências.
3. `render` (`rust` + `musl-tools`, ou gcc cruzado): compila o `paprika-render` (`--features server`) da mesma forma. O `build.rs` compila `proto/render/v1/render.proto` com `protox`, dispensando o `protoc`.
4. `web` (`node`, pnpm conferido contra `packageManager`): roda `pnpm install --frozen-lockfile --ignore-scripts --filter @paprika/web...` com o store do pnpm num cache mount, compila `packages/core`, copia o WASM do estágio 1 para `apps/web/src/wasm` e executa `vite build`. Confere se `dist/client/_shell.html` e um `.wasm` existem.
5. `server` (`golang`): baixa os módulos numa camada, compila os pacotes de terceiros na seguinte (listados por `go list -deps`) e compila o servidor com `CGO_ENABLED=0 -tags nodynamic -trimpath -ldflags "-s -w"` (`modernc.org/sqlite` é Go puro, e webp/avif ficam no WASM para o purego não puxar libc). Um cache mount semeado a partir dessa camada mantém rebuilds locais em poucos segundos. O cliente do `healthcheck` é um programa pequeno escrito no próprio Dockerfile.
6. `slim` / `runtime` (distroless `static`): copia o binário para `/app/paprika`, os sidecars para `/app/paprika-sync` (encontrado pelo `serve --team`) e `/app/paprika-render`, e o canvas para `/app/web` (`PAPRIKA_WEB_ROOT`).

O `.dockerignore` funciona como lista de permissão: o contexto de build leva apenas o que os estágios copiam, deixando testes, fixtures de teste e os outros apps de fora para que editá-los nunca invalide uma camada. O contexto tem 5,6 MB.

Imagens base e downloads são fixados: todo `FROM` usa `nome:tag@sha256:digest`, e tanto `wasm-bindgen` quanto `pnpm` (o tarball do npm) usam `ADD --checksum`.

## Manter os pins em dia

- Digests das imagens base: o Dependabot (ecossistema `docker` em `.github/dependabot.yml`) atualiza a tag e o digest das linhas `FROM` juntos. À mão, rode `docker buildx imagetools inspect <imagem>:<tag> --format '{{.Manifest.Digest}}'` e troque a parte `@sha256:`.
- Trocar uma base (para um espelho, registry interno ou CA injetada por causa de proxy): sobrescreva a referência fixada inteira com `docker buildx build --build-context rust:1.100-slim-trixie@sha256:<digest>=docker-image://<outra> .`.
- `wasm-bindgen`: mantenha `wasm-bindgen = "=…"` em `crates/render/Cargo.toml` igual a `WASM_BINDGEN_VERSION`, aos checksums amd64/arm64 no estágio `wasm-bindgen-tgz` e ao checksum x86_64 em `.github/actions/setup-rust-wasm`. O build confere os dois primeiros entre si; o Dependabot ignora esse crate.
- `pnpm`: mantenha `packageManager` em `package.json` igual a `PNPM_VERSION` e ao checksum no estágio `pnpm-tgz`. O build falha se a versão divergir. Calcule o checksum com `curl -sL https://registry.npmjs.org/pnpm/-/pnpm-<versão>.tgz | sha256sum`.
- Go: a tag `golang:` precisa ser no mínimo a versão da linha `go` de `server/go.mod` (`GOTOOLCHAIN=local` impede o toolchain de baixar outra versão).
- Node: a tag `node:` acompanha o piso de `engines` e a versão usada na CI.

## CI

O job `docker` em `.github/workflows/ci.yml` roda o hadolint no `Dockerfile`, constrói a imagem no Docker Build Cloud quando `DOCKER_CLOUD_BUILDER` está definida (caindo automaticamente para o runner do GitHub e o cache de camadas do GitHub Actions em PRs de fork/Dependabot, indisponibilidades ou ao esgotar a cota mensal), executa `.github/scripts/docker-smoke.sh` contra ela, barra CVEs `CRITICAL`/`HIGH` com correção via Trivy e grava no resumo do job uma comparação informativa do Docker Scout contra a última imagem publicada no Docker Hub (pulada em PRs de fork e do Dependabot, ou quando `DOCKERHUB_IMAGE` não está definida). Em seguida, monta a imagem arm64 (também preferindo o Docker Build Cloud com fallback local) e roda o mesmo smoke test sob QEMU com `SLOW=10` (dez vezes as esperas normais).

O smoke test executa o container endurecido (`--read-only --cap-drop=ALL --security-opt no-new-privileges`, com limites de memória e pids) e confere:

- Usuário numérico sem root, sem shell e nenhuma capability sobrando
- `HEALTHCHECK` ficando saudável
- Canvas e asset WASM servidos, com `Host` estranho recusado
- MCP em `/mcp`: `initialize`, `tools/list`, `create_nodes`, `render_screenshot` (desenhado pelo `paprika-render`, sem avisos) e `export_image`
- `/app/paprika-sync` presente com permissão `0555`
- Banco sobrevivendo a um restart do container
- Modo time (sidecar de pé e chave mantida no volume)
- `docker stop` limpo em menos de 8 segundos

O job roda quando um PR mexe em `Dockerfile`, `.dockerignore`, `compose.yaml` ou em qualquer código que entra na imagem (`server/`, `apps/web/`, `crates/render/`, `crates/sync/`, `packages/core/`), além das execuções completas. Veja [ci.md](ci.md).

Rode as mesmas verificações localmente (a porta precisa ser 4777):

```bash
docker build -t paprika:dev . && .github/scripts/docker-smoke.sh paprika:dev
```
