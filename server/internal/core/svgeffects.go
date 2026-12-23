package core

import (
	"fmt"
	"math"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type boxGeometry struct {
	w, h   float64
	radii  [4]float64
	oval   bool
	border float64
}

func ovalD(x, y, w, h float64) string {
	rx, ry := w/2, h/2
	return fmt.Sprintf("M%s %s A%s %s 0 1 1 %s %s A%s %s 0 1 1 %s %s Z", r2(x), r2(y+ry), r2(rx), r2(ry), r2(x+w), r2(y+ry), r2(rx), r2(ry), r2(x), r2(y+ry))
}

func boxD(x, y, w, h float64, radii [4]float64, oval bool) string {
	if w <= 0 || h <= 0 {
		return ""
	}
	if oval {
		return ovalD(x, y, w, h)
	}
	return roundedRectD(x, y, w, h, radii, r2)
}

func growRadii(radii [4]float64, by float64) [4]float64 {
	var out [4]float64
	for i, r := range radii {
		if r > 0 {
			out[i] = math.Max(0, r+by)
		}
	}
	return out
}

func plainRectD(x, y, w, h float64) string {
	return fmt.Sprintf("M%s %s V%s H%s V%s Z", r2(x), r2(y), r2(y+h), r2(x+w), r2(y))
}

func blurDef(id string, std, m float64, g boxGeometry) string {
	return fmt.Sprintf(`<filter id="%s" filterUnits="userSpaceOnUse" x="%s" y="%s" width="%s" height="%s" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="%s"/></filter>`,
		id, r2(-m), r2(-m), r2(g.w+m*2), r2(g.h+m*2), r2(std))
}

func shadowLengths(doc *Document, n *Node, s *jsonv.Object) (x, y, blur, spread float64) {
	sx, _ := s.Get("x")
	sy, _ := s.Get("y")
	sb, _ := s.Get("blur")
	sp, _ := s.Get("spread")
	return svgLen(doc, n, sx), svgLen(doc, n, sy), svgLen(doc, n, sb), svgLen(doc, n, sp)
}

func svgBoxShadows(doc *Document, n *Node, id string, g boxGeometry) (defs, outer, inner string) {
	shadows := nodeShadows(doc, n)
	if len(shadows) == 0 {
		return "", "", ""
	}
	mode := ModeOf(doc, n)
	var d strings.Builder
	var outers, inners []string
	box := boxD(0, 0, g.w, g.h, g.radii, g.oval)
	pw, ph := g.w-g.border*2, g.h-g.border*2
	padRadii := growRadii(g.radii, -g.border)
	outerClip, innerClip := false, false
	maxM := 0.0
	for k, s := range shadows {
		x, y, blur, sp := shadowLengths(doc, n, s)
		maxM = math.Max(maxM, math.Abs(x)+math.Abs(y)+blur*2+math.Abs(sp)+2)
		blur = math.Max(0, blur)
		sc, _ := s.Get("color")
		color := EscapeHTML(jsString(ResolveValue(doc, sc, mode)))
		m := math.Abs(x) + math.Abs(y) + blur*2 + math.Abs(sp) + 2
		fid := fmt.Sprintf("bs-%s-%d", id, k)
		filter := ""
		if blur > 0 {
			filter = fmt.Sprintf(` filter="url(#%s)"`, fid)
			d.WriteString(blurDef(fid, blur/2, m, g))
		}
		move := ""
		if x != 0 || y != 0 {
			move = fmt.Sprintf(` transform="translate(%s %s)"`, r2(x), r2(y))
		}
		if !s.Bool("inner") {
			shape := boxD(-sp, -sp, g.w+sp*2, g.h+sp*2, growRadii(g.radii, sp), g.oval)
			if shape == "" || box == "" {
				continue
			}
			outerClip = true
			outers = append([]string{fmt.Sprintf(`<path d="%s" fill="%s"%s%s/>`, shape, color, move, filter)}, outers...)
			continue
		}
		if pw <= 0 || ph <= 0 {
			continue
		}
		hole := boxD(g.border+sp, g.border+sp, pw-sp*2, ph-sp*2, growRadii(padRadii, -sp), g.oval)
		innerClip = true
		inners = append([]string{fmt.Sprintf(`<path d="%s %s" fill-rule="evenodd" fill="%s"%s%s/>`, plainRectD(-m, -m, g.w+m*2, g.h+m*2), hole, color, move, filter)}, inners...)
	}
	if outerClip {
		fmt.Fprintf(&d, `<clipPath id="bso-%s"><path d="%s %s" clip-rule="evenodd"/></clipPath>`, id, plainRectD(-maxM, -maxM, g.w+maxM*2, g.h+maxM*2), box)
		outer = fmt.Sprintf(`<g clip-path="url(#bso-%s)">%s</g>`, id, strings.Join(outers, ""))
	}
	if innerClip {
		fmt.Fprintf(&d, `<clipPath id="bsi-%s"><path d="%s"/></clipPath>`, id, boxD(g.border, g.border, pw, ph, padRadii, g.oval))
		inner = fmt.Sprintf(`<g clip-path="url(#bsi-%s)">%s</g>`, id, strings.Join(inners, ""))
	}
	return d.String(), outer, inner
}

func sepiaMatrix(a float64) []float64 {
	k := 1 - a
	return []float64{
		0.393 + 0.607*k, 0.769 - 0.769*k, 0.189 - 0.189*k, 0, 0,
		0.349 - 0.349*k, 0.686 + 0.314*k, 0.168 - 0.168*k, 0, 0,
		0.272 - 0.272*k, 0.534 - 0.534*k, 0.131 + 0.869*k, 0, 0,
		0, 0, 0, 1, 0,
	}
}

func filterNum(fx *jsonv.Object, k string) (float64, bool) {
	v, ok := fx.Get(k)
	if !ok || v == nil {
		return 0, false
	}
	f, isNum := v.(float64)
	return f, isNum
}

func filterPrimitives(doc *Document, n *Node, fx *jsonv.Object) string {
	var p strings.Builder
	if v, ok := fx.Get("blur"); ok && v != nil {
		if b := svgLen(doc, n, v); b > 0 {
			fmt.Fprintf(&p, `<feGaussianBlur stdDeviation="%s"/>`, r2(b))
		}
	}
	if v, ok := filterNum(fx, "saturate"); ok {
		fmt.Fprintf(&p, `<feColorMatrix type="saturate" values="%s"/>`, r2(v))
	}
	if v, ok := filterNum(fx, "grayscale"); ok {
		fmt.Fprintf(&p, `<feColorMatrix type="saturate" values="%s"/>`, r2(1-v))
	}
	if v, ok := filterNum(fx, "brightness"); ok {
		s := r2(v)
		fmt.Fprintf(&p, `<feComponentTransfer><feFuncR type="linear" slope="%s"/><feFuncG type="linear" slope="%s"/><feFuncB type="linear" slope="%s"/></feComponentTransfer>`, s, s, s)
	}
	if v, ok := filterNum(fx, "sepia"); ok {
		vals := make([]string, 0, 20)
		for _, m := range sepiaMatrix(v) {
			vals = append(vals, r2(m))
		}
		fmt.Fprintf(&p, `<feColorMatrix type="matrix" values="%s"/>`, strings.Join(vals, " "))
	}
	if v, ok := filterNum(fx, "invert"); ok {
		t := r2(v) + " " + r2(1-v)
		fmt.Fprintf(&p, `<feComponentTransfer><feFuncR type="table" tableValues="%s"/><feFuncG type="table" tableValues="%s"/><feFuncB type="table" tableValues="%s"/></feComponentTransfer>`, t, t, t)
	}
	if v, ok := filterNum(fx, "hueRotate"); ok {
		fmt.Fprintf(&p, `<feColorMatrix type="hueRotate" values="%s"/>`, r2(v))
	}
	if hasShaderFilter(fx) {
		sourceIn := "SourceGraphic"
		if p.Len() > 0 {
			p.WriteString(`<feOffset dx="0" dy="0" result="paprika-fx-in"/>`)
			sourceIn = "paprika-fx-in"
		}
		p.WriteString(shaderFilterPrimitives(fx, sourceIn))
	}
	return p.String()
}

func filterBlurMargin(doc *Document, n *Node, fx *jsonv.Object) float64 {
	m := 0.0
	if v, ok := fx.Get("blur"); ok && v != nil {
		m += svgLen(doc, n, v) * 3
	}
	if v, ok := filterNum(fx, "distortion"); ok && v > 0 {
		m += v * 48
	}
	if v, ok := filterNum(fx, "glass"); ok && v > 0 {
		m += v * 26
	}
	return m
}

func svgLayerFilter(doc *Document, n *Node, id string, w, h float64) (defs, open, closeTag string) {
	fx := n.Obj("filter")
	if fx == nil {
		return "", "", ""
	}
	prims := filterPrimitives(doc, n, fx)
	if prims == "" {
		return "", "", ""
	}
	b := filterBlurMargin(doc, n, fx)
	mx, my := w/2+b, h/2+b
	defs = fmt.Sprintf(`<filter id="fx-%s" filterUnits="userSpaceOnUse" x="%s" y="%s" width="%s" height="%s" color-interpolation-filters="sRGB">%s</filter>`,
		id, r2(-mx), r2(-my), r2(w+mx*2), r2(h+my*2), prims)
	return defs, fmt.Sprintf(`<g filter="url(#fx-%s)">`, id), "</g>"
}

func svgBackdrop(doc *Document, n *Node, id string, g boxGeometry, behind string) (defs, body string) {
	fx := n.Obj("backdropFilter")
	if fx == nil || behind == "" {
		return "", ""
	}
	prims := filterPrimitives(doc, n, fx)
	box := boxD(0, 0, g.w, g.h, g.radii, g.oval)
	if prims == "" || box == "" {
		return "", ""
	}
	m := filterBlurMargin(doc, n, fx)
	defs = fmt.Sprintf(`<clipPath id="bdc-%s"><path d="%s"/></clipPath><filter id="bd-%s" filterUnits="userSpaceOnUse" x="%s" y="%s" width="%s" height="%s" color-interpolation-filters="sRGB">%s</filter>`,
		id, box, id, r2(-m), r2(-m), r2(g.w+m*2), r2(g.h+m*2), prims)
	body = fmt.Sprintf(`<g clip-path="url(#bdc-%s)"><g filter="url(#bd-%s)">%s</g></g>`, id, id, behind)
	return defs, body
}
