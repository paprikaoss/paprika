package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	sqlQueryTimeout    = 2 * time.Second
	sqlQueryMaxLen     = 10000
	sqlQueryDefaultCap = 100
	sqlQueryMaxCap     = 500
)

type SQLQueryResult struct {
	Columns   []string `json:"columns"`
	Rows      [][]any  `json:"rows"`
	RowCount  int      `json:"rowCount"`
	Truncated bool     `json:"truncated"`
}

// RunDocumentSQL executes a read-only SQL query against an ephemeral in-memory
// SQLite database populated solely from doc (nodes, pages, tokens). It never
// touches the server's persistent database or other workspaces.
func RunDocumentSQL(ctx context.Context, doc *core.Document, query string, limit int) (SQLQueryResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return SQLQueryResult{}, errors.New("query must not be empty")
	}
	if len(q) > sqlQueryMaxLen {
		return SQLQueryResult{}, fmt.Errorf("query exceeds %d bytes", sqlQueryMaxLen)
	}
	if limit <= 0 {
		limit = sqlQueryDefaultCap
	}
	if limit > sqlQueryMaxCap {
		limit = sqlQueryMaxCap
	}

	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		return SQLQueryResult{}, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	if err := populateDocumentSQL(db, doc); err != nil {
		return SQLQueryResult{}, err
	}
	if _, err := db.Exec(`PRAGMA query_only = ON`); err != nil {
		return SQLQueryResult{}, err
	}

	qctx, cancel := context.WithTimeout(ctx, sqlQueryTimeout)
	defer cancel()

	rows, err := db.QueryContext(qctx, q)
	if err != nil {
		return SQLQueryResult{}, fmt.Errorf("sql_query: %w", err)
	}
	defer rows.Close()

	cols, err := rows.Columns()
	if err != nil {
		return SQLQueryResult{}, err
	}
	if cols == nil {
		cols = []string{}
	}

	out := make([][]any, 0, min(limit, 32))
	truncated := false
	raw := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range raw {
		ptrs[i] = &raw[i]
	}

	for rows.Next() {
		if len(out) >= limit {
			truncated = true
			break
		}
		if err := rows.Scan(ptrs...); err != nil {
			return SQLQueryResult{}, err
		}
		row := make([]any, len(cols))
		for i, v := range raw {
			row[i] = normalizeSQLValue(v)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return SQLQueryResult{}, fmt.Errorf("sql_query: %w", err)
	}
	return SQLQueryResult{
		Columns:   cols,
		Rows:      out,
		RowCount:  len(out),
		Truncated: truncated,
	}, nil
}

func normalizeSQLValue(v any) any {
	switch tv := v.(type) {
	case nil:
		return nil
	case []byte:
		return string(tv)
	case int64:
		return float64(tv)
	case float64, string, bool:
		return tv
	default:
		return fmt.Sprint(tv)
	}
}

