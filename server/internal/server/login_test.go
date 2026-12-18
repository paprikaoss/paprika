package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/keystore"
)

var testKDF = keystore.KDF{Alg: "argon2id", Time: 1, MemoryKiB: 64, Threads: 1}

const ownerPassword = "a long owner password"

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type loginEnv struct {
	srv             *RunningServer
	store           *Store
	open            func(key []byte) (*Store, TeamRoutes, error)
	keys            string
	vault           []byte
	crypt           func(ctx context.Context, key []byte) (*Store, TeamRoutes, string, error)
	clock           *clock
	desktop         *DesktopOptions
	onProfileChange func(string)
	logs            []string
	mu              sync.Mutex
}

func startLogin(t *testing.T, token string) *loginEnv {
	t.Helper()
	s, _ := openTemp(t)
	env := &loginEnv{store: s, keys: filepath.Join(t.TempDir(), "paprika.db.keys"), clock: &clock{t: time.Unix(1_800_000_000, 0)}}
	return env.start(t, token)
}

func (e *loginEnv) start(t *testing.T, _ string) *loginEnv {
	t.Helper()
	srv, err := StartHTTP(e.store, HTTPOptions{Host: "127.0.0.1", Port: 0,
		Login: &LoginOptions{KeysPath: e.keys, KDF: testKDF, Now: e.clock.now, OnProfileChange: e.onProfileChange, Open: e.open, VaultKey: e.vault, Encrypt: e.crypt, Desktop: e.desktop},
		Log: func(s string) {
			e.mu.Lock()
			e.logs = append(e.logs, s)
			e.mu.Unlock()
		}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	e.srv = srv
	return e
}

func (e *loginEnv) restart(t *testing.T, token string) {
	t.Helper()
	e.srv.Close()
	e.start(t, token)
}

type browser struct {
	t       *testing.T
	env     *loginEnv
	cookies map[string]string
	header  map[string]string
}

func (e *loginEnv) browser(t *testing.T) *browser {
	return &browser{t: t, env: e, cookies: map[string]string{}, header: map[string]string{}}
}

type reply struct {
	status int
	header http.Header
	body   map[string]any
	raw    string
}

func (b *browser) do(method, path string, body any) reply {
	b.t.Helper()
	var rd io.Reader
	if body != nil {
		data, _ := json.Marshal(body)
		rd = strings.NewReader(string(data))
	}
	req, err := http.NewRequest(method, b.env.srv.URL+path, rd)
	if err != nil {
		b.t.Fatal(err)
	}
	for k, v := range b.header {
		req.Header.Set(k, v)
	}
	for k, v := range b.cookies {
		req.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	res, err := noRedirect().Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	wantSecure := req.TLS != nil || proxiedRequest(req) || strings.EqualFold(strings.TrimSpace(req.Header.Get("X-Forwarded-Proto")), "https")
	for _, c := range res.Cookies() {
		if !c.HttpOnly || c.Secure != wantSecure || c.SameSite != http.SameSiteStrictMode {
			b.t.Errorf("cookie %s: httpOnly=%v secure=%v (want %v) sameSite=%v", c.Name, c.HttpOnly, c.Secure, wantSecure, c.SameSite)
		}
		if c.MaxAge < 0 {
			delete(b.cookies, c.Name)
		} else {
			b.cookies[c.Name] = c.Value
		}
	}
	out := reply{status: res.StatusCode, header: res.Header, raw: string(data)}
	_ = json.Unmarshal(data, &out.body)
	return out
}

func (b *browser) open() reply { return b.do("GET", "/", nil) }

func codesOf(t *testing.T, r reply) []string {
	t.Helper()
	raw, ok := r.body["codes"].([]any)
	if !ok || len(raw) != keystore.RecoveryCodes {
		t.Fatalf("expected %d codes, got %d %s", keystore.RecoveryCodes, r.status, r.raw)
	}
	out := make([]string, len(raw))
	for i, v := range raw {
		out[i] = v.(string)
	}
	return out
}

func setupOwner(t *testing.T, e *loginEnv) (*browser, []string) {
	t.Helper()
	b := e.browser(t)
	b.open()
	if b.cookies[SetupCookie] == "" {
		t.Fatal("first loopback visit did not claim the setup")
	}
	r := b.do("POST", "/api/auth/setup", map[string]string{"name": "Leonardo", "password": ownerPassword})
	codes := codesOf(t, r)
	if keystore.Exists(e.keys) {
		t.Fatal("the keystore must not be written before a code is confirmed")
	}
	r = b.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[3]})
	if r.status != 200 || b.cookies[SessionCookie] == "" || b.cookies[SetupCookie] != "" {
		t.Fatalf("confirm: %d %s %v", r.status, r.raw, b.cookies)
	}
	return b, codes
}

func TestLoginSetupFlowWritesKeystoreAndProfile(t *testing.T) {
	e := startLogin(t, "")
	anon := e.browser(t)
	for _, p := range []string{"/api/document", "/api/workspaces", "/api/team", "/api/backup/status"} {
		if r := anon.do("GET", p, nil); r.status != http.StatusLocked || r.body["state"] != StateSetup {
			t.Fatalf("%s before setup: %d %s", p, r.status, r.raw)
		}
	}
	if r := anon.do("POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}); r.status != http.StatusLocked || !strings.Contains(r.raw, "first setup") {
		t.Fatalf("/mcp before setup: %d %s", r.status, r.raw)
	}
	b, _ := setupOwner(t, e)
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("owner after setup: %d %s", r.status, r.raw)
	}
	r := b.do("GET", "/api/auth/state", nil)
	if r.body["state"] != StateUnlocked || r.body["authenticated"] != true || r.body["recoveryCodesLeft"] != float64(6) {
		t.Fatalf("state: %s", r.raw)
	}
	if p, _ := r.body["profile"].(map[string]any); p["name"] != "Leonardo" {
		t.Fatalf("profile: %s", r.raw)
	}
	if r := anon.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("anonymous after unlock: %d", r.status)
	}
	if r := anon.do("GET", "/api/auth/state", nil); r.body["profile"] != nil || r.body["recoveryCodesLeft"] != nil {
		t.Fatalf("state leaks the profile to strangers: %s", r.raw)
	}
	st, err := os.Stat(e.keys)
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("keystore: %v %v", err, st)
	}
	raw, _ := os.ReadFile(e.keys)
	if strings.Contains(string(raw), ownerPassword) {
		t.Fatal("password in the keystore file")
	}
}

