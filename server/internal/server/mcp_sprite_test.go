package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"image/png"
	"slices"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func callTool(t *testing.T, m *MCP, name string, args *jsonv.Object) (*jsonv.Object, string) {
	t.Helper()
	r := m.CallTool(context.Background(), name, args, true)
	var b strings.Builder
	for _, c := range r.Arr("content") {
		b.WriteString(c.(*jsonv.Object).Str("text"))
	}
	if r.Bool("isError") {
		return nil, b.String()
	}
	return r, b.String()
}

func newSprite(t *testing.T, m *MCP, extra ...any) *jsonv.Object {
	t.Helper()
	args := obj(append([]any{"gridWidth", 8.0, "gridHeight", 4.0, "palette", []any{"#ff0000", obj("color", "#0000ff", "name", "blue")}, "frames", 2.0, "layers", []any{"Base", "Top"}}, extra...)...)
	r, text := callTool(t, m, "create_sprite", args)
	if r == nil {
		t.Fatal(text)
	}
	return r.Obj("structuredContent")
}

func pixelRows(t *testing.T, m *MCP, id string, extra ...any) []string {
	t.Helper()
	r, text := callTool(t, m, "get_pixels", obj(append([]any{"id", id}, extra...)...))
	if r == nil {
		t.Fatal(text)
	}
	return r.Obj("structuredContent").Strings("rows")
}

func TestCreateSprite(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m, "name", "Hero", "tags", []any{obj("name", "walk", "from", 0.0, "to", 1.0, "direction", "pingpong")})
	sprite := s.Doc().Obj("nodes").Obj(sc.Str("spriteId"))
	if sprite.Str("name") != "Hero" || sprite.Num("width") != 256 || sprite.Num("height") != 128 || sc.Num("pixelScale") != 32 {
		t.Fatalf("sprite %v scale %v", sprite, sc.Num("pixelScale"))
	}
	pal := sc.Arr("palette")
	if len(pal) != 3 || pal[0].(*jsonv.Object).Str("color") != "#00000000" || pal[2].(*jsonv.Object).Str("color") != "#0000ff" {
		t.Fatalf("palette %v", pal)
	}
	if layers := sc.Strings("layerIds"); len(layers) != 2 || s.Doc().Obj("nodes").Obj(layers[1]).Str("name") != "Top" {
		t.Fatalf("layers %v", layers)
	}
	if len(sprite.Arr("frames")) != 2 || sprite.Arr("tags")[0].(*jsonv.Object).Str("direction") != "pingpong" {
		t.Fatalf("frames/tags %v", sprite)
	}
	r, _ := callTool(t, m, "create_sprite", obj("gridWidth", 2.0, "gridHeight", 2.0, "colorMode", "rgba", "palette", []any{"#00000000", "#123456"}, "pixelScale", 3.0))
	rgba := s.Doc().Obj("nodes").Obj(r.Obj("structuredContent").Str("spriteId"))
	if v, _ := rgba.Get("transparentIndex"); v != nil || len(rgba.Arr("palette")) != 2 || rgba.Num("width") != 6 {
		t.Fatalf("rgba sprite %v", rgba)
	}
}

