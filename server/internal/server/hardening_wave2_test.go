package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/core"
)

type stubTeamRoutes struct{}

func (stubTeamRoutes) Routes(r gin.IRoutes) {
	r.GET("/api/team", func(c *gin.Context) { c.JSON(200, map[string]any{"ok": true}) })
	r.POST("/api/team/invites", func(c *gin.Context) { c.JSON(200, map[string]any{"created": true}) })
}
func (stubTeamRoutes) OnMessage(func(string)) func() { return func() {} }
func (stubTeamRoutes) Recent() []string              { return nil }
func (stubTeamRoutes) LocalRole() string             { return "admin" }

func TestWave2RevokedAgentTokenIsAuthoritative(t *testing.T) {
	e, _ := startPlainLogin(t, "")
	owner, _ := setupOwner(t, e)
	if r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword}); r.status != 200 || r.body["importedAgent"] != false {
		t.Fatalf("encrypt: %d %s", r.status, r.raw)
	}

	created := owner.do("POST", "/api/auth/agents", map[string]any{"name": "claude", "scope": ScopeEditor})
	if created.status != 201 {
		t.Fatalf("create agent: %d %s", created.status, created.raw)
	}
	agentToken, _ := created.body["token"].(string)
	agentObj, _ := created.body["agent"].(map[string]any)
	agentID, _ := agentObj["id"].(string)
	if r := owner.do("POST", "/api/auth/agents/"+agentID+"/revoke", nil); r.status != 200 {
		t.Fatalf("revoke: %d %s", r.status, r.raw)
	}

	// Revoked agent token must no longer grant access to /api/document or /mcp.
	req, _ := http.NewRequest("GET", e.srv.URL+"/api/document", nil)
	req.Header.Set("Authorization", "Bearer "+agentToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked agent token accessed /api/document: status=%d", res.StatusCode)
	}

	mcpReq, _ := http.NewRequest("POST", e.srv.URL+"/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	mcpReq.Header.Set("Authorization", "Bearer "+agentToken)
	mcpReq.Header.Set("Content-Type", "application/json")
	mcpRes, err := http.DefaultClient.Do(mcpReq)
	if err != nil {
		t.Fatal(err)
	}
	mcpRes.Body.Close()
	if mcpRes.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked agent token accessed /mcp: status=%d", mcpRes.StatusCode)
	}
}

func TestWave2TeamRoutesRequirePersonAndAgentCannotHitAPI(t *testing.T) {
	dir := t.TempDir()
	dbPath := dir + "/paprika.db"
	open := func(key []byte) (*Store, TeamRoutes, error) {
		s, err := OpenStore(dbPath, OpenOptions{Key: key, Poll: -1})
		if err != nil {
			return nil, nil, err
		}
		t.Cleanup(func() { _ = s.Close() })
		return s, stubTeamRoutes{}, nil
	}
	e := &loginEnv{open: open, keys: dbPath + ".keys", clock: &clock{t: time.Unix(1_800_000_000, 0)}}
	e.start(t, "")
	owner, _ := setupOwner(t, e)
	created := owner.do("POST", "/api/auth/agents", map[string]any{"name": "claude", "scope": ScopeEditor})
	if created.status != 201 {
		t.Fatalf("create agent: %d %s", created.status, created.raw)
	}
	agentToken, _ := created.body["token"].(string)

	// Owner session can mutate /api/team/invites.
	if r := owner.do("POST", "/api/team/invites", map[string]any{}); r.status != 200 {
		t.Fatalf("owner POST /api/team/invites: %d %s", r.status, r.raw)
	}
	// Agent bearer token cannot mutate /api/team/invites or /api/ops (HTTP API requires owner session).
	for _, path := range []string{"/api/team/invites", "/api/ops"} {
		req, _ := http.NewRequest("POST", e.srv.URL+path, strings.NewReader(`{}`))
		req.Header.Set("Authorization", "Bearer "+agentToken)
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("agent bearer POST %s: got %d, want 401", path, res.StatusCode)
		}
	}
}

func TestWave2SecurityHeadersAndRenderCSP(t *testing.T) {
	s, _ := openTemp(t)
	rs, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = rs.Close() })

	res, err := http.Get(rs.URL + "/api/render")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff: %v", res.Header)
	}
	if res.Header.Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing X-Frame-Options: %v", res.Header)
	}
	if res.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("missing Referrer-Policy: %v", res.Header)
	}
	if csp := res.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") {
		t.Fatalf("unexpected /api/render CSP: %q", csp)
	}
}

func TestWave2RateLimiterLRUDoesNotLockOutOtherHosts(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	l := &login{
		tries: map[string]*attempts{},
		now:   func() time.Time { return now },
	}
	for i := range limiterCap + 50 {
		now = now.Add(time.Millisecond)
		host := "10.0." + string(rune('a'+(i/26)%26)) + "." + string(rune('a'+i%26))
		for range freeAttempts + 1 {
			l.failed(host)
		}
	}
	if wait := l.retryAfter("192.0.2.99"); wait != 0 {
		t.Fatalf("unrelated host was locked out by global bucket: wait=%v", wait)
	}
	if len(l.tries) > limiterCap {
		t.Fatalf("tries map exceeded cap: %d > %d", len(l.tries), limiterCap)
	}
}

