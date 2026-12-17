package server

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func callJSONObj(t *testing.T, m *MCP, name string, args *jsonv.Object) *jsonv.Object {
	t.Helper()
	out, isErr := callText(t, m, name, args)
	if isErr {
		t.Fatalf("%s: %s", name, out)
	}
	v, err := jsonv.Parse([]byte(out))
	if err != nil {
		t.Fatalf("%s: %v in %s", name, err, out)
	}
	return v.(*jsonv.Object)
}

func TestDesignSystemRulesRoundTrip(t *testing.T) {
	s, path := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	if _, err := s.Apply([]any{
		obj("op", "set_tokens", "tokens", obj("accent", "#c43d27", "space.2", 8.0), "collection", "space"),
		obj("op", "create", "node", obj("type", "frame", "id", "btn", "name", "Primary button", "component", true, "width", 120.0, "height", 40.0,
			"componentProps", []any{obj("name", "size", "type", "variant", "options", []any{"sm", "md"}, "default", "md")})),
	}, "test", "setup"); err != nil {
		t.Fatal(err)
	}

	before := callJSONObj(t, m, "get_design_system", nil)
	if before.Arr("rules") == nil || len(before.Arr("rules")) != 0 || len(before.Arr("components")) != 1 || len(before.Arr("tokens")) != 2 {
		t.Fatalf("before: %s", jsonv.Stringify(before, ""))
	}
	comp := before.Arr("components")[0].(*jsonv.Object)
	if comp.Str("id") != "btn" || comp.Str("source") != "local" || len(comp.Arr("props")) != 1 {
		t.Fatalf("component: %s", jsonv.Stringify(comp, ""))
	}

	out := callJSONObj(t, m, "set_design_rules", obj(
		"rules", []any{
			obj("id", "r1", "text", "Primary actions use the Primary button.", "check", obj("kind", "prefer-component", "component", "btn", "match", "button")),
			obj("id", "r2", "text", "Colors come from tokens."),
		},
		"groups", []any{obj("name", "Buttons", "components", []any{"btn"})},
	))
	if out.Str("workspaceId") != s.DocID() {
		t.Fatalf("write: %s", jsonv.Stringify(out, ""))
	}
	after := callJSONObj(t, m, "get_design_system", nil)
	if after.Str("version") == before.Str("version") || len(after.Arr("rules")) != 2 {
		t.Fatalf("after: %s", jsonv.Stringify(after, ""))
	}
	if g := after.Arr("components")[0].(*jsonv.Object).Str("group"); g != "Buttons" {
		t.Fatalf("group = %q", g)
	}
	again := callJSONObj(t, m, "get_design_system", nil)
	if again.Str("version") != after.Str("version") {
		t.Fatal("version moved without a change")
	}

	callJSONObj(t, m, "set_design_rules", obj("rules", []any{
		obj("id", "r1", "check", nil),
		obj("id", "r2", "remove", true),
	}))
	ds := core.DesignSystemOf(s.Doc())
	if got := jsonv.Stringify(ds.Arr("rules"), ""); got != `[{"id":"r1","text":"Primary actions use the Primary button."}]` {
		t.Fatalf("merged rules: %s", got)
	}

	only := callJSONObj(t, m, "get_design_system", obj("include", []any{"rules"}))
	if only.Has("tokens") || only.Has("components") || !only.Has("rules") || only.Str("version") != callJSONObj(t, m, "get_design_system", nil).Str("version") {
		t.Fatalf("include: %s", jsonv.Stringify(only, ""))
	}

	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj(), "nothing to change"},
		{obj("rules", []any{obj("id", "new")}), `rule "new" is new: it needs a text`},
		{obj("rules", []any{obj("id", "zz", "remove", true)}), `rule "zz" does not exist`},
		{obj("rules", []any{obj("id", "x", "text", "t", "check", obj("kind", "scale", "props", []any{"gap"}))}), "scale check needs a collection or tokens"},
	} {
		msg, isErr := callText(t, m, "set_design_rules", c.args)
		if !isErr || !strings.Contains(msg, c.want) {
			t.Fatalf("%s: %v %q", jsonv.Stringify(c.args, ""), isErr, msg)
		}
	}

	if ok, err := s.Undo("agent:test"); !ok || err != nil {
		t.Fatalf("undo: %v %v", ok, err)
	}
	if n := len(core.DesignSystemOf(s.Doc()).Arr("rules")); n != 2 {
		t.Fatalf("undo restored %d rules", n)
	}
	want := jsonv.Stringify(core.DesignSystemOf(s.Doc()), "")
	s.Close()
	s2, err := OpenStore(path, OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if got := jsonv.Stringify(core.DesignSystemOf(s2.Doc()), ""); got != want {
		t.Fatalf("after reopen:\n%s\nwant\n%s", got, want)
	}

	callJSONObj(t, NewMCP(s2, "agent:test", nil), "set_design_rules", obj("rules", []any{obj("id", "r1", "remove", true), obj("id", "r2", "remove", true)}, "groups", nil))
	if s2.Doc().Has("designSystem") {
		t.Fatalf("empty design system kept: %s", jsonv.Stringify(core.DesignSystemOf(s2.Doc()), ""))
	}
}

