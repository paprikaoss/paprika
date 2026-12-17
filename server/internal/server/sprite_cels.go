package server

import (
	"context"
	"database/sql"
	"runtime"
	"sync"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func isSpriteLayer(n *core.Node) bool {
	return n != nil && n.Str("type") == "sprite_layer"
}

// stripSpriteLayerCels returns the JSON of a sprite_layer node with its "cels"
// map replaced by an empty object so the large cel payloads live only in
// sprite_cels (PAP-A-124) without altering the in-memory or exported node model.
func stripSpriteLayerCels(n *jsonv.Object) string {
	shell := jsonv.NewObject()
	for _, k := range n.Keys() {
		if k == "cels" {
			shell.Set("cels", jsonv.NewObject())
			continue
		}
		v, _ := n.Get(k)
		shell.Set(k, v)
	}
	return jsonv.Stringify(shell, "")
}

// spriteLayerShellChanged reports whether any field of a sprite_layer other
// than "cels" differs between prev and cur (including key set or key order).
func spriteLayerShellChanged(prev, cur *core.Node) bool {
	if !isSpriteLayer(prev) || !isSpriteLayer(cur) {
		return true
	}
	pk, ck := prev.Keys(), cur.Keys()
	if len(pk) != len(ck) {
		return true
	}
	for i, k := range ck {
		if pk[i] != k {
			return true
		}
		if k == "cels" {
			continue
		}
		pv, _ := prev.Get(k)
		cv, _ := cur.Get(k)
		if pv != cv && !jsonv.Equal(pv, cv) {
			return true
		}
	}
	return false
}

// approxSpriteLayerSize estimates the serialized JSON size of a sprite_layer
// in O(#cels) with zero allocations, preserving the nodePatchMin threshold for
// WebSocket delta patches without stringifying all cels.
func approxSpriteLayerSize(n *core.Node) int {
	cels := n.Obj("cels")
	if cels == nil {
		return 0
	}
	size := 160
	for _, k := range cels.Keys() {
		cel := cels.Obj(k)
		if cel == nil {
			continue
		}
		size += 48 + len(cel.Str("data"))
		if size > nodePatchMin {
			return size
		}
	}
	return size
}

const parallelCelRows = 16

func loadSpriteCels(q querier, docID string, nodes *jsonv.Object) error {
	rows, err := q.Query(`SELECT node_id, frame, data FROM sprite_cels WHERE doc_id = ? ORDER BY node_id, ord`, docID)
	if err != nil {
		return err
	}
	defer rows.Close()
	type row struct {
		nodeID string
		frame  string
		raw    []byte
	}
	var list []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.nodeID, &r.frame, &r.raw); err != nil {
			return err
		}
		list = append(list, r)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(list) == 0 {
		return nil
	}
	parsed := make([]any, len(list))
	errs := make([]error, len(list))
	workers := runtime.GOMAXPROCS(0)
	if len(list) < parallelCelRows {
		workers = 1
	}
	chunk := (len(list) + workers - 1) / workers
	var wg sync.WaitGroup
	for lo := 0; lo < len(list); lo += chunk {
		hi := min(lo+chunk, len(list))
		wg.Go(func() {
			for i := lo; i < hi; i++ {
				parsed[i], errs[i] = jsonv.Parse(list[i].raw)
			}
		})
	}
	wg.Wait()
	seen := map[string]*jsonv.Object{}
	for i, r := range list {
		if errs[i] != nil {
			return errs[i]
		}
		cels := seen[r.nodeID]
		if cels == nil {
			node := nodes.Obj(r.nodeID)
			if node == nil {
				continue
			}
			cels = jsonv.NewObject()
			node.Set("cels", cels)
			seen[r.nodeID] = cels
		}
		cels.Set(r.frame, parsed[i])
	}
	return nil
}

func deleteSpriteCels(tx querier, docID, nodeID string) error {
	_, err := tx.Exec(`DELETE FROM sprite_cels WHERE doc_id = ? AND node_id = ?`, docID, nodeID)
	return err
}

