package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func structuredOf(t *testing.T, r ToolResult) *jsonv.Object {
	t.Helper()
	if r.Bool("isError") {
		t.Fatalf("tool error: %s", callTextJoin(r))
	}
	o := r.Obj("structuredContent")
	if o == nil {
		t.Fatalf("no structuredContent: %s", callTextJoin(r))
	}
	return o
}

func TestPinsLifecycleOverMCP(t *testing.T) {
	s, _ := openTemp(t)
	human, err := s.CreatePin("", NewPin{NodeID: "missing", Region: PinRegion{X: 10, Y: 20, Width: 100, Height: 40}, Text: "  Deixe este botão maior  "}, "user")
	if err != nil {
		t.Fatal(err)
	}
	if human.N != 1 || human.Status != PinOpen || human.Text != "Deixe este botão maior" || !human.NodeMissing {
		t.Fatalf("created pin: %+v", human)
	}
	area, err := s.CreatePin("", NewPin{Region: PinRegion{X: 0, Y: 0, Width: 300, Height: 90}, Text: "Troque o cabeçalho"}, "user")
	if err != nil || area.N != 2 || area.NodeID != "" {
		t.Fatalf("area pin: %+v %v", area, err)
	}

	a := NewMCP(s, "agent:a", nil)
	b := NewMCP(s, "agent:b", nil)
	ctx := context.Background()

	list := structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject(), true))
	if n := len(list.Arr("pins")); n != 2 {
		t.Fatalf("list_pins: %d pins", n)
	}

	claimed := structuredOf(t, a.CallTool(ctx, "claim_pin", jsonv.NewObject("id", human.ID), true)).Obj("pin")
	if claimed.Str("status") != PinClaimed || claimed.Str("claimedBy") != "agent:a" {
		t.Fatalf("claim: %s", jsonv.Stringify(claimed, ""))
	}
	structuredOf(t, a.CallTool(ctx, "claim_pin", jsonv.NewObject("id", human.ID), true))
	if txt, isErr := callText(t, b, "claim_pin", jsonv.NewObject("id", human.ID)); !isErr || !strings.Contains(txt, "agent:a") {
		t.Fatalf("second claim: %v %s", isErr, txt)
	}
	if txt, isErr := callText(t, b, "resolve_pin", jsonv.NewObject("id", human.ID, "reply", "feito")); !isErr || !strings.Contains(txt, "claimed by another agent") {
		t.Fatalf("resolve by another: %v %s", isErr, txt)
	}
	resolved := structuredOf(t, a.CallTool(ctx, "resolve_pin", jsonv.NewObject("id", human.ID, "reply", "Altura 44, cor de destaque"), true)).Obj("pin")
	if resolved.Str("status") != PinResolved || resolved.Str("reply") != "Altura 44, cor de destaque" || resolved.Str("resolvedBy") != "agent:a" {
		t.Fatalf("resolve: %s", jsonv.Stringify(resolved, ""))
	}
	replies := resolved.Arr("replies")
	if len(replies) != 1 || replies[0].(*jsonv.Object).Str("text") != "Altura 44, cor de destaque" || replies[0].(*jsonv.Object).Str("author") != "agent:a" {
		t.Fatalf("resolve reply thread: %s", jsonv.Stringify(resolved, ""))
	}
	followed := structuredOf(t, b.CallTool(ctx, "reply_pin", jsonv.NewObject("id", human.ID, "text", "E o peso da fonte?"), true)).Obj("pin")
	if followed.Str("status") != PinResolved || len(followed.Arr("replies")) != 2 {
		t.Fatalf("reply_pin: %s", jsonv.Stringify(followed, ""))
	}
	if txt, isErr := callText(t, a, "resolve_pin", jsonv.NewObject("id", human.ID, "reply", "de novo")); !isErr || !strings.Contains(txt, "already resolved") {
		t.Fatalf("resolve twice: %v %s", isErr, txt)
	}
	if txt, isErr := callText(t, a, "claim_pin", jsonv.NewObject("id", "nope")); !isErr || !strings.Contains(txt, "does not exist") {
		t.Fatalf("missing pin: %v %s", isErr, txt)
	}

	open := structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject(), true)).Arr("pins")
	if len(open) != 1 || open[0].(*jsonv.Object).Str("id") != area.ID {
		t.Fatalf("open after resolve: %d", len(open))
	}
	done := structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject("status", "resolved"), true)).Arr("pins")
	if len(done) != 1 {
		t.Fatalf("resolved list: %d", len(done))
	}

	if p, err := s.ReopenPin(human.ID); err != nil || p.Status != PinOpen || p.ClaimedBy != "" || p.Reply == "" {
		t.Fatalf("reopen: %+v %v", p, err)
	}
	if _, err := s.DeletePin(area.ID); err != nil {
		t.Fatal(err)
	}
	all := structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject("status", "all"), true)).Arr("pins")
	if len(all) != 1 {
		t.Fatalf("all after delete: %d", len(all))
	}
}

