package server

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"
)

func TestTeamStatusWithoutTeamMode(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	status, body, header := httpDo(t, srv, "GET", "/api/team", nil, "")
	if status != http.StatusNoContent {
		t.Fatalf("GET /api/team without --team = %d, want 204 (a 404 is a console error on every page open)", status)
	}
	if body != "" {
		t.Fatalf("body = %q, want empty", body)
	}
	if ct := header.Get("Content-Type"); ct != "" {
		t.Fatalf("Content-Type = %q: the web client reads a JSON answer as a team status, only a non-JSON one means no team mode", ct)
	}
	if status, _, _ := httpDo(t, srv, "POST", "/api/team", nil, `{"name":"x"}`); status != http.StatusMethodNotAllowed {
		t.Fatalf("POST /api/team without --team = %d, want 405", status)
	}
}

type cursorSpyTeam struct {
	mu      sync.Mutex
	cursors []struct {
		docID, pageID string
		x, y          float64
		left          bool
	}
	ch chan struct{}
}

func (c *cursorSpyTeam) Routes(gin.IRoutes)            {}
func (c *cursorSpyTeam) Recent() []string              { return nil }
func (c *cursorSpyTeam) OnMessage(func(string)) func() { return func() {} }
func (c *cursorSpyTeam) SendCursor(docID, pageID string, x, y float64, left bool) {
	c.mu.Lock()
	c.cursors = append(c.cursors, struct {
		docID, pageID string
		x, y          float64
		left          bool
	}{docID, pageID, x, y, left})
	c.mu.Unlock()
	select {
	case c.ch <- struct{}{}:
	default:
	}
}

func TestWSCursorForwardsAndClearsOnDisconnect(t *testing.T) {
	s, _ := openTemp(t)
	spy := &cursorSpyTeam{ch: make(chan struct{}, 4)}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Team: spy})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	wsURL := strings.Replace(srv.URL, "http://", "ws://", 1) + "/ws"
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"cursor","pageId":"pg1","x":12.5,"y":34.5}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case <-spy.ch:
	case <-ctx.Done():
		t.Fatal("timed out waiting for cursor forward")
	}
	spy.mu.Lock()
	if len(spy.cursors) != 1 || spy.cursors[0].docID != s.DocID() || spy.cursors[0].pageID != "pg1" || spy.cursors[0].x != 12.5 || spy.cursors[0].y != 34.5 || spy.cursors[0].left {
		t.Fatalf("unexpected cursor forward: %+v", spy.cursors)
	}
	spy.mu.Unlock()

	_ = conn.Close(websocket.StatusNormalClosure, "bye")
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		spy.mu.Lock()
		n := len(spy.cursors)
		lastLeft := n >= 2 && spy.cursors[n-1].left && spy.cursors[n-1].docID == s.DocID()
		spy.mu.Unlock()
		if lastLeft {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	spy.mu.Lock()
	defer spy.mu.Unlock()
	t.Fatalf("expected left:true on WS close, got %+v", spy.cursors)
}
