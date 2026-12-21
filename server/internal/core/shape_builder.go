package core

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	sbEPS            = 1e-6
	minRegionArea    = 0.5
	maxBuilderInputs = 12
)

type ShapeBuilderRegion struct {
	Index   int
	D       string
	X, Y    float64
	W, H    float64
	Area    float64
	CX, CY  float64
	Sources []string
}

func (r ShapeBuilderRegion) toJSON() *jsonv.Object {
	return jsonv.NewObject(
		"index", float64(r.Index),
		"d", r.D,
		"bbox", jsonv.NewObject("x", r.X, "y", r.Y, "width", r.W, "height", r.H),
		"area", r.Area,
		"centroid", jsonv.NewObject("x", r.CX, "y", r.CY),
		"sources", jsonv.FromGo(r.Sources),
	)
}

type ShapeBuilderInspectResult struct {
	Regions []ShapeBuilderRegion
	Total   int
}

func (r *ShapeBuilderInspectResult) ToJSON() *jsonv.Object {
	arr := make([]any, len(r.Regions))
	for i, reg := range r.Regions {
		arr[i] = reg.toJSON()
	}
	return jsonv.NewObject("regions", arr, "total", float64(r.Total))
}

type ShapeBuilderPlan struct {
	Ops     []any
	Created []string
	Regions []ShapeBuilderRegion
}

type internalBuilderRegion struct {
	poly    boolPoly
	sources []string
	x, y    float64
	w, h    float64
	area    float64
	cx, cy  float64
	d       string
}

func sbSamePt(a, b Point) bool {
	return math.Abs(a.X-b.X) <= sbEPS && math.Abs(a.Y-b.Y) <= sbEPS
}

func sbPtKey(p Point) string {
	x, y := p.X, p.Y
	if x == 0 {
		x = 0
	}
	if y == 0 {
		y = 0
	}
	return jsonv.FormatNumber(x) + "," + jsonv.FormatNumber(y)
}

func sbPointOnSegmentInterior(p, a, b Point) (float64, bool) {
	dx := b.X - a.X
	dy := b.Y - a.Y
	len2 := dx*dx + dy*dy
	if len2 < sbEPS*sbEPS {
		return 0, false
	}
	cr := math.Abs(crossXY(dx, dy, p.X-a.X, p.Y-a.Y))
	if cr > sbEPS*math.Sqrt(len2) {
		return 0, false
	}
	t := ((p.X-a.X)*dx + (p.Y-a.Y)*dy) / len2
	if t <= sbEPS || t >= 1-sbEPS {
		return 0, false
	}
	return t, true
}

func sbSegCross(a1, a2, b1, b2 Point) (Point, bool) {
	dax := a2.X - a1.X
	day := a2.Y - a1.Y
	dbx := b2.X - b1.X
	dby := b2.Y - b1.Y
	den := crossXY(dax, day, dbx, dby)
	if math.Abs(den) < sbEPS {
		return Point{}, false
	}
	t := crossXY(b1.X-a1.X, b1.Y-a1.Y, dbx, dby) / den
	u := crossXY(b1.X-a1.X, b1.Y-a1.Y, dax, day) / den
	if t < -sbEPS || t > 1+sbEPS || u < -sbEPS || u > 1+sbEPS {
		return Point{}, false
	}
	return Point{Round4(a1.X + t*dax), Round4(a1.Y + t*day)}, true
}

func sbInteriorPoint(poly boolPoly) Point {
	rings := make([]boolRing, 0, 1+len(poly.Holes))
	rings = append(rings, poly.Outer)
	rings = append(rings, poly.Holes...)
	var ys []float64
	for _, r := range rings {
		for _, p := range r {
			ys = append(ys, p.Y)
		}
	}
	sort.Float64s(ys)
	var uniqueY []float64
	for _, y := range ys {
		if len(uniqueY) == 0 || y-uniqueY[len(uniqueY)-1] > 1e-4 {
			uniqueY = append(uniqueY, y)
		}
	}
	for i := 0; i < len(uniqueY)-1; i++ {
		yMid := (uniqueY[i] + uniqueY[i+1]) / 2
		var xs []float64
		for _, r := range rings {
			n := len(r)
			for k := range n {
				a := r[k]
				b := r[(k+1)%n]
				if (a.Y <= yMid && b.Y > yMid) || (b.Y <= yMid && a.Y > yMid) {
					xs = append(xs, a.X+(yMid-a.Y)*(b.X-a.X)/(b.Y-a.Y))
				}
			}
		}
		sort.Float64s(xs)
		for k := 0; k+1 < len(xs); k += 2 {
			if xs[k+1]-xs[k] > 1e-4 {
				cand := Point{(xs[k] + xs[k+1]) / 2, yMid}
				if pointInPoly(cand, poly) {
					return cand
				}
			}
		}
	}
	return poly.Outer[0]
}

