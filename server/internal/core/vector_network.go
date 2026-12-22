package core

import (
	"errors"
	"fmt"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type VectorVertex struct {
	X            float64
	Y            float64
	CornerRadius *float64
}

type VectorTangent struct {
	X float64
	Y float64
}

type VectorSegment struct {
	Start        int
	End          int
	TangentStart *VectorTangent
	TangentEnd   *VectorTangent
}

type VectorRegion struct {
	Loops    [][]int
	FillRule string
}

type VectorNetwork struct {
	Vertices []VectorVertex
	Segments []VectorSegment
	Regions  []VectorRegion
}

func parseVectorNetworkObj(o *jsonv.Object) (*VectorNetwork, error) {
	if o == nil {
		return nil, errors.New("vector network must be an object")
	}
	vArr := o.Arr("vertices")
	sArr := o.Arr("segments")
	net := &VectorNetwork{
		Vertices: make([]VectorVertex, 0, len(vArr)),
		Segments: make([]VectorSegment, 0, len(sArr)),
	}
	for _, item := range vArr {
		vo, ok := item.(*jsonv.Object)
		if !ok {
			return nil, errors.New("vector network vertex must be an object")
		}
		v := VectorVertex{X: vo.Num("x"), Y: vo.Num("y")}
		if cr, has := vo.Get("cornerRadius"); has {
			if f, ok := cr.(float64); ok {
				v.CornerRadius = &f
			}
		}
		net.Vertices = append(net.Vertices, v)
	}
	for _, item := range sArr {
		so, ok := item.(*jsonv.Object)
		if !ok {
			return nil, errors.New("vector network segment must be an object")
		}
		s := VectorSegment{Start: int(so.Num("start")), End: int(so.Num("end"))}
		if ts := so.Obj("tangentStart"); ts != nil {
			s.TangentStart = &VectorTangent{X: ts.Num("x"), Y: ts.Num("y")}
		}
		if te := so.Obj("tangentEnd"); te != nil {
			s.TangentEnd = &VectorTangent{X: te.Num("x"), Y: te.Num("y")}
		}
		net.Segments = append(net.Segments, s)
	}
	if rArr := o.Arr("regions"); len(rArr) > 0 {
		net.Regions = make([]VectorRegion, 0, len(rArr))
		for _, item := range rArr {
			ro, ok := item.(*jsonv.Object)
			if !ok {
				return nil, errors.New("vector network region must be an object")
			}
			lArr := ro.Arr("loops")
			loops := make([][]int, 0, len(lArr))
			for _, li := range lArr {
				arr, ok := li.([]any)
				if !ok {
					return nil, errors.New("vector network region loop must be an array")
				}
				loop := make([]int, len(arr))
				for k, idx := range arr {
					if f, ok := idx.(float64); ok {
						loop[k] = int(f)
					}
				}
				loops = append(loops, loop)
			}
			net.Regions = append(net.Regions, VectorRegion{Loops: loops, FillRule: ro.Str("fillRule")})
		}
	}
	return net, nil
}

func VectorNetworkError(net *VectorNetwork) string {
	vc := len(net.Vertices)
	sc := len(net.Segments)
	if vc < 2 {
		return "vector network needs at least 2 vertices"
	}
	if sc < 1 {
		return "vector network needs at least 1 segment"
	}
	for i, s := range net.Segments {
		if s.Start < 0 || s.Start >= vc {
			return fmt.Sprintf("segment %d start (%d) out of range [0, %d]", i, s.Start, vc-1)
		}
		if s.End < 0 || s.End >= vc {
			return fmt.Sprintf("segment %d end (%d) out of range [0, %d]", i, s.End, vc-1)
		}
		if s.Start == s.End {
			return fmt.Sprintf("segment %d start and end cannot be the same vertex (%d)", i, s.Start)
		}
	}
	for ri, r := range net.Regions {
		for li, loop := range r.Loops {
			if len(loop) < 2 {
				return fmt.Sprintf("region %d loop %d needs at least 2 segments", ri, li)
			}
			for _, si := range loop {
				if si < 0 || si >= sc {
					return fmt.Sprintf("region %d loop %d references segment %d out of range [0, %d]", ri, li, si, sc-1)
				}
			}
		}
	}
	return ""
}

func hasVecTangent(t *VectorTangent) bool {
	return t != nil && (t.X != 0 || t.Y != 0)
}

func emitDirectedVectorSeg(net *VectorNetwork, segIdx, fromVertex int, out *[]Segment) int {
	seg := net.Segments[segIdx]
	forward := seg.Start == fromVertex
	toVertex := seg.End
	ts, te := seg.TangentStart, seg.TangentEnd
	if !forward {
		toVertex = seg.Start
		ts, te = seg.TangentEnd, seg.TangentStart
	}
	a := net.Vertices[fromVertex]
	b := net.Vertices[toVertex]
	if hasVecTangent(ts) || hasVecTangent(te) {
		c1x, c1y := a.X, a.Y
		if ts != nil {
			c1x += ts.X
			c1y += ts.Y
		}
		c2x, c2y := b.X, b.Y
		if te != nil {
			c2x += te.X
			c2y += te.Y
		}
		*out = append(*out, Segment{Cmd: 'C', C1: Point{c1x, c1y}, C2: Point{c2x, c2y}, To: Point{b.X, b.Y}})
	} else {
		*out = append(*out, Segment{Cmd: 'L', To: Point{b.X, b.Y}})
	}
	return toVertex
}

func vecLoopStartVertex(net *VectorNetwork, loop []int) int {
	s0 := net.Segments[loop[0]]
	if len(loop) < 2 {
		return s0.Start
	}
	s1 := net.Segments[loop[1]]
	if s0.End == s1.Start || s0.End == s1.End {
		return s0.Start
	}
	if s0.Start == s1.startOrEnd(s1.Start) || s0.Start == s1.End {
		return s0.End
	}
	return s0.Start
}

func (s VectorSegment) startOrEnd(v int) int { return v }

// CompileVectorNetwork compiles a VectorNetwork into canonical SVG path data,
// matching packages/core/src/vectorNetwork.ts byte for byte.
func CompileVectorNetwork(net *VectorNetwork) (string, error) {
	if msg := VectorNetworkError(net); msg != "" {
		return "", errors.New(msg)
	}
	var out []Segment
	used := make([]bool, len(net.Segments))

	for _, region := range net.Regions {
		for _, loop := range region.Loops {
			if len(loop) < 2 {
				continue
			}
			startV := vecLoopStartVertex(net, loop)
			p0 := net.Vertices[startV]
			out = append(out, Segment{Cmd: 'M', To: Point{p0.X, p0.Y}})
			cur := startV
			for _, si := range loop {
				seg := net.Segments[si]
				if seg.Start != cur && seg.End != cur {
					np := net.Vertices[seg.Start]
					out = append(out, Segment{Cmd: 'M', To: Point{np.X, np.Y}})
					cur = seg.Start
				}
				cur = emitDirectedVectorSeg(net, si, cur, &out)
				used[si] = true
			}
			if cur == startV {
				out = append(out, Segment{Cmd: 'Z'})
			}
		}
	}

	for i := range net.Segments {
		if used[i] {
			continue
		}
		first := net.Segments[i]
		startV := first.Start
		p0 := net.Vertices[startV]
		out = append(out, Segment{Cmd: 'M', To: Point{p0.X, p0.Y}})
		cur := emitDirectedVectorSeg(net, i, startV, &out)
		used[i] = true

		for cur != startV {
			nextIdx := -1
			for j, cand := range net.Segments {
				if used[j] {
					continue
				}
				if cand.Start == cur || cand.End == cur {
					nextIdx = j
					break
				}
			}
			if nextIdx < 0 {
				break
			}
			cur = emitDirectedVectorSeg(net, nextIdx, cur, &out)
			used[nextIdx] = true
		}
		if cur == startV {
			out = append(out, Segment{Cmd: 'Z'})
		}
	}

	return SerializePath(out), nil
}

func CompileVectorNetworkObj(o *jsonv.Object) (string, error) {
	net, err := parseVectorNetworkObj(o)
	if err != nil {
		return "", err
	}
	return CompileVectorNetwork(net)
}

func TranslateVectorNetworkObj(o *jsonv.Object, dx, dy float64) *jsonv.Object {
	if o == nil || (dx == 0 && dy == 0) {
		return o
	}
	out := jsonv.Clone(o).(*jsonv.Object)
	for _, item := range out.Arr("vertices") {
		if vo, ok := item.(*jsonv.Object); ok {
			vo.Set("x", Round4(vo.Num("x")+dx))
			vo.Set("y", Round4(vo.Num("y")+dy))
		}
	}
	return out
}

func MirrorVectorNetworkObj(o *jsonv.Object, axis string, width, height float64) *jsonv.Object {
	if o == nil {
		return nil
	}
	flipH := axis == "horizontal"
	out := jsonv.Clone(o).(*jsonv.Object)
	for _, item := range out.Arr("vertices") {
		if vo, ok := item.(*jsonv.Object); ok {
			if flipH {
				vo.Set("x", Round4(width-vo.Num("x")))
			} else {
				vo.Set("y", Round4(height-vo.Num("y")))
			}
		}
	}
	flipTan := func(to *jsonv.Object) {
		if to == nil {
			return
		}
		if flipH {
			to.Set("x", Round4(-to.Num("x")))
		} else {
			to.Set("y", Round4(-to.Num("y")))
		}
	}
	for _, item := range out.Arr("segments") {
		if so, ok := item.(*jsonv.Object); ok {
			flipTan(so.Obj("tangentStart"))
			flipTan(so.Obj("tangentEnd"))
		}
	}
	return out
}
