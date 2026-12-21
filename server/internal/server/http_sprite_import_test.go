package server

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/aseprite/asetest"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestHTTPSpriteImport(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	file := string(asetest.Encode(importAse(), asetest.Options{}))

	code, body, _ := httpDo(t, srv, "POST", "/api/sprite/import?name=Knight.aseprite", nil, file)
	if code != 200 {
		t.Fatalf("import: %d %s", code, body)
	}
	parsed, err := jsonv.Parse([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	res := parsed.(*jsonv.Object)
	node := res.Obj("node")
	if node.Str("type") != "sprite" || node.Str("name") != "Knight" || node.Num("gridWidth") != 4 || node.Num("width") != 128 || len(node.Arr("frames")) != 2 {
		t.Fatalf("node %v", node)
	}
	if groups := node.Arr("layerGroups"); len(groups) != 1 || groups[0].(*jsonv.Object).Str("name") != "gear" {
		t.Fatalf("layerGroups %v", groups)
	}
	if w := strings.Join(res.Strings("warnings"), "\n"); !strings.Contains(w, "tilemap layers skipped (map)") {
		t.Fatalf("warnings %q", w)
	}
	if _, err := s.Apply([]any{jsonv.NewObject("op", "create", "parentId", nil, "node", node)}, "user", "import"); err != nil {
		t.Fatalf("the node does not apply: %v", err)
	}

	code, body, _ = httpDo(t, srv, "POST", "/api/sprite/import", nil, file)
	if code != 200 || !strings.Contains(body, `"name":"Sprite"`) {
		t.Fatalf("default name: %d %s", code, body[:min(len(body), 200)])
	}

	for _, c := range []struct {
		method, body string
		code         int
		want         string
	}{
		{"GET", "", 405, "method not allowed"},
		{"POST", "\x89PNG\r\n\x1a\n", 422, "not an Aseprite sprite"},
		{"POST", strings.Repeat("x", MaxImportImageBytes+1), 413, "over"},
	} {
		code, body, _ := httpDo(t, srv, c.method, "/api/sprite/import", nil, c.body)
		if code != c.code || !strings.Contains(body, c.want) {
			t.Errorf("%s %q…: %d %s", c.method, c.body[:min(len(c.body), 8)], code, body)
		}
	}
}

func TestSpriteImportName(t *testing.T) {
	for raw, want := range map[string]string{"Knight.aseprite": "Knight", "hero.ASE": "hero", " walk ": "walk", ".ase": ".ase", "a.ase.png": "a.ase.png"} {
		if got := spriteImportName(raw); got != want {
			t.Errorf("%q: %q, want %q", raw, got, want)
		}
	}
}

func TestHTTPSpriteImportPixelate(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	sheet := makeUpscaledTestPNG(t, 12, 12, 4, 2)
	code, body, _ := httpDo(t, srv, "POST", "/api/sprite/import?name=Hero.png&pixelate=auto_grid&sliceWidth=48&sliceHeight=48&maxColors=6", nil, string(sheet))
	if code != 200 {
		t.Fatalf("http pixelate import: %d %s", code, body)
	}
	parsed, err := jsonv.Parse([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	res := parsed.(*jsonv.Object)
	node := res.Obj("node")
	if node.Str("name") != "Hero" || node.Num("gridWidth") != 12 || node.Num("gridHeight") != 12 || len(node.Arr("frames")) != 2 || node.Str("colorMode") != "indexed" {
		t.Fatalf("unexpected node: %v", node)
	}
	pix := res.Obj("pixelate")
	if pix == nil || pix.Num("detectedStepX") != 4 || pix.Num("detectedStepY") != 4 {
		t.Fatalf("unexpected pixelate meta: %v", pix)
	}
	if _, err := s.Apply([]any{jsonv.NewObject("op", "create", "parentId", nil, "node", node)}, "user", "import pixelate"); err != nil {
		t.Fatalf("node does not apply: %v", err)
	}

	// Bad pixelate query params -> 400/422
	code, body, _ = httpDo(t, srv, "POST", "/api/sprite/import?pixelate=k_centroid", nil, string(sheet))
	if code != 422 || !strings.Contains(body, "requires targetWidth") {
		t.Fatalf("expected 422 for missing targetWidth, got %d %s", code, body)
	}
	code, body, _ = httpDo(t, srv, "POST", "/api/sprite/import?pixelate=auto_grid&maxColors=999", nil, string(sheet))
	if code != 400 || !strings.Contains(body, "maxColors") {
		t.Fatalf("expected 400 for invalid maxColors, got %d %s", code, body)
	}
}
