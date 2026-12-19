package server

import (
	"bytes"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

type opener struct {
	t    *testing.T
	path string
	mu   sync.Mutex
	keys [][]byte
	fail error
	last *Store
}

func (o *opener) open(key []byte) (*Store, TeamRoutes, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.keys = append(o.keys, append([]byte(nil), key...))
	if o.fail != nil {
		return nil, nil, o.fail
	}
	s, err := OpenStore(o.path, OpenOptions{Key: key})
	if err != nil {
		return nil, nil, err
	}
	o.last = s
	o.t.Cleanup(func() { s.Close() })
	return s, nil, nil
}

func (o *opener) calls() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return len(o.keys)
}

func startEncrypted(t *testing.T) (*loginEnv, *opener) {
	t.Helper()
	dir := t.TempDir()
	o := &opener{t: t, path: filepath.Join(dir, "paprika.db")}
	env := &loginEnv{open: o.open, keys: filepath.Join(dir, "paprika.db.keys"), clock: &clock{t: time.Unix(1_800_000_000, 0)}}
	return env.start(t, ""), o
}

func (e *loginEnv) restartEncrypted(t *testing.T, o *opener) {
	t.Helper()
	e.srv.Close()
	o.mu.Lock()
	if o.last != nil {
		o.last.Close()
		o.last = nil
	}
	o.mu.Unlock()
	e.start(t, "")
}

func TestEncryptedDatabaseOpensOnlyAfterSetupAndUnlock(t *testing.T) {
	e, o := startEncrypted(t)
	anon := e.browser(t)
	if r := anon.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("before setup: %d %s", r.status, r.raw)
	}
	if r := anon.do("GET", "/api/health", nil); r.status != 200 {
		t.Fatalf("health before setup: %d", r.status)
	}
	if _, err := os.Stat(o.path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("database created before setup: %v", err)
	}
	b, _ := setupOwner(t, e)
	if o.calls() != 1 || len(o.keys[0]) != sqlitedriver.KeySize {
		t.Fatalf("open calls = %d", o.calls())
	}
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document after setup: %d %s", r.status, r.raw)
	}
	if r := b.do("GET", "/api/auth/state", nil); r.body["profile"] == nil {
		t.Fatalf("profile after setup: %s", r.raw)
	}
	if enc, err := sqlitedriver.Encrypted(o.path); err != nil || !enc {
		t.Fatalf("database on disk is not encrypted: %v %v", enc, err)
	}
	if r := b.do("POST", "/api/auth/lock", nil); r.status != 200 {
		t.Fatalf("lock: %d", r.status)
	}
	if err := o.last.DB().Ping(); err == nil {
		t.Fatal("locking must close the encrypted SQLite handle instead of keeping it open in memory")
	}
	if r := b.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("document while locked: %d %s", r.status, r.raw)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("unlock after lock: %d %s", r.status, r.raw)
	}
	if o.calls() != 2 || !bytes.Equal(o.keys[0], o.keys[1]) {
		t.Fatalf("unlock after lock must reopen the encrypted database with the same key (%d calls)", o.calls())
	}
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document after lock/unlock: %d %s", r.status, r.raw)
	}

	e.restartEncrypted(t, o)
	c := e.browser(t)
	if r := c.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("after restart: %d", r.status)
	}
	if r := c.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("unlock after restart: %d %s", r.status, r.raw)
	}
	if o.calls() != 3 || !bytes.Equal(o.keys[0], o.keys[2]) {
		t.Fatalf("restart must reopen with the same key (%d calls)", o.calls())
	}
	if r := c.do("GET", "/api/auth/state", nil); r.body["profile"].(map[string]any)["name"] != "Leonardo" {
		t.Fatalf("profile read back: %s", r.raw)
	}
	if r := c.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document after restart: %d", r.status)
	}
}

func TestEncryptedOpenFailureKeepsTheInstanceLocked(t *testing.T) {
	e, o := startEncrypted(t)
	o.fail = errors.New("disco cheio")
	b := e.browser(t)
	b.open()
	codes := codesOf(t, b.do("POST", "/api/auth/setup", map[string]string{"name": "Leonardo", "password": ownerPassword}))
	if r := b.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[0]}); r.status != 500 {
		t.Fatalf("confirm with a failing open: %d %s", r.status, r.raw)
	}
	if r := b.do("GET", "/api/auth/state", nil); r.body["state"] != StateLocked {
		t.Fatalf("state after a failed open: %s", r.raw)
	}
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 500 {
		t.Fatalf("unlock with a failing open: %d", r.status)
	}
	if r := b.do("GET", "/api/document", nil); r.status != http.StatusLocked {
		t.Fatalf("document after failed unlock: %d", r.status)
	}
	o.mu.Lock()
	o.fail = nil
	o.mu.Unlock()
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"code": codes[1], "newPassword": "the new long password"}); r.status != 200 {
		t.Fatalf("code unlock once the disk is fine: %d %s", r.status, r.raw)
	}
	if r := b.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document after code unlock: %d", r.status)
	}
	if !bytes.Equal(o.keys[0], o.keys[len(o.keys)-1]) {
		t.Fatal("the key changed between attempts")
	}
}

