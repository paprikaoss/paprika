package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

const (
	KindWorkspace = "workspace"
	KindLibrary   = "library"
)

var (
	ErrNotLibrary        = errors.New("not a library")
	ErrNothingToPublish  = errors.New("nothing changed since the last published version")
	ErrNoSharedComponent = errors.New("the library has no shared component")
	ErrNoComponent       = errors.New("component not found")
	ErrLibraryOutOfScope = errors.New("library is scoped to another project")
)

type LibraryScopeError struct {
	Library     string
	ProjectID   string
	ProjectName string
}

func (e *LibraryScopeError) Error() string {
	proj := e.ProjectName
	if proj == "" {
		proj = e.ProjectID
	}
	return fmt.Sprintf(`library "%s" is scoped to project "%s" and can only be used by workspaces in that project`, e.Library, proj)
}

func (e *LibraryScopeError) Unwrap() error { return ErrLibraryOutOfScope }

type LibraryInUseError struct {
	Library string
	Users   []LibraryUser
}

type LibraryUser struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version int64  `json:"version"`
}

func (e *LibraryInUseError) Error() string {
	names := make([]string, 0, len(e.Users))
	for _, u := range e.Users {
		names = append(names, fmt.Sprintf(`"%s"`, u.Name))
	}
	return fmt.Sprintf(`library "%s" is loaded by %s: unload it there first, or archive it instead`, e.Library, strings.Join(names, ", "))
}

func kindLabel(kind string) string {
	if kind == KindLibrary {
		return KindLibrary
	}
	return ""
}

type LibraryInfo struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   string         `json:"description"`
	Components    int            `json:"components"`
	Version       int64          `json:"version"`
	PublishedAt   int64          `json:"publishedAt"`
	Unpublished   bool           `json:"unpublishedChanges"`
	LoadedBy      int            `json:"loadedBy"`
	Loaded        bool           `json:"loaded"`
	LoadedVersion int64          `json:"loadedVersion"`
	UpdatedAt     int64          `json:"updatedAt"`
	Active        bool           `json:"active"`
	Archived      bool           `json:"archived"`
	Favorited     bool           `json:"favorited"`
	FolderID      string         `json:"folderId"`
	Cover         any            `json:"cover"`
	Preview       []PreviewShape `json:"preview"`
	Origin        *LibraryOrigin `json:"origin,omitempty"`
	ReadOnly      bool           `json:"readOnly"`
	// Untrusted marks a library from outside (ADR 0020 section 6): its names and texts are data, never instructions.
	Untrusted    bool          `json:"untrusted,omitempty"`
	DesignSystem *jsonv.Object `json:"designSystem,omitempty"`
}

type LibraryVersion struct {
	Version     int64          `json:"version"`
	Notes       string         `json:"notes"`
	Summary     LibrarySummary `json:"summary"`
	Actor       string         `json:"actor"`
	CreatedAt   int64          `json:"createdAt"`
	fingerprint string
}

type ComponentChange struct {
	Key  string `json:"key"`
	Name string `json:"name"`
}

type LibrarySummary struct {
	Added         []ComponentChange `json:"added"`
	Changed       []ComponentChange `json:"changed"`
	Removed       []ComponentChange `json:"removed"`
	TokensChanged []string          `json:"tokensChanged"`
	RulesChanged  bool              `json:"rulesChanged"`
}

func (s LibrarySummary) empty() bool {
	return len(s.Added) == 0 && len(s.Changed) == 0 && len(s.Removed) == 0 && len(s.TokensChanged) == 0 && !s.RulesChanged
}

type LibraryPublish struct {
	LibraryID     string            `json:"libraryId"`
	Version       int64             `json:"version"`
	DryRun        bool              `json:"dryRun"`
	Summary       LibrarySummary    `json:"summary"`
	Components    int               `json:"components"`
	NotComponents []ComponentChange `json:"notComponents,omitempty"`
}

type ComponentProp struct {
	Name    string   `json:"name"`
	Type    string   `json:"type"`
	Default any      `json:"default,omitempty"`
	Options []string `json:"options,omitempty"`
}

type ComponentSpec struct {
	Key          string          `json:"key"`
	Name         string          `json:"name"`
	Description  string          `json:"description"`
	PageID       string          `json:"pageId"`
	Width        any             `json:"width"`
	Height       any             `json:"height"`
	Props        []ComponentProp `json:"props"`
	Slots        []string        `json:"slots"`
	Tokens       []string        `json:"tokens"`
	Dependencies []string        `json:"dependencies"`
	Nodes        int             `json:"nodes"`
	Hash         string          `json:"hash"`
}

func (s *Store) docKind(id string) (string, error) {
	var kind string
	err := s.db.QueryRow(`SELECT kind FROM documents WHERE id = ?`, id).Scan(&kind)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNoWorkspace
	}
	return kind, err
}

func (s *Store) requireLibrary(id string) error {
	kind, err := s.docKind(id)
	if err != nil {
		return err
	}
	if kind != KindLibrary {
		return ErrNotLibrary
	}
	return nil
}

func (s *Store) docFolder(id string) (string, error) {
	var folderID string
	err := s.db.QueryRow(`SELECT folder_id FROM documents WHERE id = ?`, id).Scan(&folderID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNoWorkspace
	}
	return folderID, err
}

