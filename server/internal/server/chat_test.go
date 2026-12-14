package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestChatStorePaginationAndValidation(t *testing.T) {
	s, _ := openTemp(t)

	// Create a node to cite.
	if _, err := s.Apply([]any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "frame", "id", "hero", "name", "Hero", "x", 0.0, "y", 0.0, "width", 400.0, "height", 200.0)),
	}, "seed", "user"); err != nil {
		t.Fatal(err)
	}

	// Blank and oversized text rejected.
	if _, err := s.PostChat("", NewChatMessage{Text: "   "}, "user"); !errors.Is(err, ErrChatInput) {
		t.Fatalf("expected ErrChatInput on blank, got %v", err)
	}
	if _, err := s.PostChat("", NewChatMessage{Text: strings.Repeat("a", MaxChatText+1)}, "user"); !errors.Is(err, ErrChatInput) {
		t.Fatalf("expected ErrChatInput on >MaxChatText, got %v", err)
	}
	if _, err := s.PostChat("", NewChatMessage{Text: "hi", To: "bogus"}, "user"); !errors.Is(err, ErrChatInput) {
		t.Fatalf("expected ErrChatInput on invalid to, got %v", err)
	}
	if _, err := s.PostChat("", NewChatMessage{Text: "hi", NodeIDs: []string{"no-such-node"}}, "user"); !errors.Is(err, ErrChatInput) {
		t.Fatalf("expected ErrChatInput on unknown nodeId, got %v", err)
	}

	// Post 5 messages with node citation and inline link.
	wsID := s.DocID()
	for i := 1; i <= 5; i++ {
		to := ""
		if i == 2 {
			to = "agent:claude"
		} else if i == 3 {
			to = "people"
		}
		var nodeIDs []string
		text := fmt.Sprintf("Message %d", i)
		if i == 1 {
			nodeIDs = []string{"hero", "hero"}
			text = fmt.Sprintf("Check https://local.test/w/%s?node=hero please", wsID)
		}
		msg, err := s.PostChat("", NewChatMessage{Text: text, To: to, NodeIDs: nodeIDs}, "user")
		if err != nil {
			t.Fatalf("post %d: %v", i, err)
		}
		if msg.Seq != int64(i) {
			t.Fatalf("msg %d seq = %d", i, msg.Seq)
		}
		if i == 1 {
			if len(msg.NodeIDs) != 1 || msg.NodeIDs[0] != "hero" {
				t.Fatalf("expected deduped nodeIds [hero], got %+v", msg.NodeIDs)
			}
			if len(msg.Nodes) != 1 || msg.Nodes[0].Name != "Hero" || msg.Nodes[0].Missing {
				t.Fatalf("expected decorated node Hero, got %+v", msg.Nodes)
			}
			if len(msg.Links) != 1 || len(msg.Links[0].Nodes) != 1 || msg.Links[0].Nodes[0].ID != "hero" {
				t.Fatalf("expected resolved link to hero, got %+v", msg.Links)
			}
		}
	}

	// Default latest page with limit=2 returns [4, 5] and hasMore=true.
	page1, err := s.ListChat(ChatFilter{Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(page1.Messages) != 2 || page1.Messages[0].Seq != 4 || page1.Messages[1].Seq != 5 || !page1.HasMore {
		t.Fatalf("page1 = %+v", page1)
	}

	// Backward pagination before seq 4 returns [2, 3] and hasMore=true.
	page2, err := s.ListChat(ChatFilter{Limit: 2, BeforeSeq: page1.Messages[0].Seq})
	if err != nil {
		t.Fatal(err)
	}
	if len(page2.Messages) != 2 || page2.Messages[0].Seq != 2 || page2.Messages[1].Seq != 3 || !page2.HasMore {
		t.Fatalf("page2 = %+v", page2)
	}

	// Backward pagination before seq 2 returns [1] and hasMore=false.
	page3, err := s.ListChat(ChatFilter{Limit: 2, BeforeSeq: page2.Messages[0].Seq})
	if err != nil {
		t.Fatal(err)
	}
	if len(page3.Messages) != 1 || page3.Messages[0].Seq != 1 || page3.HasMore {
		t.Fatalf("page3 = %+v", page3)
	}

	// Deleting node marks cited node as missing on read.
	if _, err := s.Apply([]any{jsonv.NewObject("op", "delete", "id", "hero")}, "del", "user"); err != nil {
		t.Fatal(err)
	}
	reloaded, err := s.ListChat(ChatFilter{Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(reloaded.Messages[0].Nodes) != 1 || !reloaded.Messages[0].Nodes[0].Missing {
		t.Fatalf("expected missing=true after delete, got %+v", reloaded.Messages[0].Nodes)
	}
}

func TestChatMCPAndWaitForChat(t *testing.T) {
	s, _ := openTemp(t)
	if _, err := s.Apply([]any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "frame", "id", "card", "name", "Pricing", "x", 0.0, "y", 0.0, "width", 300.0, "height", 200.0)),
	}, "seed", "user"); err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	claude := NewMCP(s, "agent:claude", nil)
	codex := NewMCP(s, "agent:codex", nil)

	// Human posts for claude and for people.
	if _, err := s.PostChat("", NewChatMessage{Text: "For team only", To: "people"}, "user"); err != nil {
		t.Fatal(err)
	}
	mClaude, err := s.PostChat("", NewChatMessage{Text: "Claude please check", To: "agent:claude", NodeIDs: []string{"card"}}, "user")
	if err != nil {
		t.Fatal(err)
	}

	// read_chat defaults to to="all" (sees both).
	all := structuredOf(t, claude.CallTool(ctx, "read_chat", jsonv.NewObject(), true))
	if len(all.Arr("messages")) != 2 {
		t.Fatalf("read_chat all: want 2, got %d", len(all.Arr("messages")))
	}

	// read_chat to="agents" filters by agent name.
	forClaude := structuredOf(t, claude.CallTool(ctx, "read_chat", jsonv.NewObject("to", "agents"), true))
	if len(forClaude.Arr("messages")) != 1 || forClaude.Arr("messages")[0].(*jsonv.Object).Str("id") != mClaude.ID {
		t.Fatalf("claude agents filter: %v", forClaude)
	}
	forCodex := structuredOf(t, codex.CallTool(ctx, "read_chat", jsonv.NewObject("to", "agents"), true))
	if len(forCodex.Arr("messages")) != 0 {
		t.Fatalf("codex should not see claude-only message: %v", forCodex)
	}

	// Agent replies via post_chat (defaults to "people") with nodeIds.
	posted := structuredOf(t, claude.CallTool(ctx, "post_chat", jsonv.NewObject("text", "Updated spacing.", "nodeIds", []any{"card"}), true))
	replyMsg := posted.Obj("message")
	if replyMsg.Str("author") != "agent:claude" || replyMsg.Str("to") != "people" {
		t.Fatalf("post_chat reply = %v", replyMsg)
	}
	since := posted.Num("rev")

	// Agent's own message to "" must NOT wake itself in wait_for_chat, and "people" must not wake codex.
	if _, err := s.PostChat("", NewChatMessage{Text: "Self ping", To: ""}, "agent:claude"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PostChat("", NewChatMessage{Text: "People note", To: "people"}, "user"); err != nil {
		t.Fatal(err)
	}
	timedOut := structuredOf(t, claude.CallTool(ctx, "wait_for_chat", jsonv.NewObject("since", since, "timeoutMs", 200.0), true))
	if !timedOut.Bool("timedOut") || len(timedOut.Arr("messages")) != 0 {
		t.Fatalf("claude should have timed out on own/people messages: %v", timedOut)
	}

	// Async human message wakes wait_for_chat promptly.
	waitSince := timedOut.Num("rev")
	go func() {
		time.Sleep(100 * time.Millisecond)
		_, _ = s.PostChat("", NewChatMessage{Text: "Follow up for everyone", To: ""}, "user")
	}()
	woke := structuredOf(t, claude.CallTool(ctx, "wait_for_chat", jsonv.NewObject("since", waitSince, "timeoutMs", 4000.0), true))
	if woke.Bool("timedOut") || len(woke.Arr("messages")) != 1 {
		t.Fatalf("wait_for_chat should wake with 1 message: %v", woke)
	}
}

func TestChatHTTPAndRoles(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// POST /api/chat
	reqBody := `{"text":"Hello from canvas","to":""}`
	code, body, _ := httpDo(t, srv, http.MethodPost, "/api/chat", nil, reqBody)
	if code != http.StatusCreated {
		t.Fatalf("POST /api/chat: %d %s", code, body)
	}
	var created struct {
		Message ChatMessage `json:"message"`
		Rev     int64       `json:"rev"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}
	if created.Message.Author != "user" || created.Message.Text != "Hello from canvas" || created.Rev < 1 {
		t.Fatalf("created = %+v", created)
	}

	// GET /api/chat
	code, body, _ = httpDo(t, srv, http.MethodGet, "/api/chat", nil, "")
	if code != http.StatusOK {
		t.Fatalf("GET /api/chat: %d %s", code, body)
	}
	var listed ChatList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Messages) != 1 || listed.Messages[0].ID != created.Message.ID {
		t.Fatalf("listed = %+v", listed)
	}

	// Viewer cannot post; commenter CAN post (checkWrite with isComment=true).
	s.SetWriteGuard(func(_ string, actor string, isComment bool) error {
		if strings.Contains(actor, "viewer") {
			return ErrReadOnly
		}
		if strings.Contains(actor, "commenter") && !isComment {
			return ErrReadOnly
		}
		return nil
	})
	if _, err := s.PostChat("", NewChatMessage{Text: "viewer tries"}, "agent:viewer"); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("viewer should get ErrReadOnly, got %v", err)
	}
	if _, err := s.PostChat("", NewChatMessage{Text: "commenter allowed"}, "agent:commenter"); err != nil {
		t.Fatalf("commenter should be allowed to post chat: %v", err)
	}
	// HTTP 403 when guard rejects "user".
	s.SetWriteGuard(func(_ string, _ string, _ bool) error { return ErrReadOnly })
	code, _, _ = httpDo(t, srv, http.MethodPost, "/api/chat", nil, reqBody)
	if code != http.StatusForbidden {
		t.Fatalf("viewer POST /api/chat: want 403, got %d", code)
	}
}

func BenchmarkChatPost(b *testing.B) {
	dir := b.TempDir()
	s, err := OpenStore(filepath.Join(dir, "bench.db"), OpenOptions{})
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	b.ResetTimer()
	for range b.N {
		if _, err := s.PostChat("", NewChatMessage{Text: "Refine spacing on the header card", To: ""}, "user"); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkChatList1000(b *testing.B) {
	dir := b.TempDir()
	s, err := OpenStore(filepath.Join(dir, "bench.db"), OpenOptions{})
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	for i := range 1000 {
		author := "user"
		to := ""
		if i%2 == 1 {
			author = "agent:claude-code"
			to = "people"
		}
		if _, err := s.PostChat("", NewChatMessage{Text: "Message in a busy workspace thread", To: to}, author); err != nil {
			b.Fatal(err)
		}
	}
	b.ResetTimer()
	for range b.N {
		list, err := s.ListChat(ChatFilter{Limit: DefaultChatLimit})
		if err != nil || len(list.Messages) != DefaultChatLimit {
			b.Fatalf("ListChat err=%v len=%d", err, len(list.Messages))
		}
	}
}
