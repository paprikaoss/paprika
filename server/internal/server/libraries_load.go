package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	SystemLibrariesPage = "libraries"
	ConflictPrefix      = "prefix"
	ConflictKeepLocal   = "keep-local"
)

var (
	ErrNotLoaded       = errors.New("library not loaded")
	ErrNeverPublished  = errors.New("the library has no published version")
	ErrLoadItself      = errors.New("a library cannot load itself")
	ErrUnloadToken     = errors.New("confirmToken is not valid or has expired")
	ErrNoLibraryUpdate = errors.New("no newer version")
)

type TokenConflict struct {
	Token   string `json:"token"`
	Local   any    `json:"local"`
	Library any    `json:"library"`
}

type TokenConflictError struct {
	Library   string
	Conflicts []TokenConflict
}

func (e *TokenConflictError) Error() string {
	names := make([]string, 0, len(e.Conflicts))
	for _, c := range e.Conflicts {
		names = append(names, fmt.Sprintf("%s (here %s, library %s)", c.Token, jsonv.Stringify(c.Local, ""), jsonv.Stringify(c.Library, "")))
	}
	return fmt.Sprintf(`library "%s" uses tokens that this workspace already has with another value: %s; pass onConflict: "prefix" (the library's tokens come in as <library>.<name>) or "keep-local" (the copies use this workspace's values)`, e.Library, strings.Join(names, "; "))
}

type LinkedCopyError struct {
	NodeID      string
	NodeName    string
	LibraryID   string
	LibraryName string
	Version     int64
	Link        string
}

func (e *LinkedCopyError) Error() string {
	return fmt.Sprintf(`"%s" is a read-only copy of a component from library "%s" v%d: edit it in the library (%s), publish a version and update this workspace (update_library); instances keep their own props, overrides and slots`, e.NodeName, e.LibraryName, e.Version, e.Link)
}

func libCopyID(libID, srcID string) string { return core.CopyID("lib-"+libID, srcID) }

func systemPage(doc *core.Document) *core.Node {
	for _, id := range doc.Strings("rootIds") {
		if n := core.GetNode(doc, id); n != nil && n.Str("type") == "page" && n.Str("system") == SystemLibrariesPage {
			return n
		}
	}
	return nil
}

func linkedRoots(doc *core.Document, libID string) []*core.Node {
	page := systemPage(doc)
	if page == nil {
		return nil
	}
	var out []*core.Node
	for _, id := range page.Strings("children") {
		n := core.GetNode(doc, id)
		if n == nil {
			continue
		}
		ref := n.Obj("libraryRef")
		if ref != nil && (libID == "" || ref.Str("libraryId") == libID) {
			out = append(out, n)
		}
	}
	return out
}

func libraryTokenMeta(doc *core.Document, name string) *jsonv.Object {
	if meta := core.TokenMeta(doc); meta != nil {
		if m := meta.Obj(name); m != nil {
			return m.Obj("library")
		}
	}
	return nil
}

func linkedCopyTouchedBy(prev, next *core.Document, j *core.Journal) (*core.Node, bool) {
	if j == nil {
		return linkedCopyTouched(prev, next)
	}
	if page := systemPage(prev); page != nil {
		pageID := page.Str("id")
		hit := false
		for _, e := range j.Nodes {
			if e.Key == pageID {
				hit = true
				continue
			}
			if r := rootUnder(prev, e.Key, pageID); r != nil {
				return r, true
			}
			if underNode(next, e.Key, pageID) {
				hit = true
			}
		}
		if hit {
			return page, true
		}
	}
	if len(j.Doc) == 0 {
		return nil, false
	}
	return libraryTokensTouched(prev, next)
}

func rootUnder(doc *core.Document, id, pageID string) *core.Node {
	n := core.GetNode(doc, id)
	for n != nil {
		p, _ := n.Get("parentId")
		ps, _ := p.(string)
		if ps == "" {
			return nil
		}
		if ps == pageID {
			return n
		}
		n = core.GetNode(doc, ps)
	}
	return nil
}

func linkedCopyTouched(prev, next *core.Document) (*core.Node, bool) {
	page := systemPage(prev)
	if page != nil {
		after := core.GetNode(next, page.Str("id"))
		if after != page {
			for _, c := range page.Strings("children") {
				if core.GetNode(next, c) != core.GetNode(prev, c) {
					return core.GetNode(prev, c), true
				}
			}
			if after == nil || after.Str("system") != SystemLibrariesPage || !slices.Equal(after.Strings("children"), page.Strings("children")) || after.Str("name") != page.Str("name") {
				return page, true
			}
		}
		pn, nn := core.Nodes(prev), core.Nodes(next)
		for _, root := range page.Arr("children") {
			if id, ok := root.(string); ok && touchedUnder(pn, nn, id) {
				return pn.Obj(id), true
			}
		}
	}
	return libraryTokensTouched(prev, next)
}

