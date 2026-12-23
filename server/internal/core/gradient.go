package core

import (
	"math"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func nodeBlendMode(n *Node) string {
	if n == nil {
		return ""
	}
	bm := n.Str("blendMode")
	if bm == "" || bm == "normal" {
		return ""
	}
	return bm
}

func hasExplicitFills(n *Node) bool {
	if n == nil {
		return false
	}
	return len(n.Arr("fills")) > 0
}

func visibleFillLayers(n *Node) []*jsonv.Object {
	if n == nil {
		return nil
	}
	arr := n.Arr("fills")
	if len(arr) == 0 {
		return nil
	}
	out := make([]*jsonv.Object, 0, len(arr))
	for _, item := range arr {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		if v, exists := o.Get("visible"); exists {
			if b, isBool := v.(bool); isBool && !b {
				continue
			}
		}
		out = append(out, o)
	}
	return out
}

func layerOpacity(l *jsonv.Object) float64 {
	if v, ok := l.Get("opacity"); ok {
		if f, ok := v.(float64); ok {
			return f
		}
	}
	return 1.0
}

func layerBlendMode(l *jsonv.Object) string {
	bm := l.Str("blendMode")
	if bm == "" {
		return "normal"
	}
	return bm
}

func nodeGradient(n *Node) *jsonv.Object {
	if n == nil {
		return nil
	}
	switch n.Str("type") {
	case "group", "connector", "sprite_layer":
		return nil
	}
	return n.Obj("gradient")
}

func colorWithOpacity(doc *Document, color any, opacity float64, mode string, vars bool) string {
	c := jsString(paintValue(doc, color, mode, vars))
	if opacity >= 1 {
		return c
	}
	if opacity <= 0 {
		return "transparent"
	}
	return "color-mix(in srgb, " + c + " " + jsonv.FormatNumber(round2(opacity*100)) + "%, transparent)"
}

func gradientStops(g *jsonv.Object) []*jsonv.Object {
	arr := g.Arr("stops")
	out := make([]*jsonv.Object, 0, len(arr))
	for _, v := range arr {
		if o, ok := v.(*jsonv.Object); ok {
			out = append(out, o)
		}
	}
	slices.SortStableFunc(out, func(a, b *jsonv.Object) int {
		ao, bo := a.Num("offset"), b.Num("offset")
		if ao < bo {
			return -1
		}
		if ao > bo {
			return 1
		}
		return 0
	})
	return out
}

func gradientCSS(doc *Document, g *jsonv.Object, mode string, vars bool) string {
	return gradientCSSOpacity(doc, g, mode, vars, 1.0)
}

func gradientCSSOpacity(doc *Document, g *jsonv.Object, mode string, vars bool, opacity float64) string {
	parts := make([]string, 0, len(g.Arr("stops")))
	for _, s := range gradientStops(g) {
		color, _ := s.Get("color")
		parts = append(parts, colorWithOpacity(doc, color, opacity, mode, vars)+" "+jsonv.FormatNumber(round2(s.Num("offset")*100))+"%")
	}
	stops := strings.Join(parts, ", ")
	angle := jsonv.FormatNumber(round2(g.Num("angle")))
	cx := jsonv.FormatNumber(round2(g.Num("cx") * 100))
	cy := jsonv.FormatNumber(round2(g.Num("cy") * 100))
	switch g.Str("type") {
	case "radial":
		r := jsonv.FormatNumber(round2(g.Num("radius") * 100))
		return "radial-gradient(ellipse " + r + "% " + r + "% at " + cx + "% " + cy + "%, " + stops + ")"
	case "conic":
		return "conic-gradient(from " + angle + "deg at " + cx + "% " + cy + "%, " + stops + ")"
	default:
		return "linear-gradient(" + angle + "deg, " + stops + ")"
	}
}

type fillsCSSResult struct {
	backgroundImage    string
	backgroundBlend    string
	backgroundSize     string
	backgroundRepeat   string
	backgroundPosition string
}

func cssURL(src string) string {
	s := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\r", "", "\n", "").Replace(src)
	return `url("` + s + `")`
}

func layerNoiseParams(layer *jsonv.Object) (amount, scale float64, monochrome bool, seed int) {
	amount = 0.25
	if v, ok := layer.Get("amount"); ok {
		if f, ok := v.(float64); ok {
			amount = f
		}
	}
	scale = 1.0
	if v, ok := layer.Get("scale"); ok {
		if f, ok := v.(float64); ok {
			scale = f
		}
	}
	monochrome = true
	if v, ok := layer.Get("monochrome"); ok {
		if b, ok := v.(bool); ok {
			monochrome = b
		}
	}
	seed = 1
	if v, ok := layer.Get("seed"); ok {
		if f, ok := v.(float64); ok {
			seed = int(f)
		}
	}
	return amount, scale, monochrome, seed
}

func fillsCSS(doc *Document, node *Node, mode string, vars bool) (fillsCSSResult, bool) {
	vis := visibleFillLayers(node)
	if len(vis) == 0 {
		return fillsCSSResult{}, false
	}
	images := make([]string, 0, len(vis))
	modes := make([]string, 0, len(vis))
	sizes := make([]string, 0, len(vis))
	repeats := make([]string, 0, len(vis))
	positions := make([]string, 0, len(vis))
	hasBlend := false
	hasImageOrNoise := false
	for _, layer := range slices.Backward(vis) {
		op := layerOpacity(layer)
		bm := layerBlendMode(layer)
		switch layer.Str("kind") {
		case "solid":
			color, _ := layer.Get("color")
			c := colorWithOpacity(doc, color, op, mode, vars)
			images = append(images, "linear-gradient("+c+", "+c+")")
			sizes = append(sizes, "100% 100%")
			repeats = append(repeats, "no-repeat")
			positions = append(positions, "0 0")
		case "gradient":
			g := layer.Obj("gradient")
			if g == nil {
				continue
			}
			images = append(images, gradientCSSOpacity(doc, g, mode, vars, op))
			sizes = append(sizes, "100% 100%")
			repeats = append(repeats, "no-repeat")
			positions = append(positions, "0 0")
		case "image":
			resolved := ResolveAsset(doc, layer.Str("src"))
			if resolved == "" {
				continue
			}
			hasImageOrNoise = true
			images = append(images, cssURL(resolved))
			fit := layer.Str("fit")
			if fit == "tile" {
				if v, ok := layer.Get("tileSize"); ok {
					if ts, ok := v.(float64); ok {
						sizes = append(sizes, jsonv.FormatNumber(round2(ts))+"px auto")
					} else {
						sizes = append(sizes, "auto")
					}
				} else {
					sizes = append(sizes, "auto")
				}
				repeats = append(repeats, "repeat")
				positions = append(positions, "0 0")
			} else {
				if fit == "contain" {
					sizes = append(sizes, "contain")
				} else {
					sizes = append(sizes, "cover")
				}
				repeats = append(repeats, "no-repeat")
				positions = append(positions, "center")
			}
		case "noise":
			amount, scale, mono, seed := layerNoiseParams(layer)
			uri := NoiseDataURI(amount, mono, seed, op)
			if uri == "" {
				continue
			}
			hasImageOrNoise = true
			tile := jsonv.FormatNumber(round2(noiseTileSize * scale))
			images = append(images, `url("`+uri+`")`)
			sizes = append(sizes, tile+"px "+tile+"px")
			repeats = append(repeats, "repeat")
			positions = append(positions, "0 0")
		case "mesh", "halftone", "warp":
			pr, ok := proceduralLayerRender(doc, layer, mode, op)
			if !ok {
				continue
			}
			hasImageOrNoise = true
			images = append(images, `url("`+pr.uri+`")`)
			if pr.tiled {
				ts := jsonv.FormatNumber(pr.tileSize)
				sizes = append(sizes, ts+"px "+ts+"px")
				repeats = append(repeats, "repeat")
			} else {
				sizes = append(sizes, "100% 100%")
				repeats = append(repeats, "no-repeat")
			}
			positions = append(positions, "0 0")
		default:
			continue
		}
		if bm != "normal" {
			hasBlend = true
		}
		modes = append(modes, bm)
	}
	if len(images) == 0 {
		return fillsCSSResult{}, false
	}
	res := fillsCSSResult{backgroundImage: strings.Join(images, ", ")}
	if hasBlend {
		res.backgroundBlend = strings.Join(modes, ", ")
	}
	if hasImageOrNoise {
		res.backgroundSize = strings.Join(sizes, ", ")
		res.backgroundRepeat = strings.Join(repeats, ", ")
		res.backgroundPosition = strings.Join(positions, ", ")
	}
	return res, true
}

func gradientLine(angle, w, h float64) (x1, y1, x2, y2 float64) {
	rad := angle * math.Pi / 180
	dx := math.Sin(rad)
	dy := -math.Cos(rad)
	tx, ty := math.Inf(1), math.Inf(1)
	if dx != 0 {
		tx = w / 2 / math.Abs(dx)
	}
	if dy != 0 {
		ty = h / 2 / math.Abs(dy)
	}
	t := math.Min(tx, ty)
	return (w/2 - dx*t) / w, (h/2 - dy*t) / h, (w/2 + dx*t) / w, (h/2 + dy*t) / h
}

func xmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;").Replace(s)
}

