package core

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"golang.org/x/text/unicode/norm"
)

var htmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;")

func EscapeHTML(s string) string { return htmlEscaper.Replace(s) }

func svgAttrs(attrs []Attr) string {
	var b strings.Builder
	for _, a := range attrs {
		k := a.Key
		if k != "viewBox" && k != "preserveAspectRatio" {
			k = kebab(k)
		}
		fmt.Fprintf(&b, ` %s="%s"`, k, EscapeHTML(jsString(a.Value)))
	}
	return b.String()
}

func RootBounds(doc *Document, id string) (Bounds, error) {
	n := GetNode(doc, id)
	if n == nil {
		return Bounds{}, fmt.Errorf(`node "%s" does not exist`, id)
	}
	if t := n.Str("type"); t == "page" || t == "sprite_layer" {
		return CanvasBounds(doc, id), nil
	}
	w, h := 1.0, 1.0
	if v, ok := n.Get("width"); ok {
		if f, isNum := v.(float64); isNum {
			w = f
		}
	}
	if v, ok := n.Get("height"); ok {
		if f, isNum := v.(float64); isNum {
			h = f
		}
	}
	return Bounds{n.Num("x"), n.Num("y"), math.Max(1, w), math.Max(1, h)}, nil
}

func CanvasBounds(doc *Document, pageID string) Bounds {
	roots, _ := PageRoots(doc, pageID)
	if len(roots) == 0 {
		return Bounds{0, 0, 800, 600}
	}
	minX, minY := math.Inf(1), math.Inf(1)
	maxX, maxY := math.Inf(-1), math.Inf(-1)
	for _, id := range roots {
		b, err := RootBounds(doc, id)
		if err != nil {
			continue
		}
		minX = math.Min(minX, b.X)
		minY = math.Min(minY, b.Y)
		maxX = math.Max(maxX, b.X+b.Width)
		maxY = math.Max(maxY, b.Y+b.Height)
	}
	return Bounds{minX, minY, maxX - minX, maxY - minY}
}

func childNodes(doc *Document, n *Node) []*Node {
	var out []*Node
	for _, c := range n.Strings("children") {
		if cn := GetNode(doc, c); cn != nil {
			out = append(out, cn)
		}
	}
	return out
}

func modeAttr(node *Node) string {
	if t := node.Str("type"); (t == "frame" || t == "page") && node.Str("mode") != "" {
		return ` data-paprika-mode="` + EscapeHTML(node.Str("mode")) + `"`
	}
	return ""
}

type styleEmitter func(css *CSS, node *Node, label string) string

func htmlStyleAttr(css *CSS, _ *Node, _ string) string {
	return ` style="` + EscapeHTML(CSSToString(css)) + `"`
}

func jsxStyleAttr(css *CSS, _ *Node, _ string) string {
	return " style=" + jsxStyle(css)
}

type linkCtx struct {
	z   int
	pe  bool
	inA bool
	ha  bool
}

var jsxEntity = regexp.MustCompile(`\\|&[#A-Za-z0-9]+;`)

func jsxAttrValue(s string) string {
	q := jsonv.Quote(s)
	if jsxEntity.MatchString(q) {
		return "{" + q + "}"
	}
	return q
}

func isHidden(doc *Document, node *Node) bool {
	if node.Str("type") == "page" {
		return false
	}
	return !node.Bool("visible") || variantHidden(doc, node)
}

var contextKeys = []string{"opacity", "transform", "filter", "backdropFilter", "mixBlendMode", "isolation", "clipPath", "mask", "perspective"}

func createsContext(css *CSS) bool {
	for _, k := range contextKeys {
		if _, ok := css.Get(k); ok {
			return true
		}
	}
	return false
}

func hasRunLink(doc *Document, node *Node) bool {
	runs := node.Arr("runs")
	if len(runs) == 0 {
		return false
	}
	for _, p := range TextPieces(node.Str("text"), runs) {
		if p.Run == nil {
			continue
		}
		if _, ok := p.Run.Get("href"); ok {
			return true
		}
	}
	return false
}

func selfAnchor(node *Node) bool {
	t := node.Str("type")
	return (t == "frame" || t == "text") && node.Str("href") != ""
}

// anchorInside reports whether some descendant (any depth) is emitted as an <a>.
func anchorInside(doc *Document, node *Node) bool {
	switch node.Str("type") {
	case "text":
		return hasRunLink(doc, node)
	case "frame", "group", "page":
		for _, c := range childNodes(doc, node) {
			if !isHidden(doc, c) && (selfAnchor(c) || anchorInside(doc, c)) {
				return true
			}
		}
	}
	return false
}

// needsOverlay: a block with href that holds another link becomes a <div> plus a clickable-card overlay <a>.
func needsOverlay(doc *Document, node *Node) bool {
	return selfAnchor(node) && anchorInside(doc, node)
}

func overlayLabel(node *Node) string {
	if n := node.Str("name"); n != "" {
		return n
	}
	if node.Str("type") == "text" {
		t := strings.Trim(collapseSeparators(node.Str("text")), " ")
		if t != "" {
			return t
		}
	}
	return node.Str("href")
}

