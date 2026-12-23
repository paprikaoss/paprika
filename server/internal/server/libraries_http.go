package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var newLibraryBody = z.Object(
	z.Field{Name: "name", Schema: z.Optional(z.String().Max(120))},
	z.Field{Name: "description", Schema: z.Optional(z.String().Max(2000))},
	z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
	z.Field{Name: "fromWorkspace", Schema: z.Optional(z.String().Min(1))},
	z.Field{Name: "pages", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(50))},
)

var loadLibraryBody = z.Object(
	z.Field{Name: "workspaceId", Schema: z.String().Min(1)},
	z.Field{Name: "onConflict", Schema: z.Optional(z.Enum(ConflictPrefix, ConflictKeepLocal))},
)

var newInstanceBody = z.Object(
	z.Field{Name: "componentId", Schema: z.String().Min(1)},
	z.Field{Name: "libraryId", Schema: z.Optional(z.String().Min(1))},
	z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
	z.Field{Name: "x", Schema: z.Optional(z.Number())},
	z.Field{Name: "y", Schema: z.Optional(z.Number())},
)

var updateLibraryBody = z.Object(
	z.Field{Name: "version", Schema: z.Optional(z.Int().Min(1))},
	z.Field{Name: "skip", Schema: z.Optional(z.Bool())},
)

// libraryUpdateView is a LibraryUpdate with the overrides that accepting its latest version would drop (the dialog's warning).
type libraryUpdateView struct {
	LibraryUpdate
	LostOverrides []LostOverride `json:"lostOverrides"`
}

var publishLibraryBody = z.Object(
	z.Field{Name: "notes", Schema: z.Optional(z.String().Max(500))},
)

func libraryHTTPError(c *gin.Context, id string, err error) {
	switch {
	case errors.Is(err, ErrNoWorkspace):
		send(c.Writer, 404, errBody(`library "`+id+`" does not exist`), "")
	case errors.Is(err, ErrNoFolder):
		send(c.Writer, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrNotLibrary):
		send(c.Writer, 400, errBody(`"`+id+`" is a workspace, not a library`), "")
	case errors.Is(err, ErrNoSharedComponent), errors.Is(err, ErrNothingToPublish), errors.Is(err, ErrNeverPublished), errors.Is(err, ErrLoadItself):
		send(c.Writer, 409, errBody(err.Error()), "")
	case errors.Is(err, ErrReadOnly), errors.Is(err, ErrLibraryOutOfScope):
		send(c.Writer, 403, errBody(err.Error()), "")
	default:
		send(c.Writer, 500, errBody(err.Error()), "")
	}
}