func TestWave2DesktopLinkIsSingleUseAndSetsWindowCookie(t *testing.T) {
	dir := t.TempDir()
	o := &opener{t: t, path: dir + "/paprika.db"}
	k := &fakeKeychain{}
	env := &loginEnv{
		open:    o.open,
		keys:    dir + "/paprika.db.keys",
		clock:   &clock{t: time.Unix(1_800_000_000, 0)},
		desktop: &DesktopOptions{Window: windowSecret, Kind: "secret-service", Keychain: k},
	}
	env.start(t, "")

	first := env.browser(t)
	r1 := first.do("GET", "/?desktop="+windowSecret, nil)
	if r1.status != http.StatusSeeOther || first.cookies[WindowCookie] == "" {
		t.Fatalf("first desktopLink: status=%d cookies=%v", r1.status, first.cookies)
	}
	second := env.browser(t)
	r2 := second.do("GET", "/?desktop="+windowSecret, nil)
	if r2.status != http.StatusSeeOther || second.cookies[WindowCookie] != "" {
		t.Fatalf("second desktopLink must not mint cookies: status=%d cookies=%v", r2.status, second.cookies)
	}
}

func TestWave2LibraryPackageRejectsCSSEscapesImageSetAndNonRaster(t *testing.T) {
	src, _ := openTemp(t)
	lib := packagedLibrary(t, src)
	addToken := func(tok string) func(string) string {
		return func(s string) string {
			return strings.Replace(s, `"tokens":{}`, `"tokens":{"evil":"`+tok+`"}`, 1)
		}
	}
	cases := map[string]func(string) string{
		"image-set":  addToken(`image-set(url(https://evil.example/a.png) 1x)`),
		"css escape": addToken(`\\75rl(https://evil.example/a.png)`),
		"style tag":  addToken(`</style><script>alert(1)</script>`),
		"html data": func(s string) string {
			img := `"nodes":{"img":{"type":"image","id":"img","name":"i","parentId":"btn","x":0,"y":0,"width":10,"height":10,"src":"data:text/html;base64,PGh0bWw+"},`
			s = strings.Replace(s, `"nodes":{`, img, 1)
			return strings.Replace(s, `"children":[]`, `"children":["img"]`, 1)
		},
	}
	for name, edit := range cases {
		dst, _ := openTemp(t)
		if _, err := ImportLibraryPackage(dst.db, repack(t, src, lib, edit), ImportOptions{}); err == nil {
			t.Errorf("%s: expected package to be refused", name)
		}
	}
}

func TestWave2WebFontsRejectsRedirectAndAngleBrackets(t *testing.T) {
	evil := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("should never be reached"))
	}))
	defer evil.Close()

	cssSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, evil.URL, http.StatusFound)
			return
		}
		_, _ = w.Write([]byte(`@font-face { font-family: 'Bad'; src: url(` + evil.URL + `/a.woff2) format('woff2'); </style><script>alert(1)</script> }`))
	}))
	defer cssSrv.Close()

	wf := &WebFonts{
		CSSURL:    cssSrv.URL + "/redirect",
		FileHosts: []string{strings.TrimPrefix(cssSrv.URL, "http://")},
	}
	if _, _, err := wf.fetch(context.Background(), cssSrv.URL+"/redirect", webFontsMaxCSS, "css"); err == nil {
		t.Fatal("expected redirect to disallowed host to fail")
	}

	wf2 := &WebFonts{
		CSSURL:    cssSrv.URL + "/css2",
		FileHosts: []string{strings.TrimPrefix(cssSrv.URL, "http://")},
	}
	doc := core.CreateDocument("T", "")
	_, _ = core.ApplyOps(doc, []any{map[string]any{"op": "create", "node": map[string]any{"type": "text", "id": "t1", "name": "t", "text": "a", "fontFamily": "Bad"}}})
	css, _ := wf2.Faces(context.Background(), doc, "", "")
	if strings.Contains(css, "<script>") || strings.Contains(css, "</style>") {
		t.Fatalf("webfonts CSS leaked raw angle brackets: %q", css)
	}
}

func TestWave2StoreConcurrentDeleteAndCloseRace(t *testing.T) {
	s, _ := openTemp(t)
	s.OnError(func(error) {})
	w2, err := s.CreateWorkspace("Second", "user")
	if err != nil {
		t.Fatal(err)
	}
	firstID := s.DocID()
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, id := range []string{firstID, w2.ID} {
		wg.Add(1)
		go func(target string) {
			defer wg.Done()
			_, err := s.DeleteWorkspace(target, "user")
			errs <- err
		}(id)
	}
	wg.Wait()
	close(errs)
	okCount := 0
	for err := range errs {
		if err == nil {
			okCount++
		}
	}
	if okCount != 1 {
		t.Fatalf("expected exactly 1 delete to succeed and 1 to fail as last workspace, got %d successes", okCount)
	}
	ws, err := s.ListWorkspaces()
	if err != nil || len(ws) != 1 {
		t.Fatalf("expected 1 remaining workspace, got %d err=%v", len(ws), err)
	}
}