func collapseSeparators(s string) string {
	var b strings.Builder
	inSep := false
	for _, r := range s {
		if r == '\r' || r == '\n' || r == '\t' {
			if !inSep {
				b.WriteByte(' ')
			}
			inSep = true
			continue
		}
		inSep = false
		b.WriteRune(r)
	}
	return b.String()
}

func overlayCSS(z int, pe bool) *CSS {
	css := jsonv.NewObject("position", "absolute", "inset", "0", "zIndex", float64(z), "outlineOffset", "-2px")
	if pe {
		css.Set("pointerEvents", "auto")
	}
	return css
}

func overlayOwner(z int, pe bool) string {
	name := "linkOverlay"
	if pe {
		name += "Auto"
	}
	if z > 1 {
		name += strconv.Itoa(z)
	}
	return name
}

func overlayHTML(node *Node, emit styleEmitter, z int, pe bool) string {
	return `<a href="` + EscapeHTML(node.Str("href")) + `" aria-label="` + EscapeHTML(overlayLabel(node)) + `"` + emit(overlayCSS(z, pe), nil, overlayOwner(z, pe)) + `></a>`
}

func overlayJSX(node *Node, emit styleEmitter, z int, pe bool, indent string) string {
	return indent + "<a" + emit(overlayCSS(z, pe), nil, overlayOwner(z, pe)) + " href=" + jsxAttrValue(node.Str("href")) + " aria-label=" + jsxAttrValue(overlayLabel(node)) + "></a>"
}

type nodeLinks struct {
	overlay bool
	plain   bool
	kids    linkCtx
}

func layerLinks(doc *Document, node *Node, css *CSS, lk linkCtx) nodeLinks {
	sup := lk.ha || (lk.inA && isHidden(doc, node))
	overlay := !sup && needsOverlay(doc, node)
	plain := !sup && selfAnchor(node) && !overlay
	lifted := lk.z > 0 && !lk.pe && !sup && !plain && anchorInside(doc, node) && createsContext(css)
	if lk.z > 0 && plain {
		css.Set("zIndex", float64(lk.z+1))
	}
	if lifted {
		css.Set("zIndex", float64(lk.z+1))
		css.Set("pointerEvents", "none")
	}
	if lk.pe && plain {
		css.Set("pointerEvents", "auto")
	}
	kz := lk.z
	if overlay {
		kz++
	}
	return nodeLinks{overlay, plain, linkCtx{kz, lk.pe || lifted, lk.inA || plain, sup}}
}

