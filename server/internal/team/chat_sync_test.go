package team

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func TestChatReplicatesBetweenTwoInstances(t *testing.T) {
	a, b := linked(t)
	if _, err := a.store.Apply(ops(t, `[{"op":"create","node":{"type":"frame","id":"hero","name":"Hero","width":320,"height":200,"fill":"#ffffff"}}]`), "user", "hero"); err != nil {
		t.Fatal(err)
	}
	// Pre-share message travels with the initial share state.
	initial, err := a.store.PostChat("", server.NewChatMessage{
		Text:    "Mensagem antes de compartilhar",
		NodeIDs: []string{"hero"},
	}, "user")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.team.Share(""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B shares the workspace and receives pre-share chat", func() bool {
		list, err := b.store.ListChat(server.ChatFilter{WorkspaceID: a.store.DocID()})
		return err == nil && len(list.Messages) == 1 && list.Messages[0].ID == initial.ID &&
			list.Messages[0].Text == "Mensagem antes de compartilhar" &&
			len(list.Messages[0].NodeIDs) == 1 && list.Messages[0].NodeIDs[0] == "hero"
	})

	// Live message from A directed to an agent citing a node reaches B.
	msgA, err := a.store.PostChat("", server.NewChatMessage{
		Text:    "Ajusta o espaçamento do Hero",
		To:      "agent:claude",
		NodeIDs: []string{"hero"},
	}, "user")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives live chat from A", func() bool {
		list, err := b.store.ListChat(server.ChatFilter{WorkspaceID: a.store.DocID()})
		if err != nil || len(list.Messages) != 2 {
			return false
		}
		got := list.Messages[1]
		return got.ID == msgA.ID && got.To == "agent:claude" && got.Text == "Ajusta o espaçamento do Hero" &&
			len(got.Nodes) == 1 && got.Nodes[0].Name == "Hero"
	})

	// Agent reply from B reaches A with agent author preserved.
	msgB, err := b.store.PostChat(a.store.DocID(), server.NewChatMessage{
		Text:    "Espaçamento ajustado.",
		To:      "people",
		NodeIDs: []string{"hero"},
	}, "agent:claude")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "A receives agent reply from B", func() bool {
		list, err := a.store.ListChat(server.ChatFilter{WorkspaceID: a.store.DocID()})
		if err != nil || len(list.Messages) != 3 {
			return false
		}
		got := list.Messages[2]
		return got.ID == msgB.ID && got.Author == "agent:claude" && got.To == "people" && got.Text == "Espaçamento ajustado."
	})
}

