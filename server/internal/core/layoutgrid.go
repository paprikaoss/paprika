package core

import (
	"math"
	"sort"
	"strconv"
	"strings"
)

type gridTrack struct {
	kind string
	size float64
	fr   float64
}

func gridTrackOf(doc *Document, v any, mode string) gridTrack {
	if s, ok := v.(string); ok {
		if s == "hug" {
			return gridTrack{kind: "hug"}
		}
		if !strings.HasPrefix(s, "$") && strings.HasSuffix(s, "fr") {
			f, _ := strconv.ParseFloat(strings.TrimSuffix(s, "fr"), 64)
			return gridTrack{kind: "fr", fr: f}
		}
	}
	size := 0.0
	if f, ok := ResolveLength(doc, v, mode); ok {
		size = f
	}
	return gridTrack{kind: "fixed", size: math.Max(0, size)}
}

func hasGrid(n *Node) bool {
	if n.Str("type") != "frame" {
		return false
	}
	lay := n.Obj("layout")
	return lay != nil && lay.Str("mode") == "grid"
}

type gridCell struct {
	n                          *Node
	col, row, colSpan, rowSpan int
}

type gridSpec struct {
	n                *Node
	col, row         int
	hasCol, hasRow   bool
	colSpan, rowSpan int
}

func gridPlaceOf(n *Node, key string) (start int, hasStart bool, span int) {
	span = 1
	p := n.Obj(key)
	if p == nil {
		return
	}
	if v, ok := p.Get("start"); ok {
		start, hasStart = int(v.(float64))-1, true
	}
	if v, ok := p.Get("span"); ok {
		span = int(v.(float64))
	}
	return
}

func gridCells(items []*Node, explicitCols int) ([]gridCell, int, int) {
	var taken [][]bool
	free := func(r, c, rs, cs int) bool {
		for i := r; i < r+rs; i++ {
			if i >= len(taken) {
				continue
			}
			for j := c; j < c+cs; j++ {
				if j < len(taken[i]) && taken[i][j] {
					return false
				}
			}
		}
		return true
	}
	take := func(r, c, rs, cs int) {
		for i := r; i < r+rs; i++ {
			for len(taken) <= i {
				taken = append(taken, nil)
			}
			for len(taken[i]) < c+cs {
				taken[i] = append(taken[i], false)
			}
			for j := c; j < c+cs; j++ {
				taken[i][j] = true
			}
		}
	}
	specs := make([]gridSpec, len(items))
	for i, n := range items {
		col, hasCol, colSpan := gridPlaceOf(n, "gridColumn")
		row, hasRow, rowSpan := gridPlaceOf(n, "gridRow")
		specs[i] = gridSpec{n, col, row, hasCol, hasRow, colSpan, rowSpan}
	}
	cells := make([]gridCell, len(items))
	placed := make([]bool, len(items))
	put := func(i, row, col int) {
		s := specs[i]
		take(row, col, s.rowSpan, s.colSpan)
		cells[i] = gridCell{s.n, col, row, s.colSpan, s.rowSpan}
		placed[i] = true
	}
	for i, s := range specs {
		if s.hasCol && s.hasRow {
			put(i, s.row, s.col)
		}
	}
	rowCursor := map[int]int{}
	for i, s := range specs {
		if !s.hasRow || s.hasCol {
			continue
		}
		c := rowCursor[s.row]
		for !free(s.row, c, s.rowSpan, s.colSpan) {
			c++
		}
		put(i, s.row, c)
		rowCursor[s.row] = c + s.colSpan
	}
	cols := explicitCols
	for i, s := range specs {
		switch {
		case placed[i]:
			cols = max(cols, cells[i].col+cells[i].colSpan)
		case s.hasCol:
			cols = max(cols, s.col+s.colSpan)
		default:
			cols = max(cols, s.colSpan)
		}
	}
	cr, cc := 0, 0
	for i, s := range specs {
		if placed[i] {
			continue
		}
		if s.hasCol {
			if s.col < cc {
				cr++
			}
			cc = s.col
			for !free(cr, cc, s.rowSpan, s.colSpan) {
				cr++
			}
			put(i, cr, cc)
			continue
		}
		for {
			for cc+s.colSpan <= cols && !free(cr, cc, s.rowSpan, s.colSpan) {
				cc++
			}
			if cc+s.colSpan <= cols {
				break
			}
			cr++
			cc = 0
		}
		put(i, cr, cc)
	}
	rows := 0
	for _, c := range cells {
		rows = max(rows, c.row+c.rowSpan)
	}
	return cells, cols, rows
}

