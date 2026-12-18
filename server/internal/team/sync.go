package team

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/server"
)

type syncer struct {
	t *Service

	mu      sync.Mutex
	cond    *sync.Cond
	queue   []func()
	stop    bool
	stopped chan struct{}

	shared    map[string]bool
	pinSnaps  map[string]*pinSnap
	chatSnaps map[string]*chatSnap
	lastID    string
	last      *core.Document
	pushes    atomic.Int64
}

func newSyncer(t *Service) *syncer {
	s := &syncer{t: t, shared: map[string]bool{}, stopped: make(chan struct{})}
	s.cond = sync.NewCond(&s.mu)
	go s.run()
	return s
}

func (s *syncer) enqueue(fn func()) bool {
	s.mu.Lock()
	if s.stop {
		s.mu.Unlock()
		return false
	}
	s.queue = append(s.queue, fn)
	s.mu.Unlock()
	s.cond.Signal()
	return true
}

func (s *syncer) run() {
	defer close(s.stopped)
	for {
		s.mu.Lock()
		for len(s.queue) == 0 && !s.stop {
			s.cond.Wait()
		}
		if s.stop {
			clear(s.queue)
			s.queue = nil
			s.mu.Unlock()
			return
		}
		fn := s.queue[0]
		s.queue[0] = nil
		s.queue = s.queue[1:]
		s.mu.Unlock()
		fn()
	}
}

func (s *syncer) close() {
	s.mu.Lock()
	s.stop = true
	s.mu.Unlock()
	s.cond.Broadcast()
	<-s.stopped
}

func (s *syncer) flush() {
	done := make(chan struct{})
	if !s.enqueue(func() { close(done) }) {
		return
	}
	select {
	case <-done:
	case <-s.stopped:
	}
}

func (s *syncer) call(cmd map[string]any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	res, err := s.t.side().Call(ctx, cmd)
	if err == nil && cmd["t"] == "local" {
		s.pushes.Add(1)
	}
	return res, err
}

func metaKey(doc string) string { return "team.synced." + doc }

func (s *syncer) syncedVersion(doc string) int64 {
	var v string
	if err := s.t.store.DB().QueryRow(`SELECT value FROM meta WHERE key = ?`, metaKey(doc)).Scan(&v); err != nil {
		return -1
	}
	n, _ := strconv.ParseInt(v, 10, 64)
	return n
}

func (s *syncer) setSynced(doc string, version int64) {
	_, _ = s.t.store.DB().Exec(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		metaKey(doc), strconv.FormatInt(version, 10))
}

func (s *syncer) docVersion(doc string) int64 {
	var v int64
	_ = s.t.store.DB().QueryRow(`SELECT version FROM documents WHERE id = ?`, doc).Scan(&v)
	return v
}

func (s *syncer) start() {
	if res, err := s.call(map[string]any{"t": "docs"}); err == nil {
		var ids []string
		_ = json.Unmarshal(res, &ids)
		for _, id := range ids {
			s.shared[id] = true
		}
	}
	s.lastID = s.t.store.DocID()
	s.last = s.t.store.Doc()
	s.reconcile(s.lastID)
	for id := range s.shared {
		s.pullPinsFromSidecar(id)
		s.pushPins(id)
		s.pullChatFromSidecar(id)
		s.pushChat(id)
	}
}

func (s *syncer) reconcile(doc string) {
	if !s.shared[doc] {
		return
	}
	raw, err := s.call(map[string]any{"t": "state", "doc": doc})
	if err != nil {
		s.t.log("sync: " + err.Error())
		return
	}
	state, err := stateDoc(raw)
	if err != nil {
		return
	}
	s.syncMeta(doc, raw)
	s.adoptVersions(doc, raw)
	if s.syncedVersion(doc) == s.docVersion(doc) {
		s.applyRemote(doc, state, "peer:time", "sincronizar com o time")
		return
	}
	cur, err := s.t.store.WorkspaceDocument(doc)
	if err != nil {
		return
	}
	if changes := Diff(state, cur); len(changes) > 0 {
		if _, err := s.call(map[string]any{"t": "local", "doc": doc, "author": "user", "changes": changes}); err != nil {
			s.t.log("sync: " + err.Error())
			return
		}
	}
	s.setSynced(doc, s.docVersion(doc))
}

