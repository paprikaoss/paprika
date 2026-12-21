package main

import (
	"bytes"
	"net"
	"net/http"
	"strconv"
	"sync/atomic"
	"testing"
)

func TestHealthCLIExecution(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ln.Close() }()

	port := ln.Addr().(*net.TCPAddr).Port
	wantHost := "localhost:" + strconv.Itoa(port)
	var status atomic.Int32
	status.Store(http.StatusOK)

	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/health" || r.Host != wantHost {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.WriteHeader(int(status.Load()))
	})}
	go func() { _ = srv.Serve(ln) }()
	defer func() { _ = srv.Close() }()

	portStr := strconv.Itoa(port)
	for _, tc := range []struct {
		name string
		env  string
		args []string
	}{
		{"positional", "", []string{"health", portStr}},
		{"flag", "", []string{"health", "--port", portStr}},
		{"env", portStr, []string{"health"}},
		{"positional overrides env", "1", []string{"health", portStr}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PAPRIKA_HEALTH_PORT", tc.env)
			var out, errOut bytes.Buffer
			if code := execute(tc.args, &out, &errOut); code != 0 {
				t.Fatalf("execute(%v) = %d, stderr=%q", tc.args, code, errOut.String())
			}
		})
	}

	status.Store(http.StatusServiceUnavailable)
	var out, errOut bytes.Buffer
	if code := execute([]string{"health", portStr}, &out, &errOut); code != 1 {
		t.Fatalf("execute on 503 = %d, want 1", code)
	}
}

func TestHealthCLIValidation(t *testing.T) {
	cases := []struct {
		name string
		env  string
		args []string
		want int
	}{
		{"invalid positional port", "", []string{"health", "abc"}, 2},
		{"port zero positional", "", []string{"health", "0"}, 2},
		{"port zero flag", "", []string{"health", "--port", "0"}, 2},
		{"port out of range", "", []string{"health", "--port", "70000"}, 2},
		{"invalid env port", "notaport", []string{"health"}, 2},
		{"too many args", "", []string{"health", "4777", "4778"}, 2},
		{"flag and positional conflict", "", []string{"health", "--port", "4777", "4777"}, 2},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PAPRIKA_HEALTH_PORT", tc.env)
			var out, errOut bytes.Buffer
			if got := execute(tc.args, &out, &errOut); got != tc.want {
				t.Errorf("execute(%v) = %d, want %d (stderr=%q)", tc.args, got, tc.want, errOut.String())
			}
		})
	}
}
