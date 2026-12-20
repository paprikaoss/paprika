package server

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var pinRegionSchema = z.Object(
	z.Field{Name: "x", Schema: z.Number()},
	z.Field{Name: "y", Schema: z.Number()},
	z.Field{Name: "width", Schema: z.Number().Min(0)},
	z.Field{Name: "height", Schema: z.Number().Min(0)},
)

var newPinRefBody = z.Object(
	z.Field{Name: "id", Schema: z.Optional(z.String().Min(1).Max(64))},
	z.Field{Name: "kind", Schema: z.Enum("image", "link")},
	z.Field{Name: "name", Schema: z.Optional(z.String().Max(MaxPinRefName))},
	z.Field{Name: "url", Schema: z.Optional(z.String().Max(MaxPinRefURL))},
	z.Field{Name: "label", Schema: z.Optional(z.String().Max(MaxPinRefLabel))},
	z.Field{Name: "dataUrl", Schema: z.Optional(z.String())},
)

var newPinBody = z.Object(
	z.Field{Name: "workspaceId", Schema: z.Optional(z.String().Min(1))},
	z.Field{Name: "pageId", Schema: z.Optional(z.String())},
	z.Field{Name: "nodeId", Schema: z.Optional(z.String())},
	z.Field{Name: "relatedPinId", Schema: z.Optional(z.String().Max(64))},
	z.Field{Name: "snapshot", Schema: z.Optional(z.String())},
	z.Field{Name: "region", Schema: pinRegionSchema},
	z.Field{Name: "text", Schema: z.String().Min(1).Max(MaxPinText)},
	z.Field{Name: "to", Schema: z.Optional(z.String().Max(200))},
	z.Field{Name: "references", Schema: z.Optional(z.Array(newPinRefBody).Max(MaxPinReferences))},
)

var patchPinBody = z.Object(
	z.Field{Name: "status", Schema: z.Optional(z.Enum(PinOpen, PinResolved))},
	z.Field{Name: "text", Schema: z.Optional(z.String().Min(1).Max(MaxPinText))},
	z.Field{Name: "reply", Schema: z.Optional(z.String().Max(MaxPinReply))},
	z.Field{Name: "to", Schema: z.Optional(z.String().Max(200))},
	z.Field{Name: "relatedPinId", Schema: z.Optional(z.String().Max(64))},
)

func regionOf(o *jsonv.Object) PinRegion {
	return PinRegion{X: o.Num("x"), Y: o.Num("y"), Width: o.Num("width"), Height: o.Num("height")}
}

func refsOf(arr []any) []NewPinReference {
	if len(arr) == 0 {
		return nil
	}
	out := make([]NewPinReference, 0, len(arr))
	for _, item := range arr {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		out = append(out, NewPinReference{
			ID:      o.Str("id"),
			Kind:    o.Str("kind"),
			Name:    o.Str("name"),
			URL:     o.Str("url"),
			Label:   o.Str("label"),
			DataURL: o.Str("dataUrl"),
		})
	}
	return out
}

func pinError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNoPin), errors.Is(err, ErrNoWorkspace):
		send(w, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrPinRefTooLarge):
		send(w, 413, errBody(err.Error()), "")
	case errors.Is(err, ErrPinRefUnsupported):
		send(w, 415, errBody(err.Error()), "")
	case errors.Is(err, ErrPinInput):
		send(w, 400, errBody(err.Error()), "")
	case errors.Is(err, ErrReadOnly):
		send(w, 403, errBody(err.Error()), "")
	case errors.Is(err, ErrPinClaimed), errors.Is(err, ErrPinResolved):
		send(w, 409, errBody(err.Error()), "")
	default:
		send(w, 500, errBody(err.Error()), "")
	}
}

func parseBody(c *gin.Context, schema *z.ObjectSchema) (*jsonv.Object, bool) {
	body, present, err := readBody(c.Request)
	if err != nil {
		if he, ok := errors.AsType[*httpError](err); ok {
			send(c.Writer, he.status, errBody(he.msg), "")
			return nil, false
		}
		send(c.Writer, 500, errBody(err.Error()), "")
		return nil, false
	}
	if !present {
		body = jsonv.NewObject()
	}
	parsed, err := z.Parse(schema, body)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return nil, false
	}
	return parsed.(*jsonv.Object), true
}