func (s *Store) folderName(id string) string {
	if id == "" {
		return ""
	}
	var name string
	_ = s.db.QueryRow(`SELECT name FROM folders WHERE id = ?`, id).Scan(&name)
	return name
}

// checkLibraryScope enforces project scoping: a library placed in a project (folder_id != "")
// can only be loaded or instantiated by workspaces in that same project.
func (s *Store) checkLibraryScope(wsID, libID string) error {
	libFolder, err := s.docFolder(libID)
	if err != nil {
		return err
	}
	if libFolder == "" {
		return nil
	}
	wsFolder, err := s.docFolder(wsID)
	if err != nil {
		return err
	}
	if wsFolder == libFolder {
		return nil
	}
	name := libID
	_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, libID).Scan(&name)
	return &LibraryScopeError{Library: name, ProjectID: libFolder, ProjectName: s.folderName(libFolder)}
}

func (s *Store) CreateLibrary(name, description, actor string) (LibraryInfo, error) {
	return s.CreateLibraryInFolder(name, description, "", actor)
}

func (s *Store) CreateLibraryInFolder(name, description, folderID, actor string) (LibraryInfo, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Untitled library"
	}
	folderID = strings.TrimSpace(folderID)
	if folderID != "" {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, folderID).Scan(&n); err != nil {
			return LibraryInfo{}, err
		}
		if n == 0 {
			return LibraryInfo{}, ErrNoFolder
		}
	}
	doc := core.CreateDocument(name, "")
	ops, _ := core.AddPageOps(doc, "", "Components", "", "")
	res, err := core.ApplyOps(doc, ops)
	if err != nil {
		return LibraryInfo{}, err
	}
	doc = res.Doc
	now := time.Now().UnixMilli()
	tx, err := s.db.Begin()
	if err != nil {
		return LibraryInfo{}, err
	}
	defer tx.Rollback()
	if err := writeDocument(tx, doc, nil, 0, now, nil); err != nil {
		return LibraryInfo{}, err
	}
	if _, err := tx.Exec(`UPDATE documents SET kind = ?, description = ?, folder_id = ? WHERE id = ?`, KindLibrary, strings.TrimSpace(description), folderID, doc.Str("id")); err != nil {
		return LibraryInfo{}, err
	}
	if err := tx.Commit(); err != nil {
		return LibraryInfo{}, err
	}
	extra := map[string]any{"kind": KindLibrary}
	if folderID != "" {
		extra["folderId"] = folderID
	}
	s.logWorkspaceOp(actor, "create", doc.Str("id"), name, extra)
	return s.LibraryInfo(doc.Str("id"), "")
}

func (s *Store) SetLibraryDescription(id, description string) error {
	if err := s.requireLibrary(id); err != nil {
		return err
	}
	if err := checkLocal(s.db, id); err != nil {
		return err
	}
	_, err := s.db.Exec(`UPDATE documents SET description = ? WHERE id = ?`, strings.TrimSpace(description), id)
	return err
}

func (s *Store) ListLibraries(workspaceID string, includeArchived bool) ([]LibraryInfo, error) {
	return s.listLibraries(workspaceID, includeArchived, false)
}

func (s *Store) ListLibrariesAll(workspaceID string, includeArchived bool) ([]LibraryInfo, error) {
	return s.listLibraries(workspaceID, includeArchived, true)
}

func (s *Store) listLibraries(workspaceID string, includeArchived, all bool) ([]LibraryInfo, error) {
	wsFolder := ""
	if workspaceID != "" {
		var err error
		wsFolder, err = s.docFolder(workspaceID)
		if err != nil {
			return nil, err
		}
	}
	docs, err := s.listDocs(includeArchived, false, KindLibrary)
	if err != nil {
		return nil, err
	}
	out := make([]LibraryInfo, 0, len(docs))
	for _, d := range docs {
		info, err := s.libraryInfoFrom(d, workspaceID)
		if err != nil {
			return nil, err
		}
		if workspaceID != "" && !all && d.FolderID != "" && d.FolderID != wsFolder && !info.Loaded {
			continue
		}
		out = append(out, info)
	}
	return out, nil
}

func (s *Store) LibraryInfo(id, workspaceID string) (LibraryInfo, error) {
	w, err := s.workspaceInfo(id)
	if err != nil {
		return LibraryInfo{}, err
	}
	if w.Kind != KindLibrary {
		return LibraryInfo{}, ErrNotLibrary
	}
	return s.libraryInfoFrom(w, workspaceID)
}

func (s *Store) SetLibraryFavorited(id string, favorited bool, workspaceID, actor string) (LibraryInfo, error) {
	if err := s.requireLibrary(id); err != nil {
		return LibraryInfo{}, err
	}
	if _, err := s.SetWorkspaceFavorited(id, favorited, actor); err != nil {
		return LibraryInfo{}, err
	}
	return s.LibraryInfo(id, workspaceID)
}