func syncSpriteCels(tx querier, docID, nodeID string, prev, cur *core.Node, fullReset bool) error {
	var curCels *jsonv.Object
	if cur != nil {
		curCels = cur.Obj("cels")
	}
	var prevCels *jsonv.Object
	if !fullReset && isSpriteLayer(prev) {
		prevCels = prev.Obj("cels")
	}
	if fullReset {
		if err := deleteSpriteCels(tx, docID, nodeID); err != nil {
			return err
		}
	}
	if curCels == nil || curCels.Len() == 0 {
		if !fullReset && prevCels != nil && prevCels.Len() > 0 {
			return deleteSpriteCels(tx, docID, nodeID)
		}
		return nil
	}

	var prevOrd map[string]int
	if prevCels != nil {
		pkeys := prevCels.Keys()
		prevOrd = make(map[string]int, len(pkeys))
		for i, k := range pkeys {
			prevOrd[k] = i
		}
		for _, k := range pkeys {
			if !curCels.Has(k) {
				if _, err := tx.Exec(`DELETE FROM sprite_cels WHERE doc_id = ? AND node_id = ? AND frame = ?`, docID, nodeID, k); err != nil {
					return err
				}
			}
		}
	}

	ckeys := curCels.Keys()
	var changed []int
	for i, frame := range ckeys {
		cv, _ := curCels.Get(frame)
		if prevCels != nil {
			if po, inPrev := prevOrd[frame]; inPrev && po == i {
				pv, _ := prevCels.Get(frame)
				if pv == cv || jsonv.Equal(pv, cv) {
					continue
				}
			}
		}
		changed = append(changed, i)
	}
	if len(changed) == 0 {
		return nil
	}

	sqlTx, canPrep := tx.(*sql.Tx)
	var stmt *sql.Stmt
	if canPrep && len(changed) > 1 {
		if st, err := sqlTx.Prepare(`INSERT INTO sprite_cels(doc_id, node_id, frame, ord, data) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(doc_id, node_id, frame) DO UPDATE SET ord = excluded.ord, data = excluded.data`); err == nil {
			stmt = st
			defer stmt.Close()
		}
	}
	for _, i := range changed {
		frame := ckeys[i]
		cv, _ := curCels.Get(frame)
		data := jsonv.Stringify(cv, "")
		var err error
		if stmt != nil {
			_, err = stmt.Exec(docID, nodeID, frame, i, data)
		} else {
			_, err = tx.Exec(`INSERT INTO sprite_cels(doc_id, node_id, frame, ord, data) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(doc_id, node_id, frame) DO UPDATE SET ord = excluded.ord, data = excluded.data`,
				docID, nodeID, frame, i, data)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func spriteCelsTable(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS sprite_cels (
  doc_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  frame   TEXT NOT NULL,
  ord     INTEGER NOT NULL,
  data    TEXT NOT NULL,
  PRIMARY KEY (doc_id, node_id, frame)
);
CREATE INDEX IF NOT EXISTS sprite_cels_doc_node ON sprite_cels(doc_id, node_id, ord)`); err != nil {
		return err
	}
	type celRow struct {
		frame string
		ord   int
		data  string
	}
	type migrated struct {
		docID  string
		nodeID string
		shell  string
		cels   []celRow
	}
	var todo []migrated
	if err := func() error {
		rows, err := tx.QueryContext(ctx, `SELECT doc_id, id, data FROM nodes WHERE type = 'sprite_layer'`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var docID, nodeID string
			var raw []byte
			if err := rows.Scan(&docID, &nodeID, &raw); err != nil {
				return err
			}
			parsed, err := jsonv.Parse(raw)
			if err != nil {
				continue
			}
			node, ok := parsed.(*jsonv.Object)
			if !ok {
				continue
			}
			cels := node.Obj("cels")
			if cels == nil || cels.Len() == 0 {
				continue
			}
			m := migrated{docID: docID, nodeID: nodeID, shell: stripSpriteLayerCels(node)}
			for ord, frame := range cels.Keys() {
				v, _ := cels.Get(frame)
				m.cels = append(m.cels, celRow{frame: frame, ord: ord, data: jsonv.Stringify(v, "")})
			}
			todo = append(todo, m)
		}
		return rows.Err()
	}(); err != nil {
		return err
	}
	for _, m := range todo {
		for _, c := range m.cels {
			if _, err := tx.ExecContext(ctx, `INSERT INTO sprite_cels(doc_id, node_id, frame, ord, data) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(doc_id, node_id, frame) DO UPDATE SET ord = excluded.ord, data = excluded.data`,
				m.docID, m.nodeID, c.frame, c.ord, c.data); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE nodes SET data = ? WHERE doc_id = ? AND id = ?`, m.shell, m.docID, m.nodeID); err != nil {
			return err
		}
	}
	return nil
}
