package server

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
)

func TestMCPMirrorNodesAndShapeBuilder(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	if out, isErr := callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "path", "id", "p1", "x", 10.0, "y", 10.0, "width", 40.0, "height", 20.0, "d", "M0 0 L40 10 L0 20 Z", "fill", "#f97316"),
		obj("type", "rect", "id", "r1", "x", 0.0, "y", 100.0, "width", 100.0, "height", 100.0, "fill", "#ef4444"),
		obj("type", "rect", "id", "r2", "x", 50.0, "y", 100.0, "width", 100.0, "height", 100.0, "fill", "#3b82f6"),
	})); isErr {
		t.Fatal(out)
	}

	out, isErr := callText(t, m, "mirror_nodes", obj("ids", []any{"p1"}, "axis", "horizontal", "copy", true, "gap", 8.0))
	if isErr || !strings.Contains(out, `"copied": true`) {
		t.Fatalf("mirror_nodes copy: %v %s", isErr, out)
	}

	out, isErr = callText(t, m, "shape_builder", obj("ids", []any{"r1", "r2"}, "action", "inspect"))
	if isErr || !strings.Contains(out, `"total": 3`) {
		t.Fatalf("shape_builder inspect: %v %s", isErr, out)
	}

	out, isErr = callText(t, m, "shape_builder", obj("ids", []any{"r1", "r2"}, "action", "build", "keep", []any{0.0, 2.0}, "merge", false, "name", "Wing"))
	if isErr || !strings.Contains(out, `"paths"`) {
		t.Fatalf("shape_builder build: %v %s", isErr, out)
	}
	if core.GetNode(s.Doc(), "r1") != nil || core.GetNode(s.Doc(), "r2") != nil {
		t.Fatal("expected shape_builder to replace source nodes")
	}
	if out, isErr = callText(t, m, "undo", obj()); isErr {
		t.Fatal(out)
	}
	if core.GetNode(s.Doc(), "r1") == nil || core.GetNode(s.Doc(), "r2") == nil {
		t.Fatal("undo should restore shape_builder sources")
	}
}
