package core

import (
	"math"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

// HasResponsiveFrames reports whether any frame in doc declares responsive rules.
func HasResponsiveFrames(doc *Document) bool {
	if doc == nil {
		return false
	}
	nodes := Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if n != nil && n.Str("type") == "frame" && len(n.Arr("responsive")) > 0 {
			return true
		}
	}
	return false
}

// ResolveRuleBounds resolves minWidth and maxWidth of a responsive rule against doc tokens.
func ResolveRuleBounds(doc *Document, rule *jsonv.Object, mode string) (minW, maxW float64, hasMin, hasMax bool) {
	if rule == nil {
		return
	}
	if v, ok := rule.Get("minWidth"); ok && v != nil {
		if f, ok := ResolveLength(doc, v, mode); ok {
			minW, hasMin = f, true
		}
	}
	if v, ok := rule.Get("maxWidth"); ok && v != nil {
		if f, ok := ResolveLength(doc, v, mode); ok {
			maxW, hasMax = f, true
		}
	}
	return
}

// MatchingResponsiveRules returns all responsive rules on frame that match width (or frame.width).
func MatchingResponsiveRules(doc *Document, frame *Node, width float64, hasWidth bool) []*jsonv.Object {
	if frame == nil || frame.Str("type") != "frame" {
		return nil
	}
	rules := frame.Arr("responsive")
	if len(rules) == 0 {
		return nil
	}
	w := width
	if !hasWidth {
		wv, ok := frame.Get("width")
		if !ok {
			return nil
		}
		f, isNum := wv.(float64)
		if !isNum || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil
		}
		w = f
	}
	mode := ModeOf(doc, frame)
	var out []*jsonv.Object
	for _, item := range rules {
		rule, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		minW, maxW, hasMin, hasMax := ResolveRuleBounds(doc, rule, mode)
		if !hasMin && !hasMax {
			continue
		}
		if hasMin && w < minW {
			continue
		}
		if hasMax && w > maxW {
			continue
		}
		out = append(out, rule)
	}
	return out
}

func applyResponsiveChildOverride(node *Node, ov *jsonv.Object) *Node {
	next := node.Spread()
	if v, ok := ov.Get("visible"); ok && next.Has("visible") {
		next.Set("visible", v)
	}
	if v, ok := ov.Get("width"); ok && next.Has("width") {
		next.Set("width", v)
	}
	if v, ok := ov.Get("height"); ok && next.Has("height") {
		next.Set("height", v)
	}
	if v, ok := ov.Get("fontSize"); ok {
		if t := node.Str("type"); t == "text" || t == "shape" {
			next.Set("fontSize", v)
		}
	}
	if v, ok := ov.Get("layoutGrow"); ok {
		next.Set("layoutGrow", v)
	}
	return next
}

// ResolveResponsiveNode returns node with active responsive layout and ancestor child overrides applied.
func ResolveResponsiveNode(doc *Document, node *Node) *Node {
	if node == nil || !HasResponsiveFrames(doc) {
		return node
	}
	if t := node.Str("type"); t == "page" || t == "sprite_layer" {
		return node
	}
	cur := node
	changed := false
	nodeID := node.Str("id")

	// Collect ancestor responsive frames (outermost to innermost so closer ancestors win).
	var ancestors []*Node
	pid, hasPid := ParentID(node)
	for depth := 0; hasPid && pid != "" && depth < 200; depth++ {
		anc := GetNode(doc, pid)
		if anc == nil {
			break
		}
		if anc.Str("type") == "frame" && len(anc.Arr("responsive")) > 0 {
			ancestors = append(ancestors, anc)
		}
		pid, hasPid = ParentID(anc)
	}
	for _, anc := range slices.Backward(ancestors) {
		for _, rule := range MatchingResponsiveRules(doc, anc, 0, false) {
			if kids := rule.Obj("children"); kids != nil {
				if ov := kids.Obj(nodeID); ov != nil {
					cur = applyResponsiveChildOverride(cur, ov)
					changed = true
				}
			}
		}
	}

	if cur.Str("type") == "frame" && len(cur.Arr("responsive")) > 0 {
		var effW float64
		var hasW bool
		if wv, ok := cur.Get("width"); ok {
			if f, isNum := wv.(float64); isNum {
				effW, hasW = f, true
			}
		}
		matched := MatchingResponsiveRules(doc, cur, effW, hasW)
		if len(matched) > 0 {
			var nextLayout *jsonv.Object
			for _, rule := range matched {
				if l := rule.Obj("layout"); l != nil {
					nextLayout = l
				}
			}
			if nextLayout != nil {
				cur = cur.Spread()
				cur.Set("layout", nextLayout)
				changed = true
			}
		}
	}

	if !changed {
		return node
	}
	return cur
}

