package core

import "math"

const (
	DefaultRoughness = 1.0
	MinRoughness     = 0.2
	MaxRoughness     = 3.0
)

// SketchSeed hashes a node id with 32-bit FNV-1a (matching TS sketchSeed).
func SketchSeed(id string) uint32 {
	var h uint32 = 0x811c9dc5
	for i := 0; i < len(id); i++ {
		h ^= uint32(id[i])
		h *= 0x01000193
	}
	if h == 0 {
		return 1
	}
	return h
}

func clampRoughness(roughness float64, has bool) float64 {
	if !has || math.IsNaN(roughness) || math.IsInf(roughness, 0) {
		return DefaultRoughness
	}
	return math.Max(MinRoughness, math.Min(MaxRoughness, roughness))
}

func nodeRoughness(node *Node) (float64, bool) {
	if node == nil {
		return DefaultRoughness, false
	}
	v, ok := node.Get("roughness")
	if !ok {
		return DefaultRoughness, false
	}
	f, ok := v.(float64)
	if !ok {
		return DefaultRoughness, false
	}
	return f, true
}

// SketchPath transforms an SVG path d into a deterministic hand-drawn variant,
// matching packages/core/src/sketch.ts byte for byte.
func SketchPath(d string, seed uint32, roughness float64, hasRoughness bool) string {
	if d == "" {
		return d
	}
	segs, err := ParsePath(d)
	if err != nil {
		return d
	}
	r := clampRoughness(roughness, hasRoughness)
	state := seed
	if state == 0 {
		state = 1
	}
	next := func() float64 {
		state += 0x6d2b79f5
		t := (state ^ (state >> 15)) * (1 | state)
		t = (t + (t^(t>>7))*(61|t)) ^ t
		return float64(t^(t>>14)) / 4294967296.0
	}
	randRange := func(mag float64) float64 {
		return (next()*2 - 1) * mag
	}

	out := make([]Segment, 0, len(segs)+1)
	var cur, start, startJitter Point

	sketchLine := func(from, to Point) {
		dx := to.X - from.X
		dy := to.Y - from.Y
		length := math.Sqrt(dx*dx + dy*dy)
		if length < 0.5 {
			out = append(out, Segment{Cmd: 'L', To: to})
			return
		}
		nx := -dy / length
		ny := dx / length
		amp := math.Min(length*0.08, 2.4*r)
		ep := math.Min(length*0.025, 0.7*r)
		bow := randRange(amp)
		t1 := 0.33 + randRange(0.06)
		t2 := 0.67 + randRange(0.06)
		b1 := bow + randRange(amp*0.55)
		b2 := bow + randRange(amp*0.55)
		out = append(out, Segment{
			Cmd: 'C',
			C1:  Point{from.X + dx*t1 + nx*b1, from.Y + dy*t1 + ny*b1},
			C2:  Point{from.X + dx*t2 + nx*b2, from.Y + dy*t2 + ny*b2},
			To:  Point{to.X + randRange(ep), to.Y + randRange(ep)},
		})
	}

	for _, seg := range segs {
		switch seg.Cmd {
		case 'M':
			off := 0.6 * r
			j := Point{seg.To.X + randRange(off), seg.To.Y + randRange(off)}
			out = append(out, Segment{Cmd: 'M', To: j})
			cur = seg.To
			start = seg.To
			startJitter = j
		case 'L':
			sketchLine(cur, seg.To)
			cur = seg.To
		case 'C':
			dx := seg.To.X - cur.X
			dy := seg.To.Y - cur.Y
			length := math.Sqrt(dx*dx + dy*dy)
			wob := math.Min(math.Max(length*0.04, 0.5), 2.0*r)
			ep := math.Min(length*0.02, 0.6*r)
			out = append(out, Segment{
				Cmd: 'C',
				C1:  Point{seg.C1.X + randRange(wob), seg.C1.Y + randRange(wob)},
				C2:  Point{seg.C2.X + randRange(wob), seg.C2.Y + randRange(wob)},
				To:  Point{seg.To.X + randRange(ep), seg.To.Y + randRange(ep)},
			})
			cur = seg.To
		case 'Q':
			dx := seg.To.X - cur.X
			dy := seg.To.Y - cur.Y
			length := math.Sqrt(dx*dx + dy*dy)
			wob := math.Min(math.Max(length*0.04, 0.5), 2.0*r)
			ep := math.Min(length*0.02, 0.6*r)
			out = append(out, Segment{
				Cmd: 'Q',
				C:   Point{seg.C.X + randRange(wob), seg.C.Y + randRange(wob)},
				To:  Point{seg.To.X + randRange(ep), seg.To.Y + randRange(ep)},
			})
			cur = seg.To
		case 'A':
			dx := seg.To.X - cur.X
			dy := seg.To.Y - cur.Y
			length := math.Sqrt(dx*dx + dy*dy)
			sx := math.Max(0.85, 1+randRange(0.03*r))
			sy := math.Max(0.85, 1+randRange(0.03*r))
			rot := seg.Rot + randRange(2.0*r)
			ep := math.Min(math.Max(length, math.Max(seg.Rx, seg.Ry))*0.02, 0.7*r)
			out = append(out, Segment{
				Cmd:      'A',
				Rx:       math.Max(0.1, seg.Rx*sx),
				Ry:       math.Max(0.1, seg.Ry*sy),
				Rot:      rot,
				LargeArc: seg.LargeArc,
				Sweep:    seg.Sweep,
				To:       Point{seg.To.X + randRange(ep), seg.To.Y + randRange(ep)},
			})
			cur = seg.To
		case 'Z':
			dx := start.X - cur.X
			dy := start.Y - cur.Y
			if math.Sqrt(dx*dx+dy*dy) >= 0.5 {
				sketchLine(cur, startJitter)
			}
			out = append(out, Segment{Cmd: 'Z'})
			cur = start
		}
	}
	return SerializePath(out)
}
