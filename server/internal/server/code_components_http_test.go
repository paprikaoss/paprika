package server

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodeComponentsScanAndPreview(t *testing.T) {
	repo := t.TempDir()
	compDir := filepath.Join(repo, "src", "components")
	if err := os.MkdirAll(compDir, 0o755); err != nil {
		t.Fatal(err)
	}
	buttonTSX := `export interface ButtonProps {
  label: string;
  disabled?: boolean;
  size?: number;
  onClick?: () => void;
}
export function Button({ label, disabled }: ButtonProps) {
  return <button disabled={disabled}>{label}</button>;
}
`
	if err := os.WriteFile(filepath.Join(compDir, "Button.tsx"), []byte(buttonTSX), 0o600); err != nil {
		t.Fatal(err)
	}
	badgeHTML := `<div class="badge"><span data-prop="label">{{label}}</span></div>`
	if err := os.WriteFile(filepath.Join(compDir, "badge-pill.html"), []byte(badgeHTML), 0o600); err != nil {
		t.Fatal(err)
	}
	// Ignored test file
	if err := os.WriteFile(filepath.Join(compDir, "Button.test.tsx"), []byte(`export function FakeTest() {}`), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv(ImportDirsEnv, repo)

	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// 1. Scan repository root
	code, body, _ := httpDo(t, srv, http.MethodPost, "/api/code-components/scan", map[string]string{"Content-Type": "application/json"}, `{}`)
	if code != 200 {
		t.Fatalf("expected 200 from scan, got %d (%s)", code, body)
	}
	var scanRes struct {
		Components []CodeComponentInfo `json:"components"`
	}
	if err := json.Unmarshal([]byte(body), &scanRes); err != nil {
		t.Fatalf("invalid scan JSON: %v", err)
	}
	if len(scanRes.Components) != 2 {
		t.Fatalf("expected 2 components (Button + BadgePill), got %d: %+v", len(scanRes.Components), scanRes.Components)
	}
	if scanRes.Components[0].Name != "BadgePill" || scanRes.Components[1].Name != "Button" {
		t.Fatalf("unexpected component order/names: %+v", scanRes.Components)
	}
	if len(scanRes.Components[1].Props) != 3 {
		t.Fatalf("expected 3 inferred scalar props for Button (label, disabled, size), got %+v", scanRes.Components[1].Props)
	}

	// 2. Reject path traversal outside PAPRIKA_IMPORT_DIRS
	code, _, _ = httpDo(t, srv, http.MethodPost, "/api/code-components/scan", map[string]string{"Content-Type": "application/json"}, `{"dir":".."}`)
	if code != 400 {
		t.Fatalf("expected 400 for path outside PAPRIKA_IMPORT_DIRS, got %d", code)
	}

	// 3. Preview HTML component with props (props parsed client-side; zero server-side XSS reflection)
	q := url.Values{}
	q.Set("module", "src/components/badge-pill.html")
	q.Set("props", `{"label":"<script>alert(1)</script>"}`)
	code, body, hdr := httpDo(t, srv, http.MethodGet, "/api/code-components/preview?"+q.Encode(), nil, "")
	if code != 200 {
		t.Fatalf("expected 200 from HTML preview, got %d (%s)", code, body)
	}
	if !strings.Contains(hdr.Get("Content-Type"), "text/html") || !strings.Contains(body, `data-prop="label"`) || !strings.Contains(body, "URLSearchParams") {
		t.Fatalf("unexpected HTML preview output: %s", body)
	}
	if strings.Contains(body, "<script>alert(1)</script>") {
		t.Fatalf("expected query props not to be reflected in HTML response")
	}
	if !strings.Contains(hdr.Get("Content-Security-Policy"), "sandbox allow-scripts") {
		t.Fatalf("expected CSP sandbox header, got %q", hdr.Get("Content-Security-Policy"))
	}

	// 4. Preview TSX component (component name resolved strictly from file exports, never reflected from query)
	q2 := url.Values{}
	q2.Set("module", "src/components/Button.tsx")
	q2.Set("component", "<img src=x onerror=alert(1)>")
	q2.Set("props", `{"label":"Buy now"}`)
	code, body, _ = httpDo(t, srv, http.MethodGet, "/api/code-components/preview?"+q2.Encode(), nil, "")
	if code != 200 || !strings.Contains(body, "&lt;Button /&gt;") || strings.Contains(body, "onerror=alert") {
		t.Fatalf("unexpected TSX preview (%d): %s", code, body)
	}

	// 5. Reject traversal in preview query
	code, _, _ = httpDo(t, srv, http.MethodGet, "/api/code-components/preview?module=../../etc/passwd", nil, "")
	if code != 400 {
		t.Fatalf("expected 400 for preview traversal, got %d", code)
	}
}
