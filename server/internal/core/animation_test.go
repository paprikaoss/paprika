package core

import (
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestFrameAnimationAndSmartAnimateSchema(t *testing.T) {
	doc := CreateDocument("Animations", "anim-go")

	next, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "f1",
				"type", "frame",
				"name", "Hero",
				"width", 390.0,
				"height", 844.0,
				"animation", jsonv.NewObject(
					"durationMs", 1200.0,
					"loop", true,
					"tracks", []any{
						jsonv.NewObject(
							"id", "trk_1",
							"nodeId", "card",
							"keyframes", []any{
								jsonv.NewObject("atMs", 0.0, "y", 100.0, "opacity", 0.0, "scale", 0.9, "easing", "ease-out"),
								jsonv.NewObject("atMs", 600.0, "y", 40.0, "opacity", 1.0, "scale", 1.0, "easing", "spring"),
							},
						),
					},
				),
				"interactions", []any{
					jsonv.NewObject(
						"id", "int_1",
						"trigger", "click",
						"action", "navigate",
						"targetId", "f2",
						"transition", jsonv.NewObject(
							"kind", "smart-animate",
							"durationMs", 320.0,
							"easing", "spring",
						),
					),
				},
			),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", "f1",
			"node", jsonv.NewObject("id", "card", "type", "rect", "name", "Card", "width", 200.0, "height", 120.0),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject("id", "f2", "type", "frame", "name", "Detail", "width", 390.0, "height", 844.0),
		),
	})
	if err != nil {
		t.Fatalf("expected valid animation + smart-animate transition, got: %v", err)
	}
	f1 := GetNode(next.Doc, "f1")
	if f1 == nil || f1.Obj("animation") == nil {
		t.Fatalf("expected animation field persisted on f1")
	}

	cleared, err := ApplyOps(next.Doc, []any{
		jsonv.NewObject("op", "update", "id", "f1", "props", jsonv.NewObject("animation", nil)),
	})
	if err != nil {
		t.Fatalf("clear animation failed: %v", err)
	}
	if GetNode(cleared.Doc, "f1").Obj("animation") != nil {
		t.Fatalf("expected animation cleared")
	}

	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "bad",
				"type", "frame",
				"animation", jsonv.NewObject("durationMs", 20.0, "tracks", []any{}),
			),
		),
	}); err == nil {
		t.Fatalf("expected error for durationMs < 100")
	}

	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "bad2",
				"type", "frame",
				"interactions", []any{
					jsonv.NewObject(
						"id", "int_1",
						"trigger", "click",
						"action", "navigate",
						"targetId", "bad2",
						"transition", jsonv.NewObject("kind", "smart-animate", "easing", "elastic"),
					),
				},
			),
		),
	}); err == nil {
		t.Fatalf("expected error for invalid easing")
	}
}