func TestPaintPixelsRowsPointsAndShapes(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m)
	base := sc.Strings("layerIds")[0]
	r, text := callTool(t, m, "paint_pixels", obj("id", base, "rows", []any{"r.b", " r "}, "legend", obj("r", "#ff0000", "b", 2.0), "x", 1.0))
	if r == nil {
		t.Fatal(text)
	}
	if got := r.Obj("structuredContent"); got.Num("changed") != 3 || got.Obj("box").Num("x") != 1 {
		t.Fatalf("paint %v", got)
	}
	if rows := pixelRows(t, m, base); !slices.Equal(rows, []string{".1.2....", "..1.....", "........", "........"}) {
		t.Fatalf("rows %v", rows)
	}
	if _, text := callTool(t, m, "paint_pixels", obj("id", base, "rows", []any{"r"}, "legend", obj("r", "#ff0000"), "x", 1.0)); text != "nothing changed: every pixel already had that value" {
		t.Fatalf("no-op: %q", text)
	}
	if r, text := callTool(t, m, "paint_pixels", obj("id", sc.Str("spriteId"), "frame", 1.0,
		"shapes", []any{obj("type", "rect", "x", 0.0, "y", 0.0, "w", 8.0, "h", 4.0, "color", 1.0), obj("type", "fill", "x", 3.0, "y", 1.0, "color", "#0000ff"), obj("type", "line", "x", 0.0, "y", 3.0, "x2", 7.0, "y2", 0.0, "color", "."), obj("type", "clear", "x", 7.0, "y", 3.0, "w", 1.0, "h", 1.0)},
		"points", []any{[]any{0.0, 0.0, 2.0}})); r == nil {
		t.Fatal(text)
	}
	top := sc.Strings("layerIds")[1]
	if rows := pixelRows(t, m, top, "frame", 1.0); !slices.Equal(rows, []string{"211111..", "1222..21", "12..2221", "..11111."}) {
		t.Fatalf("shapes %v", rows)
	}
	if r, text := callTool(t, m, "paint_pixels", obj("id", base, "frame", 1.0, "shapes", []any{obj("type", "ellipse", "x", 0.0, "y", 0.0, "w", 8.0, "h", 4.0, "color", 1.0, "filled", true)})); r == nil {
		t.Fatal(text)
	}
	if rows := pixelRows(t, m, base, "frame", 1.0); !slices.Equal(rows, []string{".111111.", "11111111", "11111111", ".111111."}) {
		t.Fatalf("ellipse %v", rows)
	}
}

func TestGetPixelsCompositeAndPNG(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m)
	ids := sc.Strings("layerIds")
	callTool(t, m, "paint_pixels", obj("id", ids[0], "points", []any{[]any{0.0, 0.0, 1.0}, []any{1.0, 0.0, 1.0}}))
	callTool(t, m, "paint_pixels", obj("id", ids[1], "points", []any{[]any{1.0, 0.0, 2.0}}))
	r, text := callTool(t, m, "get_pixels", obj("id", sc.Str("spriteId"), "region", obj("x", 0.0, "y", 0.0, "w", 3.0, "h", 1.0)))
	if r == nil {
		t.Fatal(text)
	}
	got := r.Obj("structuredContent")
	if !slices.Equal(got.Strings("rows"), []string{"01."}) || got.Obj("legend").Str("0") != "#ff0000" || got.Obj("legend").Str("1") != "#0000ff" {
		t.Fatalf("composite %v", got)
	}
	if !strings.Contains(text, "legend: 0=#ff0000, 1=#0000ff, .=transparent") {
		t.Fatalf("text %q", text)
	}
	r, _ = callTool(t, m, "get_pixels", obj("id", sc.Str("spriteId"), "format", "png", "scale", 4.0))
	data, _ := base64.StdEncoding.DecodeString(r.Arr("content")[0].(*jsonv.Object).Str("data"))
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds().Dx() != 32 || img.Bounds().Dy() != 16 {
		t.Fatalf("png %v %v", err, img)
	}
	if rr, _, b, a := img.At(5, 1).RGBA(); rr != 0 || b != 0xffff || a != 0xffff {
		t.Fatal("pixel 1,0 scaled must be blue")
	}
}