func gradientStopXML(doc *Document, g *jsonv.Object, mode string, vars bool) string {
	var b strings.Builder
	for _, s := range gradientStops(g) {
		color, _ := s.Get("color")
		b.WriteString(`<stop offset="` + jsonv.FormatNumber(round2(s.Num("offset")*100)) + `%" stop-color="` + xmlEscape(jsString(paintValue(doc, color, mode, vars))) + `"/>`)
	}
	return b.String()
}

func svgGradientDef(doc *Document, g *jsonv.Object, id string, w, h float64, mode string, vars bool) string {
	stops := gradientStopXML(doc, g, mode, vars)
	bw, bh := w, h
	if bw <= 0 {
		bw = 1
	}
	if bh <= 0 {
		bh = 1
	}
	if g.Str("type") == "linear" {
		x1, y1, x2, y2 := gradientLine(g.Num("angle"), bw, bh)
		return `<linearGradient id="` + id + `" gradientUnits="objectBoundingBox" x1="` + jsonv.FormatNumber(round2(x1)) + `" y1="` + jsonv.FormatNumber(round2(y1)) + `" x2="` + jsonv.FormatNumber(round2(x2)) + `" y2="` + jsonv.FormatNumber(round2(y2)) + `">` + stops + `</linearGradient>`
	}
	return `<radialGradient id="` + id + `" gradientUnits="objectBoundingBox" cx="` + jsonv.FormatNumber(round2(g.Num("cx"))) + `" cy="` + jsonv.FormatNumber(round2(g.Num("cy"))) + `" r="` + jsonv.FormatNumber(round2(g.Num("radius"))) + `">` + stops + `</radialGradient>`
}

