package core

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func sortedKeys(m map[string]bool) string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return strings.Join(out, ",")
}

func goldenStrings(a []any) string {
	out := make([]string, len(a))
	for i, v := range a {
		out[i], _ = v.(string)
	}
	return strings.Join(out, ",")
}

func TestGoldenDisplayLists(t *testing.T) {
	g := loadGolden(t)
	if !g.Has("displayLists") {
		t.Fatal("displayLists fixture missing — run pnpm go:golden")
	}
	views := map[string]string{}
	for _, v := range g.Arr("views") {
		o := v.(*jsonv.Object)
		views[o.Str("name")] = o.Str("doc")
	}
	for _, v := range g.Arr("displayLists") {
		c := v.(*jsonv.Object)
		label := c.Str("name")
		var d *Document
		if label != "" {
			d = mustDoc(t, views[label])
		} else {
			label = c.Str("fixture")
			raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "e2e", "fixtures", label))
			if err != nil {
				t.Fatal(err)
			}
			d = mustDoc(t, string(raw))
		}
		for _, pv := range c.Arr("pages") {
			p := pv.(*jsonv.Object)
			name := label + "/" + p.Str("pageId")
			boxes, err := Layout(d, LayoutOptions{RootID: p.Str("pageId")})
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			got := BuildDisplayList(d, boxes, p.Str("pageId"), DisplayListOptions{})
			if got.Count != int(p.Num("count")) {
				t.Errorf("%s count: got %d want %v", name, got.Count, p.Num("count"))
			}
			var want []string
			if s := p.Str("data"); s != "" {
				want = strings.Split(s, " ")
			}
			if len(want) != len(got.Data) {
				t.Errorf("%s data length: got %d want %d", name, len(got.Data), len(want))
			} else {
				for i, w := range want {
					f, _ := strconv.ParseFloat(w, 64)
					if diff := math.Abs(float64(got.Data[i]) - f); diff > 1e-4*math.Max(1, math.Abs(f)) {
						t.Errorf("%s data[%d] (item %d field %d): got %v want %v", name, i, i/DisplayStride, i%DisplayStride, got.Data[i], f)
						break
					}
				}
			}
			eq(t, name+" paths", got.Paths, p.Str("paths"))
			eq(t, name+" texts", got.Texts, p.Str("texts"))
			eq(t, name+" gradients", got.Gradients, p.Str("gradients"))
			var shas []string
			for _, src := range got.Images {
				sum := sha256.Sum256([]byte(src))
				shas = append(shas, hex.EncodeToString(sum[:]))
			}
			eq(t, name+" images", strings.Join(shas, ","), goldenStrings(p.Arr("images")))
			eq(t, name+" painted", sortedKeys(got.Painted), goldenStrings(p.Arr("painted")))
			eq(t, name+" domPainted", sortedKeys(got.DOMPainted), goldenStrings(p.Arr("domPainted")))
		}
	}
}

func TestDisplayListTextOptions(t *testing.T) {
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "text", "id", "t1", "x", 0.0, "y", 0.0, "width", "hug", "height", "hug", "text", "Hi", "fontSize", 16.0))})
	if err != nil {
		t.Fatal(err)
	}
	d := r.Doc
	boxes, err := Layout(d, LayoutOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if l := BuildDisplayList(d, boxes, "", DisplayListOptions{}); l.Count != 1 || !l.Painted["t1"] || l.Texts == "" {
		t.Fatalf("text not painted: %+v", l)
	}
	if l := BuildDisplayList(d, boxes, "", DisplayListOptions{NoText: true}); l.Count != 0 || l.Painted["t1"] {
		t.Fatalf("NoText still painted: %+v", l)
	}
	if l := BuildDisplayList(d, boxes, "", DisplayListOptions{Hidden: map[string]bool{"t1": true}}); l.Count != 0 {
		t.Fatalf("hidden text painted: %+v", l)
	}
}

func TestTextGlyphRunRoundsOnTheDeviceGrid(t *testing.T) {
	n := jsonv.NewObject("type", "text", "id", "t1", "text", "Hi", "fontSize", 13.0, "lineHeight", 1.5)
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{jsonv.NewObject("op", "create", "node", n)})
	if err != nil {
		t.Fatal(err)
	}
	node := GetNode(r.Doc, "t1")
	for _, c := range []struct{ scale, want float64 }{{1, 14}, {2, 14.5}} {
		if got := TextGlyphRunOf(r.Doc, node, 100, c.scale).Lines[0].Baseline; got != c.want {
			t.Fatalf("scale %v: baseline %v, want %v", c.scale, got, c.want)
		}
	}
}