func renderNode(doc *Document, node *Node, asRoot, vars bool, emit styleEmitter, offset *Point, lk linkCtx) string {
	css := nodeStyleInternal(doc, node, asRoot, vars, HasResponsiveFrames(doc))
	ln := layerLinks(doc, node, css, lk)
	overlay, plain, kk := ln.overlay, ln.plain, ln.kids
	kz := kk.z
	if offset != nil && !asRoot && node.Str("type") != "page" {
		css.Set("left", jsonv.FormatNumber(node.Num("x")-offset.X)+"px")
		css.Set("top", jsonv.FormatNumber(node.Num("y")-offset.Y)+"px")
	}
	fluid := useFluid(doc, node, asRoot)
	if fluid {
		applyFluid(doc, css, node)
	}
	name := ""
	if n := node.Str("name"); n != "" {
		name = ` data-name="` + EscapeHTML(n) + `"`
	}
	extra := ""
	if fluid {
		extra = fluidData(doc, node)
	}
	typ := node.Str("type")
	attrs := fmt.Sprintf(`data-paprika-id="%s" data-paprika-type="%s"%s%s%s%s`, EscapeHTML(node.Str("id")), typ, name, extra, modeAttr(node), emit(css, node, ""))
	switch typ {
	case "frame", "group", "page":
		var kids strings.Builder
		for _, c := range childNodes(doc, node) {
			kids.WriteString(renderNode(doc, c, false, vars, emit, nil, kk))
		}
		if overlay {
			return "<div " + attrs + ">" + overlayHTML(node, emit, kz, kk.pe) + kids.String() + "</div>"
		}
		tag := "div"
		href := ""
		if typ == "frame" && plain {
			tag = "a"
			href = ` href="` + EscapeHTML(node.Str("href")) + `"`
		}
		return "<" + tag + " " + attrs + href + ">" + kids.String() + "</" + tag + ">"
	case "text":
		if overlay {
			return "<div " + attrs + ">" + overlayHTML(node, emit, kz, kk.pe) + richText(doc, node, vars, false, kk) + "</div>"
		}
		if plain {
			return `<a ` + attrs + ` href="` + EscapeHTML(node.Str("href")) + `">` + richText(doc, node, vars, false, kk) + "</a>"
		}
		return "<div " + attrs + ">" + richText(doc, node, vars, false, kk) + "</div>"
	case "image":
		src := EscapeHTML(ResolveAsset(doc, node.Str("src")))
		if node.Bool("decorative") {
			return "<img " + attrs + ` src="` + src + `" alt="" aria-hidden="true" data-paprika-decorative="true">`
		}
		return "<img " + attrs + ` src="` + src + `" alt="` + EscapeHTML(node.Str("alt")) + `">`
	case "embed":
		kind := node.Str("kind")
		src := ResolveAsset(doc, node.Str("src"))
		poster := ""
		if p := node.Str("poster"); p != "" {
			poster = ResolveAsset(doc, p)
		}
		title := node.Str("title")
		titleAttr := ""
		if title != "" {
			titleAttr = ` aria-label="` + EscapeHTML(title) + `"`
		}
		speed := node.Num("speed")
		if speed == 0 {
			speed = 1
		}
		if kind == "video" {
			var flags strings.Builder
			if node.Bool("autoplay") {
				flags.WriteString(" autoplay")
			}
			if node.Bool("loop") {
				flags.WriteString(" loop")
			}
			if node.Bool("muted") {
				flags.WriteString(" muted")
			}
			if node.Bool("controls") {
				flags.WriteString(" controls")
			}
			flags.WriteString(" playsinline")
			posterAttr := ""
			if poster != "" {
				posterAttr = ` poster="` + EscapeHTML(poster) + `"`
			}
			speedAttr := ""
			if speed != 1 {
				speedAttr = ` data-speed="` + jsonv.FormatNumber(speed) + `"`
			}
			return "<video " + attrs + ` data-paprika-embed="video" src="` + EscapeHTML(src) + `"` + posterAttr + flags.String() + speedAttr + titleAttr + "></video>"
		}
		if kind == "code" {
			var extra strings.Builder
			if comp := node.Str("component"); comp != "" {
				extra.WriteString(` data-component="` + EscapeHTML(comp) + `"`)
			}
			if mp := node.Str("modulePath"); mp != "" {
				extra.WriteString(` data-module-path="` + EscapeHTML(mp) + `"`)
			}
			if propsObj := node.Obj("props"); propsObj != nil && propsObj.Len() > 0 {
				keys := slices.Clone(propsObj.Keys())
				slices.Sort(keys)
				ordered := jsonv.NewObject()
				for _, k := range keys {
					v, _ := propsObj.Get(k)
					ordered.Set(k, v)
				}
				extra.WriteString(` data-props="` + EscapeHTML(jsonv.Stringify(ordered, "")) + `"`)
			}
			return "<iframe " + attrs + ` data-paprika-embed="code" src="` + EscapeHTML(src) + `" sandbox="allow-scripts" referrerpolicy="no-referrer"` + extra.String() + titleAttr + "></iframe>"
		}
		var dataAttrs strings.Builder
		dataAttrs.WriteString(` data-paprika-embed="` + EscapeHTML(kind) + `"`)
		dataAttrs.WriteString(` data-src="` + EscapeHTML(src) + `"`)
		dataAttrs.WriteString(` data-fit="` + EscapeHTML(node.Str("fit")) + `"`)
		dataAttrs.WriteString(` data-autoplay="` + strconv.FormatBool(node.Bool("autoplay")) + `"`)
		dataAttrs.WriteString(` data-loop="` + strconv.FormatBool(node.Bool("loop")) + `"`)
		if speed != 1 {
			dataAttrs.WriteString(` data-speed="` + jsonv.FormatNumber(speed) + `"`)
		}
		if ab := node.Str("artboard"); ab != "" {
			dataAttrs.WriteString(` data-artboard="` + EscapeHTML(ab) + `"`)
		}
		if sm := node.Str("stateMachine"); sm != "" {
			dataAttrs.WriteString(` data-state-machine="` + EscapeHTML(sm) + `"`)
		}
		inner := ""
		if poster != "" {
			altText := title
			if altText == "" {
				altText = node.Str("name")
			}
			inner = `<img src="` + EscapeHTML(poster) + `" alt="` + EscapeHTML(altText) + `" style="width:100%;height:100%;object-fit:` + EscapeHTML(node.Str("fit")) + `;display:block">`
		} else {
			lbl := strings.ToUpper(kind)
			if title != "" {
				lbl += " · " + title
			}
			inner = `<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font:600 12px/1.2 system-ui,sans-serif;opacity:0.75">` + EscapeHTML(lbl) + `</span>`
		}
		return "<figure " + attrs + dataAttrs.String() + titleAttr + ">" + inner + "</figure>"
	case "sprite":
		return "<img " + attrs + ` src="` + SpriteDataURL(doc, node.Str("id"), 0) + `" alt="` + EscapeHTML(node.Str("name")) + `">`
	case "path":
		svg, path, inner := PathAttrsVars(doc, node, vars)
		return "<svg " + attrs + ` xmlns="http://www.w3.org/2000/svg"` + svgAttrs(svg) + ">" + inner + "<path" + svgAttrs(path) + "/></svg>"
	case "connector":
		text := ""
		if label := ConnectorLabelAttrs(doc, node, vars); label != nil {
			text = "<text" + svgAttrs(label) + ">" + EscapeHTML(node.Str("label")) + "</text>"
		}
		return "<svg " + attrs + ` xmlns="http://www.w3.org/2000/svg"><path` + svgAttrs(ConnectorAttrs(doc, node, vars)) + "/>" + text + "</svg>"
	case "shape":
		svg, path, fold, inner := ShapeAttrs(doc, node, vars)
		f := ""
		if fold != nil {
			f = "<path" + svgAttrs(fold) + "/>"
		}
		return "<div " + attrs + `><svg xmlns="http://www.w3.org/2000/svg"` + svgAttrs(svg) + emit(ShapeSVGCSS(), nil, "shapeSvg") + ">" + inner + `<path` + svgAttrs(path) + "/>" + f +
			`</svg><div` + emit(ShapeTextCSS(), nil, "shapeText") + `>` + EscapeHTML(node.Str("text")) + "</div></div>"
	}
	return "<div " + attrs + "></div>"
}

