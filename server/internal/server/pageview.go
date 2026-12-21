package server

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type pageView struct {
	mu              sync.Mutex
	docID           string
	loaded          []string
	known           map[string]bool
	assets          map[string]bool
	pendingTargets  []string
	pendingNewPages bool
}

type pageClosure struct {
	nodes  map[string]bool
	assets map[string]bool
	loaded []string
}

func isPage(n *jsonv.Object) bool { return n != nil && n.Str("type") == "page" }

func docPages(doc *core.Document) []string {
	nodes := core.Nodes(doc)
	var out []string
	for _, id := range doc.Strings("rootIds") {
		if isPage(nodes.Obj(id)) {
			out = append(out, id)
		}
	}
	return out
}

func pageOfNode(doc *core.Document, id string) string {
	nodes := core.Nodes(doc)
	for range 4096 {
		n := nodes.Obj(id)
		if n == nil {
			return ""
		}
		if isPage(n) {
			return id
		}
		p, _ := n.Get("parentId")
		parent, ok := p.(string)
		if !ok || parent == "" {
			return ""
		}
		id = parent
	}
	return ""
}

func livePages(doc *core.Document, want []string) []string {
	nodes := core.Nodes(doc)
	out := make([]string, 0, len(want))
	for _, id := range want {
		if isPage(nodes.Obj(id)) && !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		if pages := docPages(doc); len(pages) > 0 {
			out = append(out, pages[0])
		}
	}
	return out
}

func nodeRefs(n *jsonv.Object, add func(string)) {
	if v := n.Str("instanceOf"); v != "" {
		add(v)
	}
	if v := n.Str("sourceId"); v != "" {
		for part := range strings.SplitSeq(v, "/") {
			add(part)
		}
	}
	if slots := n.Obj("slots"); slots != nil {
		for _, k := range slots.Keys() {
			for _, id := range slots.Strings(k) {
				add(id)
			}
		}
	}
	for _, end := range []string{"from", "to"} {
		if e := n.Obj(end); e != nil {
			if id := e.Str("nodeId"); id != "" {
				add(id)
			}
		}
	}
}

func computeClosure(doc *core.Document, want []string) pageClosure {
	nodes := core.Nodes(doc)
	loaded := livePages(doc, want)
	c := pageClosure{nodes: map[string]bool{}, assets: map[string]bool{}, loaded: loaded}
	for _, id := range nodes.Keys() {
		if isPage(nodes.Obj(id)) {
			c.nodes[id] = true
		}
	}
	var refs []string
	var walk func(id string, depth int)
	walk = func(id string, depth int) {
		n := nodes.Obj(id)
		if n == nil || depth > 512 {
			return
		}
		c.nodes[id] = true
		nodeRefs(n, func(r string) { refs = append(refs, r) })
		for _, ch := range n.Strings("children") {
			if !c.nodes[ch] {
				walk(ch, depth+1)
			}
		}
	}
	for _, p := range loaded {
		walk(p, 0)
	}
	for _, id := range doc.Strings("rootIds") {
		if n := nodes.Obj(id); n != nil && !isPage(n) && !c.nodes[id] {
			walk(id, 0)
		}
	}
	done := map[string]bool{}
	for len(refs) > 0 {
		r := refs[len(refs)-1]
		refs = refs[:len(refs)-1]
		if done[r] {
			continue
		}
		done[r] = true
		n := nodes.Obj(r)
		if n == nil || isPage(n) {
			continue
		}
		walk(r, 0)
		for id, hops := n.Str("parentId"), 0; id != "" && hops < 4096 && !c.nodes[id]; hops++ {
			p := nodes.Obj(id)
			if p == nil {
				break
			}
			c.nodes[id] = true
			id = p.Str("parentId")
		}
	}
	if assets := core.Assets(doc); assets != nil {
		for _, k := range assets.Keys() {
			if strings.HasPrefix(strings.ToLower(k), "bezel_") {
				c.assets[k] = true
			}
		}
		for id := range c.nodes {
			n := nodes.Obj(id)
			switch n.Str("type") {
			case "image":
				if src := n.Str("src"); strings.HasPrefix(src, "$") && assets.Has(src[1:]) {
					c.assets[src[1:]] = true
				}
			case "frame":
				if df := n.Obj("deviceFrame"); df != nil {
					if aid := df.Str("assetId"); strings.HasPrefix(aid, "$") && assets.Has(aid[1:]) {
						c.assets[aid[1:]] = true
					}
				}
			}
		}
	}
	return c
}

func filterObject(src *jsonv.Object, keep map[string]bool) *jsonv.Object {
	out := jsonv.NewObject()
	if src == nil {
		return out
	}
	for _, k := range src.Keys() {
		if keep[k] {
			v, _ := src.Get(k)
			out.Set(k, v)
		}
	}
	return out
}