func TestDesignSystemMarksLibrarySources(t *testing.T) {
	doc, err := core.ParseDocument(obj("format", "paprika/1", "id", "d", "tokens", obj("a", "#fff")))
	if err != nil {
		t.Fatal(err)
	}
	doc.Set("designSystem", obj("rules", []any{obj("id", "local1", "text", "local")}))
	libs := []LoadedLibrary{{ID: "lib1", Name: "Brand", Version: 3, DesignSystem: obj("rules", []any{obj("id", "inh", "text", "from the library")})}}
	out := designSystemResult(WorkspaceHead{ID: "d", Name: "D", Doc: doc}, libs, nil)
	rules := out.Arr("rules")
	if len(rules) != 2 || jsonv.Stringify(rules[0].(*jsonv.Object).Obj("source"), "") != `{"libraryId":"lib1","version":3}` || rules[1].(*jsonv.Object).Str("source") != "local" {
		t.Fatalf("rules: %s", jsonv.Stringify(rules, ""))
	}
	if _, err := mergeDesignRules(doc, libs, obj("rules", []any{obj("id", "inh", "text", "x")})); err == nil || !strings.Contains(err.Error(), `comes from the library "Brand"`) {
		t.Fatalf("inherited edit: %v", err)
	}
}

func BenchmarkGetDesignSystemWorstCase(b *testing.B) {
	wc := buildWorstCase(15000, 3500, 7, 1000)
	s := openWorst(b, wc)
	defer s.Close()
	head, err := s.ReadWorkspace("")
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		designSystemResult(head, nil, nil)
	}
}

func TestLintDesignEnforcesDesignRules(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	if _, err := s.Apply([]any{
		obj("op", "set_tokens", "tokens", obj("red", "#ee4a35", "ink", "#1d1a1f"), "collection", "color"),
		obj("op", "create", "node", obj("type", "frame", "id", "card", "name", "Card", "width", 100.0, "height", 40.0, "fill", "#EE4A35")),
	}, "test", "setup"); err != nil {
		t.Fatal(err)
	}
	callJSONObj(t, m, "set_design_rules", obj("rules", []any{obj("id", "r2", "text", "Colors come from tokens.", "check", obj("kind", "token-only", "props", []any{"fill"}))}))
	out := callJSONObj(t, m, "lint_design", nil)
	var found *jsonv.Object
	for _, v := range out.Arr("issues") {
		if i := v.(*jsonv.Object); i.Str("rule") == "design-rule" {
			found = i
		}
	}
	want := `{"rule":"design-rule","severity":"warning","nodeId":"card","message":"rule r2 (token-only): fill \"#EE4A35\" is not a token; use $red","ruleId":"r2","check":"token-only","prop":"fill","value":"#EE4A35","source":"local","text":"Colors come from tokens.","suggest":"$red"}`
	if found == nil || jsonv.Stringify(found, "") != want {
		t.Fatalf("design-rule issue: %s", jsonv.Stringify(out.Arr("issues"), ""))
	}
	skipped := callJSONObj(t, m, "lint_design", obj("ignoreRules", []any{"design-rule"}))
	for _, v := range skipped.Arr("issues") {
		if v.(*jsonv.Object).Str("rule") == "design-rule" {
			t.Fatalf("ignoreRules kept it: %s", jsonv.Stringify(skipped, ""))
		}
	}
}

