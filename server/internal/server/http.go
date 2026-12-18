package server

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/vision"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

type HTTPOptions struct {
	Host        string
	Port        int
	WebRoot     string
	Log         func(string)
	Shot        Screenshotter
	Team        TeamRoutes
	AccessToken string
	Login       *LoginOptions
	Updates     *UpdateChecker
	Backup      BackupStatus
}

type BackupStatus interface {
	BackupStatus() any
	BackupNow() (any, error)
}

type TeamRoutes interface {
	Routes(r gin.IRoutes)
	Recent() []string
	OnMessage(fn func(string)) func()
}

var mimeTypes = map[string]string{
	".html":  "text/html; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".svg":   "image/svg+xml",
	".png":   "image/png",
	".ico":   "image/x-icon",
	".json":  "application/json",
	".woff2": "font/woff2",
	".wasm":  "application/wasm",
}

const (
	maxBody    = 8 * 1024 * 1024
	maxWSConns = 64
)

func isLoopbackHost(h string) bool { return h == "127.0.0.1" || h == "localhost" || h == "::1" }

func AllowedRequest(r *http.Request, bindHost string, port int) bool {
	p := strconv.Itoa(port)
	allowed := map[string]bool{"127.0.0.1:" + p: true, "localhost:" + p: true, "[::1]:" + p: true}
	if !isLoopbackHost(bindHost) {
		allowed[net.JoinHostPort(bindHost, p)] = true
	}
	if r.Host == "" || !allowed[r.Host] {
		return false
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || !allowed[u.Host] {
			return false
		}
	}
	return true
}

type httpError struct {
	status int
	msg    string
}

func (e *httpError) Error() string { return e.msg }

func readBody(r *http.Request) (any, bool, error) {
	data, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil {
		return nil, false, err
	}
	if len(data) > maxBody {
		return nil, false, &httpError{413, "body exceeds 8 MiB"}
	}
	if len(data) == 0 {
		return nil, false, nil
	}
	v, err := jsonv.Parse(data)
	if err != nil {
		return nil, false, &httpError{400, "invalid JSON"}
	}
	return v, true, nil
}

func readJSON(c *gin.Context) (any, bool, bool) {
	body, present, err := readBody(c.Request)
	if err == nil {
		return body, present, true
	}
	if he, ok := errors.AsType[*httpError](err); ok {
		send(c.Writer, he.status, errBody(he.msg), "")
		return nil, false, false
	}
	send(c.Writer, 500, errBody("internal server error"), "")
	return nil, false, false
}

func parseJSON(c *gin.Context, schema z.Schema) (*jsonv.Object, bool) {
	body, present, ok := readJSON(c)
	if !ok {
		return nil, false
	}
	if !present {
		body = jsonv.NewObject()
	}
	parsed, err := z.Parse(schema, body)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return nil, false
	}
	return parsed.(*jsonv.Object), true
}

func send(w http.ResponseWriter, status int, body any, contentType string) {
	if contentType == "" {
		contentType = "application/json"
	}
	h := w.Header()
	h.Set("content-type", contentType)
	h.Set("cache-control", "no-store")
	h.Set("x-content-type-options", "nosniff")
	w.WriteHeader(status)
	switch b := body.(type) {
	case string:
		io.WriteString(w, b)
	case []byte:
		w.Write(b)
	default:
		io.WriteString(w, jsonv.Stringify(jsonv.FromGo(body), ""))
	}
}

func errBody(msg string) *jsonv.Object { return jsonv.NewObject("error", msg) }

func readWorkspaceDoc(c *gin.Context, store *Store) (*core.Document, bool) {
	id := strings.TrimSpace(c.Query("workspaceId"))
	head, err := store.ReadWorkspace(id)
	if errors.Is(err, ErrNoWorkspace) {
		send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
		return nil, false
	}
	if _, ok := errors.AsType[*InvalidDocumentError](err); ok {
		send(c.Writer, 422, errBody(err.Error()), "")
		return nil, false
	}
	if err != nil {
		send(c.Writer, 500, errBody(err.Error()), "")
		return nil, false
	}
	return head.Doc, true
}

func postWorkspace(c *gin.Context, store *Store, run func(id, actor string) (WorkspaceInfo, error)) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	id := c.Param("id")
	info, err := run(id, "user")
	if err == nil {
		send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID()), "")
		return
	}
	code, msg := 500, err.Error()
	if errors.Is(err, ErrNoWorkspace) {
		code, msg = 404, `workspace "`+id+`" does not exist`
	} else if errors.Is(err, ErrArchiveOnly) {
		code, msg = 409, "cannot archive the only workspace"
	}
	send(c.Writer, code, errBody(msg), "")
}

var clientMessage = z.DiscriminatedUnion("type",
	z.Option("ops", z.Object(
		z.Field{Name: "type", Schema: z.Literal("ops")},
		z.Field{Name: "ops", Schema: z.Array(core.OpSchema).Min(1)},
		z.Field{Name: "label", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "reqId", Schema: z.Optional(z.String())},
	)),
	z.Option("undo", z.Object(z.Field{Name: "type", Schema: z.Literal("undo")}, z.Field{Name: "reqId", Schema: z.Optional(z.String())},
		z.Field{Name: "mode", Schema: z.Optional(z.Enum("own", "step"))}, z.Field{Name: "step", Schema: z.Optional(z.Int())})),
	z.Option("redo", z.Object(z.Field{Name: "type", Schema: z.Literal("redo")}, z.Field{Name: "reqId", Schema: z.Optional(z.String())},
		z.Field{Name: "mode", Schema: z.Optional(z.Enum("own", "step"))}, z.Field{Name: "step", Schema: z.Optional(z.Int())})),
	z.Option("view", z.Object(
		z.Field{Name: "type", Schema: z.Literal("view")},
		z.Field{Name: "workspaceId", Schema: z.Optional(z.String().Max(64))},
		z.Field{Name: "pageId", Schema: z.Optional(z.String().Max(64))},
		z.Field{Name: "since", Schema: z.Optional(z.Int().Min(0))},
		z.Field{Name: "epoch", Schema: z.Optional(z.Number())},
		z.Field{Name: "cachedPages", Schema: z.Optional(z.Array(z.String().Max(64)).Max(4096))},
		z.Field{Name: "reqId", Schema: z.Optional(z.String())},
	)),
	z.Option("hello", z.Object(
		z.Field{Name: "type", Schema: z.Literal("hello")},
		z.Field{Name: "renderer", Schema: z.Optional(z.Enum("dom", "wasm"))},
		z.Field{Name: "pages", Schema: z.Optional(z.Bool())},
		z.Field{Name: "reqId", Schema: z.Optional(z.String())},
	)),
	z.Option("page", z.Object(
		z.Field{Name: "type", Schema: z.Literal("page")},
		z.Field{Name: "pageId", Schema: z.Optional(z.String().Max(64))},
		z.Field{Name: "nodeId", Schema: z.Optional(z.String().Max(64))},
		z.Field{Name: "reqId", Schema: z.Optional(z.String())},
	)),
	z.Option("chat_typing", z.Object(
		z.Field{Name: "type", Schema: z.Literal("chat_typing")},
		z.Field{Name: "typing", Schema: z.Bool()},
		z.Field{Name: "workspaceId", Schema: z.Optional(z.String().Max(64))},
	)),
)

var apiOpsBody = z.Object(
	z.Field{Name: "ops", Schema: z.Array(core.OpSchema).Min(1)},
	z.Field{Name: "label", Schema: z.Optional(z.String())},
	z.Field{Name: "actor", Schema: z.Optional(z.String().Max(100))},
)

var workspaceBody = z.Object(
	z.Field{Name: "name", Schema: z.Optional(z.String().Max(120))},
	z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
)
var importWorkspaceBody = z.Object(
	z.Field{Name: "kind", Schema: z.Optional(z.Enum("document", "svg", "html"))},
	z.Field{Name: "document", Schema: z.Optional(z.Unknown())},
	z.Field{Name: "svg", Schema: z.Optional(z.String().Min(1).Max(2_000_000))},
	z.Field{Name: "html", Schema: z.Optional(z.String().Min(1).Max(2_000_000))},
	z.Field{Name: "name", Schema: z.Optional(z.String().Max(120))},
	z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
)
var folderBody = z.Object(z.Field{Name: "name", Schema: z.String().Min(1).Max(120)})
var moveFolderBody = z.Object(z.Field{Name: "folderId", Schema: z.Nullable(z.String().Max(64))})

var renameWorkspaceBody = z.Object(z.Field{Name: "name", Schema: z.String().Max(120)})

type RunningServer struct {
	URL     string
	Port    int
	server  *http.Server
	ln      net.Listener
	env     *httpEnv
	handler atomic.Pointer[http.Handler]
	mu      sync.Mutex
	closeFn func()
}

func (s *RunningServer) close() {
	s.mu.Lock()
	fn := s.closeFn
	s.closeFn = func() {}
	s.mu.Unlock()
	if fn != nil {
		fn()
	}
	if s.env != nil && s.env.lg != nil {
		s.env.lg.clearCLISession()
	}
}

