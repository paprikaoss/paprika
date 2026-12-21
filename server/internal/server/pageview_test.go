package server

import (
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func rawDoc(t *testing.T, src string) *core.Document {
	t.Helper()
	v, err := jsonv.Parse([]byte(src))
	if err != nil {
		t.Fatal(err)
	}
	return v.(*jsonv.Object)
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

const closureDoc = `{"format":"paprika/1","id":"d","name":"D","tokens":{},"rootIds":["pa","pb","pc"],
"assets":{"logo":"data:image/png;base64,AAAA","other":"data:image/png;base64,BBBB"},
"nodes":{
 "pa":{"id":"pa","type":"page","parentId":null,"children":["fa"]},
 "pb":{"id":"pb","type":"page","parentId":null,"children":["lib","fb"]},
 "pc":{"id":"pc","type":"page","parentId":null,"children":["fc"]},
 "fa":{"id":"fa","type":"frame","parentId":"pa","children":["inst","img"]},
 "inst":{"id":"inst","type":"frame","parentId":"fa","instanceOf":"btn","children":["inst-label"]},
 "inst-label":{"id":"inst-label","type":"text","parentId":"inst","sourceId":"label"},
 "img":{"id":"img","type":"image","parentId":"fa","src":"$logo"},
 "lib":{"id":"lib","type":"frame","parentId":"pb","children":["btn"]},
 "btn":{"id":"btn","type":"frame","parentId":"lib","component":true,"children":["label","icon"]},
 "label":{"id":"label","type":"text","parentId":"btn"},
 "icon":{"id":"icon","type":"frame","parentId":"btn","instanceOf":"ico","children":[]},
 "fb":{"id":"fb","type":"rect","parentId":"pb"},
 "fc":{"id":"fc","type":"frame","parentId":"pc","children":["ico","pic"]},
 "ico":{"id":"ico","type":"frame","parentId":"fc","component":true,"children":[]},
 "pic":{"id":"pic","type":"image","parentId":"fc","src":"$other"}
}}`

func TestPageClosureCarriesThePageItsMastersAndStubs(t *testing.T) {
	doc := rawDoc(t, closureDoc)
	c := computeClosure(doc, []string{"pa"})
	want := []string{"btn", "fa", "fc", "ico", "icon", "img", "inst", "inst-label", "label", "lib", "pa", "pb", "pc"}
	if got := sortedKeys(c.nodes); !slices.Equal(got, want) {
		t.Fatalf("closure of pa:\n got  %v\n want %v", got, want)
	}
	if got := sortedKeys(c.assets); !slices.Equal(got, []string{"logo"}) {
		t.Fatalf("assets of pa: %v", got)
	}
	if !slices.Equal(c.loaded, []string{"pa"}) {
		t.Fatalf("loaded: %v", c.loaded)
	}

	c = computeClosure(doc, []string{"gone"})
	if !slices.Equal(c.loaded, []string{"pa"}) {
		t.Fatalf("a page that does not exist falls back to the first page, got %v", c.loaded)
	}

	p := partialDoc(doc, computeClosure(doc, []string{"pc"}))
	nodes := core.Nodes(p)
	if nodes.Has("fa") || nodes.Has("fb") || !nodes.Has("pic") || !nodes.Has("pa") || core.Assets(p).Has("logo") || !core.Assets(p).Has("other") {
		t.Fatalf("partial doc of pc: %s", jsonv.Stringify(p, ""))
	}
	if p.Str("name") != "D" || !p.Has("tokens") || len(p.Strings("rootIds")) != 3 {
		t.Fatalf("partial doc keeps the document fields: %s", jsonv.Stringify(p, ""))
	}
}

func TestPageClosureKeepsNodesOutsidePages(t *testing.T) {
	doc := rawDoc(t, `{"format":"paprika/1","id":"d","rootIds":["a","p"],"nodes":{
		"a":{"id":"a","type":"frame","parentId":null,"children":["b"]},
		"b":{"id":"b","type":"rect","parentId":"a"},
		"p":{"id":"p","type":"page","parentId":null,"children":["c"]},
		"c":{"id":"c","type":"rect","parentId":"p"}}}`)
	if got := sortedKeys(computeClosure(doc, nil).nodes); !slices.Equal(got, []string{"a", "b", "c", "p"}) {
		t.Fatalf("root nodes outside a page are always sent: %v", got)
	}
	bare := rawDoc(t, `{"format":"paprika/1","id":"d","rootIds":["a"],"nodes":{"a":{"id":"a","type":"rect","parentId":null}}}`)
	if c := computeClosure(bare, nil); !c.nodes["a"] || len(c.loaded) != 0 {
		t.Fatalf("a document without pages: %v %v", sortedKeys(c.nodes), c.loaded)
	}
}

func TestPageOfNodeWalksUpToThePage(t *testing.T) {
	doc := rawDoc(t, closureDoc)
	for id, want := range map[string]string{"inst-label": "pa", "pa": "pa", "icon": "pb", "missing": ""} {
		if got := pageOfNode(doc, id); got != want {
			t.Fatalf("pageOfNode(%s) = %q, want %q", id, got, want)
		}
	}
}

type pagesConn struct {
	t   *testing.T
	ctx context.Context
	c   *websocket.Conn
}

func dialPages(t *testing.T, ctx context.Context, url string) *pagesConn {
	t.Helper()
	c, _, err := websocket.Dial(ctx, strings.Replace(url, "http", "ws", 1)+"/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {url}}})
	if err != nil {
		t.Fatal(err)
	}
	c.SetReadLimit(64 << 20)
	t.Cleanup(func() { c.CloseNow() })
	return &pagesConn{t, ctx, c}
}

func (p *pagesConn) send(msg string) {
	p.t.Helper()
	if err := p.c.Write(p.ctx, websocket.MessageText, []byte(msg)); err != nil {
		p.t.Fatal(err)
	}
}

func (p *pagesConn) next(types ...string) *jsonv.Object {
	p.t.Helper()
	for range 50 {
		_, data, err := p.c.Read(p.ctx)
		if err != nil {
			p.t.Fatal(err)
		}
		v, _ := jsonv.Parse(data)
		if m := v.(*jsonv.Object); slices.Contains(types, m.Str("type")) {
			return m
		}
	}
	p.t.Fatalf("no %v message", types)
	return nil
}

func seedPages(t *testing.T, s *Store) {
	t.Helper()
	if _, err := s.Apply(parseOps(t, `[
		{"op":"create","node":{"type":"page","id":"p1","name":"Um"}},
		{"op":"create","node":{"type":"page","id":"p2","name":"Dois"}},
		{"op":"create","parentId":"p1","node":{"type":"frame","id":"f1","children":[]}},
		{"op":"create","parentId":"f1","node":{"type":"rect","id":"r1"}},
		{"op":"create","parentId":"p2","node":{"type":"frame","id":"f2","children":[]}},
		{"op":"create","parentId":"f2","node":{"type":"rect","id":"r2"}}
	]`), "user", "seed"); err != nil {
		t.Fatal(err)
	}
}

func TestWebSocketPagesSnapshotLoadAndFilteredDeltas(t *testing.T) {
	s, _ := openTemp(t)
	seedPages(t, s)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	full := dialPages(t, ctx, srv.URL)
	full.send(`{"type":"view","reqId":"v"}`)
	if m := full.next("doc"); m.Has("partial") || !core.Nodes(m.Obj("doc")).Has("r2") {
		t.Fatalf("a tab without the capability gets the whole document: %s", jsonv.Stringify(m, ""))
	}

	tab := dialPages(t, ctx, srv.URL)
	tab.send(`{"type":"hello","renderer":"dom","pages":true,"reqId":"h"}`)
	tab.send(`{"type":"view","pageId":"p1","reqId":"v"}`)
	m := tab.next("doc")
	if h := tab.next("hello"); !h.Bool("pages") {
		t.Fatalf("hello does not confirm pages: %s", jsonv.Stringify(h, ""))
	}
	nodes := core.Nodes(m.Obj("doc"))
	if got := jsonv.Stringify(m.Obj("partial"), ""); got != `{"loaded":["p1"]}` {
		t.Fatalf("partial: %s", got)
	}
	if !nodes.Has("p1") || !nodes.Has("p2") || !nodes.Has("r1") || nodes.Has("f2") || nodes.Has("r2") {
		t.Fatalf("snapshot of p1: %v", nodes.Keys())
	}
	if got := nodes.Obj("p2").Strings("children"); !slices.Equal(got, []string{"f2"}) {
		t.Fatalf("a page stub keeps its children list: %v", got)
	}
	tab.next("ack")

	apply := func(ops string) {
		t.Helper()
		if _, err := s.Apply(parseOps(t, ops), "agent:x", "w"); err != nil {
			t.Fatal(err)
		}
	}

	apply(`[{"op":"update","id":"r2","props":{"opacity":0.5}}]`)
	d := tab.next("delta")
	if d.Has("nodes") {
		t.Fatalf("a change on a page not loaded carries no node: %s", jsonv.Stringify(d, ""))
	}
	if fd := full.next("delta"); !fd.Obj("nodes").Obj("set").Has("r2") {
		t.Fatalf("the full tab still gets it: %s", jsonv.Stringify(fd, ""))
	}

	apply(`[{"op":"update","id":"r1","props":{"opacity":0.25}}]`)
	if d = tab.next("delta"); !d.Obj("nodes").Obj("set").Has("r1") {
		t.Fatalf("a change on the loaded page arrives: %s", jsonv.Stringify(d, ""))
	}

	apply(`[{"op":"move","id":"f2","parentId":"p1"}]`)
	d = tab.next("delta")
	if set := d.Obj("nodes").Obj("set"); !set.Has("f2") || !set.Has("r2") || !set.Has("p1") || !set.Has("p2") {
		t.Fatalf("a frame moved into the loaded page arrives with its subtree: %s", jsonv.Stringify(d, ""))
	}

	apply(`[{"op":"move","id":"f2","parentId":"p2"}]`)
	d = tab.next("delta")
	del := d.Obj("nodes").Strings("del")
	if !slices.Contains(del, "f2") || !slices.Contains(del, "r2") || d.Obj("nodes").Obj("set").Has("r2") {
		t.Fatalf("a frame moved out of the loaded page is dropped: %s", jsonv.Stringify(d, ""))
	}
	if !core.Nodes(s.Doc()).Has("f2") {
		t.Fatal("the frame is still in the document")
	}

	tab.send(`{"type":"page","pageId":"p2","reqId":"pg"}`)
	n := tab.next("nodes")
	if n.Str("pageId") != "p2" || n.Num("version") != float64(s.Version()) || !n.Obj("nodes").Has("f2") || !n.Obj("nodes").Has("r2") || n.Obj("nodes").Has("r1") {
		t.Fatalf("page p2: %s", jsonv.Stringify(n, ""))
	}
	if got := n.Strings("loaded"); !slices.Equal(got, []string{"p1", "p2"}) {
		t.Fatalf("loaded after page: %v", got)
	}
	if a := tab.next("ack"); a.Str("reqId") != "pg" || a.Str("pageId") != "p2" {
		t.Fatalf("ack: %s", jsonv.Stringify(a, ""))
	}

	apply(`[{"op":"update","id":"r2","props":{"opacity":0.75}}]`)
	if d = tab.next("delta"); !d.Obj("nodes").Obj("set").Has("r2") {
		t.Fatalf("after loading p2 its changes arrive: %s", jsonv.Stringify(d, ""))
	}

	tab.send(`{"type":"page","pageId":"nope","reqId":"bad"}`)
	if e := tab.next("error"); e.Str("reqId") != "bad" || !strings.Contains(e.Str("message"), `page "nope" does not exist`) {
		t.Fatalf("error: %s", jsonv.Stringify(e, ""))
	}

	apply(`[{"op":"delete","id":"p1"}]`)
	d = tab.next("delta")
	if !slices.Contains(d.Obj("nodes").Strings("del"), "r1") || !slices.Equal(d.Strings("loaded"), []string{"p2"}) {
		t.Fatalf("deleting a loaded page: %s", jsonv.Stringify(d, ""))
	}
}

func TestWebSocketPageByNodeAndResyncKeepsLoadedPages(t *testing.T) {
	s, _ := openTemp(t)
	seedPages(t, s)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	tab := dialPages(t, ctx, srv.URL)
	tab.send(`{"type":"page","pageId":"p1","reqId":"early"}`)
	if e := tab.next("error"); !strings.Contains(e.Str("message"), "pages") {
		t.Fatalf("page before the capability: %s", jsonv.Stringify(e, ""))
	}
	tab.send(`{"type":"hello","renderer":"dom","pages":true}`)
	tab.send(`{"type":"view","reqId":"v"}`)
	m := tab.next("doc")
	if got := jsonv.Stringify(m.Obj("partial"), ""); got != `{"loaded":["p1"]}` {
		t.Fatalf("with no pageId the first page is loaded: %s", got)
	}
	tab.next("ack")

	tab.send(`{"type":"page","nodeId":"r2","reqId":"n"}`)
	n := tab.next("nodes")
	if n.Str("pageId") != "p2" || !n.Obj("nodes").Has("r2") {
		t.Fatalf("page by node: %s", jsonv.Stringify(n, ""))
	}
	tab.next("ack")

	tab.send(`{"type":"view","reqId":"again"}`)
	m = tab.next("doc")
	if got := jsonv.Stringify(m.Obj("partial"), ""); got != `{"loaded":["p1","p2"]}` || !core.Nodes(m.Obj("doc")).Has("r2") {
		t.Fatalf("a resync keeps the loaded pages: %s", got)
	}
}

func TestWebSocketPagesSendKeyPatchesOnlyForNodesTheTabHolds(t *testing.T) {
	s, _ := openTemp(t)
	seedPages(t, s)
	rng := rand.New(rand.NewSource(5))
	for _, p := range []string{"p1", "p2"} {
		ops := bigSpriteOps(t, rng, 4)
		op := ops[0].(*jsonv.Object)
		op.Set("parentId", p)
		n := op.Obj("node")
		n.Set("id", "spr-"+p)
		n.Arr("children")[0].(*jsonv.Object).Set("id", "lay-"+p)
		n.Arr("children")[1].(*jsonv.Object).Set("id", "small-"+p)
		if _, err := s.Apply(ops, "user", "seed"); err != nil {
			t.Fatal(err)
		}
	}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tab := dialPages(t, ctx, srv.URL)
	tab.send(`{"type":"hello","renderer":"dom","pages":true,"reqId":"h"}`)
	tab.send(`{"type":"view","pageId":"p1","reqId":"v"}`)
	tab.next("doc")
	tab.next("ack")
	paint := func(layer string) string {
		return fmt.Sprintf(`{"op":"paint","id":"%s","frame":1,"runs":[{"x":1,"y":1,"values":[1,2,3,255]}]}`, layer)
	}
	apply := func(ops string) *jsonv.Object {
		t.Helper()
		if _, err := s.Apply(parseOps(t, ops), "agent:x", "w"); err != nil {
			t.Fatal(err)
		}
		return tab.next("delta").Obj("nodes")
	}
	nodes := apply("[" + paint("lay-p1") + "]")
	if nodes == nil || nodes.Obj("set") != nil || strings.Join(nodes.Obj("patch").Obj("lay-p1").Obj("set").Keys(), ",") != "cels.1" {
		t.Fatalf("a held layer gets a key patch: %s", jsonv.Stringify(nodes, ""))
	}
	if nodes = apply("[" + paint("lay-p2") + "]"); nodes != nil {
		t.Fatalf("a layer on a page not loaded: %s", jsonv.Stringify(nodes, ""))
	}
	nodes = apply(`[{"op":"move","id":"spr-p2","parentId":"p1"},` + paint("lay-p2") + `]`)
	if nodes.Has("patch") || !nodes.Obj("set").Has("lay-p2") || !nodes.Obj("set").Obj("lay-p2").Obj("cels").Has("3") {
		t.Fatalf("a layer entering the tab arrives whole: %s", jsonv.Stringify(nodes, ""))
	}
}

func TestWebSocketPagesOwnAddPageAndCreateOnUnloadedPage(t *testing.T) {
	s, _ := openTemp(t)
	seedPages(t, s)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	creator := dialPages(t, ctx, srv.URL)
	bystander := dialPages(t, ctx, srv.URL)
	for _, tab := range []*pagesConn{creator, bystander} {
		tab.send(`{"type":"hello","renderer":"dom","pages":true,"reqId":"h"}`)
		tab.send(`{"type":"view","pageId":"p1","reqId":"v"}`)
		tab.next("doc")
		tab.next("ack")
	}

	// 1. Creator adds a new page without sending an explicit `page` load request first.
	// Its own delta must immediately include the new page in `loaded`, while another tab stays on `p1`.
	creator.send(`{"type":"ops","reqId":"addp","label":"add page","ops":[{"op":"add_page","id":"p3","name":"Three"}]}`)
	d := creator.next("delta")
	if got := d.Strings("loaded"); !slices.Equal(got, []string{"p1", "p3"}) {
		t.Fatalf("creator should have p3 loaded on add_page delta: %s", jsonv.Stringify(d, ""))
	}
	if a := creator.next("ack"); a.Str("reqId") != "addp" {
		t.Fatalf("expected ack for addp: %s", jsonv.Stringify(a, ""))
	}
	bd := bystander.next("delta")
	if bd.Has("loaded") {
		t.Fatalf("bystander tab must not eagerly load creator's new page: %s", jsonv.Stringify(bd, ""))
	}

	// 2. Creator immediately creates a shape on p3; the shape must arrive in the creator's delta
	// (so inline editing can mount immediately) and stay hidden from the bystander tab.
	creator.send(`{"type":"ops","reqId":"mk3","label":"create","ops":[{"op":"create","parentId":"p3","node":{"id":"sh3","type":"rect","name":"Step","x":10,"y":10,"width":100,"height":60}}]}`)
	d = creator.next("delta")
	if set := d.Obj("nodes").Obj("set"); set == nil || !set.Has("sh3") {
		t.Fatalf("creator must receive node created on its new page: %s", jsonv.Stringify(d, ""))
	}
	creator.next("ack")
	bd = bystander.next("delta")
	if nodes := bd.Obj("nodes"); nodes != nil && nodes.Obj("set") != nil && nodes.Obj("set").Has("sh3") {
		t.Fatalf("bystander tab should not receive node on unloaded page p3: %s", jsonv.Stringify(bd, ""))
	}

	// 3. Creator sends a failing op targeting unloaded page p2: error must clear pending state
	// so p2 is NOT loaded on a subsequent unrelated mutation.
	creator.send(`{"type":"ops","reqId":"bad2","label":"bad","ops":[{"op":"create","parentId":"p2","node":{"id":"r1","type":"rect","name":"Dup","x":0,"y":0,"width":10,"height":10}}]}`)
	if e := creator.next("error"); e.Str("reqId") != "bad2" {
		t.Fatalf("expected error for duplicate id: %s", jsonv.Stringify(e, ""))
	}
	if _, err := s.Apply(parseOps(t, `[{"op":"update","id":"r1","props":{"opacity":0.5}}]`), "agent:x", "u"); err != nil {
		t.Fatal(err)
	}
	d = creator.next("delta")
	if d.Has("loaded") || (d.Obj("nodes").Obj("set") != nil && d.Obj("nodes").Obj("set").Has("r2")) {
		t.Fatalf("failed op must not leave p2 pending: %s", jsonv.Stringify(d, ""))
	}
	bystander.next("delta")

	// 4. Creator races ahead of `{type:"page", pageId:"p2"}` and creates a shape directly on unloaded page p2.
	// Its delta must load p2 and deliver both the created shape and p2's existing subtree.
	creator.send(`{"type":"ops","reqId":"mk2","label":"create","ops":[{"op":"create","parentId":"p2","node":{"id":"sh2","type":"rect","name":"Race","x":20,"y":20,"width":80,"height":40}}]}`)
	d = creator.next("delta")
	if got := d.Strings("loaded"); !slices.Equal(got, []string{"p1", "p3", "p2"}) {
		t.Fatalf("creator should load p2 when creating on it: %s", jsonv.Stringify(d, ""))
	}
	if set := d.Obj("nodes").Obj("set"); set == nil || !set.Has("sh2") || !set.Has("f2") || !set.Has("r2") {
		t.Fatalf("creator delta must include created shape and existing p2 nodes: %s", jsonv.Stringify(d, ""))
	}
	creator.next("ack")
	bd = bystander.next("delta")
	if bd.Has("loaded") || (bd.Obj("nodes") != nil && bd.Obj("nodes").Obj("set") != nil && bd.Obj("nodes").Obj("set").Has("sh2")) {
		t.Fatalf("bystander tab must stay on p1: %s", jsonv.Stringify(bd, ""))
	}
}

func TestWebSocketPagesAutoPageIDAndCreateInsideUnloadedFrame(t *testing.T) {
	s, _ := openTemp(t)
	seedPages(t, s)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	tab := dialPages(t, ctx, srv.URL)
	tab.send(`{"type":"hello","renderer":"dom","pages":true,"reqId":"h"}`)
	tab.send(`{"type":"view","pageId":"p1","reqId":"v"}`)
	tab.next("doc")
	tab.next("ack")

	// add_page without an explicit id: server still detects the new page in delta.nodes.Set and loads it.
	tab.send(`{"type":"ops","reqId":"auto","label":"add page","ops":[{"op":"add_page","name":"Auto"}]}`)
	d := tab.next("delta")
	loaded := d.Strings("loaded")
	if len(loaded) != 2 || loaded[0] != "p1" || loaded[1] == "p2" {
		t.Fatalf("expected p1 + generated page in loaded: %s", jsonv.Stringify(d, ""))
	}
	tab.next("ack")

	// create inside a nested frame f2 on unloaded page p2: server resolves pageOfNode(f2) == p2 and loads p2.
	tab.send(`{"type":"ops","reqId":"nested","label":"create","ops":[{"op":"create","parentId":"f2","node":{"id":"child2","type":"rect","name":"Nested","x":5,"y":5,"width":40,"height":20}}]}`)
	d = tab.next("delta")
	if got := d.Strings("loaded"); !slices.Contains(got, "p2") {
		t.Fatalf("expected p2 loaded when creating inside f2: %s", jsonv.Stringify(d, ""))
	}
	if set := d.Obj("nodes").Obj("set"); set == nil || !set.Has("child2") || !set.Has("f2") || !set.Has("r2") {
		t.Fatalf("expected child2 and p2 subtree in delta: %s", jsonv.Stringify(d, ""))
	}
	tab.next("ack")
}

func TestWebSocketPageLargerThanBacklogBytesDoesNotCloseConnection(t *testing.T) {
	old := wsBacklogBytes
	wsBacklogBytes = 64 << 10
	defer func() { wsBacklogBytes = old }()

	s, _ := openTemp(t)
	seedPages(t, s)
	pad := strings.Repeat("p", 150)
	var ops []any
	for i := range 500 {
		op, _ := jsonv.Parse([]byte(fmt.Sprintf(`{"op":"create","parentId":"p2","node":{"type":"rect","id":"huge-%d","name":%q}}`, i, pad)))
		ops = append(ops, op)
	}
	if _, err := s.Apply(ops, "user", "big-page"); err != nil {
		t.Fatal(err)
	}

	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	tab := dialPages(t, ctx, srv.URL)
	tab.send(`{"type":"hello","renderer":"dom","pages":true,"reqId":"h"}`)
	tab.send(`{"type":"view","pageId":"p1","reqId":"v"}`)
	tab.next("doc")
	tab.next("ack")

	tab.send(`{"type":"page","pageId":"p2","reqId":"big"}`)
	n := tab.next("nodes")
	if n.Str("pageId") != "p2" || !n.Obj("nodes").Has("huge-0") || !n.Obj("nodes").Has("huge-499") {
		t.Fatalf("expected p2 nodes with huge nodes, got count=%d", len(n.Obj("nodes").Keys()))
	}
	if got := len(jsonv.Stringify(n, "")); got <= wsBacklogBytes {
		t.Fatalf("test payload (%d bytes) should exceed wsBacklogBytes (%d)", got, wsBacklogBytes)
	}
	if a := tab.next("ack"); a.Str("reqId") != "big" || a.Str("pageId") != "p2" {
		t.Fatalf("expected ack after large page load, got %s", jsonv.Stringify(a, ""))
	}

	if _, err := s.Apply(parseOps(t, `[{"op":"update","id":"r2","props":{"opacity":0.5}}]`), "agent:x", "after"); err != nil {
		t.Fatal(err)
	}
	if d := tab.next("delta"); d.Obj("nodes") == nil || d.Obj("nodes").Obj("set") == nil || !d.Obj("nodes").Obj("set").Has("r2") {
		t.Fatalf("connection should stay open for subsequent deltas on p2, got %s", jsonv.Stringify(d, ""))
	}
}
