package core

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var contourKeys = map[string]bool{"children": true, "clip": true, "contour": true, "contourPath": true}

var pathOnlyKeys = []string{"d", "fillRule", "strokeCap", "strokeJoin", "viewBox", "preserveAspectRatio"}

func frameOnlyKeys() []string {
	shape := KnownKeys("rect")
	var out []string
	for _, k := range NodeSchemas["frame"].Keys() {
		if !shape[k] && !contourKeys[k] {
			out = append(out, k)
		}
	}
	return out
}

func IsFlatShape(typ string) bool { return typ == "rect" || typ == "ellipse" || typ == "path" }

func siblingList(doc *Document, parentID any) []string {
	pid, ok := parentID.(string)
	if !ok {
		return doc.Strings("rootIds")
	}
	p := GetNode(doc, pid)
	if p == nil || !IsContainer(p.Str("type")) {
		return nil
	}
	return p.Strings("children")
}

func parentFlows(doc *Document, parentID any) bool {
	pid, ok := parentID.(string)
	if !ok {
		return false
	}
	p := GetNode(doc, pid)
	if p == nil || p.Str("type") != "frame" {
		return false
	}
	lay := p.Obj("layout")
	return lay != nil && lay.Str("mode") != "none"
}

func showSize(v any) string {
	switch t := v.(type) {
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case string:
		return t
	}
	return fmt.Sprint(v)
}

func sameAspect(w, h, vw, vh float64) bool {
	return math.Abs(w*vh-h*vw) <= 1e-9*math.Max(w*vh, h*vw)
}

func boxOf(node *Node, what string) (float64, float64, error) {
	wv, _ := node.Get("width")
	hv, _ := node.Get("height")
	w, wok := wv.(float64)
	h, hok := hv.(float64)
	if !wok || !hok {
		return 0, 0, fmt.Errorf(`"%s" is sized %s × %s; give it a width and height in px before %s`, node.Str("id"), showSize(wv), showSize(hv), what)
	}
	return w, h, nil
}

func scaledStroke(node *Node, s float64, what string) (any, error) {
	width, _ := node.Obj("stroke").Get("width")
	if s == 1 {
		return width, nil
	}
	n, ok := width.(float64)
	if !ok {
		return nil, fmt.Errorf(`"%s" has the stroke width %s, and its viewBox scales the stroke by %s; set the width as a number before %s`, node.Str("id"), showSize(width), jsonv.FormatNumber(Round4(s)), what)
	}
	return Round4(n * s), nil
}

func frameFromPath(node *Node) (*jsonv.Object, error) {
	w, h, err := boxOf(node, "it becomes a frame")
	if err != nil {
		return nil, err
	}
	viewBox := []any{0.0, 0.0, w, h}
	s := 1.0
	if vb := node.Arr("viewBox"); vb != nil {
		vx, vy, vw, vh := vb[0].(float64), vb[1].(float64), vb[2].(float64), vb[3].(float64)
		s = math.Min(w/vw, h/vh)
		if node.Str("preserveAspectRatio") == "none" || sameAspect(w, h, vw, vh) {
			viewBox = vb
		} else {
			viewBox = []any{Round4(vx - (w/s-vw)/2), Round4(vy - (h/s-vh)/2), Round4(w / s), Round4(h / s)}
		}
	}
	next := node.Spread()
	next.Set("type", "frame")
	next.Set("children", []any{})
	next.Set("clip", true)
	next.Set("contour", "path")
	for _, k := range pathOnlyKeys {
		next.Delete(k)
	}
	d, _ := node.Get("d")
	rule, _ := node.Get("fillRule")
	capV, _ := node.Get("strokeCap")
	join, _ := node.Get("strokeJoin")
	next.Set("contourPath", jsonv.NewObject("d", d, "viewBox", viewBox, "fillRule", rule, "strokeCap", capV, "strokeJoin", join))
	if st := node.Obj("stroke"); st != nil {
		position := "center"
		if fill, ok := node.Get("fill"); StrokePositionOf(node) == "outside" && ok && fill != nil && fill != "" {
			position = "outside"
		}
		width, err := scaledStroke(node, s, "it becomes a frame")
		if err != nil {
			return nil, err
		}
		ns := st.Spread()
		ns.Set("position", position)
		ns.Set("width", width)
		next.Set("stroke", ns)
	}
	return next, nil
}