func registerLibraryRoutes(engine *gin.Engine, store *Store) {
	engine.Any("/api/libraries", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			q := c.Request.URL.Query()
			include := q.Get("includeArchived") == "1" || q.Get("includeArchived") == "true"
			ws := q.Get("workspaceId")
			var err error
			if ws != "" {
				_, err = store.docKind(ws)
			}
			var libs []LibraryInfo
			if err == nil {
				libs, err = store.ListLibraries(ws, include)
			}
			if errors.Is(err, ErrNoWorkspace) {
				send(c.Writer, 404, errBody(`workspace "`+ws+`" does not exist`), "")
				return
			}
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			if libs == nil {
				libs = []LibraryInfo{}
			}
			send(c.Writer, 200, jsonv.NewObject("libraries", jsonv.FromGo(libs)), "")
		case http.MethodPost:
			parsed, ok := parseJSON(c, newLibraryBody)
			if !ok {
				return
			}
			var folderPtr *string
			if parsed.Has("folderId") {
				f := ""
				if v, ok := parsed.Get("folderId"); ok && v != nil {
					if s, ok := v.(string); ok {
						f = s
					}
				}
				folderPtr = &f
			}
			if from := parsed.Str("fromWorkspace"); from != "" {
				mv, err := store.MoveToNewLibraryInFolder(from, parsed.Strings("pages"), parsed.Str("name"), parsed.Str("description"), folderPtr, "user")
				var refused *MoveError
				switch {
				case errors.Is(err, ErrNoWorkspace):
					send(c.Writer, 404, errBody(`workspace "`+from+`" does not exist`), "")
				case errors.Is(err, ErrNoFolder):
					send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(*folderPtr)+`" does not exist`), "")
				case errors.As(err, &refused), errors.Is(err, ErrMoveNoPages), errors.Is(err, ErrMoveNoComponents), errors.Is(err, ErrMoveFromLibrary):
					send(c.Writer, 422, errBody(err.Error()), "")
				case err != nil:
					send(c.Writer, 500, errBody(err.Error()), "")
				default:
					send(c.Writer, 201, jsonv.NewObject("library", jsonv.FromGo(mv.Library), "move", jsonv.FromGo(mv)), "")
				}
				return
			}
			folderID := ""
			if folderPtr != nil {
				folderID = *folderPtr
			}
			info, err := store.CreateLibraryInFolder(parsed.Str("name"), parsed.Str("description"), folderID, "user")
			if errors.Is(err, ErrNoFolder) {
				send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(folderID)+`" does not exist`), "")
				return
			}
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			send(c.Writer, 201, jsonv.NewObject("library", jsonv.FromGo(info)), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
	engine.POST("/api/libraries/:id/folder", func(c *gin.Context) {
		id := c.Param("id")
		if err := store.requireLibrary(id); err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		parsed, ok := parseJSON(c, moveFolderBody)
		if !ok {
			return
		}
		folderID := ""
		if v, ok := parsed.Get("folderId"); ok && v != nil {
			s, ok := v.(string)
			if !ok {
				send(c.Writer, 400, errBody("folderId must be a string or null"), "")
				return
			}
			folderID = s
		}
		if _, err := store.MoveWorkspace(id, folderID, "user"); err != nil {
			if errors.Is(err, ErrNoFolder) {
				send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(folderID)+`" does not exist`), "")
				return
			}
			libraryHTTPError(c, id, err)
			return
		}
		info, err := store.LibraryInfo(id, "")
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("library", jsonv.FromGo(info)), "")
	})
	engine.GET("/api/libraries/:id/publish", func(c *gin.Context) {
		id := c.Param("id")
		out, err := store.PublishLibrary(id, "", "user", true)
		if errors.Is(err, ErrNoSharedComponent) {
			send(c.Writer, 200, jsonv.NewObject("publish", jsonv.FromGo(LibraryPublish{LibraryID: id, DryRun: true, Summary: emptySummary()}), "ready", false), "")
			return
		}
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("publish", jsonv.FromGo(out), "ready", true), "")
	})
	engine.GET("/api/libraries/:id/load", func(c *gin.Context) {
		id := c.Param("id")
		out, err := store.LoadLibrary(c.Query("workspaceId"), id, 0, "", true)
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, loadBody(out), "")
	})
	engine.POST("/api/libraries/:id/load", func(c *gin.Context) {
		id := c.Param("id")
		parsed, ok := parseJSON(c, loadLibraryBody)
		if !ok {
			return
		}
		out, err := store.LoadLibrary(parsed.Str("workspaceId"), id, 0, parsed.Str("onConflict"), false)
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, loadBody(out), "")
	})
	engine.GET("/api/components", func(c *gin.Context) {
		ws := c.Query("workspaceId")
		if ws == "" {
			ws = store.DocID()
		}
		if _, err := store.docKind(ws); err != nil {
			libraryHTTPError(c, ws, err)
			return
		}
		limit, _ := strconv.Atoi(c.Query("limit"))
		hits, err := store.SearchComponents(ComponentSearch{Query: c.Query("q"), IncludeLocal: true, WorkspaceID: ws, Limit: limit})
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("components", jsonv.FromGo(hits)), "")
	})
	engine.POST("/api/workspaces/:id/instances", func(c *gin.Context) {
		ws := c.Param("id")
		parsed, ok := parseJSON(c, newInstanceBody)
		if !ok {
			return
		}
		if _, err := store.docKind(ws); err != nil {
			libraryHTTPError(c, ws, err)
			return
		}
		parsed.Set("workspaceId", ws)
		res, err := NewMCP(store, "user", nil).runTool(c.Request.Context(), "create_instance", parsed)
		if err != nil {
			if lib := parsed.Str("libraryId"); lib != "" {
				err = libraryMCPError(lib, err)
			}
			if errors.Is(err, ErrReadOnly) || errors.Is(err, ErrLibraryOutOfScope) {
				send(c.Writer, 403, errBody(err.Error()), "")
				return
			}
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 201, jsonv.NewObject("instance", res.Obj("structuredContent")), "")
	})
	engine.GET("/api/workspaces/:id/library-updates", func(c *gin.Context) {
		ws := c.Param("id")
		if _, err := store.docKind(ws); err != nil {
			libraryHTTPError(c, ws, err)
			return
		}
		ups, err := store.LibraryUpdates(ws)
		if err != nil {
			libraryHTTPError(c, ws, err)
			return
		}
		out := make([]libraryUpdateView, 0, len(ups))
		for _, u := range ups {
			view := libraryUpdateView{LibraryUpdate: u, LostOverrides: []LostOverride{}}
			if u.Latest > u.Current {
				if plan, err := store.planLibraryUpdate(ws, u.LibraryID, u.Latest, store.loadConflictPolicy(ws, u.LibraryID)); err == nil {
					view.LostOverrides = plan.Lost
				}
			}
			out = append(out, view)
		}
		send(c.Writer, 200, jsonv.NewObject("libraries", jsonv.FromGo(out)), "")
	})
	engine.POST("/api/workspaces/:id/library-updates/:libraryId", func(c *gin.Context) {
		ws, lib := c.Param("id"), c.Param("libraryId")
		parsed, ok := parseJSON(c, updateLibraryBody)
		if !ok {
			return
		}
		if _, err := store.docKind(ws); err != nil {
			libraryHTTPError(c, ws, err)
			return
		}
		parsed.Set("action", "update")
		parsed.Set("workspaceId", ws)
		parsed.Set("libraryId", lib)
		res, err := NewMCP(store, "user", nil).runTool(c.Request.Context(), "manage_library", parsed)
		if err != nil {
			status := 422
			switch {
			case errors.Is(err, ErrReadOnly):
				status = 403
			case errors.Is(err, ErrNoWorkspace):
				status = 404
			case errors.Is(err, ErrNotLoaded), errors.Is(err, ErrNoLibraryUpdate), errors.Is(err, ErrNeverPublished):
				status = 409
			}
			send(c.Writer, status, errBody(libraryMCPError(lib, err).Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("update", res.Obj("structuredContent")), "")
	})
	engine.POST("/api/libraries/:id/publish", func(c *gin.Context) {
		id := c.Param("id")
		parsed, ok := parseJSON(c, publishLibraryBody)
		if !ok {
			return
		}
		out, err := store.PublishLibrary(id, parsed.Str("notes"), "user", false)
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("publish", jsonv.FromGo(out)), "")
	})
	engine.Any("/api/libraries/:id/favorite", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost && c.Request.Method != http.MethodDelete {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		favorited := c.Request.Method != http.MethodDelete
		if c.Request.Method == http.MethodPost {
			parsed, present, ok := readJSON(c)
			if !ok {
				return
			}
			if present {
				obj, ok := parsed.(*jsonv.Object)
				if !ok {
					send(c.Writer, 400, errBody("body must be a JSON object"), "")
					return
				}
				if v, has := obj.Get("favorited"); has {
					b, ok := v.(bool)
					if !ok {
						send(c.Writer, 400, errBody("favorited must be a boolean"), "")
						return
					}
					favorited = b
				}
			}
		}
		id := c.Param("id")
		info, err := store.SetLibraryFavorited(id, favorited, c.Query("workspaceId"), "user")
		if err != nil {
			libraryHTTPError(c, id, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("library", jsonv.FromGo(info)), "")
	})
}

func emptySummary() LibrarySummary {
	return LibrarySummary{Added: []ComponentChange{}, Changed: []ComponentChange{}, Removed: []ComponentChange{}, TokensChanged: []string{}}
}

func loadBody(out LibraryLoad) *jsonv.Object {
	if out.Conflicts == nil {
		out.Conflicts = []TokenConflict{}
	}
	return jsonv.NewObject("load", jsonv.FromGo(out))
}
