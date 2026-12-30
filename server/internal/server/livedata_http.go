package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const (
	liveDataMaxBytes     = 2 << 20 // 2 MiB response body cap
	liveDataTimeout      = 10 * time.Second
	liveDataMaxRedirects = 5
	liveDataMaxHeaders   = 8
)

var (
	reGoogleSheetPath = regexp.MustCompile(`^/spreadsheets/d/([A-Za-z0-9_-]+)`)
	reGoogleSheetGID  = regexp.MustCompile(`gid=(\d+)`)
	liveDataReqSchema = z.Object(
		z.Field{Name: "url", Schema: z.String().Min(1).Max(2048)},
		z.Field{Name: "allowLocal", Schema: z.Optional(z.Bool())},
		z.Field{Name: "headers", Schema: z.Optional(z.Record(z.String().Min(1).Max(128), z.String().Max(1024)))},
	)
)

// normalizeLiveDataURL rewrites Google Sheets share/edit URLs to direct CSV export URLs.
func normalizeLiveDataURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil, fmt.Errorf("invalid URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, fmt.Errorf("only http:// and https:// URLs are supported")
	}
	if strings.EqualFold(u.Hostname(), "docs.google.com") && !strings.Contains(u.Path, "/export") {
		if m := reGoogleSheetPath.FindStringSubmatch(u.Path); len(m) == 2 {
			gid := u.Query().Get("gid")
			if gid == "" && u.Fragment != "" {
				if hm := reGoogleSheetGID.FindStringSubmatch(u.Fragment); len(hm) == 2 {
					gid = hm[1]
				}
			}
			q := url.Values{}
			q.Set("format", "csv")
			if gid != "" {
				q.Set("gid", gid)
			}
			u = &url.URL{
				Scheme:   "https",
				Host:     "docs.google.com",
				Path:     "/spreadsheets/d/" + m[1] + "/export",
				RawQuery: q.Encode(),
			}
		}
	}
	return u, nil
}

// isBlockedLiveDataIP enforces SSRF protections on resolved destination IPs.
// Cloud metadata and link-local addresses are always blocked; loopback and private
// ranges are blocked unless allowLocal is explicitly enabled by the caller.
func isBlockedLiveDataIP(addr netip.Addr, allowLocal bool) bool {
	ip := addr.Unmap()
	if !ip.IsValid() || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return true
	}
	// AWS/GCP/Azure IPv6 metadata endpoint (fd00:ec2::254).
	if ip == netip.MustParseAddr("fd00:ec2::254") {
		return true
	}
	if allowLocal {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate()
}

func newLiveDataHTTPClient(allowLocal bool) *http.Client {
	dialer := &net.Dialer{
		Timeout:   5 * time.Second,
		KeepAlive: 15 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return fmt.Errorf("blocked destination address")
			}
			addr, err := netip.ParseAddr(host)
			if err != nil {
				return fmt.Errorf("blocked destination IP")
			}
			if isBlockedLiveDataIP(addr, allowLocal) {
				if addr.Unmap().IsLoopback() || addr.Unmap().IsPrivate() {
					return fmt.Errorf("local/private address %s is blocked (enable Allow local URLs to access local dev APIs)", addr.Unmap())
				}
				return fmt.Errorf("destination address %s is blocked", addr.Unmap())
			}
			return nil
		},
	}
	transport := &http.Transport{
		DialContext:           dialer.DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          4,
		IdleConnTimeout:       15 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 8 * time.Second,
	}
	return &http.Client{
		Transport: transport,
		Timeout:   liveDataTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= liveDataMaxRedirects {
				return fmt.Errorf("too many redirects")
			}
			scheme := strings.ToLower(req.URL.Scheme)
			if scheme != "http" && scheme != "https" {
				return fmt.Errorf("redirect to unsupported scheme %q", req.URL.Scheme)
			}
			// Never forward sensitive auth headers across hosts on redirect.
			if len(via) > 0 && !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
				req.Header.Del("Authorization")
				req.Header.Del("Cookie")
				req.Header.Del("X-Api-Key")
			}
			return nil
		},
	}
}

func sanitizeLiveDataHeaders(obj *jsonv.Object) (http.Header, error) {
	hdr := make(http.Header)
	if obj == nil {
		return hdr, nil
	}
	if obj.Len() > liveDataMaxHeaders {
		return nil, fmt.Errorf("too many headers (max %d)", liveDataMaxHeaders)
	}
	for _, k := range obj.Keys() {
		name := strings.TrimSpace(k)
		if name == "" || strings.ContainsAny(name, "\r\n:") {
			return nil, fmt.Errorf("invalid header name")
		}
		lower := strings.ToLower(name)
		if lower == "host" || lower == "content-length" || lower == "transfer-encoding" {
			continue
		}
		v := obj.Str(k)
		if strings.ContainsAny(v, "\r\n") {
			return nil, fmt.Errorf("invalid header value")
		}
		hdr.Set(name, v)
	}
	return hdr, nil
}

func handleLiveDataFetch(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	parsed, ok := parseJSON(c, liveDataReqSchema)
	if !ok {
		return
	}
	rawURL := parsed.Str("url")
	allowLocal := parsed.Bool("allowLocal")
	hdrObj := parsed.Obj("headers")

	targetURL, err := normalizeLiveDataURL(rawURL)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	customHeaders, err := sanitizeLiveDataHeaders(hdrObj)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), liveDataTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL.String(), nil)
	if err != nil {
		send(c.Writer, 400, errBody("invalid request URL"), "")
		return
	}
	req.Header.Set("Accept", "application/json, text/csv, text/tab-separated-values, text/plain;q=0.9, */*;q=0.1")
	req.Header.Set("User-Agent", "Paprika-LiveData/1.0")
	for k, vals := range customHeaders {
		for _, v := range vals {
			req.Header.Set(k, v)
		}
	}

	client := newLiveDataHTTPClient(allowLocal)
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			send(c.Writer, 504, errBody("upstream request timed out"), "")
			return
		}
		// Return actionable message (e.g. blocked private IP) without leaking secrets.
		send(c.Writer, 502, errBody(fmt.Sprintf("fetch failed: %s", err.Error())), "")
		return
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		send(c.Writer, 502, errBody(fmt.Sprintf("upstream returned HTTP %d", resp.StatusCode)), "")
		return
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, liveDataMaxBytes+1))
	if err != nil {
		send(c.Writer, 502, errBody("failed reading upstream response"), "")
		return
	}
	if len(data) > liveDataMaxBytes {
		send(c.Writer, 413, errBody("upstream response exceeds 2 MiB limit"), "")
		return
	}

	finalURL := targetURL.String()
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	send(c.Writer, 200, jsonv.NewObject(
		"url", rawURL,
		"resolvedUrl", finalURL,
		"status", resp.StatusCode,
		"contentType", resp.Header.Get("Content-Type"),
		"bytes", len(data),
		"body", string(data),
	), "")
}
