package server

import (
	"cmp"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type ChangeEvent struct {
	Doc     *core.Document
	Version int64
	Actor   string
	Label   string
	Kind    string
	DocID   string
	Base    int64
	Delta   *docDelta
}

type AsideEvent struct {
	ChangeEvent
	CanUndo, CanRedo bool
}

type HistorySummary struct {
	Actor string `json:"actor"`
	Label string `json:"label"`
	At    int64  `json:"at"`
	Ops   int    `json:"ops"`
}

type HistoryStep struct {
	Kind  string `json:"kind"`
	Actor string `json:"actor"`
	At    int64  `json:"at"`
	Label string `json:"label"`
}

type OpenBatch struct {
	Key   string `json:"key"`
	Actor string `json:"actor"`
	Label string `json:"label"`
}

type HistoryView struct {
	Entries   []HistorySummary
	Redo      []HistorySummary
	Steps     []HistoryStep
	CanUndo   bool
	CanRedo   bool
	OpenBatch *OpenBatch
}

func openBatchOf(h *core.History) *OpenBatch {
	if h == nil || len(h.RedoEntries()) > 0 {
		return nil
	}
	entries := h.Entries()
	if len(entries) == 0 {
		return nil
	}
	last := entries[len(entries)-1]
	if last.Batch == "" {
		return nil
	}
	return &OpenBatch{Key: last.Batch, Actor: last.Actor, Label: last.Label}
}

const maxHistorySteps = 500

type DocInfo struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Nodes        int    `json:"nodes"`
	Version      int64  `json:"version"`
	UpdatedAt    int64  `json:"updatedAt"`
	CoverAt      int64  `json:"-"`
	Archived     bool   `json:"archived"`
	Favorited    bool   `json:"favorited"`
	LastOpenedAt int64  `json:"lastOpenedAt"`
	FolderID     string `json:"-"`
	Kind         string `json:"kind"`
}