// ResolveResponsiveDoc returns a lightweight document view with active responsive overrides baked in.
func ResolveResponsiveDoc(doc *Document) *Document {
	if !HasResponsiveFrames(doc) {
		return doc
	}
	srcNodes := Nodes(doc)
	var nextNodes *jsonv.Object
	for _, id := range srcNodes.Keys() {
		raw := srcNodes.Obj(id)
		if raw == nil {
			continue
		}
		eff := ResolveResponsiveNode(doc, raw)
		if eff != raw {
			if nextNodes == nil {
				nextNodes = srcNodes.Spread()
			}
			nextNodes.Set(id, eff)
		}
	}
	if nextNodes == nil {
		return doc
	}
	out := doc.Spread()
	out.Set("nodes", nextNodes)
	return out
}

func respFmtNum(n float64) string {
	return jsonv.FormatNumber(math.Round(n*1000) / 1000)
}

func respCSSLen(doc *Document, v any, mode string, vars bool) string {
	if s, ok := v.(string); ok && strings.HasPrefix(s, "$") {
		if vars {
			return "var(" + CSSVarName(s[1:]) + ")"
		}
		if r, ok := ResolveLength(doc, s, mode); ok {
			return respFmtNum(r) + "px"
		}
		return s
	}
	if f, ok := v.(float64); ok {
		return respFmtNum(f) + "px"
	}
	return jsString(v)
}

func respLayoutDecls(doc *Document, l *jsonv.Object, mode string, vars bool) []string {
	var decls []string
	var pad string
	p, _ := l.Get("padding")
	if arr, ok := p.([]any); ok {
		parts := make([]string, len(arr))
		for i, item := range arr {
			parts[i] = respCSSLen(doc, item, mode, vars)
		}
		pad = strings.Join(parts, " ")
	} else {
		pad = respCSSLen(doc, p, mode, vars)
	}
	lmode := l.Str("mode")
	if lmode == "grid" {
		track := func(v any) string {
			if s, ok := v.(string); ok {
				if s == "hug" {
					return "auto"
				}
				if !strings.HasPrefix(s, "$") {
					return "minmax(0," + s + ")"
				}
			}
			return respCSSLen(doc, v, mode, vars)
		}
		decls = append(decls, "display:grid!important")
		cols := l.Arr("columns")
		if len(cols) == 0 {
			cols = []any{"1fr"}
		}
		colParts := make([]string, len(cols))
		for i, c := range cols {
			colParts[i] = track(c)
		}
		decls = append(decls, "grid-template-columns:"+strings.Join(colParts, " ")+"!important")
		if rows := l.Arr("rows"); len(rows) > 0 {
			rowParts := make([]string, len(rows))
			for i, r := range rows {
				rowParts[i] = track(r)
			}
			decls = append(decls, "grid-template-rows:"+strings.Join(rowParts, " ")+"!important")
		}
		gap, _ := l.Get("gap")
		decls = append(decls, "gap:"+respCSSLen(doc, gap, mode, vars)+"!important")
		if cg, ok := l.Get("columnGap"); ok && cg != nil {
			decls = append(decls, "column-gap:"+respCSSLen(doc, cg, mode, vars)+"!important")
		}
		if rg, ok := l.Get("rowGap"); ok && rg != nil {
			decls = append(decls, "row-gap:"+respCSSLen(doc, rg, mode, vars)+"!important")
		}
		decls = append(decls, "padding:"+pad+"!important")
		decls = append(decls, "justify-items:"+l.Str("align")+"!important")
		decls = append(decls, "align-items:"+l.Str("align")+"!important")
		decls = append(decls, "justify-content:"+gridJustifyMap[l.Str("justify")]+"!important")
	} else if lmode == "row" || lmode == "column" {
		decls = append(decls, "display:flex!important")
		decls = append(decls, "flex-direction:"+lmode+"!important")
		gap, _ := l.Get("gap")
		decls = append(decls, "gap:"+respCSSLen(doc, gap, mode, vars)+"!important")
		decls = append(decls, "padding:"+pad+"!important")
		decls = append(decls, "align-items:"+alignMap[l.Str("align")]+"!important")
		decls = append(decls, "justify-content:"+justifyMap[l.Str("justify")]+"!important")
		wrap := "nowrap"
		if l.Bool("wrap") {
			wrap = "wrap"
		}
		decls = append(decls, "flex-wrap:"+wrap+"!important")
	} else {
		decls = append(decls, "display:block!important")
	}
	return decls
}

