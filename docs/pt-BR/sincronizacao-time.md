[🇺🇸 English](../en-US/team-sync.md) | 🇧🇷 Português

# Sincronização de time (peer to peer)

Cada pessoa roda a própria instância do Paprika com os próprios agentes. As instâncias de um time se encontram pelo [Iroh](https://www.iroh.computer/) e convergem nos workspaces compartilhados por meio de um CRDT [Loro](https://loro.dev), sem servidor central. A decisão arquitetural está em [ADR 0004](adr/0004-sincronizacao-p2p-de-time.md).

```
 máquina da pessoa A                                  máquina da pessoa B
 ┌────────────── paprika serve --team ─────────────┐  ┌────────────── paprika serve --team ─────────────┐
 │ canvas ─ws─┐   agentes ─MCP─┐                    │  │                                                 │
 │            ▼                ▼                    │  │                                                 │
 │       Store (applyOps, SQLite) ◄─► internal/team │  │  internal/team ◄─► Store (applyOps, SQLite)     │
 │                                   │ linhas JSON  │  │       │ linhas JSON                             │
 │                                   ▼              │  │       ▼                                         │
 │                    paprika-sync (Loro, chaves) ◄═╪══╪═► paprika-sync      QUIC: direto ou via relay    │
 └─────────────────────────────────────────────────┘  └─────────────────────────────────────────────────┘
```

## Como rodar

Compile o sidecar `paprika-sync`, coloque o binário ao lado do `paprika` (ou aponte `PAPRIKA_SYNC` para ele) e inicie o servidor com `--team`:

```bash
cargo build --release --manifest-path crates/sync/Cargo.toml
cp crates/sync/target/release/paprika-sync server/bin/      # ao lado do paprika, ou defina PAPRIKA_SYNC
server/bin/paprika serve --team --team-name Ana
```

| Flag | Padrão | Significado |
| --- | --- | --- |
| `--team` | desligado | Sobe o sidecar logo na inicialização. Sem essa flag, se o binário `paprika-sync` existir ao lado do `paprika` (ou via `PAPRIKA_SYNC`), o modo time é ativado sob demanda na primeira vez em que você cria ou entra em um time em **Configurações › Time** (e reconecta automaticamente nas próximas inicializações quando `team.json` existir). Sem o binário, o servidor roda só localmente. |
| `--team-dir` | `<db>.team/` | Pasta de arquivos do time, convites e logs selados de operações (a chave de membro fica no keystore cifrado). |
| `--team-name` | `$USER` (ou nome do perfil do dono) | Nome exibido para os outros membros. Quando há nome configurado no perfil do dono (salvo em Configurações › Perfil), ele tem prioridade e sincroniza com o time ao ser alterado. |
| `--team-no-relay` | desligado | Desativa relays públicos e busca de endereço por DNS; restringe as conexões a loopback e rede local (usado em testes). |
| `--team-bind` | qualquer | Endereço UDP do endpoint Iroh, por exemplo `127.0.0.1:0`. |

A imagem Docker já inclui o `paprika-sync` ao lado do `paprika`. No Docker Compose, acrescente `compose.team.yaml` (veja [docker.md](docker.md#modo-time)).

## Em Configurações e no canvas

O gerenciamento do time fica em **Configurações › Time** (`apps/web/src/settings/settings-container.tsx`, acessível com `Ctrl+,` ou pela barra lateral da tela inicial). Quando esta instância está em um time, a barra superior do editor exibe um chip compacto de status (`Nome · N online`) e, nos workspaces compartilhados onde seu papel não edita, o selo de somente leitura / só comentários; clicar no chip abre **Configurações › Time**.

### Criar, entrar e compartilhar

- Antes de entrar em um time, **Configurações › Time** permite criar um time novo ou colar um link de convite (`paprika://join/…`) diretamente na tela para conferir a prévia (nome do time, impressão digital, validade e sua chave local) e entrar. Links vencidos ou já usados mostram erros diretos.
- Dentro de um time, **Configurações › Time** mostra o estado geral de conexão e sincronização, o cartão **Compartilhado com o time** listando seus workspaces e bibliotecas com chaves individuais para ligar ou desligar o compartilhamento, e a rota de cada pessoa (direta com RTT, via relay ou offline).
- Desligar o compartilhamento de um workspace ou biblioteca assina uma entrada `paprika-doc-share/1` no arquivo de time e interrompe a sincronização de novas alterações no time, mantendo uma cópia local independente em cada dispositivo; ligar novamente retoma a sincronização. Apenas editores e administradores podem alterar o que é compartilhado; bibliotecas externas somente leitura não podem ser compartilhadas.
- Os agentes que rodam na instância de cada pessoa aparecem sob a linha dela, agentes remotos exibem cursores ao vivo no canvas com o rótulo `nome @ pessoa`, e membros remotos que estão no mesmo workspace compartilhado e página exibem o cursor do mouse ao vivo com o nome configurado.

### Convites, papéis e chaves

- Em **Convidar** (só admins), você gera um link de uso único e QR code, escolhe o papel com que a pessoa entra, define a validade (`15 min`, `1 h`, `24 h` ou `7 dias`) com contagem regressiva, lê em voz alta a impressão digital do time para conferência ou revoga links ativos.
- Admins usam o menu **…** na linha de uma pessoa para mudar o papel (reduzir permissões pede confirmação), passar a fundação para outro admin (só quem fundou) ou clicar em **Remover do time**.
- O cartão **Seus agentes sem token podem** limita as permissões dos seus agentes locais (agentes com token usam o escopo do token). Quem não fundou o time também vê **Sair do time** no cartão de resumo, que assina a própria remoção.
- **Chaves do time** lista as chaves dos membros, quem adicionou cada uma, os agentes de cada pessoa, membros removidos e operações rejeitadas. Também exibe **Gerar nova chave** na sua linha e **Remover** nas demais (só quem fundou), cada ação com confirmação.
- Uma instância removida exibe um aviso e para de oferecer convites.

## Papéis e permissões

Cada membro tem um de quatro papéis ([ADR 0018](adr/0018-papeis-no-time.md)): `admin`, `editor`, `comentarista` (`commenter`) ou `leitor` (`viewer`). Todo peer verifica o papel do remetente ao aceitar um envelope, então as permissões valem no nível do protocolo em todo o time.

| Papel | Escreve o documento do canvas | Escreve `<doc>/pins` e `<doc>/chat` | Convida, remove, muda papéis |
| --- | --- | --- | --- |
| `admin` | sim | sim | sim |
| `editor` | sim | sim | não |
| `comentarista` | não | sim | não |
| `leitor` | não | não | não |

### Aplicação das regras e separação dos apontamentos e chat

O servidor Go local recusa escritas proibidas antes de qualquer dado chegar ao sidecar. A instância de um leitor bloqueia toda escrita em workspaces compartilhados, e a de um comentarista bloqueia toda escrita fora de comentários e mensagens de chat. As rotas HTTP (`/api/ops`, renomear workspace, rotas de apontamentos e `/api/chat`) respondem com `403`, enquanto MCP e WebSocket devolvem um erro que informa o papel atual e orienta a falar com um admin. Workspaces locais não compartilhados continuam editáveis. Mesmo com essa recusa antecipada, a verificação feita pelos peers receptores continua sendo a regra definitiva.

Publicar uma versão de biblioteca compartilhada (`publish_library`, `POST /api/libraries/<id>/publish`) passa pela mesma checagem de escrita de uma edição no canvas: leitores e comentaristas recebem HTTP `403`, e agentes são conferidos pelo seu teto. A simulação (`dryRun`) faz apenas leitura (`PAP-A-149`).

Os apontamentos (pins) e as mensagens de chat do workspace ficam em subdocumentos Loro separados para que comentaristas possam comentar e conversar sem permissão de escrita no canvas (`PAP-A-160`):

- O sidecar divide cada conjunto de mudanças, enviando operações `pin` e `reply` para `<doc>/pins` (arquivo de log `<doc>.pins.log`), mensagens `chat` para `<doc>/chat` (arquivo de log `<doc>.chat.log`) e o restante para o documento do canvas.
- Um apontamento, resposta ou entrada de chat removido é salvo como `{"$deleted": true}` para vencer valores mais antigos.
- Os payloads `state` e `remote` sobrepõem `<doc>/pins` e `<doc>/chat` ao documento do canvas, então o servidor Go continua enxergando um estado unificado.
- Apontamentos gravados antes dessa divisão continuam no documento do canvas e seguem visíveis até serem alterados; quando isso acontece, a mudança vai para `<doc>/pins`, sem commit de migração separado.
- `docs`, `status` e `share` nunca listam nem aceitam um id com sufixo `/pins` ou `/chat`.

O documento do canvas aceita envelopes de `editor` e `admin`, enquanto `<doc>/pins` e `<doc>/chat` também aceitam `comentarista` (incluindo agentes limitados a `commenter` pelo certificado assinado pelo membro). Qualquer envelope proibido é descartado pelo peer e contabilizado em `rejected` com o motivo `may not write <doc>`.

### Registros de papéis no arquivo de time

```json
"members":    [{"key": "<chave>", "name": "Bruno", "addedBy": "<chave de admin>", "at": 1795300000, "role": "commenter", "sig": "<hex>"}],
"roles":      [{"key": "<chave>", "role": "viewer", "by": "<chave de admin>", "at": 1795300700, "upto": {"<doc>": {"<autor>": 12}}, "sig": "<hex>"}],
"handovers":  [{"from": "<chave de quem fundou>", "to": "<chave de admin>", "at": 1795300800, "sig": "<hex>"}],
"rolesSince": {"by": "<chave de quem fundou>", "at": 1795300100, "sig": "<hex>"}
```

- Só um admin pode criar convites, e todo convite carrega um papel (`editor` por padrão, nunca `admin`). Uma entrada de membro com `role` é assinada sobre `paprika-member/2` (os campos de `/1` mais o papel) e só vale se quem assinou era admin no instante `at`.
- Quem fundou assina `rolesSince` na primeira vez que um build com papéis abre o time. Entradas sem papel feitas antes de `rolesSince` continuam valendo para que times existentes mantenham seus membros; qualquer entrada posterior precisa da assinatura de um admin.
- Admins assinam mudanças de papel sobre `paprika-role/1`. O papel efetivo de um membro é a última mudança válida; se não houver nenhuma, vale o papel do convite, ou `editor` em entradas antigas. Quem fundou é sempre `admin`.
- Retirar permissões inclui um corte `upto` extraído do log de quem assina, da mesma forma que uma remoção: envelopes até o corte são julgados pelo papel antigo e os posteriores pelo papel novo. Conceder permissões não exige corte.
- Quem fundou pode passar a cadeia de fundação para outro admin assinando uma passagem sobre `paprika-handover/1`. Quem passou a fundação continua como `admin` e pode então sair do time.
- Os peers reproduzem a autoridade (cadeia de fundação, admins, remoções, trocas de chave e passagens) em ordem de `at`, então uma ação só vale se o signatário tinha permissão naquele momento. Cada nova assinatura recebe um `at` estritamente posterior a todos os timestamps já presentes no arquivo de time, evitando que uma ação após uma promoção fique datada antes dela mesmo com relógios dessincronizados.

## Arquivo de time, convites e chaves

### Arquivo de time

```json
{"id": "<hex de 16 bytes>", "name": "Estúdio Norte", "founder": "<chave>", "nonce": "<hex>",
 "members": [{"key": "<chave>", "name": "Ana", "addedBy": "<chave>", "at": 1795300000, "sig": "<hex>"}]}
```

O `id` do time corresponde aos primeiros 16 bytes do SHA-256 de `paprika-team/1`, da chave de quem fundou e do `nonce`, impedindo que outro fundador reivindique o mesmo id.

Uma entrada de membro é válida quando `addedBy` é quem fundou ou outro membro válido e `sig` confere sobre `paprika-member/1`, id do time, `key`, `name`, `addedBy` e `at`. A fusão de dois arquivos de time resulta na união das entradas válidas.

### Convites

Um link de convite segue este formato:

```
paprika://join/<id do time>?n=<nome do time>&a=<endereço de quem convida, JSON em base64url>&s=<segredo>&e=<expiração, segundos unix>
```

Quem convida guarda apenas o SHA-256 do segredo, o timestamp de expiração e a marcação de uso.

Para entrar, o convidado disca para quem convidou no ALPN `paprika/join/1` e envia `{team, secret, name, app, format}`. Quem convidou verifica segredo, validade, uso único e compatibilidade de formato, assina a nova entrada de membro e responde com o arquivo de time, os endereços dos demais membros e o próprio `app` e `format`. Quem entra confere as versões de quem convidou antes de gravar o arquivo de time.

### Remoção de membros

O arquivo de time guarda `removals` e `rotations` (omitidos do JSON quando vazios, para que arquivos antigos carreguem sem alteração):

```json
"removals":  [{"key": "<chave>", "by": "<chave de quem fundou>", "at": 1795300500, "upto": {"<doc>": {"<autor>": 12}}, "sig": "<hex>"}],
"rotations": [{"old": "<chave>", "new": "<chave>", "at": 1795300600, "upto": {…}, "sigOld": "<hex>", "sigNew": "<hex>"}]
```

A cadeia de fundação começa na chave fundadora original e segue cada chave para a qual ela foi trocada ou passada. Qualquer admin pode remover membros, enquanto quem funda no momento não pode ser removido e só pode sair depois de passar a fundação.

Um admin (ou um membro saindo por conta própria) assina uma remoção sobre `paprika-remove/1`, id do time, `key`, `by`, `at` e o JSON canônico de `upto`, encerrando a participação daquela chave. Entradas de membro só valem se quem as assinou não tinha saído antes do `at` delas. Assim como membros, remoções e trocas se fundem pela união das entradas com assinatura válida.

O campo `upto` marca o ponto de corte: para cada workspace e chave de autor (tanto a chave do membro quanto as dos seus agentes), guarda o maior número de sequência ainda aceito da chave que saiu. Como sai do log de quem assina, novos membros ainda reproduzem o histórico anterior enquanto envelopes posteriores são recusados (`rejected`). Envelopes do membro removido que quem fundou ainda não havia recebido se perdem para peers que também não os tinham.

Quando a instância removida recebe o arquivo de time atualizado, ela fecha as conexões e informa `team.member: false` no status. As mudanças locais ficam naquele dispositivo, e os outros peers encerram a conexão com a chave que saiu.

### Troca de chave

Uma troca de chave é assinada tanto pela chave antiga quanto pela chave nova sobre `paprika-rotate/1` (com os mesmos campos de time, chaves, `at` e `upto`). A chave nova herda nome e direitos da antiga, e a antiga é aposentada. Vale apenas a primeira troca para cada chave antiga; uma troca assinada depois da remoção não conta.

A troca segue esta sequência:

1. O sidecar verifica se há pelo menos outro membro online (exceto em um time de uma pessoa só); se não houver ninguém, recusa a troca porque a chave nova não chegaria a nenhum peer.
2. Ele grava a chave nova em `key.next`, salva o arquivo de time atualizado, revoga todos os convites ativos (cujos links carregam o endereço antigo), envia o arquivo de time aos peers conectados e retorna.
3. O servidor Go reinicia o sidecar. Ao iniciar, o sidecar adota `key.next` somente se o arquivo de time tiver a troca correspondente. Os endereços conhecidos continuam em `addrs.json` para as primeiras conexões após o reinício.

### Armazenamento de chaves

O sidecar só sobe depois que o dono destrava a instância. Em vez de ler um arquivo `key` em disco, ele recebe a chave de membro pelo stdin (`--key-stdin`, primeira linha `{"key": "<hex>", "next": "<hex>"}`) vinda da entrada `iroh` no keystore.

- Uma instância nova nunca grava `key` em disco. Uma instância antiga copia `key` (e `key.next`) para o keystore no primeiro destravamento, mantendo o arquivo antigo até a migração do `PAP-A-187`.
- Em uma troca de chave, o sidecar devolve o segredo novo apenas ao servidor Go em `nextSecret` (removido da resposta HTTP), que o guarda como `iroh.next`. Na partida seguinte, o Go passa ambas as chaves; o sidecar adota `next` apenas se o arquivo de time contiver a troca e avisa no evento `ready` (`adopted`), permitindo que o servidor promova ou descarte `iroh.next`.
- Travar a instância depois não interrompe um sidecar que já esteja em execução.

### Pasta do time cifrada

Quando o banco está cifrado (`PAP-A-186`, parte 2), a linha da chave no stdin também traz `"data": "<hex>"`, uma chave aleatória guardada no keystore como `team.data`.

O sidecar sela cada linha de `docs/*.log`, `team.json` e `invites.json` com XChaCha20-Poly1305 (`paprika-sealed/1:` seguido de nonce e texto cifrado em base64, usando o nome do arquivo como dado associado). Linhas e arquivos em texto claro gravados antes continuam legíveis e são selados na próxima gravação. Uma pasta selada não sobe sem a chave `team.data` nem com uma chave diferente.

`addrs.json`, o teto dos agentes e os arquivos `key` legados não são selados (guardam endereços de peers, um nome de papel e arquivos removidos pelo `PAP-A-187`).

## Arquitetura

| Camada | Onde | O que faz |
| --- | --- | --- |
| Transporte | `crates/sync/src/node.rs`, `proto.rs` | Roda um endpoint Iroh por instância (cuja chave é a chave de membro). Abre uma conexão QUIC por peer com um stream bidirecional de frames JSON com prefixo de tamanho no ALPN `paprika/sync/1`. Fecha conexões de chaves fora do time antes de ler qualquer dado. |
| CRDT | `crates/sync/src/crdt.rs` | Mantém um documento Loro por workspace compartilhado: uma `LoroTree` para os nós do canvas (campos nos metadados de cada nó, com uma chave last-writer-wins por campo) e mapas para nome, tokens, modos, apontamentos e respostas. Apontamentos ficam fora da árvore de nós do canvas. |
| Segurança | `crates/sync/src/team.rs`, `envelope.rs`, `keys.rs` | Gerencia o arquivo de time (allowlist), envelopes assinados, certificados de delegação de agentes e convites. |
| Ponte Go | `server/internal/team` | Sobe e supervisiona o sidecar, converte commits locais em conjuntos de mudanças e estados remotos em transações `applyOps`, serve `/api/team/*` e envia `{type: "team"}` em `/ws`. |

## HTTP e WebSocket

| Rota | Descrição |
| --- | --- |
| `GET /api/team` | Retorna o status atual do sidecar. |
| `GET /api/team/addr` | Retorna o endereço Iroh desta instância. |
| `POST /api/team/peers` `{addr}` | Permite e disca um peer pelo endereço. |
| `POST /api/team` `{name}` | Cria um time novo. |
| `POST /api/team/invites` `{ttlSecs, role?}` | Cria um link de convite (só admins). `role` aceita `editor` (padrão), `commenter` ou `viewer`. |
| `DELETE /api/team/invites` | Revoga todos os convites ativos. |
| `POST /api/team/invites/inspect` `{link}` | Mostra a prévia de um link (time, quem convida, impressão digital, validade). |
| `POST /api/team/join` `{link}` | Entra em um time usando um link de convite. |
| `POST /api/team/share` `{doc}` | Compartilha (ou volta a compartilhar) um workspace ou biblioteca com o time (editores e admins). |
| `DELETE /api/team/share/{doc}` | Para de compartilhar um workspace ou biblioteca com o time (editores e admins), mantendo uma cópia local independente em cada peer. |
| `DELETE /api/team/members/{key}` | Remove um membro (só admins; quem fundou não pode ser removido). |
| `PUT /api/team/members/{key}/role` `{role}` | Muda o papel de um membro (só admins). |
| `POST /api/team/handover` `{key}` | Passa a fundação para um admin (só quem fundou). |
| `PUT /api/team/agents/cap` `{role}` | Limita os agentes desta instância a `editor`, `commenter` ou `viewer`; `role` vazio remove o limite. Informado por `GET /api/team` em `team.agentCap`. |
| `POST /api/team/leave` | Sai do time. Quem fundou precisa passar a fundação antes. |
| `POST /api/team/rotate` | Troca a chave desta instância e reinicia o sidecar. |

Sempre que o status do time muda, `/ws` envia `{type: "team", status}`. Agentes remotos chegam como mensagens `{type: "presence"}` comuns cujo `agent` começa com `peer:` e cujo `actor` termina com ` @ <pessoa>`, para que o canvas desenhe os cursores deles da mesma forma que os locais. A posição ao vivo do mouse de membros remotos em um workspace compartilhado viaja pelo mesmo canal de presença (`kind: "cursor"`) e chega em `/ws` como `{type: "cursor", peer, name, workspaceId, pageId, x, y}` (ou `{type: "cursor", peer, workspaceId, left: true}` quando o ponteiro sai ou o peer desconecta).

## Protocolo do sidecar (stdio)

O servidor Go escreve um objeto JSON por linha no stdin do sidecar e lê um objeto JSON por linha do stdout. Comandos carregam um `id`, e o sidecar responde com `{"t": "reply", "id", "ok", "result" | "error"}`. Qualquer outra linha no stdout é um evento assíncrono. Quando o stdin fecha, o sidecar encerra.

### Comandos

| Comando `t` | Campos | Resultado |
| --- | --- | --- |
| `status` | | `{id, name, fingerprint, app, format, team, peers: [{id, name, state: direct\|relay\|connecting\|offline, rttMs, app, format, presence}], docs, rejected}` |
| `addr` | | Endereço deste endpoint (id, endereços diretos e URL do relay). |
| `peer.add` | `addr` | Permite e disca um peer pelo endereço (anterior aos times; mantido para testes e redes locais). |
| `presence` | `data` | Envia a presença de um agente local ou o cursor de um membro (`kind: "cursor"`) para todos os peers conectados. |
| `member.rename` | `name` | Atualiza o nome de exibição deste membro, assina uma entrada `paprika-rename/1` no arquivo de time e espalha pela rede. Retorna `{name}`. |
| `team.create` | `name` | Cria um time com esta instância como fundadora. |
| `invite.create` | `ttlSecs` | `{link, expiresAt}` de um convite de uso único. |
| `invite.revoke` | | Revoga todos os convites ativos. |
| `invite.inspect` | `link` | `{team, name, inviter, inviterFingerprint, fingerprint, expiresAt, expired}` com a prévia do link antes de entrar. |
| `join` | `link` | Entra no time do convite; os workspaces compartilhados chegam depois como eventos `remote`. |
| `share` | `doc`, `state`, `author` | Começa (ou retoma) o compartilhamento de um workspace ou biblioteca, transformando o estado atual em envelopes e espalhando pela rede. |
| `unshare` | `doc` | Só editores e admins: assina uma entrada `paprika-doc-share/1` no arquivo de time, espalha pela rede e para de sincronizar `doc` mantendo a cópia local de cada peer. |
| `local` | `doc`, `author`, `changes` | Envia uma transação local gravada como conjunto de mudanças. |
| `member.remove` | `key` | Só admins (quem fundou não pode ser removido): assina a remoção desse membro e espalha pela rede. Retorna `{removed}`. |
| `member.leave` | | Assina a saída deste membro e espalha pela rede. Retorna `{left}`. Quem fundou não pode sair. |
| `key.rotate` | | Troca a chave desta instância. Retorna `{old, new, fingerprint, restart: true}`, fazendo o servidor Go reiniciar o sidecar. |

### Eventos

| Evento `t` | Campos |
| --- | --- |
| `ready` | `id` (chave pública), `addr` |
| `status` | `status` (mesmo formato do comando `status`), enviado quando muda |
| `peer` | `peer`, `state: connected\|disconnected` |
| `presence` | `peer`, `name`, `data` |
| `remote` | `doc`, `state` (workspace materializado), `authors` |
| `rejected` | `peer`, `reason` (fora do time, assinatura inválida, convite usado/vencido/revogado, formato de documento incompatível etc.) |
| `log` | `level`, `msg` (por exemplo, aviso quando as versões de app diferem mas o formato bate) |
| `joined` | `peer`, `name` quando alguém entra usando um convite desta instância |
| `removed` | `peer` quando esta instância remove um membro |

### Conjunto de mudanças (`local`)

Depois de cada transação gravada, o servidor Go compara o documento antes e depois do commit e envia as operações em ordem. Movimentos vêm antes das remoções para que um nó retirado de um frame apagado sobreviva em todos os peers:

```json
[
  {"k": "create", "id": "n1", "parent": "frame1", "fields": {"type": "rect", "name": "Card", "fill": "$panel"}},
  {"k": "move",   "id": "n2", "parent": null},
  {"k": "set",    "id": "n3", "fields": {"fill": "#fff", "shadow": null}},
  {"k": "order",  "parent": "frame1", "children": ["n2", "n1", "n4"]},
  {"k": "delete", "id": "old"},
  {"k": "tokens", "mode": "", "set": {"accent": "#e04a2b", "old": null}},
  {"k": "name",   "value": "Checkout"}
]
```

Definir um campo ou token como `null` o remove. O servidor envia `order` para cada contêiner cujos filhos não derivados mudaram, e o sidecar move os nós da árvore até a ordem coincidir. Dados derivados nunca trafegam: cópias de instância, `x`/`y`/`width`/`height`/`d` de conectores e `width`/`height` de grupos ficam de fora.

#### Cels de sprite (mesclagem por tile de 16×16)

Cels de pixel art em nós `sprite_layer` são divididos em tiles de 16×16 codificados em RLE+base64 e enviados como `{"k":"cel_tiles","id","frame","tiles":{"tx,ty":"<b64>|null"},"link"?:N|null}` em vez de sobrescrever o mapa `cels` inteiro (`PAP-A-116`). O sidecar grava cada tile em sua própria chave no mapa Loro `sprite_tiles` e remonta os tiles não vazios em `cels` com caixa envolvente mínima ao materializar o estado `remote`, permitindo que traços concorrentes em tiles ou frames diferentes se mesclem sem se sobrescrever.

#### Apontamentos e respostas

Apontamentos trafegam no mesmo conjunto de mudanças por meio de dois tipos dedicados: `{"k":"pin","id","value"}` para o cabeçalho do apontamento (`null` remove) e `{"k":"reply","id","value"}` para uma mensagem individual.

Cada resposta usa sua própria chave, permitindo que dois peers respondam ao mesmo tempo, enquanto o cabeçalho fica com a última escrita. O servidor Go grava apontamentos e respostas direto na tabela de apontamentos sem chamar `applyOps`.

#### Metadados do documento

Metadados do documento trafegam como `{"k":"meta","key","value"}` dentro do documento do canvas, então só editores e admins escrevem neles. As chaves aceitas são `kind` (`workspace` ou `library`, enviada no `share`; depois de definida, o sidecar recusa mudanças locais que tentem trocar o valor) e `description` (usada em bibliotecas).

Documentos compartilhados antes de `kind` ser sincronizado recebem esse campo na próxima reconciliação de quem compartilhou. O Go aplica os metadados via `Store.AdoptSyncMeta`: um documento compartilhado como biblioteca vira biblioteca em todos os peers, aparece em Bibliotecas e nunca volta a ser workspace (ADR 0007, `PAP-A-149`). Sidecars antigos importam o mapa `meta` e o ignoram.

#### Versões de biblioteca compartilhada

Versões publicadas de uma biblioteca compartilhada trafegam como `{"k":"version","key","value"}` em um documento próprio, `<doc>/versions` (arquivo de log `<doc>.versions.log`), que aceita envelopes apenas de editores e admins.

A chave da entrada é `<fingerprint>@<createdAt>` e o valor é a linha de `library_versions` com o snapshot (`version`, `notes`, `summary`, `snapshot`, `fingerprint`, `actor`, `createdAt`). Versões não podem ser removidas, e `state` e `remote` incluem o mapa `versions`.

O servidor Go envia a versão após cada publicação (`Store.OnLibraryPublish`) e no `share`, e adota versões remotas com `Store.AdoptLibraryVersions`, adicionando versões ausentes com seus números, componentes e entradas de busca. Se dois peers publicarem versões offline com o mesmo número, elas são ordenadas por `createdAt` e depois pela chave: a mais antiga mantém o número, enquanto a outra passa para o próximo número livre no peer que a publicou (atualizando os carregamentos dos workspaces dele) e é reenviada para que todos os peers terminem com a mesma numeração.

### Estado materializado (`remote`)

Um evento `remote` entrega `{name, meta, rootIds, nodes: {id: {…campos, parentId, children?}}, tokens, modes}`, representando o documento Loro na ordem da árvore.

O servidor Go calcula a diferença em relação ao documento local e aplica as operações resultantes em uma única transação fora da pilha local de undo (`server/internal/team/diff.go`):

1. Move os nós cujo pai mudou.
2. Remove os nós apagados.
3. Percorre em ordem da árvore para criar nós ausentes e posicionar o restante.
4. Aplica atualizações de campos, `set_tokens` e `rename_document`.

O Go grava a transação com ator `peer:<quem>` e tipo `remote`. Se o workspace ainda não existir localmente, ele é criado.

## Protocolo entre peers

Os peers falam pelo ALPN `paprika/sync/1` em um stream QUIC bidirecional com frames compostos por tamanho `u32` big-endian seguido de JSON (no máximo 64 MiB por frame). Quando os dois lados discam ao mesmo tempo, permanece a conexão iniciada pelo menor id de endpoint.

| Mensagem `t` | Campos | Quando é enviada |
| --- | --- | --- |
| `hello` | `name`, `addr`, `peers` (endereços dos outros membros), `team`, `have` (`{doc: {autor: seq}}`), `app` (semver do `paprika-sync`), `format` (formato do documento, ex. `paprika/1`), `teamFormat` (`paprika-team/2`) | Primeiro frame de cada lado. |
| `envs` | `envs: [envelope]` | Envelopes que faltam ao outro lado (logo após o `hello`) e cada novo envelope ao vivo. Quem recebe repassa envelopes novos aos demais peers. |
| `team` | `team` | Sempre que o arquivo de time muda (por exemplo, quando alguém entra). |
| `presence` | `data` | Efêmero; nunca é persistido. |

### Compatibilidade de versões

Os identificadores ALPN seguem versionados (`paprika/sync/1` e `paprika/join/1`). Em cada `hello` de sync e em cada pedido ou resposta de join, os peers também trocam `app` (versão do pacote `crates/sync`), `format` (string de formato do documento equivalente a `packages/core` `FORMAT`, ex. `paprika/1`) e `teamFormat` (`paprika-team/2`):

| Caso | Comportamento |
| --- | --- |
| Mesmo `format`, mesmo `app` | Sync e join seguem normalmente. |
| Mesmo `format`, `app` diferente | Sync e join seguem; ambos os lados emitem um aviso de log com quem conectou, as duas versões de app e a confirmação de que o formato bate. |
| `teamFormat` diferente ou ausente (build sem papéis no time) | Recusado com `incompatible team format`, porque todo membro precisa entender os papéis antes que eles passem a valer. |
| `format` diferente ou omitido pelo peer | Sync e join são recusados. Os dois lados recebem um erro acionável (identificação do peer, formato e app local vs. do peer, e instrução para atualizar para o mesmo build ou imagem Docker e reconectar). A conexão de sync fecha com código de aplicação `3`. |

`GET /api/team` e o payload WebSocket `{type: "team", status}` expõem `app` e `format` locais no objeto de status e o último `app` e `format` conhecido de cada entrada em `peers`.

### Envelope

```json
{"doc": "jlrnsejy1z", "author": "<chave pública>", "seq": 12, "cert": null,
 "blob": "<update Loro em base64>", "sig": "<ed25519 em hex>"}
```

- `sig` cobre `paprika-env/1`, `doc`, `author`, `seq` e o SHA-256 de `blob`.
- Cada mudança dentro de `blob` usa um peer id Loro derivado dos primeiros 8 bytes de `author`. Quem recebe confere isso com `decode_import_blob_meta` antes de importar, impedindo que alguém assine mudanças feitas com outro peer id.
- Um peer aceita o envelope somente se `author` for um membro atual ou um agente com certificado válido emitido por um membro. Caso contrário, descarta o envelope e incrementa `status.rejected`.

#### Certificados e limites de agentes

Quando o autor é um agente, `cert` traz `{member, agent, name, cap?, sig}`, assinado pelo membro que o executa. A chave do agente é derivada da chave do membro e do nome do cliente MCP.

`cap` (`editor`, `commenter` ou `viewer`) limita o que os agentes daquele membro podem fazer e é configurado via `agents.cap` ou `PUT /api/team/agents/cap`. Certificados com `cap` são assinados sobre `paprika-cert/2` (os campos de `/1` mais `cap`). Todo peer recusa envelopes de agentes que ultrapassem o `cap` ou o papel do membro, e o próprio servidor do membro barra a escrita antes com o mesmo `403` usado para papéis.

Um agente que conecta com o próprio token (`ppk_…`) recebe o nome do token e assina usando o escopo do token como `cap`, substituindo o teto da instância para aquele agente. O comando `local` do sidecar envia esse valor como `scope`. O limite efetivo de um agente nunca ultrapassa o papel do membro.

## Limites (v1)

- Cada instância participa de no máximo um time. Quem não fundou pode sair por conta própria (`POST /api/team/leave`, uma remoção assinada por si); quem fundou precisa passar a fundação para outro admin antes.
- Remoções e trocas de chave seguem a ordem do timestamp `at` do relógio de quem assina, então um membro removido poderia antedatar uma entrada assinada por ele e um admin poderia antedatar uma mudança de papel. Um peer que importou envelopes além de um corte antes de saber da mudança mantém esses envelopes. Os papéis restringem apenas escritas e não escondem dados: todo membro, inclusive leitores, recebe todos os workspaces compartilhados.
- O undo local reverte apenas transações locais e pode falhar em parte se um peer tiver apagado um nó tocado pela transação.
- Se um merge do CRDT gerar um estado recusado pelo core (caso raro causado por edições estruturais concorrentes que quebram regras de página), o Go aplica operação por operação e informa as recusadas; a próxima edição que devolver validade ao documento o corrige.
- O estado completo do workspace atravessa o stdio a cada mudança remota, o que atende bem documentos com alguns milhares de nós.
