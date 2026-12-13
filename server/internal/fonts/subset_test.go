package fonts

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-text/typesetting/font"
	"github.com/phpdave11/gofpdf"
)

func TestSubsetTTFCompactValidAndCompatibleWithGofpdf(t *testing.T) {
	robotoPath := filepath.Join("..", "server", "testdata", "fonts", "Roboto-Regular.ttf")
	ttf, err := os.ReadFile(robotoPath)
	if err != nil {
		t.Fatal(err)
	}
	origFace, err := font.ParseTTF(bytes.NewReader(ttf))
	if err != nil {
		t.Fatal(err)
	}

	used := []rune("Olá ação é!")
	sub, subsetted, err := SubsetTTF(ttf, used)
	if err != nil {
		t.Fatalf("SubsetTTF: %v", err)
	}
	if !subsetted {
		t.Fatal("expected subsetted=true for TrueType font")
	}
	if len(sub) >= len(ttf)/2 {
		t.Fatalf("expected >50%% size reduction on Roboto fixture, got %d bytes from %d bytes", len(sub), len(ttf))
	}

	subFace, err := font.ParseTTF(bytes.NewReader(sub))
	if err != nil {
		t.Fatalf("ParseTTF on subset: %v", err)
	}
	for _, r := range used {
		origGID, okOrig := origFace.NominalGlyph(r)
		if !okOrig {
			continue
		}
		subGID, okSub := subFace.NominalGlyph(r)
		if !okSub {
			t.Fatalf("used rune %q missing from subset cmap", r)
		}
		origAdv := origFace.HorizontalAdvance(origGID)
		subAdv := subFace.HorizontalAdvance(subGID)
		if origAdv != subAdv {
			t.Fatalf("advance mismatch for %q: orig=%v sub=%v", r, origAdv, subAdv)
		}
		if r != ' ' {
			outl, ok := font.NewFace(subFace.Font).GlyphDataOutline(subGID)
			if !ok || len(outl.Segments) == 0 {
				t.Fatalf("expected non-empty outline for rune %q (subGID=%d)", r, subGID)
			}
		}
	}
	for _, unused := range []rune{'Z', 'Q', '9', 'w'} {
		if _, ok := subFace.NominalGlyph(unused); ok {
			t.Fatalf("unused rune %q should not be in subset cmap", unused)
		}
	}

	// Verify gofpdf accepts the subsetted TTF without error.
	pdf := gofpdf.New("P", "pt", "A4", "")
	pdf.AddUTF8FontFromBytes("RobotoSub", "", sub)
	pdf.AddPage()
	pdf.SetFont("RobotoSub", "", 16)
	pdf.Text(20, 40, "Olá ação é!")
	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		t.Fatalf("gofpdf failed on subsetted TTF: %v", err)
	}
	if !bytes.HasPrefix(buf.Bytes(), []byte("%PDF-")) {
		t.Fatalf("expected valid PDF output, got %q", buf.Bytes()[:min(16, buf.Len())])
	}

	// Verify >90% reduction on the full bundled Inter-Regular.ttf.
	interPath := filepath.Join("..", "export", "fonts", "Inter-Regular.ttf")
	inter, err := os.ReadFile(interPath)
	if err != nil {
		t.Fatal(err)
	}
	interSub, ok, err := SubsetTTF(inter, []rune("Paprika 123"))
	if err != nil || !ok {
		t.Fatalf("SubsetTTF Inter: ok=%v err=%v", ok, err)
	}
	if len(interSub) >= len(inter)/10 {
		t.Fatalf("expected >90%% reduction on full Inter, got %d from %d bytes", len(interSub), len(inter))
	}
	t.Logf("Inter-Regular.ttf subset: %d -> %d bytes (%.1f%% smaller)", len(inter), len(interSub), 100*(1-float64(len(interSub))/float64(len(inter))))
}

func TestEmbeddingAllowedByFSType(t *testing.T) {
	robotoPath := filepath.Join("..", "server", "testdata", "fonts", "Roboto-Regular.ttf")
	ttf, err := os.ReadFile(robotoPath)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name      string
		fsType    uint16
		allow     bool
		noSub     bool
		embedding Embedding
	}{
		{"installable", 0x0000, true, false, EmbeddingInstallable},
		{"restricted", 0x0002, false, false, EmbeddingRestricted},
		{"preview-print", 0x0004, true, false, EmbeddingPreviewPrint},
		{"editable", 0x0008, true, false, EmbeddingEditable},
		{"no-subsetting", 0x0104, true, true, EmbeddingPreviewPrint},
		{"bitmap-only", 0x0200, false, false, EmbeddingBitmapOnly},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			info, err := Inspect(patchFSType(t, ttf, tc.fsType))
			if err != nil {
				t.Fatal(err)
			}
			if got := EmbeddingAllowed(info); got != tc.allow {
				t.Fatalf("EmbeddingAllowed(0x%04x) = %v, want %v", tc.fsType, got, tc.allow)
			}
			if info.NoSubsetting != tc.noSub {
				t.Fatalf("NoSubsetting(0x%04x) = %v, want %v", tc.fsType, info.NoSubsetting, tc.noSub)
			}
			if info.Embedding != tc.embedding {
				t.Fatalf("Embedding(0x%04x) = %q, want %q", tc.fsType, info.Embedding, tc.embedding)
			}
		})
	}
}

type mockPDFDrawer struct {
	moves, lines, cubics, closes, draws int
}

func (m *mockPDFDrawer) MoveTo(x, y float64)                                 { m.moves++ }
func (m *mockPDFDrawer) LineTo(x, y float64)                                 { m.lines++ }
func (m *mockPDFDrawer) CurveBezierCubicTo(cx0, cy0, cx1, cy1, x, y float64) { m.cubics++ }
func (m *mockPDFDrawer) ClosePath()                                          { m.closes++ }
func (m *mockPDFDrawer) DrawPath(styleStr string)                            { m.draws++ }

func TestShapeLineOutlinesSVGAndPDF(t *testing.T) {
	robotoPath := filepath.Join("..", "server", "testdata", "fonts", "Roboto-Regular.ttf")
	ttf, err := os.ReadFile(robotoPath)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := font.ParseTTF(bytes.NewReader(ttf))
	if err != nil {
		t.Fatal(err)
	}
	face := font.NewFace(parsed.Font)
	shaped := ShapeLineOutlines(face, "Hello", 24, 0)
	if shaped.AdvancePx <= 20 {
		t.Fatalf("expected positive advance width, got %v", shaped.AdvancePx)
	}
	if len(shaped.Glyphs) != 5 {
		t.Fatalf("expected 5 glyph outlines, got %d", len(shaped.Glyphs))
	}
	d := shaped.SVGPathD(10, 30)
	if !strings.HasPrefix(d, "M") || !strings.HasSuffix(d, "Z") {
		t.Fatalf("unexpected SVG path d: %q", d[:min(80, len(d))])
	}
	var drawer mockPDFDrawer
	shaped.DrawPDF(&drawer, 10, 30)
	if drawer.moves == 0 || drawer.cubics == 0 || drawer.closes == 0 || drawer.draws != 1 {
		t.Fatalf("unexpected PDF draw counts: %+v", drawer)
	}
}
