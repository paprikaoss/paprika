package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/keystore"
)

func TestWave4EncryptDatabasePermissions(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix permissions only")
	}
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "paprika.db")
	st, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	if err := os.Chmod(dbPath, 0o644); err != nil {
		t.Fatal(err)
	}
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	plain, err := EncryptDatabase(context.Background(), dbPath, key, time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{dbPath, plain} {
		info, err := os.Stat(p)
		if err != nil {
			t.Fatalf("stat %s: %v", p, err)
		}
		if got := info.Mode().Perm(); got != 0o600 {
			t.Errorf("%s mode = %04o, want 0600", filepath.Base(p), got)
		}
	}
}

func TestWave4KeystoreKDFCeiling(t *testing.T) {
	bad := []string{
		`{"format":"paprika-keystore/1","kdf":{"alg":"argon2id","time":3,"memoryKiB":1048576,"threads":4},"slots":[],"vault":{}}`,
		`{"format":"paprika-keystore/1","kdf":{"alg":"argon2id","time":32,"memoryKiB":65536,"threads":4},"slots":[],"vault":{}}`,
		`{"format":"paprika-keystore/1","kdf":{"alg":"argon2id","time":3,"memoryKiB":65536,"threads":32},"slots":[],"vault":{}}`,
	}
	for _, raw := range bad {
		if _, err := keystore.Parse([]byte(raw)); err == nil {
			t.Errorf("expected excessive KDF to fail: %s", raw)
		}
	}
}

func TestWave4WriteScreenshotSymlinkBeforeMkdir(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix symlinks only")
	}
	base := t.TempDir()
	shotDir := filepath.Join(base, "screenshots")
	outside := filepath.Join(base, "outside")
	if err := os.MkdirAll(shotDir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0o750); err != nil {
		t.Fatal(err)
	}
	escapeLink := filepath.Join(shotDir, "escape")
	if err := os.Symlink(outside, escapeLink); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PAPRIKA_SCREENSHOTS", shotDir)
	_, err := writeScreenshot(filepath.Join(base, "paprika.db"), "escape/newdir/shot.png", []byte("png"))
	if err == nil {
		t.Fatal("expected symlink escape to be rejected")
	}
	if _, statErr := os.Stat(filepath.Join(outside, "newdir")); !os.IsNotExist(statErr) {
		t.Fatal("writeScreenshot created a directory outside the screenshot root through a symlink")
	}
}

func TestWave4ReadImportFileNoOutsideExistenceOracle(t *testing.T) {
	base := t.TempDir()
	allowedDir := filepath.Join(base, "allowed")
	outsideDir := filepath.Join(base, "outside")
	if err := os.MkdirAll(allowedDir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outsideDir, 0o750); err != nil {
		t.Fatal(err)
	}
	existing := filepath.Join(outsideDir, "secret.png")
	missing := filepath.Join(outsideDir, "missing.png")
	if err := os.WriteFile(existing, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ImportDirsEnv, allowedDir)

	_, _, errExist := readImportFile(existing, 1024, tooLarge)
	_, _, errMiss := readImportFile(missing, 1024, tooLarge)
	if errExist == nil || errMiss == nil {
		t.Fatalf("expected both outside paths to fail: exist=%v miss=%v", errExist, errMiss)
	}
	if !strings.Contains(errExist.Error(), "outside the allowed directories") ||
		!strings.Contains(errMiss.Error(), "outside the allowed directories") {
		t.Fatalf("outside paths leaked existence: exist=%q miss=%q", errExist, errMiss)
	}
}

func TestWave4AllowedRequestIPv6AndOriginScheme(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://[2001:db8::1]:4777/", nil)
	req.Host = "[2001:db8::1]:4777"
	if !AllowedRequest(req, "2001:db8::1", 4777) {
		t.Fatal("expected bare IPv6 bindHost to match bracketed Host header")
	}

	for _, badOrigin := range []string{"javascript://localhost:4777/%0aalert(1)", "file://localhost:4777", "ftp://localhost:4777"} {
		r := httptest.NewRequest(http.MethodGet, "http://localhost:4777/", nil)
		r.Host = "localhost:4777"
		r.Header.Set("Origin", badOrigin)
		if AllowedRequest(r, "127.0.0.1", 4777) {
			t.Errorf("expected Origin %q to be rejected", badOrigin)
		}
	}
}