func ListDocuments(db *sql.DB) ([]DocInfo, error) {
	rows, err := db.Query(`SELECT d.id, d.name, d.version, d.updated_at, (SELECT COUNT(*) FROM nodes n WHERE n.doc_id = d.id),
		COALESCE((SELECT c.updated_at FROM covers c WHERE c.doc_id = d.id), 0), d.archived, d.favorited, d.last_opened_at, d.folder_id, d.kind
		FROM documents d ORDER BY d.updated_at DESC, d.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DocInfo
	for rows.Next() {
		var d DocInfo
		var archived, favorited int
		if err := rows.Scan(&d.ID, &d.Name, &d.Version, &d.UpdatedAt, &d.Nodes, &d.CoverAt, &archived, &favorited, &d.LastOpenedAt, &d.FolderID, &d.Kind); err != nil {
			return nil, err
		}
		d.Archived = archived != 0
		d.Favorited = favorited != 0
		out = append(out, d)
	}
	return out, rows.Err()
}

func LoadDocumentRaw(q querier, id string) (*jsonv.Object, int64, error) {
	return loadDocumentRaw(q, id, false)
}

func loadDocumentRaw(q querier, id string, lenient bool) (*jsonv.Object, int64, error) {
	var format, name, roots, designSystem string
	var version int64
	err := q.QueryRow(`SELECT format, name, root_ids, version, design_system FROM documents WHERE id = ?`, id).Scan(&format, &name, &roots, &version, &designSystem)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, fmt.Errorf(`documento "%s" não existe no banco`, id)
	}
	if err != nil {
		return nil, 0, err
	}
	rootIDs, err := jsonv.Parse([]byte(roots))
	if err != nil {
		if !lenient {
			return nil, 0, err
		}
		rootIDs = roots
	}
	tokens, err := loadTokens(q, id)
	if err != nil {
		return nil, 0, err
	}
	modes, err := loadModes(q, id)
	if err != nil {
		return nil, 0, err
	}
	meta, err := loadTokenMeta(q, id)
	if err != nil {
		return nil, 0, err
	}
	assets, err := loadAssets(q, id)
	if err != nil {
		return nil, 0, err
	}
	docFonts, err := loadFonts(q, id)
	if err != nil {
		return nil, 0, err
	}
	nodes, err := loadNodesRaw(q, id, lenient)
	if err != nil {
		return nil, 0, err
	}
	raw := jsonv.NewObject("format", format, "id", id, "name", name, "tokens", tokens)
	if modes != nil {
		raw.Set("modes", modes)
	}
	if meta != nil {
		raw.Set("tokenMeta", meta)
	}
	raw.Set("rootIds", rootIDs)
	raw.Set("nodes", nodes)
	if assets != nil {
		raw.Set("assets", assets)
	}
	if docFonts != nil {
		raw.Set("fonts", docFonts)
	}
	if designSystem != "" {
		ds, err := jsonv.Parse([]byte(designSystem))
		if err != nil {
			if !lenient {
				return nil, 0, err
			}
			ds = designSystem
		}
		raw.Set("designSystem", ds)
	}
	return raw, version, nil
}

func LoadDocument(q querier, id string) (*core.Document, int64, error) {
	raw, version, err := LoadDocumentRaw(q, id)
	if err != nil {
		return nil, 0, err
	}
	doc, err := core.ParseDocument(raw)
	if err != nil {
		return nil, 0, &InvalidDocumentError{ID: id, Err: err}
	}
	return doc, version, nil
}

// LoadDocumentWithHistory loads a document along with its persisted undo history
// stack and current version without modifying the database.
func LoadDocumentWithHistory(q querier, id string) (*core.Document, []core.HistoryEntry, int64, error) {
	doc, version, err := LoadDocument(q, id)
	if err != nil {
		return nil, nil, 0, err
	}
	undo, _, err := loadHistory(q, id)
	if err != nil {
		return nil, nil, 0, err
	}
	return doc, undo, version, nil
}

const parallelNodeRows = 2048

func loadTokens(q querier, id string) (*jsonv.Object, error) {
	tokens := jsonv.NewObject()
	rows, err := q.Query(`SELECT name, value FROM tokens WHERE doc_id = ? ORDER BY ord`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		val, err := jsonv.Parse([]byte(v))
		if err != nil {
			return nil, err
		}
		tokens.Set(k, val)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return tokens, nil
}

func loadNodesRaw(q querier, id string, lenient bool) (*jsonv.Object, error) {
	rows, err := q.Query(`SELECT id, data FROM nodes WHERE doc_id = ? ORDER BY ord`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	var raw [][]byte
	for rows.Next() {
		var nid string
		var data []byte
		if err := rows.Scan(&nid, &data); err != nil {
			return nil, err
		}
		ids = append(ids, nid)
		raw = append(raw, data)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	parsed := make([]any, len(raw))
	errs := make([]error, len(raw))
	workers := runtime.GOMAXPROCS(0)
	if len(raw) < parallelNodeRows {
		workers = 1
	}
	chunk := (len(raw) + workers - 1) / workers
	var wg sync.WaitGroup
	for lo := 0; lo < len(raw); lo += chunk {
		hi := min(lo+chunk, len(raw))
		wg.Go(func() {
			for i := lo; i < hi; i++ {
				parsed[i], errs[i] = jsonv.Parse(raw[i])
			}
		})
	}
	wg.Wait()
	nodes := jsonv.NewObject()
	for i, nid := range ids {
		if errs[i] != nil {
			if !lenient {
				return nil, errs[i]
			}
			nodes.Set(nid, string(raw[i]))
			continue
		}
		nodes.Set(nid, parsed[i])
	}
	if err := loadSpriteCels(q, id, nodes); err != nil {
		return nil, err
	}
	return nodes, nil
}

type InvalidDocumentError struct {
	ID  string
	Err error
}

func (e *InvalidDocumentError) Error() string {
	return fmt.Sprintf("workspace %q is invalid in the database and cannot be opened: %v", e.ID, e.Err)
}

func (e *InvalidDocumentError) Unwrap() error { return e.Err }

func (s *Store) loadDoc(id string) (*core.Document, int64, error) {
	doc, version, err := LoadDocument(s.db, id)
	s.invalidMu.Lock()
	defer s.invalidMu.Unlock()
	var inv *InvalidDocumentError
	switch {
	case err == nil:
		delete(s.invalid, id)
	case errors.As(err, &inv):
		if s.invalid == nil {
			s.invalid = map[string]string{}
		}
		s.invalid[id] = inv.Err.Error()
	}
	return doc, version, err
}

func (s *Store) invalidReason(id string) string {
	s.invalidMu.Lock()
	defer s.invalidMu.Unlock()
	return s.invalid[id]
}

func loadKeyValueObject(q querier, query, id string, parseJSON bool) (*jsonv.Object, error) {
	rows, err := q.Query(query, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out *jsonv.Object
	for rows.Next() {
		var k, raw string
		if err := rows.Scan(&k, &raw); err != nil {
			return nil, err
		}
		var val any = raw
		if parseJSON {
			parsed, err := jsonv.Parse([]byte(raw))
			if err != nil {
				return nil, err
			}
			val = parsed
		}
		if out == nil {
			out = jsonv.NewObject()
		}
		out.Set(k, val)
	}
	return out, rows.Err()
}

func loadModes(q querier, id string) (*jsonv.Object, error) {
	return loadKeyValueObject(q, `SELECT name, tokens FROM modes WHERE doc_id = ? ORDER BY ord`, id, true)
}

func loadAssets(q querier, id string) (*jsonv.Object, error) {
	return loadKeyValueObject(q, `SELECT name, src FROM assets WHERE doc_id = ? ORDER BY ord`, id, false)
}

func loadFonts(q querier, id string) (*jsonv.Object, error) {
	return loadKeyValueObject(q, `SELECT name, data FROM fonts WHERE doc_id = ? ORDER BY ord`, id, true)
}

func loadTokenMeta(q querier, id string) (*jsonv.Object, error) {
	return loadKeyValueObject(q, `SELECT name, meta FROM token_meta WHERE doc_id = ? ORDER BY ord`, id, true)
}

type querier interface {
	QueryRow(query string, args ...any) *sql.Row
	Query(query string, args ...any) (*sql.Rows, error)
	Exec(query string, args ...any) (sql.Result, error)
}

func writeDocument(tx querier, doc, prev *core.Document, version int64, now int64, dd *docDelta) error {
	id := doc.Str("id")
	if dd != nil {
		dd.begin(doc, prev)
	}
	roots := jsonv.Stringify(doc.Arr("rootIds"), "")
	if _, err := tx.Exec(`INSERT INTO documents(id, format, name, root_ids, version, created_at, updated_at, design_system) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET format = excluded.format, name = excluded.name, root_ids = excluded.root_ids,
		version = excluded.version, updated_at = excluded.updated_at, design_system = excluded.design_system`,
		id, doc.Str("format"), doc.Str("name"), roots, version, now, now, designSystemColumn(doc)); err != nil {
		return err
	}
	if err := syncDocMaps(tx, id, doc, prev, dd); err != nil {
		return err
	}
	var dbOrd map[string]int
	if prev != nil {
		var err error
		if dbOrd, err = loadNodeOrds(tx, id); err != nil {
			return err
		}
	}
	nodes, pnodes := core.Nodes(doc), prevObj(prev, core.Nodes)
	if err := syncRows(tx, `nodes`, id, nodes, pnodes, dbOrd, upsertNode(tx, id, pnodes), `DELETE FROM nodes WHERE doc_id = ? AND id = ?`, dd.map_("nodes")); err != nil {
		return err
	}
	if pnodes != nil {
		for _, k := range pnodes.Keys() {
			if !nodes.Has(k) && isSpriteLayer(pnodes.Obj(k)) {
				if err := deleteSpriteCels(tx, id, k); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func designSystemColumn(doc *core.Document) string {
	if ds := core.DesignSystemOf(doc); ds != nil {
		return jsonv.Stringify(ds, "")
	}
	return ""
}

func upsertNode(tx querier, docID string, prevNodes *jsonv.Object) func(string, any, int) error {
	return func(k string, v any, ord int) error {
		n := v.(*core.Node)
		var prevNode *core.Node
		if prevNodes != nil {
			prevNode = prevNodes.Obj(k)
		}
		pid, _ := n.Get("parentId")
		var data string
		if isSpriteLayer(n) {
			data = stripSpriteLayerCels(n)
		} else {
			if isSpriteLayer(prevNode) {
				if err := deleteSpriteCels(tx, docID, k); err != nil {
					return err
				}
			}
			data = jsonv.Stringify(n, "")
		}
		if _, err := tx.Exec(`INSERT INTO nodes(doc_id, id, ord, parent_id, type, name, data) VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(doc_id, id) DO UPDATE SET ord = excluded.ord, parent_id = excluded.parent_id, type = excluded.type,
			name = excluded.name, data = excluded.data`, docID, k, ord, pid, n.Str("type"), n.Str("name"), data); err != nil {
			return err
		}
		if isSpriteLayer(n) {
			return syncSpriteCels(tx, docID, k, prevNode, n, prevNode == nil || !isSpriteLayer(prevNode))
		}
		return nil
	}
}

func loadNodeOrds(tx querier, docID string) (map[string]int, error) {
	rows, err := tx.Query(`SELECT id, ord FROM nodes WHERE doc_id = ?`, docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var id string
		var ord int
		if err := rows.Scan(&id, &ord); err != nil {
			return nil, err
		}
		out[id] = ord
	}
	return out, rows.Err()
}

func syncDocMaps(tx querier, id string, doc, prev *core.Document, dd *docDelta) error {
	if err := syncRows(tx, `tokens`, id, core.Tokens(doc), prevObj(prev, core.Tokens), nil, func(k string, v any, ord int) error {
		_, err := tx.Exec(`INSERT INTO tokens(doc_id, name, ord, value) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id, name) DO UPDATE SET ord = excluded.ord, value = excluded.value`, id, k, ord, jsonv.Stringify(v, ""))
		return err
	}, `DELETE FROM tokens WHERE doc_id = ? AND name = ?`, dd.map_("tokens")); err != nil {
		return err
	}
	if err := syncRows(tx, `modes`, id, core.Modes(doc), prevObj(prev, core.Modes), nil, func(k string, v any, ord int) error {
		_, err := tx.Exec(`INSERT INTO modes(doc_id, name, ord, tokens) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id, name) DO UPDATE SET ord = excluded.ord, tokens = excluded.tokens`, id, k, ord, jsonv.Stringify(v, ""))
		return err
	}, `DELETE FROM modes WHERE doc_id = ? AND name = ?`, dd.map_("modes")); err != nil {
		return err
	}
	if err := syncRows(tx, `token_meta`, id, core.TokenMeta(doc), prevObj(prev, core.TokenMeta), nil, func(k string, v any, ord int) error {
		_, err := tx.Exec(`INSERT INTO token_meta(doc_id, name, ord, meta) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id, name) DO UPDATE SET ord = excluded.ord, meta = excluded.meta`, id, k, ord, jsonv.Stringify(v, ""))
		return err
	}, `DELETE FROM token_meta WHERE doc_id = ? AND name = ?`, dd.map_("tokenMeta")); err != nil {
		return err
	}
	if err := syncRows(tx, `assets`, id, core.Assets(doc), prevObj(prev, core.Assets), nil, func(k string, v any, ord int) error {
		_, err := tx.Exec(`INSERT INTO assets(doc_id, name, ord, src) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id, name) DO UPDATE SET ord = excluded.ord, src = excluded.src`, id, k, ord, v)
		return err
	}, `DELETE FROM assets WHERE doc_id = ? AND name = ?`, dd.map_("assets")); err != nil {
		return err
	}
	return syncRows(tx, `fonts`, id, core.Fonts(doc), prevObj(prev, core.Fonts), nil, func(k string, v any, ord int) error {
		_, err := tx.Exec(`INSERT INTO fonts(doc_id, name, ord, data) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id, name) DO UPDATE SET ord = excluded.ord, data = excluded.data`, id, k, ord, jsonv.Stringify(v, ""))
		return err
	}, `DELETE FROM fonts WHERE doc_id = ? AND name = ?`, dd.map_("fonts"))
}

func writeJournaled(tx querier, doc, prev *core.Document, version int64, now int64, dd *docDelta, j *core.Journal, next int) (int, bool, error) {
	nodes, pnodes := core.Nodes(doc), core.Nodes(prev)
	if nodes == nil || pnodes == nil || next < 0 {
		return 0, false, nil
	}
	moved := map[string]bool{}
	for _, e := range j.Nodes {
		if e.Kind == jsonv.JournalDelete {
			moved[e.Key] = true
		}
	}
	var sets, adds, dels, tail []string
	seen := map[string]bool{}
	for _, e := range j.Nodes {
		if seen[e.Key] {
			continue
		}
		seen[e.Key] = true
		v, inCur := nodes.Get(e.Key)
		pv, inPrev := pnodes.Get(e.Key)
		switch {
		case inCur && inPrev:
			if moved[e.Key] {
				tail = append(tail, e.Key)
			} else if pv != v && !jsonv.Equal(pv, v) {
				sets = append(sets, e.Key)
			}
		case inCur:
			adds = append(adds, e.Key)
			tail = append(tail, e.Key)
		case inPrev:
			dels = append(dels, e.Key)
		}
	}
	if nodes.Len() != pnodes.Len()-len(dels)+len(adds) {
		return 0, false, nil
	}
	keys := nodes.Keys()
	if len(tail) > len(keys) {
		return 0, false, nil
	}
	tailKeys := keys[len(keys)-len(tail):]
	inTail := make(map[string]bool, len(tail))
	for _, k := range tail {
		inTail[k] = true
	}
	for _, k := range tailKeys {
		if !inTail[k] {
			return 0, false, nil
		}
	}
	id := doc.Str("id")
	res, err := tx.Exec(`UPDATE documents SET name = ?, root_ids = ?, version = ?, updated_at = ?, design_system = ? WHERE id = ?`,
		doc.Str("name"), jsonv.Stringify(doc.Arr("rootIds"), ""), version, now, designSystemColumn(doc), id)
	if err != nil {
		return 0, false, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 0, false, nil
	}
	dd.begin(doc, prev)
	for _, e := range j.Doc {
		if e.Key == "tokens" || e.Key == "modes" || e.Key == "tokenMeta" || e.Key == "assets" || e.Key == "fonts" {
			if err := syncDocMaps(tx, id, doc, prev, dd); err != nil {
				return 0, false, err
			}
			break
		}
	}
	sqlTx, canPrep := tx.(*sql.Tx)
	if len(dels) > 0 {
		var delStmt *sql.Stmt
		if canPrep && len(dels) > 1 {
			if st, pErr := sqlTx.Prepare(`DELETE FROM nodes WHERE doc_id = ? AND id = ?`); pErr == nil {
				delStmt = st
				defer delStmt.Close()
			}
		}
		for _, k := range dels {
			var err error
			if delStmt != nil {
				_, err = delStmt.Exec(id, k)
			} else {
				_, err = tx.Exec(`DELETE FROM nodes WHERE doc_id = ? AND id = ?`, id, k)
			}
			if err != nil {
				return 0, false, err
			}
			if isSpriteLayer(pnodes.Obj(k)) {
				if err := deleteSpriteCels(tx, id, k); err != nil {
					return 0, false, err
				}
			}
		}
	}
	if len(sets) > 0 {
		var updStmt *sql.Stmt
		if canPrep && len(sets) > 1 {
			if st, pErr := sqlTx.Prepare(`UPDATE nodes SET parent_id = ?, type = ?, name = ?, data = ? WHERE doc_id = ? AND id = ?`); pErr == nil {
				updStmt = st
				defer updStmt.Close()
			}
		}
		for _, k := range sets {
			v, _ := nodes.Get(k)
			n := v.(*core.Node)
			prevNode := pnodes.Obj(k)
			if isSpriteLayer(n) {
				if isSpriteLayer(prevNode) && approxSpriteLayerSize(n) > nodePatchMin {
					if paths := nodePatchPaths(prevNode, n); paths != nil {
						if dd.patches == nil {
							dd.patches = map[string][]string{}
						}
						dd.patches[k] = paths
					}
				}
				if spriteLayerShellChanged(prevNode, n) {
					pid, _ := n.Get("parentId")
					data := stripSpriteLayerCels(n)
					var r sql.Result
					var err error
					if updStmt != nil {
						r, err = updStmt.Exec(pid, n.Str("type"), n.Str("name"), data, id, k)
					} else {
						r, err = tx.Exec(`UPDATE nodes SET parent_id = ?, type = ?, name = ?, data = ? WHERE doc_id = ? AND id = ?`,
							pid, n.Str("type"), n.Str("name"), data, id, k)
					}
					if err != nil {
						return 0, false, err
					}
					if c, _ := r.RowsAffected(); c != 1 {
						return 0, false, fmt.Errorf("node %q has no row in the database", k)
					}
				}
				if err := syncSpriteCels(tx, id, k, prevNode, n, !isSpriteLayer(prevNode)); err != nil {
					return 0, false, err
				}
				continue
			}
			if isSpriteLayer(prevNode) {
				if err := deleteSpriteCels(tx, id, k); err != nil {
					return 0, false, err
				}
			}
			pid, _ := n.Get("parentId")
			data := jsonv.Stringify(n, "")
			if dd.nodeJSON == nil {
				dd.nodeJSON = make(map[*core.Node]string, len(sets))
			}
			dd.nodeJSON[n] = data
			if len(data) > nodePatchMin {
				if paths := nodePatchPaths(prevNode, n); paths != nil {
					if dd.patches == nil {
						dd.patches = map[string][]string{}
					}
					dd.patches[k] = paths
				}
			}
			var r sql.Result
			var err error
			if updStmt != nil {
				r, err = updStmt.Exec(pid, n.Str("type"), n.Str("name"), data, id, k)
			} else {
				r, err = tx.Exec(`UPDATE nodes SET parent_id = ?, type = ?, name = ?, data = ? WHERE doc_id = ? AND id = ?`,
					pid, n.Str("type"), n.Str("name"), data, id, k)
			}
			if err != nil {
				return 0, false, err
			}
			if c, _ := r.RowsAffected(); c != 1 {
				return 0, false, fmt.Errorf("node %q has no row in the database", k)
			}
		}
	}
	if len(tailKeys) > 0 {
		var insStmt *sql.Stmt
		if canPrep && len(tailKeys) > 1 {
			if st, pErr := sqlTx.Prepare(`INSERT INTO nodes(doc_id, id, ord, parent_id, type, name, data) VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(doc_id, id) DO UPDATE SET ord = excluded.ord, parent_id = excluded.parent_id, type = excluded.type,
				name = excluded.name, data = excluded.data`); pErr == nil {
				insStmt = st
				defer insStmt.Close()
			}
		}
		upsert := upsertNode(tx, id, pnodes)
		for _, k := range tailKeys {
			v, _ := nodes.Get(k)
			if insStmt != nil {
				n := v.(*core.Node)
				prevNode := pnodes.Obj(k)
				pid, _ := n.Get("parentId")
				var data string
				if isSpriteLayer(n) {
					data = stripSpriteLayerCels(n)
				} else {
					if isSpriteLayer(prevNode) {
						if err := deleteSpriteCels(tx, id, k); err != nil {
							return 0, false, err
						}
					}
					data = jsonv.Stringify(n, "")
				}
				if _, err := insStmt.Exec(id, k, next, pid, n.Str("type"), n.Str("name"), data); err != nil {
					return 0, false, err
				}
				if isSpriteLayer(n) {
					if err := syncSpriteCels(tx, id, k, prevNode, n, prevNode == nil || !isSpriteLayer(prevNode)); err != nil {
						return 0, false, err
					}
				}
			} else if err := upsert(k, v, next); err != nil {
				return 0, false, err
			}
			next++
		}
	}
	dd.nodes.Set = append(sets, adds...)
	dd.nodes.Del = dels
	dd.nodes.Reordered = len(tail) > len(adds)
	return next, true, nil
}

func prevObj(prev *core.Document, f func(*core.Document) *jsonv.Object) *jsonv.Object {
	if prev == nil {
		return nil
	}
	return f(prev)
}

func syncRows(tx querier, _ string, docID string, cur, prev *jsonv.Object, dbOrd map[string]int, upsert func(string, any, int) error, del string, md *mapDelta) error {
	prevKeys := prev.Keys()
	prevOrd := make(map[string]int, len(prevKeys))
	for i, k := range prevKeys {
		prevOrd[k] = i
	}
	j := 0
	seenNew := false
	for i, k := range cur.Keys() {
		v, _ := cur.Get(k)
		po, inPrev := prevOrd[k]
		same := false
		if inPrev {
			for j < len(prevKeys) && !cur.Has(prevKeys[j]) {
				j++
			}
			if seenNew || j >= len(prevKeys) || prevKeys[j] != k {
				if md != nil {
					md.Reordered = true
				}
			}
			j++
			pv, _ := prev.Get(k)
			same = pv == v || jsonv.Equal(pv, v)
		} else {
			seenNew = true
		}
		if dbOrd != nil {
			po, inPrev = dbOrd[k]
			if _, has := dbOrd[k]; !has {
				same = false
			}
		}
		if inPrev && po == i && same {
			continue
		}
		if md != nil && !same {
			md.Set = append(md.Set, k)
		}
		if err := upsert(k, v, i); err != nil {
			return err
		}
	}
	if prev == nil {
		return nil
	}
	for _, k := range prevKeys {
		if !cur.Has(k) {
			if md != nil {
				md.Del = append(md.Del, k)
			}
			if _, err := tx.Exec(del, docID, k); err != nil {
				return err
			}
		}
	}
	return nil
}

func loadHistory(q querier, docID string) (undo, redo []core.HistoryEntry, err error) {
	rows, err := q.Query(`SELECT stack, actor, label, ops, inverse, at, meta FROM history WHERE doc_id = ? ORDER BY stack, seq`, docID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var stack, actor, label, ops, inv, meta string
		var at int64
		if err := rows.Scan(&stack, &actor, &label, &ops, &inv, &at, &meta); err != nil {
			return nil, nil, err
		}
		o, err := jsonv.Parse([]byte(ops))
		if err != nil {
			return nil, nil, err
		}
		i, err := jsonv.Parse([]byte(inv))
		if err != nil {
			return nil, nil, err
		}
		e := core.HistoryEntry{Actor: actor, Label: label, Ops: o.([]any), Inverse: i.([]any), At: at}
		parseHistoryMeta(meta, &e)
		if stack == "undo" {
			undo = append(undo, e)
		} else {
			redo = append(redo, e)
		}
	}
	return undo, redo, rows.Err()
}

func writeHistory(tx querier, docID string, undo, redo []core.HistoryEntry) error {
	if _, err := tx.Exec(`DELETE FROM history WHERE doc_id = ?`, docID); err != nil {
		return err
	}
	for _, st := range []struct {
		name    string
		entries []core.HistoryEntry
	}{{"undo", undo}, {"redo", redo}} {
		if err := insertHistory(tx, docID, st.name, st.entries, 0); err != nil {
			return err
		}
	}
	return nil
}

func insertHistory(tx querier, docID, stack string, entries []core.HistoryEntry, first int) error {
	for i, e := range entries {
		if _, err := tx.Exec(`INSERT OR REPLACE INTO history(doc_id, stack, seq, actor, label, ops, inverse, at, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			docID, stack, first+i, e.Actor, e.Label, jsonv.Stringify(e.Ops, ""), jsonv.Stringify(e.Inverse, ""), e.At, historyMetaJSON(e)); err != nil {
			return err
		}
	}
	return nil
}

