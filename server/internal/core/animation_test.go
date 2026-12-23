package core

import (
	"math"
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

func TestSampleAndMaterializeFrameAnimation(t *testing.T) {
	doc := CreateDocument("AnimVideo", "anim-v")
	res, err := ApplyOps(doc, []any{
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
					"durationMs", 1000.0,
					"loop", true,
					"tracks", []any{
						jsonv.NewObject(
							"id", "trk_1",
							"nodeId", "card",
							"keyframes", []any{
								jsonv.NewObject("atMs", 0.0, "y", 120.0, "opacity", 0.0, "scale", 0.92, "easing", "ease-out"),
								jsonv.NewObject("atMs", 500.0, "y", 40.0, "opacity", 1.0, "scale", 1.0, "easing", "spring"),
							},
						),
					},
				),
			),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", "f1",
			"node", jsonv.NewObject("id", "card", "type", "rect", "name", "Card", "x", 24.0, "y", 40.0, "width", 342.0, "height", 180.0, "opacity", 1.0),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}

	plan, err := PlanFrameAnimationVideo(res.Doc, "f1", 10, nil)
	if err != nil {
		t.Fatalf("PlanFrameAnimationVideo: %v", err)
	}
	if plan.FrameCount != 10 || !plan.Loop || plan.TimestampsMs[0] != 0 || plan.TimestampsMs[9] != 900 {
		t.Fatalf("unexpected plan: %+v", plan)
	}

	once := false
	planOnce, err := PlanFrameAnimationVideo(res.Doc, "f1", 10, &once)
	if err != nil {
		t.Fatalf("PlanFrameAnimationVideo once: %v", err)
	}
	if planOnce.Loop || planOnce.TimestampsMs[9] != 1000 {
		t.Fatalf("unexpected non-loop plan: %+v", planOnce)
	}

	at0 := FrameAnimationDocAt(res.Doc, "f1", 0)
	card0 := GetNode(at0, "card")
	if card0.Num("opacity") != 0 {
		t.Fatalf("expected opacity 0 at t=0, got %v", card0.Num("opacity"))
	}
	if math.Abs(card0.Num("width")-342.0*0.92) > 1e-4 {
		t.Fatalf("expected scaled width %v, got %v", 342.0*0.92, card0.Num("width"))
	}
	// Original doc untouched
	if GetNode(res.Doc, "card").Num("opacity") != 1 {
		t.Fatalf("original doc mutated")
	}

	// Reject frame without animation
	if _, err := PlanFrameAnimationVideo(res.Doc, "card", 24, nil); err == nil {
		t.Fatal("expected error for non-frame node")
	}
}
