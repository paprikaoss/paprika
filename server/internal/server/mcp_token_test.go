package server

import "testing"

func TestAgentTokenGuardsMCP(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	created := owner.do("POST", agentsCollection, map[string]any{"name": "claude", "scope": ScopeEditor})
	if created.status != 201 {
		t.Fatalf("create agent: %d %s", created.status, created.raw)
	}
	token, _ := created.body["token"].(string)
	if token == "" {
		t.Fatalf("missing token in %s", created.raw)
	}
	c := mcpHTTP{t, e.srv.URL}
	list := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{` + modernMeta + `}}`
	for name, auth := range map[string]string{"no header": "", "wrong token": "Bearer nope", "wrong scheme": "Basic " + token, "token without scheme": token} {
		h := modernHeaders("tools/list", "")
		if auth != "" {
			h["Authorization"] = auth
		}
		code, hdr, res := c.post(h, list)
		if code != 401 || hdr.Get("WWW-Authenticate") == "" || errCode(res) != -32001 {
			t.Errorf("%s: %d %q", name, code, hdr.Get("WWW-Authenticate"))
		}
	}
	for _, auth := range []string{"Bearer " + token, "bearer " + token} {
		h := modernHeaders("tools/list", "")
		h["Authorization"] = auth
		if code, _, res := c.post(h, list); code != 200 || res.Obj("result") == nil {
			t.Errorf("%q: %d", auth, code)
		}
	}
}

func TestNoLoginInProcessKeepsEndpointOpenForUnitTests(t *testing.T) {
	c, _ := startMCPHTTP(t)
	if code, _, _ := c.post(modernHeaders("tools/list", ""), `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{`+modernMeta+`}}`); code != 200 {
		t.Fatalf("open endpoint: %d", code)
	}
}