func (s *RunningServer) LoginState() string {
	if s.env == nil || s.env.lg == nil {
		return ""
	}
	return s.env.lg.State()
}

func (s *RunningServer) Close() error {
	s.close()
	return s.server.Close()
}

func (s *RunningServer) Shutdown(ctx context.Context) error {
	s.close()
	if err := s.server.Shutdown(ctx); err != nil {
		_ = s.server.Close()
		return err
	}
	return nil
}

type wsHub struct {
	mu       sync.Mutex
	conns    map[*websocket.Conn]*outbox
	order    []*websocket.Conn
	renderer map[*websocket.Conn]string
	view     map[*websocket.Conn]string
	sessions map[*websocket.Conn][32]byte
}

func (h *wsHub) closeAll() {
	h.mu.Lock()
	conns := make([]*websocket.Conn, 0, len(h.conns))
	for c := range h.conns {
		conns = append(conns, c)
	}
	h.mu.Unlock()
	for _, c := range conns {
		c.CloseNow()
	}
}

func (h *wsHub) closeSession(key [32]byte) {
	h.mu.Lock()
	var conns []*websocket.Conn
	for c, k := range h.sessions {
		if k == key {
			conns = append(conns, c)
		}
	}
	h.mu.Unlock()
	for _, c := range conns {
		c.CloseNow()
	}
}

func (h *wsHub) closeOtherSessions(keep [32]byte, hasKeep bool) {
	h.mu.Lock()
	var conns []*websocket.Conn
	for c, k := range h.sessions {
		if !hasKeep || k != keep {
			conns = append(conns, c)
		}
	}
	h.mu.Unlock()
	for _, c := range conns {
		c.CloseNow()
	}
}

func (h *wsHub) rendererLine() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	parts := make([]string, 0, len(h.order))
	for _, c := range h.order {
		if mode := h.renderer[c]; mode != "" {
			parts = append(parts, mode)
		}
	}
	if len(parts) == 0 {
		return "none"
	}
	return strings.Join(parts, ", ")
}

type rendererSource struct {
	line func() string
}

var canvasRenderers atomic.Pointer[rendererSource]

func activeRendererLine() string {
	src := canvasRenderers.Load()
	if src == nil || src.line == nil {
		return "none"
	}
	return src.line()
}

func StartHTTP(store *Store, opts HTTPOptions) (*RunningServer, error) {
	logf := opts.Log
	if logf == nil {
		logf = func(string) {}
	}
	webRoot := ""
	if opts.WebRoot != "" {
		if st, err := os.Stat(opts.WebRoot); err == nil && st.IsDir() {
			webRoot, _ = filepath.Abs(opts.WebRoot)
		}
	}
	var lc net.ListenConfig
	ln, err := lc.Listen(context.Background(), "tcp", net.JoinHostPort(opts.Host, strconv.Itoa(opts.Port)))
	if err != nil {
		return nil, err
	}
	port := ln.Addr().(*net.TCPAddr).Port
	gate := newAccessGate(opts.AccessToken)
	var lg *login
	if opts.Login != nil {
		lg = newLogin(store, gate, *opts.Login, logf)
	} else if store == nil {
		ln.Close()
		return nil, errors.New("StartHTTP: sem banco só com login")
	}

	gin.SetMode(gin.ReleaseMode)
	e := &httpEnv{opts: opts, logf: logf, port: port, webRoot: webRoot, gate: gate, lg: lg}
	rs := &RunningServer{
		URL:  (&url.URL{Scheme: "http", Host: net.JoinHostPort(opts.Host, strconv.Itoa(port))}).String(),
		Port: port,
		ln:   ln,
		env:  e,
	}
	if store != nil {
		rs.Attach(store, opts.Team)
	} else {
		shell := waitingEngine(e)
		rs.handler.Store(&shell)
	}
	if lg != nil {
		lg.attach, lg.detach = rs.Attach, rs.Detach
	}
	if lg != nil && opts.Login.VaultKey != nil {
		if err := lg.unlockWithKeyFile(opts.Login.VaultKey); err != nil {
			ln.Close()
			return nil, fmt.Errorf("arquivo de chave: %w", err)
		}
	}
	if lg != nil && opts.Login.Desktop != nil {
		lg.startDesktop(opts.Login.Desktop.Key)
	}
	if msg := rendererStartup(opts.Shot); msg != "" {
		logf(msg)
	}
	srv := &http.Server{
		Handler:           rs,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}
	rs.server = srv
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logf("erro HTTP: " + err.Error())
		}
	}()
	return rs, nil
}

func (e *httpEnv) middleware() gin.HandlerFunc {
	logf, opts, port, lg, gate := e.logf, e.opts, e.port, e.lg, e.gate
	return func(c *gin.Context) {
		defer func() {
			if p := recover(); p != nil {
				logf(fmt.Sprintf("erro HTTP: %v", p))
				if !c.Writer.Written() {
					send(c.Writer, 500, errBody("internal server error"), "")
				}
				c.Abort()
			}
		}()
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		if p := c.Request.URL.Path; p == "/mcp" || p == "/api/team" || strings.HasPrefix(p, "/api/team/") {
			h.Set("Cache-Control", "no-store")
		}
		if !AllowedRequest(c.Request, opts.Host, port) {
			if c.Request.URL.Path == "/ws" && strings.EqualFold(c.Request.Header.Get("Upgrade"), "websocket") {
				c.Status(http.StatusForbidden)
				c.Abort()
				return
			}
			send(c.Writer, 403, errBody("Host/Origin not allowed"), "")
			c.Abort()
			return
		}
		var allowed bool
		if lg != nil {
			allowed = lg.check(c.Writer, c.Request)
		} else {
			allowed = gate.check(c.Writer, c.Request)
		}
		if !allowed {
			c.Abort()
			return
		}
		c.Next()
	}
}