func libraryTokensTouched(prev, next *core.Document) (*core.Node, bool) {
	if meta := core.TokenMeta(prev); meta != nil {
		for _, name := range meta.Keys() {
			if meta.Obj(name).Obj("library") == nil {
				continue
			}
			if tokenState(prev, name) != tokenState(next, name) {
				return nil, true
			}
		}
	}
	return nil, false
}

func touchedUnder(prev, next *jsonv.Object, id string) bool {
	a := prev.Obj(id)
	if a == nil || next.Obj(id) != a {
		return true
	}
	for _, c := range a.Arr("children") {
		if cid, ok := c.(string); ok && touchedUnder(prev, next, cid) {
			return true
		}
	}
	return false
}

func tokenState(doc *core.Document, name string) string {
	v, _ := core.Tokens(doc).Get(name)
	var m any
	if meta := core.TokenMeta(doc); meta != nil {
		if o := meta.Obj(name); o != nil {
			m = o
		}
	}
	return jsonv.Stringify(v, "") + "|" + modeValues(doc, name) + "|" + jsonv.Stringify(m, "")
}

func (s *Store) linkedCopyError(doc *core.Document, n *core.Node) error {
	if n == nil {
		return errors.New("tokens that came from a library are read-only here: change them in the library, publish a version and update this workspace (update_library)")
	}
	ref := n.Obj("libraryRef")
	if ref == nil {
		return fmt.Errorf(`"%s" is the system page that holds library components; it is read-only`, n.Str("name"))
	}
	libID := ref.Str("libraryId")
	name := libID
	_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name)
	page := ""
	if head, err := s.ReadWorkspace(libID); err == nil {
		page = pageOf(head.Doc, ref.Str("key"))
	}
	return &LinkedCopyError{
		NodeID: n.Str("id"), NodeName: n.Str("name"), LibraryID: libID, LibraryName: name,
		Version: int64(ref.Num("version")), Link: componentLink(libID, page, ref.Str("key")),
	}
}

func (s *Store) loadRow(wsID, libID string) (version, skipped int64, err error) {
	err = s.db.QueryRow(`SELECT version, skipped_version FROM library_loads WHERE doc_id = ? AND library_id = ?`, wsID, libID).Scan(&version, &skipped)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, ErrNotLoaded
	}
	return version, skipped, err
}

func (s *Store) loadConflictPolicy(wsID, libID string) string {
	var policy string
	_ = s.db.QueryRow(`SELECT on_conflict FROM library_loads WHERE doc_id = ? AND library_id = ?`, wsID, libID).Scan(&policy)
	return policy
}

func (s *Store) LoadedLibraries(docID string) ([]LoadedLibrary, error) {
	type row struct {
		id, name string
		version  int64
	}
	var list []row
	if err := func() error {
		rows, err := s.db.Query(`SELECT l.library_id, d.name, l.version FROM library_loads l JOIN documents d ON d.id = l.library_id WHERE l.doc_id = ? ORDER BY d.name, l.library_id`, docID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.id, &r.name, &r.version); err != nil {
				return err
			}
			list = append(list, r)
		}
		return rows.Err()
	}(); err != nil {
		return nil, err
	}
	out := make([]LoadedLibrary, 0, len(list))
	for _, r := range list {
		snap, _, err := s.versionSnapshot(r.id, r.version)
		if err != nil {
			return nil, err
		}
		l := LoadedLibrary{ID: r.id, Name: r.name, Version: int(r.version)}
		if snap != nil {
			l.DesignSystem = snap.Obj("designSystem")
		}
		out = append(out, l)
	}
	return out, nil
}

type LibraryLoad struct {
	Library    LibraryInfo     `json:"library"`
	Version    int64           `json:"version"`
	Already    bool            `json:"alreadyLoaded"`
	DryRun     bool            `json:"dryRun,omitempty"`
	OnConflict string          `json:"onConflict,omitempty"`
	Conflicts  []TokenConflict `json:"conflicts"`
}

func (s *Store) checkLoadTarget(wsID, libID string) (string, error) {
	if err := s.requireLibrary(libID); err != nil {
		return "", err
	}
	if wsID == "" {
		wsID = s.DocID()
	}
	if wsID == libID {
		return "", ErrLoadItself
	}
	if _, err := s.docKind(wsID); err != nil {
		return "", err
	}
	return wsID, nil
}

