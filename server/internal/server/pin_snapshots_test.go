package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type fakePinShot struct {
	calls int
}

func (f *fakePinShot) ScreenshotMode(_ context.Context, doc *core.Document, rootID string, scale float64, _ string) ([]byte, int, int, error) {
	f.calls++
	var b core.Bounds
	if rootID == "" {
		b = core.CanvasBounds(doc, "")
	} else if rb, err := core.RootBounds(doc, rootID); err == nil {
		b = rb
	} else {
		b = core.Bounds{Width: 200, Height: 120}
	}
	w := max(1, int(b.Width*scale))
	h := max(1, int(b.Height*scale))
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.SetNRGBA(x, y, color.NRGBA{R: 0xe2, G: 0x3b, B: 0x2e, A: 0xff})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, 0, 0, err
	}
	return buf.Bytes(), w, h, nil
}

func TestPinRelatedAndRegionSnapshot(t *testing.T) {
	s, _ := openTemp(t)
	if _, err := s.Apply([]any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "card", "name", "Card", "x", 0.0, "y", 0.0, "width", 400.0, "height", 240.0, "fill", "#ffffff",
		)),
		jsonv.NewObject("op", "create", "parentId", "card", "node", jsonv.NewObject(
			"type", "rect", "id", "badge", "name", "Badge", "x", 40.0, "y", 30.0, "width", 120.0, "height", 40.0, "fill", "#e23b2e",
		)),
	}, "agent:test", "seed"); err != nil {
		t.Fatal(err)
	}
	other, err := s.CreateWorkspace("other", "user")
	if err != nil {
		t.Fatal(err)
	}

	shot := &fakePinShot{}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Shot: shot})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = srv.Close() }()

	// 1. Create first pin via HTTP: automatic region snapshot is captured and served.
	code, body, _ := httpDo(t, srv, http.MethodPost, "/api/pins", nil,
		`{"nodeId":"badge","region":{"x":40,"y":30,"width":120,"height":40},"text":"Badge misaligned"}`)
	if code != 201 {
		t.Fatalf("create first pin -> %d: %s", code, body)
	}
	var first struct {
		Pin Pin `json:"pin"`
	}
	if err := json.Unmarshal([]byte(body), &first); err != nil {
		t.Fatal(err)
	}
	if first.Pin.Snapshot == nil {
		t.Fatalf("expected automatic region snapshot on created pin, got nil (body: %s)", body)
	}
	if first.Pin.Snapshot.URL != "/api/pins/"+first.Pin.ID+"/snapshot" {
		t.Fatalf("unexpected snapshot url: %q", first.Pin.Snapshot.URL)
	}
	if first.Pin.Snapshot.Width <= 0 || first.Pin.Snapshot.Height <= 0 || first.Pin.Snapshot.Width > PinSnapshotMaxSide || first.Pin.Snapshot.Height > PinSnapshotMaxSide {
		t.Fatalf("snapshot dimensions out of bounds: %+v", first.Pin.Snapshot)
	}
	if shot.calls != 1 {
		t.Fatalf("expected 1 renderer call, got %d", shot.calls)
	}
	snapCode, snapBody, snapHdr := httpDo(t, srv, http.MethodGet, first.Pin.Snapshot.URL, nil, "")
	if snapCode != 200 || snapHdr.Get("content-type") != "image/png" || len(snapBody) != first.Pin.Snapshot.Size {
		t.Fatalf("GET snapshot -> %d ct=%q len=%d want=%d", snapCode, snapHdr.Get("content-type"), len(snapBody), first.Pin.Snapshot.Size)
	}

	// 2. Create second pin linked to the first via relatedPinId.
	code, body, _ = httpDo(t, srv, http.MethodPost, "/api/pins", nil,
		`{"nodeId":"card","relatedPinId":"`+first.Pin.ID+`","region":{"x":20,"y":20,"width":200,"height":100},"text":"Here too"}`)
	if code != 201 {
		t.Fatalf("create related pin -> %d: %s", code, body)
	}
	var second struct {
		Pin Pin `json:"pin"`
	}
	if err := json.Unmarshal([]byte(body), &second); err != nil {
		t.Fatal(err)
	}
	if second.Pin.RelatedPinID != first.Pin.ID || second.Pin.RelatedPin == nil || second.Pin.RelatedPin.N != 1 || second.Pin.RelatedPin.Text != "Badge misaligned" {
		t.Fatalf("unexpected relatedPin on second pin: %+v", second.Pin)
	}

	// 3. Reject invalid, cross-workspace, and self-referencing relatedPinId.
	if code, _, _ := httpDo(t, srv, http.MethodPost, "/api/pins", nil,
		`{"relatedPinId":"nope","region":{"x":0,"y":0,"width":10,"height":10},"text":"bad"}`); code != 400 {
		t.Fatalf("missing relatedPinId -> %d, want 400", code)
	}
	otherPin, err := s.CreatePin(other.ID, NewPin{Text: "elsewhere", Region: PinRegion{Width: 10, Height: 10}}, "user")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreatePin("", NewPin{RelatedPinID: otherPin.ID, Text: "cross", Region: PinRegion{Width: 10, Height: 10}}, "user"); !errors.Is(err, ErrPinInput) {
		t.Fatalf("cross-workspace relatedPinId: got %v, want ErrPinInput", err)
	}
	if code, _, _ := httpDo(t, srv, http.MethodPatch, "/api/pins/"+first.Pin.ID, nil,
		`{"relatedPinId":"`+first.Pin.ID+`"}`); code != 400 {
		t.Fatalf("self relatedPinId -> %d, want 400", code)
	}

	// 4. PATCH can clear and re-set relatedPinId.
	if code, body, _ := httpDo(t, srv, http.MethodPatch, "/api/pins/"+second.Pin.ID, nil, `{"relatedPinId":""}`); code != 200 || strings.Contains(body, `"relatedPinId"`) {
		t.Fatalf("clear relatedPinId -> %d: %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, http.MethodPatch, "/api/pins/"+second.Pin.ID, nil, `{"relatedPinId":"`+first.Pin.ID+`"}`); code != 200 || !strings.Contains(body, `"relatedPin"`) {
		t.Fatalf("re-set relatedPinId -> %d: %s", code, body)
	}

	// 5. MCP list_pins (default vs includeImages: true) and act_on_pin claim attach creation snapshots.
	mcp := NewMCP(s, "agent:reviewer", shot)
	ctx := context.Background()
	listCompact := mcp.CallTool(ctx, "list_pins", jsonv.NewObject("status", "open"), true)
	if len(listCompact.Arr("content")) != 1 {
		t.Fatalf("compact list_pins should have 1 text content block, got %d", len(listCompact.Arr("content")))
	}
	listWithImages := mcp.CallTool(ctx, "list_pins", jsonv.NewObject("status", "open", "includeImages", true), true)
	imgBlocks := 0
	for _, item := range listWithImages.Arr("content") {
		if o, ok := item.(*jsonv.Object); ok && o.Str("type") == "image" {
			imgBlocks++
		}
	}
	if imgBlocks != 2 {
		t.Fatalf("list_pins includeImages: expected 2 snapshot image blocks, got %d", imgBlocks)
	}
	claimRes := mcp.CallTool(ctx, "act_on_pin", jsonv.NewObject("action", "claim", "id", second.Pin.ID), true)
	claimPin := claimRes.Obj("structuredContent").Obj("pin")
	if claimPin.Str("relatedPinId") != first.Pin.ID || claimPin.Obj("relatedPin").Str("text") != "Badge misaligned" || claimPin.Obj("snapshot").Str("url") == "" {
		t.Fatalf("claim structuredContent missing relatedPin/snapshot: %s", jsonv.Stringify(claimPin, ""))
	}
	hasSnapImg := false
	for _, item := range claimRes.Arr("content") {
		if o, ok := item.(*jsonv.Object); ok && o.Str("type") == "image" && o.Str("mimeType") == "image/png" {
			hasSnapImg = true
		}
	}
	if !hasSnapImg {
		t.Fatalf("act_on_pin claim should attach inline creation snapshot image")
	}

	// 6. Explicit snapshot dataUrl on CreatePin and team sync payload preserves relatedPinId.
	var tinyBuf bytes.Buffer
	tiny := image.NewNRGBA(image.Rect(0, 0, 8, 6))
	_ = png.Encode(&tinyBuf, tiny)
	explicit, err := s.CreatePin("", NewPin{
		Text:            "with explicit snapshot",
		RelatedPinID:    first.Pin.ID,
		SnapshotDataURL: "data:image/png;base64," + base64.StdEncoding.EncodeToString(tinyBuf.Bytes()),
		Region:          PinRegion{X: 1, Y: 2, Width: 8, Height: 6},
	}, "user")
	if err != nil {
		t.Fatal(err)
	}
	if explicit.Snapshot == nil || explicit.Snapshot.Width != 8 || explicit.Snapshot.Height != 6 {
		t.Fatalf("explicit snapshot mismatch: %+v", explicit.Snapshot)
	}
	if payload := s.PinSyncPayload(explicit); !strings.Contains(payload, `"relatedPinId":"`+first.Pin.ID+`"`) {
		t.Fatalf("PinSyncPayload missing relatedPinId: %s", payload)
	}
}
