package server

import (
	"crypto/tls"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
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

func accessCookie(res *http.Response) string {
	for _, c := range res.Cookies() {
		if c.Name == AccessCookie {
			return c.Value
		}
	}
	return ""
}

func startGuarded(t *testing.T) *RunningServer {
	t.Helper()
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, AccessToken: "s3cret"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	return srv
}

func TestAccessTokenGuardsEveryAPISurface(t *testing.T) {
	srv := startGuarded(t)
	for _, path := range []string{"/api/document", "/api/workspaces", "/api/team", "/api/version", "/api/backup/status", "/ws"} {
		res, _ := request(t, "GET", srv.URL+path, nil)
		if res.StatusCode != 401 || res.Header.Get("WWW-Authenticate") == "" {
			t.Errorf("%s without credential: %d", path, res.StatusCode)
		}
		if accessCookie(res) != "" {
			t.Errorf("%s handed out the browser cookie", path)
		}
		res, _ = request(t, "GET", srv.URL+path, map[string]string{"Authorization": "Bearer nope"})
		if res.StatusCode != 401 {
			t.Errorf("%s with a wrong token: %d", path, res.StatusCode)
		}
	}
	res, _ := request(t, "GET", srv.URL+"/api/document", map[string]string{"Authorization": "Bearer s3cret"})
	if res.StatusCode != 200 {
		t.Fatalf("bearer on /api/document: %d", res.StatusCode)
	}
	res, body := request(t, "GET", srv.URL+"/api/health", nil)
	if res.StatusCode != 200 || strings.Contains(body, "file") {
		t.Fatalf("/api/health without credential must answer only ok: %d %s", res.StatusCode, body)
	}
	_, body = request(t, "GET", srv.URL+"/api/health", map[string]string{"Authorization": "Bearer s3cret"})
	if !strings.Contains(body, "file") {
		t.Fatalf("/api/health with credential lost its details: %s", body)
	}
}

func TestAccessLinkSetsTheCookieAndDropsTheToken(t *testing.T) {
	srv := startGuarded(t)
	res, _ := request(t, "GET", srv.URL+"/w/abc?token=nope&x=1", nil)
	if res.StatusCode != 401 || accessCookie(res) != "" {
		t.Fatalf("wrong token in the link: %d", res.StatusCode)
	}
	res, _ = request(t, "GET", srv.URL+"/w/abc?token=s3cret&x=1", nil)
	cookie := accessCookie(res)
	if res.StatusCode != http.StatusSeeOther || cookie == "" || res.Header.Get("Location") != "/w/abc?x=1" {
		t.Fatalf("link: %d %q %q", res.StatusCode, res.Header.Get("Location"), cookie)
	}
	if strings.Contains(cookie, "s3cret") {
		t.Fatal("the cookie carries the token itself")
	}
	res, _ = request(t, "GET", srv.URL+"/api/document", map[string]string{"Cookie": AccessCookie + "=" + cookie})
	if res.StatusCode != 200 {
		t.Fatalf("cookie on /api/document: %d", res.StatusCode)
	}
	res, body := request(t, "GET", srv.URL+"/", nil)
	if res.StatusCode != 401 || !strings.Contains(body, "?token=") {
		t.Fatalf("the link closes the first-access window: %d %s", res.StatusCode, body)
	}
}

func TestFirstLoopbackAccessClaimsOnce(t *testing.T) {
	srv := startGuarded(t)
	first, _ := request(t, "GET", srv.URL+"/", nil)
	cookie := accessCookie(first)
	if cookie == "" || first.StatusCode == 401 {
		t.Fatalf("first access over loopback: %d", first.StatusCode)
	}
	second, _ := request(t, "GET", srv.URL+"/", nil)
	if second.StatusCode != 401 || accessCookie(second) != "" {
		t.Fatalf("second visitor: %d", second.StatusCode)
	}
	again, _ := request(t, "GET", srv.URL+"/", map[string]string{"Cookie": AccessCookie + "=" + cookie})
	if again.StatusCode == 401 {
		t.Fatal("the claimed browser lost access")
	}
}

func TestFirstAccessNeedsLoopbackRemote(t *testing.T) {
	g := newAccessGate("s3cret")
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "172.17.0.1:5000"
	w := &headerRecorder{h: http.Header{}}
	if g.check(w, r) || w.code != 401 {
		t.Fatalf("remote %s claimed the instance: %d", r.RemoteAddr, w.code)
	}
	r.RemoteAddr = "[::1]:5000"
	if !g.check(&headerRecorder{h: http.Header{}}, r) {
		t.Fatal("loopback over IPv6 could not claim")
	}
}

type headerRecorder struct {
	h    http.Header
	code int
}

func (r *headerRecorder) Header() http.Header         { return r.h }
func (r *headerRecorder) Write(b []byte) (int, error) { return len(b), nil }
func (r *headerRecorder) WriteHeader(code int)        { r.code = code }

func TestNoAccessTokenLeavesTheAPIOpen(t *testing.T) {
	c, _ := startMCPHTTP(t)
	res, _ := request(t, "GET", c.url+"/api/document", nil)
	if res.StatusCode != 200 || accessCookie(res) != "" {
		t.Fatalf("open API: %d", res.StatusCode)
	}
}

func BenchmarkAccessCheck(b *testing.B) {
	for name, token := range map[string]string{"no token": "", "bearer": "s3cret"} {
		g := newAccessGate(token)
		r := httptest.NewRequest("GET", "/api/document", nil)
		r.Header.Set("Authorization", "Bearer s3cret")
		w := &headerRecorder{h: http.Header{}}
		b.Run(name, func(b *testing.B) {
			for b.Loop() {
				if !g.check(w, r) {
					b.Fatal("refused")
				}
			}
		})
	}
}

func TestAccessCookieIsSecure(t *testing.T) {
	srv := startGuarded(t)
	res, _ := request(t, "GET", srv.URL+"/?token=s3cret", nil)
	var found bool
	for _, c := range res.Cookies() {
		if c.Name == AccessCookie {
			found = true
			if c.Secure || !c.HttpOnly {
				t.Fatalf("direct loopback HTTP cookie flags: secure=%v httpOnly=%v (want secure=false, httpOnly=true for WebKitGTK/WKWebView)", c.Secure, c.HttpOnly)
			}
		}
	}
	if !found {
		t.Fatal("missing access cookie on direct loopback request")
	}

	cases := []struct {
		name   string
		mutate func(*http.Request)
		want   bool
	}{
		{name: "loopback plain HTTP", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000" }, want: false},
		{name: "ipv6 loopback plain HTTP", mutate: func(r *http.Request) { r.RemoteAddr = "[::1]:5000" }, want: false},
		{name: "loopback with TLS", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.TLS = &tls.ConnectionState{} }, want: true},
		{name: "proxied X-Forwarded-For", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.Header.Set("X-Forwarded-For", "203.0.113.9") }, want: true},
		{name: "proxied X-Forwarded-Proto https", mutate: func(r *http.Request) { r.RemoteAddr = "127.0.0.1:5000"; r.Header.Set("X-Forwarded-Proto", "https") }, want: true},
		{name: "docker bridge remote", mutate: func(r *http.Request) { r.RemoteAddr = "172.17.0.1:5000" }, want: true},
		{name: "remote LAN client", mutate: func(r *http.Request) { r.RemoteAddr = "192.0.2.10:5000" }, want: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			g := newAccessGate("s3cret")
			r := httptest.NewRequest("GET", "/?token=s3cret", nil)
			tc.mutate(r)
			rec := httptest.NewRecorder()
			g.check(rec, r)
			var got *http.Cookie
			for _, c := range rec.Result().Cookies() {
				if c.Name == AccessCookie {
					got = c
				}
			}
			if got == nil {
				t.Fatal("missing access cookie")
			}
			if !got.HttpOnly || got.Secure != tc.want {
				t.Fatalf("cookie flags: secure=%v (want %v) httpOnly=%v", got.Secure, tc.want, got.HttpOnly)
			}
		})
	}
}
