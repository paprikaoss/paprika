package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestVectorNetworkCompileAndAutoNormalize(t *testing.T) {
	doc := CreateDocument("VN", "vn")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "path", "id", "vn1", "x", 10.0, "y", 20.0,
			"network", jsonv.NewObject(
				"vertices", []any{
					jsonv.NewObject("x", 20.0, "y", 30.0),
					jsonv.NewObject("x", 120.0, "y", 30.0),
					jsonv.NewObject("x", 70.0, "y", 110.0),
				},
				"segments", []any{
					jsonv.NewObject("start", 0.0, "end", 1.0),
					jsonv.NewObject("start", 1.0, "end", 2.0),
					jsonv.NewObject("start", 2.0, "end", 0.0),
				},
			),
		)),
	})
	if err != nil {
		t.Fatalf("ApplyOps create vector network: %v", err)
	}
	vn := GetNode(res.Doc, "vn1")
	if vn.Num("x") != 30 || vn.Num("y") != 50 || vn.Num("width") != 100 || vn.Num("height") != 80 {
		t.Fatalf("unexpected box: x=%v y=%v w=%v h=%v", vn.Num("x"), vn.Num("y"), vn.Num("width"), vn.Num("height"))
	}
	if vn.Str("d") != "M0 0 L100 0 L50 80 L0 0 Z" {
		t.Fatalf("unexpected d: %q", vn.Str("d"))
	}
}

func TestMirrorOpsInPlaceAndCopy(t *testing.T) {
	doc := CreateDocument("Mirror", "m")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "path", "id", "arrow", "x", 10.0, "y", 20.0, "width", 40.0, "height", 20.0, "rotation", 15.0,
			"d", "M0 10 L30 10 A10 10 0 0 1 40 20",
		)),
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	plan, err := MirrorOps(res.Doc, []string{"arrow"}, jsonv.NewObject("axis", "horizontal"))
	if err != nil {
		t.Fatalf("MirrorOps: %v", err)
	}
	r1, err := ApplyOps(res.Doc, plan.Ops)
	if err != nil {
		t.Fatalf("ApplyOps mirror: %v", err)
	}
	got := GetNode(r1.Doc, "arrow")
	if got.Str("d") != "M40 10 L10 10 A10 10 0 0 0 0 20" || got.Num("rotation") != -15 {
		t.Fatalf("unexpected mirrored path: d=%q rot=%v", got.Str("d"), got.Num("rotation"))
	}

	copyPlan, err := MirrorOps(res.Doc, []string{"arrow"}, jsonv.NewObject("axis", "horizontal", "copy", true, "gap", 10.0))
	if err != nil {
		t.Fatalf("MirrorOps copy: %v", err)
	}
	r2, err := ApplyOps(res.Doc, copyPlan.Ops)
	if err != nil {
		t.Fatalf("ApplyOps mirror copy: %v", err)
	}
	cp := GetNode(r2.Doc, copyPlan.IDs[0])
	if cp.Num("x") != 60 || cp.Str("d") != "M40 10 L10 10 A10 10 0 0 0 0 20" {
		t.Fatalf("unexpected mirror copy: x=%v d=%q", cp.Num("x"), cp.Str("d"))
	}
}

func TestShapeBuilderInspectAndBuild(t *testing.T) {
	doc := CreateDocument("SB", "sb")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "a", "x", 0.0, "y", 0.0, "width", 100.0, "height", 100.0, "fill", "#ef4444")),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "b", "x", 50.0, "y", 0.0, "width", 100.0, "height", 100.0, "fill", "#3b82f6")),
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	info, err := ShapeBuilderInspect(res.Doc, []string{"a", "b"})
	if err != nil {
		t.Fatalf("inspect: %v", err)
	}
	if info.Total != 3 {
		t.Fatalf("expected 3 regions, got %d", info.Total)
	}
	if !strings.Contains(strings.Join(info.Regions[1].Sources, ","), "a,b") {
		t.Fatalf("expected middle region covered by a,b, got %v", info.Regions[1].Sources)
	}
	plan, err := ShapeBuilderOps(res.Doc, []string{"a", "b"}, jsonv.NewObject("remove", []any{1.0}, "merge", true))
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	built, err := ApplyOps(res.Doc, plan.Ops)
	if err != nil {
		t.Fatalf("apply build: %v", err)
	}
	if GetNode(built.Doc, "a") != nil || GetNode(built.Doc, "b") != nil {
		t.Fatalf("expected source nodes deleted")
	}
	out := GetNode(built.Doc, plan.Created[0])
	if out == nil || out.Str("type") != "path" || out.Num("width") != 150 {
		t.Fatalf("unexpected built path: %v", out)
	}
}