func frameFromShape(doc *Document, node *Node) (*jsonv.Object, error) {
	id := node.Str("id")
	typ := node.Str("type")
	if !IsFlatShape(typ) {
		return nil, fmt.Errorf(`"%s" is %s; only a rect, ellipse or path can become a frame`, id, typ)
	}
	if owner := CopyOwner(doc, node); owner != nil {
		return nil, fmt.Errorf(`"%s" is a copy inside the instance "%s"; edit the component or detach it`, id, owner.Str("id"))
	}
	if host := InstanceOwner(doc, id); host != nil {
		return nil, fmt.Errorf("%s", inInstance(host.Str("id")))
	}
	if typ == "path" {
		return frameFromPath(node)
	}
	next := node.Spread()
	next.Set("type", "frame")
	next.Set("children", []any{})
	next.Set("clip", true)
	if typ == "ellipse" {
		next.Set("contour", "ellipse")
	}
	return next, nil
}

func contourOf(node *Node) string {
	if c := node.Str("contour"); c != "" {
		return c
	}
	return "rect"
}

func contourMismatch(node *Node, shape string) string {
	contour := contourOf(node)
	if shape == "ellipse" && contour == "rect" {
		w, wok := node.Get("width")
		h, _ := node.Get("height")
		r, _ := node.Get("radius")
		if wf, ok := w.(float64); ok && wok && w == h && r == wf/2 {
			return ""
		}
	}
	if contour == shape {
		return ""
	}
	return fmt.Sprintf(`"%s" has the contour "%s", so it converts back to a %s, not a %s`, node.Str("id"), contour, contour, shape)
}

func pathFromFrame(node *Node, next *jsonv.Object) error {
	cp := node.Obj("contourPath")
	w, h, err := boxOf(node, "it becomes a path")
	if err != nil {
		return err
	}
	vb := cp.Arr("viewBox")
	vw, vh := vb[2].(float64), vb[3].(float64)
	if !sameAspect(w, h, vw, vh) {
		return fmt.Errorf(`"%s" is %s × %s but its contour viewBox is %s × %s; a path keeps the proportions of its viewBox, so give the frame the same proportions first`,
			node.Str("id"), jsonv.FormatNumber(w), jsonv.FormatNumber(h), jsonv.FormatNumber(vw), jsonv.FormatNumber(vh))
	}
	for _, k := range []string{"d", "fillRule", "strokeCap", "strokeJoin", "viewBox"} {
		v, _ := cp.Get(k)
		next.Set(k, v)
	}
	st := node.Obj("stroke")
	if st == nil {
		return nil
	}
	if StrokePositionOf(node) == "inside" {
		return fmt.Errorf(`"%s" has an inside stroke, and a path has no inside; set stroke.position to "center" or "outside" first`, node.Str("id"))
	}
	width, err := scaledStroke(node, vw/w, "it becomes a path")
	if err != nil {
		return err
	}
	ns := st.Spread()
	ns.Set("width", width)
	next.Set("stroke", ns)
	return nil
}

