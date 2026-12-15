package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestDeviceFrameAndPresetOps(t *testing.T) {
	doc := CreateDocument("Device Frames", "doc1")

	// Creating a frame with a preset fills width/height and strips the transient preset key.
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "phone1",
				"type", "frame",
				"name", "Onboarding",
				"preset", "ios-phone",
				"deviceFrame", jsonv.NewObject(
					"kind", "ios-phone",
					"safeArea", true,
				),
			),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps preset create failed: %v", err)
	}
	phone := GetNode(res.Doc, "phone1")
	if phone == nil {
		t.Fatalf("phone1 missing")
	}
	if w := phone.Num("width"); w != 390 {
		t.Fatalf("width = %v, want 390", w)
	}
	if h := phone.Num("height"); h != 844 {
		t.Fatalf("height = %v, want 844", h)
	}
	if _, hasPreset := phone.Get("preset"); hasPreset {
		t.Fatalf("transient preset field should not be persisted on node")
	}
	df := phone.Obj("deviceFrame")
	if df == nil || df.Str("kind") != "ios-phone" {
		t.Fatalf("deviceFrame = %v, want kind=ios-phone", df)
	}
	if !df.Bool("safeArea") {
		t.Fatalf("safeArea = false, want true")
	}

	// Explicit width/height override preset defaults.
	res2, err := ApplyOps(res.Doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "phone-land",
				"type", "frame",
				"preset", "ios-phone",
				"width", 844.0,
				"height", 390.0,
			),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps preset with explicit dimensions failed: %v", err)
	}
	land := GetNode(res2.Doc, "phone-land")
	if w := land.Num("width"); w != 844 {
		t.Fatalf("explicit width = %v, want 844", w)
	}

	// Custom bezel hook stores assetId + inset cleanly, and null clears deviceFrame.
	res3, err := ApplyOps(res2.Doc, []any{
		jsonv.NewObject(
			"op", "update",
			"id", "phone1",
			"props", jsonv.NewObject(
				"deviceFrame", jsonv.NewObject(
					"kind", "custom",
					"assetId", "$kiosk-bezel",
					"inset", jsonv.NewObject(
						"top", 24.0,
						"right", 16.0,
						"bottom", 32.0,
						"left", 16.0,
					),
				),
			),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps custom deviceFrame failed: %v", err)
	}
	customDF := GetNode(res3.Doc, "phone1").Obj("deviceFrame")
	if customDF == nil || customDF.Str("kind") != "custom" || customDF.Str("assetId") != "$kiosk-bezel" {
		t.Fatalf("unexpected custom deviceFrame: %v", customDF)
	}
	inset := customDF.Obj("inset")
	if inset == nil {
		t.Fatalf("missing custom inset")
	}
	if top := inset.Num("top"); top != 24 {
		t.Fatalf("inset.top = %v, want 24", top)
	}

	res4, err := ApplyOps(res3.Doc, []any{
		jsonv.NewObject(
			"op", "update",
			"id", "phone1",
			"props", jsonv.NewObject("deviceFrame", nil),
		),
	})
	if err != nil {
		t.Fatalf("clearing deviceFrame failed: %v", err)
	}
	if GetNode(res4.Doc, "phone1").Obj("deviceFrame") != nil {
		t.Fatalf("expected deviceFrame to be cleared")
	}

	// Unknown preset is rejected with an actionable error.
	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "bad",
				"type", "frame",
				"preset", "smartwatch-99",
			),
		),
	}); err == nil || !strings.Contains(err.Error(), "unknown frame preset") {
		t.Fatalf("expected unknown frame preset error, got %v", err)
	}

	// Preset on a non-frame node is rejected.
	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "bad-rect",
				"type", "rect",
				"preset", "ios-phone",
			),
		),
	}); err == nil {
		t.Fatalf("expected preset on rect to be rejected")
	}
}
