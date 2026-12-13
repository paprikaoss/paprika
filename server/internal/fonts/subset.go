package fonts

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"math/bits"
	"slices"
	"strconv"
	"strings"

	"github.com/go-text/typesetting/di"
	"github.com/go-text/typesetting/font"
	ot "github.com/go-text/typesetting/font/opentype"
	"github.com/go-text/typesetting/language"
	"github.com/go-text/typesetting/shaping"
	"golang.org/x/image/math/fixed"
)

// EmbeddingAllowed reports whether OS/2 fsType permits embedding this font in SVG/PDF.
// Restricted license (0x0002) and bitmap-only (0x0200) disallow vector font embedding.
func EmbeddingAllowed(info Info) bool {
	if !info.HasFSType {
		return true
	}
	return info.Embedding != EmbeddingRestricted && info.Embedding != EmbeddingBitmapOnly
}

// IsTrueType reports whether raw SFNT bytes contain TrueType outlines (glyf + loca).
func IsTrueType(sfnt []byte) bool {
	if len(sfnt) < 12 {
		return false
	}
	sig := string(sfnt[:4])
	if sig != "\x00\x01\x00\x00" && sig != "true" {
		return false
	}
	ld, err := ot.NewLoader(bytes.NewReader(sfnt))
	if err != nil {
		return false
	}
	return ld.HasTable(ot.MustNewTag("glyf")) && ld.HasTable(ot.MustNewTag("loca"))
}