func svgImagePatternDef(doc *Document, layer *jsonv.Object, id string, w, h float64, mode string) (string, bool) {
	kind := layer.Str("kind")
	if kind == "noise" {
		amount, scale, mono, seed := layerNoiseParams(layer)
		uri := NoiseDataURI(amount, mono, seed, layerOpacity(layer))
		if uri == "" {
			return "", false
		}
		tile := jsonv.FormatNumber(round2(noiseTileSize * scale))
		return `<pattern id="` + id + `" width="` + tile + `" height="` + tile + `" patternUnits="userSpaceOnUse"><image href="` + uri + `" width="` + tile + `" height="` + tile + `" preserveAspectRatio="none"/></pattern>`, true
	}
	if kind == "mesh" || kind == "halftone" || kind == "warp" {
		pr, ok := proceduralLayerRender(doc, layer, mode, layerOpacity(layer))
		if !ok {
			return "", false
		}
		if pr.tiled {
			ts := jsonv.FormatNumber(pr.tileSize)
			return `<pattern id="` + id + `" width="` + ts + `" height="` + ts + `" patternUnits="userSpaceOnUse"><image href="` + pr.uri + `" width="` + ts + `" height="` + ts + `" preserveAspectRatio="none"/></pattern>`, true
		}
		bw, bh := w, h
		if bw <= 0 {
			bw = 1
		}
		if bh <= 0 {
			bh = 1
		}
		bws := jsonv.FormatNumber(round2(bw))
		bhs := jsonv.FormatNumber(round2(bh))
		return `<pattern id="` + id + `" width="` + bws + `" height="` + bhs + `" patternUnits="userSpaceOnUse"><image href="` + pr.uri + `" width="` + bws + `" height="` + bhs + `" preserveAspectRatio="none"/></pattern>`, true
	}
	resolved := ResolveAsset(doc, layer.Str("src"))
	if resolved == "" {
		return "", false
	}
	href := xmlEscape(resolved)
	if layer.Str("fit") == "tile" {
		dw, dh, hasDims := dataURIDimensions(resolved)
		tw, th := 64.0, 64.0
		if hasDims {
			tw, th = float64(dw), float64(dh)
		}
		if v, ok := layer.Get("tileSize"); ok {
			if ts, ok := v.(float64); ok {
				tw = ts
				if hasDims {
					th = ts * float64(dh) / float64(dw)
				} else {
					th = ts
				}
			}
		}
		tws := jsonv.FormatNumber(round2(tw))
		ths := jsonv.FormatNumber(round2(th))
		return `<pattern id="` + id + `" width="` + tws + `" height="` + ths + `" patternUnits="userSpaceOnUse"><image href="` + href + `" width="` + tws + `" height="` + ths + `" preserveAspectRatio="none"/></pattern>`, true
	}
	bw, bh := w, h
	if bw <= 0 {
		bw = 1
	}
	if bh <= 0 {
		bh = 1
	}
	bws := jsonv.FormatNumber(round2(bw))
	bhs := jsonv.FormatNumber(round2(bh))
	par := "xMidYMid slice"
	if layer.Str("fit") == "contain" {
		par = "xMidYMid meet"
	}
	return `<pattern id="` + id + `" width="` + bws + `" height="` + bhs + `" patternUnits="userSpaceOnUse"><image href="` + href + `" width="` + bws + `" height="` + bhs + `" preserveAspectRatio="` + par + `"/></pattern>`, true
}