func polySignedArea(poly boolPoly) float64 {
	total := math.Abs(ringArea(poly.Outer))
	for _, h := range poly.Holes {
		total -= math.Abs(ringArea(h))
	}
	if total < 0 {
		return 0
	}
	return total
}

func ringCentroid(ring boolRing) (float64, float64) {
	a2, cx, cy := 0.0, 0.0, 0.0
	n := len(ring)
	for i := range n {
		p := ring[i]
		q := ring[(i+1)%n]
		c := p.X*q.Y - q.X*p.Y
		a2 += c
		cx += (p.X + q.X) * c
		cy += (p.Y + q.Y) * c
	}
	if math.Abs(a2) < 1e-6 {
		sx, sy := 0.0, 0.0
		for _, p := range ring {
			sx += p.X
			sy += p.Y
		}
		denom := float64(max(1, n))
		return Round4(sx / denom), Round4(sy / denom)
	}
	return Round4(cx / (3 * a2)), Round4(cy / (3 * a2))
}

type sbEdge struct{ a, b Point }

func buildPlanarEdges(geoms []boolMulti) []sbEdge {
	var raw []sbEdge
	addRing := func(r boolRing) {
		n := len(r)
		for i := range n {
			a := Point{Round4(r[i].X), Round4(r[i].Y)}
			b := Point{Round4(r[(i+1)%n].X), Round4(r[(i+1)%n].Y)}
			if !sbSamePt(a, b) {
				raw = append(raw, sbEdge{a, b})
			}
		}
	}
	for _, g := range geoms {
		for _, poly := range g {
			addRing(poly.Outer)
			for _, h := range poly.Holes {
				addRing(h)
			}
		}
	}

	type cut struct {
		t float64
		p Point
	}
	var split []sbEdge
	for i, e := range raw {
		var cuts []cut
		for j, o := range raw {
			if i == j {
				continue
			}
			if p, ok := sbSegCross(e.a, e.b, o.a, o.b); ok && !sbSamePt(p, e.a) && !sbSamePt(p, e.b) {
				var t float64
				if math.Abs(e.b.X-e.a.X) >= math.Abs(e.b.Y-e.a.Y) {
					denom := e.b.X - e.a.X
					if denom == 0 {
						denom = 1
					}
					t = (p.X - e.a.X) / denom
				} else {
					denom := e.b.Y - e.a.Y
					if denom == 0 {
						denom = 1
					}
					t = (p.Y - e.a.Y) / denom
				}
				cuts = append(cuts, cut{t, p})
			} else {
				if ta, ok := sbPointOnSegmentInterior(o.a, e.a, e.b); ok {
					cuts = append(cuts, cut{ta, o.a})
				}
				if tb, ok := sbPointOnSegmentInterior(o.b, e.a, e.b); ok {
					cuts = append(cuts, cut{tb, o.b})
				}
			}
		}
		sort.SliceStable(cuts, func(a, b int) bool { return cuts[a].t < cuts[b].t })
		prev := e.a
		for _, c := range cuts {
			if sbSamePt(prev, c.p) {
				continue
			}
			split = append(split, sbEdge{prev, c.p})
			prev = c.p
		}
		if !sbSamePt(prev, e.b) {
			split = append(split, sbEdge{prev, e.b})
		}
	}

	seen := map[string]bool{}
	var unique []sbEdge
	for _, s := range split {
		ka, kb := sbPtKey(s.a), sbPtKey(s.b)
		if ka == kb {
			continue
		}
		key := ka + "|" + kb
		if kb < ka {
			key = kb + "|" + ka
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		unique = append(unique, s)
	}
	return unique
}

func extractMinimalFaces(edges []sbEdge) []boolRing {
	type he struct {
		id     int
		u, v   Point
		uk, vk string
		ang    float64
		twin   int
		used   bool
	}
	hes := make([]he, 0, len(edges)*2)
	out := map[string][]int{}
	for _, e := range edges {
		uk, vk := sbPtKey(e.a), sbPtKey(e.b)
		id0 := len(hes)
		id1 := id0 + 1
		hes = append(hes,
			he{id: id0, u: e.a, v: e.b, uk: uk, vk: vk, ang: math.Atan2(e.b.Y-e.a.Y, e.b.X-e.a.X), twin: id1},
			he{id: id1, u: e.b, v: e.a, uk: vk, vk: uk, ang: math.Atan2(e.a.Y-e.b.Y, e.a.X-e.b.X), twin: id0},
		)
		out[uk] = append(out[uk], id0)
		out[vk] = append(out[vk], id1)
	}
	posInOut := make([]int, len(hes))
	for _, list := range out {
		sort.SliceStable(list, func(i, j int) bool { return hes[list[i]].ang < hes[list[j]].ang })
		for idx, id := range list {
			posInOut[id] = idx
		}
	}

	var faces []boolRing
	for i := range hes {
		if hes[i].used {
			continue
		}
		var ring boolRing
		curIdx := i
		closed := false
		for range len(hes) + 1 {
			if hes[curIdx].used {
				break
			}
			hes[curIdx].used = true
			ring = append(ring, hes[curIdx].u)
			list := out[hes[curIdx].vk]
			twinPos := posInOut[hes[curIdx].twin]
			nextIdx := list[(twinPos-1+len(list))%len(list)]
			if nextIdx == i {
				closed = true
				break
			}
			curIdx = nextIdx
		}
		if !closed || len(ring) < 3 {
			continue
		}
		if ringArea(ring) > minRegionArea {
			cleaned := cleanRing(ring)
			if len(cleaned) >= 3 && ringArea(cleaned) > minRegionArea {
				faces = append(faces, cleaned)
			}
		}
	}
	return faces
}

func mergeFaces(polys []boolPoly) boolMulti {
	type de struct {
		a, b   Point
		ak, bk string
	}
	counts := map[string]int{}
	edgeOrder := []string{}
	edgeByKey := map[string]de{}

	addRing := func(r boolRing) {
		n := len(r)
		for i := range n {
			a, b := r[i], r[(i+1)%n]
			ak, bk := sbPtKey(a), sbPtKey(b)
			if ak == bk {
				continue
			}
			rev := bk + ">" + ak
			if cnt := counts[rev]; cnt > 0 {
				if cnt == 1 {
					delete(counts, rev)
					delete(edgeByKey, rev)
				} else {
					counts[rev] = cnt - 1
				}
			} else {
				fwd := ak + ">" + bk
				if counts[fwd] == 0 {
					edgeOrder = append(edgeOrder, fwd)
				}
				counts[fwd]++
				edgeByKey[fwd] = de{a, b, ak, bk}
			}
		}
	}

	for _, p := range polys {
		outer := append(boolRing(nil), p.Outer...)
		if ringArea(outer) < 0 {
			slices.Reverse(outer)
		}
		addRing(outer)
		for _, h := range p.Holes {
			hole := append(boolRing(nil), h...)
			if ringArea(hole) > 0 {
				slices.Reverse(hole)
			}
			addRing(hole)
		}
	}

	type link struct {
		to   Point
		tk   string
		used bool
	}
	adj := map[string][]link{}
	adjOrder := []string{}
	ptByKey := map[string]Point{}
	for _, k := range edgeOrder {
		cnt := counts[k]
		if cnt == 0 {
			continue
		}
		e := edgeByKey[k]
		ptByKey[e.ak] = e.a
		ptByKey[e.bk] = e.b
		if _, exists := adj[e.ak]; !exists {
			adjOrder = append(adjOrder, e.ak)
		}
		for range cnt {
			adj[e.ak] = append(adj[e.ak], link{to: e.b, tk: e.bk})
		}
	}

	var loops []boolRing
	for _, sk := range adjOrder {
		for li := range adj[sk] {
			if adj[sk][li].used {
				continue
			}
			startPt := ptByKey[sk]
			ring := boolRing{startPt}
			cur := startPt
			next := adj[sk][li].to
			nextK := adj[sk][li].tk
			adj[sk][li].used = true
			for range 100_000 {
				if nextK == sk && len(ring) >= 3 {
					break
				}
				ring = append(ring, next)
				opts := []int{}
				for oi := range adj[nextK] {
					if !adj[nextK][oi].used {
						opts = append(opts, oi)
					}
				}
				if len(opts) == 0 {
					break
				}
				pick := opts[0]
				if len(opts) > 1 {
					inX, inY := next.X-cur.X, next.Y-cur.Y
					bestAng := math.Inf(1)
					for _, oi := range opts {
						opt := adj[nextK][oi]
						outX, outY := opt.to.X-next.X, opt.to.Y-next.Y
						ang := math.Atan2(crossXY(inX, inY, outX, outY), dotXY(inX, inY, outX, outY))
						if ang < bestAng {
							bestAng = ang
							pick = oi
						}
					}
				}
				adj[nextK][pick].used = true
				cur = next
				next = adj[nextK][pick].to
				nextK = adj[nextK][pick].tk
			}
			cleaned := cleanRing(ring)
			if len(cleaned) >= 3 && math.Abs(ringArea(cleaned)) > minRegionArea {
				loops = append(loops, cleaned)
			}
		}
	}

	var outers boolMulti
	var holes []boolRing
	for _, r := range loops {
		if ringArea(r) > 0 {
			outers = append(outers, boolPoly{Outer: r})
		} else {
			holes = append(holes, r)
		}
	}
	sort.SliceStable(outers, func(i, j int) bool {
		return math.Abs(ringArea(outers[i].Outer)) < math.Abs(ringArea(outers[j].Outer))
	})
	for _, h := range holes {
		for oi := range outers {
			if pointInRing(h[0], outers[oi].Outer) {
				outers[oi].Holes = append(outers[oi].Holes, h)
				break
			}
		}
	}
	sort.SliceStable(outers, func(i, j int) bool {
		return math.Abs(ringArea(outers[i].Outer)) > math.Abs(ringArea(outers[j].Outer))
	})
	return outers
}

func decomposeBuilderRegions(doc *Document, ids []string) (any, []string, []internalBuilderRegion, error) {
	if len(ids) < 2 {
		return nil, nil, nil, errors.New("shape_builder needs at least two ids")
	}
	if len(ids) > maxBuilderInputs {
		return nil, nil, nil, fmt.Errorf("shape_builder accepts at most %d ids", maxBuilderInputs)
	}
	seen := map[string]bool{}
	unique := make([]string, 0, len(ids))
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	if len(unique) < 2 {
		return nil, nil, nil, errors.New("shape_builder needs at least two distinct ids")
	}
	var missing []string
	for _, id := range unique {
		if GetNode(doc, id) == nil {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		return nil, nil, nil, fmt.Errorf("nodes do not exist: %s", joinStrings(missing, ", "))
	}

	var parentID any
	hasParent := false
	anchor := ""
	type geomItem struct {
		id    string
		multi boolMulti
	}
	var geoms []geomItem
	var multis []boolMulti
	for _, id := range unique {
		n := GetNode(doc, id)
		if !combineTypes[n.Str("type")] {
			return nil, nil, nil, fmt.Errorf(`"%s" is %s; shape_builder only accepts path, rect, ellipse or shape`, n.Str("id"), n.Str("type"))
		}
		pid := mustGet(n, "parentId")
		if !hasParent {
			parentID = pid
			hasParent = true
			anchor = id
		} else if pid != parentID {
			return nil, nil, nil, fmt.Errorf(`only nodes with the same parent can be combined ("%s" is in %s, "%s" in %s)`, n.Str("id"), parentLabel(pid), anchor, parentLabel(parentID))
		}
		g := nodeGeometry(doc, n)
		if len(g) > 0 {
			geoms = append(geoms, geomItem{id: id, multi: g})
			multis = append(multis, g)
		}
	}
	if len(geoms) == 0 {
		return parentID, unique, nil, nil
	}

	edges := buildPlanarEdges(multis)
	rawFaces := extractMinimalFaces(edges)

	type faceWrap struct {
		poly boolPoly
		area float64
	}
	wrapped := make([]faceWrap, len(rawFaces))
	for i, r := range rawFaces {
		wrapped[i] = faceWrap{poly: boolPoly{Outer: r}, area: math.Abs(ringArea(r))}
	}
	sort.SliceStable(wrapped, func(i, j int) bool { return wrapped[i].area > wrapped[j].area })
	facePolys := make([]boolPoly, len(wrapped))
	for i, w := range wrapped {
		facePolys[i] = w.poly
	}
	for i := range facePolys {
		p := facePolys[i].Outer[0]
		parentIdx := -1
		for j := i - 1; j >= 0; j-- {
			if pointInRing(p, facePolys[j].Outer) {
				parentIdx = j
				break
			}
		}
		if parentIdx >= 0 {
			hole := append(boolRing(nil), facePolys[i].Outer...)
			slices.Reverse(hole)
			facePolys[parentIdx].Holes = append(facePolys[parentIdx].Holes, hole)
		}
	}

	items := []internalBuilderRegion{}
	for _, poly := range facePolys {
		a := Round4(polySignedArea(poly))
		if a < minRegionArea {
			continue
		}
		sample := sbInteriorPoint(poly)
		var sources []string
		for _, g := range geoms {
			if pointInMulti(sample, g.multi) {
				sources = append(sources, g.id)
			}
		}
		if len(sources) == 0 {
			continue
		}
		single := boolMulti{poly}
		d, _, _, _, _ := multiToPath(single)
		bx, by, bw, bh := multiBounds(single)
		cx, cy := ringCentroid(poly.Outer)
		items = append(items, internalBuilderRegion{
			poly:    poly,
			sources: sources,
			x:       bx,
			y:       by,
			w:       bw,
			h:       bh,
			area:    jsonv.Round(a*100) / 100,
			cx:      cx,
			cy:      cy,
			d:       d,
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		dy := jsonv.Round(items[i].y*100) - jsonv.Round(items[j].y*100)
		if dy != 0 {
			return dy < 0
		}
		dx := jsonv.Round(items[i].x*100) - jsonv.Round(items[j].x*100)
		if dx != 0 {
			return dx < 0
		}
		return items[i].area > items[j].area
	})

	return parentID, unique, items, nil
}

func ShapeBuilderInspect(doc *Document, ids []string) (*ShapeBuilderInspectResult, error) {
	_, _, items, err := decomposeBuilderRegions(doc, ids)
	if err != nil {
		return nil, err
	}
	regions := make([]ShapeBuilderRegion, len(items))
	for i, r := range items {
		regions[i] = ShapeBuilderRegion{
			Index:   i,
			D:       r.d,
			X:       r.x,
			Y:       r.y,
			W:       r.w,
			H:       r.h,
			Area:    r.area,
			CX:      r.cx,
			CY:      r.cy,
			Sources: r.sources,
		}
	}
	return &ShapeBuilderInspectResult{Regions: regions, Total: len(regions)}, nil
}

func ShapeBuilderOps(doc *Document, ids []string, args *jsonv.Object) (*ShapeBuilderPlan, error) {
	hasKeep := args != nil && args.Has("keep")
	hasRemove := args != nil && args.Has("remove")
	if hasKeep && hasRemove {
		return nil, errors.New("shape_builder takes either keep or remove, not both")
	}
	parentID, unique, items, err := decomposeBuilderRegions(doc, ids)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, errors.New("shape_builder found no non-empty regions")
	}

	var selected []int
	switch {
	case hasKeep:
		set := map[int]bool{}
		for _, v := range args.Arr("keep") {
			f, ok := v.(float64)
			if !ok || !isWhole(f) || int(f) < 0 || int(f) >= len(items) {
				return nil, fmt.Errorf("region index %v out of range [0, %d]", v, len(items)-1)
			}
			set[int(f)] = true
		}
		for idx := range set {
			selected = append(selected, idx)
		}
		sort.Ints(selected)
	case hasRemove:
		drop := map[int]bool{}
		for _, v := range args.Arr("remove") {
			f, ok := v.(float64)
			if !ok || !isWhole(f) || int(f) < 0 || int(f) >= len(items) {
				return nil, fmt.Errorf("region index %v out of range [0, %d]", v, len(items)-1)
			}
			drop[int(f)] = true
		}
		for i := range items {
			if !drop[i] {
				selected = append(selected, i)
			}
		}
	default:
		for i := range items {
			selected = append(selected, i)
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("shape_builder selection produced an empty path")
	}

	siblings := siblingsOf(doc, parentID)
	byZ := append([]string(nil), unique...)
	sort.SliceStable(byZ, func(i, j int) bool {
		return indexOfString(siblings, byZ[i]) < indexOfString(siblings, byZ[j])
	})
	insertIdx := max(0, indexOfString(siblings, byZ[0]))

	merge := true
	if args != nil && args.Has("merge") {
		merge = args.Bool("merge")
	}
	keepSources := args != nil && args.Bool("keepSources")
	hasName := args != nil && args.Has("name")
	nameVal := ""
	if hasName {
		nameVal = args.Str("name")
	}

	makePathNode := func(multi boolMulti, sourceID, suffix string) *jsonv.Object {
		base := GetNode(doc, sourceID)
		style := styleFromNode(base)
		if hasName {
			if suffix != "" {
				style.Set("name", nameVal+" "+suffix)
			} else {
				style.Set("name", nameVal)
			}
		}
		hasHoles := false
		for _, p := range multi {
			if len(p.Holes) > 0 {
				hasHoles = true
				break
			}
		}
		if hasHoles {
			if base.Str("type") == "path" {
				style.Set("fillRule", base.Str("fillRule"))
			} else {
				style.Set("fillRule", "evenodd")
			}
		}
		d, x, y, w, h := multiToPath(multi)
		id := NewID()
		node := jsonv.NewObject("type", "path", "id", id, "x", x, "y", y, "width", w, "height", h, "d", d)
		for _, k := range style.Keys() {
			v, _ := style.Get(k)
			node.Set(k, v)
		}
		return node
	}

	ops := []any{}
	created := []string{}
	if merge {
		polys := make([]boolPoly, len(selected))
		for i, ri := range selected {
			polys[i] = items[ri].poly
		}
		merged := mergeFaces(polys)
		if len(merged) == 0 {
			return nil, errors.New("shape_builder merge produced an empty path")
		}
		node := makePathNode(merged, byZ[0], "")
		ops = append(ops, jsonv.NewObject("op", "create", "parentId", parentID, "index", float64(insertIdx), "node", node))
		created = append(created, node.Str("id"))
	} else {
		for k, ri := range selected {
			item := items[ri]
			srcID := byZ[0]
			if len(item.sources) > 0 {
				srcID = item.sources[0]
			}
			node := makePathNode(boolMulti{item.poly}, srcID, fmt.Sprintf("%d", k+1))
			ops = append(ops, jsonv.NewObject("op", "create", "parentId", parentID, "index", float64(insertIdx+k), "node", node))
			created = append(created, node.Str("id"))
		}
	}

	if !keepSources {
		for _, sid := range byZ {
			ops = append(ops, jsonv.NewObject("op", "delete", "id", sid))
		}
	}

	regions := make([]ShapeBuilderRegion, len(selected))
	for i, ri := range selected {
		r := items[ri]
		regions[i] = ShapeBuilderRegion{
			Index:   ri,
			D:       r.d,
			X:       r.x,
			Y:       r.y,
			W:       r.w,
			H:       r.h,
			Area:    r.area,
			CX:      r.cx,
			CY:      r.cy,
			Sources: r.sources,
		}
	}

	return &ShapeBuilderPlan{Ops: ops, Created: created, Regions: regions}, nil
}

func indexOfString(xs []string, target string) int {
	for i, s := range xs {
		if s == target {
			return i
		}
	}
	return -1
}