// SubsetTTF returns a compact TrueType font containing only .notdef and the glyphs
// required to render usedRunes (including composite glyph components).
// Non-TrueType SFNT inputs (such as CFF OTF) are returned unchanged with subsetted=false.
func SubsetTTF(sfnt []byte, usedRunes []rune) (out []byte, subsetted bool, err error) {
	if len(sfnt) < 12 {
		return nil, false, errors.New("font data is too small")
	}
	ld, err := ot.NewLoader(bytes.NewReader(sfnt))
	if err != nil {
		return nil, false, fmt.Errorf("load font tables: %w", err)
	}
	tagGlyf := ot.MustNewTag("glyf")
	tagLoca := ot.MustNewTag("loca")
	if !ld.HasTable(tagGlyf) || !ld.HasTable(tagLoca) {
		// CFF/CFF2 OTF: return intact without subsetting.
		return sfnt, false, nil
	}

	parsed, err := font.ParseTTF(bytes.NewReader(sfnt))
	if err != nil {
		return nil, false, fmt.Errorf("parse TTF: %w", err)
	}

	headRaw, err := ld.RawTable(ot.MustNewTag("head"))
	if err != nil || len(headRaw) < 54 {
		return nil, false, errors.New("missing or truncated head table")
	}
	hheaRaw, err := ld.RawTable(ot.MustNewTag("hhea"))
	if err != nil || len(hheaRaw) < 36 {
		return nil, false, errors.New("missing or truncated hhea table")
	}
	maxpRaw, err := ld.RawTable(ot.MustNewTag("maxp"))
	if err != nil || len(maxpRaw) < 6 {
		return nil, false, errors.New("missing or truncated maxp table")
	}
	hmtxRaw, err := ld.RawTable(ot.MustNewTag("hmtx"))
	if err != nil {
		return nil, false, errors.New("missing hmtx table")
	}
	locaRaw, err := ld.RawTable(tagLoca)
	if err != nil {
		return nil, false, errors.New("missing loca table")
	}
	glyfRaw, err := ld.RawTable(tagGlyf)
	if err != nil {
		return nil, false, errors.New("missing glyf table")
	}

	numGlyphs := int(binary.BigEndian.Uint16(maxpRaw[4:6]))
	if numGlyphs <= 0 {
		return nil, false, errors.New("font has no glyphs")
	}
	indexToLocFormat := binary.BigEndian.Uint16(headRaw[50:52])
	offsets, err := parseLocaOffsets(locaRaw, numGlyphs, indexToLocFormat)
	if err != nil {
		return nil, false, err
	}

	// Collect kept GIDs: always include .notdef (0), space if mapped, and all used runes.
	kept := map[uint32]bool{0: true}
	runeToOld := map[rune]uint32{}
	addRune := func(r rune) {
		if r < 0 {
			return
		}
		if gid, ok := parsed.NominalGlyph(r); ok && int(gid) < numGlyphs {
			kept[uint32(gid)] = true
			runeToOld[r] = uint32(gid)
		}
	}
	addRune(' ')
	for _, r := range usedRunes {
		addRune(r)
	}

	// Recursively collect component GIDs for composite glyphs.
	queue := make([]uint32, 0, len(kept))
	for gid := range kept {
		queue = append(queue, gid)
	}
	for len(queue) > 0 {
		gid := queue[0]
		queue = queue[1:]
		gStart, gEnd := offsets[gid], offsets[gid+1]
		if gEnd <= gStart || int(gEnd) > len(glyfRaw) {
			continue
		}
		comps := compositeComponentGIDs(glyfRaw[gStart:gEnd])
		for _, cgid := range comps {
			if int(cgid) < numGlyphs && !kept[cgid] {
				kept[cgid] = true
				queue = append(queue, cgid)
			}
		}
	}

	oldGIDs := make([]uint32, 0, len(kept))
	for gid := range kept {
		oldGIDs = append(oldGIDs, gid)
	}
	slices.Sort(oldGIDs)

	oldToNew := make(map[uint32]uint16, len(oldGIDs))
	for i, old := range oldGIDs {
		oldToNew[old] = uint16(i)
	}
	newCount := len(oldGIDs)

	// Build compacted glyf and format-1 (32-bit) loca tables.
	var glyfBuf bytes.Buffer
	newLoca := make([]byte, (newCount+1)*4)
	for i, old := range oldGIDs {
		binary.BigEndian.PutUint32(newLoca[i*4:(i+1)*4], uint32(glyfBuf.Len()))
		gStart, gEnd := offsets[old], offsets[old+1]
		if gEnd <= gStart || int(gEnd) > len(glyfRaw) {
			continue
		}
		glyph := slices.Clone(glyfRaw[gStart:gEnd])
		remapCompositeGlyph(glyph, oldToNew)
		glyfBuf.Write(glyph)
		if pad := (4 - (glyfBuf.Len() % 4)) % 4; pad > 0 {
			glyfBuf.Write(make([]byte, pad))
		}
	}
	binary.BigEndian.PutUint32(newLoca[newCount*4:(newCount+1)*4], uint32(glyfBuf.Len()))
	newGlyf := glyfBuf.Bytes()
	if len(newGlyf) == 0 {
		// Ensure non-empty glyf table so every parser accepts it.
		newGlyf = []byte{0, 0, 0, 0}
	}

	// Build hmtx table with one long metric entry per kept glyph.
	oldNumHMetrics := int(binary.BigEndian.Uint16(hheaRaw[34:36]))
	if oldNumHMetrics <= 0 {
		oldNumHMetrics = 1
	}
	newHmtx := make([]byte, newCount*4)
	for i, old := range oldGIDs {
		adv, lsb := readHMetric(hmtxRaw, oldNumHMetrics, int(old))
		binary.BigEndian.PutUint16(newHmtx[i*4:i*4+2], adv)
		binary.BigEndian.PutUint16(newHmtx[i*4+2:i*4+4], uint16(lsb))
	}

	// Update head (indexToLocFormat = 1, zero checkSumAdjustment until final assembly).
	newHead := slices.Clone(headRaw)
	binary.BigEndian.PutUint32(newHead[8:12], 0)
	binary.BigEndian.PutUint16(newHead[50:52], 1)

	// Update hhea (numberOfHMetrics = newCount).
	newHhea := slices.Clone(hheaRaw)
	binary.BigEndian.PutUint16(newHhea[34:36], uint16(newCount))

	// Update maxp (numGlyphs = newCount).
	newMaxp := slices.Clone(maxpRaw)
	binary.BigEndian.PutUint16(newMaxp[4:6], uint16(newCount))

	// Build cmap mapping kept runes to new GIDs.
	runeToNew := make(map[rune]uint16, len(runeToOld))
	for r, old := range runeToOld {
		runeToNew[r] = oldToNew[old]
	}
	newCmap := buildSubsetCmap(runeToNew)

	// Collect tables for the subset SFNT.
	tables := map[ot.Tag][]byte{
		ot.MustNewTag("head"): newHead,
		ot.MustNewTag("hhea"): newHhea,
		ot.MustNewTag("maxp"): newMaxp,
		ot.MustNewTag("hmtx"): newHmtx,
		ot.MustNewTag("loca"): newLoca,
		ot.MustNewTag("glyf"): newGlyf,
		ot.MustNewTag("cmap"): newCmap,
	}
	for _, name := range []string{"OS/2", "name", "cvt ", "fpgm", "prep", "gasp"} {
		tag := ot.MustNewTag(name)
		if raw, err := ld.RawTable(tag); err == nil && len(raw) > 0 {
			tables[tag] = slices.Clone(raw)
		}
	}
	if postRaw, err := ld.RawTable(ot.MustNewTag("post")); err == nil && len(postRaw) >= 16 {
		post := make([]byte, 32)
		copy(post[0:4], []byte{0x00, 0x03, 0x00, 0x00}) // Format 3.0 (no glyph names)
		copy(post[4:16], postRaw[4:16])
		tables[ot.MustNewTag("post")] = post
	}

	assembled := assembleSFNT(sfnt[:4], tables)
	return assembled, true, nil
}