func buildEngine(store *Store, team TeamRoutes, e *httpEnv) (http.Handler, func()) {
	opts, logf, webRoot, lg, gate := e.opts, e.logf, e.webRoot, e.lg, e.gate
	opts.Team = team
	hub := &wsHub{conns: map[*websocket.Conn]*outbox{}, renderer: map[*websocket.Conn]string{}, view: map[*websocket.Conn]string{}, sessions: map[*websocket.Conn][32]byte{}}
	if lg != nil {
		lg.wsHub.Store(hub)
	}
	renderers := &rendererSource{line: hub.rendererLine}
	canvasRenderers.Store(renderers)
	docMessage := func(doc *core.Document, version int64, actor, label, kind string, canUndo, canRedo bool) string {
		return jsonv.Stringify(jsonv.NewObject("type", "doc", "doc", doc, "version", float64(version), "actor", actor, "label", label,
			"kind", kind, "canUndo", canUndo, "canRedo", canRedo), "")
	}
	unsubscribe := store.OnChange(func(e ChangeEvent) {
		hub.broadcastEvent(func(v string) bool { return v == "" || v == e.DocID }, e,
			func() (bool, bool) { return store.CanUndo(), store.CanRedo() },
			func() string {
				return docMessage(e.Doc, e.Version, e.Actor, e.Label, e.Kind, store.CanUndo(), store.CanRedo())
			})
	})
	unsubscribeAside := store.OnAside(func(e AsideEvent) {
		hub.broadcastEvent(func(v string) bool { return v == e.DocID }, e.ChangeEvent,
			func() (bool, bool) { return e.CanUndo, e.CanRedo },
			func() string { return docMessage(e.Doc, e.Version, e.Actor, e.Label, e.Kind, e.CanUndo, e.CanRedo) })
	})

	stopOps := broadcastWorkspaceOps(store, hub)
	stopPins := broadcastPins(store, hub)
	stopChat := broadcastChat(store, hub)
	stopVerify := broadcastVerify(store, hub)

	unsubscribePresence := store.Presence.OnPresence(func(p Presence) {
		hub.broadcast(p.Message())
	})

	unsubscribeTeam := func() {}
	if opts.Team != nil {
		unsubscribeTeam = opts.Team.OnMessage(hub.broadcast)
	}

	engine := gin.New()
	engine.RedirectTrailingSlash = false
	engine.RedirectFixedPath = false
	_ = engine.SetTrustedProxies(nil)
	engine.Use(e.middleware())

	if lg != nil {
		lg.routes(engine)
	} else {
		engine.GET("/api/auth/state", func(c *gin.Context) { send(c.Writer, 200, jsonv.NewObject("login", false), "") })
	}

	if opts.Team != nil {
		if lg != nil {
			teamGroup := engine.Group("", func(c *gin.Context) {
				if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead && !lg.person(c.Request) {
					send(c.Writer, http.StatusForbidden, errBody("only a signed-in person can manage team settings"), "")
					c.Abort()
					return
				}
				c.Next()
			})
			opts.Team.Routes(teamGroup)
		} else {
			opts.Team.Routes(engine)
		}
	} else {
		// No team mode: 204 without a JSON body is what the web client reads as "no team", unlike a 404 (a console error on every open).
		engine.GET("/api/team", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	}

	clients := newClientNames(1024)
	engine.Any("/mcp", func(c *gin.Context) {
		ua := c.Request.Header.Get("User-Agent")
		if ua == "" {
			ua = "http"
		}
		actor := "agent:" + strings.SplitN(ua, "/", 2)[0]
		m := NewMCP(store, actor, opts.Shot)
		if lg != nil {
			if a, ok := lg.agentFor(c.Request); ok {
				m.SetAgentToken(a.Actor(), a.Scope)
			}
		}
		serveMCPHTTP(c.Writer, c.Request, m, clients)
	})
	engine.Any("/api/health", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		if (lg != nil && !lg.authorized(c.Request)) || (lg == nil && !gate.authorized(c.Request)) {
			send(c.Writer, 200, jsonv.NewObject("ok", true), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("ok", true, "version", float64(store.Version()), "file", store.Path(), "storage", "sqlite", "docId", store.DocID()), "")
	})
	updates := opts.Updates
	if updates == nil {
		updates = NewUpdateChecker(store.DB(), Version)
	}
	if updates.DataDir == "" {
		if p := store.Path(); p != "" && p != ":memory:" && !strings.HasPrefix(p, "file:") {
			updates.DataDir = filepath.Dir(p)
		}
	}
	if updates.Log == nil {
		updates.Log = logf
	}
	updatesCtx, stopUpdates := context.WithCancel(context.Background())
	go updates.Run(updatesCtx)
	engine.Any("/api/version", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		send(c.Writer, 200, updates.Status(), "")
	})
	engine.Any("/api/version/check", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodPut:
			body, ok := parseJSON(c, z.Object(z.Field{Name: "enabled", Schema: z.Bool()}))
			if !ok {
				return
			}
			enabled, _ := body.Get("enabled")
			if err := updates.SetEnabled(enabled == true); err != nil {
				send(c.Writer, 409, errBody(err.Error()), "")
				return
			}
		case http.MethodPost:
			ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
			defer cancel()
			if err := updates.Check(ctx); errors.Is(err, ErrUpdateDisabled) {
				send(c.Writer, 409, errBody(err.Error()), "")
				return
			}
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		send(c.Writer, 200, updates.Status(), "")
	})
	engine.Any("/api/version/channel", func(c *gin.Context) {
		if c.Request.Method != http.MethodPut {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		body, ok := parseJSON(c, z.Object(z.Field{Name: "channel", Schema: z.String()}))
		if !ok {
			return
		}
		if err := updates.SetChannel(body.Str("channel")); err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, updates.Status(), "")
	})
	engine.Any("/api/version/rollback", func(c *gin.Context) {
		if c.Request.Method != http.MethodDelete {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		if err := updates.DismissRollback(); err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, updates.Status(), "")
	})
	engine.Any("/api/backup/status", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		rollbackFile := ""
		if rb := updates.Rollback(); rb != nil {
			rollbackFile = rb.BackupFile
		}
		versioned := ListVersionedBackups(store.Path(), rollbackFile)
		if opts.Backup == nil {
			send(c.Writer, 200, withVersionedBackups(jsonv.NewObject("configured", false), versioned), "")
			return
		}
		send(c.Writer, 200, withVersionedBackups(opts.Backup.BackupStatus(), versioned), "")
	})
	engine.Any("/api/backup/pre-update", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		body, ok := parseJSON(c, z.Object(
			z.Field{Name: "fromVersion", Schema: z.Optional(z.String())},
			z.Field{Name: "toVersion", Schema: z.String()},
		))
		if !ok {
			return
		}
		fromVer := body.Str("fromVersion")
		if fromVer == "" {
			fromVer = updates.Current
		}
		entry, err := CreatePreUpdateBackup(c.Request.Context(), store.DB(), store.Path(), store.Key(), fromVer, body.Str("toVersion"))
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 201, entry, "")
	})
	engine.Any("/api/backup/run", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		if opts.Backup == nil {
			send(c.Writer, 409, errBody("no backup schedule: start the server with --backup-to"), "")
			return
		}
		status, err := opts.Backup.BackupNow()
		if err != nil {
			send(c.Writer, 409, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 202, status, "")
	})
	engine.Any("/api/document", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		doc, version, _, _ := store.Snapshot()
		send(c.Writer, 200, jsonv.NewObject("doc", doc, "version", float64(version)), "")
	})
	engine.Any("/api/ops", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		body, present, ok := readJSON(c)
		if !ok {
			return
		}
		var parsed any
		var err error
		if present {
			parsed, err = z.Parse(apiOpsBody, body)
		} else {
			_, _, err = z.ParseUndefined(apiOpsBody)
		}
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		b := parsed.(*jsonv.Object)
		actor := "api"
		if b.Has("actor") {
			actor = b.Str("actor")
		}
		if lg != nil && !lg.person(c.Request) {
			if a, ok := lg.agentFor(c.Request); ok {
				actor = a.Actor()
			} else {
				actor = "agent:bearer"
			}
		}
		res, err := store.Apply(b.Arr("ops"), actor, b.Str("label"))
		if errors.Is(err, ErrReadOnly) {
			send(c.Writer, 403, errBody(err.Error()), "")
			return
		}
		if err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("created", jsonv.FromGo(res.Created), "version", float64(store.Version())), "")
	})
	engine.Any("/api/export", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		c.Writer.Header().Set("content-disposition", `attachment; filename="`+safeFileName(store.Doc().Str("name"))+`.paprika.json"`)
		send(c.Writer, 200, jsonv.Stringify(store.Doc(), "  ")+"\n", "application/json")
	})
	registerPinRoutes(engine, store)
	registerChatRoutes(engine, store)
	registerVerifyRoutes(engine, store)
	registerLibraryRoutes(engine, store)
	community := communityEnv{store: store, team: opts.Team}
	if lg != nil {
		community.person = lg.person
	}
	registerCommunityRoutes(engine, community)
	registerExploreRoutes(engine, community)
	engine.Any("/api/workspaces", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			q := c.Request.URL.Query()
			include := q.Get("includeArchived") == "1" || q.Get("includeArchived") == "true"
			only := q.Get("archived") == "1" || q.Get("archived") == "true"
			ws, err := store.ListWorkspacesFiltered(include, only)
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			folders, err := store.ListFolders()
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			send(c.Writer, 200, jsonv.NewObject("active", store.DocID(), "workspaces", jsonv.FromGo(ws), "folders", jsonv.FromGo(folders)), "")
		case http.MethodPost:
			parsed, ok := parseJSON(c, workspaceBody)
			if !ok {
				return
			}
			folderID := ""
			if v, has := parsed.Get("folderId"); has && v != nil {
				if s, ok := v.(string); ok {
					folderID = s
				}
			}
			info, err := store.CreateWorkspaceInFolder(parsed.Str("name"), folderID, "user")
			if errors.Is(err, ErrNoFolder) {
				send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(folderID)+`" does not exist`), "")
				return
			}
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			send(c.Writer, 201, jsonv.NewObject("workspace", jsonv.FromGo(info)), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
	engine.Any("/api/workspaces/import", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		parsed, ok := parseJSON(c, importWorkspaceBody)
		if !ok {
			return
		}
		folderID := ""
		if v, has := parsed.Get("folderId"); has && v != nil {
			if s, ok := v.(string); ok {
				folderID = s
			}
		}
		name := parsed.Str("name")
		kind := parsed.Str("kind")
		if kind == "" {
			switch {
			case parsed.Has("document"):
				kind = "document"
			case parsed.Has("svg"):
				kind = "svg"
			case parsed.Has("html"):
				kind = "html"
			default:
				send(c.Writer, 400, errBody("expected document, svg, or html payload"), "")
				return
			}
		}
		var (
			info     WorkspaceInfo
			warnings []string
			err      error
		)
		switch kind {
		case "document":
			docVal, has := parsed.Get("document")
			if !has || docVal == nil {
				send(c.Writer, 400, errBody("document payload is required"), "")
				return
			}
			info, err = store.ImportWorkspaceInFolder(docVal, name, folderID, "user")
		case "svg":
			if !parsed.Has("svg") {
				send(c.Writer, 400, errBody("svg payload is required"), "")
				return
			}
			info, warnings, err = store.ImportMarkupWorkspace("svg", parsed.Str("svg"), name, folderID, "user")
		case "html":
			if !parsed.Has("html") {
				send(c.Writer, 400, errBody("html payload is required"), "")
				return
			}
			info, warnings, err = store.ImportMarkupWorkspace("html", parsed.Str("html"), name, folderID, "user")
		}
		if _, ok := errors.AsType[*InvalidImportError](err); ok {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		switch {
		case errors.Is(err, ErrNoFolder):
			send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(folderID)+`" does not exist`), "")
		case err != nil:
			send(c.Writer, 500, errBody(err.Error()), "")
		default:
			ws := make([]any, len(warnings))
			for i, w := range warnings {
				ws[i] = w
			}
			send(c.Writer, 201, jsonv.NewObject("workspace", jsonv.FromGo(info), "warnings", ws), "")
		}
	})
	engine.Any("/api/workspaces/:id", func(c *gin.Context) {
		id := c.Param("id")
		switch c.Request.Method {
		case http.MethodPatch:
			parsed, ok := parseJSON(c, renameWorkspaceBody)
			if !ok {
				return
			}
			name := strings.TrimSpace(parsed.Str("name"))
			if name == "" {
				send(c.Writer, 400, errBody("name cannot be blank"), "")
				return
			}
			info, err := store.RenameWorkspace(id, name, "user")
			if errors.Is(err, ErrNoWorkspace) {
				send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
				return
			}
			if errors.Is(err, ErrReadOnly) {
				send(c.Writer, 403, errBody(err.Error()), "")
				return
			}
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info)), "")
		case http.MethodDelete:
			active, err := store.DeleteWorkspace(id, "user")
			switch {
			case errors.Is(err, ErrNoWorkspace):
				send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			case errors.Is(err, ErrLastWorkspace):
				send(c.Writer, 409, errBody("cannot delete the only workspace"), "")
			case errors.As(err, new(*LibraryInUseError)):
				var inUse *LibraryInUseError
				errors.As(err, &inUse)
				send(c.Writer, 409, jsonv.NewObject("error", err.Error(), "loadedBy", jsonv.FromGo(inUse.Users)), "")
			case err != nil:
				send(c.Writer, 500, errBody(err.Error()), "")
			default:
				send(c.Writer, 200, jsonv.NewObject("deleted", id, "active", active), "")
			}
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
	engine.Any("/api/workspaces/:id/cover", func(c *gin.Context) {
		id := c.Param("id")
		var info WorkspaceInfo
		var err error
		switch c.Request.Method {
		case http.MethodGet:
			data, mime, err := store.Cover(id)
			if errors.Is(err, ErrNoWorkspace) {
				send(c.Writer, 404, errBody(`workspace "`+id+`" has no cover`), "")
				return
			}
			if err != nil {
				send(c.Writer, 500, errBody(err.Error()), "")
				return
			}
			h := c.Writer.Header()
			h.Set("content-type", mime)
			h.Set("cache-control", "private, max-age=31536000, immutable")
			h.Set("x-content-type-options", "nosniff")
			h.Set("content-security-policy", "default-src 'none'")
			c.Writer.WriteHeader(200)
			c.Writer.Write(data)
			return
		case http.MethodPut:
			data, rerr := io.ReadAll(io.LimitReader(c.Request.Body, MaxCoverBytes+1))
			if rerr != nil {
				send(c.Writer, 400, errBody(rerr.Error()), "")
				return
			}
			info, err = store.SetCover(id, data)
		case http.MethodDelete:
			info, err = store.ClearCover(id)
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		switch {
		case errors.Is(err, ErrNoWorkspace):
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
		case errors.Is(err, ErrBadCover):
			send(c.Writer, 415, errBody("cover must be a PNG, JPEG, WebP or GIF image of at most 2 MiB"), "")
		case err != nil:
			send(c.Writer, 500, errBody(err.Error()), "")
		default:
			send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info)), "")
		}
	})
	engine.Any("/api/workspaces/:id/folder", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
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
		info, err := store.MoveWorkspace(id, folderID, "user")
		switch {
		case errors.Is(err, ErrNoWorkspace):
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
		case errors.Is(err, ErrNoFolder):
			send(c.Writer, 404, errBody(`folder "`+strings.TrimSpace(folderID)+`" does not exist`), "")
		case err != nil:
			send(c.Writer, 500, errBody(err.Error()), "")
		default:
			send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info)), "")
		}
	})
	engine.Any("/api/folders", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		parsed, ok := parseJSON(c, folderBody)
		if !ok {
			return
		}
		folder, err := store.CreateFolder(parsed.Str("name"))
		if errors.Is(err, ErrBlankName) {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 201, jsonv.NewObject("folder", jsonv.FromGo(folder)), "")
	})
	engine.Any("/api/folders/:id", func(c *gin.Context) {
		if c.Request.Method != http.MethodPatch {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
		parsed, ok := parseJSON(c, folderBody)
		if !ok {
			return
		}
		folder, err := store.RenameFolder(id, parsed.Str("name"))
		switch {
		case errors.Is(err, ErrNoFolder):
			send(c.Writer, 404, errBody(`folder "`+id+`" does not exist`), "")
		case errors.Is(err, ErrBlankName):
			send(c.Writer, 400, errBody(err.Error()), "")
		case err != nil:
			send(c.Writer, 500, errBody(err.Error()), "")
		default:
			send(c.Writer, 200, jsonv.NewObject("folder", jsonv.FromGo(folder)), "")
		}
	})
	engine.Any("/api/workspaces/:id/history", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
		panel, err := store.HistoryPanel(id)
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.FromGo(panel), "")
	})
	engine.Any("/api/workspaces/:id/archive", func(c *gin.Context) { postWorkspace(c, store, store.ArchiveWorkspace) })
	engine.Any("/api/workspaces/:id/unarchive", func(c *gin.Context) { postWorkspace(c, store, store.UnarchiveWorkspace) })
	engine.Any("/api/workspaces/:id/favorite", func(c *gin.Context) {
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
		info, err := store.SetWorkspaceFavorited(id, favorited, "user")
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID()), "")
	})
	engine.Any("/api/workspaces/:id/raw", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
		raw, name, err := store.RawWorkspaceJSON(id)
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		c.Writer.Header().Set("content-disposition", `attachment; filename="`+safeFileName(name)+`.paprika.json"`)
		send(c.Writer, 200, jsonv.Stringify(raw, "  ")+"\n", "application/json")
	})
	engine.Any("/api/workspaces/:id/open", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
		info, err := store.OpenWorkspace(id, "user")
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if _, ok := errors.AsType[*InvalidDocumentError](err); ok {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("workspace", jsonv.FromGo(info), "version", float64(store.Version())), "")
	})
	engine.Any("/api/render", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		var fontsMode core.ExportFontsMode
		switch c.Query("fonts") {
		case "link", "embed", "none":
			fontsMode = core.ExportFontsMode(c.Query("fonts"))
		}
		html, _, err := core.RenderHTML(store.Doc(), core.RenderOptions{RootID: c.Query("root"), Fonts: fontsMode})
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		c.Writer.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data: 'self'; frame-ancestors 'none'")
		send(c.Writer, 200, html, mimeTypes[".html"])
	})
	engine.Any("/api/screenshot", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		if opts.Shot == nil {
			send(c.Writer, 500, errBody("screenshot unavailable on this server"), "")
			return
		}
		scale, _ := strconv.ParseFloat(c.Query("scale"), 64)
		if scale == 0 {
			scale = 1
		}
		frame, ok := spriteFrameQuery(c.Query("frame"))
		if !ok {
			send(c.Writer, 400, errBody("frame must be a whole number from 0 to "+strconv.Itoa(core.SpriteMaxFrames-1)), "")
			return
		}
		onion, err := parseOnionQuery(c)
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		doc, ok := readWorkspaceDoc(c, store)
		if !ok {
			return
		}
		if onion != nil {
			targetSprite := ""
			if rid := c.Query("root"); rid != "" {
				if rn := core.GetNode(doc, rid); rn != nil && rn.Str("type") == "sprite" {
					targetSprite = rid
				}
			}
			doc, err = core.SpriteOnionFrameDoc(doc, frame, onion, targetSprite)
			if err != nil {
				send(c.Writer, 400, errBody(err.Error()), "")
				return
			}
		} else {
			doc = core.SpriteFrameDoc(doc, frame)
		}
		png, _, _, err := opts.Shot.ScreenshotMode(c.Request.Context(), doc, c.Query("root"), scale, c.Query("mode"))
		if err != nil {
			logf("erro HTTP: " + err.Error())
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, png, "image/png")
	})
	engine.Any("/api/image", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		format := strings.ToLower(strings.TrimSpace(c.DefaultQuery("format", export.FormatPNG)))
		switch format {
		case export.FormatPNG, export.FormatJPEG, export.FormatWebP, export.FormatAVIF, export.FormatPDF:
		default:
			send(c.Writer, 400, errBody(`unsupported format "`+format+`": expected png, jpeg, webp, avif or pdf (SVG is /api/svg)`), "")
			return
		}
		scale := 1.0
		if raw := c.Query("scale"); raw != "" {
			parsed, err := strconv.ParseFloat(raw, 64)
			if err != nil || parsed < 0.1 || parsed > 4 {
				send(c.Writer, 400, errBody("scale must be a number between 0.1 and 4"), "")
				return
			}
			scale = parsed
		}
		id := c.Query("workspaceId")
		head, err := store.ReadWorkspace(id)
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		frame, ok := spriteFrameQuery(c.Query("frame"))
		if !ok {
			send(c.Writer, 400, errBody("frame must be a whole number from 0 to "+strconv.Itoa(core.SpriteMaxFrames-1)), "")
			return
		}
		out, err := exportImage(c.Request.Context(), opts.Shot, core.SpriteFrameDoc(head.Doc, frame), c.Query("root"), format, scale)
		if err != nil {
			logf("erro HTTP: " + err.Error())
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, out.Data, out.Mime)
	})
	engine.Any("/api/sprite/import", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		data, err := io.ReadAll(io.LimitReader(c.Request.Body, MaxImportImageBytes+1))
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		if len(data) > MaxImportImageBytes {
			send(c.Writer, 413, errBody(fmt.Sprintf("the file is over %d bytes", MaxImportImageBytes)), "")
			return
		}
		if pixMode := c.Query("pixelate"); pixMode != "" {
			opts, err := spriteImportPixelateQuery(c, pixMode)
			if err != nil {
				send(c.Writer, 400, errBody(err.Error()), "")
				return
			}
			node, warnings, pixMeta, err := pixelatedSpriteNode(data, spriteRasterImportName(c.Query("name")), opts)
			if err != nil {
				send(c.Writer, 422, errBody(err.Error()), "")
				return
			}
			out := jsonv.NewObject("node", node, "warnings", jsonv.FromGo(warnings))
			if pixMeta != nil {
				out.Set("pixelate", pixMeta)
			}
			send(c.Writer, 200, out, "")
			return
		}
		node, warnings, err := asepriteSpriteNode(data, spriteImportName(c.Query("name")))
		if err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("node", node, "warnings", jsonv.FromGo(warnings)), "")
	})
	engine.Any("/api/fonts/inspect", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		data, err := io.ReadAll(io.LimitReader(c.Request.Body, fonts.MaxAssetBytes+1))
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		if len(data) == 0 {
			send(c.Writer, 400, errBody("empty font file"), "")
			return
		}
		if len(data) > fonts.MaxAssetBytes {
			send(c.Writer, 413, errBody(fontTooLarge(int64(len(data))).Error()), "")
			return
		}
		info, err := fonts.Inspect(data)
		if err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		rawName := strings.TrimSpace(c.Query("name"))
		stem := strings.TrimSuffix(filepath.Base(rawName), filepath.Ext(rawName))
		family := strings.TrimSpace(info.Family)
		if family == "" {
			family = strings.TrimSpace(stem)
		}
		if family == "" {
			family = "Custom Font"
		}
		weight := info.Weight
		if weight < 100 || weight > 900 {
			weight = 400
		}
		assetName := fontAssetSlug(family, weight, info.Italic)
		fileName := sanitizeFontFileName(rawName, assetName, info.Format)
		warnings := make([]any, len(info.Warnings))
		for i, w := range info.Warnings {
			warnings[i] = w
		}
		out := jsonv.NewObject(
			"name", assetName,
			"family", family,
			"weight", float64(weight),
			"italic", info.Italic,
			"format", info.Format,
			"bytes", float64(len(data)),
			"fileName", fileName,
			"src", fonts.DataURI(info.Format, data),
			"warnings", warnings,
		)
		if info.HasFSType {
			out.Set("fsType", float64(info.FSType))
			out.Set("embedding", string(info.Embedding))
			out.Set("noSubsetting", info.NoSubsetting)
		}
		send(c.Writer, 200, out, "")
	})
	registerUserFontsRoutes(engine, store)
	engine.Any("/api/sprite", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		o, part, err := spriteExportQuery(c)
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		id := c.Query("workspaceId")
		head, err := store.ReadWorkspace(id)
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		res, err := export.ExportSprite(head.Doc, c.Query("id"), spriteBaseName(c.Query("name")), o)
		if err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		f := res.Files[0]
		if part == "json" || part == "meta" {
			f = res.Files[len(res.Files)-1]
		}
		h := c.Writer.Header()
		h.Set("content-disposition", mime.FormatMediaType("attachment", map[string]string{"filename": f.Name}))
		h.Set("x-paprika-sprite", fmt.Sprintf("%dx%d;frames=%d", res.Width, res.Height, res.Frames))
		if len(res.Warnings) > 0 {
			h.Set("x-paprika-warning", strings.Join(res.Warnings, "; "))
		}
		send(c.Writer, 200, f.Data, f.Mime)
	})
	engine.Any("/api/screenshot/:id", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("método não permitido"), "")
			return
		}
		arc, ok := opts.Shot.(shotArchive)
		if !ok {
			send(c.Writer, 404, errBody("screenshot não encontrado"), "")
			return
		}
		png, ok := arc.PNG(c.Param("id"))
		if !ok {
			send(c.Writer, 404, errBody("screenshot não encontrado"), "")
			return
		}
		c.Writer.Header().Set("content-security-policy", "default-src 'none'")
		send(c.Writer, 200, png, "image/png")
	})
	engine.Any("/api/svg", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		doc, ok := readWorkspaceDoc(c, store)
		if !ok {
			return
		}
		fonts, cancelFonts := layoutFontsOf(c.Request.Context(), opts.Shot, doc)
		defer cancelFonts()
		root := c.Query("root")
		var measure *core.Measure
		if fonts != nil {
			if mLayout, err := core.MeasureFromLayoutWith(doc, root, fonts); err == nil {
				measure = &mLayout
			}
		}
		res, err := export.ExportSVGWithFonts(doc, root, measure, fontResolverOf(c.Request.Context(), opts.Shot))
		if err != nil {
			logf("erro HTTP: " + err.Error())
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		ws := make([]any, len(res.Warnings))
		for i, x := range res.Warnings {
			ws[i] = x
		}
		send(c.Writer, 200, jsonv.NewObject("svg", res.SVG, "width", res.Width, "height", res.Height, "warnings", ws), "")
	})
	engine.Match([]string{http.MethodGet, http.MethodHead}, "/fonts/inter.css", func(c *gin.Context) {
		css, err := export.InterFontFaceCSS(func(file string) (string, error) { return "/fonts/" + file, nil })
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		sendEmbedded(c.Writer, c.Request, []byte(css), "text/css; charset=utf-8")
	})
	engine.Match([]string{http.MethodGet, http.MethodHead}, "/fonts/:file", func(c *gin.Context) {
		raw, ok := export.InterFile(c.Param("file"))
		if !ok {
			send(c.Writer, 404, errBody("font not found"), "")
			return
		}
		sendEmbedded(c.Writer, c.Request, raw, "font/ttf")
	})
	engine.GET("/ws", func(c *gin.Context) {
		hub.mu.Lock()
		full := len(hub.conns) >= maxWSConns
		hub.mu.Unlock()
		if full {
			send(c.Writer, http.StatusTooManyRequests, errBody("too many active websocket connections"), "")
			return
		}
		var sessKey [32]byte
		var hasSess bool
		if lg != nil {
			sessKey, hasSess = lg.sessionKey(c.Request)
		}
		conn, err := websocket.Accept(c.Writer, c.Request, &websocket.AcceptOptions{InsecureSkipVerify: true, CompressionMode: websocket.CompressionNoContextTakeover})
		if err != nil {
			return
		}
		conn.SetReadLimit(maxBody)
		serveWS(c.Request.Context(), conn, store, hub, docMessage, opts.Team, sessKey, hasSess)
	})
	engine.NoRoute(func(c *gin.Context) {
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		serveStatic(c.Writer, c.Request, webRoot)
	})

	return engine, func() {
		stopUpdates()
		canvasRenderers.CompareAndSwap(renderers, nil)
		stopOps()
		stopPins()
		stopChat()
		stopVerify()
		unsubscribe()
		unsubscribeAside()
		unsubscribePresence()
		unsubscribeTeam()
		if lg != nil {
			lg.wsHub.CompareAndSwap(hub, nil)
		}
		hub.closeAll()
	}
}