func TestWave4DesktopLogoutDoesNotAutoRelogin(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "paprika.db")
	st, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	ks, _, err := keystore.New("correct-horse-battery", keystore.KDF{Alg: "argon2id", Time: 1, MemoryKiB: 64, Threads: 1})
	if err != nil {
		t.Fatal(err)
	}
	vaultKey := ks.VaultKey()
	ksPath := dbPath + ".keys"
	if err := ks.Save(ksPath); err != nil {
		t.Fatal(err)
	}
	kc := &memKeychain{}
	lg := newLogin(st, LoginOptions{
		KeysPath: ksPath,
		Desktop: &DesktopOptions{
			Window:   "win-secret-token",
			Kind:     "test",
			Keychain: kc,
			Key:      vaultKey,
		},
	}, func(string) {})
	lg.startDesktop(vaultKey)

	gin.SetMode(gin.TestMode)
	r := gin.New()
	lg.routes(r)

	// 1. Desktop window gets a session automatically on /api/auth/state.
	w1 := httptest.NewRecorder()
	req1 := httptest.NewRequest(http.MethodGet, "/api/auth/state", nil)
	req1.AddCookie(&http.Cookie{Name: WindowCookie, Value: "win-secret-token"})
	r.ServeHTTP(w1, req1)
	var s1 map[string]any
	if err := json.Unmarshal(w1.Body.Bytes(), &s1); err != nil || s1["authenticated"] != true {
		t.Fatalf("expected desktop window to auto sign in before logout: %s", w1.Body.String())
	}
	var sessCookie *http.Cookie
	for _, c := range w1.Result().Cookies() {
		if c.Name == SessionCookie && c.Value != "" {
			sessCookie = c
		}
	}
	if sessCookie == nil {
		t.Fatal("expected session cookie to be issued")
	}

	// 2. Explicit logout from desktop window must prevent silent re-login on next /api/auth/state.
	w2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	req2.AddCookie(&http.Cookie{Name: WindowCookie, Value: "win-secret-token"})
	req2.AddCookie(sessCookie)
	r.ServeHTTP(w2, req2)
	if w2.Code != http.StatusOK {
		t.Fatalf("logout status = %d", w2.Code)
	}

	w3 := httptest.NewRecorder()
	req3 := httptest.NewRequest(http.MethodGet, "/api/auth/state", nil)
	req3.AddCookie(&http.Cookie{Name: WindowCookie, Value: "win-secret-token"})
	r.ServeHTTP(w3, req3)
	var s3 map[string]any
	if err := json.Unmarshal(w3.Body.Bytes(), &s3); err != nil {
		t.Fatal(err)
	}
	if s3["authenticated"] == true {
		t.Fatalf("desktop window silently re-authenticated after logout: %s", w3.Body.String())
	}
}

func TestWave4PanicSanitizedInHTTP500(t *testing.T) {
	gin.SetMode(gin.TestMode)
	e := &httpEnv{
		opts: HTTPOptions{Host: "127.0.0.1"},
		logf: func(string) {},
		port: 4777,
	}
	r := gin.New()
	r.Use(e.middleware())
	r.GET("/boom", func(c *gin.Context) {
		panic("sensitive-internal-pointer-0xdeadbeef")
	})

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:4777/boom", nil)
	req.Host = "127.0.0.1:4777"
	r.ServeHTTP(w, req)

	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", w.Code)
	}
	if strings.Contains(w.Body.String(), "0xdeadbeef") || strings.Contains(w.Body.String(), "sensitive-internal") {
		t.Fatalf("panic payload leaked in HTTP 500 response: %s", w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "internal server error") {
		t.Fatalf("expected generic error body, got: %s", w.Body.String())
	}
}

type memKeychain struct{}

func (m *memKeychain) Remember([]byte) error { return nil }
func (m *memKeychain) Forget() error         { return nil }
