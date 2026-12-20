package core

import (
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func makeTestBlendSprite(t *testing.T) *Document {
	t.Helper()
	doc := CreateDocument("SpriteBlend", "doc1")
	r, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "sp1", "type", "sprite", "name", "S",
			"x", 0.0, "y", 0.0, "width", 64.0, "height", 64.0,
			"gridWidth", 6.0, "gridHeight", 6.0, "colorMode", "indexed", "transparentIndex", 0.0,
			"palette", []any{
				jsonv.NewObject("color", "#00000000"),
				jsonv.NewObject("color", "#204080"),
				jsonv.NewObject("color", "#e06040"),
				jsonv.NewObject("color", "#111111"),
			},
			"frames", []any{jsonv.NewObject("duration", 100.0)},
		)),
		jsonv.NewObject("op", "create", "parentId", "sp1", "node", jsonv.NewObject("id", "l1", "type", "sprite_layer", "name", "Base")),
		jsonv.NewObject("op", "create", "parentId", "sp1", "node", jsonv.NewObject("id", "l2", "type", "sprite_layer", "name", "Top")),
	})
	if err != nil {
		t.Fatalf("setup sprite: %v", err)
	}
	return r.Doc
}

func TestSpriteLayerBlendModesGo(t *testing.T) {
	doc := makeTestBlendSprite(t)
	r, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "paint", "id", "l1", "frame", 0.0, "runs", []any{jsonv.NewObject("x", 1.0, "y", 1.0, "values", []any{1.0})}),
		jsonv.NewObject("op", "paint", "id", "l2", "frame", 0.0, "runs", []any{jsonv.NewObject("x", 1.0, "y", 1.0, "values", []any{2.0})}),
	})
	if err != nil {
		t.Fatalf("paint: %v", err)
	}
	normal, err := SpriteRaster(r.Doc, "sp1", 0)
	if err != nil {
		t.Fatalf("normal raster: %v", err)
	}
	rMul, err := ApplyOps(r.Doc, []any{
		jsonv.NewObject("op", "update", "id", "l2", "props", jsonv.NewObject("blendMode", "multiply")),
	})
	if err != nil {
		t.Fatalf("update blendMode: %v", err)
	}
	mul, err := SpriteRaster(rMul.Doc, "sp1", 0)
	if err != nil {
		t.Fatalf("mul raster: %v", err)
	}
	o := (1*6 + 1) * 4
	if mul.Data[o] >= normal.Data[o] {
		t.Fatalf("expected multiply red %d < normal red %d", mul.Data[o], normal.Data[o])
	}
}

func TestTransformSpritePixelsGo(t *testing.T) {
	doc := makeTestBlendSprite(t)
	r, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "paint", "id", "l1", "frame", 0.0, "runs", []any{jsonv.NewObject("x", 2.0, "y", 2.0, "values", []any{1.0})}),
	})
	if err != nil {
		t.Fatalf("paint: %v", err)
	}
	res, err := TransformSpritePixels(r.Doc, "sp1", "l1", 0, SpritePixelTransform{Kind: "outline", Color: []byte{3}, Connectivity: 4}, SpriteTransformOptions{})
	if err != nil {
		t.Fatalf("outline: %v", err)
	}
	if res.Changed != 4 || res.Op == nil {
		t.Fatalf("expected 4 outline pixels, got %d", res.Changed)
	}
	r2, err := ApplyOps(r.Doc, []any{res.Op})
	if err != nil {
		t.Fatalf("apply outline: %v", err)
	}
	resRec, err := TransformSpritePixels(r2.Doc, "sp1", "l1", 0, SpritePixelTransform{
		Kind: "recolor",
		Map:  []RecolorPair{{From: []byte{1}, To: []byte{2}}, {From: []byte{3}, To: []byte{1}}},
	}, SpriteTransformOptions{})
	if err != nil {
		t.Fatalf("recolor: %v", err)
	}
	if resRec.Changed != 5 {
		t.Fatalf("expected 5 recolored pixels, got %d", resRec.Changed)
	}
}

func TestPaletteRampFromTokensGo(t *testing.T) {
	doc := CreateDocument("Ramp", "doc1")
	r, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(
			"brand.light", "#dbeafe",
			"brand.dark", "#1e3a8a",
			"brand.mid", "#3b82f6",
			"space.sm", 8.0,
		)),
	})
	if err != nil {
		t.Fatalf("set tokens: %v", err)
	}
	ramp := PaletteRampFromTokens(r.Doc, TokenRampOptions{Prefix: "brand"})
	if len(ramp) != 3 {
		t.Fatalf("expected 3 tokens, got %d", len(ramp))
	}
	if ramp[0].Color != "$brand.dark" || ramp[1].Color != "$brand.mid" || ramp[2].Color != "$brand.light" {
		t.Fatalf("unexpected ramp order: %+v", ramp)
	}
}