func vaultKeyOf(t *testing.T, e *loginEnv) []byte {
	t.Helper()
	sealed, err := keystore.Load(e.keys)
	if err != nil {
		t.Fatal(err)
	}
	ks, err := sealed.UnlockPassword(ownerPassword)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "paprika.key")
	if err := ks.WriteKeyFile(path); err != nil {
		t.Fatal(err)
	}
	key, err := keystore.ReadKeyFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func TestKeyFileOpensTheDataButNotTheBrowser(t *testing.T) {
	e, o := startEncrypted(t)
	owner, _ := setupOwner(t, e)
	token, _ := createAgent(t, owner, "robo", "editor", 30)
	e.vault = vaultKeyOf(t, e)

	e.restartEncrypted(t, o)
	if o.calls() != 2 || !bytes.Equal(o.keys[0], o.keys[1]) {
		t.Fatalf("the key file must open the database at start (%d calls)", o.calls())
	}
	if r := e.agent(t, token).tool("get_document_outline", nil); r.status != 200 || toolError(r) != "" {
		t.Fatalf("agent after a key-file start: %d %s", r.status, r.raw)
	}
	anon := e.browser(t)
	anon.open()
	if r := anon.do("GET", "/api/document", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("browser without the password: %d %s", r.status, r.raw)
	}
	if r := anon.do("GET", "/api/auth/state", nil); r.body["state"] != StateUnlocked {
		t.Fatalf("state: %s", r.raw)
	}
	if r := anon.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("password after a key-file start: %d %s", r.status, r.raw)
	}
	if r := anon.do("GET", "/api/document", nil); r.status != 200 {
		t.Fatalf("document with a session: %d", r.status)
	}
	if o.calls() != 2 {
		t.Fatalf("the password reopened the database: %d", o.calls())
	}
	if r := anon.do("POST", "/api/auth/lock", nil); r.status != 200 {
		t.Fatalf("lock: %d", r.status)
	}
	if r := e.agent(t, token).tool("get_document_outline", nil); r.status != http.StatusLocked {
		t.Fatalf("agent after the owner locks: %d", r.status)
	}
}

func TestWrongKeyFileStopsTheStart(t *testing.T) {
	e, o := startEncrypted(t)
	setupOwner(t, e)
	e.srv.Close()
	e.vault = bytes.Repeat([]byte{1}, 32)
	_, err := StartHTTP(nil, HTTPOptions{Host: "127.0.0.1", Port: 0, Login: &LoginOptions{KeysPath: e.keys, KDF: testKDF, Open: o.open, VaultKey: e.vault}})
	if !errors.Is(err, keystore.ErrWrongKeyFile) {
		t.Fatalf("err = %v", err)
	}
	if o.calls() != 1 {
		t.Fatalf("a wrong key file opened the database: %d", o.calls())
	}
}

func TestLockCallsOnLockAndClosesEncryptedStore(t *testing.T) {
	dir := t.TempDir()
	o := &opener{t: t, path: filepath.Join(dir, "paprika.db")}
	var onLockCalls int
	var closedByCallback bool
	clk := &clock{t: time.Unix(1_800_000_000, 0)}
	srv, err := StartHTTP(nil, HTTPOptions{
		Host: "127.0.0.1",
		Port: 0,
		Login: &LoginOptions{
			KeysPath: filepath.Join(dir, "paprika.db.keys"),
			KDF:      testKDF,
			Now:      clk.now,
			Open:     o.open,
			OnLock: func() {
				onLockCalls++
				o.mu.Lock()
				last := o.last
				o.mu.Unlock()
				if last != nil {
					_ = last.Close()
					closedByCallback = true
				}
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	env := &loginEnv{srv: srv, keys: filepath.Join(dir, "paprika.db.keys"), clock: clk}
	owner, _ := setupOwner(t, env)
	firstStore := o.last
	if r := owner.do("POST", "/api/auth/lock", nil); r.status != http.StatusOK || r.body["state"] != StateLocked {
		t.Fatalf("lock: %d %s", r.status, r.raw)
	}
	if onLockCalls != 1 || !closedByCallback {
		t.Fatalf("OnLock calls=%d closed=%v", onLockCalls, closedByCallback)
	}
	if err := firstStore.DB().Ping(); err == nil {
		t.Fatal("first encrypted store handle stayed open after lock")
	}
	if r := owner.do("GET", "/api/auth/state", nil); r.body["state"] != StateLocked || r.body["authenticated"] != false {
		t.Fatalf("state after lock: %s", r.raw)
	}
	if r := owner.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != http.StatusOK {
		t.Fatalf("re-unlock: %d %s", r.status, r.raw)
	}
	if o.calls() != 2 {
		t.Fatalf("expected reopen on unlock (got %d calls)", o.calls())
	}
	if r := owner.do("GET", "/api/document", nil); r.status != http.StatusOK {
		t.Fatalf("document after re-unlock: %d %s", r.status, r.raw)
	}
}
