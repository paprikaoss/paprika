package export

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"slices"
	"strings"
	"unicode/utf16"

	"github.com/go-text/typesetting/font"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

// FontResolver looks up raw SFNT (TTF/OTF) bytes for an external font face
// (e.g. local font directories or cached web fonts). Workspace fonts in doc.fonts
// and bundled Inter are resolved before calling FontResolver.
type FontResolver func(family string, weight int, italic bool) ([]byte, bool)

type fontUsageKey struct {
	familyLower string
	weight      int
	italic      bool
}

type fontUsage struct {
	key       fontUsageKey
	cssFamily string
	runes     map[rune]bool
}

type resolvedFontData struct {
	sfnt        []byte
	rawWOFF2    string // original data URI if workspace entry is WOFF2-only
	format      string // "ttf" | "otf" | "woff2"
	info        fonts.Info
	hasInfo     bool
	fromBundled bool
}

// collectFontUsage gathers all visible text runs in scope and records the exact
// set of runes used by each (family, weight, italic) combination.
func collectFontUsage(doc *core.Document, rootID string) []*fontUsage {
	order := []fontUsageKey{}
	byKey := map[fontUsageKey]*fontUsage{}

	add := func(familyStack string, weight int, italic bool, text string) {
		if text == "" {
			return
		}
		cssFam := core.FamilyName(familyStack)
		if cssFam == "" {
			cssFam = "Inter"
		}
		if weight <= 0 {
			weight = 400
		}
		k := fontUsageKey{
			familyLower: strings.ToLower(cssFam),
			weight:      weight,
			italic:      italic,
		}
		u, ok := byKey[k]
		if !ok {
			u = &fontUsage{key: k, cssFamily: cssFam, runes: map[rune]bool{}}
			byKey[k] = u
			order = append(order, k)
		}
		for _, r := range text {
			if r != '\n' && r != '\r' {
				u.runes[r] = true
			}
		}
	}

	var walk func(id string)
	walk = func(id string) {
		n := core.GetNode(doc, id)
		if n == nil || !n.Bool("visible") {
			return
		}
		typ := n.Str("type")
		mode := core.ModeOf(doc, n)
		switch typ {
		case "text":
			txt := n.Str("text")
			if txt != "" {
				famRaw, _ := n.Get("fontFamily")
				fam := core.ResolvedFontFamily(doc, famRaw, mode)
				fwRaw, _ := n.Get("fontWeight")
				baseW := int(core.ResolvedFontWeight(doc, fwRaw, mode))
				runs := n.Arr("runs")
				if len(runs) == 0 {
					add(fam, baseW, false, txt)
				} else {
					abs := 0
					for line := range strings.SplitSeq(txt, "\n") {
						if line != "" {
							for _, p := range core.PiecesInRange(line, abs, runs) {
								w := baseW
								it := false
								if p.Run != nil {
									if rw, ok := p.Run.Get("fontWeight"); ok {
										w = int(core.ResolvedFontWeight(doc, rw, mode))
									}
									it = p.Run.Bool("italic")
								}
								add(fam, w, it, p.Text)
							}
						}
						abs += len(utf16.Encode([]rune(line))) + 1
					}
				}
			}
		case "shape":
			if txt := n.Str("text"); txt != "" {
				famRaw, _ := n.Get("fontFamily")
				fam := core.ResolvedFontFamily(doc, famRaw, mode)
				fwRaw, _ := n.Get("fontWeight")
				baseW := int(core.ResolvedFontWeight(doc, fwRaw, mode))
				add(fam, baseW, false, txt)
			}
		case "connector":
			if lbl := n.Str("label"); lbl != "" {
				add("Inter", 600, false, lbl)
			}
		}
		if typ == "page" || typ == "group" || core.IsContainer(typ) {
			for _, c := range n.Strings("children") {
				walk(c)
			}
		}
	}

	if rootID != "" {
		walk(core.PaintRootID(doc, rootID))
	} else if page := core.FirstPage(doc); page != nil {
		walk(page.Str("id"))
	} else {
		for _, id := range doc.Strings("rootIds") {
			walk(id)
		}
	}

	out := make([]*fontUsage, 0, len(order))
	for _, k := range order {
		out = append(out, byKey[k])
	}
	return out
}

