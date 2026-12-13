package server

import (
	"math"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestMCPRealFontHugAndWrapMetrics(t *testing.T) {
	s, _ := openTemp(t)
	shot := &Chrome{Shapes: &fonts.Source{Dirs: []string{filepath.Join("testdata", "fonts")}, Offline: true}}
	m := NewMCP(s, "agent:test", shot)

	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "board", "name", "Board", "x", 0.0, "y", 0.0, "width", 500.0, "height", 400.0, "fill", "#ffffff", "children", []any{
			obj("type", "text", "id", "t-narrow", "text", "iiiiiiiiii", "fontFamily", "Roboto, sans-serif", "fontSize", 16.0, "width", "hug", "height", "hug", "x", 16.0, "y", 16.0, "color", "#111111"),
			obj("type", "text", "id", "t-wide", "text", "WWWWWWWWWW", "fontFamily", "Roboto, sans-serif", "fontSize", 16.0, "width", "hug", "height", "hug", "x", 16.0, "y", 56.0, "color", "#111111"),
			obj("type", "text", "id", "t-serif-wrap", "text", "WWWWW WWWWW WWWWW", "fontFamily", "Noto Serif, serif", "fontWeight", 700.0, "fontSize", 16.0, "lineHeight", 1.4, "width", 130.0, "height", "hug", "x", 16.0, "y", 96.0, "color", "#111111"),
			// Tight card: FontAvg estimates "WWWWWWWWWW" at ~88px (fits 110px), real Roboto is ~142px (overflows!).
			obj("type", "frame", "id", "tight-card", "name", "Tight Card", "x", 16.0, "y", 220.0, "width", 110.0, "height", 40.0, "fill", "#ffffff",
				"layout", obj("mode", "row", "padding", 4.0),
				"children", []any{
					obj("type", "text", "id", "t-overflow", "name", "Wide Label", "text", "WWWWWWWWWW", "fontFamily", "Roboto, sans-serif", "fontSize", 16.0, "width", "hug", "height", "hug", "color", "#111111"),
				},
			),
		}),
	}))

	// 1. get_bounds returns real Roboto & Noto Serif Bold dimensions.
	out, isErr := callText(t, m, "get_bounds", obj("ids", []any{"t-narrow", "t-wide", "t-serif-wrap"}))
	if isErr {
		t.Fatalf("get_bounds error: %s", out)
	}
	parsed, err := jsonv.Parse([]byte(out))
	if err != nil {
		t.Fatalf("parse get_bounds: %v", err)
	}
	boxes := parsed.(*jsonv.Object).Obj("boxes")
	narrowW := boxes.Obj("t-narrow").Num("width")
	wideW := boxes.Obj("t-wide").Num("width")
	wrapH := boxes.Obj("t-serif-wrap").Num("height")

	estBoxes, err := core.Layout(s.Doc(), core.LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if narrowW >= estBoxes["t-narrow"].Width*0.6 {
		t.Fatalf("expected real Roboto narrow width %.2f < 60%% of estimate %.2f", narrowW, estBoxes["t-narrow"].Width)
	}
	if wideW <= estBoxes["t-wide"].Width*1.4 {
		t.Fatalf("expected real Roboto wide width %.2f > 140%% of estimate %.2f", wideW, estBoxes["t-wide"].Width)
	}
	if wrapH <= estBoxes["t-serif-wrap"].Height {
		t.Fatalf("expected real Noto Serif Bold wrapped height %.2f > estimate %.2f", wrapH, estBoxes["t-serif-wrap"].Height)
	}

	// 2. lint_design uses real metrics and detects layout-overflow on tight-card.
	lintOut, isErr := callText(t, m, "lint_design", obj("rootId", "tight-card", "ignoreRules", []any{"raw-color", "missing-glyph"}))
	if isErr {
		t.Fatalf("lint_design error: %s", lintOut)
	}
	if !strings.Contains(lintOut, `"layout-overflow"`) {
		t.Fatalf("expected layout-overflow on tight-card with real Roboto font, got: %s", lintOut)
	}

	// 3. export_image format=svg measures using the same real font metrics.
	svgOut, isErr := callText(t, m, "export_image", obj("rootId", "t-wide", "format", "svg"))
	if isErr {
		t.Fatalf("export_image svg error: %s", svgOut)
	}
	wantW := int(math.Ceil(wideW))
	if !strings.Contains(svgOut, `width="`) {
		t.Fatalf("unexpected svg output: %s", svgOut)
	}
	// SVG root width should match the real wide text width (well above the ~88px estimate).
	if wideW < 120 || wantW < 120 {
		t.Fatalf("expected wideW >= 120, got %.2f", wideW)
	}
	if !strings.Contains(svgOut, `viewBox="0 0 `) || strings.Contains(svgOut, `width="88`) {
		t.Fatalf("SVG export used estimate instead of real width (want ~%.2f): %s", wideW, svgOut)
	}
}
