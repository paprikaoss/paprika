package server

import (
	"sort"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func tokenBundleFromDoc(doc *core.Document, names []string) *jsonv.Object {
	var filter map[string]bool
	if len(names) > 0 {
		filter = make(map[string]bool, len(names))
		for _, n := range names {
			filter[n] = true
		}
	}

	tokens := jsonv.NewObject()
	srcTokens := core.Tokens(doc)
	for _, k := range srcTokens.Keys() {
		if filter != nil && !filter[k] {
			continue
		}
		v, _ := srcTokens.Get(k)
		tokens.Set(k, v)
	}

	modesOut := jsonv.NewObject()
	if srcModes := core.Modes(doc); srcModes != nil {
		for _, modeName := range srcModes.Keys() {
			m := srcModes.Obj(modeName)
			if m == nil {
				continue
			}
			picked := jsonv.NewObject()
			for _, k := range m.Keys() {
				if filter != nil && !filter[k] {
					continue
				}
				v, _ := m.Get(k)
				picked.Set(k, v)
			}
			if picked.Len() > 0 {
				modesOut.Set(modeName, picked)
			}
		}
	}

	metaOut := jsonv.NewObject()
	if srcMeta := core.TokenMeta(doc); srcMeta != nil {
		for _, k := range srcMeta.Keys() {
			if filter != nil && !filter[k] {
				continue
			}
			present := tokens.Has(k)
			if !present {
				for _, mn := range modesOut.Keys() {
					if modesOut.Obj(mn).Has(k) {
						present = true
						break
					}
				}
			}
			if !present {
				continue
			}
			m := srcMeta.Obj(k)
			if m == nil {
				continue
			}
			clean := jsonv.NewObject()
			if typ := m.Str("type"); typ != "" {
				clean.Set("type", typ)
			}
			if col := m.Str("collection"); col != "" {
				clean.Set("collection", col)
			}
			if clean.Len() > 0 {
				metaOut.Set(k, clean)
			}
		}
	}

	out := jsonv.NewObject("paprikaTokens", float64(1), "tokens", tokens)
	if modesOut.Len() > 0 {
		out.Set("modes", modesOut)
	}
	if metaOut.Len() > 0 {
		out.Set("tokenMeta", metaOut)
	}
	return out
}

type copyTokensPlan struct {
	ops     []any
	copied  []string
	skipped []string
	modes   []string
}

func planCopyTokensOps(target, source *core.Document, names []string, overwrite bool) copyTokensPlan {
	var filter map[string]bool
	if len(names) > 0 {
		filter = make(map[string]bool, len(names))
		for _, n := range names {
			filter[n] = true
		}
	}

	existing := map[string]bool{}
	for _, k := range core.Tokens(target).Keys() {
		existing[k] = true
	}
	if tm := core.Modes(target); tm != nil {
		for _, mn := range tm.Keys() {
			if m := tm.Obj(mn); m != nil {
				for _, k := range m.Keys() {
					existing[k] = true
				}
			}
		}
	}

	sourceNamesSet := map[string]bool{}
	var sourceNames []string
	addName := func(k string) {
		if !sourceNamesSet[k] {
			sourceNamesSet[k] = true
			sourceNames = append(sourceNames, k)
		}
	}
	for _, k := range core.Tokens(source).Keys() {
		addName(k)
	}
	if sm := core.Modes(source); sm != nil {
		for _, mn := range sm.Keys() {
			if m := sm.Obj(mn); m != nil {
				for _, k := range m.Keys() {
					addName(k)
				}
			}
		}
	}

	allowed := map[string]bool{}
	var copied, skipped []string
	for _, name := range sourceNames {
		if filter != nil && !filter[name] {
			continue
		}
		if !overwrite && existing[name] {
			skipped = append(skipped, name)
			continue
		}
		allowed[name] = true
		copied = append(copied, name)
	}
	if len(allowed) == 0 {
		return copyTokensPlan{copied: copied, skipped: skipped}
	}

	var ops []any
	baseTokens := jsonv.NewObject()
	srcTokens := core.Tokens(source)
	for _, k := range srcTokens.Keys() {
		if !allowed[k] {
			continue
		}
		v, _ := srcTokens.Get(k)
		baseTokens.Set(k, v)
	}
	if baseTokens.Len() > 0 {
		ops = append(ops, jsonv.NewObject("op", "set_tokens", "tokens", baseTokens))
	}

	var copiedModes []string
	if sm := core.Modes(source); sm != nil {
		for _, modeName := range sm.Keys() {
			m := sm.Obj(modeName)
			if m == nil {
				continue
			}
			modeTokens := jsonv.NewObject()
			for _, k := range m.Keys() {
				if !allowed[k] {
					continue
				}
				v, _ := m.Get(k)
				modeTokens.Set(k, v)
			}
			if modeTokens.Len() > 0 {
				copiedModes = append(copiedModes, modeName)
				ops = append(ops, jsonv.NewObject("op", "set_tokens", "mode", modeName, "tokens", modeTokens))
			}
		}
	}

	type metaGroup struct {
		typ        string
		collection string
		tokens     *jsonv.Object
	}
	groups := map[string]*metaGroup{}
	var groupOrder []string
	if srcMeta := core.TokenMeta(source); srcMeta != nil {
		for _, name := range copied {
			m := srcMeta.Obj(name)
			if m == nil {
				continue
			}
			typ := m.Str("type")
			col := m.Str("collection")
			if typ == "" && col == "" {
				continue
			}
			baseVal, ok := srcTokens.Get(name)
			if !ok {
				continue
			}
			key := typ + "\x00" + col
			g := groups[key]
			if g == nil {
				g = &metaGroup{typ: typ, collection: col, tokens: jsonv.NewObject()}
				groups[key] = g
				groupOrder = append(groupOrder, key)
			}
			g.tokens.Set(name, baseVal)
		}
	}
	sort.Strings(groupOrder)
	for _, key := range groupOrder {
		g := groups[key]
		op := jsonv.NewObject("op", "set_tokens", "tokens", g.tokens)
		if g.typ != "" {
			op.Set("type", g.typ)
		}
		if g.collection != "" {
			op.Set("collection", g.collection)
		}
		ops = append(ops, op)
	}

	return copyTokensPlan{ops: ops, copied: copied, skipped: skipped, modes: copiedModes}
}

func stringSliceToAny(xs []string) []any {
	out := make([]any, len(xs))
	for i, s := range xs {
		out[i] = s
	}
	return out
}
