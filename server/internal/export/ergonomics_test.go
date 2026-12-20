package export

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"strings"
	"testing"
)

func solidPNG(t *testing.T, w, h int, c color.NRGBA) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	draw.Draw(img, img.Bounds(), image.NewUniform(c), image.Point{}, draw.Src)
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestFitCoverContainFramesToTwoToOneWithoutCropping(t *testing.T) {
	// 16:9 source (320×180) should fit inside a 360×180 (2:1) PNG with pillarboxes on left & right.
	src := solidPNG(t, 320, 180, color.NRGBA{R: 20, G: 120, B: 220, A: 255})
	out, err := FitCoverContain(src, "#112233")
	if err != nil {
		t.Fatalf("FitCoverContain: %v", err)
	}
	img, err := png.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("decode png: %v", err)
	}
	b := img.Bounds()
	if b.Dx() != 360 || b.Dy() != 180 {
		t.Fatalf("expected 360×180 (2:1), got %d×%d", b.Dx(), b.Dy())
	}
	// Corner pixel is the pillarbox background (#112233).
	r, g, bl, _ := img.At(2, 90).RGBA()
	if uint8(r>>8) != 0x11 || uint8(g>>8) != 0x22 || uint8(bl>>8) != 0x33 {
		t.Fatalf("expected pillarbox #112233, got #%02x%02x%02x", r>>8, g>>8, bl>>8)
	}
	// Center pixel is the source image.
	r, g, bl, _ = img.At(180, 90).RGBA()
	if uint8(r>>8) != 20 || uint8(g>>8) != 120 || uint8(bl>>8) != 220 {
		t.Fatalf("expected center source color (20,120,220), got (%d,%d,%d)", r>>8, g>>8, bl>>8)
	}

	// Oversized input caps cleanly at 1200×600.
	big := solidPNG(t, 1600, 1200, color.NRGBA{R: 255, G: 0, B: 0, A: 255})
	capped, err := FitCoverContain(big, "")
	if err != nil {
		t.Fatalf("FitCoverContain big: %v", err)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(capped))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Width != 1200 || cfg.Height != 600 {
		t.Fatalf("expected capped 1200×600, got %d×%d", cfg.Width, cfg.Height)
	}

	if _, err := FitCoverContain(src, "not-a-color"); err == nil {
		t.Fatalf("expected error for invalid background color")
	}
}

func TestComposeContactSheetRasterAndSVG(t *testing.T) {
	tiles := []ContactTile{
		{RootID: "a", PNG: solidPNG(t, 100, 80, color.NRGBA{R: 220, G: 40, B: 40, A: 255})},
		{RootID: "b", PNG: solidPNG(t, 120, 60, color.NRGBA{R: 40, G: 180, B: 60, A: 255})},
		{RootID: "c", PNG: solidPNG(t, 80, 100, color.NRGBA{R: 40, G: 80, B: 220, A: 255})},
	}
	res, err := ComposeContactSheet(tiles, 2, 20, "#eeeeee", FormatPNG)
	if err != nil {
		t.Fatalf("ComposeContactSheet: %v", err)
	}
	// colW = [100, 120], rowH = [80, 100], pad = 20, gap = 20 => W = 20+100+20+120+20 = 280, H = 20+80+20+100+20 = 240
	if res.Width != 280 || res.Height != 240 {
		t.Fatalf("expected 280×240, got %d×%d", res.Width, res.Height)
	}
	if len(res.Items) != 3 {
		t.Fatalf("expected 3 items, got %d", len(res.Items))
	}
	if res.Items[0].RootID != "a" || res.Items[0].X != 20 || res.Items[0].Y != 20 {
		t.Fatalf("unexpected tile 0: %+v", res.Items[0])
	}
	if res.Items[1].RootID != "b" || res.Items[1].X != 140 || res.Items[1].Y != 30 {
		t.Fatalf("unexpected tile 1 (centered vertically in 80px row): %+v", res.Items[1])
	}

	svgTiles := []SVGContactTile{
		{RootID: "a", Width: 100, Height: 80, SVG: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80"><defs><clipPath id="clip-1"><rect width="100" height="80"/></clipPath></defs><rect width="100" height="80" clip-path="url(#clip-1)"/></svg>`},
		{RootID: "b", Width: 120, Height: 60, SVG: `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><defs><clipPath id="clip-1"><rect width="120" height="60"/></clipPath></defs><rect width="120" height="60" clip-path="url(#clip-1)"/></svg>`},
	}
	svgSheet, err := ComposeContactSheetSVG(svgTiles, 2, 16, "#ffffff")
	if err != nil {
		t.Fatalf("ComposeContactSheetSVG: %v", err)
	}
	if svgSheet.Width != 268 || svgSheet.Height != 112 {
		t.Fatalf("expected SVG sheet 268×112, got %d×%d", svgSheet.Width, svgSheet.Height)
	}
	if !strings.Contains(svgSheet.SVG, `id="cs0_clip-1"`) || !strings.Contains(svgSheet.SVG, `url(#cs1_clip-1)`) {
		t.Fatalf("expected namespaced def IDs in composed SVG, got: %s", svgSheet.SVG)
	}
}