type historyMirror struct {
	undo, redo         []core.HistoryEntry
	undoBase, redoBase int
	nextOrd            int
}

type historyMeta struct {
	Ord  int64    `json:"o,omitempty"`
	Mark int64    `json:"m,omitempty"`
	By   string   `json:"b,omitempty"`
	Keys []string `json:"k,omitempty"`
	Wide bool     `json:"w,omitempty"`
}

func historyMetaJSON(e core.HistoryEntry) string {
	b, err := json.Marshal(historyMeta{e.Ord, e.Mark, e.By, e.Keys, e.Wide})
	if err != nil {
		return ""
	}
	return string(b)
}

func parseHistoryMeta(raw string, e *core.HistoryEntry) {
	if raw == "" {
		return
	}
	var m historyMeta
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		return
	}
	e.Ord, e.Mark, e.By, e.Keys, e.Wide = m.Ord, m.Mark, m.By, m.Keys, m.Wide
}

func sameEntry(a, b core.HistoryEntry) bool {
	return a.At == b.At && a.Actor == b.Actor && a.Label == b.Label && a.Batch == b.Batch &&
		a.Ord == b.Ord && a.Mark == b.Mark && a.By == b.By && a.Wide == b.Wide && len(a.Keys) == len(b.Keys) &&
		len(a.Ops) == len(b.Ops) && len(a.Inverse) == len(b.Inverse) &&
		(len(a.Ops) == 0 || &a.Ops[0] == &b.Ops[0]) && (len(a.Inverse) == 0 || &a.Inverse[0] == &b.Inverse[0])
}

func syncHistoryStack(tx querier, docID, stack string, old []core.HistoryEntry, oldBase int, cur []core.HistoryEntry) (int, error) {
	rewrite := func() (int, error) {
		if _, err := tx.Exec(`DELETE FROM history WHERE doc_id = ? AND stack = ?`, docID, stack); err != nil {
			return 0, err
		}
		return 0, insertHistory(tx, docID, stack, cur, 0)
	}
	if len(cur) == 0 || len(old) == 0 {
		return rewrite()
	}
	shift := -1
	for j := range old {
		if sameEntry(cur[0], old[j]) {
			shift = j
			break
		}
	}
	if shift < 0 {
		return rewrite()
	}
	keep := 0
	for keep < len(cur) && shift+keep < len(old) && sameEntry(cur[keep], old[shift+keep]) {
		keep++
	}
	base := oldBase + shift
	if shift > 0 {
		if _, err := tx.Exec(`DELETE FROM history WHERE doc_id = ? AND stack = ? AND seq < ?`, docID, stack, base); err != nil {
			return 0, err
		}
	}
	if shift+keep < len(old) {
		if _, err := tx.Exec(`DELETE FROM history WHERE doc_id = ? AND stack = ? AND seq >= ?`, docID, stack, base+keep); err != nil {
			return 0, err
		}
	}
	return base, insertHistory(tx, docID, stack, cur[keep:], base+keep)
}

func syncHistory(tx querier, docID string, h *core.History) (*historyMirror, error) {
	undo, redo := h.Entries(), h.RedoEntries()
	m, _ := h.Persisted().(*historyMirror)
	if m == nil {
		if err := writeHistory(tx, docID, undo, redo); err != nil {
			return nil, err
		}
		return &historyMirror{undo: slices.Clone(undo), redo: slices.Clone(redo)}, nil
	}
	ub, err := syncHistoryStack(tx, docID, "undo", m.undo, m.undoBase, undo)
	if err != nil {
		return nil, err
	}
	rb, err := syncHistoryStack(tx, docID, "redo", m.redo, m.redoBase, redo)
	if err != nil {
		return nil, err
	}
	return &historyMirror{undo: slices.Clone(undo), redo: slices.Clone(redo), undoBase: ub, redoBase: rb}, nil
}

func ImportDocument(db *sql.DB, raw []byte, replace bool) (*core.Document, error) {
	v, err := jsonv.Parse(raw)
	if err != nil {
		return nil, err
	}
	coverData, coverMime, err := extractCoverDataURL(v)
	if err != nil {
		return nil, err
	}
	doc, err := core.ParseDocument(v)
	if err != nil {
		return nil, err
	}
	id := doc.Str("id")
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var version int64
	err = tx.QueryRow(`SELECT version FROM documents WHERE id = ?`, id).Scan(&version)
	switch {
	case err == nil && !replace:
		return nil, fmt.Errorf(`documento "%s" já existe no banco (use --replace para sobrescrever)`, id)
	case err == nil:
		for _, q := range []string{
			`DELETE FROM sprite_cels WHERE doc_id = ?`,
			`DELETE FROM nodes WHERE doc_id = ?`,
			`DELETE FROM tokens WHERE doc_id = ?`,
			`DELETE FROM modes WHERE doc_id = ?`,
			`DELETE FROM token_meta WHERE doc_id = ?`,
			`DELETE FROM assets WHERE doc_id = ?`,
			`DELETE FROM fonts WHERE doc_id = ?`,
			`DELETE FROM history WHERE doc_id = ?`,
			`DELETE FROM history_steps WHERE doc_id = ?`,
		} {
			if _, err := tx.Exec(q, id); err != nil {
				return nil, err
			}
		}
		version++
	case !errors.Is(err, sql.ErrNoRows):
		return nil, err
	}
	now := time.Now().UnixMilli()
	if err := writeDocument(tx, doc, nil, version, now, nil); err != nil {
		return nil, err
	}
	if len(coverData) > 0 {
		if _, err := tx.Exec(`INSERT INTO covers(doc_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`, id, coverMime, coverData, now); err != nil {
			return nil, err
		}
	}
	return doc, tx.Commit()
}

func ExportDocument(db *sql.DB, id string) (string, error) {
	doc, _, err := LoadDocument(db, id)
	if err != nil {
		return "", err
	}
	out := doc
	if cover, err := encodeCoverDataURL(db, id); err == nil && cover != "" {
		out = doc.Spread()
		out.Set("cover", cover)
	}
	return jsonv.Stringify(out, "  ") + "\n", nil
}

var tokenRef = regexp.MustCompile(`\$[A-Za-z0-9_.-]{1,100}`)

func ExportFrame(db *sql.DB, docID, rootID string) (string, []string, error) {
	doc, _, err := LoadDocument(db, docID)
	if err != nil {
		return "", nil, err
	}
	root := core.GetNode(doc, rootID)
	if root == nil {
		return "", nil, fmt.Errorf(`o nó "%s" não existe no documento "%s"`, rootID, docID)
	}
	if t := root.Str("type"); t != "frame" && t != "group" && t != "page" {
		return "", nil, fmt.Errorf(`export --root precisa de um frame, group ou page; "%s" é %s`, rootID, t)
	}
	warnings := []string{}
	keep := map[string]bool{}
	var add func(id string)
	add = func(id string) {
		if keep[id] {
			return
		}
		n := core.GetNode(doc, id)
		if n == nil {
			return
		}
		keep[id] = true
		for _, c := range n.Strings("children") {
			add(c)
		}
		if src := n.Str("instanceOf"); src != "" {
			add(src)
		}
	}
	add(rootID)
	for _, id := range core.Nodes(doc).Keys() {
		if !keep[id] {
			continue
		}
		n := core.GetNode(doc, id)
		if n.Str("type") != "connector" {
			continue
		}
		var outside []string
		for _, end := range []string{"from", "to"} {
			if e := n.Obj(end); e != nil {
				if ref := e.Str("nodeId"); ref != "" && !keep[ref] {
					outside = append(outside, ref)
				}
			}
		}
		if len(outside) > 0 {
			delete(keep, id)
			warnings = append(warnings, fmt.Sprintf(`conector "%s" descartado: a ponta aponta para "%s", que está fora de "%s"`, id, strings.Join(outside, `", "`), rootID))
		}
	}
	refs := map[string]bool{}
	neededModes := map[string]bool{}
	var scanStrings func(v any)
	scanStrings = func(v any) {
		switch t := v.(type) {
		case string:
			for _, m := range tokenRef.FindAllString(t, -1) {
				refs[m[1:]] = true
			}
		case *jsonv.Object:
			for _, k := range t.Keys() {
				child, _ := t.Get(k)
				scanStrings(child)
			}
		case []any:
			for _, x := range t {
				scanStrings(x)
			}
		}
	}
	tokens := jsonv.NewObject()
	src := core.Tokens(doc)
	for {
		for _, id := range core.Nodes(doc).Keys() {
			if !keep[id] {
				continue
			}
			n := core.GetNode(doc, id)
			scanStrings(n)
			if mode := n.Str("mode"); mode != "" {
				neededModes[mode] = true
			}
		}
		for m := range neededModes {
			if md := core.Modes(doc).Obj(m); md != nil {
				scanStrings(md)
			}
		}
		added := false
		for name := range refs {
			if !tokens.Has(name) {
				if v, ok := src.Get(name); ok {
					tokens.Set(name, jsonv.Clone(v))
					added = true
				}
			}
		}
		if !added {
			break
		}
		scanStrings(tokens)
	}
	nodes := jsonv.NewObject()
	for _, id := range core.Nodes(doc).Keys() {
		if !keep[id] {
			continue
		}
		n := jsonv.Clone(core.GetNode(doc, id)).(*jsonv.Object)
		if id == rootID {
			n.Set("parentId", nil)
		}
		if kids := n.Arr("children"); kids != nil {
			kept := []any{}
			for _, c := range kids {
				if s, ok := c.(string); ok && keep[s] {
					kept = append(kept, c)
				}
			}
			n.Set("children", kept)
		}
		nodes.Set(id, n)
	}
	name := root.Str("name")
	if name == "" {
		name = doc.Str("name")
	}
	roots := []any{}
	rootWasTop := false
	for _, id := range doc.Strings("rootIds") {
		if keep[id] {
			roots = append(roots, id)
			if id == rootID {
				rootWasTop = true
			}
		}
	}
	if !rootWasTop {
		roots = append([]any{rootID}, roots...)
	}
	out := jsonv.NewObject(
		"format", doc.Str("format"),
		"id", core.NewID(),
		"name", name,
		"rootIds", roots,
		"nodes", nodes,
		"tokens", tokens,
	)
	var modesOut *jsonv.Object
	for m := range neededModes {
		if md := core.Modes(doc).Obj(m); md != nil {
			if modesOut == nil {
				modesOut = jsonv.NewObject()
			}
			modesOut.Set(m, jsonv.Clone(md))
		}
	}
	if modesOut != nil {
		out.Set("modes", modesOut)
	}
	if srcMeta := core.TokenMeta(doc); srcMeta != nil {
		var metaOut *jsonv.Object
		for _, name := range tokens.Keys() {
			if m := srcMeta.Obj(name); m != nil {
				if metaOut == nil {
					metaOut = jsonv.NewObject()
				}
				metaOut.Set(name, jsonv.Clone(m))
			}
		}
		if metaOut != nil {
			out.Set("tokenMeta", metaOut)
		}
	}
	if _, err := core.ParseDocument(out); err != nil {
		return "", warnings, fmt.Errorf("documento exportado inválido (bug?): %w", err)
	}
	return jsonv.Stringify(out, "  ") + "\n", warnings, nil
}

