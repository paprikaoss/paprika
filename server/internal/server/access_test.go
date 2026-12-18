package server

import (
	"crypto/tls"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func noRedirect() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func request(t *testing.T, method, url string, header map[string]string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := noRedirect().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func TestLoopbackRemoteAndCookieSecure(t *testing.T) {
	cases := []struct {
		name     string
		mutate   func(*http.Request)
		loopback bool
		secure   bool
	}{
		{name: "loopback plain HTTP", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000" }, loopback: true, secure: false},
		{name: "ipv6 loopback plain HTTP", mutate: func(r *http.Request) { r.RemoteAddr = "[::1]:5000" }, loopback: true, secure: false},
		{name: "loopback with TLS", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.TLS = &tls.ConnectionState{} }, loopback: true, secure: true},
		{name: "proxied X-Forwarded-For", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.Header.Set("X-Forwarded-For", "203.0.113.9") }, loopback: false, secure: true},
		{name: "proxied X-Forwarded-Proto https", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.Header.Set("X-Forwarded-Proto", "https") }, loopback: true, secure: true},
		{name: "docker bridge remote", mutate: func(r *http.Request) { r.RemoteAddr = "172.17.0.1:5000" }, loopback: false, secure: true},
		{name: "remote LAN client", mutate: func(r *http.Request) { r.RemoteAddr = "192.0.2.10:5000" }, loopback: false, secure: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/", nil)
			tc.mutate(r)
			if got := loopbackRemote(r); got != tc.loopback {
				t.Fatalf("loopbackRemote = %v, want %v", got, tc.loopback)
			}
			if got := cookieSecure(r); got != tc.secure {
				t.Fatalf("cookieSecure = %v, want %v", got, tc.secure)
			}
		})
	}
}