func TestPinsInput(t *testing.T) {
	s, _ := openTemp(t)
	if _, err := s.CreatePin("", NewPin{Text: "   "}, "user"); err == nil {
		t.Fatal("blank text accepted")
	}
	if _, err := s.CreatePin("nope", NewPin{Text: "x"}, "user"); err == nil {
		t.Fatal("unknown workspace accepted")
	}
	if _, err := s.CreatePin("", NewPin{Text: strings.Repeat("a", MaxPinText+1)}, "user"); err == nil {
		t.Fatal("long text accepted")
	}
	p, _ := s.CreatePin("", NewPin{Text: "x"}, "user")
	if _, err := s.ResolvePin(p.ID, "agent:a", " "); err == nil {
		t.Fatal("blank reply accepted")
	}
	m := NewMCP(s, "agent:a", nil)
	if txt, isErr := callText(t, m, "list_pins", jsonv.NewObject("status", "bogus")); !isErr {
		t.Fatalf("bogus status: %s", txt)
	}
}

func TestPinsNumberPerWorkspace(t *testing.T) {
	s, _ := openTemp(t)
	other, err := s.CreateWorkspace("outro", "user")
	if err != nil {
		t.Fatal(err)
	}
	p1, _ := s.CreatePin("", NewPin{Text: "um"}, "user")
	p2, _ := s.CreatePin(other.ID, NewPin{Text: "dois"}, "user")
	if p1.N != 1 || p2.N != 1 || p2.WorkspaceID != other.ID {
		t.Fatalf("numbers: %d %d", p1.N, p2.N)
	}
	if n := len(mustPins(t, s, PinFilter{WorkspaceID: other.ID})); n != 1 {
		t.Fatalf("other workspace: %d", n)
	}
	if n := s.CountOpenPins("", "agent:x"); n != 1 {
		t.Fatalf("active open: %d", n)
	}
}

