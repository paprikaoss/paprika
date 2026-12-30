package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func buildResponsiveTestDoc(t *testing.T, width float64) *Document {
	t.Helper()
	res, err := ApplyOps(CreateDocument("Responsive", "d"), []any{
		jsonv.NewObject("op", "set_tokens", "type", "container", "tokens", jsonv.NewObject("container.sm", 320.0, "container.lg", 1200.0)),
		jsonv.NewObject("op", "set_tokens", "type", "breakpoint", "tokens", jsonv.NewObject("bp.sm", 640.0, "bp.md", 900.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"type", "frame", "id", "shell", "name", "Shell",
			"x", 0.0, "y", 0.0, "width", width, "height", "hug",
			"minWidth", "$container.sm", "maxWidth", "$container.lg",
			"containerName", "shell", "fill", "#ffffff",
			"layout", jsonv.NewObject("mode", "row", "gap", 24.0, "padding", 20.0, "align", "center", "justify", "between"),
			"responsive", []any{
				jsonv.NewObject(
					"name", "mobile",
					"maxWidth", "$bp.sm",
					"layout", jsonv.NewObject("mode", "column", "gap", 12.0, "padding", 12.0, "align", "stretch", "justify", "start"),
					"children", jsonv.NewObject(
						"aside", jsonv.NewObject("visible", false),
						"title", jsonv.NewObject("fontSize", 18.0),
						"main", jsonv.NewObject("width", "fill"),
					),
				),
			},
			"children", []any{
				jsonv.NewObject("type", "text", "id", "title", "text", "Dashboard", "fontSize", 28.0, "color", "#111111"),
				jsonv.NewObject("type", "rect", "id", "main", "width", 220.0, "height", 60.0, "fill", "#c43d27"),
				jsonv.NewObject("type", "rect", "id", "aside", "width", 120.0, "height", 60.0, "fill", "#1e2336"),
			},
		)),
	})
	if err != nil {
		t.Fatal(err)
	}
	return res.Doc
}

