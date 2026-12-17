package core

import (
	"reflect"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestReorderPagesViaMoveOp(t *testing.T) {
	doc := CreateDocument("Pages", "doc1")
	res, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "add_page", "id", "p1", "name", "Cover"),
		jsonv.NewObject("op", "add_page", "id", "p2", "name", "Editor"),
		jsonv.NewObject("op", "add_page", "id", "p3", "name", "Archive"),
	})
	if err != nil {
		t.Fatalf("add_page failed: %v", err)
	}
	rootIDs := func(d *jsonv.Object) []string {
		arr := d.Arr("rootIds")
		out := make([]string, len(arr))
		for i, v := range arr {
			out[i] = v.(string)
		}
		return out
	}

	step1, err := ApplyOps(res.Doc, []any{
		jsonv.NewObject("op", "move", "id", "p1", "parentId", nil, "index", float64(2)),
	})
	if err != nil {
		t.Fatalf("move page failed: %v", err)
	}
	if got := rootIDs(step1.Doc); !reflect.DeepEqual(got, []string{"p2", "p3", "p1"}) {
		t.Fatalf("after numeric move = %v, want [p2 p3 p1]", got)
	}
	undone, err := ApplyOps(step1.Doc, step1.Inverse)
	if err != nil {
		t.Fatalf("undo move page failed: %v", err)
	}
	if got := rootIDs(undone.Doc); !reflect.DeepEqual(got, []string{"p1", "p2", "p3"}) {
		t.Fatalf("after undo = %v, want [p1 p2 p3]", got)
	}

	step2, err := ApplyOps(step1.Doc, []any{
		jsonv.NewObject("op", "move", "id", "p1", "parentId", nil, "index", "back"),
	})
	if err != nil {
		t.Fatalf("move back failed: %v", err)
	}
	if got := rootIDs(step2.Doc); !reflect.DeepEqual(got, []string{"p1", "p2", "p3"}) {
		t.Fatalf("after back = %v, want [p1 p2 p3]", got)
	}

	step3, err := ApplyOps(step2.Doc, []any{
		jsonv.NewObject("op", "move", "id", "p1", "parentId", nil, "index", "forward"),
	})
	if err != nil {
		t.Fatalf("move forward failed: %v", err)
	}
	if got := rootIDs(step3.Doc); !reflect.DeepEqual(got, []string{"p2", "p1", "p3"}) {
		t.Fatalf("after forward = %v, want [p2 p1 p3]", got)
	}

	if _, err := ApplyOps(res.Doc, []any{
		jsonv.NewObject("op", "move", "id", "p1", "parentId", "p2", "index", float64(0)),
	}); err == nil {
		t.Fatal("expected error when moving page inside another page")
	}
}
