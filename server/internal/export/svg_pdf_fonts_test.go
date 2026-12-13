package export

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/go-text/typesetting/font"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func loadTestRobotoTTF(t testing.TB) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "server", "testdata", "fonts", "Roboto-Regular.ttf"))
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func patchTestFSType(t testing.TB, sfnt []byte, fsType uint16) []byte {
	t.Helper()
	out := slices.Clone(sfnt)
	numTables := int(binary.BigEndian.Uint16(out[4:6]))
	for i := range numTables {
		rec := out[12+i*16 : 12+(i+1)*16]
		if string(rec[0:4]) == "OS/2" {
			off := int(binary.BigEndian.Uint32(rec[8:12]))
			binary.BigEndian.PutUint16(out[off+8:off+10], fsType)
			return out
		}
	}
	t.Fatal("OS/2 table not found")
	return nil
}

func makeFontDoc(t testing.TB, family string, ttfBytes []byte, text string, extraNodeProps ...any) *core.Document {
	t.Helper()
	doc := core.CreateDocument("font-export-test", "doc-font-test")
	ops := []any{}
	if len(ttfBytes) > 0 {
		ops = append(ops, jsonv.NewObject(
			"op", "set_fonts",
			"fonts", jsonv.NewObject(
				"test-font", jsonv.NewObject(
					"family", family,
					"weight", 400.0,
					"italic", false,
					"format", "ttf",
					"src", fonts.DataURI("ttf", ttfBytes),
				),
			),
		))
	}
	nodePairs := []any{
		"id", "t1",
		"type", "text",
		"name", "Headline",
		"x", 16.0,
		"y", 16.0,
		"width", 240.0,
		"height", 40.0,
		"text", text,
		"fontFamily", family,
		"fontSize", 24.0,
		"fontWeight", 400.0,
		"color", "#112233",
		"visible", true,
	}
	nodePairs = append(nodePairs, extraNodeProps...)
	ops = append(ops, jsonv.NewObject(
		"op", "create",
		"node", jsonv.NewObject(nodePairs...),
	))
	res, err := core.ApplyOps(doc, ops)
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	return res.Doc
}

var dataURIRe = regexp.MustCompile(`src:url\("data:font/ttf;base64,([^"]+)"\)`)

