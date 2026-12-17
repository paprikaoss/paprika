package core

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-text/typesetting/di"
	"github.com/go-text/typesetting/font"
	"github.com/go-text/typesetting/language"
	"github.com/go-text/typesetting/shaping"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"golang.org/x/image/math/fixed"
)

type testFonts struct {
	faces    map[string]*ShapeFace
	fallback map[string]*ShapeFace
}

func loadShapeFace(t *testing.T, id, path string) *ShapeFace {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	f, err := font.ParseTTF(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	return &ShapeFace{ID: id, Face: f}
}

func newTestFonts(t *testing.T) *testFonts {
	inter := loadShapeFace(t, "inter-400", filepath.Join("..", "export", "fonts", "Inter-Regular.ttf"))
	bold := loadShapeFace(t, "inter-700", filepath.Join("..", "export", "fonts", "Inter-Bold.ttf"))
	arabic := loadShapeFace(t, "arabic", filepath.Join("testdata", "fonts", "NotoSansArabic-Regular.ttf"))
	return &testFonts{
		faces:    map[string]*ShapeFace{"inter|400": inter, "inter|700": bold, "fake|400": inter, "fake|700": bold},
		fallback: map[string]*ShapeFace{"Noto Sans Arabic": arabic},
	}
}

func (f *testFonts) Face(family string, weight int, _ bool) *ShapeFace {
	w := 400
	if weight >= 600 {
		w = 700
	}
	return f.faces[strings.ToLower(family)+"|"+itoaW(w)]
}

func itoaW(w int) string {
	if w == 700 {
		return "700"
	}
	return "400"
}

func (f *testFonts) Fallback(r rune, _ string, _ int, _ bool) *ShapeFace {
	if r >= 0x0600 && r <= 0x06FF {
		return f.fallback["Noto Sans Arabic"]
	}
	return nil
}

func shapeStyle(size float64) ShapeStyle {
	return ShapeStyle{family: "Fake", weight: 400, fontSize: size, lineHeight: 1.4}
}

func TestShapeTextMatchesTheInterTablesOnLatinText(t *testing.T) {
	fonts := newTestFonts(t)
	text := "Paprika draws text in any family now, with real advances and line breaks"
	run := ShapeText(fonts, fonts.Face("Fake", 400, false), text, shapeStyle(16), 200, true, "", 1)
	style := TextStyleAt{Face: TextFaceFor("Inter", 400), FontSize: 16}
	_, want := BreakLines(text, func(int) TextStyleAt { return style }, 0, 200, true, 16, true)
	if len(run.Lines) != len(want) {
		t.Fatalf("lines: %d, Inter tables %d", len(run.Lines), len(want))
	}
	for i, l := range run.Lines {
		got := l.Glyphs[len(l.Glyphs)-1].X
		exp := want[i].Glyphs[len(want[i].Glyphs)-1]
		if math.Abs(got-exp) > 2 {
			t.Errorf("line %d: last glyph at %.3f, Inter tables %.3f", i, got, exp)
		}
	}
	if run.Missing != 0 || len(run.Fonts) != 1 || run.Fonts[0] != "inter-400" {
		t.Fatalf("fonts %v missing %d", run.Fonts, run.Missing)
	}
	if run.Lines[0].Baseline != TextGlyphRunOfLine0(t, text) {
		t.Fatalf("baseline %v", run.Lines[0].Baseline)
	}
}

func TextGlyphRunOfLine0(t *testing.T, text string) float64 {
	t.Helper()
	r, err := ApplyOps(CreateDocument("t", "d"), []any{jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "text", "id", "t1", "x", 0.0, "y", 0.0, "width", 200.0, "height", "hug", "text", text, "fontSize", 16.0))})
	if err != nil {
		t.Fatal(err)
	}
	run := TextGlyphRunOf(r.Doc, GetNode(r.Doc, "t1"), 200, 1)
	return run.Lines[0].Baseline
}