func parseLocaOffsets(loca []byte, numGlyphs int, format uint16) ([]uint32, error) {
	offsets := make([]uint32, numGlyphs+1)
	switch format {
	case 0:
		if len(loca) < (numGlyphs+1)*2 {
			return nil, errors.New("truncated short loca table")
		}
		for i := range numGlyphs + 1 {
			offsets[i] = uint32(binary.BigEndian.Uint16(loca[i*2:i*2+2])) * 2
		}
	case 1:
		if len(loca) < (numGlyphs+1)*4 {
			return nil, errors.New("truncated long loca table")
		}
		for i := range numGlyphs + 1 {
			offsets[i] = binary.BigEndian.Uint32(loca[i*4 : i*4+4])
		}
	default:
		return nil, fmt.Errorf("unsupported indexToLocFormat %d", format)
	}
	return offsets, nil
}

func readHMetric(hmtx []byte, numHMetrics, gid int) (adv uint16, lsb int16) {
	if gid < numHMetrics && (gid+1)*4 <= len(hmtx) {
		adv = binary.BigEndian.Uint16(hmtx[gid*4 : gid*4+2])
		lsb = int16(binary.BigEndian.Uint16(hmtx[gid*4+2 : gid*4+4]))
		return adv, lsb
	}
	if numHMetrics*4 <= len(hmtx) {
		adv = binary.BigEndian.Uint16(hmtx[(numHMetrics-1)*4 : (numHMetrics-1)*4+2])
	}
	lsbOff := numHMetrics*4 + (gid-numHMetrics)*2
	if lsbOff >= 0 && lsbOff+2 <= len(hmtx) {
		lsb = int16(binary.BigEndian.Uint16(hmtx[lsbOff : lsbOff+2]))
	}
	return adv, lsb
}

const (
	compArgWords    = 0x0001
	compHasScale    = 0x0008
	compMore        = 0x0020
	compHasXYScale  = 0x0040
	compHasTwoByTwo = 0x0080
)

func compositeComponentGIDs(glyph []byte) []uint32 {
	if len(glyph) < 10 {
		return nil
	}
	if int16(binary.BigEndian.Uint16(glyph[0:2])) >= 0 {
		return nil
	}
	var out []uint32
	pos := 10
	for pos+4 <= len(glyph) {
		flags := binary.BigEndian.Uint16(glyph[pos : pos+2])
		cgid := uint32(binary.BigEndian.Uint16(glyph[pos+2 : pos+4]))
		out = append(out, cgid)
		pos += 4
		if flags&compArgWords != 0 {
			pos += 4
		} else {
			pos += 2
		}
		switch {
		case flags&compHasScale != 0:
			pos += 2
		case flags&compHasXYScale != 0:
			pos += 4
		case flags&compHasTwoByTwo != 0:
			pos += 8
		}
		if flags&compMore == 0 {
			break
		}
	}
	return out
}

