package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestWave2WaitForEventsImmediateWakeup(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()

	// 1. Event-driven wakeup on pin creation (must wake well before 150ms old poll interval).
	pinRev := s.PinsRev()
	done := make(chan ToolResult, 1)
	start := time.Now()
	go func() {
		done <- m.CallTool(ctx, "wait_for_events", obj(
			"channels", []any{"pins"},
			"since", float64(pinRev),
			"timeoutMs", 2000.0,
		), true)
	}()
	time.Sleep(15 * time.Millisecond)
	if _, err := s.CreatePin("", NewPin{Text: "wake up pin"}, "user"); err != nil {
		t.Fatal(err)
	}
	res := <-done
	elapsed := time.Since(start)
	if res.Bool("isError") {
		t.Fatalf("wait_for_events pins error: %s", jsonv.Stringify(res, ""))
	}
	sc := res.Obj("structuredContent")
	if sc.Bool("timedOut") || len(sc.Arr("pins")) != 1 {
		t.Fatalf("expected immediate pin wakeup, got %s", jsonv.Stringify(sc, ""))
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("pin wakeup too slow (%v), expected event-driven wakeup", elapsed)
	}

	// 2. Event-driven wakeup on chat message while watching both channels.
	curPins := s.PinsRev()
	curChat := s.ChatRev()
	start = time.Now()
	go func() {
		done <- m.CallTool(ctx, "wait_for_events", obj(
			"channels", []any{"pins", "chat"},
			"since", obj("pins", float64(curPins), "chat", float64(curChat)),
			"timeoutMs", 2000.0,
		), true)
	}()
	time.Sleep(15 * time.Millisecond)
	if _, err := s.PostChat("", NewChatMessage{Text: "hello swarm"}, "user"); err != nil {
		t.Fatal(err)
	}
	res = <-done
	elapsed = time.Since(start)
	if res.Bool("isError") {
		t.Fatalf("wait_for_events multi-channel error: %s", jsonv.Stringify(res, ""))
	}
	sc = res.Obj("structuredContent")
	if sc.Bool("timedOut") || len(sc.Arr("messages")) != 1 || sc.Obj("rev") == nil {
		t.Fatalf("expected immediate chat wakeup with rev object, got %s", jsonv.Stringify(sc, ""))
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("chat wakeup too slow (%v), expected event-driven wakeup", elapsed)
	}
}

