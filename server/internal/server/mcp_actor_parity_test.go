package server

import (
	"context"
	"maps"
	"strings"
	"testing"
)

func stdioActor(t *testing.T, lines ...string) string {
	t.Helper()
	s, _ := openTemp(t)
	in := strings.Join(lines, "\n") + "\n"
	var out strings.Builder
	if err := ServeStdio(context.Background(), NewMCP(s, "agent:stdio", nil), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), `"isError":true`) {
		t.Fatalf("stdio: %s", out.String())
	}
	return lastActor(t, s)
}

func httpActor(t *testing.T, headers map[string]string, lines ...string) string {
	t.Helper()
	c, s := startMCPHTTP(t)
	h := map[string]string{}
	maps.Copy(h, headers)
	for _, line := range lines {
		code, rh, res := c.post(h, line)
		if code >= 400 || (res != nil && res.Obj("result").Bool("isError")) {
			t.Fatalf("http %d: %s", code, line)
		}
		if sid := rh.Get("Mcp-Session-Id"); sid != "" {
			h["Mcp-Session-Id"] = sid
		}
	}
	return lastActor(t, s)
}

func TestActorNameIsTheSameOverStdioAndHTTP(t *testing.T) {
	write := `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_nodes","arguments":{"nodes":[{"type":"rect","id":"r"}]}}}`
	init := strings.Replace(legacyInit, "session-agent", "Claude Code", 1)
	if a, b := stdioActor(t, init, write), httpActor(t, nil, init, write); a != b || a != "agent:Claude Code" {
		t.Errorf("legacy era: stdio %q, http %q", a, b)
	}

	modern := `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_nodes","arguments":{"nodes":[{"type":"rect","id":"m"}]},` + modernMeta + `}}`
	if a, b := stdioActor(t, modern), httpActor(t, modernHeaders("tools/call", "create_nodes"), modern); a != b || a != "agent:modern-agent" {
		t.Errorf("2026-07-28 era: stdio %q, http %q", a, b)
	}

	initAnon := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"","version":"1"}}}`
	if a := stdioActor(t, initAnon, write); a != "agent:stdio" {
		t.Errorf("stdio without clientInfo: %q", a)
	}
	if b := httpActor(t, map[string]string{"User-Agent": "draw-board/2"}, write); b != "agent:draw-board" {
		t.Errorf("http without session: %q", b)
	}
}
