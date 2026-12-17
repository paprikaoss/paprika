package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/totp"
)

func cliDo(t *testing.T, base, method, path, token string, body any) (int, map[string]any, http.Header) {
	t.Helper()
	var rd *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rd = bytes.NewReader(raw)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, err := http.NewRequest(method, base+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out, res.Header
}

func TestCLISessionTOTPAndUnlockCycleLifecycle(t *testing.T) {
	e := startLogin(t, "")
	owner, codes := setupOwner(t, e)
	keysID := CanonicalKeysPath(e.keys)
	otherKeys := filepath.Join(t.TempDir(), "other.db.keys")
	if err := os.WriteFile(otherKeys, []byte("other"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Populate operational keys in the keystore so we can verify allowlisting and decoding.
	dbKeyWant := []byte("0123456789abcdef0123456789abcdef")
	v := loginVault{e.srv.env.lg}
	if err := v.SetKeys(map[string][]byte{DBKey: dbKeyWant}); err != nil {
		t.Fatal(err)
	}
	keyPath := strings.TrimSuffix(e.keys, ".keys") + libpkg.KeySuffix
	if _, err := libpkg.EnsureVaultKey(v, keyPath); err != nil {
		t.Fatal(err)
	}

	// Method, remote origin, key allowlist, and different-DB guards.
	if st, _, _ := cliDo(t, e.srv.URL, "GET", CLISessionPath, "", nil); st != http.StatusMethodNotAllowed {
		t.Fatalf("GET session: %d", st)
	}
	if st, _, _ := cliDo(t, e.srv.URL, "GET", CLIKeysPath, "", nil); st != http.StatusMethodNotAllowed {
		t.Fatalf("GET keys: %d", st)
	}
	if r := e.bridge(t).do("POST", CLISessionPath, map[string]any{"keysPath": keysID, "password": ownerPassword}); r.status != http.StatusForbidden {
		t.Fatalf("remote session: %d %s", r.status, r.raw)
	}
	if r := e.bridge(t).do("POST", CLIKeysPath, map[string]any{"keysPath": keysID}); r.status != http.StatusForbidden {
		t.Fatalf("remote keys: %d %s", r.status, r.raw)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "want": []string{TOTPKey},
	}); st != http.StatusBadRequest {
		t.Fatalf("disallowed key %q: %d %v", TOTPKey, st, body)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, "tok", map[string]any{
		"keysPath": keysID, "want": []string{"iroh"},
	}); st != http.StatusBadRequest {
		t.Fatalf("disallowed key iroh: %d %v", st, body)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": otherKeys, "password": "wrong", "want": []string{DBKey},
	}); st != http.StatusConflict {
		t.Fatalf("different keysPath on session: %d %v", st, body)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, "", map[string]any{
		"keysPath": otherKeys, "want": []string{DBKey},
	}); st != http.StatusConflict {
		t.Fatalf("different keysPath on keys: %d %v", st, body)
	}

	// Probe with no token against matching unlocked server answers 401.
	if st, _, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, "", map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusUnauthorized {
		t.Fatalf("probe without token: %d", st)
	}

	// Before 2FA is enabled, password alone establishes a CLI session.
	st, body, hdr := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "want": []string{DBKey, backup.VaultKey},
	})
	if st != http.StatusOK {
		t.Fatalf("session without 2FA: %d %v", st, body)
	}
	if hdr.Get("Cache-Control") != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", hdr.Get("Cache-Control"))
	}
	preToken, _ := body["token"].(string)
	if preToken == "" {
		t.Fatalf("missing token: %v", body)
	}
	keysMap, _ := body["keys"].(map[string]any)
	rawDB, err := base64.StdEncoding.DecodeString(keysMap[DBKey].(string))
	if err != nil || !bytes.Equal(rawDB, dbKeyWant) {
		t.Fatalf("db key mismatch: %v %x", err, rawDB)
	}

	// Subsequent CLI keys and publisher rotate calls reuse the session without prompting.
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, preToken, map[string]any{
		"keysPath": keysID, "want": []string{DBKey, libpkg.VaultKey},
	}); st != http.StatusOK || body["keys"] == nil {
		t.Fatalf("keys with active token: %d %v", st, body)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", PublisherRotatePath, preToken, map[string]any{
		"keysPath": keysID,
	}); st != http.StatusOK || body["new"] == "" {
		t.Fatalf("publisher rotate with active CLI session: %d %v", st, body)
	}

	// Enabling 2FA immediately invalidates the pre-2FA CLI session.
	secret := totpSecret(t, owner.do("POST", "/api/auth/2fa/setup", nil))
	if r := owner.do("POST", "/api/auth/2fa/enable", map[string]string{
		"code": totp.Code(secret, totp.Step(e.clock.now())),
	}); r.status != http.StatusOK {
		t.Fatalf("enable 2fa: %d %s", r.status, r.raw)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, preToken, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusUnauthorized {
		t.Fatalf("pre-2FA CLI token must be invalidated after enabling 2FA: %d %v", st, body)
	}

	// With 2FA enabled, password alone returns 401 + twoFactor: true.
	e.clock.add(time.Minute)
	st, body, _ = cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "want": []string{DBKey},
	})
	if st != http.StatusUnauthorized || body["twoFactor"] != true {
		t.Fatalf("session with 2FA missing code: %d %v", st, body)
	}

	// Wrong TOTP fails and triggers rate limiting after repeated bad codes (password must not reset fails).
	for i := range freeAttempts {
		st, body, _ = cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
			"keysPath": keysID, "password": ownerPassword, "totp": "000000", "want": []string{DBKey},
		})
		if st != http.StatusUnauthorized || body["twoFactor"] != true {
			t.Fatalf("wrong totp #%d: %d %v", i, st, body)
		}
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "totp": "000000", "want": []string{DBKey},
	}); st != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after %d wrong TOTP codes: %d %v", freeAttempts, st, body)
	}

	// Advance past backoff; valid password + valid TOTP issues a fresh CLI session.
	e.clock.add(time.Hour)
	code := totp.Code(secret, totp.Step(e.clock.now()))
	st, body, _ = cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "totp": code, "want": []string{DBKey},
	})
	if st != http.StatusOK {
		t.Fatalf("session with password + 2FA: %d %v", st, body)
	}
	tok2FA, _ := body["token"].(string)
	if tok2FA == "" || tok2FA == preToken {
		t.Fatalf("expected fresh token, got %q", tok2FA)
	}

	// Replaying the same TOTP code is rejected.
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "totp": code, "want": []string{DBKey},
	}); st != http.StatusUnauthorized || body["twoFactor"] != true {
		t.Fatalf("replayed TOTP accepted: %d %v", st, body)
	}

	// Subsequent calls with tok2FA succeed without password or 2FA.
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, tok2FA, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusOK || body["keys"] == nil {
		t.Fatalf("reuse after 2FA: %d %v", st, body)
	}

	// Write a sibling .cli-session file to confirm lock cleans it up.
	sessFile := cliSessionFile(e.keys)
	if err := os.WriteFile(sessFile, []byte(tok2FA+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Locking invalidates the CLI session and removes the sibling file.
	if r := owner.do("POST", "/api/auth/lock", nil); r.status != http.StatusOK {
		t.Fatalf("lock: %d %s", r.status, r.raw)
	}
	if _, err := os.Stat(sessFile); !os.IsNotExist(err) {
		t.Fatalf("lock left %s behind: %v", sessFile, err)
	}
	if st, _, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, tok2FA, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusLocked {
		t.Fatalf("keys while locked: %d", st)
	}
	if st, _, _ := cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "want": []string{DBKey},
	}); st != http.StatusLocked {
		t.Fatalf("session while locked: %d", st)
	}

	// Unlocking again starts a fresh unlock cycle: the old CLI token stays invalid.
	e.clock.add(time.Minute)
	if r := owner.do("POST", "/api/auth/unlock", map[string]string{
		"password": ownerPassword, "totp": totp.Code(secret, totp.Step(e.clock.now())),
	}); r.status != http.StatusOK {
		t.Fatalf("re-unlock: %d %s", r.status, r.raw)
	}
	if st, body, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, tok2FA, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusUnauthorized {
		t.Fatalf("old CLI token survived lock/unlock cycle: %d %v", st, body)
	}

	// Establish a new session, then verify password change invalidates it.
	e.clock.add(time.Minute)
	st, body, _ = cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": ownerPassword, "totp": totp.Code(secret, totp.Step(e.clock.now())), "want": []string{DBKey},
	})
	if st != http.StatusOK {
		t.Fatalf("re-establish session: %d %v", st, body)
	}
	tok3, _ := body["token"].(string)
	const newPassword = "a second long owner password"
	if r := owner.do("POST", "/api/auth/password", map[string]string{
		"current": ownerPassword, "new": newPassword,
	}); r.status != http.StatusOK {
		t.Fatalf("change password: %d %s", r.status, r.raw)
	}
	if st, _, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, tok3, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusUnauthorized {
		t.Fatalf("CLI token survived password change: %d", st)
	}

	// Establish again, then verify recovery-code unlock invalidates it.
	e.clock.add(time.Minute)
	st, body, _ = cliDo(t, e.srv.URL, "POST", CLISessionPath, "", map[string]any{
		"keysPath": keysID, "password": newPassword, "totp": totp.Code(secret, totp.Step(e.clock.now())), "want": []string{DBKey},
	})
	if st != http.StatusOK {
		t.Fatalf("session before recovery: %d %v", st, body)
	}
	tok4, _ := body["token"].(string)
	if r := owner.do("POST", "/api/auth/unlock", map[string]string{
		"code": codes[0], "newPassword": ownerPassword,
	}); r.status != http.StatusOK {
		t.Fatalf("recovery unlock: %d %s", r.status, r.raw)
	}
	if st, _, _ := cliDo(t, e.srv.URL, "POST", CLIKeysPath, tok4, map[string]any{
		"keysPath": keysID, "want": []string{DBKey},
	}); st != http.StatusUnauthorized {
		t.Fatalf("CLI token survived recovery unlock: %d", st)
	}
}