func (s *syncer) onChange(ev server.ChangeEvent) {
	switch ev.Kind {
	case "open":
		s.lastID, s.last = ev.DocID, ev.Doc
		s.reconcile(ev.DocID)
		return
	case "remote":
		if ev.DocID == s.lastID {
			s.last = ev.Doc
		}
		s.setSynced(ev.DocID, ev.Version)
		return
	}
	prev := s.last
	if ev.DocID != s.lastID || prev == nil {
		s.lastID, s.last = ev.DocID, ev.Doc
		return
	}
	s.last = ev.Doc
	if !s.shared[ev.DocID] {
		return
	}
	changes := Diff(prev, ev.Doc)
	if len(changes) == 0 {
		s.setSynced(ev.DocID, ev.Version)
		return
	}
	cmd := map[string]any{"t": "local", "doc": ev.DocID, "author": ev.Actor, "changes": changes}
	if scope := s.t.agentScope(ev.Actor); scope != "" {
		cmd["scope"] = scope
	}
	if _, err := s.call(cmd); err != nil {
		s.t.log("sync: change set refused: " + err.Error())
		return
	}
	s.setSynced(ev.DocID, ev.Version)
}

func (s *syncer) onRemote(doc string, rawState json.RawMessage, by []string, pushes int64) {
	s.shared[doc] = true
	if s.pushes.Load() != pushes {
		if fresh, err := s.call(map[string]any{"t": "state", "doc": doc}); err == nil {
			rawState = fresh
		}
	}
	state, err := stateDoc(rawState)
	if err != nil {
		s.t.log("sync: invalid state from the sidecar: " + err.Error())
		return
	}
	who := strings.Join(by, ", ")
	if who == "" {
		who = "time"
	}
	s.applyRemote(doc, state, "peer:"+who, "time: "+who)
	s.adoptMeta(doc, rawState)
	s.adoptVersions(doc, rawState)
	s.pullPins(doc, rawState)
	s.pushPins(doc)
	s.pullChat(doc, rawState)
	s.pushChat(doc)
}

func (s *syncer) applyRemote(doc string, state *core.Document, actor, label string) {
	res, err := s.t.store.ApplyRemote(doc, state.Str("name"), actor, label, func(cur *core.Document) []any {
		return RemoteOps(cur, state)
	})
	if err != nil {
		s.t.log("sync: " + err.Error())
		return
	}
	if len(res.Failed) > 0 {
		s.t.log(fmt.Sprintf("sync: %d de %d operações do time recusadas pelo core (merge inválido): %s", len(res.Failed), res.Ops, res.Failed[0]))
	}
	if doc != s.t.store.DocID() {
		s.setSynced(doc, s.docVersion(doc))
	}
}

func stateOf(doc *core.Document) json.RawMessage {
	v := viewOf(doc)
	nodes := jsonv.NewObject()
	for _, id := range v.order {
		n := v.nodes[id].Spread()
		n.Set("parentId", nullable(v.parent[id]))
		if kids, ok := v.children[id]; ok {
			arr := make([]any, len(kids))
			for i, k := range kids {
				arr[i] = k
			}
			n.Set("children", arr)
		} else if core.HasTreeChildren(n.Str("type")) {
			n.Set("children", []any{})
		}
		nodes.Set(id, n)
	}
	roots := make([]any, len(v.children[""]))
	for i, k := range v.children[""] {
		roots[i] = k
	}
	return raw(jsonv.NewObject("name", v.name, "rootIds", roots, "nodes", nodes, "tokens", v.tokens, "modes", v.modes))
}

func (s *syncer) syncShared(shared map[string]bool) {
	for id := range s.shared {
		if !shared[id] {
			delete(s.shared, id)
			delete(s.pinSnaps, id)
			delete(s.chatSnaps, id)
		}
	}
	for id := range shared {
		s.shared[id] = true
	}
}