func TestSpritePixelToolErrors(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m)
	base := sc.Strings("layerIds")[0]
	big, _ := callTool(t, m, "create_sprite", obj("gridWidth", 200.0, "gridHeight", 2.0))
	createRect(t, s, "box")
	for _, c := range []struct {
		tool string
		args *jsonv.Object
		want string
	}{
		{"paint_pixels", obj("id", base, "points", []any{[]any{0.0, 0.0, "#00ff00"}}), `color "#00ff00" is not in the palette`},
		{"paint_pixels", obj("id", base, "points", []any{[]any{0.0, 0.0, "#00ff00"}}), "0=#00000000, 1=#ff0000, 2=#0000ff"},
		{"paint_pixels", obj("id", base, "points", []any{[]any{0.0, 0.0, 7.0}}), "palette index 7 does not exist"},
		{"paint_pixels", obj("id", base, "rows", []any{"rq"}, "legend", obj("r", 1.0)), `rows[0] column 1: symbol "q" is not in the legend`},
		{"paint_pixels", obj("id", base, "rows", []any{"rrr"}, "legend", obj("r", 1.0), "x", 6.0), "outside the 8×4 grid"},
		{"paint_pixels", obj("id", base, "points", []any{[]any{9.0, 0.0, 1.0}}), "outside the 8×4 grid"},
		{"paint_pixels", obj("id", base, "frame", 5.0, "points", []any{[]any{0.0, 0.0, 1.0}}), "frame 5 does not exist"},
		{"paint_pixels", obj("id", base), "nothing to paint"},
		{"paint_pixels", obj("id", base, "shapes", []any{obj("type", "line", "x", 0.0, "y", 0.0, "color", 1.0)}), "needs x, y, x2, y2"},
		{"paint_pixels", obj("id", "box", "points", []any{[]any{0.0, 0.0, 1.0}}), "pass a sprite or a sprite_layer id"},
		{"get_pixels", obj("id", big.Obj("structuredContent").Str("spriteId")), "rows cover up to 128×128"},
		{"get_pixels", obj("id", base, "region", obj("x", 6.0, "y", 0.0, "w", 4.0, "h", 1.0)), "reaches past the 8×4 grid"},
	} {
		if r, text := callTool(t, m, c.tool, c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%s %v: %q, want %q", c.tool, c.args, text, c.want)
		}
	}
	callTool(t, m, "paint_pixels", obj("id", base, "points", []any{[]any{0.0, 0.0, 1.0}}))
	if _, _, err := s.ApplyIn("", []any{obj("op", "paint", "id", base, "frame", 1.0, "cel", obj("link", 0.0))}, "user", "link", ""); err != nil {
		t.Fatal(err)
	}
	if r, text := callTool(t, m, "paint_pixels", obj("id", base, "frame", 1.0, "points", []any{[]any{1.0, 0.0, 2.0}})); r != nil || !strings.Contains(text, "pass unlink: true") {
		t.Fatalf("linked: %q", text)
	}
	if r, text := callTool(t, m, "paint_pixels", obj("id", base, "frame", 1.0, "unlink", true, "points", []any{[]any{1.0, 0.0, 2.0}})); r == nil {
		t.Fatal(text)
	}
	if rows := pixelRows(t, m, base, "frame", 1.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(rows, []string{"12"}) {
		t.Fatalf("unlinked %v", rows)
	}
}