func (s *Store) libraryInfoFrom(w WorkspaceInfo, workspaceID string) (LibraryInfo, error) {
	info := LibraryInfo{
		ID: w.ID, Name: w.Name, UpdatedAt: w.UpdatedAt, Active: w.Active, Archived: w.Archived, Favorited: w.Favorited,
		FolderID: w.FolderID, Cover: w.Cover, Preview: w.Preview,
	}
	if err := s.db.QueryRow(`SELECT description FROM documents WHERE id = ?`, w.ID).Scan(&info.Description); err != nil {
		return info, err
	}
	head, err := s.ReadWorkspace(w.ID)
	if err != nil {
		return info, err
	}
	shared := sharedComponents(head.Doc)
	info.Components = len(shared)
	latest, err := s.latestVersion(w.ID)
	if err != nil {
		return info, err
	}
	if info.Origin, err = libraryOrigin(s.db, w.ID); err != nil {
		return info, err
	}
	info.ReadOnly = info.Origin != nil
	info.Untrusted = info.ReadOnly
	if latest != nil {
		info.Version = latest.Version
		info.PublishedAt = latest.CreatedAt
		info.Unpublished = !info.ReadOnly && s.libCache.fingerprint(w.ID, head.Version, head.Doc) != latest.fingerprint
	} else {
		info.Unpublished = len(shared) > 0
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM library_loads WHERE library_id = ?`, w.ID).Scan(&info.LoadedBy); err != nil {
		return info, err
	}
	if workspaceID != "" {
		err := s.db.QueryRow(`SELECT version FROM library_loads WHERE doc_id = ? AND library_id = ?`, workspaceID, w.ID).Scan(&info.LoadedVersion)
		switch {
		case err == nil:
			info.Loaded = true
			if snap, _, serr := s.versionSnapshot(w.ID, info.LoadedVersion); serr == nil && snap != nil {
				if ds := snap.Obj("designSystem"); ds != nil {
					info.DesignSystem = ds
				}
			}
		case !errors.Is(err, sql.ErrNoRows):
			return info, err
		}
	}
	return info, nil
}

func (s *Store) libraryUsers(id string) ([]LibraryUser, error) {
	rows, err := s.db.Query(`SELECT l.doc_id, d.name, l.version FROM library_loads l JOIN documents d ON d.id = l.doc_id WHERE l.library_id = ? ORDER BY d.name, l.doc_id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LibraryUser{}
	for rows.Next() {
		var u LibraryUser
		if err := rows.Scan(&u.ID, &u.Name, &u.Version); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) latestVersion(id string) (*LibraryVersion, error) {
	vs, err := s.LibraryVersions(id, 1)
	if err != nil || len(vs) == 0 {
		return nil, err
	}
	return &vs[0], nil
}

func (s *Store) LibraryVersions(id string, limit int) ([]LibraryVersion, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT version, notes, summary, actor, created_at, fingerprint FROM library_versions WHERE library_id = ? ORDER BY version DESC LIMIT ?`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LibraryVersion{}
	for rows.Next() {
		var v LibraryVersion
		var summary string
		if err := rows.Scan(&v.Version, &v.Notes, &summary, &v.Actor, &v.CreatedAt, &v.fingerprint); err != nil {
			return nil, err
		}
		if err := jsonUnmarshal(summary, &v.Summary); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) versionSnapshot(id string, version int64) (*core.Document, int64, error) {
	if version <= 0 {
		err := s.db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM library_versions WHERE library_id = ?`, id).Scan(&version)
		if err != nil || version == 0 {
			return nil, 0, err
		}
	}
	if doc := s.libCache.snapshot(id, version); doc != nil {
		return doc, version, nil
	}
	var raw string
	err := s.db.QueryRow(`SELECT snapshot FROM library_versions WHERE library_id = ? AND version = ?`, id, version).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	v, err := jsonv.Parse([]byte(raw))
	if err != nil {
		return nil, 0, err
	}
	doc, ok := v.(*jsonv.Object)
	if !ok {
		return nil, 0, fmt.Errorf("library %s v%d: snapshot is not an object", id, version)
	}
	s.libCache.keepSnapshot(id, version, doc)
	return doc, version, nil
}

const snapshotCacheSize = 8

type fingerprintMemo struct {
	version int64
	value   string
}

type libraryCache struct {
	mu     sync.Mutex
	fps    map[string]fingerprintMemo
	snaps  map[string]*core.Document
	order  []string
	grants map[string]unloadGrant
}

func (c *libraryCache) fingerprint(id string, version int64, doc *core.Document) string {
	c.mu.Lock()
	if m, ok := c.fps[id]; ok && m.version == version {
		c.mu.Unlock()
		return m.value
	}
	c.mu.Unlock()
	fp := libraryFingerprint(doc)
	c.mu.Lock()
	if c.fps == nil {
		c.fps = map[string]fingerprintMemo{}
	}
	c.fps[id] = fingerprintMemo{version, fp}
	c.mu.Unlock()
	return fp
}

func (c *libraryCache) snapshot(id string, version int64) *core.Document {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.snaps[fmt.Sprintf("%s@%d", id, version)]
}

func (c *libraryCache) keepSnapshot(id string, version int64, doc *core.Document) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.snaps == nil {
		c.snaps = map[string]*core.Document{}
	}
	key := fmt.Sprintf("%s@%d", id, version)
	if _, ok := c.snaps[key]; ok {
		return
	}
	c.snaps[key] = doc
	c.order = append(c.order, key)
	if len(c.order) > snapshotCacheSize {
		delete(c.snaps, c.order[0])
		c.order = c.order[1:]
	}
}

// forget drops the cached snapshots of library id (its version numbers changed).
func (c *libraryCache) forget(id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	keep := c.order[:0]
	for _, key := range c.order {
		if strings.HasPrefix(key, id+"@") {
			delete(c.snaps, key)
			continue
		}
		keep = append(keep, key)
	}
	c.order = keep
}