type httpEnv struct {
	opts    HTTPOptions
	logf    func(string)
	port    int
	webRoot string
	gate    *accessGate
	lg      *login
}

const openingMessage = "This Paprika is opening its database: try again in a moment."

func waitingEngine(e *httpEnv) http.Handler {
	engine := gin.New()
	engine.RedirectTrailingSlash = false
	engine.RedirectFixedPath = false
	_ = engine.SetTrustedProxies(nil)
	engine.Use(e.middleware())
	e.lg.routes(engine)
	engine.Any("/api/health", func(c *gin.Context) { send(c.Writer, 200, jsonv.NewObject("ok", true), "") })
	engine.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if isAPIPath(p) {
			switch p {
			case "/mcp":
				jsonRPCHTTPError(c.Writer, http.StatusServiceUnavailable, lockedRPCCode, openingMessage, nil)
			case "/ws":
				c.Status(http.StatusServiceUnavailable)
			default:
				send(c.Writer, http.StatusServiceUnavailable, errBody(openingMessage), "")
			}
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		serveStatic(c.Writer, c.Request, e.webRoot)
	})
	return engine
}

func (s *RunningServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	(*s.handler.Load()).ServeHTTP(w, r)
}

func (s *RunningServer) Attach(store *Store, team TeamRoutes) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closeFn != nil {
		return
	}
	h, closeFn := buildEngine(store, team, s.env)
	s.closeFn = closeFn
	s.handler.Store(&h)
}

