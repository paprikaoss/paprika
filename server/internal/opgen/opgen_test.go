package opgen_test

import (
	"math/rand"
	"slices"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/opgen"
)

func parseSeedOps(t *testing.T, raw string) []any {
	t.Helper()
	v, err := jsonv.Parse([]byte(raw))
	if err != nil {
		t.Fatalf("seed JSON failed to parse: %v", err)
	}
	ops, ok := v.([]any)
	if !ok {
		t.Fatalf("seed JSON root = %T, want []any", v)
	}
	if len(ops) == 0 {
		t.Fatal("seed JSON is empty")
	}
	return ops
}

func applySeed(t *testing.T, raw string) *core.Document {
	t.Helper()
	ops := parseSeedOps(t, raw)
	res, err := core.ApplyOps(core.CreateDocument("doc", "Seed"), ops)
	if err != nil {
		t.Fatalf("core.ApplyOps(seed) failed: %v", err)
	}
	return res.Doc
}

func TestSeedsParseAndApplyCleanly(t *testing.T) {
	tests := []struct {
		name        string
		seed        string
		wantNodes   []string
		absentNodes []string
		check       func(t *testing.T, doc *core.Document)
	}{
		{
			name: "Seed",
			seed: opgen.Seed,
			wantNodes: []string{
				"pg", "pg2", "card", "t1", "r1", "img", "inner", "e1", "t2",
				"free", "pin1", "pin2", "hugf", "h1", "h2", "g1", "ga", "gb",
				"pa", "pb", "c1", "btn", "lbl", "icon", "gem", "i1", "i2",
				"outerc", "nest", "o1", "wcomp", "wa", "wb", "wc", "w1", "root",
			},
			absentNodes: []string{"gcomp", "gi", "wg", "wh"},
			check: func(t *testing.T, doc *core.Document) {
				h2 := core.Nodes(doc).Obj("h2")
				if h2 == nil {
					t.Fatal("missing node h2")
				}
				c := h2.Obj("constraints")
				if c == nil || c.Str("horizontal") != "right" {
					t.Fatalf("h2.constraints = %v, want horizontal=right", c)
				}
				tokens := doc.Obj("tokens")
				if tokens == nil || tokens.Str("brand") != "#c43d27" {
					t.Fatalf("tokens = %v, want brand=#c43d27", tokens)
				}
				assets := doc.Obj("assets")
				if assets == nil || !strings.HasPrefix(assets.Str("logo"), "data:image/png;base64,") {
					t.Fatalf("assets = %v, want logo data URI", assets)
				}
			},
		},
		{
			name: "PlainSeed",
			seed: opgen.PlainSeed(),
			wantNodes: []string{
				"pg", "pg2", "card", "hugf", "h1", "h2", "btn", "i1", "i2", "outerc", "o1", "root",
			},
			absentNodes: []string{"wcomp", "wa", "wb", "wc", "w1", "gcomp", "gi"},
			check: func(t *testing.T, doc *core.Document) {
				h2 := core.Nodes(doc).Obj("h2")
				if h2 == nil {
					t.Fatal("missing node h2")
				}
				if h2.Str("layoutPositioning") != "absolute" {
					t.Fatalf("h2.layoutPositioning = %q, want absolute", h2.Str("layoutPositioning"))
				}
				if h2.Has("constraints") {
					t.Fatalf("PlainSeed should strip h2 constraints, got %v", h2.Obj("constraints"))
				}
			},
		},
		{
			name: "LaggingSeed",
			seed: opgen.LaggingSeed(),
			wantNodes: []string{
				"pg", "pg2", "wcomp", "wg", "wa", "wh", "wb", "wc", "w1",
				"gcomp", "gg", "gx", "gy", "gi", "root",
			},
			check: func(t *testing.T, doc *core.Document) {
				nodes := core.Nodes(doc)
				wg := nodes.Obj("wg")
				if wg == nil || wg.Str("type") != "group" {
					t.Fatalf("wg = %v, want group inside wcomp", wg)
				}
				if wa := nodes.Obj("wa"); wa == nil || wa.Str("parentId") != "wg" {
					t.Fatalf("wa.parentId = %q, want wg", wa.Str("parentId"))
				}
				if wh := nodes.Obj("wh"); wh == nil || wh.Str("parentId") != "wg" {
					t.Fatalf("wh.parentId = %q, want wg", wh.Str("parentId"))
				}
				if gi := nodes.Obj("gi"); gi == nil || gi.Str("instanceOf") != "gcomp" || gi.Str("parentId") != "pg2" {
					t.Fatalf("gi = %v, want instanceOf=gcomp under pg2", gi)
				}
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			doc := applySeed(t, tc.seed)
			nodes := core.Nodes(doc)
			for _, id := range tc.wantNodes {
				if !nodes.Has(id) {
					t.Errorf("expected node %q to exist in %s doc", id, tc.name)
				}
			}
			for _, id := range tc.absentNodes {
				if nodes.Has(id) {
					t.Errorf("expected node %q to be absent from %s doc", id, tc.name)
				}
			}
			if tc.check != nil {
				tc.check(t, doc)
			}
		})
	}
}

