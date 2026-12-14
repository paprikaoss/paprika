[🇺🇸 English](../../en-US/adr/0025-canvas-chat.md) | 🇧🇷 Português

# ADR 0025: Chat no canvas como canal do workspace

- Status: Aceita (decisão do mantenedor, 2026-12-14: opção B)
- Data: 2026-12-14
- Backlog: PAP-A-157 (esta ADR), PAP-A-158 (servidor + MCP), PAP-A-159 (interface no canvas), PAP-A-160 (sync em time)
- Código hoje: `server/internal/server/pins.go`, `pins_http.go`, `pins_mcp.go`, `agents.go`, `migrate.go`; `apps/web/src/components/frontends/pins/`, `apps/web/src/editor/regions/stage.tsx`

## Contexto

O Paprika já tem comentários espaciais (**pins**, seção I / `#409` / `#411`): marcadores numerados ancorados a um nó ou região da página, com destinatário **Para** (`""` qualquer agente, `"agent:<nome>"`, `"people"`, `"person:<id>"`), ciclo de vida claim/reply/resolve e anexos de referência (`PAP-A-218`).

Pins funcionam bem para revisão localizada e tarefas ancoradas, mas atrapalham conversas abertas com agentes MCP conectados ("crie uma tela de preços seguindo o design system", "por que o `lint_design` apontou o cabeçalho?", "passe isso para o `reviewer`"). Criar um pin exige escolher um ponto no canvas e deixa um marcador aberto para assumir e resolver.

A onda 4 fixou uma premissa central: **o Paprika não embute cliente de LLM nem guarda chaves de API**. O chat apenas persiste, sincroniza e roteia mensagens entre pessoas no canvas e os agentes já conectados pelo servidor MCP local.

O PAP-A-157 pede cinco decisões antes de implementar PAP-A-158 e PAP-A-159:

1. Modelo de dados: linhas sem alvo em `pins` vs uma tabela dedicada `chat_messages` que reaproveita o vocabulário dos comentários.
2. Histórico e paginação.
3. Endereçamento / menção a agentes (**Para**).
4. Limites de tamanho.
5. Permissões dos papéis `viewer` e `commenter` (ADR 0018, ADR 0021) e compatibilidade futura com o modo time (PAP-A-160).

## Opções

### Opção A: Linhas sem alvo dentro de `pins`

Guardar mensagens de chat na tabela `pins` com `node_id = ''`, `region = '{}'`, e um discriminador `kind = 'chat'`.

- Prós: reaproveita `pins.recipient`, `pins.rev` e o documento `<doc>/pins` no sync em time diretamente.
- Contras:
  - `pins` modela tarefas espaciais com número sequencial no canvas (`n`), coordenadas de página/região, fluxo de quatro estados (`open | claimed | resolved | deleted`), `claimed_by`, `resolved_by` e `pin_replies` aninhadas. O chat não tem nada disso: é um fluxo cronológico plano e append-only do workspace.
  - Todas as consultas e consumidores atuais (`ListPins`, `CountOpenPins`, `wait_for_pins`, `PinsPanel`, marcadores no canvas e o lembrete `openPins` anexado às mutações MCP) precisariam filtrar `kind != 'chat'`, com risco de regressão 1.x em agentes que já usam `list_pins` / `wait_for_pins`.

### Opção B: Tabela dedicada `chat_messages` compartilhando o vocabulário dos comentários (recomendada)

Guardar o chat em uma tabela append-only própria `chat_messages` (migração 16), reaproveitando o mesmo vocabulário de destinatário (`ValidPinTo`), formato de autor (`user` / `person:<id>` / `agent:<nome>`), links clicáveis de nós (`PAP-A-125`) e regras do papel `commenter`.

- Prós:
  - Separação limpa: `pins` permanece espacial e orientado a tarefas, sem nenhuma mudança incompatível em 1.x nos contratos MCP ou na UI.
  - Fluxo cronológico plano (`seq` por workspace, `rev` global) mapeia direto para `read_chat {since, limit}` e `wait_for_chat {since, timeoutMs}`, sem coordenadas artificiais nem estados fictícios `open`/`resolved`.
  - Preparado para o `PAP-A-160`: no sync em time, o chat pode trafegar em um mapa `chat` dedicado dentro do documento Loro `<doc>/pins` já existente, mantendo a checagem de envelopes de `commenter` em `paprika-team/2` sem quebrar protocolo.
- Contras:
  - Uma tabela SQLite nova e uma superfície HTTP/MCP pequena e dedicada (`POST/GET /api/chat`, `post_chat`, `read_chat`, `wait_for_chat`), espelhando o padrão já consolidado de `pins*.go`.

## Desenho proposto (Opção B)

### 1. Armazenamento e histórico (`chat_messages`, migração 16)

```sql
CREATE TABLE IF NOT EXISTS chat_messages (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,           -- monotônico por workspace (1, 2, 3...)
  author     TEXT NOT NULL,              -- "user", "person:<id>" ou "agent:<nome>"
  recipient  TEXT NOT NULL DEFAULT '',   -- ValidPinTo: "", "agent:<nome>", "people", "person:<id>"
  text       TEXT NOT NULL,              -- texto puro, máx. 4000 caracteres (aceita links PAP-A-125)
  created_at INTEGER NOT NULL,           -- Unix ms
  rev        INTEGER NOT NULL            -- contador global monotônico para wait_for_chat e /ws
);
CREATE INDEX IF NOT EXISTS chat_messages_doc_seq ON chat_messages(doc_id, seq);
CREATE INDEX IF NOT EXISTS chat_messages_rev ON chat_messages(rev);
```

