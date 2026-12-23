package server

import (
	"errors"
	"fmt"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var (
	ErrMoveFromLibrary  = errors.New("pages move into a new library from a workspace, not from a library")
	ErrMoveNoPages      = errors.New("no page to move")
	ErrMoveNoComponents = errors.New("the chosen pages have no component to share")
)

// MoveError names what blocks a move to a new library (a page that is not one, a component that uses another library).
type MoveError struct{ Text string }

func (e *MoveError) Error() string { return e.Text }

// LibraryMove is what Move to a new library did: the library and its first version, the components now linked from it,
// and the instances of this workspace that now point to the linked copies.
type LibraryMove struct {
	Library          LibraryInfo `json:"library"`
	Version          int64       `json:"version"`
	WorkspaceID      string      `json:"workspaceId"`
	WorkspaceVersion int64       `json:"workspaceVersion"`
	Pages            []string    `json:"pages"`
	Components       []string    `json:"components"`
	Retargeted       []string    `json:"retargeted"`
	Tokens           []string    `json:"tokens"`
}

type movePlan struct {
	pages      []string
	components []string
	roots      []string
}

// planMove checks the pages and collects the components to share: every component under them, plus the components they
// use from other pages of the workspace (so the library is complete). Components of another library are refused.
func planMove(doc *core.Document, pages []string) (movePlan, error) {
	plan := movePlan{}
	if len(pages) == 0 {
		return plan, ErrMoveNoPages
	}
	seen := map[string]bool{}
	for _, id := range pages {
		n := core.GetNode(doc, id)
		if n == nil || n.Str("type") != "page" {
			return plan, &MoveError{Text: fmt.Sprintf(`"%s" is not a page of this workspace (get_document_outline lists them)`, id)}
		}
		if n.Str("system") != "" {
			return plan, &MoveError{Text: fmt.Sprintf(`page "%s" is a system page and cannot move`, n.Str("name"))}
		}
		if !seen[id] {
			seen[id] = true
			plan.pages = append(plan.pages, id)
		}
	}
	isComponent := func(n *core.Node) bool {
		return core.IsComponent(n) && !n.Has("sourceId") && !isLinkedCopy(n)
	}
	picked := map[string]bool{}
	var add func(id string)
	add = func(id string) {
		if picked[id] {
			return
		}
		picked[id] = true
		plan.components = append(plan.components, id)
		for _, dep := range componentDeps(doc, id) {
			if d := core.GetNode(doc, dep); isComponent(d) {
				add(dep)
			}
		}
	}
	for _, p := range plan.pages {
		for _, nid := range subtree(doc, p) {
			n := core.GetNode(doc, nid)
			if isComponent(n) && !n.Bool("libraryHidden") {
				add(nid)
			}
		}
	}
	if len(plan.components) == 0 {
		return plan, ErrMoveNoComponents
	}
	sp := systemPage(doc)
	for _, id := range plan.components {
		for _, nid := range subtree(doc, id) {
			src := core.GetNode(doc, nid).Str("instanceOf")
			if src != "" && sp != nil && underNode(doc, src, sp.Str("id")) {
				return plan, &MoveError{Text: fmt.Sprintf(`component "%s" uses a component of another library; detach it or move it without that instance`, core.GetNode(doc, id).Str("name"))}
			}
		}
	}
	for _, id := range plan.components {
		nested := false
		for _, other := range plan.components {
			if other != id && underNode(doc, id, other) {
				nested = true
				break
			}
		}
		if !nested {
			plan.roots = append(plan.roots, id)
		}
	}
	return plan, nil
}

// libraryContentOps builds the new library's pages: each chosen page whole, with the same node ids (a component's key is its
// id, so the links stay), then a page "Components" with the components used from other pages and the slot content kept
// outside the chosen pages, and the tokens they use.
func libraryContentOps(lib, ws *core.Document, plan movePlan) []any {
	keep := func(id string) string { return id }
	var ops []any
	cur := lib
	for _, pid := range plan.pages {
		page := core.GetNode(ws, pid)
		more, newID := core.AddPageOps(cur, pid, page.Str("name"), "", "")
		ops = append(ops, more...)
		if r, err := core.ApplyOps(cur, more); err == nil {
			cur = r.Doc
		}
		for _, c := range page.Strings("children") {
			if ch := core.GetNode(ws, c); ch != nil {
				ops = append(ops, jsonv.NewObject("op", "create", "parentId", newID, "node", buildTree(ws, ch, keep, nil)))
			}
		}
	}
	inPages := map[string]bool{}
	for _, p := range plan.pages {
		for _, nid := range subtree(ws, p) {
			inPages[nid] = true
		}
	}
	var extra []string
	for _, id := range plan.roots {
		if !inPages[id] {
			extra = append(extra, id)
		}
	}
	for _, id := range slotContent(ws, plan.roots) {
		if !inPages[id] {
			extra = append(extra, id)
		}
	}
	if len(extra) > 0 {
		more, pageID := core.AddPageOps(cur, "", "Components", "", "")
		ops = append(ops, more...)
		for _, id := range orderCopies(ws, extra) {
			ops = append(ops, jsonv.NewObject("op", "create", "parentId", pageID, "node", buildTree(ws, core.GetNode(ws, id), keep, nil)))
		}
	}
	for _, name := range tokenClosure(ws, append(append([]string{}, plan.components...), slotContent(ws, plan.roots)...)) {
		v, _ := core.Tokens(ws).Get(name)
		op := jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(name, jsonv.Clone(v)))
		if meta := core.TokenMeta(ws); meta != nil && meta.Obj(name) != nil {
			if t, ok := meta.Obj(name).Get("type"); ok {
				op.Set("type", t)
			}
			if c, ok := meta.Obj(name).Get("collection"); ok {
				op.Set("collection", c)
			}
		}
		ops = append(ops, op)
		if modes := core.Modes(ws); modes != nil {
			for _, m := range modes.Keys() {
				if mv, ok := modes.Obj(m).Get(name); ok {
					ops = append(ops, jsonv.NewObject("op", "set_tokens", "mode", m, "tokens", jsonv.NewObject(name, jsonv.Clone(mv))))
				}
			}
		}
	}
	return ops
}