func TestSetPalette(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m)
	id, base := sc.Str("spriteId"), sc.Strings("layerIds")[0]
	callTool(t, m, "paint_pixels", obj("id", base, "rows", []any{"12"}, "legend", obj("1", 1.0, "2", 2.0)))
	r, text := callTool(t, m, "set_palette", obj("id", id, "set", []any{obj("index", 1.0, "color", "#00ff00")}, "add", []any{"#ffffff"}))
	if r == nil {
		t.Fatal(text)
	}
	got := r.Obj("structuredContent")
	if pal := got.Arr("palette"); len(pal) != 4 || pal[1].(*jsonv.Object).Str("color") != "#00ff00" || !slices.Equal(got.Arr("added"), []any{3.0}) {
		t.Fatalf("palette %v", got)
	}
	r, text = callTool(t, m, "set_palette", obj("id", base, "colors", []any{"#00000000", "#0000ff", "#00ff00"}, "remap", []any{[]any{1.0, 2.0}, []any{2.0, 1.0}}))
	if r == nil {
		t.Fatal(text)
	}
	if r.Obj("structuredContent").Num("remappedLayers") != 1 {
		t.Fatalf("remapped %v", r.Obj("structuredContent"))
	}
	if rows := pixelRows(t, m, base, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(rows, []string{"21"}) {
		t.Fatalf("rows %v", rows)
	}
	comp, _ := callTool(t, m, "get_pixels", obj("id", id, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)))
	if l := comp.Obj("structuredContent").Obj("legend"); l.Str("0") != "#00ff00" || l.Str("1") != "#0000ff" {
		t.Fatalf("composite colors must not change: %v", l)
	}
	if _, text := callTool(t, m, "undo", obj()); text == "" {
		t.Fatal("undo")
	}
	if rows := pixelRows(t, m, base, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(rows, []string{"12"}) {
		t.Fatalf("undo rows %v", rows)
	}
	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj("id", id, "colors", []any{"#00000000", "#ff0000"}), "pixels still use index(es) 2"},
		{obj("id", id), "nothing to change"},
		{obj("id", id, "set", []any{obj("index", 9.0, "color", "#fff")}), "past the end of the palette"},
		{obj("id", "nope", "add", []any{"#fff"}), `node "nope" not found`},
	} {
		if r, text := callTool(t, m, "set_palette", c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%v: %q want %q", c.args, text, c.want)
		}
	}
}

func TestEditFrames(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m)
	id, base := sc.Str("spriteId"), sc.Strings("layerIds")[0]
	callTool(t, m, "paint_pixels", obj("id", base, "frame", 1.0, "points", []any{[]any{0.0, 0.0, 1.0}}))
	r, text := callTool(t, m, "edit_frames", obj("id", id, "action", "duplicate", "at", 1.0, "frameDurations", []any{80.0, 90.0, 120.0}, "tags", []any{obj("name", "run", "from", 1.0, "to", 2.0, "direction", "pingpong")}))
	if r == nil {
		t.Fatal(text)
	}
	got := r.Obj("structuredContent")
	if got.Num("frames") != 3 || !slices.Equal(got.Arr("durations"), []any{80.0, 90.0, 120.0}) || got.Arr("tags")[0].(*jsonv.Object).Str("name") != "run" {
		t.Fatalf("edit %v", got)
	}
	if rows := pixelRows(t, m, base, "frame", 2.0, "region", obj("x", 0.0, "y", 0.0, "w", 1.0, "h", 1.0)); !slices.Equal(rows, []string{"1"}) {
		t.Fatalf("duplicated frame %v", rows)
	}
	if r, _ := callTool(t, m, "edit_frames", obj("id", id, "frameDurations", 50.0)); !slices.Equal(r.Obj("structuredContent").Arr("durations"), []any{50.0, 50.0, 50.0}) {
		t.Fatalf("one duration %v", r.Obj("structuredContent"))
	}
	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj("id", id, "action", "delete"), "delete needs at"},
		{obj("id", id, "at", 1.0, "tags", []any{}), "at goes with action"},
		{obj("id", id, "frameDurations", []any{1.0}), "frameDurations has 1 entries; the sprite has 3 frame(s)"},
		{obj("id", id, "action", "delete", "at", 2.0, "count", 4.0), "do not exist"},
		{obj("id", id, "tags", []any{obj("name", "x", "from", 0.0, "to", 9.0)}), `tag "x" ends at frame 9`},
		{obj("id", id), "nothing to change"},
	} {
		if r, text := callTool(t, m, "edit_frames", c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%v: %q want %q", c.args, text, c.want)
		}
	}
}