func (s *RunningServer) Detach() {
	s.mu.Lock()
	defer s.mu.Unlock()
	shell := waitingEngine(s.env)
	s.handler.Store(&shell)
	if s.closeFn != nil {
		s.closeFn()
		s.closeFn = nil
	}
}

const workspaceOpsPoll = 100 * time.Millisecond

func broadcastWorkspaceOps(store *Store, hub *wsHub) func() {
	key := func(op WorkspaceOp) string {
		return fmt.Sprintf("%d|%s|%s|%s", op.At, op.Actor, op.Op, op.DocID)
	}
	seen := map[string]bool{}
	if entries, err := store.ListWorkspaceOps(MaxWorkspaceOps, ""); err == nil {
		for _, op := range entries {
			seen[key(op)] = true
		}
	}
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(workspaceOpsPoll)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
			}
			entries, err := store.ListWorkspaceOps(MaxWorkspaceOps, "")
			if err != nil {
				continue
			}
			current := make(map[string]bool, len(entries))
			for _, op := range slices.Backward(entries) {

				k := key(op)
				current[k] = true
				if seen[k] {
					continue
				}
				msg := jsonv.Stringify(jsonv.NewObject("type", "workspaceOp", "op", jsonv.FromGo(op)), "")
				hub.broadcast(msg)
			}
			seen = current
		}
	}()
	var once sync.Once
	return func() { once.Do(func() { close(stop) }) }
}

