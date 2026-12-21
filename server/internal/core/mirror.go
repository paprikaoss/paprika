package core

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type MirrorPlan struct {
	Ops []any
	IDs []string
}

func MirrorPathD(d, axis string, width, height float64, viewBox []any) (string, error) {
	segs, err := ParsePath(d)
	if err != nil {
		return "", err
	}
	flipH := axis == "horizontal"
	cx, cy := width/2, height/2
	if len(viewBox) == 4 {
		vx := jsToNumberAt(viewBox, 0)
		vy := jsToNumberAt(viewBox, 1)
		vw := jsToNumberAt(viewBox, 2)
		vh := jsToNumberAt(viewBox, 3)
		cx = vx + vw/2
		cy = vy + vh/2
	}
	flip := func(p Point) Point {
		if flipH {
			return Point{Round4(2*cx - p.X), p.Y}
		}
		return Point{p.X, Round4(2*cy - p.Y)}
	}
	out := make([]Segment, len(segs))
	for i, s := range segs {
		switch s.Cmd {
		case 'M', 'L':
			out[i] = Segment{Cmd: s.Cmd, To: flip(s.To)}
		case 'C':
			out[i] = Segment{Cmd: 'C', C1: flip(s.C1), C2: flip(s.C2), To: flip(s.To)}
		case 'Q':
			out[i] = Segment{Cmd: 'Q', C: flip(s.C), To: flip(s.To)}
		case 'A':
			out[i] = Segment{
				Cmd:      'A',
				Rx:       s.Rx,
				Ry:       s.Ry,
				Rot:      Round4(-s.Rot),
				LargeArc: s.LargeArc,
				Sweep:    !s.Sweep,
				To:       flip(s.To),
			}
		default:
			out[i] = s
		}
	}
	return SerializePath(out), nil
}

func mirrorNodeFields(node *jsonv.Object, axis string) (*jsonv.Object, error) {
	props := jsonv.NewObject()
	w, _ := numOf(node, "width")
	h, _ := numOf(node, "height")
	if rot, ok := numOf(node, "rotation"); ok && rot != 0 {
		props.Set("rotation", Round4(-rot))
	}
	if node.Str("type") == "path" && node.Has("d") {
		var vb []any
		if node.Has("viewBox") {
			vb = node.Arr("viewBox")
		}
		md, err := MirrorPathD(node.Str("d"), axis, w, h, vb)
		if err != nil {
			return nil, err
		}
		props.Set("d", md)
		if net := node.Obj("network"); net != nil {
			props.Set("network", MirrorVectorNetworkObj(net, axis, w, h))
		}
	}
	if node.Str("type") == "frame" {
		if cp := node.Obj("contourPath"); cp != nil {
			vb := cp.Arr("viewBox")
			md, err := MirrorPathD(cp.Str("d"), axis, jsToNumberAt(vb, 2), jsToNumberAt(vb, 3), vb)
			if err != nil {
				return nil, err
			}
			ncp := jsonv.Clone(cp).(*jsonv.Object)
			ncp.Set("d", md)
			props.Set("contourPath", ncp)
		}
	}
	return props, nil
}

func mirrorCreateTree(node *jsonv.Object, axis string) error {
	fields, err := mirrorNodeFields(node, axis)
	if err != nil {
		return err
	}
	for _, k := range fields.Keys() {
		v, _ := fields.Get(k)
		node.Set(k, v)
	}
	children := node.Arr("children")
	if len(children) == 0 {
		return nil
	}
	w, _ := numOf(node, "width")
	h, _ := numOf(node, "height")
	layout := node.Obj("layout")
	flowRow := node.Str("type") == "frame" && layout != nil && layout.Str("mode") == "row"
	flowCol := node.Str("type") == "frame" && layout != nil && layout.Str("mode") == "column"
	for _, item := range children {
		child, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		abs := (!flowRow && !flowCol) || child.Str("layoutPositioning") == "absolute"
		if abs {
			cx, _ := numOf(child, "x")
			cy, _ := numOf(child, "y")
			cw, _ := numOf(child, "width")
			ch, _ := numOf(child, "height")
			if axis == "horizontal" && w > 0 {
				child.Set("x", Round4(w-cx-cw))
			}
			if axis == "vertical" && h > 0 {
				child.Set("y", Round4(h-cy-ch))
			}
		}
		if err := mirrorCreateTree(child, axis); err != nil {
			return err
		}
	}
	if (axis == "horizontal" && flowRow) || (axis == "vertical" && flowCol) {
		slices.Reverse(children)
		node.Set("children", children)
	}
	return nil
}

