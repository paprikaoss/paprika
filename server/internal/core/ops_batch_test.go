package core

import (
	"errors"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestCanonicalOpsUnificationAndAliases(t *testing.T) {
	if len(CanonicalOps) != 16 {
		t.Fatalf("expected 16 canonical ops, got %d", len(CanonicalOps))
	}

	base, err := ApplyOps(CreateDocument("u", "d"), []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("brand", "#112233")),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "r1", "x", 0.0, "y", 0.0, "width", 40.0, "height", 40.0, "fill", "$brand", "visible", false)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "r2", "x", 60.0, "y", 20.0, "width", 40.0, "height", 40.0, "locked", true)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "r3", "x", 200.0, "y", 40.0, "width", 40.0, "height", 40.0)),
	})
	if err != nil {
		t.Fatal(err)
	}

	// group action: group, wrap & ungroup
	gr, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "group", "id", "g1", "ids", []any{"r1", "r2"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(gr.Doc, "g1").Str("type") != "group" {
		t.Fatalf("expected group to create group")
	}
	ug, err := ApplyOps(gr.Doc, []any{
		jsonv.NewObject("op", "group", "action", "ungroup", "ids", []any{"g1"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(ug.Doc, "g1") != nil {
		t.Fatalf("expected ungroup to remove g1")
	}
	w, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "group", "action", "wrap", "id", "wf", "ids", []any{"r1", "r2"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(w.Doc, "wf").Str("type") != "frame" {
		t.Fatalf("expected wrap to create frame")
	}

	// arrange: align & distribute
	al, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "arrange", "action", "align", "ids", []any{"r1", "r2"}, "edge", "left"),
		jsonv.NewObject("op", "arrange", "action", "distribute", "ids", []any{"r1", "r2", "r3"}, "axis", "horizontal"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(al.Doc, "r2").Num("x") != 100 {
		t.Fatalf("expected distributed r2.x=100, got %v", GetNode(al.Doc, "r2").Num("x"))
	}

	// detach target: tokens
	dt, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "detach", "target", "tokens", "ids", []any{"r1"}, "fields", []any{"fill"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(dt.Doc, "r1").Str("fill") != "#112233" {
		t.Fatalf("expected detached fill #112233, got %q", GetNode(dt.Doc, "r1").Str("fill"))
	}

	// convert to frame -> shape -> path
	cv, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "convert", "to", "frame", "id", "r1"),
		jsonv.NewObject("op", "convert", "to", "shape", "id", "r1", "shape", "rect"),
		jsonv.NewObject("op", "convert", "to", "path", "ids", []any{"r1"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(cv.Doc, "r1").Str("type") != "path" {
		t.Fatalf("expected converted r1 type path, got %q", GetNode(cv.Doc, "r1").Str("type"))
	}

	// update_document multi-field + undo + empty error
	h := NewHistory(base.Doc)
	if _, err := h.Apply([]any{
		jsonv.NewObject("op", "update_document",
			"name", "Updated",
			"assets", jsonv.NewObject("logo", "data:image/png;base64,iVBORw0KGgo="),
			"designSystem", jsonv.NewObject("pages", []any{"p1"}),
		),
	}, "agent", "meta"); err != nil {
		t.Fatal(err)
	}
	if h.Doc().Str("name") != "Updated" || h.Doc().Obj("assets").Str("logo") == "" {
		t.Fatalf("update_document did not apply all fields")
	}
	if _, ok, err := h.Undo(); err != nil || !ok {
		t.Fatalf("undo failed: %v", err)
	}
	if h.Doc().Str("name") != "u" || h.Doc().Obj("assets") != nil {
		t.Fatalf("undo did not revert update_document")
	}
	if _, err := ApplyOps(base.Doc, []any{jsonv.NewObject("op", "update_document")}); err == nil {
		t.Fatalf("expected empty update_document to fail")
	}

	// bulk update, reveal all, bulk delete with ignoreMissing
	bk, err := ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "update", "ids", []any{"r1", "r2"}, "props", jsonv.NewObject("opacity", 0.5)),
		jsonv.NewObject("op", "reveal", "kind", "all"),
		jsonv.NewObject("op", "delete", "ids", []any{"r3", "missing"}, "ignoreMissing", true),
	})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(bk.Doc, "r1").Num("opacity") != 0.5 || !GetNode(bk.Doc, "r1").Bool("visible") || GetNode(bk.Doc, "r2").Bool("locked") || GetNode(bk.Doc, "r3") != nil {
		t.Fatalf("bulk update/reveal/delete did not produce expected state")
	}
}

func TestSymbolicRefsAndHistoryResolution(t *testing.T) {
	h := NewHistory(CreateDocument("refs", "d"))
	res, err := h.Apply([]any{
		jsonv.NewObject("op", "create", "ref", "card", "node", jsonv.NewObject(
			"type", "frame", "width", 300.0, "height", 200.0,
			"children", []any{
				jsonv.NewObject("type", "rect", "ref", "box", "x", 10.0, "y", 10.0, "width", 40.0, "height", 40.0),
			},
		)),
		jsonv.NewObject("op", "create", "ref", "lbl", "parentId", "$ref:card", "node", jsonv.NewObject("type", "text", "x", 60.0, "y", 10.0, "text", "Hi")),
		jsonv.NewObject("op", "update", "ids", []any{"$ref:box", "$ref:lbl"}, "props", jsonv.NewObject("opacity", 0.7)),
		jsonv.NewObject("op", "create", "ref", "conn", "parentId", "$ref:card", "node", jsonv.NewObject(
			"type", "connector",
			"from", jsonv.NewObject("nodeId", "$ref:box"),
			"to", jsonv.NewObject("nodeId", "$ref:lbl"),
		)),
		jsonv.NewObject("op", "group", "ref", "grp", "ids", []any{"$ref:box", "$ref:lbl"}),
	}, "agent", "build")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Refs) != 5 {
		t.Fatalf("expected 5 refs, got %v", res.Refs)
	}
	if GetNode(h.Doc(), res.Refs["grp"]).Str("type") != "group" {
		t.Fatalf("expected grp to be created")
	}
	// History entry should store resolved concrete IDs
	stored := jsonv.Stringify(h.Entries()[0].Ops, "")
	if strings.Contains(stored, "$ref:") {
		t.Fatalf("expected resolved ops in history, found $ref: in %s", stored)
	}
	if _, ok, err := h.Undo(); err != nil || !ok {
		t.Fatalf("undo failed: %v", err)
	}
	if Nodes(h.Doc()).Len() != 0 {
		t.Fatalf("expected empty doc after undo")
	}
	if _, ok, err := h.Redo(); err != nil || !ok {
		t.Fatalf("redo failed: %v", err)
	}
	if GetNode(h.Doc(), res.Refs["grp"]) == nil {
		t.Fatalf("expected grp restored after redo")
	}

	// Unresolved ref returns structured OpError with suggestion
	_, err = ApplyOps(CreateDocument("e", "d"), []any{
		jsonv.NewObject("op", "create", "ref", "first", "node", jsonv.NewObject("type", "rect", "width", 10.0, "height", 10.0)),
		jsonv.NewObject("op", "update", "id", "$ref:missing", "props", jsonv.NewObject("opacity", 0.5)),
	})
	oe, ok := errors.AsType[*OpError](err)
	if !ok || oe.Index != 1 || oe.Code != "unresolved_ref" || !strings.Contains(oe.Suggestion, "first") {
		t.Fatalf("unexpected unresolved_ref error: %#v", err)
	}
}

func TestStructuredErrorsHintsAttributionAndMultiError(t *testing.T) {
	doc := CreateDocument("h", "d")
	// Field hint: cornerRadius -> radius
	_, err := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "width", 10.0, "height", 10.0, "cornerRadius", 8.0)),
	})
	oe, ok := errors.AsType[*OpError](err)
	if !ok || oe.Code != "unknown_field" || oe.Field != "cornerRadius" || !strings.Contains(oe.Suggestion, "radius") {
		t.Fatalf("expected cornerRadius hint, got %#v", err)
	}

	// Post-tx attribution via lastOpByNode
	base, _ := ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "ok", "width", 10.0, "height", 10.0)),
	})
	_, err = ApplyOps(base.Doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "image", "id", "badImg", "width", 20.0, "height", 20.0, "src", "$missing")),
		jsonv.NewObject("op", "update", "id", "ok", "props", jsonv.NewObject("opacity", 0.5)),
	})
	oe, ok = errors.AsType[*OpError](err)
	if !ok || oe.Index != 0 || oe.Code != "web_semantics" {
		t.Fatalf("expected op[0] web_semantics attribution, got %#v", err)
	}

	// Multi-error schema collection capped at MaxCollectedErrors
	bad := make([]any, MaxCollectedErrors+5)
	for i := range bad {
		bad[i] = jsonv.NewObject("op", "bogus")
	}
	_, err = ApplyOps(doc, bad)
	oe, ok = errors.AsType[*OpError](err)
	if !ok || len(oe.Details()) != MaxCollectedErrors {
		t.Fatalf("expected %d collected errors, got %#v", MaxCollectedErrors, err)
	}
}

