package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPluginsListAndRead(t *testing.T) {
	repo := t.TempDir()
	plugDir := filepath.Join(repo, "plugins")
	if err := os.MkdirAll(plugDir, 0o755); err != nil {
		t.Fatal(err)
	}
	src := `// @name Auto Badge
// @description Adds a status badge to selected frames
// @author Paprika
paprika.log("hello");
`
	if err := os.WriteFile(filepath.Join(plugDir, "auto-badge.js"), []byte(src), 0o600); err != nil {
		t.Fatal(err)
	}
	// Ignored test file
	if err := os.WriteFile(filepath.Join(plugDir, "auto-badge.test.js"), []byte(`paprika.log("ignored");`), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv(ImportDirsEnv, repo)

	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// 1. List plugins in subdir
	code, body, _ := httpDo(t, srv, http.MethodPost, "/api/plugins/list", map[string]string{"Content-Type": "application/json"}, `{"dir":"plugins"}`)
	if code != 200 {
		t.Fatalf("expected 200 from list, got %d (%s)", code, body)
	}
	var listRes struct {
		Plugins []LocalPluginInfo `json:"plugins"`
	}
	if err := json.Unmarshal([]byte(body), &listRes); err != nil {
		t.Fatalf("invalid list JSON: %v", err)
	}
	if len(listRes.Plugins) != 1 || listRes.Plugins[0].Name != "Auto Badge" || listRes.Plugins[0].Path != "auto-badge.js" {
		t.Fatalf("unexpected plugin list: %+v", listRes.Plugins)
	}

	// 2. Read discovered plugin
	code, body, _ = httpDo(t, srv, http.MethodPost, "/api/plugins/read", map[string]string{"Content-Type": "application/json"}, `{"dir":"plugins","path":"auto-badge.js"}`)
	if code != 200 || !strings.Contains(body, `paprika.log`) {
		t.Fatalf("expected 200 with plugin source, got %d (%s)", code, body)
	}

	// 3. Reject path traversal
	code, _, _ = httpDo(t, srv, http.MethodPost, "/api/plugins/read", map[string]string{"Content-Type": "application/json"}, `{"path":"../../etc/passwd"}`)
	if code != 400 {
		t.Fatalf("expected 400 for traversal, got %d", code)
	}
}