func mustPins(t *testing.T, s *Store, f PinFilter) []Pin {
	t.Helper()
	p, err := s.ListPins(f)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestWriteResultsCarryOpenPins(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:a", nil)
	ctx := context.Background()
	rect := func() ToolResult {
		return m.CallTool(ctx, "create_nodes", jsonv.NewObject("nodes", []any{jsonv.NewObject("type", "rect", "x", 0.0, "y", 0.0, "width", 10.0, "height", 10.0)}, "place", "none"), true)
	}
	if structuredOf(t, rect()).Has("openPins") {
		t.Fatal("openPins without pins")
	}
	p, _ := s.CreatePin("", NewPin{Text: "x"}, "user")
	r := rect()
	if got := structuredOf(t, r).Num("openPins"); got != 1 {
		t.Fatalf("openPins = %v", got)
	}
	if !strings.Contains(callTextJoin(r), "call list_pins") {
		t.Fatalf("hint text missing: %s", callTextJoin(r))
	}
	if structuredOf(t, m.CallTool(ctx, "list_pins", jsonv.NewObject(), true)).Has("openPins") {
		t.Fatal("openPins on list_pins")
	}
	if _, err := s.ClaimPin(p.ID, "agent:a"); err != nil {
		t.Fatal(err)
	}
	if structuredOf(t, rect()).Has("openPins") {
		t.Fatal("claimed pin still counted")
	}
}

func TestWaitForPins(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:a", nil)
	ctx := context.Background()

	start := time.Now()
	out := structuredOf(t, m.CallTool(ctx, "wait_for_pins", jsonv.NewObject("timeoutMs", 200.0), true))
	if !out.Bool("timedOut") || time.Since(start) < 150*time.Millisecond {
		t.Fatalf("empty wait: %s after %v", jsonv.Stringify(out, ""), time.Since(start))
	}
	since := out.Num("rev")
	go func() {
		time.Sleep(200 * time.Millisecond)
		_, _ = s.CreatePin("", NewPin{Text: "novo"}, "user")
	}()
	out = structuredOf(t, m.CallTool(ctx, "wait_for_pins", jsonv.NewObject("timeoutMs", 5000.0, "since", since), true))
	pins := out.Arr("pins")
	if out.Bool("timedOut") || len(pins) != 1 || pins[0].(*jsonv.Object).Str("text") != "novo" {
		t.Fatalf("wait: %s", jsonv.Stringify(out, ""))
	}
	out = structuredOf(t, m.CallTool(ctx, "wait_for_pins", jsonv.NewObject("timeoutMs", 0.0, "since", out.Num("rev")), true))
	if !out.Bool("timedOut") {
		t.Fatalf("stale wait: %s", jsonv.Stringify(out, ""))
	}
}

func TestPinsHTTP(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	code, body, _ := httpDo(t, srv, "POST", "/api/pins", nil, `{"nodeId":"n1","region":{"x":1,"y":2,"width":3,"height":4},"text":"maior"}`)
	if code != 201 {
		t.Fatalf("create: %d %s", code, body)
	}
	var created struct{ Pin Pin }
	_ = json.Unmarshal([]byte(body), &created)
	if created.Pin.Author != "user" || created.Pin.Region.Height != 4 {
		t.Fatalf("created: %s", body)
	}
	if code, body, _ := httpDo(t, srv, "POST", "/api/pins", nil, `{"region":{"x":1,"y":2,"width":-3,"height":4},"text":"x"}`); code != 400 {
		t.Fatalf("negative width: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "PATCH", "/api/pins/"+created.Pin.ID, nil, `{"text":"bem maior"}`); code != 200 || !strings.Contains(body, "bem maior") {
		t.Fatalf("edit: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "POST", "/api/pins/"+created.Pin.ID+"/replies", nil, `{"text":"pode ser 18"}`); code != 201 || !strings.Contains(body, "pode ser 18") {
		t.Fatalf("reply: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "PATCH", "/api/pins/"+created.Pin.ID, nil, `{"status":"resolved"}`); code != 200 || !strings.Contains(body, `"resolved"`) {
		t.Fatalf("resolve: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "PATCH", "/api/pins/"+created.Pin.ID, nil, `{"status":"open"}`); code != 200 || !strings.Contains(body, `"open"`) {
		t.Fatalf("reopen: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "GET", "/api/pins", nil, ""); code != 200 || !strings.Contains(body, created.Pin.ID) {
		t.Fatalf("list: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "DELETE", "/api/pins/"+created.Pin.ID, nil, ""); code != 200 {
		t.Fatalf("delete: %d %s", code, body)
	}
	if code, _, _ := httpDo(t, srv, "GET", "/api/pins/"+created.Pin.ID, nil, ""); code != 404 {
		t.Fatalf("get deleted: %d", code)
	}
	if code, _, _ := httpDo(t, srv, "GET", "/api/pins?workspaceId=nope", nil, ""); code != 404 {
		t.Fatalf("unknown workspace: %d", code)
	}
}

func TestPinsReanchor(t *testing.T) {
	s, _ := openTemp(t)
	a := NewMCP(s, "agent:a", nil)
	b := NewMCP(s, "agent:b", nil)
	ctx := context.Background()
	draw := func(id string, x float64) {
		structuredOf(t, a.CallTool(ctx, "create_nodes", jsonv.NewObject("nodes", []any{
			jsonv.NewObject("type", "frame", "id", id, "x", x, "y", 30.0, "width", 200.0, "height", 120.0),
		}, "place", "none"), true))
	}
	draw("hero", 0)
	pin, err := s.CreatePin("", NewPin{NodeID: "hero", Region: PinRegion{X: 0, Y: 30, Width: 200, Height: 120}, Text: "Refaça"}, "user")
	if err != nil || pin.NodeMissing {
		t.Fatalf("pin: %+v %v", pin, err)
	}
	structuredOf(t, a.CallTool(ctx, "delete_nodes", jsonv.NewObject("ids", []any{"hero"}), true))
	draw("hero2", 400)
	got, err := s.GetPin(pin.ID)
	if err != nil || !got.NodeMissing {
		t.Fatalf("expected nodeMissing: %+v %v", got, err)
	}
	if txt, isErr := callText(t, a, "update_pin", jsonv.NewObject("id", pin.ID, "nodeId", "ghost")); !isErr || !strings.Contains(txt, "does not exist") {
		t.Fatalf("unknown node: %v %s", isErr, txt)
	}
	fixed := structuredOf(t, a.CallTool(ctx, "update_pin", jsonv.NewObject("id", pin.ID, "nodeId", "hero2"), true)).Obj("pin")
	region := fixed.Obj("region")
	if fixed.Str("nodeId") != "hero2" || fixed.Bool("nodeMissing") || fixed.Str("status") != PinOpen || region.Num("x") != 400 || region.Num("y") != 30 || region.Num("width") != 200 || region.Num("height") != 120 {
		t.Fatalf("reanchored: %s", jsonv.Stringify(fixed, ""))
	}
	if after, _ := s.GetPin(pin.ID); after.Rev <= got.Rev {
		t.Fatalf("rev did not advance: %d <= %d", after.Rev, got.Rev)
	}
	structuredOf(t, a.CallTool(ctx, "claim_pin", jsonv.NewObject("id", pin.ID), true))
	if txt, isErr := callText(t, b, "update_pin", jsonv.NewObject("id", pin.ID, "nodeId", "hero2")); !isErr || !strings.Contains(txt, "claimed by another agent") {
		t.Fatalf("other agent: %v %s", isErr, txt)
	}
	draw("hero3", 800)
	if txt, isErr := callText(t, a, "resolve_pin", jsonv.NewObject("id", pin.ID, "reply", "feito", "nodeId", "ghost")); !isErr || !strings.Contains(txt, "does not exist") {
		t.Fatalf("resolve unknown node: %v %s", isErr, txt)
	}
	if cur, _ := s.GetPin(pin.ID); cur.Status != PinClaimed || len(cur.Replies) != 0 {
		t.Fatalf("failed resolve changed the pin: %+v", cur)
	}
	done := structuredOf(t, a.CallTool(ctx, "resolve_pin", jsonv.NewObject("id", pin.ID, "reply", "refeito", "nodeId", "hero3"), true)).Obj("pin")
	if done.Str("status") != PinResolved || done.Str("nodeId") != "hero3" || done.Obj("region").Num("x") != 800 || done.Bool("nodeMissing") {
		t.Fatalf("resolved with nodeId: %s", jsonv.Stringify(done, ""))
	}
	if txt, isErr := callText(t, a, "update_pin", jsonv.NewObject("id", pin.ID, "nodeId", "hero2")); !isErr || !strings.Contains(txt, "already resolved") {
		t.Fatalf("resolved pin: %v %s", isErr, txt)
	}
}

func TestPinRecipients(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	mk := func(text, to string) Pin {
		t.Helper()
		p, err := s.CreatePin("", NewPin{Text: text, To: to}, "user")
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	anyAgent := mk("qualquer", "")
	forA := mk("só a", "agent:a")
	forB := mk("só b", "agent:b")
	people := mk("time", "people")
	person := mk("ana", "person:k1")
	if anyAgent.To != "" || forA.To != "agent:a" || person.To != "person:k1" {
		t.Fatalf("to: %+v %+v %+v", anyAgent, forA, person)
	}
	for _, bad := range []string{"agent:", "person: ", "bob", "agents"} {
		if _, err := s.CreatePin("", NewPin{Text: "x", To: bad}, "user"); !errors.Is(err, ErrPinInput) {
			t.Fatalf("to %q: %v", bad, err)
		}
	}

	a := NewMCP(s, "agent:a", nil)
	ids := func(o *jsonv.Object) []string {
		var out []string
		for _, p := range o.Arr("pins") {
			out = append(out, p.(*jsonv.Object).Str("text"))
		}
		return out
	}
	if got := ids(structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject(), true))); strings.Join(got, ",") != "qualquer,só a" {
		t.Fatalf("agents: %v", got)
	}
	if got := ids(structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject("to", "people"), true))); strings.Join(got, ",") != "time,ana" {
		t.Fatalf("people: %v", got)
	}
	if got := ids(structuredOf(t, a.CallTool(ctx, "list_pins", jsonv.NewObject("to", "all"), true))); len(got) != 5 {
		t.Fatalf("all: %v", got)
	}
	if n := s.CountOpenPins("", "agent:a"); n != 2 {
		t.Fatalf("open for a: %d", n)
	}
	if n := len(mustPins(t, s, PinFilter{})); n != 5 {
		t.Fatalf("http default lists all: %d", n)
	}

	for _, tc := range []struct {
		tool, id, want string
	}{
		{"claim_pin", people.ID, "comment for people"},
		{"claim_pin", person.ID, "comment for people"},
		{"claim_pin", forB.ID, "agent:b"},
		{"resolve_pin", people.ID, "comment for people"},
		{"resolve_pin", forB.ID, "agent:b"},
		{"update_pin", person.ID, "comment for people"},
	} {
		args := jsonv.NewObject("id", tc.id, "reply", "feito", "nodeId", "x")
		if tc.tool == "claim_pin" {
			args = jsonv.NewObject("id", tc.id)
		}
		if tc.tool == "update_pin" {
			args = jsonv.NewObject("id", tc.id, "nodeId", "x")
		}
		if txt, isErr := callText(t, a, tc.tool, args); !isErr || !strings.Contains(txt, tc.want) {
			t.Fatalf("%s %s: %v %s", tc.tool, tc.id, isErr, txt)
		}
	}
	structuredOf(t, a.CallTool(ctx, "claim_pin", jsonv.NewObject("id", forA.ID), true))
	structuredOf(t, a.CallTool(ctx, "reply_pin", jsonv.NewObject("id", people.ID, "text", "vi"), true))
	if _, err := s.ResolvePin(person.ID, "user", "ok"); err != nil {
		t.Fatalf("human resolves person pin: %v", err)
	}

	moved, err := s.SetPinTo(people.ID, "agent:a")
	if err != nil || moved.To != "agent:a" {
		t.Fatalf("set to: %+v %v", moved, err)
	}
	if _, err := s.SetPinTo(people.ID, "x"); !errors.Is(err, ErrPinInput) {
		t.Fatalf("bad set to: %v", err)
	}
	if !strings.Contains(forA.HeaderJSON(), `"to":"agent:a"`) || strings.Contains(anyAgent.HeaderJSON(), `"to"`) {
		t.Fatalf("headers: %s / %s", forA.HeaderJSON(), anyAgent.HeaderJSON())
	}
	synced := forB
	synced.ID, synced.To = "remote1", "person:k2"
	if err := s.ApplySyncedPin(synced.WorkspaceID, synced); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.GetPin("remote1"); got.To != "person:k2" {
		t.Fatalf("synced to: %q", got.To)
	}
}

func TestWriteGuardRefusesWithForbidden(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	role, active := "commenter", s.DocID()
	s.SetWriteGuard(func(docID, actor string, comment bool) error {
		if docID != active || (role == "commenter" && comment) {
			return nil
		}
		return fmt.Errorf("%w: %s", ErrReadOnly, role)
	})
	if code, body, _ := httpDo(t, srv, "POST", "/api/ops", nil, `{"ops":[{"op":"create","node":{"type":"rect","id":"r","width":4,"height":4}}]}`); code != 403 || !strings.Contains(body, "commenter") {
		t.Fatalf("commenter ops: %d %s", code, body)
	}
	if _, err := s.Undo("user"); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("commenter undo: %v", err)
	}
	code, body, _ := httpDo(t, srv, "POST", "/api/pins", nil, `{"region":{"x":1,"y":2,"width":3,"height":4},"text":"maior"}`)
	if code != 201 {
		t.Fatalf("commenter pin: %d %s", code, body)
	}
	var created struct{ Pin Pin }
	_ = json.Unmarshal([]byte(body), &created)
	role = "viewer"
	if code, body, _ := httpDo(t, srv, "POST", "/api/pins/"+created.Pin.ID+"/replies", nil, `{"text":"oi"}`); code != 403 {
		t.Fatalf("viewer reply: %d %s", code, body)
	}
	if code, body, _ := httpDo(t, srv, "PATCH", "/api/pins/"+created.Pin.ID, nil, `{"status":"resolved"}`); code != 403 {
		t.Fatalf("viewer resolve: %d %s", code, body)
	}
	if _, err := s.RenameWorkspace(s.DocID(), "Outro", "user"); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("viewer rename: %v", err)
	}
	s.SetWriteGuard(nil)
	if code, body, _ := httpDo(t, srv, "POST", "/api/ops", nil, `{"ops":[{"op":"create","node":{"type":"rect","id":"r","width":4,"height":4}}]}`); code != 200 {
		t.Fatalf("unguarded ops: %d %s", code, body)
	}
}

func sampleRefPNG(t testing.TB, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{R: 31, G: 163, B: 181, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestPinReferencesHTTPAndMCP(t *testing.T) {
	s, dbPath := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// Reject SVG / non-image uploads with 415
	if code, _, _ := httpDo(t, srv, "POST", "/api/pin-references?name=bad.svg", map[string]string{"Content-Type": "image/svg+xml"}, `<svg xmlns="http://www.w3.org/2000/svg"/>`); code != 415 {
		t.Fatalf("svg upload: want 415, got %d", code)
	}

	// Upload a valid PNG reference
	pngBytes := sampleRefPNG(t, 24, 16)
	req, err := http.NewRequest("POST", srv.URL+"/api/pin-references?workspaceId="+s.DocID()+"&name=ref-hero.png", bytes.NewReader(pngBytes))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "image/png")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("upload png: want 201, got %d", resp.StatusCode)
	}
	var uploaded struct {
		Reference PinReference `json:"reference"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&uploaded); err != nil {
		t.Fatal(err)
	}
	if uploaded.Reference.Kind != "image" || uploaded.Reference.Width != 24 || uploaded.Reference.Height != 16 || uploaded.Reference.MIME != "image/png" {
		t.Fatalf("uploaded reference: %+v", uploaded.Reference)
	}

	// Serve uploaded PNG with hardened headers
	getResp, err := http.Get(srv.URL + uploaded.Reference.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer getResp.Body.Close()
	if getResp.StatusCode != 200 || getResp.Header.Get("Content-Type") != "image/png" || getResp.Header.Get("X-Content-Type-Options") != "nosniff" || getResp.Header.Get("Content-Security-Policy") != "default-src 'none'" {
		t.Fatalf("serve ref image: status=%d headers=%v", getResp.StatusCode, getResp.Header)
	}

	// Reject javascript: links
	if code, _, _ := httpDo(t, srv, "POST", "/api/pins", nil, `{"region":{"x":1,"y":2,"width":10,"height":10},"text":"bad","references":[{"kind":"link","url":"javascript:alert(1)"}]}`); code != 400 {
		t.Fatalf("javascript url: want 400, got %d", code)
	}

	// Create pin with uploaded image, inline dataUrl image, and labeled https link
	inlineDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(sampleRefPNG(t, 8, 8))
	createBody := fmt.Sprintf(`{"region":{"x":10,"y":20,"width":100,"height":50},"text":"Seguir referências","references":[{"kind":"image","id":%q,"name":"ref-hero.png"},{"kind":"image","name":"inline.png","dataUrl":%q},{"kind":"link","url":"https://stripe.com/pricing","label":"Tabela Stripe"}]}`, uploaded.Reference.ID, inlineDataURL)
	code, body, _ := httpDo(t, srv, "POST", "/api/pins", nil, createBody)
	if code != 201 {
		t.Fatalf("create pin with refs: %d %s", code, body)
	}
	var created struct{ Pin Pin }
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}
	if len(created.Pin.References) != 3 {
		t.Fatalf("expected 3 references, got %+v", created.Pin.References)
	}
	if created.Pin.References[2].Kind != "link" || created.Pin.References[2].Label != "Tabela Stripe" {
		t.Fatalf("link ref mismatch: %+v", created.Pin.References[2])
	}

	// MCP list_pins (default compact) and includeImages: true
	mcp := NewMCP(s, "agent:claude-code", nil)
	ctx := context.Background()
	listRes := mcp.CallTool(ctx, "list_pins", jsonv.NewObject("status", "open"), true)
	if len(listRes.Arr("content")) != 1 {
		t.Fatalf("default list_pins should not inline images, got %d content items", len(listRes.Arr("content")))
	}
	listPins := structuredOf(t, listRes).Arr("pins")
	if len(listPins) != 1 || len(listPins[0].(*jsonv.Object).Arr("references")) != 3 {
		t.Fatalf("list_pins missing references: %v", listRes)
	}

	listImgRes := mcp.CallTool(ctx, "list_pins", jsonv.NewObject("status", "open", "includeImages", true), true)
	imgCount := 0
	for _, item := range listImgRes.Arr("content") {
		if item.(*jsonv.Object).Str("type") == "image" {
			imgCount++
		}
	}
	if imgCount != 2 {
		t.Fatalf("list_pins includeImages: want 2 inline images, got %d", imgCount)
	}

	// MCP wait_for_pins returns references
	waitRes := mcp.CallTool(ctx, "wait_for_pins", jsonv.NewObject("since", 0.0, "timeoutMs", 100.0), true)
	waitPins := structuredOf(t, waitRes).Arr("pins")
	if len(waitPins) != 1 || len(waitPins[0].(*jsonv.Object).Arr("references")) != 3 {
		t.Fatalf("wait_for_pins missing references: %v", waitRes)
	}

	// MCP act_on_pin claim automatically attaches inline images
	claimRes := mcp.CallTool(ctx, "act_on_pin", jsonv.NewObject("action", "claim", "id", created.Pin.ID), true)
	_ = structuredOf(t, claimRes)
	claimImgCount := 0
	for _, item := range claimRes.Arr("content") {
		if item.(*jsonv.Object).Str("type") == "image" {
			claimImgCount++
		}
	}
	if claimImgCount != 2 {
		t.Fatalf("claim pin: want 2 inline images, got %d", claimImgCount)
	}

	// Survives DB reopen
	s.Close()
	s2, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	got, err := s2.GetPin(created.Pin.ID)
	if err != nil || len(got.References) != 3 {
		t.Fatalf("reopen pin refs: %+v err=%v", got.References, err)
	}
	if data, mime, err := s2.GetPinRefImage(uploaded.Reference.ID); err != nil || mime != "image/png" || !bytes.Equal(data, pngBytes) {
		t.Fatalf("reopen pin ref blob: len=%d mime=%s err=%v", len(data), mime, err)
	}
}

func BenchmarkListPinsWithReferences200(b *testing.B) {
	s, err := OpenStore(filepath.Join(b.TempDir(), "bench.db"), OpenOptions{})
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	pngBytes := sampleRefPNG(b, 64, 64)
	ref, err := s.StorePinRefImage(s.DocID(), "ref.png", pngBytes, "user")
	if err != nil {
		b.Fatal(err)
	}
	for i := range 200 {
		if _, err := s.CreatePin(s.DocID(), NewPin{
			Region: PinRegion{X: float64(i), Y: 0, Width: 80, Height: 40},
			Text:   fmt.Sprintf("Pin %d com referências", i),
			References: []NewPinReference{
				{Kind: "image", ID: ref.ID, Name: "ref.png"},
				{Kind: "link", URL: "https://example.com/spec", Label: "Spec"},
			},
		}, "user"); err != nil {
			b.Fatal(err)
		}
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		pins, err := s.ListPins(PinFilter{Status: "all"})
		if err != nil || len(pins) != 200 {
			b.Fatalf("list: %d %v", len(pins), err)
		}
	}
}