func TestExportSpriteTool(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m, "name", "Hero", "tags", []any{obj("name", "walk", "from", 0.0, "to", 1.0)})
	id := sc.Str("spriteId")
	callTool(t, m, "paint_pixels", obj("id", id, "points", []any{[]any{0.0, 0.0, 1.0}}))
	r, text := callTool(t, m, "export_sprite", obj("id", id, "scale", 2.0, "padding", 1.0, "json", "aseprite"))
	if r == nil {
		t.Fatal(text)
	}
	content := r.Arr("content")
	if len(content) != 3 || content[0].(*jsonv.Object).Str("type") != "image" || !strings.Contains(content[1].(*jsonv.Object).Str("text"), `"image": "Hero-sheet.png"`) {
		t.Fatalf("content %v", content)
	}
	if got := r.Obj("structuredContent"); got.Num("width") != 33 || got.Num("height") != 8 || got.Num("frames") != 2 {
		t.Fatalf("sheet %v", got)
	}
	r, _ = callTool(t, m, "export_sprite", obj("id", sc.Strings("layerIds")[0], "format", "frames", "name", "x"))
	if res := r.Arr("content")[0].(*jsonv.Object).Obj("resource"); res.Str("mimeType") != "application/zip" || res.Str("uri") != "paprika://export/x-frames.zip" {
		t.Fatalf("zip %v", res)
	}
	r, text = callTool(t, m, "export_sprite", obj("id", id, "format", "gif", "tag", "walk", "dir", "sprites"))
	if r == nil {
		t.Fatal(text)
	}
	files := r.Obj("structuredContent").Arr("files")
	if p := files[0].(*jsonv.Object).Str("path"); !strings.HasSuffix(p, "sprites/Hero.gif") || len(r.Arr("content")) != 1 {
		t.Fatalf("written %v", files)
	}
	if r, text := callTool(t, m, "export_sprite", obj("id", id, "tag", "run")); r != nil || !strings.Contains(text, "tags: walk") {
		t.Fatalf("tag: %q", text)
	}
}

func TestDefaultPixelScale(t *testing.T) {
	for _, c := range [][3]int{{96, 144, 2}, {16, 16, 16}, {8, 4, 32}, {64, 32, 4}, {256, 100, 1}, {1024, 1024, 1}} {
		if got := defaultPixelScale(c[0], c[1]); got != c[2] {
			t.Errorf("%d×%d: %d want %d", c[0], c[1], got, c[2])
		}
	}
}

func TestTransformPixelsAndTokenRamp(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	// Define tokens and build a palette ramp with set_palette fromTokens.
	callTool(t, m, "set_tokens", obj("tokens", obj(
		"hero.light", "#dbeafe",
		"hero.dark", "#1e3a8a",
		"hero.mid", "#3b82f6",
		"space.md", 16.0,
	)))

	sc := newSprite(t, m, "gridWidth", 6.0, "gridHeight", 6.0, "palette", []any{"#111111", "#e06040"})
	spriteID := sc.Str("spriteId")
	layerID := sc.Strings("layerIds")[0]

	palRes, text := callTool(t, m, "set_palette", obj("id", spriteID, "fromTokens", obj("prefix", "hero")))
	if palRes == nil {
		t.Fatalf("set_palette fromTokens: %s", text)
	}
	pal := palRes.Obj("structuredContent").Arr("palette")
	if len(pal) != 6 {
		t.Fatalf("expected 6 palette entries (transparent + 2 + 3 ramp), got %d", len(pal))
	}
	if pal[3].(*jsonv.Object).Str("color") != "$hero.dark" || pal[5].(*jsonv.Object).Str("color") != "$hero.light" {
		t.Fatalf("unexpected token ramp order: %v", pal)
	}

	// Paint a single pixel and outline it (4-dir), then shift with wrap, then recolor swap.
	callTool(t, m, "paint_pixels", obj("id", layerID, "points", []any{[]any{2.0, 2.0, 2.0}}))

	outRes, text := callTool(t, m, "transform_pixels", obj("id", layerID, "action", "outline", "color", 1.0, "connectivity", 4.0))
	if outRes == nil {
		t.Fatalf("outline: %s", text)
	}
	if outRes.Obj("structuredContent").Num("changed") != 4 {
		t.Fatalf("expected 4 outline pixels, got %v", outRes.Obj("structuredContent"))
	}

	shRes, text := callTool(t, m, "transform_pixels", obj("id", layerID, "action", "shift", "dx", 3.0, "dy", 0.0, "wrap", true))
	if shRes == nil {
		t.Fatalf("shift: %s", text)
	}
	if shRes.Obj("structuredContent").Num("changed") == 0 {
		t.Fatalf("expected shift to change pixels")
	}

	recRes, text := callTool(t, m, "transform_pixels", obj("id", layerID, "action", "recolor", "map", []any{[]any{1.0, 2.0}, []any{2.0, 1.0}}))
	if recRes == nil {
		t.Fatalf("recolor: %s", text)
	}
	if recRes.Obj("structuredContent").Num("changed") != 5 {
		t.Fatalf("expected 5 swapped pixels, got %v", recRes.Obj("structuredContent"))
	}
}

