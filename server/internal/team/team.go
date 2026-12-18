package team

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/server"
)

type Service struct {
	store *server.Store
	opts  Options
	log   func(string)

	scMu    sync.Mutex
	sc      *Sidecar
	onStart func(context.Context) error

	mu        sync.Mutex
	status    json.RawMessage
	listeners map[int]func(string)
	nextID    int
	stopPres  func()
	stopDocs  func()
	stopPins  func()
	stopChat  func()
	stopPubs  func()
	sync      *syncer
	access    access
	scopeOf   func(actor string) string

	cursorMu     sync.Mutex
	cursorNext   *cursorUpdate
	cursorWake   chan struct{}
	cursorCancel context.CancelFunc
	cursorDone   chan struct{}
}

type cursorUpdate struct {
	docID  string
	pageID string
	x      float64
	y      float64
	left   bool
}

func (t *Service) SetAgentScope(fn func(actor string) string) {
	t.mu.Lock()
	t.scopeOf = fn
	t.mu.Unlock()
}

func (t *Service) agentScope(actor string) string {
	t.mu.Lock()
	fn := t.scopeOf
	t.mu.Unlock()
	if fn == nil || !strings.HasPrefix(actor, "agent:") {
		return ""
	}
	return fn(actor)
}

func New(ctx context.Context, store *server.Store, opts Options, log func(string)) (*Service, error) {
	t := NewDeferred(store, opts, log)
	if err := t.Begin(ctx); err != nil {
		t.sync.close()
		return nil, err
	}
	return t, nil
}

func NewDeferred(store *server.Store, opts Options, log func(string)) *Service {
	if log == nil {
		log = func(string) {}
	}
	t := &Service{store: store, opts: opts, log: log, listeners: map[int]func(string){}}
	t.sync = newSyncer(t)
	return t
}

func (t *Service) start(ctx context.Context) (*Sidecar, error) {
	sc, err := Start(ctx, t.opts, t.onEvent)
	if err != nil {
		return nil, err
	}
	if sc.Adopted != nil && t.opts.Keys != nil && t.opts.Keys.Adopted != nil {
		if err := t.opts.Keys.Adopted(*sc.Adopted); err != nil {
			t.log("time: a chave nova não foi gravada no chaveiro: " + err.Error())
		}
	}
	return sc, nil
}

func (t *Service) SetOnDemand(fn func(context.Context) error) {
	t.scMu.Lock()
	t.onStart = fn
	t.scMu.Unlock()
}

func (t *Service) ensureStarted(ctx context.Context) error {
	t.scMu.Lock()
	sc := t.sc
	fn := t.onStart
	t.scMu.Unlock()
	if sc != nil {
		return nil
	}
	if fn == nil {
		return ErrNotStarted
	}
	return fn(ctx)
}

func (t *Service) dormantStatus() json.RawMessage {
	t.scMu.Lock()
	name := t.opts.Name
	t.scMu.Unlock()
	b, _ := json.Marshal(map[string]any{
		"id":           "",
		"name":         name,
		"fingerprint":  "",
		"team":         nil,
		"peers":        []any{},
		"docs":         []any{},
		"rejected":     0,
		"lastRejected": nil,
		"started":      false,
	})
	return b
}

func (t *Service) SetOptionName(name string) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	t.scMu.Lock()
	t.opts.Name = name
	t.scMu.Unlock()
}

func (t *Service) SetName(ctx context.Context, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil
	}
	t.scMu.Lock()
	t.opts.Name = name
	sc := t.sc
	t.scMu.Unlock()
	if sc == nil {
		return nil
	}
	_, err := sc.Call(ctx, map[string]any{"t": "member.rename", "name": name})
	return err
}

func (t *Service) canSendCursor(docID string) bool {
	t.mu.Lock()
	a := t.access
	t.mu.Unlock()
	if !a.inTeam {
		return true
	}
	return a.member && a.shared[docID]
}

