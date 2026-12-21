package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func spriteDoc(t *testing.T) *Document {
	t.Helper()
	cel := jsonv.NewObject("x", 0.0, "y", 0.0, "w", 1.0, "h", 1.0, "data", EncodeCel([]byte{1}, 1))
	r, err := ApplyOps(CreateDocument("t", "d"), []any{jsonv.NewObject("op", "create", "node", jsonv.NewObject(
		"type", "sprite", "id", "s", "gridWidth", 2.0, "gridHeight", 1.0,
		"children", []any{
			jsonv.NewObject("type", "sprite_layer", "id", "l0", "cels", jsonv.NewObject("0", cel)),
			jsonv.NewObject("type", "sprite_layer", "id", "l1"),
		},
	))})
	if err != nil {
		t.Fatal(err)
	}
	return r.Doc
}

func TestDuplicateSpriteKeepsLayers(t *testing.T) {
	doc := spriteDoc(t)
	plan, err := DuplicateOps(doc, []string{"s"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	r, err := ApplyOps(doc, plan.Ops)
	if err != nil {
		t.Fatal(err)
	}
	copyID := plan.Copies[0]
	kids := GetNode(r.Doc, copyID).Strings("children")
	if len(kids) != 2 || GetNode(r.Doc, kids[0]).Obj("cels").Obj("0").Str("data") != "AAE=" {
		t.Fatalf("copy layers = %v", kids)
	}

	plan, err = DuplicateOps(doc, []string{"l0"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	r, err = ApplyOps(doc, plan.Ops)
	if err != nil {
		t.Fatal(err)
	}
	if got := GetNode(r.Doc, "s").Strings("children"); len(got) != 3 || got[0] != "l0" || got[1] != plan.Copies[0] || got[2] != "l1" {
		t.Fatalf("children = %v", got)
	}
}

func TestSpriteLayerStaysInItsSprite(t *testing.T) {
	doc := spriteDoc(t)
	cases := map[string][]any{
		"a sprite_layer can only be a child of a sprite":         {jsonv.NewObject("op", "move", "id", "l0", "parentId", nil)},
		"a sprite only takes sprite_layer children (got rect)":   {jsonv.NewObject("op", "create", "parentId", "s", "node", jsonv.NewObject("type", "rect"))},
		`sprite "s" has pixels; colorMode can change only while`: {jsonv.NewObject("op", "update", "id", "s", "props", jsonv.NewObject("colorMode", "rgba"))},
		`cel 0 of "l1": data holds 1 pixels; it needs 2`:         {jsonv.NewObject("op", "update", "id", "l1", "props", jsonv.NewObject("cels", jsonv.NewObject("0", jsonv.NewObject("x", 0.0, "y", 0.0, "w", 2.0, "h", 1.0, "data", "AAE="))))},
		`"l0" is a sprite_layer`:                                 {jsonv.NewObject("op", "group", "ids", []any{"l0"})},
	}
	for want, ops := range cases {
		_, err := ApplyOps(doc, ops)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("want %q, got %v", want, err)
		}
	}
}

func TestSpriteComponentAndGroupSync(t *testing.T) {
	doc := spriteDoc(t)
	r, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "s", "props", jsonv.NewObject("component", true)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "sprite", "id", "si1", "instanceOf", "s", "x", 120.0, "y", 0.0, "scale", 2.0, "fill", "#112233")),
	})
	if err != nil {
		t.Fatal(err)
	}
	l0Copy := CopyID("si1", "l0")
	if GetNode(r.Doc, l0Copy) == nil || GetNode(r.Doc, l0Copy).Str("sourceId") != "l0" {
		t.Fatalf("expected copied layer %q, got %v", l0Copy, GetNode(r.Doc, l0Copy))
	}
	// Painting master sprite updates instance copy (via COW / instanceDiff closure)
	r2, err := ApplyOps(r.Doc, []any{
		jsonv.NewObject("op", "paint", "id", "l0", "frame", 0.0, "runs", []any{jsonv.NewObject("x", 1.0, "y", 0.0, "values", []any{1.0})}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(r2.Doc, l0Copy).Obj("cels").Obj("0").Str("data") != GetNode(r2.Doc, "l0").Obj("cels").Obj("0").Str("data") {
		t.Fatalf("instance layer cels did not sync after master paint")
	}
	// Painting instance layer is rejected
	if _, err := ApplyOps(r2.Doc, []any{
		jsonv.NewObject("op", "paint", "id", l0Copy, "frame", 0.0, "runs", []any{jsonv.NewObject("x", 0.0, "y", 0.0, "values", []any{0.0})}),
	}); err == nil || !strings.Contains(err.Error(), `"si1" is an instance`) {
		t.Fatalf("expected instance guard on paint, got %v", err)
	}
	// Detaching unlocks independent painting
	det, err := ApplyOps(r2.Doc, []any{jsonv.NewObject("op", "detach", "ids", []any{"si1"})})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ApplyOps(det.Doc, []any{
		jsonv.NewObject("op", "paint", "id", l0Copy, "frame", 0.0, "runs", []any{jsonv.NewObject("x", 0.0, "y", 0.0, "values", []any{0.0})}),
	}); err != nil {
		t.Fatalf("detached sprite layer should be paintable: %v", err)
	}
}
