package core

import (
	"fmt"
	"math"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type ExportFontsMode string

const (
	ExportFontsNone  ExportFontsMode = "none"
	ExportFontsLink  ExportFontsMode = "link"
	ExportFontsEmbed ExportFontsMode = "embed"
)

type ExportFontFile struct {
	Path     string
	FileName string
	Family   string
	Weight   int
	Italic   bool
	Format   string
	Src      string
}

type ExportFontPlan struct {
	GoogleURL    string
	WorkspaceCSS string
	CSS          string
	HeadLinks    string
	Files        []ExportFontFile
}

var systemOrGenericFamilies = map[string]bool{
	"sans-serif":         true,
	"serif":              true,
	"monospace":          true,
	"system-ui":          true,
	"ui-sans-serif":      true,
	"ui-serif":           true,
	"ui-monospace":       true,
	"cursive":            true,
	"fantasy":            true,
	"emoji":              true,
	"math":               true,
	"fangsong":           true,
	"-apple-system":      true,
	"blinkmacsystemfont": true,
	"segoe ui":           true,
	"helvetica neue":     true,
	"helvetica":          true,
	"arial":              true,
	"times new roman":    true,
	"times":              true,
	"courier new":        true,
	"courier":            true,
	"georgia":            true,
	"verdana":            true,
	"tahoma":             true,
	"trebuchet ms":       true,
	"impact":             true,
	"comic sans ms":      true,
}

var reExportFontFileInvalid = regexp.MustCompile(`[^A-Za-z0-9_.-]+`)

func primaryExternalFamily(stack string) string {
	for part := range strings.SplitSeq(stack, ",") {
		clean := strings.TrimSpace(strings.Trim(strings.TrimSpace(part), `"'`))
		if clean == "" {
			continue
		}
		if systemOrGenericFamilies[strings.ToLower(clean)] {
			continue
		}
		return clean
	}
	return ""
}

func resolveExportWeight(doc *Document, raw any, mode string) int {
	v := raw
	if s, ok := raw.(string); ok && strings.HasPrefix(s, "$") {
		v = ResolveValue(doc, s, mode)
	}
	var n float64
	switch tv := v.(type) {
	case float64:
		n = tv
	case int:
		n = float64(tv)
	case string:
		parsed, err := strconv.ParseFloat(tv, 64)
		if err != nil {
			return 400
		}
		n = parsed
	default:
		return 400
	}
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return 400
	}
	return min(900, max(100, int(math.Round(n))))
}

func collectExportScopeNodes(doc *Document, rootID string) []*Node {
	var roots []string
	if rootID != "" {
		target := GetNode(doc, PaintRootID(doc, rootID))
		if target != nil {
			if target.Str("type") == "page" {
				pr, _ := PageRoots(doc, target.Str("id"))
				roots = append(roots, pr...)
			} else {
				roots = append(roots, target.Str("id"))
			}
		}
	} else {
		pr, _ := PageRoots(doc, "")
		roots = append(roots, pr...)
	}
	seen := map[string]bool{}
	var out []*Node
	var walk func(id string)
	walk = func(id string) {
		if seen[id] {
			return
		}
		n := GetNode(doc, id)
		if n == nil || (n.Has("visible") && !n.Bool("visible")) {
			return
		}
		seen[id] = true
		out = append(out, n)
		for _, cid := range n.Strings("children") {
			walk(cid)
		}
	}
	for _, id := range roots {
		walk(id)
	}
	return out
}

