package server

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestEventsListPollAndWebhookUnsupported(t *testing.T) {
	c, s := startMCPHTTP(t)

	// 1. server/discover advertises io.modelcontextprotocol/events.
	code, _, disc := c.post(modernHeaders("server/discover", ""), `{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{`+modernMeta+`}}`)
	if code != 200 || disc.Obj("result").Obj("capabilities").Obj("extensions").Obj(extEventsID) == nil {
		t.Fatalf("discover missing events extension: %d %s", code, jsonv.Stringify(disc, ""))
	}

	// 2. events/list returns all 5 event descriptors with delivery ["poll", "push"].
	code, _, listRes := c.post(modernHeaders("events/list", ""), `{"jsonrpc":"2.0","id":2,"method":"events/list","params":{`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("events/list: %d %s", code, jsonv.Stringify(listRes, ""))
	}
	events := listRes.Obj("result").Arr("events")
	if len(events) != 5 {
		t.Fatalf("got %d event types, want 5", len(events))
	}

	// 3. Bootstrap poll with cursor: null on pin.activity -> empty events + cursor.
	code, _, boot := c.post(modernHeaders("events/poll", "pin.activity"),
		`{"jsonrpc":"2.0","id":3,"method":"events/poll","params":{"name":"pin.activity","arguments":{},"cursor":null,`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("bootstrap poll: %d %s", code, jsonv.Stringify(boot, ""))
	}
	br := boot.Obj("result")
	if br.Str("resultType") != "complete" || len(br.Arr("events")) != 0 || br.Str("cursor") == "" || br.Num("nextPollMs") < 1000 {
		t.Fatalf("unexpected bootstrap poll result: %s", jsonv.Stringify(br, ""))
	}
	pinCursor := br.Str("cursor")

	// Create 2 pins and poll with maxEvents: 1 to test paging (hasMore: true -> false).
	if _, err := s.CreatePin(s.DocID(), NewPin{Text: "First pin feedback", Region: PinRegion{X: 1, Y: 2, Width: 10, Height: 10}}, "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreatePin(s.DocID(), NewPin{Text: "Second pin feedback", Region: PinRegion{X: 3, Y: 4, Width: 10, Height: 10}}, "user"); err != nil {
		t.Fatal(err)
	}

	code, _, p1 := c.post(modernHeaders("events/poll", "pin.activity"),
		`{"jsonrpc":"2.0","id":4,"method":"events/poll","params":{"name":"pin.activity","cursor":"`+pinCursor+`","maxEvents":1,`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("poll page 1: %d %s", code, jsonv.Stringify(p1, ""))
	}
	r1 := p1.Obj("result")
	if len(r1.Arr("events")) != 1 || !r1.Bool("hasMore") {
		t.Fatalf("poll page 1 want 1 event + hasMore=true: %s", jsonv.Stringify(r1, ""))
	}
	ev1 := r1.Arr("events")[0].(*jsonv.Object)
	if ev1.Str("name") != "pin.activity" || ev1.Obj("data").Str("textPreview") != "First pin feedback" {
		t.Fatalf("event 1 mismatch: %s", jsonv.Stringify(ev1, ""))
	}

	code, _, p2 := c.post(modernHeaders("events/poll", "pin.activity"),
		`{"jsonrpc":"2.0","id":5,"method":"events/poll","params":{"name":"pin.activity","cursor":"`+r1.Str("cursor")+`","maxEvents":10,`+modernMeta+`}}`)
	r2 := p2.Obj("result")
	if code != 200 || len(r2.Arr("events")) != 1 || r2.Bool("hasMore") {
		t.Fatalf("poll page 2 want 1 event + hasMore=false: %s", jsonv.Stringify(r2, ""))
	}

	// 4. Test chat.message, document.changed, workspace.op polling.
	_, _, chatBoot := c.post(modernHeaders("events/poll", "chat.message"),
		`{"jsonrpc":"2.0","id":6,"method":"events/poll","params":{"name":"chat.message","cursor":null,`+modernMeta+`}}`)
	if _, err := s.PostChat(s.DocID(), NewChatMessage{Text: "Hello from canvas", To: ""}, "user"); err != nil {
		t.Fatal(err)
	}
	_, _, chatPoll := c.post(modernHeaders("events/poll", "chat.message"),
		`{"jsonrpc":"2.0","id":7,"method":"events/poll","params":{"name":"chat.message","cursor":"`+chatBoot.Obj("result").Str("cursor")+`",`+modernMeta+`}}`)
	if len(chatPoll.Obj("result").Arr("events")) != 1 {
		t.Fatalf("chat.message poll: %s", jsonv.Stringify(chatPoll, ""))
	}

	_, _, docBoot := c.post(modernHeaders("events/poll", "document.changed"),
		`{"jsonrpc":"2.0","id":8,"method":"events/poll","params":{"name":"document.changed","cursor":null,`+modernMeta+`}}`)
	if _, _, err := s.ApplyIn(s.DocID(), []any{jsonv.NewObject("op", "create", "node", jsonv.NewObject("id", "ev_r1", "type", "rect", "width", 10.0, "height", 10.0))}, "user", "add rect", ""); err != nil {
		t.Fatal(err)
	}
	_, _, docPoll := c.post(modernHeaders("events/poll", "document.changed"),
		`{"jsonrpc":"2.0","id":9,"method":"events/poll","params":{"name":"document.changed","cursor":"`+docBoot.Obj("result").Str("cursor")+`",`+modernMeta+`}}`)
	if len(docPoll.Obj("result").Arr("events")) != 1 {
		t.Fatalf("document.changed poll: %s", jsonv.Stringify(docPoll, ""))
	}

	// 5. Error handling: missing/mismatched Mcp-Name -> 400/-32020, unknown event -> -32023, bad cursor -> -32602, webhook -> -32026.
	code, _, badHdr := c.post(modernHeaders("events/poll", "wrong.event"),
		`{"jsonrpc":"2.0","id":10,"method":"events/poll","params":{"name":"pin.activity",`+modernMeta+`}}`)
	if code != 400 || errCode(badHdr) != codeHeaderMismatch {
		t.Fatalf("Mcp-Name mismatch: %d %s", code, jsonv.Stringify(badHdr, ""))
	}
	_, _, notFound := c.post(modernHeaders("events/poll", "nope.event"),
		`{"jsonrpc":"2.0","id":11,"method":"events/poll","params":{"name":"nope.event",`+modernMeta+`}}`)
	if errCode(notFound) != codeNotFound {
		t.Fatalf("unknown event: want -32023, got %s", jsonv.Stringify(notFound, ""))
	}
	_, _, badCursor := c.post(modernHeaders("events/poll", "pin.activity"),
		`{"jsonrpc":"2.0","id":12,"method":"events/poll","params":{"name":"pin.activity","cursor":"bad-cursor",`+modernMeta+`}}`)
	if errCode(badCursor) != codeInvalidParams {
		t.Fatalf("bad event cursor: want -32602, got %s", jsonv.Stringify(badCursor, ""))
	}
	_, _, noWebhook := c.post(modernHeaders("events/subscribe", "pin.activity"),
		`{"jsonrpc":"2.0","id":13,"method":"events/subscribe","params":{"name":"pin.activity",`+modernMeta+`}}`)
	if errCode(noWebhook) != codeUnsupported {
		t.Fatalf("webhook subscribe: want -32026, got %s", jsonv.Stringify(noWebhook, ""))
	}
}

