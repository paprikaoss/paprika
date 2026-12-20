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
	"regexp"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

func TestStopOnEOFStopsWhenStdinCloses(t *testing.T) {
	r, w := io.Pipe()
	stopped := make(chan struct{})
	go stopOnEOF(r, func() { close(stopped) })
	if _, err := w.Write([]byte("ignored\n")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
		t.Fatal("stopped before stdin closed")
	case <-time.After(20 * time.Millisecond):
	}
	_ = w.Close()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("did not stop after stdin closed")
	}
}

func TestExitOnStdinCloseFlag(t *testing.T) {
	var got serveOptions
	root := newRootCmd(handlers{serve: func(o serveOptions) error { got = o; return nil }})
	root.SetArgs([]string{"serve", "--exit-on-stdin-close"})
	if err := root.Execute(); err != nil {
		t.Fatal(err)
	}
	if !got.ExitOnStdin {
		t.Errorf("--exit-on-stdin-close not set: %+v", got)
	}
}

func TestServeExitsCleanlyWhenParentPipesClose(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_SERVE") == "1" {
		os.Exit(execute([]string{"serve", "--exit-on-stdin-close", "--port", "0", "--db", os.Getenv("PAPRIKA_HELPER_DB")}, os.Stdout, os.Stderr))
	}
	db := filepath.Join(t.TempDir(), "p.db")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeExitsCleanlyWhenParentPipesClose$")
	cmd.Env = append(os.Environ(), "PAPRIKA_HELPER_SERVE=1", "PAPRIKA_HELPER_DB="+db)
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
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		if strings.Contains(lines.Text(), "canvas: ") {
			break
		}
	}
	_ = stderr.Close()
	_ = stdin.Close()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("server did not exit cleanly: %v", err)
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("server still running 10 s after its stdin closed")
	}
	if _, err := os.Stat(db + "-wal"); err == nil {
		t.Error("WAL file left behind: the database was not closed")
	}
}

func TestServeCheckpointsWALWhenStoppedDuringBackup(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_SERVE_BACKUP") == "1" {
		os.Exit(execute([]string{
			"serve",
			"--port", "0",
			"--db", os.Getenv("PAPRIKA_HELPER_DB"),
			"--backup-to", os.Getenv("PAPRIKA_HELPER_BACKUP_DIR"),
			"--backup-every", "1h",
		}, os.Stdout, os.Stderr))
	}
	dir := t.TempDir()
	db := filepath.Join(dir, "p.db")
	backupDir := filepath.Join(dir, "backups")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeCheckpointsWALWhenStoppedDuringBackup$")
	cmd.Env = append(os.Environ(),
		"PAPRIKA_HELPER_SERVE_BACKUP=1",
		"PAPRIKA_HELPER_DB="+db,
		"PAPRIKA_HELPER_BACKUP_DIR="+backupDir,
	)
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	urlRe := regexp.MustCompile(`canvas: (http://[^\s]+)`)
	var baseURL string
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		if m := urlRe.FindStringSubmatch(lines.Text()); len(m) == 2 {
			baseURL = m[1]
			break
		}
	}
	if baseURL == "" {
		_ = cmd.Process.Kill()
		t.Fatal("server did not print canvas URL")
	}
	var logMu sync.Mutex
	var serverLog bytes.Buffer
	logDone := make(chan struct{})
	go func() {
		defer close(logDone)
		for lines.Scan() {
			logMu.Lock()
			serverLog.WriteString(lines.Text())
			serverLog.WriteByte('\n')
			logMu.Unlock()
		}
	}()

	client := &http.Client{Timeout: 5 * time.Second}
	home, err := client.Get(baseURL + "/")
	if err != nil {
		t.Fatal(err)
	}
	var setupCookie string
	for _, c := range home.Cookies() {
		if c.Name == "paprika_setup" {
			setupCookie = c.Name + "=" + c.Value
		}
	}
	_ = home.Body.Close()
	if setupCookie == "" {
		t.Fatal("missing paprika_setup cookie")
	}
	post := func(path, cookie, body string) *http.Response {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, baseURL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode >= 300 {
			raw, _ := io.ReadAll(res.Body)
			_ = res.Body.Close()
			t.Fatalf("POST %s -> %d: %s", path, res.StatusCode, string(raw))
		}
		return res
	}
	setupRes := post("/api/auth/setup", setupCookie, `{"name":"Owner","password":"test-password-1234"}`)
	var setupBody struct {
		Codes []string `json:"codes"`
	}
	if err := json.NewDecoder(setupRes.Body).Decode(&setupBody); err != nil {
		t.Fatal(err)
	}
	_ = setupRes.Body.Close()
	confirmRes := post("/api/auth/setup/confirm", setupCookie, `{"code":"`+setupBody.Codes[0]+`"}`)
	var sessionCookie string
	for _, c := range confirmRes.Cookies() {
		if c.Name == "paprika_session" {
			sessionCookie = c.Name + "=" + c.Value
		}
	}
	_ = confirmRes.Body.Close()
	agentRes := post("/api/auth/agents", sessionCookie, `{"name":"ci","scope":"editor"}`)
	_ = agentRes.Body.Close()

	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("server did not exit cleanly: %v", err)
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("server did not stop within 10s after SIGTERM")
	}
	<-logDone
	if _, err := os.Stat(db + "-wal"); err == nil {
		logMu.Lock()
		out := serverLog.String()
		logMu.Unlock()
		t.Errorf("WAL file left behind after shutdown while backup schedule was active\nserver stderr:\n%s", out)
	}
}

func TestShutdownStopsWorkersConcurrently(t *testing.T) {
	entered := make(chan struct{}, 2)
	release := make(chan struct{})
	block := func() {
		entered <- struct{}{}
		<-release
	}
	r := &serverRun{
		exploreStop:    block,
		federationStop: block,
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		r.shutdown()
	}()
	deadline := time.After(2 * time.Second)
	for range 2 {
		select {
		case <-entered:
		case <-deadline:
			close(release)
			t.Fatal("shutdown did not stop workers concurrently")
		}
	}
	close(release)
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("shutdown did not return after workers released")
	}
}