func (s *Store) LoadLibrary(wsID, libID string, version int64, onConflict string, dryRun bool) (LibraryLoad, error) {
	wsID, err := s.checkLoadTarget(wsID, libID)
	if err != nil {
		return LibraryLoad{}, err
	}
	snap, v, err := s.versionSnapshot(libID, version)
	if err != nil {
		return LibraryLoad{}, err
	}
	if snap == nil {
		if version > 0 {
			return LibraryLoad{}, fmt.Errorf("library has no version %d", version)
		}
		return LibraryLoad{}, ErrNeverPublished
	}
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return LibraryLoad{}, err
	}
	out := LibraryLoad{Version: v, DryRun: dryRun, Conflicts: tokenConflicts(head.Doc, snap, libID, allTokenNames(snap))}
	cur, _, err := s.loadRow(wsID, libID)
	switch {
	case err == nil:
		out.Already = true
		if version == 0 {
			out.Version = cur
		} else if cur != v && !dryRun {
			if _, err := s.db.Exec(`UPDATE library_loads SET version = ?, skipped_version = 0 WHERE doc_id = ? AND library_id = ?`, v, wsID, libID); err != nil {
				return out, err
			}
		}
		if onConflict != "" && !dryRun {
			if _, err := s.db.Exec(`UPDATE library_loads SET on_conflict = ? WHERE doc_id = ? AND library_id = ?`, onConflict, wsID, libID); err != nil {
				return out, err
			}
		}
	case errors.Is(err, ErrNotLoaded):
		if serr := s.checkLibraryScope(wsID, libID); serr != nil {
			return LibraryLoad{}, serr
		}
		if !dryRun {
			if _, err := s.db.Exec(`INSERT INTO library_loads(doc_id, library_id, version, loaded_at, on_conflict) VALUES(?,?,?,?,?)`, wsID, libID, v, time.Now().UnixMilli(), onConflict); err != nil {
				return out, err
			}
		}
	default:
		return out, err
	}
	if !dryRun {
		if fontOps := mergeLibraryFontsOps(head.Doc, snap, false); len(fontOps) > 0 {
			if _, _, err := s.applyIn(wsID, fontOps, "user", "load library fonts", "", true); err != nil {
				return out, err
			}
		}
	}
	out.OnConflict = s.loadConflictPolicy(wsID, libID)
	out.Library, err = s.LibraryInfo(libID, wsID)
	return out, err
}

func mergeLibraryFontsOps(ws, snap *core.Document, overwrite bool) []any {
	sf := core.Fonts(snap)
	if sf == nil || sf.Len() == 0 {
		return nil
	}
	wf := core.Fonts(ws)
	add := jsonv.NewObject()
	for _, k := range sf.Keys() {
		v, ok := sf.Get(k)
		if !ok {
			continue
		}
		if wf != nil && wf.Has(k) {
			if !overwrite {
				continue
			}
			cur, _ := wf.Get(k)
			if jsonv.Stringify(cur, "") == jsonv.Stringify(v, "") {
				continue
			}
		}
		add.Set(k, jsonv.Clone(v))
	}
	if add.Len() == 0 {
		return nil
	}
	return []any{jsonv.NewObject("op", "set_fonts", "fonts", add)}
}

func allTokenNames(doc *core.Document) []string {
	return core.Tokens(doc).Keys()
}

func tokenConflicts(ws, snap *core.Document, libID string, names []string) []TokenConflict {
	out := []TokenConflict{}
	for _, name := range names {
		lv, ok := core.Tokens(snap).Get(name)
		if !ok {
			continue
		}
		local, has := core.Tokens(ws).Get(name)
		if !has {
			continue
		}
		if ref := libraryTokenMeta(ws, name); ref != nil && ref.Str("libraryId") == libID {
			continue
		}
		if jsonv.Stringify(local, "") == jsonv.Stringify(lv, "") && modeValues(ws, name) == modeValues(snap, name) {
			continue
		}
		out = append(out, TokenConflict{Token: name, Local: local, Library: lv})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Token < out[j].Token })
	return out
}

var slugCleaner = regexp.MustCompile(`[^a-z0-9]+`)

func librarySlug(name string) string {
	s := strings.Trim(slugCleaner.ReplaceAllString(searchText(name), "-"), "-")
	if s == "" {
		s = "library"
	}
	if len(s) > 30 {
		s = s[:30]
	}
	return s
}

type copyPlan struct {
	ops     []any
	copies  []string
	tokens  []string
	renamed map[string]string
}

func copyOrder(snap *core.Document, keys []string) []string {
	seen := map[string]bool{}
	var order []string
	var visit func(id string)
	visit = func(id string) {
		if seen[id] || core.GetNode(snap, id) == nil {
			return
		}
		seen[id] = true
		for _, dep := range usedComponents(snap, id) {
			visit(dep)
		}
		order = append(order, id)
	}
	for _, k := range keys {
		visit(k)
	}
	inSet := map[string]bool{}
	for _, id := range order {
		inSet[id] = true
	}
	var out []string
	for _, id := range order {
		nested := false
		for other := range inSet {
			if other != id && underNode(snap, id, other) {
				nested = true
				break
			}
		}
		if !nested {
			out = append(out, id)
		}
	}
	return out
}

func underNode(doc *core.Document, id, ancestor string) bool {
	n := core.GetNode(doc, id)
	for n != nil {
		p, _ := n.Get("parentId")
		ps, _ := p.(string)
		if ps == "" {
			return false
		}
		if ps == ancestor {
			return true
		}
		n = core.GetNode(doc, ps)
	}
	return false
}

var copySkip = map[string]bool{"id": true, "parentId": true, "children": true, "sourceId": true, "libraryRef": true}

