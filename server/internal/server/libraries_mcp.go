package server

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

// libraryError is the agent-facing text of a library error that still unwraps to its cause, so HTTP can map it to a status.
type libraryError struct {
	text  string
	cause error
}

func (e *libraryError) Error() string { return e.text }
func (e *libraryError) Unwrap() error { return e.cause }

func libraryMCPError(id string, err error) error {
	var text string
	switch {
	case errors.Is(err, ErrNoWorkspace):
		text = fmt.Sprintf(`library "%s" does not exist (see list_libraries)`, id)
	case errors.Is(err, ErrNotLibrary):
		text = fmt.Sprintf(`"%s" is a workspace, not a library (see list_libraries)`, id)
	case errors.Is(err, ErrNoSharedComponent):
		text = fmt.Sprintf(`library "%s" has no shared component yet: draw a frame in it and mark it with component: true via update_nodes (workspaceId: "%s"); frames with libraryHidden: true stay private`, id, id)
	case errors.Is(err, ErrNotLoaded):
		text = fmt.Sprintf(`library "%s" is not loaded in this workspace: manage_library (action "load") or create_instance with libraryId load it`, id)
	case errors.Is(err, ErrNeverPublished):
		text = fmt.Sprintf(`library "%s" has no published version yet: publish_library first`, id)
	case errors.Is(err, ErrLoadItself):
		text = fmt.Sprintf(`"%s" is the library itself: its components are used directly (create_instance without libraryId)`, id)
	case errors.Is(err, ErrNoLibraryUpdate):
		text = fmt.Sprintf(`this workspace already uses that version of library "%s" (list_libraries with includeUpdates: true lists newer ones)`, id)
	case errors.Is(err, ErrUnloadToken):
		text = fmt.Sprintf(`%v: call manage_library (action "unload") without confirmToken to get a new one`, err)
	case errors.Is(err, ErrNoComponent):
		text = fmt.Sprintf(`%v: search_components lists the keys of library "%s"`, err, id)
	case errors.Is(err, ErrNothingToPublish):
		text = fmt.Sprintf(`library "%s": %v; publish_library with dryRun: true shows what would go out`, id, err)
	case errors.Is(err, ErrLibraryOutOfScope):
		text = fmt.Sprintf(`%v: move the library or workspace to the same project, or remove the library from its project with manage_library (action "move", folderId: null)`, err)
	default:
		return err
	}
	return &libraryError{text: text, cause: err}
}

// movePages takes page links as well as ids; a link also names the workspace when fromWorkspace is empty.
func movePages(from string, pages []string) (string, []string) {
	out := make([]string, 0, len(pages))
	for _, p := range pages {
		if l, ok := ParseNodeLink(p); ok {
			if from == "" {
				from = l.WorkspaceID
			}
			if l.Page != "" {
				out = append(out, l.Page)
			}
			continue
		}
		out = append(out, p)
	}
	return from, out
}

func moveMCPError(from string, err error) error {
	var mv *MoveError
	switch {
	case errors.As(err, &mv):
		return err
	case errors.Is(err, ErrNoWorkspace):
		return &libraryError{text: fmt.Sprintf(`workspace "%s" does not exist (see list_workspaces)`, from), cause: err}
	case errors.Is(err, ErrMoveFromLibrary), errors.Is(err, ErrMoveNoPages):
		return err
	case errors.Is(err, ErrMoveNoComponents):
		return &libraryError{text: "the chosen pages have no component to share: mark frames with component: true via update_nodes first", cause: err}
	}
	return err
}