func TestChatRespectsTeamRolesAndSigning(t *testing.T) {
	ana := newInstance(t, "Ana")
	carla := newInstance(t, "Carla")
	dani := newInstance(t, "Dani")

	call(t, ana, map[string]any{"t": "team.create", "name": "Estúdio"})
	invite := func(role string, peer *instance) {
		var inv struct {
			Link string `json:"link"`
		}
		_ = json.Unmarshal(call(t, ana, map[string]any{"t": "invite.create", "ttlSecs": 600, "role": role}), &inv)
		call(t, peer, map[string]any{"t": "join", "link": inv.Link})
	}
	invite("commenter", carla)
	invite("viewer", dani)

	if _, err := ana.store.Apply(ops(t, `[{"op":"create","node":{"type":"frame","id":"card","width":120,"height":80}}]`), "user", "card"); err != nil {
		t.Fatal(err)
	}
	if err := ana.team.Share(""); err != nil {
		t.Fatal(err)
	}
	docID := ana.store.DocID()
	eventually(t, "Carla receives shared workspace", func() bool { return core.GetNode(carla.store.Doc(), "card") != nil })
	eventually(t, "Dani receives shared workspace", func() bool { return core.GetNode(dani.store.Doc(), "card") != nil })

	// Commenter cannot edit canvas ops, but CAN post signed chat messages that replicate to Ana.
	eventually(t, "Carla guard sees shared workspace as commenter", func() bool {
		_, err := carla.store.Apply(ops(t, `[{"op":"update","id":"card","props":{"width":200}}]`), "user", "resize")
		return errors.Is(err, server.ErrReadOnly)
	})
	commenterMsg, err := carla.store.PostChat(docID, server.NewChatMessage{
		Text:    "Comentário da Carla pelo chat",
		NodeIDs: []string{"card"},
	}, "user")
	if err != nil {
		t.Fatalf("commenter should be allowed to post chat: %v", err)
	}
	eventually(t, "Ana receives Carla's commenter chat message", func() bool {
		list, err := ana.store.ListChat(server.ChatFilter{WorkspaceID: docID})
		return err == nil && len(list.Messages) == 1 && list.Messages[0].ID == commenterMsg.ID &&
			list.Messages[0].Text == "Comentário da Carla pelo chat"
	})

	// Viewer is refused locally with ErrReadOnly.
	eventually(t, "Dani guard sees shared workspace as viewer", func() bool {
		_, err := dani.store.PostChat(docID, server.NewChatMessage{Text: "viewer tentando falar"}, "user")
		return errors.Is(err, server.ErrReadOnly)
	})

	// Agent capped at commenter can still post chat signed with its cert and reaches peers.
	call(t, ana, map[string]any{"t": "agents.cap", "role": "commenter"})
	eventually(t, "Ana's agents capped at commenter", func() bool {
		_, err := ana.store.Apply(ops(t, `[{"op":"update","id":"card","props":{"width":210}}]`), "agent:codex", "resize")
		return errors.Is(err, server.ErrReadOnly)
	})
	agentMsg, err := ana.store.PostChat(docID, server.NewChatMessage{Text: "Mensagem do agente commenter"}, "agent:codex")
	if err != nil {
		t.Fatalf("commenter-capped agent should be allowed to post chat: %v", err)
	}
	eventually(t, "Carla receives Ana's commenter-capped agent chat", func() bool {
		list, err := carla.store.ListChat(server.ChatFilter{WorkspaceID: docID})
		if err != nil {
			return false
		}
		for _, m := range list.Messages {
			if m.ID == agentMsg.ID && m.Author == "agent:codex" {
				return true
			}
		}
		return false
	})

	// Even if a viewer forges a local chat envelope directly via the sidecar, Ana rejects it on signature/role check.
	call(t, dani, map[string]any{
		"t":      "local",
		"doc":    docID,
		"author": "user",
		"changes": []any{
			map[string]any{
				"k":  "chat",
				"id": "forged-by-viewer",
				"value": map[string]any{
					"author":    "user",
					"text":      "mensagem forjada por viewer",
					"createdAt": 1700000009000,
				},
			},
		},
	})
	eventually(t, "Ana rejects Dani's viewer chat envelope", func() bool {
		var st struct {
			Rejected int `json:"rejected"`
		}
		_ = json.Unmarshal(call(t, ana, map[string]any{"t": "status"}), &st)
		return st.Rejected >= 1
	})
	list, err := ana.store.ListChat(server.ChatFilter{WorkspaceID: docID})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range list.Messages {
		if m.ID == "forged-by-viewer" {
			t.Fatalf("forged viewer chat message was accepted into Ana's store")
		}
	}
}

func BenchmarkApplySyncedChat(b *testing.B) {
	dir := b.TempDir()
	store, err := server.OpenStore(dir+"/p.db", server.OpenOptions{Poll: -1})
	if err != nil {
		b.Fatal(err)
	}
	defer store.Close()
	docID := store.DocID()
	b.ResetTimer()
	for i := range b.N {
		msg := server.ChatMessage{
			ID:        fmt.Sprintf("msg-%d", i),
			Author:    "user",
			To:        "agent:claude",
			Text:      "Sincronizando mensagem de chat no modo time",
			NodeIDs:   []string{"n1"},
			CreatedAt: int64(1700000000000 + i),
		}
		if err := store.ApplySyncedChat(docID, msg); err != nil {
			b.Fatal(err)
		}
	}
}