func remapRefs(v any, rename map[string]string) any {
	if len(rename) == 0 {
		return v
	}
	switch t := v.(type) {
	case string:
		return tokenRef.ReplaceAllStringFunc(t, func(m string) string {
			if to, ok := rename[m[1:]]; ok {
				return "$" + to
			}
			return m
		})
	case *jsonv.Object:
		out := jsonv.NewObject()
		for _, k := range t.Keys() {
			x, _ := t.Get(k)
			out.Set(k, remapRefs(x, rename))
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = remapRefs(x, rename)
		}
		return out
	}
	return v
}

func buildCopy(snap *core.Document, libID string, src *core.Node, rename map[string]string) *jsonv.Object {
	return buildTree(snap, src, func(id string) string { return libCopyID(libID, id) }, rename)
}

// buildTree is the nested `create` node for src's subtree with every id passed through cid (and the references to them:
// instanceOf, override paths, slots, connector ends), token references renamed; an instance's own copies are left out.
func buildTree(snap *core.Document, src *core.Node, cid func(string) string, rename map[string]string) *jsonv.Object {
	out := jsonv.NewObject("type", src.Str("type"), "id", cid(src.Str("id")))
	instance := src.Str("instanceOf") != ""
	for _, k := range src.Keys() {
		if copySkip[k] || derivedKey(src.Str("type"), k) {
			continue
		}
		v, _ := src.Get(k)
		switch k {
		case "instanceOf":
			v = cid(src.Str("instanceOf"))
		case "overrides":
			if o, ok := v.(*jsonv.Object); ok {
				next := jsonv.NewObject()
				for _, path := range o.Keys() {
					parts := strings.Split(path, "/")
					for i, p := range parts {
						parts[i] = cid(p)
					}
					pv, _ := o.Get(path)
					next.Set(strings.Join(parts, "/"), jsonv.Clone(pv))
				}
				v = next
			}
		case "slots":
			if o, ok := v.(*jsonv.Object); ok {
				next := jsonv.NewObject()
				for _, slot := range o.Keys() {
					ids := []any{}
					for _, id := range o.Strings(slot) {
						ids = append(ids, cid(id))
					}
					next.Set(slot, ids)
				}
				v = next
			}
		case "from", "to":
			if o, ok := v.(*jsonv.Object); ok && o.Str("nodeId") != "" {
				c := jsonv.Clone(o).(*jsonv.Object)
				c.Set("nodeId", cid(o.Str("nodeId")))
				v = c
			}
		default:
			v = jsonv.Clone(v)
		}
		out.Set(k, remapRefs(v, rename))
	}
	if !instance {
		kids := []any{}
		for _, c := range core.TreeChildren(src) {
			if ch := core.GetNode(snap, c); ch != nil {
				kids = append(kids, buildTree(snap, ch, cid, rename))
			}
		}
		if len(kids) > 0 {
			out.Set("children", kids)
		}
	} else {
		var kids []any
		for _, c := range core.TreeChildren(src) {
			ch := core.GetNode(snap, c)
			if ch != nil && !ch.Has("sourceId") {
				kids = append(kids, buildTree(snap, ch, cid, rename))
			}
		}
		if len(kids) > 0 {
			out.Set("children", kids)
		}
	}
	return out
}

func planCopies(ws, snap *core.Document, libID, libName string, version int64, keys []string, force bool, onConflict string, scratchPage string) (*copyPlan, error) {
	plan := &copyPlan{renamed: map[string]string{}}
	order := copyOrder(snap, keys)
	var todo []string
	for _, id := range order {
		if force || core.GetNode(ws, libCopyID(libID, id)) == nil {
			todo = append(todo, id)
		}
	}
	var pieces []string
	for _, piece := range slotContent(snap, order) {
		if force || core.GetNode(ws, libCopyID(libID, piece)) == nil {
			pieces = append(pieces, piece)
		}
	}
	names := tokenClosure(snap, append(append([]string{}, todo...), pieces...))
	conflicts := tokenConflicts(ws, snap, libID, names)
	keep := map[string]bool{}
	if len(conflicts) > 0 {
		switch onConflict {
		case ConflictPrefix:
			prefix := librarySlug(libName)
			for _, name := range names {
				plan.renamed[name] = prefix + "." + name
			}
		case ConflictKeepLocal:
			for _, c := range conflicts {
				keep[c.Token] = true
			}
		default:
			return nil, &TokenConflictError{Library: libName, Conflicts: conflicts}
		}
	}
	source := jsonv.NewObject("libraryId", libID, "version", float64(version))
	for _, name := range names {
		if keep[name] {
			continue
		}
		target := name
		if to, ok := plan.renamed[name]; ok {
			target = to
		}
		v, _ := core.Tokens(snap).Get(name)
		op := jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(target, remapRefs(v, plan.renamed)), "library", jsonv.Clone(source))
		if meta := core.TokenMeta(snap); meta != nil && meta.Obj(name) != nil {
			m := meta.Obj(name)
			if t, ok := m.Get("type"); ok {
				op.Set("type", t)
			}
			if c, ok := m.Get("collection"); ok {
				op.Set("collection", c)
			}
		}
		plan.ops = append(plan.ops, op)
		plan.tokens = append(plan.tokens, target)
		if modes := core.Modes(snap); modes != nil {
			for _, m := range modes.Keys() {
				if mv, ok := modes.Obj(m).Get(name); ok {
					plan.ops = append(plan.ops, jsonv.NewObject("op", "set_tokens", "mode", m, "tokens", jsonv.NewObject(target, remapRefs(mv, plan.renamed))))
				}
			}
		}
	}
	isComponent := map[string]bool{}
	for _, id := range todo {
		isComponent[id] = true
	}
	items := append(append([]string{}, todo...), pieces...)
	for _, id := range items {
		target := libCopyID(libID, id)
		if core.GetNode(ws, target) != nil {
			plan.ops = append(plan.ops, jsonv.NewObject("op", "delete", "id", target))
		}
	}
	for _, id := range orderCopies(snap, items) {
		src := core.GetNode(snap, id)
		node := buildCopy(snap, libID, src, plan.renamed)
		if isComponent[id] {
			node.Set("libraryRef", jsonv.NewObject("libraryId", libID, "key", id, "version", float64(version)))
			plan.copies = append(plan.copies, node.Str("id"))
		}
		plan.ops = append(plan.ops, jsonv.NewObject("op", "create", "parentId", scratchPage, "node", node))
	}
	return plan, nil
}

