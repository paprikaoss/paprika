package team

import (
	"cmp"
	"encoding/json"
	"slices"

	"github.com/paprikaoss/paprika/server/internal/server"
)

type chatSnap struct {
	seen map[string]bool
}

func (s *syncer) chatSnap(doc string) *chatSnap {
	if s.chatSnaps == nil {
		s.chatSnaps = map[string]*chatSnap{}
	}
	if s.chatSnaps[doc] == nil {
		s.chatSnaps[doc] = &chatSnap{seen: map[string]bool{}}
	}
	return s.chatSnaps[doc]
}

func chatSnapFrom(msgs []server.ChatMessage) *chatSnap {
	out := &chatSnap{seen: make(map[string]bool, len(msgs))}
	for _, m := range msgs {
		out.seen[m.ID] = true
	}
	return out
}

func (s *syncer) pushChat(doc string) {
	if !s.shared[doc] {
		return
	}
	cur, err := s.t.store.ExportChat(doc)
	if err != nil {
		s.t.log("sync: chat: " + err.Error())
		return
	}
	snap := s.chatSnap(doc)
	// Group unsent messages by author so each batch is signed by the right member/agent key and cap.
	type batch struct {
		author  string
		ids     []string
		changes []any
	}
	var batches []batch
	for _, m := range cur {
		if snap.seen[m.ID] {
			continue
		}
		var v any
		if json.Unmarshal([]byte(m.SyncJSON()), &v) != nil {
			continue
		}
		author := m.Author
		if author == "" {
			author = "user"
		}
		change := map[string]any{"k": "chat", "id": m.ID, "value": v}
		if len(batches) > 0 && batches[len(batches)-1].author == author {
			batches[len(batches)-1].ids = append(batches[len(batches)-1].ids, m.ID)
			batches[len(batches)-1].changes = append(batches[len(batches)-1].changes, change)
		} else {
			batches = append(batches, batch{author: author, ids: []string{m.ID}, changes: []any{change}})
		}
	}
	for _, b := range batches {
		cmd := map[string]any{"t": "local", "doc": doc, "author": b.author, "changes": b.changes}
		if scope := s.t.agentScope(b.author); scope != "" {
			cmd["scope"] = scope
		}
		if _, err := s.call(cmd); err != nil {
			s.t.log("sync: chat: " + err.Error())
			return
		}
		for _, id := range b.ids {
			snap.seen[id] = true
		}
	}
}

func (s *syncer) pullChat(doc string, raw json.RawMessage) {
	var top map[string]json.RawMessage
	if json.Unmarshal(raw, &top) != nil {
		return
	}
	if _, ok := top["chat"]; !ok {
		return
	}
	var st struct {
		Chat map[string]json.RawMessage `json:"chat"`
	}
	if json.Unmarshal(raw, &st) != nil {
		return
	}
	local, err := s.t.store.ExportChat(doc)
	if err != nil {
		s.t.log("sync: chat: " + err.Error())
		return
	}
	have := make(map[string]bool, len(local))
	for _, m := range local {
		have[m.ID] = true
	}
	snap := s.chatSnap(doc)
	incoming := make([]server.ChatMessage, 0, len(st.Chat))
	for id, rawMsg := range st.Chat {
		if id == "" {
			continue
		}
		if have[id] {
			snap.seen[id] = true
			continue
		}
		var body struct {
			Author    string   `json:"author"`
			To        string   `json:"to"`
			Text      string   `json:"text"`
			NodeIDs   []string `json:"nodeIds"`
			CreatedAt int64    `json:"createdAt"`
		}
		if json.Unmarshal(rawMsg, &body) != nil {
			continue
		}
		incoming = append(incoming, server.ChatMessage{
			ID:          id,
			WorkspaceID: doc,
			Author:      body.Author,
			To:          body.To,
			Text:        body.Text,
			NodeIDs:     body.NodeIDs,
			CreatedAt:   body.CreatedAt,
		})
	}
	slices.SortFunc(incoming, func(a, b server.ChatMessage) int {
		if c := cmp.Compare(a.CreatedAt, b.CreatedAt); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
	for _, msg := range incoming {
		if err := s.t.store.ApplySyncedChat(doc, msg); err != nil {
			s.t.log("sync: chat: " + err.Error())
			continue
		}
		snap.seen[msg.ID] = true
	}
}

func (s *syncer) pullChatFromSidecar(doc string) {
	raw, err := s.call(map[string]any{"t": "state", "doc": doc})
	if err != nil {
		return
	}
	s.pullChat(doc, raw)
}

func withChatState(store *server.Store, doc string, state any) any {
	obj, ok := state.(map[string]any)
	if !ok || obj == nil {
		return state
	}
	if chat := store.ChatSyncMap(doc); len(chat) > 0 {
		obj["chat"] = chat
	}
	return obj
}