func registerPinRoutes(engine *gin.Engine, store *Store, shot Screenshotter) {
	engine.Any("/api/pins", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			pins, err := store.ListPins(PinFilter{WorkspaceID: c.Query("workspaceId"), Status: c.DefaultQuery("status", "all")})
			if err != nil {
				pinError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject("pins", jsonv.FromGo(pins), "rev", float64(store.PinsRev())), "")
		case http.MethodPost:
			b, ok := parseBody(c, newPinBody)
			if !ok {
				return
			}
			pin, err := store.CreatePin(b.Str("workspaceId"), NewPin{
				PageID:          b.Str("pageId"),
				NodeID:          b.Str("nodeId"),
				RelatedPinID:    b.Str("relatedPinId"),
				SnapshotDataURL: b.Str("snapshot"),
				Region:          regionOf(b.Obj("region")),
				Text:            b.Str("text"),
				To:              b.Str("to"),
				References:      refsOf(b.Arr("references")),
			}, "user")
			if err != nil {
				pinError(c.Writer, err)
				return
			}
			if pin.Snapshot == nil && shot != nil {
				if snap, serr := store.CapturePinSnapshot(c.Request.Context(), shot, pin); serr == nil {
					pin.Snapshot = &snap
				}
			}
			send(c.Writer, 201, jsonv.NewObject("pin", jsonv.FromGo(pin)), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
	engine.Any("/api/pin-references", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		data, err := io.ReadAll(io.LimitReader(c.Request.Body, MaxPinRefImageBytes+1))
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		if len(data) > MaxPinRefImageBytes {
			pinError(c.Writer, ErrPinRefTooLarge)
			return
		}
		ref, err := store.StorePinRefImage(c.Query("workspaceId"), c.Query("name"), data, "user")
		if err != nil {
			pinError(c.Writer, err)
			return
		}
		send(c.Writer, 201, jsonv.NewObject("reference", jsonv.FromGo(ref)), "")
	})
	engine.Any("/api/pin-references/:id", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		data, mime, err := store.GetPinRefImage(c.Param("id"))
		if err != nil {
			pinError(c.Writer, err)
			return
		}
		h := c.Writer.Header()
		h.Set("content-type", mime)
		h.Set("cache-control", "private, max-age=31536000, immutable")
		h.Set("x-content-type-options", "nosniff")
		h.Set("content-security-policy", "default-src 'none'")
		c.Writer.WriteHeader(200)
		_, _ = c.Writer.Write(data)
	})
	engine.Any("/api/pins/:id/snapshot", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		data, mime, err := store.GetPinSnapshot(c.Param("id"))
		if err != nil {
			pinError(c.Writer, err)
			return
		}
		h := c.Writer.Header()
		h.Set("content-type", mime)
		h.Set("cache-control", "private, max-age=31536000, immutable")
		h.Set("x-content-type-options", "nosniff")
		h.Set("content-security-policy", "default-src 'none'")
		c.Writer.WriteHeader(200)
		_, _ = c.Writer.Write(data)
	})
	engine.Any("/api/pins/:id/replies", func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		b, ok := parseBody(c, z.Object(z.Field{Name: "text", Schema: z.String().Min(1).Max(MaxPinReply)}))
		if !ok {
			return
		}
		pin, err := store.ReplyPin(c.Param("id"), "user", b.Str("text"))
		if err != nil {
			pinError(c.Writer, err)
			return
		}
		send(c.Writer, 201, jsonv.NewObject("pin", jsonv.FromGo(pin)), "")
	})
	engine.Any("/api/pins/:id", func(c *gin.Context) {
		id := c.Param("id")
		switch c.Request.Method {
		case http.MethodGet:
			pin, err := store.GetPin(id)
			if err == nil && pin.Status == PinDeleted {
				err = ErrNoPin
			}
			if err != nil {
				pinError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject("pin", jsonv.FromGo(pin)), "")
		case http.MethodPatch:
			b, ok := parseBody(c, patchPinBody)
			if !ok {
				return
			}
			var pin Pin
			var err error
			switch b.Str("status") {
			case PinOpen:
				pin, err = store.ReopenPin(id)
			case PinResolved:
				reply := strings.TrimSpace(b.Str("reply"))
				if reply == "" {
					reply = "resolved by the human"
				}
				pin, err = store.ResolvePin(id, "user", reply)
			default:
				if !b.Has("text") && !b.Has("to") && !b.Has("relatedPinId") {
					send(c.Writer, 400, errBody("pass status, text, to or relatedPinId"), "")
					return
				}
				if b.Has("to") {
					if err := ValidPinTo(b.Str("to")); err != nil {
						pinError(c.Writer, err)
						return
					}
				}
				if b.Has("text") {
					pin, err = store.EditPin(id, b.Str("text"))
				}
				if err == nil && b.Has("to") {
					pin, err = store.SetPinTo(id, b.Str("to"))
				}
				if err == nil && b.Has("relatedPinId") {
					pin, err = store.SetPinRelated(id, b.Str("relatedPinId"))
				}
			}
			if err != nil {
				pinError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject("pin", jsonv.FromGo(pin)), "")
		case http.MethodDelete:
			pin, err := store.DeletePin(id)
			if err != nil {
				pinError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject("deleted", pin.ID), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})
}

func broadcastPins(store *Store, hub *wsHub) func() {
	last := store.PinsRev()
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(pinsWaitPoll)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
			}
			rev := store.PinsRev()
			if rev == last {
				continue
			}
			last = rev
			msg := jsonv.Stringify(jsonv.NewObject("type", "pins", "rev", float64(rev)), "")
			hub.broadcast(msg)
		}
	}()
	var once sync.Once
	return func() { once.Do(func() { close(stop) }) }
}