func remapCompositeGlyph(glyph []byte, oldToNew map[uint32]uint16) {
	if len(glyph) < 10 {
		return
	}
	if int16(binary.BigEndian.Uint16(glyph[0:2])) >= 0 {
		return
	}
	pos := 10
	for pos+4 <= len(glyph) {
		flags := binary.BigEndian.Uint16(glyph[pos : pos+2])
		oldGID := uint32(binary.BigEndian.Uint16(glyph[pos+2 : pos+4]))
		if newGID, ok := oldToNew[oldGID]; ok {
			binary.BigEndian.PutUint16(glyph[pos+2:pos+4], newGID)
		}
		pos += 4
		if flags&compArgWords != 0 {
			pos += 4
		} else {
			pos += 2
		}
		switch {
		case flags&compHasScale != 0:
			pos += 2
		case flags&compHasXYScale != 0:
			pos += 4
		case flags&compHasTwoByTwo != 0:
			pos += 8
		}
		if flags&compMore == 0 {
			break
		}
	}
}

func buildSubsetCmap(runeToGID map[rune]uint16) []byte {
	bmp := make([]rune, 0, len(runeToGID))
	all := make([]rune, 0, len(runeToGID))
	hasNonBMP := false
	for r := range runeToGID {
		all = append(all, r)
		if r <= 0xFFFF {
			bmp = append(bmp, r)
		} else {
			hasNonBMP = true
		}
	}
	slices.Sort(bmp)
	slices.Sort(all)

	fmt4 := buildCmapFormat4(bmp, runeToGID)
	type encRec struct {
		platform uint16
		encoding uint16
		subtable []byte
	}
	recs := []encRec{
		{platform: 0, encoding: 3, subtable: fmt4},
		{platform: 3, encoding: 1, subtable: fmt4},
	}
	var fmt12 []byte
	if hasNonBMP {
		fmt12 = buildCmapFormat12(all, runeToGID)
		recs = append(recs,
			encRec{platform: 0, encoding: 4, subtable: fmt12},
			encRec{platform: 3, encoding: 10, subtable: fmt12},
		)
	}
	// Sort encoding records by (platform, encoding) per OpenType spec.
	slices.SortFunc(recs, func(a, b encRec) int {
		if a.platform != b.platform {
			return int(a.platform) - int(b.platform)
		}
		return int(a.encoding) - int(b.encoding)
	})

	headerSize := 4 + len(recs)*8
	fmt4Off := uint32(headerSize)
	fmt12Off := fmt4Off + uint32(len(fmt4))
	total := int(fmt12Off) + len(fmt12)

	out := make([]byte, total)
	binary.BigEndian.PutUint16(out[0:2], 0) // version
	binary.BigEndian.PutUint16(out[2:4], uint16(len(recs)))
	for i, r := range recs {
		off := fmt4Off
		if len(r.subtable) == len(fmt12) && hasNonBMP && (r.encoding == 4 || r.encoding == 10) {
			off = fmt12Off
		}
		rec := out[4+i*8 : 4+(i+1)*8]
		binary.BigEndian.PutUint16(rec[0:2], r.platform)
		binary.BigEndian.PutUint16(rec[2:4], r.encoding)
		binary.BigEndian.PutUint32(rec[4:8], off)
	}
	copy(out[fmt4Off:], fmt4)
	if len(fmt12) > 0 {
		copy(out[fmt12Off:], fmt12)
	}
	return out
}

