package main

import (
	"bytes"
	"encoding/base32"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/totp"
)

func decodeTOTPSecret(t *testing.T, body map[string]any) []byte {
	t.Helper()
	enc, _ := body["secret"].(string)
	if enc == "" {
		t.Fatalf("missing TOTP secret in %v", body)
	}
	secret, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(enc)
	if err != nil || len(secret) != totp.SecretSize {
		t.Fatalf("decode TOTP secret: %v", err)
	}
	return secret
}

func nextTOTPCode(secret []byte, lastStep *int64) string {
	nowStep := totp.Step(time.Now())
	step := nowStep
	if *lastStep == 0 {
		step = nowStep - 1
	} else if *lastStep >= step {
		step = *lastStep + 1
	}
	for step > totp.Step(time.Now())+1 {
		time.Sleep(100 * time.Millisecond)
	}
	*lastStep = step
	return totp.Code(secret, step)
}

func TestCLILoginWithTOTPFirstRunPromptsAndReusesUntilLock(t *testing.T) {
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
	if status, body := owner.do("POST", "/api/workspaces", map[string]string{"name": "Segredo 2FA"}); status != 200 && status != 201 {
		t.Fatalf("create workspace: %d %v", status, body)
	}
	waitFile(t, backup.PubPath(db))
	waitFile(t, serveInfoPath(db))

	// Enable 2FA/TOTP on the running server (uses step - 1).
	status, setupBody := owner.do("POST", "/api/auth/2fa/setup", nil)
	if status != 200 {
		t.Fatalf("2fa setup: %d %v", status, setupBody)
	}
	secret := decodeTOTPSecret(t, setupBody)
	var lastStep int64
	if status, body := owner.do("POST", "/api/auth/2fa/enable", map[string]string{
		"code": nextTOTPCode(secret, &lastStep),
	}); status != 200 {
		t.Fatalf("2fa enable: %d %v", status, body)
	}

	outDir := filepath.Join(dir, "backups")

	// First CLI execution with password ONLY must fail because 2FA is active.
	if err := runBackup(backupOptions{DB: db, To: outDir, KeepDaily: 7, KeepWeekly: 4}, strings.NewReader(ownerPassword+"\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("backup without 2FA should fail, got: %v", err)
	}

	// First CLI execution with password + wrong 2FA code must fail.
	if err := runBackup(backupOptions{DB: db, To: outDir, KeepDaily: 7, KeepWeekly: 4}, strings.NewReader(ownerPassword+"\n000000\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("backup with wrong 2FA should fail, got: %v", err)
	}

	// First CLI execution with password + valid 2FA succeeds (uses step) and establishes the CLI session.
	var errOut bytes.Buffer
	if err := runBackup(backupOptions{DB: db, To: outDir, KeepDaily: 7, KeepWeekly: 4}, strings.NewReader(ownerPassword+"\n"+nextTOTPCode(secret, &lastStep)+"\n"), &errOut); err != nil {
		t.Fatalf("first backup with password + 2FA: %v", err)
	}
	sessInfo, err := os.Lstat(cliSessionPath(db))
	if err != nil {
		t.Fatalf("expected CLI session file %s: %v", cliSessionPath(db), err)
	}
	if runtime.GOOS != "windows" && sessInfo.Mode().Perm() != 0o600 {
		t.Fatalf("CLI session file mode = %o, want 0600", sessInfo.Mode().Perm())
	}

	// Subsequent CLI executions reuse the session with ZERO prompts (empty stdin).
	conn, err := openKeyed(db, strings.NewReader(""), io.Discard)
	if err != nil {
		t.Fatalf("second CLI run (openKeyed) should reuse session without prompting: %v", err)
	}
	docs, err := server.ListDocuments(conn)
	conn.Close()
	if err != nil {
		t.Fatal(err)
	}
	rawDocs, _ := json.Marshal(docs)
	if !strings.Contains(string(rawDocs), "Segredo 2FA") {
		t.Fatalf("unexpected docs: %s", rawDocs)
	}

	var exportedKey bytes.Buffer
	if err := runExportKey(exportKeyOptions{DB: db}, strings.NewReader(""), &exportedKey, io.Discard); err != nil {
		t.Fatalf("export-key should reuse session without prompting: %v", err)
	}
	if !strings.Contains(exportedKey.String(), "AGE-SECRET-KEY-PQ-1") {
		t.Fatalf("export-key output = %q", exportedKey.String())
	}

	// Open-mode session file is rejected and removed.
	if runtime.GOOS != "windows" {
		savedToken, _ := os.ReadFile(cliSessionPath(db))
		if err := os.Chmod(cliSessionPath(db), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, ok := readCLISession(db); ok {
			t.Fatal("readCLISession accepted 0644 file")
		}
		if _, err := os.Stat(cliSessionPath(db)); !os.IsNotExist(err) {
			t.Fatalf("open-mode session file should be removed: %v", err)
		}
		if err := writeCLISession(db, strings.TrimSpace(string(savedToken))); err != nil {
			t.Fatal(err)
		}
	}

	// Lock the server: CLI session is invalidated immediately.
	if status, body := owner.do("POST", "/api/auth/lock", nil); status != 200 {
		t.Fatalf("lock: %d %v", status, body)
	}
	if _, err := os.Stat(cliSessionPath(db)); !os.IsNotExist(err) {
		t.Fatalf("lock should clean up CLI session file: %v", err)
	}
	if _, err := openKeyed(db, strings.NewReader(""), io.Discard); err == nil {
		t.Fatal("CLI succeeded with empty stdin while server is locked")
	}

	// Restart the server cleanly: fresh server has no CLI session until password + 2FA is entered.
	s.stop()
	if _, err := os.Stat(serveInfoPath(db)); !os.IsNotExist(err) {
		t.Fatalf("shutdown should remove %s: %v", serveInfoPath(db), err)
	}

	// Offline CLI (no running server) still enforces 2FA on openKeyed, key-file, and password restore.
	origNow := cliNow
	t.Cleanup(func() { cliNow = origNow })
	fixed := time.Date(2026, 12, 16, 21, 0, 0, 0, time.UTC)
	cliNow = func() time.Time { return fixed }
	offlineCode := totp.Code(secret, totp.Step(fixed))

	if _, err := openKeyed(db, strings.NewReader(ownerPassword+"\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("offline openKeyed without 2FA should fail: %v", err)
	}
	if _, err := openKeyed(db, strings.NewReader(ownerPassword+"\n000000\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("offline openKeyed with wrong 2FA should fail: %v", err)
	}
	conn, err = openKeyed(db, strings.NewReader(ownerPassword+"\n"+offlineCode+"\n"), io.Discard)
	if err != nil {
		t.Fatalf("offline openKeyed with password + 2FA: %v", err)
	}
	conn.Close()

	kf := filepath.Join(t.TempDir(), "vault.key")
	if err := runKeyFile(keyFileOptions{DB: db, Out: kf}, strings.NewReader(ownerPassword+"\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("key-file without 2FA should fail: %v", err)
	}
	if err := runKeyFile(keyFileOptions{DB: db, Out: kf}, strings.NewReader(ownerPassword+"\n"+offlineCode+"\n"), io.Discard); err != nil {
		t.Fatalf("key-file with password + 2FA: %v", err)
	}

	archives, err := backup.List(outDir)
	if err != nil || len(archives) == 0 {
		t.Fatalf("backup list: %v %v", archives, err)
	}
	if err := runRestore(restoreOptions{DB: filepath.Join(t.TempDir(), "r1.db"), File: archives[0].Path}, strings.NewReader(ownerPassword+"\n"), io.Discard); err == nil || !strings.Contains(err.Error(), "dois fatores") {
		t.Fatalf("restore with password without 2FA should fail: %v", err)
	}
	if err := runRestore(restoreOptions{DB: filepath.Join(t.TempDir(), "r2.db"), File: archives[0].Path}, strings.NewReader(ownerPassword+"\n"+offlineCode+"\n"), io.Discard); err != nil {
		t.Fatalf("restore with password + 2FA: %v", err)
	}
	if err := runRestore(restoreOptions{DB: filepath.Join(t.TempDir(), "r3.db"), File: archives[0].Path}, strings.NewReader(codes[1].(string)+"\n"), io.Discard); err != nil {
		t.Fatalf("restore with recovery code (no 2FA): %v", err)
	}

	// Start a fresh server instance, unlock it, and verify a stale session file is rejected
	// until the first CLI run re-authenticates with password + 2FA.
	cliNow = origNow
	s2 := serveHelper(t, db)
	waitFile(t, serveInfoPath(db))
	c2 := &client{t: t, base: s2.base, cookies: map[string]string{}}
	var freshStep int64
	if status, body := c2.do("POST", "/api/auth/unlock", map[string]string{
		"password": ownerPassword,
		"totp":     nextTOTPCode(secret, &freshStep),
	}); status != 200 {
		t.Fatalf("unlock after restart: %d %v", status, body)
	}
	if err := writeCLISession(db, "stale-token-from-previous-run"); err != nil {
		t.Fatal(err)
	}
	if _, err := openKeyed(db, strings.NewReader(""), io.Discard); err == nil {
		t.Fatal("stale session token after restart should fail")
	}
	conn, err = openKeyed(db, strings.NewReader(ownerPassword+"\n"+nextTOTPCode(secret, &freshStep)+"\n"), io.Discard)
	if err != nil {
		t.Fatalf("first CLI run after restart with password + 2FA: %v", err)
	}
	conn.Close()
	conn, err = openKeyed(db, strings.NewReader(""), io.Discard)
	if err != nil {
		t.Fatalf("second CLI run after restart should reuse session: %v", err)
	}
	conn.Close()
}

func TestCLILockUnlockCycleAndLibRotateReuseWithFakeClock(t *testing.T) {
	fixedEnv(t)
	home := t.TempDir()
	db := filepath.Join(home, "paprika.db")
	_ = publishLibrary(t, db)

	const password = "correct horse battery"
	ks, _, err := keystore.New(password, keystore.KDF{Alg: "argon2id", Time: 1, MemoryKiB: 64, Threads: 1})
	if err != nil {
		t.Fatal(err)
	}
	secret := totp.NewSecret()
	ks.SetKey(server.TOTPKey, secret)
	if err := ks.Save(db + ".keys"); err != nil {
		t.Fatal(err)
	}
	if _, err := libpkg.EnsureVaultKey(keystoreVault{ks, db + ".keys"}, db+libpkg.KeySuffix); err != nil {
		t.Fatal(err)
	}

	var (
		clockMu sync.Mutex
		now     = time.Date(2026, 12, 16, 20, 0, 0, 0, time.UTC)
	)
	getNow := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	store, err := server.OpenStore(db, server.OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	srv, err := server.StartHTTP(store, server.HTTPOptions{
		Host: "127.0.0.1",
		Port: 0,
		Login: &server.LoginOptions{
			KeysPath: db + ".keys",
			KDF:      keystore.KDF{Alg: "argon2id", Time: 1, MemoryKiB: 64, Threads: 1},
			Now:      getNow,
		},
		Log: func(string) {},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	writeServeInfo(db, srv.Port)
	t.Cleanup(func() { removeServeInfo(db) })

	owner := &client{t: t, base: srv.URL, cookies: map[string]string{}}
	if st, body := owner.do("POST", "/api/auth/unlock", map[string]string{
		"password": password, "totp": totp.Code(secret, totp.Step(getNow())),
	}); st != http.StatusOK {
		t.Fatalf("unlock: %d %v", st, body)
	}

	httpClient := &http.Client{Timeout: 5 * time.Second}
	var out, errOut bytes.Buffer

	// First lib rotate-key requires password + 2FA and establishes the CLI session.
	advance(time.Minute)
	if err := runLibRotate(libRotateOptions{DB: db, Port: srv.Port}, strings.NewReader(password+"\n"+totp.Code(secret, totp.Step(getNow()))+"\n"), &out, &errOut, httpClient); err != nil {
		t.Fatalf("first lib rotate-key with 2FA: %v", err)
	}
	firstNew := strings.TrimSpace(out.String())

	// Second lib rotate-key reuses the CLI session with empty stdin.
	out.Reset()
	errOut.Reset()
	if err := runLibRotate(libRotateOptions{DB: db, Port: srv.Port}, strings.NewReader(""), &out, &errOut, httpClient); err != nil {
		t.Fatalf("second lib rotate-key should reuse CLI session: %v", err)
	}
	if strings.TrimSpace(out.String()) == firstNew {
		t.Fatalf("expected rotated fingerprint, got same %q", firstNew)
	}

	// Lock then unlock again: old CLI session is gone, empty stdin fails, password + 2FA re-establishes it.
	if st, body := owner.do("POST", "/api/auth/lock", nil); st != http.StatusOK {
		t.Fatalf("lock: %d %v", st, body)
	}
	advance(time.Minute)
	if st, body := owner.do("POST", "/api/auth/unlock", map[string]string{
		"password": password, "totp": totp.Code(secret, totp.Step(getNow())),
	}); st != http.StatusOK {
		t.Fatalf("re-unlock: %d %v", st, body)
	}
	out.Reset()
	errOut.Reset()
	if err := runLibRotate(libRotateOptions{DB: db, Port: srv.Port}, strings.NewReader(""), &out, &errOut, httpClient); err == nil {
		t.Fatal("lib rotate-key should require password + 2FA again after lock/unlock")
	}
	advance(time.Minute)
	if err := runLibRotate(libRotateOptions{DB: db, Port: srv.Port}, strings.NewReader(password+"\n"+totp.Code(secret, totp.Step(getNow()))+"\n"), &out, &errOut, httpClient); err != nil {
		t.Fatalf("lib rotate-key re-auth after lock/unlock: %v", err)
	}
}
