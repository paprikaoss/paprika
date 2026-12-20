package export

import (
	"fmt"
	"math"
	"strconv"

	"github.com/paprikaoss/paprika/server/internal/aseprite"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var aseBlendIndex = map[string]int{
	"":            0,
	"normal":      0,
	"multiply":    1,
	"screen":      2,
	"overlay":     3,
	"darken":      4,
	"lighten":     5,
	"color-dodge": 6,
	"color-burn":  7,
	"hard-light":  8,
	"soft-light":  9,
	"difference":  10,
	"exclusion":   11,
	"hue":         12,
	"saturation":  13,
	"color":       14,
	"luminosity":  15,
}

func spriteAseprite(doc *core.Document, sprite *core.Node, run spriteRun, durations []int, base string) (SpriteResult, error) {
	W, H := int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight"))
	indexed := sprite.Str("colorMode") == "indexed"
	bpp := core.SpriteBytesPerPixel(sprite)
	depth := 32
	if indexed {
		depth = 8
	}
	transp := 0
	if tv, ok := sprite.Get("transparentIndex"); ok && tv != nil {
		if f, ok := tv.(float64); ok {
			transp = int(f)
		}
	}

	// Build palette with resolved RGBA + original entry names.
	rgbaPal := core.PaletteRGBA(doc, sprite)
	rawPal := sprite.Arr("palette")
	pal := make([]aseprite.Color, len(rawPal))
	for i, item := range rawPal {
		c := aseprite.Color{A: 255}
		if i < len(rgbaPal) && rgbaPal[i] != nil {
			c.R = uint8(rgbaPal[i][0])
			c.G = uint8(rgbaPal[i][1])
			c.B = uint8(rgbaPal[i][2])
			c.A = uint8(rgbaPal[i][3])
		}
		if o, ok := item.(*jsonv.Object); ok {
			c.Name = o.Str("name")
		}
		pal[i] = c
	}

	// Build hierarchical Aseprite layers (emitting group headers before their child layers).
	groupsByID := map[string]*jsonv.Object{}
	for _, item := range sprite.Arr("layerGroups") {
		if g, ok := item.(*jsonv.Object); ok {
			groupsByID[g.Str("id")] = g
		}
	}
	groupDepth := func(gid string) int {
		d := 0
		cur := gid
		for cur != "" && d < 32 {
			g := groupsByID[cur]
			if g == nil {
				break
			}
			d++
			pv, _ := g.Get("parentId")
			cur, _ = pv.(string)
		}
		return d
	}
	groupChain := func(gid string) []string {
		var chain []string
		cur := gid
		for cur != "" && len(chain) < 32 {
			if groupsByID[cur] == nil {
				break
			}
			chain = append(chain, cur)
			pv, _ := groupsByID[cur].Get("parentId")
			cur, _ = pv.(string)
		}
		for i, j := 0, len(chain)-1; i < j; i, j = i+1, j-1 {
			chain[i], chain[j] = chain[j], chain[i]
		}
		return chain
	}

	var aseLayers []aseprite.Layer
	type exportedLayer struct {
		node     *core.Node
		aseIndex int
	}
	var imgLayers []exportedLayer
	emittedGroups := map[string]bool{}

	for _, lid := range sprite.Strings("children") {
		layer := core.GetNode(doc, lid)
		if layer == nil || layer.Str("type") != "sprite_layer" {
			continue
		}
		gid := layer.Str("groupId")
		childLevel := 0
		if gid != "" && groupsByID[gid] != nil {
			chain := groupChain(gid)
			for lvl, cg := range chain {
				if !emittedGroups[cg] {
					emittedGroups[cg] = true
					g := groupsByID[cg]
					vis := !g.Has("visible") || g.Bool("visible")
					aseLayers = append(aseLayers, aseprite.Layer{
						Name:       g.Str("name"),
						Type:       aseprite.LayerGroup,
						ChildLevel: lvl,
						Visible:    vis,
						Opacity:    255,
					})
				}
			}
			childLevel = groupDepth(gid)
		}
		op := uint8(min(255, max(0, int(math.Round(layer.Num("opacity")*255)))))
		aseIdx := len(aseLayers)
		aseLayers = append(aseLayers, aseprite.Layer{
			Name:       layer.Str("name"),
			Type:       aseprite.LayerImage,
			ChildLevel: childLevel,
			Visible:    layer.Bool("visible"),
			Reference:  layer.Bool("reference"),
			BlendMode:  aseBlendIndex[layer.Str("blendMode")],
			Opacity:    op,
		})
		imgLayers = append(imgLayers, exportedLayer{node: layer, aseIndex: aseIdx})
	}

	// Map original frame indices to exported frame indices for link preservation.
	frameIndexMap := map[int]int{}
	for outIdx, srcIdx := range run.frames {
		frameIndexMap[srcIdx] = outIdx
	}

	tilesetByID := map[string]*jsonv.Object{}
	for _, item := range sprite.Arr("tilesets") {
		if ts, ok := item.(*jsonv.Object); ok {
			tilesetByID[ts.Str("id")] = ts
		}
	}

	frames := make([]aseprite.Frame, len(run.frames))
	for outIdx, srcIdx := range run.frames {
		fr := aseprite.Frame{Duration: durations[srcIdx]}
		key := strconv.Itoa(srcIdx)
		for _, el := range imgLayers {
			cels := el.node.Obj("cels")
			cel := cels.Obj(key)
			if cel != nil {
				if cel.Has("link") {
					targetOrig := int(cel.Num("link"))
					if targetOut, ok := frameIndexMap[targetOrig]; ok && targetOut < outIdx {
						fr.Cels = append(fr.Cels, aseprite.Cel{
							Layer:   el.aseIndex,
							Opacity: 255,
							Link:    targetOut,
						})
						continue
					}
					// Resolve linked cel pixels if target frame isn't exported earlier
					cel = core.CelFor(el.node, srcIdx)
				}
				if cel != nil && cel.Has("data") {
					px, msg := core.DecodeCel(cel, bpp)
					if msg == "" {
						fr.Cels = append(fr.Cels, aseprite.Cel{
							Layer:   el.aseIndex,
							X:       int(cel.Num("x")),
							Y:       int(cel.Num("y")),
							W:       int(cel.Num("w")),
							H:       int(cel.Num("h")),
							Opacity: 255,
							Link:    -1,
							Pixels:  px,
						})
						continue
					}
				}
			}
			// If this layer has a tilemap, bake it into a full cel so Aseprite sees exact pixels.
			if tm := el.node.Obj("tilemap"); tm != nil {
				if ts := tilesetByID[tm.Str("tilesetId")]; ts != nil {
					px := rasterizeTilemapRaw(ts, tm, W, H, bpp, transp)
					fr.Cels = append(fr.Cels, aseprite.Cel{
						Layer:   el.aseIndex,
						X:       0,
						Y:       0,
						W:       W,
						H:       H,
						Opacity: 255,
						Link:    -1,
						Pixels:  px,
					})
				}
			}
		}
		frames[outIdx] = fr
	}

	tags := make([]aseprite.Tag, 0, len(run.tags))
	for _, t := range run.tags {
		rep := 0
		if t.Repeat != nil {
			rep = *t.Repeat
		}
		tags = append(tags, aseprite.Tag{
			Name:      t.Name,
			From:      t.From,
			To:        t.To,
			Direction: t.Direction,
			Repeat:    rep,
		})
	}

	var slices []aseprite.Slice
	for _, item := range sprite.Arr("slices") {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		sl := aseprite.Slice{
			Name: o.Str("name"),
			X:    int(o.Num("x")),
			Y:    int(o.Num("y")),
			W:    int(o.Num("w")),
			H:    int(o.Num("h")),
		}
		if ns := o.Obj("nineSlice"); ns != nil {
			sl.HasNineSlice = true
			sl.CenterX = int(ns.Num("x"))
			sl.CenterY = int(ns.Num("y"))
			sl.CenterW = int(ns.Num("w"))
			sl.CenterH = int(ns.Num("h"))
		}
		if piv := o.Obj("pivot"); piv != nil {
			sl.HasPivot = true
			sl.PivotX = int(piv.Num("x"))
			sl.PivotY = int(piv.Num("y"))
		}
		slices = append(slices, sl)
	}

	aseFile := &aseprite.File{
		Width:            W,
		Height:           H,
		Depth:            depth,
		TransparentIndex: transp,
		Palette:          pal,
		Layers:           aseLayers,
		Frames:           frames,
		Tags:             tags,
		Slices:           len(slices),
		SliceList:        slices,
	}
	data, err := aseprite.Encode(aseFile)
	if err != nil {
		return SpriteResult{}, fmt.Errorf("encode aseprite: %w", err)
	}
	return SpriteResult{
		Files:  []SpriteFile{{Name: base + ".aseprite", Mime: "application/octet-stream", Data: data}},
		Width:  W,
		Height: H,
		Frames: len(frames),
	}, nil
}

func rasterizeTilemapRaw(ts, tm *jsonv.Object, W, H, bpp, transp int) []byte {
	out := make([]byte, W*H*bpp)
	if bpp == 1 && transp > 0 {
		for i := range out {
			out[i] = byte(transp)
		}
	}
	tw, th := int(ts.Num("tileWidth")), int(ts.Num("tileHeight"))
	cols, rows := int(tm.Num("cols")), int(tm.Num("rows"))
	cells := tm.Arr("cells")
	tiles := ts.Strings("tiles")
	decoded := map[int][]byte{}
	for r := range rows {
		by := r * th
		if by >= H {
			break
		}
		for c := range cols {
			bx := c * tw
			if bx >= W {
				break
			}
			idx := r*cols + c
			if idx >= len(cells) {
				continue
			}
			tid := int(cells[idx].(float64))
			if tid <= 0 || tid >= len(tiles) || tiles[tid] == "" {
				continue
			}
			tpx, ok := decoded[tid]
			if !ok {
				if raw, ok2 := core.Base64Decode(tiles[tid]); ok2 {
					if dec, msg := core.RLEDecode(raw, bpp, tw*th); msg == "" {
						tpx = dec
					}
				}
				decoded[tid] = tpx
			}
			if tpx == nil {
				continue
			}
			maxTy := min(th, H-by)
			maxTx := min(tw, W-bx)
			for ty := range maxTy {
				copy(out[((by+ty)*W+bx)*bpp:], tpx[(ty*tw)*bpp:(ty*tw+maxTx)*bpp])
			}
		}
	}
	return out
}

func spriteSheetAseSlices(sprite *core.Node, scale int) []any {
	raw := sprite.Arr("slices")
	out := make([]any, 0, len(raw))
	for _, item := range raw {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		key := map[string]any{
			"frame":  0,
			"bounds": sheetRect{X: int(o.Num("x")) * scale, Y: int(o.Num("y")) * scale, W: int(o.Num("w")) * scale, H: int(o.Num("h")) * scale},
		}
		if ns := o.Obj("nineSlice"); ns != nil {
			key["center"] = sheetRect{X: int(ns.Num("x")) * scale, Y: int(ns.Num("y")) * scale, W: int(ns.Num("w")) * scale, H: int(ns.Num("h")) * scale}
		}
		if piv := o.Obj("pivot"); piv != nil {
			key["pivot"] = map[string]int{"x": int(piv.Num("x")) * scale, "y": int(piv.Num("y")) * scale}
		}
		entry := map[string]any{
			"name": o.Str("name"),
			"keys": []any{key},
		}
		if o.Has("kind") {
			entry["data"] = o.Str("kind")
		}
		if o.Has("color") {
			entry["color"] = o.Str("color")
		}
		out = append(out, entry)
	}
	return out
}
