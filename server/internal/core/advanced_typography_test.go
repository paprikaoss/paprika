package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestAdvancedTypographyCore(t *testing.T) {
	doc := CreateDocument("Typography", "doc1")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "text",
			"id", "t1",
			"x", 10.0,
			"y", 10.0,
			"width", 280.0,
			"height", "hug",
			"text", "Variable 0123456789 fi fl",
			"fontFamily", "Fraunces, serif",
			"fontSize", 24.0,
			"fontWeight", 600.0,
			"fontStyle", "italic",
			"lineHeight", "auto",
			"fontAxes", jsonv.NewObject("opsz", 32.0, "GRAD", 50.0),
			"fontFeatures", jsonv.NewObject("liga", true, "tnum", 1.0, "ss01", 2.0, "kern", false),
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "text",
			"id", "t2",
			"x", 10.0,
			"y", 80.0,
			"width", 280.0,
			"height", "hug",
			"text", "Inter italic",
			"fontFamily", "Inter, sans-serif",
			"fontSize", 16.0,
			"fontStyle", "italic",
		)),
	})
	if err != nil {
		t.Fatalf("ApplyOps create failed: %v", err)
	}
	doc = res.Doc
	n := GetNode(doc, "t1")
	css := NodeStyle(doc, n, false)
	if got := css.Str("fontStyle"); got != "italic" {
		t.Fatalf("fontStyle = %q, want italic", got)
	}
	if got := css.Str("lineHeight"); got != "normal" {
		t.Fatalf("lineHeight = %q, want normal", got)
	}
	if got := css.Str("fontVariationSettings"); got != `"GRAD" 50, "opsz" 32` {
		t.Fatalf("fontVariationSettings = %q", got)
	}
	if got := css.Str("fontFeatureSettings"); got != `"kern" 0, "liga" 1, "ss01" 2, "tnum" 1` {
		t.Fatalf("fontFeatureSettings = %q", got)
	}

	if rule := WASMFallbackRule(doc, GetNode(doc, "t2")); rule == nil || rule.ID != "text-opentype" {
		t.Fatalf("expected text-opentype fallback, got %v", rule)
	}

	plan := BuildExportFontPlan(doc, "t1", ExportFontsLink)
	if !strings.Contains(plan.GoogleURL, "family=Fraunces:ital,wght@1,600") {
		t.Fatalf("expected italic Google Fonts URL, got %q", plan.GoogleURL)
	}

	// Reject invalid OpenType tag length and forbidden quote characters.
	for _, badTag := range []string{"bad", `ab"c`, "toolong"} {
		_, err := ApplyOps(doc, []any{
			jsonv.NewObject("op", "update", "id", "t1", "props", jsonv.NewObject(
				"fontAxes", jsonv.NewObject(badTag, 10.0),
			)),
		})
		if err == nil {
			t.Fatalf("expected error for invalid OpenType tag %q", badTag)
		}
	}

	// Reject more than 16 font axes.
	tooMany := jsonv.NewObject()
	for i := range 17 {
		tooMany.Set("ax"+string(rune('a'+i/10))+string(rune('0'+i%10)), float64(i))
	}
	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "t1", "props", jsonv.NewObject("fontAxes", tooMany)),
	}); err == nil {
		t.Fatalf("expected error for >16 fontAxes")
	}

	// Preserve existing lineHeight error hint for out-of-range numeric values.
	if _, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "t1", "props", jsonv.NewObject("lineHeight", 24.0)),
	}); err == nil || !strings.Contains(err.Error(), "unitless multiplier") {
		t.Fatalf("expected unitless multiplier hint, got %v", err)
	}
}
