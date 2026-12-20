package core

import (
	"math"
	"slices"
	"strings"

	"github.com/go-text/typesetting/di"
	"github.com/go-text/typesetting/font"
	"github.com/go-text/typesetting/language"
	"github.com/go-text/typesetting/shaping"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"golang.org/x/image/math/fixed"
)

const shapeScale = 64

type ShapeFace struct {
	ID   string
	Face *font.Face
}

type FontSet interface {
	Face(family string, weight int, italic bool) *ShapeFace
	Fallback(r rune, lang string, weight int, italic bool) *ShapeFace
}

type ShapedGlyph struct {
	Font int
	GID  uint32
	X, Y float64
}

type ShapedLine struct {
	Baseline float64
	Glyphs   []ShapedGlyph
}

type ShapedRun struct {
	FontSize float64
	Fonts    []string
	Lines    []ShapedLine
	Missing  int
}

type ShapeStyle struct {
	family        string
	weight        int
	italic        bool
	fontSize      float64
	lineHeight    float64
	letterSpacing float64
	lang          string
}

func shapeStyleOf(doc *Document, n *Node) ShapeStyle {
	mode := ModeOf(doc, n)
	st := ShapeStyle{fontSize: 16, weight: 400, lineHeight: 1.4}
	fsRaw, _ := n.Get("fontSize")
	switch v := ResolveValue(doc, fsRaw, mode).(type) {
	case float64:
		st.fontSize = v
	case string:
		if f, err := parseFloat(v); err == nil && f != 0 {
			st.fontSize = f
		}
	}
	fwRaw, _ := n.Get("fontWeight")
	st.weight = int(ResolvedFontWeight(doc, fwRaw, mode))
	ffRaw, _ := n.Get("fontFamily")
	st.family = ResolvedFontFamily(doc, ffRaw, mode)
	lhRaw, _ := n.Get("lineHeight")
	if lhRaw == "auto" {
		st.lineHeight = AutoLineHeight
	} else if lh, ok := ResolveLength(doc, lhRaw, mode); ok && lh > 0 {
		st.lineHeight = lh
	}
	lsRaw, _ := n.Get("letterSpacing")
	st.letterSpacing, _ = ResolveLength(doc, lsRaw, mode)
	return st
}

func FamilyName(stack string) string {
	for p := range strings.SplitSeq(stack, ",") {
		name := strings.Trim(strings.TrimSpace(p), `"'`)
		if name != "" {
			return name
		}
	}
	return ""
}

func interCovers(text string) bool {
	f := decodeFace(400)
	for _, r := range text {
		if r == '\n' || r == ' ' {
			continue
		}
		if _, ok := f.advances[r]; !ok {
			return false
		}
	}
	return true
}

func primaryShapeFace(doc *Document, n *Node, fonts FontSet) (*ShapeFace, ShapeStyle, bool) {
	return shapeFaceFor(doc, n, fonts, false)
}

func renderShapeFace(doc *Document, n *Node, fonts FontSet) (*ShapeFace, ShapeStyle, bool) {
	return shapeFaceFor(doc, n, fonts, true)
}

func shapeFaceFor(doc *Document, n *Node, fonts FontSet, shapeInter bool) (*ShapeFace, ShapeStyle, bool) {
	st := shapeStyleOf(doc, n)
	if fonts == nil {
		return nil, st, false
	}
	kind := TextFaceFor(st.family, float64(st.weight)).kind
	if kind == "inter" {
		if !shapeInter && interCovers(n.Str("text")) {
			return nil, st, false
		}
		f := fonts.Face("Inter", st.weight, st.italic)
		return f, st, f != nil
	}
	f := fonts.Face(FamilyName(st.family), st.weight, st.italic)
	return f, st, f != nil
}

func ShapedTextFace(doc *Document, n *Node, fonts FontSet) bool {
	if n.Str("type") != "text" {
		return false
	}
	_, _, ok := primaryShapeFace(doc, n, fonts)
	return ok
}

