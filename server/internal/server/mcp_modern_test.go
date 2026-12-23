package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type mcpHTTP struct {
	t   *testing.T
	url string
}

func (c mcpHTTP) postRaw(headers map[string]string, body string) (int, http.Header, []byte) {
	c.t.Helper()
	req, _ := http.NewRequest("POST", c.url+"/mcp", strings.NewReader(body))
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, b
}

func (c mcpHTTP) post(headers map[string]string, body string) (int, http.Header, *jsonv.Object) {
	c.t.Helper()
	code, h, b := c.postRaw(headers, body)
	if len(bytes.TrimSpace(b)) == 0 {
		return code, h, nil
	}
	v, err := jsonv.Parse(b)
	if err != nil {
		c.t.Fatalf("body %q: %v", b, err)
	}
	o, _ := v.(*jsonv.Object)
	return code, h, o
}

const modernMeta = `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"modern-agent","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}`

func modernHeaders(method, name string) map[string]string {
	h := map[string]string{"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method}
	if name != "" {
		h["Mcp-Name"] = name
	}
	return h
}

func startMCPHTTP(t *testing.T) (mcpHTTP, *Store) {
	t.Helper()
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	return mcpHTTP{t, srv.URL}, s
}

func errCode(o *jsonv.Object) float64 { return o.Obj("error").Num("code") }

func TestModernDiscoverAndList(t *testing.T) {
	c, _ := startMCPHTTP(t)
	code, h, res := c.post(modernHeaders("server/discover", ""), `{"jsonrpc":"2.0","id":"d1","method":"server/discover","params":{`+modernMeta+`}}`)
	if code != 200 || h.Get("Mcp-Session-Id") != "" {
		t.Fatalf("discover: %d session=%q %s", code, h.Get("Mcp-Session-Id"), jsonv.Stringify(res, ""))
	}
	r := res.Obj("result")
	if r.Str("resultType") != "complete" || r.Str("cacheScope") != "public" || r.Num("ttlMs") <= 0 {
		t.Fatalf("discover result: %s", jsonv.Stringify(r, ""))
	}
	if got := jsonv.Stringify(r.Arr("supportedVersions"), ""); got != `["2026-07-28","2025-11-25","2025-06-18","2025-03-26","2024-11-05"]` {
		t.Fatalf("versions: %s", got)
	}
	if r.Obj("capabilities").Obj("tools") == nil || r.Obj("capabilities").Obj("tools").Has("listChanged") {
		t.Fatalf("capabilities: %s", jsonv.Stringify(r.Obj("capabilities"), ""))
	}
	if r.Obj("_meta").Obj(metaServerInfo).Str("name") != "paprika" || !strings.HasPrefix(r.Str("instructions"), "# Paprika") {
		t.Fatalf("serverInfo/instructions: %s", jsonv.Stringify(r.Obj("_meta"), ""))
	}
	code, _, res = c.post(modernHeaders("tools/list", ""), `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{`+modernMeta+`}}`)
	r = res.Obj("result")
	if code != 200 || len(r.Arr("tools")) != len(mcpContract.Tools) || r.Str("resultType") != "complete" || r.Str("cacheScope") != "public" || r.Num("ttlMs") <= 0 {
		t.Fatalf("tools/list: %d %v %s", code, len(r.Arr("tools")), r.Str("resultType"))
	}
}

func TestModernToolCallWritesAsTheNamedClient(t *testing.T) {
	c, s := startMCPHTTP(t)
	body := `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_nodes","arguments":{"nodes":[{"type":"rect","id":"m1","width":10,"height":10}]},` + modernMeta + `}}`
	code, h, res := c.post(modernHeaders("tools/call", "create_nodes"), body)
	if code != 200 || h.Get("Mcp-Session-Id") != "" {
		t.Fatalf("call: %d %s", code, jsonv.Stringify(res, ""))
	}
	r := res.Obj("result")
	if r.Str("resultType") != "complete" || r.Bool("isError") || r.Obj("_meta").Obj(metaServerInfo).Str("name") != "paprika" {
		t.Fatalf("result: %s", jsonv.Stringify(r, ""))
	}
	if core.GetNode(s.Doc(), "m1") == nil {
		t.Fatal("rect not created")
	}
	if hist := s.RecentHistory(1); len(hist) != 1 || hist[0].Actor != "agent:modern-agent" {
		t.Fatalf("actor: %+v", hist)
	}
	encoded := map[string]string{"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "=?base64?Z2V0X2RvY3VtZW50X291dGxpbmU=?="}
	if code, _, res := c.post(encoded, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_document_outline",`+modernMeta+`}}`); code != 200 || res.Obj("result").Bool("isError") {
		t.Fatalf("base64 Mcp-Name: %d %s", code, jsonv.Stringify(res, ""))
	}
}

func TestModernRequestErrors(t *testing.T) {
	c, _ := startMCPHTTP(t)
	call := func(name string) string {
		return `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"` + name + `",` + modernMeta + `}}`
	}
	cases := []struct {
		name    string
		headers map[string]string
		body    string
		status  int
		code    float64
		message string
	}{
		{"unsupported future version", map[string]string{"MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list"},
			`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2099-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}`, 400, codeUnsupportedVersion, "unsupported protocol version"},
		{"header does not match the body version", map[string]string{"MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/list"},
			`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{` + modernMeta + `}}`, 400, codeHeaderMismatch, "does not match"},
		{"missing Mcp-Method", map[string]string{"MCP-Protocol-Version": "2026-07-28"},
			`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{` + modernMeta + `}}`, 400, codeHeaderMismatch, "Mcp-Method"},
		{"Mcp-Name names another tool", modernHeaders("tools/call", "delete_nodes"), call("get_document_outline"), 400, codeHeaderMismatch, "Mcp-Name"},
		{"missing Mcp-Name", modernHeaders("tools/call", ""), call("get_document_outline"), 400, codeHeaderMismatch, "Mcp-Name"},
		{"missing client capabilities", modernHeaders("tools/list", ""),
			`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}`, 400, codeInvalidParams, "clientCapabilities"},
		{"modern header without _meta", modernHeaders("tools/list", ""), `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, 400, codeInvalidParams, "protocolVersion"},
		{"ping is legacy only", modernHeaders("ping", ""), `{"jsonrpc":"2.0","id":1,"method":"ping","params":{` + modernMeta + `}}`, 404, codeMethodNotFound, "ping"},
		{"unknown tool", modernHeaders("tools/call", "nope"), call("nope"), 400, codeInvalidParams, "Unknown tool: nope"},
	}
	for _, tc := range cases {
		code, _, res := c.post(tc.headers, tc.body)
		if code != tc.status || errCode(res) != tc.code || !strings.Contains(strings.ToLower(res.Obj("error").Str("message")), strings.ToLower(tc.message)) {
			t.Errorf("%s: %d %s", tc.name, code, jsonv.Stringify(res, ""))
		}
	}
	// Unsupported pre-2026 version header is rejected with HTTP 400 by the SDK transport.
	if code, _, raw := c.postRaw(map[string]string{"MCP-Protocol-Version": "1900-01-01", "Mcp-Method": "tools/list"},
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"1900-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}`); code != 400 || !strings.Contains(string(raw), "Unsupported protocol version") {
		t.Fatalf("1900-01-01: %d %s", code, raw)
	}
	// Unsupported future version carries structured supported/requested data.
	_, _, res := c.post(map[string]string{"MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list"},
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2099-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}`)
	if d := res.Obj("error").Obj("data"); d.Str("requested") != "2099-01-01" || jsonv.Stringify(d.Arr("supported"), "") != `["2026-07-28","2025-11-25","2025-06-18","2025-03-26","2024-11-05"]` {
		t.Fatalf("data: %s", jsonv.Stringify(d, ""))
	}
	if code, _, _ := c.postRaw(modernHeaders("tools/list", ""), `[{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{`+modernMeta+`}}]`); code != 400 {
		t.Fatalf("modern batch: %d", code)
	}
	// Modern batch without MCP-Protocol-Version header must also be rejected.
	if code, _, _ := c.postRaw(nil, `[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{`+modernMeta+`}}]`); code != 400 {
		t.Fatalf("headerless modern batch: %d", code)
	}
	// Missing Mcp-Method on modern version fails with -32020 at header validation.
	if code, _, res := c.post(map[string]string{"MCP-Protocol-Version": "2099-01-01"},
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2099-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}`); code != 400 || errCode(res) != codeHeaderMismatch {
		t.Fatalf("missing Mcp-Method on 2099-01-01: %d %s", code, jsonv.Stringify(res, ""))
	}
	// tools/list invalid cursor rejected with -32602; empty/null cursor accepted.
	for _, body := range []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":"next-page",` + modernMeta + `}}`,
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":123,` + modernMeta + `}}`,
	} {
		code, _, res := c.post(modernHeaders("tools/list", ""), body)
		if (code != 200 && code != 400) || errCode(res) != codeInvalidParams {
			t.Fatalf("invalid cursor %s: %d %s", body, code, jsonv.Stringify(res, ""))
		}
	}
	for _, body := range []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":"",` + modernMeta + `}}`,
		`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":null,` + modernMeta + `}}`,
	} {
		if code, _, res := c.post(modernHeaders("tools/list", ""), body); code != 200 || res.Obj("result").Str("resultType") != "complete" {
			t.Fatalf("empty/null cursor %s: %d %s", body, code, jsonv.Stringify(res, ""))
		}
	}
}

