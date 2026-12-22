package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestComputedTokensCalcAndColorMix(t *testing.T) {
	doc := CreateDocument("Computed Tokens", "doc1")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "set_tokens",
			"tokens", jsonv.NewObject("space.base", float64(8), "space.md", "calc($space.base * 2)", "space.lg", "calc($space.md + $space.base)"),
			"type", "length",
			"collection", "spacing",
		),
		jsonv.NewObject(
			"op", "set_tokens",
			"tokens", jsonv.NewObject("bg", "#ffffff", "accent", "#e23b2e", "accent.soft", "color-mix(in srgb, $accent 25%, $bg)"),
			"type", "color",
			"collection", "brand",
		),
		jsonv.NewObject(
			"op", "set_tokens",
			"mode", "dark",
			"tokens", jsonv.NewObject("bg", "#141827", "accent", "#ff6b57"),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps failed: %v", err)
	}
	doc = res.Doc

	if got, ok := ResolveLength(doc, "$space.md", ""); !ok || got != 16 {
		t.Fatalf("ResolveLength($space.md) = (%v, %v), want (16, true)", got, ok)
	}
	if got, ok := ResolveLength(doc, "$space.lg", ""); !ok || got != 24 {
		t.Fatalf("ResolveLength($space.lg) = (%v, %v), want (24, true)", got, ok)
	}
	if got := ResolveValue(doc, "$accent.soft", ""); got != "color-mix(in srgb, #e23b2e 25%, #ffffff)" {
		t.Fatalf("ResolveValue($accent.soft) = %v", got)
	}
	if got := ResolveValue(doc, "$accent.soft", "dark"); got != "color-mix(in srgb, #ff6b57 25%, #141827)" {
		t.Fatalf("ResolveValue($accent.soft, dark) = %v", got)
	}
	if _, ok := ParseColor(ResolveValue(doc, "$accent.soft", "").(string)); !ok {
		t.Fatal("expected resolved color-mix to parse as color")
	}

	css := TokenStylesheet(doc)
	if !strings.Contains(css, `--space\.md:calc(var(--space\.base) * 2)`) {
		t.Errorf("expected calc() CSS var in stylesheet, got %s", css)
	}
	if !strings.Contains(css, `--accent\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))`) {
		t.Errorf("expected color-mix() CSS var in stylesheet, got %s", css)
	}
}

func TestComputedTokensRejectInvalid(t *testing.T) {
	doc := CreateDocument("Invalid", "doc2")
	cases := []struct {
		name string
		op   *jsonv.Object
	}{
		{"missing ref in calc", jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bad", "calc($missing * 2)"), "type", "length")},
		{"div by zero", jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bad", "calc(10 / 0)"))},
		{"circular calc", jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("a", "calc($b + 1)", "b", "calc($a + 1)"), "type", "length")},
		{"missing ref in color-mix", jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bad", "color-mix(in srgb, $missing 50%, white)"), "type", "color")},
		{"unknown space in color-mix", jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bad", "color-mix(in bogus, #fff 50%, #000)"))},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ApplyOps(doc, []any{tc.op}); err == nil {
				t.Errorf("expected error for %s", tc.name)
			}
		})
	}
}