type shapeFontmap struct {
	chain  []*ShapeFace
	fonts  FontSet
	st     ShapeStyle
	byFace map[*font.Face]*ShapeFace
}

func (m *shapeFontmap) remember(f *ShapeFace) *font.Face {
	if m.byFace[f.Face] == nil {
		m.byFace[f.Face] = f
	}
	return f.Face
}

func (m *shapeFontmap) ResolveFace(r rune) *font.Face {
	for _, f := range m.chain {
		if _, ok := f.Face.NominalGlyph(r); ok {
			return m.remember(f)
		}
	}
	if m.fonts != nil {
		if f := m.fonts.Fallback(r, m.st.lang, m.st.weight, m.st.italic); f != nil {
			if _, ok := f.Face.NominalGlyph(r); ok {
				m.chain = append(m.chain, f)
				return m.remember(f)
			}
		}
	}
	return m.remember(m.chain[0])
}

func ShapedRunOf(doc *Document, n *Node, boxWidth, scale float64, fonts FontSet) *ShapedRun {
	var m shapeMeasurer
	return m.shapedRunOf(doc, n, boxWidth, scale, fonts)
}

func (m *shapeMeasurer) shapedRunOf(doc *Document, n *Node, boxWidth, scale float64, fonts FontSet) *ShapedRun {
	primary, st, ok := renderShapeFace(doc, n, fonts)
	if !ok {
		return nil
	}
	w, _ := n.Get("width")
	return m.shape(fonts, primary, n.Str("text"), st, boxWidth, w != "hug", n.Str("textAlign"), scale)
}

func MeasureShapedText(fonts FontSet, primary *ShapeFace, text string, st ShapeStyle, maxWidth float64, wrap bool) TextMetrics {
	var m shapeMeasurer
	return m.measure(fonts, primary, text, st, nil, maxWidth, wrap)
}

func MeasureShapedRichText(fonts FontSet, primary *ShapeFace, text string, st ShapeStyle, runs []RichSpan, maxWidth float64, wrap bool) TextMetrics {
	var m shapeMeasurer
	return m.measure(fonts, primary, text, st, runs, maxWidth, wrap)
}

// shapeMeasurer reuses HarfBuzz shaper/plan caches, segmenter buffers, and line
// wrapper state across all text nodes laid out in a single pass.
type shapeMeasurer struct {
	shaper  shaping.HarfbuzzShaper
	seg     shaping.Segmenter
	wrapper shaping.LineWrapper
}

