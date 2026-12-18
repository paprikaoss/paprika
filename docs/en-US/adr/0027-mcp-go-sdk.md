🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0027-mcp-go-sdk.md)

# ADR 0027: Adopt the official MCP Go SDK (`modelcontextprotocol/go-sdk`) for MCP transport

- Status: Accepted (2026-12-18)
- Date: 2026-12-18
- Builds on: [ADR 0001](0001-go-server-sqlite.md) (Go server with SQLite storage)
- Implemented in: `server/internal/server/mcp_sdk.go`, `server/internal/server/http.go`, `server/internal/server/mcp_proxy.go`, `server/internal/server/mcp_sdk_bench_test.go`

## Context

When the Paprika server was ported to Go (ADR 0001), the MCP protocol layer (JSON-RPC framing, HTTP `/mcp`, `stdio`, session tracking, and later the `2026-07-28` stateless era in `mcp_modern.go`) was implemented directly inside `server/internal/server/`.

That hand-rolled layer stayed compact (~400 lines), but tracking future MCP protocol capabilities — Tasks (`io.modelcontextprotocol/tasks`), Skills (SEP-2640), Elicitation / multi-round-trip `input_required` results, SSE stream resumption, and future protocol revisions — would require re-implementing growing protocol infrastructure by hand.

`github.com/modelcontextprotocol/go-sdk` (v1.9.1) now natively supports both MCP eras (`2025-11-25` and `2026-07-28`), including `server/discover`, `Stateless` Streamable HTTP with `JSONResponse`, `Mcp-Method`/`Mcp-Name` header validation, `ttlMs`/`cacheScope` (`ServerOptions.SetCacheable`), and raw schema registration via `Server.AddTool` (`json.RawMessage` without forcing Go struct reflection or `jsonschema-go` validation).

## Decision

Adopt `github.com/modelcontextprotocol/go-sdk` **strictly as the MCP transport and protocol layer** (HTTP `/mcp` and `ServeStdio`), while preserving Paprika's contract and domain layer unchanged:

1. **Single contract source (`server/contract/mcp.json`):** Tools are registered once at startup from the embedded `contract.MCP` using `Server.AddTool` with raw `json.RawMessage` for `InputSchema` and `OutputSchema`. Tool handlers do not rewrite into Go structs; they delegate directly to `MCP.CallTool`, keeping `internal/zod` validation, `internal/jsonv` key ordering, argument aliases (`id → rootId`, `label → historyLabel`), canvas link expansion, actionable `"did you mean"` errors, canvas presence, `openPins`, and `changes` hashes intact.
2. **One shared `*mcp.Server` per HTTP server:** Tool registration happens once in `newSDKHTTPHandler`; per-request actor, agent-token scope, and legacy session identity travel on `r.Context()`. (Re-registering all 87 tools per request regressed `tools/call` by ~40× in benchmarks; sharing one `*mcp.Server` eliminates that overhead.)
3. **Middleware for Paprika-specific contract rules (`AddReceivingMiddleware`):**
   - Preserves `server/contract/mcp.json` tool ordering on `tools/list` (overriding the SDK's alphabetical `featureSet` sort).
   - Dispatches legacy hidden tool aliases (`mcp_aliases.go`) on `tools/call` without exposing them in `tools/list`, and preserves the `Unknown tool: <name>` message (`-32602`).
4. **Legacy `Mcp-Session-Id` bridge on top of `Stateless: true`:** In `go-sdk v1.9.1`, `Stateless: false` rejects `2026-07-28` requests while `Stateless: true` neither issues nor validates `Mcp-Session-Id`. A thin HTTP wrapper around `StreamableHTTPHandler{Stateless: true, JSONResponse: true}` preserves legacy `clientInfo.name` attribution, distinct per-session canvas cursors, and `404` (`-32001`) unknown-session responses required by `StdioProxy` auto-reinitialize.
5. **Piped `stdin` EOF drain (`drainOnEOFTransport`):** Wraps `mcp.IOTransport` so in-flight responses finish writing before `io.EOF` closes the `jsonrpc2` connection (preserving piped CLI invocations and unit tests).
6. **Remove superseded custom protocol code:** `server/internal/server/mcp_modern.go`, `serveMCPHTTP`, `batchHasModern`, and `(m *MCP) Handle` are removed; `encodeHeaderValue`/`decodeHeaderValue` move into `mcp_proxy.go` where `StdioProxy` uses them.

## Consequences

- **Binary & dependencies:** Static Go binary (`CGO_ENABLED=0`) grows by **+2.57 MiB** (`85.0 MiB → 87.6 MiB`). Adds `github.com/modelcontextprotocol/go-sdk` (direct) plus 6 indirect modules (`jsonschema-go`, `uritemplate/v3`, `segmentio/encoding`, `segmentio/asm`, `golang.org/x/oauth2`, `golang.org/x/time`).
- **Performance (`BenchmarkMCPTransport`, Ryzen 9 9950X3D, 3 runs):**
  - `tools/list` (87 tools): `2.26 ms/op · 3.39 MB · 54,375 allocs` (custom) → `2.62 ms/op · 1.46 MB · 5,958 allocs` (`go-sdk`; **-57% bytes**, **-89% allocs**).
  - `tools/call` (`get_document_outline`): `0.175 ms/op · 345 KB · 5,696 allocs` (custom) → `0.204 ms/op · 378 KB · 5,898 allocs` (`go-sdk`; +0.03 ms).
- **Wire-level differences from the hand-rolled transport:**
  - HTTP-level rejections (`Accept` missing, malformed JSON-RPC body, rejected `2025-06-18+` batch, unsupported pre-2026 `MCP-Protocol-Version` header) return the SDK's `400 Bad Request` plain-text responses instead of custom `406`/JSON-RPC envelopes.
  - On `2026-07-28`, `Mcp-Method` validation (`-32020`) runs before unsupported-version checks (`-32022`), and `-32602` protocol errors return HTTP `400`.
  - Over `stdio`, the SDK enforces legacy `initialize` before `tools/call`, answers `resources/list` with an empty list, and rejects a legacy `initialize` after `server/discover` on the same stream.
- **Unblocked roadmap:** Future adoption of MCP Tasks, Skills (SEP-2640), Elicitation (`input_required`), and SSE progress/subscriptions builds directly on the official SDK instead of extending bespoke JSON-RPC transport code.