// tokenClosure is the tokens the subtrees of roots use, with the tokens those tokens reference (in any mode), sorted.
func tokenClosure(doc *core.Document, roots []string) []string {
	refs := map[string]bool{}
	for _, id := range roots {
		for _, nid := range subtree(doc, id) {
			scanTokenRefs(core.GetNode(doc, nid), refs)
		}
	}
	for {
		added := false
		for name := range refs {
			if v, ok := core.Tokens(doc).Get(name); ok {
				before := len(refs)
				scanTokenRefs(v, refs)
				if modes := core.Modes(doc); modes != nil {
					for _, m := range modes.Keys() {
						if mv, ok := modes.Obj(m).Get(name); ok {
							scanTokenRefs(mv, refs)
						}
					}
				}
				if len(refs) > before {
					added = true
				}
			}
		}
		if !added {
			break
		}
	}
	names := []string{}
	for name := range refs {
		if core.Tokens(doc).Has(name) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names
}

func systemPageOps(doc *core.Document) ([]any, string, *core.Document, error) {
	if p := systemPage(doc); p != nil {
		return nil, p.Str("id"), doc, nil
	}
	var ops []any
	cur := doc
	if core.FirstPage(cur) == nil && len(cur.Strings("rootIds")) == 0 {
		first, _ := core.AddPageOps(cur, "", core.DefaultPageName(1, "en"), "", "")
		r, err := core.ApplyOps(cur, first)
		if err != nil {
			return nil, "", nil, err
		}
		ops = append(ops, first...)
		cur = r.Doc
	}
	more, id := core.AddPageOps(cur, "", "Libraries", "", "")
	more = append(more, jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("system", SystemLibrariesPage)))
	r, err := core.ApplyOps(cur, more)
	if err != nil {
		return nil, "", nil, err
	}
	return append(ops, more...), id, r.Doc, nil
}

type BringResult struct {
	Ops     []any
	Doc     *core.Document
	Copies  []string
	Tokens  []string
	Renamed map[string]string
	Version int64
	Loaded  bool
}

func (s *Store) bringComponents(wsID, libID string, keys []string, onConflict string) (BringResult, error) {
	wsID, err := s.checkLoadTarget(wsID, libID)
	if err != nil {
		return BringResult{}, err
	}
	res := BringResult{}
	if onConflict == "" {
		onConflict = s.loadConflictPolicy(wsID, libID)
	}
	version, _, err := s.loadRow(wsID, libID)
	if errors.Is(err, ErrNotLoaded) {
		if serr := s.checkLibraryScope(wsID, libID); serr != nil {
			return BringResult{}, serr
		}
		version, err = 0, nil
		res.Loaded = true
	}
	if err != nil {
		return res, err
	}
	snap, v, err := s.versionSnapshot(libID, version)
	if err != nil {
		return res, err
	}
	if snap == nil {
		return res, ErrNeverPublished
	}
	res.Version = v
	for _, k := range keys {
		if n := core.GetNode(snap, k); n == nil || !n.Bool("component") {
			return res, fmt.Errorf(`%w: "%s" in v%d`, ErrNoComponent, k, v)
		}
	}
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return res, err
	}
	var name string
	if err := s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name); err != nil {
		return res, err
	}
	pageOps, pageID, doc, err := systemPageOps(head.Doc)
	if err != nil {
		return res, err
	}
	plan, err := planCopies(doc, snap, libID, name, v, keys, false, onConflict, pageID)
	if err != nil {
		return res, err
	}
	res.Ops = append(pageOps, plan.ops...)
	if len(plan.ops) == 0 {
		res.Ops = nil
	}
	if len(res.Ops) > 0 {
		r, err := core.ApplyOps(head.Doc, res.Ops)
		if err != nil {
			return res, fmt.Errorf("copying from library %s v%d: %w", name, v, err)
		}
		res.Doc = r.Doc
	} else {
		res.Doc = head.Doc
	}
	res.Copies, res.Tokens, res.Renamed = plan.copies, plan.tokens, plan.renamed
	return res, nil
}