func svgFillsInner(doc *Document, node *Node, w, h float64, pathD, fillRule string, vars bool, prefix string) (fill, inner string, ok bool) {
	if !hasExplicitFills(node) {
		return "", "", false
	}
	vis := visibleFillLayers(node)
	if len(vis) == 0 {
		return "none", "", true
	}
	mode := ModeOf(doc, node)
	if prefix == "" {
		prefix = "paprika-f-" + node.Str("id")
	}
	baseID := xmlEscape(prefix)
	dEsc := xmlEscape(pathD)
	frAttr := ""
	if fillRule != "" {
		frAttr = ` fill-rule="` + fillRule + `"`
	}
	var defs, body strings.Builder
	hasBlend := false
	for idx, layer := range vis {
		op := layerOpacity(layer)
		bm := layerBlendMode(layer)
		if bm != "normal" {
			hasBlend = true
		}
		opAttr := ""
		if op < 1 {
			opAttr = ` fill-opacity="` + jsonv.FormatNumber(round2(op)) + `"`
		}
		bmAttr := ""
		if bm != "normal" {
			bmAttr = ` style="mix-blend-mode:` + bm + `"`
		}
		kind := layer.Str("kind")
		if kind == "solid" {
			color, _ := layer.Get("color")
			c := xmlEscape(jsString(paintValue(doc, color, mode, vars)))
			body.WriteString(`<path d="` + dEsc + `" fill="` + c + `"` + frAttr + opAttr + bmAttr + `/>`)
			continue
		}
		if kind == "image" || kind == "noise" || kind == "mesh" || kind == "halftone" || kind == "warp" {
			pid := baseID + "-p-" + jsonv.FormatNumber(float64(idx))
			def, ok := svgImagePatternDef(doc, layer, pid, w, h, mode)
			if !ok {
				continue
			}
			defs.WriteString(def)
			layerOp := ""
			if kind == "image" {
				layerOp = opAttr
			}
			body.WriteString(`<path d="` + dEsc + `" fill="url(#` + pid + `)"` + frAttr + layerOp + bmAttr + `/>`)
			continue
		}
		g := layer.Obj("gradient")
		if g == nil {
			continue
		}
		if g.Str("type") == "linear" || g.Str("type") == "radial" {
			gid := baseID + "-" + jsonv.FormatNumber(float64(idx))
			defs.WriteString(svgGradientDef(doc, g, gid, w, h, mode, vars))
			body.WriteString(`<path d="` + dEsc + `" fill="url(#` + gid + `)"` + frAttr + opAttr + bmAttr + `/>`)
			continue
		}
		maskID := baseID + "-m-" + jsonv.FormatNumber(float64(idx))
		defs.WriteString(`<mask id="` + maskID + `"><path d="` + dEsc + `" fill="white"` + frAttr + `/></mask>`)
		css := xmlEscape(gradientCSSOpacity(doc, g, mode, vars, op))
		body.WriteString(`<foreignObject x="0" y="0" width="100%" height="100%" mask="url(#` + maskID + `)"` + bmAttr + `><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:` + css + `"></div></foreignObject>`)
	}
	layers := body.String()
	if hasBlend {
		layers = `<g style="isolation:isolate">` + layers + `</g>`
	}
	if defs.Len() > 0 {
		return "none", "<defs>" + defs.String() + "</defs>" + layers, true
	}
	return "none", layers, true
}