func (s *syncer) share(doc string) error {
	if s.shared[doc] {
		return fmt.Errorf("workspace %s is already shared", doc)
	}
	d, err := s.t.store.WorkspaceDocument(doc)
	if err != nil {
		return err
	}
	state := withChatState(s.t.store, doc, withPinState(s.t.store, doc, stateOf(d)))
	if m, err := s.t.store.SyncMeta(doc); err == nil {
		state.(map[string]any)["meta"] = metaState(m)
	}
	res, err := s.call(map[string]any{"t": "share", "doc": doc, "author": "user", "state": state})
	if err != nil {
		return err
	}
	s.shared[doc] = true
	var reply struct {
		Reshared bool `json:"reshared"`
	}
	_ = json.Unmarshal(res, &reply)
	if reply.Reshared {
		if raw, err := s.call(map[string]any{"t": "state", "doc": doc}); err == nil {
			if curState, err := stateDoc(raw); err == nil {
				if changes := Diff(curState, d); len(changes) > 0 {
					if _, err := s.call(map[string]any{"t": "local", "doc": doc, "author": "user", "changes": changes}); err != nil {
						s.t.log("sync: " + err.Error())
					}
				}
			}
			s.syncMeta(doc, raw)
			s.adoptVersions(doc, raw)
		}
	}
	if exported, err := s.t.store.ExportPins(doc); err == nil {
		if s.pinSnaps == nil {
			s.pinSnaps = map[string]*pinSnap{}
		}
		s.pinSnaps[doc] = snapFrom(exported)
	}
	if exported, err := s.t.store.ExportChat(doc); err == nil {
		if s.chatSnaps == nil {
			s.chatSnaps = map[string]*chatSnap{}
		}
		s.chatSnaps[doc] = chatSnapFrom(exported)
	}
	s.pushPins(doc)
	s.pushChat(doc)
	s.pushVersions(doc, nil)
	if doc == s.lastID {
		s.last = d
	}
	s.setSynced(doc, s.docVersion(doc))
	return nil
}

func (s *syncer) unshare(doc string) error {
	if _, err := s.call(map[string]any{"t": "unshare", "doc": doc}); err != nil {
		return err
	}
	delete(s.shared, doc)
	delete(s.pinSnaps, doc)
	delete(s.chatSnaps, doc)
	return nil
}

func metaState(m server.DocMeta) map[string]any {
	out := map[string]any{"kind": m.Kind}
	if m.Kind == server.KindLibrary {
		out["description"] = m.Description
	}
	return out
}

func remoteMeta(rawState json.RawMessage) (server.DocMeta, bool) {
	var st struct {
		Meta *server.DocMeta `json:"meta"`
	}
	if json.Unmarshal(rawState, &st) != nil || st.Meta == nil {
		return server.DocMeta{}, false
	}
	return *st.Meta, true
}

// adoptMeta makes document doc what the team shares it as (a library stays one on every peer, ADR 0007).
func (s *syncer) adoptMeta(doc string, rawState json.RawMessage) {
	m, ok := remoteMeta(rawState)
	if !ok {
		return
	}
	if _, err := s.t.store.AdoptSyncMeta(doc, m); err != nil {
		s.t.log("sync: meta: " + err.Error())
	}
}

// syncMeta, on reconcile, sends the kind (and a library's description) of a document shared before they travelled, and
// otherwise adopts what the team has.
func (s *syncer) syncMeta(doc string, rawState json.RawMessage) {
	if remote, ok := remoteMeta(rawState); ok && remote.Kind != "" {
		s.adoptMeta(doc, rawState)
		return
	}
	local, err := s.t.store.SyncMeta(doc)
	if err != nil {
		return
	}
	var changes []Change
	for k, v := range metaState(local) {
		changes = append(changes, Change{"k": "meta", "key": k, "value": v})
	}
	if _, err := s.call(map[string]any{"t": "local", "doc": doc, "author": "user", "changes": changes}); err != nil {
		s.t.log("sync: meta: " + err.Error())
	}
}