func sanitizeExportFontFileName(raw, key, format string) string {
	trimmed := strings.TrimSpace(strings.ReplaceAll(raw, `\`, "/"))
	base := ""
	if trimmed != "" {
		base = path.Base(trimmed)
	}
	clean := strings.Trim(reExportFontFileInvalid.ReplaceAllString(base, "-"), ".-")
	if clean == "" {
		clean = strings.Trim(reExportFontFileInvalid.ReplaceAllString(key, "-"), ".-")
	}
	if clean == "" {
		clean = "font"
	}
	ext := "." + format
	if !strings.HasSuffix(strings.ToLower(clean), ext) {
		clean += ext
	}
	if len(clean) > 120 {
		clean = clean[:120-len(ext)] + ext
	}
	return clean
}

func buildGoogleFontsURL(families map[string]map[string]bool) string {
	if len(families) == 0 {
		return ""
	}
	names := make([]string, 0, len(families))
	for name := range families {
		names = append(names, name)
	}
	sort.Strings(names)
	type variant struct {
		italic bool
		weight int
	}
	params := make([]string, 0, len(names))
	for _, name := range names {
		var list []variant
		for k := range families[name] {
			itStr, wStr, _ := strings.Cut(k, ":")
			w, _ := strconv.Atoi(wStr)
			list = append(list, variant{italic: itStr == "1", weight: w})
		}
		sort.Slice(list, func(i, j int) bool {
			if list[i].italic != list[j].italic {
				return !list[i].italic && list[j].italic
			}
			return list[i].weight < list[j].weight
		})
		encoded := url.QueryEscape(name)
		hasItalic := false
		for _, v := range list {
			if v.italic {
				hasItalic = true
				break
			}
		}
		if hasItalic {
			parts := make([]string, len(list))
			for i, v := range list {
				it := 0
				if v.italic {
					it = 1
				}
				parts[i] = fmt.Sprintf("%d,%d", it, v.weight)
			}
			params = append(params, "family="+encoded+":ital,wght@"+strings.Join(parts, ";"))
		} else {
			parts := make([]string, len(list))
			for i, v := range list {
				parts[i] = strconv.Itoa(v.weight)
			}
			params = append(params, "family="+encoded+":wght@"+strings.Join(parts, ";"))
		}
	}
	return "https://fonts.googleapis.com/css2?" + strings.Join(params, "&") + "&display=swap"
}

func BuildExportFontPlan(doc *Document, rootID string, mode ExportFontsMode) ExportFontPlan {
	if mode == "" || mode == ExportFontsNone {
		return ExportFontPlan{}
	}
	type famEntry struct {
		display  string
		variants map[string]bool
	}
	usedVariants := map[string]*famEntry{}
	record := func(family string, italic bool, weight int) {
		norm := strings.ToLower(family)
		entry := usedVariants[norm]
		if entry == nil {
			entry = &famEntry{display: family, variants: map[string]bool{}}
			usedVariants[norm] = entry
		}
		it := "0"
		if italic {
			it = "1"
		}
		entry.variants[it+":"+strconv.Itoa(weight)] = true
	}

	for _, n := range collectExportScopeNodes(doc, rootID) {
		typ := n.Str("type")
		switch typ {
		case "text":
			if n.Str("text") == "" {
				continue
			}
			m := ModeOf(doc, n)
			ffRaw, _ := n.Get("fontFamily")
			fam := primaryExternalFamily(ResolvedFontFamily(doc, ffRaw, m))
			if fam == "" {
				continue
			}
			fwRaw, _ := n.Get("fontWeight")
			baseWeight := resolveExportWeight(doc, fwRaw, m)
			record(fam, n.Str("fontStyle") == "italic", baseWeight)
			for _, rawRun := range n.Arr("runs") {
				run, ok := rawRun.(*jsonv.Object)
				if !ok {
					continue
				}
				rw := baseWeight
				if run.Has("fontWeight") {
					rfw, _ := run.Get("fontWeight")
					rw = resolveExportWeight(doc, rfw, m)
				}
				record(fam, run.Bool("italic"), rw)
			}
		case "shape":
			if n.Str("text") == "" {
				continue
			}
			m := ModeOf(doc, n)
			ffRaw, _ := n.Get("fontFamily")
			fam := primaryExternalFamily(ResolvedFontFamily(doc, ffRaw, m))
			if fam == "" {
				continue
			}
			fwRaw, _ := n.Get("fontWeight")
			record(fam, n.Str("fontStyle") == "italic", resolveExportWeight(doc, fwRaw, m))
		case "connector":
			if n.Str("label") != "" {
				record("Inter", false, 400)
			}
		}
	}

	workspaceMatched := map[string]bool{}
	var files []ExportFontFile
	var wsCSS strings.Builder

	if fonts := Fonts(doc); fonts != nil {
		usedNames := map[string]bool{}
		for _, key := range fonts.Keys() {
			asset := fonts.Obj(key)
			if asset == nil {
				continue
			}
			fam := strings.TrimSpace(asset.Str("family"))
			src := asset.Str("src")
			format := asset.Str("format")
			fmtName := fontCSSFormat[format]
			if fam == "" || fmtName == "" || !reFontSrc.MatchString(src) {
				continue
			}
			norm := strings.ToLower(fam)
			if _, ok := usedVariants[norm]; !ok {
				continue
			}
			workspaceMatched[norm] = true

			weight := 400
			if w, ok := asset.Get("weight"); ok {
				if wf, ok := w.(float64); ok && wf >= 100 && wf <= 900 {
					weight = int(math.Round(wf))
				}
			}
			italic := asset.Bool("italic")
			style := "normal"
			if italic {
				style = "italic"
			}

			fileName := sanitizeExportFontFileName(asset.Str("fileName"), key, format)
			if usedNames[strings.ToLower(fileName)] {
				dot := strings.LastIndexByte(fileName, '.')
				stem, ext := fileName, ""
				if dot > 0 {
					stem, ext = fileName[:dot], fileName[dot:]
				}
				n := 2
				for usedNames[strings.ToLower(fmt.Sprintf("%s-%d%s", stem, n, ext))] {
					n++
				}
				fileName = fmt.Sprintf("%s-%d%s", stem, n, ext)
			}
			usedNames[strings.ToLower(fileName)] = true

			relPath := "fonts/" + fileName
			u := src
			if mode == ExportFontsLink {
				u = "./" + relPath
			}
			wsCSS.WriteString(`@font-face{font-family:"`)
			wsCSS.WriteString(escapeCSSString(fam))
			wsCSS.WriteString(`";font-weight:`)
			wsCSS.WriteString(strconv.Itoa(weight))
			wsCSS.WriteString(`;font-style:`)
			wsCSS.WriteString(style)
			wsCSS.WriteString(`;font-display:swap;src:url("`)
			wsCSS.WriteString(u)
			wsCSS.WriteString(`") format("`)
			wsCSS.WriteString(fmtName)
			wsCSS.WriteString(`");}`)

			if mode == ExportFontsLink {
				files = append(files, ExportFontFile{
					Path:     relPath,
					FileName: fileName,
					Family:   fam,
					Weight:   weight,
					Italic:   italic,
					Format:   format,
					Src:      src,
				})
			}
		}
	}

	googleFamilies := map[string]map[string]bool{}
	for norm, entry := range usedVariants {
		if workspaceMatched[norm] {
			continue
		}
		googleFamilies[entry.display] = entry.variants
	}
	googleURL := buildGoogleFontsURL(googleFamilies)
	headLinks := ""
	if googleURL != "" {
		headLinks = `<link rel="stylesheet" href="` + EscapeHTML(googleURL) + `">`
	}
	var cssParts []string
	if googleURL != "" {
		cssParts = append(cssParts, `@import url("`+escapeCSSString(googleURL)+`");`)
	}
	if wsCSS.Len() > 0 {
		cssParts = append(cssParts, wsCSS.String())
	}
	return ExportFontPlan{
		GoogleURL:    googleURL,
		WorkspaceCSS: wsCSS.String(),
		CSS:          strings.Join(cssParts, "\n"),
		HeadLinks:    headLinks,
		Files:        files,
	}
}
