package server

import (
	"errors"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var postChatBody = z.Object(
	z.Field{Name: "workspaceId", Schema: z.Optional(z.String().Min(1))},
	z.Field{Name: "text", Schema: z.String().Min(1).Max(MaxChatText)},
	z.Field{Name: "to", Schema: z.Optional(z.String().Max(200))},
	z.Field{Name: "nodeIds", Schema: z.Optional(z.Array(z.String().Min(1)).Max(MaxChatNodeIDs))},
)

func chatError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNoWorkspace):
		send(w, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrChatInput):
		send(w, 400, errBody(err.Error()), "")
	case errors.Is(err, ErrReadOnly):
		send(w, 403, errBody(err.Error()), "")
	default:
		send(w, 500, errBody(err.Error()), "")
	}
}

func registerChatRoutes(engine *gin.Engine, store *Store) {
	engine.Any("/api/chat", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			limit := DefaultChatLimit
			if raw := c.Query("limit"); raw != "" {
				n, err := strconv.Atoi(raw)
				if err != nil || n < 1 || n > MaxChatLimit {
					send(c.Writer, 400, errBody("limit must be an integer between 1 and 200"), "")
					return
				}
				limit = n
			}
			var before int64
			if raw := c.Query("before"); raw != "" {
				n, err := strconv.ParseInt(raw, 10, 64)
				if err != nil || n < 1 {
					send(c.Writer, 400, errBody("before must be a positive integer"), "")
					return
				}
				before = n
			}
			var since int64
			if raw := c.Query("since"); raw != "" {
				n, err := strconv.ParseInt(raw, 10, 64)
				if err != nil || n < 0 {
					send(c.Writer, 400, errBody("since must be a non-negative integer"), "")
					return
				}
				since = n
			}
			list, err := store.ListChat(ChatFilter{
				WorkspaceID: c.Query("workspaceId"),
				BeforeSeq:   before,
				AfterRev:    since,
				Limit:       limit,
				To:          c.DefaultQuery("to", "all"),
			})
			if err != nil {
				chatError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject(
				"messages", jsonv.FromGo(list.Messages),
				"rev", float64(list.Rev),
				"hasMore", list.HasMore,
			), "")
		case http.MethodPost:
			b, ok := parseBody(c, postChatBody)
			if !ok {
				return
			}
			msg, err := store.PostChat(b.Str("workspaceId"), NewChatMessage{
				Text:    b.Str("text"),
				To:      b.Str("to"),
				NodeIDs: b.Strings("nodeIds"),
			}, "user")
			if err != nil {
				chatError(c.Writer, err)
				return
			}
			send(c.Writer, 201, jsonv.NewObject("message", jsonv.FromGo(msg), "rev", float64(msg.Rev)), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
}

func broadcastChat(store *Store, hub *wsHub) func() {
	last := store.ChatRev()
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(chatWaitPoll)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
			}
			entries, next := store.ChatRevsAfter(last)
			if next == last {
				continue
			}
			last = next
			for _, e := range entries {
				msg := jsonv.Stringify(jsonv.NewObject("type", "chat", "workspaceId", e.DocID, "rev", float64(e.Rev)), "")
				hub.broadcast(msg)
			}
		}
	}()
	var once sync.Once
	return func() { once.Do(func() { close(stop) }) }
}
