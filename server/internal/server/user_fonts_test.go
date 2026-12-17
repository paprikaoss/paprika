package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/fonts"
)

func TestUserFontsHTTPFlow(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = srv.Close() }()
	ttfPath := filepath.Join("testdata", "fonts", "Roboto-Regular.ttf")
	rawTTF, err := os.ReadFile(ttfPath)
	if err != nil {
		t.Fatalf("read Roboto-Regular.ttf: %v", err)
	}

	// 1. Empty library initially.
	code, body, _ := httpDo(t, srv, "GET", "/api/user-fonts", nil, "")
	if code != 200 {
		t.Fatalf("GET /api/user-fonts: %d %s", code, body)
	}
	var listResp struct {
		Fonts []UserFontEntry `json:"fonts"`
	}
	if err := json.Unmarshal([]byte(body), &listResp); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(listResp.Fonts) != 0 {
		t.Fatalf("expected empty user fonts list, got %d", len(listResp.Fonts))
	}

	// 2. Reject empty, invalid, and wrong method.
	if code, _, _ = httpDo(t, srv, "POST", "/api/user-fonts", nil, ""); code != 400 {
		t.Fatalf("empty POST = %d, want 400", code)
	}
	if code, _, _ = httpDo(t, srv, "POST", "/api/user-fonts?name=bad.ttf", nil, "not a font"); code != 422 {
		t.Fatalf("invalid POST = %d, want 422", code)
	}
	if code, _, _ = httpDo(t, srv, "DELETE", "/api/user-fonts", nil, ""); code != 405 {
		t.Fatalf("DELETE collection = %d, want 405", code)
	}

	// 3. Import valid TTF.
	code, body, _ = httpDo(t, srv, "POST", "/api/user-fonts?name=Roboto-Regular.ttf", nil, string(rawTTF))
	if code != 201 {
		t.Fatalf("POST /api/user-fonts: %d %s", code, body)
	}
	var importResp struct {
		Font UserFontEntry `json:"font"`
	}
	if err := json.Unmarshal([]byte(body), &importResp); err != nil {
		t.Fatalf("decode import: %v", err)
	}
	fontID := importResp.Font.ID
	if fontID == "" || importResp.Font.Format != "ttf" || importResp.Font.GlyphCount == 0 || importResp.Font.Upem == 0 {
		t.Fatalf("unexpected imported font: %+v", importResp.Font)
	}

	// 4. Duplicate import returns 409 Conflict.
	if code, _, _ = httpDo(t, srv, "POST", "/api/user-fonts?name=Roboto-Copy.ttf", nil, string(rawTTF)); code != 409 {
		t.Fatalf("duplicate POST = %d, want 409", code)
	}

	// 5. Export original binary intact with attachment headers.
	code, fileBody, hdr := httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/file", nil, "")
	if code != 200 {
		t.Fatalf("GET /file: %d", code)
	}
	if !bytes.Equal([]byte(fileBody), rawTTF) {
		t.Fatalf("exported font bytes differ (got %d, want %d)", len(fileBody), len(rawTTF))
	}
	if ct := hdr.Get("Content-Type"); ct != "font/ttf" {
		t.Fatalf("Content-Type = %q, want font/ttf", ct)
	}
	if cd := hdr.Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment;") {
		t.Fatalf("Content-Disposition = %q, want attachment", cd)
	}
	if _, _, inlineHdr := httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/file?inline=1", nil, ""); !strings.HasPrefix(inlineHdr.Get("Content-Disposition"), "inline;") {
		t.Fatalf("inline Content-Disposition = %q", inlineHdr.Get("Content-Disposition"))
	}

	// 6. Inspect glyphs list and font metrics.
	code, body, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/glyphs", nil, "")
	if code != 200 {
		t.Fatalf("GET /glyphs: %d %s", code, body)
	}
	var glyphsResp struct {
		GlyphInspectionSupported bool                 `json:"glyphInspectionSupported"`
		Metrics                  fonts.FontMetrics    `json:"metrics"`
		Features                 []string             `json:"features"`
		Glyphs                   []fonts.GlyphSummary `json:"glyphs"`
	}
	if err := json.Unmarshal([]byte(body), &glyphsResp); err != nil {
		t.Fatalf("decode glyphs: %v", err)
	}
	if !glyphsResp.GlyphInspectionSupported || len(glyphsResp.Glyphs) == 0 || glyphsResp.Metrics.Upem == 0 {
		t.Fatalf("unexpected glyphs response: %+v", glyphsResp.Metrics)
	}

	// Find glyph for 'A' and inspect its outline & parameters.
	var gidA uint32
	found := false
	for _, g := range glyphsResp.Glyphs {
		if slices.Contains(g.Codepoints, 'A') {
			gidA = g.GID
			found = true
			break
		}
	}
	if !found {
		t.Fatal("Roboto-Regular.ttf missing glyph for 'A'")
	}

	code, body, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/glyphs/"+strconv.FormatUint(uint64(gidA), 10), nil, "")
	if code != 200 {
		t.Fatalf("GET /glyphs/:gid: %d %s", code, body)
	}
	var glyphResp struct {
		Glyph fonts.GlyphDetail `json:"glyph"`
	}
	if err := json.Unmarshal([]byte(body), &glyphResp); err != nil {
		t.Fatalf("decode glyph detail: %v", err)
	}
	if !glyphResp.Glyph.HasOutline || !strings.HasPrefix(glyphResp.Glyph.Path, "M") || glyphResp.Glyph.Advance <= 0 {
		t.Fatalf("unexpected glyph detail: %+v", glyphResp.Glyph)
	}
	if code, _, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/glyphs/notanumber", nil, ""); code != 400 {
		t.Fatalf("bad gid = %d, want 400", code)
	}
	if code, _, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/glyphs/999999", nil, ""); code != 404 {
		t.Fatalf("missing gid = %d, want 404", code)
	}

	// 6b. Fetch FontAsset-ready payload for Design System attachment.
	code, body, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/asset", nil, "")
	if code != 200 {
		t.Fatalf("GET /asset: %d %s", code, body)
	}
	var assetResp struct {
		Name   string `json:"name"`
		Family string `json:"family"`
		Weight int    `json:"weight"`
		Format string `json:"format"`
		Src    string `json:"src"`
	}
	if err := json.Unmarshal([]byte(body), &assetResp); err != nil {
		t.Fatalf("decode asset: %v", err)
	}
	if assetResp.Family != "Roboto" || assetResp.Format != "ttf" || !strings.HasPrefix(assetResp.Src, "data:font/ttf;base64,") || assetResp.Name == "" {
		t.Fatalf("unexpected asset payload: %+v", assetResp)
	}
	if code, _, _ = httpDo(t, srv, "POST", "/api/user-fonts/"+fontID+"/asset", nil, ""); code != 405 {
		t.Fatalf("POST /asset = %d, want 405", code)
	}

	// 7. Delete font and confirm 404 on second delete.
	code, body, _ = httpDo(t, srv, "DELETE", "/api/user-fonts/"+fontID, nil, "")
	if code != 200 || !strings.Contains(body, fontID) {
		t.Fatalf("DELETE /api/user-fonts/:id = %d %s", code, body)
	}
	if code, _, _ = httpDo(t, srv, "DELETE", "/api/user-fonts/"+fontID, nil, ""); code != 404 {
		t.Fatalf("second DELETE = %d, want 404", code)
	}
	if code, _, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/file", nil, ""); code != 404 {
		t.Fatalf("GET deleted file = %d, want 404", code)
	}
	if code, _, _ = httpDo(t, srv, "GET", "/api/user-fonts/"+fontID+"/asset", nil, ""); code != 404 {
		t.Fatalf("GET deleted asset = %d, want 404", code)
	}
}
