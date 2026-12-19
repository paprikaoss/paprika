package main

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

func TestEncryptAnOldPlainDatabase(t *testing.T) {
	db := filepath.Join(t.TempDir(), "old.db")
	st, err := server.OpenStore(db, server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateWorkspace("Segredo Delta", "test"); err != nil {
		t.Fatal(err)
	}
	st.Close()

	s := serveHelper(t, db)
	owner := &client{t: t, base: s.base, cookies: map[string]string{}}
	owner.do("GET", "/", nil)
	_, body := owner.do("POST", "/api/auth/setup", map[string]string{"name": "Leonardo", "password": ownerPassword})
	codes, _ := body["codes"].([]any)
	if status, body := owner.do("POST", "/api/auth/setup/confirm", map[string]string{"code": codes[0].(string)}); status != 200 {
		t.Fatalf("confirm: %d %v", status, body)
	}
	status, body := owner.do("POST", "/api/auth/encrypt", map[string]string{"password": ownerPassword})
	if status != 200 {
		t.Fatalf("encrypt: %d %v", status, body)
	}
	if status, body := owner.do("GET", "/api/workspaces", nil); status != 200 || !strings.Contains(jsonOf(body), "Segredo Delta") {
		t.Fatalf("workspaces after encrypting: %d %v", status, body)
	}
	s.stop()

	if enc, _ := sqlitedriver.Encrypted(db); !enc {
		t.Fatal("the database stayed plain")
	}
	if copies := server.PlainCopies(db); len(copies) != 1 {
		t.Fatalf("plain copies = %v", copies)
	}
	again := serveHelper(t, db)
	c := &client{t: t, base: again.base, cookies: map[string]string{}}
	if status, body := c.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); status != 200 {
		t.Fatalf("unlock after restart: %d %v", status, body)
	}
	status, body = c.do("GET", "/api/workspaces", nil)
	raw, _ := json.Marshal(body)
	if status != 200 || !strings.Contains(string(raw), "Segredo Delta") {
		t.Fatalf("workspaces after restart: %d %s", status, raw)
	}
}