func TestExportImportAsepriteRoundTripAndSpriteMeta(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	sc := newSprite(t, m,
		"name", "Knight",
		"gridWidth", 4.0, "gridHeight", 4.0,
		"palette", []any{obj("color", "#112233", "name", "ink"), obj("color", "#e06040", "name", "cape")},
		"frames", 2.0,
		"layers", []any{"Base", "Shade"},
		"tags", []any{obj("name", "idle", "from", 0.0, "to", 1.0, "direction", "pingpong", "repeat", 2.0)},
	)
	spriteID := sc.Str("spriteId")
	layers := sc.Strings("layerIds")

	callTool(t, m, "paint_pixels", obj("id", layers[0], "frame", 0.0, "points", []any{[]any{0.0, 0.0, 1.0}, []any{1.0, 0.0, 2.0}}))
	callTool(t, m, "paint_pixels", obj("id", layers[1], "frame", 0.0, "points", []any{[]any{0.0, 0.0, 2.0}}))
	callTool(t, m, "update_nodes", obj("updates", []any{obj("id", layers[1], "props", obj("blendMode", "multiply", "opacity", 0.5))}))

	metaRes, text := callTool(t, m, "edit_sprite_meta", obj(
		"id", spriteID,
		"layerGroups", []any{obj("id", "grp_char", "name", "Character", "parentId", nil, "visible", true)},
		"assignLayers", []any{obj("layerId", layers[0], "groupId", "grp_char"), obj("layerId", layers[1], "groupId", "grp_char")},
		"slices", []any{
			obj("id", "sl_hit", "name", "sword", "x", 1.0, "y", 0.0, "w", 2.0, "h", 3.0, "kind", "hitbox", "pivot", obj("x", 2.0, "y", 3.0), "nineSlice", obj("x", 1.0, "y", 1.0, "w", 1.0, "h", 1.0)),
		},
	))
	if metaRes == nil {
		t.Fatalf("edit_sprite_meta: %s", text)
	}

	// Export as .aseprite
	expRes, text := callTool(t, m, "export_sprite", obj("id", spriteID, "format", "ase"))
	if expRes == nil {
		t.Fatalf("export_sprite ase: %s", text)
	}
	resObj := expRes.Arr("content")[0].(*jsonv.Object).Obj("resource")
	if !strings.HasSuffix(resObj.Str("uri"), "Knight.aseprite") {
		t.Fatalf("unexpected uri: %s", resObj.Str("uri"))
	}
	blob := resObj.Str("blob")

	// Re-import the exported .aseprite and check round-trip fidelity!
	impRes, text := callTool(t, m, "import_sprite", obj("src", "data:application/octet-stream;base64,"+blob, "name", "KnightRT"))
	if impRes == nil {
		t.Fatalf("import_sprite round-trip: %s", text)
	}
	impSC := impRes.Obj("structuredContent")
	rtID := impSC.Str("spriteId")
	rtSprite := core.GetNode(s.Doc(), rtID)
	if len(rtSprite.Arr("layerGroups")) != 1 || rtSprite.Arr("layerGroups")[0].(*jsonv.Object).Str("name") != "Character" {
		t.Fatalf("round-trip layerGroups mismatch: %v", rtSprite.Arr("layerGroups"))
	}
	if len(rtSprite.Arr("slices")) != 1 {
		t.Fatalf("round-trip slices mismatch: %v", rtSprite.Arr("slices"))
	}
	rtSlice := rtSprite.Arr("slices")[0].(*jsonv.Object)
	if rtSlice.Str("name") != "sword" || rtSlice.Obj("pivot").Num("x") != 2 || rtSlice.Obj("nineSlice").Num("w") != 1 {
		t.Fatalf("round-trip slice geometry mismatch: %v", rtSlice)
	}
	rtLayers := impSC.Strings("layerIds")
	if len(rtLayers) != 2 || core.GetNode(s.Doc(), rtLayers[1]).Str("blendMode") != "multiply" {
		t.Fatalf("round-trip blendMode mismatch: %v", core.GetNode(s.Doc(), rtLayers[1]))
	}

	// Verify tileset extraction & tile stamping via edit_sprite_meta
	tsRes, text := callTool(t, m, "edit_sprite_meta", obj(
		"id", spriteID,
		"extractTileset", obj("layerId", layers[0], "tileWidth", 2.0, "tileHeight", 2.0),
		"stampTiles", obj("layerId", layers[0], "stamps", []any{obj("col", 1.0, "row", 1.0, "tile", 1.0)}),
	))
	if tsRes == nil {
		t.Fatalf("extractTileset + stampTiles: %s", text)
	}
	if tsRes.Obj("structuredContent").Num("uniqueTiles") != 1 {
		t.Fatalf("expected 1 unique tile, got %v", tsRes.Obj("structuredContent"))
	}
}