// convertOps turns the workspace's components into instances of their linked copies: every instance that pointed to a moved
// component (or to a component nested in one) points to its copy, with its override paths renamed the same way; then (the
// second list, applied after the first so no instance copy still points to a frame being replaced) each moved component's
// frame is replaced, under the same parent and at the same place, by an instance with the same id.
func convertOps(doc *core.Document, libID string, plan movePlan) ([]any, []any, []string) {
	cid := func(id string) string { return libCopyID(libID, id) }
	moved := map[string]bool{}
	gone := map[string]bool{}
	for _, root := range plan.roots {
		for _, nid := range subtree(doc, root) {
			gone[nid] = true
			if n := core.GetNode(doc, nid); n != nil && n.Bool("component") {
				moved[nid] = true
			}
		}
	}
	sp := systemPage(doc)
	var ops, replace []any
	var retargeted []string
	nodes := core.Nodes(doc)
	for _, id := range nodes.Keys() {
		n := nodes.Obj(id)
		src := n.Str("instanceOf")
		if src == "" || !moved[src] || gone[id] || n.Has("sourceId") || (sp != nil && underNode(doc, id, sp.Str("id"))) {
			continue
		}
		props := jsonv.NewObject("instanceOf", cid(src))
		if o := n.Obj("overrides"); o != nil {
			next := jsonv.NewObject()
			for _, path := range o.Keys() {
				parts := strings.Split(path, "/")
				for i, p := range parts {
					parts[i] = cid(p)
				}
				pv, _ := o.Get(path)
				next.Set(strings.Join(parts, "/"), jsonv.Clone(pv))
			}
			props.Set("overrides", next)
		}
		ops = append(ops, jsonv.NewObject("op", "update", "id", id, "props", props))
		retargeted = append(retargeted, id)
	}
	for _, root := range plan.roots {
		n := core.GetNode(doc, root)
		parent, _ := n.Get("parentId")
		index := 0
		if ps, _ := parent.(string); ps != "" {
			for i, c := range core.GetNode(doc, ps).Strings("children") {
				if c == root {
					index = i
				}
			}
		} else {
			for i, c := range doc.Strings("rootIds") {
				if c == root {
					index = i
				}
			}
		}
		inst := jsonv.NewObject("type", n.Str("type"), "id", root, "instanceOf", cid(root), "name", n.Str("name"), "x", n.Num("x"), "y", n.Num("y"))
		replace = append(replace, jsonv.NewObject("op", "delete", "id", root))
		replace = append(replace, jsonv.NewObject("op", "create", "parentId", parent, "index", float64(index), "node", inst))
	}
	return ops, replace, retargeted
}