func TestShapeTextFallsBackPerScriptAndOrdersRightToLeft(t *testing.T) {
	fonts := newTestFonts(t)
	run := ShapeText(fonts, fonts.Face("Fake", 400, false), "Hi مرحبا!", shapeStyle(20), 0, false, "", 1)
	if len(run.Lines) != 1 || len(run.Fonts) != 2 || run.Missing != 0 {
		t.Fatalf("run: fonts %v lines %d missing %d", run.Fonts, len(run.Lines), run.Missing)
	}
	g := run.Lines[0].Glyphs
	lastLatin, firstArabic := 0.0, math.Inf(1)
	for _, x := range g[:len(g)-1] {
		if run.Fonts[x.Font] == "inter-400" {
			lastLatin = math.Max(lastLatin, x.X)
		} else {
			firstArabic = math.Min(firstArabic, x.X)
		}
	}
	if firstArabic <= lastLatin || g[len(g)-1].X <= firstArabic {
		t.Fatalf("visual order: %+v", g)
	}
	arabic := 0
	for _, x := range g {
		if run.Fonts[x.Font] == "arabic" {
			arabic++
		}
	}
	if arabic < 4 {
		t.Fatalf("arabic glyphs: %d", arabic)
	}
	if run.Fonts[g[len(g)-1].Font] != "inter-400" {
		t.Fatal("the trailing ! should stay in the primary face")
	}
}

func TestShapeTextCountsMissingGlyphs(t *testing.T) {
	fonts := newTestFonts(t)
	run := ShapeText(fonts, fonts.Face("Fake", 400, false), "A 漢字", shapeStyle(16), 0, false, "", 1)
	if run.Missing != 2 {
		t.Fatalf("missing: %d", run.Missing)
	}
}

func TestShapeTextSpacingAlignAndParagraphs(t *testing.T) {
	fonts := newTestFonts(t)
	face := fonts.Face("Fake", 400, false)
	plain := ShapeText(fonts, face, "abcd", shapeStyle(16), 0, false, "", 1)
	st := shapeStyle(16)
	st.letterSpacing = 2
	spaced := ShapeText(fonts, face, "abcd", st, 0, false, "", 1)
	d := spaced.Lines[0].Glyphs[3].X - plain.Lines[0].Glyphs[3].X
	if math.Abs(d-6) > 0.01 {
		t.Fatalf("letter spacing moves the 4th glyph by %.3f, want 6", d)
	}
	left := ShapeText(fonts, face, "ab", shapeStyle(16), 100, true, "", 1)
	center := ShapeText(fonts, face, "ab", shapeStyle(16), 100, true, "center", 1)
	right := ShapeText(fonts, face, "ab", shapeStyle(16), 100, true, "right", 1)
	l, c, r := left.Lines[0].Glyphs[0].X, center.Lines[0].Glyphs[0].X, right.Lines[0].Glyphs[0].X
	if math.Abs((c-l)*2-(r-l)) > 0.01 || r-l < 50 {
		t.Fatalf("align: %.3f %.3f %.3f", l, c, r)
	}
	paras := ShapeText(fonts, face, "a\n\nb", shapeStyle(10), 0, false, "", 1)
	if len(paras.Lines) != 2 || math.Abs(paras.Lines[1].Baseline-paras.Lines[0].Baseline-28) > 0.01 {
		t.Fatalf("empty paragraph keeps its line: %+v", paras.Lines)
	}
}