type RenderOptions struct {
	RootID       string
	Background   string
	CSSVariables bool
	Fonts        ExportFontsMode
}

type ExportCodeOptions struct {
	CSSVariables bool
	Fonts        ExportFontsMode
}

type fluidBox struct{ Min, Max float64 }

type exportParts struct {
	body                string
	bounds              Bounds
	background          string
	backgroundBlendMode string
	backgroundSize      string
	backgroundRepeat    string
	backgroundPosition  string
	bodyMode            string
	vars                bool
	fluid               *fluidBox
	autoW               bool
	autoH               bool
}

func buildExportParts(doc *Document, opts RenderOptions, emit styleEmitter) (exportParts, error) {
	var body string
	var bounds Bounds
	var node, page *Node
	if opts.RootID != "" {
		opts.RootID = PaintRootID(doc, opts.RootID)
		node = GetNode(doc, opts.RootID)
		if node == nil {
			return exportParts{}, fmt.Errorf(`node "%s" does not exist`, opts.RootID)
		}
		if node.Str("type") == "page" {
			page = node
		}
	} else {
		page = FirstPage(doc)
	}
	if node != nil && page == nil {
		bounds, _ = RootBounds(doc, opts.RootID)
		body = renderNode(doc, node, true, opts.CSSVariables, emit, nil, linkCtx{})
	} else {
		pageID := ""
		if page != nil {
			pageID = page.Str("id")
		}
		bounds = CanvasBounds(doc, pageID)
		roots, _ := PageRoots(doc, pageID)
		var b strings.Builder
		for _, id := range roots {
			if n := GetNode(doc, id); n != nil {
				b.WriteString(renderNode(doc, n, false, opts.CSSVariables, emit, &Point{bounds.X, bounds.Y}, linkCtx{}))
			}
		}
		body = b.String()
	}
	bg := opts.Background
	bgBlend, bgSize, bgRepeat, bgPos := "", "", "", ""
	if bg == "" {
		bg = "#ffffff"
		if page != nil {
			if hasExplicitFills(page) {
				if fc, ok := fillsCSS(doc, page, page.Str("mode"), opts.CSSVariables); ok {
					bg = fc.backgroundImage
					bgBlend = fc.backgroundBlend
					bgSize = fc.backgroundSize
					bgRepeat = fc.backgroundRepeat
					bgPos = fc.backgroundPosition
				}
			} else if g := nodeGradient(page); g != nil {
				bg = gradientCSS(doc, g, page.Str("mode"), opts.CSSVariables)
			} else if f, ok := page.Get("fill"); ok && f != "" {
				bg = cssVarValue(jsString(ResolveValue(doc, f, page.Str("mode"))))
			}
		}
	}
	inherited := ""
	if node != nil && page == nil {
		if modeAttr(node) == "" {
			inherited = ModeOf(doc, node)
		}
	} else if page != nil {
		inherited = page.Str("mode")
	}
	bodyMode := ""
	if opts.CSSVariables && inherited != "" {
		bodyMode = ` data-paprika-mode="` + EscapeHTML(inherited) + `"`
	}
	autoW, autoH := false, false
	if node != nil && page == nil && node.Str("type") != "connector" {
		w, _ := node.Get("width")
		h, _ := node.Get("height")
		_, wNum := w.(float64)
		_, hNum := h.(float64)
		autoW, autoH = !wNum, !hNum
	}
	return exportParts{body, bounds, bg, bgBlend, bgSize, bgRepeat, bgPos, bodyMode, opts.CSSVariables, exportFluid(doc, node, page), autoW, autoH}, nil
}

func useFluid(doc *Document, n *Node, asRoot bool) bool {
	if _, _, ok := frameFluid(doc, n); !ok {
		return false
	}
	return asRoot || IsRootFrame(doc, n)
}

func applyFluid(doc *Document, css *CSS, n *Node) {
	min, max, ok := frameFluid(doc, n)
	if !ok {
		return
	}
	css.Set("width", "100%")
	css.Set("minWidth", jsonv.FormatNumber(min)+"px")
	css.Set("maxWidth", jsonv.FormatNumber(max)+"px")
	css.Delete("flexShrink")
}

func fluidJsx(doc *Document, n *Node) string {
	min, max, ok := frameFluid(doc, n)
	if !ok || n.Str("type") != "frame" {
		return ""
	}
	w, has := n.Get("width")
	wf, isNum := w.(float64)
	if !has || !isNum {
		return ""
	}
	return " data-paprika-width={" + jsonv.FormatNumber(wf) + "} data-paprika-min-width={" + jsonv.FormatNumber(min) + "} data-paprika-max-width={" + jsonv.FormatNumber(max) + "}"
}