func TestOpsEmptyAndNilDocuments(t *testing.T) {
	tests := []struct {
		name string
		doc  *jsonv.Object
	}{
		{name: "nil doc", doc: nil},
		{name: "missing nodes field", doc: jsonv.NewObject()},
		{name: "empty nodes map", doc: jsonv.NewObject("nodes", jsonv.NewObject())},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rng := rand.New(rand.NewSource(42))
			serial := 10
			ops := opgen.Ops(rng, tc.doc, &serial)
			if len(ops) != 0 {
				t.Fatalf("got %d ops, want 0: %v", len(ops), ops)
			}
			if serial != 10 {
				t.Fatalf("serial mutated to %d, want 10", serial)
			}
		})
	}
}

func TestOpsDeterministicAndDoesNotMutateDoc(t *testing.T) {
	doc := applySeed(t, opgen.Seed)
	before := jsonv.Stringify(doc, "")

	const seed = int64(1337)
	run := func() (string, int) {
		rng := rand.New(rand.NewSource(seed))
		serial := 0
		var batches []any
		for range 50 {
			batches = append(batches, opgen.Ops(rng, doc, &serial))
		}
		return jsonv.Stringify(batches, ""), serial
	}

	out1, ser1 := run()
	out2, ser2 := run()
	if out1 != out2 {
		t.Fatal("Ops produced different output for identical RNG seed, doc, and serial")
	}
	if ser1 != ser2 {
		t.Fatalf("final serial mismatch: %d vs %d", ser1, ser2)
	}
	if ser1 == 0 {
		t.Fatal("expected serial to advance across 50 batches")
	}
	if after := jsonv.Stringify(doc, ""); after != before {
		t.Fatal("Ops mutated input document")
	}
}

func TestOpsCoverageAcrossAllOpTypesNodesAndProps(t *testing.T) {
	doc := applySeed(t, opgen.Seed)
	rng := rand.New(rand.NewSource(99))
	serial := 0

	seenOps := map[string]int{}
	seenCreateNodeKinds := map[string]int{}
	seenUpdateProps := map[string]int{}
	seenCreateWithIndex := false
	seenCreateNilParent := false
	seenMoveWithIndex := false
	seenSetTokensDark := false
	seenGhostRef := false
	seenFreshIDs := map[string]bool{}

	for range 2500 {
		prevSerial := serial
		ops := opgen.Ops(rng, doc, &serial)
		if len(ops) < 1 || len(ops) > 3 {
			t.Fatalf("batch len = %d, want in [1, 3]", len(ops))
		}
		if serial < prevSerial {
			t.Fatalf("serial decreased from %d to %d", prevSerial, serial)
		}
		for _, raw := range ops {
			op, ok := raw.(*jsonv.Object)
			if !ok {
				t.Fatalf("op = %T, want *jsonv.Object", raw)
			}
			kind := op.Str("op")
			seenOps[kind]++

			if strings.Contains(jsonv.Stringify(op, ""), `"ghost"`) {
				seenGhostRef = true
			}

			switch kind {
			case "create":
				if op.Has("index") {
					seenCreateWithIndex = true
				}
				if p, _ := op.Get("parentId"); p == nil {
					seenCreateNilParent = true
				}
				node := op.Obj("node")
				if node == nil {
					t.Fatal("create op missing node object")
				}
				id := node.Str("id")
				if !strings.HasPrefix(id, "w") {
					t.Fatalf("create node id = %q, want w<serial>", id)
				}
				if seenFreshIDs[id] {
					t.Fatalf("duplicate fresh id %q", id)
				}
				seenFreshIDs[id] = true

				nodeKind := node.Str("type")
				switch {
				case node.Str("instanceOf") != "":
					nodeKind = "instance"
				case node.Bool("component"):
					nodeKind = "component"
				}
				seenCreateNodeKinds[nodeKind]++
			case "update":
				pr := op.Obj("props")
				if pr == nil || pr.Len() == 0 {
					t.Fatalf("update op missing props: %s", jsonv.Stringify(op, ""))
				}
				for _, k := range pr.Keys() {
					seenUpdateProps[k]++
				}
			case "move":
				if op.Has("index") {
					seenMoveWithIndex = true
				}
			case "set_tokens":
				if op.Str("mode") == "dark" {
					seenSetTokensDark = true
				}
			}
		}
	}

	wantOps := []string{
		"create", "update", "delete", "move", "set_tokens", "rename_document",
		"group", "ungroup", "add_page", "detach", "detach_tokens", "combine_paths",
		"align", "distribute", "wrap", "reveal", "convert_to_path", "set_assets",
		"convert_to_frame", "convert_to_shape", "restore",
	}
	for _, op := range wantOps {
		if seenOps[op] == 0 {
			t.Errorf("never generated op %q", op)
		}
	}

	wantNodeKinds := []string{
		"frame", "text", "ellipse", "group", "instance", "connector", "component", "path", "rect",
	}
	for _, k := range wantNodeKinds {
		if seenCreateNodeKinds[k] == 0 {
			t.Errorf("never generated create node kind %q", k)
		}
	}

	wantProps := []string{
		"opacity", "text", "width", "height", "x", "y", "fill", "radius", "layout",
		"visible", "mode", "rotation", "name", "constraints", "minWidth", "src", "d",
		"index", "propValues", "scale", "slots", "from", "bogus",
	}
	for _, p := range wantProps {
		if seenUpdateProps[p] == 0 {
			t.Errorf("never generated update prop %q", p)
		}
	}

	if !seenCreateWithIndex {
		t.Error("never generated create op with index")
	}
	if !seenCreateNilParent {
		t.Error("never generated create op with nil parentId")
	}
	if !seenMoveWithIndex {
		t.Error("never generated move op with index")
	}
	if !seenSetTokensDark {
		t.Error("never generated set_tokens op with mode=dark")
	}
	if !seenGhostRef {
		t.Error("never generated ghost node reference")
	}
}

