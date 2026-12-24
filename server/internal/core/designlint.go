package core

import (
	"math"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var (
	dlColorProps  = map[string]bool{"fill": true, "stroke": true, "color": true, "shadow": true}
	dlSkipTypes   = map[string]bool{"page": true, "group": true, "sprite_layer": true}
	dlRadiusTypes = map[string]bool{"frame": true, "rect": true, "image": true, "embed": true, "sprite": true}
	dlPropTypes   = map[string][]string{
		"fill": {"color"}, "stroke": {"color"}, "color": {"color"}, "shadow": {"color"},
		"fontFamily": {"fontFamily"}, "fontSize": {"fontSize", "length"}, "fontWeight": {"fontWeight"},
		"lineHeight": {"lineHeight", "length"}, "letterSpacing": {"letterSpacing", "length"},
		"radius": {"length"}, "gap": {"length"}, "padding": {"length"}, "strokeWidth": {"length"},
	}
)

type dlRule struct {
	id, text string
	check    *jsonv.Object
	source   any
}

func designPropValues(n *Node, prop string) []any {
	out := []any{}
	typ := n.Str("type")
	text := typ == "text" || typ == "shape"
	get := func(o *jsonv.Object, k string) any {
		if o == nil {
			return nil
		}
		v, _ := o.Get(k)
		return v
	}
	runs := func(k string) {
		if typ != "text" {
			return
		}
		for _, r := range n.Arr("runs") {
			out = append(out, get(asObj(r), k))
		}
	}
	switch prop {
	case "fill":
		if typ != "connector" {
			if v, ok := n.Get("fill"); ok {
				if s, isStr := v.(string); isStr {
					out = append(out, s)
				}
			}
		}
	case "stroke":
		if st := n.Obj("stroke"); st != nil {
			out = append(out, get(st, "color"))
		}
	case "strokeWidth":
		if st := n.Obj("stroke"); st != nil {
			out = append(out, get(st, "width"))
		}
	case "color":
		if text {
			out = append(out, get(n, "color"))
		}
		runs("color")
	case "fontFamily", "fontSize", "fontWeight", "lineHeight":
		if text {
			out = append(out, get(n, prop))
		}
		if prop == "fontSize" {
			runs("fontSize")
		}
	case "letterSpacing":
		if typ == "text" {
			out = append(out, get(n, "letterSpacing"))
		}
	case "radius":
		if dlRadiusTypes[typ] {
			v := get(n, "radius")
			if arr, ok := v.([]any); ok {
				out = append(out, arr...)
			} else {
				out = append(out, v)
			}
		}
	case "gap", "padding":
		if typ != "frame" {
			break
		}
		layout := n.Obj("layout")
		if layout == nil || layout.Str("mode") == "none" {
			break
		}
		v := get(layout, prop)
		if arr, ok := v.([]any); ok {
			out = append(out, arr...)
		} else {
			out = append(out, v)
		}
	case "shadow":
		if ref, ok := shadowTokenRef(n); ok {
			out = append(out, ref)
		} else {
			for _, s := range shadowNodes(n) {
				out = append(out, get(s, "color"))
			}
		}
	}
	kept := out[:0]
	for _, v := range out {
		if v != nil {
			kept = append(kept, v)
		}
	}
	return kept
}

func dlNeutral(v any) bool {
	switch t := v.(type) {
	case float64:
		return t == 0
	case string:
		s := strings.ToLower(jsonv.Trim(t))
		return s == "" || s == "transparent" || s == "none" || s == "auto" || s == "normal" || s == "0"
	}
	return true
}

func dlRef(v any) (string, bool) {
	s, ok := v.(string)
	if !ok || !strings.HasPrefix(s, "$") {
		return "", false
	}
	return s[1:], true
}

func dlColor(v any) (RGBA, bool) {
	s, ok := v.(string)
	if !ok {
		return RGBA{}, false
	}
	return ParseColor(s)
}

func dlFamily(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	f := jsonv.Trim(strings.SplitN(s, ",", 2)[0])
	if f != "" && (f[0] == '"' || f[0] == '\'') {
		f = f[1:]
	}
	if f != "" && (f[len(f)-1] == '"' || f[len(f)-1] == '\'') {
		f = f[:len(f)-1]
	}
	return strings.ToLower(f)
}

func dlToken(doc *Document, name string) any {
	return ResolveValue(doc, "$"+name, "")
}

func dlNearest(doc *Document, names []string, value any, prop string) string {
	font := prop == "fontFamily"
	isColor := dlColorProps[prop]
	color, hasColor := RGBA{}, false
	if isColor {
		color, hasColor = dlColor(value)
	}
	fits := dlPropTypes[prop]
	meta := TokenMeta(doc)
	best, bestD := "", math.Inf(1)
	for _, name := range names {
		if meta != nil {
			if m := meta.Obj(name); m != nil {
				if tv, has := m.Get("type"); has {
					if ts, isStr := tv.(string); isStr && !slices.Contains(fits, ts) {
						continue
					}
				}
			}
		}
		t := dlToken(doc, name)
		var d float64
		switch {
		case font:
			s, ok := t.(string)
			if !ok {
				continue
			}
			if strings.HasPrefix(s, "$") {
				continue
			}
			if _, isCol := dlColor(s); isCol {
				continue
			}
			d = 1
			if dlFamily(s) == dlFamily(value) {
				d = 0
			}
		case isColor:
			c, ok := dlColor(t)
			if !ok {
				continue
			}
			if !hasColor {
				d = 1e9
			} else {
				d = (c.R-color.R)*(c.R-color.R) + (c.G-color.G)*(c.G-color.G) + (c.B-color.B)*(c.B-color.B) + ((c.A-color.A)*255)*((c.A-color.A)*255)
			}
		default:
			f, ok := t.(float64)
			if !ok {
				continue
			}
			d = 1e9
			if vf, isNum := value.(float64); isNum {
				d = math.Abs(f - vf)
			}
		}
		if d < bestD {
			bestD, best = d, name
		}
	}
	if best == "" && math.IsInf(bestD, 1) {
		return ""
	}
	return "$" + best
}

func dlShow(v any) string {
	if f, ok := v.(float64); ok {
		return jsString(f)
	}
	return `"` + jsString(v) + `"`
}

func dlSkipped(n *Node) bool {
	return dlSkipTypes[n.Str("type")] || n.Has("sourceId") || n.Has("libraryRef")
}

func dlInsideComponent(doc *Document, n *Node, compID string) bool {
	cur := n
	for hops := 0; cur != nil && hops < 4096; hops++ {
		if cur.Str("id") == compID {
			return true
		}
		if v, ok := cur.Get("instanceOf"); ok && v == compID {
			return true
		}
		pid, _ := ParentID(cur)
		if pid == "" {
			return false
		}
		cur = GetNode(doc, pid)
	}
	return false
}

func dlRules(doc *Document, inherited []InheritedDesignSystem) []dlRule {
	rules := []dlRule{}
	add := func(ds *jsonv.Object, source any) {
		if ds == nil {
			return
		}
		for _, r := range ds.Arr("rules") {
			o := asObj(r)
			if o == nil || o.Obj("check") == nil {
				continue
			}
			rules = append(rules, dlRule{o.Str("id"), o.Str("text"), o.Obj("check"), source})
		}
	}
	for _, lib := range inherited {
		add(lib.DesignSystem, jsonv.NewObject("libraryId", lib.LibraryID, "version", lib.Version))
	}
	add(DesignSystemOf(doc), "local")
	return rules
}

// DesignLint runs the checks of the design system rules (ADR 0019) over ids, inherited rules first.
func DesignLint(doc *Document, ids []string, inherited []InheritedDesignSystem) []LintIssue {
	rules := dlRules(doc, inherited)
	out := []LintIssue{}
	if len(rules) == 0 {
		return out
	}
	tokens := Tokens(doc)
	allTokens := tokens.Keys()
	for _, rule := range rules {
		c := rule.check
		kind := c.Str("kind")
		head := "rule " + rule.id + " (" + kind + ")"
		issue := func(id, prop string, value any, suggest, msg string) LintIssue {
			return LintIssue{Rule: "design-rule", Severity: "warning", NodeID: id, Message: msg, RuleID: rule.id, Check: kind, Prop: prop, Value: value, Source: rule.source, Text: rule.text, Suggest: suggest}
		}
		if kind == "prefer-component" {
			compID := c.Str("component")
			comp := GetNode(doc, compID)
			match := strings.ToLower(c.Str("match"))
			if comp == nil || match == "" {
				continue
			}
			compName := comp.Str("name")
			if compName == "" {
				compName = compID
			}
			for _, id := range ids {
				n := GetNode(doc, id)
				if n == nil || n.Str("type") != "frame" || dlSkipped(n) {
					continue
				}
				if v, _ := n.Get("component"); v == true {
					continue
				}
				if v, _ := n.Get("instanceOf"); v != nil {
					if _, ok := v.(string); ok {
						continue
					}
				}
				name := n.Str("name")
				if !strings.Contains(strings.ToLower(name), match) || dlInsideComponent(doc, n, compID) {
					continue
				}
				out = append(out, issue(id, "", name, compID, head+`: "`+name+`" looks like `+compName+"; use an instance of it"))
			}
			continue
		}
		var props []string
		var allowed []string
		switch kind {
		case "font":
			props = []string{"fontFamily"}
			for _, t := range c.Strings("tokens") {
				if tokens.Has(t) {
					allowed = append(allowed, t)
				}
			}
		case "scale":
			props = c.Strings("props")
			if _, has := c.Get("tokens"); has {
				for _, t := range c.Strings("tokens") {
					if tokens.Has(t) {
						allowed = append(allowed, t)
					}
				}
			} else {
				meta := TokenMeta(doc)
				coll := c.Str("collection")
				for _, t := range allTokens {
					if meta != nil {
						if m := meta.Obj(t); m != nil {
							if v, _ := m.Get("collection"); v == coll {
								allowed = append(allowed, t)
							}
						}
					}
				}
			}
		default:
			props = c.Strings("props")
			allowed = allTokens
		}
		if kind != "token-only" && len(allowed) == 0 {
			continue
		}
		allowedSet := map[string]bool{}
		scaleValues := []any{}
		families := []string{}
		for _, t := range allowed {
			allowedSet[t] = true
			if kind == "scale" {
				scaleValues = append(scaleValues, dlToken(doc, t))
			}
			if kind == "font" {
				families = append(families, dlFamily(dlToken(doc, t)))
			}
		}
		for _, id := range ids {
			n := GetNode(doc, id)
			if n == nil || dlSkipped(n) {
				continue
			}
			for _, prop := range props {
				for _, v := range designPropValues(n, prop) {
					ref, isRef := dlRef(v)
					var detail string
					switch kind {
					case "token-only":
						if isRef || dlNeutral(v) {
							continue
						}
						detail = prop + " " + dlShow(v) + " is not a token"
					case "scale":
						if dlNeutral(v) {
							continue
						}
						if isRef && allowedSet[ref] {
							continue
						}
						if !isRef && dlContains(scaleValues, v) {
							continue
						}
						scale := ""
						if coll := c.Str("collection"); coll != "" {
							scale = coll + ".* "
						}
						detail = prop + " " + dlShow(v) + " is off the " + scale + "scale"
					default:
						if isRef && allowedSet[ref] {
							continue
						}
						if !isRef && slices.Contains(families, dlFamily(v)) {
							continue
						}
						detail = "font " + dlShow(v) + " is not a system font"
					}
					resolved := v
					if isRef {
						resolved = dlToken(doc, ref)
					}
					suggest := dlNearest(doc, allowed, resolved, prop)
					msg := head + ": " + detail
					if suggest != "" {
						msg += "; use " + suggest
					}
					out = append(out, issue(id, prop, v, suggest, msg))
				}
			}
		}
	}
	return out
}

func dlContains(list []any, v any) bool {
	return slices.Contains(list, v)
}