func fluidData(doc *Document, n *Node) string {
	min, max, ok := frameFluid(doc, n)
	if !ok || n.Str("type") != "frame" {
		return ""
	}
	w, has := n.Get("width")
	wf, isNum := w.(float64)
	if !has || !isNum {
		return ""
	}
	return ` data-paprika-width="` + jsonv.FormatNumber(wf) + `" data-paprika-min-width="` + jsonv.FormatNumber(min) + `" data-paprika-max-width="` + jsonv.FormatNumber(max) + `"`
}

func aggregateFluid(doc *Document, nodes []*Node) *fluidBox {
	var box *fluidBox
	for _, n := range nodes {
		min, max, ok := frameFluid(doc, n)
		if !ok {
			continue
		}
		if box == nil {
			box = &fluidBox{min, max}
			continue
		}
		if min < box.Min {
			box.Min = min
		}
		if max > box.Max {
			box.Max = max
		}
	}
	return box
}

func exportFluid(doc *Document, node, page *Node) *fluidBox {
	var nodes []*Node
	if node != nil && page == nil {
		nodes = []*Node{node}
	} else {
		pageID := ""
		if page != nil {
			pageID = page.Str("id")
		}
		roots, _ := PageRoots(doc, pageID)
		for _, id := range roots {
			if n := GetNode(doc, id); n != nil {
				nodes = append(nodes, n)
			}
		}
	}
	return aggregateFluid(doc, nodes)
}

func BodySizeCSS(b Bounds, fluid *fluidBox, autoW, autoH bool) string {
	height := "height:" + jsonv.FormatNumber(b.Height) + "px"
	if autoH {
		height = "min-height:1px"
	}
	if fluid == nil {
		width := "width:" + jsonv.FormatNumber(b.Width) + "px;"
		if autoW {
			width = ""
		}
		return width + height
	}
	return "width:100%;min-width:" + jsonv.FormatNumber(fluid.Min) + "px;max-width:" + jsonv.FormatNumber(fluid.Max) + "px;margin-left:auto;margin-right:auto;" + height
}

var fontCSSFormat = map[string]string{
	"ttf":   "truetype",
	"otf":   "opentype",
	"woff":  "woff",
	"woff2": "woff2",
}

func escapeCSSString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	return s
}

func WorkspaceFontStylesheet(doc *Document) string {
	fonts := Fonts(doc)
	if fonts == nil {
		return ""
	}
	var b strings.Builder
	for _, key := range fonts.Keys() {
		f := fonts.Obj(key)
		if f == nil {
			continue
		}
		family := strings.TrimSpace(f.Str("family"))
		src := f.Str("src")
		fmtName := fontCSSFormat[f.Str("format")]
		if family == "" || fmtName == "" || !reFontSrc.MatchString(src) {
			continue
		}
		weight := 400
		if w, ok := f.Get("weight"); ok {
			if wf, ok := w.(float64); ok && wf >= 100 && wf <= 900 {
				weight = int(math.Round(wf))
			}
		}
		style := "normal"
		if f.Bool("italic") {
			style = "italic"
		}
		b.WriteString(`@font-face{font-family:"`)
		b.WriteString(escapeCSSString(family))
		b.WriteString(`";font-weight:`)
		b.WriteString(strconv.Itoa(weight))
		b.WriteString(`;font-style:`)
		b.WriteString(style)
		b.WriteString(`;font-display:swap;src:url("`)
		b.WriteString(src)
		b.WriteString(`") format("`)
		b.WriteString(fmtName)
		b.WriteString(`");}`)
	}
	return b.String()
}

func RenderHTML(doc *Document, opts RenderOptions) (string, Bounds, error) {
	p, err := buildExportParts(doc, opts, htmlStyleAttr)
	if err != nil {
		return "", Bounds{}, err
	}
	headLinks := ""
	sheet := ""
	switch opts.Fonts {
	case "":
		sheet = SafeStyleCSS(WorkspaceFontStylesheet(doc))
	case ExportFontsNone:
		sheet = ""
	default:
		plan := BuildExportFontPlan(doc, opts.RootID, opts.Fonts)
		if plan.HeadLinks != "" {
			headLinks = plan.HeadLinks + "\n"
		}
		sheet = SafeStyleCSS(plan.WorkspaceCSS)
	}
	if p.vars {
		sheet += SafeStyleCSS(TokenStylesheet(doc))
	}
	if resp := ResponsiveStylesheet(doc, opts.RootID, p.vars); resp != "" {
		sheet += SafeStyleCSS(resp)
	}
	bgExtra := ""
	if p.backgroundBlendMode != "" {
		bgExtra += ";background-blend-mode:" + SafeStyleCSS(EscapeHTML(p.backgroundBlendMode))
	}
	if p.backgroundSize != "" {
		bgExtra += ";background-size:" + SafeStyleCSS(EscapeHTML(p.backgroundSize))
	}
	if p.backgroundRepeat != "" {
		bgExtra += ";background-repeat:" + SafeStyleCSS(EscapeHTML(p.backgroundRepeat))
	}
	if p.backgroundPosition != "" {
		bgExtra += ";background-position:" + SafeStyleCSS(EscapeHTML(p.backgroundPosition))
	}
	fxDefsSvg := ""
	if fx := ShaderFilterDefs(doc, opts.RootID); fx != "" {
		fxDefsSvg = `<svg width="0" height="0" aria-hidden="true" style="position:absolute;pointer-events:none"><defs>` + fx + `</defs></svg>`
	}
	html := "<!doctype html>\n<html lang=\"pt-BR\"><head><meta charset=\"utf-8\"><title>" + EscapeHTML(doc.Str("name")) + "</title>\n" +
		headLinks +
		"<style>html,body{margin:0;padding:0}body{position:relative;" + BodySizeCSS(p.bounds, p.fluid, p.autoW, p.autoH) +
		";background:" + SafeStyleCSS(EscapeHTML(p.background)) + bgExtra + ";font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}" + sheet + "</style>\n" +
		"</head><body" + p.bodyMode + ">" + fxDefsSvg + p.body + "</body></html>"
	return html, p.bounds, nil
}

