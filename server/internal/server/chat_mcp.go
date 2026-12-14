package server

import (
	"context"
	"errors"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

func (m *MCP) addChatTools(add func(name string, schema *z.ObjectSchema, h func(ctx context.Context, args *jsonv.Object) (ToolResult, error))) {
	store := m.store
	add("post_chat", z.Object(
		z.Field{Name: "text", Schema: z.String().Min(1).Max(MaxChatText)},
		z.Field{Name: "to", Schema: z.Default(z.String().Max(200), PinToPeople)},
		z.Field{Name: "nodeIds", Schema: z.Optional(z.Array(z.String().Min(1)).Max(MaxChatNodeIDs))},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		msg, err := store.PostChat(a.Str("workspaceId"), NewChatMessage{
			Text:    a.Str("text"),
			To:      a.Str("to"),
			NodeIDs: a.Strings("nodeIds"),
		}, m.actorName())
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		return jsonResult(jsonv.NewObject("message", jsonv.FromGo(msg), "rev", float64(msg.Rev))), nil
	})
	add("read_chat", z.Object(
		z.Field{Name: "since", Schema: z.Default(z.Int().Min(0), 0.0)},
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(float64(MaxChatLimit)), float64(DefaultChatLimit))},
		z.Field{Name: "to", Schema: z.Default(z.Enum("all", "agents", "people"), "all")},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		list, err := store.ListChat(ChatFilter{
			WorkspaceID: a.Str("workspaceId"),
			AfterRev:    int64(a.Num("since")),
			Limit:       int(a.Num("limit")),
			To:          a.Str("to"),
			Agent:       m.actorName(),
		})
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		return jsonResult(jsonv.NewObject(
			"messages", jsonv.FromGo(list.Messages),
			"rev", float64(list.Rev),
			"hasMore", list.HasMore,
		)), nil
	})
	add("wait_for_chat", z.Object(
		z.Field{Name: "since", Schema: z.Default(z.Int().Min(0), 0.0)},
		z.Field{Name: "timeoutMs", Schema: z.Default(z.Int().Min(0).Max(float64(MaxChatWait/time.Millisecond)), 30000.0)},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		msgs, rev, err := store.WaitForChat(ctx, a.Str("workspaceId"), m.actorName(), int64(a.Num("since")), time.Duration(a.Num("timeoutMs"))*time.Millisecond)
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		return jsonResult(jsonv.NewObject(
			"messages", jsonv.FromGo(msgs),
			"rev", float64(rev),
			"timedOut", len(msgs) == 0,
		)), nil
	})
}