func (t *Service) SendCursor(docID, pageID string, x, y float64, left bool) {
	if docID == "" || !t.canSendCursor(docID) {
		return
	}
	if !left && (math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(y) || math.IsInf(y, 0)) {
		return
	}
	t.cursorMu.Lock()
	wake := t.cursorWake
	if wake == nil {
		t.cursorMu.Unlock()
		return
	}
	t.cursorNext = &cursorUpdate{docID: docID, pageID: pageID, x: x, y: y, left: left}
	t.cursorMu.Unlock()
	select {
	case wake <- struct{}{}:
	default:
	}
}

func (t *Service) runCursorLoop(ctx context.Context, wake, done chan struct{}) {
	defer close(done)
	for {
		select {
		case <-ctx.Done():
			return
		case <-wake:
			for {
				t.cursorMu.Lock()
				u := t.cursorNext
				t.cursorNext = nil
				t.cursorMu.Unlock()
				if u == nil {
					break
				}
				sc := t.side()
				if sc == nil {
					break
				}
				data := map[string]any{"kind": "cursor", "doc": u.docID}
				if u.left {
					data["left"] = true
				} else {
					if u.pageID != "" {
						data["page"] = u.pageID
					}
					data["x"] = u.x
					data["y"] = u.y
				}
				c, cancel := context.WithTimeout(ctx, 2*time.Second)
				_, _ = sc.Call(c, map[string]any{"t": "presence", "data": data})
				cancel()
			}
		}
	}
}