func TestMCPHTTPMethodAllowAndInvalidRequest(t *testing.T) {
	c, _ := startMCPHTTP(t)
	for _, method := range []string{http.MethodGet, http.MethodDelete, http.MethodPut, http.MethodPatch} {
		req, _ := http.NewRequest(method, c.url+"/mcp", nil)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s: %v", method, err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusMethodNotAllowed || res.Header.Get("Allow") != "POST" {
			t.Fatalf("%s: status=%d Allow=%q, want 405 and Allow=POST", method, res.StatusCode, res.Header.Get("Allow"))
		}
	}
	for _, body := range []string{`{"hello":"world"}`, `{"jsonrpc":"1.0","id":1,"method":"tools/list"}`, `42`, `{bad json`} {
		code, _, raw := c.postRaw(nil, body)
		if code != 400 {
			t.Fatalf("invalid JSON-RPC %s: %d %s (want 400)", body, code, raw)
		}
	}
}

func TestHeaderValueEncodeDecodeRoundTrip(t *testing.T) {
	cases := []struct {
		raw     string
		encoded bool
	}{
		{"get_document_outline", false},
		{"tool-with/slash:1", false},
		{"ferramenta_ação", true},
		{" spaced ", true},
		{"line\nbreak", true},
		{"=?base64?already?=", true},
	}
	for _, tc := range cases {
		enc := encodeHeaderValue(tc.raw)
		isEnc := strings.HasPrefix(enc, "=?base64?") && strings.HasSuffix(enc, "?=")
		if tc.raw != "=?base64?already?=" && isEnc != tc.encoded {
			t.Errorf("encodeHeaderValue(%q) = %q, encoded=%v want %v", tc.raw, enc, isEnc, tc.encoded)
		}
		if tc.raw == "=?base64?already?=" && enc == tc.raw {
			t.Errorf("sentinel value %q was not wrapped", tc.raw)
		}
		dec, ok := decodeHeaderValue(enc)
		if !ok || dec != tc.raw {
			t.Errorf("decodeHeaderValue(%q) = (%q, %v), want (%q, true)", enc, dec, ok, tc.raw)
		}
	}
}

