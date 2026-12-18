package server

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func lastHistoryLabel(t *testing.T, m *MCP) string {
	t.Helper()
	r, text := callTool(t, m, "get_history", obj("limit", 1.0))
	if r == nil {
		t.Fatal(text)
	}
	entries := r.Obj("structuredContent").Arr("entries")
	if len(entries) == 0 {
		t.Fatal("no history entry")
	}
	return entries[len(entries)-1].(*jsonv.Object).Str("label")
}

func TestHistoryLabelRejectsRemovedLabelAlias(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	rect := func(id string) []any { return []any{obj("type", "rect", "id", id, "x", 0.0, "y", 0.0)} }

	if r, text := callTool(t, m, "create_nodes", obj("nodes", rect("a"), "historyLabel", "draw a")); r == nil {
		t.Fatal(text)
	}
	if got := lastHistoryLabel(t, m); got != "draw a" {
		t.Errorf("historyLabel: got %q", got)
	}
	if r, text := callTool(t, m, "create_nodes", obj("nodes", rect("b"), "label", "draw b")); r != nil || !strings.Contains(text, `unknown argument "label"`) || !strings.Contains(text, "historyLabel") {
		t.Errorf("removed label alias should be rejected with suggestion: %s", text)
	}
	if r, text := callTool(t, m, "create_nodes", obj("nodes", rect("c"), "label", "x", "historyLabel", "y")); r != nil || !strings.Contains(text, `unknown argument "label"`) {
		t.Errorf("label and historyLabel together: %s", text)
	}

	shapes := []any{obj("id", "s1", "text", "Start"), obj("id", "s2", "text", "End")}
	edges := []any{obj("from", "s1", "to", "s2", "label", "yes")}
	r, text := callTool(t, m, "draw_diagram", obj("nodes", shapes, "edges", edges, "historyLabel", "flow"))
	if r == nil {
		t.Fatal(text)
	}
	if got := lastHistoryLabel(t, m); got != "flow" {
		t.Errorf("draw_diagram historyLabel: got %q", got)
	}
}

func TestTargetAliases(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	createRect(t, s, "a")
	byWithin, text := callTool(t, m, "find_nodes", obj("within", "a"))
	if byWithin == nil {
		t.Fatal(text)
	}
	byPage, text := callTool(t, m, "find_nodes", obj("pageId", "a"))
	if byPage == nil {
		t.Fatal(text)
	}
	if a, b := jsonv.Stringify(byWithin, ""), jsonv.Stringify(byPage, ""); a != b {
		t.Errorf("pageId alias: %s vs %s", b, a)
	}
	for _, tool := range []string{"analyze_image", "trace_image", "resize_image"} {
		_, viaNodeID := callTool(t, m, tool, obj("nodeId", "a"))
		_, viaID := callTool(t, m, tool, obj("id", "a"))
		if viaID != viaNodeID || strings.Contains(viaID, "unknown argument") {
			t.Errorf("%s: id %q, nodeId %q", tool, viaID, viaNodeID)
		}
	}
	if _, text := callTool(t, m, "act_on_pin", obj("action", "claim", "id", "nope")); strings.Contains(text, "unknown argument") {
		t.Errorf("act_on_pin keeps its own id: %s", text)
	}
}