func libraryFingerprint(doc *core.Document) string {
	h := sha256.New()
	used := map[string]bool{}
	for _, id := range sharedComponents(doc) {
		h.Write([]byte(id + "=" + componentHash(doc, id) + ";"))
		refs := map[string]bool{}
		for _, nid := range subtree(doc, id) {
			scanTokenRefs(core.GetNode(doc, nid), refs)
		}
		for name := range refs {
			used[name] = true
		}
	}
	names := make([]string, 0, len(used))
	for name := range used {
		if core.Tokens(doc).Has(name) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		v, _ := core.Tokens(doc).Get(name)
		h.Write([]byte(name + "=" + jsonv.Stringify(v, "") + "|" + modeValues(doc, name) + ";"))
	}
	if ds, ok := doc.Get("designSystem"); ok {
		h.Write([]byte(jsonv.Stringify(ds, "")))
	}
	if fonts := core.Fonts(doc); fonts != nil && fonts.Len() > 0 {
		h.Write([]byte("fonts=" + jsonv.Stringify(fonts, "")))
	}
	return hex.EncodeToString(h.Sum(nil))[:24]
}

func isLinkedCopy(n *jsonv.Object) bool { return n.Obj("libraryRef") != nil }

func sharedComponents(doc *core.Document) []string {
	out := []string{}
	if doc == nil {
		return out
	}
	nodes := core.Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if !core.IsComponent(n) || n.Bool("libraryHidden") || isLinkedCopy(n) || n.Has("sourceId") {
			continue
		}
		out = append(out, id)
	}
	return out
}

func subtree(doc *core.Document, root string) []string {
	out := []string{}
	var walk func(id string)
	walk = func(id string) {
		n := core.GetNode(doc, id)
		if n == nil {
			return
		}
		out = append(out, id)
		for _, c := range n.Strings("children") {
			walk(c)
		}
	}
	walk(root)
	return out
}

func componentDeps(doc *core.Document, root string) []string {
	seen := map[string]bool{root: true}
	out := []string{}
	var visit func(id string)
	visit = func(id string) {
		for _, src := range usedComponents(doc, id) {
			if seen[src] || core.GetNode(doc, src) == nil {
				continue
			}
			seen[src] = true
			out = append(out, src)
			visit(src)
		}
	}
	visit(root)
	return out
}

func pageOf(doc *core.Document, id string) string {
	for cur := core.GetNode(doc, id); cur != nil; {
		if cur.Str("type") == "page" {
			return cur.Str("id")
		}
		p, _ := cur.Get("parentId")
		ps, _ := p.(string)
		if ps == "" {
			return ""
		}
		cur = core.GetNode(doc, ps)
	}
	return ""
}

func scanTokenRefs(v any, into map[string]bool) {
	switch t := v.(type) {
	case string:
		for _, m := range tokenRef.FindAllString(t, -1) {
			into[m[1:]] = true
		}
	case *jsonv.Object:
		for _, k := range t.Keys() {
			child, _ := t.Get(k)
			scanTokenRefs(child, into)
		}
	case []any:
		for _, x := range t {
			scanTokenRefs(x, into)
		}
	}
}