func (m *MCP) addLibraryTools(add func(name string, schema *z.ObjectSchema, h func(ctx context.Context, args *jsonv.Object) (ToolResult, error))) {
	store := m.store
	add("create_library", z.Object(
		z.Field{Name: "name", Schema: z.String().Max(120)},
		z.Field{Name: "description", Schema: z.Optional(z.String().Max(2000))},
		z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
		z.Field{Name: "fromWorkspace", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "pages", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(50))},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		var folderPtr *string
		if a.Has("folderId") {
			f := ""
			if v, ok := a.Get("folderId"); ok && v != nil {
				if s, ok := v.(string); ok {
					f = s
				}
			}
			folderPtr = &f
		}
		if a.Has("fromWorkspace") || a.Has("pages") {
			from, pages := movePages(a.Str("fromWorkspace"), a.Strings("pages"))
			if from == "" || len(pages) == 0 {
				return nil, errors.New("move to a new library needs both fromWorkspace and pages (page ids or page links)")
			}
			mv, err := store.MoveToNewLibraryInFolder(from, pages, a.Str("name"), a.Str("description"), folderPtr, m.actorName())
			if err != nil {
				if errors.Is(err, ErrNoFolder) && folderPtr != nil {
					return nil, fmt.Errorf(`folder "%s" does not exist (see list_workspaces)`, strings.TrimSpace(*folderPtr))
				}
				return nil, moveMCPError(from, err)
			}
			out := jsonv.NewObject("library", jsonv.FromGo(mv.Library), "move", jsonv.NewObject(
				"version", float64(mv.Version), "workspaceId", mv.WorkspaceID, "workspaceVersion", float64(mv.WorkspaceVersion),
				"pages", jsonv.FromGo(mv.Pages), "components", jsonv.FromGo(mv.Components), "retargeted", jsonv.FromGo(mv.Retargeted), "tokens", jsonv.FromGo(mv.Tokens)))
			if len(mv.Pages) > 0 {
				out.Set("pageId", mv.Pages[0])
			}
			return jsonResult(out), nil
		}
		folderID := ""
		if folderPtr != nil {
			folderID = *folderPtr
		}
		info, err := store.CreateLibraryInFolder(a.Str("name"), a.Str("description"), folderID, m.actorName())
		if err != nil {
			if errors.Is(err, ErrNoFolder) {
				return nil, fmt.Errorf(`folder "%s" does not exist (see list_workspaces)`, strings.TrimSpace(folderID))
			}
			return nil, err
		}
		head, err := store.ReadWorkspace(info.ID)
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject("library", jsonv.FromGo(info))
		if pages := head.Doc.Strings("rootIds"); len(pages) > 0 {
			out.Set("pageId", pages[0])
		}
		return jsonResult(out), nil
	})
	add("list_libraries", z.Object(
		z.Field{Name: "query", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "includeArchived", Schema: z.Optional(z.Bool())},
		z.Field{Name: "includeUpdates", Schema: z.Optional(z.Bool())},
		z.Field{Name: "all", Schema: z.Optional(z.Bool())},
		z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
		z.Field{Name: "limit", Schema: z.Optional(z.Int().Min(1).Max(200))},
		cursorField(),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ws := a.Str("workspaceId")
		if ws == "" {
			ws = store.DocID()
		}
		hasFolder := a.Has("folderId")
		filterFolder := ""
		if hasFolder {
			if v, ok := a.Get("folderId"); ok && v != nil {
				if s, ok := v.(string); ok {
					filterFolder = strings.TrimSpace(s)
				}
			}
		}
		var libs []LibraryInfo
		var err error
		if a.Bool("all") || hasFolder {
			libs, err = store.ListLibrariesAll(ws, a.Bool("includeArchived"))
		} else {
			libs, err = store.ListLibraries(ws, a.Bool("includeArchived"))
		}
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(ws)
			}
			return nil, err
		}
		if hasFolder {
			kept := libs[:0]
			for _, l := range libs {
				if l.FolderID == filterFolder {
					kept = append(kept, l)
				}
			}
			libs = kept
		}
		if q := searchText(a.Str("query")); q != "" {
			kept := libs[:0]
			for _, l := range libs {
				if containsAll(searchText(l.Name+" "+l.Description), q) {
					kept = append(kept, l)
				}
			}
			libs = kept
		}
		qHash := CursorQueryHash("list_libraries", ws, a.Str("query"), fmt.Sprint(a.Bool("includeArchived")), fmt.Sprint(a.Bool("all")), fmt.Sprint(hasFolder), filterFolder)
		limit := 0
		if a.Has("limit") {
			limit = int(a.Num("limit"))
		} else if a.Has("cursor") {
			limit = 50
		}
		page, nextCursor, err := paginateSlice(libs, a.Str("cursor"), qHash, limit)
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject("workspaceId", ws, "libraries", jsonv.FromGo(page))
		setNextCursor(out, nextCursor)
		if a.Bool("includeUpdates") {
			ups, err := store.LibraryUpdates(a.Str("workspaceId"))
			if err != nil {
				if errors.Is(err, ErrNoWorkspace) {
					return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
				}
				return nil, err
			}
			if ups == nil {
				ups = []LibraryUpdate{}
			}
			out.Set("updates", jsonv.FromGo(ups))
		}
		return jsonResult(out), nil
	})
	add("publish_library", z.Object(
		z.Field{Name: "libraryId", Schema: z.String().Min(1)},
		z.Field{Name: "notes", Schema: z.Optional(z.String().Max(4000))},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id := a.Str("libraryId")
		res, err := store.PublishLibrary(id, a.Str("notes"), m.actorName(), a.Bool("dryRun"))
		if err != nil {
			return nil, libraryMCPError(id, err)
		}
		return jsonResult(jsonv.FromGo(res)), nil
	})
	add("search_components", z.Object(
		z.Field{Name: "query", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "libraryIds", Schema: z.Optional(z.Array(z.String().Min(1)).Max(20))},
		z.Field{Name: "includeLocal", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(100), 20.0)},
		cursorField(),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		limit := int(a.Num("limit"))
		qHash := CursorQueryHash("search_components", a.Str("workspaceId"), a.Str("query"), strings.Join(a.Strings("libraryIds"), ","), fmt.Sprint(a.Bool("includeLocal")))
		offset, err := decodePageOffset(a.Str("cursor"), qHash)
		if err != nil {
			return nil, err
		}
		fetchLimit := offset + limit + 1
		hits, err := store.SearchComponents(ComponentSearch{
			Query: a.Str("query"), LibraryIDs: a.Strings("libraryIds"), IncludeLocal: a.Bool("includeLocal"),
			WorkspaceID: a.Str("workspaceId"), Limit: fetchLimit,
		})
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		if offset > len(hits) {
			return nil, InvalidCursorError("cursor offset exceeds matching components")
		}
		nextCursor := ""
		end := offset + limit
		if len(hits) > end {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		} else {
			end = len(hits)
		}
		out := jsonv.NewObject("components", jsonv.FromGo(hits[offset:end]))
		setNextCursor(out, nextCursor)
		return jsonResult(out), nil
	})
	add("get_component", z.Object(
		z.Field{Name: "libraryId", Schema: z.String().Min(1)},
		z.Field{Name: "key", Schema: z.String().Min(1)},
		z.Field{Name: "version", Schema: z.Optional(z.Int().Min(1))},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id, key := a.Str("libraryId"), a.Str("key")
		d, err := store.GetComponent(id, key, int64(a.Num("version")))
		if errors.Is(err, ErrNoComponent) {
			return nil, fmt.Errorf(`component "%s" is not in library "%s": search_components lists the keys`, key, id)
		}
		if err != nil {
			return nil, libraryMCPError(id, err)
		}
		return jsonResult(jsonv.FromGo(d)), nil
	})
}