type wsFontEntry struct {
	family string
	weight int
	italic bool
	format string
	src    string
}

func workspaceFontEntries(doc *core.Document) map[string][]wsFontEntry {
	fmap := core.Fonts(doc)
	if fmap == nil || fmap.Len() == 0 {
		return nil
	}
	out := map[string][]wsFontEntry{}
	for _, k := range fmap.Keys() {
		raw, _ := fmap.Get(k)
		entry, ok := raw.(*jsonv.Object)
		if !ok {
			continue
		}
		family := strings.TrimSpace(entry.Str("family"))
		src := entry.Str("src")
		if family == "" || src == "" {
			continue
		}
		w := int(entry.Num("weight"))
		if w <= 0 {
			w = 400
		}
		lower := strings.ToLower(family)
		out[lower] = append(out[lower], wsFontEntry{
			family: family,
			weight: w,
			italic: entry.Bool("italic"),
			format: entry.Str("format"),
			src:    src,
		})
	}
	return out
}

func nearestWorkspaceEntry(list []wsFontEntry, weight int, italic bool) (wsFontEntry, bool) {
	if len(list) == 0 {
		return wsFontEntry{}, false
	}
	best := list[0]
	bestScore := 1 << 30
	for _, e := range list {
		d := e.weight - weight
		if d < 0 {
			d = -d
		}
		if e.italic != italic {
			d += 1000
		}
		if d < bestScore {
			best, bestScore = e, d
		}
	}
	return best, true
}

func resolveFontData(ws map[string][]wsFontEntry, family string, weight int, italic bool, external FontResolver) (resolvedFontData, bool) {
	lower := strings.ToLower(strings.TrimSpace(family))
	if e, ok := nearestWorkspaceEntry(ws[lower], weight, italic); ok {
		if e.format == "woff2" {
			return resolvedFontData{rawWOFF2: e.src, format: "woff2"}, true
		}
		if _, raw, ok := fonts.DecodeDataURI(e.src); ok {
			if sfnt, err := fonts.UnwrapToSFNT(raw); err == nil {
				info, ierr := fonts.Inspect(sfnt)
				fmtStr := "ttf"
				if ierr == nil && info.Format != "" {
					fmtStr = info.Format
				}
				return resolvedFontData{
					sfnt:    sfnt,
					format:  fmtStr,
					info:    info,
					hasInfo: ierr == nil,
				}, true
			}
		}
	}
	switch lower {
	case "inter", "sans-serif", "system-ui", "":
		raw, err := fontBytes(weight)
		if err == nil && len(raw) > 0 {
			info, ierr := fonts.Inspect(raw)
			return resolvedFontData{
				sfnt:        raw,
				format:      "ttf",
				info:        info,
				hasInfo:     ierr == nil,
				fromBundled: true,
			}, true
		}
	}
	if external != nil {
		if sfnt, ok := external(family, weight, italic); ok && len(sfnt) > 0 {
			info, ierr := fonts.Inspect(sfnt)
			fmtStr := "ttf"
			if ierr == nil && info.Format != "" {
				fmtStr = info.Format
			}
			return resolvedFontData{
				sfnt:    sfnt,
				format:  fmtStr,
				info:    info,
				hasInfo: ierr == nil,
			}, true
		}
	}
	return resolvedFontData{}, false
}

func sortedRunes(m map[rune]bool) []rune {
	out := make([]rune, 0, len(m))
	for r := range m {
		out = append(out, r)
	}
	slices.Sort(out)
	return out
}

func escapeCSSString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return core.EscapeHTML(s)
}

func fontFormatName(format string) (mime, cssFmt string) {
	switch format {
	case "otf":
		return "font/otf", "opentype"
	case "woff2":
		return "font/woff2", "woff2"
	default:
		return "font/ttf", "truetype"
	}
}