func partialDoc(doc *core.Document, c pageClosure) *jsonv.Object {
	out := jsonv.NewObject()
	for _, k := range doc.Keys() {
		v, _ := doc.Get(k)
		switch k {
		case "nodes":
			v = filterObject(core.Nodes(doc), c.nodes)
		case "assets":
			v = filterObject(core.Assets(doc), c.assets)
		}
		out.Set(k, v)
	}
	return out
}

func loadedList(pages []string) []any {
	out := make([]any, len(pages))
	for i, p := range pages {
		out[i] = p
	}
	return out
}

func (pv *pageView) wantFor(doc *core.Document, pageID string) []string {
	want := []string{}
	if pv.docID == doc.Str("id") {
		want = append(want, pv.wantLocked(doc, nil)...)
	}
	if pageID != "" && !slices.Contains(want, pageID) {
		want = append(want, pageID)
	}
	return want
}

func opPendingPages(ops []any) (targets []string, newPages bool) {
	for _, raw := range ops {
		o, ok := raw.(*jsonv.Object)
		if !ok {
			continue
		}
		switch o.Str("op") {
		case "add_page":
			newPages = true
			if id := o.Str("firstId"); id != "" && !slices.Contains(targets, id) {
				targets = append(targets, id)
			}
			if id := o.Str("id"); id != "" && !slices.Contains(targets, id) {
				targets = append(targets, id)
			}
		case "create":
			if pid := o.Str("parentId"); pid != "" && !slices.Contains(targets, pid) {
				targets = append(targets, pid)
			}
			if n := o.Obj("node"); n != nil && n.Str("type") == "page" {
				if id := n.Str("id"); id != "" && !slices.Contains(targets, id) {
					targets = append(targets, id)
				} else if id == "" {
					newPages = true
				}
			}
		}
	}
	return targets, newPages
}

// setPendingOps marks pages created or targeted by this connection's outgoing ops so the
// synchronous delta broadcast loads them immediately, avoiding a race where a tab creates a
// page or node before its async "page" load request arrives.
func (pv *pageView) setPendingOps(ops []any) bool {
	targets, newPages := opPendingPages(ops)
	if len(targets) == 0 && !newPages {
		return false
	}
	pv.mu.Lock()
	defer pv.mu.Unlock()
	filtered := targets[:0]
	for _, t := range targets {
		if !slices.Contains(pv.loaded, t) {
			filtered = append(filtered, t)
		}
	}
	if len(filtered) == 0 && !newPages {
		return false
	}
	pv.pendingTargets = filtered
	pv.pendingNewPages = newPages
	return true
}

func (pv *pageView) clearPendingOps() {
	pv.mu.Lock()
	pv.pendingTargets = nil
	pv.pendingNewPages = false
	pv.mu.Unlock()
}

func (pv *pageView) wantLocked(doc *core.Document, delta *docDelta) []string {
	if len(pv.pendingTargets) == 0 && !pv.pendingNewPages {
		return pv.loaded
	}
	want := slices.Clone(pv.loaded)
	nodes := core.Nodes(doc)
	add := func(pageID string) {
		if pageID != "" && !slices.Contains(want, pageID) {
			want = append(want, pageID)
		}
	}
	for _, t := range pv.pendingTargets {
		if isPage(nodes.Obj(t)) {
			add(t)
		} else if p := pageOfNode(doc, t); p != "" {
			add(p)
		}
	}
	if pv.pendingNewPages && delta != nil {
		for _, id := range delta.nodes.Set {
			if isPage(nodes.Obj(id)) && !pv.known[id] {
				add(id)
			}
		}
	}
	return want
}

func partialDocMessage(doc *core.Document, c pageClosure, version int64, actor, label, kind string, canUndo, canRedo bool) string {
	return jsonv.Stringify(jsonv.NewObject("type", "doc", "doc", partialDoc(doc, c), "version", float64(version), "actor", actor, "label", label,
		"kind", kind, "canUndo", canUndo, "canRedo", canRedo, "partial", jsonv.NewObject("loaded", loadedList(c.loaded))), "")
}