func safeFileName(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, s)
	if s == "" {
		return "design"
	}
	return s
}

var webEntries = []string{"_shell.html", "index.html"}

func entryIn(root *os.Root) string {
	for _, name := range webEntries {
		if st, err := root.Stat(name); err == nil && !st.IsDir() {
			return name
		}
	}
	return ""
}

func WebEntry(dir string) string {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return ""
	}
	defer root.Close()
	return entryIn(root)
}

// missingIsNotFound tells a request for a file that does not exist (an asset, an API route, anything with an
// extension) from a client-side route of the app, which gets the shell.
func missingIsNotFound(rel string) bool {
	slash := filepath.ToSlash(rel)
	for _, p := range []string{"assets/", "api/", "fonts/", "mcp"} {
		if strings.HasPrefix(slash, p) {
			return true
		}
	}
	return !strings.HasPrefix(slash, "w/") && path.Ext(slash) != ""
}

func serveStatic(w http.ResponseWriter, r *http.Request, webRoot string) {
	if webRoot == "" {
		send(w, 200, `<!doctype html><meta charset="utf-8"><title>Paprika</title><p>Canvas not built. Run <code>pnpm build</code>. MCP is at <code>/mcp</code>.</p>`, mimeTypes[".html"])
		return
	}
	rel, err := url.PathUnescape(r.URL.EscapedPath())
	if err != nil {
		send(w, 403, errBody("forbidden path"), "")
		return
	}
	rel = filepath.FromSlash(strings.TrimLeft(path.Clean("/"+rel), "/"))
	if rel != "" && !filepath.IsLocal(rel) {
		send(w, 403, errBody("forbidden path"), "")
		return
	}
	root, err := os.OpenRoot(webRoot)
	if err != nil {
		send(w, 500, errBody(err.Error()), "")
		return
	}
	defer root.Close()
	file := rel
	if st, err := root.Stat(file); file == "" || err != nil || st.IsDir() {
		if file != "" && err != nil && missingIsNotFound(rel) {
			send(w, 404, errBody("not found"), "")
			return
		}
		if file = entryIn(root); file == "" {
			file = webEntries[len(webEntries)-1]
		}
	}
	data, err := root.ReadFile(file)
	if err != nil {
		send(w, 500, errBody(err.Error()), "")
		return
	}
	ct := mimeTypes[filepath.Ext(file)]
	if ct == "" {
		ct = mime.TypeByExtension(filepath.Ext(file))
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	sendStatic(w, r, file, data, ct)
}

func serveWS(ctx context.Context, conn *websocket.Conn, store *Store, hub *wsHub,
	docMessage func(*core.Document, int64, string, string, string, bool, bool) string, team TeamRoutes, sessKey [32]byte, hasSess bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	out := newOutbox(cancel)
	out.reserveDoc()
	hub.mu.Lock()
	if len(hub.conns) >= maxWSConns {
		hub.mu.Unlock()
		_ = conn.Close(websocket.StatusTryAgainLater, "too many connections")
		return
	}
	hub.conns[conn] = out
	if hasSess {
		hub.sessions[conn] = sessKey
	}
	hub.order = append(hub.order, conn)
	hub.mu.Unlock()
	defer func() {
		hub.mu.Lock()
		delete(hub.conns, conn)
		delete(hub.renderer, conn)
		delete(hub.view, conn)
		delete(hub.sessions, conn)
		hub.order = slices.DeleteFunc(hub.order, func(c *websocket.Conn) bool { return c == conn })
		hub.mu.Unlock()
		conn.CloseNow()
	}()
	for _, p := range store.Presence.Recent() {
		out.push(p.Message())
	}
	if team != nil {
		for _, m := range team.Recent() {
			out.push(m)
		}
	}
	var viewing atomic.Bool
	pushSnapshot := func(doc *core.Document, version int64, cu, cr bool, pageID string) {
		pv := out.pages.Load()
		if pv == nil {
			out.pushDoc(docMessage(doc, version, "server", "", "reload", cu, cr), doc.Str("id"), version)
			return
		}
		pv.mu.Lock()
		defer pv.mu.Unlock()
		c := computeClosure(doc, pv.wantFor(doc, pageID))
		if out.pushDoc(partialDocMessage(doc, c, version, "server", "", "reload", cu, cr), doc.Str("id"), version) {
			pv.docID = doc.Str("id")
			pv.commitLocked(c)
		}
	}
	pushResume := func(doc *core.Document, head int64, cu, cr bool, since, epoch int64, cached []string, hasCached bool) bool {
		id := doc.Str("id")
		if epoch == 0 || epoch != store.DocEpoch(id) {
			return false
		}
		dd, err := store.changesSince(doc, since, head)
		if err != nil {
			return false
		}
		pv := out.pages.Load()
		if pv == nil {
			if hasCached {
				return false
			}
			msg, _ := resumeMessage(doc, dd, since, head, cu, cr, nil, nil)
			return out.pushDoc(msg, id, head)
		}
		pv.mu.Lock()
		defer pv.mu.Unlock()
		msg, c := resumeMessage(doc, dd, since, head, cu, cr, pv, cached)
		if !out.pushDoc(msg, id, head) {
			return false
		}
		pv.docID = id
		pv.commitLocked(*c)
		return true
	}
	covers := func(id, pageID string) bool {
		pv := out.pages.Load()
		if pv == nil {
			return true
		}
		pv.mu.Lock()
		defer pv.mu.Unlock()
		return pv.docID == id && (pageID == "" || slices.Contains(pv.loaded, pageID))
	}
	sendInitial := func() {
		if out.docEmpty() {
			doc, version, cu, cr := store.Snapshot()
			pushSnapshot(doc, version, cu, cr, "")
		}
	}
	initial := time.AfterFunc(wsInitialWait, func() {
		if !viewing.Load() {
			sendInitial()
		}
		out.release()
	})
	defer initial.Stop()
	go func() {
		for {
			m, ok := out.next(ctx)
			if !ok {
				cancel()
				return
			}
			if err := conn.Write(ctx, websocket.MessageText, []byte(m)); err != nil {
				cancel()
				return
			}
		}
	}()
	reply := func(o *jsonv.Object) { out.push(jsonv.Stringify(o, "")) }
	firstView := true
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var reqID any
		hasReq := false
		fail := func(msg string) {
			o := jsonv.NewObject("type", "error")
			if hasReq {
				o.Set("reqId", reqID)
			}
			o.Set("message", msg)
			reply(o)
		}
		raw, err := jsonv.Parse(data)
		if err != nil {
			fail(jsParseError(data))
			continue
		}
		parsed, err := z.Parse(clientMessage, raw)
		if err != nil {
			fail(err.Error())
			continue
		}
		msg := parsed.(*jsonv.Object)
		reqID, hasReq = msg.Get("reqId")
		switch msg.Str("type") {
		case "hello":
			mode := msg.Str("renderer")
			hub.mu.Lock()
			if _, ok := hub.conns[conn]; ok && mode != "" {
				hub.renderer[conn] = mode
			} else if ok {
				mode = hub.renderer[conn]
			}
			hub.mu.Unlock()
			hello := jsonv.NewObject("type", "hello")
			if mode != "" {
				hello.Set("renderer", mode)
			}
			if msg.Bool("pages") {
				if out.pages.Load() == nil {
					out.pages.CompareAndSwap(nil, &pageView{})
				}
				hello.Set("pages", true)
			}
			if hasReq {
				hello.Set("reqId", reqID)
			}
			reply(hello)
			continue
		case "view":
			viewing.Store(true)
			id := msg.Str("workspaceId")
			var head WorkspaceHead
			if id != "" {
				if head, err = store.ReadWorkspace(id); err != nil {
					if errors.Is(err, ErrNoWorkspace) {
						err = store.WorkspaceChoiceError(id)
					}
					viewing.Store(false)
					sendInitial()
					fail(err.Error())
					continue
				}
			}
			hub.mu.Lock()
			if _, ok := hub.conns[conn]; ok {
				if id == "" {
					delete(hub.view, conn)
				} else {
					hub.view[conn] = id
				}
			}
			hub.mu.Unlock()
			var d *core.Document
			var cu, cr bool
			if id == "" {
				d, head.Version, cu, cr = store.Snapshot()
			} else if head, err = store.ReadWorkspace(id); err != nil {
				viewing.Store(false)
				sendInitial()
				fail(err.Error())
				continue
			} else {
				d, cu, cr = head.Doc, head.CanUndo, head.CanRedo
				if !msg.Has("since") {
					store.TouchWorkspaceOpened(id)
				}
			}
			pageID := msg.Str("pageId")
			resumed := msg.Has("since") && pushResume(d, head.Version, cu, cr, int64(msg.Num("since")), int64(msg.Num("epoch")), msg.Strings("cachedPages"), msg.Has("cachedPages"))
			if !resumed && !(firstView && out.hasDoc(d.Str("id"), head.Version) && covers(d.Str("id"), pageID)) {
				pushSnapshot(d, head.Version, cu, cr, pageID)
			}
			firstView = false
			out.release()
			if hasReq {
				reply(jsonv.NewObject("type", "ack", "reqId", reqID, "version", float64(head.Version), "workspaceId", d.Str("id"), "epoch", float64(store.DocEpoch(d.Str("id"))), "resumed", resumed))
			}
			continue
		case "page":
			pv := out.pages.Load()
			if pv == nil {
				fail(`page needs "pages": true in hello`)
				continue
			}
			hub.mu.Lock()
			view := hub.view[conn]
			hub.mu.Unlock()
			res, err := loadPage(store, pv, out, view, msg.Str("pageId"), msg.Str("nodeId"))
			if err != nil {
				fail(err.Error())
				continue
			}
			if hasReq {
				reply(jsonv.NewObject("type", "ack", "reqId", reqID, "version", float64(res.version), "pageId", res.pageID))
			}
			continue
		case "chat_typing":
			hub.mu.Lock()
			wsID := msg.Str("workspaceId")
			if wsID == "" {
				wsID = hub.view[conn]
			}
			if wsID == "" {
				wsID = store.DocID()
			}
			state := "idle"
			if msg.Bool("typing") {
				state = "typing"
			}
			frame := jsonv.Stringify(jsonv.NewObject("type", "chat_activity", "workspaceId", wsID, "actor", "user", "state", state), "")
			var others []*outbox
			for c, ob := range hub.conns {
				if c == conn {
					continue
				}
				v := hub.view[c]
				if v == "" || v == wsID {
					others = append(others, ob)
				}
			}
			hub.mu.Unlock()
			for _, ob := range others {
				ob.push(frame)
			}
			continue
		case "ops", "undo", "redo":
			hub.mu.Lock()
			view := hub.view[conn]
			hub.mu.Unlock()
			var pvPending *pageView
			if msg.Str("type") == "ops" {
				if pv := out.pages.Load(); pv != nil && pv.setPendingOps(msg.Arr("ops")) {
					pvPending = pv
				}
			}
			var version int64
			var stepRes *StepResult
			switch {
			case msg.Has("mode") && msg.Str("type") != "ops":
				var head WorkspaceHead
				var res StepResult
				redo := msg.Str("type") == "redo"
				if msg.Str("mode") == "own" {
					res, head, err = store.StepOwn(view, "user", redo)
				} else if !msg.Has("step") {
					fail("step is required for mode step")
					continue
				} else {
					res, head, err = store.StepAt(view, "user", int64(msg.Num("step")), redo)
				}
				if _, isConflict := errors.AsType[*core.ConflictError](err); isConflict {
					err = nil
				}
				if errors.Is(err, ErrNoStep) {
					res, err = StepResult{Result: "missing"}, nil
				}
				stepRes, version = &res, head.Version
			case view == "" && msg.Str("type") == "ops":
				_, err = store.Apply(msg.Arr("ops"), "user", msg.Str("label"))
				version = store.Version()
			case view == "" && msg.Str("type") == "undo":
				_, err = store.Undo("user")
				version = store.Version()
			case view == "":
				_, err = store.Redo("user")
				version = store.Version()
			case msg.Str("type") == "ops":
				var head WorkspaceHead
				_, head, err = store.ApplyIn(view, msg.Arr("ops"), "user", msg.Str("label"), "")
				version = head.Version
			default:
				var head WorkspaceHead
				_, head, err = store.StepIn(view, "user", msg.Str("type") == "redo")
				version = head.Version
			}
			if pvPending != nil {
				pvPending.clearPendingOps()
			}
			if err != nil {
				fail(err.Error())
				continue
			}
			if hasReq {
				ack := jsonv.NewObject("type", "ack", "reqId", reqID, "version", float64(version))
				if stepRes != nil {
					ack.Set("step", jsonv.FromGo(stepRes))
				}
				reply(ack)
			}
		}
	}
}