func TestResponsiveFramesAndBreakpointTokens(t *testing.T) {
	desktop := buildResponsiveTestDoc(t, 1000)
	mobile := buildResponsiveTestDoc(t, 480)

	deskStyle := NodeStyle(desktop, GetNode(desktop, "shell"), false)
	if deskStyle.Str("containerType") != "inline-size" || deskStyle.Str("containerName") != "shell" || deskStyle.Str("flexDirection") != "row" {
		t.Fatalf("unexpected desktop style: %s", jsonv.Stringify(deskStyle, ""))
	}
	mobStyle := NodeStyle(mobile, GetNode(mobile, "shell"), false)
	if mobStyle.Str("flexDirection") != "column" || mobStyle.Str("gap") != "12px" {
		t.Fatalf("unexpected mobile style: %s", jsonv.Stringify(mobStyle, ""))
	}
	if NodeStyle(mobile, GetNode(mobile, "aside"), false).Str("display") != "none" {
		t.Fatal("expected aside to be hidden on mobile")
	}

	deskBoxes, err := Layout(desktop, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	mobBoxes, err := Layout(mobile, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := deskBoxes["aside"]; !ok {
		t.Fatal("expected aside box on desktop")
	}
	if _, ok := mobBoxes["aside"]; ok {
		t.Fatal("expected aside box omitted on mobile")
	}
	if mobBoxes["main"].Width != 456 {
		t.Fatalf("expected main width=456 on mobile, got %v", mobBoxes["main"].Width)
	}

	html, _, err := RenderHTML(desktop, RenderOptions{RootID: "shell"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(html, "@container shell (max-width:640px)") || !strings.Contains(html, "min-width:320px") {
		t.Fatalf("expected @container and fluid token min-width in HTML: %s", html)
	}

	tw, err := ExportTailwind(desktop, "shell", false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(tw, "@container/shell") || !strings.Contains(tw, "export const responsiveCss =") {
		t.Fatalf("expected @container/shell and responsiveCss in Tailwind: %s", tw)
	}
}

func TestIncrementalWebSemanticsResponsiveAndTokenBounds(t *testing.T) {
	seed := CreateDocument("RespIncremental", "d")
	res, err := ApplyOps(seed, []any{
		jsonv.NewObject("op", "set_tokens", "type", "container", "tokens", jsonv.NewObject("container.sm", 320.0, "container.lg", 1200.0)),
		jsonv.NewObject("op", "set_tokens", "type", "breakpoint", "tokens", jsonv.NewObject("bp.sm", 640.0, "bp.md", 900.0)),
		jsonv.NewObject("op", "set_tokens", "mode", "inverted", "tokens", jsonv.NewObject("container.sm", 1400.0, "container.lg", 300.0, "bp.sm", 950.0, "bp.md", 500.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "page", "id", "pg", "name", "Home")),
		jsonv.NewObject("op", "create", "parentId", "pg", "node", jsonv.NewObject(
			"type", "frame", "id", "board", "x", 0.0, "y", 0.0, "width", 1000.0, "height", 400.0,
			"minWidth", "$container.sm", "maxWidth", "$container.lg",
			"responsive", []any{
				jsonv.NewObject("name", "range", "minWidth", "$bp.sm", "maxWidth", "$bp.md"),
			},
		)),
	})
	if err != nil {
		t.Fatal(err)
	}

	// Settle History so subsequent mutations run through the incremental derivedScope fast path.
	h := NewHistory(res.Doc)
	if _, err := h.Apply([]any{
		jsonv.NewObject("op", "update", "id", "board", "props", jsonv.NewObject("name", "Board")),
	}, "a", "settle"); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name    string
		ops     []any
		wantErr string
	}{
		{
			name: "create frame with inverted $token minWidth/maxWidth",
			ops: []any{
				jsonv.NewObject("op", "create", "parentId", "pg", "node", jsonv.NewObject(
					"type", "frame", "id", "bad-tok-bounds", "width", 800.0, "height", 100.0,
					"minWidth", "$container.lg", "maxWidth", "$container.sm",
				)),
			},
			wantErr: `minWidth cannot be greater than maxWidth on "bad-tok-bounds"`,
		},
		{
			name: "update frame with inverted $token minWidth/maxWidth",
			ops: []any{
				jsonv.NewObject("op", "update", "id", "board", "props", jsonv.NewObject(
					"minWidth", "$container.lg", "maxWidth", "$container.sm",
				)),
			},
			wantErr: `minWidth cannot be greater than maxWidth on "board"`,
		},
		{
			name: "create frame with inverted numeric responsive rule bounds",
			ops: []any{
				jsonv.NewObject("op", "create", "parentId", "pg", "node", jsonv.NewObject(
					"type", "frame", "id", "bad-resp-num", "width", 800.0, "height", 100.0,
					"responsive", []any{
						jsonv.NewObject("name", "bad", "minWidth", 900.0, "maxWidth", 640.0),
					},
				)),
			},
			wantErr: `responsive[0]: minWidth cannot be greater than maxWidth on "bad-resp-num"`,
		},
		{
			name: "update frame with inverted $token responsive rule bounds",
			ops: []any{
				jsonv.NewObject("op", "update", "id", "board", "props", jsonv.NewObject(
					"responsive", []any{
						jsonv.NewObject("name", "bad-tok", "minWidth", "$bp.md", "maxWidth", "$bp.sm"),
					},
				)),
			},
			wantErr: `responsive[0]: minWidth cannot be greater than maxWidth on "board"`,
		},
		{
			name: "update page mode inverting descendant frame token bounds",
			ops: []any{
				jsonv.NewObject("op", "update", "id", "pg", "props", jsonv.NewObject("mode", "inverted")),
			},
			wantErr: `minWidth cannot be greater than maxWidth on "board"`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Incremental fast path (settled History)
			_, fastErr := h.Apply(tc.ops, "a", tc.name)
			if fastErr == nil || !strings.Contains(fastErr.Error(), tc.wantErr) {
				t.Fatalf("incremental path: got err=%v, want substring %q", fastErr, tc.wantErr)
			}
			// Full path parity check
			_, fullErr := ApplyOps(h.Doc(), tc.ops)
			if fullErr == nil || fastErr.Error() != fullErr.Error() {
				t.Fatalf("parity mismatch: fast=%v full=%v", fastErr, fullErr)
			}
		})
	}
}