// MoveToNewLibrary makes a library from pages of workspace wsID: the pages are copied into it with the same ids, it is
// published as v1, and the workspace loads it and uses the components as linked copies (one undo step there).
// The new library inherits wsID's project by default; use MoveToNewLibraryInFolder to override it (e.g. "" for global).
func (s *Store) MoveToNewLibrary(wsID string, pages []string, name, description, actor string) (LibraryMove, error) {
	return s.MoveToNewLibraryInFolder(wsID, pages, name, description, nil, actor)
}

// MoveToNewLibraryInFolder is MoveToNewLibrary with an optional folder override: nil inherits wsID's project,
// pointing to "" creates a global library, and pointing to wsID's folder scopes it to that project.
func (s *Store) MoveToNewLibraryInFolder(wsID string, pages []string, name, description string, folderID *string, actor string) (LibraryMove, error) {
	if wsID == "" {
		wsID = s.DocID()
	}
	kind, err := s.docKind(wsID)
	if err != nil {
		return LibraryMove{}, err
	}
	if kind == KindLibrary {
		return LibraryMove{}, ErrMoveFromLibrary
	}
	wsFolder, err := s.docFolder(wsID)
	if err != nil {
		return LibraryMove{}, err
	}
	targetFolder := wsFolder
	if folderID != nil {
		targetFolder = strings.TrimSpace(*folderID)
		if targetFolder != "" && targetFolder != wsFolder {
			var n int
			if err := s.db.QueryRow(`SELECT COUNT(*) FROM folders WHERE id = ?`, targetFolder).Scan(&n); err != nil {
				return LibraryMove{}, err
			}
			if n == 0 {
				return LibraryMove{}, ErrNoFolder
			}
			return LibraryMove{}, &MoveError{Text: "the new library is immediately loaded in this workspace, so its project must match this workspace's project or be empty (global)"}
		}
	}
	head, err := s.ReadWorkspace(wsID)
	if err != nil {
		return LibraryMove{}, err
	}
	plan, err := planMove(head.Doc, pages)
	if err != nil {
		return LibraryMove{}, err
	}
	info, err := s.CreateLibraryInFolder(name, description, targetFolder, actor)
	if err != nil {
		return LibraryMove{}, err
	}
	out := LibraryMove{WorkspaceID: wsID, Pages: plan.pages, Components: plan.components}
	undo := func(cause error) (LibraryMove, error) {
		_, _ = s.DeleteWorkspace(info.ID, actor)
		return LibraryMove{}, cause
	}
	lib, err := s.ReadWorkspace(info.ID)
	if err != nil {
		return undo(err)
	}
	ops := libraryContentOps(lib.Doc, head.Doc, plan)
	for _, r := range lib.Doc.Strings("rootIds") {
		if n := core.GetNode(lib.Doc, r); n != nil && n.Str("type") == "page" && len(n.Strings("children")) == 0 {
			ops = append(ops, jsonv.NewObject("op", "delete", "id", r))
		}
	}
	if _, _, err := s.applyIn(info.ID, ops, actor, "move pages from "+head.Name, "", true); err != nil {
		return undo(fmt.Errorf("building the library: %w", err))
	}
	pub, err := s.PublishLibrary(info.ID, "Moved from "+head.Name+".", actor, false)
	if err != nil {
		return undo(err)
	}
	bring, err := s.bringComponents(wsID, info.ID, plan.roots, ConflictKeepLocal)
	if err != nil {
		return undo(err)
	}
	retarget, replace, retargeted := convertOps(bring.Doc, info.ID, plan)
	first := append(bring.Ops, retarget...)
	if r, err := core.ApplyOps(head.Doc, first); err != nil {
		return undo(fmt.Errorf("linking the workspace to the library: %w", err))
	} else if _, err := core.ApplyOps(r.Doc, replace); err != nil {
		return undo(fmt.Errorf("turning the components into instances: %w", err))
	}
	step := "move to new library " + info.Name
	if _, _, err := s.applyIn(wsID, first, actor, step, step, true); err != nil {
		return undo(fmt.Errorf("linking the workspace to the library: %w", err))
	}
	_, ws, err := s.applyIn(wsID, replace, actor, step, step, true)
	if err != nil {
		return out, fmt.Errorf("turning the components into instances (the instances already point to the library; undo reverts it): %w", err)
	}
	if err := s.markLoaded(wsID, info.ID, pub.Version); err != nil {
		return out, err
	}
	if out.Library, err = s.LibraryInfo(info.ID, wsID); err != nil {
		return out, err
	}
	out.Version = pub.Version
	out.WorkspaceVersion = ws.Version
	out.Retargeted = append([]string{}, retargeted...)
	out.Tokens = append([]string{}, bring.Tokens...)
	return out, nil
}