func (m *shapeMeasurer) measure(fonts FontSet, primary *ShapeFace, text string, st ShapeStyle, runs []RichSpan, maxWidth float64, wrap bool) TextMetrics {
	if st.lineHeight <= 0 {
		st.lineHeight = 1.4
	}
	if text == "" {
		return TextMetrics{Width: 0, Height: Round4(st.fontSize * st.lineHeight), Lines: 1}
	}
	unit := 1 / (64.0 * shapeScale)
	spacing := fixed.Int26_6(math.Round(st.letterSpacing * 64 * shapeScale))
	doWrap := wrap && maxWidth > 0
	maxWFixed := fixed.Int26_6(math.MaxInt32 / 2)
	if doWrap {
		maxWFixed = fixed.Int26_6(math.Round((maxWidth + textEps) * 64 * shapeScale))
	}
	lang := language.NewLanguage("en")
	if st.lang != "" {
		lang = language.NewLanguage(st.lang)
	}
	baseChain := func(face *ShapeFace, weight int, italic bool) *shapeFontmap {
		chain := []*ShapeFace{face}
		if inter := fonts.Face("Inter", weight, italic); inter != nil && inter.ID != face.ID {
			chain = append(chain, inter)
		}
		style := st
		style.weight = weight
		style.italic = italic
		return &shapeFontmap{chain: chain, fonts: fonts, st: style, byFace: map[*font.Face]*ShapeFace{}}
	}
	baseFM := baseChain(primary, st.weight, st.italic)
	baseSizeFixed := fixed.Int26_6(math.Round(st.fontSize * 64 * shapeScale))
	familyName := FamilyName(st.family)

	maxLineW := 0.0
	height := 0.0
	lineCount := 0
	paraUnit := 0

	type spanKey struct {
		size   float64
		weight int
		italic bool
	}

	for para := range strings.SplitSeq(text, "\n") {
		runes := []rune(para)
		utf16Len := 0
		for _, r := range runes {
			if r > 0xffff {
				utf16Len += 2
			} else {
				utf16Len++
			}
		}
		if len(runes) == 0 {
			lineCount++
			height += st.fontSize * st.lineHeight
			paraUnit += 1
			continue
		}

		var outs []shaping.Output
		var runeSizes []float64
		if len(runs) == 0 {
			input := shaping.Input{
				Text: runes, RunStart: 0, RunEnd: len(runes),
				Direction: di.DirectionLTR, Face: primary.Face, Size: baseSizeFixed,
				Script: language.LookupScript(runes[0]), Language: lang,
			}
			parts := m.seg.Split(input, baseFM)
			outs = make([]shaping.Output, len(parts))
			for i, p := range parts {
				outs[i] = m.shaper.ShapeNoExtents(p)
				baseFM.fixSpaces(&outs[i], runes, baseSizeFixed)
				if spacing != 0 {
					addLetterSpacing(&outs[i], spacing)
				}
			}
		} else {
			runeStyles := make([]spanKey, len(runes))
			runeSizes = make([]float64, len(runes))
			u := paraUnit
			for i, r := range runes {
				sk := spanKey{size: st.fontSize, weight: st.weight, italic: st.italic}
				for _, run := range runs {
					if u >= run.Start && u < run.End {
						sk = spanKey{size: run.FontSize, weight: int(run.FontWeight), italic: run.Italic}
						break
					}
				}
				runeStyles[i] = sk
				runeSizes[i] = sk.size
				if r > 0xffff {
					u += 2
				} else {
					u++
				}
			}
			for start := 0; start < len(runes); {
				sk := runeStyles[start]
				end := start + 1
				for end < len(runes) && runeStyles[end] == sk {
					end++
				}
				face := primary
				fm := baseFM
				if sk.weight != st.weight || sk.italic != st.italic {
					if alt := fonts.Face(familyName, sk.weight, sk.italic); alt != nil {
						face = alt
					}
					fm = baseChain(face, sk.weight, sk.italic)
				}
				sz := fixed.Int26_6(math.Round(sk.size * 64 * shapeScale))
				input := shaping.Input{
					Text: runes, RunStart: start, RunEnd: end,
					Direction: di.DirectionLTR, Face: face.Face, Size: sz,
					Script: language.LookupScript(runes[start]), Language: lang,
				}
				parts := m.seg.Split(input, fm)
				for _, p := range parts {
					o := m.shaper.ShapeNoExtents(p)
					fm.fixSpaces(&o, runes, sz)
					if spacing != 0 {
						addLetterSpacing(&o, spacing)
					}
					outs = append(outs, o)
				}
				start = end
			}
		}
		paraUnit += utf16Len + 1

		if !doWrap {
			var adv fixed.Int26_6
			lineMaxSize := st.fontSize
			for _, o := range outs {
				adv += o.Advance
			}
			// Trim trailing whitespace advance to match LineWrapper / BreakLines.
			for _, o := range slices.Backward(outs) {
				trimmed := false
				for _, g := range slices.Backward(o.Glyphs) {
					if isSpaceRune(runes, g.TextIndex()) {
						adv -= g.Advance
						trimmed = true
					} else {
						trimmed = false
						break
					}
				}
				if !trimmed {
					break
				}
			}
			for _, sz := range runeSizes {
				if sz > lineMaxSize {
					lineMaxSize = sz
				}
			}
			if w := float64(adv) * unit; w > maxLineW {
				maxLineW = w
			}
			lineCount++
			height += lineMaxSize * st.lineHeight
			continue
		}

		lines, _ := m.wrapper.WrapParagraphF(shaping.WrapConfig{Direction: di.DirectionLTR}, maxWFixed, runes, shaping.NewSliceIterator(outs))
		if len(lines) == 0 {
			lineCount++
			height += st.fontSize * st.lineHeight
			continue
		}
		for _, line := range lines {
			var adv fixed.Int26_6
			lineMaxSize := st.fontSize
			for _, o := range line {
				adv += o.Advance
				if runeSizes != nil {
					end := min(o.Runes.Offset+o.Runes.Count, len(runeSizes))
					for ri := max(0, o.Runes.Offset); ri < end; ri++ {
						if runeSizes[ri] > lineMaxSize {
							lineMaxSize = runeSizes[ri]
						}
					}
				}
			}
			if w := float64(adv) * unit; w > maxLineW {
				maxLineW = w
			}
			lineCount++
			height += lineMaxSize * st.lineHeight
		}
	}
	return TextMetrics{Width: Round4(maxLineW), Height: Round4(height), Lines: lineCount}
}

