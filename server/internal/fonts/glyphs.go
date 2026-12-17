package fonts

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/go-text/typesetting/font"
	ot "github.com/go-text/typesetting/font/opentype"
	"github.com/go-text/typesetting/font/opentype/tables"
)

// ErrGlyphNotFound is returned when a requested glyph ID is out of range.
var ErrGlyphNotFound = errors.New("glyph not found")

// ErrGlyphInspectionUnsupported is returned for font formats that cannot be parsed into OpenType tables (e.g. WOFF2).
var ErrGlyphInspectionUnsupported = errors.New("glyph inspection requires TTF, OTF, or WOFF")

type VariationAxis struct {
	Tag     string  `json:"tag"`
	Min     float32 `json:"min"`
	Default float32 `json:"default"`
	Max     float32 `json:"max"`
}

type FontMetrics struct {
	Upem               int     `json:"upem"`
	GlyphCount         int     `json:"glyphCount"`
	IsMonospace        bool    `json:"isMonospace"`
	Ascender           float32 `json:"ascender"`
	Descender          float32 `json:"descender"`
	LineGap            float32 `json:"lineGap"`
	XHeight            float32 `json:"xHeight"`
	CapHeight          float32 `json:"capHeight"`
	UnderlinePosition  float32 `json:"underlinePosition"`
	UnderlineThickness float32 `json:"underlineThickness"`
}

type GlyphSummary struct {
	GID        uint32 `json:"gid"`
	Codepoints []int  `json:"codepoints,omitempty"`
	Name       string `json:"name,omitempty"`
	Advance    int    `json:"advance"`
	HasOutline bool   `json:"hasOutline"`
}

type GlyphDetail struct {
	GID        uint32  `json:"gid"`
	Codepoints []int   `json:"codepoints,omitempty"`
	Name       string  `json:"name,omitempty"`
	HasOutline bool    `json:"hasOutline"`
	Advance    float32 `json:"advance"`
	LSB        float32 `json:"lsb"`
	RSB        float32 `json:"rsb"`
	Width      float32 `json:"width"`
	Height     float32 `json:"height"`
	XMin       float32 `json:"xMin"`
	YMin       float32 `json:"yMin"`
	XMax       float32 `json:"xMax"`
	YMax       float32 `json:"yMax"`
	Path       string  `json:"path"`
}

type FontDetails struct {
	GlyphInspectionSupported bool            `json:"glyphInspectionSupported"`
	Metrics                  FontMetrics     `json:"metrics"`
	Features                 []string        `json:"features"`
	Axes                     []VariationAxis `json:"axes"`
	Glyphs                   []GlyphSummary  `json:"glyphs"`
}

func loadFontFace(data []byte) (*ot.Loader, *font.Font, *font.Face, int, error) {
	format, err := DetectFormat(data)
	if err != nil {
		return nil, nil, nil, 0, err
	}
	if format == "woff2" {
		return nil, nil, nil, 0, ErrGlyphInspectionUnsupported
	}
	ld, err := ot.NewLoader(bytes.NewReader(data))
	if err != nil {
		return nil, nil, nil, 0, fmt.Errorf("invalid %s font: %w", strings.ToUpper(format), err)
	}
	f, err := font.NewFont(ld)
	if err != nil {
		return nil, nil, nil, 0, fmt.Errorf("parse %s font: %w", strings.ToUpper(format), err)
	}
	numGlyphs := 0
	if rawMaxp, err := ld.RawTable(ot.MustNewTag("maxp")); err == nil {
		if maxp, _, err := tables.ParseMaxp(rawMaxp); err == nil {
			numGlyphs = int(maxp.NumGlyphs)
		}
	}
	if numGlyphs == 0 && f.Cmap != nil {
		it := f.Cmap.Iter()
		for it.Next() {
			_, gid := it.Char()
			if int(gid)+1 > numGlyphs {
				numGlyphs = int(gid) + 1
			}
		}
	}
	return ld, f, font.NewFace(f), numGlyphs, nil
}

func cmapByGID(f *font.Font) map[font.GID][]int {
	out := make(map[font.GID][]int)
	if f.Cmap == nil {
		return out
	}
	it := f.Cmap.Iter()
	for it.Next() {
		r, gid := it.Char()
		out[gid] = append(out[gid], int(r))
	}
	for gid := range out {
		slices.Sort(out[gid])
		out[gid] = slices.Compact(out[gid])
	}
	return out
}

func collectFeatures(f *font.Font) []string {
	seen := make(map[string]struct{})
	for _, feat := range f.GSUB.Features {
		if tag := strings.TrimSpace(feat.Tag.String()); tag != "" {
			seen[tag] = struct{}{}
		}
	}
	for _, feat := range f.GPOS.Features {
		if tag := strings.TrimSpace(feat.Tag.String()); tag != "" {
			seen[tag] = struct{}{}
		}
	}
	out := make([]string, 0, len(seen))
	for tag := range seen {
		out = append(out, tag)
	}
	slices.Sort(out)
	return out
}

func collectAxes(ld *ot.Loader) []VariationAxis {
	raw, err := ld.RawTable(ot.MustNewTag("fvar"))
	if err != nil {
		return []VariationAxis{}
	}
	fvar, _, err := tables.ParseFvar(raw)
	if err != nil || len(fvar.Axis) == 0 {
		return []VariationAxis{}
	}
	out := make([]VariationAxis, 0, len(fvar.Axis))
	for _, axis := range fvar.Axis {
		out = append(out, VariationAxis{
			Tag:     strings.TrimSpace(axis.Tag.String()),
			Min:     float32(axis.Minimum),
			Default: float32(axis.Default),
			Max:     float32(axis.Maximum),
		})
	}
	return out
}