func buildCmapFormat4(sortedBMP []rune, runeToGID map[rune]uint16) []byte {
	type seg struct {
		start, end uint16
		delta      uint16
	}
	var segs []seg
	for _, r := range sortedBMP {
		code := uint16(r)
		gid := runeToGID[r]
		if n := len(segs); n > 0 {
			last := &segs[n-1]
			expectedGID := uint16(uint32(code) + uint32(last.delta))
			if code == last.end+1 && gid == expectedGID {
				last.end = code
				continue
			}
		}
		segs = append(segs, seg{
			start: code,
			end:   code,
			delta: uint16(int32(gid) - int32(code)),
		})
	}
	segs = append(segs, seg{start: 0xFFFF, end: 0xFFFF, delta: 1})

	segCount := len(segs)
	segCountX2 := uint16(segCount * 2)
	entrySelector := uint16(bits.Len(uint(segCount)) - 1)
	searchRange := uint16(2 * (1 << entrySelector))
	rangeShift := segCountX2 - searchRange
	length := uint16(16 + segCount*8)

	out := make([]byte, length)
	binary.BigEndian.PutUint16(out[0:2], 4)
	binary.BigEndian.PutUint16(out[2:4], length)
	binary.BigEndian.PutUint16(out[4:6], 0)
	binary.BigEndian.PutUint16(out[6:8], segCountX2)
	binary.BigEndian.PutUint16(out[8:10], searchRange)
	binary.BigEndian.PutUint16(out[10:12], entrySelector)
	binary.BigEndian.PutUint16(out[12:14], rangeShift)

	pos := 14
	for _, s := range segs {
		binary.BigEndian.PutUint16(out[pos:pos+2], s.end)
		pos += 2
	}
	pos += 2 // reservedPad = 0
	for _, s := range segs {
		binary.BigEndian.PutUint16(out[pos:pos+2], s.start)
		pos += 2
	}
	for _, s := range segs {
		binary.BigEndian.PutUint16(out[pos:pos+2], s.delta)
		pos += 2
	}
	// idRangeOffset array is all zeros.
	return out
}

func buildCmapFormat12(sortedRunes []rune, runeToGID map[rune]uint16) []byte {
	type group struct {
		start, end, gid uint32
	}
	var groups []group
	for _, r := range sortedRunes {
		code := uint32(r)
		gid := uint32(runeToGID[r])
		if n := len(groups); n > 0 {
			last := &groups[n-1]
			if code == last.end+1 && gid == last.gid+(code-last.start) {
				last.end = code
				continue
			}
		}
		groups = append(groups, group{start: code, end: code, gid: gid})
	}
	length := uint32(16 + len(groups)*12)
	out := make([]byte, length)
	binary.BigEndian.PutUint16(out[0:2], 12)
	binary.BigEndian.PutUint16(out[2:4], 0)
	binary.BigEndian.PutUint32(out[4:8], length)
	binary.BigEndian.PutUint32(out[8:12], 0)
	binary.BigEndian.PutUint32(out[12:16], uint32(len(groups)))
	pos := 16
	for _, g := range groups {
		binary.BigEndian.PutUint32(out[pos:pos+4], g.start)
		binary.BigEndian.PutUint32(out[pos+4:pos+8], g.end)
		binary.BigEndian.PutUint32(out[pos+8:pos+12], g.gid)
		pos += 12
	}
	return out
}