func TestSpriteGroupAndComponentMCP(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	sc := newSprite(t, m, "name", "Hero")
	id, base := sc.Str("spriteId"), sc.Strings("layerIds")[0]
	if r, text := callTool(t, m, "paint_pixels", obj("id", base, "frame", 0.0, "points", []any{[]any{0.0, 0.0, 1.0}})); r == nil {
		t.Fatal(text)
	}

	// 1. Sprite itself as a component and direct sprite instance
	if r, text := callTool(t, m, "create_component", obj("id", id)); r == nil {
		t.Fatal(text)
	}
	instRes, text := callTool(t, m, "create_instance", obj("componentId", id, "id", "heroInst", "scale", 2.0))
	if instRes == nil {
		t.Fatal(text)
	}
	instNode := core.GetNode(s.Doc(), "heroInst")
	if instNode == nil || instNode.Str("type") != "sprite" || instNode.Str("instanceOf") != id {
		t.Fatalf("expected sprite instance, got %v", instNode)
	}
	if got, want := pixelRows(t, m, "heroInst", "frame", 0.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)), pixelRows(t, m, id, "frame", 0.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(got, want) || !slices.Equal(got, []string{"0."}) {
		t.Fatalf("instance pixels = %v, want %v", got, want)
	}
	// Master paint propagates to instance
	if r, text := callTool(t, m, "paint_pixels", obj("id", base, "frame", 0.0, "points", []any{[]any{1.0, 0.0, 2.0}})); r == nil {
		t.Fatal(text)
	}
	if got, want := pixelRows(t, m, "heroInst", "frame", 0.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)), pixelRows(t, m, id, "frame", 0.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(got, want) || !slices.Equal(got, []string{"01"}) {
		t.Fatalf("synced instance pixels = %v, want %v", got, want)
	}
	// Painting, transforming pixels, or editing frames on the sprite instance is refused
	if r, text := callTool(t, m, "paint_pixels", obj("id", "heroInst", "frame", 0.0, "points", []any{[]any{0.0, 0.0, 2.0}})); r != nil || !strings.Contains(text, "is an instance") {
		t.Fatalf("expected read-only instance error on paint_pixels, got %v / %q", r, text)
	}
	if r, text := callTool(t, m, "transform_pixels", obj("id", "heroInst", "frame", 0.0, "action", "shift", "dx", 1.0)); r != nil || !strings.Contains(text, "is an instance") {
		t.Fatalf("expected read-only instance error on transform_pixels, got %v / %q", r, text)
	}
	if r, text := callTool(t, m, "edit_frames", obj("id", "heroInst", "action", "insert", "at", 0.0)); r != nil || !strings.Contains(text, "is an instance") {
		t.Fatalf("expected read-only instance error on edit_frames, got %v / %q", r, text)
	}
	// Detach makes the sprite instance independently paintable
	if r, text := callTool(t, m, "detach", obj("target", "instances", "ids", []any{"heroInst"})); r == nil {
		t.Fatal(text)
	}
	if r, text := callTool(t, m, "paint_pixels", obj("id", core.CopyID("heroInst", base), "frame", 0.0, "points", []any{[]any{0.0, 0.0, 2.0}})); r == nil {
		t.Fatal(text)
	}
	if rows := pixelRows(t, m, core.CopyID("heroInst", base), "frame", 0.0, "region", obj("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0)); !slices.Equal(rows, []string{"22"}) {
		t.Fatalf("detached sprite layer pixels = %v", rows)
	}

	// 2. Grouping sprites + sprite inside a frame component
	sc2 := newSprite(t, m, "name", "Coin")
	coinID := sc2.Str("spriteId")
	if r, text := callTool(t, m, "group_nodes", obj("action", "group", "ids", []any{"heroInst", coinID}, "id", "grpSprites", "name", "Sprites")); r == nil {
		t.Fatal(text)
	}
	if g := core.GetNode(s.Doc(), "grpSprites"); g == nil || g.Str("type") != "group" || len(g.Strings("children")) != 2 {
		t.Fatalf("group = %v", g)
	}
	if r, text := callTool(t, m, "group_nodes", obj("action", "wrap", "ids", []any{"grpSprites"}, "id", "hudFrame", "name", "HUD")); r == nil {
		t.Fatal(text)
	}
	if r, text := callTool(t, m, "create_component", obj("id", "hudFrame")); r == nil {
		t.Fatal(text)
	}
	if r, text := callTool(t, m, "create_instance", obj("componentId", "hudFrame", "id", "hudInst")); r == nil {
		t.Fatal(text)
	}
	coinCopy := core.CopyID("hudInst", coinID)
	if cn := core.GetNode(s.Doc(), coinCopy); cn == nil || cn.Str("type") != "sprite" || len(cn.Strings("children")) == 0 {
		t.Fatalf("copied sprite inside frame instance = %v", cn)
	}

	// 3. Publish sprite component in a library and instantiate it in another workspace
	libRes, text := callTool(t, m, "create_library", obj("name", "SpriteKit"))
	if libRes == nil {
		t.Fatal(text)
	}
	libID := libRes.Obj("structuredContent").Obj("library").Str("id")
	lsRes := newSprite(t, m, "name", "Slime", "workspaceId", libID)
	slimeID := lsRes.Str("spriteId")
	if r, text := callTool(t, m, "create_component", obj("id", slimeID, "workspaceId", libID)); r == nil {
		t.Fatal(text)
	}
	if r, text := callTool(t, m, "publish_library", obj("libraryId", libID)); r == nil {
		t.Fatal(text)
	}
	if r, text := callTool(t, m, "create_instance", obj("libraryId", libID, "componentId", slimeID, "id", "slimeUse")); r == nil {
		t.Fatal(text)
	}
	if su := core.GetNode(s.Doc(), "slimeUse"); su == nil || su.Str("type") != "sprite" || !su.Has("instanceOf") {
		t.Fatalf("library sprite instance = %v", su)
	}
}
