package core

import (
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestScaleTypedSizeTokensOnInstances(t *testing.T) {
	doc := CreateDocument("T", "d")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("sz.fs", 16.0, "sz.gap", 8.0, "sz.pad", 12.0, "sz.sw", 2.0, "sz.rad", 6.0)),
		jsonv.NewObject("op", "set_tokens", "mode", "compact", "tokens", jsonv.NewObject("sz.fs", 12.0, "sz.gap", 4.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "badge", "component", true,
			"width", 100.0, "height", 40.0, "radius", "$sz.rad",
			"stroke", jsonv.NewObject("color", "#000000", "width", "$sz.sw"),
			"layout", jsonv.NewObject("mode", "row", "gap", "$sz.gap", "padding", "$sz.pad"),
			"children", []any{
				jsonv.NewObject("type", "text", "id", "lbl", "text", "Hi", "fontSize", "$sz.fs"),
			},
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "frame", "id", "big", "instanceOf", "badge", "scale", 2.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "frame", "id", "compactBig", "instanceOf", "badge", "scale", 2.0, "mode", "compact")),
	})
	if err != nil {
		t.Fatal(err)
	}
	d1 := res.Doc
	big := GetNode(d1, "big")
	if big.Num("width") != 200 || big.Num("height") != 80 || big.Num("radius") != 12 {
		t.Fatalf("unexpected scaled root dims: %s", jsonv.Stringify(big, ""))
	}
	if big.Obj("stroke").Num("width") != 4 || big.Obj("layout").Num("gap") != 16 || big.Obj("layout").Num("padding") != 24 {
		t.Fatalf("unexpected scaled stroke/layout: %s", jsonv.Stringify(big, ""))
	}
	bigLbl := GetNode(d1, CopyID("big", "lbl"))
	if bigLbl.Num("fontSize") != 32 {
		t.Fatalf("expected big lbl fontSize=32, got %v", bigLbl.Num("fontSize"))
	}
	compact := GetNode(d1, "compactBig")
	compactLbl := GetNode(d1, CopyID("compactBig", "lbl"))
	if compact.Obj("layout").Num("gap") != 8 || compactLbl.Num("fontSize") != 24 {
		t.Fatalf("unexpected mode-scaled values: gap=%v fs=%v", compact.Obj("layout").Num("gap"), compactLbl.Num("fontSize"))
	}

	// Updating a token re-scales the instance.
	res2, err := ApplyOps(d1, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("sz.fs", 20.0)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := GetNode(res2.Doc, CopyID("big", "lbl")).Num("fontSize"); got != 40 {
		t.Fatalf("expected re-scaled fontSize=40, got %v", got)
	}
}
