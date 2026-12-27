package server

import (
	"strings"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type mapDelta struct {
	Set       []string
	Del       []string
	Reordered bool
}

func (m *mapDelta) empty() bool { return len(m.Set) == 0 && len(m.Del) == 0 }

type docDelta struct {
	patches   map[string][]string
	nodeJSON  map[*core.Node]string
	valid     bool
	name      bool
	design    bool
	rootIDs   bool
	nodes     mapDelta
	tokens    mapDelta
	modes     mapDelta
	tokenMeta mapDelta
	assets    mapDelta
	fonts     mapDelta
}

var deltaDocKeys = map[string]bool{"format": true, "id": true, "name": true, "tokens": true, "modes": true, "tokenMeta": true, "rootIds": true, "nodes": true, "assets": true, "fonts": true, "designSystem": true}

func (d *docDelta) begin(doc, prev *core.Document) {
	*d = docDelta{}
	if prev == nil {
		return
	}
	for _, k := range doc.Keys() {
		if !deltaDocKeys[k] {
			return
		}
	}
	for _, k := range prev.Keys() {
		if !deltaDocKeys[k] {
			return
		}
	}
	if doc.Str("id") != prev.Str("id") || doc.Str("format") != prev.Str("format") {
		return
	}
	for _, f := range []func(*core.Document) *jsonv.Object{core.Tokens, core.Modes, core.TokenMeta, core.Assets, core.Fonts, core.Nodes} {
		if (f(doc) == nil) != (f(prev) == nil) {
			return
		}
	}
	d.valid = true
	d.name = doc.Str("name") != prev.Str("name")
	a0, _ := doc.Get("designSystem")
	b0, _ := prev.Get("designSystem")
	d.design = a0 != b0 && !jsonv.Equal(a0, b0)
	a, _ := doc.Get("rootIds")
	b, _ := prev.Get("rootIds")
	d.rootIDs = !jsonv.Equal(a, b)
}

func (d *docDelta) map_(name string) *mapDelta {
	if d == nil {
		return nil
	}
	switch name {
	case "tokens":
		return &d.tokens
	case "modes":
		return &d.modes
	case "tokenMeta":
		return &d.tokenMeta
	case "assets":
		return &d.assets
	case "fonts":
		return &d.fonts
	}
	return &d.nodes
}

func (d *docDelta) usable() bool {
	return d != nil && d.valid && !d.nodes.Reordered && !d.tokens.Reordered && !d.modes.Reordered && !d.tokenMeta.Reordered && !d.assets.Reordered && !d.fonts.Reordered
}

func mapPatch(m *mapDelta, cur *jsonv.Object) any {
	set := jsonv.NewObject()
	for _, k := range m.Set {
		v, _ := cur.Get(k)
		set.Set(k, v)
	}
	out := jsonv.NewObject()
	if len(m.Set) > 0 {
		out.Set("set", set)
	}
	if len(m.Del) > 0 {
		del := make([]any, len(m.Del))
		for i, k := range m.Del {
			del[i] = k
		}
		out.Set("del", del)
	}
	return out
}

func deltaMessage(e ChangeEvent, canUndo, canRedo bool) string {
	return jsonv.Stringify(deltaObject(e, canUndo, canRedo), "")
}

func deltaObject(e ChangeEvent, canUndo, canRedo bool) *jsonv.Object {
	d := e.Delta
	o := jsonv.NewObject("type", "delta", "id", e.DocID, "version", float64(e.Version), "base", float64(e.Base), "actor", e.Actor, "label", e.Label,
		"kind", e.Kind, "canUndo", canUndo, "canRedo", canRedo)
	if d.name {
		o.Set("name", e.Doc.Str("name"))
	}
	if d.design {
		v, _ := e.Doc.Get("designSystem")
		o.Set("designSystem", v)
	}
	if d.rootIDs {
		v, _ := e.Doc.Get("rootIds")
		o.Set("rootIds", v)
	}
	if !d.nodes.empty() {
		o.Set("nodes", nodesPatch(&d.nodes, core.Nodes(e.Doc), d.patches))
	}
	if !d.tokens.empty() {
		o.Set("tokens", mapPatch(&d.tokens, core.Tokens(e.Doc)))
	}
	if !d.modes.empty() {
		o.Set("modes", mapPatch(&d.modes, core.Modes(e.Doc)))
	}
	if !d.tokenMeta.empty() {
		o.Set("tokenMeta", mapPatch(&d.tokenMeta, core.TokenMeta(e.Doc)))
	}
	if !d.assets.empty() {
		o.Set("assets", mapPatch(&d.assets, core.Assets(e.Doc)))
	}
	if !d.fonts.empty() {
		o.Set("fonts", mapPatch(&d.fonts, core.Fonts(e.Doc)))
	}
	return o
}

const nodePatchMin = 16 << 10

func nodePatchPaths(prev, cur *jsonv.Object) []string {
	if prev == nil || cur == nil || prev.Str("type") != cur.Str("type") {
		return nil
	}
	var paths []string
	keys := cur.Keys()
	for _, k := range prev.Keys() {
		if !cur.Has(k) {
			keys = append(keys, k)
		}
	}
	for _, k := range keys {
		pv, inPrev := prev.Get(k)
		cv, inCur := cur.Get(k)
		if inPrev && inCur && sameValue(pv, cv) {
			continue
		}
		po, pok := pv.(*jsonv.Object)
		co, cok := cv.(*jsonv.Object)
		if !pok || !cok || !subPatchable(po, co) {
			paths = append(paths, k)
			continue
		}
		subs := co.Keys()
		for _, sk := range po.Keys() {
			if !co.Has(sk) {
				subs = append(subs, sk)
			}
		}
		for _, sk := range subs {
			a, inA := po.Get(sk)
			b, inB := co.Get(sk)
			if inA && inB && sameValue(a, b) {
				continue
			}
			paths = append(paths, k+"."+sk)
		}
	}
	return paths
}

func sameValue(a, b any) bool {
	if x, ok := a.(*jsonv.Object); ok {
		if y, ok := b.(*jsonv.Object); ok && x == y {
			return true
		}
	}
	return jsonv.Equal(a, b)
}

func subPatchable(a, b *jsonv.Object) bool {
	for _, o := range []*jsonv.Object{a, b} {
		for _, k := range o.Keys() {
			if strings.Contains(k, ".") || k == "__proto__" {
				return false
			}
		}
	}
	return true
}

func nodesPatch(m *mapDelta, cur *jsonv.Object, patches map[string][]string) any {
	if len(patches) == 0 {
		return mapPatch(m, cur)
	}
	whole := mapDelta{Del: m.Del}
	patch := jsonv.NewObject()
	for _, id := range m.Set {
		paths, ok := patches[id]
		n := cur.Obj(id)
		if !ok || n == nil {
			whole.Set = append(whole.Set, id)
			continue
		}
		set := jsonv.NewObject()
		var del []any
		for _, path := range paths {
			field, sub, nested := strings.Cut(path, ".")
			var v any
			var has bool
			if !nested {
				v, has = n.Get(field)
			} else if o := n.Obj(field); o != nil {
				v, has = o.Get(sub)
			}
			if has {
				set.Set(path, v)
			} else {
				del = append(del, path)
			}
		}
		e := jsonv.NewObject()
		if set.Len() > 0 {
			e.Set("set", set)
		}
		if len(del) > 0 {
			e.Set("del", del)
		}
		patch.Set(id, e)
	}
	out := mapPatch(&whole, cur).(*jsonv.Object)
	if patch.Len() > 0 {
		out.Set("patch", patch)
	}
	return out
}
