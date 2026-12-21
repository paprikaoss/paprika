package core

import (
	"slices"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func bytesOf(arr []any) []byte {
	out := make([]byte, len(arr))
	for i, v := range arr {
		out[i] = byte(v.(float64))
	}
	return out
}

func intsOf(b []byte) []any {
	out := make([]any, len(b))
	for i, v := range b {
		out[i] = float64(v)
	}
	return out
}

func TestGoldenSpriteCodec(t *testing.T) {
	g := loadGolden(t).Obj("spriteCodec")
	for _, v := range g.Arr("rle") {
		c := v.(*jsonv.Object)
		px, bpp := bytesOf(c.Arr("px")), int(c.Num("bpp"))
		if got := RLEEncode(px, bpp); !slices.Equal(got, bytesOf(c.Arr("packed"))) {
			t.Errorf("rle %v: got %v want %v", c.Arr("px"), got, c.Arr("packed"))
		}
		eq(t, "cel", EncodeCel(px, bpp), c.Str("cel"))
	}
	for _, v := range g.Arr("decode") {
		c := v.(*jsonv.Object)
		got, msg := RLEDecode(bytesOf(c.Arr("data")), int(c.Num("bpp")), int(c.Num("n")))
		var res any = msg
		if msg == "" {
			res = intsOf(got)
		}
		r, _ := c.Get("result")
		eq(t, "decode "+jsonv.Stringify(c.Arr("data"), ""), jsonv.Stringify(res, ""), jsonv.Stringify(r, ""))
	}
	for _, v := range g.Arr("b64") {
		c := v.(*jsonv.Object)
		got, ok := Base64Decode(c.Str("s"))
		var res, again any
		if ok {
			res, again = intsOf(got), Base64Encode(got)
		}
		r, _ := c.Get("result")
		a, _ := c.Get("again")
		eq(t, "b64 "+c.Str("s"), jsonv.Stringify([]any{res, again}, ""), jsonv.Stringify([]any{r, a}, ""))
	}
}

func TestGoldenSpriteRaster(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	for _, v := range g.Arr("spriteRasters") {
		c := v.(*jsonv.Object)
		r, err := SpriteRaster(docs[c.Str("doc")], c.Str("id"), c.Num("frame"))
		label := c.Str("doc") + "/" + c.Str("id") + "/" + jsonv.FormatNumber(c.Num("frame"))
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		want := c.Obj("result")
		got := jsonv.NewObject("width", float64(r.Width), "height", float64(r.Height), "data", intsOf(r.Data))
		eq(t, label, jsonv.Stringify(got, ""), jsonv.Stringify(want, ""))
	}
}

func TestGoldenSpriteOpsUndoRedo(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	seen := 0
	for _, v := range g.Arr("opResults") {
		c := v.(*jsonv.Object)
		label := jsonv.Stringify(c.Arr("ops"), "")
		if !c.Bool("ok") || !strings.Contains(label, `"op":"paint"`) && !strings.Contains(label, `"op":"sprite_frames"`) {
			continue
		}
		seen++
		base := docs[c.Str("doc")]
		r, err := ApplyOps(base, c.Arr("ops"))
		if err != nil {
			t.Fatalf("%s: %v", label, err)
		}
		back, err := ApplyOps(r.Doc, r.Inverse)
		if err != nil {
			t.Fatalf("%s undo: %v", label, err)
		}
		eq(t, "undo "+label, jsonv.Stringify(Nodes(back.Doc), ""), jsonv.Stringify(Nodes(base), ""))
		redo, err := ApplyOps(back.Doc, back.Inverse)
		if err != nil {
			t.Fatalf("%s redo: %v", label, err)
		}
		eq(t, "redo "+label, jsonv.Stringify(Nodes(redo.Doc), ""), jsonv.Stringify(Nodes(r.Doc), ""))
	}
	if seen < 25 {
		t.Fatalf("only %d sprite op cases", seen)
	}
}

func TestGoldenSpriteFrameDoc(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	for _, v := range g.Arr("spriteFrames") {
		c := v.(*jsonv.Object)
		html, _, err := RenderHTML(SpriteFrameDoc(docs["sprites"], int(c.Num("frame"))), RenderOptions{})
		if err != nil {
			t.Fatal(err)
		}
		eq(t, "frame "+jsonv.FormatNumber(c.Num("frame")), html, c.Str("html"))
	}
	for _, v := range g.Arr("riggedFrames") {
		c := v.(*jsonv.Object)
		html, _, err := RenderHTML(SpriteFrameDoc(docs["rigged"], int(c.Num("frame"))), RenderOptions{})
		if err != nil {
			t.Fatal(err)
		}
		eq(t, "rigged frame "+jsonv.FormatNumber(c.Num("frame")), html, c.Str("html"))
	}
}

func TestGoldenSpriteRig(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	rc := g.Obj("spriteRigCases")
	rig := GetNode(docs["rigged"], "puppet").Obj("rig")
	for _, v := range rc.Arr("worldBones") {
		c := v.(*jsonv.Object)
		var f *int
		if fv, _ := c.Get("frame"); fv != nil {
			n := int(fv.(float64))
			f = &n
		}
		gotBones := RigWorldBones(rig, f)
		gotArr := make([]any, len(gotBones))
		for i, b := range gotBones {
			gotArr[i] = b.ToObject()
		}
		eq(t, "worldBones", jsonv.Stringify(gotArr, ""), jsonv.Stringify(c.Arr("bones"), ""))
	}

	bakeAll, err := BakeRigOps(docs["rigged"], "puppet", BakeRigOptions{})
	if err != nil {
		t.Fatal(err)
	}
	wantAll := rc.Obj("bakeAll")
	eq(t, "bakeAll ops", jsonv.Stringify(bakeAll.Ops, ""), jsonv.Stringify(wantAll.Arr("ops"), ""))
	bakedRes, err := ApplyOps(docs["rigged"], bakeAll.Ops)
	if err != nil {
		t.Fatal(err)
	}
	for frame := range 3 {
		liveR, err := SpriteRaster(docs["rigged"], "puppet", float64(frame))
		if err != nil {
			t.Fatal(err)
		}
		bakedR, err := SpriteRaster(bakedRes.Doc, "puppet", float64(frame))
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(liveR.Data, bakedR.Data) {
			t.Fatalf("baked frame %d differs from live raster", frame)
		}
	}
	undone, err := ApplyOps(bakedRes.Doc, bakedRes.Inverse)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "bakeAll undo", jsonv.Stringify(Nodes(undone.Doc), ""), jsonv.Stringify(Nodes(docs["rigged"]), ""))

	keep := true
	bakeSub, err := BakeRigOps(docs["rigged"], "puppet", BakeRigOptions{Frames: []int{1}, KeepRig: &keep})
	if err != nil {
		t.Fatal(err)
	}
	wantSub := rc.Obj("bakeSubset")
	eq(t, "bakeSubset ops", jsonv.Stringify(bakeSub.Ops, ""), jsonv.Stringify(wantSub.Arr("ops"), ""))

	// Slice 4: RotSprite live raster + bake parity + post-processing (orphans, outline, smear).
	rotRig := GetNode(docs["rigged"], "puppet").Obj("rig").Spread()
	rotRig.Set("rotationFilter", "rotsprite")
	rotRes, err := ApplyOps(docs["rigged"], []any{
		jsonv.NewObject("op", "update", "id", "puppet", "props", jsonv.NewObject("rig", rotRig)),
	})
	if err != nil {
		t.Fatal(err)
	}
	rotDoc := rotRes.Doc
	for _, v := range rc.Arr("rotSpriteRasters") {
		c := v.(*jsonv.Object)
		f := c.Num("frame")
		r, err := SpriteRaster(rotDoc, "puppet", f)
		if err != nil {
			t.Fatal(err)
		}
		got := jsonv.NewObject("frame", f, "width", float64(r.Width), "height", float64(r.Height), "data", intsOf(r.Data))
		eq(t, "rotSpriteRaster "+jsonv.FormatNumber(f), jsonv.Stringify(got, ""), jsonv.Stringify(c, ""))
	}
	bakeRot, err := BakeRigOps(rotDoc, "puppet", BakeRigOptions{RotationFilter: "rotsprite"})
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "bakeRotSprite ops", jsonv.Stringify(bakeRot.Ops, ""), jsonv.Stringify(rc.Obj("bakeRotSprite").Arr("ops"), ""))
	bakedRotRes, err := ApplyOps(rotDoc, bakeRot.Ops)
	if err != nil {
		t.Fatal(err)
	}
	for frame := range 3 {
		liveR, err := SpriteRaster(rotDoc, "puppet", float64(frame))
		if err != nil {
			t.Fatal(err)
		}
		bakedR, err := SpriteRaster(bakedRotRes.Doc, "puppet", float64(frame))
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(liveR.Data, bakedR.Data) {
			t.Fatalf("rotsprite baked frame %d differs from live raster", frame)
		}
	}
	bakePost, err := BakeRigOps(rotDoc, "puppet", BakeRigOptions{
		RotationFilter: "rotsprite",
		CleanupOrphans: true,
		PostOutline:    &BakeRigPostOutlineOption{Color: []byte{1}, Connectivity: 4},
		Smear:          []BakeRigSmearOption{{BoneID: "arm", Color: []byte{2}, Thickness: 1, Frames: []int{1, 2}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	wantPost := rc.Obj("bakePostProcess")
	eq(t, "bakePostProcess ops", jsonv.Stringify(bakePost.Ops, ""), jsonv.Stringify(wantPost.Arr("ops"), ""))
	eq(t, "bakePostProcess orphansRemoved", jsonv.FormatNumber(float64(bakePost.OrphansRemoved)), jsonv.FormatNumber(wantPost.Num("orphansRemoved")))
	eq(t, "bakePostProcess outlineLayerId", bakePost.OutlineLayerID, wantPost.Str("outlineLayerId"))
	eq(t, "bakePostProcess smearLayerId", bakePost.SmearLayerID, wantPost.Str("smearLayerId"))
	postApplied, err := ApplyOps(rotDoc, bakePost.Ops)
	if err != nil {
		t.Fatal(err)
	}
	postUndone, err := ApplyOps(postApplied.Doc, postApplied.Inverse)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "bakePostProcess undo", jsonv.Stringify(Nodes(postUndone.Doc), ""), jsonv.Stringify(Nodes(rotDoc), ""))

	for _, v := range rc.Arr("rigOps") {
		c := v.(*jsonv.Object)
		base := docs[c.Str("doc")]
		label := jsonv.Stringify(c.Arr("ops"), "")
		r, err := ApplyOps(base, c.Arr("ops"))
		if !c.Bool("ok") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, "err "+label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", label, err)
		}
		eq(t, "nodes "+label, jsonv.Stringify(Nodes(r.Doc), ""), c.Str("nodes"))
		eq(t, "inverse "+label, jsonv.Stringify(r.Inverse, ""), c.Str("inverse"))
		back, err := ApplyOps(r.Doc, r.Inverse)
		if err != nil {
			t.Fatalf("%s undo: %v", label, err)
		}
		eq(t, "undo "+label, jsonv.Stringify(Nodes(back.Doc), ""), jsonv.Stringify(Nodes(base), ""))
	}
}

func parseGoldenOnionOpts(o *jsonv.Object) *SpriteOnionOptions {
	if o == nil {
		return nil
	}
	opts := &SpriteOnionOptions{
		BeforeColor: o.Str("beforeColor"),
		AfterColor:  o.Str("afterColor"),
		Loop:        o.Bool("loop"),
		Tag:         o.Str("tag"),
	}
	if o.Has("before") {
		v := int(o.Num("before"))
		opts.Before = &v
	}
	if o.Has("after") {
		v := int(o.Num("after"))
		opts.After = &v
	}
	if o.Has("opacity") {
		v := o.Num("opacity")
		opts.Opacity = &v
	}
	if o.Has("tint") {
		v := o.Bool("tint")
		opts.Tint = &v
	}
	if o.Has("includeCurrent") {
		v := o.Bool("includeCurrent")
		opts.IncludeCurrent = &v
	}
	return opts
}

func TestGoldenSpriteAnim(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	ac := g.Obj("spriteAnimCases")
	for _, v := range ac.Arr("sequences") {
		c := v.(*jsonv.Object)
		label := c.Str("doc") + "/" + c.Str("id") + "/" + c.Str("tag")
		got, err := SpritePlaySequence(docs[c.Str("doc")], c.Str("id"), c.Str("tag"))
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		frames := make([]any, len(got.Frames))
		for i, f := range got.Frames {
			frames[i] = float64(f)
		}
		out := jsonv.NewObject(
			"frames", frames,
			"totalDurationMs", float64(got.TotalDurationMs),
			"fps", got.FPS,
			"loop", got.Loop,
			"repeat", nil,
		)
		if got.Repeat != nil {
			out.Set("repeat", float64(*got.Repeat))
		}
		if got.Tag != nil {
			tagObj := jsonv.NewObject("name", got.Tag.Name, "from", float64(got.Tag.From), "to", float64(got.Tag.To), "direction", got.Tag.Direction)
			if got.Tag.Repeat != nil {
				tagObj.Set("repeat", float64(*got.Tag.Repeat))
			}
			out.Set("tag", tagObj)
		}
		eq(t, label, jsonv.Stringify(out, ""), jsonv.Stringify(c.Obj("result"), ""))
	}
	for i, v := range ac.Arr("onions") {
		c := v.(*jsonv.Object)
		label := c.Str("doc") + "/" + c.Str("id") + "#" + jsonv.FormatNumber(float64(i))
		got, err := SpriteOnionRaster(docs[c.Str("doc")], c.Str("id"), c.Num("frame"), parseGoldenOnionOpts(c.Obj("options")))
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		out := jsonv.NewObject("width", float64(got.Width), "height", float64(got.Height), "data", intsOf(got.Data))
		eq(t, label, jsonv.Stringify(out, ""), jsonv.Stringify(c.Obj("result"), ""))
	}
	for _, v := range ac.Arr("onionDocs") {
		c := v.(*jsonv.Object)
		d, err := SpriteOnionFrameDoc(docs[c.Str("doc")], int(c.Num("frame")), parseGoldenOnionOpts(c.Obj("options")), "")
		if err != nil {
			t.Fatal(err)
		}
		html, _, err := RenderHTML(d, RenderOptions{})
		if err != nil {
			t.Fatal(err)
		}
		eq(t, "onionDoc "+c.Str("doc"), html, c.Str("html"))
	}
	for i, v := range ac.Arr("audits") {
		c := v.(*jsonv.Object)
		label := "audit " + c.Str("doc") + "/" + c.Str("id") + "#" + jsonv.FormatNumber(float64(i))
		ao := c.Obj("options")
		opts := SpriteAuditOptions{Tag: ao.Str("tag")}
		if ao.Has("playOrder") {
			b := ao.Bool("playOrder")
			opts.PlayOrder = &b
		}
		got, err := SpriteAuditAnimation(docs[c.Str("doc")], c.Str("id"), opts)
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		eq(t, label, jsonv.Stringify(got.ToObject(), ""), jsonv.Stringify(c.Obj("result"), ""))
	}
	for i, v := range ac.Arr("reframes") {
		c := v.(*jsonv.Object)
		label := "reframe " + c.Str("doc") + "/" + c.Str("id") + "#" + jsonv.FormatNumber(float64(i))
		ro := c.Obj("options")
		opts := ReframeSpriteOptions{
			Anchor:    ro.Str("anchor"),
			AllowCrop: ro.Bool("allowCrop"),
		}
		if ro.Has("scale") {
			v := ro.Num("scale")
			opts.Scale = &v
		}
		if ro.Has("square") {
			v := ro.Bool("square")
			opts.Square = &v
		}
		if ro.Has("gridWidth") {
			v := int(ro.Num("gridWidth"))
			opts.GridWidth = &v
		}
		if ro.Has("gridHeight") {
			v := int(ro.Num("gridHeight"))
			opts.GridHeight = &v
		}
		if fo := ro.Obj("fill"); fo != nil {
			f := &SpriteReframeFill{Kind: fo.Str("kind"), LayerID: fo.Str("layerId")}
			if fo.Has("value") {
				f.Value = bytesOf(fo.Arr("value"))
			}
			opts.Fill = f
		}
		got, err := ReframeSpriteOps(docs[c.Str("doc")], c.Str("id"), opts)
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		out := jsonv.NewObject(
			"ops", got.Ops,
			"oldWidth", float64(got.OldWidth),
			"oldHeight", float64(got.OldHeight),
			"newWidth", float64(got.NewWidth),
			"newHeight", float64(got.NewHeight),
			"offsetX", float64(got.OffsetX),
			"offsetY", float64(got.OffsetY),
			"shiftedLayers", jsonv.FromGo(got.ShiftedLayers),
			"shiftedRootBones", jsonv.FromGo(got.ShiftedRootBones),
			"croppedPixels", float64(got.CroppedPixels),
		)
		eq(t, label, jsonv.Stringify(out, ""), jsonv.Stringify(c.Obj("result"), ""))
		// Also verify applying and undoing the reframed ops round-trips to the exact original document!
		applied, err := ApplyOps(docs[c.Str("doc")], got.Ops)
		if err != nil {
			t.Fatalf("%s apply: %v", label, err)
		}
		undone, err := ApplyOps(applied.Doc, applied.Inverse)
		if err != nil {
			t.Fatalf("%s undo: %v", label, err)
		}
		eq(t, label+" undo", jsonv.Stringify(Nodes(undone.Doc), ""), jsonv.Stringify(Nodes(docs[c.Str("doc")]), ""))
	}
	for i, v := range ac.Arr("interpolations") {
		c := v.(*jsonv.Object)
		label := "interp " + c.Str("doc") + "/" + c.Str("id") + "#" + jsonv.FormatNumber(float64(i))
		io := c.Obj("options")
		opts := InterpolateRigOptions{
			Keyframes: io.Obj("keyframes"),
			Tag:       io.Str("tag"),
			Easing:    io.Str("easing"),
			Loop:      io.Bool("loop"),
			LockBones: io.Strings("lockBones"),
		}
		if io.Has("from") {
			v := int(io.Num("from"))
			opts.From = &v
		}
		if io.Has("to") {
			v := int(io.Num("to"))
			opts.To = &v
		}
		if io.Has("linkCelsFrom") {
			v := int(io.Num("linkCelsFrom"))
			opts.LinkCelsFrom = &v
		}
		got, err := InterpolateRigOps(docs[c.Str("doc")], c.Str("id"), opts)
		if c.Has("error") {
			if err == nil {
				t.Errorf("%s: expected error %q", label, c.Str("error"))
				continue
			}
			eq(t, label, err.Error(), c.Str("error"))
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", label, err)
			continue
		}
		intArr := func(xs []int) []any {
			out := make([]any, len(xs))
			for idx, x := range xs {
				out[idx] = float64(x)
			}
			return out
		}
		out := jsonv.NewObject(
			"ops", got.Ops,
			"keyframeIndices", intArr(got.KeyframeIndices),
			"interpolatedFrames", intArr(got.InterpolatedFrames),
			"touchedFrames", intArr(got.TouchedFrames),
			"linkedCels", float64(got.LinkedCels),
		)
		eq(t, label, jsonv.Stringify(out, ""), jsonv.Stringify(c.Obj("result"), ""))
		applied, err := ApplyOps(docs[c.Str("doc")], got.Ops)
		if err != nil {
			t.Fatalf("%s apply: %v", label, err)
		}
		undone, err := ApplyOps(applied.Doc, applied.Inverse)
		if err != nil {
			t.Fatalf("%s undo: %v", label, err)
		}
		eq(t, label+" undo", jsonv.Stringify(Nodes(undone.Doc), ""), jsonv.Stringify(Nodes(docs[c.Str("doc")]), ""))
	}
}

func TestGoldenSpriteTransformsAndBlends(t *testing.T) {
	g := loadGolden(t)
	docs := baseDocs(t, g)
	cases := g.Obj("spriteTransformCases")

	for _, item := range cases.Arr("blends") {
		c := item.(*jsonv.Object)
		mode := c.Str("mode")
		upd, err := ApplyOps(docs["sprites"], []any{
			jsonv.NewObject("op", "update", "id", "hero-ink", "props", jsonv.NewObject("blendMode", mode, "opacity", 0.75)),
		})
		if err != nil {
			t.Fatalf("blend %s update: %v", mode, err)
		}
		r, err := SpriteRaster(upd.Doc, "hero", 0)
		if err != nil {
			t.Fatalf("blend %s raster: %v", mode, err)
		}
		got := jsonv.NewObject("width", float64(r.Width), "height", float64(r.Height), "data", intsOf(r.Data))
		want := jsonv.NewObject("width", c.Num("width"), "height", c.Num("height"), "data", c.Arr("data"))
		eq(t, "sprite blend "+mode, jsonv.Stringify(got, ""), jsonv.Stringify(want, ""))
	}

	for i, item := range cases.Arr("transforms") {
		c := item.(*jsonv.Object)
		actObj := c.Obj("action")
		act := SpritePixelTransform{Kind: actObj.Str("kind")}
		switch act.Kind {
		case "shift":
			act.DX = int(actObj.Num("dx"))
			act.DY = int(actObj.Num("dy"))
			act.Wrap = actObj.Bool("wrap")
		case "outline":
			act.Color = bytesOf(actObj.Arr("color"))
			act.Connectivity = int(actObj.Num("connectivity"))
			act.Inside = actObj.Bool("inside")
		case "recolor":
			for _, p := range actObj.Arr("map") {
				po := p.(*jsonv.Object)
				act.Map = append(act.Map, RecolorPair{From: bytesOf(po.Arr("from")), To: bytesOf(po.Arr("to"))})
			}
		}
		var opts SpriteTransformOptions
		if reg := c.Obj("region"); reg != nil {
			opts.Region = &PixelRegion{X: int(reg.Num("x")), Y: int(reg.Num("y")), W: int(reg.Num("w")), H: int(reg.Num("h"))}
		}
		got, err := TransformSpritePixels(docs[c.Str("doc")], c.Str("spriteId"), c.Str("layerId"), int(c.Num("frame")), act, opts)
		if err != nil {
			t.Fatalf("transform %d (%s): %v", i, act.Kind, err)
		}
		var boxAny any
		if got.Box != nil {
			boxAny = jsonv.NewObject("x", float64(got.Box.X), "y", float64(got.Box.Y), "w", float64(got.Box.W), "h", float64(got.Box.H))
		}
		runs := got.Runs
		if runs == nil {
			runs = []any{}
		}
		gotObj := jsonv.NewObject("changed", float64(got.Changed), "box", boxAny, "runs", runs)
		eq(t, "transform "+act.Kind, jsonv.Stringify(gotObj, ""), jsonv.Stringify(c.Obj("result"), ""))
	}

	tokenDoc := CreateDocument("Teste", "doc1")
	td, err := ApplyOps(tokenDoc, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(
			"brand.900", "#1e1b4b",
			"brand.500", "#4f46e5",
			"brand.100", "#e0e7ff",
			"space.md", 16.0,
		)),
	})
	if err != nil {
		t.Fatalf("tokenDoc: %v", err)
	}
	gotRamp := PaletteRampFromTokens(td.Doc, TokenRampOptions{Prefix: "brand"})
	gotRampArr := make([]any, len(gotRamp))
	for i, e := range gotRamp {
		gotRampArr[i] = jsonv.NewObject("color", e.Color, "name", e.Name, "hex", e.Hex, "luminance", e.Luminance)
	}
	eq(t, "paletteRampFromTokens", jsonv.Stringify(gotRampArr, ""), jsonv.Stringify(cases.Arr("ramp"), ""))

	// Tileset extraction + tilemap raster parity
	te, err := ExtractTilesetFromLayer(docs["sprites"], "hero", "hero-base", 0, 2, 2, ExtractTilesetOptions{})
	if err != nil {
		t.Fatalf("ExtractTilesetFromLayer: %v", err)
	}
	tiledDoc, err := ApplyOps(docs["sprites"], te.Ops)
	if err != nil {
		t.Fatalf("ApplyOps tileExtract: %v", err)
	}
	tiledRaster, err := SpriteRaster(tiledDoc.Doc, "hero", 0)
	if err != nil {
		t.Fatalf("SpriteRaster tiled: %v", err)
	}
	wantTE := cases.Obj("tileExtract")
	eq(t, "tileExtract uniqueTiles", jsonv.FormatNumber(float64(te.UniqueTiles)), jsonv.FormatNumber(wantTE.Num("uniqueTiles")))
	eq(t, "tileExtract tileset", jsonv.Stringify(te.Tileset, ""), jsonv.Stringify(wantTE.Obj("tileset"), ""))
	eq(t, "tileExtract tilemap", jsonv.Stringify(te.Tilemap, ""), jsonv.Stringify(wantTE.Obj("tilemap"), ""))
	eq(t, "tileExtract raster", jsonv.Stringify(intsOf(tiledRaster.Data), ""), jsonv.Stringify(wantTE.Arr("raster"), ""))

	// Hidden layer group parity
	groupedDoc, err := ApplyOps(docs["sprites"], []any{
		jsonv.NewObject("op", "update", "id", "hero", "props", jsonv.NewObject("layerGroups", []any{
			jsonv.NewObject("id", "g1", "name", "InkGroup", "parentId", nil, "visible", false),
		})),
		jsonv.NewObject("op", "update", "id", "hero-ink", "props", jsonv.NewObject("groupId", "g1")),
	})
	if err != nil {
		t.Fatalf("ApplyOps group hide: %v", err)
	}
	groupedRaster, err := SpriteRaster(groupedDoc.Doc, "hero", 0)
	if err != nil {
		t.Fatalf("SpriteRaster grouped: %v", err)
	}
	eq(t, "groupedHiddenRaster", jsonv.Stringify(intsOf(groupedRaster.Data), ""), jsonv.Stringify(cases.Arr("groupedHiddenRaster"), ""))
}