type gridContribution struct {
	start, span int
	size        float64
}

type trackState struct {
	t                  gridTrack
	base, limit        float64
	infinitelyGrowable bool
}

func distributeSpace(space float64, affected []*trackState, sizeOf, limitOf func(*trackState) float64) []float64 {
	inc := make([]float64, len(affected))
	left := space
	open := make([]int, len(affected))
	for i := range open {
		open[i] = i
	}
	for left > lineEps && len(open) > 0 {
		share := left / float64(len(open))
		var next []int
		used := 0.0
		for _, i := range open {
			room := limitOf(affected[i]) - sizeOf(affected[i]) - inc[i]
			if room <= share {
				add := math.Max(0, room)
				inc[i] += add
				used += add
			} else {
				inc[i] += share
				used += share
				next = append(next, i)
			}
		}
		left -= used
		if len(next) == len(open) {
			break
		}
		open = next
	}
	if left > lineEps && len(affected) > 0 {
		for i := range inc {
			inc[i] += left / float64(len(affected))
		}
	}
	return inc
}

func sizeTracks(tracks []gridTrack, gap float64, avail float64, hasAvail bool, items []gridContribution) []float64 {
	inf := math.Inf(1)
	ts := make([]*trackState, len(tracks))
	for i, t := range tracks {
		if t.kind == "fixed" {
			ts[i] = &trackState{t: t, base: t.size, limit: t.size}
		} else {
			ts[i] = &trackState{t: t, base: 0, limit: inf}
		}
	}
	spanned := func(it gridContribution) []*trackState { return ts[it.start : it.start+it.span] }
	crossesFr := func(it gridContribution) bool {
		for _, s := range spanned(it) {
			if s.t.kind == "fr" {
				return true
			}
		}
		return false
	}
	var intrinsic []gridContribution
	for _, it := range items {
		if !crossesFr(it) {
			intrinsic = append(intrinsic, it)
		}
	}
	for _, it := range intrinsic {
		if it.span != 1 {
			continue
		}
		s := ts[it.start]
		if s.t.kind != "hug" {
			continue
		}
		s.base = math.Max(s.base, it.size)
		if math.IsInf(s.limit, 1) {
			s.limit = it.size
		} else {
			s.limit = math.Max(s.limit, it.size)
		}
	}
	fixLimits := func() {
		for _, s := range ts {
			if s.limit < s.base {
				s.limit = s.base
			}
		}
	}
	fixLimits()
	spanSet := map[int]bool{}
	for _, it := range intrinsic {
		if it.span > 1 {
			spanSet[it.span] = true
		}
	}
	spans := make([]int, 0, len(spanSet))
	for k := range spanSet {
		spans = append(spans, k)
	}
	sort.Ints(spans)
	for _, span := range spans {
		pass := func(growLimits bool) {
			planned := map[*trackState]float64{}
			var order []*trackState
			for _, it := range intrinsic {
				if it.span != span {
					continue
				}
				var affected []*trackState
				for _, s := range spanned(it) {
					if s.t.kind == "hug" {
						affected = append(affected, s)
					}
				}
				if len(affected) == 0 {
					continue
				}
				sizeOf := func(s *trackState) float64 {
					if growLimits {
						if math.IsInf(s.limit, 1) {
							return s.base
						}
						return s.limit
					}
					return s.base
				}
				sum := 0.0
				for _, s := range spanned(it) {
					sum += sizeOf(s)
				}
				space := math.Max(0, it.size-sum-gap*float64(it.span-1))
				limitOf := func(s *trackState) float64 {
					if growLimits && (math.IsInf(s.limit, 1) || s.infinitelyGrowable) {
						return inf
					}
					return s.limit
				}
				inc := distributeSpace(space, affected, sizeOf, limitOf)
				for i, s := range affected {
					if _, seen := planned[s]; !seen {
						order = append(order, s)
					}
					planned[s] = math.Max(planned[s], inc[i])
				}
			}
			for _, s := range order {
				add := planned[s]
				switch {
				case !growLimits:
					s.base += add
				case math.IsInf(s.limit, 1):
					s.limit = s.base + add
					s.infinitelyGrowable = true
				default:
					s.limit += add
				}
			}
			fixLimits()
		}
		pass(false)
		pass(true)
		pass(true)
	}
	for _, s := range ts {
		if math.IsInf(s.limit, 1) {
			s.limit = s.base
		}
	}
	gaps := gap * float64(max(0, len(ts)-1))
	if !hasAvail {
		for _, s := range ts {
			s.base = s.limit
		}
	} else {
		sum := 0.0
		for _, s := range ts {
			sum += s.base
		}
		if free := avail - gaps - sum; free > 0 {
			inc := distributeSpace(free, ts, func(s *trackState) float64 { return s.base }, func(s *trackState) float64 { return s.limit })
			for i, s := range ts {
				s.base += math.Min(inc[i], math.Max(0, s.limit-s.base))
			}
		}
	}
	hasFr := false
	for _, s := range ts {
		if s.t.kind == "fr" {
			hasFr = true
		}
	}
	if hasFr {
		frSize := func(list []*trackState, space float64) float64 {
			fixed, sum := 0.0, 0.0
			for _, s := range list {
				if s.t.kind == "fr" {
					sum += s.t.fr
				} else {
					fixed += s.base
				}
			}
			return (space - fixed) / math.Max(1, sum)
		}
		fraction := 0.0
		if hasAvail {
			fraction = frSize(ts, avail-gaps)
		} else {
			for _, it := range items {
				if !crossesFr(it) {
					continue
				}
				fraction = math.Max(fraction, frSize(spanned(it), it.size-gap*float64(it.span-1)))
			}
		}
		for _, s := range ts {
			if s.t.kind == "fr" {
				s.base = math.Max(s.base, fraction*s.t.fr)
			}
		}
	}
	out := make([]float64, len(ts))
	for i, s := range ts {
		out[i] = s.base
	}
	return out
}

