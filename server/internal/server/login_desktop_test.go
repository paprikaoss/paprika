package server

import (
	"bytes"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/totp"
)

const windowSecret = "the-window-secret"

type fakeKeychain struct {
	mu      sync.Mutex
	stored  []byte
	fail    error
	forgets int
}

func (k *fakeKeychain) Remember(key []byte) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.fail != nil {
		return k.fail
	}
	k.stored = bytes.Clone(key)
	return nil
}

func (k *fakeKeychain) Forget() error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.forgets++
	k.stored = nil
	return nil
}

func (k *fakeKeychain) key() []byte {
	k.mu.Lock()
	defer k.mu.Unlock()
	return bytes.Clone(k.stored)
}

func startDesktop(t *testing.T, kind string) (*loginEnv, *opener, *fakeKeychain) {
	t.Helper()
	dir := t.TempDir()
	o := &opener{t: t, path: filepath.Join(dir, "paprika.db")}
	k := &fakeKeychain{}
	env := &loginEnv{open: o.open, keys: filepath.Join(dir, "paprika.db.keys"), clock: &clock{t: time.Unix(1_800_000_000, 0)},
		desktop: &DesktopOptions{Window: windowSecret, Kind: kind, Keychain: k}}
	return env.start(t, ""), o, k
}

func (e *loginEnv) window(t *testing.T) *browser {
	t.Helper()
	w := e.browser(t)
	r := w.do("GET", "/?desktop="+windowSecret+"&node=n1", nil)
	if r.status != http.StatusSeeOther || w.cookies[WindowCookie] == "" {
		t.Fatalf("desktop link: %d %v", r.status, w.cookies)
	}
	if loc := r.header.Get("Location"); strings.Contains(loc, windowSecret) || !strings.Contains(loc, "node=n1") {
		t.Fatalf("desktop link kept the secret or lost the other params: %s", loc)
	}
	return w
}

func setupIn(t *testing.T, b *browser) {
	t.Helper()
	b.open()
	if b.cookies[SetupCookie] == "" {
		t.Fatal("the window did not claim the setup")
	}
	codes := codesOf(t, b.do("POST", "/api/auth/setup", map[string]string{"name": "Leonardo", "password": ownerPassword}))
	if r := b.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[0]}); r.status != 200 {
		t.Fatalf("confirm: %d %s", r.status, r.raw)
	}
}

func desktopOf(t *testing.T, r reply) map[string]any {
	t.Helper()
	d, ok := r.body["desktop"].(map[string]any)
	if !ok {
		t.Fatalf("no desktop block: %s", r.raw)
	}
	return d
}

func (e *loginEnv) restartDesktop(t *testing.T, o *opener, key []byte) {
	t.Helper()
	e.desktop.Key = key
	e.restartEncrypted(t, o)
}

func TestDesktopWindowRemembersTheKeyAndOpensWithoutThePassword(t *testing.T) {
	e, o, k := startDesktop(t, "secret-service")
	outside := e.browser(t)
	outside.open()
	if outside.cookies[SetupCookie] != "" {
		t.Fatal("a browser outside the app window claimed the setup")
	}
	if r := outside.do("GET", "/?desktop=wrong", nil); r.status != http.StatusSeeOther || outside.cookies[WindowCookie] != "" {
		t.Fatalf("a wrong window secret: %d %v", r.status, outside.cookies)
	}
	w := e.window(t)
	setupIn(t, w)
	d := desktopOf(t, w.do("GET", "/api/auth/state", nil))
	if d["keychain"] != "secret-service" || d["remembered"] != false || d["rememberFailed"] != false {
		t.Fatalf("desktop block before remembering: %v", d)
	}
	if r := outside.do("GET", "/api/auth/state", nil); r.body["desktop"] != nil {
		t.Fatalf("the desktop block leaked to another browser: %s", r.raw)
	}
	if r := w.do("POST", "/api/auth/lock", nil); r.status != 200 {
		t.Fatalf("lock: %d", r.status)
	}
	r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword, "remember": true})
	if r.status != 200 || r.body["remembered"] != true {
		t.Fatalf("unlock with remember: %d %s", r.status, r.raw)
	}
	vault := vaultKeyOf(t, e)
	if !bytes.Equal(k.key(), vault) {
		t.Fatal("the keychain did not get the vault key")
	}
	for _, line := range e.logs {
		if strings.Contains(line, string(vault)) {
			t.Fatal("the vault key reached the log")
		}
	}

	e.restartDesktop(t, o, k.key())
	if o.calls() != 3 {
		t.Fatalf("the remembered key must open the database at start (%d calls)", o.calls())
	}
	r = w.do("GET", "/api/auth/state", nil)
	if r.body["state"] != StateUnlocked || r.body["authenticated"] != true || desktopOf(t, r)["remembered"] != true {
		t.Fatalf("window after a remembered start: %s", r.raw)
	}
	if r := w.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document in the window: %d", r.status)
	}
	stranger := e.browser(t)
	if r := stranger.do("GET", "/api/auth/state", nil); r.body["authenticated"] != false {
		t.Fatalf("a browser outside the app got in without the password: %s", r.raw)
	}
	if r := stranger.do("GET", "/api/document", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("document outside the app: %d", r.status)
	}

	if r := w.do("POST", "/api/auth/desktop/forget", nil); r.status != 200 || r.body["remembered"] != false {
		t.Fatalf("forget: %d %s", r.status, r.raw)
	}
	if k.key() != nil {
		t.Fatal("forget left the key in the keychain")
	}
	w.do("POST", "/api/auth/logout", nil)
	if r := w.do("GET", "/api/auth/state", nil); r.body["authenticated"] != false {
		t.Fatalf("the window still opens without the password after forget: %s", r.raw)
	}
}