func TestExportSVGWithFontsSubsetsAndOutlinesRestricted(t *testing.T) {
	roboto := loadTestRobotoTTF(t)

	t.Run("embeddable workspace TTF is subsetted into @font-face", func(t *testing.T) {
		doc := makeFontDoc(t, "Roboto", roboto, "Hello")
		res, err := ExportSVGWithFonts(doc, "t1", nil, nil)
		if err != nil {
			t.Fatalf("ExportSVGWithFonts: %v", err)
		}
		if len(res.Warnings) != 0 {
			t.Fatalf("unexpected warnings: %v", res.Warnings)
		}
		if !strings.Contains(res.SVG, `@font-face{font-family:"Roboto";font-weight:400;font-style:normal;`) {
			t.Fatalf("expected @font-face for Roboto in SVG:\n%s", res.SVG[:min(400, len(res.SVG))])
		}
		m := dataURIRe.FindStringSubmatch(res.SVG)
		if len(m) != 2 {
			t.Fatal("missing data:font/ttf;base64 URI in SVG")
		}
		decoded, err := base64.StdEncoding.DecodeString(m[1])
		if err != nil {
			t.Fatalf("decode embedded TTF: %v", err)
		}
		if len(decoded) >= len(roboto)/2 {
			t.Fatalf("expected subsetted TTF < 50%% of original, got %d vs %d", len(decoded), len(roboto))
		}
		parsed, err := font.ParseTTF(bytes.NewReader(decoded))
		if err != nil {
			t.Fatalf("ParseTTF on SVG subset: %v", err)
		}
		for _, r := range "Hello" {
			if _, ok := parsed.NominalGlyph(r); !ok {
				t.Fatalf("expected glyph for %q in embedded SVG subset", r)
			}
		}
		if _, ok := parsed.NominalGlyph('Z'); ok {
			t.Fatal("unused rune 'Z' should not be present in SVG subset")
		}
	})

	t.Run("restricted fsType=0x0002 outputs vector outlines with warning", func(t *testing.T) {
		restricted := patchTestFSType(t, roboto, 0x0002)
		doc := makeFontDoc(t, "Acme Restricted", restricted, "Hello")
		res, err := ExportSVGWithFonts(doc, "t1", nil, nil)
		if err != nil {
			t.Fatalf("ExportSVGWithFonts: %v", err)
		}
		if strings.Contains(res.SVG, "@font-face") {
			t.Fatal("restricted font must NOT be embedded as @font-face")
		}
		if strings.Contains(res.SVG, "<text") {
			t.Fatal("restricted font text must be replaced by vector <path> outlines")
		}
		if !strings.Contains(res.SVG, `<path d="M`) || !strings.Contains(res.SVG, `fill="#112233"`) {
			t.Fatalf("expected filled outline <path> in SVG, got:\n%s", res.SVG)
		}
		joined := strings.Join(res.Warnings, "; ")
		if !strings.Contains(joined, "Acme Restricted") || !strings.Contains(joined, "0x0002") || !strings.Contains(joined, "outlines") {
			t.Fatalf("expected restricted-embedding outline warning, got: %v", res.Warnings)
		}
	})

	t.Run("noSubsetting fsType=0x0104 embeds full font without subsetting", func(t *testing.T) {
		noSub := patchTestFSType(t, roboto, 0x0104)
		doc := makeFontDoc(t, "NoSub Sans", noSub, "Hi")
		res, err := ExportSVGWithFonts(doc, "t1", nil, nil)
		if err != nil {
			t.Fatalf("ExportSVGWithFonts: %v", err)
		}
		m := dataURIRe.FindStringSubmatch(res.SVG)
		if len(m) != 2 {
			t.Fatal("expected embedded full TTF in SVG")
		}
		decoded, err := base64.StdEncoding.DecodeString(m[1])
		if err != nil {
			t.Fatal(err)
		}
		if len(decoded) != len(noSub) {
			t.Fatalf("expected full unsubsetted TTF (%d bytes), got %d bytes", len(noSub), len(decoded))
		}
		if !strings.Contains(strings.Join(res.Warnings, "; "), "forbids subsetting") {
			t.Fatalf("expected no-subsetting warning, got: %v", res.Warnings)
		}
	})

	t.Run("rich text runs with restricted font are outlined with run colors", func(t *testing.T) {
		restricted := patchTestFSType(t, roboto, 0x0002)
		doc := makeFontDoc(t, "Acme Restricted", restricted, "Hi Go",
			"runs", []any{
				jsonv.NewObject("start", 3.0, "end", 5.0, "color", "#ff0044"),
			},
		)
		res, err := ExportSVGWithFonts(doc, "t1", nil, nil)
		if err != nil {
			t.Fatalf("ExportSVGWithFonts rich: %v", err)
		}
		if strings.Contains(res.SVG, "<text") {
			t.Fatal("expected rich text with restricted font to be outlined")
		}
		if !strings.Contains(res.SVG, `fill="#112233"`) || !strings.Contains(res.SVG, `fill="#ff0044"`) {
			t.Fatalf("expected both base and run fill colors in outlined paths:\n%s", res.SVG)
		}
	})

	t.Run("rect without text emits no @font-face", func(t *testing.T) {
		doc := core.CreateDocument("no-text", "doc-no-text")
		applied, err := core.ApplyOps(doc, []any{
			jsonv.NewObject("op", "create", "node", jsonv.NewObject(
				"id", "r1", "type", "rect", "x", 0.0, "y", 0.0, "width", 40.0, "height", 40.0, "fill", "#000000", "visible", true,
			)),
		})
		if err != nil {
			t.Fatal(err)
		}
		res, err := ExportSVGWithFonts(applied.Doc, "r1", nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(res.SVG, "@font-face") {
			t.Fatal("rect-only SVG should not embed any @font-face")
		}
	})
}

func TestWritePDFWithFontsSubsetsAndOutlinesRestricted(t *testing.T) {
	roboto := loadTestRobotoTTF(t)

	t.Run("embeddable workspace TTF is subsetted and embedded in PDF", func(t *testing.T) {
		doc := makeFontDoc(t, "Roboto", roboto, "Hello")
		res, err := WritePDFWithFonts(doc, "t1", 1, nil)
		if err != nil {
			t.Fatalf("WritePDFWithFonts: %v", err)
		}
		if !bytes.HasPrefix(res.Data, []byte("%PDF-")) {
			t.Fatal("expected valid PDF output")
		}
		if len(res.Warnings) != 0 {
			t.Fatalf("unexpected warnings: %v", res.Warnings)
		}
		if count := bytes.Count(res.Data, []byte("/FontFile2")); count != 1 {
			t.Fatalf("expected exactly 1 embedded subset font (/FontFile2), got %d", count)
		}
	})

	t.Run("restricted fsType=0x0002 is NOT embedded in PDF and emits outlines + warning", func(t *testing.T) {
		restricted := patchTestFSType(t, roboto, 0x0002)
		doc := makeFontDoc(t, "Acme Restricted", restricted, "Hello")
		res, err := WritePDFWithFonts(doc, "t1", 1, nil)
		if err != nil {
			t.Fatalf("WritePDFWithFonts restricted: %v", err)
		}
		if !bytes.HasPrefix(res.Data, []byte("%PDF-")) {
			t.Fatal("expected valid PDF output")
		}
		if count := bytes.Count(res.Data, []byte("/FontFile2")); count != 0 {
			t.Fatalf("restricted font must NOT be embedded in PDF (/FontFile2 count=%d)", count)
		}
		joined := strings.Join(res.Warnings, "; ")
		if !strings.Contains(joined, "Acme Restricted") || !strings.Contains(joined, "0x0002") || !strings.Contains(joined, "outlines") {
			t.Fatalf("expected restricted-font outline warning in PDF, got: %v", res.Warnings)
		}
	})

	t.Run("noSubsetting fsType=0x0104 converts to outlines in PDF to honor license", func(t *testing.T) {
		noSub := patchTestFSType(t, roboto, 0x0104)
		doc := makeFontDoc(t, "NoSub Sans", noSub, "Hello")
		res, err := WritePDFWithFonts(doc, "t1", 1, nil)
		if err != nil {
			t.Fatalf("WritePDFWithFonts noSubsetting: %v", err)
		}
		if count := bytes.Count(res.Data, []byte("/FontFile2")); count != 0 {
			t.Fatalf("noSubsetting font should not be subset-embedded in PDF (/FontFile2 count=%d)", count)
		}
		if !strings.Contains(strings.Join(res.Warnings, "; "), "forbids subsetting") {
			t.Fatalf("expected no-subsetting warning in PDF, got: %v", res.Warnings)
		}
	})

	t.Run("external FontResolver feeds SVG and PDF exports", func(t *testing.T) {
		doc := makeFontDoc(t, "ExternalSans", nil, "World")
		resolver := func(family string, weight int, italic bool) ([]byte, bool) {
			if strings.EqualFold(family, "ExternalSans") {
				return roboto, true
			}
			return nil, false
		}
		svgRes, err := ExportSVGWithFonts(doc, "t1", nil, resolver)
		if err != nil {
			t.Fatalf("ExportSVGWithFonts external: %v", err)
		}
		if !strings.Contains(svgRes.SVG, `@font-face{font-family:"ExternalSans"`) {
			t.Fatal("expected @font-face for externally resolved font")
		}
		pdfRes, err := WritePDFWithFonts(doc, "t1", 1, resolver)
		if err != nil {
			t.Fatalf("WritePDFWithFonts external: %v", err)
		}
		if count := bytes.Count(pdfRes.Data, []byte("/FontFile2")); count != 1 {
			t.Fatalf("expected 1 embedded external font in PDF, got %d", count)
		}
	})
}

func BenchmarkExportSVGAndPDFWithFonts(b *testing.B) {
	inter, err := fontBytes(400)
	if err != nil {
		b.Fatal(err)
	}
	doc := makeFontDoc(b, "Inter", inter, "Paprika design tokens & typography benchmark 0123456789")
	b.Run("SVG_Subset", func(b *testing.B) {
		for range b.N {
			if _, err := ExportSVGWithFonts(doc, "t1", nil, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("PDF_Subset", func(b *testing.B) {
		for range b.N {
			if _, err := WritePDFWithFonts(doc, "t1", 1, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	restricted := patchTestFSType(b, inter, 0x0002)
	docRestricted := makeFontDoc(b, "RestrictedInter", restricted, "Paprika design tokens & typography benchmark 0123456789")
	b.Run("SVG_Outline", func(b *testing.B) {
		for range b.N {
			if _, err := ExportSVGWithFonts(docRestricted, "t1", nil, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("PDF_Outline", func(b *testing.B) {
		for range b.N {
			if _, err := WritePDFWithFonts(docRestricted, "t1", 1, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
}