func (t *Service) Begin(ctx context.Context) error {
	t.scMu.Lock()
	if t.sc != nil {
		t.scMu.Unlock()
		return nil
	}
	sc, err := t.start(ctx)
	if err != nil {
		t.scMu.Unlock()
		return err
	}
	t.sc = sc
	t.scMu.Unlock()
	t.cursorMu.Lock()
	if t.cursorWake == nil {
		loopCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
		t.cursorWake = make(chan struct{}, 1)
		t.cursorCancel = cancel
		t.cursorDone = make(chan struct{})
		go t.runCursorLoop(loopCtx, t.cursorWake, t.cursorDone)
	}
	t.cursorMu.Unlock()
	store := t.store
	store.SetWriteGuard(t.guard)
	t.sync.enqueue(t.sync.start)
	stopDocs := store.OnChange(func(ev server.ChangeEvent) { t.sync.enqueue(func() { t.sync.onChange(ev) }) })
	stopPins := store.OnPins(func(docID string) { t.sync.enqueue(func() { t.sync.pushPins(docID) }) })
	stopChat := store.OnChat(func(docID string) { t.sync.enqueue(func() { t.sync.pushChat(docID) }) })
	stopPubs := store.OnLibraryPublish(func(id string) { t.sync.enqueue(func() { t.sync.pushVersions(id, nil) }) })
	stopPres := store.Presence.OnPresence(func(p server.Presence) {
		if strings.HasPrefix(p.Agent, "peer:") {
			return
		}
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		data := map[string]any{"agent": p.Agent, "actor": p.Actor, "tool": p.Tool, "nodes": p.Nodes, "doc": store.DocID()}
		if p.Released {
			data["released"] = true
		}
		_, _ = t.side().Call(c, map[string]any{"t": "presence", "data": data})
	})
	t.mu.Lock()
	t.stopDocs = stopDocs
	t.stopPins = stopPins
	t.stopChat = stopChat
	t.stopPubs = stopPubs
	t.stopPres = stopPres
	t.mu.Unlock()
	return nil
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

func (t *Service) Sidecar() *Sidecar { return t.side() }

func (t *Service) side() *Sidecar {
	t.scMu.Lock()
	defer t.scMu.Unlock()
	return t.sc
}

func (t *Service) RotateKey(ctx context.Context) (json.RawMessage, error) {
	t.sync.flush()
	res, err := t.side().Call(ctx, map[string]any{"t": "key.rotate"})
	if err != nil {
		return nil, err
	}
	if res, err = t.keepNextKey(res); err != nil {
		return nil, err
	}
	t.scMu.Lock()
	defer t.scMu.Unlock()
	t.sc.Close()
	t.sc = nil
	sc, err := t.start(ctx)
	if err != nil {
		return nil, fmt.Errorf("the key changed but the sidecar did not restart: %w (restart Paprika)", err)
	}
	t.sc = sc
	t.log("time: chave trocada; sidecar reiniciado com " + shortID(sc.ID))
	return res, nil
}

func (t *Service) keepNextKey(res json.RawMessage) (json.RawMessage, error) {
	var out map[string]any
	if err := json.Unmarshal(res, &out); err != nil {
		return nil, err
	}
	secret, ok := out["nextSecret"].(string)
	if !ok {
		return res, nil
	}
	delete(out, "nextSecret")
	next, err := hex.DecodeString(secret)
	if err != nil || len(next) != 32 {
		return nil, errors.New("the sidecar returned a malformed key")
	}
	if t.opts.Keys == nil || t.opts.Keys.Rotated == nil {
		return nil, errors.New("the sidecar returned a key but nothing keeps it")
	}
	if err := t.opts.Keys.Rotated(next); err != nil {
		clear(next)
		return nil, fmt.Errorf("the key changed in the team but could not be saved in the keystore (%w): keep Paprika running and try again", err)
	}
	clear(next)
	return json.Marshal(out)
}

func (t *Service) Close() {
	t.mu.Lock()
	stopPres, stopDocs, stopPubs, stopPins, stopChat := t.stopPres, t.stopDocs, t.stopPubs, t.stopPins, t.stopChat
	t.stopPres, t.stopDocs, t.stopPubs, t.stopPins, t.stopChat = nil, nil, nil, nil, nil
	t.mu.Unlock()
	if stopPres != nil {
		stopPres()
	}
	if stopDocs != nil {
		stopDocs()
	}
	if stopPubs != nil {
		stopPubs()
	}
	if stopPins != nil {
		stopPins()
	}
	if stopChat != nil {
		stopChat()
	}
	t.store.SetWriteGuard(nil)
	t.cursorMu.Lock()
	cancelCursor, doneCursor := t.cursorCancel, t.cursorDone
	t.cursorWake, t.cursorCancel, t.cursorDone, t.cursorNext = nil, nil, nil, nil
	t.cursorMu.Unlock()
	if cancelCursor != nil {
		cancelCursor()
		<-doneCursor
	}
	t.sync.flush()
	t.sync.close()
	t.side().Close()
}

func (t *Service) onEvent(ev Event) {
	switch ev.Type() {
	case "status":
		raw, _ := json.Marshal(ev["status"])
		acc := accessOf(raw)
		t.mu.Lock()
		t.status = raw
		t.access = acc
		t.mu.Unlock()
		if acc.shared != nil {
			sharedCopy := make(map[string]bool, len(acc.shared))
			for id := range acc.shared {
				sharedCopy[id] = true
			}
			t.sync.enqueue(func() { t.sync.syncShared(sharedCopy) })
		}
		t.broadcast(t.statusMessage(raw))
	case "presence":
		peer, _ := ev["peer"].(string)
		data, _ := ev["data"].(map[string]any)
		if data == nil || len(peer) < 8 {
			return
		}
		if kind, _ := data["kind"].(string); kind == "cursor" {
			doc, _ := data["doc"].(string)
			left, _ := data["left"].(bool)
			msg := map[string]any{"type": "cursor", "peer": peer}
			if doc != "" {
				msg["workspaceId"] = doc
			}
			if left {
				msg["left"] = true
			} else {
				x, okX := data["x"].(float64)
				y, okY := data["y"].(float64)
				if !okX || !okY || math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(y) || math.IsInf(y, 0) {
					return
				}
				name, _ := ev["name"].(string)
				if name == "" {
					name = t.peerName(peer)
				}
				msg["name"] = name
				if page, _ := data["page"].(string); page != "" {
					msg["pageId"] = page
				}
				msg["x"] = x
				msg["y"] = y
			}
			if b, err := json.Marshal(msg); err == nil {
				t.broadcast(string(b))
			}
			return
		}
		if doc, _ := data["doc"].(string); doc != "" && doc != t.store.DocID() {
			return
		}
		agent, _ := data["agent"].(string)
		if agent == "" {
			return
		}
		actor, _ := data["actor"].(string)
		tool, _ := data["tool"].(string)
		if released, _ := data["released"].(bool); released {
			t.store.Presence.Release("peer:"+peer[:8]+":"+agent, actor)
			return
		}
		var nodes []string
		if arr, ok := data["nodes"].([]any); ok {
			for _, n := range arr {
				if s, ok := n.(string); ok {
					nodes = append(nodes, s)
				}
			}
		}
		name, _ := ev["name"].(string)
		if name == "" {
			name = t.peerName(peer)
		}
		t.store.Presence.Report("peer:"+peer[:8]+":"+agent, actor+" @ "+name, tool, nodes)
	case "peer":
		if state, _ := ev["state"].(string); state == "disconnected" {
			if peer, _ := ev["peer"].(string); peer != "" {
				if b, err := json.Marshal(map[string]any{"type": "cursor", "peer": peer, "left": true}); err == nil {
					t.broadcast(string(b))
				}
			}
		}
	case "remote":
		doc, _ := ev["doc"].(string)
		state, _ := json.Marshal(ev["state"])
		var by []string
		if arr, ok := ev["by"].([]any); ok {
			for _, b := range arr {
				if s, ok := b.(string); ok {
					by = append(by, s)
				}
			}
		}
		pushes := t.sync.pushes.Load()
		t.sync.enqueue(func() { t.sync.onRemote(doc, state, by, pushes) })
	case "log":
		t.log(fmt.Sprintf("sync: %v", ev["msg"]))
	case "rejected":
		t.log(fmt.Sprintf("sync: recusado %v (%v)", ev["peer"], ev["reason"]))
	case "joined":
		t.log(fmt.Sprintf("time: %v entrou com um convite", ev["name"]))
	case "removed":
		t.log(fmt.Sprintf("time: %v removido(a) do time", ev["peer"]))
	}
}

func (t *Service) peerName(id string) string {
	var st struct {
		Peers []struct{ ID, Name string } `json:"peers"`
	}
	t.mu.Lock()
	_ = json.Unmarshal(t.status, &st)
	t.mu.Unlock()
	for _, p := range st.Peers {
		if p.ID == id && p.Name != "" {
			return p.Name
		}
	}
	return shortID(id)
}

func (t *Service) statusMessage(raw json.RawMessage) string {
	b, _ := json.Marshal(map[string]any{"type": "team", "status": raw})
	return string(b)
}

func (t *Service) broadcast(msg string) {
	t.mu.Lock()
	ls := make([]func(string), 0, len(t.listeners))
	for _, fn := range t.listeners {
		ls = append(ls, fn)
	}
	t.mu.Unlock()
	for _, fn := range ls {
		fn(msg)
	}
}

func (t *Service) OnMessage(fn func(string)) func() {
	t.mu.Lock()
	defer t.mu.Unlock()
	id := t.nextID
	t.nextID++
	t.listeners[id] = fn
	return func() {
		t.mu.Lock()
		delete(t.listeners, id)
		t.mu.Unlock()
	}
}

func (t *Service) Recent() []string {
	t.mu.Lock()
	raw := t.status
	t.mu.Unlock()
	if raw == nil {
		return nil
	}
	return []string{t.statusMessage(raw)}
}

func (t *Service) Status(ctx context.Context) (json.RawMessage, error) {
	return t.side().Call(ctx, map[string]any{"t": "status"})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func errJSON(w http.ResponseWriter, code int, err error) {
	writeJSON(w, code, map[string]any{"error": err.Error()})
}

func readJSON(r *http.Request, v any) error {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return err
	}
	if len(body) == 0 {
		return nil
	}
	return json.Unmarshal(body, v)
}

func (t *Service) call(w http.ResponseWriter, r *http.Request, cmd map[string]any) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	res, err := t.side().Call(ctx, cmd)
	t.reply(w, res, err)
}

