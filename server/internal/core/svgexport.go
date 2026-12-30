package core

import (
	"fmt"
	"math"
	"regexp"
	"strings"
	"unicode/utf16"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var svgIDAttrs = regexp.MustCompile(` data-paprika-id="[^"]*"| data-name="[^"]*"`)

func svgShadow(doc *Document, n *Node, id string, warn func(string)) (defs, attr string) {
	shadows := nodeShadows(doc, n)
	if len(shadows) == 0 {
		return "", ""
	}
	mode := ModeOf(doc, n)
	prims := []string{}
	for _, s := range shadows {
		if s.Bool("inner") {
			warn("inner shadow: SVG uses only offset, blur and color")
		}
		sp, _ := s.Get("spread")
		if svgLen(doc, n, sp) != 0 {
			warn("shadow with spread: SVG uses only offset, blur and color")
		}
		if s.Bool("inner") {
			continue
		}
		sc, _ := s.Get("color")
		sx, _ := s.Get("x")
		sy, _ := s.Get("y")
		sb, _ := s.Get("blur")
		prims = append(prims, fmt.Sprintf(`<feDropShadow dx="%s" dy="%s" stdDeviation="%s" flood-color="%s"/>`,
			r2(svgLen(doc, n, sx)), r2(svgLen(doc, n, sy)), r2(svgLen(doc, n, sb)/2), EscapeHTML(jsString(ResolveValue(doc, sc, mode)))))
	}
	if len(prims) == 0 {
		return "", ""
	}
	defs = fmt.Sprintf(`<filter id="shadow-%s" x="-50%%" y="-50%%" width="200%%" height="200%%">%s</filter>`, id, strings.Join(prims, ""))
	attr = fmt.Sprintf(` filter="url(#shadow-%s)"`, id)
	return defs, attr
}

func svgLen(doc *Document, n *Node, v any) float64 {
	if f, ok := ResolveLength(doc, v, ModeOf(doc, n)); ok {
		return f
	}
	return 0
}

func svgLineHeight(doc *Document, n *Node, v any) float64 {
	if v == "auto" {
		return AutoLineHeight
	}
	return svgLen(doc, n, v)
}

func svgTextStyleAttrs(n *Node) (fsAttr, stAttr string) {
	if n.Str("fontStyle") == "italic" {
		fsAttr = ` font-style="italic"`
	}
	var parts []string
	if axes := FontAxesCSS(n.Obj("fontAxes")); axes != "" {
		parts = append(parts, "font-variation-settings:"+axes)
	}
	if feats := FontFeaturesCSS(n.Obj("fontFeatures")); feats != "" {
		parts = append(parts, "font-feature-settings:"+feats)
	}
	if len(parts) > 0 {
		stAttr = ` style="` + EscapeHTML(strings.Join(parts, ";")) + `"`
	}
	return fsAttr, stAttr
}

func roundedRectD(x, y, w, h float64, radii [4]float64, f func(float64) string) string {
	tl, tr, br, bl := radii[0], radii[1], radii[2], radii[3]
	parts := []string{
		fmt.Sprintf("M%s %s", f(x+tl), f(y)),
		fmt.Sprintf("L%s %s", f(x+w-tr), f(y)),
	}
	if tr != 0 {
		parts = append(parts, fmt.Sprintf("A%s %s 0 0 1 %s %s", f(tr), f(tr), f(x+w), f(y+tr)))
	}
	parts = append(parts, fmt.Sprintf("L%s %s", f(x+w), f(y+h-br)))
	if br != 0 {
		parts = append(parts, fmt.Sprintf("A%s %s 0 0 1 %s %s", f(br), f(br), f(x+w-br), f(y+h)))
	}
	parts = append(parts, fmt.Sprintf("L%s %s", f(x+bl), f(y+h)))
	if bl != 0 {
		parts = append(parts, fmt.Sprintf("A%s %s 0 0 1 %s %s", f(bl), f(bl), f(x), f(y+h-bl)))
	}
	parts = append(parts, fmt.Sprintf("L%s %s", f(x), f(y+tl)))
	if tl != 0 {
		parts = append(parts, fmt.Sprintf("A%s %s 0 0 1 %s %s", f(tl), f(tl), f(x+tl), f(y)))
	}
	parts = append(parts, "Z")
	return strings.Join(parts, " ")
}

type MeasureLine struct {
	T string  `json:"t"`
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type Measure struct {
	Boxes map[string][4]float64    `json:"boxes"`
	Lines map[string][]MeasureLine `json:"lines,omitempty"`
}

func MeasureFromLayout(doc *Document, rootID string) (Measure, error) {
	return MeasureFromLayoutWith(doc, rootID, nil)
}

func MeasureFromLayoutWith(doc *Document, rootID string, fonts FontSet) (Measure, error) {
	opts := LayoutOptions{Fonts: fonts}
	if rootID != "" {
		rootID = PaintRootID(doc, rootID)
		opts.RootID = rootID
	}
	laid, err := Layout(doc, opts)
	if err != nil {
		return Measure{}, err
	}
	var node *Node
	if rootID != "" {
		node = GetNode(doc, rootID)
		if node == nil {
			return Measure{}, fmt.Errorf(`node "%s" does not exist`, rootID)
		}
	}
	var page, single *Node
	if node != nil {
		if node.Str("type") == "page" {
			page = node
		} else {
			single = node
		}
	} else {
		page = FirstPage(doc)
	}
	ox, oy := 0.0, 0.0
	if single != nil {
		if b, ok := laid[single.Str("id")]; ok {
			ox, oy = b.X, b.Y
		}
	} else {
		pageID := ""
		if page != nil {
			pageID = page.Str("id")
		}
		cb := CanvasBounds(doc, pageID)
		ox, oy = cb.X, cb.Y
	}
	boxes := map[string][4]float64{}
	for id, b := range laid {
		boxes[id] = [4]float64{b.X - ox, b.Y - oy, b.Width, b.Height}
	}
	return Measure{Boxes: boxes}, nil
}

type SVGResult struct {
	SVG      string
	Width    float64
	Height   float64
	Warnings []string
}

type box = [4]float64

var gradientRe = regexp.MustCompile(`(?i)gradient\(|url\(`)

func svgPaint(doc *Document, n *Node, k string, warn func(string)) (string, bool) {
	return svgColorVal(doc, n, k, ModeOf(doc, n), warn)
}

func svgColorVal(doc *Document, obj *jsonv.Object, k, mode string, warn func(string)) (string, bool) {
	v, ok := obj.Get(k)
	if !ok {
		return "", false
	}
	s := jsonv.Trim(jsString(ResolveValue(doc, v, mode)))
	if gradientRe.MatchString(s) {
		warn("gradients and background images do not go into SVG; the fill was left out")
		return "", false
	}
	return s, true
}

type SVGLayer struct {
	SVG    string
	Region [4]float64
}

// SVGOptions customizes SVG export (embedded @font-face rules and restricted-font text outlining).
type SVGOptions struct {
	// StyleDefs, when non-empty, is emitted inside a root <defs><style>...</style></defs> block.
	StyleDefs string
	// OutlineLine shapes a single-style text span and returns its advance width plus a builder
	// for the SVG path "d" placed at (x, baselineY). Returning ok=false leaves the text as <text>.
	OutlineLine func(text, family string, weight int, italic bool, fontSize, letterSpacing float64) (advance float64, pathAt func(x, baselineY float64) string, ok bool)
	// ExtraWarnings are appended to SVGResult.Warnings (deduplicated).
	ExtraWarnings []string
}

func ExportSVG(rawDoc *Document, rootID string, measure *Measure) (SVGResult, error) {
	doc := ResolveResponsiveDoc(rawDoc)
	r, _, err := exportSVG(doc, rootID, measure, nil, SVGOptions{})
	return r, err
}

func ExportSVGWithOpts(doc *Document, rootID string, measure *Measure, opts SVGOptions) (SVGResult, error) {
	r, _, err := exportSVG(doc, rootID, measure, nil, opts)
	return r, err
}

func ExportSVGLayers(doc *Document, rootID string, measure *Measure, ids []string) (map[string]SVGLayer, error) {
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	_, layers, err := exportSVG(doc, rootID, measure, want, SVGOptions{})
	return layers, err
}

const (
	emitFull = iota
	emitBody
	emitLayer
)

func effectReach(doc *Document, n *Node) float64 {
	reach := 0.0
	for _, s := range nodeShadows(doc, n) {
		x, y, blur, sp := shadowLengths(doc, n, s)
		reach = math.Max(reach, math.Abs(x)+math.Abs(y)+math.Max(0, blur)*2+math.Abs(sp))
	}
	if fx := n.Obj("filter"); fx != nil {
		reach = math.Max(reach, filterBlurMargin(doc, n, fx))
	}
	if o := n.Obj("outline"); o != nil {
		ow, _ := o.Get("width")
		off, _ := o.Get("offset")
		reach = math.Max(reach, svgLen(doc, n, ow)+math.Abs(svgLen(doc, n, off)))
	}
	if st := n.Obj("stroke"); st != nil && StrokePositionOf(n) != "inside" {
		sw, _ := st.Get("width")
		reach = math.Max(reach, svgLen(doc, n, sw))
	}
	return reach + 2
}

func exportSVG(doc *Document, rootID string, measure *Measure, layerIDs map[string]bool, opts SVGOptions) (SVGResult, map[string]SVGLayer, error) {
	warnings, warn := newWarner()
	for _, w := range opts.ExtraWarnings {
		warn(w)
	}
	layers := map[string]SVGLayer{}
	f := r2
	var node *Node
	if rootID != "" {
		rootID = PaintRootID(doc, rootID)
		node = GetNode(doc, rootID)
		if node == nil {
			return SVGResult{}, nil, fmt.Errorf(`node "%s" does not exist`, rootID)
		}
	}
	var page, single *Node
	if node != nil {
		if node.Str("type") == "page" {
			page = node
		} else {
			single = node
		}
	} else {
		page = FirstPage(doc)
	}
	pageID := ""
	if page != nil {
		pageID = page.Str("id")
	}
	var roots []string
	var cb *Bounds
	if single != nil {
		roots = []string{single.Str("id")}
	} else {
		roots, _ = PageRoots(doc, pageID)
		b := CanvasBounds(doc, pageID)
		cb = &b
	}
	if measure == nil {
		m, err := MeasureFromLayout(doc, rootID)
		if err != nil {
			return SVGResult{}, nil, err
		}
		measure = &m
	}
	measured := map[string][4]float64{}
	if measure.Boxes != nil {
		measured = measure.Boxes
	}
	boxes := map[string]box{}

	boxOf := func(n *Node, _parent box, _, _root bool) (*box, error) {
		if n.Str("type") == "page" {
			return nil, nil
		}
		if m, ok := measured[n.Str("id")]; ok {
			return &m, nil
		}
		return nil, nil
	}

	var emit func(n *Node, parent box, root bool) (string, error)
	var emitNode func(n *Node, parent box, root bool, mode int) (string, error)
	emitted := map[string]string{}
	rootSet := map[string]bool{}
	for _, r := range roots {
		rootSet[r] = true
	}
	pageBackdrop := ""
	if single == nil {
		if page != nil && hasExplicitFills(page) {
			vis := visibleFillLayers(page)
			var pDefs, pLayers strings.Builder
			pHasBlend := false
			for idx, layer := range vis {
				op := layerOpacity(layer)
				lbm := layerBlendMode(layer)
				if lbm != "normal" {
					pHasBlend = true
				}
				opAttr := ""
				if op < 1 {
					opAttr = fmt.Sprintf(` fill-opacity="%s"`, f(op))
				}
				bmAttr := ""
				if lbm != "normal" {
					bmAttr = ` style="mix-blend-mode:` + lbm + `"`
				}
				kind := layer.Str("kind")
				if kind == "solid" {
					cv, _ := layer.Get("color")
					c := jsString(ResolveValue(doc, cv, page.Str("mode")))
					fmt.Fprintf(&pLayers, `<rect width="%s" height="%s" fill="%s"%s%s/>`, f(cb.Width), f(cb.Height), EscapeHTML(c), opAttr, bmAttr)
				} else if kind == "image" || kind == "noise" || kind == "mesh" || kind == "halftone" || kind == "warp" {
					pid := EscapeHTML(fmt.Sprintf("paprika-pgp-%s-%d", page.Str("id"), idx))
					if def, ok := svgImagePatternDef(doc, layer, pid, cb.Width, cb.Height, page.Str("mode")); ok {
						pDefs.WriteString(def)
						oa := ""
						if kind == "image" {
							oa = opAttr
						}
						fmt.Fprintf(&pLayers, `<rect width="%s" height="%s" fill="url(#%s)"%s%s/>`, f(cb.Width), f(cb.Height), pid, oa, bmAttr)
					}
				} else if g := layer.Obj("gradient"); g != nil {
					if g.Str("type") == "linear" || g.Str("type") == "radial" {
						gid := EscapeHTML(fmt.Sprintf("paprika-pg-%s-%d", page.Str("id"), idx))
						pDefs.WriteString(svgGradientDef(doc, g, gid, cb.Width, cb.Height, page.Str("mode"), false))
						fmt.Fprintf(&pLayers, `<rect width="%s" height="%s" fill="url(#%s)"%s%s/>`, f(cb.Width), f(cb.Height), gid, opAttr, bmAttr)
					} else {
						css := EscapeHTML(gradientCSSOpacity(doc, g, page.Str("mode"), false, op))
						fmt.Fprintf(&pLayers, `<foreignObject x="0" y="0" width="%s" height="%s"%s><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%%;height:100%%;background:%s"></div></foreignObject>`, f(cb.Width), f(cb.Height), bmAttr, css)
					}
				}
			}
			layersStr := pLayers.String()
			if pHasBlend {
				layersStr = `<g style="isolation:isolate">` + layersStr + `</g>`
			}
			if pDefs.Len() > 0 {
				pageBackdrop = "<defs>" + pDefs.String() + "</defs>" + layersStr
			} else {
				pageBackdrop = layersStr
			}
		} else {
			fill := "#ffffff"
			pageInner := ""
			if page != nil {
				if pf, extra, ok := svgGradientInner(doc, page, cb.Width, cb.Height, false); ok {
					pageInner = extra
					fill = pf
				} else if v, ok := page.Get("fill"); ok && v != "" && v != nil {
					fill = jsString(ResolveValue(doc, v, page.Str("mode")))
				}
			}
			pageBackdrop = pageInner + fmt.Sprintf(`<rect width="%s" height="%s" fill="%s"/>`, f(cb.Width), f(cb.Height), EscapeHTML(fill))
		}
	}
	behindOf := func(n *Node, b box) (string, error) {
		var chain []*Node
		top := n
		var cur *Node
		if pid := n.Str("parentId"); pid != "" {
			cur = GetNode(doc, pid)
		}
		for cur != nil && cur.Str("type") != "page" && !rootSet[top.Str("id")] {
			chain = append([]*Node{cur}, chain...)
			top = cur
			cur = nil
			if pid := top.Str("parentId"); pid != "" {
				cur = GetNode(doc, pid)
			}
		}
		at := func(p box, m string) string {
			if m == "" {
				return ""
			}
			return fmt.Sprintf(`<g transform="translate(%s %s)">%s</g>`, f(p[0]-b[0]), f(p[1]-b[1]), svgIDAttrs.ReplaceAllString(m, ""))
		}
		var parts strings.Builder
		parts.WriteString(at(box{}, pageBackdrop))
		for _, r := range roots {
			if r == top.Str("id") {
				break
			}
			parts.WriteString(at(box{}, emitted[r]))
		}
		for i, a := range chain {
			pa := box{}
			if i > 0 {
				got, ok := boxes[chain[i-1].Str("id")]
				if !ok {
					continue
				}
				pa = got
			}
			s, err := emitNode(a, pa, i == 0, emitBody)
			if err != nil {
				return "", err
			}
			parts.WriteString(at(pa, s))
			next := n
			if i+1 < len(chain) {
				next = chain[i+1]
			}
			ab, ok := boxes[a.Str("id")]
			if !ok || !IsContainer(a.Str("type")) {
				continue
			}
			for _, c := range childNodes(doc, a) {
				if c.Str("id") == next.Str("id") {
					break
				}
				parts.WriteString(at(ab, emitted[c.Str("id")]))
			}
		}
		return parts.String(), nil
	}
	emit = func(n *Node, parent box, root bool) (string, error) {
		out, err := emitNode(n, parent, root, emitFull)
		if err == nil {
			emitted[n.Str("id")] = out
		}
		if err == nil && layerIDs[n.Str("id")] {
			if b, ok := boxes[n.Str("id")]; ok {
				markup, lerr := emitNode(n, parent, root, emitLayer)
				if lerr != nil {
					return "", lerr
				}
				reach := effectReach(doc, n)
				region := [4]float64{b[0] - reach, b[1] - reach, b[2] + reach*2, b[3] + reach*2}
				layers[n.Str("id")] = SVGLayer{
					SVG: fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="%s %s %s %s"><g transform="translate(%s %s)">%s</g></svg>`,
						f(region[2]), f(region[3]), f(region[0]), f(region[1]), f(region[2]), f(region[3]), f(parent[0]), f(parent[1]), markup),
					Region: region,
				}
			}
		}
		return out, err
	}
	shapeSVG := func(n *Node, w, h float64) string {
		mode := ModeOf(doc, n)
		id := EscapeHTML(n.Str("id"))
		_, pathA, fold, inner := ShapeAttrs(doc, n, false)
		defs, shadowAttr := svgShadow(doc, n, id, warn)
		attrs := make([]Attr, len(pathA))
		copy(attrs, pathA)
		for i, a := range attrs {
			if a.Key != "fill" || a.Value == "none" {
				continue
			}
			if s, ok := a.Value.(string); ok && strings.HasPrefix(s, "url(") {
				continue
			}
			pfill := "none"
			if pf, ok := svgPaint(doc, n, "fill", warn); ok {
				pfill = pf
			}
			attrs[i] = Attr{"fill", pfill}
		}
		var body strings.Builder
		body.WriteString("<g" + shadowAttr + ">" + inner + "<path" + svgAttrs(attrs) + "/>")
		if fold != nil {
			body.WriteString("<path" + svgAttrs(fold) + "/>")
		}
		body.WriteString("</g>")
		fsv, _ := n.Get("fontSize")
		fs := ResolveValue(doc, fsv, mode)
		size, isNum := fs.(float64)
		if !isNum {
			size = jsonv.ParseFloat(jsString(fs))
			if math.IsNaN(size) || size == 0 {
				size = 16
			}
		}
		type plainLine struct {
			t     string
			x, y  float64
			align string
		}
		var plainLines []plainLine
		var tspans strings.Builder
		anchor := ""
		lines, hasLines := []MeasureLine(nil), false
		if measure != nil && measure.Lines != nil {
			lines, hasLines = measure.Lines[n.Str("id")]
		}
		if hasLines {
			for _, l := range lines {
				plainLines = append(plainLines, plainLine{t: l.T, x: l.X, y: l.Y, align: "left"})
				fmt.Fprintf(&tspans, `<tspan x="%s" y="%s">%s</tspan>`, f(l.X), f(l.Y), EscapeHTML(l.T))
			}
		} else if n.Str("text") != "" {
			pv, ph := ShapePadding(n)
			lhv, _ := n.Get("lineHeight")
			lh := svgLineHeight(doc, n, lhv) * size
			split := strings.Split(n.Str("text"), "\n")
			top := (h - float64(len(split))*lh) / 2
			if n.Str("shape") == "note" {
				top = pv
			}
			align := n.Str("textAlign")
			ax := ph
			if align == "center" {
				ax = w / 2
			} else if align == "right" {
				ax = w - ph
			}
			if align != "left" {
				a := "end"
				if align == "center" {
					a = "middle"
				}
				anchor = fmt.Sprintf(` text-anchor="%s"`, a)
			}
			for k, t := range split {
				if t != "" {
					ly := top + float64(k)*lh + (lh-size)/2 + size*0.8
					plainLines = append(plainLines, plainLine{t: t, x: ax, y: ly, align: align})
					fmt.Fprintf(&tspans, `<tspan x="%s" y="%s">%s</tspan>`, f(ax), f(ly), EscapeHTML(t))
				}
			}
		}
		if tspans.Len() > 0 {
			colorV, _ := n.Get("color")
			fw, _ := n.Get("fontWeight")
			fam, _ := n.Get("fontFamily")
			resolvedFam := ResolvedFontFamily(doc, fam, mode)
			resolvedW := ResolvedFontWeight(doc, fw, mode)
			fillCol := EscapeHTML(jsString(ResolveValue(doc, colorV, mode)))
			outlined := false
			if opts.OutlineLine != nil && len(plainLines) > 0 {
				isItalic := n.Str("fontStyle") == "italic"
				var paths strings.Builder
				for _, pl := range plainLines {
					adv, pathAt, ok := opts.OutlineLine(pl.t, resolvedFam, int(resolvedW), isItalic, size, 0)
					if !ok {
						outlined = false
						break
					}
					outlined = true
					lx := pl.x
					if pl.align == "center" {
						lx -= adv / 2
					} else if pl.align == "right" {
						lx -= adv
					}
					if d := pathAt(lx, pl.y); d != "" {
						if paths.Len() > 0 {
							paths.WriteByte(' ')
						}
						paths.WriteString(d)
					}
				}
				if outlined && paths.Len() > 0 {
					fmt.Fprintf(&body, `<path d="%s" fill="%s"/>`, paths.String(), fillCol)
				}
			}
			if !outlined {
				fsAttr, stAttr := svgTextStyleAttrs(n)
				fmt.Fprintf(&body, `<text xml:space="preserve" font-family="%s" font-size="%s" font-weight="%s"%s fill="%s"%s%s>%s</text>`,
					EscapeHTML(resolvedFam), f(size), jsString(resolvedW), fsAttr, fillCol, anchor, stAttr, tspans.String())
			}
		}
		if defs != "" {
			return "<defs>" + defs + "</defs>" + body.String()
		}
		return body.String()
	}

	emitNode = func(n *Node, parent box, root bool, mode int) (string, error) {
		typ := n.Str("type")
		if typ == "page" || typ == "sprite_layer" {
			return "", nil
		}
		var pn *Node
		if pid := n.Str("parentId"); pid != "" {
			pn = GetNode(doc, pid)
		}
		inFlow := false
		if !root && pn != nil && pn.Str("type") == "frame" {
			if l := pn.Obj("layout"); l != nil && l.Str("mode") != "none" {
				inFlow = true
			}
		}
		bp, err := boxOf(n, parent, inFlow, root)
		if err != nil {
			return "", err
		}
		if bp == nil || !n.Bool("visible") || variantHidden(doc, n) {
			return "", nil
		}
		b := *bp
		boxes[n.Str("id")] = b
		x, y, w, h := b[0], b[1], b[2], b[3]
		tr := fmt.Sprintf("translate(%s %s)", f(x-parent[0]), f(y-parent[1]))
		rotation := 0.0
		var rx, ry, tz float64
		if typ != "group" && typ != "connector" {
			rotation = n.Num("rotation")
			rx = n.Num("rotateX")
			ry = n.Num("rotateY")
			tz = n.Num("translateZ")
		}
		if rx != 0 || ry != 0 || tz != 0 {
			perspD := 0.0
			for pid := n.Str("parentId"); pid != ""; {
				anc := GetNode(doc, pid)
				if anc == nil {
					break
				}
				if anc.Str("type") == "frame" && anc.Num("perspective") > 0 {
					perspD = anc.Num("perspective")
					break
				}
				pid = anc.Str("parentId")
			}
			radX := rx * math.Pi / 180
			radY := ry * math.Pi / 180
			radZ := rotation * math.Pi / 180
			cosX, sinX := math.Cos(radX), math.Sin(radX)
			cosY, sinY := math.Cos(radY), math.Sin(radY)
			cosZ, sinZ := math.Cos(radZ), math.Sin(radZ)
			s := 1.0
			if perspD > 0 {
				s = perspD / math.Max(1e-3, perspD-tz)
			}
			a := cosY * cosZ * s
			bm := (sinZ*cosX + cosZ*sinY*sinX) * s
			cm := -cosY * sinZ * s
			dm := (cosZ*cosX - sinZ*sinY*sinX) * s
			ox, oy := w/2, h/2
			em := ox - a*ox - cm*oy
			fm := oy - bm*ox - dm*oy
			tr += fmt.Sprintf(" matrix(%s %s %s %s %s %s)", f(a), f(bm), f(cm), f(dm), f(em), f(fm))
			warn("3D transform (rotateX/rotateY/translateZ) on node is approximated as 2D affine in SVG")
		} else if rotation != 0 && !math.IsNaN(rotation) {
			tr += fmt.Sprintf(" rotate(%s %s %s)", f(rotation), f(w/2), f(h/2))
		}
		id := EscapeHTML(n.Str("id"))
		var open strings.Builder
		fmt.Fprintf(&open, `<g data-paprika-id="%s"`, id)
		if name := n.Str("name"); name != "" {
			fmt.Fprintf(&open, ` data-name="%s"`, EscapeHTML(name))
		}
		fmt.Fprintf(&open, ` transform="%s"`, tr)
		if op, _ := n.Get("opacity"); op != 1.0 {
			fmt.Fprintf(&open, ` opacity="%s"`, f(n.Num("opacity")))
		}
		if bm := nodeBlendMode(n); bm != "" {
			fmt.Fprintf(&open, ` style="mix-blend-mode:%s"`, bm)
		}
		open.WriteString(">")
		kids := func() (string, error) {
			if mode == emitBody || (mode == emitLayer && n.Obj("filter") == nil) || !IsContainer(typ) {
				return "", nil
			}
			var sb strings.Builder
			for _, c := range childNodes(doc, n) {
				s, err := emit(c, b, false)
				if err != nil {
					return "", err
				}
				sb.WriteString(s)
			}
			return sb.String(), nil
		}
		if typ == "group" {
			inner, err := kids()
			if err != nil {
				return "", err
			}
			return open.String() + inner + "</g>", nil
		}
		if typ == "connector" {
			text := ""
			if label := ConnectorLabelAttrs(doc, n, false); label != nil {
				text = "<text" + svgAttrs(label) + ">" + EscapeHTML(n.Str("label")) + "</text>"
			}
			return open.String() + "<path" + svgAttrs(ConnectorAttrs(doc, n, false)) + "/>" + text + "</g>", nil
		}
		if typ == "shape" {
			lfDefs, lfOpen, lfClose := svgLayerFilter(doc, n, id, w, h)
			if n.Obj("backdropFilter") != nil {
				warn("backdropFilter on diagram shapes does not go into SVG")
			}
			if lfDefs != "" {
				lfDefs = "<defs>" + lfDefs + "</defs>"
			}
			return open.String() + lfDefs + lfOpen + shapeSVG(n, w, h) + lfClose + "</g>", nil
		}

		cssBox := typ != "text" && typ != "path" && (typ != "frame" || ContourPathOf(n) == nil)
		defs, shadowAttr := "", ""
		if typ != "text" && !cssBox {
			defs, shadowAttr = svgShadow(doc, n, id, warn)
		}
		explicitFills := hasExplicitFills(n)
		fill, hasFill := "", false
		paintedInner, hasPainted := "", false
		if typ != "path" && !explicitFills {
			if pf, extra, ok := svgGradientInner(doc, n, w, h, false); ok {
				paintedInner, hasPainted = extra, true
				if pf != "none" {
					fill, hasFill = pf, true
				}
			} else {
				fill, hasFill = svgPaint(doc, n, "fill", warn)
			}
		}
		sw := 0.0
		st := n.Obj("stroke")
		if typ != "path" && st != nil {
			w, _ := st.Get("width")
			if got := svgLen(doc, n, w); got > 0 {
				sw = got
			}
		}
		pos, style := "inside", "solid"
		if sw != 0 {
			pos = StrokePositionOf(n)
			style = StrokeStyleOf(st)
		}
		dashAttr := ""
		if dash := StrokeDasharray(sw, style); dash != "" {
			dashAttr = fmt.Sprintf(` stroke-dasharray="%s"`, EscapeHTML(dash))
		}
		strokeAttr := ""
		if sw != 0 {
			sc, _ := st.Get("color")
			strokeAttr = fmt.Sprintf(` stroke="%s" stroke-width="%s"%s`, EscapeHTML(jsString(ResolveValue(doc, sc, ModeOf(doc, n)))), f(sw), dashAttr)
		}
		fillVal := "none"
		if hasFill {
			fillVal = fill
		}
		fillAttr := fmt.Sprintf(` fill="%s"`, EscapeHTML(fillVal))
		insetBy := 0.0
		switch pos {
		case "inside":
			insetBy = sw / 2
		case "outside":
			insetBy = -sw / 2
		}
		inset := fmt.Sprintf(`x="%s" y="%s" width="%s" height="%s"`, f(insetBy), f(insetBy), f(math.Max(0, w-insetBy*2)), f(math.Max(0, h-insetBy*2)))
		var boxRadius [4]float64
		oval := IsOval(n)
		cp := ContourPathOf(n)
		hasBox := !oval && cp == nil && typ != "path"
		if hasBox {
			rv, _ := n.Get("radius")
			boxRadius = UsedCornerRadii(w, h, ResolveCorners(doc, rv, ModeOf(doc, n)))
		}
		even := !hasBox || (boxRadius[0] == boxRadius[1] && boxRadius[1] == boxRadius[2] && boxRadius[2] == boxRadius[3])
		r := 0.0
		if even {
			r = boxRadius[0]
		}
		radius, clipRadius := "", ""
		if r != 0 && !math.IsNaN(r) {
			radius = fmt.Sprintf(` rx="%s"`, f(math.Max(0, r-insetBy)))
			clipRadius = fmt.Sprintf(` rx="%s"`, f(r))
		}
		bleed := 0.0
		if typ == "frame" && n.Bool("clip") {
			bleed = outlineBleed(doc, n, ModeOf(doc, n))
		}
		cpTransform := ""
		if cp != nil {
			vb := cp.Arr("viewBox")
			vx, _ := vb[0].(float64)
			vy, _ := vb[1].(float64)
			vw, _ := vb[2].(float64)
			vh, _ := vb[3].(float64)
			cpTransform = fmt.Sprintf(` transform="matrix(%s 0 0 %s %s %s)"`, f(w/vw), f(h/vh), f(-vx*w/vw), f(-vy*h/vh))
		}
		clipDef := func(clipID string) string {
			if cp != nil {
				rule := cp.Str("fillRule")
				if rule == "" {
					rule = "nonzero"
				}
				return fmt.Sprintf(`<clipPath id="%s"><path d="%s" clip-rule="%s"%s/></clipPath>`, clipID, EscapeHTML(cp.Str("d")), rule, cpTransform)
			}
			if oval {
				return fmt.Sprintf(`<clipPath id="%s"><ellipse cx="%s" cy="%s" rx="%s" ry="%s"/></clipPath>`, clipID, f(w/2), f(h/2), f(w/2+bleed), f(h/2+bleed))
			}
			if bleed > 0 {
				grown := boxRadius
				for i := range grown {
					if grown[i] > 0 {
						grown[i] += bleed
					}
				}
				return fmt.Sprintf(`<clipPath id="%s"><path d="%s"/></clipPath>`, clipID, roundedRectD(-bleed, -bleed, w+bleed*2, h+bleed*2, grown, f))
			}
			if even {
				return fmt.Sprintf(`<clipPath id="%s"><rect width="%s" height="%s"%s/></clipPath>`, clipID, f(w), f(h), clipRadius)
			}
			return fmt.Sprintf(`<clipPath id="%s"><path d="%s"/></clipPath>`, clipID, roundedRectD(0, 0, w, h, boxRadius, f))
		}
		var body strings.Builder
		cornerPathD := func() string {
			insetR := boxRadius
			for i := range insetR {
				insetR[i] = math.Max(0, boxRadius[i]-insetBy)
			}
			return roundedRectD(insetBy, insetBy, math.Max(0, w-insetBy*2), math.Max(0, h-insetBy*2), insetR, f)
		}
		layeredFills := func(shapeKind string) string {
			vis := visibleFillLayers(n)
			if len(vis) == 0 {
				return ""
			}
			nodeMode := ModeOf(doc, n)
			var layers strings.Builder
			hasBlend := false
			for idx, layer := range vis {
				op := layerOpacity(layer)
				lbm := layerBlendMode(layer)
				if lbm != "normal" {
					hasBlend = true
				}
				opAttr := ""
				if op < 1 {
					opAttr = fmt.Sprintf(` fill-opacity="%s"`, f(op))
				}
				bmAttr := ""
				if lbm != "normal" {
					bmAttr = ` style="mix-blend-mode:` + lbm + `"`
				}
				geom := func(fillSpec string, useOp bool) string {
					oa := ""
					if useOp {
						oa = opAttr
					}
					switch shapeKind {
					case "ellipse":
						return fmt.Sprintf(`<ellipse cx="%s" cy="%s" rx="%s" ry="%s" fill="%s"%s%s/>`, f(w/2), f(h/2), f(math.Max(0, (w-insetBy*2)/2)), f(math.Max(0, (h-insetBy*2)/2)), fillSpec, oa, bmAttr)
					case "path":
						return fmt.Sprintf(`<path d="%s" fill="%s"%s%s/>`, cornerPathD(), fillSpec, oa, bmAttr)
					default:
						return fmt.Sprintf(`<rect %s%s fill="%s"%s%s/>`, inset, radius, fillSpec, oa, bmAttr)
					}
				}
				kind := layer.Str("kind")
				if kind == "solid" {
					c, ok := svgColorVal(doc, layer, "color", nodeMode, warn)
					if ok {
						layers.WriteString(geom(EscapeHTML(c), true))
					}
					continue
				}
				if kind == "image" || kind == "noise" || kind == "mesh" || kind == "halftone" || kind == "warp" {
					pid := EscapeHTML(fmt.Sprintf("paprika-flp-%s-%d", id, idx))
					if def, ok := svgImagePatternDef(doc, layer, pid, w, h, nodeMode); ok {
						defs += def
						layers.WriteString(geom("url(#"+pid+")", kind == "image"))
					}
					continue
				}
				g := layer.Obj("gradient")
				if g == nil {
					continue
				}
				if g.Str("type") == "linear" || g.Str("type") == "radial" {
					gid := EscapeHTML(fmt.Sprintf("paprika-fl-%s-%d", id, idx))
					defs += svgGradientDef(doc, g, gid, w, h, nodeMode, false)
					layers.WriteString(geom("url(#"+gid+")", true))
					continue
				}
				maskID := EscapeHTML(fmt.Sprintf("paprika-flm-%s-%d", id, idx))
				var maskShape string
				switch shapeKind {
				case "ellipse":
					maskShape = fmt.Sprintf(`<ellipse cx="%s" cy="%s" rx="%s" ry="%s" fill="white"/>`, f(w/2), f(h/2), f(math.Max(0, (w-insetBy*2)/2)), f(math.Max(0, (h-insetBy*2)/2)))
				case "path":
					maskShape = fmt.Sprintf(`<path d="%s" fill="white"/>`, cornerPathD())
				default:
					maskShape = fmt.Sprintf(`<rect %s%s fill="white"/>`, inset, radius)
				}
				defs += `<mask id="` + maskID + `">` + maskShape + `</mask>`
				css := EscapeHTML(gradientCSSOpacity(doc, g, nodeMode, false, op))
				fmt.Fprintf(&layers, `<foreignObject x="0" y="0" width="%s" height="%s" mask="url(#%s)"%s><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%%;height:100%%;background:%s"></div></foreignObject>`, f(w), f(h), maskID, bmAttr, css)
			}
			if hasBlend {
				return `<g style="isolation:isolate">` + layers.String() + `</g>`
			}
			return layers.String()
		}
		ovalBody := func() {
			if explicitFills {
				body.WriteString(layeredFills("ellipse"))
				if sw != 0 || shadowAttr != "" {
					fmt.Fprintf(&body, `<ellipse cx="%s" cy="%s" rx="%s" ry="%s" fill="none"%s%s/>`, f(w/2), f(h/2), f(math.Max(0, (w-insetBy*2)/2)), f(math.Max(0, (h-insetBy*2)/2)), strokeAttr, shadowAttr)
				}
				return
			}
			fmt.Fprintf(&body, `<ellipse cx="%s" cy="%s" rx="%s" ry="%s"%s%s%s/>`, f(w/2), f(h/2), f(math.Max(0, (w-insetBy*2)/2)), f(math.Max(0, (h-insetBy*2)/2)), fillAttr, strokeAttr, shadowAttr)
		}
		switch {
		case typ == "frame" && cp != nil:
			if paintSVG, _ := ContourMarkup(doc, n, cp, "paprika-cp-"+id+"-"); paintSVG != "" {
				fmt.Fprintf(&body, `<svg width="%s" height="%s" viewBox="%s" preserveAspectRatio="none" overflow="visible">%s</svg>`, f(w), f(h), viewBoxString(cp, f), paintSVG)
			}
		case typ == "frame" && oval:
			if explicitFills || (hasFill && fill != "") || sw != 0 || shadowAttr != "" {
				ovalBody()
			}
		case typ == "frame" || typ == "rect" || typ == "text" || typ == "image" || typ == "embed" || typ == "sprite":
			if explicitFills {
				kind := "rect"
				if !even {
					kind = "path"
				}
				body.WriteString(layeredFills(kind))
				if sw != 0 || shadowAttr != "" {
					if kind == "path" {
						fmt.Fprintf(&body, `<path d="%s" fill="none"%s%s/>`, cornerPathD(), strokeAttr, shadowAttr)
					} else {
						fmt.Fprintf(&body, `<rect %s%s fill="none"%s%s/>`, inset, radius, strokeAttr, shadowAttr)
					}
				}
			} else if !even {
				d := cornerPathD()
				if (hasFill && fill != "") || sw != 0 || shadowAttr != "" {
					fmt.Fprintf(&body, `<path d="%s"%s%s%s/>`, d, fillAttr, strokeAttr, shadowAttr)
				}
			} else if (hasFill && fill != "") || sw != 0 {
				fmt.Fprintf(&body, `<rect %s%s%s%s%s/>`, inset, radius, fillAttr, strokeAttr, shadowAttr)
			} else if shadowAttr != "" {
				fmt.Fprintf(&body, `<rect width="%s" height="%s"%s fill="none"%s/>`, f(w), f(h), radius, shadowAttr)
			}
		case typ == "ellipse":
			ovalBody()
		case typ == "path":
			svgA, pathA, inner := PathAttrs(doc, n)
			attrs := make([]Attr, len(pathA))
			copy(attrs, pathA)
			for i, a := range attrs {
				if a.Key != "fill" {
					continue
				}
				if s, ok := a.Value.(string); ok && (s == "none" || strings.HasPrefix(s, "url(")) {
					continue
				}
				pfill := "none"
				if pf, ok := svgPaint(doc, n, "fill", warn); ok {
					pfill = pf
				}
				attrs[i] = Attr{"fill", pfill}
			}
			fmt.Fprintf(&body, `<svg width="%s" height="%s"%s overflow="visible">%s<path%s%s/></svg>`, f(w), f(h), svgAttrs(svgA), inner, svgAttrs(attrs), shadowAttr)
		}
		if hasPainted && typ != "path" {
			rest := body.String()
			body.Reset()
			body.WriteString(paintedInner)
			body.WriteString(rest)
		}
		under := ""
		if cssBox {
			g := boxGeometry{w: w, h: h, radii: boxRadius, oval: oval}
			if pos == "inside" {
				g.border = sw
			}
			bsDefs, bsOuter, bsInner := svgBoxShadows(doc, n, id, g)
			defs += bsDefs
			body.WriteString(bsInner)
			bdBody := ""
			if n.Obj("backdropFilter") != nil {
				behind := ""
				if mode != emitBody {
					got, err := behindOf(n, b)
					if err != nil {
						return "", err
					}
					behind = got
				}
				bdDefs, bdb := svgBackdrop(doc, n, id, g, behind)
				defs += bdDefs
				bdBody = bdb
			}
			under = bsOuter + bdBody
		} else if n.Obj("backdropFilter") != nil {
			warn("backdropFilter on paths and outlined frames does not go into SVG")
		}
		lfDefs, lfOpen, lfClose := "", "", ""
		if typ != "text" {
			lfDefs, lfOpen, lfClose = svgLayerFilter(doc, n, id, w, h)
		}
		defs += lfDefs
		if typ == "text" {
			textMode := ModeOf(doc, n)
			fsv, _ := n.Get("fontSize")
			fs := ResolveValue(doc, fsv, textMode)
			size, isNum := fs.(float64)
			if !isNum {
				size = jsonv.ParseFloat(jsString(fs))
				if math.IsNaN(size) || size == 0 {
					size = 16
				}
			}
			colorV, _ := n.Get("color")
			color := EscapeHTML(jsString(ResolveValue(doc, colorV, textMode)))
			lsv, _ := n.Get("letterSpacing")
			lsVal := svgLen(doc, n, lsv)
			ls := ""
			if lsVal != 0 {
				ls = fmt.Sprintf(` letter-spacing="%s"`, f(lsVal))
			}
			fw, _ := n.Get("fontWeight")
			fam, _ := n.Get("fontFamily")
			resolvedFam := ResolvedFontFamily(doc, fam, textMode)
			resolvedW := ResolvedFontWeight(doc, fw, textMode)

			lines, hasLines := []MeasureLine(nil), false
			if measure != nil && measure.Lines != nil {
				lines, hasLines = measure.Lines[n.Str("id")]
			}

			// Attempt vector outlining when requested (e.g., restricted OS/2 fsType fonts).
			outlined := false
			if opts.OutlineLine != nil {
				if hasLines {
					var paths strings.Builder
					for _, l := range lines {
						if l.T == "" {
							continue
						}
						_, pathAt, ok := opts.OutlineLine(l.T, resolvedFam, int(resolvedW), false, size, lsVal)
						if !ok {
							outlined = false
							break
						}
						outlined = true
						if d := pathAt(l.X, l.Y); d != "" {
							if paths.Len() > 0 {
								paths.WriteByte(' ')
							}
							paths.WriteString(d)
						}
					}
					if outlined && paths.Len() > 0 {
						fmt.Fprintf(&body, `<path d="%s" fill="%s"/>`, paths.String(), color)
					}
				} else if n.Str("text") != "" {
					lhv, _ := n.Get("lineHeight")
					mult := svgLineHeight(doc, n, lhv)
					align := n.Str("textAlign")
					ax := 0.0
					if align == "center" {
						ax = w / 2
					} else if align == "right" {
						ax = w
					}
					runs := n.Arr("runs")
					if len(runs) == 0 {
						lh := mult * size
						var paths strings.Builder
						for k, t := range strings.Split(n.Str("text"), "\n") {
							if t == "" {
								continue
							}
							adv, pathAt, ok := opts.OutlineLine(t, resolvedFam, int(resolvedW), n.Str("fontStyle") == "italic", size, lsVal)
							if !ok {
								outlined = false
								break
							}
							outlined = true
							lx := ax
							if align == "center" {
								lx -= adv / 2
							} else if align == "right" {
								lx -= adv
							}
							ly := float64(k)*lh + (lh-size)/2 + size*0.8
							if d := pathAt(lx, ly); d != "" {
								if paths.Len() > 0 {
									paths.WriteByte(' ')
								}
								paths.WriteString(d)
							}
						}
						if outlined && paths.Len() > 0 {
							fmt.Fprintf(&body, `<path d="%s" fill="%s"/>`, paths.String(), color)
						}
					} else {
						abs := 0
						top := 0.0
						var richOut strings.Builder
						allOK := true
						sawPiece := false
						for t := range strings.SplitSeq(n.Str("text"), "\n") {
							sizeL := lineRunSize(doc, n, t, abs, size)
							lh := mult * sizeL
							if t != "" {
								y := top + (lh-sizeL)/2 + sizeL*0.8
								pieces := PiecesInRange(t, abs, runs)
								type shapedPiece struct {
									adv    float64
									pathAt func(float64, float64) string
									fill   string
								}
								shaped := make([]shapedPiece, 0, len(pieces))
								totalAdv := 0.0
								for _, p := range pieces {
									pw := int(resolvedW)
									ps := size
									pi := false
									pf := color
									if p.Run != nil {
										if rw, ok := p.Run.Get("fontWeight"); ok {
											pw = int(ResolvedFontWeight(doc, rw, textMode))
										}
										if rfs, ok := p.Run.Get("fontSize"); ok {
											ps = resolvedSize(doc, n, rfs, size)
										}
										pi = p.Run.Bool("italic")
										if rc, ok := p.Run.Get("color"); ok {
											pf = EscapeHTML(jsString(ResolveValue(doc, rc, textMode)))
										}
									}
									adv, pathAt, ok := opts.OutlineLine(p.Text, resolvedFam, pw, pi, ps, lsVal)
									if !ok {
										allOK = false
										break
									}
									sawPiece = true
									shaped = append(shaped, shapedPiece{adv: adv, pathAt: pathAt, fill: pf})
									totalAdv += adv
								}
								if !allOK {
									break
								}
								cx := ax
								if align == "center" {
									cx -= totalAdv / 2
								} else if align == "right" {
									cx -= totalAdv
								}
								for _, sp := range shaped {
									if d := sp.pathAt(cx, y); d != "" {
										fmt.Fprintf(&richOut, `<path d="%s" fill="%s"/>`, d, sp.fill)
									}
									cx += sp.adv
								}
							}
							top += lh
							abs += len(utf16.Encode([]rune(t))) + 1
						}
						if allOK && sawPiece {
							outlined = true
							body.WriteString(richOut.String())
						}
					}
				}
			}
			if !outlined {
				var tspans strings.Builder
				anchor := ""
				if hasLines {
					for _, l := range lines {
						fmt.Fprintf(&tspans, `<tspan x="%s" y="%s">%s</tspan>`, f(l.X), f(l.Y), EscapeHTML(l.T))
					}
				} else {
					lhv, _ := n.Get("lineHeight")
					mult := svgLineHeight(doc, n, lhv)
					align := n.Str("textAlign")
					ax := 0.0
					if align == "center" {
						ax = w / 2
					} else if align == "right" {
						ax = w
					}
					if align != "left" {
						a := "end"
						if align == "center" {
							a = "middle"
						}
						anchor = fmt.Sprintf(` text-anchor="%s"`, a)
					}
					runs := n.Arr("runs")
					if len(runs) == 0 {
						lh := mult * size
						for k, t := range strings.Split(n.Str("text"), "\n") {
							if t != "" {
								fmt.Fprintf(&tspans, `<tspan x="%s" y="%s">%s</tspan>`, f(ax), f(float64(k)*lh+(lh-size)/2+size*0.8), EscapeHTML(t))
							}
						}
					} else {
						abs := 0
						top := 0.0
						for t := range strings.SplitSeq(n.Str("text"), "\n") {
							sizeL := lineRunSize(doc, n, t, abs, size)
							lh := mult * sizeL
							if t != "" {
								y := top + (lh-sizeL)/2 + sizeL*0.8
								fmt.Fprintf(&tspans, `<tspan x="%s" y="%s">%s</tspan>`, f(ax), f(y), richLineInner(doc, n, t, abs))
							}
							top += lh
							abs += len(utf16.Encode([]rune(t))) + 1
						}
					}
				}
				fsAttr, stAttr := svgTextStyleAttrs(n)
				fmt.Fprintf(&body, `<text xml:space="preserve" font-family="%s" font-size="%s" font-weight="%s"%s fill="%s"%s%s%s>%s</text>`,
					EscapeHTML(resolvedFam), f(size), jsString(resolvedW), fsAttr, color, ls, anchor, stAttr, tspans.String())
			}
		}
		if typ == "image" || typ == "sprite" {
			fit := "none"
			switch n.Str("fit") {
			case "cover":
				fit = "xMidYMid slice"
			case "contain":
				fit = "xMidYMid meet"
			}
			src := EscapeHTML(ResolveAsset(doc, n.Str("src")))
			if typ == "sprite" {
				fit = "none"
				src = SpriteDataURL(doc, n.Str("id"), 0)
			}
			pix := ""
			if typ == "sprite" || n.Str("rendering") == "pixelated" {
				pix = ` style="image-rendering:pixelated"`
			}
			if boxRadius[0] > 0 || boxRadius[1] > 0 || boxRadius[2] > 0 || boxRadius[3] > 0 {
				defs += clipDef("clip-" + id)
				fmt.Fprintf(&body, `<image href="%s" width="%s" height="%s" preserveAspectRatio="%s"%s clip-path="url(#clip-%s)"/>`, src, f(w), f(h), fit, pix, id)
			} else {
				fmt.Fprintf(&body, `<image href="%s" width="%s" height="%s" preserveAspectRatio="%s"%s/>`, src, f(w), f(h), fit, pix)
			}
		}
		if typ == "embed" {
			poster := ""
			if p := n.Str("poster"); p != "" {
				poster = ResolveAsset(doc, p)
			}
			if poster != "" {
				fit := "none"
				switch n.Str("fit") {
				case "cover":
					fit = "xMidYMid slice"
				case "contain":
					fit = "xMidYMid meet"
				}
				src := EscapeHTML(poster)
				if boxRadius[0] > 0 || boxRadius[1] > 0 || boxRadius[2] > 0 || boxRadius[3] > 0 {
					defs += clipDef("clip-" + id)
					fmt.Fprintf(&body, `<image href="%s" width="%s" height="%s" preserveAspectRatio="%s" clip-path="url(#clip-%s)"/>`, src, f(w), f(h), fit, id)
				} else {
					fmt.Fprintf(&body, `<image href="%s" width="%s" height="%s" preserveAspectRatio="%s"/>`, src, f(w), f(h), fit)
				}
			} else {
				lbl := strings.ToUpper(n.Str("kind"))
				detail := n.Str("title")
				if n.Str("kind") == "code" && n.Str("component") != "" {
					detail = "<" + n.Str("component") + " />"
				}
				if detail != "" {
					lbl += " · " + detail
				}
				fmt.Fprintf(&body, `<text x="%s" y="%s" text-anchor="middle" dominant-baseline="central" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="600" fill="#64748b">%s</text>`, f(w/2), f(h/2), EscapeHTML(lbl))
			}
		}
		if typ == "frame" {
			inner, err := kids()
			if err != nil {
				return "", err
			}
			if n.Bool("clip") && inner != "" {
				defs += clipDef("clip-" + id)
				fmt.Fprintf(&body, `<g clip-path="url(#clip-%s)">%s</g>`, id, inner)
			} else {
				body.WriteString(inner)
			}
		}
		out := open.String()
		if defs != "" {
			out += "<defs>" + defs + "</defs>"
		}
		ring := ""
		if typ != "text" {
			ring = outlineRing(doc, n, w, h, boxRadius, hasBox, f)
		}
		return out + lfOpen + under + body.String() + ring + lfClose + "</g>", nil
	}

	var content strings.Builder
	for _, id := range roots {
		if n := GetNode(doc, id); n != nil {
			s, err := emit(n, box{}, true)
			if err != nil {
				return SVGResult{}, nil, err
			}
			content.WriteString(s)
		}
	}
	var width, height float64
	if single != nil {
		width, height = 1, 1
		if b, ok := boxes[single.Str("id")]; ok {
			width, height = b[2], b[3]
		}
	} else {
		width, height = cb.Width, cb.Height
	}
	bg := pageBackdrop
	styleDefs := ""
	if opts.StyleDefs != "" {
		styleDefs = "<defs><style>" + opts.StyleDefs + "</style></defs>"
	}
	svg := fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="0 0 %s %s">%s%s%s</svg>`, f(width), f(height), f(width), f(height), styleDefs, bg, content.String())
	return SVGResult{SVG: svg, Width: width, Height: height, Warnings: *warnings}, layers, nil
}

func outlineRing(doc *Document, n *Node, w, h float64, radii [4]float64, hasBox bool, f func(float64) string) string {
	o := n.Obj("outline")
	if o == nil {
		return ""
	}
	mode := ModeOf(doc, n)
	wRaw, _ := o.Get("width")
	ow, _ := ResolveLength(doc, wRaw, mode)
	if ow <= 0 {
		return ""
	}
	off := 0.0
	if offRaw, ok := o.Get("offset"); ok {
		off, _ = ResolveLength(doc, offRaw, mode)
	}
	out := off + ow/2
	style := o.Str("style")
	if style == "" {
		style = "solid"
	}
	colRaw, _ := o.Get("color")
	attrs := fmt.Sprintf(` fill="none" stroke="%s" stroke-width="%s"`, EscapeHTML(jsString(ResolveValue(doc, colRaw, mode))), f(ow))
	if dash := StrokeDasharray(ow, style); dash != "" {
		attrs += fmt.Sprintf(` stroke-dasharray="%s"`, EscapeHTML(dash))
	}
	rw := math.Max(0, w+out*2)
	rh := math.Max(0, h+out*2)
	if IsOval(n) {
		return fmt.Sprintf(`<ellipse cx="%s" cy="%s" rx="%s" ry="%s"%s/>`, f(w/2), f(h/2), f(rw/2), f(rh/2), attrs)
	}
	if hasBox && !(radii[0] == radii[1] && radii[1] == radii[2] && radii[2] == radii[3]) {
		grown := radii
		for i := range grown {
			if grown[i] > 0 {
				grown[i] = math.Max(0, grown[i]+out)
			}
		}
		return fmt.Sprintf(`<path d="%s"%s/>`, roundedRectD(-out, -out, rw, rh, grown, f), attrs)
	}
	rx := ""
	if hasBox && radii[0] > 0 {
		rx = fmt.Sprintf(` rx="%s"`, f(math.Max(0, radii[0]+out)))
	}
	return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s"%s%s/>`, f(-out), f(-out), f(rw), f(rh), rx, attrs)
}

func resolvedSize(doc *Document, n *Node, v any, fallback float64) float64 {
	mode := ModeOf(doc, n)
	got := ResolveValue(doc, v, mode)
	if f, ok := got.(float64); ok {
		return f
	}
	p := jsonv.ParseFloat(jsString(got))
	if math.IsNaN(p) || p == 0 {
		return fallback
	}
	return p
}

func lineRunSize(doc *Document, n *Node, line string, abs int, base float64) float64 {
	size := base
	end := abs + len(utf16.Encode([]rune(line)))
	for _, item := range n.Arr("runs") {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		fs, ok := o.Get("fontSize")
		if !ok {
			continue
		}
		if int(o.Num("end")) <= abs || int(o.Num("start")) >= end {
			continue
		}
		if s := resolvedSize(doc, n, fs, base); s > size {
			size = s
		}
	}
	return size
}

func richLineInner(doc *Document, n *Node, line string, abs int) string {
	mode := ModeOf(doc, n)
	var b strings.Builder
	for _, p := range PiecesInRange(line, abs, n.Arr("runs")) {
		if p.Run == nil {
			b.WriteString(EscapeHTML(p.Text))
			continue
		}
		var attrs strings.Builder
		if w, ok := p.Run.Get("fontWeight"); ok {
			fmt.Fprintf(&attrs, ` font-weight="%s"`, jsString(w))
		}
		if c, ok := p.Run.Get("color"); ok {
			fmt.Fprintf(&attrs, ` fill="%s"`, EscapeHTML(jsString(ResolveValue(doc, c, mode))))
		}
		if fs, ok := p.Run.Get("fontSize"); ok {
			fmt.Fprintf(&attrs, ` font-size="%s"`, r2(resolvedSize(doc, n, fs, 16)))
		}
		if p.Run.Bool("italic") {
			attrs.WriteString(` font-style="italic"`)
		}
		if href, ok := p.Run.Get("href"); ok {
			attrs.WriteString(` text-decoration="underline"`)
			attrs.WriteString(` style="text-decoration-thickness:` + strings.ReplaceAll(LinkUnderlineThickness, ", ", ",") + `;text-underline-offset:` + LinkUnderlineOffset + `;text-decoration-skip-ink:auto"`)
			inner := "<tspan" + attrs.String() + ">" + EscapeHTML(p.Text) + "</tspan>"
			b.WriteString(`<a href="` + EscapeHTML(jsString(href)) + `">` + inner + `</a>`)
			continue
		}
		b.WriteString("<tspan" + attrs.String() + ">" + EscapeHTML(p.Text) + "</tspan>")
	}
	return b.String()
}