func TestDisplayListDrawsShapedTextWhenFontsAreGiven(t *testing.T) {
	fonts := newTestFonts(t)
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "text", "id", "fake", "x", 0.0, "y", 0.0, "width", 300.0, "height", "hug", "text", "Hello مرحبا", "fontSize", 16.0, "fontFamily", "Fake, serif")),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "text", "id", "inter", "x", 0.0, "y", 100.0, "width", "hug", "height", "hug", "text", "Plain", "fontSize", 16.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "text", "id", "gone", "x", 0.0, "y", 200.0, "width", "hug", "height", "hug", "text", "Nope", "fontSize", 16.0, "fontFamily", "Unknown")),
	})
	if err != nil {
		t.Fatal(err)
	}
	boxes, err := Layout(r.Doc, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	without := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{Standalone: true})
	if without.Painted["fake"] || !without.Painted["inter"] || len(without.Fonts) != 0 {
		t.Fatalf("without fonts: %v %v", without.Painted, without.Fonts)
	}
	if !strings.HasPrefix(without.Texts, "400 16|") {
		t.Fatalf("without fonts texts: %q", without.Texts)
	}
	if rule := StandaloneRule(r.Doc, GetNode(r.Doc, "fake")); rule == nil || rule.ID != "text-font" {
		t.Fatalf("rule without fonts: %v", rule)
	}
	with := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{Standalone: true, Fonts: fonts})
	if !with.Painted["fake"] || !with.Painted["inter"] || with.Painted["gone"] {
		t.Fatalf("with fonts: %v", with.Painted)
	}
	if strings.Join(with.Fonts, ",") != "inter-400,arabic" {
		t.Fatalf("fonts: %v", with.Fonts)
	}
	texts := strings.Split(with.Texts, "\n")
	if len(texts) != 2 || !strings.HasPrefix(texts[0], "g 16|") || !strings.HasPrefix(texts[1], "g 16|") {
		t.Fatalf("texts: %q", texts)
	}
	if StandaloneRuleWith(r.Doc, GetNode(r.Doc, "gone"), fonts) == nil {
		t.Fatal("a family the font set lacks still falls back")
	}
	if wasm := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{}); wasm.Painted["fake"] || !strings.HasPrefix(wasm.Texts, "400 16|") {
		t.Fatalf("the browser path is unchanged: painted=%v texts=%q", wasm.Painted, wasm.Texts)
	}
}

func TestShapeTextGivesASpaceTheAdvanceOfTheFontThatOwnsIt(t *testing.T) {
	fonts := newTestFonts(t)
	inter := fonts.Face("Inter", 400, false)
	arabic := fonts.fallback["Noto Sans Arabic"]
	size := fixed.I(20)
	runes := []rune("ب ")
	shape := func(f *ShapeFace) shaping.Output {
		return (&shaping.HarfbuzzShaper{}).Shape(shaping.Input{Text: runes, RunStart: 0, RunEnd: len(runes), Direction: di.DirectionRTL, Face: f.Face, Size: size, Script: language.Arabic})
	}
	out := shape(arabic)
	fm := &shapeFontmap{chain: []*ShapeFace{inter}, fonts: fonts, byFace: map[*font.Face]*ShapeFace{}}
	fm.fixSpaces(&out, runes, size)
	gid, _ := inter.Face.NominalGlyph(' ')
	want := fixed.Int26_6(math.Round(float64(inter.Face.HorizontalAdvance(gid)) * float64(size) / float64(inter.Face.Upem())))
	for _, g := range out.Glyphs {
		if runes[g.TextIndex()] == ' ' && g.Advance != want {
			t.Fatalf("space advance %v, Inter %v", g.Advance, want)
		}
	}
	var sum fixed.Int26_6
	for _, g := range out.Glyphs {
		sum += g.Advance
	}
	if sum != out.Advance {
		t.Fatalf("run advance %v, glyphs %v", out.Advance, sum)
	}
}

func TestMeasureShapedTextMatchesInterTablesOnLatinText(t *testing.T) {
	fonts := newTestFonts(t)
	face := fonts.Face("Fake", 400, false)
	for _, tc := range []struct {
		name string
		text string
		size float64
		lh   float64
		ls   float64
		maxW float64
		wrap bool
		tolW float64
	}{
		{"hug", "Paprika draws text in any family", 16, 1.4, 0, 0, false, 1.5},
		{"hug-spacing", "Hello world", 16, 1.4, 2, 0, false, 1.0},
		{"wrap", "Paprika draws text in any family now, with real advances and line breaks", 16, 1.4, 0, 200, true, 3.0},
		{"long-word", "Supercalifragilisticexpialidocious word", 14, 1.4, 0, 90, true, 2.0},
		{"empty", "", 16, 1.4, 0, 0, false, 0.01},
		{"paragraphs", "a\n\nb", 10, 1.4, 0, 0, false, 0.5},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := ShapeStyle{family: "Fake", weight: 400, fontSize: tc.size, lineHeight: tc.lh, letterSpacing: tc.ls}
			got := MeasureShapedText(fonts, face, tc.text, st, tc.maxW, tc.wrap)
			want := MeasureText(tc.text, tc.size, 400, tc.lh, tc.ls, tc.maxW, tc.wrap)
			if got.Lines != want.Lines {
				t.Fatalf("lines=%d, want %d (got=%+v want=%+v)", got.Lines, want.Lines, got, want)
			}
			if math.Abs(got.Width-want.Width) > tc.tolW {
				t.Fatalf("width=%.3f, want %.3f (tol %.2f)", got.Width, want.Width, tc.tolW)
			}
			if math.Abs(got.Height-want.Height) > 0.01 {
				t.Fatalf("height=%.3f, want %.3f", got.Height, want.Height)
			}
			// Parity with ShapeText (what paprika-render actually paints).
			if tc.text != "" && !strings.Contains(tc.text, "\n\n") {
				run := ShapeText(fonts, face, tc.text, st, tc.maxW, tc.wrap, "", 1)
				if len(run.Lines) != got.Lines {
					t.Fatalf("MeasureShapedText lines=%d != ShapeText lines=%d", got.Lines, len(run.Lines))
				}
			}
		})
	}
}