func (t *Service) callStarting(w http.ResponseWriter, r *http.Request, cmd map[string]any) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	if t.side() == nil {
		if err := t.ensureStarted(ctx); err != nil {
			errJSON(w, 400, err)
			return
		}
	}
	res, err := t.side().Call(ctx, cmd)
	t.reply(w, res, err)
}

func (t *Service) reply(w http.ResponseWriter, res json.RawMessage, err error) {
	if err != nil {
		errJSON(w, 400, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if len(res) == 0 || string(res) == "null" {
		res = json.RawMessage(`{}`)
	}
	_, _ = w.Write(res)
}

func (t *Service) Share(doc string) error {
	if doc == "" {
		doc = t.store.DocID()
	}
	errc := make(chan error, 1)
	if !t.sync.enqueue(func() { errc <- t.sync.share(doc) }) {
		return ErrNotStarted
	}
	select {
	case err := <-errc:
		return err
	case <-t.sync.stopped:
		return ErrNotStarted
	}
}

func (t *Service) Unshare(doc string) error {
	if doc == "" {
		doc = t.store.DocID()
	}
	errc := make(chan error, 1)
	if !t.sync.enqueue(func() { errc <- t.sync.unshare(doc) }) {
		return ErrNotStarted
	}
	select {
	case err := <-errc:
		return err
	case <-t.sync.stopped:
		return ErrNotStarted
	}
}

func (t *Service) Flush() { t.sync.flush() }

func (t *Service) Routes(r gin.IRoutes) {
	r.POST("/api/team/share", func(c *gin.Context) {
		var body struct {
			Doc string `json:"doc"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		if body.Doc == "" {
			body.Doc = t.store.DocID()
		}
		if err := t.Share(body.Doc); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		writeJSON(c.Writer, 200, map[string]any{"doc": body.Doc})
	})
	r.DELETE("/api/team/share/:doc", func(c *gin.Context) {
		doc := c.Param("doc")
		if err := t.Unshare(doc); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		writeJSON(c.Writer, 200, map[string]any{"doc": doc, "shared": false})
	})
	r.GET("/api/team", func(c *gin.Context) {
		t.scMu.Lock()
		sc, onStart := t.sc, t.onStart
		t.scMu.Unlock()
		if sc == nil && onStart != nil {
			t.reply(c.Writer, t.dormantStatus(), nil)
			return
		}
		t.call(c.Writer, c.Request, map[string]any{"t": "status"})
	})
	r.POST("/api/team/peers", func(c *gin.Context) {
		var body struct {
			Addr json.RawMessage `json:"addr"`
		}
		if err := readJSON(c.Request, &body); err != nil || len(body.Addr) == 0 {
			errJSON(c.Writer, 400, fmt.Errorf("body: {\"addr\": <endpoint address>}"))
			return
		}
		t.callStarting(c.Writer, c.Request, map[string]any{"t": "peer.add", "addr": body.Addr})
	})
	r.GET("/api/team/addr", func(c *gin.Context) {
		t.callStarting(c.Writer, c.Request, map[string]any{"t": "addr"})
	})
	r.POST("/api/team", func(c *gin.Context) {
		var body struct {
			Name string `json:"name"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.callStarting(c.Writer, c.Request, map[string]any{"t": "team.create", "name": body.Name})
	})
	r.POST("/api/team/invites", func(c *gin.Context) {
		var body struct {
			TTLSecs int    `json:"ttlSecs"`
			Role    string `json:"role"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		if body.TTLSecs <= 0 {
			body.TTLSecs = 3600
		}
		cmd := map[string]any{"t": "invite.create", "ttlSecs": body.TTLSecs}
		if body.Role != "" {
			cmd["role"] = body.Role
		}
		t.call(c.Writer, c.Request, cmd)
	})
	r.DELETE("/api/team/invites", func(c *gin.Context) {
		t.call(c.Writer, c.Request, map[string]any{"t": "invite.revoke"})
	})
	r.POST("/api/team/invites/inspect", func(c *gin.Context) {
		var body struct {
			Link string `json:"link"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.callStarting(c.Writer, c.Request, map[string]any{"t": "invite.inspect", "link": body.Link})
	})
	r.DELETE("/api/team/members/:key", func(c *gin.Context) {
		t.call(c.Writer, c.Request, map[string]any{"t": "member.remove", "key": c.Param("key")})
	})
	r.PUT("/api/team/members/:key/role", func(c *gin.Context) {
		var body struct {
			Role string `json:"role"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.call(c.Writer, c.Request, map[string]any{"t": "member.role", "key": c.Param("key"), "role": body.Role})
	})
	r.POST("/api/team/handover", func(c *gin.Context) {
		var body struct {
			Key string `json:"key"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.call(c.Writer, c.Request, map[string]any{"t": "team.handover", "key": body.Key})
	})
	r.PUT("/api/team/agents/cap", func(c *gin.Context) {
		var body struct {
			Role string `json:"role"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.call(c.Writer, c.Request, map[string]any{"t": "agents.cap", "role": body.Role})
	})
	r.POST("/api/team/leave", func(c *gin.Context) {
		t.call(c.Writer, c.Request, map[string]any{"t": "member.leave"})
	})
	r.POST("/api/team/rotate", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 60*time.Second)
		defer cancel()
		res, err := t.RotateKey(ctx)
		t.reply(c.Writer, res, err)
	})
	r.POST("/api/team/join", func(c *gin.Context) {
		var body struct {
			Link string `json:"link"`
		}
		if err := readJSON(c.Request, &body); err != nil {
			errJSON(c.Writer, 400, err)
			return
		}
		t.callStarting(c.Writer, c.Request, map[string]any{"t": "join", "link": body.Link})
	})
}

// LocalRole is this instance's role in the team ("" when it is not a member yet).
func (t *Service) LocalRole() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.access.role
}

var roleRank = map[string]int{"viewer": 1, "commenter": 2, "editor": 3, "admin": 4}

type access struct {
	inTeam   bool
	member   bool
	role     string
	agentCap string
	shared   map[string]bool
}

func accessOf(raw json.RawMessage) access {
	var st struct {
		Team *struct {
			Member   bool   `json:"member"`
			Role     string `json:"role"`
			AgentCap string `json:"agentCap"`
		} `json:"team"`
		Docs []struct {
			ID string `json:"id"`
		} `json:"docs"`
	}
	if json.Unmarshal(raw, &st) != nil || st.Team == nil {
		return access{}
	}
	if !st.Team.Member {
		return access{inTeam: true}
	}
	shared := make(map[string]bool, len(st.Docs))
	for _, d := range st.Docs {
		shared[d.ID] = true
	}
	return access{inTeam: true, member: true, role: st.Team.Role, agentCap: st.Team.AgentCap, shared: shared}
}

func (t *Service) guard(docID, actor string, comment bool) error {
	t.mu.Lock()
	a := t.access
	t.mu.Unlock()
	if !a.shared[docID] {
		return nil
	}
	role, who, fix := a.role, "your role in the team is", "ask a team admin to change your role"
	if scope := t.agentScope(actor); scope != "" {
		if roleRank[scope] < roleRank[role] {
			role, who, fix = scope, "this agent's token is", "the owner can raise the token's scope in Settings › Agents"
		}
	} else if strings.HasPrefix(actor, "agent:") && a.agentCap != "" && roleRank[a.agentCap] < roleRank[role] {
		role, who, fix = a.agentCap, "agents of this instance are capped at", "the person running this Paprika can lift the cap"
	}
	switch {
	case role == "viewer":
		return fmt.Errorf("%w: %s viewer, so this shared workspace is read only; %s", server.ErrReadOnly, who, fix)
	case role == "commenter" && !comment:
		return fmt.Errorf("%w: %s commenter, so only comments and replies can be added in this shared workspace; %s", server.ErrReadOnly, who, fix)
	}
	return nil
}