func jsParseError(data []byte) string {
	s := string(data)
	if len(s) > 40 {
		s = s[:40] + "..."
	}
	return fmt.Sprintf(`Unexpected token in JSON: "%s" is not valid JSON`, s)
}

func jsonRPCHTTPError(w http.ResponseWriter, status, code int, msg string, extra map[string]string) {
	for k, v := range extra {
		w.Header().Set(k, v)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	io.WriteString(w, jsonv.Stringify(jsonv.NewObject("jsonrpc", "2.0", "error", jsonv.NewObject("code", float64(code), "message", msg), "id", nil), ""))
}

type clientNames struct {
	mu    sync.Mutex
	max   int
	names map[string]string
	order []string
}

func newClientNames(max int) *clientNames { return &clientNames{max: max, names: map[string]string{}} }

func (c *clientNames) remember(name string) string {
	id := newSessionID()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.names[id] = name
	c.order = append(c.order, id)
	if len(c.order) > c.max {
		delete(c.names, c.order[0])
		c.order = c.order[1:]
	}
	return id
}

func (c *clientNames) get(id string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	n, ok := c.names[id]
	return n, ok
}

func newSessionID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func batchHasModern(batch []any) bool {
	for _, msg := range batch {
		if o, ok := msg.(*jsonv.Object); ok && o.Obj("params").Obj("_meta").Has(metaProtocolVersion) {
			return true
		}
	}
	return false
}

func serveMCPHTTP(w http.ResponseWriter, r *http.Request, m *MCP, clients *clientNames) {
	switch r.Method {
	case http.MethodPost:
	default:
		jsonRPCHTTPError(w, 405, -32000, "Method not allowed.", map[string]string{"Allow": "POST"})
		return
	}
	accept := r.Header.Get("Accept")
	if !strings.Contains(accept, "application/json") || !strings.Contains(accept, "text/event-stream") {
		jsonRPCHTTPError(w, 406, -32000, "Not Acceptable: Client must accept both application/json and text/event-stream", nil)
		return
	}
	if mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mt != "application/json" {
		jsonRPCHTTPError(w, 415, -32000, "Unsupported Media Type: Content-Type must be application/json", nil)
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(data) > maxBody {
		jsonRPCHTTPError(w, 413, -32000, "Payload Too Large", nil)
		return
	}
	raw, err := jsonv.Parse(data)
	if err != nil {
		jsonRPCHTTPError(w, 400, codeParseError, "Parse error: Invalid JSON", nil)
		return
	}
	header := r.Header.Get("Mcp-Protocol-Version")
	batch, isBatch := raw.([]any)
	if isBatch && (header != "" || batchHasModern(batch)) {
		jsonRPCHTTPError(w, 400, codeInvalidRequest, "Invalid Request: JSON-RPC batches are not supported since protocol version 2025-06-18", nil)
		return
	}
	if !isBatch {
		if o, ok := raw.(*jsonv.Object); ok && o.Str("jsonrpc") == "2.0" && isModernRequest(header, o) {
			serveModernHTTP(w, r, m, o)
			return
		}
		batch = []any{raw}
	}
	hasInit := false
	for _, msg := range batch {
		o, ok := msg.(*jsonv.Object)
		if !ok || o.Str("jsonrpc") != "2.0" {
			jsonRPCHTTPError(w, 400, codeInvalidRequest, "Invalid Request: Invalid JSON-RPC message", nil)
			return
		}
		if o.Str("method") == "initialize" {
			hasInit = true
		}
	}
	if hasInit && len(batch) > 1 {
		jsonRPCHTTPError(w, 400, codeInvalidRequest, "Invalid Request: Only one initialization request is allowed", nil)
		return
	}
	if header != "" && !hasInit && !slices.Contains(supportedProtocolVersions, header) {
		id, _ := batch[0].(*jsonv.Object).Get("id")
		writeRPC(w, http.StatusBadRequest, unsupportedVersion(id, header))
		return
	}
	initName, hasInitName := "", false
	for _, msg := range batch {
		if o := msg.(*jsonv.Object); o.Str("method") == "initialize" {
			if v, ok := o.Obj("params").Obj("clientInfo").Get("name"); ok {
				initName, hasInitName = v.(string)
			}
			break
		}
	}
	if hasInitName {
		w.Header().Set("Mcp-Session-Id", clients.remember(initName))
	} else if sid := r.Header.Get("Mcp-Session-Id"); sid != "" {
		name, ok := clients.get(sid)
		if !ok {
			id, _ := batch[0].(*jsonv.Object).Get("id")
			writeRPC(w, http.StatusNotFound, rpcError(id, codeSessionNotFound, "Session not found: send initialize again to start a new session"))
			return
		}
		m.SetSession(sid)
		m.SetClient(name)
	}
	var responses []any
	for _, msg := range batch {
		if res := m.Handle(r.Context(), msg); res != nil {
			responses = append(responses, res)
		}
	}
	if len(responses) == 0 {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	if isBatch {
		io.WriteString(w, jsonv.Stringify(responses, ""))
		return
	}
	io.WriteString(w, jsonv.Stringify(responses[0], ""))
}

func ServeStdio(ctx context.Context, m *MCP, in io.Reader, out io.Writer) error {
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 64*1024), maxBody+1024)
	var wmu sync.Mutex
	write := func(o *jsonv.Object) {
		wmu.Lock()
		defer wmu.Unlock()
		io.WriteString(out, jsonv.Stringify(o, "")+"\n")
	}
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		raw, err := jsonv.Parse([]byte(line))
		if err != nil {
			write(rpcError(nil, codeParseError, "Parse error"))
			continue
		}
		if res := m.Handle(ctx, raw); res != nil {
			write(res)
		}
	}
	return sc.Err()
}