var ErrReadOnly = errors.New("read only")

type WriteGuard func(docID, actor string, comment bool) error

type Store struct {
	guardMu       sync.RWMutex
	guard         WriteGuard
	mu            sync.Mutex
	db            *sql.DB
	path          string
	key           []byte
	docID         string
	history       *core.History
	version       int64
	aside         map[string]*wsLive
	dataVersion   int64
	listeners     map[int]func(ChangeEvent)
	asideLis      map[int]func(AsideEvent)
	pinListeners  map[int]func(string)
	chatListeners map[int]func(string)
	pubListeners  map[int]func(string)
	nextID        int
	errHandler    func(error)
	stop          chan struct{}
	stopOnce      sync.Once
	watchDone     chan struct{}
	deleteMu      sync.Mutex
	Presence      *PresenceHub
	deleteGrants  map[string]deleteGrant
	compare       compareMemory
	invalidMu     sync.Mutex
	invalid       map[string]string
	libCache      libraryCache
	outside       Outside
	liveCoverMu   sync.Mutex
	coverShot     Screenshotter
	coverDebounce time.Duration
	liveCovers    map[string]*time.Timer
	liveCoverWG   sync.WaitGroup
	liveClosed    bool
}

type OpenOptions struct {
	Key   []byte
	DocID string
	Name  string
	Poll  time.Duration
	Log   func(string)
}

func OpenStore(path string, opts OpenOptions) (*Store, error) {
	db, err := OpenDBKey(path, opts.Key)
	if err != nil {
		return nil, err
	}
	var dbKey []byte
	if len(opts.Key) > 0 {
		dbKey = append([]byte(nil), opts.Key...)
	}
	s := &Store{db: db, path: path, key: dbKey, listeners: map[int]func(ChangeEvent){}, pinListeners: map[int]func(string){}, chatListeners: map[int]func(string){}, stop: make(chan struct{}), Presence: NewPresenceHub(nil)}
	id := opts.DocID
	if id != "" {
		if err := s.load(id); err != nil {
			db.Close()
			return nil, err
		}
	} else {
		docs, err := ListDocuments(db)
		if err != nil {
			db.Close()
			return nil, err
		}
		for _, d := range docs {
			err := s.load(d.ID)
			if err == nil {
				id = d.ID
				break
			}
			var inv *InvalidDocumentError
			if !errors.As(err, &inv) {
				db.Close()
				return nil, err
			}
			if opts.Log != nil {
				opts.Log(fmt.Sprintf("workspace %q (%s) ignorado: documento inválido no banco: %v", d.Name, d.ID, inv.Err))
			}
		}
	}
	if id == "" {
		name := opts.Name
		if name == "" {
			name = strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
			if name == "" {
				name = "Untitled"
			}
		}
		doc := core.CreateDocument(name, "")
		if err := writeDocumentTx(db, doc, 0, time.Now().UnixMilli()); err != nil {
			db.Close()
			return nil, err
		}
		if err := s.load(doc.Str("id")); err != nil {
			db.Close()
			return nil, err
		}
	}
	poll := opts.Poll
	if poll == 0 {
		poll = 300 * time.Millisecond
	}
	if poll > 0 {
		s.watchDone = make(chan struct{})
		go s.watch(poll)
	}
	return s, nil
}

func writeDocumentTx(db *sql.DB, doc *core.Document, version, now int64) error {
	return writeDocumentInFolderTx(db, doc, "", version, now)
}

func writeDocumentInFolderTx(db *sql.DB, doc *core.Document, folderID string, version, now int64) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if folderID != "" {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, folderID).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			return ErrNoFolder
		}
	}
	if err := writeDocument(tx, doc, nil, version, now, nil); err != nil {
		return err
	}
	if folderID != "" {
		if _, err := tx.Exec(`UPDATE documents SET folder_id = ? WHERE id = ?`, folderID, doc.Str("id")); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) load(id string) error {
	doc, version, err := s.loadDoc(id)
	if err != nil {
		return err
	}
	undo, redo, err := loadHistory(s.db, id)
	if err != nil {
		return err
	}
	s.docID = id
	s.history = core.Restore(doc, undo, redo)
	s.version = version
	s.dataVersion = s.readDataVersion()
	return nil
}

func (s *Store) readDataVersion() int64 {
	var v int64
	_ = s.db.QueryRow(`PRAGMA data_version`).Scan(&v)
	return v
}

func (s *Store) Path() string { return s.path }

func (s *Store) Key() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.key) == 0 {
		return nil
	}
	return append([]byte(nil), s.key...)
}

func (s *Store) DB() *sql.DB { return s.db }

func (s *Store) ProfileName() string {
	var name string
	if err := s.db.QueryRow(`SELECT name FROM profile WHERE id = 1`).Scan(&name); err != nil {
		return ""
	}
	return strings.TrimSpace(name)
}

func (s *Store) DocID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.docID
}

func (s *Store) Doc() *core.Document {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.history.Doc()
}

func (s *Store) Version() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.version
}

func (s *Store) Snapshot() (*core.Document, int64, bool, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.history.Doc(), s.version, s.history.CanUndo(), s.history.CanRedo()
}

func (s *Store) CanUndo() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.history.CanUndo()
}

func (s *Store) CanRedo() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.history.CanRedo()
}

func (s *Store) OnPins(fn func(docID string)) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pinListeners == nil {
		s.pinListeners = map[int]func(string){}
	}
	id := s.nextID
	s.nextID++
	s.pinListeners[id] = fn
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.pinListeners, id)
	}
}

func (s *Store) OnChat(fn func(docID string)) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chatListeners == nil {
		s.chatListeners = map[int]func(string){}
	}
	id := s.nextID
	s.nextID++
	s.chatListeners[id] = fn
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.chatListeners, id)
	}
}

// OnLibraryPublish calls fn with the library's id after each version published here (team sync sends it on).
func (s *Store) OnLibraryPublish(fn func(libraryID string)) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pubListeners == nil {
		s.pubListeners = map[int]func(string){}
	}
	id := s.nextID
	s.nextID++
	s.pubListeners[id] = fn
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.pubListeners, id)
	}
}

func (s *Store) notifyPublish(libraryID string) {
	s.mu.Lock()
	ls := make([]func(string), 0, len(s.pubListeners))
	for _, fn := range s.pubListeners {
		ls = append(ls, fn)
	}
	s.mu.Unlock()
	for _, fn := range ls {
		fn(libraryID)
	}
}

func (s *Store) notifyPins(docID string) {
	s.mu.Lock()
	ls := make([]func(string), 0, len(s.pinListeners))
	for _, fn := range s.pinListeners {
		ls = append(ls, fn)
	}
	s.mu.Unlock()
	for _, fn := range ls {
		fn(docID)
	}
}

func (s *Store) notifyChat(docID string) {
	s.mu.Lock()
	ls := make([]func(string), 0, len(s.chatListeners))
	for _, fn := range s.chatListeners {
		ls = append(ls, fn)
	}
	s.mu.Unlock()
	for _, fn := range ls {
		fn(docID)
	}
}

func (s *Store) OnChange(fn func(ChangeEvent)) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.nextID
	s.nextID++
	s.listeners[id] = fn
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.listeners, id)
	}
}

func (s *Store) OnAside(fn func(AsideEvent)) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.asideLis == nil {
		s.asideLis = map[int]func(AsideEvent){}
	}
	id := s.nextID
	s.nextID++
	s.asideLis[id] = fn
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.asideLis, id)
	}
}

func (s *Store) asideListenersLocked() []func(AsideEvent) {
	ls := make([]func(AsideEvent), 0, len(s.asideLis))
	for _, fn := range s.asideLis {
		ls = append(ls, fn)
	}
	return ls
}

func (s *Store) OnError(fn func(error)) {
	s.mu.Lock()
	s.errHandler = fn
	s.mu.Unlock()
}

func (s *Store) RecentHistory(limit int) []HistorySummary {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries := s.history.Entries()
	if limit < len(entries) {
		entries = entries[len(entries)-limit:]
	}
	out := make([]HistorySummary, len(entries))
	for i, e := range entries {
		out[i] = HistorySummary{e.Actor, e.Label, e.At, len(e.Ops)}
	}
	return out
}

type wsLive struct {
	history *core.History
	version int64
	used    time.Time
}

// A workspace other than the active one stays in memory after it is read, so the next read or write does not reload it from
// SQLite. It holds the whole document and its undo history (tens of MB for a large workspace), so only the most recent ones are
// kept, and one left alone for asideIdle goes back to the database.
const (
	maxAside  = 2
	asideIdle = 5 * time.Minute
)

func (s *Store) trimAsideLocked(keep string) {
	for len(s.aside) > maxAside {
		oldest := ""
		for id, live := range s.aside {
			if id != keep && (oldest == "" || live.used.Before(s.aside[oldest].used)) {
				oldest = id
			}
		}
		if oldest == "" {
			return
		}
		delete(s.aside, oldest)
	}
}

func (s *Store) dropIdleAside(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for id, live := range s.aside {
		if now.Sub(live.used) >= asideIdle {
			delete(s.aside, id)
			n++
		}
	}
	return n
}

type WorkspaceHead struct {
	ID       string
	Name     string
	Version  int64
	Doc      *core.Document
	CanUndo  bool
	CanRedo  bool
	prevDoc  *core.Document
	journal  *core.Journal
	nodeJSON map[*core.Node]string
}

var journaledWrites atomic.Int64

func (s *Store) persistLocked(docID string, doc, prev *core.Document, version int64, hist *core.History, step *HistoryStep) (*docDelta, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	dd := &docDelta{}
	now := time.Now().UnixMilli()
	next := -1
	if m, _ := hist.Persisted().(*historyMirror); m != nil && m.nextOrd > 0 {
		next = m.nextOrd
	}
	done := false
	if j := hist.LastJournal(); j != nil && next >= 0 && prev != nil {
		next, done, err = writeJournaled(tx, doc, prev, version, now, dd, j, next)
		if err != nil {
			return nil, err
		}
		if done {
			journaledWrites.Add(1)
		}
	}
	if !done {
		*dd = docDelta{}
		if err := writeDocument(tx, doc, prev, version, now, dd); err != nil {
			return nil, err
		}
		next = core.Nodes(doc).Len()
	}
	mirror, err := syncHistory(tx, docID, hist)
	if err != nil {
		return nil, err
	}
	mirror.nextOrd = next
	if step != nil {
		if err := writeHistoryStep(tx, docID, *step); err != nil {
			return nil, err
		}
	}
	if err := logChange(tx, docID, version, dd); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		hist.SetPersisted(nil)
		return nil, err
	}
	hist.SetPersisted(mirror)
	s.dataVersion = s.readDataVersion()
	if !dd.usable() {
		return nil, nil
	}
	return dd, nil
}

func writeHistoryStep(tx *sql.Tx, docID string, st HistoryStep) error {
	_, err := tx.Exec(`INSERT INTO history_steps(doc_id, kind, actor, label, at) VALUES (?, ?, ?, ?, ?)`, docID, st.Kind, st.Actor, st.Label, st.At)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`DELETE FROM history_steps WHERE doc_id = ? AND seq NOT IN (SELECT seq FROM history_steps WHERE doc_id = ? ORDER BY seq DESC LIMIT ?)`, docID, docID, maxHistorySteps)
	return err
}

func (s *Store) listenersLocked() []func(ChangeEvent) {
	ls := make([]func(ChangeEvent), 0, len(s.listeners))
	for _, fn := range s.listeners {
		ls = append(ls, fn)
	}
	return ls
}

func headOf(id string, live *wsLive) WorkspaceHead {
	d := live.history.Doc()
	return WorkspaceHead{ID: id, Name: d.Str("name"), Version: live.version, Doc: d, CanUndo: live.history.CanUndo(), CanRedo: live.history.CanRedo()}
}

