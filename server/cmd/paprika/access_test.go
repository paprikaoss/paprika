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
	"time"
)

func TestCheckExposure(t *testing.T) {
	t.Setenv("PAPRIKA_BIND_INTERNAL", "")
	cases := []struct {
		host, token string
		insecure    bool
		ok          bool
	}{
		{"127.0.0.1", "", false, true},
		{"localhost", "", false, true},
		{"::1", "", false, true},
		{"0.0.0.0", "", false, false},
		{"192.168.0.10", "", false, false},
		{"0.0.0.0", "x", false, true},
		{"0.0.0.0", "", true, true},
	}
	for _, c := range cases {
		err := checkExposure(c.host, c.token, c.insecure)
		if (err == nil) != c.ok {
			t.Errorf("%+v: %v", c, err)
		}
		if err != nil && strings.Contains(err.Error(), "x") && c.token != "" {
			t.Errorf("the error carries the token: %v", err)
		}
	}
	t.Setenv("PAPRIKA_BIND_INTERNAL", "1")
	if err := checkExposure("0.0.0.0", "", false); err != nil {
		t.Errorf("the image's internal bind was refused: %v", err)
	}
}

func TestEnvToken(t *testing.T) {
	for _, c := range []struct{ token, want string }{
		{"", ""},
		{"a", "a"},
		{" a ", "a"},
	} {
		t.Setenv("PAPRIKA_TOKEN", c.token)
		if got := envToken(); got != c.want {
			t.Errorf("%+v: %q", c, got)
		}
	}
}

func TestReadTokenLine(t *testing.T) {
	r := bufio.NewReader(strings.NewReader("s3cret\nrest"))
	if got, err := readTokenLine(r); err != nil || got != "s3cret" {
		t.Fatalf("%q %v", got, err)
	}
	rest, _ := r.ReadString('\n')
	if rest != "rest" {
		t.Fatalf("the reader lost what followed the token: %q", rest)
	}
	for _, in := range []string{"", "\n", "   \n"} {
		if _, err := readTokenLine(bufio.NewReader(strings.NewReader(in))); err == nil {
			t.Errorf("%q: empty token accepted", in)
		}
	}
	if got, err := readTokenLine(bufio.NewReader(strings.NewReader("only"))); err != nil || got != "only" {
		t.Errorf("token without newline: %q %v", got, err)
	}
}

func TestServeTakesTheTokenFromStdin(t *testing.T) {
	if os.Getenv("PAPRIKA_HELPER_TOKEN_STDIN") == "1" {
		os.Exit(execute([]string{"serve", "--token-stdin", "--exit-on-stdin-close", "--port", "0", "--db", os.Getenv("PAPRIKA_HELPER_DB")}, os.Stdout, os.Stderr))
	}
	db := filepath.Join(t.TempDir(), "p.db")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeTakesTheTokenFromStdin$")
	cmd.Env = append(os.Environ(), "PAPRIKA_HELPER_TOKEN_STDIN=1", "PAPRIKA_HELPER_DB="+db, "PAPRIKA_TOKEN=")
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
	if _, err := io.WriteString(stdin, "from-stdin\n"); err != nil {
		t.Fatal(err)
	}
	base := ""
	lines := bufio.NewScanner(stderr)
	for lines.Scan() {
		line := lines.Text()
		if strings.Contains(line, "from-stdin") {
			t.Fatalf("the token reached the log: %q", line)
		}
		if _, rest, ok := strings.Cut(line, "canvas: "); ok {
			base = strings.Fields(rest)[0]
			break
		}
	}
	go func() { _, _ = io.Copy(io.Discard, stderr) }()
	if base == "" {
		t.Fatal("server did not start")
	}
	get := func(auth string) int {
		req, _ := http.NewRequest("GET", base+"/api/document", nil)
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if code := get(""); code != 401 {
		t.Errorf("without credential: %d", code)
	}
	if code := get("Bearer from-stdin"); code != 200 {
		t.Errorf("with the stdin token: %d", code)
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

func TestServeRefusesAnExposedBindWithoutToken(t *testing.T) {
	t.Setenv("PAPRIKA_TOKEN", "")
	t.Setenv("PAPRIKA_BIND_INTERNAL", "")
	var stderr strings.Builder
	code := execute([]string{"serve", "--host", "0.0.0.0", "--port", "0", "--db", filepath.Join(t.TempDir(), "p.db")}, io.Discard, &stderr)
	if code == 0 || !strings.Contains(stderr.String(), "PAPRIKA_TOKEN") {
		t.Fatalf("exit %d: %s", code, stderr.String())
	}
}