func TestDisplayListGeometricTextMatchesChromium(t *testing.T) {
	firstBaseline := func(text string, fontSize, lineHeight, boxY, scale float64) []float64 {
		n := jsonv.NewObject("type", "text", "id", "t1", "text", text, "fontSize", fontSize, "lineHeight", lineHeight, "color", "#000000")
		r, err := ApplyOps(CreateDocument("t", "doc1"), []any{jsonv.NewObject("op", "create", "node", n)})
		if err != nil {
			t.Fatal(err)
		}
		l := BuildDisplayList(r.Doc, map[string]LayoutBox{"t1": {X: 0, Y: boxY, Width: 200, Height: 120}}, "", DisplayListOptions{DeviceScale: scale, GeometricText: true})
		parts := strings.Split(l.Texts, "|")
		var out []float64
		for _, p := range parts[1:] {
			f, err := strconv.ParseFloat(strings.Split(p, " ")[0], 64)
			if err != nil {
				t.Fatal(err)
			}
			out = append(out, f)
		}
		return out
	}
	for _, scale := range []float64{1, 2} {
		if got := firstBaseline("Hi", 14, 1.4, 0, scale); len(got) != 1 || got[0] != 14 {
			t.Fatalf("scale %v: got %v, want [14]", scale, got)
		}
	}
	if got := firstBaseline("Hi", 14, 1.4, 503.171875, 1); len(got) != 1 || got[0] != 517-503.171875 {
		t.Fatalf("fractional boxY: got %v, want [%v]", got, 517-503.171875)
	}
	got := firstBaseline("A\nB\nC", 16, 1.7, 200.4, 1)
	want := []float64{219, 247, 274}
	if len(got) != len(want) {
		t.Fatalf("multi-line: got %v, want %v", got, want)
	}
	for i, w := range want {
		if math.Round((200.4+got[i])*1e4)/1e4 != w {
			t.Fatalf("line %d: boxY+baseline = %v, want %v", i, 200.4+got[i], w)
		}
	}
}

func TestDisplayListSnapsBoxesAndBorders(t *testing.T) {
	n := jsonv.NewObject("type", "rect", "id", "r", "x", 10.4, "y", 3.6, "width", 20.3, "height", 10.0, "fill", "#ff0000", "stroke", jsonv.NewObject("color", "#000", "width", 0.5))
	r, err := ApplyOps(CreateDocument("t", "doc1"), []any{jsonv.NewObject("op", "create", "node", n)})
	if err != nil {
		t.Fatal(err)
	}
	boxes := map[string]LayoutBox{"r": {X: 10.4, Y: 3.6, Width: 20.3, Height: 10}}
	for _, c := range []struct {
		scale float64
		want  [5]float64
	}{{1, [5]float64{10, 4, 21, 10, 1}}, {2, [5]float64{10.5, 3.5, 20, 10, 0.5}}} {
		l := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{DeviceScale: c.scale})
		got := [5]float64{float64(l.Data[1]), float64(l.Data[2]), float64(l.Data[3]), float64(l.Data[4]), float64(l.Data[12])}
		if got != c.want {
			t.Fatalf("scale %v: %v, want %v", c.scale, got, c.want)
		}
	}
}

func TestDisplayListStandaloneDrawsColorFilters(t *testing.T) {
	ops := []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "ellipse", "id", "e", "x", 0.0, "y", 0.0, "width", 40.0, "height", 40.0, "fill", "#ff0000", "backdropFilter", jsonv.NewObject("blur", 4.0))),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "over", "x", 10.0, "y", 10.0, "width", 40.0, "height", 40.0, "fill", "#00ff00")),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "tint", "x", 100.0, "y", 0.0, "width", 40.0, "height", 40.0, "fill", "#0000ff", "filter", jsonv.NewObject("saturate", 2.0, "blur", 2.0))),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "glass", "x", 200.0, "y", 0.0, "width", 40.0, "height", 40.0, "fill", "#0000ff", "backdropFilter", jsonv.NewObject("saturate", 2.0, "blur", 4.0))),
	}
	r, err := ApplyOps(CreateDocument("t", "doc1"), ops)
	if err != nil {
		t.Fatal(err)
	}
	boxes := map[string]LayoutBox{"e": {Width: 40, Height: 40}, "over": {X: 10, Y: 10, Width: 40, Height: 40}, "tint": {X: 100, Width: 40, Height: 40}, "glass": {X: 200, Width: 40, Height: 40}}
	if got := sortedKeys(BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{}).Painted); got != "tint" {
		t.Fatalf("canvas paints %q, want tint", got)
	}
	l := BuildDisplayList(r.Doc, boxes, "", DisplayListOptions{Standalone: true})
	if got := sortedKeys(l.Painted); got != "glass,over,tint" {
		t.Fatalf("standalone paints %q, want glass,over,tint", got)
	}
	if !ColorEffectsDropped(GetNode(r.Doc, "glass")) || ColorEffectsDropped(GetNode(r.Doc, "tint")) || ColorEffectsDropped(GetNode(r.Doc, "over")) {
		t.Fatal("ColorEffectsDropped")
	}
	if rule := StandaloneRule(r.Doc, GetNode(r.Doc, "e")); rule == nil || rule.ID != "backdrop-filter" {
		t.Fatalf("ellipse rule %v", rule)
	}
	found := false
	for i := 0; i < l.Count; i++ {
		if l.Data[i*DisplayStride] == 9 && l.Data[i*DisplayStride+12] == 1 && l.Data[i*DisplayStride+13] == 2 && l.Data[i*DisplayStride+19] == 2 {
			found = true
		}
	}
	if !found {
		t.Fatal("the blur and color filter of the tinted rect are missing")
	}
}
