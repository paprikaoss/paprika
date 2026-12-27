package server

import (
	"hash/fnv"
	"io"
	"strconv"
	"sync"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type changeTokens struct {
	Tokens, Nodes, Pages, Assets string
}

func (c changeTokens) object() *jsonv.Object {
	return jsonv.NewObject("tokens", c.Tokens, "nodes", c.Nodes, "pages", c.Pages, "assets", c.Assets)
}

type wsChangeCache struct {
	doc    *core.Document
	parts  [5]*jsonv.Object
	partH  [5]uint64
	nodes  map[*jsonv.Object]uint64
	sum    uint64
	result changeTokens
}

type changeCache struct {
	mu   sync.Mutex
	byWS map[string]*wsChangeCache
}

var docChanges = &changeCache{byWS: map[string]*wsChangeCache{}}

var zeroByte = [1]byte{0}

func hashString(parts ...string) uint64 {
	h := fnv.New64a()
	for _, p := range parts {
		_, _ = io.WriteString(h, p)
		_, _ = h.Write(zeroByte[:])
	}
	return h.Sum64()
}

func tokenHex(h uint64) string {
	s := strconv.FormatUint(h, 16)
	for len(s) < 16 {
		s = "0" + s
	}
	return s
}

func objectHash(o *jsonv.Object) uint64 {
	if o == nil {
		return hashString("null")
	}
	return hashString(jsonv.Stringify(o, ""))
}

func (c *changeCache) ofHead(head WorkspaceHead) changeTokens {
	return c.ofJournal(head.ID, head.prevDoc, head.Doc, head.journal, head.nodeJSON)
}

func (c *changeCache) of(wsID string, doc *core.Document) changeTokens {
	return c.ofJournal(wsID, nil, doc, nil, nil)
}

func (c *changeCache) ofJournal(wsID string, prevDoc, doc *core.Document, journal *core.Journal, nodeJSON map[*core.Node]string) changeTokens {
	c.mu.Lock()
	defer c.mu.Unlock()
	prev := c.byWS[wsID]
	if prev != nil && prev.doc == doc && doc.Frozen() {
		return prev.result
	}

	parts := [5]*jsonv.Object{core.Tokens(doc), core.Modes(doc), core.TokenMeta(doc), core.Assets(doc), core.DesignSystemOf(doc)}
	var partH [5]uint64
	for i, p := range parts {
		if prev != nil && p != nil && prev.parts[i] == p && p.Frozen() {
			partH[i] = prev.partH[i]
		} else {
			partH[i] = objectHash(p)
		}
	}
	tokenParts := []string{tokenHex(partH[0]), tokenHex(partH[1]), tokenHex(partH[2])}
	if parts[4] != nil {
		tokenParts = append(tokenParts, tokenHex(partH[4]))
	}
	tokensHex := tokenHex(hashString(tokenParts...))
	assetsHex := tokenHex(partH[3])

	nodes := core.Nodes(doc)
	if prev != nil && prevDoc != nil && prev.doc == prevDoc && prevDoc.Frozen() && journal != nil && nodes != nil {
		if pnodes := core.Nodes(prevDoc); pnodes != nil && prev.applyJournal(pnodes, nodes, journal, nodeJSON) {
			prev.doc = doc
			prev.parts = parts
			prev.partH = partH
			prev.result.Tokens = tokensHex
			prev.result.Assets = assetsHex
			prev.result.Nodes = tokenHex(prev.sum ^ hashString("nodes", strconv.Itoa(nodes.Len())))
			prev.result.Pages = pagesHash(doc)
			return prev.result
		}
	}

	capHint := 0
	if nodes != nil {
		capHint = nodes.Len()
	}
	next := &wsChangeCache{doc: doc, parts: parts, partH: partH, nodes: make(map[*jsonv.Object]uint64, capHint)}
	next.result.Tokens = tokensHex
	next.result.Assets = assetsHex

	var sum uint64
	if nodes != nil {
		for _, id := range nodes.Keys() {
			n := nodes.Obj(id)
			var h uint64
			if old, ok := prev.cached(n); ok {
				h = old
			} else {
				h = hashString(id, jsonv.Stringify(n, ""))
			}
			if n != nil && n.Frozen() {
				next.nodes[n] = h
			}
			sum += h
		}
	}
	next.sum = sum
	next.result.Nodes = tokenHex(sum ^ hashString("nodes", strconv.Itoa(nodes.Len())))
	next.result.Pages = pagesHash(doc)
	c.byWS[wsID] = next
	return next.result
}

func (w *wsChangeCache) applyJournal(pnodes, nodes *jsonv.Object, journal *core.Journal, nodeJSON map[*core.Node]string) bool {
	seen := make(map[string]bool, len(journal.Nodes))
	type delta struct {
		oldNode *jsonv.Object
		oldH    uint64
		hasOld  bool
		newNode *jsonv.Object
		newH    uint64
		hasNew  bool
	}
	var deltas []delta
	for _, e := range journal.Nodes {
		if seen[e.Key] {
			continue
		}
		seen[e.Key] = true
		oldNode := pnodes.Obj(e.Key)
		newNode := nodes.Obj(e.Key)
		if oldNode == newNode {
			continue
		}
		var d delta
		if oldNode != nil {
			oldH, ok := w.nodes[oldNode]
			if !ok {
				return false
			}
			d.oldNode = oldNode
			d.oldH = oldH
			d.hasOld = true
		}
		if newNode != nil {
			d.newNode = newNode
			raw, ok := nodeJSON[newNode]
			if !ok {
				raw = jsonv.Stringify(newNode, "")
			}
			d.newH = hashString(e.Key, raw)
			d.hasNew = true
		}
		deltas = append(deltas, d)
	}
	for _, d := range deltas {
		if d.hasOld {
			w.sum -= d.oldH
			delete(w.nodes, d.oldNode)
		}
		if d.hasNew {
			w.sum += d.newH
			if d.newNode.Frozen() {
				w.nodes[d.newNode] = d.newH
			}
		}
	}
	return true
}

func pagesHash(doc *core.Document) string {
	pages := fnv.New64a()
	for _, id := range doc.Strings("rootIds") {
		_, _ = io.WriteString(pages, id)
		_, _ = pages.Write(zeroByte[:])
		n := core.GetNode(doc, id)
		if n == nil || n.Str("type") != "page" {
			continue
		}
		for _, k := range n.Keys() {
			if k == "children" {
				continue
			}
			v, _ := n.Get(k)
			_, _ = io.WriteString(pages, k)
			_, _ = io.WriteString(pages, "=")
			_, _ = io.WriteString(pages, jsonv.Stringify(v, ""))
			_, _ = pages.Write(zeroByte[:])
		}
	}
	return tokenHex(pages.Sum64())
}

func (w *wsChangeCache) cached(n *jsonv.Object) (uint64, bool) {
	if w == nil || n == nil || !n.Frozen() {
		return 0, false
	}
	h, ok := w.nodes[n]
	return h, ok
}