func TestSetupIsBoundToTheFirstBrowser(t *testing.T) {
	e := startLogin(t, "")
	first := e.browser(t)
	first.open()
	second := e.browser(t)
	second.open()
	if second.cookies[SetupCookie] != "" {
		t.Fatal("a second browser got a setup claim")
	}
	r := second.do("POST", "/api/auth/setup", map[string]string{"name": "Mallory", "password": ownerPassword})
	if r.status != http.StatusConflict {
		t.Fatalf("second browser setup: %d %s", r.status, r.raw)
	}
	s := second.do("GET", "/api/auth/state", nil)
	setup, _ := s.body["setup"].(map[string]any)
	if setup["claimed"] != true || setup["mine"] != false || setup["from"] != "127.0.0.1" {
		t.Fatalf("second browser state: %s", s.raw)
	}
	if r := first.do("POST", "/api/auth/setup", map[string]string{"name": "Leo", "password": "short"}); r.status != 400 {
		t.Fatalf("short password: %d", r.status)
	}
	if r := first.do("POST", "/api/auth/setup", map[string]string{"name": "", "password": ownerPassword}); r.status != 400 {
		t.Fatalf("empty name: %d", r.status)
	}
	codes := codesOf(t, first.do("POST", "/api/auth/setup", map[string]string{"name": "Leo", "password": ownerPassword}))
	if r := second.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[0]}); r.status != http.StatusConflict {
		t.Fatalf("second browser confirm: %d", r.status)
	}
	if r := first.do("POST", "/api/auth/setup/confirm", map[string]string{"code": "AAAAA-AAAAA-AAAAA-AAAAA"}); r.status != 400 {
		t.Fatalf("wrong confirmation code: %d", r.status)
	}
	if r := first.do("POST", "/api/auth/setup/confirm", map[string]string{"code": strings.ToLower(codes[5])}); r.status != 200 {
		t.Fatalf("lowercase code: %d %s", r.status, r.raw)
	}
	if r := first.do("POST", "/api/auth/setup", map[string]string{"name": "Again", "password": ownerPassword}); r.status != http.StatusConflict {
		t.Fatalf("setup after setup: %d", r.status)
	}
}