func populateDocumentSQL(db *sql.DB, doc *core.Document) error {
	schema := `
		CREATE TABLE nodes (
			id TEXT PRIMARY KEY,
			type TEXT NOT NULL,
			name TEXT NOT NULL,
			parent_id TEXT,
			x REAL,
			y REAL,
			width TEXT,
			height TEXT,
			text TEXT,
			visible INTEGER NOT NULL,
			opacity REAL,
			fill TEXT,
			mode TEXT,
			component INTEGER NOT NULL,
			instance_of TEXT,
			source_id TEXT,
			children_count INTEGER NOT NULL,
			json TEXT NOT NULL
		);
		CREATE TABLE pages (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			mode TEXT,
			children_count INTEGER NOT NULL,
			ord INTEGER NOT NULL
		);
		CREATE TABLE tokens (
			name TEXT NOT NULL,
			mode TEXT NOT NULL,
			value TEXT NOT NULL,
			type TEXT,
			PRIMARY KEY (name, mode)
		);
		CREATE INDEX idx_nodes_type ON nodes(type);
		CREATE INDEX idx_nodes_parent ON nodes(parent_id);
		CREATE INDEX idx_nodes_name ON nodes(name);
	`
	if _, err := db.Exec(schema); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	nodeStmt, err := tx.Prepare(`INSERT INTO nodes (id, type, name, parent_id, x, y, width, height, text, visible, opacity, fill, mode, component, instance_of, source_id, children_count, json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer nodeStmt.Close()

	nodes := core.Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if n == nil {
			continue
		}
		var parentID any
		if p := n.Str("parentId"); p != "" {
			parentID = p
		}
		var xVal, yVal, opVal any
		if v, ok := n.Get("x"); ok {
			if f, isNum := v.(float64); isNum {
				xVal = f
			}
		}
		if v, ok := n.Get("y"); ok {
			if f, isNum := v.(float64); isNum {
				yVal = f
			}
		}
		if v, ok := n.Get("opacity"); ok {
			if f, isNum := v.(float64); isNum {
				opVal = f
			}
		}
		var wVal, hVal, textVal, fillVal, modeVal, instVal, srcVal any
		if v, ok := n.Get("width"); ok && v != nil {
			wVal = jsString(v)
		}
		if v, ok := n.Get("height"); ok && v != nil {
			hVal = jsString(v)
		}
		if t := n.Str("text"); t != "" {
			textVal = t
		}
		if f, ok := n.Get("fill"); ok && f != nil {
			if s, isStr := f.(string); isStr {
				fillVal = s
			} else {
				fillVal = jsonv.Stringify(f, "")
			}
		}
		if m := n.Str("mode"); m != "" {
			modeVal = m
		}
		if io := n.Str("instanceOf"); io != "" {
			instVal = io
		}
		if si := n.Str("sourceId"); si != "" {
			srcVal = si
		}
		visible := 1
		if v, ok := n.Get("visible"); ok && v == false {
			visible = 0
		}
		comp := 0
		if n.Bool("component") {
			comp = 1
		}
		childrenCount := len(n.Strings("children"))
		if _, err := nodeStmt.Exec(
			id, n.Str("type"), n.Str("name"), parentID,
			xVal, yVal, wVal, hVal, textVal, visible, opVal,
			fillVal, modeVal, comp, instVal, srcVal, childrenCount,
			jsonv.Stringify(n, ""),
		); err != nil {
			return err
		}
	}

	pageStmt, err := tx.Prepare(`INSERT INTO pages (id, name, mode, children_count, ord) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer pageStmt.Close()
	ord := 0
	for _, rid := range doc.Strings("rootIds") {
		n := core.GetNode(doc, rid)
		if n == nil || n.Str("type") != "page" {
			continue
		}
		var modeVal any
		if m := n.Str("mode"); m != "" {
			modeVal = m
		}
		if _, err := pageStmt.Exec(rid, n.Str("name"), modeVal, len(n.Strings("children")), ord); err != nil {
			return err
		}
		ord++
	}

	tokStmt, err := tx.Prepare(`INSERT INTO tokens (name, mode, value, type) VALUES (?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer tokStmt.Close()
	meta := doc.Obj("tokenMeta")
	tokenType := func(name string) any {
		if meta == nil {
			return nil
		}
		if m := meta.Obj(name); m != nil {
			if t := m.Str("type"); t != "" {
				return t
			}
		}
		return nil
	}
	if toks := doc.Obj("tokens"); toks != nil {
		for _, name := range toks.Keys() {
			v, _ := toks.Get(name)
			if _, err := tokStmt.Exec(name, "", jsString(v), tokenType(name)); err != nil {
				return err
			}
		}
	}
	if modes := doc.Obj("modes"); modes != nil {
		for _, mode := range modes.Keys() {
			m := modes.Obj(mode)
			if m == nil {
				continue
			}
			for _, name := range m.Keys() {
				v, _ := m.Get(name)
				if _, err := tokStmt.Exec(name, mode, jsString(v), tokenType(name)); err != nil {
					return err
				}
			}
		}
	}
	return tx.Commit()
}

// resolvedNodeInfo builds the `resolved` object attached by get_nodes when resolve: true.
func resolvedNodeInfo(doc *core.Document, n *core.Node) *jsonv.Object {
	mode := core.ModeOf(doc, n)
	res := jsonv.NewObject()
	if mode != "" {
		res.Set("mode", mode)
	}
	resolveAny := func(v any) any {
		if s, ok := v.(string); ok && strings.HasPrefix(s, "$") {
			return core.ResolveValue(doc, s, mode)
		}
		return v
	}
	resolvePaint := func(v any) any {
		if s, ok := v.(string); ok {
			return core.ResolveValue(doc, s, mode)
		}
		if obj, ok := v.(*jsonv.Object); ok {
			out := obj.Spread()
			if c, has := out.Get("color"); has {
				out.Set("color", resolveAny(c))
			}
			if stops := out.Arr("stops"); len(stops) > 0 {
				next := make([]any, len(stops))
				for i, st := range stops {
					if so, ok := st.(*jsonv.Object); ok {
						sc := so.Spread()
						if c, has := sc.Get("color"); has {
							sc.Set("color", resolveAny(c))
						}
						next[i] = sc
					} else {
						next[i] = st
					}
				}
				out.Set("stops", next)
			}
			return out
		}
		return v
	}

	if v, ok := n.Get("fill"); ok && v != nil {
		res.Set("fill", resolvePaint(v))
	}
	if v, ok := n.Get("color"); ok && v != nil {
		res.Set("color", resolveAny(v))
	}
	if fills := n.Arr("fills"); len(fills) > 0 {
		out := make([]any, len(fills))
		for i, f := range fills {
			out[i] = resolvePaint(f)
		}
		res.Set("fills", out)
	}
	if st := n.Obj("stroke"); st != nil {
		out := st.Spread()
		if c, ok := out.Get("color"); ok {
			out.Set("color", resolveAny(c))
		}
		if w, ok := out.Get("width"); ok {
			out.Set("width", resolveAny(w))
		}
		res.Set("stroke", out)
	}
	if ol := n.Obj("outline"); ol != nil {
		out := ol.Spread()
		for _, k := range []string{"color", "width", "offset"} {
			if v, ok := out.Get(k); ok {
				out.Set(k, resolveAny(v))
			}
		}
		res.Set("outline", out)
	}
	if sh, ok := n.Get("shadow"); ok && sh != nil {
		switch tv := sh.(type) {
		case string:
			res.Set("shadow", resolveAny(tv))
		case *jsonv.Object:
			out := tv.Spread()
			if c, has := out.Get("color"); has {
				out.Set("color", resolveAny(c))
			}
			res.Set("shadow", out)
		case []any:
			out := make([]any, len(tv))
			for i, item := range tv {
				if so, ok := item.(*jsonv.Object); ok {
					sc := so.Spread()
					if c, has := sc.Get("color"); has {
						sc.Set("color", resolveAny(c))
					}
					out[i] = sc
				} else {
					out[i] = item
				}
			}
			res.Set("shadow", out)
		}
	}
	for _, k := range []string{"width", "height", "fontSize", "fontFamily", "fontWeight", "lineHeight", "letterSpacing"} {
		if v, ok := n.Get(k); ok && v != nil {
			if s, isStr := v.(string); isStr && strings.HasPrefix(s, "$") {
				res.Set(k, core.ResolveValue(doc, s, mode))
			}
		}
	}
	if r, ok := n.Get("radius"); ok && r != nil {
		switch tv := r.(type) {
		case string:
			if strings.HasPrefix(tv, "$") {
				res.Set("radius", core.ResolveValue(doc, tv, mode))
			}
		case []any:
			hasTok := false
			out := make([]any, len(tv))
			for i, item := range tv {
				if s, isStr := item.(string); isStr && strings.HasPrefix(s, "$") {
					hasTok = true
					out[i] = core.ResolveValue(doc, s, mode)
				} else {
					out[i] = item
				}
			}
			if hasTok {
				res.Set("radius", out)
			}
		}
	}
	if lay := n.Obj("layout"); lay != nil {
		var resolvedLay *jsonv.Object
		if g, ok := lay.Get("gap"); ok {
			if s, isStr := g.(string); isStr && strings.HasPrefix(s, "$") {
				resolvedLay = jsonv.NewObject("gap", core.ResolveValue(doc, s, mode))
			}
		}
		if p, ok := lay.Get("padding"); ok {
			switch tv := p.(type) {
			case string:
				if strings.HasPrefix(tv, "$") {
					if resolvedLay == nil {
						resolvedLay = jsonv.NewObject()
					}
					resolvedLay.Set("padding", core.ResolveValue(doc, tv, mode))
				}
			case []any:
				hasTok := false
				out := make([]any, len(tv))
				for i, item := range tv {
					if s, isStr := item.(string); isStr && strings.HasPrefix(s, "$") {
						hasTok = true
						out[i] = core.ResolveValue(doc, s, mode)
					} else {
						out[i] = item
					}
				}
				if hasTok {
					if resolvedLay == nil {
						resolvedLay = jsonv.NewObject()
					}
					resolvedLay.Set("padding", out)
				}
			}
		}
		if resolvedLay != nil {
			res.Set("layout", resolvedLay)
		}
	}
	return res
}