func removedIDs(prev *core.Document, r *core.ApplyResult) {
	after, before := core.Nodes(r.Doc), core.Nodes(prev)
	if r.Journal == nil {
		for _, id := range before.Keys() {
			if !after.Has(id) {
				r.Removed = append(r.Removed, id)
			}
		}
		return
	}
	gone := map[string]bool{}
	for _, e := range r.Journal.Nodes {
		if !after.Has(e.Key) && before.Has(e.Key) {
			gone[e.Key] = true
		}
	}
	if len(gone) <= 1 {
		for id := range gone {
			r.Removed = append(r.Removed, id)
		}
		return
	}
	for _, id := range before.Keys() {
		if gone[id] {
			r.Removed = append(r.Removed, id)
		}
	}
}

func (s *Store) commitLocked(prev *core.Document, actor, label, kind string, step *HistoryStep) ([]func(ChangeEvent), ChangeEvent, error) {
	version := s.version + 1
	doc := s.history.Doc()
	dd, err := s.persistLocked(s.docID, doc, prev, version, s.history, step)
	if err != nil {
		return nil, ChangeEvent{}, err
	}
	s.version = version
	return s.listenersLocked(), ChangeEvent{doc, version, actor, label, kind, s.docID, version - 1, dd}, nil
}

func (s *Store) ensureAsideLocked(id string) (*wsLive, error) {
	var dbVersion int64
	err := s.db.QueryRow(`SELECT version FROM documents WHERE id = ?`, id).Scan(&dbVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNoWorkspace
	}
	if err != nil {
		return nil, err
	}
	if s.aside == nil {
		s.aside = map[string]*wsLive{}
	}
	if live, ok := s.aside[id]; ok && live.version == dbVersion {
		live.used = time.Now()
		return live, nil
	}
	doc, version, err := s.loadDoc(id)
	if err != nil {
		return nil, err
	}
	undo, redo, err := loadHistory(s.db, id)
	if err != nil {
		return nil, err
	}
	live := &wsLive{history: core.Restore(doc, undo, redo), version: version, used: time.Now()}
	s.aside[id] = live
	s.trimAsideLocked(id)
	return live, nil
}

func (s *Store) liveLocked(id string) (*wsLive, bool, error) {
	if id == "" || id == s.docID {
		return &wsLive{history: s.history, version: s.version}, false, nil
	}
	live, err := s.ensureAsideLocked(id)
	return live, true, err
}

func (s *Store) ReadWorkspace(id string) (WorkspaceHead, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	live, aside, err := s.liveLocked(id)
	if err != nil {
		return WorkspaceHead{}, err
	}
	target := id
	if !aside {
		target = s.docID
	}
	return headOf(target, live), nil
}

func (s *Store) WorkspaceChoiceError(id string) error {
	rows, err := s.db.Query(`SELECT id, name FROM documents ORDER BY updated_at DESC, id`)
	if err != nil {
		return fmt.Errorf("workspace %q does not exist (see list_workspaces)", id)
	}
	defer rows.Close()
	var parts []string
	for rows.Next() {
		var wid, name string
		if err := rows.Scan(&wid, &name); err != nil {
			return fmt.Errorf("workspace %q does not exist (see list_workspaces)", id)
		}
		parts = append(parts, fmt.Sprintf("%s %q", wid, name))
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("workspace %q does not exist (see list_workspaces)", id)
	}
	list := "(none)"
	if len(parts) > 0 {
		list = strings.Join(parts, ", ")
	}
	return fmt.Errorf("workspace %q does not exist. Workspaces: %s", id, list)
}

func (s *Store) ApplyIn(id string, ops []any, actor, label, batch string) (*core.ApplyResult, WorkspaceHead, error) {
	return s.applyIn(id, ops, actor, label, batch, false)
}

func (s *Store) ApplyInWithOptions(id string, ops []any, actor, label, batch string, opts core.ApplyOpsOptions) (*core.ApplyResult, WorkspaceHead, error) {
	return s.applyInWithOptions(id, ops, actor, label, batch, false, opts)
}

func (s *Store) DryRunIn(id string, ops []any, opts core.ApplyOpsOptions) (*core.ApplyResult, WorkspaceHead, error) {
	s.mu.Lock()
	live, aside, err := s.liveLocked(id)
	if err != nil {
		s.mu.Unlock()
		return nil, WorkspaceHead{}, err
	}
	target := s.docID
	if aside {
		target = id
	}
	prevDoc := live.history.Doc()
	scope := live.history.ScopeIndex()
	head := headOf(target, live)
	s.mu.Unlock()

	opts.DryRun = true
	r, err := core.ApplyOpsCOWWithOptions(prevDoc, ops, scope, opts)
	if err != nil {
		return nil, WorkspaceHead{}, err
	}
	removedIDs(prevDoc, r)
	return r, head, nil
}

func (s *Store) applyIn(id string, ops []any, actor, label, batch string, bypass bool) (*core.ApplyResult, WorkspaceHead, error) {
	return s.applyInWithOptions(id, ops, actor, label, batch, bypass, core.ApplyOpsOptions{})
}

func (s *Store) applyInWithOptions(id string, ops []any, actor, label, batch string, bypass bool, opts core.ApplyOpsOptions) (*core.ApplyResult, WorkspaceHead, error) {
	s.mu.Lock()
	live, aside, err := s.liveLocked(id)
	if err != nil {
		s.mu.Unlock()
		return nil, WorkspaceHead{}, err
	}
	target := s.docID
	if aside {
		target = id
	}
	if err := s.checkWrite(target, actor, false); err != nil {
		s.mu.Unlock()
		return nil, WorkspaceHead{}, err
	}
	prevDoc := live.history.Doc()
	prevUndo := append([]core.HistoryEntry(nil), live.history.Entries()...)
	prevRedo := append([]core.HistoryEntry(nil), live.history.RedoEntries()...)
	r, err := live.history.ApplyBatchWithOptions(ops, actor, label, batch, opts)
	if err != nil {
		s.mu.Unlock()
		return nil, WorkspaceHead{}, err
	}
	if !bypass {
		if n, touched := linkedCopyTouchedBy(prevDoc, live.history.Doc(), live.history.LastJournal()); touched {
			restored := core.Restore(prevDoc, prevUndo, prevRedo)
			if aside {
				live.history = restored
			} else {
				s.history = restored
			}
			s.mu.Unlock()
			return nil, WorkspaceHead{}, s.linkedCopyError(prevDoc, n)
		}
	}
	version := live.version + 1
	dd, err := s.persistLocked(target, live.history.Doc(), prevDoc, version, live.history, nil)
	if err != nil {
		restored := core.Restore(prevDoc, prevUndo, prevRedo)
		if aside {
			live.history = restored
		} else {
			s.history = restored
		}
		s.mu.Unlock()
		return nil, WorkspaceHead{}, fmt.Errorf("falha ao gravar no banco: %w", err)
	}
	live.version = version
	if !aside {
		s.history = live.history
		s.version = version
	}
	removedIDs(prevDoc, r)
	head := headOf(target, live)
	head.prevDoc = prevDoc
	head.journal = r.Journal
	if dd != nil {
		head.nodeJSON = dd.nodeJSON
	}
	var ls []func(ChangeEvent)
	var als []func(AsideEvent)
	var ev ChangeEvent
	if !aside {
		ls = s.listenersLocked()
		ev = ChangeEvent{head.Doc, version, actor, label, "apply", target, version - 1, dd}
	} else {
		als = s.asideListenersLocked()
		ev = ChangeEvent{head.Doc, version, actor, label, "apply", target, version - 1, dd}
	}
	s.mu.Unlock()
	if !aside {
		emit(ls, ev)
	} else {
		emitAside(als, AsideEvent{ev, head.CanUndo, head.CanRedo})
	}
	s.scheduleLiveCover(target)
	return r, head, nil
}

type StepResult struct {
	Result    string `json:"result"`
	Ord       int64  `json:"ord"`
	Label     string `json:"label"`
	Actor     string `json:"actor"`
	Newer     int    `json:"newer"`
	WithActor string `json:"withActor"`
	WithLabel string `json:"withLabel"`
}

func (s *Store) StepIn(id, actor string, redo bool) (bool, WorkspaceHead, error) {
	res, head, err := s.stepWith(id, actor, redo, func(h *core.History) (core.Outcome, error) {
		var e core.HistoryEntry
		var ok bool
		var err error
		if redo {
			e, ok, err = h.RedoBy(actor)
		} else {
			e, ok, err = h.UndoBy(actor)
		}
		return core.Outcome{Entry: e, Done: ok}, err
	})
	if err != nil {
		return false, head, err
	}
	return res.Result == "undone" || res.Result == "redone", head, nil
}

func (s *Store) StepOwn(id, actor string, redo bool) (StepResult, WorkspaceHead, error) {
	return s.stepWith(id, actor, redo, func(h *core.History) (core.Outcome, error) {
		if redo {
			return h.RedoOwn(actor)
		}
		return h.UndoOwn(actor)
	})
}

func (s *Store) StepAt(id, actor string, ord int64, redo bool) (StepResult, WorkspaceHead, error) {
	return s.stepWith(id, actor, redo, func(h *core.History) (core.Outcome, error) {
		if redo {
			return h.RedoStep(ord, actor)
		}
		return h.UndoStep(ord, actor)
	})
}

var ErrNoStep = core.ErrNoStep

func (s *Store) stepWith(id, actor string, redo bool, run func(h *core.History) (core.Outcome, error)) (StepResult, WorkspaceHead, error) {
	s.mu.Lock()
	live, aside, err := s.liveLocked(id)
	if err != nil {
		s.mu.Unlock()
		return StepResult{}, WorkspaceHead{}, err
	}
	target := s.docID
	if aside {
		target = id
	}
	if err := s.checkWrite(target, actor, false); err != nil {
		s.mu.Unlock()
		return StepResult{}, WorkspaceHead{}, err
	}
	prevDoc := live.history.Doc()
	prevUndo := append([]core.HistoryEntry(nil), live.history.Entries()...)
	prevRedo := append([]core.HistoryEntry(nil), live.history.RedoEntries()...)
	kind, prefix, done := "undo", "desfazer", "undone"
	if redo {
		kind, prefix, done = "redo", "refazer", "redone"
	}
	out, err := run(live.history)
	if ce, ok := errors.AsType[*core.ConflictError](err); ok {
		head := headOf(target, live)
		s.mu.Unlock()
		return StepResult{Result: "conflict", Ord: ce.Step.Ord, Label: ce.Step.Label, Actor: ce.Step.Actor, WithActor: ce.With.Actor, WithLabel: ce.With.Label}, head, err
	}
	if err != nil {
		head := headOf(target, live)
		s.mu.Unlock()
		return StepResult{}, head, err
	}
	if !out.Done {
		head := headOf(target, live)
		s.mu.Unlock()
		return StepResult{Result: "nothing", Actor: out.Last.Actor, Label: out.Last.Label, Ord: out.Last.Ord}, head, nil
	}
	e := out.Entry
	version := live.version + 1
	what := e.Label
	if what == "" {
		what = e.Actor
	}
	dd, err := s.persistLocked(target, live.history.Doc(), prevDoc, version, live.history, &HistoryStep{kind, actor, time.Now().UnixMilli(), e.Label})
	if err != nil {
		restored := core.Restore(prevDoc, prevUndo, prevRedo)
		if aside {
			live.history = restored
		} else {
			s.history = restored
		}
		s.mu.Unlock()
		return StepResult{}, WorkspaceHead{}, fmt.Errorf("falha ao gravar no banco: %w", err)
	}
	live.version = version
	if !aside {
		s.history = live.history
		s.version = version
	}
	head := headOf(target, live)
	var ls []func(ChangeEvent)
	var als []func(AsideEvent)
	ev := ChangeEvent{head.Doc, version, actor, prefix + ": " + what, kind, target, version - 1, dd}
	if !aside {
		ls = s.listenersLocked()
	} else {
		als = s.asideListenersLocked()
	}
	s.mu.Unlock()
	if !aside {
		emit(ls, ev)
	} else {
		emitAside(als, AsideEvent{ev, head.CanUndo, head.CanRedo})
	}
	s.scheduleLiveCover(target)
	return StepResult{Result: done, Ord: e.Ord, Label: e.Label, Actor: e.Actor, Newer: out.Newer}, head, nil
}

type PanelStep struct {
	ID       int64    `json:"id"`
	Actor    string   `json:"actor"`
	Label    string   `json:"label"`
	At       int64    `json:"at"`
	Ops      int      `json:"ops"`
	Undone   bool     `json:"undone"`
	UndoneBy string   `json:"undoneBy,omitempty"`
	NodeIDs  []string `json:"nodeIds"`
}

type HistoryPanelView struct {
	Version   int64       `json:"version"`
	Steps     []PanelStep `json:"steps"`
	CanUndo   bool        `json:"canUndo"`
	CanRedo   bool        `json:"canRedo"`
	OpenBatch *OpenBatch  `json:"openBatch,omitempty"`
}