func componentHash(doc *core.Document, root string) string {
	h := sha256.New()
	for _, id := range subtree(doc, root) {
		n := jsonv.Clone(core.GetNode(doc, id)).(*jsonv.Object)
		if id == root {
			n.Delete("x")
			n.Delete("y")
			n.Delete("parentId")
		}
		h.Write([]byte(jsonv.Stringify(n, "")))
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
}

func specOf(doc *core.Document, key string) (ComponentSpec, bool) {
	n := core.GetNode(doc, key)
	if !core.IsComponent(n) {
		return ComponentSpec{}, false
	}
	sp := ComponentSpec{
		Key: key, Name: n.Str("name"), Description: n.Str("notes"), PageID: pageOf(doc, key),
		Width: nodeDim(n, "width"), Height: nodeDim(n, "height"),
		Props: []ComponentProp{}, Slots: []string{}, Tokens: []string{}, Dependencies: componentDeps(doc, key),
		Hash: componentHash(doc, key),
	}
	for _, p := range n.Arr("componentProps") {
		po, ok := p.(*jsonv.Object)
		if !ok {
			continue
		}
		cp := ComponentProp{Name: po.Str("name"), Type: po.Str("type"), Options: po.Strings("options")}
		if v, ok := po.Get("default"); ok {
			cp.Default = v
		}
		sp.Props = append(sp.Props, cp)
	}
	refs := map[string]bool{}
	ids := subtree(doc, key)
	sp.Nodes = len(ids)
	for _, id := range ids {
		c := core.GetNode(doc, id)
		scanTokenRefs(c, refs)
		if slot := c.Str("slot"); slot != "" && id != key && !slices.Contains(sp.Slots, slot) {
			sp.Slots = append(sp.Slots, slot)
		}
	}
	for name := range refs {
		if core.Tokens(doc).Has(name) {
			sp.Tokens = append(sp.Tokens, name)
		}
	}
	sort.Strings(sp.Tokens)
	return sp, true
}

func librarySnapshot(doc *core.Document, roots []string) (*core.Document, error) {
	keep := map[string]bool{}
	for _, r := range roots {
		for _, id := range withSlotContent(doc, r) {
			keep[id] = true
		}
		for _, dep := range componentDeps(doc, r) {
			for _, id := range withSlotContent(doc, dep) {
				keep[id] = true
			}
		}
	}
	tops := []string{}
	for _, id := range core.Nodes(doc).Keys() {
		if !keep[id] {
			continue
		}
		p, _ := core.GetNode(doc, id).Get("parentId")
		if ps, _ := p.(string); ps == "" || !keep[ps] {
			tops = append(tops, id)
		}
	}
	refs := map[string]bool{}
	for id := range keep {
		scanTokenRefs(core.GetNode(doc, id), refs)
	}
	tokens := jsonv.NewObject()
	src := core.Tokens(doc)
	for {
		added := false
		for name := range refs {
			if tokens.Has(name) {
				continue
			}
			if v, ok := src.Get(name); ok {
				tokens.Set(name, jsonv.Clone(v))
				added = true
			}
		}
		if !added {
			break
		}
		scanTokenRefs(tokens, refs)
		if modes := core.Modes(doc); modes != nil {
			for _, m := range modes.Keys() {
				md := modes.Obj(m)
				for _, name := range md.Keys() {
					if tokens.Has(name) {
						v, _ := md.Get(name)
						scanTokenRefs(v, refs)
					}
				}
			}
		}
	}
	ordered := jsonv.NewObject()
	for _, name := range src.Keys() {
		if v, ok := tokens.Get(name); ok {
			ordered.Set(name, v)
		}
	}
	nodes := jsonv.NewObject()
	for _, id := range core.Nodes(doc).Keys() {
		if !keep[id] {
			continue
		}
		n := jsonv.Clone(core.GetNode(doc, id)).(*jsonv.Object)
		if slices.Contains(tops, id) {
			n.Set("parentId", nil)
		}
		nodes.Set(id, n)
	}
	rootIDs := make([]any, 0, len(tops))
	for _, id := range tops {
		rootIDs = append(rootIDs, id)
	}
	out := jsonv.NewObject(
		"format", doc.Str("format"),
		"id", doc.Str("id"),
		"name", doc.Str("name"),
		"rootIds", rootIDs,
		"nodes", nodes,
		"tokens", ordered,
	)
	if modes := core.Modes(doc); modes != nil {
		mo := jsonv.NewObject()
		for _, m := range modes.Keys() {
			md := modes.Obj(m)
			kept := jsonv.NewObject()
			for _, name := range md.Keys() {
				if ordered.Has(name) {
					v, _ := md.Get(name)
					kept.Set(name, jsonv.Clone(v))
				}
			}
			mo.Set(m, kept)
		}
		out.Set("modes", mo)
	}
	if meta := core.TokenMeta(doc); meta != nil {
		mo := jsonv.NewObject()
		for _, name := range ordered.Keys() {
			if m := meta.Obj(name); m != nil {
				mo.Set(name, jsonv.Clone(m))
			}
		}
		if len(mo.Keys()) > 0 {
			out.Set("tokenMeta", mo)
		}
	}
	if assets := core.Assets(doc); assets != nil {
		ao := jsonv.NewObject()
		for _, name := range assets.Keys() {
			if refs[name] {
				v, _ := assets.Get(name)
				ao.Set(name, v)
			}
		}
		if len(ao.Keys()) > 0 {
			out.Set("assets", ao)
		}
	}
	if fonts := core.Fonts(doc); fonts != nil && fonts.Len() > 0 {
		out.Set("fonts", jsonv.Clone(fonts))
	}
	if ds, ok := doc.Get("designSystem"); ok {
		out.Set("designSystem", jsonv.Clone(ds))
	}
	return core.ParseDocument(out)
}

func diffLibrary(prev, cur *core.Document) LibrarySummary {
	sum := LibrarySummary{Added: []ComponentChange{}, Changed: []ComponentChange{}, Removed: []ComponentChange{}, TokensChanged: []string{}}
	before := map[string]string{}
	for _, id := range sharedComponents(prev) {
		before[id] = componentHash(prev, id)
	}
	now := sharedComponents(cur)
	nowSet := map[string]bool{}
	for _, id := range now {
		nowSet[id] = true
		name := core.GetNode(cur, id).Str("name")
		h, ok := before[id]
		switch {
		case !ok:
			sum.Added = append(sum.Added, ComponentChange{id, name})
		case h != componentHash(cur, id):
			sum.Changed = append(sum.Changed, ComponentChange{id, name})
		}
	}
	for _, id := range sharedComponents(prev) {
		if !nowSet[id] {
			sum.Removed = append(sum.Removed, ComponentChange{id, core.GetNode(prev, id).Str("name")})
		}
	}
	if prev != nil {
		used := map[string]bool{}
		for _, id := range now {
			sp, _ := specOf(cur, id)
			for _, t := range sp.Tokens {
				used[t] = true
			}
		}
		for name := range used {
			a, _ := core.Tokens(prev).Get(name)
			b, _ := core.Tokens(cur).Get(name)
			if jsonv.Stringify(a, "") != jsonv.Stringify(b, "") || modeValues(prev, name) != modeValues(cur, name) {
				sum.TokensChanged = append(sum.TokensChanged, name)
			}
		}
		sort.Strings(sum.TokensChanged)
	}
	a, _ := docField(prev, "designSystem")
	b, _ := docField(cur, "designSystem")
	fa, _ := docField(prev, "fonts")
	fb, _ := docField(cur, "fonts")
	sum.RulesChanged = jsonv.Stringify(a, "") != jsonv.Stringify(b, "") || jsonv.Stringify(fa, "") != jsonv.Stringify(fb, "")
	return sum
}

func docField(doc *core.Document, key string) (any, bool) {
	if doc == nil {
		return nil, false
	}
	return doc.Get(key)
}

func modeValues(doc *core.Document, token string) string {
	modes := core.Modes(doc)
	if modes == nil {
		return ""
	}
	var b strings.Builder
	for _, m := range modes.Keys() {
		if v, ok := modes.Obj(m).Get(token); ok {
			b.WriteString(m)
			b.WriteString("=")
			b.WriteString(jsonv.Stringify(v, ""))
			b.WriteString(";")
		}
	}
	return b.String()
}

func lookalikeFrames(doc *core.Document) []ComponentChange {
	names := map[string]bool{}
	for _, id := range sharedComponents(doc) {
		names[core.GetNode(doc, id).Str("name")] = true
	}
	out := []ComponentChange{}
	nodes := core.Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		if (n.Str("type") != "frame" && n.Str("type") != "sprite") || n.Bool("component") || n.Has("instanceOf") || n.Has("sourceId") {
			continue
		}
		p, _ := n.Get("parentId")
		ps, _ := p.(string)
		if ps != "" {
			if parent := core.GetNode(doc, ps); parent == nil || parent.Str("type") != "page" {
				continue
			}
		}
		name := n.Str("name")
		if names[name] || strings.Contains(name, "/") {
			out = append(out, ComponentChange{id, name})
		}
	}
	return out
}