type gridSizesT struct {
	cells          []gridCell
	cols, rows     []float64
	colGap, rowGap float64
	width, height  float64
}

func gridItemWidth(ctx *layoutCtx, doc *Document, c *Node, areaW float64) float64 {
	if f, ok := sizeNum(c, "width"); ok {
		return f
	}
	if sizeKind(c, "width") == "fill" {
		return areaW
	}
	if c.Str("type") == "text" {
		return intrinsicText(ctx, doc, c, 0, false).w
	}
	return preferred(ctx, doc, c, 0, 0, false, false, pforce{}).w
}

func gridItemHeight(ctx *layoutCtx, doc *Document, c *Node, w, areaH float64, hasArea bool) float64 {
	if f, ok := sizeNum(c, "height"); ok {
		return f
	}
	if sizeKind(c, "height") == "fill" && hasArea {
		return areaH
	}
	if c.Str("type") == "text" {
		return intrinsicText(ctx, doc, c, w, true).h
	}
	return preferred(ctx, doc, c, w, 0, true, false, pforce{w: w, hasW: true}).h
}

func gridColumnContribution(ctx *layoutCtx, doc *Document, c *Node) float64 {
	if f, ok := sizeNum(c, "width"); ok {
		return f
	}
	if c.Str("type") == "text" {
		return intrinsicText(ctx, doc, c, 0, false).w
	}
	return preferred(ctx, doc, c, 0, 0, false, false, pforce{}).w
}

func spanSize(sizes []float64, start, span int, gap float64) float64 {
	sum := 0.0
	for _, v := range sizes[start : start+span] {
		sum += v
	}
	return sum + gap*float64(span-1)
}

func trackTotal(sizes []float64, gap float64) float64 {
	sum := 0.0
	for _, v := range sizes {
		sum += v
	}
	return sum + gap*float64(max(0, len(sizes)-1))
}