func TestSetupWindowExpiresUntilRestart(t *testing.T) {
	e := startLogin(t, "")
	b := e.browser(t)
	b.open()
	e.clock.add(setupWindow + time.Second)
	if r := b.do("POST", "/api/auth/setup", map[string]string{"name": "Leo", "password": ownerPassword}); r.status != http.StatusGone {
		t.Fatalf("expired setup: %d %s", r.status, r.raw)
	}
	late := e.browser(t)
	late.open()
	if late.cookies[SetupCookie] != "" {
		t.Fatal("a new claim opened before restart")
	}
	e.restart(t, "")
	fresh := e.browser(t)
	fresh.open()
	if fresh.cookies[SetupCookie] == "" {
		t.Fatal("restart did not open a new setup window")
	}
}

func TestSetupNeedsLoopbackClaim(t *testing.T) {
	e := startLogin(t, "")
	unclaimed := e.browser(t)
	if r := unclaimed.do("POST", "/api/auth/setup", map[string]string{"name": "Leo", "password": ownerPassword}); r.status != http.StatusForbidden {
		t.Fatalf("setup without claim: %d", r.status)
	}
	unclaimed.open()
	codes := codesOf(t, unclaimed.do("POST", "/api/auth/setup", map[string]string{"name": "Leo", "password": ownerPassword}))
	if r := unclaimed.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[1]}); r.status != 200 {
		t.Fatalf("confirm: %d %s", r.status, r.raw)
	}
	if r := unclaimed.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("session after setup: %d", r.status)
	}
}

func TestRestartStartsLockedAndPasswordUnlocks(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	created := owner.do("POST", agentsCollection, map[string]any{"name": "claude", "scope": ScopeEditor})
	if created.status != 201 {
		t.Fatalf("create agent: %d %s", created.status, created.raw)
	}
	agentToken, _ := created.body["token"].(string)
	e.restart(t, "")
	agent := e.browser(t)
	agent.header["Authorization"] = "Bearer " + agentToken
	if r := agent.do("GET", "/api/document", nil); r.status != http.StatusLocked || r.body["state"] != StateLocked {
		t.Fatalf("agent while locked: %d %s", r.status, r.raw)
	}
	if r := agent.do("POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}); r.status != http.StatusLocked || !strings.Contains(r.raw, "locked") {
		t.Fatalf("/mcp while locked: %d %s", r.status, r.raw)
	}
	if r := agent.do("GET", "/api/health", nil); r.status != 200 || strings.Contains(r.raw, "file") {
		t.Fatalf("health while locked: %d %s", r.status, r.raw)
	}
	b := e.browser(t)
	b.open()
	if b.cookies[SetupCookie] != "" {
		t.Fatal("a set-up instance must not hand out setup claims")
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": "not the password!"}); r.status != 401 {
		t.Fatalf("wrong password: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 || b.cookies[SessionCookie] == "" {
		t.Fatalf("unlock: %d %s", r.status, r.raw)
	}
	agent.header["Content-Type"] = "application/json"
	agent.header["Accept"] = "application/json, text/event-stream"
	if r := agent.do("POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}); r.status != 200 {
		t.Fatalf("/mcp after unlock: %d %s", r.status, r.raw)
	}
	other := e.browser(t)
	if r := other.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("second browser without login: %d", r.status)
	}
	if r := other.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("login on an unlocked instance: %d", r.status)
	}
	if r := other.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("second browser after login: %d", r.status)
	}
}