func (m *MCP) addLibraryLoadTools(add func(name string, schema *z.ObjectSchema, h func(ctx context.Context, args *jsonv.Object) (ToolResult, error))) {
	store := m.store
	add("manage_library", z.Object(
		z.Field{Name: "action", Schema: z.Enum("load", "update", "unload", "move", "favorite", "unfavorite")},
		z.Field{Name: "libraryId", Schema: z.String().Min(1)},
		z.Field{Name: "version", Schema: z.Optional(z.Int().Min(1))},
		z.Field{Name: "onConflict", Schema: z.Optional(z.Enum(ConflictPrefix, ConflictKeepLocal))},
		z.Field{Name: "skip", Schema: z.Optional(z.Bool())},
		z.Field{Name: "confirmToken", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id := a.Str("libraryId")
		switch a.Str("action") {
		case "load":
			if a.Has("skip") || a.Has("confirmToken") || a.Has("folderId") {
				return nil, errors.New(`action "load" does not take skip, confirmToken, or folderId`)
			}
			res, err := store.LoadLibrary(a.Str("workspaceId"), id, int64(a.Num("version")), a.Str("onConflict"), false)
			if err != nil {
				return nil, libraryMCPError(id, err)
			}
			if res.Conflicts == nil {
				res.Conflicts = []TokenConflict{}
			}
			return jsonResult(jsonv.FromGo(res)), nil
		case "update":
			if a.Has("confirmToken") || a.Has("folderId") {
				return nil, errors.New(`action "update" does not take confirmToken or folderId`)
			}
			res, head, err := store.UpdateLibrary(a.Str("workspaceId"), id, int64(a.Num("version")), a.Bool("skip"), a.Str("onConflict"), m.actorName())
			if err != nil {
				return nil, libraryMCPError(id, err)
			}
			out := jsonv.FromGo(res).(*jsonv.Object)
			out.Set("workspaceId", head.ID)
			out.Set("workspaceVersion", float64(head.Version))
			return jsonResult(out), nil
		case "unload":
			if a.Has("version") || a.Has("onConflict") || a.Has("skip") || a.Has("folderId") {
				return nil, errors.New(`action "unload" does not take version, onConflict, skip, or folderId`)
			}
			res, err := store.UnloadLibrary(a.Str("workspaceId"), id, a.Str("confirmToken"), m.actorName())
			if err != nil {
				return nil, libraryMCPError(id, err)
			}
			out := jsonv.FromGo(res).(*jsonv.Object)
			if !res.Unloaded {
				out.Set("next", fmt.Sprintf(`call manage_library (action "unload") again with confirmToken within %ds: %d instance(s) become plain frames and %d linked component(s) leave this workspace`, res.ExpiresInMs/1000, res.Instances, res.Copies))
			}
			return jsonResult(out), nil
		case "move":
			if a.Has("version") || a.Has("onConflict") || a.Has("skip") || a.Has("confirmToken") {
				return nil, errors.New(`action "move" does not take version, onConflict, skip, or confirmToken`)
			}
			if err := store.requireLibrary(id); err != nil {
				return nil, libraryMCPError(id, err)
			}
			folderID := ""
			if v, ok := a.Get("folderId"); ok && v != nil {
				s, ok := v.(string)
				if !ok {
					return nil, errors.New("folderId must be a string or null")
				}
				folderID = s
			}
			if _, err := store.MoveWorkspace(id, folderID, m.actorName()); err != nil {
				if errors.Is(err, ErrNoFolder) {
					return nil, fmt.Errorf(`folder "%s" does not exist (see list_workspaces)`, strings.TrimSpace(folderID))
				}
				return nil, libraryMCPError(id, err)
			}
			info, err := store.LibraryInfo(id, a.Str("workspaceId"))
			if err != nil {
				return nil, libraryMCPError(id, err)
			}
			return jsonResult(jsonv.NewObject("action", "move", "libraryId", info.ID, "folderId", info.FolderID, "library", jsonv.FromGo(info))), nil
		case "favorite", "unfavorite":
			if a.Has("version") || a.Has("onConflict") || a.Has("skip") || a.Has("confirmToken") || a.Has("folderId") {
				return nil, fmt.Errorf(`action %q does not take version, onConflict, skip, confirmToken, or folderId`, a.Str("action"))
			}
			info, err := store.SetLibraryFavorited(id, a.Str("action") == "favorite", a.Str("workspaceId"), m.actorName())
			if err != nil {
				return nil, libraryMCPError(id, err)
			}
			return jsonResult(jsonv.NewObject(
				"action", a.Str("action"),
				"libraryId", info.ID,
				"favorited", info.Favorited,
				"library", jsonv.FromGo(info),
			)), nil
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})
}

func containsAll(hay, words string) bool {
	for w := range strings.FieldsSeq(words) {
		if !strings.Contains(hay, w) {
			return false
		}
	}
	return true
}