func TestLayoutWithFontsUsesRealMetricsForNonInterHugAndWrap(t *testing.T) {
	fonts := newTestFonts(t)
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "row", "x", 0.0, "y", 0.0, "width", "hug", "height", "hug",
			"layout", jsonv.NewObject("mode", "row", "gap", 8.0, "padding", 0.0),
			"children", []any{
				jsonv.NewObject("type", "text", "id", "narrow", "text", "iiiiiiiiii", "fontFamily", "Fake, sans-serif", "fontSize", 16.0, "width", "hug", "height", "hug"),
				jsonv.NewObject("type", "text", "id", "wide", "text", "WWWWWWWWWW", "fontFamily", "Fake, sans-serif", "fontSize", 16.0, "width", "hug", "height", "hug"),
			},
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "text", "id", "wrapped", "x", 0.0, "y", 60.0, "width", 120.0, "height", "hug",
			"text", "WWWWW WWWWW WWWWW", "fontFamily", "Fake, sans-serif", "fontSize", 16.0, "lineHeight", 1.4,
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "text", "id", "rich", "x", 0.0, "y", 200.0, "width", "hug", "height", "hug",
			"text", "Hello BIG", "fontFamily", "Fake, sans-serif", "fontSize", 16.0, "lineHeight", 1.5,
			"runs", []any{jsonv.NewObject("start", 6.0, "end", 9.0, "fontSize", 32.0, "fontWeight", 700.0)},
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "text", "id", "missing", "x", 0.0, "y", 300.0, "width", "hug", "height", "hug",
			"text", "WWWWWWWWWW", "fontFamily", "NotInstalled", "fontSize", 16.0,
		)),
	})
	if err != nil {
		t.Fatal(err)
	}

	est, err := Layout(r.Doc, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	real, err := Layout(r.Doc, LayoutOptions{Fonts: fonts})
	if err != nil {
		t.Fatal(err)
	}

	// Without Fonts, estimate gives identical width to "iiiiiiiiii" and "WWWWWWWWWW".
	if math.Abs(est["narrow"].Width-est["wide"].Width) > 0.01 {
		t.Fatalf("expected estimate widths to match, got narrow=%.2f wide=%.2f", est["narrow"].Width, est["wide"].Width)
	}
	// With Fonts, real Inter outlines make "WWWWWWWWWW" > 3x wider than "iiiiiiiiii".
	if real["narrow"].Width >= est["narrow"].Width*0.6 {
		t.Fatalf("expected narrow real width < 60%% of estimate, got real=%.2f est=%.2f", real["narrow"].Width, est["narrow"].Width)
	}
	if real["wide"].Width <= est["wide"].Width*1.4 {
		t.Fatalf("expected wide real width > 140%% of estimate, got real=%.2f est=%.2f", real["wide"].Width, est["wide"].Width)
	}
	// Parent hug row tracks the sum of real widths + gap.
	wantRowW := Round4(real["narrow"].Width + real["wide"].Width + 8)
	if math.Abs(real["row"].Width-wantRowW) > 0.01 {
		t.Fatalf("row width=%.3f, want %.3f", real["row"].Width, wantRowW)
	}
	// Fixed-width wide words wrap into more lines under real metrics than estimate.
	if real["wrapped"].Height <= est["wrapped"].Height {
		t.Fatalf("expected wrapped height under real metrics (%.2f) > estimate (%.2f)", real["wrapped"].Height, est["wrapped"].Height)
	}
	// Rich text line height follows the 32px run (32 * 1.5 = 48).
	if math.Abs(real["rich"].Height-48) > 0.01 {
		t.Fatalf("rich height=%.2f, want 48", real["rich"].Height)
	}
	// Unknown family falls back cleanly to the deterministic estimate.
	if real["missing"].Width != est["missing"].Width || real["missing"].Height != est["missing"].Height {
		t.Fatalf("missing font fallback mismatch: real=%+v est=%+v", real["missing"], est["missing"])
	}
}

