package core

import (
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var scopedProps = map[string]bool{
	"name": true, "opacity": true, "locked": true, "notes": true, "lintIgnore": true,
	"fill": true, "gradient": true, "stroke": true, "radius": true, "shadow": true,
	"outline": true, "filter": true, "backdropFilter": true, "color": true,
}

var scopedTypes = map[string]bool{
	"frame": true, "rect": true, "ellipse": true, "text": true, "path": true, "image": true, "embed": true, "shape": true,
}

type ScopeIndex struct {
	slotRefs          map[string]bool
	pinned            map[string]bool
	connectors        map[string]bool
	instances         []string
	hasGroups         bool
	hasNestedInstance bool
	lagging           bool
}

func BuildScopeIndex(doc *Document) *ScopeIndex {
	idx := &ScopeIndex{slotRefs: map[string]bool{}, pinned: map[string]bool{}, connectors: map[string]bool{}}
	nodes := Nodes(doc)
	if nodes == nil {
		return idx
	}
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if n == nil {
			continue
		}
		switch n.Str("type") {
		case "connector":
			idx.connectors[id] = true
		case "group":
			idx.hasGroups = true
		case "frame":
			if hasPinned(doc, n) {
				idx.pinned[id] = true
			}
		}
		if IsInstance(n) && !n.Has("sourceId") {
			idx.instances = append(idx.instances, id)
		}
		slots := n.Obj("slots")
		if slots == nil {
			continue
		}
		for _, name := range slots.Keys() {
			for _, ref := range slots.Strings(name) {
				idx.slotRefs[ref] = true
			}
		}
	}
	if len(idx.instances) > 0 {
		inComp := make(map[string]bool, 64)
		var underComp func(id string) bool
		underComp = func(id string) bool {
			if id == "" {
				return false
			}
			if v, ok := inComp[id]; ok {
				return v
			}
			n := nodes.Obj(id)
			if n == nil {
				inComp[id] = false
				return false
			}
			if IsComponent(n) {
				inComp[id] = true
				return true
			}
			v := underComp(n.Str("parentId"))
			inComp[id] = v
			return v
		}
		for _, id := range idx.instances {
			if n := nodes.Obj(id); n != nil && underComp(n.Str("parentId")) {
				idx.hasNestedInstance = true
				break
			}
		}
	}
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if t := n.Str("type"); t != "connector" && t != "group" {
			continue
		}
		for cur, depth := n, 0; cur != nil && depth < 1000; depth++ {
			if cur.Bool("component") || idx.slotRefs[cur.Str("id")] {
				idx.lagging = true
				break
			}
			pid, ok := ParentID(cur)
			if !ok || pid == "" {
				break
			}
			cur = GetNode(doc, pid)
		}
		if idx.lagging {
			break
		}
	}
	return idx
}

func scopedEligible(doc *Document, n *Node, idx *ScopeIndex) bool {
	if !scopedTypes[n.Str("type")] {
		return false
	}
	for cur, depth := n, 0; cur != nil; depth++ {
		if depth > 1000 {
			return false
		}
		if idx.slotRefs[cur.Str("id")] || cur.Has("sourceId") || cur.Has("instanceOf") || cur.Bool("component") {
			return false
		}
		pid, _ := cur.Get("parentId")
		ps, ok := pid.(string)
		if !ok || ps == "" {
			break
		}
		cur = GetNode(doc, ps)
	}
	return true
}

func ApplyScoped(doc *Document, ops []any, idx *ScopeIndex) (*ApplyResult, bool) {
	return applyScopedWithLimits(doc, ops, idx, 0, 0)
}

func applyScopedWithLimits(doc *Document, ops []any, idx *ScopeIndex, maxOps, maxExpanded int) (res *ApplyResult, ok bool) {
	defer func() {
		if p := recover(); p != nil {
			if _, frozen := p.(*jsonv.FrozenError); !frozen || strictOwnership.Load() {
				panic(p)
			}
			ownershipFallbacks.Add(1)
			res, ok = nil, false
		}
	}()
	nodes := Nodes(doc)
	if len(ops) == 0 || nodes == nil || idx == nil {
		return nil, false
	}
	if maxOps > 0 && len(ops) > maxOps {
		return nil, false
	}
	parsed := make([]*jsonv.Object, len(ops))
	var touched []string
	seen := map[string]bool{}
	expanded := 0
	for i, raw := range ops {
		p, err := z.Parse(OpSchema, raw)
		if err != nil {
			return nil, false
		}
		op := p.(*jsonv.Object)
		if op.Str("op") != "update" {
			return nil, false
		}
		hasID := op.Has("id")
		hasIDs := op.Has("ids")
		if hasID == hasIDs {
			return nil, false
		}
		props := op.Obj("props")
		if props == nil || props.Len() == 0 {
			return nil, false
		}
		for _, k := range props.Keys() {
			if !scopedProps[k] {
				return nil, false
			}
		}
		var targetIDs []string
		if hasID {
			targetIDs = []string{op.Str("id")}
		} else {
			targetIDs = op.Strings("ids")
		}
		if len(targetIDs) == 0 {
			return nil, false
		}
		expanded += len(targetIDs)
		if maxExpanded > 0 && expanded > maxExpanded {
			return nil, false
		}
		for _, id := range targetIDs {
			if _, isRef := isRefString(id); isRef {
				return nil, false
			}
			n := nodes.Obj(id)
			if n == nil {
				return nil, false
			}
			if !seen[id] {
				if !scopedEligible(doc, n, idx) {
					return nil, false
				}
				seen[id] = true
				touched = append(touched, id)
			}
		}
		parsed[i] = op
	}
	draft := newDraft(doc)
	var inverse []any
	created := []string{}
	ctx := &applyCtx{created: &created, refs: map[string]string{}}
	for i, op := range parsed {
		inv, _, err := applyOne(draft, op, i, ctx, doc, nil)
		if err != nil {
			return nil, false
		}
		inverse = append(flatten(inv), inverse...)
	}
	if LengthTokenErrorFor(draft, touched) != "" {
		return nil, false
	}
	if inverse == nil {
		inverse = []any{}
	}
	return &ApplyResult{Doc: draft, Inverse: inverse, Created: created, Touched: touched, Journal: sealDraft(draft)}, true
}
