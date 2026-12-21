package main

import (
	"net"
	"net/http"
	"strconv"
	"sync/atomic"
	"testing"
)

func TestParseHealthPort(t *testing.T) {
	cases := []struct {
		in   string
		want int
		ok   bool
	}{
		{"", 4777, true},
		{"4777", 4777, true},
		{"1", 1, true},
		{"65535", 65535, true},
		{"0", 0, false},
		{"65536", 0, false},
		{"-1", 0, false},
		{"abc", 0, false},
		{"4777x", 0, false},
	}
	for _, tc := range cases {
		got, ok := parseHealthPort(tc.in)
		if got != tc.want || ok != tc.ok {
			t.Errorf("parseHealthPort(%q) = (%d, %v), want (%d, %v)", tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

func TestIsHealthOKResponse(t *testing.T) {
	if !isHealthOKResponse([]byte("HTTP/1.1 200 OK")) {
		t.Fatal("expected HTTP/1.1 200 to pass")
	}
	if !isHealthOKResponse([]byte("HTTP/1.0 200")) {
		t.Fatal("expected HTTP/1.0 200 to pass")
	}
	for _, bad := range []string{"", "HTTP/1.1 500", "HTTP/1.1 20", "HTTP/2.0 200", "HTTP/1.x 200"} {
		if isHealthOKResponse([]byte(bad)) {
			t.Errorf("expected %q to fail", bad)
		}
	}
}

func TestProbeHealthLoopback(t *testing.T) {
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

	if !probeHealth(port) {
		t.Fatalf("expected probeHealth(%d) to succeed on 200", port)
	}
	status.Store(http.StatusServiceUnavailable)
	if probeHealth(port) {
		t.Fatalf("expected probeHealth(%d) to fail on 503", port)
	}
}