// InspectDetails extracts OpenType metrics, feature tags, variable axes, and the full glyph summary list.
func InspectDetails(data []byte) (FontDetails, error) {
	ld, f, face, numGlyphs, err := loadFontFace(data)
	if errors.Is(err, ErrGlyphInspectionUnsupported) {
		return FontDetails{
			GlyphInspectionSupported: false,
			Features:                 []string{},
			Axes:                     []VariationAxis{},
			Glyphs:                   []GlyphSummary{},
		}, nil
	}
	if err != nil {
		return FontDetails{}, err
	}

	metrics := FontMetrics{
		Upem:               int(f.Upem()),
		GlyphCount:         numGlyphs,
		IsMonospace:        f.IsMonospace(),
		XHeight:            face.LineMetric(font.XHeight),
		CapHeight:          face.LineMetric(font.CapHeight),
		UnderlinePosition:  face.LineMetric(font.UnderlinePosition),
		UnderlineThickness: face.LineMetric(font.UnderlineThickness),
	}
	if ext, ok := face.FontHExtents(); ok {
		metrics.Ascender = ext.Ascender
		metrics.Descender = ext.Descender
		metrics.LineGap = ext.LineGap
	}

	byGID := cmapByGID(f)
	glyphs := make([]GlyphSummary, 0, numGlyphs)
	for gid := range numGlyphs {
		g := font.GID(gid)
		adv := int(math.Round(float64(face.HorizontalAdvance(g))))
		_, hasExt := face.GlyphExtents(g)
		glyphs = append(glyphs, GlyphSummary{
			GID:        uint32(gid),
			Codepoints: byGID[g],
			Name:       f.GlyphName(g),
			Advance:    adv,
			HasOutline: hasExt,
		})
	}

	return FontDetails{
		GlyphInspectionSupported: true,
		Metrics:                  metrics,
		Features:                 collectFeatures(f),
		Axes:                     collectAxes(ld),
		Glyphs:                   glyphs,
	}, nil
}

// InspectGlyph returns detailed metrics and an SVG path (Y-down with baseline at y=0) for a single glyph ID.
func InspectGlyph(data []byte, gid uint32) (GlyphDetail, error) {
	_, f, face, numGlyphs, err := loadFontFace(data)
	if err != nil {
		return GlyphDetail{}, err
	}
	if numGlyphs <= 0 || uint64(gid) >= uint64(numGlyphs) {
		return GlyphDetail{}, fmt.Errorf("%w: gid %d (font has %d glyphs)", ErrGlyphNotFound, gid, numGlyphs)
	}

	g := font.GID(gid)
	var codepoints []int
	if f.Cmap != nil {
		it := f.Cmap.Iter()
		for it.Next() {
			r, mapped := it.Char()
			if mapped == g {
				codepoints = append(codepoints, int(r))
			}
		}
		slices.Sort(codepoints)
		codepoints = slices.Compact(codepoints)
	}

	advance := face.HorizontalAdvance(g)
	detail := GlyphDetail{
		GID:        gid,
		Codepoints: codepoints,
		Name:       f.GlyphName(g),
		Advance:    advance,
	}

	if ext, ok := face.GlyphExtents(g); ok {
		xMin := ext.XBearing
		xMax := ext.XBearing + ext.Width
		yA := ext.YBearing
		yB := ext.YBearing + ext.Height
		yMin := min(yA, yB)
		yMax := max(yA, yB)
		width := xMax - xMin
		height := yMax - yMin
		detail.HasOutline = true
		detail.LSB = xMin
		detail.RSB = advance - xMax
		detail.Width = width
		detail.Height = height
		detail.XMin = xMin
		detail.YMin = yMin
		detail.XMax = xMax
		detail.YMax = yMax
	}

	if outline, ok := face.GlyphDataOutline(g); ok && len(outline.Segments) > 0 {
		detail.HasOutline = true
		detail.Path = segmentsToSVGPath(outline.Segments)
	}

	return detail, nil
}

func segmentsToSVGPath(segments []ot.Segment) string {
	var b strings.Builder
	b.Grow(len(segments) * 16)
	fmtNum := func(v float32) {
		// Round tiny float noise to 2 decimal places while keeping integers clean.
		rounded := math.Round(float64(v)*100) / 100
		if rounded == 0 {
			rounded = 0
		}
		b.WriteString(strconv.FormatFloat(rounded, 'f', -1, 64))
	}
	for i, seg := range segments {
		if i > 0 {
			b.WriteByte(' ')
		}
		switch seg.Op {
		case ot.SegmentOpMoveTo:
			if i > 0 {
				b.WriteString("Z ")
			}
			b.WriteByte('M')
			fmtNum(seg.Args[0].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[0].Y)
		case ot.SegmentOpLineTo:
			b.WriteByte('L')
			fmtNum(seg.Args[0].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[0].Y)
		case ot.SegmentOpQuadTo:
			b.WriteByte('Q')
			fmtNum(seg.Args[0].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[0].Y)
			b.WriteByte(' ')
			fmtNum(seg.Args[1].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[1].Y)
		case ot.SegmentOpCubeTo:
			b.WriteByte('C')
			fmtNum(seg.Args[0].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[0].Y)
			b.WriteByte(' ')
			fmtNum(seg.Args[1].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[1].Y)
			b.WriteByte(' ')
			fmtNum(seg.Args[2].X)
			b.WriteByte(' ')
			fmtNum(-seg.Args[2].Y)
		}
	}
	if len(segments) > 0 {
		b.WriteString(" Z")
	}
	return b.String()
}
