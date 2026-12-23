package core

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestProceduralShadersAndSurfaceFilters(t *testing.T) {
	m := MeshDataURI([]MeshSamplePoint{
		{X: 0.15, Y: 0.2, Color: ProceduralRGBA{R: 238, G: 74, B: 53, A: 1}},
		{X: 0.85, Y: 0.8, Color: ProceduralRGBA{R: 31, G: 163, B: 181, A: 1}},
	}, 2, 1)
	if !strings.HasPrefix(m, "data:image/png;base64,") {
		t.Fatalf("expected mesh PNG data URI, got %q", m)
	}
	h := HalftoneDataURI(ProceduralRGBA{R: 20, G: 24, B: 38, A: 1}, nil, "diamond", 0.45, 45, 1)
	if !strings.HasPrefix(h, "data:image/png;base64,") {
		t.Fatalf("expected halftone PNG data URI, got %q", h)
	}
	w := WarpDataURI([]ProceduralRGBA{
		{R: 238, G: 74, B: 53, A: 1},
		{R: 31, G: 163, B: 181, A: 1},
	}, "fluid", 0.45, 2, 1, 1)
	if !strings.HasPrefix(w, "data:image/png;base64,") {
		t.Fatalf("expected warp PNG data URI, got %q", w)
	}

	raw, err := jsonv.Parse([]byte(`{
		"format":"paprika/1","id":"ps1","name":"PS","tokens":{"warm":"#ee4a35","cool":"#1fa3b5"},
		"rootIds":["b"],"nodes":{
			"b":{"id":"b","type":"frame","name":"B","parentId":null,"x":0,"y":0,"width":200,"height":120,"children":["r"]},
			"r":{"id":"r","type":"rect","name":"R","parentId":"b","x":10,"y":10,"width":100,"height":80,
				"fills":[
					{"kind":"mesh","points":[{"x":0.1,"y":0.2,"color":"$warm"},{"x":0.9,"y":0.8,"color":"$cool"}]},
					{"kind":"halftone","color":"#ffffff","size":8,"density":0.4,"angle":45,"shape":"dot","opacity":0.5,"blendMode":"overlay"},
					{"kind":"warp","colors":["$warm","$cool"],"style":"wave","amplitude":0.4,"frequency":2,"seed":2,"opacity":0.5}
				],
				"filter":{"texture":0.4,"glass":0.5,"distortion":0.2}
			}
		}
	}`))
	if err != nil {
		t.Fatal(err)
	}
	doc, err := ParseDocument(raw)
	if err != nil {
		t.Fatalf("ParseDocument failed: %v", err)
	}
	defs := ShaderFilterDefs(doc, "b")
	if !strings.Contains(defs, `id="paprika-fx-t40-g50-d20"`) || !strings.Contains(defs, "feDisplacementMap") || !strings.Contains(defs, "feDiffuseLighting") {
		t.Fatalf("unexpected ShaderFilterDefs: %s", defs)
	}
	rNode := GetNode(doc, "r")
	if WASMPaintable(doc, rNode) {
		t.Fatal("expected node with procedural fills & shader filter to fall back to DOM")
	}
	boxes, err := Layout(doc, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	dl := BuildDisplayList(doc, boxes, "", DisplayListOptions{Standalone: true})
	if len(dl.Images) < 3 {
		t.Fatalf("expected >= 3 procedural PNG image layers in standalone DisplayList, got %d", len(dl.Images))
	}
}
