package core

import (
	"fmt"
	"math"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type LayoutPt struct{ X, Y float64 }

type LayoutBox struct {
	X, Y, Width, Height float64
	Origin              LayoutPt
	Corners             [4]LayoutPt
}

const FontAvg = 0.552

type TextMetrics struct {
	Width, Height float64
	Lines         int
}

func MeasureText(text string, fontSize float64, fontWeight, lineHeight, letterSpacing float64, maxWidth float64, hasMax bool) TextMetrics {
	return MeasureTextFamily(text, "", fontSize, fontWeight, lineHeight, letterSpacing, maxWidth, hasMax)
}

func MeasureTextFamily(text, family string, fontSize float64, fontWeight, lineHeight, letterSpacing float64, maxWidth float64, hasMax bool) TextMetrics {
	return MeasureRichFamily(text, family, fontSize, fontWeight, lineHeight, letterSpacing, maxWidth, hasMax, nil)
}

type RichSpan struct {
	Start, End           int
	FontSize, FontWeight float64
	Italic               bool
}

func MeasureRich(text string, fontSize, fontWeight, lineHeight, letterSpacing, maxW float64, hasMax bool, runs []RichSpan) TextMetrics {
	return MeasureRichFamily(text, "", fontSize, fontWeight, lineHeight, letterSpacing, maxW, hasMax, runs)
}

func MeasureRichFamily(text, family string, fontSize, fontWeight, lineHeight, letterSpacing, maxW float64, hasMax bool, runs []RichSpan) TextMetrics {
	if fontWeight == 0 {
		fontWeight = 400
	}
	if lineHeight == 0 {
		lineHeight = 1.4
	}
	faces := map[float64]TextFace{}
	faceOf := func(w float64) TextFace {
		f, ok := faces[w]
		if !ok {
			f = TextFaceFor(family, w)
			faces[w] = f
		}
		return f
	}
	base := TextStyleAt{Face: faceOf(fontWeight), FontSize: fontSize}
	styleAt := func(i int) TextStyleAt {
		for _, r := range runs {
			if i >= r.Start && i < r.End {
				return TextStyleAt{Face: faceOf(r.FontWeight), FontSize: r.FontSize}
			}
		}
		return base
	}
	width, lines := BreakLines(text, styleAt, letterSpacing, maxW, hasMax, fontSize, false)
	height := 0.0
	for _, l := range lines {
		height += l.MaxSize * lineHeight
	}
	return TextMetrics{Round4(width), Round4(height), len(lines)}
}

func richSpans(doc *Document, n *Node, base, nodeWeight float64) []RichSpan {
	mode := ModeOf(doc, n)
	var out []RichSpan
	for _, item := range n.Arr("runs") {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		size := base
		if fs, ok := o.Get("fontSize"); ok {
			if f, ok := ResolveLength(doc, fs, mode); ok {
				size = f
			}
		}
		weight := nodeWeight
		if fw, ok := o.Get("fontWeight"); ok {
			weight = ResolvedFontWeight(doc, fw, mode)
		}
		out = append(out, RichSpan{int(o.Num("start")), int(o.Num("end")), size, weight, o.Bool("italic")})
	}
	return out
}

func borderInset(doc *Document, n *Node) float64 {
	st := n.Obj("stroke")
	if n.Str("type") != "frame" || st == nil || ContourPathOf(n) != nil || StrokePositionOf(n) != "inside" {
		return 0
	}
	w, ok := st.Get("width")
	if !ok {
		return 0
	}
	if f, ok := ResolveLength(doc, w, ModeOf(doc, n)); ok {
		return math.Max(0, f)
	}
	return 0
}

func frameInsets(doc *Document, n *Node) (border, padT, padR, padB, padL float64) {
	border = borderInset(doc, n)
	lay := n.Obj("layout")
	if lay == nil {
		return border, 0, 0, 0, 0
	}
	mode := ModeOf(doc, n)
	one := func(v any) float64 {
		if f, ok := ResolveLength(doc, v, mode); ok {
			return math.Max(0, f)
		}
		return 0
	}
	if v, ok := lay.Get("padding"); ok {
		if arr, is := v.([]any); is && len(arr) == 4 {
			return border, one(arr[0]), one(arr[1]), one(arr[2]), one(arr[3])
		}
		p := one(v)
		return border, p, p, p, p
	}
	return border, 0, 0, 0, 0
}

func padOf(doc *Document, n *Node) (t, r, b, l float64) {
	lay := n.Obj("layout")
	if lay == nil {
		return
	}
	mode := ModeOf(doc, n)
	inset := borderInset(doc, n)
	one := func(v any) float64 {
		if f, ok := ResolveLength(doc, v, mode); ok {
			return f + inset
		}
		return inset
	}
	if v, ok := lay.Get("padding"); ok {
		if arr, is := v.([]any); is && len(arr) == 4 {
			return one(arr[0]), one(arr[1]), one(arr[2]), one(arr[3])
		}
		p := one(v)
		return p, p, p, p
	}
	return inset, inset, inset, inset
}

func gapOf(doc *Document, n *Node) float64 {
	lay := n.Obj("layout")
	if lay == nil {
		return 0
	}
	g, _ := lay.Get("gap")
	if f, ok := ResolveLength(doc, g, ModeOf(doc, n)); ok {
		return f
	}
	return 0
}

func sizeNum(n *Node, key string) (float64, bool) {
	v, ok := n.Get(key)
	if !ok {
		return 0, false
	}
	f, ok := v.(float64)
	return f, ok
}

func sizeKind(n *Node, key string) string {
	v, ok := n.Get(key)
	if !ok {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func cornersOf(x, y, w, h, rotation float64) [4]LayoutPt {
	cx, cy := x+w/2, y+h/2
	pts := [4]LayoutPt{{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}}
	if rotation == 0 {
		for i := range pts {
			pts[i].X, pts[i].Y = Round4(pts[i].X), Round4(pts[i].Y)
		}
		return pts
	}
	rad := rotation * math.Pi / 180
	cos, sin := math.Cos(rad), math.Sin(rad)
	for i, p := range pts {
		dx, dy := p.X-cx, p.Y-cy
		pts[i] = LayoutPt{Round4(cx + dx*cos - dy*sin), Round4(cy + dx*sin + dy*cos)}
	}
	return pts
}

type PerspectiveOrigin struct {
	D  float64
	CX float64
	CY float64
}

func Project3DCorners(x, y, w, h, rotateX, rotateY, rotation, translateZ float64, persp *PerspectiveOrigin) [4]LayoutPt {
	cx, cy := x+w/2, y+h/2
	rx := rotateX * math.Pi / 180
	ry := rotateY * math.Pi / 180
	rz := rotation * math.Pi / 180
	cosX, sinX := math.Cos(rx), math.Sin(rx)
	cosY, sinY := math.Cos(ry), math.Sin(ry)
	cosZ, sinZ := math.Cos(rz), math.Sin(rz)
	local := [4][2]float64{
		{-w / 2, -h / 2},
		{w / 2, -h / 2},
		{w / 2, h / 2},
		{-w / 2, h / 2},
	}
	var out [4]LayoutPt
	for i, pt := range local {
		lx, ly := pt[0], pt[1]
		x1 := lx*cosZ - ly*sinZ
		y1 := lx*sinZ + ly*cosZ
		x2 := x1 * cosY
		y2 := y1
		z2 := -x1 * sinY
		x3 := x2
		y3 := y2*cosX - z2*sinX
		z3 := y2*sinX + z2*cosX
		wx := cx + x3
		wy := cy + y3
		wz := z3 + translateZ
		if persp != nil && persp.D > 0 {
			s := persp.D / math.Max(1e-3, persp.D-wz)
			out[i] = LayoutPt{Round4(persp.CX + (wx-persp.CX)*s), Round4(persp.CY + (wy-persp.CY)*s)}
		} else {
			out[i] = LayoutPt{Round4(wx), Round4(wy)}
		}
	}
	return out
}

func boxAt3D(x, y, w, h, rotation, rx, ry, tz float64, persp *PerspectiveOrigin) LayoutBox {
	ox, oy := Round4(x), Round4(y)
	ow, oh := Round4(math.Max(0, w)), Round4(math.Max(0, h))
	origin := LayoutPt{Round4(ox + ow/2), Round4(oy + oh/2)}
	var corners [4]LayoutPt
	if rx != 0 || ry != 0 || tz != 0 {
		corners = Project3DCorners(ox, oy, ow, oh, rx, ry, rotation, tz, persp)
	} else {
		corners = cornersOf(ox, oy, ow, oh, rotation)
	}
	return LayoutBox{ox, oy, ow, oh, origin, corners}
}

type wh struct{ w, h float64 }

type textMeasureKey struct {
	nodeID string
	maxW   float64
	hasMax bool
}

type layoutCtx struct {
	fonts  FontSet
	cache  map[textMeasureKey]TextMetrics
	shaper shapeMeasurer
}

func newLayoutCtx(fonts FontSet) *layoutCtx {
	if fonts == nil {
		return nil
	}
	return &layoutCtx{fonts: fonts, cache: map[textMeasureKey]TextMetrics{}}
}

func MeasureTextNodeWith(doc *Document, n *Node, maxW float64, hasMax bool, fonts FontSet) TextMetrics {
	return measureTextNodeCtx(nil, doc, n, maxW, hasMax, fonts)
}

func measureTextNodeCtx(ctx *layoutCtx, doc *Document, n *Node, maxW float64, hasMax bool, fonts FontSet) TextMetrics {
	text := n.Str("text")
	if fonts != nil && text != "" {
		if primary, st, ok := primaryShapeFace(doc, n, fonts); ok {
			spans := richSpans(doc, n, st.fontSize, float64(st.weight))
			if ctx != nil {
				return ctx.shaper.measure(fonts, primary, text, st, spans, maxW, hasMax)
			}
			return MeasureShapedRichText(fonts, primary, text, st, spans, maxW, hasMax)
		}
	}
	return measureTextNode(doc, n, maxW, hasMax)
}

func measureTextNode(doc *Document, n *Node, maxW float64, hasMax bool) TextMetrics {
	mode := ModeOf(doc, n)
	fsRaw, _ := n.Get("fontSize")
	fs := ResolveValue(doc, fsRaw, mode)
	fontSize := 16.0
	switch v := fs.(type) {
	case float64:
		fontSize = v
	case string:
		if f, err := parseFloat(v); err == nil {
			fontSize = f
		}
	}
	lhRaw, _ := n.Get("lineHeight")
	var lh float64
	if lhRaw == "auto" {
		lh = AutoLineHeight
	} else {
		var lhOK bool
		lh, lhOK = ResolveLength(doc, lhRaw, mode)
		if !lhOK {
			lh = n.Num("lineHeight")
		}
	}
	lsRaw, _ := n.Get("letterSpacing")
	ls, lsOK := ResolveLength(doc, lsRaw, mode)
	if !lsOK {
		ls = n.Num("letterSpacing")
	}
	fw, _ := n.Get("fontWeight")
	weight := ResolvedFontWeight(doc, fw, mode)
	spans := richSpans(doc, n, fontSize, weight)
	ff, _ := n.Get("fontFamily")
	family := ResolvedFontFamily(doc, ff, mode)
	if len(spans) > 0 {
		return MeasureRichFamily(n.Str("text"), family, fontSize, weight, lh, ls, maxW, hasMax, spans)
	}
	return MeasureTextFamily(n.Str("text"), family, fontSize, weight, lh, ls, maxW, hasMax)
}

func intrinsicText(ctx *layoutCtx, doc *Document, n *Node, maxW float64, hasMax bool) wh {
	if ctx != nil && ctx.fonts != nil {
		key := textMeasureKey{nodeID: n.Str("id"), maxW: maxW, hasMax: hasMax}
		if m, ok := ctx.cache[key]; ok {
			return wh{m.Width, m.Height}
		}
		m := measureTextNodeCtx(ctx, doc, n, maxW, hasMax, ctx.fonts)
		ctx.cache[key] = m
		return wh{m.Width, m.Height}
	}
	m := measureTextNode(doc, n, maxW, hasMax)
	return wh{m.Width, m.Height}
}

func parseFloat(s string) (float64, error) {
	var f float64
	_, err := fmt.Sscan(s, &f)
	return f, err
}

func flowChildren(doc *Document, n *Node) []*Node {
	var out []*Node
	for _, id := range n.Strings("children") {
		c := GetNode(doc, id)
		if c == nil || c.Str("type") == "connector" {
			continue
		}
		if (c.Has("visible") && !c.Bool("visible")) || variantHidden(doc, c) {
			continue
		}
		out = append(out, c)
	}
	return out
}

func ignoresLayout(n *Node) bool {
	return n.Str("layoutPositioning") == "absolute"
}

func flowItems(doc *Document, n *Node) []*Node {
	var out []*Node
	for _, c := range flowChildren(doc, n) {
		if !ignoresLayout(c) {
			out = append(out, c)
		}
	}
	return out
}

func hasFlow(n *Node) bool {
	if n.Str("type") != "frame" {
		return false
	}
	lay := n.Obj("layout")
	return lay != nil && (lay.Str("mode") == "row" || lay.Str("mode") == "column")
}

func reflows(doc *Document, n *Node) bool {
	return (hasFlow(n) || hasGrid(n)) && hasWrap(doc, n)
}

const lineEps = 1e-9

func splitLines(mains []float64, avail float64, hasAvail bool, gap float64) [][]int {
	var lines [][]int
	var cur []int
	sum := 0.0
	for i, m := range mains {
		add := m
		if len(cur) > 0 {
			add += gap
		}
		if hasAvail && len(cur) > 0 && sum+add > avail+lineEps {
			lines = append(lines, cur)
			cur, sum, add = nil, 0, m
		}
		sum += add
		cur = append(cur, i)
	}
	if len(cur) > 0 {
		lines = append(lines, cur)
	}
	return lines
}

func hasWrap(doc *Document, n *Node) bool {
	if (hasFlow(n) && n.Obj("layout").Bool("wrap")) || hasGrid(n) {
		return true
	}
	if !IsContainer(n.Str("type")) {
		return false
	}
	for _, id := range n.Strings("children") {
		if c := GetNode(doc, id); c != nil && hasWrap(doc, c) {
			return true
		}
	}
	return false
}

type pforce struct {
	w, h       float64
	hasW, hasH bool
}

func preferred(ctx *layoutCtx, doc *Document, n *Node, hintW, hintH float64, hasHintW, hasHintH bool, fo pforce) wh {
	if t := n.Str("type"); t == "page" || t == "sprite_layer" {
		return wh{}
	}
	fw, hasFW := sizeNum(n, "width")
	fh, hasFH := sizeNum(n, "height")
	switch n.Str("type") {
	case "text":
		var maxW float64
		hasMax := false
		if hasFW {
			maxW, hasMax = fw, true
		} else if hasHintW {
			maxW, hasMax = hintW, true
		}
		t := intrinsicText(ctx, doc, n, maxW, hasMax)
		w, h := t.w, t.h
		if hasFW {
			w = fw
		}
		if hasFH {
			h = fh
		}
		return wh{w, h}
	case "group", "connector":
		return wh{numOr0(n, "width"), numOr0(n, "height")}
	case "shape", "rect", "ellipse", "image", "embed", "path", "sprite":
		w, h := 0.0, 0.0
		if hasFW {
			w = fw
		}
		if hasFH {
			h = fh
		}
		return wh{w, h}
	case "frame":
		if hasGrid(n) {
			return gridPreferred(ctx, doc, n, hintW, hintH, hasHintW, hasHintH, fo)
		}
		if !hasFlow(n) {
			if hasFW && hasFH {
				return wh{fw, fh}
			}
			kids := flowChildren(doc, n)
			maxX, maxY := 0.0, 0.0
			for _, c := range kids {
				s := preferred(ctx, doc, c, 0, 0, false, false, pforce{})
				maxX = math.Max(maxX, c.Num("x")+s.w)
				maxY = math.Max(maxY, c.Num("y")+s.h)
			}
			inset := borderInset(doc, n)
			w, h := maxX+2*inset, maxY+2*inset
			if hasFW {
				w = fw
			}
			if hasFH {
				h = fh
			}
			return wh{w, h}
		}
		pt, pr, pb, pl := padOf(doc, n)
		gap := gapOf(doc, n)
		kids := flowItems(doc, n)
		lay := n.Obj("layout")
		row := lay.Str("mode") == "row"
		wrap := lay.Bool("wrap")
		sizes := make([]wh, len(kids))
		for i, c := range kids {
			if row {
				sizes[i] = preferred(ctx, doc, c, 0, hintH, false, hasHintH, pforce{})
			} else {
				sizes[i] = preferred(ctx, doc, c, hintW, 0, hasHintW, false, pforce{})
			}
		}
		var baseW, baseH float64
		hasBaseW, hasBaseH := true, true
		switch {
		case fo.hasW:
			baseW = fo.w
		case hasFW:
			baseW = fw
		case sizeKind(n, "width") == "fill" && hasHintW:
			baseW = hintW
		default:
			hasBaseW = false
		}
		switch {
		case fo.hasH:
			baseH = fo.h
		case hasFH:
			baseH = fh
		case sizeKind(n, "height") == "fill" && hasHintH:
			baseH = hintH
		default:
			hasBaseH = false
		}
		availW, availH := math.Max(0, baseW-pl-pr), math.Max(0, baseH-pt-pb)
		mainsOf := func() []float64 {
			out := make([]float64, len(kids))
			for i, c := range kids {
				switch {
				case row && sizeKind(c, "width") == "fill", !row && sizeKind(c, "height") == "fill":
					out[i] = 0
				case row:
					out[i] = sizes[i].w
				default:
					out[i] = sizes[i].h
				}
			}
			return out
		}
		var rowLines [][]int
		if row {
			rowLines = splitLines(mainsOf(), availW, wrap && hasBaseW, gap)
		}
		for i, c := range kids {
			if sizeKind(c, "height") != "hug" || sizeKind(c, "width") != "fill" || !hasBaseW {
				continue
			}
			if c.Str("type") != "text" && !reflows(doc, c) {
				continue
			}
			w := availW
			if row {
				mains := mainsOf()
				var line []int
				for _, l := range rowLines {
					for _, k := range l {
						if k == i {
							line = l
						}
					}
				}
				fixed, fills := 0.0, 0
				for j, k := range line {
					fixed += mains[k]
					if j > 0 {
						fixed += gap
					}
					if sizeKind(kids[k], "width") == "fill" {
						fills++
					}
				}
				w = math.Max(0, availW-fixed) / float64(fills)
			} else if wrap {
				continue
			}
			sizes[i] = wh{sizes[i].w, preferred(ctx, doc, c, w, 0, true, false, pforce{w: w, hasW: true}).h}
		}
		main, cross := 0.0, 0.0
		for i, s := range sizes {
			if row {
				main += s.w
				cross = math.Max(cross, s.h)
			} else {
				main += s.h
				cross = math.Max(cross, s.w)
			}
			if i > 0 {
				main += gap
			}
		}
		if wrap && ((row && hasBaseW) || (!row && hasBaseH)) {
			avail := availH
			if row {
				avail = availW
			}
			cross = 0
			for li, line := range splitLines(mainsOf(), avail, true, gap) {
				m := 0.0
				for _, k := range line {
					if row {
						m = math.Max(m, sizes[k].h)
					} else {
						m = math.Max(m, sizes[k].w)
					}
				}
				cross += m
				if li > 0 {
					cross += gap
				}
			}
		}
		contentW, contentH := cross, main
		if row {
			contentW, contentH = main, cross
		}
		w, h := contentW+pl+pr, contentH+pt+pb
		if hasFW {
			w = fw
		}
		if hasFH {
			h = fh
		}
		if fo.hasW {
			w = fo.w
		}
		if fo.hasH {
			h = fo.h
		}
		return wh{w, h}
	}
	w, h := 0.0, 0.0
	if hasFW {
		w = fw
	}
	if hasFH {
		h = fh
	}
	return wh{w, h}
}

type place struct {
	id              string
	x, y, w, h, rot float64
}

func placeSized(ctx *layoutCtx, doc *Document, n *Node, absX, absY, w, h float64, out *[]place) {
	t := n.Str("type")
	if t == "page" || t == "connector" {
		placeTree(ctx, doc, n.Str("id"), absX, absY, out, 0, 0, false)
		return
	}
	if hasFlow(n) {
		placeFlowFrame(ctx, doc, n, absX, absY, w, h, out)
		return
	}
	if hasGrid(n) {
		placeGridFrame(ctx, doc, n, absX, absY, w, h, out)
		return
	}
	rot := 0.0
	if t != "group" {
		rot = n.Num("rotation")
	}
	*out = append(*out, place{n.Str("id"), absX, absY, w, h, rot})
	if IsContainer(t) {
		inset := borderInset(doc, n)
		for _, c := range n.Strings("children") {
			child := GetNode(doc, c)
			if child == nil {
				continue
			}
			if child.Str("type") == "connector" {
				placeTree(ctx, doc, c, absX, absY, out, 0, 0, false)
				continue
			}
			placeTree(ctx, doc, c, absX+inset+child.Num("x"), absY+inset+child.Num("y"), out, w, h, true)
		}
	}
}

func placeFlowFrame(ctx *layoutCtx, doc *Document, n *Node, absX, absY, frameW, frameH float64, out *[]place) {
	pt, pr, pb, pl := padOf(doc, n)
	*out = append(*out, place{n.Str("id"), absX, absY, frameW, frameH, n.Num("rotation")})
	kids := flowItems(doc, n)
	lay := n.Obj("layout")
	row := lay.Str("mode") == "row"
	innerW := math.Max(0, frameW-pl-pr)
	innerH := math.Max(0, frameH-pt-pb)
	gap := gapOf(doc, n)

	type base struct {
		n                   *Node
		prefW, prefH        float64
		baseW, baseH        float64
		fillMain, fillCross bool
		grow                float64
		reflow              bool
	}
	bases := make([]base, len(kids))
	for i, c := range kids {
		var p wh
		if row {
			p = preferred(ctx, doc, c, 0, innerH, false, true, pforce{})
		} else {
			p = preferred(ctx, doc, c, innerW, 0, true, false, pforce{})
		}
		bw, bh := p.w, p.h
		if f, ok := sizeNum(c, "width"); ok {
			bw = f
		} else if sizeKind(c, "width") == "fill" {
			bw = 0
		}
		if f, ok := sizeNum(c, "height"); ok {
			bh = f
		} else if sizeKind(c, "height") == "fill" {
			bh = 0
		}
		bases[i] = base{
			n: c, prefW: p.w, prefH: p.h, baseW: bw, baseH: bh,
			fillMain:  (row && sizeKind(c, "width") == "fill") || (!row && sizeKind(c, "height") == "fill"),
			fillCross: (row && sizeKind(c, "height") == "fill") || (!row && sizeKind(c, "width") == "fill"),
			grow:      growOf(c, row),
			reflow:    reflows(doc, c),
		}
	}
	mainOf := func(b base) float64 {
		if row {
			return b.baseW
		}
		return b.baseH
	}
	mainInner, crossInner := innerH, innerW
	if row {
		mainInner, crossInner = innerW, innerH
	}
	wrap := lay.Bool("wrap")
	mains := make([]float64, len(bases))
	for i, b := range bases {
		mains[i] = mainOf(b)
	}
	lines := splitLines(mains, mainInner, wrap, gap)
	align := lay.Str("align")
	justify := lay.Str("justify")

	type item struct {
		n    *Node
		w, h float64
	}
	sizeItem := func(b base, fillEach, crossAvail float64, hasCross bool) item {
		w, h := b.baseW, b.baseH
		extra := b.grow * fillEach
		if b.fillMain {
			if row {
				w = fillEach
			} else {
				h = fillEach
			}
		} else if extra != 0 {
			if row {
				w += extra
			} else {
				h += extra
			}
		}
		if b.fillCross {
			switch {
			case !hasCross && row:
				h = b.prefH
			case !hasCross:
				w = b.prefW
			case row:
				h = crossAvail
			default:
				w = crossAvail
			}
		} else if align == "stretch" && hasCross {
			crossHug := (row && sizeKind(b.n, "height") == "hug") || (!row && sizeKind(b.n, "width") == "hug")
			if crossHug {
			} else if row && !sizeNumOk(b.n, "height") {
				h = crossAvail
			} else if !row && !sizeNumOk(b.n, "width") {
				w = crossAvail
			}
		}
		if b.n.Str("type") == "text" {
			var tw float64
			has := false
			if sizeKind(b.n, "width") == "fill" || sizeNumOk(b.n, "width") {
				tw, has = w, true
			}
			t := intrinsicText(ctx, doc, b.n, tw, has)
			if sizeKind(b.n, "width") == "hug" {
				w = t.w
				if row {
					w += extra
				}
			}
			if sizeKind(b.n, "height") == "hug" || !sizeNumOk(b.n, "height") {
				h = t.h
				if !row {
					h += extra
				}
			}
		}
		if b.reflow {
			if sizeKind(b.n, "height") == "hug" {
				h = preferred(ctx, doc, b.n, w, 0, true, false, pforce{w: w, hasW: true}).h
				if !row {
					h += extra
				}
			}
			if sizeKind(b.n, "width") == "hug" && hasFlow(b.n) && b.n.Obj("layout").Str("mode") == "column" {
				w = preferred(ctx, doc, b.n, 0, h, false, true, pforce{h: h, hasH: true}).w
				if row {
					w += extra
				}
			}
		}
		return item{b.n, math.Max(0, w), math.Max(0, h)}
	}

	type lineT struct {
		members  []base
		fillEach float64
	}
	lineItems := make([]lineT, len(lines))
	for li, idx := range lines {
		members := make([]base, len(idx))
		fixed := 0.0
		weight := 0.0
		for j, i := range idx {
			members[j] = bases[i]
			fixed += mainOf(bases[i])
			if j > 0 {
				fixed += gap
			}
			if bases[i].fillMain {
				weight++
			} else {
				weight += bases[i].grow
			}
		}
		fillEach := 0.0
		if weight > 0 {
			fillEach = math.Max(0, mainInner-fixed) * math.Min(1, weight) / weight
		}
		lineItems[li] = lineT{members, fillEach}
	}

	lineCross := make([]float64, len(lineItems))
	for li := range lineCross {
		lineCross[li] = crossInner
	}
	if wrap {
		sum := 0.0
		for li, l := range lineItems {
			m := 0.0
			for _, b := range l.members {
				it := sizeItem(b, l.fillEach, 0, false)
				if row {
					m = math.Max(m, it.h)
				} else {
					m = math.Max(m, it.w)
				}
			}
			lineCross[li] = m
			sum += m
		}
		if len(lineCross) > 0 {
			extra := crossInner - (sum + gap*float64(len(lineCross)-1))
			if extra > 0 {
				for li := range lineCross {
					lineCross[li] += extra / float64(len(lineCross))
				}
			}
		}
	}

	crossCursor := 0.0
	for li, l := range lineItems {
		placed := make([]item, len(l.members))
		totalMain := 0.0
		for i, b := range l.members {
			placed[i] = sizeItem(b, l.fillEach, lineCross[li], true)
			if row {
				totalMain += placed[i].w
			} else {
				totalMain += placed[i].h
			}
			if i > 0 {
				totalMain += gap
			}
		}
		spare := mainInner - totalMain
		main0 := 0.0
		if justify == "center" {
			main0 = spare / 2
		} else if justify == "end" {
			main0 = spare
		}
		betweenGap := gap
		if justify == "between" && len(placed) > 1 {
			betweenGap = gap + math.Max(0, spare)/float64(len(placed)-1)
		}
		cursor := main0
		for _, p := range placed {
			cross := 0.0
			crossSpare := lineCross[li] - p.w
			if row {
				crossSpare = lineCross[li] - p.h
			}
			if align == "center" {
				cross = crossSpare / 2
			} else if align == "end" {
				cross = crossSpare
			}
			cross += crossCursor
			var lx, ly float64
			if row {
				lx, ly = pl+cursor, pt+cross
			} else {
				lx, ly = pl+cross, pt+cursor
			}
			placeSized(ctx, doc, p.n, absX+lx, absY+ly, p.w, p.h, out)
			step := p.h
			if row {
				step = p.w
			}
			cursor += step + betweenGap
		}
		crossCursor += lineCross[li] + gap
	}
	for _, c := range n.Strings("children") {
		child := GetNode(doc, c)
		if child == nil || child.Str("type") == "connector" || child.Str("type") == "page" {
			continue
		}
		if (child.Has("visible") && !child.Bool("visible")) || variantHidden(doc, child) {
			continue
		}
		if !ignoresLayout(child) {
			continue
		}
		placeTree(ctx, doc, c, absX+borderInset(doc, n)+child.Num("x"), absY+borderInset(doc, n)+child.Num("y"), out, frameW, frameH, true)
	}
	for _, c := range n.Strings("children") {
		if child := GetNode(doc, c); child != nil && child.Str("type") == "connector" {
			placeTree(ctx, doc, c, absX, absY, out, 0, 0, false)
		}
	}
}

func growOf(c *Node, row bool) float64 {
	key := "height"
	if row {
		key = "width"
	}
	if sizeKind(c, key) == "fill" {
		return 0
	}
	return c.Num("layoutGrow")
}

func sizeNumOk(n *Node, key string) bool {
	_, ok := sizeNum(n, key)
	return ok
}

func placeTree(ctx *layoutCtx, doc *Document, id string, absX, absY float64, out *[]place, parentW, parentH float64, hasParent bool) {
	n := GetNode(doc, id)
	if n == nil {
		return
	}
	if n.Str("type") == "sprite_layer" {
		return
	}
	if n.Str("type") == "page" {
		for _, c := range n.Strings("children") {
			placeTree(ctx, doc, c, 0, 0, out, 0, 0, false)
		}
		return
	}
	if n.Str("type") == "connector" {
		*out = append(*out, place{id, absX + n.Num("x"), absY + n.Num("y"), numOr0(n, "width"), numOr0(n, "height"), 0})
		return
	}
	if hasFlow(n) || hasGrid(n) {
		pref := preferred(ctx, doc, n, parentW, parentH, hasParent, hasParent, pforce{})
		frameW, frameH := pref.w, pref.h
		if f, ok := sizeNum(n, "width"); ok {
			frameW = f
		} else if sizeKind(n, "width") == "fill" && hasParent {
			frameW = parentW
		}
		if f, ok := sizeNum(n, "height"); ok {
			frameH = f
		} else if sizeKind(n, "height") == "fill" && hasParent {
			frameH = parentH
		}
		if hasGrid(n) {
			placeGridFrame(ctx, doc, n, absX, absY, frameW, frameH, out)
		} else {
			placeFlowFrame(ctx, doc, n, absX, absY, frameW, frameH, out)
		}
		return
	}
	pref := preferred(ctx, doc, n, parentW, parentH, hasParent, hasParent, pforce{})
	w, h := pref.w, pref.h
	if f, ok := sizeNum(n, "width"); ok {
		w = f
	} else if sizeKind(n, "width") == "fill" && hasParent {
		w = parentW
	}
	if f, ok := sizeNum(n, "height"); ok {
		h = f
	} else if sizeKind(n, "height") == "fill" && hasParent {
		h = parentH
	}
	if n.Str("type") == "text" {
		var maxW float64
		has := false
		if f, ok := sizeNum(n, "width"); ok {
			maxW, has = f, true
		} else if hasParent {
			maxW, has = parentW, true
		}
		t := intrinsicText(ctx, doc, n, maxW, has)
		if sizeKind(n, "width") == "hug" {
			w = t.w
		}
		if sizeKind(n, "height") == "hug" {
			h = t.h
		}
	}
	rot := 0.0
	if n.Str("type") != "group" {
		rot = n.Num("rotation")
	}
	*out = append(*out, place{id, absX, absY, w, h, rot})
	if IsContainer(n.Str("type")) {
		inset := borderInset(doc, n)
		for _, c := range n.Strings("children") {
			child := GetNode(doc, c)
			if child == nil {
				continue
			}
			if child.Str("type") == "connector" {
				placeTree(ctx, doc, c, absX, absY, out, 0, 0, false)
				continue
			}
			placeTree(ctx, doc, c, absX+inset+child.Num("x"), absY+inset+child.Num("y"), out, 0, 0, false)
		}
	}
}

func subtreeIds(doc *Document, rootID string) map[string]bool {
	out := map[string]bool{rootID: true}
	var walk func(string)
	walk = func(id string) {
		n := GetNode(doc, id)
		if n == nil || !IsContainer(n.Str("type")) {
			return
		}
		for _, c := range n.Strings("children") {
			out[c] = true
			walk(c)
		}
	}
	walk(rootID)
	return out
}

func pageIdOf(doc *Document, id string) string {
	cur := GetNode(doc, id)
	for cur != nil {
		if cur.Str("type") == "page" {
			return cur.Str("id")
		}
		pid := cur.Str("parentId")
		if pid == "" {
			break
		}
		cur = GetNode(doc, pid)
	}
	if p := FirstPage(doc); p != nil {
		return p.Str("id")
	}
	return ""
}

type LayoutOptions struct {
	RootID string
	IDs    []string
	Fonts  FontSet
}

func Layout(rawDoc *Document, opts LayoutOptions) (map[string]LayoutBox, error) {
	doc := ResolveResponsiveDoc(rawDoc)
	if opts.RootID != "" && GetNode(doc, opts.RootID) == nil {
		return nil, fmt.Errorf(`node "%s" does not exist`, opts.RootID)
	}
	ctx := newLayoutCtx(opts.Fonts)
	var placed []place
	var pageIDs []string
	seen := map[string]bool{}
	addPage := func(id string) {
		if !seen[id] {
			seen[id] = true
			pageIDs = append(pageIDs, id)
		}
	}
	pageOf := func(id string) string {
		if n := GetNode(doc, id); n != nil && n.Str("type") == "page" {
			return id
		}
		return pageIdOf(doc, id)
	}
	if opts.RootID != "" {
		addPage(pageOf(opts.RootID))
	} else {
		for _, id := range opts.IDs {
			if GetNode(doc, id) != nil {
				addPage(pageOf(id))
			}
		}
	}
	if len(pageIDs) == 0 {
		first := ""
		if p := FirstPage(doc); p != nil {
			first = p.Str("id")
		}
		addPage(first)
	}
	for _, pageID := range pageIDs {
		roots, err := PageRoots(doc, pageID)
		if err != nil {
			return nil, err
		}
		for _, id := range roots {
			n := GetNode(doc, id)
			if n == nil || n.Str("type") == "page" {
				continue
			}
			placeTree(ctx, doc, id, n.Num("x"), n.Num("y"), &placed, 0, 0, false)
		}
	}

	var keep map[string]bool
	if opts.RootID != "" {
		keep = subtreeIds(doc, opts.RootID)
	}
	if len(opts.IDs) > 0 {
		ids := map[string]bool{}
		for _, id := range opts.IDs {
			ids[id] = true
		}
		if keep == nil {
			keep = ids
		} else {
			for id := range keep {
				if !ids[id] {
					delete(keep, id)
				}
			}
		}
	}

	var byID map[string]place
	perspOf := func(id string) *PerspectiveOrigin {
		n := GetNode(doc, id)
		if n == nil {
			return nil
		}
		for pid := n.Str("parentId"); pid != ""; {
			anc := GetNode(doc, pid)
			if anc == nil {
				break
			}
			if anc.Str("type") == "frame" && anc.Num("perspective") > 0 {
				if byID == nil {
					byID = make(map[string]place, len(placed))
					for _, item := range placed {
						byID[item.id] = item
					}
				}
				if ap, ok := byID[anc.Str("id")]; ok {
					return &PerspectiveOrigin{
						D:  anc.Num("perspective"),
						CX: Round4(ap.x + ap.w/2),
						CY: Round4(ap.y + ap.h/2),
					}
				}
				return nil
			}
			pid = anc.Str("parentId")
		}
		return nil
	}

	out := map[string]LayoutBox{}
	for _, p := range placed {
		if keep != nil && !keep[p.id] {
			continue
		}
		var rx, ry, tz float64
		var persp *PerspectiveOrigin
		if n := GetNode(doc, p.id); n != nil {
			rx, ry, tz = n.Num("rotateX"), n.Num("rotateY"), n.Num("translateZ")
			if rx != 0 || ry != 0 || tz != 0 {
				persp = perspOf(p.id)
			}
		}
		out[p.id] = boxAt3D(p.x, p.y, p.w, p.h, p.rot, rx, ry, tz, persp)
	}
	return out, nil
}

func LayoutBoxJSON(b LayoutBox) *jsonv.Object {
	corners := make([]any, 4)
	for i, c := range b.Corners {
		corners[i] = jsonv.NewObject("x", c.X, "y", c.Y)
	}
	return jsonv.NewObject(
		"x", b.X, "y", b.Y, "width", b.Width, "height", b.Height,
		"origin", jsonv.NewObject("x", b.Origin.X, "y", b.Origin.Y),
		"corners", corners,
	)
}