func TestDesktopRememberFromSettingsAndUncheckingForgets(t *testing.T) {
	e, _, k := startDesktop(t, "macos")
	w := e.window(t)
	setupIn(t, w)
	if r := w.do("POST", "/api/auth/desktop/remember", map[string]string{"password": "not the password"}); r.status != http.StatusUnauthorized {
		t.Fatalf("remember with a wrong password: %d %s", r.status, r.raw)
	}
	if k.key() != nil {
		t.Fatal("a wrong password stored the key")
	}
	if r := w.do("POST", "/api/auth/desktop/remember", map[string]string{"password": ownerPassword}); r.status != 200 || r.body["remembered"] != true {
		t.Fatalf("remember: %d %s", r.status, r.raw)
	}
	if k.key() == nil {
		t.Fatal("remember did not store the key")
	}
	w.do("POST", "/api/auth/lock", nil)
	if r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword, "remember": false}); r.status != 200 || r.body["remembered"] != false {
		t.Fatalf("unlock with the box unchecked: %d %s", r.status, r.raw)
	}
	if k.key() != nil {
		t.Fatal("unchecking the box kept the key")
	}

	outside := e.browser(t)
	if r := outside.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword, "remember": true}); r.status != 200 || r.body["remembered"] != nil {
		t.Fatalf("remember outside the app window: %d %s", r.status, r.raw)
	}
	if r := outside.do("POST", "/api/auth/desktop/remember", map[string]string{"password": ownerPassword}); r.status != http.StatusForbidden {
		t.Fatalf("settings remember outside the app window: %d %s", r.status, r.raw)
	}
	if k.key() != nil {
		t.Fatal("a browser outside the app stored the key")
	}

	k.fail = errors.New("user canceled")
	if r := w.do("POST", "/api/auth/desktop/remember", map[string]string{"password": ownerPassword}); r.status != http.StatusBadGateway {
		t.Fatalf("remember with a refusing keychain: %d %s", r.status, r.raw)
	}
	if d := desktopOf(t, w.do("GET", "/api/auth/state", nil)); d["remembered"] != false {
		t.Fatalf("a refused keychain shows as remembered: %v", d)
	}
}

func TestDesktopWithoutKeychainCannotRemember(t *testing.T) {
	e, _, k := startDesktop(t, "")
	w := e.window(t)
	setupIn(t, w)
	if d := desktopOf(t, w.do("GET", "/api/auth/state", nil)); d["keychain"] != "none" {
		t.Fatalf("keychain kind: %v", d)
	}
	if r := w.do("POST", "/api/auth/desktop/remember", map[string]string{"password": ownerPassword}); r.status != http.StatusConflict {
		t.Fatalf("remember without a keychain: %d %s", r.status, r.raw)
	}
	w.do("POST", "/api/auth/lock", nil)
	if r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword, "remember": true}); r.status != 200 || r.body["remembered"] != nil {
		t.Fatalf("unlock with remember and no keychain: %d %s", r.status, r.raw)
	}
	if k.key() != nil {
		t.Fatal("stored a key without a keychain")
	}
}

func TestDesktopWrongRememberedKeyFallsBackToThePassword(t *testing.T) {
	e, o, k := startDesktop(t, "windows")
	w := e.window(t)
	setupIn(t, w)
	e.restartDesktop(t, o, bytes.Repeat([]byte{7}, 32))
	if o.calls() != 1 {
		t.Fatalf("a wrong remembered key opened the database: %d", o.calls())
	}
	if k.forgets != 1 {
		t.Fatalf("a wrong remembered key must be removed from the keychain (%d)", k.forgets)
	}
	w = e.window(t)
	r := w.do("GET", "/api/auth/state", nil)
	if r.body["state"] != StateLocked || desktopOf(t, r)["rememberFailed"] != true || desktopOf(t, r)["remembered"] != false {
		t.Fatalf("state after a wrong remembered key: %s", r.raw)
	}
	if r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("password after a wrong remembered key: %d %s", r.status, r.raw)
	}
	if d := desktopOf(t, w.do("GET", "/api/auth/state", nil)); d["rememberFailed"] != false {
		t.Fatalf("the warning stays after the password: %v", d)
	}
}