- Mensagens são **append-only** e pertencem ao workspace (`ON DELETE CASCADE` junto ao documento).
- Paginação com `limit` (padrão `50`, máximo `200`):
  - HTTP `GET /api/chat?workspaceId=&limit=&before=<seq>` retorna a página mais recente e pagina para trás (`hasMore: boolean`) para carregar mensagens anteriores.
  - MCP `read_chat {since, limit, to, workspaceId}` lê para frente a partir de `rev > since` (padrão `since: 0`, trazendo as últimas `limit` mensagens quando `since == 0` e deltas cronológicos quando `since > 0`), retornando `{ messages, rev, hasMore }`.

### 2. Endereçamento e menção a agentes (**Para**)

O chat reutiliza `ValidPinTo`:

| Valor de `to` | Significado | Acorda `wait_for_chat`? |
| --- | --- | --- |
| `""` | Qualquer agente conectado (padrão no compositor do canvas) | Sim, para todos os agentes conectados |
| `"agent:<nome>"` | Direcionado a um agente específico | Sim, apenas para `agent:<nome>` |
| `"people"` | Para pessoas / equipe (padrão quando um agente chama `post_chat`) | Não (agentes continuam lendo via `read_chat {to: "all"}`) |
| `"person:<id>"` | Direcionado a uma pessoa específica | Não |

- Escolher no seletor **Para** (ou digitar `@<agente>`) define `to = "agent:<nome>"`.
- Agentes nunca acordam com as próprias mensagens (`author != actor`).

### 3. Citação de nós (`PAP-A-125`)

Mensagens aceitam links padrão do Paprika (`/w/<id>?page=<p>&node=<n>`). No `post_chat`, o agente também pode passar `nodeIds: [...]` opcional; o servidor valida os IDs no workspace, anexa os links canônicos quando ainda não estiverem no texto e devolve `links` estruturados. No canvas, o mesmo componente de pílula clicável (`PinText`) seleciona e centraliza o nó citado.

### 4. Limites de tamanho

- `MaxChatText = 4000` caracteres (com `TrimSpace`; vazio retorna `400`). O dobro de `MaxPinText` (2000) para comportar resumos de agentes e explicações de design sem abrir brecha de payload infinito.
- `recipient` até `200` caracteres (igual a `ValidPinTo`).
- `MaxChatWait = 60s` (`wait_for_chat` com `timeoutMs` padrão `30000`, igual a `wait_for_pins`).
- `nodeIds` em `post_chat`: até `12` nós por mensagem.

### 5. Papéis (`commenter` e `viewer`)

Alinhado às ADRs 0018 e 0021:

| Papel / escopo do token | `GET /api/chat`, `read_chat`, `wait_for_chat` | `POST /api/chat`, `post_chat` |
| --- | --- | --- |
| `admin` / `editor` | Sim | Sim |
| `commenter` | Sim | Sim (`post_chat` entra em `commenterTools` junto de `act_on_pin`) |
| `viewer` | Sim | Recusado (`403` HTTP / erro de papel no MCP) |

### 6. Atualizações ao vivo e indicadores de digitação/resposta

- Mensagens gravadas enviam `{ type: "chat", workspaceId, rev }` pelo `/ws` (espelhando `{ type: "pins", rev }`).
- Sinais efêmeros de digitação e resposta trafegam no `/ws` sem gravar no SQLite:
  - Cliente envia `{ type: "chat_typing", typing: boolean }` → servidor propaga `{ type: "chat_activity", workspaceId, actor, state: "typing" | "idle" }` (expira sozinho após 4 s).
  - Agentes conectados já emitem `Presence` ao chamar ferramentas MCP; enquanto o agente atua no workspace, o chat mostra `"<agente> está respondendo…"` (com dica opcional da ferramenta em execução) e limpa assim que `post_chat` é enviado ou a presença fica ociosa.

### 7. Contrato MCP (aditivo em 1.x, `PAP-A-158`)

Três ferramentas novas em `server/contract/mcp.json`:

- `post_chat` (`readOnlyHint: false`, `idempotentHint: false`): `{ text, to?, nodeIds?, workspaceId? }` → `{ message, rev }`
- `read_chat` (`readOnlyHint: true`): `{ since?, limit?, to?, workspaceId? }` → `{ messages, rev, hasMore }` (`to`: `"all"` padrão, `"agents"`, `"people"`)
- `wait_for_chat` (`readOnlyHint: true`): `{ since?, timeoutMs?, workspaceId? }` → `{ messages, rev, timedOut }`

Nenhuma ferramenta MCP existente muda assinatura ou resposta.

### 8. Interface no canvas (`PAP-A-159`, design-first)

Canal flutuante centralizado no rodapé do canvas:

- **Recolhido**: pílula compacta (`Chat`, contador de não lidas, indicador ao vivo quando um agente responde, atalho `Shift+C` respeitando `singleKeyShortcuts`).
- **Expandido**: painel flutuante recolhível (`min(520px, calc(100% - 2rem))`), sem colidir com a `ZoomBar` (canto inferior direito) e deslocando-se para cima automaticamente se a toolbar estiver ancorada em `bottom`. Traz cabeçalho com pílula de agentes conectados, lista rolável com chips clicáveis de nós (`PinText`), faixa ao vivo de digitação/resposta e compositor com seletor **Para**, contador discreto `N/4000`, botão **Citar seleção** e aviso somente leitura para `viewer`.

## Consequências

- Zero quebra em 1.x (migração 16 aditiva, `/api/chat`, eventos `/ws` `chat`/`chat_activity` e 3 ferramentas MCP novas).
- `pins` continua enxuto e focado em revisão espacial; o chat ganha histórico cronológico e paginação limpos.
- `PAP-A-160` (modo time) pode replicar `chat_messages` dentro de `<doc>/pins` sem alterar `paprika-team/2`.
