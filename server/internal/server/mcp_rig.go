package server

import (
	"context"
	"fmt"
	"sort"
	"strconv"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

func rigWorldObjects(rig *jsonv.Object, frame *int) []any {
	world := core.RigWorldBones(rig, frame)
	out := make([]any, len(world))
	for i, w := range world {
		out[i] = w.ToObject()
	}
	return out
}

func spriteBindings(doc *core.Document, sprite *core.Node) *jsonv.Object {
	out := jsonv.NewObject()
	for _, lid := range sprite.Strings("children") {
		if l := core.GetNode(doc, lid); l != nil && l.Str("type") == "sprite_layer" && l.Has("boneId") {
			out.Set(lid, l.Str("boneId"))
		}
	}
	return out
}

func rigBonePoseInputSchema() z.Schema {
	return z.Nullable(z.Object(
		z.Field{Name: "dx", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "dy", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "rotation", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
	))
}

func sortedPoseObject(src *jsonv.Object) *jsonv.Object {
	type entry struct {
		k int
		v *jsonv.Object
	}
	var list []entry
	for _, k := range src.Keys() {
		n, _ := strconv.Atoi(k)
		if v := src.Obj(k); v != nil && v.Len() > 0 {
			list = append(list, entry{n, v})
		}
	}
	sort.Slice(list, func(a, b int) bool { return list[a].k < list[b].k })
	out := jsonv.NewObject()
	for _, e := range list {
		out.Set(strconv.Itoa(e.k), e.v)
	}
	return out
}

func applyBonePosePatch(cur *jsonv.Object, patch *jsonv.Object, replace bool, boneSet map[string]bool, frame int) (*jsonv.Object, error) {
	next := jsonv.NewObject()
	if !replace && cur != nil {
		for _, bid := range cur.Keys() {
			next.Set(bid, jsonv.Clone(cur.Obj(bid)))
		}
	}
	for _, bid := range patch.Keys() {
		if !boneSet[bid] {
			return nil, fmt.Errorf("frame %d references unknown bone %q", frame, bid)
		}
		v, _ := patch.Get(bid)
		if v == nil {
			next.Delete(bid)
			continue
		}
		po := v.(*jsonv.Object)
		entry := jsonv.NewObject()
		if !replace && next.Obj(bid) != nil {
			prev := next.Obj(bid)
			for _, field := range []string{"dx", "dy", "rotation"} {
				if prev.Has(field) {
					entry.Set(field, prev.Num(field))
				}
			}
		}
		for _, field := range []string{"dx", "dy", "rotation"} {
			if po.Has(field) {
				entry.Set(field, po.Num(field))
			}
		}
		if entry.Len() == 0 {
			next.Delete(bid)
		} else {
			next.Set(bid, entry)
		}
	}
	return next, nil
}

func rigColorValue(doc *core.Document, sprite *core.Node, raw any) ([]byte, error) {
	bpp := core.SpriteBytesPerPixel(sprite)
	var transp []byte
	if bpp == 4 {
		transp = []byte{0, 0, 0, 0}
	} else if tv, ok := sprite.Get("transparentIndex"); ok && tv != nil {
		transp = []byte{byte(tv.(float64))}
	}
	return (spriteTarget{sprite: sprite, bpp: bpp, transparent: transp}).colorValue(doc, raw)
}

func registerRigTools(k spriteToolKit) {
	boneDefSchema := z.Array(z.Object(
		z.Field{Name: "id", Schema: core.BoneIDSchema},
		z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(core.BoneIDSchema))},
		z.Field{Name: "x", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "y", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "rotation", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
		z.Field{Name: "length", Schema: z.Optional(z.Number().Min(0).Max(core.SpriteMaxGrid))},
	)).Max(core.SpriteMaxBones)
	bonePoseRecordSchema := z.Record(core.BoneIDSchema, rigBonePoseInputSchema())

	runSetRig := func(a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		id := sprite.Str("id")
		clearing := a.Bool("clear")
		if clearing && (a.Has("bones") || a.Has("bindings") || a.Has("rotationFilter")) {
			return nil, fmt.Errorf("clear cannot be combined with bones, bindings or rotationFilter")
		}
		if !clearing && !a.Has("bones") && !a.Has("bindings") && !a.Has("rotationFilter") {
			return nil, fmt.Errorf("nothing to change: pass bones, bindings, rotationFilter or clear")
		}
		if a.Has("bones") {
			v, _ := a.Get("bones")
			if _, ok := v.([]any); !ok {
				return nil, fmt.Errorf(`action "set" expects bones to be an array of bone definitions`)
			}
		}
		var ops []any
		if clearing {
			for _, lid := range sprite.Strings("children") {
				if l := core.GetNode(doc, lid); l != nil && l.Str("type") == "sprite_layer" && l.Has("boneId") {
					ops = append(ops, jsonv.NewObject("op", "update", "id", lid, "props", jsonv.NewObject("boneId", nil)))
				}
			}
			if sprite.Obj("rig") != nil {
				ops = append(ops, jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("rig", nil)))
			}
		} else {
			childSet := map[string]bool{}
			for _, lid := range sprite.Strings("children") {
				childSet[lid] = true
			}
			explicitBindings := map[string]bool{}
			if b := a.Obj("bindings"); b != nil {
				for _, lid := range b.Keys() {
					if !childSet[lid] {
						return nil, fmt.Errorf("binding %q is not a sprite_layer of sprite %q", lid, id)
					}
					explicitBindings[lid] = true
				}
			}
			nextBoneSet := map[string]bool{}
			if a.Has("bones") {
				rawBones := a.Arr("bones")
				bones := make([]any, 0, len(rawBones))
				for _, raw := range rawBones {
					bo := jsonv.Clone(raw).(*jsonv.Object)
					nextBoneSet[bo.Str("id")] = true
					bones = append(bones, bo)
				}
				poses := jsonv.NewObject()
				curRig := sprite.Obj("rig")
				if curRig != nil {
					if curPoses := curRig.Obj("poses"); curPoses != nil {
						for _, fKey := range curPoses.Keys() {
							fp := curPoses.Obj(fKey)
							kept := jsonv.NewObject()
							for _, bid := range fp.Keys() {
								if nextBoneSet[bid] {
									kept.Set(bid, jsonv.Clone(fp.Obj(bid)))
								}
							}
							if kept.Len() > 0 {
								poses.Set(fKey, kept)
							}
						}
					}
				}
				rigObj := jsonv.NewObject("bones", bones, "poses", sortedPoseObject(poses))
				rf := ""
				if a.Has("rotationFilter") {
					rf = a.Str("rotationFilter")
				} else if curRig != nil && curRig.Has("rotationFilter") {
					rf = curRig.Str("rotationFilter")
				}
				if rf != "" {
					rigObj.Set("rotationFilter", rf)
				}
				ops = append(ops, jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("rig", rigObj)))
				for _, lid := range sprite.Strings("children") {
					if explicitBindings[lid] {
						continue
					}
					if l := core.GetNode(doc, lid); l != nil && l.Str("type") == "sprite_layer" && l.Has("boneId") && !nextBoneSet[l.Str("boneId")] {
						ops = append(ops, jsonv.NewObject("op", "update", "id", lid, "props", jsonv.NewObject("boneId", nil)))
					}
				}
			} else {
				curRig := sprite.Obj("rig")
				if curRig != nil {
					for _, raw := range curRig.Arr("bones") {
						if bo, ok := raw.(*jsonv.Object); ok {
							nextBoneSet[bo.Str("id")] = true
						}
					}
				}
				if a.Has("rotationFilter") {
					if curRig == nil || len(curRig.Arr("bones")) == 0 {
						return nil, fmt.Errorf("sprite %q has no rig; define bones with set_rig first", id)
					}
					nextRig := curRig.Spread()
					nextRig.Set("rotationFilter", a.Str("rotationFilter"))
					ops = append(ops, jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("rig", nextRig)))
				}
			}
			if b := a.Obj("bindings"); b != nil {
				for _, lid := range b.Keys() {
					v, _ := b.Get(lid)
					if v == nil {
						ops = append(ops, jsonv.NewObject("op", "update", "id", lid, "props", jsonv.NewObject("boneId", nil)))
					} else {
						ops = append(ops, jsonv.NewObject("op", "update", "id", lid, "props", jsonv.NewObject("boneId", v.(string))))
					}
				}
			}
		}
		_, head, err := k.applyHere(a, ops, spriteArgLabel(a, "set rig"))
		if err != nil {
			return nil, err
		}
		after := core.GetNode(head.Doc, id)
		rig := after.Obj("rig")
		bonesOut := []any{}
		worldRest := []any{}
		if rig != nil {
			bonesOut = jsonv.Clone(rig.Arr("bones")).([]any)
			worldRest = rigWorldObjects(rig, nil)
		}
		out := jsonv.NewObject(
			"version", float64(head.Version),
			"spriteId", id,
			"hasRig", rig != nil,
			"bones", bonesOut,
			"bindings", spriteBindings(head.Doc, after),
			"worldRest", worldRest,
		)
		if rig != nil {
			rf := rig.Str("rotationFilter")
			if rf == "" {
				rf = "nearest"
			}
			out.Set("rotationFilter", rf)
		}
		k.stamp(out, head)
		return jsonResult(out), nil
	}

	runPoseRig := func(a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		id := sprite.Str("id")
		rig := sprite.Obj("rig")
		if rig == nil || len(rig.Arr("bones")) == 0 {
			return nil, fmt.Errorf("sprite %q has no rig; define bones with edit_rig (action \"set\") first", id)
		}
		if !a.Has("bones") && !a.Has("poses") {
			return nil, fmt.Errorf("nothing to pose: pass bones (for one frame) or poses (for one or more frames)")
		}
		if a.Has("bones") && a.Has("poses") {
			return nil, fmt.Errorf("pass bones or poses, not both")
		}
		if a.Has("bones") && a.Obj("bones") == nil {
			return nil, fmt.Errorf(`action "pose" expects bones to be an object mapping boneId to {dx, dy, rotation}`)
		}
		nFrames := len(sprite.Arr("frames"))
		boneSet := map[string]bool{}
		for _, raw := range rig.Arr("bones") {
			if bo, ok := raw.(*jsonv.Object); ok {
				boneSet[bo.Str("id")] = true
			}
		}
		nextPoses := jsonv.NewObject()
		if curPoses := rig.Obj("poses"); curPoses != nil {
			for _, k := range curPoses.Keys() {
				nextPoses.Set(k, jsonv.Clone(curPoses.Obj(k)))
			}
		}
		replace := a.Bool("replace")
		touchedSet := map[int]bool{}
		if a.Has("bones") {
			f := 0
			if a.Has("frame") {
				f = int(a.Num("frame"))
			}
			if f >= nFrames {
				return nil, fmt.Errorf("frame %d does not exist; sprite %q has %d frame(s)", f, id, nFrames)
			}
			fKey := strconv.Itoa(f)
			merged, err := applyBonePosePatch(nextPoses.Obj(fKey), a.Obj("bones"), replace, boneSet, f)
			if err != nil {
				return nil, err
			}
			if merged.Len() == 0 {
				nextPoses.Delete(fKey)
			} else {
				nextPoses.Set(fKey, merged)
			}
			touchedSet[f] = true
		} else {
			if a.Has("frame") {
				return nil, fmt.Errorf("frame goes with bones, not poses")
			}
			pMap := a.Obj("poses")
			for _, fKey := range pMap.Keys() {
				f, _ := strconv.Atoi(fKey)
				if f >= nFrames {
					return nil, fmt.Errorf("frame %d does not exist; sprite %q has %d frame(s)", f, id, nFrames)
				}
				v, _ := pMap.Get(fKey)
				if v == nil {
					nextPoses.Delete(fKey)
				} else {
					merged, err := applyBonePosePatch(nextPoses.Obj(fKey), v.(*jsonv.Object), replace, boneSet, f)
					if err != nil {
						return nil, err
					}
					if merged.Len() == 0 {
						nextPoses.Delete(fKey)
					} else {
						nextPoses.Set(fKey, merged)
					}
				}
				touchedSet[f] = true
			}
		}
		touchedFrames := make([]int, 0, len(touchedSet))
		for f := range touchedSet {
			touchedFrames = append(touchedFrames, f)
		}
		sort.Ints(touchedFrames)

		nextRig := jsonv.NewObject("bones", jsonv.Clone(rig.Arr("bones")), "poses", sortedPoseObject(nextPoses))
		if rig.Has("rotationFilter") {
			nextRig.Set("rotationFilter", rig.Str("rotationFilter"))
		}
		ops := []any{
			jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("rig", nextRig)),
		}
		linkedCels := 0
		if a.Has("linkCelsFrom") {
			srcFrame := int(a.Num("linkCelsFrom"))
			if srcFrame >= nFrames {
				return nil, fmt.Errorf("linkCelsFrom frame %d does not exist; sprite %q has %d frame(s)", srcFrame, id, nFrames)
			}
			srcKey := strconv.Itoa(srcFrame)
			for _, lid := range sprite.Strings("children") {
				layer := core.GetNode(doc, lid)
				if layer == nil || layer.Str("type") != "sprite_layer" || !layer.Has("boneId") {
					continue
				}
				cels := layer.Obj("cels")
				srcCel := cels.Obj(srcKey)
				if srcCel == nil {
					continue
				}
				linkTarget := srcFrame
				if srcCel.Has("link") {
					linkTarget = int(srcCel.Num("link"))
				}
				for _, f := range touchedFrames {
					if f == srcFrame || cels.Obj(strconv.Itoa(f)) != nil {
						continue
					}
					ops = append(ops, jsonv.NewObject("op", "paint", "id", lid, "frame", float64(f), "cel", jsonv.NewObject("link", float64(linkTarget))))
					linkedCels++
				}
			}
		}
		_, head, err := k.applyHere(a, ops, spriteArgLabel(a, "pose rig"))
		if err != nil {
			return nil, err
		}
		afterRig := core.GetNode(head.Doc, id).Obj("rig")
		framesOut := make([]any, len(touchedFrames))
		worldPoses := jsonv.NewObject()
		for i, f := range touchedFrames {
			framesOut[i] = float64(f)
			ff := f
			worldPoses.Set(strconv.Itoa(f), rigWorldObjects(afterRig, &ff))
		}
		out := jsonv.NewObject(
			"version", float64(head.Version),
			"spriteId", id,
			"frames", framesOut,
			"linkedCels", float64(linkedCels),
			"worldPoses", worldPoses,
		)
		k.stamp(out, head)
		return jsonResult(out), nil
	}

	k.add("get_rig", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "frame", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		id := sprite.Str("id")
		nFrames := len(sprite.Arr("frames"))
		var framePtr *int
		if a.Has("frame") {
			f := int(a.Num("frame"))
			if f >= nFrames {
				return nil, fmt.Errorf("frame %d does not exist; sprite %q has %d frame(s)", f, id, nFrames)
			}
			framePtr = &f
		}
		rig := sprite.Obj("rig")
		bonesOut := []any{}
		posesOut := jsonv.NewObject()
		worldRest := []any{}
		if rig != nil {
			bonesOut = jsonv.Clone(rig.Arr("bones")).([]any)
			if p := rig.Obj("poses"); p != nil {
				posesOut = jsonv.Clone(p).(*jsonv.Object)
			}
			worldRest = rigWorldObjects(rig, nil)
		}
		out := jsonv.NewObject(
			"spriteId", id,
			"gridWidth", sprite.Num("gridWidth"),
			"gridHeight", sprite.Num("gridHeight"),
			"hasRig", rig != nil,
			"bones", bonesOut,
			"bindings", spriteBindings(doc, sprite),
			"poses", posesOut,
			"worldRest", worldRest,
		)
		if rig != nil {
			rf := rig.Str("rotationFilter")
			if rf == "" {
				rf = "nearest"
			}
			out.Set("rotationFilter", rf)
		}
		if framePtr != nil {
			out.Set("frame", float64(*framePtr))
			if rig != nil {
				out.Set("worldPose", rigWorldObjects(rig, framePtr))
			} else {
				out.Set("worldPose", []any{})
			}
		}
		return jsonResult(out), nil
	})

	runBakeRig := func(a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		id := sprite.Str("id")
		opts := core.BakeRigOptions{
			RotationFilter: a.Str("rotationFilter"),
			CleanupOrphans: a.Bool("cleanupOrphans"),
		}
		if a.Has("frames") {
			raw := a.Arr("frames")
			frames := make([]int, len(raw))
			for i, v := range raw {
				frames[i] = int(v.(float64))
			}
			opts.Frames = frames
		}
		if a.Has("keepRig") {
			kr := a.Bool("keepRig")
			opts.KeepRig = &kr
		}
		if po := a.Obj("postOutline"); po != nil {
			rawCol, _ := po.Get("color")
			colVal, err := rigColorValue(doc, sprite, rawCol)
			if err != nil {
				return nil, fmt.Errorf("postOutline.color: %w", err)
			}
			conn := 4
			if po.Has("connectivity") {
				conn = int(po.Num("connectivity"))
				if conn != 4 && conn != 8 {
					return nil, fmt.Errorf("postOutline.connectivity must be 4 or 8")
				}
			}
			opts.PostOutline = &core.BakeRigPostOutlineOption{Color: colVal, Connectivity: conn}
		}
		if a.Has("smear") {
			rawSmears := a.Arr("smear")
			smears := make([]core.BakeRigSmearOption, 0, len(rawSmears))
			for i, raw := range rawSmears {
				so := raw.(*jsonv.Object)
				rawCol, _ := so.Get("color")
				colVal, err := rigColorValue(doc, sprite, rawCol)
				if err != nil {
					return nil, fmt.Errorf("smear[%d].color: %w", i, err)
				}
				sm := core.BakeRigSmearOption{
					BoneID: so.Str("boneId"),
					Color:  colVal,
				}
				if so.Has("thickness") {
					sm.Thickness = int(so.Num("thickness"))
				}
				if so.Has("frames") {
					rf := so.Arr("frames")
					frames := make([]int, len(rf))
					for j, v := range rf {
						frames[j] = int(v.(float64))
					}
					sm.Frames = frames
				}
				smears = append(smears, sm)
			}
			opts.Smear = smears
		}
		plan, err := core.BakeRigOps(doc, id, opts)
		if err != nil {
			return nil, err
		}
		_, head, err := k.applyHere(a, plan.Ops, spriteArgLabel(a, "bake rig"))
		if err != nil {
			return nil, err
		}
		bakedFrames := make([]any, len(plan.BakedFrames))
		for i, f := range plan.BakedFrames {
			bakedFrames[i] = float64(f)
		}
		out := jsonv.NewObject(
			"version", float64(head.Version),
			"spriteId", id,
			"bakedFrames", bakedFrames,
			"bakedLayers", jsonv.FromGo(plan.BakedLayers),
			"rigCleared", plan.RigCleared,
			"orphansRemoved", float64(plan.OrphansRemoved),
		)
		if plan.OutlineLayerID != "" {
			out.Set("outlineLayerId", plan.OutlineLayerID)
		}
		if plan.SmearLayerID != "" {
			out.Set("smearLayerId", plan.SmearLayerID)
		}
		k.stamp(out, head)
		return jsonResult(out), nil
	}

	runInterpolateRig := func(a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		id := sprite.Str("id")
		opts := core.InterpolateRigOptions{
			Keyframes: a.Obj("keyframes"),
			Tag:       a.Str("tag"),
			Easing:    a.Str("easing"),
			Loop:      a.Bool("loop"),
			LockBones: a.Strings("lockBones"),
		}
		if a.Has("from") {
			v := int(a.Num("from"))
			opts.From = &v
		}
		if a.Has("to") {
			v := int(a.Num("to"))
			opts.To = &v
		}
		if a.Has("linkCelsFrom") {
			v := int(a.Num("linkCelsFrom"))
			opts.LinkCelsFrom = &v
		}
		plan, err := core.InterpolateRigOps(doc, id, opts)
		if err != nil {
			return nil, err
		}
		_, head, err := k.applyHere(a, plan.Ops, spriteArgLabel(a, "interpolate rig"))
		if err != nil {
			return nil, err
		}
		afterRig := core.GetNode(head.Doc, id).Obj("rig")
		intArr := func(xs []int) []any {
			arr := make([]any, len(xs))
			for i, x := range xs {
				arr[i] = float64(x)
			}
			return arr
		}
		worldPoses := jsonv.NewObject()
		for _, f := range plan.TouchedFrames {
			ff := f
			worldPoses.Set(strconv.Itoa(f), rigWorldObjects(afterRig, &ff))
		}
		out := jsonv.NewObject(
			"version", float64(head.Version),
			"spriteId", id,
			"keyframeIndices", intArr(plan.KeyframeIndices),
			"interpolatedFrames", intArr(plan.InterpolatedFrames),
			"touchedFrames", intArr(plan.TouchedFrames),
			"linkedCels", float64(plan.LinkedCels),
			"worldPoses", worldPoses,
		)
		k.stamp(out, head)
		return jsonResult(out), nil
	}

	k.add("edit_rig", z.Object(
		z.Field{Name: "action", Schema: z.Enum("set", "pose", "interpolate", "bake")},
		z.Field{Name: "id", Schema: z.String().Min(1)},
		// set / pose shared name ("bones") with discriminated schema
		z.Field{Name: "bones", Schema: z.Optional(z.Union(boneDefSchema, bonePoseRecordSchema))},
		// set fields
		z.Field{Name: "bindings", Schema: z.Optional(z.Record(z.String().Min(1), z.Nullable(core.BoneIDSchema)))},
		z.Field{Name: "rotationFilter", Schema: z.Optional(z.Enum("nearest", "rotsprite"))},
		z.Field{Name: "clear", Schema: z.Optional(z.Bool())},
		// pose fields
		z.Field{Name: "frame", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		z.Field{Name: "poses", Schema: z.Optional(z.Record(z.String().Regex(`^(0|[1-9][0-9]{0,2})$`, `/^(0|[1-9][0-9]{0,2})$/`, "a pose key is a frame index (0, 1, 2...)"), z.Nullable(z.Record(core.BoneIDSchema, rigBonePoseInputSchema()))))},
		z.Field{Name: "replace", Schema: z.Optional(z.Bool())},
		z.Field{Name: "linkCelsFrom", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		// interpolate fields
		z.Field{Name: "keyframes", Schema: z.Optional(z.Record(z.String().Regex(`^(0|[1-9][0-9]{0,2})$`, `/^(0|[1-9][0-9]{0,2})$/`, "a keyframe key is a frame index (0, 1, 2...)"), z.Record(core.BoneIDSchema, z.Object(
			z.Field{Name: "dx", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
			z.Field{Name: "dy", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
			z.Field{Name: "rotation", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
		))))},
		z.Field{Name: "tag", Schema: z.Optional(z.String().Min(1).Max(100))},
		z.Field{Name: "from", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		z.Field{Name: "to", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		z.Field{Name: "easing", Schema: z.Optional(z.Enum("linear", "ease-in", "ease-out", "ease-in-out", "overshoot"))},
		z.Field{Name: "loop", Schema: z.Optional(z.Bool())},
		z.Field{Name: "lockBones", Schema: z.Optional(z.Array(core.BoneIDSchema).Max(core.SpriteMaxBones))},
		// bake fields
		z.Field{Name: "frames", Schema: z.Optional(z.Array(z.Int().Min(0).Max(core.SpriteMaxFrames - 1)).Min(1).Max(core.SpriteMaxFrames))},
		z.Field{Name: "keepRig", Schema: z.Optional(z.Bool())},
		z.Field{Name: "cleanupOrphans", Schema: z.Optional(z.Bool())},
		z.Field{Name: "postOutline", Schema: z.Optional(z.Object(
			z.Field{Name: "color", Schema: spriteColorSchema()},
			z.Field{Name: "connectivity", Schema: z.Optional(z.Int().Min(4).Max(8))},
		))},
		z.Field{Name: "smear", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "boneId", Schema: core.BoneIDSchema},
			z.Field{Name: "color", Schema: spriteColorSchema()},
			z.Field{Name: "thickness", Schema: z.Optional(z.Int().Min(1).Max(8))},
			z.Field{Name: "frames", Schema: z.Optional(z.Array(z.Int().Min(0).Max(core.SpriteMaxFrames - 1)).Min(1).Max(core.SpriteMaxFrames))},
		)).Min(1).Max(core.SpriteMaxBones))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		switch a.Str("action") {
		case "set":
			return runSetRig(a)
		case "pose":
			return runPoseRig(a)
		case "interpolate":
			return runInterpolateRig(a)
		case "bake":
			return runBakeRig(a)
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})
}