func TestDesignSystemFontsRoundTripAndLibraryPropagation(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	// Add embedded font + token + design system font entry via MCP.
	if _, err := s.Apply([]any{
		obj("op", "set_fonts", "fonts", obj(
			"roboto-regular", obj("family", "Roboto", "weight", 400.0, "italic", false, "format", "ttf", "src", "data:font/ttf;base64,AAAA"),
		)),
		obj("op", "set_tokens", "tokens", obj("font-display", "Roboto"), "type", "fontFamily"),
	}, "test", "setup"); err != nil {
		t.Fatal(err)
	}

	callJSONObj(t, m, "set_design_rules", obj("fonts", []any{
		obj("id", "display", "family", "Roboto", "role", "Display", "token", "font-display", "fontKeys", []any{"roboto-regular"}, "provider", "workspace"),
		obj("id", "body", "family", "Inter", "role", "Body", "provider", "google"),
	}))

	onlyFonts := callJSONObj(t, m, "get_design_system", obj("include", []any{"fonts"}))
	if onlyFonts.Has("rules") || onlyFonts.Has("tokens") || len(onlyFonts.Arr("fonts")) != 2 {
		t.Fatalf("include fonts: %s", jsonv.Stringify(onlyFonts, ""))
	}
	f0 := onlyFonts.Arr("fonts")[0].(*jsonv.Object)
	if f0.Str("family") != "Roboto" || !f0.Bool("embedded") || f0.Str("source") != "local" {
		t.Fatalf("font[0]: %s", jsonv.Stringify(f0, ""))
	}

	// Update + remove via set_design_rules.
	callJSONObj(t, m, "set_design_rules", obj("fonts", []any{
		obj("id", "display", "role", "Hero"),
		obj("id", "body", "remove", true),
	}))
	after := callJSONObj(t, m, "get_design_system", obj("include", []any{"fonts"}))
	if len(after.Arr("fonts")) != 1 || after.Arr("fonts")[0].(*jsonv.Object).Str("role") != "Hero" {
		t.Fatalf("after update: %s", jsonv.Stringify(after, ""))
	}

	// Error cases on fonts.
	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj("fonts", []any{obj("id", "newfont")}), `font "newfont" is new: it needs a family`},
		{obj("fonts", []any{obj("id", "ghost", "remove", true)}), `font "ghost" does not exist`},
	} {
		msg, isErr := callText(t, m, "set_design_rules", c.args)
		if !isErr || !strings.Contains(msg, c.want) {
			t.Fatalf("%s: %v %q", jsonv.Stringify(c.args, ""), isErr, msg)
		}
	}

	// Publish a library with a component, embedded doc.fonts, and designSystem.fonts, then load into a workspace.
	libInfo, err := s.CreateLibrary("Brand Fonts", "Typography", "user")
	if err != nil {
		t.Fatal(err)
	}
	libHead, err := s.ReadWorkspace(libInfo.ID)
	if err != nil {
		t.Fatal(err)
	}
	pageID := core.FirstPage(libHead.Doc).Str("id")
	if _, _, err := s.ApplyIn(libInfo.ID, []any{
		obj("op", "create", "parentId", pageID, "node", obj("type", "frame", "id", "btn", "name", "Button", "component", true, "width", 120.0, "height", 40.0)),
		obj("op", "set_fonts", "fonts", obj(
			"brand-serif", obj("family", "Brand Serif", "weight", 400.0, "italic", false, "format", "ttf", "src", "data:font/ttf;base64,BBBB"),
		)),
		obj("op", "set_design_system", "designSystem", obj("fonts", []any{
			obj("id", "brand-display", "family", "Brand Serif", "role", "Display", "fontKeys", []any{"brand-serif"}, "provider", "workspace"),
		})),
	}, "user", "lib setup", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PublishLibrary(libInfo.ID, "v1", "user", false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.LoadLibrary(s.DocID(), libInfo.ID, 0, "", false); err != nil {
		t.Fatal(err)
	}

	// Consumer workspace should now have brand-serif embedded in doc.fonts AND inherited in get_design_system.
	wsFonts := core.Fonts(s.Doc())
	if wsFonts == nil || !wsFonts.Has("brand-serif") {
		t.Fatalf("expected brand-serif propagated to consumer doc.fonts, got: %s", jsonv.Stringify(wsFonts, ""))
	}
	merged := callJSONObj(t, m, "get_design_system", obj("include", []any{"fonts"}))
	if len(merged.Arr("fonts")) != 2 {
		t.Fatalf("expected inherited + local font, got: %s", jsonv.Stringify(merged, ""))
	}
	inh := merged.Arr("fonts")[0].(*jsonv.Object)
	if inh.Str("id") != "brand-display" || !inh.Bool("embedded") || inh.Obj("source").Str("libraryId") != libInfo.ID {
		t.Fatalf("inherited font: %s", jsonv.Stringify(inh, ""))
	}
	// Editing inherited font from consumer workspace must be rejected.
	if msg, isErr := callText(t, m, "set_design_rules", obj("fonts", []any{obj("id", "brand-display", "remove", true)})); !isErr || !strings.Contains(msg, `comes from the library "Brand Fonts"`) {
		t.Fatalf("inherited font edit: %v %q", isErr, msg)
	}
	// ListLibraries with workspaceId returns DesignSystem for loaded libraries.
	libs, err := s.ListLibraries(s.DocID(), false)
	if err != nil {
		t.Fatal(err)
	}
	if len(libs) != 1 || libs[0].DesignSystem == nil || len(libs[0].DesignSystem.Arr("fonts")) != 1 {
		t.Fatalf("ListLibraries DesignSystem: %+v", libs)
	}
}
