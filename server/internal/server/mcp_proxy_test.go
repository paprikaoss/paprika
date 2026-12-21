package server

import (
	"bufio"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestStdioProxyModern2026(t *testing.T) {
	c, s := startMCPHTTP(t)
	meta := `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"modern-proxy","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}`
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{` + meta + `}}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{` + meta + `}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_nodes","arguments":{"nodes":[{"type":"rect","id":"px1","width":12,"height":12}]},` + meta + `}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_document_outline","arguments":{},` + meta + `}}`,
		// Non-ASCII tool name must be base64-encoded in Mcp-Name so it reaches Unknown tool (-32602), not Header mismatch (-32020).
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"ação_desconhecida","arguments":{},` + meta + `}}`,
		// Unsupported modern version must return -32022, not -32020.
		`{"jsonrpc":"2.0","id":6,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2099-01-01","io.modelcontextprotocol/clientCapabilities":{}}}}`,
	}, "\n") + "\n"

	var out strings.Builder
	if err := (StdioProxy{URL: c.url + "/mcp"}).Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 6 {
		t.Fatalf("want 6 lines, got %d:\n%s", len(lines), out.String())
	}
	parse := func(line string) *jsonv.Object {
		v, err := jsonv.Parse([]byte(line))
		if err != nil {
			t.Fatalf("invalid JSON %q: %v", line, err)
		}
		return v.(*jsonv.Object)
	}

	discover := parse(lines[0]).Obj("result")
	if discover.Str("resultType") != "complete" || !strings.Contains(jsonv.Stringify(discover.Arr("supportedVersions"), ""), `"2026-07-28"`) {
		t.Fatalf("discover: %s", lines[0])
	}
	list := parse(lines[1]).Obj("result")
	if list.Str("resultType") != "complete" || len(list.Arr("tools")) == 0 {
		t.Fatalf("tools/list: %s", lines[1])
	}
	created := parse(lines[2]).Obj("result")
	if created.Str("resultType") != "complete" || created.Bool("isError") {
		t.Fatalf("create_nodes: %s", lines[2])
	}
	if core.GetNode(s.Doc(), "px1") == nil {
		t.Fatal("node px1 not created via StdioProxy")
	}
	if hist := s.RecentHistory(1); len(hist) != 1 || hist[0].Actor != "agent:modern-proxy" {
		t.Fatalf("actor: %+v", hist)
	}
	outline := parse(lines[3]).Obj("result")
	if outline.Str("resultType") != "complete" || outline.Bool("isError") {
		t.Fatalf("get_document_outline: %s", lines[3])
	}
	nonASCII := parse(lines[4])
	if errCode(nonASCII) != codeInvalidParams || !strings.Contains(nonASCII.Obj("error").Str("message"), "Unknown tool: ação_desconhecida") {
		t.Fatalf("non-ASCII tool name: %s", lines[4])
	}
	unsupported := parse(lines[5])
	if errCode(unsupported) != codeUnsupportedVersion {
		t.Fatalf("unsupported version: %s", lines[5])
	}
}

