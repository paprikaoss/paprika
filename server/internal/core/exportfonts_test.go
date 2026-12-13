package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestExportFontsModes(t *testing.T) {
	doc := CreateDocument("Fonts Export", "fdoc")
	ops := []any{
		jsonv.NewObject("op", "set_fonts", "fonts", jsonv.NewObject(
			"acme-400", jsonv.NewObject(
				"family", "Acme Brand",
				"weight", 400.0,
				"italic", false,
				"format", "woff2",
				"src", "data:font/woff2;base64,d09GMg==",
				"fileName", "AcmeBrand-Regular.woff2",
			),
			"unused-700", jsonv.NewObject(
				"family", "Unused Display",
				"weight", 700.0,
				"italic", false,
				"format", "ttf",
				"src", "data:font/ttf;base64,AAEAAA==",
				"fileName", "Unused.ttf",
			),
		)),
		jsonv.NewObject("op", "create", "parentId", nil, "node", jsonv.NewObject(
			"id", "card", "type", "frame", "name", "Hero Card",
			"x", 0.0, "y", 0.0, "width", 360.0, "height", 180.0, "fill", "#ffffff",
			"children", []any{
				jsonv.NewObject("id", "t-ws", "type", "text", "name", "Headline", "text", "Acme Brand", "fontFamily", "Acme Brand, sans-serif", "fontSize", 28.0, "fontWeight", 400.0, "color", "#111111", "x", 16.0, "y", 16.0, "width", 320.0, "height", 36.0),
				jsonv.NewObject("id", "t-g", "type", "text", "name", "Sub", "text", "Hello italic bold", "fontFamily", "Plus Jakarta Sans, sans-serif", "fontSize", 16.0, "fontWeight", 400.0, "runs", []any{
					jsonv.NewObject("start", 6.0, "end", 12.0, "italic", true, "fontWeight", 700.0),
				}, "color", "#333333", "x", 16.0, "y", 64.0, "width", 320.0, "height", 24.0),
				jsonv.NewObject("id", "t-sys", "type", "text", "name", "System", "text", "System only", "fontFamily", "Georgia, serif", "fontSize", 14.0, "color", "#555555", "x", 16.0, "y", 100.0, "width", 320.0, "height", 20.0),
				jsonv.NewObject("id", "t-hid", "type", "text", "name", "Hidden", "text", "Hidden", "fontFamily", "Playfair Display", "visible", false, "fontSize", 14.0, "color", "#555555", "x", 16.0, "y", 130.0, "width", 320.0, "height", 20.0),
			},
		)),
	}
	res, err := ApplyOps(doc, ops)
	if err != nil {
		t.Fatal(err)
	}
	doc = res.Doc

	wantURL := "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;1,700&display=swap"
	plan := BuildExportFontPlan(doc, "card", ExportFontsLink)
	if plan.GoogleURL != wantURL {
		t.Fatalf("google url mismatch: got %q want %q", plan.GoogleURL, wantURL)
	}
	if len(plan.Files) != 1 || plan.Files[0].Path != "fonts/AcmeBrand-Regular.woff2" {
		t.Fatalf("unexpected font files: %+v", plan.Files)
	}
	if strings.Contains(plan.WorkspaceCSS, "Unused Display") {
		t.Fatalf("unused workspace font leaked into CSS")
	}

	htmlLink, _, err := RenderHTML(doc, RenderOptions{RootID: "card", Fonts: ExportFontsLink})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(htmlLink, `href="`+EscapeHTML(wantURL)+`"`) || !strings.Contains(htmlLink, `url("./fonts/AcmeBrand-Regular.woff2")`) {
		t.Fatalf("HTML link missing declarations: %s", htmlLink)
	}

	htmlNone, _, err := RenderHTML(doc, RenderOptions{RootID: "card", Fonts: ExportFontsNone})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(htmlNone, "fonts.googleapis.com") || strings.Contains(htmlNone, "@font-face") {
		t.Fatalf("HTML none leaked font declarations: %s", htmlNone)
	}

	reactLink, err := ExportReactOpts(doc, "card", ExportCodeOptions{Fonts: ExportFontsLink})
	if err != nil || !strings.Contains(reactLink, "export const fontsCss =") || !strings.Contains(reactLink, "./fonts/AcmeBrand-Regular.woff2") {
		t.Fatalf("React link failed: err=%v code=%s", err, reactLink)
	}

	twEmbed, err := ExportTailwindOpts(doc, "card", ExportCodeOptions{Fonts: ExportFontsEmbed})
	if err != nil || !strings.Contains(twEmbed, "data:font/woff2;base64,d09GMg==") {
		t.Fatalf("Tailwind embed failed: err=%v code=%s", err, twEmbed)
	}

	modLink, err := ExportCSSModulesOpts(doc, "card", ExportCodeOptions{CSSVariables: true, Fonts: ExportFontsLink})
	if err != nil || !strings.HasPrefix(modLink.CSS, `@import url("`+wantURL+`");`) || len(modLink.FontFiles) != 1 {
		t.Fatalf("CSS Modules link failed: err=%v css=%s files=%+v", err, modLink.CSS, modLink.FontFiles)
	}

	angLink, err := ExportAngularOpts(doc, "card", ExportCodeOptions{Fonts: ExportFontsLink})
	if err != nil || !strings.HasPrefix(angLink.Styles, `@import url("`+wantURL+`");`) || len(angLink.FontFiles) != 1 {
		t.Fatalf("Angular link failed: err=%v styles=%s", err, angLink.Styles)
	}

	svLink, err := ExportSvelteOpts(doc, "card", ExportCodeOptions{Fonts: ExportFontsLink})
	if err != nil || !strings.Contains(svLink.Source, `@import url("`+wantURL+`");`) || len(svLink.FontFiles) != 1 {
		t.Fatalf("Svelte link failed: err=%v source=%s", err, svLink.Source)
	}
}
