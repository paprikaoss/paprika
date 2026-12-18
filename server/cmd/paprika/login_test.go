package main

import (
	"bufio"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/server"
)

func TestLoginLine(t *testing.T) {
	dir := t.TempDir()
	keys := filepath.Join(dir, "p.db.keys")
	if got := loginLine(keys, false); !strings.Contains(got, "primeira configuração") {
		t.Fatalf("without keystore: %q", got)
	}
	if err := os.WriteFile(keys, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := loginLine(keys, false); !strings.Contains(got, "travado") {
		t.Fatalf("with keystore: %q", got)
	}
	if got := loginLine(keys, true); !strings.Contains(got, "arquivo de chave") {
		t.Fatalf("with a key file: %q", got)
	}
}

func TestServeWithLoginStartsInSetup(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_LOGIN") == "1" {
		os.Exit(execute([]string{"serve", "--exit-on-stdin-close", "--port", "0", "--db", os.Getenv("PAPRIKA_HELPER_DB")}, os.Stdout, os.Stderr))
	}
	db := filepath.Join(t.TempDir(), "p.db")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeWithLoginStartsInSetup$")
	cmd.Env = append(os.Environ(), "PAPRIKA_HELPER_LOGIN=1", "PAPRIKA_LOGIN=1", "PAPRIKA_HELPER_DB="+db, "PAPRIKA_TOKEN=", "PAPRIKA_MCP_TOKEN=")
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
	defer func() { _ = stdin.Close(); _ = cmd.Wait() }()
	base, sawLogin := "", false
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		line := lines.Text()
		if strings.Contains(line, "login: ligado") && strings.Contains(line, db+".keys") {
			sawLogin = true
		}
		if _, rest, ok := strings.Cut(line, "canvas: "); ok {
			base = strings.Fields(rest)[0]
			break
		}
	}
	go func() { _, _ = io.Copy(io.Discard, stderr) }()
	if base == "" || !sawLogin {
		t.Fatalf("server did not start with login (base %q, login line %v)", base, sawLogin)
	}
	res, err := http.Get(base + "/api/document")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusLocked {
		t.Fatalf("/api/document before setup: %d", res.StatusCode)
	}
	res, err = http.Get(base + "/api/auth/state")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if !strings.Contains(string(body), `"state":"setup"`) {
		t.Fatalf("state: %s", body)
	}
}

func TestMCPGoesThroughTheServerWhenTheDatabaseHasLogin(t *testing.T) {
	db := filepath.Join(t.TempDir(), "p.db")
	if url, _ := mcpProxyURL(mcpOptions{DB: db, Port: 4777}); url != "" {
		t.Fatalf("no keystore: opens the database itself, got %q", url)
	}
	if url, _ := mcpProxyURL(mcpOptions{DB: db, Port: 4777, URL: "http://10.0.0.2:4777/mcp"}); url != "http://10.0.0.2:4777/mcp" {
		t.Fatalf("--url wins: %q", url)
	}
	if err := os.WriteFile(db+".keys", []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if url, _ := mcpProxyURL(mcpOptions{DB: db, Port: 4800}); url != "http://127.0.0.1:4800/mcp" {
		t.Fatalf("keystore: %q", url)
	}
	t.Setenv("PAPRIKA_AGENT_TOKEN", "")
	t.Setenv("PAPRIKA_TOKEN", "")
	t.Setenv("PAPRIKA_MCP_TOKEN", "")
	if err := runMCPProxy("http://127.0.0.1:4800/mcp", strings.NewReader(""), io.Discard); err == nil || !strings.Contains(err.Error(), "PAPRIKA_AGENT_TOKEN") {
		t.Fatalf("no token: %v", err)
	}
}

func TestResolveTeamNamePrefersConfiguredProfile(t *testing.T) {
	t.Setenv("USER", "sysuser")
	dbPath := filepath.Join(t.TempDir(), "p.db")
	store, err := server.OpenStore(dbPath, server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	// Without a profile row, CLI / $USER fallback applies.
	if got := resolveTeamName(store, "sysuser", true); got != "sysuser" {
		t.Fatalf("no profile: got %q, want sysuser", got)
	}

	if _, err := store.DB().Exec(`INSERT INTO profile (id, name, created_at) VALUES (1, 'Leonardo Moraes', 1)`); err != nil {
		t.Fatal(err)
	}
	// With --login, configured profile wins even over Docker's default --team-name paprika.
	if got := resolveTeamName(store, "paprika", true); got != "Leonardo Moraes" {
		t.Fatalf("login mode with cli flag: got %q, want Leonardo Moraes", got)
	}
	// Without --login, configured profile wins when --team-name stayed at $USER.
	if got := resolveTeamName(store, "sysuser", false); got != "Leonardo Moraes" {
		t.Fatalf("non-login default flag: got %q, want Leonardo Moraes", got)
	}
	// Without --login, an explicit --team-name still overrides.
	if got := resolveTeamName(store, "Ana", false); got != "Ana" {
		t.Fatalf("non-login explicit flag: got %q, want Ana", got)
	}
}