func spriteExportQuery(c *gin.Context) (export.SpriteOptions, string, error) {
	o := export.SpriteOptions{
		Format:    c.DefaultQuery("format", export.SpriteSheet),
		Tag:       c.Query("tag"),
		Layout:    c.DefaultQuery("layout", "rows"),
		JSON:      c.DefaultQuery("json", "paprika"),
		Once:      c.Query("once") == "true",
		PlayOrder: c.Query("playOrder") == "true",
		ShowRig:   c.Query("showRig") == "true",
	}
	switch o.Layout {
	case "rows", "columns", "packed":
	default:
		return o, "", fmt.Errorf("layout must be rows, columns or packed")
	}
	switch o.JSON {
	case "paprika", "aseprite", "godot":
	default:
		return o, "", fmt.Errorf("json must be paprika, aseprite or godot")
	}
	part := c.DefaultQuery("part", "image")
	if part != "image" && part != "json" && part != "meta" || (part == "json" || part == "meta") && o.Format != export.SpriteSheet {
		return o, "", fmt.Errorf("part must be image, or json/meta for the sheet")
	}
	for _, f := range []struct {
		key  string
		def  int
		dest *int
	}{{"scale", 1, &o.Scale}, {"padding", 0, &o.Padding}, {"columns", 0, &o.Columns}} {
		*f.dest = f.def
		if raw := c.Query(f.key); raw != "" {
			v, err := strconv.Atoi(raw)
			if err != nil {
				return o, "", fmt.Errorf("%s must be a whole number", f.key)
			}
			*f.dest = v
		}
	}
	onion, err := parseOnionQuery(c)
	if err != nil {
		return o, "", err
	}
	o.Onion = onion
	return o, part, nil
}

func spriteRasterImportName(raw string) string {
	name := strings.TrimSpace(raw)
	for _, ext := range []string{".png", ".jpg", ".jpeg", ".webp"} {
		if len(name) > len(ext) && strings.EqualFold(name[len(name)-len(ext):], ext) {
			name = name[:len(name)-len(ext)]
			break
		}
	}
	if r := []rune(name); len(r) > 200 {
		name = string(r[:200])
	}
	return name
}

func spriteImportPixelateQuery(c *gin.Context, mode string) (httpPixelateImportOpts, error) {
	if mode == "1" || mode == "true" {
		mode = vision.PixelateAutoGrid
	}
	opts := httpPixelateImportOpts{
		pixelate: vision.PixelateOptions{Mode: mode},
	}
	parseInt := func(key string, minV, maxV int) (int, bool, error) {
		raw := c.Query(key)
		if raw == "" {
			return 0, false, nil
		}
		n, err := strconv.Atoi(raw)
		if err != nil || n < minV || n > maxV {
			return 0, false, fmt.Errorf("%s must be a whole number from %d to %d", key, minV, maxV)
		}
		return n, true, nil
	}
	parseBool := func(key string) (*bool, error) {
		raw := c.Query(key)
		if raw == "" {
			return nil, nil
		}
		b, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("%s must be true or false", key)
		}
		return &b, nil
	}
	if v, ok, err := parseInt("targetWidth", 1, core.SpriteMaxGrid); err != nil {
		return opts, err
	} else if ok {
		opts.pixelate.TargetWidth = v
	}
	if v, ok, err := parseInt("targetHeight", 1, core.SpriteMaxGrid); err != nil {
		return opts, err
	} else if ok {
		opts.pixelate.TargetHeight = v
	}
	if b, err := parseBool("cleanAlpha"); err != nil {
		return opts, err
	} else if b != nil {
		opts.pixelate.CleanAlpha = b
	}
	if v, ok, err := parseInt("alphaThreshold", 1, 255); err != nil {
		return opts, err
	} else if ok {
		opts.pixelate.AlphaThreshold = v
	}
	if v, ok, err := parseInt("maxColors", 2, core.SpriteMaxPalette-1); err != nil {
		return opts, err
	} else if ok {
		opts.pixelate.MaxColors = v
	}
	if b, err := parseBool("sharedPalette"); err != nil {
		return opts, err
	} else if b != nil {
		opts.pixelate.SharedPalette = b
	}
	if raw := c.Query("outlineWeight"); raw != "" {
		f, err := strconv.ParseFloat(raw, 64)
		if err != nil || f < 0 || f > 1 {
			return opts, errors.New("outlineWeight must be a number from 0 to 1")
		}
		opts.pixelate.OutlineWeight = f
	}
	if raw := c.Query("colorMode"); raw != "" {
		switch raw {
		case "auto", "indexed", "rgba":
			opts.colorMode = raw
		default:
			return opts, errors.New("colorMode must be auto, indexed or rgba")
		}
	}
	if v, ok, err := parseInt("duration", 1, 65_535); err != nil {
		return opts, err
	} else if ok {
		opts.duration = float64(v)
	}
	sw, hasSW, err := parseInt("sliceWidth", 1, 4096)
	if err != nil {
		return opts, err
	}
	sh, hasSH, err := parseInt("sliceHeight", 1, 4096)
	if err != nil {
		return opts, err
	}
	if hasSW || hasSH {
		if !hasSW || !hasSH {
			return opts, errors.New("sliceWidth and sliceHeight must be passed together")
		}
		sm, _, err := parseInt("sliceMargin", 0, 4096)
		if err != nil {
			return opts, err
		}
		sp, _, err := parseInt("sliceSpacing", 0, 4096)
		if err != nil {
			return opts, err
		}
		sc, _, err := parseInt("sliceCount", 1, core.SpriteMaxFrames)
		if err != nil {
			return opts, err
		}
		opts.slice = &sheetSlice{w: sw, h: sh, margin: sm, spacing: sp, count: sc}
	}
	return opts, nil
}

func spriteImportName(raw string) string {
	name := strings.TrimSpace(raw)
	for _, ext := range []string{".aseprite", ".ase"} {
		if len(name) > len(ext) && strings.EqualFold(name[len(name)-len(ext):], ext) {
			name = name[:len(name)-len(ext)]
			break
		}
	}
	if r := []rune(name); len(r) > 200 {
		name = string(r[:200])
	}
	return name
}

func spriteBaseName(raw string) string {
	name := strings.Map(func(r rune) rune {
		if r < 0x20 || strings.ContainsRune(`/\:*?"<>|`, r) {
			return -1
		}
		return r
	}, strings.TrimSpace(raw))
	if r := []rune(name); len(r) > 120 {
		name = string(r[:120])
	}
	name = strings.Trim(name, ". ")
	if name == "" {
		return "sprite"
	}
	return name
}

func spriteFrameQuery(raw string) (int, bool) {
	if raw == "" {
		return 0, true
	}
	f, err := strconv.Atoi(raw)
	return f, err == nil && f >= 0 && f < core.SpriteMaxFrames
}