func gridSizes(ctx *layoutCtx, doc *Document, n *Node, availW float64, hasW bool, availH float64, hasH bool) gridSizesT {
	mode := ModeOf(doc, n)
	l := n.Obj("layout")
	gap := gapOf(doc, n)
	gapOr := func(key string) float64 {
		v, ok := l.Get(key)
		if !ok {
			return gap
		}
		if f, ok := ResolveLength(doc, v, mode); ok {
			return f
		}
		return 0
	}
	colGap, rowGap := gapOr("columnGap"), gapOr("rowGap")
	listOf := func(key string, fallback []any) []gridTrack {
		v, ok := l.Get(key)
		list, _ := v.([]any)
		if !ok {
			list = fallback
		}
		out := make([]gridTrack, len(list))
		for i, t := range list {
			out[i] = gridTrackOf(doc, t, mode)
		}
		return out
	}
	explicitCols := listOf("columns", []any{"1fr"})
	explicitRows := listOf("rows", nil)
	cells, nCols, nRows := gridCells(flowItems(doc, n), len(explicitCols))
	colTracks := make([]gridTrack, nCols)
	for i := range colTracks {
		if i < len(explicitCols) {
			colTracks[i] = explicitCols[i]
		} else {
			colTracks[i] = gridTrack{kind: "hug"}
		}
	}
	rowTracks := make([]gridTrack, max(nRows, len(explicitRows)))
	for i := range rowTracks {
		if i < len(explicitRows) {
			rowTracks[i] = explicitRows[i]
		} else {
			rowTracks[i] = gridTrack{kind: "hug"}
		}
	}
	colItems := make([]gridContribution, len(cells))
	for i, c := range cells {
		colItems[i] = gridContribution{c.col, c.colSpan, gridColumnContribution(ctx, doc, c.n)}
	}
	cols := sizeTracks(colTracks, colGap, availW, hasW, colItems)
	rowItems := make([]gridContribution, len(cells))
	for i, c := range cells {
		w := gridItemWidth(ctx, doc, c.n, spanSize(cols, c.col, c.colSpan, colGap))
		rowItems[i] = gridContribution{c.row, c.rowSpan, gridItemHeight(ctx, doc, c.n, w, 0, false)}
	}
	rows := sizeTracks(rowTracks, rowGap, availH, hasH, rowItems)
	return gridSizesT{cells, cols, rows, colGap, rowGap, trackTotal(cols, colGap), trackTotal(rows, rowGap)}
}

func gridPreferred(ctx *layoutCtx, doc *Document, n *Node, hintW, hintH float64, hasHintW, hasHintH bool, fo pforce) wh {
	pt, pr, pb, pl := padOf(doc, n)
	fw, hasFW := sizeNum(n, "width")
	fh, hasFH := sizeNum(n, "height")
	baseW, hasBaseW := 0.0, true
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
	baseH, hasBaseH := 0.0, true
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
	g := gridSizes(ctx, doc, n, math.Max(0, baseW-pl-pr), hasBaseW, math.Max(0, baseH-pt-pb), hasBaseH)
	w, h := g.width+pl+pr, g.height+pt+pb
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

func placeGridFrame(ctx *layoutCtx, doc *Document, n *Node, absX, absY, frameW, frameH float64, out *[]place) {
	pt, pr, pb, pl := padOf(doc, n)
	*out = append(*out, place{n.Str("id"), absX, absY, frameW, frameH, n.Num("rotation")})
	innerW := math.Max(0, frameW-pl-pr)
	innerH := math.Max(0, frameH-pt-pb)
	definiteH := sizeNumOk(n, "height") || sizeKind(n, "height") == "fill"
	g := gridSizes(ctx, doc, n, innerW, true, innerH, definiteH)
	lay := n.Obj("layout")
	spare := innerW - g.width
	x0, colGap := 0.0, g.colGap
	switch lay.Str("justify") {
	case "center":
		x0 = spare / 2
	case "end":
		x0 = spare
	case "between":
		if len(g.cols) > 1 && spare > 0 {
			colGap += spare / float64(len(g.cols)-1)
		}
	}
	starts := func(sizes []float64, g0, gp float64) []float64 {
		res := make([]float64, len(sizes))
		cur := g0
		for i, v := range sizes {
			res[i] = cur
			cur += v + gp
		}
		return res
	}
	colX := starts(g.cols, x0, colGap)
	rowY := starts(g.rows, 0, g.rowGap)
	align := lay.Str("align")
	offset := func(spareCell float64) float64 {
		switch align {
		case "center":
			return spareCell / 2
		case "end":
			return spareCell
		}
		return 0
	}
	for _, c := range g.cells {
		areaW := spanSize(g.cols, c.col, c.colSpan, colGap)
		areaH := spanSize(g.rows, c.row, c.rowSpan, g.rowGap)
		w := math.Max(0, gridItemWidth(ctx, doc, c.n, areaW))
		h := math.Max(0, gridItemHeight(ctx, doc, c.n, w, areaH, true))
		x := pl + colX[c.col]
		if sizeKind(c.n, "width") != "fill" {
			x += offset(areaW - w)
		}
		y := pt + rowY[c.row]
		if sizeKind(c.n, "height") != "fill" {
			y += offset(areaH - h)
		}
		placeSized(ctx, doc, c.n, absX+x, absY+y, w, h, out)
	}
	for _, c := range n.Strings("children") {
		child := GetNode(doc, c)
		if child == nil || child.Str("type") == "connector" || child.Str("type") == "page" {
			continue
		}
		if (child.Has("visible") && !child.Bool("visible")) || variantHidden(doc, child) || !ignoresLayout(child) {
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
