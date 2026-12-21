package core

import (
	"fmt"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type InheritedDesignSystem struct {
	LibraryID    string
	Version      float64
	DesignSystem *jsonv.Object
}

func librarySource(v any) any {
	o := asObj(v)
	if o == nil {
		return "local"
	}
	id, okID := dsGet(o, "libraryId").(string)
	ver, okVer := dsGet(o, "version").(float64)
	if !okID || !okVer {
		return "local"
	}
	return jsonv.NewObject("libraryId", id, "version", ver)
}

func dsGet(o *jsonv.Object, k string) any {
	v, _ := o.Get(k)
	return v
}

func pageOfNode(doc *Document, n *Node) string {
	pid, _ := ParentID(n)
	for hops := 0; pid != "" && hops < 4096; hops++ {
		p := GetNode(doc, pid)
		if p == nil {
			return ""
		}
		if p.Str("type") == "page" {
			return p.Str("id")
		}
		pid, _ = ParentID(p)
	}
	return ""
}

func dsSlotNames(doc *Document, compID string) []any {
	out := []any{}
	seen := map[string]bool{}
	var walk func(string)
	walk = func(id string) {
		n := GetNode(doc, id)
		if n == nil || !IsContainer(n.Str("type")) {
			return
		}
		for _, c := range n.Strings("children") {
			ch := GetNode(doc, c)
			if ch == nil || ch.Has("sourceId") {
				continue
			}
			if slot := ch.Str("slot"); slot != "" && !seen[slot] {
				seen[slot] = true
				out = append(out, slot)
			}
			if !IsInstance(ch) {
				walk(c)
			}
		}
	}
	walk(compID)
	return out
}

func dsIsComponent(n *Node) bool {
	if n == nil || n.Has("sourceId") {
		return false
	}
	t := n.Str("type")
	if t != "frame" && t != "sprite" {
		return false
	}
	v, _ := n.Get("component")
	b, _ := v.(bool)
	return b
}

func DescribeDesignSystem(doc *Document, inherited []InheritedDesignSystem) *jsonv.Object {
	ds := DesignSystemOf(doc)
	warnings := []any{}

	tokens := []any{}
	meta := TokenMeta(doc)
	modes := Modes(doc)
	toks := Tokens(doc)
	for _, name := range toks.Keys() {
		v, _ := toks.Get(name)
		t := jsonv.NewObject("name", name, "value", v)
		var m *jsonv.Object
		if meta != nil {
			m = meta.Obj(name)
		}
		if m != nil {
			if s, ok := dsGet(m, "type").(string); ok {
				t.Set("type", s)
			}
			if s, ok := dsGet(m, "collection").(string); ok {
				t.Set("collection", s)
			}
		}
		if modes != nil {
			mv := jsonv.NewObject()
			for _, mode := range modes.Keys() {
				if val, ok := modes.Obj(mode).Get(name); ok {
					mv.Set(mode, val)
				}
			}
			if mv.Len() > 0 {
				t.Set("modes", mv)
			}
		}
		var lib any
		if m != nil {
			lib, _ = m.Get("library")
		}
		t.Set("source", librarySource(lib))
		tokens = append(tokens, t)
	}

	groupOf := map[string]string{}
	groups := []any{}
	if ds != nil {
		for _, raw := range ds.Arr("groups") {
			g := asObj(raw)
			ids := g.Strings("components")
			list := make([]any, len(ids))
			for i, id := range ids {
				list[i] = id
			}
			groups = append(groups, jsonv.NewObject("name", g.Str("name"), "components", list))
			for _, id := range ids {
				if !dsIsComponent(GetNode(doc, id)) {
					warnings = append(warnings, fmt.Sprintf(`group "%s": "%s" is not a component`, g.Str("name"), id))
				} else if _, ok := groupOf[id]; !ok {
					groupOf[id] = g.Str("name")
				}
			}
		}
	}

	pages := []any{}
	pageSet := map[string]bool{}
	if ds != nil {
		for _, id := range ds.Strings("pages") {
			n := GetNode(doc, id)
			if n == nil || n.Str("type") != "page" {
				warnings = append(warnings, fmt.Sprintf(`pages: "%s" is not a page`, id))
				continue
			}
			pages = append(pages, jsonv.NewObject("id", id, "name", n.Str("name")))
			pageSet[id] = true
		}
	}

	components := []any{}
	nodes := Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if !dsIsComponent(n) {
			continue
		}
		page := pageOfNode(doc, n)
		group := groupOf[id]
		if len(pageSet) > 0 && group == "" && !(page != "" && pageSet[page]) {
			continue
		}
		c := jsonv.NewObject("id", id, "name", n.Str("name"))
		if page != "" {
			c.Set("page", page)
		}
		if group != "" {
			c.Set("group", group)
		}
		if w, ok := n.Get("width"); ok {
			c.Set("width", w)
		}
		if h, ok := n.Get("height"); ok {
			c.Set("height", h)
		}
		props := []any{}
		if arr := n.Arr("componentProps"); arr != nil {
			props = slices.Clone(arr)
		}
		c.Set("props", props)
		c.Set("slots", dsSlotNames(doc, id))
		ref, _ := n.Get("libraryRef")
		c.Set("source", librarySource(ref))
		components = append(components, c)
	}

	rules := []any{}
	pushRules := func(src *jsonv.Object, source func() any) {
		if src == nil {
			return
		}
		for _, raw := range src.Arr("rules") {
			r := asObj(raw)
			o := jsonv.NewObject("id", r.Str("id"), "text", r.Str("text"))
			if chk, ok := r.Get("check"); ok && chk != nil {
				o.Set("check", chk)
			}
			o.Set("source", source())
			rules = append(rules, o)
		}
	}
	for _, lib := range inherited {
		pushRules(lib.DesignSystem, func() any { return jsonv.NewObject("libraryId", lib.LibraryID, "version", lib.Version) })
	}
	pushRules(ds, func() any { return "local" })

	docFonts := Fonts(doc)
	embeddedFamilies := map[string]bool{}
	if docFonts != nil {
		for _, k := range docFonts.Keys() {
			if fa := docFonts.Obj(k); fa != nil {
				embeddedFamilies[strings.ToLower(strings.TrimSpace(fa.Str("family")))] = true
			}
		}
	}
	fonts := []any{}
	pushFonts := func(src *jsonv.Object, source func() any) {
		if src == nil {
			return
		}
		for _, raw := range src.Arr("fonts") {
			f := asObj(raw)
			family := f.Str("family")
			keys := f.Strings("fontKeys")
			embedded := embeddedFamilies[strings.ToLower(strings.TrimSpace(family))]
			if !embedded && docFonts != nil {
				embedded = slices.ContainsFunc(keys, docFonts.Has)
			}
			o := jsonv.NewObject("id", f.Str("id"), "family", family)
			if role := f.Str("role"); role != "" {
				o.Set("role", role)
			}
			if tok := f.Str("token"); tok != "" {
				o.Set("token", tok)
			}
			if len(keys) > 0 {
				list := make([]any, len(keys))
				for i, k := range keys {
					list[i] = k
				}
				o.Set("fontKeys", list)
			}
			if fb := f.Str("fallback"); fb != "" {
				o.Set("fallback", fb)
			}
			if prov := f.Str("provider"); prov != "" {
				o.Set("provider", prov)
			}
			o.Set("embedded", embedded)
			o.Set("source", source())
			fonts = append(fonts, o)
		}
	}
	for _, lib := range inherited {
		pushFonts(lib.DesignSystem, func() any { return jsonv.NewObject("libraryId", lib.LibraryID, "version", lib.Version) })
	}
	pushFonts(ds, func() any { return "local" })

	for _, raw := range rules {
		r := raw.(*jsonv.Object)
		c := r.Obj("check")
		if c == nil {
			continue
		}
		kind := c.Str("kind")
		if kind == "prefer-component" {
			if !dsIsComponent(GetNode(doc, c.Str("component"))) {
				warnings = append(warnings, fmt.Sprintf(`rule "%s": component "%s" does not exist`, r.Str("id"), c.Str("component")))
			}
		} else if kind == "font" || (kind == "scale" && c.Has("tokens")) {
			for _, t := range c.Strings("tokens") {
				if !toks.Has(t) {
					warnings = append(warnings, fmt.Sprintf(`rule "%s": token "%s" does not exist`, r.Str("id"), t))
				}
			}
		}
		if kind == "scale" && c.Str("collection") != "" {
			found := false
			for _, t := range tokens {
				if t.(*jsonv.Object).Str("collection") == c.Str("collection") {
					found = true
					break
				}
			}
			if !found {
				warnings = append(warnings, fmt.Sprintf(`rule "%s": no token in collection "%s"`, r.Str("id"), c.Str("collection")))
			}
		}
	}
	for _, raw := range fonts {
		f := raw.(*jsonv.Object)
		if tok := f.Str("token"); tok != "" && !toks.Has(tok) {
			warnings = append(warnings, fmt.Sprintf(`font "%s": token "%s" does not exist`, f.Str("id"), tok))
		}
		for _, k := range f.Strings("fontKeys") {
			if docFonts == nil || !docFonts.Has(k) {
				warnings = append(warnings, fmt.Sprintf(`font "%s": font asset "%s" does not exist`, f.Str("id"), k))
			}
		}
	}

	return jsonv.NewObject("tokens", tokens, "components", components, "rules", rules, "fonts", fonts, "groups", groups, "pages", pages, "warnings", warnings)
}
