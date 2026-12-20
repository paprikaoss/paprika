package server

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var pinTools = map[string]bool{"list_pins": true, "act_on_pin": true, "claim_pin": true, "reply_pin": true, "resolve_pin": true, "update_pin": true, "wait_for_pins": true}

const MaxPinWait = 60 * time.Second

func pinMCPError(id string, err error) error {
	switch {
	case errors.Is(err, ErrNoPin):
		return fmt.Errorf(`pin "%s" does not exist: call list_pins for the current ids`, id)
	case errors.Is(err, ErrPinResolved):
		return fmt.Errorf(`pin "%s" is already resolved: the human reopens it if more is needed`, id)
	case errors.Is(err, ErrPinForPeople):
		return fmt.Errorf(`pin "%s" is a comment for people, not a task: read it, use act_on_pin with action "reply" if useful, and leave claiming and resolving to people`, id)
	case errors.Is(err, ErrPinForAgent):
		return fmt.Errorf(`pin "%s": %w; leave it to that agent or pick another pin`, id, err)
	case errors.Is(err, ErrPinClaimed):
		return fmt.Errorf(`pin "%s": %w; leave it to that agent or pick another pin`, id, err)
	}
	return err
}

func appendPinRefImages(res ToolResult, store *Store, pins []Pin) ToolResult {
	content := res.Arr("content")
	for _, p := range pins {
		if p.Snapshot != nil {
			if data, mime, err := store.GetPinSnapshot(p.ID); err == nil && len(data) > 0 {
				content = append(content,
					jsonv.NewObject("type", "text", "text", fmt.Sprintf("Creation snapshot for pin #%d (%s): %dx%d", p.N, p.ID, p.Snapshot.Width, p.Snapshot.Height)),
					jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(data), "mimeType", mime),
				)
			}
		}
		for _, ref := range p.References {
			if ref.Kind != "image" || ref.ID == "" {
				continue
			}
			data, mime, err := store.GetPinRefImage(ref.ID)
			if err != nil || len(data) == 0 {
				continue
			}
			content = append(content,
				jsonv.NewObject("type", "text", "text", fmt.Sprintf("Reference image for pin #%d (%s): %s (%dx%d)", p.N, p.ID, ref.Name, ref.Width, ref.Height)),
				jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(data), "mimeType", mime),
			)
		}
	}
	res.Set("content", content)
	return res
}

func pinsResult(store *Store, pins []Pin, extra ...any) ToolResult {
	out := jsonv.NewObject("pins", jsonv.FromGo(store.pinsWithLinks(pins)))
	for i := 0; i+1 < len(extra); i += 2 {
		out.Set(extra[i].(string), extra[i+1])
	}
	return jsonResult(out)
}

func (m *MCP) addPinTools(add func(name string, schema *z.ObjectSchema, h func(ctx context.Context, args *jsonv.Object) (ToolResult, error))) {
	store := m.store
	add("list_pins", z.Object(
		z.Field{Name: "status", Schema: z.Default(z.Enum(PinOpen, PinClaimed, PinResolved, "all"), PinOpen)},
		z.Field{Name: "to", Schema: z.Default(z.Enum("agents", "people", "all"), "agents")},
		optStr("pageId"),
		z.Field{Name: "includeImages", Schema: z.Optional(z.Bool())},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		pins, err := store.ListPins(PinFilter{WorkspaceID: a.Str("workspaceId"), Status: a.Str("status"), PageID: a.Str("pageId"), To: a.Str("to"), Agent: m.actorName()})
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		res := pinsResult(store, pins, "rev", float64(store.PinsRev()))
		if a.Bool("includeImages") {
			res = appendPinRefImages(res, store, pins)
		}
		return res, nil
	})
	add("release_nodes", z.Object(), func(_ context.Context, _ *jsonv.Object) (ToolResult, error) {
		actor := m.actorName()
		had := m.store.Presence.Release(PresenceKey(m.session, actor), actor)
		return jsonResult(jsonv.NewObject("released", had)), nil
	})
	add("act_on_pin", z.Object(
		z.Field{Name: "action", Schema: z.Enum("claim", "reply", "resolve", "reanchor")},
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "text", Schema: z.Optional(z.String().Min(1).Max(MaxPinReply))},
		z.Field{Name: "nodeId", Schema: z.Optional(z.String().Min(1))},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id := a.Str("id")
		switch a.Str("action") {
		case "claim":
			if a.Has("text") || a.Has("nodeId") {
				return nil, errors.New(`action "claim" does not take text or nodeId`)
			}
			pin, err := store.ClaimPin(id, m.actorName())
			if err != nil {
				return nil, pinMCPError(id, err)
			}
			res := jsonResult(jsonv.NewObject("pin", jsonv.FromGo(store.pinsWithLinks([]Pin{pin})[0])))
			return appendPinRefImages(res, store, []Pin{pin}), nil
		case "reply":
			if a.Has("nodeId") {
				return nil, errors.New(`action "reply" does not take nodeId`)
			}
			if !a.Has("text") {
				return nil, errors.New(`action "reply" requires text`)
			}
			pin, err := store.ReplyPin(id, m.actorName(), a.Str("text"))
			if err != nil {
				return nil, pinMCPError(id, err)
			}
			return jsonResult(jsonv.NewObject("pin", jsonv.FromGo(pin))), nil
		case "resolve":
			if !a.Has("text") {
				return nil, errors.New(`action "resolve" requires text`)
			}
			pin, err := store.ResolvePinAt(id, m.actorName(), a.Str("text"), a.Str("nodeId"))
			if err != nil {
				return nil, pinMCPError(id, err)
			}
			return jsonResult(jsonv.NewObject("pin", jsonv.FromGo(pin))), nil
		case "reanchor":
			if a.Has("text") {
				return nil, errors.New(`action "reanchor" does not take text`)
			}
			if !a.Has("nodeId") {
				return nil, errors.New(`action "reanchor" requires nodeId`)
			}
			pin, err := store.ReanchorPin(id, m.actorName(), a.Str("nodeId"))
			if err != nil {
				return nil, pinMCPError(id, err)
			}
			return jsonResult(jsonv.NewObject("pin", jsonv.FromGo(pin))), nil
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})
	add("wait_for_pins", z.Object(
		z.Field{Name: "timeoutMs", Schema: z.Default(z.Int().Min(0).Max(float64(MaxPinWait/time.Millisecond)), 30000.0)},
		z.Field{Name: "since", Schema: z.Default(z.Int().Min(0), 0.0)},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		pins, rev, err := store.WaitForPins(ctx, a.Str("workspaceId"), m.actorName(), int64(a.Num("since")), time.Duration(a.Num("timeoutMs"))*time.Millisecond)
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, store.WorkspaceChoiceError(a.Str("workspaceId"))
			}
			return nil, err
		}
		return pinsResult(store, pins, "rev", float64(rev), "timedOut", len(pins) == 0), nil
	})
}

func (m *MCP) withOpenPins(name string, res ToolResult) ToolResult {
	if pinTools[name] || res == nil {
		return res
	}
	structured := res.Obj("structuredContent")
	if structured == nil || (!structured.Has("changes") && !(structured.Bool("applied") && structured.Has("version"))) {
		return res
	}
	n := m.store.CountOpenPins(structured.Str("workspaceId"), m.actorName())
	if n == 0 {
		return res
	}
	structured.Set("openPins", float64(n))
	content := res.Arr("content")
	content = append(content, jsonv.NewObject("type", "text", "text",
		fmt.Sprintf("%d open pin(s) for agents in this workspace: call list_pins, then act_on_pin.", n)))
	res.Set("content", content)
	return res
}
