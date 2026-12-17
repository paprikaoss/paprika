[🇺🇸 English](README.md) | 🇧🇷 Português

# Servidor do Paprika em Go

O servidor do Paprika: todas as ferramentas MCP ([a lista](../docs/pt-BR/mcp.md#ferramentas-mcp)) (stdio e Streamable HTTP em `/mcp`), operações atômicas com undo/redo compartilhado, o protocolo WebSocket do canvas (`/ws`), a API HTTP, e lint, export e screenshot. Os dados ficam em **SQLite**; arquivos `.paprika.json` entram e saem com `import` e `export`. Nasceu como port do antigo servidor TypeScript, removido quando o Go passou a cobrir tudo. Por que e como: [ADR 0001](../docs/pt-BR/adr/0001-servidor-go-sqlite.md).

## Compilar e rodar

Requisitos: Go 1.26+ (o comando `go` baixa o toolchain se precisar). Screenshots e exportações raster são desenhados pelo sidecar `paprika-render` (`crates/render`, montado pelo `pnpm build`; `$PAPRIKA_RENDER` ou ao lado do binário), sem navegador ([ADR 0012](../docs/pt-BR/adr/0012-render-no-servidor-sem-chromium.md)). `import_html` com `computed: true` usa o parser de CSS embutido em `internal/core` (sem Chromium).

```bash
pnpm install && pnpm build            # compila o app web (apps/web/dist/client) e o servidor (pnpm go:build)
                                      # → server/bin/paprika

B=server/bin/paprika
$B import packages/e2e/fixtures/demo.paprika.json --db design.db   # imprime o id do documento
$B serve --db design.db
# canvas: http://127.0.0.1:4777   ·   MCP: http://127.0.0.1:4777/mcp
$B export --db design.db -o design.paprika.json       # de volta para um arquivo, por exemplo para commitar
```

Conecte um agente via HTTP:

```bash
claude mcp add --transport http paprika http://127.0.0.1:4777/mcp
```

ou via stdio:

```json
{ "mcpServers": { "paprika": { "command": "<CAMINHO>/server/bin/paprika", "args": ["mcp", "--db", "<CAMINHO>/design.db"] } } }
```

## Comandos

| Comando | O que faz |
|---|---|
| `paprika serve [--db F] [--doc ID] [--port 4777] [--host 127.0.0.1] [--web DIR] [--team] [--login] [--backup-to D]` | Canvas, API HTTP, MCP via HTTP e WebSocket (`paprika serve --help` lista todas as flags) |
| `paprika mcp [--db F] [--doc ID] [--port 4777] [--no-ui] [--url U]` | MCP via stdio; também serve o canvas se a porta estiver livre. Quando o banco tem login (`<db>.keys`) ou `--url` é passado, repassa ao servidor que está rodando, com `$PAPRIKA_AGENT_TOKEN` |
| `paprika import ARQUIVO.paprika.json [--db F] [--replace]` | Valida e grava um documento (o histórico começa vazio) |
| `paprika export [--db F] [--doc ID] [--root ID] [-o ARQUIVO]` | Escreve o documento como `.paprika.json` (stdout sem `-o`) |
| `paprika list [--db F]` | Lista os documentos do banco |
| `paprika backup --to PASTA\|s3://BUCKET/PREFIXO [--db F] [--keep-daily 7] [--keep-weekly 4]` | Grava um backup criptografado numa pasta ou num bucket compatível com S3 ([Backups](#backups)); `paprika backup export-key` imprime a chave |
| `paprika restore ARQUIVO.paprika-backup [--db F] [--key K]` | Restaura um backup num banco que ainda não existe |
| `paprika lib export ID_DA_BIBLIOTECA [--db F] [--version N] [-o ARQUIVO] [--license SPDX] [--author NOME] [--key K]` | Grava uma versão publicada de biblioteca como pacote `.paprika-lib` assinado ([Pacotes de biblioteca](#pacotes-de-biblioteca)) |
| `paprika lib import ARQUIVO.paprika-lib [--db F] [--accept-new-key]` | Confere um pacote de biblioteca e adiciona a biblioteca, ou uma versão nova de uma biblioteca de fora |
| `paprika lib rotate-key [--db F] [--key K] [--port P]` | Troca a chave de publicador, com a antiga assinando a passagem |
| `paprika setup-link [--port 4777] [--open URL]` | Imprime um link de uso único que reserva a primeira configuração do login para o navegador que o abrir (Docker, [Login](#login-experimental)) |
| `paprika key-file --out ARQUIVO [--db F]` | Depois da senha, grava o arquivo de chave com que o `serve --login --key-file` sobe destravado |
| `paprika federation consent\|off\|status\|publish ID --handle H\|withdraw ID\|follow @H@S\|unfollow @H@S\|poll\|block domain\|actor V\|unblock domain\|actor V [--db F]` | Federação por ActivityPub, opt-in: aceitar os riscos, desligar, ver, publicar ou retirar uma biblioteca, seguir ou deixar de seguir uma biblioteca de outro servidor, ler agora os outboxes seguidos, bloquear ou desbloquear um domínio ou um ator ([federação](../docs/pt-BR/federacao.md)); `serve --federation-listen ENDEREÇO` sobe o listener |
| `paprika explore consent\|off\|status\|publish ID [--tags T] [--license SPDX]\|withdraw ID\|list\|search [PALAVRAS] [--tag T]\|block\|unblock publisher\|library V\|blocks\|blocklist add URL --key K\|remove URL\|list\|sign ARQUIVO --key K [--db F]` | Explorar (Comunidade), opt-in e separado da federação: aceitar os riscos, desligar, ver, anunciar ou parar de anunciar uma biblioteca no tópico de gossip, listar e buscar as entradas ouvidas, bloquear um publicador ou uma biblioteca, assinar ou criar uma lista de bloqueio ([explorar](../docs/pt-BR/explorar.md)); o `serve` entra no tópico enquanto o consentimento vale |

Cada comando tem seu próprio `--help` (`paprika serve --help`, `paprika help export`). As flags podem vir antes ou depois dos posicionais. `paprika version` e `-v`/`--version` imprimem a versão. O texto de ajuda segue em português por enquanto.

Autocompletar no shell para bash, zsh e fish:

```bash
source <(paprika completion bash)
paprika completion zsh > "${fpath[1]}/_paprika"
paprika completion fish > ~/.config/fish/completions/paprika.fish
```

Um comando desconhecido sai com código 2 e sugere o mais parecido; uma flag inválida ou qualquer erro em execução sai com código 1.

Padrões: `--db` é `./paprika.db` (ou `$PAPRIKA_DB`); `--doc` é o documento atualizado mais recentemente, e um vazio é criado quando o banco está vazio. `--web` (uma pasta cuja entrada é `_shell.html` ou `index.html`) usa `$PAPRIKA_WEB_ROOT` e depois o app (`apps/web/dist/client`, ou `web` ao lado do binário).

## Armazenamento

| Tabela | Conteúdo |
|---|---|
| `documents` | id, formato, nome, `root_ids` (JSON), versão, datas |
| `tokens` | uma linha por token: nome, valor JSON, ordem |
| `modes` | uma linha por modo de tema (`document.modes`): nome, ordem e os tokens que ele sobrescreve, em JSON |
| `nodes` | uma linha por nó: id, `parent_id`, `type`, `name`, ordem e o JSON validado do nó em `data` |
| `history` | pilhas de desfazer e refazer: autor, rótulo, ops, ops inversas, horário |

Cada mudança (documento + histórico) é uma transação SQLite, gravada antes de o agente ou o canvas receber a resposta, então o undo/redo sobrevive a reinícios. Só os nós e tokens alterados são regravados. Dois processos no mesmo banco (`serve` + `mcp`) enxergam as gravações um do outro em ~300 ms (`PRAGMA data_version`). As tabelas foram pensadas para leitura com SQL simples, por exemplo `sqlite3 design.db "SELECT id, name FROM nodes WHERE type = 'text'"`; escreva pelo servidor, para valer a validação e o histórico.

### Migrações

O esquema é versionado com [goose](https://github.com/pressly/goose) ([ADR 0014](../docs/pt-BR/adr/0014-migracoes-sqlite-goose.md)); `goose_db_version` guarda as versões aplicadas. O `OpenDB` atualiza o banco ao abrir:

- Em dia: nada roda.
- Atrasado: pega a `paprika_migration_lock` (um processo migra, os outros esperam até 30 s), copia o banco para `<db>.v<de>-to-v<para>.<hora UTC>.bak` com `VACUUM INTO` quando ele já tem documentos e aplica as migrações que faltam, cada uma na sua transação. Uma migração que falha é desfeita e tentada de novo na próxima abertura.
- Adiantado (gravado por um Paprika mais novo): recusa abrir. Atualize o Paprika ou restaure um `.bak`.

Para mudar o esquema, acrescente a próxima versão em `internal/server/migrations/`; nunca edite uma já aplicada:

- SQL: `00003_nome_curto.sql` começando com `-- +goose Up`.
- Go (para dados, por exemplo reescrever o JSON de `nodes.data`): acrescente `goose.NewGoMigration(3, &goose.GoFunc{RunTx: fn}, nil)` a `goMigrations` em `migrate.go`.

Não há migrações de descida; voltar é restaurar o backup. Acrescente um teste em `migrate_test.go` que abre um banco na versão anterior. O driver do SQLite é o `github.com/ncruces/go-sqlite3` (SQLite traduzido de WASM para Go puro, sem cgo), registrado com o FTS5 em `internal/sqlitedriver`; abra bancos com `sql.Open("sqlite3", …)` depois de importar esse pacote.

## Estrutura

```
cmd/paprika        CLI
contract/          contrato MCP servido como está (definições das ferramentas, instruções, guia pt-BR) + script de medida do @paprika/core
internal/jsonv     valores JSON com semântica de JavaScript (ordem de chaves, formato de números, JSON.stringify)
internal/zod       o subconjunto do zod v4 usado pelo core, com as mesmas mensagens
internal/core      port de @paprika/core: schema, applyOps, History, nodeStyle, render/export, lint, outline, path
internal/server    store SQLite, MCP (JSON-RPC via stdio e HTTP), API HTTP, WebSocket, screenshot (sidecar paprika-render)
internal/…         backup, keystore e totp (login), team, federation e explore, libpkg (pacotes de biblioteca), export, render, fonts, vision e visualdiff (ferramentas de imagem), aseprite, sqlitedriver
scripts/           geradores das fixtures e do script de medida (rodam com Node sobre o build do @paprika/core)
```

## Testes e o core de referência

O `@paprika/core` (TypeScript) continua sendo a referência: o canvas roda ele, e o `internal/core` precisa produzir os mesmos resultados. Três camadas conferem o servidor:

1. **Fixtures golden** (`internal/core/testdata/golden.json`, de `scripts/gen-golden.mjs`): resultados e erros de operações, JSON de erro do zod, histórico, outline, lint, HTML, React, CSS de cada nó de 23 documentos, parse/bounds de paths, cores, import de SVG/HTML, export SVG (a partir do `layout(doc)`, mais overrides opcionais de medida sintética) e 500 passos aleatórios com semente. O `go test` compara byte a byte.
2. **Suíte black-box da API** (`packages/e2e/test/api.test.ts`): MCP via HTTP e stdio (incluindo o contrato servido), WebSocket, API HTTP e checagem de Host/Origin, contra um processo servidor.
3. **E2E do canvas** (`packages/e2e/test/e2e`): o Playwright dirige o canvas servido pelo binário, incluindo o renderizador WASM.

```bash
pnpm go:test            # go vet + go test (fixtures, SQLite, MCP, HTTP, WebSocket)
pnpm test:api           # suíte black-box da API contra server/bin/paprika
pnpm test:e2e           # E2E do canvas contra server/bin/paprika
pnpm check              # tudo + falha se as fixtures ou o script de medida estiverem desatualizados
```

`PAPRIKA_SERVER_BIN=<caminho>` roda as duas suítes contra outro binário.

Depois de mudar `packages/core`: `pnpm build && pnpm go:golden`, e faça o `pnpm go:test` passar de novo. O contrato MCP (`contract/mcp.json`, `contract/guide.pt-BR.md`) é editado à mão: uma ferramenta nova ou alterada atualiza ele, o handler em `internal/server/mcp.go`, um teste Go e um cenário na suíte da API.

## Notas de comportamento

- `GET /api/health` devolve `file` (o caminho do banco), `storage: "sqlite"` e `docId`. `GET /api/export` baixa o documento ativo como `.paprika.json`.
- Os workspaces são os documentos do banco; abrir um (`manage_workspace` com `action: "open"`, ou a tela inicial) carrega o histórico de undo gravado daquele documento.
- Sem observação de arquivo: edite um `.paprika.json` e rode `import --replace`, ou passe pelo servidor.
- `GET /mcp` responde 405 (servidor sem estado, sem stream SSE avulso; os clientes MCP lidam com isso).
- Um undo que falha mantém a entrada no histórico em vez de descartá-la.

## Backups

`paprika backup --to <pasta|s3://bucket/prefixo>` (ou `$PAPRIKA_BACKUP_TO`; `$PAPRIKA_BACKUP_DIR` continua valendo) grava um arquivo criptografado, `paprika-<hora UTC>.paprika-backup`, com o servidor ligado ([ADR 0015](../docs/pt-BR/adr/0015-acesso-criptografia-backups.md), [ADR 0021](../docs/pt-BR/adr/0021-conta-chaves-backups.md), PAP-A-179):

- **O que entra:** uma cópia consistente do banco (`VACUUM INTO`, com o WAL), o chaveiro do login `<db>.keys` quando existe e a pasta do time (`<db>.team/` ou `--team-dir`). Um `manifest.json` lá dentro lista cada arquivo com tamanho e SHA-256.
- **Formato `paprika-backup/1`:** uma linha de texto com o formato, uma linha JSON com o cabeçalho público (formato, hora, destinatário) e um tar.gz cifrado com [age](https://age-encryption.org) para uma chave pública híbrida pós-quântica (ML-KEM-768 + X25519, os destinatários `age1pq1…` do age; X25519 puro está obsoleto no age 1.4). Sem a chave privada nada ali pode ser lido. O arquivo é gravado como `.partial` e renomeado quando termina, com modo 0600.
- **A chave, sem login:** o primeiro backup cria `<db>.backup-key` (modo 0600; um modo mais aberto é recusado) e avisa. **Guarde uma cópia em outro lugar** (`paprika backup export-key` imprime a chave): sem ela os backups não abrem. `--key` escolhe outro arquivo, e `paprika restore --key -` lê a chave do stdin.
- **A chave, com login** ([ADR 0021](../docs/pt-BR/adr/0021-conta-chaves-backups.md), D1): a chave de backup mora no chaveiro. O primeiro destravamento cria a chave, ou leva para lá um `<db>.backup-key` que já exista, e grava a metade pública em `<db>.backup-pub`, então `paprika backup` roda sem senha. Cada arquivo leva uma cópia do chaveiro selado no cabeçalho público, então **a senha ou um código de recuperação abre o backup**: não é preciso guardar mais nada. `paprika backup` antes do primeiro destravamento pede para destravar uma vez. Um `<db>.backup-key` antigo fica onde está (backups feitos antes do login ainda precisam dele); apague quando não precisar mais deles. `paprika backup export-key` passa a pedir a senha ou um código. Quem tiver um arquivo pode tentar adivinhar a senha offline, por isso ela exige 12 caracteres ou mais e o Argon2id é lento de propósito; códigos de recuperação não dá para adivinhar.
- **Retenção:** depois de cada backup, a pasta fica com o mais novo, o mais novo de cada um dos últimos `--keep-daily` dias (7) e o mais novo de cada uma das últimas `--keep-weekly` semanas ISO (4). Só arquivos com nome de backup são apagados.
- **Restaurar:** `paprika restore <arquivo> --db <caminho novo> [--key <chave guardada>]` pede a senha ou um código de recuperação quando o arquivo veio de uma instância com login (no terminal sem eco, ou uma linha no stdin) e, nos outros casos, usa o arquivo da chave. Recusa se o banco, `<db>-wal`, `<db>.keys` ou a pasta do time já existem. Confere cada arquivo com o manifesto e roda `PRAGMA integrity_check` no banco antes de colocar qualquer coisa no lugar, então chave errada ou arquivo danificado não deixam nada para trás. Um banco de versão antiga é migrado no próximo `serve`, com a cópia de sempre antes da migração. A instância restaurada destrava com a mesma senha; depois de restaurar com um código de recuperação, destrave com esse código e escolha uma senha nova, o que aposenta o código.
- **Destino compatível com S3** (PAP-A-180): `--to s3://bucket/prefixo` envia o arquivo para AWS S3, Cloudflare R2, Backblaze B2, MinIO ou qualquer armazenamento compatível com S3, e aplica a retenção lá. As credenciais vêm só do ambiente, nunca de uma flag: `PAPRIKA_BACKUP_S3_ACCESS_KEY_ID` e `PAPRIKA_BACKUP_S3_SECRET_ACCESS_KEY` (ou os habituais `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN`), o endpoint de `PAPRIKA_BACKUP_S3_ENDPOINT` (ou `AWS_ENDPOINT_URL_S3`/`AWS_ENDPOINT_URL`; AWS quando vazio, por exemplo `https://<conta>.r2.cloudflarestorage.com` para o R2) e a região de `PAPRIKA_BACKUP_S3_REGION` (ou `AWS_REGION`). `http://` sem TLS só é aceito para `localhost`. O arquivo é montado ao lado do banco, enviado, e a cópia local apagada; um objeto com o mesmo nome nunca é sobrescrito. O arquivo é cifrado antes de sair, então o bucket só guarda texto cifrado. Para restaurar, baixe o arquivo antes (`aws s3 cp`, `rclone` ou o console do provedor) e rode `paprika restore` nele.
- **Agenda no `serve`** (PAP-A-180): `paprika serve --backup-to <pasta|s3://…>` (ou `$PAPRIKA_BACKUP_TO`) faz backup a cada `--backup-every` (24h por padrão; `0` desliga), com a retenção padrão. A primeira execução vence um intervalo depois do arquivo mais novo que já está no destino, ou na hora se não houver nenhum. Uma execução que falha é tentada de novo depois de 15 minutos. Com login, espera a primeira configuração e o destravamento (a chave de backup é criada nele) e roda assim que ele acontece. `GET /api/backup/status`, atrás das mesmas regras de acesso do resto de `/api`, devolve `{configured, destination, everySeconds, retention, running, waiting, next, last: {at, ok, file, size, error}}`; o destino aparece sem credenciais, e `{configured: false}` quer dizer sem agenda. `POST /api/backup/run` adianta o próximo backup agendado para agora (`202` com o status; `409` sem agenda ou com um em andamento). O app mostra tudo isso em **Configurações › Backups**.
- **Docker:** `docker exec <container> /app/paprika backup --to /data/backups` (a imagem já define `PAPRIKA_DB`) e depois copie a pasta para fora; ou defina `PAPRIKA_BACKUP_TO` (e as variáveis do S3) no container para a agenda.

## Pacotes de biblioteca

`paprika lib export` grava uma versão publicada de uma biblioteca como arquivo `.paprika-lib`, formato `paprika-lib/1` ([ADR 0020](../docs/pt-BR/adr/0020-comunidade-e-federacao.md), seção 1; PAP-A-167): um zip com `manifest.json`, a `signature` ed25519 dele, o `snapshot.json` e o `summary.json` da versão, cada parte com hash BLAKE3 no manifesto. Sem `--version` pega a mais recente; sem `-o` o arquivo é `<id>-v<versão>.paprika-lib`. `--license` recebe uma expressão SPDX e `--author` o nome que as pessoas veem.

- **A chave de publicador:** o primeiro export cria `<db>.publisher-key` (ed25519, modo 0600; um modo mais aberto é recusado) e mostra a impressão dela. Quem importa seus pacotes reconhece você por ela, então **guarde uma cópia em outro lugar**. `--key` escolhe outro arquivo. Todo backup a leva. Com login ela mora no chaveiro: o primeiro destravamento copia um arquivo antigo para lá (apague o arquivo quando houver um backup novo), ou o primeiro pacote que o servidor assina a cria lá, e o `paprika lib export` pede a senha para lê-la. Com login, `paprika lib rotate-key` pede a senha do dono (e o código 2FA quando ativo) e faz a troca pelo servidor rodando (`POST /api/auth/publisher-key/rotate`), guardando a chave antiga no chaveiro e a cadeia de rotações em `<db>.publisher-key.rotations` (PAP-A-212).
- **O import** confere a assinatura e cada hash antes de gravar qualquer coisa, valida o snapshot contra o schema do documento e recusa o que faria o Paprika buscar algo fora: imagens e assets em outro servidor, imagens SVG, `url()` ou `@import` em qualquer valor. Tetos: 64 MiB por pacote, 128 MiB por parte descompactada. A biblioteca mantém o id e a versão mantém número, notas e impressão; o autor (ou a impressão da chave) aparece como quem publicou. Uma biblioteca local com o mesmo id nunca é substituída.
- **Confiança** (PAP-A-168): uma biblioteca importada registra de onde veio e a chave de publicador que segue (`library_origins`), mostradas como `origin` e `readOnly` na biblioteca. Ela é **só leitura**: mudanças, desfazer, renomear, descrição e publicar são recusados (403 no HTTP), e ela não é exportada de novo sob outra chave. Importar um pacote mais novo da mesma biblioteca acrescenta a versão nova e atualiza a biblioteca viva, quando ele vem assinado pela mesma chave ou por uma chave para a qual ela passou o posto; qualquer outra chave é recusada, a não ser que você confirme com o publicador e passe `--accept-new-key`. Um número de versão que já existe com outro conteúdo, ou mais antigo que o último, é recusado; o mesmo pacote duas vezes não muda nada.
- **Trocar sua chave:** `paprika lib rotate-key` cria uma chave de publicador nova, a antiga assina a passagem e fica em `<chave>.prev`, e a cadeia vai para `<chave>.rotations`. Todo export depois leva a cadeia, então quem importou suas bibliotecas aceita as versões novas sem perguntar.

## Login (experimental)

`paprika serve --login` (ou `PAPRIKA_LOGIN=1`) liga o perfil do dono do [ADR 0015](../docs/pt-BR/adr/0015-acesso-criptografia-backups.md) (PAP-A-182). O app mostra as telas de primeira configuração e de destravar (PAP-A-185); o fluxo HTTP por baixo é:

- Sem `<db>.keys` a instância está em **configuração**: `/api/*`, `/ws` e `/mcp` respondem `423`. O primeiro navegador que abre uma página pelo loopback recebe o cookie `paprika_setup`, válido por 30 minutos; um segundo navegador é recusado, e depois da janela só um reinício abre outra. `Authorization: Bearer <PAPRIKA_TOKEN>` também reserva a configuração. Quando o navegador não está no loopback (mapeamento de porta do Docker, PAP-A-197), `paprika setup-link`, rodado no computador do servidor (dentro do container: `docker compose exec paprika /app/paprika setup-link`), pede a `POST /api/auth/setup-link` (só responde pelo loopback, `403` fora dele) um link `/?setup=<código>` que funciona uma vez em 10 minutos e reserva a configuração para quem abrir; um link novo cancela o anterior, e com reserva ou dono já feitos responde `409`. `GET /api/auth/state` informa `setup.docker` para o app mostrar o comando.
- `POST /api/auth/setup` `{name, password}` (12 caracteres ou mais) devolve 6 códigos de recuperação e não grava nada; `POST /api/auth/setup/confirm` `{code}` com um deles grava `<db>.keys` (modo 0600) e a linha de `profile`, e entra com o navegador.
- Depois de reiniciar, a instância fica **travada** (`423`, e um erro JSON-RPC no `/mcp`, também para o token). `POST /api/auth/unlock` `{password}` destrava e entra; `{code, newPassword}` gasta um código de recuperação e define uma senha nova. Cinco erros vindos de um endereço iniciam uma espera que dobra até 15 minutos (`429` com `Retry-After`).
- Destravada, um navegador precisa do cookie `paprika_session` (`HttpOnly`, `SameSite=Strict`, e `Secure` em todo acesso remoto, atrás de proxy ou por TLS; omitido apenas em loopback HTTP direto para que WebKitGTK e WKWebView aceitem o cookie; 24 horas parado, 7 dias no máximo) e os agentes seguem com o `PAPRIKA_TOKEN`. `GET /api/auth/state` diz em que estado a instância está; `POST /api/auth/logout`, `/lock`, `/password` `{current, new}` e `/recovery-codes` `{password}` fazem o que dizem. Trocar a senha encerra as outras sessões. Para o painel de configurações (PAP-A-184), com o dono conectado: `GET /api/auth/sessions` lista as sessões abertas no navegador (navegador, endereço, criada e vista por último, a atual primeiro), `POST /api/auth/sessions/<id>/end` encerra uma, `POST /api/auth/sessions/end-others` encerra todas menos a atual e `POST /api/auth/profile` `{name}` troca o nome do dono.
- **Tokens de agente** (PAP-A-183): com o dono conectado, `POST /api/auth/agents` `{name, scope, expiresInDays}` cria um token para um agente e o devolve uma vez (`ppk_…`); só o SHA-256 dele fica guardado. `scope` é `viewer` (só ferramentas de leitura), `commenter` (também responde pinos) ou `editor` (o padrão); `expiresInDays` vai de 1 a 365, ou 0 para não expirar. O agente manda `Authorization: Bearer ppk_…` só para o `/mcp`, e as edições dele levam o nome do token em vez do nome do cliente. `GET /api/auth/agents` lista os tokens sem o segredo, e `POST /api/auth/agents/<id>/revoke` revoga um. O banco ganha a tabela `agent_tokens` (migração 8). O `paprika mcp` via stdio não abre mais um banco com login: ele repassa cada mensagem a `http://127.0.0.1:<porta>/mcp` (ou `--url`) com `PAPRIKA_AGENT_TOKEN`, então um agente por stdio fica com a mesma trava, o mesmo escopo e o mesmo nome de um agente por HTTP.
- Com `--team`, o sidecar só sobe depois do primeiro destravamento, com a chave do membro vinda do keystore ([sincronização do time](../docs/pt-BR/sincronizacao-time.md)).
- **Banco cifrado** (PAP-A-186, parte 1): quando o `--login` sobe sem arquivo de banco, a primeira configuração cria o banco já cifrado com a VFS `adiantum` do SQLite (todas as páginas, o WAL e os arquivos temporários), com uma chave aleatória de 32 bytes guardada no keystore (`db`). A partir daí o servidor sobe sem abrir o banco: até o dono destravar, só o app, `/api/health` e `/api/auth/*` respondem, e o primeiro destravamento depois de subir abre o banco. Travar pelo app mantém o banco aberto; parar o servidor fecha. O arquivo deixa de abrir na ferramenta `sqlite3`, e **perder o `<db>.keys` junto com a senha e todos os códigos de recuperação perde os dados**: mantenha backups, que levam o keystore e abrem com a senha ou um código. `paprika backup`, `restore`, `list`, `export` e `import` pedem a senha (ou um código) quando o banco é cifrado; `paprika serve` sem `--login` e `paprika mcp` sem servidor rodando recusam o banco. Um banco criado antes do login continua em texto claro até a migração (PAP-A-187). Com `--team`, a pasta do time de uma instância cifrada também é selada, com uma chave `team.data` do keystore ([sincronização do time](../docs/pt-BR/sincronizacao-time.md)).
- **Autenticação da CLI com 2FA e reuso até travar** (PAP-A-224): com login e TOTP/2FA ativos, a primeira execução da CLI que acessa o banco cifrado ou o chaveiro (`paprika backup`, `list`, `export`, `import`, `lib export`, `lib rotate-key`, `backup export-key`) pede tanto a senha quanto o código 2FA de 6 dígitos (um código de recuperação continua abrindo offline sem 2FA). Quando um `paprika serve --login` local está rodando e destravado para aquele banco, a primeira autenticação cria uma sessão efêmera de CLI via loopback (`POST /api/auth/cli/session`, hash do token só na memória do servidor, token salvo em `<db>.cli-session` com modo `0600` sem nenhum material criptográfico); as execuções seguintes (`POST /api/auth/cli/keys`) reutilizam essa sessão sem pedir novamente até o servidor travar (`POST /api/auth/lock`), reiniciar, trocar a senha, ativar 2FA ou destravar com código de recuperação. Com o servidor travado ou parado, a CLI abre `<db>.keys` localmente e continua exigindo senha + TOTP (`paprika key-file` e `paprika restore` com senha sempre validam localmente e nunca usam a sessão HTTP da CLI).
- **Arquivo de chave** (PAP-A-186, parte 3): para um servidor que precisa reiniciar sem ninguém no teclado (um contêiner, um serviço), `paprika key-file --out <caminho>` pede a senha (ou um código) e grava a chave do cofre num arquivo novo com modo 0600; nunca sobrescreve. Depois, `paprika serve --login --key-file <caminho>` (ou `PAPRIKA_KEY_FILE`) sobe destravado: o banco abre, o time sobe e os tokens de agente funcionam na hora, enquanto o navegador continua pedindo a senha. Travar pelo app continua travando até a senha. O servidor recusa o arquivo se o keystore e um banco cifrado ainda não existirem (a primeira configuração sempre passa pelo navegador) e se outra pessoa além do dono puder lê-lo (`chmod 600`; no Docker, com dono uid 65532, o usuário do contêiner). Quem lê o arquivo abre os dados, então deixe-o fora dos backups e longe da pasta do banco; trocar a senha não o revoga, apagá-lo sim ([SECURITY.md](../docs/pt-BR/SECURITY.md#modelo-de-ameaça-e-escopo)).
- Com banco em texto claro, apagar `<db>.keys` volta a instância para a configuração sem perder dados. No modo time, a chave do membro criada no keystore vai junto, e a instância precisaria de um convite novo.

## Limitações conhecidas

- Contas de ponto flutuante (`Math.pow`, `sin`, `cos`) podem diferir do V8 no último bit; as fixtures passam hoje, mas um path cujos bounds caiam exatamente num limite de arredondamento poderia arredondar diferente.
- O erro do WebSocket para JSON malformado tem texto diferente da mensagem do `JSON.parse`.
- O login é experimental e vem desligado (veja acima): sem ele e sem `PAPRIKA_TOKEN` o servidor responde a quem alcança a porta, então `--host` fora do loopback exige o token (ou `--insecure-no-auth`).