const panelNodeCap = 200

func (s *Store) HistoryPanel(id string) (HistoryPanelView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	live, _, err := s.liveLocked(id)
	if err != nil {
		return HistoryPanelView{}, err
	}
	doc := live.history.Doc()
	nodes := core.Nodes(doc)
	step := func(e core.HistoryEntry, undone bool) PanelStep {
		ids := []string{}
		for _, k := range e.Keys {
			if nid, ok := strings.CutPrefix(k, "n:"); ok && nodes.Has(nid) {
				ids = append(ids, nid)
				if len(ids) == panelNodeCap {
					break
				}
			}
		}
		st := PanelStep{ID: e.Ord, Actor: e.Actor, Label: e.Label, At: e.At, Ops: len(e.Ops), Undone: undone, NodeIDs: ids}
		if undone {
			st.UndoneBy = e.By
		}
		return st
	}
	undo, redo := live.history.Entries(), live.history.RedoEntries()
	steps := make([]PanelStep, 0, len(undo)+len(redo))
	for _, e := range undo {
		steps = append(steps, step(e, false))
	}
	for _, e := range redo {
		steps = append(steps, step(e, true))
	}
	slices.SortFunc(steps, func(a, b PanelStep) int { return cmp.Compare(a.ID, b.ID) })
	if len(steps) > maxHistorySteps {
		steps = steps[len(steps)-maxHistorySteps:]
	}
	return HistoryPanelView{Version: live.version, Steps: steps, CanUndo: live.history.CanUndo(), CanRedo: live.history.CanRedo(), OpenBatch: openBatchOf(live.history)}, nil
}

func summaries(entries []core.HistoryEntry, limit int) []HistorySummary {
	if limit < len(entries) {
		entries = entries[len(entries)-limit:]
	}
	out := make([]HistorySummary, len(entries))
	for i, e := range entries {
		out[i] = HistorySummary{e.Actor, e.Label, e.At, len(e.Ops)}
	}
	return out
}

func (s *Store) HistoryViewIn(id string, limit int) (HistoryView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	live, aside, err := s.liveLocked(id)
	if err != nil {
		return HistoryView{}, err
	}
	target := s.docID
	if aside {
		target = id
	}
	rows, err := s.db.Query(`SELECT kind, actor, at, label FROM history_steps WHERE doc_id = ? ORDER BY seq DESC LIMIT ?`, target, limit)
	if err != nil {
		return HistoryView{}, err
	}
	defer rows.Close()
	steps := []HistoryStep{}
	for rows.Next() {
		var st HistoryStep
		if err := rows.Scan(&st.Kind, &st.Actor, &st.At, &st.Label); err != nil {
			return HistoryView{}, err
		}
		steps = append(steps, st)
	}
	if err := rows.Err(); err != nil {
		return HistoryView{}, err
	}
	for i, j := 0, len(steps)-1; i < j; i, j = i+1, j-1 {
		steps[i], steps[j] = steps[j], steps[i]
	}
	return HistoryView{
		Entries:   summaries(live.history.Entries(), limit),
		Redo:      summaries(live.history.RedoEntries(), limit),
		Steps:     steps,
		CanUndo:   live.history.CanUndo(),
		CanRedo:   live.history.CanRedo(),
		OpenBatch: openBatchOf(live.history),
	}, nil
}

func emitAside(ls []func(AsideEvent), e AsideEvent) {
	for _, fn := range ls {
		fn(e)
	}
}

func emit(ls []func(ChangeEvent), e ChangeEvent) {
	for _, fn := range ls {
		fn(e)
	}
}

func (s *Store) SetWriteGuard(g WriteGuard) {
	s.guardMu.Lock()
	s.guard = g
	s.guardMu.Unlock()
}

func (s *Store) checkWrite(docID, actor string, comment bool) error {
	if !comment {
		if err := checkLocal(s.db, docID); err != nil {
			return err
		}
	}
	s.guardMu.RLock()
	g := s.guard
	s.guardMu.RUnlock()
	if g == nil {
		return nil
	}
	return g(docID, actor, comment)
}

func (s *Store) Apply(ops []any, actor, label string) (*core.ApplyResult, error) {
	return s.ApplyBatch(ops, actor, label, "")
}

func (s *Store) ApplyBatch(ops []any, actor, label, batch string) (*core.ApplyResult, error) {
	s.mu.Lock()
	if err := s.checkWrite(s.docID, actor, false); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	prevDoc := s.history.Doc()
	prevUndo, prevRedo := s.history.Entries(), s.history.RedoEntries()
	r, err := s.history.ApplyBatch(ops, actor, label, batch)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if n, touched := linkedCopyTouchedBy(prevDoc, s.history.Doc(), s.history.LastJournal()); touched {
		s.history = core.Restore(prevDoc, prevUndo, prevRedo)
		s.mu.Unlock()
		return nil, s.linkedCopyError(prevDoc, n)
	}
	ls, ev, err := s.commitLocked(prevDoc, actor, label, "apply", nil)
	if err != nil {
		s.history = core.Restore(prevDoc, prevUndo, prevRedo)
		s.mu.Unlock()
		return nil, fmt.Errorf("falha ao gravar no banco: %w", err)
	}
	removedIDs(prevDoc, r)
	s.mu.Unlock()
	emit(ls, ev)
	return r, nil
}

type RemoteResult struct {
	Ops     int
	Failed  []string
	Created bool
}

func applyTolerant(doc *core.Document, ops []any, idx *core.ScopeIndex) (*core.Document, *core.Journal, *core.ScopeIndex, []string) {
	if r, err := core.ApplyOpsCOW(doc, ops, idx); err == nil {
		return r.Doc, r.Journal, r.Scope, nil
	}
	var failed []string
	cur := doc
	for _, op := range ops {
		r, err := core.ApplyOps(cur, []any{op})
		if err != nil {
			failed = append(failed, err.Error())
			continue
		}
		cur = r.Doc
	}
	return cur, nil, nil, failed
}