func ShapeText(fonts FontSet, primary *ShapeFace, text string, st ShapeStyle, boxWidth float64, wrap bool, align string, scale float64) *ShapedRun {
	var m shapeMeasurer
	return m.shape(fonts, primary, text, st, boxWidth, wrap, align, scale)
}

func (m *shapeMeasurer) shape(fonts FontSet, primary *ShapeFace, text string, st ShapeStyle, boxWidth float64, wrap bool, align string, scale float64) *ShapedRun {
	if scale <= 0 {
		scale = 1
	}
	chain := []*ShapeFace{primary}
	if inter := fonts.Face("Inter", st.weight, st.italic); inter != nil && inter.ID != primary.ID {
		chain = append(chain, inter)
	}
	fm := &shapeFontmap{chain: chain, fonts: fonts, st: st, byFace: map[*font.Face]*ShapeFace{}}
	run := &ShapedRun{FontSize: st.fontSize}
	index := map[string]int{}
	fontIndex := func(f *ShapeFace) int {
		if i, ok := index[f.ID]; ok {
			return i
		}
		index[f.ID] = len(run.Fonts)
		run.Fonts = append(run.Fonts, f.ID)
		return len(run.Fonts) - 1
	}

	size := fixed.Int26_6(math.Round(st.fontSize * 64 * shapeScale))
	unit := 1 / (64.0 * shapeScale)
	spacing := fixed.Int26_6(math.Round(st.letterSpacing * 64 * shapeScale))
	maxWidth := fixed.Int26_6(math.MaxInt32 / 2)
	if wrap && boxWidth > 0 {
		maxWidth = fixed.Int26_6(math.Round((boxWidth + textEps) * 64 * shapeScale))
	}
	lang := language.NewLanguage("en")
	if st.lang != "" {
		lang = language.NewLanguage(st.lang)
	}

	ascent, descent := faceExtents(primary.Face, st.fontSize, scale)
	content := ascent + descent
	lh := math.Floor(st.fontSize*st.lineHeight*scale*64+1e-6) / (scale * 64)
	top := 0.0
	for para := range strings.SplitSeq(text, "\n") {
		runes := []rune(para)
		if len(runes) == 0 {
			top += lh
			continue
		}
		input := shaping.Input{
			Text: runes, RunStart: 0, RunEnd: len(runes),
			Direction: di.DirectionLTR, Face: primary.Face, Size: size,
			Script: language.LookupScript(runes[0]), Language: lang,
		}
		parts := m.seg.Split(input, fm)
		outs := make([]shaping.Output, len(parts))
		for i, p := range parts {
			outs[i] = m.shaper.Shape(p)
			fm.fixSpaces(&outs[i], runes, size)
			if spacing != 0 {
				addLetterSpacing(&outs[i], spacing)
			}
		}
		lines, _ := m.wrapper.WrapParagraphF(shaping.WrapConfig{Direction: di.DirectionLTR}, maxWidth, runes, shaping.NewSliceIterator(outs))
		for _, line := range lines {
			ordered := make([]shaping.Output, len(line))
			for _, o := range line {
				if int(o.VisualIndex) < len(ordered) {
					ordered[o.VisualIndex] = o
				}
			}
			width := fixed.Int26_6(0)
			for _, o := range ordered {
				width += o.Advance
			}
			offset := 0.0
			switch align {
			case "center":
				offset = (boxWidth - float64(width)*unit) / 2
			case "right":
				offset = boxWidth - float64(width)*unit
			}
			baseline := top + math.Floor((lh-content)/2*scale+1e-6)/scale + ascent
			sl := ShapedLine{Baseline: Round4(baseline)}
			pen := fixed.Int26_6(0)
			for _, o := range ordered {
				face := fm.byFace[o.Face]
				if face == nil {
					face = primary
				}
				fi := fontIndex(face)
				for _, g := range o.Glyphs {
					if isSpaceRune(runes, g.TextIndex()) {
						pen += g.Advance
						continue
					}
					if g.GlyphID == 0 {
						run.Missing++
					}
					sl.Glyphs = append(sl.Glyphs, ShapedGlyph{
						Font: fi,
						GID:  uint32(g.GlyphID),
						X:    Round4(float64(pen+g.XOffset)*unit + offset),
						Y:    Round4(baseline - float64(g.YOffset)*unit),
					})
					pen += g.Advance
				}
			}
			run.Lines = append(run.Lines, sl)
			top += lh
		}
	}
	return run
}

