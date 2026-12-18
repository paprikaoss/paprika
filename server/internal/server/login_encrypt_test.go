package server

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

type liveCrypt struct {
	t     *testing.T
	path  string
	store *Store
	fail  error
}

func (c *liveCrypt) run(ctx context.Context, key []byte) (*Store, TeamRoutes, string, error) {
	c.store.Close()
	if c.fail != nil {
		s, err := OpenStore(c.path, OpenOptions{Poll: -1})
		if err != nil {
			c.t.Fatal(err)
		}
		c.store = s
		return s, nil, "", c.fail
	}
	plain, err := EncryptDatabase(ctx, c.path, key, time.Now())
	if err != nil {
		return nil, nil, "", err
	}
	s, err := OpenStore(c.path, OpenOptions{Poll: -1, Key: key})
	if err != nil {
		return nil, nil, "", err
	}
	c.store = s
	return s, nil, plain, nil
}

func startPlainLogin(t *testing.T, token string) (*loginEnv, *liveCrypt) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "paprika.db")
	s, err := OpenStore(path, OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	c := &liveCrypt{t: t, path: path, store: s}
	t.Cleanup(func() { c.store.Close() })
	env := &loginEnv{store: s, crypt: c.run, keys: path + ".keys", clock: &clock{t: time.Unix(1_800_000_000, 0)}}
	return env.start(t, token), c
}

func encryptionOf(t *testing.T, r reply) map[string]any {
	t.Helper()
	enc, _ := r.body["encryption"].(map[string]any)
	if enc == nil {
		t.Fatalf("no encryption in %s", r.raw)
	}
	return enc
}

func TestEncryptingAPlainInstanceLive(t *testing.T) {
	e, c := startPlainLogin(t, "")
	if setup, _ := e.browser(t).do("GET", "/api/auth/state", nil).body["setup"].(map[string]any); setup == nil || setup["plainDatabase"] != true {
		t.Fatalf("setup should announce a plain database: %v", setup)
	}
	owner, _ := setupOwner(t, e)
	if r := owner.do("POST", "/api/workspaces", map[string]string{"name": "Segredo Gama"}); r.status != 200 && r.status != 201 {
		t.Fatalf("workspace: %d %s", r.status, r.raw)
	}
	enc := encryptionOf(t, owner.do("GET", "/api/auth/state", nil))
	if enc["state"] != "plain" || enc["canEncrypt"] != true || enc["plainCopy"] != nil {
		t.Fatalf("before: %v", enc)
	}
	if r := e.browser(t).do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword}); r.status != http.StatusUnauthorized {
		t.Fatalf("encrypt without a session: %d", r.status)
	}
	if r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": "not the owner password"}); r.status != http.StatusUnauthorized {
		t.Fatalf("encrypt with a wrong password: %d", r.status)
	}
	r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword})
	if r.status != 200 || r.body["importedAgent"] != false {
		t.Fatalf("encrypt: %d %s", r.status, r.raw)
	}
	enc = encryptionOf(t, r)
	if enc["state"] != "encrypted" || enc["canEncrypt"] != false || !strings.HasPrefix(enc["plainCopy"].(string), "paprika.db.plain-") {
		t.Fatalf("after: %v", enc)
	}
	if ok, _ := sqlitedriver.Encrypted(c.path); !ok {
		t.Fatal("the file on disk is still plain")
	}
	w := owner.do("GET", "/api/workspaces", nil)
	if w.status != 200 || !strings.Contains(w.raw, "Segredo Gama") {
		t.Fatalf("workspaces after encrypting: %d %s", w.status, w.raw)
	}
	if r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword}); r.status != http.StatusConflict {
		t.Fatalf("second encrypt: %d", r.status)
	}
	if r := owner.do("POST", "/api/auth/plain-copy/delete", nil); r.status != 200 {
		t.Fatalf("delete plain copy: %d %s", r.status, r.raw)
	}
	if len(PlainCopies(c.path)) != 0 {
		t.Fatal("the plain copy is still there")
	}
	if enc := encryptionOf(t, owner.do("GET", "/api/auth/state", nil)); enc["plainCopy"] != nil {
		t.Fatalf("state after delete: %v", enc)
	}
}

func TestEncryptFailureKeepsThePlainDatabase(t *testing.T) {
	e, c := startPlainLogin(t, "")
	owner, _ := setupOwner(t, e)
	if r := owner.do("POST", "/api/auth/plain-copy/delete", nil); r.status != http.StatusConflict {
		t.Fatalf("delete before encrypting: %d", r.status)
	}
	c.fail = errors.New("disco cheio")
	r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword})
	if r.status != http.StatusInternalServerError || !strings.Contains(r.raw, "disco cheio") {
		t.Fatalf("failing encrypt: %d %s", r.status, r.raw)
	}
	if enc := encryptionOf(t, r); enc["state"] != "plain" || enc["canEncrypt"] != true {
		t.Fatalf("state after failure: %v", enc)
	}
	if ok, _ := sqlitedriver.Encrypted(c.path); ok {
		t.Fatal("a failed run encrypted the file")
	}
	if r := owner.do("GET", "/api/workspaces", nil); r.status != 200 {
		t.Fatalf("workspaces after failure: %d %s", r.status, r.raw)
	}
	c.fail = nil
	if r := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword}); r.status != 200 || r.body["importedAgent"] != false {
		t.Fatalf("retry: %d %s", r.status, r.raw)
	}
}