func (s *Store) ApplyRemote(docID, name, actor, label string, opsFor func(cur *core.Document) []any) (RemoteResult, error) {
	s.mu.Lock()
	if docID == s.docID {
		prev := s.history.Doc()
		ops := opsFor(prev)
		if len(ops) == 0 {
			s.mu.Unlock()
			return RemoteResult{}, nil
		}
		prevScope := s.history.ScopeIndex()
		next, journal, scope, failed := applyTolerant(prev, ops, prevScope)
		res := RemoteResult{Ops: len(ops), Failed: failed}
		if len(failed) == len(ops) {
			s.mu.Unlock()
			return res, nil
		}
		prevUndo, prevRedo := s.history.Entries(), s.history.RedoEntries()
		if journal != nil {
			s.history.ReplaceRemote(next, journal, scope)
		} else {
			s.history = core.Restore(next, prevUndo, prevRedo)
		}
		ls, ev, err := s.commitLocked(prev, actor, label, "remote", nil)
		if err != nil {
			s.history = core.Restore(prev, prevUndo, prevRedo)
			s.mu.Unlock()
			return res, fmt.Errorf("falha ao gravar no banco: %w", err)
		}
		s.mu.Unlock()
		emit(ls, ev)
		return res, nil
	}
	defer s.mu.Unlock()
	res := RemoteResult{}
	doc, version, err := s.loadDoc(docID)
	var prev *core.Document
	if err != nil {
		var exists int
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM documents WHERE id = ?`, docID).Scan(&exists)
		if exists > 0 {
			return res, err
		}
		if name == "" {
			name = "Untitled"
		}
		doc, version, res.Created = core.CreateDocument(name, docID), 0, true
	} else {
		prev = doc
	}
	ops := opsFor(doc)
	res.Ops = len(ops)
	next := doc
	if len(ops) > 0 {
		next, _, _, res.Failed = applyTolerant(doc, ops, nil)
	}
	if !res.Created && next == doc {
		return res, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return res, err
	}
	defer tx.Rollback()
	if err := writeDocument(tx, next, prev, version+1, time.Now().UnixMilli(), nil); err != nil {
		return res, err
	}
	if err := tx.Commit(); err != nil {
		return res, err
	}
	s.dataVersion = s.readDataVersion()
	if live, ok := s.aside[docID]; ok {
		if live.version == version {
			undo, redo := live.history.Entries(), live.history.RedoEntries()
			live.history = core.Restore(next, undo, redo)
			live.version = version + 1
		} else {
			delete(s.aside, docID)
		}
	}
	return res, nil
}

func (s *Store) step(actor string, redo bool) (bool, error) {
	s.mu.Lock()
	if err := s.checkWrite(s.docID, actor, false); err != nil {
		s.mu.Unlock()
		return false, err
	}
	prevDoc := s.history.Doc()
	prevUndo := append([]core.HistoryEntry(nil), s.history.Entries()...)
	prevRedo := append([]core.HistoryEntry(nil), s.history.RedoEntries()...)
	var e core.HistoryEntry
	var ok bool
	var err error
	kind, prefix := "undo", "desfazer"
	if redo {
		kind, prefix = "redo", "refazer"
		e, ok, err = s.history.Redo()
	} else {
		e, ok, err = s.history.Undo()
	}
	if err != nil || !ok {
		s.mu.Unlock()
		return false, err
	}
	what := e.Label
	if what == "" {
		what = e.Actor
	}
	ls, ev, err := s.commitLocked(prevDoc, actor, prefix+": "+what, kind, &HistoryStep{kind, actor, time.Now().UnixMilli(), e.Label})
	if err != nil {
		s.history = core.Restore(prevDoc, prevUndo, prevRedo)
		s.mu.Unlock()
		return false, fmt.Errorf("falha ao gravar no banco: %w", err)
	}
	s.mu.Unlock()
	emit(ls, ev)
	return true, nil
}

func (s *Store) Undo(actor string) (bool, error) { return s.step(actor, false) }

func (s *Store) Redo(actor string) (bool, error) { return s.step(actor, true) }

func (s *Store) ReloadIfChanged() (bool, error) {
	s.mu.Lock()
	dv := s.readDataVersion()
	if dv == s.dataVersion {
		s.mu.Unlock()
		return false, nil
	}
	s.dataVersion = dv
	var version int64
	if err := s.db.QueryRow(`SELECT version FROM documents WHERE id = ?`, s.docID).Scan(&version); err != nil || version == s.version {
		s.mu.Unlock()
		return false, nil //nolint:nilerr // missing/unchanged row means nothing to reload
	}
	if err := s.load(s.docID); err != nil {
		s.mu.Unlock()
		return false, fmt.Errorf("ignorando alteração externa inválida em %s: %w", s.path, err)
	}
	ls := make([]func(ChangeEvent), 0, len(s.listeners))
	for _, fn := range s.listeners {
		ls = append(ls, fn)
	}
	ev := ChangeEvent{s.history.Doc(), s.version, "db", "banco alterado por outro processo", "reload", s.docID, 0, nil}
	s.mu.Unlock()
	emit(ls, ev)
	return true, nil
}

func (s *Store) watch(every time.Duration) {
	defer close(s.watchDone)
	t := time.NewTicker(every)
	defer t.Stop()
	sweep := time.NewTicker(time.Minute)
	defer sweep.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-t.C:
			if _, err := s.ReloadIfChanged(); err != nil {
				s.mu.Lock()
				handler := s.errHandler
				s.mu.Unlock()
				if handler != nil {
					handler(err)
				}
			}
		case now := <-sweep.C:
			s.dropIdleAside(now)
		}
	}
}

func (s *Store) Close() error {
	s.stopOnce.Do(func() { close(s.stop) })
	if s.watchDone != nil {
		<-s.watchDone
	}
	s.stopLiveCovers()
	s.mu.Lock()
	defer s.mu.Unlock()
	clear(s.key)
	s.key = nil
	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	return s.db.Close()
}

type WorkspaceInfo struct {
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	Nodes        int            `json:"nodes"`
	UpdatedAt    int64          `json:"updatedAt"`
	LastOpenedAt int64          `json:"lastOpenedAt"`
	Active       bool           `json:"active"`
	Cover        any            `json:"cover"`
	Archived     bool           `json:"archived"`
	Favorited    bool           `json:"favorited"`
	FolderID     string         `json:"folderId"`
	Preview      []PreviewShape `json:"preview"`
	Error        string         `json:"error,omitempty"`
	Kind         string         `json:"kind,omitempty"`
}

func coverURL(id string, at int64) any {
	if at == 0 {
		return nil
	}
	return fmt.Sprintf("/api/workspaces/%s/cover?v=%d", url.PathEscape(id), at)
}

var ErrNoWorkspace = errors.New("workspace not found")

func (s *Store) ListWorkspaces() ([]WorkspaceInfo, error) {
	return s.listWorkspaces(false, false)
}

func (s *Store) ListWorkspacesFiltered(includeArchived, archivedOnly bool) ([]WorkspaceInfo, error) {
	return s.listWorkspaces(includeArchived, archivedOnly)
}

func (s *Store) listWorkspaces(includeArchived, archivedOnly bool) ([]WorkspaceInfo, error) {
	return s.listDocs(includeArchived, archivedOnly, KindWorkspace)
}

func (s *Store) listDocs(includeArchived, archivedOnly bool, kind string) ([]WorkspaceInfo, error) {
	docs, err := ListDocuments(s.db)
	if err != nil {
		return nil, err
	}
	active := s.DocID()
	out := make([]WorkspaceInfo, 0, len(docs))
	for _, d := range docs {
		if archivedOnly && !d.Archived {
			continue
		}
		if !includeArchived && !archivedOnly && d.Archived {
			continue
		}
		if kind != "" && d.Kind != kind {
			continue
		}
		preview, err := previewShapes(s.db, d.ID)
		if err != nil {
			return nil, err
		}
		out = append(out, WorkspaceInfo{
			ID: d.ID, Name: d.Name, Nodes: d.Nodes, UpdatedAt: d.UpdatedAt, LastOpenedAt: d.LastOpenedAt,
			Active: d.ID == active, Cover: coverURL(d.ID, d.CoverAt), Archived: d.Archived, Favorited: d.Favorited,
			FolderID: d.FolderID, Preview: preview, Error: s.invalidReason(d.ID),
			Kind: kindLabel(d.Kind),
		})
	}
	return out, nil
}

func (s *Store) workspaceInfo(id string) (WorkspaceInfo, error) {
	ws, err := s.listDocs(true, false, "")
	if err != nil {
		return WorkspaceInfo{}, err
	}
	for _, w := range ws {
		if w.ID == id {
			return w, nil
		}
	}
	return WorkspaceInfo{}, ErrNoWorkspace
}

type WorkspaceOp struct {
	At      int64  `json:"at"`
	Actor   string `json:"actor"`
	Op      string `json:"op"`
	DocID   string `json:"workspaceId"`
	DocName string `json:"workspaceName"`
	Detail  any    `json:"detail"`
}

const MaxWorkspaceOps = 200

func (s *Store) logWorkspaceOp(actor, op, id, name string, detail any) {
	if detail == nil {
		detail = map[string]any{}
	}
	encoded, err := json.Marshal(detail)
	if err != nil {
		return
	}
	_, _ = s.db.Exec(`INSERT INTO workspace_ops(at, actor, op, doc_id, doc_name, detail) VALUES(?,?,?,?,?,?)`,
		time.Now().UnixMilli(), actor, op, id, name, string(encoded))
}

func (s *Store) ListWorkspaceOps(limit int, workspaceID string) ([]WorkspaceOp, error) {
	if limit <= 0 || limit > MaxWorkspaceOps {
		limit = 50
	}
	query := `SELECT at, actor, op, doc_id, doc_name, detail FROM workspace_ops`
	args := []any{}
	if workspaceID != "" {
		query += ` WHERE doc_id = ?`
		args = append(args, workspaceID)
	}
	query += ` ORDER BY seq DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WorkspaceOp{}
	for rows.Next() {
		var op WorkspaceOp
		var detail string
		if err := rows.Scan(&op.At, &op.Actor, &op.Op, &op.DocID, &op.DocName, &detail); err != nil {
			return nil, err
		}
		var parsed any
		if err := json.Unmarshal([]byte(detail), &parsed); err != nil {
			parsed = detail
		}
		op.Detail = parsed
		out = append(out, op)
	}
	return out, rows.Err()
}

func (s *Store) TouchWorkspaceOpened(id string) int64 {
	now := time.Now().UnixMilli()
	_, _ = s.db.Exec(`UPDATE documents SET last_opened_at = ? WHERE id = ?`, now, id)
	return now
}

func (s *Store) OpenWorkspace(id, actor string) (WorkspaceInfo, error) {
	info, err := s.workspaceInfo(id)
	if err != nil {
		return info, err
	}
	if info.Archived {
		if err := s.writeArchived(id, false); err != nil {
			return WorkspaceInfo{}, err
		}
		s.logWorkspaceOp(actor, "unarchive", id, info.Name, map[string]any{"via": "open"})
		info.Archived = false
	}
	if info.Active {
		info.LastOpenedAt = s.TouchWorkspaceOpened(id)
		return info, nil
	}
	s.mu.Lock()
	if id == s.docID {
		s.mu.Unlock()
		info.Active = true
		return info, nil
	}
	if s.aside == nil {
		s.aside = map[string]*wsLive{}
	}
	oldID := s.docID
	s.aside[oldID] = &wsLive{history: s.history, version: s.version, used: time.Now()}
	switched := false
	if live, ok := s.aside[id]; ok {
		var dbVersion int64
		qerr := s.db.QueryRow(`SELECT version FROM documents WHERE id = ?`, id).Scan(&dbVersion)
		if qerr == nil && live.version == dbVersion {
			delete(s.aside, id)
			s.docID = id
			s.history = live.history
			s.version = live.version
			s.dataVersion = s.readDataVersion()
			switched = true
		} else {
			delete(s.aside, id)
		}
	}
	if !switched {
		if err := s.load(id); err != nil {
			parked := s.aside[oldID]
			delete(s.aside, oldID)
			s.docID = oldID
			s.history = parked.history
			s.version = parked.version
			s.mu.Unlock()
			return WorkspaceInfo{}, err
		}
	}
	delete(s.aside, s.docID)
	s.trimAsideLocked(oldID)
	ls := s.listenersLocked()
	doc := s.history.Doc()
	ev := ChangeEvent{doc, s.version, actor, "abrir workspace: " + doc.Str("name"), "open", s.docID, 0, nil}
	s.mu.Unlock()
	info.LastOpenedAt = s.TouchWorkspaceOpened(id)
	emit(ls, ev)
	s.logWorkspaceOp(actor, "open", id, info.Name, nil)
	info.Active = true
	return info, nil
}

func (s *Store) CreateWorkspace(name, actor string) (WorkspaceInfo, error) {
	return s.CreateWorkspaceWithPage(name, "", actor)
}

func (s *Store) CreateWorkspaceInFolder(name, folderID, actor string) (WorkspaceInfo, error) {
	folderID = strings.TrimSpace(folderID)
	if folderID != "" {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, folderID).Scan(&n); err != nil {
			return WorkspaceInfo{}, err
		}
		if n == 0 {
			return WorkspaceInfo{}, ErrNoFolder
		}
	}
	info, err := s.CreateWorkspaceWithPage(name, "", actor)
	if err != nil || folderID == "" {
		return info, err
	}
	if _, err := s.db.Exec(`UPDATE documents SET folder_id = ? WHERE id = ?`, folderID, info.ID); err != nil {
		return WorkspaceInfo{}, err
	}
	s.logWorkspaceOp(actor, "move", info.ID, info.Name, map[string]any{"folderId": folderID})
	return s.workspaceInfo(info.ID)
}

func (s *Store) CreateWorkspaceWithPage(name, page, actor string) (WorkspaceInfo, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Untitled"
	}
	doc := core.CreateDocument(name, "")
	if page != "" {
		ops, _ := core.AddPageOps(doc, "", page, "", "")
		res, err := core.ApplyOps(doc, ops)
		if err != nil {
			return WorkspaceInfo{}, err
		}
		doc = res.Doc
	}
	now := time.Now().UnixMilli()
	if err := writeDocumentTx(s.db, doc, 0, now); err != nil {
		return WorkspaceInfo{}, err
	}
	s.logWorkspaceOp(actor, "create", doc.Str("id"), name, nil)
	return s.workspaceInfo(doc.Str("id"))
}

type InvalidImportError struct {
	Err error
}

func (e *InvalidImportError) Error() string { return e.Err.Error() }
func (e *InvalidImportError) Unwrap() error { return e.Err }

func (s *Store) RawWorkspaceJSON(id string) (*jsonv.Object, string, error) {
	var name string
	err := s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, id).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNoWorkspace
	}
	if err != nil {
		return nil, "", err
	}
	raw, _, err := loadDocumentRaw(s.db, id, true)
	if err != nil {
		return nil, "", err
	}
	if cover, cerr := encodeCoverDataURL(s.db, id); cerr == nil && cover != "" {
		raw.Set("cover", cover)
	}
	return raw, name, nil
}

func (s *Store) ImportWorkspace(input any, name, actor string) (WorkspaceInfo, error) {
	return s.ImportWorkspaceInFolder(input, name, "", actor)
}

func (s *Store) ImportWorkspaceInFolder(input any, name, folderID, actor string) (WorkspaceInfo, error) {
	folderID = strings.TrimSpace(folderID)
	if folderID != "" {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, folderID).Scan(&n); err != nil {
			return WorkspaceInfo{}, err
		}
		if n == 0 {
			return WorkspaceInfo{}, ErrNoFolder
		}
	}
	var coverData []byte
	var coverMime string
	parseInput := input
	if obj, ok := input.(*jsonv.Object); ok && obj.Has("cover") {
		cloned := obj.Spread()
		var cerr error
		coverData, coverMime, cerr = extractCoverDataURL(cloned)
		if cerr != nil {
			return WorkspaceInfo{}, &InvalidImportError{Err: cerr}
		}
		parseInput = cloned
	}
	doc, err := core.ParseDocument(parseInput)
	if err != nil {
		return WorkspaceInfo{}, &InvalidImportError{Err: fmt.Errorf("document: %w", err)}
	}
	if n := strings.TrimSpace(name); n != "" {
		doc.Set("name", n)
	}
	id := doc.Str("id")
	var version int64
	err = s.db.QueryRow(`SELECT version FROM documents WHERE id = ?`, id).Scan(&version)
	switch {
	case err == nil:
		id = core.NewID()
		doc.Set("id", id)
	case !errors.Is(err, sql.ErrNoRows):
		return WorkspaceInfo{}, err
	}
	now := time.Now().UnixMilli()
	if err := writeDocumentInFolderTx(s.db, doc, folderID, 0, now); err != nil {
		return WorkspaceInfo{}, err
	}
	if len(coverData) > 0 {
		if _, err := s.db.Exec(`INSERT INTO covers(doc_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
			ON CONFLICT(doc_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`, id, coverMime, coverData, now); err != nil {
			return WorkspaceInfo{}, err
		}
	}
	info, err := s.workspaceInfo(id)
	if err == nil {
		meta := map[string]any{"source": "import"}
		if folderID != "" {
			meta["folderId"] = folderID
		}
		s.logWorkspaceOp(actor, "create", id, info.Name, meta)
	}
	return info, err
}

func (s *Store) ImportMarkupWorkspace(kind, content, name, folderID, actor string) (WorkspaceInfo, []string, error) {
	folderID = strings.TrimSpace(folderID)
	if folderID != "" {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, folderID).Scan(&n); err != nil {
			return WorkspaceInfo{}, nil, err
		}
		if n == 0 {
			return WorkspaceInfo{}, nil, ErrNoFolder
		}
	}
	wsName := strings.TrimSpace(name)
	if wsName == "" {
		wsName = "Untitled"
	}
	var res core.ImportResult
	var err error
	opts := core.ImportOptions{}
	if strings.TrimSpace(name) != "" {
		n := wsName
		opts.Name = &n
	}
	switch kind {
	case "svg":
		res, err = core.ImportSVG(content, opts)
	case "html":
		res, err = core.ImportHTML(content, opts)
	default:
		return WorkspaceInfo{}, nil, &InvalidImportError{Err: fmt.Errorf("unsupported import kind %q", kind)}
	}
	if err != nil {
		return WorkspaceInfo{}, nil, &InvalidImportError{Err: err}
	}
	if len(res.Nodes) == 0 {
		msg := strings.Join(res.Warnings, "; ")
		if msg == "" {
			msg = "nothing to import"
		}
		return WorkspaceInfo{}, nil, &InvalidImportError{Err: errors.New(msg)}
	}
	doc := core.CreateDocument(wsName, "")
	ops := make([]any, len(res.Nodes))
	for i, n := range res.Nodes {
		ops[i] = jsonv.NewObject("op", "create", "parentId", nil, "node", n)
	}
	applied, err := core.ApplyOps(doc, ops)
	if err != nil {
		return WorkspaceInfo{}, nil, &InvalidImportError{Err: err}
	}
	now := time.Now().UnixMilli()
	if err := writeDocumentInFolderTx(s.db, applied.Doc, folderID, 0, now); err != nil {
		return WorkspaceInfo{}, nil, err
	}
	id := applied.Doc.Str("id")
	info, err := s.workspaceInfo(id)
	if err == nil {
		meta := map[string]any{"source": "import-" + kind}
		if folderID != "" {
			meta["folderId"] = folderID
		}
		s.logWorkspaceOp(actor, "create", id, info.Name, meta)
	}
	return info, res.Warnings, err
}