func TestLintDocumentWithFontsDetectsRealOverflowAndTextClip(t *testing.T) {
	fonts := newTestFonts(t)
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{
		// Estimate width of "WWWWWWWWWW" at 16px is ~88.3px, so a 110px row fits under FontAvg,
		// but real width is ~155px so real-font lint catches layout-overflow.
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "card", "name", "Card", "x", 0.0, "y", 0.0, "width", 110.0, "height", 40.0, "fill", "#ffffff",
			"layout", jsonv.NewObject("mode", "row", "padding", 4.0),
			"children", []any{
				jsonv.NewObject("type", "text", "id", "label", "name", "Label", "text", "WWWWWWWWWW", "fontFamily", "Fake", "fontSize", 16.0, "color", "#111111", "width", "hug", "height", "hug"),
			},
		)),
		// Clipped fixed-height frame where "WWWWW WWWWW" wraps to 2 lines under real font (not under estimate).
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "clipbox", "name", "ClipBox", "x", 0.0, "y", 80.0, "width", 110.0, "height", 26.0, "clip", true, "fill", "#ffffff",
			"children", []any{
				jsonv.NewObject("type", "text", "id", "clipped", "name", "Clipped", "text", "WWWWW WWWWW", "fontFamily", "Fake", "fontSize", 16.0, "lineHeight", 1.4, "color", "#111111", "x", 0.0, "y", 0.0, "width", 104.0, "height", 24.0),
			},
		)),
	})
	if err != nil {
		t.Fatal(err)
	}

	without := LintDocumentOpts(r.Doc, LintOpts{})
	for _, iss := range without {
		if iss.Rule == "layout-overflow" || iss.Rule == "text-clip" {
			t.Fatalf("estimate lint unexpectedly flagged %s: %s", iss.Rule, iss.Message)
		}
	}

	with := LintDocumentOpts(r.Doc, LintOpts{Fonts: fonts})
	var sawOverflow, sawClip bool
	for _, iss := range with {
		if iss.Rule == "layout-overflow" && iss.NodeID == "card" {
			sawOverflow = true
		}
		if iss.Rule == "text-clip" && iss.NodeID == "clipped" {
			sawClip = true
		}
	}
	if !sawOverflow || !sawClip {
		t.Fatalf("expected layout-overflow and text-clip with real fonts, got %+v", with)
	}
}

func TestShapeTextKernsInterPairs(t *testing.T) {
	fonts := newTestFonts(t)
	inter := fonts.Face("Inter", 400, false)
	st := ShapeStyle{family: "Inter", weight: 400, fontSize: 24, lineHeight: 1.4}
	// Pairs whose first glyph sits beyond the first 64 glyphs of Inter's PairPos2
	// coverage (V, T, W) were silently unkerned before go-text/typesetting#279.
	for _, pair := range []string{"AV", "VA", "AT", "TA", "Wa", "Ty"} {
		run := ShapeText(fonts, inter, pair, st, 0, false, "", 1)
		if len(run.Lines) != 1 || len(run.Lines[0].Glyphs) != 2 {
			t.Fatalf("%q: unexpected shaped run %+v", pair, run)
		}
		rs := []rune(pair)
		g0, _ := inter.Face.NominalGlyph(rs[0])
		rawAdv := float64(inter.Face.HorizontalAdvance(g0)) * 24 / float64(inter.Face.Upem())
		gotX := run.Lines[0].Glyphs[1].X
		if rawAdv-gotX < 0.8 {
			t.Errorf("%q: expected negative Inter GPOS kerning, raw=%.3f shaped=%.3f", pair, rawAdv, gotX)
		}
	}
}