func TestWave2ApplyOpsRefDryRunBestEffortCompactAndOpError(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()

	// 1. Symbolic $ref + dryRun does not mutate doc or version.
	vBefore := s.Version()
	dr := m.CallTool(ctx, "apply_ops", obj(
		"dryRun", true,
		"ops", []any{
			obj("op", "create", "ref", "card", "node", obj("type", "frame", "width", 200.0, "height", 120.0)),
			obj("op", "create", "parentId", "$ref:card", "node", obj("type", "text", "text", "Preview")),
		},
	), true)
	if dr.Bool("isError") {
		t.Fatalf("apply_ops dryRun failed: %s", jsonv.Stringify(dr, ""))
	}
	sc := dr.Obj("structuredContent")
	if !sc.Bool("dryRun") || sc.Obj("refs").Str("card") == "" || sc.Obj("counts").Num("created") != 2 {
		t.Fatalf("unexpected dryRun result: %s", jsonv.Stringify(sc, ""))
	}
	if s.Version() != vBefore || core.Nodes(s.Doc()).Len() != 0 {
		t.Fatalf("dryRun mutated store: version=%d nodes=%d", s.Version(), core.Nodes(s.Doc()).Len())
	}

	// 2. Commit with $ref + compact + update_document assets.
	commit := m.CallTool(ctx, "apply_ops", obj(
		"compact", true,
		"ops", []any{
			obj("op", "create", "ref", "box", "node", obj("type", "frame", "width", 200.0, "height", 100.0)),
			obj("op", "create", "parentId", "$ref:box", "node", obj("type", "rect", "id", "child1", "width", 40.0, "height", 40.0)),
			obj("op", "update_document", "assets", obj("hero", "data:image/png;base64,iVBORw0KGgo=")),
		},
	), true)
	if commit.Bool("isError") {
		t.Fatalf("apply_ops commit failed: %s", jsonv.Stringify(commit, ""))
	}
	sc = commit.Obj("structuredContent")
	boxID := sc.Obj("refs").Str("box")
	if boxID == "" || sc.Obj("counts").Num("created") != 2 || core.GetNode(s.Doc(), "child1").Str("parentId") != boxID {
		t.Fatalf("unexpected commit result: %s", jsonv.Stringify(sc, ""))
	}
	if s.Doc().Obj("assets").Str("hero") == "" {
		t.Fatalf("expected asset to be stored on document")
	}

	// 3. mode: "best_effort" commits valid ops and reports failed indices.
	be := m.CallTool(ctx, "apply_ops", obj(
		"mode", "best_effort",
		"ops", []any{
			obj("op", "create", "node", obj("type", "rect", "id", "ok1", "width", 20.0, "height", 20.0)),
			obj("op", "delete", "id", "does-not-exist"),
			obj("op", "create", "node", obj("type", "rect", "id", "ok2", "width", 20.0, "height", 20.0)),
		},
	), true)
	if be.Bool("isError") {
		t.Fatalf("apply_ops best_effort failed: %s", jsonv.Stringify(be, ""))
	}
	sc = be.Obj("structuredContent")
	if sc.Num("succeeded") != 2 || len(sc.Arr("failed")) != 1 || core.GetNode(s.Doc(), "ok1") == nil || core.GetNode(s.Doc(), "ok2") == nil {
		t.Fatalf("unexpected best_effort result: %s", jsonv.Stringify(sc, ""))
	}

	// 4. Atomic OpError returns isError: true + structuredContent.errors.
	errRes := m.CallTool(ctx, "apply_ops", obj(
		"ops", []any{
			obj("op", "delete", "id", "definitely-missing"),
		},
	), true)
	if !errRes.Bool("isError") {
		t.Fatalf("expected isError for missing delete")
	}
	if errs := errRes.Obj("structuredContent").Arr("errors"); len(errs) == 0 {
		t.Fatalf("expected structuredContent.errors on OpError, got %s", jsonv.Stringify(errRes, ""))
	}

	// 5. delete_nodes ignoreMissing & dryRun + create_nodes/update_nodes dryRun.
	delDR := m.CallTool(ctx, "delete_nodes", obj("ids", []any{"ok1", "missing-id"}, "ignoreMissing", true, "dryRun", true), true)
	if delDR.Bool("isError") || !delDR.Obj("structuredContent").Bool("dryRun") || core.GetNode(s.Doc(), "ok1") == nil {
		t.Fatalf("delete_nodes dryRun: %s", jsonv.Stringify(delDR, ""))
	}
	delRes := m.CallTool(ctx, "delete_nodes", obj("ids", []any{"ok1", "missing-id"}, "ignoreMissing", true), true)
	if delRes.Bool("isError") || core.GetNode(s.Doc(), "ok1") != nil {
		t.Fatalf("delete_nodes ignoreMissing: %s", jsonv.Stringify(delRes, ""))
	}
}