func TestDryRunBestEffortCOWAndCaps(t *testing.T) {
	SetStrictOwnership(true)
	defer SetStrictOwnership(false)
	beforeFB := OwnershipFallbacks()

	h := NewHistory(CreateDocument("cow", "d"))
	if _, err := h.Apply([]any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "r1", "width", 20.0, "height", 20.0)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "r2", "width", 20.0, "height", 20.0)),
	}, "agent", "seed"); err != nil {
		t.Fatal(err)
	}

	// DryRun against frozen COW doc leaves doc and history untouched
	dry, err := h.ApplyBatchWithOptions([]any{
		jsonv.NewObject("op", "update", "id", "r1", "props", jsonv.NewObject("opacity", 0.2)),
	}, "agent", "dry", "", ApplyOpsOptions{DryRun: true})
	if err != nil {
		t.Fatal(err)
	}
	if GetNode(dry.Doc, "r1").Num("opacity") != 0.2 || GetNode(h.Doc(), "r1").Num("opacity") == 0.2 {
		t.Fatalf("dryRun mutated history doc or failed to preview")
	}
	if len(h.Entries()) != 1 {
		t.Fatalf("dryRun pushed to undo stack")
	}

	// BestEffort against frozen COW doc rolls back failed op and commits valid ops as 1 undo step
	be, err := h.ApplyBatchWithOptions([]any{
		jsonv.NewObject("op", "create", "ref", "n", "node", jsonv.NewObject("type", "rect", "id", "r3", "width", 10.0, "height", 10.0)),
		jsonv.NewObject("op", "update", "id", "missing", "props", jsonv.NewObject("opacity", 0.5)),
		jsonv.NewObject("op", "update", "id", "$ref:n", "props", jsonv.NewObject("fill", "#abcdef")),
	}, "agent", "be", "", ApplyOpsOptions{Mode: "best_effort"})
	if err != nil {
		t.Fatal(err)
	}
	if be.Succeeded != 2 || len(be.Failed) != 1 || be.Failed[0].OpIndex != 1 {
		t.Fatalf("unexpected best_effort result: succeeded=%d failed=%v", be.Succeeded, be.Failed)
	}
	if GetNode(h.Doc(), "r3").Str("fill") != "#abcdef" {
		t.Fatalf("expected r3 fill #abcdef")
	}
	if OwnershipFallbacks() != beforeFB {
		t.Fatalf("expected zero COW ownership fallbacks")
	}

	// Scoped fast path with bulk update { ids } even when EnforceLimits is true
	if _, err := h.ApplyBatchWithOptions([]any{
		jsonv.NewObject("op", "update", "ids", []any{"r1", "r2"}, "props", jsonv.NewObject("opacity", 0.6)),
	}, "agent", "scoped-bulk", "", ApplyOpsOptions{EnforceLimits: true}); err != nil {
		t.Fatal(err)
	}
	touched, scoped := h.LastTouched()
	if !scoped || len(touched) != 2 {
		t.Fatalf("expected ApplyScoped fast path for bulk update, got scoped=%v touched=%v", scoped, touched)
	}

	// Footprint per-field keys for update_document (selective undo works!)
	if _, err := h.Apply([]any{jsonv.NewObject("op", "update_document", "name", "TitleA")}, "a1", "rename"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Apply([]any{jsonv.NewObject("op", "update_document", "assets", jsonv.NewObject("pic", "data:image/png;base64,iVBORw0KGgo="))}, "a2", "asset"); err != nil {
		t.Fatal(err)
	}
	out, err := h.UndoOwn("a1")
	if err != nil || !out.Done {
		t.Fatalf("expected non-conflicting selective undo for update_document name vs assets, got err=%v done=%v", err, out.Done)
	}
	if h.Doc().Str("name") != "cow" || h.Doc().Obj("assets").Str("pic") == "" {
		t.Fatalf("selective undo state mismatch")
	}

	// Caps enforced when EnforceLimits is true; internal ApplyOps remains unbounded
	tooMany := make([]any, MaxOps+1)
	for i := range tooMany {
		tooMany[i] = jsonv.NewObject("op", "update_document", "name", "x")
	}
	if _, err := ApplyOpsWithOptions(h.Doc(), tooMany, ApplyOpsOptions{EnforceLimits: true}); err == nil {
		t.Fatalf("expected MaxOps cap error when EnforceLimits is true")
	}
	if _, err := ApplyOps(h.Doc(), tooMany); err != nil {
		t.Fatalf("expected default ApplyOps to remain unbounded for internal callers, got %v", err)
	}
}