func (m *shapeFontmap) fixSpaces(o *shaping.Output, runes []rune, size fixed.Int26_6) {
	for i := range o.Glyphs {
		g := &o.Glyphs[i]
		if !isSpaceRune(runes, g.TextIndex()) {
			continue
		}
		face := m.ResolveFace(runes[g.TextIndex()])
		if face == o.Face {
			continue
		}
		gid, ok := face.NominalGlyph(runes[g.TextIndex()])
		if !ok {
			continue
		}
		adv := fixed.Int26_6(math.Round(float64(face.HorizontalAdvance(gid)) * float64(size) / float64(face.Upem())))
		o.Advance += adv - g.Advance
		g.Advance = adv
	}
}

func isSpaceRune(runes []rune, i int) bool {
	return i >= 0 && i < len(runes) && (runes[i] == ' ' || runes[i] == '\t' || runes[i] == ' ')
}

func addLetterSpacing(o *shaping.Output, spacing fixed.Int26_6) {
	for i := range o.Glyphs {
		last := i == len(o.Glyphs)-1 || o.Glyphs[i+1].TextIndex() != o.Glyphs[i].TextIndex()
		if last {
			o.Glyphs[i].Advance += spacing
			o.Advance += spacing
		}
	}
}

func faceExtents(f *font.Face, fontSize, scale float64) (float64, float64) {
	upem := float64(f.Upem())
	ext, ok := f.FontHExtents()
	if !ok || upem == 0 {
		return math.Round(InterAscent*fontSize*scale) / scale, math.Round(InterDescent*fontSize*scale) / scale
	}
	asc := math.Round(float64(ext.Ascender)/upem*fontSize*scale) / scale
	desc := math.Round(-float64(ext.Descender)/upem*fontSize*scale) / scale
	return asc, desc
}

func encodeShapedRun(run *ShapedRun, fontIndex func(string) int) string {
	global := make([]int, len(run.Fonts))
	for i, id := range run.Fonts {
		global[i] = fontIndex(id)
	}
	var b strings.Builder
	b.WriteString("g " + jsonv.FormatNumber(run.FontSize))
	for _, l := range run.Lines {
		vals := make([]float64, 0, 1+len(l.Glyphs)*4)
		vals = append(vals, l.Baseline)
		for _, g := range l.Glyphs {
			vals = append(vals, float64(global[g.Font]), float64(g.GID), g.X, g.Y)
		}
		b.WriteString("|" + numList(vals))
	}
	return b.String()
}