func shapeFromFrame(doc *Document, node *Node, shape string, radius any, hasRadius bool, props *jsonv.Object) (*jsonv.Object, error) {
	id := node.Str("id")
	if node.Str("type") != "frame" {
		return nil, fmt.Errorf(`"%s" is %s; convert_to_shape needs a frame`, id, node.Str("type"))
	}
	if owner := CopyOwner(doc, node); owner != nil {
		return nil, fmt.Errorf(`"%s" is a copy inside the instance "%s"; edit the component or detach it`, id, owner.Str("id"))
	}
	var busy []string
	if len(node.Arr("children")) > 0 {
		busy = append(busy, "children")
	}
	if clip, _ := node.Get("clip"); clip != true {
		busy = append(busy, "clip off")
	}
	for _, k := range frameOnlyKeys() {
		if v, ok := node.Get(k); ok && v != nil {
			busy = append(busy, k)
		}
	}
	if len(busy) > 0 {
		return nil, fmt.Errorf(`"%s" has frame content (%s); empty it first, only a plain frame converts back to a %s`, id, strings.Join(busy, ", "), shape)
	}
	if msg := contourMismatch(node, shape); msg != "" {
		return nil, fmt.Errorf("%s", msg)
	}
	if hasRadius && shape != "ellipse" {
		return nil, fmt.Errorf("radius only restores an ellipse")
	}
	next := node.Spread()
	next.Set("type", shape)
	for k := range contourKeys {
		next.Delete(k)
	}
	switch {
	case shape == "ellipse" && contourOf(node) == "rect":
		if hasRadius {
			next.Set("radius", radius)
		} else {
			next.Set("radius", 0.0)
		}
	case hasRadius:
		next.Set("radius", radius)
	}
	if shape == "path" {
		if err := pathFromFrame(node, next); err != nil {
			return nil, err
		}
	}
	if props != nil {
		allowed := KnownKeys(shape)
		var bad []string
		for _, k := range props.Keys() {
			if !allowed[k] || k == "id" || k == "type" || k == "parentId" {
				bad = append(bad, k)
			}
		}
		if len(bad) > 0 {
			return nil, fmt.Errorf("props cannot set %s on a %s", strings.Join(bad, ", "), shape)
		}
		for _, k := range props.Keys() {
			v, _ := props.Get(k)
			if v == nil {
				next.Delete(k)
			} else {
				next.Set(k, v)
			}
		}
	}
	return next, nil
}

func shapeInverse(node *Node) *jsonv.Object {
	op := jsonv.NewObject("op", "convert", "to", "shape", "id", node.Str("id"), "shape", node.Str("type"))
	if node.Str("type") == "path" {
		vb, ok := node.Get("viewBox")
		if !ok {
			vb = nil
		}
		props := jsonv.NewObject("viewBox", vb)
		if st, has := node.Get("stroke"); has && st != nil {
			props.Set("stroke", st)
		}
		op.Set("props", props)
	}
	return op
}

func adoptPlan(doc *Document, shape *Node, adopt []string, frame *jsonv.Object) ([]any, error) {
	if len(adopt) == 0 {
		return nil, nil
	}
	id := shape.Str("id")
	if shape.Num("rotation") != 0 {
		return nil, fmt.Errorf(`"%s" is rotated; adopting content into it would move the content, rotate it back first`, id)
	}
	parent, _ := shape.Get("parentId")
	if parentFlows(doc, parent) {
		return nil, fmt.Errorf(`"%v" has a layout: its children follow the flow, so content cannot be adopted into "%s"`, parent, id)
	}
	siblings := siblingList(doc, parent)
	var unique []string
	for _, a := range adopt {
		if !slices.Contains(unique, a) {
			unique = append(unique, a)
		}
	}
	picked := make([]*Node, 0, len(unique))
	for _, aid := range unique {
		n := GetNode(doc, aid)
		if n == nil {
			return nil, fmt.Errorf(`node "%s" does not exist`, aid)
		}
		if aid == id {
			return nil, fmt.Errorf(`"%s" cannot adopt itself`, aid)
		}
		switch n.Str("type") {
		case "page":
			return nil, fmt.Errorf(`"%s" is a page`, aid)
		case "connector":
			return nil, fmt.Errorf(`"%s" is a connector; its position follows its ends`, aid)
		}
		np, _ := n.Get("parentId")
		if np != parent {
			return nil, fmt.Errorf(`"%s" is not a sibling of "%s" (same parent required)`, aid, id)
		}
		if owner := CopyOwner(doc, n); owner != nil {
			return nil, fmt.Errorf(`"%s" is a copy inside the instance "%s"; edit the instance instead`, aid, owner.Str("id"))
		}
		picked = append(picked, n)
	}
	slices.SortStableFunc(picked, func(a, b *Node) int {
		return slices.Index(siblings, a.Str("id")) - slices.Index(siblings, b.Str("id"))
	})
	stroke := 0.0
	if s := frame.Obj("stroke"); s != nil && frame.Str("contour") != "path" && StrokePositionOf(frame) == "inside" {
		sw, _ := s.Get("width")
		stroke, _ = ResolveLength(doc, sw, ModeOf(doc, shape))
	}
	var ops []any
	for _, n := range picked {
		ops = append(ops,
			jsonv.NewObject("op", "move", "id", n.Str("id"), "parentId", id),
			jsonv.NewObject("op", "update", "id", n.Str("id"), "props", jsonv.NewObject(
				"x", Round4(n.Num("x")-shape.Num("x")-stroke),
				"y", Round4(n.Num("y")-shape.Num("y")-stroke),
			)),
		)
	}
	return ops, nil
}