func TestRecoveryCodeUnlockSpendsItAndSetsANewPassword(t *testing.T) {
	e := startLogin(t, "")
	_, codes := setupOwner(t, e)
	e.restart(t, "")
	b := e.browser(t)
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"code": codes[0]}); r.status != 400 {
		t.Fatalf("code without a new password: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"code": codes[0], "newPassword": "the new long password"}); r.status != 200 || r.body["recoveryCodesLeft"] != float64(5) {
		t.Fatalf("code unlock: %d %s", r.status, r.raw)
	}
	e.restart(t, "")
	c := e.browser(t)
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"code": codes[0], "newPassword": "yet another password"}); r.status != 401 {
		t.Fatalf("a spent code worked again: %d", r.status)
	}
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 401 {
		t.Fatalf("the old password still works: %d", r.status)
	}
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"password": "the new long password"}); r.status != 200 {
		t.Fatalf("new password: %d", r.status)
	}
}

func TestUnlockAttemptsAreRateLimited(t *testing.T) {
	e := startLogin(t, "")
	setupOwner(t, e)
	e.restart(t, "")
	b := e.browser(t)
	for i := range freeAttempts {
		if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": "wrong wrong wrong"}); r.status != 401 {
			t.Fatalf("attempt %d: %d", i, r.status)
		}
	}
	r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	if r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") == "" {
		t.Fatalf("after %d failures: %d", freeAttempts, r.status)
	}
	e.clock.add(2 * time.Second)
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": "wrong wrong wrong"}); r.status != 401 {
		t.Fatalf("after the wait: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") != "2" {
		t.Fatalf("backoff did not grow: %d %s", r.status, r.header.Get("Retry-After"))
	}
	e.clock.add(maxLockout)
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("after the lockout: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": "wrong wrong wrong"}); r.status != 401 {
		t.Fatalf("success must reset the counter: %d", r.status)
	}
}

func TestSessionsExpireAndLogoutLockWork(t *testing.T) {
	e := startLogin(t, "")
	b, _ := setupOwner(t, e)
	e.clock.add(sessionIdle - time.Minute)
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("active session: %d", r.status)
	}
	e.clock.add(sessionIdle + time.Minute)
	if r := b.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("idle session: %d", r.status)
	}
	b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	for range 8 {
		e.clock.add(sessionIdle - time.Hour)
		b.do("GET", "/api/document", nil)
	}
	if r := b.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("session past its absolute limit: %d", r.status)
	}
	b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	if r := b.do("POST", "/api/auth/logout", nil); r.status != 200 || b.cookies[SessionCookie] != "" {
		t.Fatalf("logout: %d", r.status)
	}
	if r := b.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("after logout: %d", r.status)
	}
	b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	other := e.browser(t)
	other.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	if r := other.do("POST", "/api/auth/lock", nil); r.status != 200 {
		t.Fatalf("lock: %d", r.status)
	}
	if r := b.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("after lock: %d", r.status)
	}
	anon := e.browser(t)
	if r := anon.do("POST", "/api/auth/lock", nil); r.status != 401 {
		t.Fatalf("anonymous lock: %d", r.status)
	}
}

func TestChangePasswordAndRegenerateCodes(t *testing.T) {
	e := startLogin(t, "")
	b, codes := setupOwner(t, e)
	other := e.browser(t)
	other.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	if r := b.do("POST", "/api/auth/password", map[string]string{"current": "wrong wrong wrong", "new": "brand new password"}); r.status != 401 {
		t.Fatalf("wrong current: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/password", map[string]string{"current": ownerPassword, "new": "short"}); r.status != 400 {
		t.Fatalf("short new: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/password", map[string]string{"current": ownerPassword, "new": "brand new password"}); r.status != 200 {
		t.Fatalf("change: %d %s", r.status, r.raw)
	}
	if r := other.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("other sessions must end on a password change: %d", r.status)
	}
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("the changing session must survive: %d", r.status)
	}
	fresh := codesOf(t, b.do("POST", "/api/auth/recovery-codes", map[string]string{"password": "brand new password"}))
	e.restart(t, "")
	c := e.browser(t)
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"code": codes[2], "newPassword": "another long password"}); r.status != 401 {
		t.Fatalf("old code after regeneration: %d", r.status)
	}
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"code": fresh[2], "newPassword": "another long password"}); r.status != 200 {
		t.Fatalf("fresh code: %d %s", r.status, r.raw)
	}
	anon := e.browser(t)
	if r := anon.do("POST", "/api/auth/recovery-codes", map[string]string{"password": "another long password"}); r.status != 401 {
		t.Fatalf("anonymous regenerate: %d", r.status)
	}
}