func assembleSFNT(flavor []byte, tables map[ot.Tag][]byte) []byte {
	tags := make([]ot.Tag, 0, len(tables))
	for t := range tables {
		tags = append(tags, t)
	}
	slices.Sort(tags)

	numTables := len(tags)
	totalLen := 12 + numTables*16
	for _, t := range tags {
		totalLen += (len(tables[t]) + 3) &^ 3
	}

	out := make([]byte, totalLen)
	copy(out[0:4], flavor)
	binary.BigEndian.PutUint16(out[4:6], uint16(numTables))
	maxPow2 := 1 << (bits.Len(uint(numTables)) - 1)
	searchRange := uint16(maxPow2 * 16)
	entrySelector := uint16(bits.Len(uint(numTables)) - 1)
	rangeShift := uint16(numTables*16) - searchRange
	binary.BigEndian.PutUint16(out[6:8], searchRange)
	binary.BigEndian.PutUint16(out[8:10], entrySelector)
	binary.BigEndian.PutUint16(out[10:12], rangeShift)

	headTag := ot.MustNewTag("head")
	headOff := -1
	offset := 12 + numTables*16
	for i, tag := range tags {
		data := tables[tag]
		if tag == headTag {
			headOff = offset
		}
		entry := out[12+i*16 : 12+(i+1)*16]
		binary.BigEndian.PutUint32(entry[0:4], uint32(tag))
		binary.BigEndian.PutUint32(entry[4:8], sfntChecksum(data))
		binary.BigEndian.PutUint32(entry[8:12], uint32(offset))
		binary.BigEndian.PutUint32(entry[12:16], uint32(len(data)))
		copy(out[offset:], data)
		offset += (len(data) + 3) &^ 3
	}
	if headOff >= 0 && headOff+12 <= len(out) {
		adj := uint32(0xB1B0AFBA) - sfntChecksum(out)
		binary.BigEndian.PutUint32(out[headOff+8:headOff+12], adj)
	}
	return out
}

// PositionedOutline holds a single shaped glyph's vector outline positioned relative to a line baseline.
type PositionedOutline struct {
	X, Y     float64
	Scale    float64
	Segments []font.Segment
}

// ShapedOutlines holds HarfBuzz-shaped glyph outlines for a single line of text.
type ShapedOutlines struct {
	AdvancePx float64
	Glyphs    []PositionedOutline
}

const outlineShapeScale = 64

// ShapeLineOutlines shapes text using HarfBuzz and extracts vector glyph outlines.
func ShapeLineOutlines(face *font.Face, text string, sizePx, letterSpacing float64) ShapedOutlines {
	if face == nil || text == "" || sizePx <= 0 {
		return ShapedOutlines{}
	}
	upem := float64(face.Upem())
	if upem <= 0 {
		return ShapedOutlines{}
	}
	runes := []rune(text)
	var shaper shaping.HarfbuzzShaper
	out := shaper.Shape(shaping.Input{
		Text:      runes,
		RunStart:  0,
		RunEnd:    len(runes),
		Direction: di.DirectionLTR,
		Face:      face,
		Size:      fixed.Int26_6(math.Round(sizePx * 64 * outlineShapeScale)),
		Language:  language.NewLanguage("en"),
	})
	unit := 1.0 / (64.0 * outlineShapeScale)
	glyphScale := sizePx / upem
	penX := 0.0
	glyphs := make([]PositionedOutline, 0, len(out.Glyphs))
	for i, g := range out.Glyphs {
		gx := penX + float64(g.XOffset)*unit
		gy := -float64(g.YOffset) * unit
		if outline, ok := face.GlyphDataOutline(g.GlyphID); ok && len(outline.Segments) > 0 {
			glyphs = append(glyphs, PositionedOutline{
				X:        gx,
				Y:        gy,
				Scale:    glyphScale,
				Segments: outline.Segments,
			})
		}
		penX += float64(g.Advance) * unit
		if letterSpacing != 0 && i+1 < len(out.Glyphs) {
			penX += letterSpacing
		}
	}
	return ShapedOutlines{AdvancePx: penX, Glyphs: glyphs}
}

