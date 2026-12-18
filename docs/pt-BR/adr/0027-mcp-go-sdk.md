[🇺🇸 English](../../en-US/adr/0027-mcp-go-sdk.md) | 🇧🇷 Português

# ADR 0027: Adotar o SDK oficial de MCP em Go (`modelcontextprotocol/go-sdk`) para o transporte MCP

- Status: Aceito (2026-12-18)
- Data: 2026-12-18
- Parte de: [ADR 0001](0001-servidor-go-sqlite.md) (servidor Go com SQLite)
- Implementado em: `server/internal/server/mcp_sdk.go`, `server/internal/server/http.go`, `server/internal/server/mcp_proxy.go`, `server/internal/server/mcp_sdk_bench_test.go`

## Contexto

Quando o servidor do Paprika foi portado para Go (ADR 0001), a camada de protocolo MCP (framing JSON-RPC, HTTP `/mcp`, `stdio`, sessões e depois a era stateless `2026-07-28` em `mcp_modern.go`) foi implementada diretamente em `server/internal/server/`.

Essa camada própria permaneceu enxuta (~400 linhas), mas acompanhar os próximos recursos do protocolo MCP — Tasks (`io.modelcontextprotocol/tasks`), Skills (SEP-2640), Elicitation / resultados `input_required` em múltiplos turnos, retomada de streams SSE e futuras revisões da especificação — exigiria reimplementar manualmente uma infraestrutura crescente de protocolo.

O `github.com/modelcontextprotocol/go-sdk` (v1.9.1) passou a suportar nativamente as duas eras do MCP (`2025-11-25` e `2026-07-28`), incluindo `server/discover`, Streamable HTTP `Stateless` com `JSONResponse`, validação de cabeçalhos `Mcp-Method`/`Mcp-Name`, `ttlMs`/`cacheScope` (`ServerOptions.SetCacheable`) e registro de schemas crus via `Server.AddTool` (`json.RawMessage`, sem obrigar reflexão em structs Go nem validação por `jsonschema-go`).

## Decisão

Adotar o `github.com/modelcontextprotocol/go-sdk` **estritamente como camada de transporte e protocolo MCP** (HTTP `/mcp` e `ServeStdio`), preservando o contrato e a camada de domínio do Paprika intactos:

1. **Fonte única de contrato (`server/contract/mcp.json`):** as ferramentas são registradas uma única vez na inicialização a partir do `contract.MCP` embutido usando `Server.AddTool` com `json.RawMessage` cru para `InputSchema` e `OutputSchema`. Os handlers não são reescritos em structs Go; delegam direto para `MCP.CallTool`, mantendo validação `internal/zod`, ordem determinística de chaves (`internal/jsonv`), aliases de argumentos (`id → rootId`, `label → historyLabel`), expansão de links do canvas, mensagens acionáveis `"did you mean"`, presença no canvas, `openPins` e hashes `changes`.
2. **Um único `*mcp.Server` compartilhado por servidor HTTP:** o registro das 87 tools acontece uma vez em `newSDKHTTPHandler`; ator por requisição, escopo do token de agente e sessão legada trafegam no `r.Context()`. (Registrar as 87 tools a cada requisição degradou `tools/call` em ~40× nos benchmarks; compartilhar o `*mcp.Server` elimina esse custo.)
3. **Middleware para regras específicas do contrato (`AddReceivingMiddleware`):**
   - Preserva a ordem das ferramentas de `server/contract/mcp.json` em `tools/list` (sobrescrevendo a ordenação alfabética do `featureSet` do SDK).
   - Roteia os aliases legados ocultos (`mcp_aliases.go`) em `tools/call` sem expô-los em `tools/list` e mantém a mensagem `Unknown tool: <name>` (`-32602`).
4. **Ponte de `Mcp-Session-Id` legado sobre `Stateless: true`:** no `go-sdk v1.9.1`, `Stateless: false` recusa requisições `2026-07-28`, enquanto `Stateless: true` não emite nem valida `Mcp-Session-Id`. Um wrapper HTTP enxuto em torno de `StreamableHTTPHandler{Stateless: true, JSONResponse: true}` preserva a atribuição de `clientInfo.name`, cursores distintos por sessão no canvas e o `404` (`-32001`) de sessão desconhecida usado pelo auto-reinitialize do `StdioProxy`.
5. **Drain no EOF do `stdin` (`drainOnEOFTransport`):** envolve o `mcp.IOTransport` para que respostas em voo terminem de ser escritas antes de `io.EOF` encerrar a conexão `jsonrpc2` (preservando invocações em pipe e testes unitários).
6. **Remoção do código de protocolo substituído:** `server/internal/server/mcp_modern.go`, `serveMCPHTTP`, `batchHasModern` e `(m *MCP) Handle` são removidos; `encodeHeaderValue`/`decodeHeaderValue` passam para `mcp_proxy.go`, onde o `StdioProxy` os utiliza.

## Consequências

- **Binário e dependências:** o binário Go estático (`CGO_ENABLED=0`) cresce **+2,57 MiB** (`85,0 MiB → 87,6 MiB`). Entra `github.com/modelcontextprotocol/go-sdk` (direta) e 6 módulos indiretos (`jsonschema-go`, `uritemplate/v3`, `segmentio/encoding`, `segmentio/asm`, `golang.org/x/oauth2`, `golang.org/x/time`).
- **Performance (`BenchmarkMCPTransport`, Ryzen 9 9950X3D, 3 execuções):**
  - `tools/list` (87 tools): `2,26 ms/op · 3,39 MB · 54.375 allocs` (próprio) → `2,62 ms/op · 1,46 MB · 5.958 allocs` (`go-sdk`; **-57% bytes**, **-89% alocações**).
  - `tools/call` (`get_document_outline`): `0,175 ms/op · 345 KB · 5.696 allocs` (próprio) → `0,204 ms/op · 378 KB · 5.898 allocs` (`go-sdk`; +0,03 ms).
- **Diferenças de borda em relação ao transporte artesanal:**
  - Rejeições na camada HTTP (`Accept` ausente, payload JSON-RPC malformado, lote rejeitado em `2025-06-18+`, cabeçalho `MCP-Protocol-Version` pré-2026 inválido) devolvem `400 Bad Request` em texto simples do SDK em vez de envelopes customizados `406`/JSON-RPC.
  - Em `2026-07-28`, a validação de `Mcp-Method` (`-32020`) ocorre antes da checagem de versão não suportada (`-32022`), e erros de protocolo `-32602` retornam HTTP `400`.
  - Em `stdio`, o SDK exige `initialize` antes de `tools/call` legado, responde `resources/list` com lista vazia e recusa um `initialize` legado após `server/discover` no mesmo stream.
- **Roadmap destravado:** adoção futura de MCP Tasks, Skills (SEP-2640), Elicitation (`input_required`) e progresso/assinaturas via SSE passa a se apoiar diretamente no SDK oficial em vez de estender código próprio de transporte JSON-RPC.