func jsxStyle(css *CSS) string {
	parts := make([]string, 0, css.Len())
	for _, k := range css.Keys() {
		v, _ := css.Get(k)
		if n, ok := v.(float64); ok {
			parts = append(parts, k+": "+jsonv.FormatNumber(n))
		} else {
			parts = append(parts, k+": "+jsonv.Quote(jsString(v)))
		}
	}
	return "{{ " + strings.Join(parts, ", ") + " }}"
}

var jsxSpecial = regexp.MustCompile(`[{}<>]`)

func jsxText(s string) string {
	s = jsxSpecial.ReplaceAllStringFunc(s, func(c string) string { return "{" + jsonv.Quote(c) + "}" })
	return strings.ReplaceAll(s, "\n", `{'\n'}`)
}

func richText(doc *Document, node *Node, vars, jsx bool, lk linkCtx) string {
	runs := node.Arr("runs")
	if len(runs) == 0 {
		if jsx {
			return jsxText(node.Str("text"))
		}
		return EscapeHTML(node.Str("text"))
	}
	var b strings.Builder
	for _, p := range TextPieces(node.Str("text"), runs) {
		body := EscapeHTML(p.Text)
		if jsx {
			body = jsxText(p.Text)
		}
		if p.Run == nil {
			b.WriteString(body)
			continue
		}
		css := TextRunCSS(doc, node, p.Run, vars)
		_, hasHref := p.Run.Get("href")
		isLink := hasHref && !lk.ha
		if isLink && lk.z > 0 {
			css.Set("position", "relative")
			css.Set("zIndex", float64(lk.z+1))
		}
		if isLink && lk.pe {
			css.Set("pointerEvents", "auto")
		}
		style := ` style="` + EscapeHTML(CSSToString(css)) + `"`
		if jsx {
			style = " style=" + jsxStyle(css)
		}
		if href, ok := p.Run.Get("href"); ok && isLink {
			if jsx {
				b.WriteString("<a href=" + jsxAttrValue(jsString(href)) + style + ">" + body + "</a>")
			} else {
				b.WriteString(`<a href="` + EscapeHTML(jsString(href)) + `"` + style + ">" + body + "</a>")
			}
			continue
		}
		b.WriteString("<span" + style + ">" + body + "</span>")
	}
	return b.String()
}

func jsxAttrs(attrs []Attr) string {
	var b strings.Builder
	for _, a := range attrs {
		if n, ok := a.Value.(float64); ok {
			fmt.Fprintf(&b, " %s={%s}", a.Key, jsonv.FormatNumber(n))
		} else {
			fmt.Fprintf(&b, " %s=%s", a.Key, jsxAttrValue(jsString(a.Value)))
		}
	}
	return b.String()
}