func (s *Store) markLoaded(wsID, libID string, version int64) error {
	_, err := s.db.Exec(`INSERT INTO library_loads(doc_id, library_id, version, loaded_at) VALUES(?,?,?,?)
		ON CONFLICT(doc_id, library_id) DO NOTHING`, wsID, libID, version, time.Now().UnixMilli())
	return err
}

type LibraryUpdate struct {
	LibraryID   string            `json:"libraryId"`
	LibraryName string            `json:"libraryName"`
	Current     int64             `json:"current"`
	Latest      int64             `json:"latest"`
	Skipped     int64             `json:"skipped"`
	Available   bool              `json:"available"`
	Notes       []VersionNote     `json:"notes"`
	Summary     LibrarySummary    `json:"summary"`
	Affected    []AffectedCopy    `json:"affected"`
	Instances   int               `json:"instances"`
	Removed     []ComponentChange `json:"removedHere"`
}

type VersionNote struct {
	Version int64  `json:"version"`
	Notes   string `json:"notes"`
}

type AffectedCopy struct {
	Key       string `json:"key"`
	Name      string `json:"name"`
	Instances int    `json:"instances"`
}

func instancesOf(doc *core.Document, ids map[string]bool) map[string]int {
	out := map[string]int{}
	nodes := core.Nodes(doc)
	page := systemPage(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		src := n.Str("instanceOf")
		if src == "" || !ids[src] {
			continue
		}
		if page != nil && underNode(doc, id, page.Str("id")) {
			continue
		}
		out[src]++
	}
	return out
}

func mergeSummaries(vs []LibraryVersion) LibrarySummary {
	sum := LibrarySummary{Added: []ComponentChange{}, Changed: []ComponentChange{}, Removed: []ComponentChange{}, TokensChanged: []string{}}
	state := map[string]string{}
	names := map[string]string{}
	var order []string
	note := func(c ComponentChange, kind string) {
		if _, ok := state[c.Key]; !ok {
			order = append(order, c.Key)
		}
		prev := state[c.Key]
		switch {
		case prev == "added" && kind == "removed":
			delete(state, c.Key)
			return
		case prev == "added":
			kind = "added"
		case prev == "removed" && kind == "added":
			kind = "changed"
		}
		state[c.Key] = kind
		names[c.Key] = c.Name
	}
	tokens := map[string]bool{}
	for _, v := range slices.Backward(vs) {
		for _, c := range v.Summary.Added {
			note(c, "added")
		}
		for _, c := range v.Summary.Changed {
			note(c, "changed")
		}
		for _, c := range v.Summary.Removed {
			note(c, "removed")
		}
		for _, t := range v.Summary.TokensChanged {
			tokens[t] = true
		}
		sum.RulesChanged = sum.RulesChanged || v.Summary.RulesChanged
	}
	for _, k := range order {
		c := ComponentChange{k, names[k]}
		switch state[k] {
		case "added":
			sum.Added = append(sum.Added, c)
		case "changed":
			sum.Changed = append(sum.Changed, c)
		case "removed":
			sum.Removed = append(sum.Removed, c)
		}
	}
	for t := range tokens {
		sum.TokensChanged = append(sum.TokensChanged, t)
	}
	sort.Strings(sum.TokensChanged)
	return sum
}

func (s *Store) LibraryUpdates(wsID string) ([]LibraryUpdate, error) {
	if wsID == "" {
		wsID = s.DocID()
	}
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return nil, err
	}
	libs, err := s.LoadedLibraries(head.ID)
	if err != nil {
		return nil, err
	}
	out := []LibraryUpdate{}
	for _, l := range libs {
		_, skipped, err := s.loadRow(head.ID, l.ID)
		if err != nil {
			return nil, err
		}
		u := LibraryUpdate{LibraryID: l.ID, LibraryName: l.Name, Current: int64(l.Version), Skipped: skipped, Notes: []VersionNote{}, Affected: []AffectedCopy{}, Removed: []ComponentChange{}}
		all, err := s.LibraryVersions(l.ID, 0)
		if err != nil {
			return nil, err
		}
		var newer []LibraryVersion
		for _, v := range all {
			if v.Version > u.Current {
				newer = append(newer, v)
				u.Notes = append(u.Notes, VersionNote{v.Version, v.Notes})
			}
			u.Latest = max(u.Latest, v.Version)
		}
		u.Summary = mergeSummaries(newer)
		u.Available = u.Latest > u.Current && u.Latest != u.Skipped
		touched := map[string]string{}
		for _, c := range append(append([]ComponentChange{}, u.Summary.Changed...), u.Summary.Removed...) {
			touched[c.Key] = c.Name
		}
		copies := map[string]bool{}
		keyOf := map[string]string{}
		for _, root := range linkedRoots(head.Doc, l.ID) {
			key := root.Obj("libraryRef").Str("key")
			if _, ok := touched[key]; ok {
				copies[root.Str("id")] = true
				keyOf[root.Str("id")] = key
			}
		}
		counts := instancesOf(head.Doc, copies)
		for id, key := range keyOf {
			u.Affected = append(u.Affected, AffectedCopy{Key: key, Name: touched[key], Instances: counts[id]})
			u.Instances += counts[id]
		}
		sort.Slice(u.Affected, func(i, j int) bool { return u.Affected[i].Key < u.Affected[j].Key })
		for _, c := range u.Summary.Removed {
			if copies[libCopyID(l.ID, c.Key)] {
				u.Removed = append(u.Removed, c)
			}
		}
		out = append(out, u)
	}
	return out, nil
}