var ErrLastWorkspace = errors.New("cannot delete the only workspace")

var ErrArchiveOnly = errors.New("cannot archive the only workspace")

func (s *Store) RenameWorkspace(id, name, actor string) (WorkspaceInfo, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return WorkspaceInfo{}, errors.New("name must not be blank")
	}
	info, err := s.workspaceInfo(id)
	if err != nil {
		return info, err
	}
	if info.Name == name {
		return info, nil
	}
	if err := s.checkWrite(id, actor, false); err != nil {
		return WorkspaceInfo{}, err
	}
	if info.Active {
		if _, err := s.Apply([]any{jsonv.NewObject("op", "rename_document", "name", name)}, actor, "renomear workspace"); err != nil {
			return WorkspaceInfo{}, err
		}
		s.logWorkspaceOp(actor, "rename", id, name, map[string]any{"from": info.Name})
		return s.workspaceInfo(id)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return WorkspaceInfo{}, err
	}
	defer tx.Rollback()
	doc, version, err := LoadDocument(tx, id)
	if err != nil {
		return WorkspaceInfo{}, ErrNoWorkspace
	}
	r, err := core.ApplyOps(doc, []any{jsonv.NewObject("op", "rename_document", "name", name)})
	if err != nil {
		return WorkspaceInfo{}, err
	}
	now := time.Now().UnixMilli()
	if err := writeDocument(tx, r.Doc, doc, version+1, now, nil); err != nil {
		return WorkspaceInfo{}, err
	}
	if err := tx.Commit(); err != nil {
		return WorkspaceInfo{}, err
	}
	s.mu.Lock()
	delete(s.aside, id)
	s.mu.Unlock()
	s.logWorkspaceOp(actor, "rename", id, name, map[string]any{"from": info.Name})
	info.Name, info.UpdatedAt = name, now
	return info, nil
}

type WorkspaceDeletion struct {
	ID             string `json:"workspaceId"`
	Name           string `json:"name"`
	Nodes          int    `json:"nodes"`
	Pages          int    `json:"pages"`
	Frames         int    `json:"frames"`
	Images         int    `json:"images"`
	Connectors     int    `json:"connectors"`
	HistoryEntries int    `json:"historyEntries"`
	HasCover       bool   `json:"hasCover"`
	Active         bool   `json:"active"`
	Successor      string `json:"successor,omitempty"`
	LastEditAt     int64  `json:"lastEditAt,omitempty"`
	LastEditBy     string `json:"lastEditBy,omitempty"`
	LastEditLabel  string `json:"lastEditLabel,omitempty"`
	Undoable       bool   `json:"undoable"`
}

func (s *Store) DescribeWorkspaceDeletion(id string) (WorkspaceDeletion, error) {
	info, err := s.workspaceInfo(id)
	if err != nil {
		return WorkspaceDeletion{}, err
	}
	d := WorkspaceDeletion{ID: id, Name: info.Name, Active: info.Active, Successor: info.ID, Undoable: false}
	d.Successor = ""
	rows, err := s.db.Query(`SELECT type, COUNT(*) FROM nodes WHERE doc_id = ? GROUP BY type`, id)
	if err != nil {
		return d, err
	}
	defer rows.Close()
	for rows.Next() {
		var typ string
		var count int
		if err := rows.Scan(&typ, &count); err != nil {
			return d, err
		}
		d.Nodes += count
		switch typ {
		case "page":
			d.Pages += count
		case "frame":
			d.Frames += count
		case "image":
			d.Images += count
		case "connector":
			d.Connectors += count
		}
	}
	if err := rows.Err(); err != nil {
		return d, err
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM history WHERE doc_id = ? AND stack = 'undo'`, id).Scan(&d.HistoryEntries); err != nil {
		return d, err
	}
	var at int64
	var actor, label string
	err = s.db.QueryRow(`SELECT at, actor, label FROM history WHERE doc_id = ? AND stack = 'undo' ORDER BY seq DESC LIMIT 1`, id).Scan(&at, &actor, &label)
	switch {
	case err == nil:
		d.LastEditAt, d.LastEditBy, d.LastEditLabel = at, actor, label
	case !errors.Is(err, sql.ErrNoRows):
		return d, err
	}
	var coverAt int64
	err = s.db.QueryRow(`SELECT updated_at FROM covers WHERE doc_id = ?`, id).Scan(&coverAt)
	switch {
	case err == nil:
		d.HasCover = true
	case !errors.Is(err, sql.ErrNoRows):
		return d, err
	}
	for _, w := range mustList(s) {
		if w.ID != id {
			d.Successor = w.ID
			break
		}
	}
	return d, nil
}

func mustList(s *Store) []WorkspaceInfo {
	ws, err := s.ListWorkspaces()
	if err != nil {
		return nil
	}
	return ws
}

const DeleteConfirmTTL = 2 * time.Minute

var (
	ErrBadConfirmToken     = errors.New("confirmToken is not valid")
	ErrExpiredConfirmToken = errors.New("confirmToken has expired")
)

type deleteGrant struct {
	docID     string
	expiresAt int64
}

func (s *Store) IssueDeleteConfirm(id string) (string, int64, error) {
	if _, err := s.workspaceInfo(id); err != nil {
		return "", 0, err
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", 0, err
	}
	token := hex.EncodeToString(buf)
	now := time.Now().UnixMilli()
	ttl := DeleteConfirmTTL.Milliseconds()
	s.mu.Lock()
	if s.deleteGrants == nil {
		s.deleteGrants = map[string]deleteGrant{}
	}
	for spent, grant := range s.deleteGrants {
		if grant.expiresAt < now {
			delete(s.deleteGrants, spent)
		}
	}
	s.deleteGrants[token] = deleteGrant{docID: id, expiresAt: now + ttl}
	s.mu.Unlock()
	return token, ttl, nil
}

func (s *Store) ConsumeDeleteConfirm(id, token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	grant, ok := s.deleteGrants[token]
	if !ok || grant.docID != id {
		return ErrBadConfirmToken
	}
	delete(s.deleteGrants, token)
	if time.Now().UnixMilli() > grant.expiresAt {
		return ErrExpiredConfirmToken
	}
	return nil
}

func (s *Store) DeleteWorkspace(id, actor string) (string, error) {
	s.deleteMu.Lock()
	defer s.deleteMu.Unlock()
	ws, err := s.listDocs(true, false, "")
	if err != nil {
		return "", err
	}
	var target *WorkspaceInfo
	next := ""
	for i := range ws {
		if ws[i].ID == id {
			target = &ws[i]
		} else if next == "" && !ws[i].Archived && ws[i].Kind == "" {
			next = ws[i].ID
		}
	}
	if target != nil && target.Kind == KindLibrary {
		if users, err := s.libraryUsers(id); err != nil {
			return "", err
		} else if len(users) > 0 {
			return "", &LibraryInUseError{Library: target.Name, Users: users}
		}
	}
	if target == nil {
		return "", ErrNoWorkspace
	}
	if next == "" && target.Kind != KindLibrary {
		return "", ErrLastWorkspace
	}
	summary, err := s.DescribeWorkspaceDeletion(id)
	if err != nil {
		return "", err
	}
	summary.Successor = next
	if target.Active && next == "" {
		return "", ErrLastWorkspace
	}
	if target.Active {
		if _, err := s.OpenWorkspace(next, actor); err != nil {
			return "", err
		}
	}
	res, err := s.db.Exec(`DELETE FROM documents WHERE id = ?`, id)
	if err != nil {
		return "", err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return "", ErrNoWorkspace
	}
	s.mu.Lock()
	delete(s.aside, id)
	s.mu.Unlock()
	s.logWorkspaceOp(actor, "delete", id, target.Name, summary)
	return s.DocID(), nil
}

func (s *Store) writeArchived(id string, archived bool) error {
	flag := 0
	if archived {
		flag = 1
	}
	res, err := s.db.Exec(`UPDATE documents SET archived = ?, updated_at = ? WHERE id = ?`, flag, time.Now().UnixMilli(), id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNoWorkspace
	}
	return nil
}

func (s *Store) ArchiveWorkspace(id, actor string) (WorkspaceInfo, error) {
	info, err := s.workspaceInfo(id)
	if err != nil {
		return info, err
	}
	if info.Archived {
		return info, nil
	}
	ws, err := s.listWorkspaces(true, false)
	if err != nil {
		return WorkspaceInfo{}, err
	}
	next := ""
	for _, w := range ws {
		if w.ID != id && !w.Archived {
			next = w.ID
			break
		}
	}
	if next == "" && (info.Kind != KindLibrary || info.Active) {
		return WorkspaceInfo{}, ErrArchiveOnly
	}
	if info.Active {
		if _, err := s.OpenWorkspace(next, actor); err != nil {
			return WorkspaceInfo{}, err
		}
	}
	if err := s.writeArchived(id, true); err != nil {
		return WorkspaceInfo{}, err
	}
	s.logWorkspaceOp(actor, "archive", id, info.Name, nil)
	return s.workspaceInfo(id)
}

func (s *Store) UnarchiveWorkspace(id, actor string) (WorkspaceInfo, error) {
	info, err := s.workspaceInfo(id)
	if err != nil {
		return info, err
	}
	if !info.Archived {
		return info, nil
	}
	if err := s.writeArchived(id, false); err != nil {
		return WorkspaceInfo{}, err
	}
	s.logWorkspaceOp(actor, "unarchive", id, info.Name, nil)
	return s.workspaceInfo(id)
}

func (s *Store) writeFavorited(id string, favorited bool) error {
	flag := 0
	if favorited {
		flag = 1
	}
	res, err := s.db.Exec(`UPDATE documents SET favorited = ? WHERE id = ?`, flag, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNoWorkspace
	}
	return nil
}

// SetWorkspaceFavorited toggles the local per-user favorite flag on a workspace or library.
func (s *Store) SetWorkspaceFavorited(id string, favorited bool, actor string) (WorkspaceInfo, error) {
	info, err := s.workspaceInfo(id)
	if err != nil {
		return info, err
	}
	if info.Favorited == favorited {
		return info, nil
	}
	if err := s.writeFavorited(id, favorited); err != nil {
		return WorkspaceInfo{}, err
	}
	op := "favorite"
	if !favorited {
		op = "unfavorite"
	}
	s.logWorkspaceOp(actor, op, id, info.Name, nil)
	return s.workspaceInfo(id)
}

func (s *Store) FavoriteWorkspace(id, actor string) (WorkspaceInfo, error) {
	return s.SetWorkspaceFavorited(id, true, actor)
}

func (s *Store) UnfavoriteWorkspace(id, actor string) (WorkspaceInfo, error) {
	return s.SetWorkspaceFavorited(id, false, actor)
}

const MaxCoverBytes = 2 * 1024 * 1024

var ErrBadCover = errors.New("cover must be a PNG, JPEG, WebP or GIF image of at most 2 MiB")

var coverTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/webp": true, "image/gif": true}

func (s *Store) SetCover(id string, data []byte) (WorkspaceInfo, error) {
	mime := http.DetectContentType(data)
	if len(data) == 0 || len(data) > MaxCoverBytes || !coverTypes[mime] {
		return WorkspaceInfo{}, ErrBadCover
	}
	if _, err := s.workspaceInfo(id); err != nil {
		return WorkspaceInfo{}, err
	}
	now := time.Now().UnixMilli()
	if _, err := s.db.Exec(`INSERT INTO covers(doc_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(doc_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`, id, mime, data, now); err != nil {
		return WorkspaceInfo{}, err
	}
	return s.workspaceInfo(id)
}

func (s *Store) ClearCover(id string) (WorkspaceInfo, error) {
	if _, err := s.workspaceInfo(id); err != nil {
		return WorkspaceInfo{}, err
	}
	if _, err := s.db.Exec(`DELETE FROM covers WHERE doc_id = ?`, id); err != nil {
		return WorkspaceInfo{}, err
	}
	_ = s.SetLiveCover(id, nil)
	return s.workspaceInfo(id)
}

func (s *Store) Cover(id string) ([]byte, string, error) {
	var data []byte
	var mime string
	err := s.db.QueryRow(`SELECT data, mime FROM covers WHERE doc_id = ?`, id).Scan(&data, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNoWorkspace
	}
	return data, mime, err
}

func (s *Store) WorkspaceDocument(id string) (*core.Document, error) {
	if id == s.DocID() {
		return s.Doc(), nil
	}
	if _, err := s.workspaceInfo(id); err != nil {
		return nil, err
	}
	doc, _, err := s.loadDoc(id)
	return doc, err
}