// SVGPathD formats the shaped line outlines as an SVG path "d" attribute positioned at (originX, baselineY).
func (s ShapedOutlines) SVGPathD(originX, baselineY float64) string {
	if len(s.Glyphs) == 0 {
		return ""
	}
	var b strings.Builder
	fmtNum := func(v float64) string {
		r := math.Round(v*100) / 100
		if r == 0 {
			r = 0
		}
		return strconv.FormatFloat(r, 'f', -1, 64)
	}
	for _, g := range s.Glyphs {
		ox := originX + g.X
		oy := baselineY + g.Y
		sc := g.Scale
		open := false
		for _, seg := range g.Segments {
			switch seg.Op {
			case ot.SegmentOpMoveTo:
				if open {
					b.WriteString("Z")
				}
				if b.Len() > 0 {
					b.WriteByte(' ')
				}
				p := seg.Args[0]
				b.WriteByte('M')
				b.WriteString(fmtNum(ox + float64(p.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(p.Y)*sc))
				open = true
			case ot.SegmentOpLineTo:
				p := seg.Args[0]
				b.WriteString(" L")
				b.WriteString(fmtNum(ox + float64(p.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(p.Y)*sc))
			case ot.SegmentOpQuadTo:
				c, p := seg.Args[0], seg.Args[1]
				b.WriteString(" Q")
				b.WriteString(fmtNum(ox + float64(c.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(c.Y)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(ox + float64(p.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(p.Y)*sc))
			case ot.SegmentOpCubeTo:
				c1, c2, p := seg.Args[0], seg.Args[1], seg.Args[2]
				b.WriteString(" C")
				b.WriteString(fmtNum(ox + float64(c1.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(c1.Y)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(ox + float64(c2.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(c2.Y)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(ox + float64(p.X)*sc))
				b.WriteByte(' ')
				b.WriteString(fmtNum(oy - float64(p.Y)*sc))
			}
		}
		if open {
			b.WriteByte('Z')
		}
	}
	return b.String()
}

// PDFPathDrawer is the minimal subset of *gofpdf.Fpdf needed to fill glyph vector paths.
type PDFPathDrawer interface {
	MoveTo(x, y float64)
	LineTo(x, y float64)
	CurveBezierCubicTo(cx0, cy0, cx1, cy1, x, y float64)
	ClosePath()
	DrawPath(styleStr string)
}

// DrawPDF renders the shaped glyph outlines as filled vector paths onto pdf.
func (s ShapedOutlines) DrawPDF(pdf PDFPathDrawer, originX, baselineY float64) {
	if len(s.Glyphs) == 0 {
		return
	}
	drew := false
	for _, g := range s.Glyphs {
		ox := originX + g.X
		oy := baselineY + g.Y
		sc := g.Scale
		open := false
		var curX, curY float64
		for _, seg := range g.Segments {
			switch seg.Op {
			case ot.SegmentOpMoveTo:
				if open {
					pdf.ClosePath()
				}
				p := seg.Args[0]
				curX = ox + float64(p.X)*sc
				curY = oy - float64(p.Y)*sc
				pdf.MoveTo(curX, curY)
				open = true
				drew = true
			case ot.SegmentOpLineTo:
				p := seg.Args[0]
				curX = ox + float64(p.X)*sc
				curY = oy - float64(p.Y)*sc
				pdf.LineTo(curX, curY)
			case ot.SegmentOpQuadTo:
				// Promote quadratic Bézier (cur, q, end) to exact cubic Bézier.
				qx := ox + float64(seg.Args[0].X)*sc
				qy := oy - float64(seg.Args[0].Y)*sc
				ex := ox + float64(seg.Args[1].X)*sc
				ey := oy - float64(seg.Args[1].Y)*sc
				c1x := curX + (2.0/3.0)*(qx-curX)
				c1y := curY + (2.0/3.0)*(qy-curY)
				c2x := ex + (2.0/3.0)*(qx-ex)
				c2y := ey + (2.0/3.0)*(qy-ey)
				pdf.CurveBezierCubicTo(c1x, c1y, c2x, c2y, ex, ey)
				curX, curY = ex, ey
			case ot.SegmentOpCubeTo:
				c1x := ox + float64(seg.Args[0].X)*sc
				c1y := oy - float64(seg.Args[0].Y)*sc
				c2x := ox + float64(seg.Args[1].X)*sc
				c2y := oy - float64(seg.Args[1].Y)*sc
				ex := ox + float64(seg.Args[2].X)*sc
				ey := oy - float64(seg.Args[2].Y)*sc
				pdf.CurveBezierCubicTo(c1x, c1y, c2x, c2y, ex, ey)
				curX, curY = ex, ey
			}
		}
		if open {
			pdf.ClosePath()
		}
	}
	if drew {
		pdf.DrawPath("F")
	}
}
