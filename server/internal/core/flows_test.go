package core

import (
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestInteractionsAndFlowStartOps(t *testing.T) {
	doc := CreateDocument("Flows", "doc1")

	res, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "s1",
				"type", "frame",
				"name", "Onboarding",
				"width", 390.0,
				"height", 844.0,
				"flowStart", jsonv.NewObject("name", "Main Flow"),
			),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", "s1",
			"node", jsonv.NewObject(
				"id", "btn",
				"type", "rect",
				"name", "Start",
				"interactions", []any{
					jsonv.NewObject(
						"id", "go_home",
						"trigger", "click",
						"action", "navigate",
						"targetId", "s2",
						"transition", jsonv.NewObject("kind", "slide-left", "durationMs", 220.0),
					),
				},
			),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "s2",
				"type", "frame",
				"name", "Home",
				"width", 390.0,
				"height", 844.0,
			),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps create flows failed: %v", err)
	}

	s1 := GetNode(res.Doc, "s1")
	if fs := s1.Obj("flowStart"); fs == nil || fs.Str("name") != "Main Flow" {
		t.Fatalf("flowStart = %v, want Main Flow", fs)
	}
	btn := GetNode(res.Doc, "btn")
	ints := btn.Arr("interactions")
	if len(ints) != 1 {
		t.Fatalf("interactions len = %d, want 1", len(ints))
	}
	first, _ := ints[0].(*jsonv.Object)
	if first == nil || first.Str("trigger") != "click" || first.Str("action") != "navigate" || first.Str("targetId") != "s2" {
		t.Fatalf("unexpected interaction: %v", first)
	}

	// Clearing via null works cleanly.
	res2, err := ApplyOps(res.Doc, []any{
		jsonv.NewObject("op", "update", "id", "s1", "props", jsonv.NewObject("flowStart", nil)),
		jsonv.NewObject("op", "update", "id", "btn", "props", jsonv.NewObject("interactions", nil)),
	})
	if err != nil {
		t.Fatalf("clearing flow fields failed: %v", err)
	}
	if GetNode(res2.Doc, "s1").Obj("flowStart") != nil {
		t.Fatalf("expected flowStart to be cleared")
	}
	if len(GetNode(res2.Doc, "btn").Arr("interactions")) != 0 {
		t.Fatalf("expected interactions to be cleared")
	}

	// Invalid trigger is rejected.
	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "bad",
				"type", "frame",
				"interactions", []any{
					jsonv.NewObject("id", "x", "trigger", "shake", "action", "back"),
				},
			),
		),
	}); err == nil {
		t.Fatalf("expected invalid interaction trigger to fail")
	}
}
