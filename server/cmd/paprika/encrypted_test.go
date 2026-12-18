package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

const ownerPassword = "a long owner password"

type served struct {
	base  string
	stdin io.WriteCloser
	cmd   *exec.Cmd
}

func (s *served) stop() {
	_ = s.stdin.Close()
	_ = s.cmd.Wait()
}

func serveHelper(t *testing.T, db string, env ...string) *served {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^TestEncryptedServeHelper$")
	cmd.Env = append(os.Environ(), "PAPRIKA_HELPER_ENCRYPTED=1", "PAPRIKA_LOGIN=1", "PAPRIKA_HELPER_DB="+db, "PAPRIKA_TOKEN=", "PAPRIKA_KEY_FILE=")
	cmd.Env = append(cmd.Env, env...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	s := &served{stdin: stdin, cmd: cmd}
	t.Cleanup(s.stop)
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		if _, rest, ok := strings.Cut(lines.Text(), "canvas: "); ok {
			s.base = strings.Fields(rest)[0]
			break
		}
	}
	go func() { _, _ = io.Copy(io.Discard, stderr) }()
	if s.base == "" {
		t.Fatal("server did not start")
	}
	return s
}

func TestEncryptedServeHelper(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_ENCRYPTED") != "1" {
		t.Skip("helper")
	}
	os.Exit(execute([]string{"serve", "--exit-on-stdin-close", "--port", "0", "--db", os.Getenv("PAPRIKA_HELPER_DB")}, os.Stdout, os.Stderr))
}

type client struct {
	t       *testing.T
	base    string
	cookies map[string]string
}

func (c *client) do(method, path string, body any) (int, map[string]any) {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, c.base+path, rd)
	if err != nil {
		c.t.Fatal(err)
	}
	for k, v := range c.cookies {
		req.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	for _, ck := range res.Cookies() {
		c.cookies[ck.Name] = ck.Value
	}
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func waitFile(t *testing.T, p string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(p); err == nil {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("%s never appeared", p)
}

func TestEncryptedDatabaseEndToEnd(t *testing.T) {
	dir := t.TempDir()
	db := filepath.Join(dir, "p.db")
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
	if status, body := owner.do("POST", "/api/workspaces", map[string]string{"name": "Segredo Alfa"}); status != 200 && status != 201 {
		t.Fatalf("create workspace: %d %v", status, body)
	}
	waitFile(t, backup.PubPath(db))
	s.stop()

	if enc, err := sqlitedriver.Encrypted(db); err != nil || !enc {
		t.Fatalf("database is not encrypted: %v %v", enc, err)
	}
	files, _ := filepath.Glob(db + "*")
	for _, f := range files {
		if raw, _ := os.ReadFile(f); bytes.Contains(raw, []byte("Segredo Alfa")) {
			t.Errorf("plain text in %s", f)
		}
	}
	if _, err := encryptedMode(db, false); err == nil || !strings.Contains(err.Error(), "--login") {
		t.Errorf("serve without login on an encrypted database: %v", err)
	}
	if _, _, err := openRun(db, "", "127.0.0.1", "", 0); err == nil || !strings.Contains(err.Error(), "cifrado") {
		t.Errorf("mcp stdio on an encrypted database: %v", err)
	}

	names := func(p, secret string) string {
		t.Helper()
		conn, err := openKeyed(p, strings.NewReader(secret+"\n"), io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		docs, err := server.ListDocuments(conn)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(docs)
		return string(raw)
	}
	if got := names(db, ownerPassword); !strings.Contains(got, "Segredo Alfa") {
		t.Errorf("list with the password: %s", got)
	}
	if _, err := openKeyed(db, strings.NewReader("not the password\n"), io.Discard); err == nil {
		t.Error("a wrong password opened the database")
	}

	out := filepath.Join(dir, "backups")
	if err := runBackup(backupOptions{DB: db, To: out, KeepDaily: 7, KeepWeekly: 4}, strings.NewReader(ownerPassword+"\n"), io.Discard); err != nil {
		t.Fatal(err)
	}
	archives, err := backup.List(out)
	if err != nil || len(archives) != 1 {
		t.Fatalf("archives = %v %v", archives, err)
	}
	restored := filepath.Join(t.TempDir(), "r.db")
	if err := runRestore(restoreOptions{DB: restored, File: archives[0].Path}, strings.NewReader(codes[1].(string)+"\n"), io.Discard); err != nil {
		t.Fatal(err)
	}
	if enc, err := sqlitedriver.Encrypted(restored); err != nil || !enc {
		t.Fatalf("restored database is not encrypted: %v %v", enc, err)
	}
	if got := names(restored, ownerPassword); !strings.Contains(got, "Segredo Alfa") {
		t.Errorf("restored list: %s", got)
	}

	again := serveHelper(t, db)
	c := &client{t: t, base: again.base, cookies: map[string]string{}}
	if status, _ := c.do("GET", "/api/workspaces", nil); status != http.StatusLocked {
		t.Fatalf("restart must come up locked: %d", status)
	}
	if status, body := c.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); status != 200 {
		t.Fatalf("unlock: %d %v", status, body)
	}
	status, body = c.do("GET", "/api/workspaces", nil)
	raw, _ := json.Marshal(body)
	if status != 200 || !strings.Contains(string(raw), "Segredo Alfa") {
		t.Fatalf("workspaces after unlock: %d %s", status, raw)
	}
}