func svgGradientInner(doc *Document, node *Node, w, h float64, vars bool) (fill, inner string, ok bool) {
	g := nodeGradient(node)
	if g == nil {
		return "", "", false
	}
	mode := ModeOf(doc, node)
	id := xmlEscape("paprika-g-" + node.Str("id"))
	switch g.Str("type") {
	case "linear", "radial":
		el := svgGradientDef(doc, g, id, w, h, mode, vars)
		return "url(#" + id + ")", "<defs>" + el + "</defs>", true
	default:
		css := xmlEscape(gradientCSS(doc, g, mode, vars))
		maskID := xmlEscape("paprika-gm-" + node.Str("id"))
		mask, maskAttr := "", ""
		kind := node.Str("type")
		if IsOval(node) {
			kind = "ellipse"
		}
		switch kind {
		case "path":
			pd := node.Str("d")
			if node.Bool("handDrawn") {
				r, hasR := nodeRoughness(node)
				pd = SketchPath(pd, SketchSeed(node.Str("id")), r, hasR)
			}
			mask = `<mask id="` + maskID + `"><path d="` + xmlEscape(pd) + `" fill="white" fill-rule="` + node.Str("fillRule") + `"/></mask>`
			maskAttr = ` mask="url(#` + maskID + `)"`
		case "shape":
			o := lengthsResolved(doc, node)
			d, _ := ShapeOutline(o)
			if node.Bool("handDrawn") {
				r, hasR := nodeRoughness(node)
				d = SketchPath(d, SketchSeed(node.Str("id")), r, hasR)
			}
			mask = `<mask id="` + maskID + `"><path d="` + xmlEscape(d) + `" fill="white"/></mask>`
			maskAttr = ` mask="url(#` + maskID + `)"`
		case "ellipse":
			mask = `<mask id="` + maskID + `"><ellipse cx="50%" cy="50%" rx="50%" ry="50%" fill="white"/></mask>`
			maskAttr = ` mask="url(#` + maskID + `)"`
		}
		under := `<foreignObject x="0" y="0" width="100%" height="100%"` + maskAttr + `><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:` + css + `"></div></foreignObject>`
		defs := ""
		if mask != "" {
			defs = "<defs>" + mask + "</defs>"
		}
		return "none", defs + under, true
	}
}