func TestWave2UnifiedToolsAndBatchModes(t *testing.T) {
	m, s, dir := importImageSetup(t)
	ctx := context.Background()

	// 1. import_markup (svg + html)
	svgRes := m.CallTool(ctx, "import_markup", obj(
		"format", "svg",
		"content", `<svg viewBox="0 0 24 24"><rect width="20" height="10" fill="#123456"/></svg>`,
		"compact", true,
	), true)
	if svgRes.Bool("isError") {
		t.Fatalf("import_markup svg: %s", jsonv.Stringify(svgRes, ""))
	}
	htmlRes := m.CallTool(ctx, "import_markup", obj(
		"format", "html",
		"content", `<div style="width:80px;height:40px;background:#ff0000"></div>`,
	), true)
	if htmlRes.Bool("isError") {
		t.Fatalf("import_markup html: %s", jsonv.Stringify(htmlRes, ""))
	}

	// 2. import_image with nodeId + resize
	imp := m.CallTool(ctx, "import_image", obj("src", filepath.Join(dir, "pixel.png")), true)
	if imp.Bool("isError") {
		t.Fatalf("import_image: %s", jsonv.Stringify(imp, ""))
	}
	imgID := imp.Obj("structuredContent").Strings("ids")[0]
	resz := m.CallTool(ctx, "import_image", obj("nodeId", imgID, "resize", obj("width", 32.0, "height", 16.0), "fit", "fill"), true)
	if resz.Bool("isError") || core.GetNode(s.Doc(), imgID).Num("width") != 32 || core.GetNode(s.Doc(), imgID).Num("height") != 16 {
		t.Fatalf("import_image resize: %s", jsonv.Stringify(resz, ""))
	}

	// 3. edit_path unified actions (from_shape, round_corners ids[], move_point edits[], outline_stroke ids[], normalize)
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "rect", "id", "ep1", "width", 40.0, "height", 20.0, "fill", "#333333"),
		obj("type", "rect", "id", "ep2", "width", 40.0, "height", 20.0, "stroke", obj("color", "#000000", "width", 2.0)),
	}))
	for _, tc := range []struct {
		name string
		args *jsonv.Object
	}{
		{"from_shape_1", obj("action", "from_shape", "id", "ep1")},
		{"from_shape_2", obj("action", "from_shape", "id", "ep2")},
		{"round_corners_batch", obj("action", "round_corners", "ids", []any{"ep1", "ep2"}, "radius", 3.0)},
		{"move_point_batch", obj("action", "move_point", "id", "ep1", "edits", []any{
			obj("index", 0.0, "position", obj("x", 1.0, "y", 1.0)),
			obj("index", 1.0, "position", obj("x", 41.0, "y", 1.0)),
		})},
		{"outline_stroke_batch", obj("action", "outline_stroke", "ids", []any{"ep2"})},
		{"normalize", obj("action", "normalize", "ids", []any{"ep1"})},
	} {
		if r := m.CallTool(ctx, "edit_path", tc.args, true); r.Bool("isError") {
			t.Fatalf("edit_path %s: %s", tc.name, jsonv.Stringify(r, ""))
		}
	}

	// 4. duplicate_nodes with repeat + props + compact
	dup := m.CallTool(ctx, "duplicate_nodes", obj(
		"ids", []any{"ep1"},
		"repeat", obj("count", 4.0, "mode", "linear", "step", obj("x", 60.0)),
		"props", obj("opacity", 0.5),
		"compact", true,
	), true)
	if dup.Bool("isError") || len(dup.Obj("structuredContent").Arr("copies")) != 3 {
		t.Fatalf("duplicate_nodes repeat: %s", jsonv.Stringify(dup, ""))
	}

	// 5. create_instance batch instances[]
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "compBtn", "width", 80.0, "height", 32.0, "component", true),
	}))
	instBatch := m.CallTool(ctx, "create_instance", obj(
		"instances", []any{
			obj("componentId", "compBtn", "id", "ib1", "x", 0.0, "y", 0.0),
			obj("componentId", "compBtn", "id", "ib2", "x", 100.0, "y", 0.0),
		},
	), true)
	if instBatch.Bool("isError") || len(instBatch.Obj("structuredContent").Arr("instances")) != 2 {
		t.Fatalf("create_instance batch: %s", jsonv.Stringify(instBatch, ""))
	}

	// 6. render_screenshot with format "svg" and rootIds contact sheet
	cs := m.CallTool(ctx, "render_screenshot", obj(
		"rootIds", []any{"ep1", "ep2"},
		"format", "svg",
		"layout", "grid",
		"columns", 2.0,
	), true)
	if cs.Bool("isError") || cs.Obj("structuredContent").Str("format") != "svg" {
		t.Fatalf("render_screenshot contact sheet: %s", jsonv.Stringify(cs, ""))
	}

	// 7. manage_workspace action "set_cover"
	png1x1 := base64.StdEncoding.EncodeToString(core.EncodePNG(1, 1, []byte{0, 128, 255, 255}))
	cov := m.CallTool(ctx, "manage_workspace", obj("action", "set_cover", "id", s.DocID(), "image", png1x1, "fit", "contain"), true)
	if cov.Bool("isError") {
		t.Fatalf("manage_workspace set_cover: %s", jsonv.Stringify(cov, ""))
	}
	if clr := m.CallTool(ctx, "manage_workspace", obj("action", "set_cover", "id", s.DocID(), "clear", true), true); clr.Bool("isError") {
		t.Fatalf("manage_workspace set_cover clear: %s", jsonv.Stringify(clr, ""))
	}

	// 8. paint_pixels with transform + batch edits[] + edit_rig unified actions
	sp := newSprite(t, m)
	layers := sp.Strings("layerIds")
	ppBatch := m.CallTool(ctx, "paint_pixels", obj(
		"edits", []any{
			obj("id", layers[0], "frame", 0.0, "points", []any{[]any{1.0, 1.0, 1.0}, []any{2.0, 1.0, 1.0}}),
			obj("id", layers[0], "frame", 0.0, "transform", obj("action", "shift", "dx", 1.0)),
			obj("id", layers[1], "frame", 1.0, "points", []any{[]any{3.0, 2.0, 2.0}}),
		},
	), true)
	if ppBatch.Bool("isError") || len(ppBatch.Obj("structuredContent").Arr("edits")) != 3 {
		t.Fatalf("paint_pixels batch: %s", jsonv.Stringify(ppBatch, ""))
	}
	for _, tc := range []struct {
		name string
		args *jsonv.Object
	}{
		{"set", obj("action", "set", "id", sp.Str("spriteId"), "bones", []any{obj("id", "b0", "name", "Root", "parentId", nil, "x", 2.0, "y", 2.0, "rotation", 0.0, "length", 2.0)}, "bindings", obj(layers[0], "b0"))},
		{"pose", obj("action", "pose", "id", sp.Str("spriteId"), "frame", 1.0, "bones", obj("b0", obj("dx", 2.0)))},
		{"interpolate", obj("action", "interpolate", "id", sp.Str("spriteId"), "from", 0.0, "to", 1.0)},
		{"bake", obj("action", "bake", "id", sp.Str("spriteId"), "frames", []any{1.0}, "keepRig", true)},
	} {
		if r := m.CallTool(ctx, "edit_rig", tc.args, true); r.Bool("isError") {
			t.Fatalf("edit_rig %s: %s", tc.name, jsonv.Stringify(r, ""))
		}
	}

	// 9. manage_library (load, update, unload)
	lib := m.CallTool(ctx, "create_library", obj("name", "Unified Lib"), true).Obj("structuredContent").Obj("library").Str("id")
	callText(t, m, "create_nodes", obj("workspaceId", lib, "nodes", []any{obj("type", "frame", "id", "ubtn", "width", 40.0, "height", 20.0, "component", true)}))
	callText(t, m, "publish_library", obj("libraryId", lib))
	if r := m.CallTool(ctx, "manage_library", obj("action", "load", "libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("manage_library load: %s", jsonv.Stringify(r, ""))
	}
	callText(t, m, "update_nodes", obj("workspaceId", lib, "updates", []any{obj("id", "ubtn", "props", obj("width", 64.0))}))
	callText(t, m, "publish_library", obj("libraryId", lib))
	if r := m.CallTool(ctx, "manage_library", obj("action", "update", "libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("manage_library update: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "manage_library", obj("action", "unload", "libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("manage_library unload: %s", jsonv.Stringify(r, ""))
	}
}

func TestWave2CursorPaginationAllTools(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()

	// Seed 5 nodes, 3 history steps, 3 workspaces, 3 pins, 3 libraries w/ components, 3 lint issues.
	nodes := []any{}
	for i := range 5 {
		nodes = append(nodes, obj(
			"type", "text",
			"id", "t"+string(rune('1'+i)),
			"name", "Label "+string(rune('1'+i)),
			"text", "tiny",
			"fontSize", 8.0,
			"x", float64(i*50),
			"y", 0.0,
		))
	}
	callText(t, m, "create_nodes", obj("nodes", nodes))
	callText(t, m, "update_nodes", obj("updates", []any{obj("id", "t1", "props", obj("x", 1.0))}))
	callText(t, m, "update_nodes", obj("updates", []any{obj("id", "t2", "props", obj("x", 51.0))}))

	for _, nm := range []string{"WS B", "WS C"} {
		callText(t, m, "create_workspace", obj("name", nm))
	}
	for _, txt := range []string{"p1", "p2", "p3"} {
		if _, err := s.CreatePin("", NewPin{Text: txt}, "user"); err != nil {
			t.Fatal(err)
		}
	}
	for _, nm := range []string{"Lib A", "Lib B", "Lib C"} {
		lib := m.CallTool(ctx, "create_library", obj("name", nm), true).Obj("structuredContent").Obj("library").Str("id")
		callText(t, m, "create_nodes", obj("workspaceId", lib, "nodes", []any{obj("type", "frame", "id", "c1", "name", nm+" Card", "width", 40.0, "height", 20.0, "component", true)}))
		callText(t, m, "publish_library", obj("libraryId", lib))
		callText(t, m, "manage_library", obj("action", "load", "libraryId", lib))
	}

	checkJSONPaginated := func(tool string, baseArgs *jsonv.Object, arrKey string) string {
		t.Helper()
		a1 := baseArgs.Spread()
		a1.Set("limit", 2.0)
		r1 := m.CallTool(ctx, tool, a1, true)
		if r1.Bool("isError") {
			t.Fatalf("%s page 1 error: %s", tool, jsonv.Stringify(r1, ""))
		}
		sc1 := r1.Obj("structuredContent")
		cur := sc1.Str("nextCursor")
		if cur == "" {
			t.Fatalf("%s page 1 expected nextCursor, got %s", tool, jsonv.Stringify(sc1, ""))
		}
		if len(sc1.Arr(arrKey)) != 2 {
			t.Fatalf("%s page 1 len(%s) = %d, want 2", tool, arrKey, len(sc1.Arr(arrKey)))
		}
		a2 := baseArgs.Spread()
		a2.Set("limit", 2.0)
		a2.Set("cursor", cur)
		r2 := m.CallTool(ctx, tool, a2, true)
		if r2.Bool("isError") {
			t.Fatalf("%s page 2 error: %s", tool, jsonv.Stringify(r2, ""))
		}
		if len(r2.Obj("structuredContent").Arr(arrKey)) == 0 {
			t.Fatalf("%s page 2 empty", tool)
		}
		// Invalid cursor rejected cleanly
		aBad := baseArgs.Spread()
		aBad.Set("cursor", "not-a-valid-cursor")
		if bad := m.CallTool(ctx, tool, aBad, true); !bad.Bool("isError") {
			t.Fatalf("%s accepted invalid cursor", tool)
		}
		return cur
	}

	// get_bounds returns a map ("boxes") rather than an array.
	gb1 := m.CallTool(ctx, "get_bounds", obj("limit", 2.0), true)
	if gb1.Bool("isError") || gb1.Obj("structuredContent").Obj("boxes").Len() != 2 {
		t.Fatalf("get_bounds page 1: %s", jsonv.Stringify(gb1, ""))
	}
	cBounds := gb1.Obj("structuredContent").Str("nextCursor")
	if cBounds == "" {
		t.Fatalf("get_bounds page 1 missing nextCursor")
	}
	gb2 := m.CallTool(ctx, "get_bounds", obj("limit", 2.0, "cursor", cBounds), true)
	if gb2.Bool("isError") || gb2.Obj("structuredContent").Obj("boxes").Len() == 0 {
		t.Fatalf("get_bounds page 2: %s", jsonv.Stringify(gb2, ""))
	}
	if gbBad := m.CallTool(ctx, "get_bounds", obj("cursor", "bad-cursor"), true); !gbBad.Bool("isError") {
		t.Fatalf("get_bounds accepted invalid cursor")
	}
	checkJSONPaginated("find_nodes", obj("type", "text"), "nodes")
	checkJSONPaginated("get_history", obj(), "entries")
	checkJSONPaginated("list_workspaces", obj(), "workspaces")
	checkJSONPaginated("list_workspace_ops", obj(), "entries")
	checkJSONPaginated("list_pins", obj(), "pins")
	checkJSONPaginated("list_libraries", obj(), "libraries")
	checkJSONPaginated("search_components", obj(), "components")
	checkJSONPaginated("lint_design", obj(), "issues")

	// Cross-tool cursor mismatch MUST fail
	if cross := m.CallTool(ctx, "list_pins", obj("cursor", cBounds), true); !cross.Bool("isError") {
		t.Fatalf("list_pins accepted get_bounds cursor!")
	}

	// Text-formatted paginated tool: get_document_outline
	for _, tc := range []struct {
		tool string
		args *jsonv.Object
	}{
		{"get_document_outline", obj("limit", 2.0)},
	} {
		out1, isErr := callText(t, m, tc.tool, tc.args)
		if isErr || !strings.Contains(out1, "nextCursor:") {
			t.Fatalf("%s page 1 expected nextCursor line: %v %s", tc.tool, isErr, out1)
		}
		idx := strings.LastIndex(out1, "nextCursor: ")
		cur := strings.TrimSpace(out1[idx+len("nextCursor: "):])
		a2 := tc.args.Spread()
		a2.Set("cursor", cur)
		out2, isErr := callText(t, m, tc.tool, a2)
		if isErr || out2 == "" {
			t.Fatalf("%s page 2 failed: %v %s", tc.tool, isErr, out2)
		}
		aBad := tc.args.Spread()
		aBad.Set("cursor", "bogus")
		if _, badErr := callText(t, m, tc.tool, aBad); !badErr {
			t.Fatalf("%s accepted invalid cursor", tc.tool)
		}
	}
}

func TestWave2SecurityLocalReadRefusalAndOpenPinsJSON(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()

	// 1. Viewer & commenter refused on compare_reference.reference file path & render_screenshot.compare file path.
	for _, scope := range []string{ScopeViewer, ScopeCommenter} {
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "/etc/passwd")); !strings.Contains(msg, "local files") {
			t.Errorf("scope=%s compare_reference absolute path not refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "secret.png")); !strings.Contains(msg, "local files") {
			t.Errorf("scope=%s compare_reference relative path not refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "/etc/secret.svg")); !strings.Contains(msg, "local files") {
			t.Errorf("scope=%s compare_reference absolute .svg path not refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "secret.svg")); !strings.Contains(msg, "local files") {
			t.Errorf("scope=%s compare_reference relative .svg path not refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "render_screenshot", obj("compare", "/etc/passwd")); !strings.Contains(msg, "local files") {
			t.Errorf("scope=%s render_screenshot compare path not refused: %q", scope, msg)
		}
		// Inline SVG, data URI, and bare node ID remain allowed for viewer/commenter
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", `<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`)); msg != "" {
			t.Errorf("scope=%s compare_reference inline svg unexpectedly refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "data:image/svg+xml;base64,PHN2Zy8+")); msg != "" {
			t.Errorf("scope=%s compare_reference data:image/svg+xml unexpectedly refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "compare_reference", obj("rootId", "f1", "reference", "refNode1")); msg != "" {
			t.Errorf("scope=%s compare_reference nodeId unexpectedly refused: %q", scope, msg)
		}
		if msg := scopeRefusalWithArgs(scope, "render_screenshot", obj("compare", "data:image/png;base64,iVBORw0KGgo=")); msg != "" {
			t.Errorf("scope=%s render_screenshot data URI unexpectedly refused: %q", scope, msg)
		}
	}
	// End-to-end CallTool check: viewer token refused on local .svg file path, allowed past scope guard on inline <svg>.
	callText(t, m, "create_nodes", obj("nodes", []any{obj("type", "frame", "id", "f_svg", "width", 20.0, "height", 20.0)}))
	viewer := NewMCP(s, "agent:viewer", failShot{})
	viewer.SetAgentToken("agent:viewer", ScopeViewer)
	if out, isErr := callText(t, viewer, "compare_reference", obj("rootId", "f_svg", "reference", "/tmp/secret.svg")); !isErr || !strings.Contains(out, "local files") {
		t.Fatalf("viewer CallTool compare_reference .svg path not refused: %v %q", isErr, out)
	}
	if out, _ := callText(t, viewer, "compare_reference", obj("rootId", "f_svg", "reference", `<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`)); strings.Contains(out, "token is viewer") {
		t.Fatalf("viewer CallTool compare_reference inline <svg> refused by scope: %q", out)
	}

	// 2. withOpenPins keeps content[0].text as valid JSON containing openPins + notice in content[1].
	if _, err := s.CreatePin("", NewPin{Text: "check alignment"}, "user"); err != nil {
		t.Fatal(err)
	}
	res := m.CallTool(ctx, "create_nodes", obj("nodes", []any{obj("type", "rect", "id", "r_pin", "width", 10.0, "height", 10.0)}), true)
	if res.Bool("isError") {
		t.Fatalf("create_nodes failed: %s", jsonv.Stringify(res, ""))
	}
	content := res.Arr("content")
	if len(content) < 2 {
		t.Fatalf("expected 2 content blocks (JSON + openPins notice), got %d", len(content))
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(content[0].(*jsonv.Object).Str("text")), &parsed); err != nil {
		t.Fatalf("content[0].text must remain valid JSON: %v", err)
	}
	if parsed["openPins"] != float64(1) {
		t.Fatalf("content[0].text JSON missing openPins=1: %v", parsed)
	}
}

func TestWave2SDKPreservesEmbeddedResourceContent(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sp := newSprite(t, m)
	h := newSDKHTTPHandler(s, nil, nil)

	code, res := postSDK(t, h, nil, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"export_sprite","arguments":{"id":"`+sp.Str("spriteId")+`","format":"ase"}}}`)
	if code != 200 || res.Obj("error") != nil || res.Obj("result").Bool("isError") {
		t.Fatalf("export_sprite ase over SDK failed: %d %s", code, jsonv.Stringify(res, ""))
	}
	foundRes := false
	for _, raw := range res.Obj("result").Arr("content") {
		item := raw.(*jsonv.Object)
		if item.Str("type") == "resource" {
			r := item.Obj("resource")
			if r != nil && strings.HasPrefix(r.Str("uri"), "paprika://export/") && r.Str("blob") != "" {
				foundRes = true
			}
		}
	}
	if !foundRes {
		t.Fatalf("SDK response dropped embedded resource content: %s", jsonv.Stringify(res, ""))
	}
}
