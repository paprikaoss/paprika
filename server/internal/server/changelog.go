package server

import (
	"errors"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const changeLogKeep = 1000

const resumeMaxShare = 0.5

const resumeMinNodes = 500

var changeMaps = []string{"nodes", "tokens", "modes", "tokenMeta", "assets", "fonts"}

func logChange(tx querier, docID string, version int64, dd *docDelta) error {
	if _, err := tx.Exec(`DELETE FROM doc_changes WHERE doc_id = ? AND version <= ?`, docID, version-changeLogKeep); err != nil {
		return err
	}
	if !dd.usable() {
		return nil
	}
	o := jsonv.NewObject()
	if dd.name {
		o.Set("name", true)
	}
	if dd.rootIDs {
		o.Set("rootIds", true)
	}
	for _, name := range changeMaps {
		m := dd.map_(name)
		if m.empty() {
			continue
		}
		e := jsonv.NewObject()
		if len(m.Set) > 0 {
			e.Set("set", jsonv.FromGo(m.Set))
		}
		if len(m.Del) > 0 {
			e.Set("del", jsonv.FromGo(m.Del))
		}
		o.Set(name, e)
	}
	_, err := tx.Exec(`INSERT OR REPLACE INTO doc_changes(doc_id, version, change) VALUES (?, ?, ?)`, docID, version, jsonv.Stringify(o, ""))
	return err
}

func (s *Store) DocEpoch(id string) int64 {
	if id == "" {
		id = s.DocID()
	}
	var at int64
	if err := s.db.QueryRow(`SELECT created_at FROM documents WHERE id = ?`, id).Scan(&at); err != nil {
		return 0
	}
	return at
}

var errNoResume = errors.New("no resume")

func (s *Store) changesSince(doc *core.Document, since, head int64) (*docDelta, error) {
	if since < 0 || since > head || head-since > changeLogKeep {
		return nil, errNoResume
	}
	d := &docDelta{valid: true}
	if since == head {
		return d, nil
	}
	rows, err := s.db.Query(`SELECT version, change FROM doc_changes WHERE doc_id = ? AND version > ? AND version <= ? ORDER BY version`, doc.Str("id"), since, head)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	touched := map[string]map[string]bool{}
	order := map[string][]string{}
	next := since + 1
	for rows.Next() {
		var v int64
		var raw string
		if err := rows.Scan(&v, &raw); err != nil {
			return nil, err
		}
		if v != next {
			return nil, errNoResume
		}
		next++
		c, err := jsonv.Parse([]byte(raw))
		o, ok := c.(*jsonv.Object)
		if err != nil || !ok {
			return nil, errNoResume
		}
		d.name = d.name || o.Bool("name")
		d.rootIDs = d.rootIDs || o.Bool("rootIds")
		for _, name := range changeMaps {
			e := o.Obj(name)
			if e == nil {
				continue
			}
			if touched[name] == nil {
				touched[name] = map[string]bool{}
			}
			for _, k := range append(e.Strings("set"), e.Strings("del")...) {
				if !touched[name][k] {
					touched[name][k] = true
					order[name] = append(order[name], k)
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if next != head+1 {
		return nil, errNoResume
	}
	if n := core.Nodes(doc).Len(); len(order["nodes"]) > resumeMinNodes && float64(len(order["nodes"])) > resumeMaxShare*float64(n) {
		return nil, errNoResume
	}
	cur := map[string]*jsonv.Object{"nodes": core.Nodes(doc), "tokens": core.Tokens(doc), "modes": core.Modes(doc), "tokenMeta": core.TokenMeta(doc), "assets": core.Assets(doc), "fonts": core.Fonts(doc)}
	for _, name := range changeMaps {
		m := d.map_(name)
		for _, k := range order[name] {
			if cur[name] != nil && cur[name].Has(k) {
				m.Set = append(m.Set, k)
			} else {
				m.Del = append(m.Del, k)
			}
		}
	}
	return d, nil
}

func resumeClosure(doc *core.Document, cached []string, touched []string) (pageClosure, map[string]bool) {
	c := computeClosure(doc, cached)
	nodes := core.Nodes(doc)
	send := map[string]bool{}
	var refs []string
	var walk func(id string, depth int, sub bool)
	walk = func(id string, depth int, sub bool) {
		n := nodes.Obj(id)
		if n == nil || depth > 512 || send[id] || !c.nodes[id] {
			return
		}
		send[id] = true
		nodeRefs(n, func(r string) { refs = append(refs, r) })
		if sub {
			for _, ch := range n.Strings("children") {
				walk(ch, depth+1, true)
			}
		}
	}
	for _, id := range touched {
		walk(id, 0, !isPage(nodes.Obj(id)))
	}
	done := map[string]bool{}
	for len(refs) > 0 {
		r := refs[len(refs)-1]
		refs = refs[:len(refs)-1]
		if done[r] {
			continue
		}
		done[r] = true
		if n := nodes.Obj(r); n == nil || isPage(n) {
			continue
		}
		walk(r, 0, true)
		for id := nodes.Obj(r).Str("parentId"); id != ""; {
			p := nodes.Obj(id)
			if p == nil || send[id] || !c.nodes[id] {
				break
			}
			send[id] = true
			id = p.Str("parentId")
		}
	}
	return c, send
}

func resumeMessage(doc *core.Document, d *docDelta, since, head int64, cu, cr bool, pv *pageView, cached []string) (string, *pageClosure) {
	e := ChangeEvent{DocID: doc.Str("id"), Version: head, Base: since, Doc: doc, Actor: "server", Kind: "reload", Delta: d}
	if pv == nil {
		return deltaMessage(e, cu, cr), nil
	}
	if len(cached) == 0 {
		cached = docPages(doc)
	}
	c, send := resumeClosure(doc, cached, d.nodes.Set)
	nd := mapDelta{}
	for _, id := range core.Nodes(doc).Keys() {
		if send[id] {
			nd.Set = append(nd.Set, id)
		}
	}
	nd.Del = append(nd.Del, d.nodes.Del...)
	for _, id := range d.nodes.Set {
		if !c.nodes[id] {
			nd.Del = append(nd.Del, id)
		}
	}
	ad := mapDelta{Del: d.assets.Del}
	if assets := core.Assets(doc); assets != nil {
		want := map[string]bool{}
		for _, k := range d.assets.Set {
			want[k] = true
		}
		for id := range send {
			if src := core.Nodes(doc).Obj(id).Str("src"); len(src) > 1 && src[0] == '$' {
				want[src[1:]] = true
			}
		}
		for _, k := range assets.Keys() {
			if want[k] && c.assets[k] {
				ad.Set = append(ad.Set, k)
			}
		}
	}
	pd := *d
	pd.nodes, pd.assets = nd, ad
	e.Delta = &pd
	o := deltaObject(e, cu, cr)
	o.Set("loaded", loadedList(c.loaded))
	return jsonv.Stringify(o, ""), &c
}