func jsxNode(doc *Document, node *Node, asRoot bool, indent string, vars bool, emit styleEmitter, lk linkCtx) string {
	hasResp := HasResponsiveFrames(doc)
	css := nodeStyleInternal(doc, node, asRoot, vars, hasResp)
	ln := layerLinks(doc, node, css, lk)
	overlay, plain, kk := ln.overlay, ln.plain, ln.kids
	kz := kk.z
	fluid := useFluid(doc, node, asRoot)
	if fluid {
		applyFluid(doc, css, node)
	}
	style := emit(css, node, "")
	name := ""
	if hasResp {
		name += " data-paprika-id=" + jsxAttrValue(node.Str("id"))
	}
	if n := node.Str("name"); n != "" {
		name += " data-name=" + jsxAttrValue(n)
	}
	if fluid {
		name += fluidJsx(doc, node)
	}
	mode := ""
	if t := node.Str("type"); (t == "frame" || t == "page") && node.Str("mode") != "" {
		mode = node.Str("mode")
	} else if asRoot && vars {
		mode = ModeOf(doc, node)
	}
	if mode != "" {
		name += " data-paprika-mode=" + jsxAttrValue(mode)
	}
	switch node.Str("type") {
	case "frame", "group", "page":
		kids := []string{}
		for _, c := range childNodes(doc, node) {
			kids = append(kids, jsxNode(doc, c, false, indent+"  ", vars, emit, kk))
		}
		if overlay {
			all := overlayJSX(node, emit, kz, kk.pe, indent+"  ")
			if len(kids) > 0 {
				all += "\n" + strings.Join(kids, "\n")
			}
			return indent + "<div" + name + style + ">\n" + all + "\n" + indent + "</div>"
		}
		tag := "div"
		href := ""
		if node.Str("type") == "frame" && plain {
			tag = "a"
			href = " href=" + jsxAttrValue(node.Str("href"))
		}
		if len(kids) > 0 {
			return indent + "<" + tag + name + href + style + ">\n" + strings.Join(kids, "\n") + "\n" + indent + "</" + tag + ">"
		}
		return indent + "<" + tag + name + href + style + " />"
	case "text":
		if overlay {
			return indent + "<div" + name + style + ">\n" + overlayJSX(node, emit, kz, kk.pe, indent+"  ") + richText(doc, node, vars, true, kk) + "\n" + indent + "</div>"
		}
		tag := "div"
		href := ""
		if plain {
			tag = "a"
			href = " href=" + jsxAttrValue(node.Str("href"))
		}
		return indent + "<" + tag + name + href + style + ">" + richText(doc, node, vars, true, kk) + "</" + tag + ">"
	case "image":
		hidden := " alt=" + jsxAttrValue(node.Str("alt"))
		if node.Bool("decorative") {
			hidden = ` alt="" aria-hidden data-paprika-decorative="true"`
		}
		return indent + "<img" + name + style + " src=" + jsxAttrValue(ResolveAsset(doc, node.Str("src"))) + hidden + " />"
	case "embed":
		kind := node.Str("kind")
		src := ResolveAsset(doc, node.Str("src"))
		poster := ""
		if p := node.Str("poster"); p != "" {
			poster = ResolveAsset(doc, p)
		}
		title := node.Str("title")
		titleAttr := ""
		if title != "" {
			titleAttr = " aria-label=" + jsxAttrValue(title)
		}
		speed := node.Num("speed")
		if speed == 0 {
			speed = 1
		}
		if kind == "video" {
			var flags strings.Builder
			if node.Bool("autoplay") {
				flags.WriteString(" autoPlay")
			}
			if node.Bool("loop") {
				flags.WriteString(" loop")
			}
			if node.Bool("muted") {
				flags.WriteString(" muted")
			}
			if node.Bool("controls") {
				flags.WriteString(" controls")
			}
			flags.WriteString(" playsInline")
			posterAttr := ""
			if poster != "" {
				posterAttr = " poster=" + jsxAttrValue(poster)
			}
			speedAttr := ""
			if speed != 1 {
				speedAttr = " data-speed=" + jsxAttrValue(jsonv.FormatNumber(speed))
			}
			return indent + "<video" + name + style + ` data-paprika-embed="video" src=` + jsxAttrValue(src) + posterAttr + flags.String() + speedAttr + titleAttr + " />"
		}
		if kind == "code" {
			if comp := node.Str("component"); comp != "" {
				var propParts strings.Builder
				if propsObj := node.Obj("props"); propsObj != nil && propsObj.Len() > 0 {
					keys := slices.Clone(propsObj.Keys())
					slices.Sort(keys)
					for _, k := range keys {
						v, _ := propsObj.Get(k)
						switch tv := v.(type) {
						case string:
							propParts.WriteString(" " + k + "=" + jsxAttrValue(tv))
						case bool:
							if tv {
								propParts.WriteString(" " + k)
							} else {
								propParts.WriteString(" " + k + "={false}")
							}
						case float64:
							propParts.WriteString(" " + k + "={" + jsonv.FormatNumber(tv) + "}")
						default:
							propParts.WriteString(" " + k + "={null}")
						}
					}
				}
				importNote := ""
				if mp := node.Str("modulePath"); mp != "" {
					importNote = indent + "{/* " + mp + " */}\n"
				}
				return importNote + indent + "<" + comp + propParts.String() + style + " />"
			}
			return indent + "<iframe" + name + style + ` data-paprika-embed="code" src=` + jsxAttrValue(src) + ` sandbox="allow-scripts" referrerPolicy="no-referrer"` + titleAttr + " />"
		}
		var dataAttrs strings.Builder
		dataAttrs.WriteString(" data-paprika-embed=" + jsxAttrValue(kind))
		dataAttrs.WriteString(" data-src=" + jsxAttrValue(src))
		dataAttrs.WriteString(" data-fit=" + jsxAttrValue(node.Str("fit")))
		dataAttrs.WriteString(" data-autoplay=" + jsxAttrValue(strconv.FormatBool(node.Bool("autoplay"))))
		dataAttrs.WriteString(" data-loop=" + jsxAttrValue(strconv.FormatBool(node.Bool("loop"))))
		if speed != 1 {
			dataAttrs.WriteString(" data-speed=" + jsxAttrValue(jsonv.FormatNumber(speed)))
		}
		if ab := node.Str("artboard"); ab != "" {
			dataAttrs.WriteString(" data-artboard=" + jsxAttrValue(ab))
		}
		if sm := node.Str("stateMachine"); sm != "" {
			dataAttrs.WriteString(" data-state-machine=" + jsxAttrValue(sm))
		}
		if poster != "" {
			altText := title
			if altText == "" {
				altText = node.Str("name")
			}
			return indent + "<figure" + name + style + dataAttrs.String() + titleAttr + ">\n" +
				indent + "  <img src=" + jsxAttrValue(poster) + " alt=" + jsxAttrValue(altText) + ` style={{ width: "100%", height: "100%", objectFit: ` + jsonv.Quote(node.Str("fit")) + `, display: "block" }} />` + "\n" +
				indent + "</figure>"
		}
		return indent + "<figure" + name + style + dataAttrs.String() + titleAttr + " />"
	case "sprite":
		return indent + "<img" + name + style + " src=" + jsxAttrValue(SpriteDataURL(doc, node.Str("id"), 0)) + " alt=" + jsxAttrValue(node.Str("name")) + " />"
	case "path":
		svg, path, inner := PathAttrsVars(doc, node, vars)
		return indent + "<svg" + name + style + jsxAttrs(svg) + ">\n" + indent + "  " + inner + "<path" + jsxAttrs(path) + " />\n" + indent + "</svg>"
	case "connector":
		text := ""
		if label := ConnectorLabelAttrs(doc, node, vars); label != nil {
			text = "\n" + indent + "  <text" + jsxAttrs(label) + ">{" + jsonv.Quote(node.Str("label")) + "}</text>"
		}
		return indent + "<svg" + name + style + ">\n" + indent + "  <path" + jsxAttrs(ConnectorAttrs(doc, node, vars)) + " />" + text + "\n" + indent + "</svg>"
	case "shape":
		svg, path, fold, inner := ShapeAttrs(doc, node, vars)
		f := ""
		if fold != nil {
			f = "\n" + indent + "    <path" + jsxAttrs(fold) + " />"
		}
		return indent + "<div" + name + style + ">\n" + indent + "  <svg" + jsxAttrs(svg) + emit(ShapeSVGCSS(), nil, "shapeSvg") + ">\n" +
			indent + "    " + inner + "<path" + jsxAttrs(path) + " />" + f + "\n" + indent + "  </svg>\n" + indent + "  <div" + emit(ShapeTextCSS(), nil, "shapeText") + ">" +
			jsxText(node.Str("text")) + "</div>\n" + indent + "</div>"
	}
	return indent + "<div" + name + style + " />"
}