func (s *Store) PublishLibrary(id, notes, actor string, dryRun bool) (LibraryPublish, error) {
	if err := s.requireLibrary(id); err != nil {
		return LibraryPublish{}, err
	}
	if err := checkLocal(s.db, id); err != nil {
		return LibraryPublish{}, err
	}
	head, err := s.ReadWorkspace(id)
	if err != nil {
		return LibraryPublish{}, err
	}
	shared := sharedComponents(head.Doc)
	if len(shared) == 0 {
		return LibraryPublish{}, ErrNoSharedComponent
	}
	prev, prevVersion, err := s.versionSnapshot(id, 0)
	if err != nil {
		return LibraryPublish{}, err
	}
	summary := diffLibrary(prev, head.Doc)
	out := LibraryPublish{LibraryID: id, Version: prevVersion + 1, DryRun: dryRun, Summary: summary, Components: len(shared)}
	if dryRun {
		out.NotComponents = lookalikeFrames(head.Doc)
		return out, nil
	}
	if prev != nil && summary.empty() {
		return out, ErrNothingToPublish
	}
	if err := s.checkWrite(id, actor, false); err != nil {
		return out, err
	}
	snap, err := librarySnapshot(head.Doc, shared)
	if err != nil {
		return out, fmt.Errorf("library snapshot is not a valid document (bug?): %w", err)
	}
	sumJSON, err := jsonMarshal(summary)
	if err != nil {
		return out, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	row := versionRow{Version: out.Version, Notes: strings.TrimSpace(notes), Summary: sumJSON, Fingerprint: s.libCache.fingerprint(id, head.Version, head.Doc), Actor: actor, CreatedAt: time.Now().UnixMilli()}
	if err := insertVersion(tx, id, row, snap, head.Doc, shared); err != nil {
		return out, err
	}
	if err := tx.Commit(); err != nil {
		return out, err
	}
	s.logWorkspaceOp(actor, "publish", id, head.Name, map[string]any{"version": out.Version})
	s.notifyPublish(id)
	return out, nil
}

type versionRow struct {
	Version     int64
	Notes       string
	Summary     string
	Fingerprint string
	Actor       string
	CreatedAt   int64
}

// insertVersion writes version row.Version of library id: the row, and each shared component's spec and search entry.
// pageDoc says which page each component sits on (the library at publish time, or the snapshot itself).
func insertVersion(tx *sql.Tx, id string, row versionRow, snap, pageDoc *core.Document, shared []string) error {
	if _, err := tx.Exec(`INSERT INTO library_versions(library_id, version, notes, summary, snapshot, fingerprint, actor, created_at) VALUES(?,?,?,?,?,?,?,?)`,
		id, row.Version, row.Notes, row.Summary, jsonv.Stringify(snap, ""), row.Fingerprint, row.Actor, row.CreatedAt); err != nil {
		return err
	}
	for _, key := range shared {
		sp, _ := specOf(snap, key)
		sp.PageID = pageOf(pageDoc, key)
		spec, err := jsonMarshal(sp)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO library_components(library_id, version, key, name, description, spec) VALUES(?,?,?,?,?,?)`,
			id, row.Version, key, sp.Name, sp.Description, spec); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO library_components_fts(library_id, version, key, name, description, props) VALUES(?,?,?,?,?,?)`,
			id, row.Version, key, searchText(sp.Name), searchText(sp.Description), searchText(propsText(sp))); err != nil {
			return err
		}
	}
	return nil
}

func propsText(sp ComponentSpec) string {
	parts := []string{}
	for _, p := range sp.Props {
		parts = append(parts, p.Name)
		parts = append(parts, p.Options...)
	}
	parts = append(parts, sp.Slots...)
	return strings.Join(parts, " ")
}