func convertToFrame(doc *Document, op *jsonv.Object, i int, ctx *applyCtx) (any, *jsonv.Object, error) {
	id, err := ctx.resolveRef(op.Str("id"), i, op.Str("op"), "id")
	if err != nil {
		return nil, nil, err
	}
	adopt, err := ctx.resolveRefList(op.Strings("adopt"), i, op.Str("op"), "adopt")
	if err != nil {
		return nil, nil, err
	}
	node := GetNode(doc, id)
	if node == nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "id", "not_found", "", `node "%s" does not exist`, id)
	}
	next, err := frameFromShape(doc, node)
	if err != nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "", "invalid_conversion", "", "%s", err.Error())
	}
	plan, err := adoptPlan(doc, node, adopt, next)
	if err != nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "adopt", "invalid_conversion", "", "%s", err.Error())
	}
	parsed, perr := z.Parse(NodeSchema, next)
	if perr != nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "", "invalid_conversion", "", `invalid conversion of "%s": %s`, id, formatZod(perr))
	}
	inverse := []any{shapeInverse(node)}
	Nodes(doc).Set(id, parsed)
	for _, sub := range plan {
		subOp, serr := z.Parse(OpSchema, sub)
		if serr != nil {
			return nil, nil, opErr(i, "invalid operation: %s", formatZod(serr))
		}
		inv, _, aerr := applyOne(doc, subOp.(*jsonv.Object), i, ctx, nil, nil)
		if aerr != nil {
			return nil, nil, aerr
		}
		inverse = append(flatten(inv), inverse...)
	}
	resolved := jsonv.NewObject("op", "convert_to_frame", "id", id)
	if op.Has("adopt") {
		resolved.Set("adopt", stringsToAny(adopt))
	}
	return inverse, resolved, nil
}

func convertToShape(doc *Document, op *jsonv.Object, i int, ctx *applyCtx) (any, *jsonv.Object, error) {
	id, err := ctx.resolveRef(op.Str("id"), i, op.Str("op"), "id")
	if err != nil {
		return nil, nil, err
	}
	node := GetNode(doc, id)
	if node == nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "id", "not_found", "", `node "%s" does not exist`, id)
	}
	radius, hasRadius := op.Get("radius")
	next, err := shapeFromFrame(doc, node, op.Str("shape"), radius, hasRadius, op.Obj("props"))
	if err != nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "", "invalid_conversion", "", "%s", err.Error())
	}
	parsed, perr := z.Parse(NodeSchema, next)
	if perr != nil {
		return nil, nil, opErrMeta(i, op.Str("op"), id, "", "invalid_conversion", "", `invalid conversion of "%s": %s`, id, formatZod(perr))
	}
	Nodes(doc).Set(id, parsed)
	resolved := op.Spread()
	resolved.Set("id", id)
	return jsonv.NewObject("op", "convert", "to", "frame", "id", id), resolved, nil
}
