package main

import (
	"bytes"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func startSetupServer(t *testing.T) *server.RunningServer {
	t.Helper()
	dir := t.TempDir()
	store, err := server.OpenStore(filepath.Join(dir, "p.db"), server.OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	srv, err := server.StartHTTP(store, server.HTTPOptions{Host: "127.0.0.1", Port: 0,
		Login: &server.LoginOptions{KeysPath: filepath.Join(dir, "p.db.keys"), KDF: keystore.KDF{Alg: "argon2id", Time: 1, MemoryKiB: 64, Threads: 1}},
		Log:   func(string) {}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	return srv
}

func TestSetupLinkPrintsAOneTimeLink(t *testing.T) {
	srv := startSetupServer(t)
	var out, errOut bytes.Buffer
	client := &http.Client{Timeout: 5 * time.Second}
	if err := runSetupLink(setupLinkOptions{Port: srv.Port}, &out, &errOut, client); err != nil {
		t.Fatal(err)
	}
	link := strings.TrimSpace(out.String())
	if !strings.HasPrefix(link, "http://localhost:") || !strings.Contains(link, "/?setup=") || !strings.Contains(errOut.String(), "uma vez") {
		t.Fatalf("stdout %q stderr %q", link, errOut.String())
	}
	out.Reset()
	if err := runSetupLink(setupLinkOptions{Port: srv.Port, Open: "http://127.0.0.1:9999/"}, &out, &errOut, client); err != nil || !strings.HasPrefix(out.String(), "http://127.0.0.1:9999/?setup=") {
		t.Fatalf("--open: %v %q", err, out.String())
	}
	noRedirect := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := noRedirect.Get(strings.Replace(strings.TrimSpace(out.String()), "http://127.0.0.1:9999", srv.URL, 1))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	var claimed bool
	for _, c := range res.Cookies() {
		claimed = claimed || c.Name == server.SetupCookie && c.Value != ""
	}
	if res.StatusCode != http.StatusSeeOther || !claimed {
		t.Fatalf("opening the link: %d %v", res.StatusCode, res.Cookies())
	}
	if err := runSetupLink(setupLinkOptions{Port: srv.Port}, &out, &errOut, client); err == nil || !strings.Contains(err.Error(), "recusou") {
		t.Fatalf("second link while a setup is in progress: %v", err)
	}
}

func TestSetupLinkExplainsAServerWithoutLogin(t *testing.T) {
	dir := t.TempDir()
	store, err := server.OpenStore(filepath.Join(dir, "p.db"), server.OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	srv, err := server.StartHTTP(store, server.HTTPOptions{Host: "127.0.0.1", Port: 0, Log: func(string) {}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	var out, errOut bytes.Buffer
	if err := runSetupLink(setupLinkOptions{Port: srv.Port}, &out, &errOut, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "estado de autenticação") {
		t.Fatalf("without login: %v", err)
	}
	srv.Close()
	if err := runSetupLink(setupLinkOptions{Port: srv.Port}, &out, &errOut, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "está rodando") {
		t.Fatalf("no server: %v", err)
	}
}