func TestEventsStreamHTTPSSEAndAuthRevocation(t *testing.T) {
	origHB := eventMinHeartbeatMs
	eventMinHeartbeatMs = 50
	defer func() { eventMinHeartbeatMs = origHB }()

	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	secret, agentMeta := createAgent(t, owner, "ev-agent", ScopeViewer, 7)
	agentID, _ := agentMeta["id"].(string)
	s := e.store

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	body := `{"jsonrpc":"2.0","id":77,"method":"events/stream","params":{"name":"pin.activity","cursor":null,"heartbeatMs":50,` + modernMeta + `}}`
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, e.srv.URL+"/mcp", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Authorization", "Bearer "+secret)
	req.Header.Set("MCP-Protocol-Version", "2026-07-28")
	req.Header.Set("Mcp-Method", "events/stream")
	req.Header.Set("Mcp-Name", "pin.activity")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("expected 200 text/event-stream, got %d %q: %s", resp.StatusCode, resp.Header.Get("Content-Type"), b)
	}

	sc := bufio.NewScanner(resp.Body)
	nextFrame := func() *jsonv.Object {
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if rest, ok := strings.CutPrefix(line, "data:"); ok {
				v, err := jsonv.Parse([]byte(strings.TrimSpace(rest)))
				if err != nil {
					t.Fatalf("parse SSE frame %q: %v", rest, err)
				}
				return v.(*jsonv.Object)
			}
		}
		t.Fatalf("SSE stream ended unexpectedly: %v", sc.Err())
		return nil
	}

	// 1. First frame MUST be notifications/events/active with subscriptionId: 77.
	f1 := nextFrame()
	if f1.Str("method") != "notifications/events/active" || f1.Obj("params").Obj("_meta").Num("io.modelcontextprotocol/subscriptionId") != 77 {
		t.Fatalf("frame 1 = %s", jsonv.Stringify(f1, ""))
	}

	// 2. Trigger a pin and verify live notifications/events/event arrives.
	if _, err := s.CreatePin(s.DocID(), NewPin{Text: "SSE live pin", Region: PinRegion{X: 1, Y: 1, Width: 8, Height: 8}}, "user"); err != nil {
		t.Fatal(err)
	}
	var gotEvent, gotHeartbeat, gotTerminated bool
	for !(gotEvent && gotHeartbeat) {
		f := nextFrame()
		switch f.Str("method") {
		case "notifications/events/event":
			if f.Obj("params").Obj("data").Str("textPreview") == "SSE live pin" {
				gotEvent = true
			}
		case "notifications/events/heartbeat":
			gotHeartbeat = true
		}
	}

	// 3. Revoke the agent token -> next heartbeat MUST emit notifications/events/terminated (-32024 Forbidden) and end stream.
	if r := owner.do("POST", "/api/auth/agents/"+agentID+"/revoke", nil); r.status != http.StatusOK {
		t.Fatalf("revoke agent: %d %s", r.status, r.raw)
	}
	for !gotTerminated {
		f := nextFrame()
		if f.Str("method") == "notifications/events/terminated" {
			if f.Obj("params").Obj("error").Num("code") != codeForbidden {
				t.Fatalf("terminated error code = %s", jsonv.Stringify(f, ""))
			}
			gotTerminated = true
		}
	}
}