func TestStdioProxyHeadersModernAndLegacy(t *testing.T) {
	var (
		mu       sync.Mutex
		captured []http.Header
	)
	spy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		captured = append(captured, r.Header.Clone())
		mu.Unlock()
		body, _ := io.ReadAll(r.Body)
		v, _ := jsonv.Parse(body)
		o := v.(*jsonv.Object)
		id, hasID := o.Get("id")
		if !hasID {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		if o.Str("method") == "initialize" {
			w.Header().Set("Mcp-Session-Id", "sess-legacy-1")
			writeRPC(w, http.StatusOK, rpcResult(id, jsonv.NewObject("protocolVersion", "2025-11-25", "capabilities", jsonv.NewObject(), "serverInfo", jsonv.NewObject("name", "paprika", "version", "dev"))))
			return
		}
		writeRPC(w, http.StatusOK, rpcResult(id, jsonv.NewObject("ok", true)))
	}))
	defer spy.Close()

	meta := `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}`
	in := strings.Join([]string{
		// 1. Legacy initialize
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"legacy","version":"1"}}}`,
		// 2. Legacy notification (must carry Mcp-Session-Id and negotiated MCP-Protocol-Version)
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		// 3. Legacy tools/list (must carry Mcp-Session-Id and negotiated MCP-Protocol-Version, no Mcp-Method/Mcp-Name)
		`{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`,
		// 4. Modern tools/call ASCII (must carry MCP-Protocol-Version, Mcp-Method, Mcp-Name, and NO Mcp-Session-Id)
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_document_outline",` + meta + `}}`,
		// 5. Modern tools/call non-ASCII (Mcp-Name must be base64-encoded, NO Mcp-Session-Id)
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"ação",` + meta + `}}`,
	}, "\n") + "\n"

	var out strings.Builder
	if err := (StdioProxy{URL: spy.URL, Client: spy.Client()}).Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	if len(captured) != 5 {
		t.Fatalf("captured %d requests, want 5", len(captured))
	}
	// 1. initialize
	if captured[0].Get("Mcp-Session-Id") != "" || captured[0].Get("MCP-Protocol-Version") != "" {
		t.Fatalf("req 0 (initialize) unexpected headers: %v", captured[0])
	}
	// 2. notifications/initialized
	if captured[1].Get("Mcp-Session-Id") != "sess-legacy-1" || captured[1].Get("MCP-Protocol-Version") != "2025-11-25" {
		t.Fatalf("req 1 (initialized) headers: session=%q version=%q", captured[1].Get("Mcp-Session-Id"), captured[1].Get("MCP-Protocol-Version"))
	}
	// 3. legacy tools/list
	if captured[2].Get("Mcp-Session-Id") != "sess-legacy-1" || captured[2].Get("MCP-Protocol-Version") != "2025-11-25" || captured[2].Get("Mcp-Method") != "" {
		t.Fatalf("req 2 (legacy tools/list) headers: %v", captured[2])
	}
	// 4. modern tools/call ASCII
	if captured[3].Get("MCP-Protocol-Version") != "2026-07-28" || captured[3].Get("Mcp-Method") != "tools/call" || captured[3].Get("Mcp-Name") != "get_document_outline" || captured[3].Get("Mcp-Session-Id") != "" {
		t.Fatalf("req 3 (modern ASCII) headers: %v", captured[3])
	}
	// 5. modern tools/call non-ASCII
	wantName := encodeHeaderValue("ação")
	if !strings.HasPrefix(wantName, "=?base64?") || captured[4].Get("Mcp-Name") != wantName || captured[4].Get("Mcp-Session-Id") != "" {
		t.Fatalf("req 4 (modern non-ASCII) headers: Mcp-Name=%q want=%q session=%q", captured[4].Get("Mcp-Name"), wantName, captured[4].Get("Mcp-Session-Id"))
	}
	if dec, ok := decodeHeaderValue(captured[4].Get("Mcp-Name")); !ok || dec != "ação" {
		t.Fatalf("decoded Mcp-Name=%q ok=%v", dec, ok)
	}
}

func TestStdioProxyLegacyEndToEnd(t *testing.T) {
	c, _ := startMCPHTTP(t)
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"legacy-proxy","version":"1"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"ping"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_document_outline","arguments":{}}}`,
	}, "\n") + "\n"

	var out strings.Builder
	if err := (StdioProxy{URL: c.url + "/mcp"}).Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 {
		t.Fatalf("want 3 lines, got %d:\n%s", len(lines), out.String())
	}
	if !strings.Contains(lines[0], `"protocolVersion":"2025-11-25"`) {
		t.Fatalf("initialize: %s", lines[0])
	}
	if !strings.Contains(lines[1], `"id":2`) || !strings.Contains(lines[1], `"result":{}`) {
		t.Fatalf("ping: %s", lines[1])
	}
	if !strings.Contains(lines[2], `"id":3`) || strings.Contains(lines[2], `"isError":true`) {
		t.Fatalf("get_document_outline: %s", lines[2])
	}
}

