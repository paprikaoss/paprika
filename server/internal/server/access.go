package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
)

func sameSecret(given, want string) bool {
	a := sha256.Sum256([]byte(given))
	b := sha256.Sum256([]byte(want))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

func proxiedRequest(r *http.Request) bool {
	for _, h := range []string{"X-Forwarded-For", "Forwarded", "X-Real-IP", "Via", "CF-Connecting-IP", "True-Client-IP"} {
		if strings.TrimSpace(r.Header.Get(h)) != "" {
			return true
		}
	}
	return false
}

func loopbackRemote(r *http.Request) bool {
	if proxiedRequest(r) {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// cookieSecure keeps Secure on every remote, proxied or TLS request so cookies
// never travel across a network without HTTPS, and drops it only on direct
// plain-HTTP loopback where WebKitGTK (libsoup) and WKWebView refuse Secure cookies.
func cookieSecure(r *http.Request) bool {
	if r == nil {
		return true
	}
	return r.TLS != nil || !loopbackRemote(r) || strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https")
}

func safeRedirectTarget(u *url.URL, dropParam string) string {
	q := u.Query()
	if dropParam != "" {
		q.Del(dropParam)
	}
	p := "/" + strings.TrimLeft(path.Clean("/"+u.Path), "/")
	out := url.URL{Path: p, RawQuery: q.Encode()}
	return out.RequestURI()
}

func isAPIPath(p string) bool {
	return p == "/mcp" || p == "/ws" || p == "/api" || strings.HasPrefix(p, "/api/")
}