func respChildDecls(doc *Document, ov *jsonv.Object, mode string, vars bool) []string {
	var decls []string
	if v, ok := ov.Get("visible"); ok && v == false {
		decls = append(decls, "display:none!important")
	}
	if v, ok := ov.Get("width"); ok && v != nil {
		switch tv := v.(type) {
		case float64:
			decls = append(decls, "width:"+respFmtNum(tv)+"px!important")
		case string:
			if tv == "hug" {
				decls = append(decls, "width:max-content!important")
			} else {
				decls = append(decls, "width:100%!important")
			}
		}
	}
	if v, ok := ov.Get("height"); ok && v != nil {
		switch tv := v.(type) {
		case float64:
			decls = append(decls, "height:"+respFmtNum(tv)+"px!important")
		case string:
			if tv == "hug" {
				decls = append(decls, "height:max-content!important")
			} else {
				decls = append(decls, "height:100%!important")
			}
		}
	}
	if v, ok := ov.Get("fontSize"); ok && v != nil {
		decls = append(decls, "font-size:"+respCSSLen(doc, v, mode, vars)+"!important")
	}
	if v, ok := ov.Get("layoutGrow"); ok {
		if f, isNum := v.(float64); isNum {
			decls = append(decls, "flex-grow:"+respFmtNum(f)+"!important")
		}
	}
	return decls
}

func respSubtreeIDs(doc *Document, rootID string) []string {
	var ids []string
	seen := map[string]bool{}
	var walk func(id string)
	walk = func(id string) {
		if seen[id] {
			return
		}
		seen[id] = true
		n := GetNode(doc, id)
		if n == nil {
			return
		}
		ids = append(ids, id)
		for _, c := range n.Strings("children") {
			walk(c)
		}
	}
	if rootID != "" {
		walk(PaintRootID(doc, rootID))
	} else {
		roots, _ := PageRoots(doc, "")
		for _, id := range roots {
			walk(id)
		}
	}
	return ids
}

func escapeAttrID(id string) string {
	id = strings.ReplaceAll(id, `\`, `\\`)
	return strings.ReplaceAll(id, `"`, `\"`)
}

// ResponsiveStylesheet generates `@container` CSS rules for all responsive frames in doc (or under rootID).
func ResponsiveStylesheet(doc *Document, rootID string, vars bool) string {
	if !HasResponsiveFrames(doc) {
		return ""
	}
	var b strings.Builder
	for _, id := range respSubtreeIDs(doc, rootID) {
		n := GetNode(doc, id)
		if n == nil || n.Str("type") != "frame" {
			continue
		}
		rules := n.Arr("responsive")
		if len(rules) == 0 {
			continue
		}
		mode := ModeOf(doc, n)
		namePrefix := ""
		if cn := n.Str("containerName"); cn != "" {
			namePrefix = cn + " "
		}
		for _, item := range rules {
			rule, ok := item.(*jsonv.Object)
			if !ok {
				continue
			}
			minW, maxW, hasMin, hasMax := ResolveRuleBounds(doc, rule, mode)
			var conds []string
			if hasMin {
				conds = append(conds, "(min-width:"+respFmtNum(minW)+"px)")
			}
			if hasMax {
				conds = append(conds, "(max-width:"+respFmtNum(maxW)+"px)")
			}
			if len(conds) == 0 {
				continue
			}
			var inner strings.Builder
			if l := rule.Obj("layout"); l != nil {
				decls := respLayoutDecls(doc, l, mode, vars)
				if len(decls) > 0 {
					inner.WriteString(`[data-paprika-id="`)
					inner.WriteString(escapeAttrID(n.Str("id")))
					inner.WriteString(`"]{`)
					inner.WriteString(strings.Join(decls, ";"))
					inner.WriteByte('}')
				}
			}
			if kids := rule.Obj("children"); kids != nil {
				for _, cid := range kids.Keys() {
					ov := kids.Obj(cid)
					if ov == nil {
						continue
					}
					cm := mode
					if cn := GetNode(doc, cid); cn != nil {
						cm = ModeOf(doc, cn)
					}
					decls := respChildDecls(doc, ov, cm, vars)
					if len(decls) > 0 {
						inner.WriteString(`[data-paprika-id="`)
						inner.WriteString(escapeAttrID(cid))
						inner.WriteString(`"]{`)
						inner.WriteString(strings.Join(decls, ";"))
						inner.WriteByte('}')
					}
				}
			}
			if inner.Len() > 0 {
				b.WriteString("@container ")
				b.WriteString(namePrefix)
				b.WriteString(strings.Join(conds, " and "))
				b.WriteByte('{')
				b.WriteString(inner.String())
				b.WriteByte('}')
			}
		}
	}
	return b.String()
}
