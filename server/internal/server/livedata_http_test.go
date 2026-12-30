package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestNormalizeLiveDataURL(t *testing.T) {
	u, err := normalizeLiveDataURL("https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMd/edit#gid=123")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got, want := u.String(), "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMd/export?format=csv&gid=123"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if _, err := normalizeLiveDataURL("file:///etc/passwd"); err == nil {
		t.Fatalf("expected file:// URL to be rejected")
	}
}

func TestIsBlockedLiveDataIP(t *testing.T) {
	// Metadata & link-local are always blocked, even when allowLocal is true.
	for _, s := range []string{"169.254.169.254", "fe80::1", "fd00:ec2::254", "0.0.0.0"} {
		ip := netip.MustParseAddr(s)
		if !isBlockedLiveDataIP(ip, false) || !isBlockedLiveDataIP(ip, true) {
			t.Fatalf("expected %s to always be blocked", s)
		}
	}
	// Loopback/private blocked by default, permitted with allowLocal=true.
	for _, s := range []string{"127.0.0.1", "::1", "10.0.0.5", "192.168.1.10"} {
		ip := netip.MustParseAddr(s)
		if !isBlockedLiveDataIP(ip, false) {
			t.Fatalf("expected %s to be blocked when allowLocal=false", s)
		}
		if isBlockedLiveDataIP(ip, true) {
			t.Fatalf("expected %s to be allowed when allowLocal=true", s)
		}
	}
	// Public IPs allowed.
	if isBlockedLiveDataIP(netip.MustParseAddr("93.184.216.34"), false) {
		t.Fatalf("expected public IP to be allowed")
	}
}

func TestLiveDataFetchEndpoint(t *testing.T) {
	var seenAuth string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		if r.URL.Path == "/huge" {
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write(bytes.Repeat([]byte("a"), liveDataMaxBytes+100))
			return
		}
		if r.URL.Path == "/fail" {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"title":"Espresso","price":"$18"}]`))
	}))
	defer upstream.Close()

	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	post := func(payload map[string]any) (int, string) {
		t.Helper()
		b, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		code, body, _ := httpDo(t, srv, http.MethodPost, "/api/live-data/fetch", map[string]string{"Content-Type": "application/json"}, string(b))
		return code, body
	}

	// 1. Blocked by default because upstream is on 127.0.0.1.
	code, body := post(map[string]any{"url": upstream.URL + "/items"})
	if code != 502 {
		t.Fatalf("expected 502 for blocked loopback URL without allowLocal, got %d (%s)", code, body)
	}
	if !strings.Contains(body, "Allow local URLs") {
		t.Fatalf("expected actionable allowLocal hint, got %s", body)
	}

	// 2. Allowed with allowLocal=true and custom Authorization header.
	code, body = post(map[string]any{
		"url":        upstream.URL + "/items",
		"allowLocal": true,
		"headers":    map[string]any{"Authorization": "Bearer secret-token"},
	})
	if code != 200 {
		t.Fatalf("expected 200 with allowLocal=true, got %d (%s)", code, body)
	}
	if seenAuth != "Bearer secret-token" {
		t.Fatalf("expected Authorization header forwarded, got %q", seenAuth)
	}
	var payload struct {
		Body        string `json:"body"`
		ContentType string `json:"contentType"`
		Status      int    `json:"status"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		t.Fatalf("invalid JSON response: %v", err)
	}
	if payload.Status != 200 || !strings.Contains(payload.Body, "Espresso") {
		t.Fatalf("unexpected payload: %+v", payload)
	}

	// 3. Rejects oversized bodies (> 2 MiB) with 413.
	code, _ = post(map[string]any{"url": upstream.URL + "/huge", "allowLocal": true})
	if code != 413 {
		t.Fatalf("expected 413 for >2MiB body, got %d", code)
	}

	// 4. Rejects non-2xx upstream with 502.
	code, _ = post(map[string]any{"url": upstream.URL + "/fail", "allowLocal": true})
	if code != 502 {
		t.Fatalf("expected 502 for upstream 500, got %d", code)
	}

	// 5. Rejects file:// scheme with 400.
	code, _ = post(map[string]any{"url": "file:///etc/passwd", "allowLocal": true})
	if code != 400 {
		t.Fatalf("expected 400 for file:// scheme, got %d", code)
	}

	// 6. Rejects GET method with 405.
	code, _, _ = httpDo(t, srv, http.MethodGet, "/api/live-data/fetch", nil, "")
	if code != 405 {
		t.Fatalf("expected 405 for GET, got %d", code)
	}
}