func TestOpsParentSelectionSkipsComponentsInstancesAndMissingTypes(t *testing.T) {
	// Build a minimal doc with:
	// - one component frame ("comp") containing a nested frame ("inside_comp")
	// - one instance frame ("inst")
	// - one plain rect ("only_rect")
	// None of these are eligible parents for pickParent("frame", "page", "group"),
	// and there are no group/path/text/ellipse nodes for pickOf.
	nodes := jsonv.NewObject(
		"comp", jsonv.NewObject("id", "comp", "type", "frame", "component", true),
		"inside_comp", jsonv.NewObject("id", "inside_comp", "type", "frame", "parentId", "comp"),
		"inst", jsonv.NewObject("id", "inst", "type", "frame", "instanceOf", "comp"),
		"only_rect", jsonv.NewObject("id", "only_rect", "type", "rect", "parentId", "comp"),
	)
	doc := jsonv.NewObject("nodes", nodes)

	rng := rand.New(rand.NewSource(7))
	serial := 0
	sawCreateGhostParent := false
	sawUngroupGhost := false
	forbiddenParents := []string{"comp", "inside_comp", "inst", "only_rect"}

	for range 1000 {
		ops := opgen.Ops(rng, doc, &serial)
		for _, raw := range ops {
			op := raw.(*jsonv.Object)
			switch op.Str("op") {
			case "create", "move", "restore":
				if p, ok := op.Get("parentId"); ok && p != nil {
					ps, _ := p.(string)
					if slices.Contains(forbiddenParents, ps) {
						t.Fatalf("%s op picked forbidden parentId %q", op.Str("op"), ps)
					}
					if ps == "ghost" {
						sawCreateGhostParent = true
					}
				}
			case "ungroup":
				if ids := op.Strings("ids"); slices.Contains(ids, "ghost") {
					sawUngroupGhost = true
				}
			}
		}
	}

	if !sawCreateGhostParent {
		t.Error("expected pickParent to fall back to \"ghost\" when no eligible parent exists")
	}
	if !sawUngroupGhost {
		t.Error("expected pickOf(\"group\") to fall back to \"ghost\" when no group exists")
	}
}

func TestOpsBogusUpdateRejectedWithActionableError(t *testing.T) {
	doc := applySeed(t, opgen.Seed)
	nodes := core.Nodes(doc)
	rng := rand.New(rand.NewSource(123))
	serial := 0

	var bogusOp *jsonv.Object
	for range 2000 {
		for _, raw := range opgen.Ops(rng, doc, &serial) {
			op := raw.(*jsonv.Object)
			if op.Str("op") == "update" && op.Obj("props").Has("bogus") && nodes.Has(op.Str("id")) {
				bogusOp = op
				break
			}
		}
		if bogusOp != nil {
			break
		}
	}
	if bogusOp == nil {
		t.Fatal("failed to sample a bogus update op on an existing node")
	}

	_, err := core.ApplyOps(doc, []any{bogusOp})
	if err == nil {
		t.Fatalf("expected bogus update op to be rejected, but ApplyOps succeeded: %s", jsonv.Stringify(bogusOp, ""))
	}
	if !strings.Contains(err.Error(), "unknown") && !strings.Contains(err.Error(), "bogus") {
		t.Fatalf("expected actionable unknown-field error for bogus prop, got: %v", err)
	}
}