type LostOverride struct {
	Instance string `json:"instance"`
	Path     string `json:"path"`
	Reason   string `json:"reason"`
}

type LibraryUpdateResult struct {
	LibraryID string            `json:"libraryId"`
	From      int64             `json:"from"`
	To        int64             `json:"to"`
	Skipped   bool              `json:"skipped"`
	Updated   []string          `json:"updated"`
	Removed   []string          `json:"removed"`
	Tokens    []string          `json:"tokens"`
	Lost      []LostOverride    `json:"lostOverrides"`
	Ops       []any             `json:"-"`
	Renamed   map[string]string `json:"-"`
}

func (s *Store) planLibraryUpdate(wsID, libID string, version int64, onConflict string) (LibraryUpdateResult, error) {
	res := LibraryUpdateResult{LibraryID: libID, Updated: []string{}, Removed: []string{}, Tokens: []string{}, Lost: []LostOverride{}}
	cur, _, err := s.loadRow(wsID, libID)
	if err != nil {
		return res, err
	}
	res.From = cur
	snap, v, err := s.versionSnapshot(libID, version)
	if err != nil {
		return res, err
	}
	if snap == nil {
		return res, fmt.Errorf("library has no version %d", version)
	}
	res.To = v
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return res, err
	}
	var name string
	if err := s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name); err != nil {
		return res, err
	}
	var keep []string
	var gone []*core.Node
	for _, root := range linkedRoots(head.Doc, libID) {
		key := root.Obj("libraryRef").Str("key")
		if n := core.GetNode(snap, key); n != nil && n.Bool("component") {
			keep = append(keep, key)
		} else if !root.Obj("libraryRef").Bool("removed") {
			gone = append(gone, root)
		}
	}
	page := systemPage(head.Doc)
	pageID := ""
	if page != nil {
		pageID = page.Str("id")
	}
	var ops []any
	if len(keep) > 0 {
		plan, err := planCopies(head.Doc, snap, libID, name, v, keep, true, onConflict, pageID)
		if err != nil {
			return res, err
		}
		ops = append(ops, plan.ops...)
		res.Tokens = plan.tokens
		res.Renamed = plan.renamed
		res.Updated = plan.copies
		newIDs := map[string]bool{}
		for _, key := range copyOrder(snap, keep) {
			for _, id := range subtree(snap, key) {
				newIDs[libCopyID(libID, id)] = true
			}
		}
		updated := map[string]bool{}
		for _, id := range plan.copies {
			updated[id] = true
		}
		nodes := core.Nodes(head.Doc)
		for _, id := range nodes.Keys() {
			n := nodes.Obj(id)
			if !updated[n.Str("instanceOf")] || (page != nil && underNode(head.Doc, id, pageID)) {
				continue
			}
			if ov := n.Obj("overrides"); ov != nil {
				for _, path := range ov.Keys() {
					for part := range strings.SplitSeq(path, "/") {
						if !newIDs[part] {
							res.Lost = append(res.Lost, LostOverride{Instance: id, Path: path, Reason: "the layer it changed is no longer in the component"})
							break
						}
					}
				}
			}
		}
	}
	for _, root := range gone {
		ref := jsonv.Clone(root.Obj("libraryRef")).(*jsonv.Object)
		ref.Set("removed", true)
		ops = append(ops, jsonv.NewObject("op", "update", "id", root.Str("id"), "props", jsonv.NewObject("libraryRef", ref)))
		res.Removed = append(res.Removed, root.Str("id"))
	}
	ops = append(ops, mergeLibraryFontsOps(head.Doc, snap, true)...)
	res.Ops = ops
	return res, nil
}

