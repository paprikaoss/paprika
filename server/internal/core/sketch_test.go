package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestSketchPathDeterministicAndValid(t *testing.T) {
	d := "M0 0 L160 0 L160 80 L0 80 Z"
	a := SketchPath(d, SketchSeed("box-1"), 1, true)
	b := SketchPath(d, SketchSeed("box-1"), 1, true)
	c := SketchPath(d, SketchSeed("box-2"), 1, true)
	if a != b {
		t.Fatalf("expected deterministic output: %q != %q", a, b)
	}
	if a == d || a == c {
		t.Fatalf("expected sketched path to differ from original and other seeds: %q", a)
	}
	if !strings.Contains(a, "C") {
		t.Fatalf("expected cubic segments in sketched path: %q", a)
	}
	if _, err := ParsePath(a); err != nil {
		t.Fatalf("sketched path failed to parse: %v", err)
	}
}

func TestHandDrawnAttrsAndWasmFallback(t *testing.T) {
	doc := CreateDocument("Sketch", "sk")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "path", "id", "pa", "x", 0.0, "y", 0.0, "width", 100.0, "height", 100.0,
			"d", "M0 0 L100 0 L100 100 Z",
			"stroke", jsonv.NewObject("color", "#111", "width", 2.0),
			"handDrawn", true, "roughness", 1.5,
		)),
	})
	if err != nil {
		t.Fatalf("ApplyOps failed: %v", err)
	}
	pa := GetNode(res.Doc, "pa")
	_, pathAttrs, _ := PathAttrs(res.Doc, pa)
	gotD := ""
	for _, a := range pathAttrs {
		if a.Key == "d" {
			gotD, _ = a.Value.(string)
		}
	}
	if gotD == pa.Str("d") || !strings.Contains(gotD, "C") {
		t.Fatalf("expected PathAttrs to sketch d, got %q", gotD)
	}
	rule := WASMFallbackRule(res.Doc, pa)
	if rule == nil || rule.ID != "hand-drawn" {
		t.Fatalf("expected hand-drawn WASM fallback rule, got %+v", rule)
	}
}

func TestDiagramOpsHandDrawnPropagation(t *testing.T) {
	doc := CreateDocument("Diag", "dg")
	plan, err := DiagramOps(doc, jsonv.NewObject(
		"handDrawn", true,
		"roughness", 1.4,
		"nodes", []any{
			jsonv.NewObject("id", "a", "text", "A"),
			jsonv.NewObject("id", "b", "text", "B", "handDrawn", false),
		},
		"edges", []any{
			jsonv.NewObject("from", "a", "to", "b", "id", "e1"),
		},
	))
	if err != nil {
		t.Fatalf("DiagramOps failed: %v", err)
	}
	res, err := ApplyOps(doc, plan.Ops)
	if err != nil {
		t.Fatalf("ApplyOps failed: %v", err)
	}
	if !GetNode(res.Doc, "a").Bool("handDrawn") || GetNode(res.Doc, "a").Num("roughness") != 1.4 {
		t.Fatalf("expected node a to inherit handDrawn=true roughness=1.4")
	}
	if GetNode(res.Doc, "b").Bool("handDrawn") {
		t.Fatalf("expected explicit node b handDrawn=false to be preserved")
	}
	if !GetNode(res.Doc, "e1").Bool("handDrawn") || GetNode(res.Doc, "e1").Num("roughness") != 1.4 {
		t.Fatalf("expected edge e1 to inherit handDrawn=true roughness=1.4")
	}
}
