package core

import (
	"math"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestTransforms3DCore(t *testing.T) {
	doc := CreateDocument("Spatial UI", "doc1")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame",
			"id", "stage",
			"x", 0.0,
			"y", 0.0,
			"width", 400.0,
			"height", 300.0,
			"clip", false,
			"perspective", 800.0,
			"transformStyle", "preserve-3d",
			"fill", "#111827",
			"children", []any{
				jsonv.NewObject(
					"type", "rect",
					"id", "card",
					"x", 100.0,
					"y", 50.0,
					"width", 200.0,
					"height", 200.0,
					"rotateX", 15.0,
					"rotateY", -30.0,
					"rotation", 5.0,
					"translateZ", 40.0,
					"backfaceVisible", false,
					"fill", "#3b82f6",
				),
			},
		)),
	})
	if err != nil {
		t.Fatalf("ApplyOps create failed: %v", err)
	}
	doc = res.Doc

	stageCSS := NodeStyle(doc, GetNode(doc, "stage"), false)
	if got := stageCSS.Str("perspective"); got != "800px" {
		t.Fatalf("perspective = %q, want 800px", got)
	}
	if got := stageCSS.Str("transformStyle"); got != "preserve-3d" {
		t.Fatalf("transformStyle = %q, want preserve-3d", got)
	}

	cardCSS := NodeStyle(doc, GetNode(doc, "card"), false)
	wantTr := "translateZ(40px) rotateX(15deg) rotateY(-30deg) rotate(5deg)"
	if got := cardCSS.Str("transform"); got != wantTr {
		t.Fatalf("transform = %q, want %q", got, wantTr)
	}
	if got := cardCSS.Str("backfaceVisibility"); got != "hidden" {
		t.Fatalf("backfaceVisibility = %q, want hidden", got)
	}

	if rule := WASMFallbackRule(doc, GetNode(doc, "card")); rule == nil || rule.ID != "transform-3d" {
		t.Fatalf("expected transform-3d fallback, got %v", rule)
	}

	boxes, err := Layout(doc, LayoutOptions{})
	if err != nil {
		t.Fatalf("Layout failed: %v", err)
	}
	c := boxes["card"].Corners
	leftH := math.Hypot(c[3].X-c[0].X, c[3].Y-c[0].Y)
	rightH := math.Hypot(c[2].X-c[1].X, c[2].Y-c[1].Y)
	if math.Abs(leftH-rightH) <= 5 {
		t.Fatalf("expected perspective foreshortening between left (%v) and right (%v) edges", leftH, rightH)
	}

	svgRes, err := ExportSVG(doc, "stage", nil)
	if err != nil {
		t.Fatalf("ExportSVG failed: %v", err)
	}
	if !strings.Contains(svgRes.SVG, "matrix(") {
		t.Fatalf("expected 2D affine matrix in SVG export")
	}
	foundWarn := false
	for _, w := range svgRes.Warnings {
		if strings.Contains(w, "3D transform") {
			foundWarn = true
		}
	}
	if !foundWarn {
		t.Fatalf("expected 3D SVG approximation warning, got %v", svgRes.Warnings)
	}

	// Reject out-of-range perspective and invalid transformStyle.
	if _, err := ApplyOps(doc, []any{jsonv.NewObject("op", "update", "id", "stage", "props", jsonv.NewObject("perspective", 0.0))}); err == nil {
		t.Fatalf("expected error for perspective=0")
	}
	if _, err := ApplyOps(doc, []any{jsonv.NewObject("op", "update", "id", "stage", "props", jsonv.NewObject("transformStyle", "invalid"))}); err == nil {
		t.Fatalf("expected error for invalid transformStyle")
	}
}
