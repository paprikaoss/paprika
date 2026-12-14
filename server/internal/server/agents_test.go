package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type agentCall struct{ b *browser }

func (e *loginEnv) agent(t *testing.T, token string) agentCall {
	b := e.browser(t)
	b.header["Authorization"] = "Bearer " + token
	b.header["User-Agent"] = "spoofed-client/1.0"
	b.header["Accept"] = "application/json, text/event-stream"
	b.header["Content-Type"] = "application/json"
	return agentCall{b}
}

func (a agentCall) tool(name string, args map[string]any) reply {
	return a.b.do("POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{"name": name, "arguments": args}})
}

func toolError(r reply) string {
	res, _ := r.body["result"].(map[string]any)
	if res == nil || res["isError"] != true {
		return ""
	}
	content, _ := res["content"].([]any)
	if len(content) == 0 {
		return "error"
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return text
}

func createAgent(t *testing.T, owner *browser, name, scope string, days int) (string, map[string]any) {
	t.Helper()
	r := owner.do("POST", "/api/auth/agents", map[string]any{"name": name, "scope": scope, "expiresInDays": days})
	if r.status != http.StatusCreated {
		t.Fatalf("create %s: %d %s", name, r.status, r.raw)
	}
	token, _ := r.body["token"].(string)
	agent, _ := r.body["agent"].(map[string]any)
	if !strings.HasPrefix(token, AgentTokenPrefix) || agent["scope"] != scope || agent["name"] != name {
		t.Fatalf("create %s: %s", name, r.raw)
	}
	if strings.Contains(agent["hint"].(string), token[len(AgentTokenPrefix)+4:len(token)-4]) {
		t.Fatal("the hint must not carry the secret")
	}
	return token, agent
}

func TestAgentTokensNeedTheOwnerSession(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	anon := e.browser(t)
	if r := anon.do("GET", "/api/auth/agents", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("list without session: %d %s", r.status, r.raw)
	}
	if r := anon.do("POST", "/api/auth/agents", map[string]any{"name": "x"}); r.status != http.StatusUnauthorized {
		t.Fatalf("create without session: %d %s", r.status, r.raw)
	}
	token, _ := createAgent(t, owner, "Claude no notebook", ScopeEditor, 0)
	agent := e.agent(t, token)
	if r := agent.b.do("GET", "/api/auth/agents", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("an agent token must not manage tokens: %d %s", r.status, r.raw)
	}
	if r := agent.b.do("GET", "/api/workspaces", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("an agent token only opens /mcp: %d %s", r.status, r.raw)
	}
	r := owner.do("GET", "/api/auth/agents", nil)
	list, _ := r.body["agents"].([]any)
	if r.status != 200 || len(list) != 1 || strings.Contains(r.raw, token) {
		t.Fatalf("list: %d %s", r.status, r.raw)
	}
}

func TestAgentTokenOpensMCPAndNamesTheActor(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	if r := e.agent(t, AgentTokenPrefix+"nope").tool("get_document_outline", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("unknown token: %d %s", r.status, r.raw)
	}
	token, _ := createAgent(t, owner, "Claude no notebook", ScopeEditor, 0)
	agent := e.agent(t, token)
	r := agent.tool("create_nodes", map[string]any{"nodes": []any{map[string]any{"type": "rect", "id": "r1", "width": 10, "height": 10}}})
	if r.status != 200 || toolError(r) != "" {
		t.Fatalf("editor create_nodes: %d %s", r.status, r.raw)
	}
	entries := e.store.history.Entries()
	if last := entries[len(entries)-1]; last.Actor != "agent:Claude no notebook" {
		t.Fatalf("actor = %q, want the token's name over the User-Agent", last.Actor)
	}
	list := owner.do("GET", "/api/auth/agents", nil).body["agents"].([]any)
	if list[0].(map[string]any)["lastUsedAt"] == nil {
		t.Fatal("lastUsedAt not recorded")
	}
	e.restart(t, "")
	if r := e.agent(t, token).tool("get_document_outline", nil); r.status != http.StatusLocked {
		t.Fatalf("a locked server refuses tokens too: %d %s", r.status, r.raw)
	}
}

func TestAgentScopesLimitTools(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	viewerToken, _ := createAgent(t, owner, "leitor", ScopeViewer, 30)
	commenterToken, _ := createAgent(t, owner, "revisor", ScopeCommenter, 30)
	viewer, commenter := e.agent(t, viewerToken), e.agent(t, commenterToken)
	create := map[string]any{"nodes": []any{map[string]any{"type": "rect", "width": 10, "height": 10}}}

	if r := viewer.tool("get_document_outline", nil); toolError(r) != "" {
		t.Fatalf("viewer read: %s", r.raw)
	}
	if msg := toolError(viewer.tool("create_nodes", create)); !strings.Contains(msg, "viewer") {
		t.Fatalf("viewer write: %q", msg)
	}
	if msg := toolError(viewer.tool("act_on_pin", map[string]any{"action": "reply", "id": "p1", "text": "oi"})); !strings.Contains(msg, "viewer") {
		t.Fatalf("viewer act_on_pin: %q", msg)
	}
	if msg := toolError(viewer.tool("reply_pin", map[string]any{"id": "p1", "text": "oi"})); !strings.Contains(msg, "viewer") {
		t.Fatalf("viewer legacy reply_pin: %q", msg)
	}
	if r := viewer.tool("read_chat", nil); toolError(r) != "" {
		t.Fatalf("viewer read_chat: %s", r.raw)
	}
	if r := viewer.tool("wait_for_chat", map[string]any{"timeoutMs": 0}); toolError(r) != "" {
		t.Fatalf("viewer wait_for_chat: %s", r.raw)
	}
	if msg := toolError(viewer.tool("post_chat", map[string]any{"text": "oi"})); !strings.Contains(msg, "viewer") {
		t.Fatalf("viewer post_chat: %q", msg)
	}
	if msg := toolError(commenter.tool("create_nodes", create)); !strings.Contains(msg, "commenter") {
		t.Fatalf("commenter write: %q", msg)
	}
	if msg := toolError(commenter.tool("act_on_pin", map[string]any{"action": "reply", "id": "p1", "text": "oi"})); strings.Contains(msg, "commenter") {
		t.Fatalf("commenter must reach act_on_pin: %q", msg)
	}
	if r := commenter.tool("post_chat", map[string]any{"text": "oi do commenter"}); toolError(r) != "" {
		t.Fatalf("commenter must post_chat: %s", r.raw)
	}
	if msg := toolError(commenter.tool("reply_pin", map[string]any{"id": "p1", "text": "oi"})); strings.Contains(msg, "commenter") {
		t.Fatalf("commenter must reach legacy reply_pin: %q", msg)
	}

	// Option A viewer/commenter decoupling for conditional disk-writing tools:
	// allowed without path/dir (not refused by scope), refused when path/dir is passed.
	for _, tc := range []struct {
		tool string
		args map[string]any
	}{
		{"render_screenshot", map[string]any{}},
		{"compare_reference", map[string]any{"rootId": "x", "reference": "y"}},
		{"export_sprite", map[string]any{"id": "s1"}},
		{"preview_animation", map[string]any{"id": "s1"}},
	} {
		if msg := toolError(viewer.tool(tc.tool, tc.args)); strings.Contains(msg, "token is viewer") {
			t.Fatalf("viewer without path/dir must reach %s, got scope refusal: %q", tc.tool, msg)
		}
	}
	for _, tc := range []struct {
		tool string
		args map[string]any
	}{
		{"render_screenshot", map[string]any{"path": "out.png"}},
		{"compare_reference", map[string]any{"rootId": "x", "reference": "y", "path": "diff.png"}},
		{"export_sprite", map[string]any{"id": "s1", "dir": "sprites"}},
		{"export_sprite", map[string]any{"id": "s1", "format": "filmstrip", "path": "strip.png"}},
		{"preview_animation", map[string]any{"id": "s1", "path": "anim.png"}},
	} {
		if msg := toolError(viewer.tool(tc.tool, tc.args)); !strings.Contains(msg, "token is viewer") {
			t.Fatalf("viewer with disk write on %s must be refused, got: %q", tc.tool, msg)
		}
		if msg := toolError(commenter.tool(tc.tool, tc.args)); !strings.Contains(msg, "token is commenter") {
			t.Fatalf("commenter with disk write on %s must be refused, got: %q", tc.tool, msg)
		}
	}
}

func TestAgentTokensExpireAndRevoke(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	short, _ := createAgent(t, owner, "curto", ScopeEditor, 1)
	if r := e.agent(t, short).tool("get_document_outline", nil); r.status != 200 {
		t.Fatalf("fresh token: %d %s", r.status, r.raw)
	}
	e.clock.add(25 * time.Hour)
	if r := e.agent(t, short).tool("get_document_outline", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("expired token: %d %s", r.status, r.raw)
	}
	owner.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	long, agent := createAgent(t, owner, "longo", ScopeEditor, 0)
	if r := owner.do("POST", "/api/auth/agents", map[string]any{"name": "LONGO"}); r.status != http.StatusConflict {
		t.Fatalf("same active name: %d %s", r.status, r.raw)
	}
	r := owner.do("POST", "/api/auth/agents/"+agent["id"].(string)+"/revoke", nil)
	if r.status != 200 || r.body["agent"].(map[string]any)["active"] != false {
		t.Fatalf("revoke: %d %s", r.status, r.raw)
	}
	if r := e.agent(t, long).tool("get_document_outline", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("revoked token: %d %s", r.status, r.raw)
	}
	if r := owner.do("POST", "/api/auth/agents/nada/revoke", nil); r.status != http.StatusNotFound {
		t.Fatalf("unknown id: %d %s", r.status, r.raw)
	}
	createAgent(t, owner, "longo", ScopeEditor, 0)
}

func TestAgentTokenInputIsChecked(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	for _, body := range []map[string]any{
		{"name": ""},
		{"name": strings.Repeat("a", maxAgentName+1)},
		{"name": "bad<name>"},
		{"name": "ok", "scope": "admin"},
		{"name": "ok", "expiresInDays": maxAgentDays + 1},
		{"name": "ok", "expiresInDays": -1},
	} {
		if r := owner.do("POST", "/api/auth/agents", body); r.status != http.StatusBadRequest {
			t.Fatalf("%v: %d %s", body, r.status, r.raw)
		}
	}
	r := owner.do("POST", "/api/auth/agents", map[string]any{"name": "padrão"})
	if r.status != http.StatusCreated || r.body["agent"].(map[string]any)["scope"] != ScopeEditor || r.body["agent"].(map[string]any)["expiresAt"] != nil {
		t.Fatalf("defaults: %d %s", r.status, r.raw)
	}
}

func TestScopeRefusalFollowsTheContract(t *testing.T) {
	if len(readOnlyTools) < 20 || !readOnlyTools["get_document_outline"] || readOnlyTools["create_nodes"] {
		t.Fatalf("read-only tools from the contract: %v", readOnlyTools)
	}
	for tool := range commenterTools {
		if readOnlyTools[tool] {
			t.Fatalf("%s is read-only; it does not belong to the commenter list", tool)
		}
		if _, ok := NewMCP(nil, "", nil).tools[tool]; !ok {
			t.Fatalf("%s is not a tool", tool)
		}
	}
	for tool := range conditionalViewerTools {
		if _, ok := NewMCP(nil, "", nil).tools[tool]; !ok {
			t.Fatalf("%s is not a registered tool", tool)
		}
	}
	if scopeRefusal("", "delete_nodes") != "" || scopeRefusal(ScopeEditor, "delete_nodes") != "" {
		t.Fatal("editor runs everything")
	}
	if scopeRefusalWithArgs(ScopeViewer, "render_screenshot", jsonv.NewObject()) != "" {
		t.Fatal("viewer must run render_screenshot without path")
	}
	if scopeRefusalWithArgs(ScopeViewer, "render_screenshot", jsonv.NewObject("path", "shot.png")) == "" {
		t.Fatal("viewer must be refused render_screenshot with path")
	}
}

func TestAgentScopeFollowsTheActiveToken(t *testing.T) {
	s, _ := openTemp(t)
	now := time.Unix(1_800_000_000, 0)
	l := &login{now: func() time.Time { return now }, logf: func(string) {}}
	l.store.Store(s)
	a, _, err := l.createAgent("leitor", ScopeViewer, 1)
	if err != nil {
		t.Fatal(err)
	}
	v := loginVault{l}
	if got := v.AgentScope("agent:leitor"); got != ScopeViewer {
		t.Fatalf("scope = %q", got)
	}
	for _, actor := range []string{"agent:outro", "leitor", "user", "agent:"} {
		if got := v.AgentScope(actor); got != "" {
			t.Fatalf("%s: scope = %q", actor, got)
		}
	}
	now = now.Add(25 * time.Hour)
	if got := v.AgentScope("agent:leitor"); got != "" {
		t.Fatalf("expired token still scopes: %q", got)
	}
	now = now.Add(-25 * time.Hour)
	if _, err := l.revokeAgent(a.ID); err != nil {
		t.Fatal(err)
	}
	if got := v.AgentScope("agent:leitor"); got != "" {
		t.Fatalf("revoked token still scopes: %q", got)
	}
}

func TestStdioProxyForwardsWithTheAgentToken(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	token, _ := createAgent(t, owner, "stdio", ScopeViewer, 0)
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"outro-nome","version":"1"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_document_outline","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_nodes","arguments":{"nodes":[{"type":"rect","width":1,"height":1}]}}}`,
		`not json`,
	}, "\n") + "\n"
	var out strings.Builder
	if err := (StdioProxy{URL: e.srv.URL + "/mcp", Token: token}).Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("want 4 answers (the notification has none), got %d:\n%s", len(lines), out.String())
	}
	if !strings.Contains(lines[0], `"id":1`) || !strings.Contains(lines[0], "serverInfo") {
		t.Fatalf("initialize: %s", lines[0])
	}
	if !strings.Contains(lines[1], `"id":2`) || strings.Contains(lines[1], `"isError":true`) {
		t.Fatalf("read: %s", lines[1])
	}
	if !strings.Contains(lines[2], `"id":3`) || !strings.Contains(lines[2], "token is viewer") {
		t.Fatalf("a viewer token stays a viewer through stdio: %s", lines[2])
	}
	if !strings.Contains(lines[3], "Parse error") {
		t.Fatalf("bad line: %s", lines[3])
	}
}

func TestStdioProxyReportsAWrongTokenAndAMissingServer(t *testing.T) {
	e := startLogin(t, "")
	setupOwner(t, e)
	call := `{"jsonrpc":"2.0","id":7,"method":"tools/list"}` + "\n"
	var out strings.Builder
	_ = (StdioProxy{URL: e.srv.URL + "/mcp", Token: AgentTokenPrefix + "nope"}).Serve(context.Background(), strings.NewReader(call), &out)
	if !strings.Contains(out.String(), "Unauthorized") || !strings.Contains(out.String(), `"id":7`) {
		t.Fatalf("wrong token: %s", out.String())
	}
	out.Reset()
	_ = (StdioProxy{URL: "http://127.0.0.1:1/mcp", Token: "x"}).Serve(context.Background(), strings.NewReader(call), &out)
	if !strings.Contains(out.String(), `"id":7`) || !strings.Contains(out.String(), "not answering") {
		t.Fatalf("no server: %s", out.String())
	}
}

func TestSSEDataIsUnwrapped(t *testing.T) {
	got := string(sseData([]byte("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":1}\r\n\r\n")))
	if got != `{"jsonrpc":"2.0","id":1}` {
		t.Fatalf("got %q", got)
	}
}