func TestEventsStreamStdioNonBlockingAndCancel(t *testing.T) {
	origHB := eventMinHeartbeatMs
	eventMinHeartbeatMs = 50
	defer func() { eventMinHeartbeatMs = origHB }()

	s, _ := openTemp(t)
	pr, pw := io.Pipe()
	outR, outW := io.Pipe()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		done <- ServeStdio(ctx, NewMCP(s, "agent:stdio-ev", nil), pr, outW)
		_ = outW.Close()
	}()

	writeLine := func(line string) {
		if _, err := io.WriteString(pw, line+"\n"); err != nil {
			t.Fatal(err)
		}
	}

	linesCh := make(chan *jsonv.Object, 64)
	go func() {
		sc := bufio.NewScanner(outR)
		for sc.Scan() {
			txt := strings.TrimSpace(sc.Text())
			if txt == "" {
				continue
			}
			if v, err := jsonv.Parse([]byte(txt)); err == nil {
				if o, ok := v.(*jsonv.Object); ok {
					linesCh <- o
				}
			}
		}
		close(linesCh)
	}()

	waitFor := func(desc string, pred func(*jsonv.Object) bool) *jsonv.Object {
		deadline := time.After(3 * time.Second)
		for {
			select {
			case o, ok := <-linesCh:
				if !ok {
					t.Fatalf("stdout closed while waiting for %s", desc)
				}
				if pred(o) {
					return o
				}
			case <-deadline:
				t.Fatalf("timed out waiting for %s", desc)
			}
		}
	}

	// 1. Open long-lived events/stream on stdio (id: 10).
	writeLine(`{"jsonrpc":"2.0","id":10,"method":"events/stream","params":{"name":"chat.message","cursor":null,"heartbeatMs":50,` + modernMeta + `}}`)
	waitFor("notifications/events/active", func(o *jsonv.Object) bool {
		return o.Str("method") == "notifications/events/active" && o.Obj("params").Obj("_meta").Num("io.modelcontextprotocol/subscriptionId") == 10
	})

	// 2. While events/stream is open, a concurrent tools/call MUST NOT deadlock drainOnEOFConn!
	writeLine(`{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"post_chat","arguments":{"text":"concurrent over stdio","to":""},` + modernMeta + `}}`)
	waitFor("post_chat response id=11", func(o *jsonv.Object) bool {
		return o.Num("id") == 11 && o.Obj("result") != nil && !o.Obj("result").Bool("isError")
	})

	// 3. The chat message must arrive as a notifications/events/event on stream 10!
	waitFor("notifications/events/event for chat", func(o *jsonv.Object) bool {
		return o.Str("method") == "notifications/events/event" &&
			o.Obj("params").Obj("_meta").Num("io.modelcontextprotocol/subscriptionId") == 10 &&
			o.Obj("params").Obj("data").Str("textPreview") == "concurrent over stdio"
	})

	// 4. Cancel stream 10 via notifications/cancelled and close stdin cleanly.
	writeLine(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":10}}`)
	_ = pw.Close()

	if err := <-done; err != nil {
		t.Fatalf("ServeStdio returned error: %v", err)
	}
}

func TestEventsStreamMaxConcurrencyLimit(t *testing.T) {
	em := NewEventManager(1)
	if err := em.acquireStream(); err != nil {
		t.Fatalf("first acquire failed: %v", err)
	}
	defer em.releaseStream()
	err := em.acquireStream()
	if err == nil {
		t.Fatal("expected ResourceExhausted (-32025) on 2nd stream")
	}
	var buf bytes.Buffer
	_ = buf
	if !strings.Contains(err.Error(), "too many concurrent event streams") {
		t.Fatalf("unexpected error: %v", err)
	}
}