func TestLegacyEraStillServed(t *testing.T) {
	c, _ := startMCPHTTP(t)
	code, h, res := c.post(nil, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"old","version":"1"}}}`)
	session := h.Get("Mcp-Session-Id")
	if code != 200 || session == "" || res.Obj("result").Str("protocolVersion") != "2025-11-25" || res.Obj("result").Has("resultType") {
		t.Fatalf("initialize: %d %q %s", code, session, jsonv.Stringify(res, ""))
	}
	legacy := map[string]string{"MCP-Protocol-Version": "2025-11-25", "Mcp-Session-Id": session}
	if code, _, res := c.post(legacy, `{"jsonrpc":"2.0","id":2,"method":"ping"}`); code != 200 || res.Obj("result") == nil {
		t.Fatalf("ping: %d %s", code, jsonv.Stringify(res, ""))
	}
	if code, _, res := c.post(legacy, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nope"}}`); code != 200 || errCode(res) != codeInvalidParams || res.Obj("error").Str("message") != "Unknown tool: nope" {
		t.Fatalf("unknown tool: %d %s", code, jsonv.Stringify(res, ""))
	}
	if code, _, _ := c.postRaw(legacy, `[{"jsonrpc":"2.0","id":4,"method":"ping"},{"jsonrpc":"2.0","id":5,"method":"ping"}]`); code != 400 {
		t.Fatalf("batch with a version header: %d", code)
	}
	if code, _, raw := c.postRaw(map[string]string{"MCP-Protocol-Version": "2024-10-07"}, `{"jsonrpc":"2.0","id":6,"method":"tools/list"}`); code != 400 || !strings.Contains(string(raw), "Unsupported protocol version") {
		t.Fatalf("2024-10-07: %d %s", code, raw)
	}
}