func TestAuthRoutesRejectBadInput(t *testing.T) {
	e := startLogin(t, "")
	b := e.browser(t)
	b.open()
	if r := b.do("GET", "/api/auth/setup", nil); r.status != 405 {
		t.Fatalf("GET setup: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != http.StatusConflict {
		t.Fatalf("unlock before setup: %d", r.status)
	}
	big := map[string]string{"name": "x", "password": strings.Repeat("p", authBodyLimit+1)}
	if r := b.do("POST", "/api/auth/setup", big); r.status != http.StatusRequestEntityTooLarge {
		t.Fatalf("huge body: %d", r.status)
	}
	if r := b.do("POST", "/api/auth/state", nil); r.status != 405 {
		t.Fatalf("POST state: %d", r.status)
	}
	for _, l := range e.logs {
		if strings.Contains(l, ownerPassword) {
			t.Fatal("password in the log")
		}
	}
}

func TestLoginOffReportsItselfInProcess(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	res, body := request(t, "GET", srv.URL+"/api/auth/state", nil)
	if res.StatusCode != 200 || !strings.Contains(body, `"login":false`) {
		t.Fatalf("state with login off: %d %s", res.StatusCode, body)
	}
}

func TestForgedCookiesDoNotBypassLogin(t *testing.T) {
	s, _ := openTemp(t)
	shot := &Chrome{}
	keys := filepath.Join(t.TempDir(), "paprika.db.keys")
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, WebRoot: t.TempDir(), Shot: shot,
		Login: &LoginOptions{KeysPath: keys, KDF: testKDF}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	e := &loginEnv{srv: srv, store: s, keys: keys, clock: &clock{t: time.Now()}}
	forged := e.browser(t)
	forged.cookies["paprika_access"] = "forged"
	forged.cookies[SessionCookie] = "forged"
	if r := forged.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("forged cookie while in setup: %d", r.status)
	}
	setupOwner(t, e)
	if r := forged.do("GET", "/api/document", nil); r.status != 401 {
		t.Fatalf("forged cookie must not bypass login: %d", r.status)
	}
}

func TestOnUnlockGetsAVaultThatPersists(t *testing.T) {
	s, _ := openTemp(t)
	keys := filepath.Join(t.TempDir(), "paprika.db.keys")
	got := make(chan Vault, 4)
	opts := &LoginOptions{KeysPath: keys, KDF: testKDF, OnUnlock: func(v Vault) { got <- v }}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Login: opts})
	if err != nil {
		t.Fatal(err)
	}
	e := &loginEnv{srv: srv, store: s, keys: keys, clock: &clock{t: time.Now()}}
	setupOwner(t, e)
	var v Vault
	select {
	case v = <-got:
	case <-time.After(5 * time.Second):
		t.Fatal("OnUnlock was not called after the first setup")
	}
	if len(v.Key("dek")) != 32 {
		t.Fatal("the vault does not expose the setup keys")
	}
	if err := v.SetKeys(map[string][]byte{"iroh": []byte("member key bytes")}); err != nil {
		t.Fatal(err)
	}
	srv.Close()
	srv, err = StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Login: opts})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	e.srv = srv
	b := e.browser(t)
	b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	select {
	case v = <-got:
	case <-time.After(5 * time.Second):
		t.Fatal("OnUnlock was not called after an unlock")
	}
	if string(v.Key("iroh")) != "member key bytes" {
		t.Fatal("a key set through the vault did not survive a restart")
	}
	if err := v.SetKeys(nil, "iroh"); err != nil || v.Key("iroh") != nil {
		t.Fatal("drop failed")
	}
	b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword})
	select {
	case <-got:
		t.Fatal("logging in on an unlocked instance must not call OnUnlock again")
	case <-time.After(200 * time.Millisecond):
	}
	b.do("POST", "/api/auth/lock", nil)
	if v.Key("dek") != nil {
		t.Fatal("a locked vault still hands out keys")
	}
	if err := v.SetKeys(map[string][]byte{"x": {1}}); !errors.Is(err, ErrLocked) {
		t.Fatalf("SetKeys while locked: %v", err)
	}
}
