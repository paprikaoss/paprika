package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/contract"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestMCPErgonomicsSlice2(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "erg.db"), OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	m := NewMCP(store, "agent:test", nil)
	ctx := context.Background()

	call := func(name string, rawArgs string) *jsonv.Object {
		t.Helper()
		var args *jsonv.Object
		if rawArgs != "" {
			v, err := jsonv.Parse([]byte(rawArgs))
			if err != nil {
				t.Fatalf("parse args for %s: %v", name, err)
			}
			args = v.(*jsonv.Object)
		} else {
			args = jsonv.NewObject()
		}
		res := m.CallTool(ctx, name, args, true)
		if res.Bool("isError") {
			t.Fatalf("%s failed: %s", name, callTextJoin(res))
		}
		return res
	}

	// PAP-A-028: token ordering advice in both EN and pt-BR guides and set_tokens tool description.
	if !strings.Contains(DesignGuide, "semantic tokens first") || !strings.Contains(contract.GuidePtBR, "tokens semânticos primeiro") {
		t.Fatalf("expected token ordering guidance in EN and pt-BR design guides")
	}

	// Seed two parent frames with children + a stretched path + a low-contrast text.
	call("create_nodes", `{"nodes":[
		{"type":"frame","id":"boxA","name":"Box A","x":0,"y":0,"width":200,"height":120,"fill":"#ffffff","children":[
			{"type":"rect","id":"a1","x":10,"y":10,"width":40,"height":40,"fill":"#111111"},
			{"type":"rect","id":"a2","x":60,"y":10,"width":40,"height":40,"fill":"#222222"},
			{"type":"rect","id":"a3","x":110,"y":10,"width":40,"height":40,"fill":"#333333"}
		]},
		{"type":"frame","id":"boxB","name":"Box B","x":240,"y":0,"width":200,"height":120,"fill":"#ffffff","children":[
			{"type":"text","id":"lowc","x":10,"y":10,"text":"Muted","color":"#dddddd","fontSize":14}
		]},
		{"type":"path","id":"stretchPath","name":"Stretched","x":0,"y":160,"width":180,"height":60,"viewBox":[0,0,100,100],"preserveAspectRatio":"none","d":"M0 0H100V100H0Z","fill":"#2563eb"}
	]}`)

	// PAP-A-030: move_nodes returns updated child order for both old and new parents.
	mvRes := call("move_nodes", `{"moves":[{"id":"a1","parentId":"boxB","index":0}]}`)
	mvSC := mvRes.Obj("structuredContent")
	mvParents := mvSC.Arr("parents")
	if len(mvParents) != 2 {
		t.Fatalf("move_nodes expected 2 affected parents, got %d: %s", len(mvParents), jsonv.Stringify(mvSC, ""))
	}
	if p0 := mvParents[0].(*jsonv.Object); p0.Str("parentId") != "boxA" || strings.Join(p0.Strings("children"), ",") != "a2,a3" {
		t.Fatalf("unexpected boxA children after move: %s", jsonv.Stringify(p0, ""))
	}
	if p1 := mvParents[1].(*jsonv.Object); p1.Str("parentId") != "boxB" || strings.Join(p1.Strings("children"), ",") != "a1,lowc" {
		t.Fatalf("unexpected boxB children after move: %s", jsonv.Stringify(p1, ""))
	}

	// PAP-A-030: group_nodes (group + ungroup) returns updated child order of affected parents.
	grpRes := call("group_nodes", `{"action":"group","ids":["a2","a3"],"id":"g1","name":"Pair"}`)
	grpParents := grpRes.Obj("structuredContent").Arr("parents")
	if len(grpParents) != 2 {
		t.Fatalf("group_nodes group expected 2 parents (boxA + g1), got %d", len(grpParents))
	}
	if p0 := grpParents[0].(*jsonv.Object); p0.Str("parentId") != "boxA" || strings.Join(p0.Strings("children"), ",") != "g1" {
		t.Fatalf("unexpected boxA children after group: %s", jsonv.Stringify(p0, ""))
	}
	if p1 := grpParents[1].(*jsonv.Object); p1.Str("parentId") != "g1" || strings.Join(p1.Strings("children"), ",") != "a2,a3" {
		t.Fatalf("unexpected g1 children after group: %s", jsonv.Stringify(p1, ""))
	}

	ungrpRes := call("group_nodes", `{"action":"ungroup","ids":["g1"]}`)
	ungrpParents := ungrpRes.Obj("structuredContent").Arr("parents")
	if len(ungrpParents) != 1 {
		t.Fatalf("group_nodes ungroup expected 1 parent (boxA), got %d", len(ungrpParents))
	}
	if p0 := ungrpParents[0].(*jsonv.Object); p0.Str("parentId") != "boxA" || strings.Join(p0.Strings("children"), ",") != "a2,a3" {
		t.Fatalf("unexpected boxA children after ungroup: %s", jsonv.Stringify(p0, ""))
	}

	// PAP-A-050: lint_design includes ignoreHint mentioning lintIgnore for each fired rule.
	lintRes := call("lint_design", `{"rootId":"boxB"}`)
	groups := lintRes.Obj("structuredContent").Arr("groups")
	foundContrastHint := false
	for _, g := range groups {
		goObj := g.(*jsonv.Object)
		if goObj.Str("rule") == "contrast" {
			hint := goObj.Str("ignoreHint")
			if strings.Contains(hint, `lintIgnore: ["contrast"]`) {
				foundContrastHint = true
			}
		}
	}
	if !foundContrastHint {
		t.Fatalf("expected contrast group to include lintIgnore ignoreHint: %s", jsonv.Stringify(lintRes.Obj("structuredContent"), ""))
	}

	// PAP-A-045 + PAP-A-048: stretched path emits preserveAspectRatio="none" in SVG AND export_image puts SVG in structuredContent.svg.
	svgRes := call("export_image", `{"rootId":"stretchPath","format":"svg"}`)
	svgSC := svgRes.Obj("structuredContent")
	svgText := svgRes.Arr("content")[0].(*jsonv.Object).Str("text")
	if svgSC.Str("svg") == "" || svgSC.Str("svg") != svgText {
		t.Fatalf("expected structuredContent.svg to match text SVG")
	}
	if !strings.Contains(svgSC.Str("svg"), `preserveAspectRatio="none"`) {
		t.Fatalf("expected preserveAspectRatio=\"none\" in exported SVG: %s", svgSC.Str("svg"))
	}
	outlineRes := call("get_document_outline", `{}`)
	if !strings.Contains(outlineRes.Arr("content")[0].(*jsonv.Object).Str("text"), "preserveAspectRatio=none") {
		t.Fatalf("expected outline to show preserveAspectRatio=none")
	}

	// PAP-A-046: export_image contact sheet grid for both PNG and SVG.
	gridPNG := call("export_image", `{"rootIds":["boxA","boxB"],"layout":"grid","columns":2,"gap":16,"background":"#f4f4f5","format":"png"}`)
	gridPNGSC := gridPNG.Obj("structuredContent")
	if len(gridPNGSC.Arr("items")) != 2 || gridPNGSC.Num("width") < 400 {
		t.Fatalf("unexpected PNG grid result: %s", jsonv.Stringify(gridPNGSC, ""))
	}
	gridSVG := call("export_image", `{"rootIds":["boxA","boxB"],"layout":"grid","columns":2,"gap":16,"format":"svg"}`)
	gridSVGSC := gridSVG.Obj("structuredContent")
	if len(gridSVGSC.Arr("items")) != 2 || !strings.HasPrefix(gridSVGSC.Str("svg"), "<svg ") {
		t.Fatalf("unexpected SVG grid result: %s", jsonv.Stringify(gridSVGSC, ""))
	}
	if bad := m.CallTool(ctx, "export_image", jsonv.NewObject("rootId", "boxA", "rootIds", []any{"boxA", "boxB"}), true); !bad.Bool("isError") {
		t.Fatalf("expected error when both rootId and rootIds are passed")
	}

	// PAP-A-043: set_workspace_cover fit:"contain" produces a 2:1 PNG cover without cropping.
	rawImg := image.NewNRGBA(image.Rect(0, 0, 320, 180))
	draw.Draw(rawImg, rawImg.Bounds(), image.NewUniform(color.NRGBA{R: 10, G: 20, B: 30, A: 255}), image.Point{}, draw.Src)
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, rawImg); err != nil {
		t.Fatal(err)
	}
	wsID := store.Doc().Str("id")
	call("set_workspace_cover", `{"id":"`+wsID+`","image":"`+base64.StdEncoding.EncodeToString(pngBuf.Bytes())+`","fit":"contain","background":"#ffffff"}`)
	coverBytes, _, err := store.Cover(wsID)
	if err != nil {
		t.Fatalf("read cover: %v", err)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(coverBytes))
	if err != nil {
		t.Fatalf("decode stored cover: %v", err)
	}
	if cfg.Width != 360 || cfg.Height != 180 {
		t.Fatalf("expected 360×180 (2:1) contained cover, got %d×%d", cfg.Width, cfg.Height)
	}
}