// ExportSVGWithFonts exports an SVG document with subsetted @font-face data URIs
// for all embeddable fonts used in scope, and converts text using fonts that forbid
// embedding (OS/2 fsType restricted or bitmap-only) into vector path outlines with a warning.
func ExportSVGWithFonts(doc *core.Document, rootID string, measure *core.Measure, resolve FontResolver) (core.SVGResult, error) {
	usages := collectFontUsage(doc, rootID)
	if len(usages) == 0 {
		return core.ExportSVG(doc, rootID, measure)
	}
	ws := workspaceFontEntries(doc)
	var styleBuf strings.Builder
	var extraWarnings []string
	outlineFaces := map[fontUsageKey]*font.Face{}

	for _, u := range usages {
		res, ok := resolveFontData(ws, u.cssFamily, u.key.weight, u.key.italic, resolve)
		if !ok {
			continue
		}
		if res.format == "woff2" && res.rawWOFF2 != "" {
			extraWarnings = append(extraWarnings, fmt.Sprintf(`font %q is WOFF2 and was embedded in SVG without glyph subsetting or OS/2 fsType check`, u.cssFamily))
			styleStr := "normal"
			if u.key.italic {
				styleStr = "italic"
			}
			fmt.Fprintf(&styleBuf, `@font-face{font-family:"%s";font-weight:%d;font-style:%s;src:url("%s") format("woff2");}`,
				escapeCSSString(u.cssFamily), u.key.weight, styleStr, core.EscapeHTML(res.rawWOFF2))
			continue
		}
		if res.hasInfo && !fonts.EmbeddingAllowed(res.info) {
			if parsed, err := font.ParseTTF(bytes.NewReader(res.sfnt)); err == nil {
				outlineFaces[u.key] = font.NewFace(parsed.Font)
				extraWarnings = append(extraWarnings, fmt.Sprintf(`font %q forbids embedding (OS/2 fsType=0x%04x, %s): converted text to vector outlines in SVG`, u.cssFamily, res.info.FSType, res.info.Embedding))
			} else {
				extraWarnings = append(extraWarnings, fmt.Sprintf(`font %q forbids embedding (OS/2 fsType=0x%04x, %s): omitted from SVG`, u.cssFamily, res.info.FSType, res.info.Embedding))
			}
			continue
		}

		embedBytes := res.sfnt
		embedFmt := res.format
		if !(res.hasInfo && res.info.NoSubsetting) && fonts.IsTrueType(res.sfnt) {
			if sub, subsetted, err := fonts.SubsetTTF(res.sfnt, sortedRunes(u.runes)); err == nil && subsetted {
				embedBytes = sub
				embedFmt = "ttf"
			}
		} else if res.hasInfo && res.info.NoSubsetting {
			extraWarnings = append(extraWarnings, fmt.Sprintf(`font %q forbids subsetting (OS/2 fsType=0x%04x): embedded full font in SVG`, u.cssFamily, res.info.FSType))
		}
		mime, cssFmt := fontFormatName(embedFmt)
		styleStr := "normal"
		if u.key.italic {
			styleStr = "italic"
		}
		dataURI := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(embedBytes)
		fmt.Fprintf(&styleBuf, `@font-face{font-family:"%s";font-weight:%d;font-style:%s;src:url("%s") format("%s");}`,
			escapeCSSString(u.cssFamily), u.key.weight, styleStr, dataURI, cssFmt)
	}

	opts := core.SVGOptions{
		StyleDefs:     styleBuf.String(),
		ExtraWarnings: extraWarnings,
	}
	if len(outlineFaces) > 0 {
		opts.OutlineLine = func(text, familyStack string, weight int, italic bool, fontSize, letterSpacing float64) (float64, func(x, baselineY float64) string, bool) {
			fam := core.FamilyName(familyStack)
			if fam == "" {
				fam = "Inter"
			}
			if weight <= 0 {
				weight = 400
			}
			k := fontUsageKey{familyLower: strings.ToLower(fam), weight: weight, italic: italic}
			face := outlineFaces[k]
			if face == nil {
				return 0, nil, false
			}
			shaped := fonts.ShapeLineOutlines(face, text, fontSize, letterSpacing)
			return shaped.AdvancePx, func(x, baselineY float64) string {
				return shaped.SVGPathD(x, baselineY)
			}, true
		}
	}
	return core.ExportSVGWithOpts(doc, rootID, measure, opts)
}