func BenchmarkDisplayListInter200(b *testing.B) {
	inter := loadShapeFaceB(b, "inter-400", filepath.Join("..", "export", "fonts", "Inter-Regular.ttf"))
	fonts := &testFonts{faces: map[string]*ShapeFace{"inter|400": inter}}
	children := make([]any, 0, 200)
	for i := range 200 {
		children = append(children, jsonv.NewObject(
			"type", "text",
			"id", "t"+string(rune('a'+(i%26)))+string(rune('0'+(i/26))),
			"text", "Row "+string(rune('A'+(i%26)))+string(rune('0'+(i/26)))+": Inter Waffle AVATAR, Type overview",
			"fontSize", 15.0,
			"width", "hug",
			"height", "hug",
		))
	}
	r, err := ApplyOps(CreateDocument("bench", "d"), []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "col", "x", 0.0, "y", 0.0, "width", "hug", "height", "hug",
			"layout", jsonv.NewObject("mode", "column", "gap", 8.0, "padding", 16.0),
			"children", children,
		)),
	})
	if err != nil {
		b.Fatal(err)
	}
	boxes, err := Layout(r.Doc, LayoutOptions{})
	if err != nil {
		b.Fatal(err)
	}
	b.Run("tables", func(b *testing.B) {
		for b.Loop() {
			dl := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{Standalone: true})
			if dl.Count < 200 {
				b.Fatalf("expected >= 200 items, got %d", dl.Count)
			}
		}
	})
	b.Run("shaped", func(b *testing.B) {
		for b.Loop() {
			dl := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{Standalone: true, Fonts: fonts})
			if dl.Count < 200 || len(dl.Fonts) == 0 {
				b.Fatalf("expected >= 200 shaped items, got count=%d fonts=%v", dl.Count, dl.Fonts)
			}
		}
	})
}

func BenchmarkLayoutRealFont200(b *testing.B) {
	inter := loadShapeFaceB(b, "inter-400", filepath.Join("..", "export", "fonts", "Inter-Regular.ttf"))
	fonts := &testFonts{faces: map[string]*ShapeFace{"inter|400": inter, "fake|400": inter}}
	ops := make([]any, 0, 201)
	children := make([]any, 0, 200)
	for i := range 200 {
		children = append(children, jsonv.NewObject(
			"type", "text",
			"id", "t"+string(rune('a'+(i%26)))+string(rune('0'+(i/26))),
			"text", "Row "+string(rune('A'+(i%26)))+string(rune('0'+(i/26)))+": Quarterly performance overview and regional metrics",
			"fontFamily", "Fake, sans-serif",
			"fontSize", 15.0,
			"width", "hug",
			"height", "hug",
		))
	}
	ops = append(ops, jsonv.NewObject("op", "create", "node", jsonv.NewObject(
		"type", "frame", "id", "col", "x", 0.0, "y", 0.0, "width", "hug", "height", "hug",
		"layout", jsonv.NewObject("mode", "column", "gap", 8.0, "padding", 16.0),
		"children", children,
	)))
	r, err := ApplyOps(CreateDocument("bench", "d"), ops)
	if err != nil {
		b.Fatal(err)
	}
	b.Run("estimate", func(b *testing.B) {
		for b.Loop() {
			if _, err := Layout(r.Doc, LayoutOptions{}); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("real-font", func(b *testing.B) {
		for b.Loop() {
			if _, err := Layout(r.Doc, LayoutOptions{Fonts: fonts}); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func loadShapeFaceB(b *testing.B, id, path string) *ShapeFace {
	b.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		b.Fatal(err)
	}
	f, err := font.ParseTTF(bytes.NewReader(raw))
	if err != nil {
		b.Fatal(err)
	}
	return &ShapeFace{ID: id, Face: f}
}