func TestModernOverStdio(t *testing.T) {
	s, _ := openTemp(t)
	in := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{` + modernMeta + `}}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"ping","params":{` + modernMeta + `}}` + "\n")
	var out bytes.Buffer
	if err := ServeStdio(context.Background(), NewMCP(s, "agent:stdio", nil), in, &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], `"resultType":"complete"`) || !strings.Contains(lines[0], `"supportedVersions":["2026-07-28"`) {
		t.Fatalf("discover: %v", lines)
	}
	if !strings.Contains(lines[1], `"code":-32601`) {
		t.Fatalf("ping: %v", lines[1])
	}

	var legacyOut bytes.Buffer
	legacyIn := strings.NewReader(`{"jsonrpc":"2.0","id":3,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"old","version":"1"}}}` + "\n")
	if err := ServeStdio(context.Background(), NewMCP(s, "agent:stdio", nil), legacyIn, &legacyOut); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(legacyOut.String(), `"protocolVersion":"2025-11-25"`) {
		t.Fatalf("initialize: %s", legacyOut.String())
	}
}

func TestModernToolsListOrderedPagination(t *testing.T) {
	s, _ := openTemp(t)
	h := newSDKHTTPHandlerWithConfig(s, nil, nil, sdkServerConfig{ToolsPageSize: 20})
	srv := httptest.NewServer(h)
	defer srv.Close()

	var collected []string
	cursor := ""
	pages := 0
	for {
		params := modernMeta
		if cursor != "" {
			params = `"cursor":"` + cursor + `",` + modernMeta
		}
		code, res := postJSONAt(t, srv.URL, modernHeaders("tools/list", ""), `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{`+params+`}}`)
		if code != 200 {
			t.Fatalf("page %d status=%d %s", pages, code, jsonv.Stringify(res, ""))
		}
		r := res.Obj("result")
		if r.Str("resultType") != "complete" || r.Str("cacheScope") != "public" || r.Num("ttlMs") <= 0 {
			t.Fatalf("page %d envelope: %s", pages, jsonv.Stringify(r, ""))
		}
		for _, item := range r.Arr("tools") {
			collected = append(collected, item.(*jsonv.Object).Str("name"))
		}
		pages++
		cursor = r.Str("nextCursor")
		if cursor == "" {
			break
		}
		if pages > 20 {
			t.Fatal("pagination did not terminate")
		}
	}
	if pages < 2 {
		t.Fatalf("expected multiple pages, got %d", pages)
	}
	if len(collected) != len(sdkContractTools) {
		t.Fatalf("collected %d tools, want %d", len(collected), len(sdkContractTools))
	}
	// Exact server/contract/mcp.json order must be preserved across pages!
	for i, tool := range sdkContractTools {
		if collected[i] != tool.Name {
			t.Fatalf("order mismatch at index %d: got %q, want %q", i, collected[i], tool.Name)
		}
	}
}

func TestExtensionMethodsEnforceOriginAndHost(t *testing.T) {
	c, _ := startMCPHTTP(t)
	cases := []struct {
		method string
		name   string
		body   string
	}{
		{"skills/list", "", `{"jsonrpc":"2.0","id":1,"method":"skills/list","params":{` + modernMeta + `}}`},
		{"tasks/get", "task_123", `{"jsonrpc":"2.0","id":2,"method":"tasks/get","params":{"taskId":"task_123",` + tasksMeta + `}}`},
		{"events/stream", "pin.activity", `{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"pin.activity","cursor":null,` + modernMeta + `}}`},
	}
	for _, tc := range cases {
		h := modernHeaders(tc.method, tc.name)
		h["Origin"] = "https://evil.example"
		code, _, _ := c.postRaw(h, tc.body)
		if code != http.StatusForbidden {
			t.Fatalf("%s with evil Origin: status=%d, want 403", tc.method, code)
		}
	}
}
