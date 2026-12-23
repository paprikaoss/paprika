package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func postSDK(t *testing.T, h http.Handler, headers map[string]string, body string) (int, *jsonv.Object) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/mcp", bytes.NewBufferString(body))
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	v, err := jsonv.Parse(w.Body.Bytes())
	if err != nil {
		t.Fatalf("status=%d body=%q: %v", w.Code, w.Body.String(), err)
	}
	o, _ := v.(*jsonv.Object)
	return w.Code, o
}

func TestLegacyAliasesHiddenFromToolsListAndAllWork(t *testing.T) {
	m, s, dir := importImageSetup(t)
	ctx := context.Background()
	h := newSDKHTTPHandler(s, nil, nil)

	expectedAliases := []string{
		// Wave 1 (24)
		"show_all", "unlock_all",
		"align_nodes", "distribute_nodes",
		"wrap_nodes", "ungroup_nodes",
		"undo", "redo",
		"create_folder", "rename_folder",
		"open_workspace", "rename_workspace", "move_workspace", "archive_workspace", "unarchive_workspace",
		"claim_pin", "reply_pin", "resolve_pin", "update_pin",
		"detach_instance", "detach_tokens",
		"place_reference", "preview_animation", "get_library_updates",
		// Wave 2 (23)
		"wait_for_pins", "wait_for_chat",
		"create_component",
		"load_library", "update_library", "unload_library",
		"import_svg", "import_html",
		"follow_library",
		"resize_image",
		"set_rig", "pose_rig", "interpolate_rig", "bake_rig",
		"round_path_corners", "outline_stroke", "normalize_paths", "convert_to_path",
		"repeat_nodes",
		"export_image",
		"set_workspace_cover",
		"set_assets",
		"transform_pixels",
	}
	if len(m.aliases) != len(expectedAliases) {
		t.Fatalf("registered %d aliases, want %d", len(m.aliases), len(expectedAliases))
	}
	listed := map[string]bool{}
	for _, tl := range mcpContract.Tools {
		listed[tl.(*jsonv.Object).Str("name")] = true
	}
	for _, name := range expectedAliases {
		if _, inTools := m.tools[name]; inTools {
			t.Errorf("alias %q must not be registered in m.tools", name)
		}
		if listed[name] {
			t.Errorf("alias %q must not be advertised in tools/list", name)
		}
		if !m.hasTool(name) {
			t.Errorf("m.hasTool(%q) = false, want true", name)
		}
	}

	// Setup scene for node/group/arrange/reveal/detach/undo/redo aliases.
	callText(t, m, "set_tokens", obj("tokens", obj("brand", "#112233")))
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "screen", "width", 300.0, "height", 200.0, "children", []any{
			obj("type", "rect", "id", "a", "x", 10.0, "y", 20.0, "width", 40.0, "height", 20.0, "fill", "$brand"),
			obj("type", "rect", "id", "b", "x", 80.0, "y", 50.0, "width", 20.0, "height", 40.0),
			obj("type", "rect", "id", "c", "x", 160.0, "y", 10.0, "width", 30.0, "height", 10.0, "visible", false, "locked", true),
		}),
	}))

	// show_all, unlock_all, reveal_nodes(all)
	if out, isErr := callText(t, m, "show_all", obj()); isErr || !strings.Contains(out, `"c"`) {
		t.Fatalf("show_all: %v %s", isErr, out)
	}
	if out, isErr := callText(t, m, "unlock_all", obj()); isErr || core.GetNode(s.Doc(), "c").Bool("locked") {
		t.Fatalf("unlock_all: %v %s", isErr, out)
	}

	// align_nodes, distribute_nodes
	if out, isErr := callText(t, m, "align_nodes", obj("ids", []any{"a", "b", "c"}, "edge", "left")); isErr {
		t.Fatalf("align_nodes: %s", out)
	}
	if out, isErr := callText(t, m, "distribute_nodes", obj("ids", []any{"a", "b", "c"}, "axis", "vertical")); isErr {
		t.Fatalf("distribute_nodes: %s", out)
	}

	// wrap_nodes, group_nodes, ungroup_nodes
	if out, isErr := callText(t, m, "wrap_nodes", obj("ids", []any{"a", "b"}, "id", "wf")); isErr || !strings.Contains(out, `"frame": "wf"`) {
		t.Fatalf("wrap_nodes: %v %s", isErr, out)
	}
	if out, isErr := callText(t, m, "group_nodes", obj("ids", []any{"a", "b"}, "id", "g1")); isErr {
		t.Fatalf("group_nodes: %s", out)
	}
	if out, isErr := callText(t, m, "ungroup_nodes", obj("ids", []any{"g1"})); isErr {
		t.Fatalf("ungroup_nodes: %s", out)
	}

	// undo, redo via both legacy and modern eras over go-sdk
	if code, res := postSDK(t, h, nil, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"undo"}}`); code != 200 || res.Obj("error") != nil || res.Obj("result").Bool("isError") {
		t.Fatalf("legacy undo: %d %s", code, jsonv.Stringify(res, ""))
	}
	if code, modernRedo := postSDK(t, h, modernHeaders("tools/call", "redo"), `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"redo",`+modernMeta+`}}`); code != 200 || modernRedo.Obj("error") != nil || modernRedo.Obj("result").Bool("isError") {
		t.Fatalf("modern redo: %d %s", code, jsonv.Stringify(modernRedo, ""))
	}

	// detach_tokens, detach_instance
	if out, isErr := callText(t, m, "detach_tokens", obj("ids", []any{"a"})); isErr {
		t.Fatalf("detach_tokens: %s", out)
	}
	callText(t, m, "create_component", obj("id", "wf"))
	callText(t, m, "create_instance", obj("componentId", "wf", "id", "inst1"))
	if out, isErr := callText(t, m, "detach_instance", obj("ids", []any{"inst1"})); isErr {
		t.Fatalf("detach_instance: %s", out)
	}

	// place_reference
	if r := m.CallTool(ctx, "place_reference", obj("src", filepath.Join(dir, "pixel.png"), "frameId", "screen"), true); r.Bool("isError") {
		t.Fatalf("place_reference: %s", jsonv.Stringify(r, ""))
	}

	// preview_animation
	sp := newSprite(t, m, "frames", 2.0)
	if r := m.CallTool(ctx, "preview_animation", obj("id", sp.Str("spriteId")), true); r.Bool("isError") {
		t.Fatalf("preview_animation: %s", jsonv.Stringify(r, ""))
	}

	// create_folder, rename_folder
	fRes := m.CallTool(ctx, "create_folder", obj("name", "Alpha"), true)
	if fRes.Bool("isError") {
		t.Fatalf("create_folder: %s", jsonv.Stringify(fRes, ""))
	}
	fid := fRes.Obj("structuredContent").Obj("folder").Str("id")
	if r := m.CallTool(ctx, "rename_folder", obj("id", fid, "name", "Beta"), true); r.Bool("isError") {
		t.Fatalf("rename_folder: %s", jsonv.Stringify(r, ""))
	}

	// open_workspace, rename_workspace, move_workspace, archive_workspace, unarchive_workspace
	w2 := m.CallTool(ctx, "create_workspace", obj("name", "Two"), true).Obj("structuredContent").Obj("workspace").Str("id")
	for _, tc := range []struct {
		tool string
		args *jsonv.Object
	}{
		{"open_workspace", obj("id", w2)},
		{"rename_workspace", obj("id", w2, "name", "Two Renamed")},
		{"move_workspace", obj("id", w2, "folderId", fid)},
		{"archive_workspace", obj("id", w2)},
		{"unarchive_workspace", obj("id", w2)},
	} {
		if r := m.CallTool(ctx, tc.tool, tc.args, true); r.Bool("isError") {
			t.Fatalf("%s: %s", tc.tool, jsonv.Stringify(r, ""))
		}
	}

	// claim_pin, reply_pin, update_pin, resolve_pin
	mainWS := s.DocID()
	p, err := s.CreatePin(mainWS, NewPin{Text: "check it"}, "user")
	if err != nil {
		t.Fatal(err)
	}
	if r := m.CallTool(ctx, "claim_pin", obj("id", p.ID), true); r.Bool("isError") {
		t.Fatalf("claim_pin: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "reply_pin", obj("id", p.ID, "text", "working"), true); r.Bool("isError") {
		t.Fatalf("reply_pin: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "update_pin", obj("id", p.ID, "nodeId", "a"), true); r.Bool("isError") {
		t.Fatalf("update_pin: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "resolve_pin", obj("id", p.ID, "reply", "done"), true); r.Bool("isError") {
		t.Fatalf("resolve_pin: %s", jsonv.Stringify(r, ""))
	}

	// get_library_updates
	if r := m.CallTool(ctx, "get_library_updates", obj(), true); r.Bool("isError") || r.Obj("structuredContent").Arr("libraries") == nil {
		t.Fatalf("get_library_updates: %s", jsonv.Stringify(r, ""))
	}

	// Wave 2 aliases smoke tests
	// wait_for_pins, wait_for_chat
	if r := m.CallTool(ctx, "wait_for_pins", obj("timeoutMs", 0.0), true); r.Bool("isError") || !r.Obj("structuredContent").Has("pins") {
		t.Fatalf("wait_for_pins: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "wait_for_chat", obj("timeoutMs", 0.0), true); r.Bool("isError") || !r.Obj("structuredContent").Has("messages") {
		t.Fatalf("wait_for_chat: %s", jsonv.Stringify(r, ""))
	}
	// import_svg, import_html
	if r := m.CallTool(ctx, "import_svg", obj("svg", `<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>`), true); r.Bool("isError") {
		t.Fatalf("import_svg: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "import_html", obj("html", `<div style="width:20px;height:10px;background:#00ff00"></div>`), true); r.Bool("isError") {
		t.Fatalf("import_html: %s", jsonv.Stringify(r, ""))
	}
	// resize_image
	if r := m.CallTool(ctx, "resize_image", obj("src", filepath.Join(dir, "pixel.png"), "preset", obj("width", 16.0, "height", 16.0)), true); r.Bool("isError") {
		t.Fatalf("resize_image: %s", jsonv.Stringify(r, ""))
	}
	// convert_to_path, round_path_corners, outline_stroke, normalize_paths
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "rect", "id", "conv1", "width", 40.0, "height", 20.0, "fill", "#111111"),
		obj("type", "path", "id", "strk1", "d", "M 0 0 L 40 0 L 40 20 Z", "stroke", obj("color", "#000000", "width", 2.0)),
	}))
	if r := m.CallTool(ctx, "convert_to_path", obj("id", "conv1"), true); r.Bool("isError") {
		t.Fatalf("convert_to_path: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "round_path_corners", obj("id", "conv1", "radius", 2.0), true); r.Bool("isError") {
		t.Fatalf("round_path_corners: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "outline_stroke", obj("id", "strk1"), true); r.Bool("isError") {
		t.Fatalf("outline_stroke: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "normalize_paths", obj("ids", []any{"conv1"}), true); r.Bool("isError") {
		t.Fatalf("normalize_paths: %s", jsonv.Stringify(r, ""))
	}
	// repeat_nodes
	if r := m.CallTool(ctx, "repeat_nodes", obj("id", "conv1", "count", 3.0, "mode", "linear", "step", obj("x", 50.0)), true); r.Bool("isError") {
		t.Fatalf("repeat_nodes: %s", jsonv.Stringify(r, ""))
	}
	// export_image
	if r := m.CallTool(ctx, "export_image", obj("rootId", "conv1", "format", "svg"), true); r.Bool("isError") {
		t.Fatalf("export_image: %s", jsonv.Stringify(r, ""))
	}
	// set_assets
	if r := m.CallTool(ctx, "set_assets", obj("assets", obj("logo", "data:image/png;base64,iVBORw0KGgo=")), true); r.Bool("isError") {
		t.Fatalf("set_assets: %s", jsonv.Stringify(r, ""))
	}
	// transform_pixels
	layerID := sp.Strings("layerIds")[0]
	callText(t, m, "paint_pixels", obj("id", layerID, "points", []any{[]any{1.0, 1.0, 1.0}}))
	if r := m.CallTool(ctx, "transform_pixels", obj("id", layerID, "action", "shift", "dx", 1.0), true); r.Bool("isError") {
		t.Fatalf("transform_pixels: %s", jsonv.Stringify(r, ""))
	}
	// set_rig, pose_rig, interpolate_rig, bake_rig
	if r := m.CallTool(ctx, "set_rig", obj("id", sp.Str("spriteId"), "bones", []any{obj("id", "root", "name", "Root", "parentId", nil, "x", 2.0, "y", 2.0, "rotation", 0.0, "length", 2.0)}, "bindings", obj(layerID, "root")), true); r.Bool("isError") {
		t.Fatalf("set_rig: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "pose_rig", obj("id", sp.Str("spriteId"), "frame", 1.0, "bones", obj("root", obj("dx", 1.0))), true); r.Bool("isError") {
		t.Fatalf("pose_rig: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "interpolate_rig", obj("id", sp.Str("spriteId"), "from", 0.0, "to", 1.0), true); r.Bool("isError") {
		t.Fatalf("interpolate_rig: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "bake_rig", obj("id", sp.Str("spriteId"), "frames", []any{1.0}, "keepRig", true), true); r.Bool("isError") {
		t.Fatalf("bake_rig: %s", jsonv.Stringify(r, ""))
	}
	// load_library, update_library, unload_library
	lib := m.CallTool(ctx, "create_library", obj("name", "Alias Kit"), true).Obj("structuredContent").Obj("library").Str("id")
	callText(t, m, "create_nodes", obj("workspaceId", lib, "nodes", []any{obj("type", "frame", "id", "kbtn", "width", 40.0, "height", 20.0, "component", true)}))
	callText(t, m, "publish_library", obj("libraryId", lib))
	if r := m.CallTool(ctx, "load_library", obj("libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("load_library: %s", jsonv.Stringify(r, ""))
	}
	callText(t, m, "update_nodes", obj("workspaceId", lib, "updates", []any{obj("id", "kbtn", "props", obj("width", 60.0))}))
	callText(t, m, "publish_library", obj("libraryId", lib))
	if r := m.CallTool(ctx, "update_library", obj("libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("update_library: %s", jsonv.Stringify(r, ""))
	}
	if r := m.CallTool(ctx, "unload_library", obj("libraryId", lib), true); r.Bool("isError") {
		t.Fatalf("unload_library: %s", jsonv.Stringify(r, ""))
	}
}

func TestWithOpenPinsOnlyOnDocumentWrites(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()

	// Create a library with a published component so we can test library tools too.
	lib := m.CallTool(ctx, "create_library", obj("name", "UI Kit"), true).Obj("structuredContent").Obj("library").Str("id")
	callText(t, m, "create_nodes", obj("workspaceId", lib, "nodes", []any{obj("type", "frame", "id", "btn", "width", 80.0, "height", 32.0)}))
	callText(t, m, "create_component", obj("workspaceId", lib, "id", "btn"))

	// Create an open pin in the active workspace AND in the library.
	if _, err := s.CreatePin("", NewPin{Text: "fix spacing"}, "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreatePin(lib, NewPin{Text: "lib pin"}, "user"); err != nil {
		t.Fatal(err)
	}

	// Non-document-write tools carrying "version" MUST NOT get openPins injected.
	for _, tc := range []struct {
		tool string
		args *jsonv.Object
	}{
		{"get_design_system", obj()},
		{"publish_library", obj("libraryId", lib)},
		{"get_component", obj("libraryId", lib, "key", "btn")},
		{"load_library", obj("libraryId", lib)},
		{"manage_workspace", obj("action", "open", "id", s.DocID())},
	} {
		r := m.CallTool(ctx, tc.tool, tc.args, true)
		if r.Bool("isError") {
			t.Fatalf("%s failed: %s", tc.tool, jsonv.Stringify(r, ""))
		}
		if sc := r.Obj("structuredContent"); sc != nil && sc.Has("openPins") {
			t.Errorf("%s must not carry openPins, got %s", tc.tool, jsonv.Stringify(sc, ""))
		}
	}

	// Actual document writes (which call stamp -> changes) DO carry openPins.
	w := m.CallTool(ctx, "create_nodes", obj("nodes", []any{obj("type", "rect", "id", "r1", "width", 10.0, "height", 10.0)}), true)
	if w.Bool("isError") || w.Obj("structuredContent").Num("openPins") != 1 {
		t.Fatalf("create_nodes should carry openPins=1, got %s", jsonv.Stringify(w, ""))
	}
}

func TestLegacyToolsListCursorAndUXFixes(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ctx := context.Background()
	h := newSDKHTTPHandler(s, nil, nil)

	// Legacy tools/list cursor check.
	if _, bad := postSDK(t, h, nil, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":"page2"}}`); bad.Obj("error") == nil || bad.Obj("error").Num("code") != codeInvalidParams {
		t.Fatalf("non-empty cursor should fail -32602: %s", jsonv.Stringify(bad, ""))
	}
	if _, badType := postSDK(t, h, nil, `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"cursor":123}}`); badType.Obj("error") == nil || badType.Obj("error").Num("code") != codeInvalidParams {
		t.Fatalf("non-string cursor should fail -32602: %s", jsonv.Stringify(badType, ""))
	}
	if _, emptyCursor := postSDK(t, h, nil, `{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{"cursor":""}}`); emptyCursor.Obj("error") != nil {
		t.Fatalf("empty cursor should succeed: %s", jsonv.Stringify(emptyCursor, ""))
	}

	// #278: get_design_guide accepts and ignores optional workspaceId.
	if _, isErr := callText(t, m, "get_design_guide", obj("workspaceId", "any-id")); isErr {
		t.Fatal("get_design_guide should accept optional workspaceId")
	}

	// #247: set_workspace_cover accepts workspaceId as alias for id.
	png1x1 := base64.StdEncoding.EncodeToString(core.EncodePNG(1, 1, []byte{255, 0, 0, 255}))
	if out, isErr := callText(t, m, "set_workspace_cover", obj("workspaceId", s.DocID(), "image", png1x1)); isErr {
		t.Fatalf("set_workspace_cover with workspaceId failed: %s", out)
	}
	if _, isErr := callText(t, m, "set_workspace_cover", obj("clear", true)); !isErr {
		t.Fatal("set_workspace_cover without id or workspaceId should fail")
	}

	// reveal_nodes kind="all" reveals both hidden and locked nodes in one step.
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "rect", "id", "h1", "visible", false),
		obj("type", "rect", "id", "l1", "locked", true),
		obj("type", "rect", "id", "b1", "visible", false, "locked", true),
	}))
	rev := m.CallTool(ctx, "reveal_nodes", obj("kind", "all"), true)
	if rev.Bool("isError") {
		t.Fatalf("reveal_nodes all: %s", jsonv.Stringify(rev, ""))
	}
	if ids := rev.Obj("structuredContent").Strings("ids"); len(ids) != 3 {
		t.Fatalf("reveal_nodes all ids = %v, want 3 unique ids", ids)
	}
	if !core.GetNode(s.Doc(), "h1").Bool("visible") || core.GetNode(s.Doc(), "l1").Bool("locked") || !core.GetNode(s.Doc(), "b1").Bool("visible") || core.GetNode(s.Doc(), "b1").Bool("locked") {
		t.Fatal("reveal_nodes all did not clear hidden and locked")
	}
}