func (s *Store) UpdateLibrary(wsID, libID string, version int64, skip bool, onConflict, actor string) (LibraryUpdateResult, WorkspaceHead, error) {
	wsID, err := s.checkLoadTarget(wsID, libID)
	if err != nil {
		return LibraryUpdateResult{}, WorkspaceHead{}, err
	}
	cur, _, err := s.loadRow(wsID, libID)
	if err != nil {
		return LibraryUpdateResult{}, WorkspaceHead{}, err
	}
	latest, err := s.latestVersion(libID)
	if err != nil {
		return LibraryUpdateResult{}, WorkspaceHead{}, err
	}
	if latest == nil {
		return LibraryUpdateResult{}, WorkspaceHead{}, ErrNeverPublished
	}
	if version == 0 {
		version = latest.Version
	}
	if skip {
		if _, err := s.db.Exec(`UPDATE library_loads SET skipped_version = ? WHERE doc_id = ? AND library_id = ?`, version, wsID, libID); err != nil {
			return LibraryUpdateResult{}, WorkspaceHead{}, err
		}
		head, err := s.ReadWorkspace(wsID)
		return LibraryUpdateResult{LibraryID: libID, From: cur, To: cur, Skipped: true, Updated: []string{}, Removed: []string{}, Tokens: []string{}, Lost: []LostOverride{}}, head, err
	}
	if version == cur {
		return LibraryUpdateResult{}, WorkspaceHead{}, ErrNoLibraryUpdate
	}
	if onConflict == "" {
		onConflict = s.loadConflictPolicy(wsID, libID)
	}
	res, err := s.planLibraryUpdate(wsID, libID, version, onConflict)
	if err != nil {
		return res, WorkspaceHead{}, err
	}
	var name string
	_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name)
	var head WorkspaceHead
	if len(res.Ops) > 0 {
		_, head, err = s.applyIn(wsID, res.Ops, actor, fmt.Sprintf("update library %s to v%d", name, version), "", true)
		if err != nil {
			return res, head, err
		}
	} else if head, err = s.ReadWorkspace(wsID); err != nil {
		return res, head, err
	}
	if _, err := s.db.Exec(`UPDATE library_loads SET version = ?, skipped_version = 0 WHERE doc_id = ? AND library_id = ?`, version, wsID, libID); err != nil {
		return res, head, err
	}
	return res, head, nil
}

type unloadGrant struct {
	key       string
	expiresAt int64
}

type LibraryUnload struct {
	LibraryID    string `json:"libraryId"`
	Instances    int    `json:"instances"`
	Copies       int    `json:"copies"`
	ConfirmToken string `json:"confirmToken,omitempty"`
	ExpiresInMs  int64  `json:"expiresInMs,omitempty"`
	Unloaded     bool   `json:"unloaded"`
}

func (c *libraryCache) issue(key string) (string, int64) {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)
	ttl := DeleteConfirmTTL.Milliseconds()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.grants == nil {
		c.grants = map[string]unloadGrant{}
	}
	now := time.Now().UnixMilli()
	for t, g := range c.grants {
		if g.expiresAt < now {
			delete(c.grants, t)
		}
	}
	c.grants[token] = unloadGrant{key, now + ttl}
	return token, ttl
}

func (c *libraryCache) consume(key, token string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	g, ok := c.grants[token]
	if !ok || g.key != key {
		return false
	}
	delete(c.grants, token)
	return time.Now().UnixMilli() <= g.expiresAt
}

func (s *Store) UnloadLibrary(wsID, libID, token, actor string) (LibraryUnload, error) {
	wsID, err := s.checkLoadTarget(wsID, libID)
	if err != nil {
		return LibraryUnload{}, err
	}
	if _, _, err := s.loadRow(wsID, libID); err != nil {
		return LibraryUnload{}, err
	}
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return LibraryUnload{}, err
	}
	roots := linkedRoots(head.Doc, libID)
	ids := map[string]bool{}
	for _, r := range roots {
		ids[r.Str("id")] = true
	}
	page := systemPage(head.Doc)
	var instances []any
	nodes := core.Nodes(head.Doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if ids[n.Str("instanceOf")] && (page == nil || !underNode(head.Doc, id, page.Str("id"))) {
			instances = append(instances, id)
		}
	}
	out := LibraryUnload{LibraryID: libID, Instances: len(instances), Copies: len(roots)}
	key := wsID + "\x00" + libID
	if token == "" {
		out.ConfirmToken, out.ExpiresInMs = s.libCache.issue(key)
		return out, nil
	}
	if !s.libCache.consume(key, token) {
		return out, ErrUnloadToken
	}
	var ops []any
	if len(instances) > 0 {
		ops = append(ops, jsonv.NewObject("op", "detach", "ids", instances))
	}
	for _, r := range roots {
		ops = append(ops, jsonv.NewObject("op", "delete", "id", r.Str("id")))
	}
	if meta := core.TokenMeta(head.Doc); meta != nil {
		for _, name := range meta.Keys() {
			if ref := meta.Obj(name).Obj("library"); ref != nil && ref.Str("libraryId") == libID {
				v, _ := core.Tokens(head.Doc).Get(name)
				ops = append(ops, jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(name, v), "library", nil))
			}
		}
	}
	if page != nil && len(roots) == len(page.Strings("children")) {
		ops = append(ops, jsonv.NewObject("op", "delete", "id", page.Str("id")))
	}
	if len(ops) > 0 {
		var name string
		_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name)
		if _, _, err := s.applyIn(wsID, ops, actor, "unload library "+name, "", true); err != nil {
			return out, err
		}
	}
	if _, err := s.db.Exec(`DELETE FROM library_loads WHERE doc_id = ? AND library_id = ?`, wsID, libID); err != nil {
		return out, err
	}
	out.Unloaded = true
	return out, nil
}