func MirrorOps(doc *Document, ids []string, args *jsonv.Object) (*MirrorPlan, error) {
	if len(ids) == 0 {
		return nil, errors.New("mirror_nodes needs at least one id")
	}
	if len(ids) > 500 {
		return nil, errors.New("mirror_nodes accepts at most 500 ids")
	}
	axis := args.Str("axis")
	if axis != "horizontal" && axis != "vertical" {
		return nil, fmt.Errorf(`unknown axis %q; use horizontal or vertical`, axis)
	}
	copyMode := args.Bool("copy")
	gap := 0.0
	if args.Has("gap") {
		gap = args.Num("gap")
		if math.IsNaN(gap) || math.IsInf(gap, 0) {
			return nil, errors.New("gap must be a finite number")
		}
	}

	seen := map[string]bool{}
	unique := make([]string, 0, len(ids))
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	var missing []string
	for _, id := range unique {
		if GetNode(doc, id) == nil {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("nodes do not exist: %s", joinStrings(missing, ", "))
	}

	roots := make([]*Node, 0, len(unique))
	var parentID any
	hasParent := false
	for _, id := range unique {
		n := GetNode(doc, id)
		t := n.Str("type")
		if t == "page" || t == "sprite_layer" || t == "connector" {
			return nil, fmt.Errorf(`"%s" is %s; mirror_nodes cannot mirror %s nodes`, id, t, t)
		}
		if !copyMode {
			if owner := CopyOwner(doc, n); owner != nil {
				return nil, fmt.Errorf(`"%s" is a copy inside instance "%s"; mirror with copy: true or detach it`, id, owner.Str("id"))
			}
		}
		pid := mustGet(n, "parentId")
		if !hasParent {
			parentID = pid
			hasParent = true
		} else if pid != parentID {
			return nil, fmt.Errorf(`mirror_nodes requires nodes with the same parent ("%s" is in %s, expected %s)`, id, parentLabel(pid), parentLabel(parentID))
		}
		roots = append(roots, n)
	}

	minX, minY := math.Inf(1), math.Inf(1)
	maxX, maxY := math.Inf(-1), math.Inf(-1)
	for _, n := range roots {
		x, _ := numOf(n, "x")
		y, _ := numOf(n, "y")
		w, _ := numOf(n, "width")
		h, _ := numOf(n, "height")
		minX = math.Min(minX, x)
		minY = math.Min(minY, y)
		maxX = math.Max(maxX, x+w)
		maxY = math.Max(maxY, y+h)
	}

	if copyMode {
		dup, err := DuplicateOps(doc, unique, jsonv.NewObject("offset", 0.0))
		if err != nil {
			return nil, err
		}
		for i, opRaw := range dup.Ops {
			opObj := opRaw.(*jsonv.Object)
			node := opObj.Obj("node")
			src := roots[i]
			sx, _ := numOf(src, "x")
			sy, _ := numOf(src, "y")
			sw, _ := numOf(src, "width")
			sh, _ := numOf(src, "height")
			if axis == "horizontal" {
				node.Set("x", Round4(maxX+gap+(maxX-(sx+sw))))
				node.Set("y", sy)
			} else {
				node.Set("x", sx)
				node.Set("y", Round4(maxY+gap+(maxY-(sy+sh))))
			}
			if err := mirrorCreateTree(node, axis); err != nil {
				return nil, err
			}
		}
		return &MirrorPlan{Ops: dup.Ops, IDs: dup.Copies}, nil
	}

	ops := []any{}
	var visit func(node *Node, setX, setY bool, nx, ny float64) error
	visit = func(node *Node, setX, setY bool, nx, ny float64) error {
		props, err := mirrorNodeFields(node, axis)
		if err != nil {
			return err
		}
		curX, _ := numOf(node, "x")
		curY, _ := numOf(node, "y")
		if setX && nx != curX {
			props.Set("x", nx)
		}
		if setY && ny != curY {
			props.Set("y", ny)
		}
		if props.Len() > 0 {
			if node.Str("type") == "path" && props.Has("d") {
				props.Set("normalize", false)
			}
			ops = append(ops, jsonv.NewObject("op", "update", "id", node.Str("id"), "props", props))
		}
		if IsContainer(node.Str("type")) {
			children := node.Strings("children")
			if len(children) > 0 {
				pw, _ := numOf(node, "width")
				ph, _ := numOf(node, "height")
				layout := node.Obj("layout")
				flowRow := node.Str("type") == "frame" && layout != nil && layout.Str("mode") == "row"
				flowCol := node.Str("type") == "frame" && layout != nil && layout.Str("mode") == "column"
				for _, cid := range children {
					child := GetNode(doc, cid)
					if child == nil {
						continue
					}
					ct := child.Str("type")
					if ct == "connector" || ct == "page" || ct == "sprite_layer" {
						continue
					}
					abs := (!flowRow && !flowCol) || child.Str("layoutPositioning") == "absolute"
					cSetX, cSetY := false, false
					cnx, cny := 0.0, 0.0
					if abs {
						cx, _ := numOf(child, "x")
						cy, _ := numOf(child, "y")
						cw, _ := numOf(child, "width")
						ch, _ := numOf(child, "height")
						if axis == "horizontal" && pw > 0 {
							cSetX = true
							cnx = Round4(pw - cx - cw)
						}
						if axis == "vertical" && ph > 0 {
							cSetY = true
							cny = Round4(ph - cy - ch)
						}
					}
					if err := visit(child, cSetX, cSetY, cnx, cny); err != nil {
						return err
					}
				}
				if (axis == "horizontal" && flowRow) || (axis == "vertical" && flowCol) {
					rev := append([]string(nil), children...)
					slices.Reverse(rev)
					for idx, cid := range rev {
						ops = append(ops, jsonv.NewObject("op", "move", "id", cid, "parentId", node.Str("id"), "index", float64(idx)))
					}
				}
			}
		}
		return nil
	}

	for _, n := range roots {
		x, _ := numOf(n, "x")
		y, _ := numOf(n, "y")
		w, _ := numOf(n, "width")
		h, _ := numOf(n, "height")
		setX, setY := false, false
		nx, ny := 0.0, 0.0
		if len(roots) > 1 {
			if axis == "horizontal" {
				setX = true
				nx = Round4(minX + (maxX - (x + w)))
			} else {
				setY = true
				ny = Round4(minY + (maxY - (y + h)))
			}
		}
		if err := visit(n, setX, setY, nx, ny); err != nil {
			return nil, err
		}
	}

	return &MirrorPlan{Ops: ops, IDs: unique}, nil
}

func joinStrings(xs []string, sep string) string {
	return strings.Join(xs, sep)
}

func parentLabel(pid any) string {
	if s, ok := pid.(string); ok && s != "" {
		return s
	}
	return "canvas"
}