func TestStdioProxyExtensionMcpNameAndSSEStream(t *testing.T) {
	origHB := eventMinHeartbeatMs
	eventMinHeartbeatMs = 50
	defer func() { eventMinHeartbeatMs = origHB }()

	c, s := startMCPHTTP(t)

	// 1. Verify resources/read, skills/list, events/poll, and tasks/get work end-to-end through StdioProxy (Mcp-Name forwarding).
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"skill://paprika/design-workflow/SKILL.md",` + modernMeta + `}}`,
		`{"jsonrpc":"2.0","id":2,"method":"events/poll","params":{"name":"pin.activity","cursor":null,` + modernMeta + `}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tasks/get","params":{"taskId":"task_missing",` + tasksMeta + `}}`,
	}, "\n") + "\n"
	var out strings.Builder
	if err := (StdioProxy{URL: c.url + "/mcp"}).Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 {
		t.Fatalf("want 3 lines, got %d:\n%s", len(lines), out.String())
	}
	if !strings.Contains(lines[0], "# Paprika Design Workflow") {
		t.Fatalf("resources/read via proxy failed: %s", lines[0])
	}
	if !strings.Contains(lines[1], `"nextPollMs"`) {
		t.Fatalf("events/poll via proxy failed: %s", lines[1])
	}
	// tasks/get should reach handler (-32602 Task not found), NOT header mismatch (-32020)!
	if !strings.Contains(lines[2], `"code":-32602`) {
		t.Fatalf("tasks/get via proxy should return -32602 (not -32020): %s", lines[2])
	}

	// 2. Verify live incremental SSE streaming for events/stream + cancellation via notifications/cancelled.
	pr, pw := io.Pipe()
	outR, outW := io.Pipe()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		done <- (StdioProxy{URL: c.url + "/mcp"}).Serve(ctx, pr, outW)
		_ = outW.Close()
	}()

	frames := make(chan *jsonv.Object, 32)
	go func() {
		sc := bufio.NewScanner(outR)
		for sc.Scan() {
			if v, err := jsonv.Parse([]byte(sc.Text())); err == nil {
				if o, ok := v.(*jsonv.Object); ok {
					frames <- o
				}
			}
		}
		close(frames)
	}()

	waitFrame := func(desc string, pred func(*jsonv.Object) bool) {
		deadline := time.After(3 * time.Second)
		for {
			select {
			case o, ok := <-frames:
				if !ok {
					t.Fatalf("proxy stdout closed while waiting for %s", desc)
				}
				if pred(o) {
					return
				}
			case <-deadline:
				t.Fatalf("timed out waiting for %s", desc)
			}
		}
	}

	_, _ = io.WriteString(pw, `{"jsonrpc":"2.0","id":42,"method":"events/stream","params":{"name":"pin.activity","cursor":null,"heartbeatMs":50,`+modernMeta+`}}`+"\n")
	waitFrame("active", func(o *jsonv.Object) bool {
		return o.Str("method") == "notifications/events/active" && o.Obj("params").Obj("_meta").Num("io.modelcontextprotocol/subscriptionId") == 42
	})

	if _, err := s.CreatePin(s.DocID(), NewPin{Text: "proxied sse pin", Region: PinRegion{X: 0, Y: 0, Width: 5, Height: 5}}, "user"); err != nil {
		t.Fatal(err)
	}
	waitFrame("event", func(o *jsonv.Object) bool {
		return o.Str("method") == "notifications/events/event" && o.Obj("params").Obj("data").Str("textPreview") == "proxied sse pin"
	})

	_, _ = io.WriteString(pw, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":42}}`+"\n")
	_ = pw.Close()
	if err := <-done; err != nil {
		t.Fatalf("proxy stream Serve err: %v", err)
	}
}
