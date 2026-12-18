package main

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestServeAcceptsDesktopHelloOnFirstStdinLine(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_DESKTOP_STDIN") == "1" {
		os.Exit(execute([]string{"serve", "--desktop-stdin", "--exit-on-stdin-close", "--port", "0", "--db", os.Getenv("PAPRIKA_HELPER_DB")}, os.Stdout, os.Stderr))
	}
	db := filepath.Join(t.TempDir(), "p.db")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeAcceptsDesktopHelloOnFirstStdinLine$")
	cmd.Env = append(os.Environ(), "PAPRIKA_HELPER_DESKTOP_STDIN=1", "PAPRIKA_HELPER_DB="+db)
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
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	windowID := strings.Repeat("w", 32)
	line, _ := json.Marshal(desktopHello{Window: windowID, Keychain: "none"})
	if _, err := stdin.Write(append(line, '\n')); err != nil {
		t.Fatal(err)
	}
	base := ""
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		text := lines.Text()
		if strings.Contains(text, windowID) {
			t.Fatalf("the desktop secret reached the log: %q", text)
		}
		if _, rest, ok := strings.Cut(text, "canvas: "); ok {
			base = strings.Fields(rest)[0]
			break
		}
	}
	go func() { _, _ = io.Copy(io.Discard, stderr) }()
	if base == "" {
		t.Fatal("server did not start")
	}
	res, err := http.Get(base + "/api/document")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusLocked {
		t.Errorf("without setup: got %d, want 423", res.StatusCode)
	}
	_ = stdin.Close()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("server did not exit cleanly: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("server still running after its stdin closed")
	}
}

func TestServeRejectsDesktopStdinCombinedWithKeyFile(t *testing.T) {
	var stderr strings.Builder
	code := execute([]string{"serve", "--desktop-stdin", "--key-file", "/tmp/k", "--port", "0", "--db", filepath.Join(t.TempDir(), "p.db")}, io.Discard, &stderr)
	if code == 0 || !strings.Contains(stderr.String(), "--desktop-stdin") {
		t.Fatalf("exit %d: %s", code, stderr.String())
	}
}
