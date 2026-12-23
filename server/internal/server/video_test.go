package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestHTTPAndMCPVideoExport(t *testing.T) {
	store, _ := openTemp(t)
	t.Setenv("PAPRIKA_SCREENSHOTS", filepath.Join(t.TempDir(), "shots"))

	srv, err := StartHTTP(store, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	m := NewMCP(store, "agent:test", nil)

	// Create an animated frame via MCP
	createRes := m.CallTool(context.Background(), "create_nodes", obj(
		"nodes", []any{
			obj(
				"id", "hero",
				"type", "frame",
				"name", "Hero",
				"width", 160.0,
				"height", 120.0,
				"fill", "#FBF8F3",
				"animation", obj(
					"durationMs", 400.0,
					"loop", true,
					"tracks", []any{
						obj(
							"id", "trk_1",
							"nodeId", "card",
							"keyframes", []any{
								obj("atMs", 0.0, "x", 12.0, "y", 20.0, "opacity", 0.25, "scale", 0.9, "easing", "ease-out"),
								obj("atMs", 400.0, "x", 84.0, "y", 40.0, "opacity", 1.0, "scale", 1.0, "easing", "spring"),
							},
						),
					},
				),
				"children", []any{
					obj("id", "card", "type", "rect", "name", "Card", "x", 12.0, "y", 20.0, "width", 48.0, "height", 36.0, "fill", "#D93D26"),
				},
			),
		},
	), true)
	if createRes.Bool("isError") {
		t.Fatalf("create_nodes failed: %s", jsonv.Stringify(createRes, ""))
	}

	wsID := store.Doc().Str("id")

	// 1. HTTP GET /api/video for MP4, WebM, GIF, animated-webp
	for _, tc := range []struct {
		format string
		mime   string
		magic  string
	}{
		{"mp4", "video/mp4", "ftyp"},
		{"webm", "video/webm", "\x1a\x45\xdf\xa3"},
		{"gif", "image/gif", "GIF89a"},
		{"animated-webp", "image/webp", "RIFF"},
	} {
		code, body, headers := httpDo(t, srv, "GET", "/api/video?workspaceId="+wsID+"&root=hero&format="+tc.format+"&fps=10&scale=1", nil, "")
		if code != 200 {
			t.Fatalf("GET /api/video %s: status=%d body=%s", tc.format, code, body)
		}
		if ct := headers.Get("Content-Type"); !strings.HasPrefix(ct, tc.mime) {
			t.Fatalf("GET /api/video %s: content-type=%q want %q", tc.format, ct, tc.mime)
		}
		if hdr := headers.Get("X-Paprika-Video"); !strings.Contains(hdr, "160x120;frames=4;fps=10;durationMs=400") {
			t.Fatalf("GET /api/video %s: unexpected X-Paprika-Video=%q", tc.format, hdr)
		}
		if !bytes.Contains([]byte(body[:min(32, len(body))]), []byte(tc.magic)) {
			t.Fatalf("GET /api/video %s: missing magic %q", tc.format, tc.magic)
		}
	}

	// 2. HTTP validation error for non-animated node
	code, _, _ := httpDo(t, srv, "GET", "/api/video?workspaceId="+wsID+"&root=card&format=mp4&fps=10", nil, "")
	if code != 400 {
		t.Fatalf("expected 400 for non-frame node, got %d", code)
	}

	// 3. MCP render_screenshot video inline (mp4 resource + gif image)
	mp4Res := m.CallTool(context.Background(), "render_screenshot", obj("rootId", "hero", "format", "mp4", "fps", 10.0), true)
	if mp4Res.Bool("isError") {
		t.Fatalf("MCP mp4 error: %s", jsonv.Stringify(mp4Res, ""))
	}
	sc := mp4Res.Obj("structuredContent")
	if sc.Str("format") != "mp4" || sc.Str("mimeType") != "video/mp4" || sc.Num("frames") != 4 || sc.Num("fps") != 10 {
		t.Fatalf("unexpected MCP mp4 structuredContent: %s", jsonv.Stringify(sc, ""))
	}
	content := mp4Res.Arr("content")
	if len(content) < 2 || content[0].(*jsonv.Object).Str("type") != "resource" {
		t.Fatalf("expected resource block for mp4: %s", jsonv.Stringify(mp4Res, ""))
	}
	blobB64 := content[0].(*jsonv.Object).Obj("resource").Str("blob")
	rawMP4, err := base64.StdEncoding.DecodeString(blobB64)
	if err != nil || len(rawMP4) < 64 || string(rawMP4[4:8]) != "ftyp" {
		t.Fatalf("invalid base64 mp4 payload")
	}

	// 4. MCP render_screenshot video saved to disk path
	pathRes := m.CallTool(context.Background(), "render_screenshot", obj("rootId", "hero", "format", "webm", "fps", 10.0, "loop", false, "path", "hero.webm"), true)
	if pathRes.Bool("isError") {
		t.Fatalf("MCP webm path error: %s", jsonv.Stringify(pathRes, ""))
	}
	savedPath := pathRes.Obj("structuredContent").Str("path")
	if savedPath == "" {
		t.Fatalf("expected saved path in structuredContent")
	}
	diskBytes, err := os.ReadFile(savedPath)
	if err != nil || len(diskBytes) < 32 {
		t.Fatalf("saved webm unreadable: %v", err)
	}

	// 5. MCP rejects fps on png
	badFPS := m.CallTool(context.Background(), "render_screenshot", obj("rootId", "hero", "format", "png", "fps", 24.0), true)
	if !badFPS.Bool("isError") {
		t.Fatalf("expected error for fps on png")
	}
}
