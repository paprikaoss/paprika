package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"hash/crc32"
	"image"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func dialLoginWS(t *testing.T, env *loginEnv, b *browser) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	hdr := http.Header{"Origin": {env.srv.URL}}
	if sid := b.cookies[SessionCookie]; sid != "" {
		hdr.Add("Cookie", SessionCookie+"="+sid)
	}
	wsURL := "ws" + strings.TrimPrefix(env.srv.URL, "http") + "/ws"
	conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: hdr})
	if err != nil {
		t.Fatalf("ws dial failed: %v", err)
	}
	// Drain initial doc message so the connection is registered and live.
	if _, _, err := conn.Read(ctx); err != nil {
		t.Fatalf("ws initial read failed: %v", err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	return conn
}

func assertWSClosed(t *testing.T, conn *websocket.Conn, why string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for {
		_, _, err := conn.Read(ctx)
		if err != nil {
			return
		}
		if ctx.Err() != nil {
			t.Fatalf("%s: websocket remained open", why)
		}
	}
}

func TestHardeningWebSocketClosedOnLockLogoutAndRevocation(t *testing.T) {
	e := startLogin(t, "")
	b1, _ := setupOwner(t, e)
	ws1 := dialLoginWS(t, e, b1)

	// Logout closes ws1 immediately.
	if r := b1.do("POST", "/api/auth/logout", nil); r.status != 200 {
		t.Fatalf("logout: %d %s", r.status, r.raw)
	}
	assertWSClosed(t, ws1, "after logout")

	// Sign in two separate browsers; revoking b2 closes b2's socket while b1 stays open.
	if r := b1.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("unlock b1: %d %s", r.status, r.raw)
	}
	b2 := e.browser(t)
	if r := b2.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != 200 {
		t.Fatalf("unlock b2: %d %s", r.status, r.raw)
	}
	ws1 = dialLoginWS(t, e, b1)
	ws2 := dialLoginWS(t, e, b2)

	if r := b1.do("POST", "/api/auth/sessions/end-others", map[string]any{}); r.status != 200 {
		t.Fatalf("end-others: %d %s", r.status, r.raw)
	}
	assertWSClosed(t, ws2, "after end-others")

	// Lock closes all remaining websockets (including b1).
	if r := b1.do("POST", "/api/auth/lock", nil); r.status != 200 {
		t.Fatalf("lock: %d %s", r.status, r.raw)
	}
	assertWSClosed(t, ws1, "after lock")
}

func TestHardeningProxiedLoopbackCannotAutoClaimOrSetupLink(t *testing.T) {
	for _, hdr := range []string{"X-Forwarded-For", "Forwarded", "X-Real-IP", "Via", "CF-Connecting-IP"} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set(hdr, "203.0.113.9")
		if loopbackRemote(r) {
			t.Fatalf("proxied header %s bypassed loopbackRemote", hdr)
		}
	}

	e := startLogin(t, "")
	b := e.browser(t)
	b.header["X-Forwarded-For"] = "203.0.113.9"
	if r := b.do("POST", SetupLinkPath, nil); r.status != http.StatusForbidden {
		t.Fatalf("proxied setup-link must be 403, got %d %s", r.status, r.raw)
	}
}

func TestHardeningNoProtocolRelativeOpenRedirect(t *testing.T) {
	for _, raw := range []string{
		"//evil.example/?setup=bad",
		"///evil.example/path?setup=bad",
		"//evil.example/?token=s3cret",
		"//evil.example/?desktop=secret",
	} {
		req := httptest.NewRequest("GET", raw, nil)
		loc := safeRedirectTarget(req.URL, "setup")
		if strings.HasPrefix(loc, "//") || !strings.HasPrefix(loc, "/") {
			t.Fatalf("%q produced unsafe redirect %q", raw, loc)
		}
	}

	e := startLogin(t, "")
	res, _ := request(t, "GET", e.srv.URL+"//evil.example/?setup=invalid", nil)
	if loc := res.Header.Get("Location"); strings.HasPrefix(loc, "//") {
		t.Fatalf("setupLinkVisit emitted protocol-relative redirect: %q", loc)
	}
}

func fakePNGHeader(w, h uint32) []byte {
	var buf bytes.Buffer
	buf.WriteString("\x89PNG\r\n\x1a\n")
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:4], w)
	binary.BigEndian.PutUint32(ihdr[4:8], h)
	ihdr[8] = 8 // bit depth
	ihdr[9] = 6 // RGBA
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], 13)
	buf.Write(lenBuf[:])
	buf.WriteString("IHDR")
	buf.Write(ihdr)
	crc := crc32.NewIEEE()
	crc.Write([]byte("IHDR"))
	crc.Write(ihdr)
	var crcBuf [4]byte
	binary.BigEndian.PutUint32(crcBuf[:], crc.Sum32())
	buf.Write(crcBuf[:])
	return buf.Bytes()
}

func TestHardeningImagePixelCapAndCoverResize(t *testing.T) {
	bomb := fakePNGHeader(65535, 65535)
	if _, err := sniffRaster(bomb); err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("sniffRaster must reject 65535x65535 PNG bomb, got: %v", err)
	}
	if _, err := decodeSpritePNG(bomb, "bomb.png"); err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("decodeSpritePNG must reject 65535x65535 PNG bomb before decode, got: %v", err)
	}
	if _, _, err := resolveResizeTarget(obj("width", 10000.0, "height", 10000.0)); err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("resolveResizeTarget must reject 100MP target, got: %v", err)
	}

	// Extreme aspect-ratio cover resize must not allocate an oversized intermediate image.
	src := image.NewNRGBA(image.Rect(0, 0, 1, 10000))
	out := fitResize(src, 320, 180, "cover")
	if out.Bounds().Dx() != 320 || out.Bounds().Dy() != 180 {
		t.Fatalf("cover resize bounds: %v", out.Bounds())
	}
}

func TestHardeningChromeBlocksScriptsAndNetworkSSRF(t *testing.T) {
	var hits atomic.Int32
	probe := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("SECRET_INTERNAL_DATA"))
	}))
	defer probe.Close()

	// 1. Pure CSS parser for computed HTML must never execute scripts or issue network requests.
	html := `<style>@import url("` + probe.URL + `/css"); .x{color:#123456}</style>` +
		`<link rel="stylesheet" href="` + probe.URL + `/link.css">` +
		`<div class="x" id="out">clean</div>` +
		`<img src="` + probe.URL + `/img">` +
		`<script>document.getElementById("out").textContent="PWNED"; fetch("` + probe.URL + `/js");</script>`
	resHTML, err := core.ImportHTML(html, core.ImportOptions{Computed: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range resHTML.Nodes {
		if strings.Contains(jsonv.Stringify(n, ""), "PWNED") {
			t.Fatalf("ImportHTML executed page script: %s", jsonv.Stringify(n, ""))
		}
	}
	if hits.Load() != 0 {
		t.Fatalf("ImportHTML made %d outbound HTTP request(s)", hits.Load())
	}

	// 2. Sidecar screenshot must never fetch external http:// images.
	c := sidecarChrome(t)
	ops, err := jsonv.Parse([]byte(`[{"op":"create","node":{"type":"image","id":"im","width":20,"height":20,"src":"` + probe.URL + `/pic.png","alt":"a"}}]`))
	if err != nil {
		t.Fatal(err)
	}
	res, err := core.ApplyOps(core.CreateDocument("T", "d"), ops.([]any))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := c.Screenshot(context.Background(), res.Doc, "im", 1); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 0 {
		t.Fatalf("Screenshot made %d outbound HTTP request(s)", hits.Load())
	}
}