func TestDesktopAndProxiedSessionCookieSecureFlag(t *testing.T) {
	e, _, _ := startDesktop(t, "secret-service")
	w := e.window(t)
	setupIn(t, w)
	w.do("POST", "/api/auth/lock", nil)

	// Direct loopback HTTP (WebKitGTK / WKWebView): Secure must be false while HttpOnly and SameSite=Strict remain.
	local := e.browser(t)
	if r := local.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 || local.cookies[SessionCookie] == "" {
		t.Fatalf("loopback unlock: %d %s", r.status, r.raw)
	}

	// Proxied / HTTPS request: Secure must be true so cookies never travel over cleartext remote links.
	proxied := e.browser(t)
	proxied.header["X-Forwarded-For"] = "203.0.113.9"
	proxied.header["X-Forwarded-Proto"] = "https"
	if r := proxied.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 || proxied.cookies[SessionCookie] == "" {
		t.Fatalf("proxied unlock: %d %s", r.status, r.raw)
	}
}

func TestDesktopLockForgetsKeychainAndRequiresPasswordAndTwoFactor(t *testing.T) {
	e, o, k := startDesktop(t, "secret-service")
	w := e.window(t)
	setupIn(t, w)

	// Enable 2FA (TOTP) and remember the vault key in the OS keychain.
	secret := totpSecret(t, w.do("POST", "/api/auth/2fa/setup", nil))
	if r := w.do("POST", "/api/auth/2fa/enable", map[string]string{"code": totp.Code(secret, totp.Step(e.clock.now()))}); r.status != http.StatusOK {
		t.Fatalf("enable 2fa: %d %s", r.status, r.raw)
	}
	if r := w.do("POST", "/api/auth/desktop/remember", map[string]string{"password": ownerPassword}); r.status != http.StatusOK || r.body["remembered"] != true {
		t.Fatalf("remember: %d %s", r.status, r.raw)
	}
	if k.key() == nil {
		t.Fatal("remember did not store the vault key")
	}

	// Lock / sign out must close the encrypted DB, forget the OS keychain entry, and block auto-unlock.
	lockedStore := o.last
	if r := w.do("POST", "/api/auth/lock", nil); r.status != http.StatusOK || r.body["state"] != StateLocked {
		t.Fatalf("lock: %d %s", r.status, r.raw)
	}
	if err := lockedStore.DB().Ping(); err == nil {
		t.Fatal("encrypted DB handle remained open after desktop lock")
	}
	if k.key() != nil || k.forgets == 0 {
		t.Fatalf("lock must forget the remembered desktop keychain key (forgets=%d)", k.forgets)
	}
	r := w.do("GET", "/api/auth/state", nil)
	if r.body["state"] != StateLocked || r.body["authenticated"] != false || desktopOf(t, r)["remembered"] != false {
		t.Fatalf("desktop state after lock: %s", r.raw)
	}
	if r := w.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("document after desktop lock: %d %s", r.status, r.raw)
	}

	// Even after restarting the desktop app with whatever remains in the keychain, it stays locked.
	e.restartDesktop(t, o, k.key())
	w = e.window(t)
	r = w.do("GET", "/api/auth/state", nil)
	if r.body["state"] != StateLocked || r.body["authenticated"] != false || desktopOf(t, r)["remembered"] != false {
		t.Fatalf("desktop restarted after lock must remain locked: %s", r.raw)
	}

	// Password alone must fail because 2FA is enabled.
	if r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword}); r.status != http.StatusUnauthorized || r.body["twoFactor"] != true {
		t.Fatalf("unlock without 2FA must be refused: %d %s", r.status, r.raw)
	}

	// Advance TOTP window and unlock with password + 2FA.
	e.clock.mu.Lock()
	e.clock.t = e.clock.t.Add(2 * time.Minute)
	e.clock.mu.Unlock()
	code := totp.Code(secret, totp.Step(e.clock.now()))
	if r := w.do("POST", "/api/auth/unlock", map[string]any{"password": ownerPassword, "totp": code}); r.status != http.StatusOK || r.body["state"] != StateUnlocked {
		t.Fatalf("unlock with password + 2FA: %d %s", r.status, r.raw)
	}
	if r := w.do("GET", "/api/document", nil); r.status != http.StatusOK {
		t.Fatalf("document after password + 2FA unlock: %d %s", r.status, r.raw)
	}
}