func diffSets(changed []string, next, prev map[string]bool, exists func(string) bool, deleted []string) mapDelta {
	m := mapDelta{}
	seen := map[string]bool{}
	for _, id := range changed {
		if next[id] && !seen[id] {
			seen[id] = true
			m.Set = append(m.Set, id)
		}
	}
	var added []string
	for id := range next {
		if !prev[id] && !seen[id] {
			seen[id] = true
			added = append(added, id)
		}
	}
	sort.Strings(added)
	m.Set = append(m.Set, added...)
	gone := map[string]bool{}
	for _, id := range deleted {
		if !gone[id] {
			gone[id] = true
			m.Del = append(m.Del, id)
		}
	}
	var dropped []string
	for id := range prev {
		if !next[id] && !gone[id] && exists(id) {
			dropped = append(dropped, id)
		}
	}
	sort.Strings(dropped)
	m.Del = append(m.Del, dropped...)
	return m
}

func (pv *pageView) commitLocked(c pageClosure) {
	pv.loaded, pv.known, pv.assets = c.loaded, c.nodes, c.assets
}

func (pv *pageView) deltaLocked(e ChangeEvent, canUndo, canRedo bool, memo map[string]pageClosure) (string, pageClosure) {
	want := pv.wantLocked(e.Doc, e.Delta)
	key := strings.Join(want, "\x00")
	c, ok := memo[key]
	if !ok {
		c = computeClosure(e.Doc, want)
		memo[key] = c
	}
	nodes, assets := core.Nodes(e.Doc), core.Assets(e.Doc)
	nd := diffSets(e.Delta.nodes.Set, c.nodes, pv.known, nodes.Has, e.Delta.nodes.Del)
	ad := diffSets(e.Delta.assets.Set, c.assets, pv.assets, func(k string) bool { return assets != nil && assets.Has(k) }, e.Delta.assets.Del)
	d := *e.Delta
	d.nodes, d.assets = nd, ad
	d.patches = nil
	for id, paths := range e.Delta.patches {
		if pv.known[id] {
			if d.patches == nil {
				d.patches = map[string][]string{}
			}
			d.patches[id] = paths
		}
	}
	pe := e
	pe.Delta = &d
	o := deltaObject(pe, canUndo, canRedo)
	if !slices.Equal(c.loaded, pv.loaded) {
		o.Set("loaded", loadedList(c.loaded))
	}
	return jsonv.Stringify(o, ""), c
}

func (pv *pageView) loadLocked(doc *core.Document, version int64, pageID string) (string, pageClosure) {
	c := computeClosure(doc, append(slices.Clone(pv.loaded), pageID))
	nodes, assets := core.Nodes(doc), core.Assets(doc)
	setNodes := jsonv.NewObject()
	for _, id := range nodes.Keys() {
		if c.nodes[id] && !pv.known[id] {
			v, _ := nodes.Get(id)
			setNodes.Set(id, v)
		}
	}
	setAssets := jsonv.NewObject()
	if assets != nil {
		for _, k := range assets.Keys() {
			if c.assets[k] && !pv.assets[k] {
				v, _ := assets.Get(k)
				setAssets.Set(k, v)
			}
		}
	}
	o := jsonv.NewObject("type", "nodes", "id", doc.Str("id"), "version", float64(version), "pageId", pageID,
		"loaded", loadedList(c.loaded), "nodes", setNodes)
	if setAssets.Len() > 0 {
		o.Set("assets", setAssets)
	}
	return jsonv.Stringify(o, ""), c
}

type pageLoad struct {
	version int64
	pageID  string
}

func loadPage(store *Store, pv *pageView, out *outbox, view, pageID, nodeID string) (pageLoad, error) {
	if pageID == "" && nodeID == "" {
		return pageLoad{}, errors.New("page needs pageId or nodeId")
	}
	pv.mu.Lock()
	defer pv.mu.Unlock()
	var doc *core.Document
	var version int64
	if view == "" {
		doc, version, _, _ = store.Snapshot()
	} else {
		head, err := store.ReadWorkspace(view)
		if err != nil {
			return pageLoad{}, err
		}
		doc, version = head.Doc, head.Version
	}
	if pv.docID == "" || pv.docID != doc.Str("id") {
		return pageLoad{}, errors.New("no workspace in view on this connection: send view first")
	}
	if nodeID != "" {
		if !core.Nodes(doc).Has(nodeID) {
			return pageLoad{}, fmt.Errorf("node %q does not exist", nodeID)
		}
		if pageID = pageOfNode(doc, nodeID); pageID == "" {
			return pageLoad{}, fmt.Errorf("node %q is not on a page", nodeID)
		}
	} else if !isPage(core.Nodes(doc).Obj(pageID)) {
		return pageLoad{}, fmt.Errorf("page %q does not exist", pageID)
	}
	msg, c := pv.loadLocked(doc, version, pageID)
	if !out.pushNodes(msg, doc.Str("id"), version) {
		return pageLoad{}, errors.New("connection closed")
	}
	pv.commitLocked(c)
	return pageLoad{version: version, pageID: pageID}, nil
}