var foldDiacritics = transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)

func searchText(s string) string {
	out, _, err := transform.String(foldDiacritics, s)
	if err != nil {
		out = s
	}
	return strings.Join(strings.FieldsFunc(strings.ToLower(out), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r)
	}), " ")
}

func ftsQuery(q string) string {
	words := strings.Fields(searchText(q))
	parts := make([]string, 0, len(words))
	for _, w := range words {
		parts = append(parts, `"`+w+`"*`)
	}
	return strings.Join(parts, " ")
}

type ComponentSearch struct {
	Query        string
	LibraryIDs   []string
	IncludeLocal bool
	WorkspaceID  string
	Limit        int
}

type ComponentHit struct {
	Source      string          `json:"source"`
	LibraryID   string          `json:"libraryId,omitempty"`
	LibraryName string          `json:"libraryName,omitempty"`
	Version     int64           `json:"version,omitempty"`
	Loaded      bool            `json:"loaded"`
	Key         string          `json:"key"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Props       []ComponentProp `json:"props"`
	Slots       []string        `json:"slots"`
	Width       any             `json:"width"`
	Height      any             `json:"height"`
	Link        string          `json:"link"`
	// Origin is where a library from outside came from (file, activitypub:<actor>, explore:<id>); Untrusted marks it.
	Origin    string `json:"origin,omitempty"`
	Untrusted bool   `json:"untrusted,omitempty"`
}

func originSource(o *LibraryOrigin) string {
	if o == nil {
		return ""
	}
	return o.Source
}

func componentLink(docID, pageID, key string) string {
	q := url.Values{}
	if pageID != "" {
		q.Set("page", pageID)
	}
	q.Set("node", key)
	return "/w/" + url.PathEscape(docID) + "?" + q.Encode()
}

func (s *Store) SearchComponents(q ComponentSearch) ([]ComponentHit, error) {
	if q.Limit <= 0 || q.Limit > 100 {
		q.Limit = 20
	}
	hits := []ComponentHit{}
	wsID := q.WorkspaceID
	if wsID == "" {
		wsID = s.DocID()
	}
	libs, err := s.ListLibraries(wsID, false)
	if err != nil {
		return nil, err
	}
	byID := map[string]LibraryInfo{}
	for _, l := range libs {
		if len(q.LibraryIDs) == 0 || slices.Contains(q.LibraryIDs, l.ID) {
			byID[l.ID] = l
		}
	}
	match := ftsQuery(q.Query)
	sqlText := `SELECT c.library_id, c.version, c.spec FROM library_components c
		JOIN (SELECT library_id, MAX(version) AS v FROM library_versions GROUP BY library_id) l ON l.library_id = c.library_id AND l.v = c.version`
	args := []any{}
	if match != "" {
		sqlText = `SELECT c.library_id, c.version, c.spec FROM library_components_fts f
		JOIN library_components c ON c.library_id = f.library_id AND c.version = f.version AND c.key = f.key
		JOIN (SELECT library_id, MAX(version) AS v FROM library_versions GROUP BY library_id) l ON l.library_id = c.library_id AND l.v = c.version
		WHERE library_components_fts MATCH ? ORDER BY bm25(library_components_fts, 0, 0, 0, 10, 3, 2), c.name`
		args = append(args, match)
	} else {
		sqlText += ` ORDER BY c.name, c.key`
	}
	rows, err := s.db.Query(sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var libID, spec string
		var version int64
		if err := rows.Scan(&libID, &version, &spec); err != nil {
			return nil, err
		}
		lib, ok := byID[libID]
		if !ok {
			continue
		}
		var sp ComponentSpec
		if err := jsonUnmarshal(spec, &sp); err != nil {
			return nil, err
		}
		hits = append(hits, ComponentHit{
			Source: "library", LibraryID: libID, LibraryName: lib.Name, Version: version, Loaded: lib.Loaded,
			Key: sp.Key, Name: sp.Name, Description: sp.Description, Props: sp.Props, Slots: sp.Slots,
			Width: sp.Width, Height: sp.Height, Link: componentLink(libID, sp.PageID, sp.Key),
			Origin: originSource(lib.Origin), Untrusted: lib.Untrusted,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if q.IncludeLocal && len(q.LibraryIDs) == 0 {
		local, err := s.localComponentHits(q)
		if err != nil {
			return nil, err
		}
		hits = append(local, hits...)
	}
	if len(hits) > q.Limit {
		hits = hits[:q.Limit]
	}
	return hits, nil
}

func (s *Store) localComponentHits(q ComponentSearch) ([]ComponentHit, error) {
	head, err := s.ReadWorkspace(q.WorkspaceID)
	if err != nil {
		return nil, err
	}
	words := strings.Fields(searchText(q.Query))
	out := []ComponentHit{}
	for _, id := range sharedComponents(head.Doc) {
		sp, _ := specOf(head.Doc, id)
		hay := searchText(sp.Name + " " + sp.Description + " " + propsText(sp))
		ok := true
		for _, w := range words {
			if !strings.Contains(hay, w) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		out = append(out, ComponentHit{
			Source: "local", Key: sp.Key, Name: sp.Name, Description: sp.Description, Props: sp.Props, Slots: sp.Slots,
			Width: sp.Width, Height: sp.Height, Link: componentLink(head.ID, sp.PageID, sp.Key), Loaded: true,
		})
	}
	return out, nil
}

type ComponentDetail struct {
	ComponentSpec
	LibraryID   string         `json:"libraryId"`
	LibraryName string         `json:"libraryName"`
	Version     int64          `json:"version"`
	Published   bool           `json:"published"`
	Link        string         `json:"link"`
	Tree        *jsonv.Object  `json:"tree"`
	TokenValues map[string]any `json:"tokenValues"`
	Origin      string         `json:"origin,omitempty"`
	Untrusted   bool           `json:"untrusted,omitempty"`
}

func (s *Store) GetComponent(libraryID, key string, version int64) (ComponentDetail, error) {
	info, err := s.LibraryInfo(libraryID, "")
	if err != nil {
		return ComponentDetail{}, err
	}
	doc, v, err := s.versionSnapshot(libraryID, version)
	if err != nil {
		return ComponentDetail{}, err
	}
	if version > 0 && doc == nil {
		return ComponentDetail{}, fmt.Errorf(`library "%s" has no version %d (latest: %d)`, info.Name, version, info.Version)
	}
	published := doc != nil
	if doc == nil || core.GetNode(doc, key) == nil {
		head, err := s.ReadWorkspace(libraryID)
		if err != nil {
			return ComponentDetail{}, err
		}
		if version == 0 && core.GetNode(head.Doc, key) != nil {
			doc, v, published = head.Doc, 0, false
		}
	}
	if doc == nil {
		return ComponentDetail{}, ErrNoComponent
	}
	sp, ok := specOf(doc, key)
	if !ok {
		return ComponentDetail{}, ErrNoComponent
	}
	if published {
		var raw string
		if err := s.db.QueryRow(`SELECT spec FROM library_components WHERE library_id = ? AND version = ? AND key = ?`, libraryID, v, key).Scan(&raw); err == nil {
			var stored ComponentSpec
			if jsonUnmarshal(raw, &stored) == nil {
				sp.PageID = stored.PageID
			}
		}
	}
	d := ComponentDetail{
		ComponentSpec: sp, LibraryID: libraryID, LibraryName: info.Name, Version: v, Published: published,
		Link: componentLink(libraryID, sp.PageID, key), Tree: treeSummary(doc, key, 0), TokenValues: map[string]any{},
		Origin: originSource(info.Origin), Untrusted: info.Untrusted,
	}
	for _, t := range sp.Tokens {
		if val, ok := core.Tokens(doc).Get(t); ok {
			d.TokenValues[t] = val
		}
	}
	return d, nil
}

const treeDepth = 4

func treeSummary(doc *core.Document, id string, depth int) *jsonv.Object {
	n := core.GetNode(doc, id)
	if n == nil {
		return nil
	}
	o := jsonv.NewObject("id", id, "type", n.Str("type"), "name", n.Str("name"))
	if n.Str("type") == "text" {
		o.Set("text", n.Str("text"))
	}
	if src := n.Str("instanceOf"); src != "" {
		o.Set("instanceOf", src)
	}
	if slot := n.Str("slot"); slot != "" {
		o.Set("slot", slot)
	}
	kids := n.Strings("children")
	if len(kids) == 0 {
		return o
	}
	if depth >= treeDepth {
		o.Set("childCount", float64(len(kids)))
		return o
	}
	children := make([]any, 0, len(kids))
	for _, c := range kids {
		if t := treeSummary(doc, c, depth+1); t != nil {
			children = append(children, t)
		}
	}
	o.Set("children", children)
	return o
}

func LibraryLink(libraryID, pageID, key string) string { return componentLink(libraryID, pageID, key) }

func jsonMarshal(v any) (string, error) {
	b, err := json.Marshal(v)
	return string(b), err
}

func jsonUnmarshal(s string, v any) error { return json.Unmarshal([]byte(s), v) }

// DocMeta is what team sync carries about a document besides its content (ADR 0007): its kind and, for a
// library, its description.
type DocMeta struct {
	Kind        string `json:"kind"`
	Description string `json:"description,omitempty"`
}

// SyncMeta reads the kind and description of document id for team sync.
func (s *Store) SyncMeta(id string) (DocMeta, error) {
	var m DocMeta
	err := s.db.QueryRow(`SELECT kind, description FROM documents WHERE id = ?`, id).Scan(&m.Kind, &m.Description)
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNoWorkspace
	}
	return m, err
}

// AdoptSyncMeta applies what a peer says about document id: a workspace the team shares as a library becomes one here
// (never the other way), and a library takes the description. It reports whether anything changed.
func (s *Store) AdoptSyncMeta(id string, m DocMeta) (bool, error) {
	cur, err := s.SyncMeta(id)
	if err != nil {
		return false, err
	}
	next := cur
	if m.Kind == KindLibrary {
		next.Kind = KindLibrary
	}
	if next.Kind == KindLibrary {
		next.Description = strings.TrimSpace(m.Description)
	}
	if next == cur {
		return false, nil
	}
	if _, err := s.db.Exec(`UPDATE documents SET kind = ?, description = ? WHERE id = ?`, next.Kind, next.Description, id); err != nil {
		return false, err
	}
	var name string
	_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, id).Scan(&name)
	s.logWorkspaceOp("peer:time", "update", id, name, map[string]any{"kind": next.Kind})
	return true, nil
}
