package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func setUpEncrypted(t *testing.T) (string, []any) {
	t.Helper()
	db := filepath.Join(t.TempDir(), "p.db")
	s := serveHelper(t, db)
	owner := &client{t: t, base: s.base, cookies: map[string]string{}}
	owner.do("GET", "/", nil)
	status, body := owner.do("POST", "/api/auth/setup", map[string]string{"name": "Leonardo", "password": ownerPassword})
	codes, _ := body["codes"].([]any)
	if status != 200 || len(codes) == 0 {
		t.Fatalf("setup: %d %v", status, body)
	}
	if status, body := owner.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[0].(string)}); status != 200 {
		t.Fatalf("confirm: %d %v", status, body)
	}
	if status, body := owner.do("POST", "/api/workspaces", map[string]string{"name": "Segredo Beta"}); status != 200 && status != 201 {
		t.Fatalf("create workspace: %d %v", status, body)
	}
	waitFile(t, backup.PubPath(db))
	s.stop()
	return db, codes
}

func TestKeyFileStartsTheServerUnlocked(t *testing.T) {
	db, _ := setUpEncrypted(t)
	keyPath := filepath.Join(t.TempDir(), "paprika.key")
	if err := runKeyFile(keyFileOptions{DB: db, Out: keyPath}, strings.NewReader("wrong password!!\n"), io.Discard); err == nil {
		t.Fatal("a wrong password wrote a key file")
	}
	if _, err := os.Stat(keyPath); err == nil {
		t.Fatal("a failed run left a key file")
	}
	if err := runKeyFile(keyFileOptions{DB: db, Out: keyPath}, strings.NewReader(ownerPassword+"\n"), io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := runKeyFile(keyFileOptions{DB: db, Out: keyPath}, strings.NewReader(ownerPassword+"\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "já existe") {
		t.Fatalf("overwrite: %v", err)
	}

	s := serveHelper(t, db, "PAPRIKA_KEY_FILE="+keyPath)
	c := &client{t: t, base: s.base, cookies: map[string]string{}}
	if status, body := c.do("GET", "/api/auth/state", nil); status != 200 || body["state"] != "unlocked" {
		t.Fatalf("state with a key file: %d %v", status, body)
	}
	if status, _ := c.do("GET", "/api/workspaces", nil); status != http.StatusUnauthorized {
		t.Fatalf("browser without the password: %d", status)
	}
	if status, body := c.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); status != 200 {
		t.Fatalf("password: %d %v", status, body)
	}
	if status, body := c.do("GET", "/api/workspaces", nil); status != 200 || !strings.Contains(strings.ToLower(jsonOf(body)), "segredo beta") {
		t.Fatalf("workspaces: %d %v", status, body)
	}
}

func jsonOf(v any) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}

func TestKeyFileRules(t *testing.T) {
	db, _ := setUpEncrypted(t)
	keyPath := filepath.Join(t.TempDir(), "paprika.key")
	if err := runKeyFile(keyFileOptions{DB: db, Out: keyPath}, strings.NewReader(ownerPassword+"\n"), io.Discard); err != nil {
		t.Fatal(err)
	}
	if key, err := serveVaultKey(serveOptions{KeyFile: keyPath}, db); err != nil || len(key) != 32 {
		t.Fatalf("set-up instance: %v", err)
	}
	if key, err := serveVaultKey(serveOptions{}, db); err != nil || key != nil {
		t.Fatalf("no key file: %v %v", key, err)
	}
	fresh := filepath.Join(t.TempDir(), "new.db")
	if _, err := serveVaultKey(serveOptions{KeyFile: keyPath}, fresh); err == nil || !strings.Contains(err.Error(), "já configurada") {
		t.Fatalf("new instance: %v", err)
	}
	if err := os.WriteFile(fresh+".keys", []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := serveVaultKey(serveOptions{KeyFile: keyPath}, fresh); err == nil || !strings.Contains(err.Error(), "não existe") {
		t.Fatalf("keystore without a database: %v", err)
	}
	plain := filepath.Join(t.TempDir(), "plain.db")
	st, err := server.OpenStore(plain, server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	if err := os.WriteFile(plain+".keys", []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := serveVaultKey(serveOptions{KeyFile: keyPath}, plain); err == nil || !strings.Contains(err.Error(), "não é cifrado") {
		t.Fatalf("plain database: %v", err)
	}
	if runtime.GOOS != "windows" {
		if err := os.Chmod(keyPath, 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := serveVaultKey(serveOptions{KeyFile: keyPath}, db); err == nil || !strings.Contains(err.Error(), "chmod 600") {
			t.Fatalf("loose mode: %v", err)
		}
	}
}