func isASCIIAlnum(r rune) bool {
	return (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')
}

func isASCIIAlpha(r rune) bool { return (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') }

func jsUpper(s string) string { return strings.ToUpperSpecial(unicode.SpecialCase{}, s) }

func pascalName(s string) string {
	s = norm.NFD.String(s)
	var stripped []rune
	for _, r := range s {
		if r >= 0x300 && r <= 0x36f {
			continue
		}
		stripped = append(stripped, r)
	}
	var out []rune
	for i := 0; i < len(stripped); {
		if isASCIIAlnum(stripped[i]) {
			out = append(out, stripped[i])
			i++
			continue
		}
		for i < len(stripped) && !isASCIIAlnum(stripped[i]) {
			i++
		}
		if i < len(stripped) {
			out = append(out, []rune(jsUpper(string(stripped[i])))...)
			i++
		}
	}
	k := 0
	for k < len(out) && !isASCIIAlpha(out[k]) {
		k++
	}
	return string(out[k:])
}

func componentName(s string) string {
	out := []rune(pascalName(s))
	if len(out) == 0 {
		return "Design"
	}
	return jsUpper(string(out[0])) + string(out[1:])
}

func ExportReact(doc *Document, rootID string, cssVariables bool) (string, error) {
	return ExportReactOpts(doc, rootID, ExportCodeOptions{CSSVariables: cssVariables})
}

func ExportReactOpts(doc *Document, rootID string, opts ExportCodeOptions) (string, error) {
	node := GetNode(doc, PaintRootID(doc, rootID))
	if node == nil {
		return "", fmt.Errorf(`node "%s" does not exist`, rootID)
	}
	if node.Str("type") == "page" {
		return "", fmt.Errorf(`"%s" is a page; export one of its frames (export_code with the frame id)`, rootID)
	}
	n := node.Str("name")
	if n == "" {
		n = node.Str("id")
	}
	plan := BuildExportFontPlan(doc, rootID, opts.Fonts)
	fonts := ""
	if plan.CSS != "" {
		fonts = "export const fontsCss = " + jsonv.Quote(plan.CSS) + ";\n\n"
	}
	css := ""
	if opts.CSSVariables {
		css = "export const tokensCss = " + jsonv.Quote(TokenStylesheet(doc)) + ";\n\n"
	}
	resp := ""
	if r := ResponsiveStylesheet(doc, rootID, opts.CSSVariables); r != "" {
		resp = "export const responsiveCss = " + jsonv.Quote(r) + ";\n\n"
	}
	fxDefs := ""
	if fx := ShaderFilterDefs(doc, rootID); fx != "" {
		fxDefs = "export const svgFilterDefs = " + jsonv.Quote(fx) + ";\n\n"
	}
	return fonts + css + resp + fxDefs + "export function " + componentName(n) + "() {\n  return (\n" + jsxNode(doc, node, true, "    ", opts.CSSVariables, jsxStyleAttr, linkCtx{}) + "\n  );\n}\n", nil
}
