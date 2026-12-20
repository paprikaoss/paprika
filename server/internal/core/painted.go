package core

import "math"

type inkRect struct{ x0, y0, x1, y1 float64 }

func (r inkRect) union(o inkRect) inkRect {
	return inkRect{math.Min(r.x0, o.x0), math.Min(r.y0, o.y0), math.Max(r.x1, o.x1), math.Max(r.y1, o.y1)}
}

func strokePad(doc *Document, n *Node) float64 {
	st := n.Obj("stroke")
	if st == nil {
		return 0
	}
	w, _ := st.Get("width")
	sw, ok := ResolveLength(doc, w, ModeOf(doc, n))
	if !ok || sw <= 0 {
		return 0
	}
	switch StrokePositionOf(n) {
	case "outside":
		return sw
	case "center":
		return sw / 2
	}
	return 0
}

func localInk(doc *Document, n *Node, w, h float64) (inkRect, bool) {
	pad := strokePad(doc, n)
	if n.Str("type") != "path" {
		return inkRect{-pad, -pad, w + pad, h + pad}, true
	}
	segs, err := ParsePath(n.Str("d"))
	if err != nil || len(segs) == 0 {
		return inkRect{}, false
	}
	b := PathBounds(segs)
	sx, sy, tx, ty := 1.0, 1.0, 0.0, 0.0
	if vb := n.Arr("viewBox"); len(vb) == 4 {
		vx, _ := vb[0].(float64)
		vy, _ := vb[1].(float64)
		vw, _ := vb[2].(float64)
		vh, _ := vb[3].(float64)
		if vw > 0 && vh > 0 {
			if n.Str("preserveAspectRatio") == "none" {
				sx = w / vw
				sy = h / vh
				tx = -vx * sx
				ty = -vy * sy
			} else {
				s := math.Min(w/vw, h/vh)
				sx, sy = s, s
				tx = (w-vw*s)/2 - vx*s
				ty = (h-vh*s)/2 - vy*s
			}
		}
	}
	px, py := pad*sx, pad*sy
	return inkRect{b.X*sx + tx - px, b.Y*sy + ty - py, (b.X+b.Width)*sx + tx + px, (b.Y+b.Height)*sy + ty + py}, true
}

func toCanvas(n *Node, box LayoutBox, r inkRect) inkRect {
	rot := n.Num("rotation")
	if rot == 0 {
		return inkRect{box.X + r.x0, box.Y + r.y0, box.X + r.x1, box.Y + r.y1}
	}
	cx, cy := box.X+box.Width/2, box.Y+box.Height/2
	rad := rot * math.Pi / 180
	cos, sin := math.Cos(rad), math.Sin(rad)
	out := inkRect{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	for _, p := range [4][2]float64{{r.x0, r.y0}, {r.x1, r.y0}, {r.x1, r.y1}, {r.x0, r.y1}} {
		dx, dy := box.X+p[0]-cx, box.Y+p[1]-cy
		x, y := cx+dx*cos-dy*sin, cy+dx*sin+dy*cos
		out = inkRect{math.Min(out.x0, x), math.Min(out.y0, y), math.Max(out.x1, x), math.Max(out.y1, y)}
	}
	return out
}

func paintsOwnBox(doc *Document, n *Node) bool {
	if f, ok := n.Get("fill"); ok {
		if s, isStr := f.(string); !isStr || (s != "" && s != "transparent") {
			return true
		}
	}
	if nodeGradient(n) != nil || len(visibleFillLayers(n)) > 0 || nodeBlendMode(n) != "" {
		return true
	}
	if st := n.Obj("stroke"); st != nil {
		w, _ := st.Get("width")
		if sw, ok := ResolveLength(doc, w, ModeOf(doc, n)); ok && sw > 0 {
			return true
		}
	}
	return n.Has("shadow")
}

func PaintedBounds(doc *Document, boxes map[string]LayoutBox) map[string]Bounds {
	memo := map[string]*inkRect{}
	var ink func(id string) *inkRect
	ink = func(id string) *inkRect {
		if r, ok := memo[id]; ok {
			return r
		}
		memo[id] = nil
		n := GetNode(doc, id)
		box, ok := boxes[id]
		if n == nil || !ok || !n.Bool("visible") || variantHidden(doc, n) {
			return nil
		}
		var out *inkRect
		add := func(r inkRect) {
			if out == nil {
				out = &r
				return
			}
			u := out.union(r)
			out = &u
		}
		typ := n.Str("type")
		switch typ {
		case "group", "page":
		case "frame":
			if paintsOwnBox(doc, n) {
				if r, ok := localInk(doc, n, box.Width, box.Height); ok {
					add(toCanvas(n, box, r))
				}
			}
		default:
			if r, ok := localInk(doc, n, box.Width, box.Height); ok {
				add(toCanvas(n, box, r))
			}
		}
		if typ == "frame" || typ == "group" {
			var kids *inkRect
			for _, cid := range n.Strings("children") {
				if r := ink(cid); r != nil {
					if kids == nil {
						c := *r
						kids = &c
					} else {
						u := kids.union(*r)
						kids = &u
					}
				}
			}
			if kids != nil && typ == "frame" && n.Bool("clip") && n.Num("rotation") == 0 {
				clipped := inkRect{math.Max(kids.x0, box.X), math.Max(kids.y0, box.Y), math.Min(kids.x1, box.X+box.Width), math.Min(kids.y1, box.Y+box.Height)}
				if clipped.x1 > clipped.x0 && clipped.y1 > clipped.y0 {
					kids = &clipped
				} else {
					kids = nil
				}
			}
			if kids != nil {
				add(*kids)
			}
		}
		memo[id] = out
		return out
	}
	res := map[string]Bounds{}
	for id := range boxes {
		if r := ink(id); r != nil {
			res[id] = Bounds{Round4(r.x0), Round4(r.y0), Round4(r.x1 - r.x0), Round4(r.y1 - r.y0)}
		}
	}
	return res
}
