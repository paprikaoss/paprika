package fonts

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestInspectDetailsAndGlyph(t *testing.T) {
	path := filepath.Join("..", "export", "fonts", "Inter-Regular.ttf")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read Inter-Regular.ttf: %v", err)
	}

	details, err := InspectDetails(data)
	if err != nil {
		t.Fatalf("InspectDetails failed: %v", err)
	}
	if !details.GlyphInspectionSupported {
		t.Fatal("expected GlyphInspectionSupported=true for TTF")
	}
	if details.Metrics.Upem != 2816 && details.Metrics.Upem <= 0 {
		t.Fatalf("unexpected upem: %d", details.Metrics.Upem)
	}
	if details.Metrics.GlyphCount <= 100 || len(details.Glyphs) != details.Metrics.GlyphCount {
		t.Fatalf("unexpected glyph count: metrics=%d len=%d", details.Metrics.GlyphCount, len(details.Glyphs))
	}
	if details.Metrics.Ascender <= 0 || details.Metrics.Descender >= 0 {
		t.Fatalf("unexpected vertical extents: asc=%v desc=%v", details.Metrics.Ascender, details.Metrics.Descender)
	}
	if len(details.Features) == 0 {
		t.Fatal("expected OpenType feature tags in Inter-Regular.ttf")
	}

	// Find glyph for 'A' (U+0041).
	var gidA uint32
	foundA := false
	for _, g := range details.Glyphs {
		if slices.Contains(g.Codepoints, 'A') {
			gidA = g.GID
			foundA = true
			if g.Advance <= 0 || !g.HasOutline {
				t.Fatalf("expected positive advance and outline for 'A', got %+v", g)
			}
			break
		}
	}
	if !foundA {
		t.Fatal("glyph for 'A' not found in Inter-Regular.ttf")
	}

	detail, err := InspectGlyph(data, gidA)
	if err != nil {
		t.Fatalf("InspectGlyph('A') failed: %v", err)
	}
	if !detail.HasOutline || !strings.HasPrefix(detail.Path, "M") || !strings.HasSuffix(detail.Path, "Z") {
		t.Fatalf("expected valid SVG path for 'A', got %q", detail.Path)
	}
	if detail.Advance <= 0 || detail.Width <= 0 || detail.Height <= 0 {
		t.Fatalf("expected positive advance/width/height for 'A', got %+v", detail)
	}
	if detail.YMax <= detail.YMin || detail.XMax <= detail.XMin {
		t.Fatalf("expected ordered bbox for 'A', got %+v", detail)
	}
	if !slices.Contains(detail.Codepoints, 'A') {
		t.Fatalf("expected codepoint U+0041 in %+v", detail.Codepoints)
	}

	// Out-of-range GID (including MaxUint32) returns ErrGlyphNotFound without narrowing overflow.
	if _, err := InspectGlyph(data, uint32(details.Metrics.GlyphCount+10)); !errors.Is(err, ErrGlyphNotFound) {
		t.Fatalf("expected ErrGlyphNotFound for out-of-range GID, got %v", err)
	}
	if _, err := InspectGlyph(data, math.MaxUint32); !errors.Is(err, ErrGlyphNotFound) {
		t.Fatalf("expected ErrGlyphNotFound for MaxUint32 GID, got %v", err)
	}
}

func TestInspectDetailsWOFF2GracefulFallback(t *testing.T) {
	// Minimal valid WOFF2 header (48 bytes).
	woff2 := make([]byte, 48)
	copy(woff2[0:4], "wOF2")
	// length = 48
	woff2[11] = 48
	// numTables = 1
	woff2[13] = 1
	// totalSfntSize = 1024
	woff2[18] = 4

	details, err := InspectDetails(woff2)
	if err != nil {
		t.Fatalf("InspectDetails(woff2) failed: %v", err)
	}
	if details.GlyphInspectionSupported {
		t.Fatal("expected GlyphInspectionSupported=false for WOFF2")
	}
	if _, err := InspectGlyph(woff2, 0); !errors.Is(err, ErrGlyphInspectionUnsupported) {
		t.Fatalf("expected ErrGlyphInspectionUnsupported for WOFF2, got %v", err)
	}
}

func TestInspectDetailsWorstCaseCJKLatency(t *testing.T) {
	path := filepath.Join("..", "server", "testdata", "fonts", "NotoSansJP-Regular.ttf")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Skipf("NotoSansJP-Regular.ttf unavailable: %v", err)
	}
	start := time.Now()
	details, err := InspectDetails(data)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("InspectDetails(NotoSansJP) failed: %v", err)
	}
	t.Logf("NotoSansJP-Regular.ttf: %d glyphs inspected in %v", details.Metrics.GlyphCount, elapsed)
	if details.Metrics.GlyphCount == 0 {
		t.Fatal("expected glyphs in NotoSansJP-Regular.ttf")
	}
}
