package server

import (
	"context"
	"encoding/base64"
	"fmt"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

type toolHandler = func(ctx context.Context, args *jsonv.Object) (ToolResult, error)

type spriteToolKit struct {
	add         func(name string, schema *z.ObjectSchema, h toolHandler)
	docOf       func(a *jsonv.Object) (*core.Document, error)
	applyHere   func(a *jsonv.Object, ops []any, lbl string) (*core.ApplyResult, WorkspaceHead, error)
	stamp       func(out *jsonv.Object, head WorkspaceHead)
	placeSchema z.Schema
	dbPath      func() string
}

func spriteColorSchema() z.Schema {
	return z.Union(z.Int().Min(0).Max(core.SpriteMaxPalette-1), z.String().Min(1).Max(64))
}

func defaultPixelScale(w, h int) int {
	side := max(w, h)
	return max(1, min(32, (spriteMinSide+side-1)/side))
}

const spriteMinSide = 256

func spriteArgLabel(a *jsonv.Object, def string) string {
	if a.Has("historyLabel") {
		return a.Str("historyLabel")
	}
	return def
}

func transparentHex(s string) bool {
	return len(s) == 9 && s[0] == '#' && strings.EqualFold(s[7:], "00")
}

func spritePaletteArg(a *jsonv.Object, indexed bool) ([]any, error) {
	var pal []any
	for _, v := range a.Arr("palette") {
		switch e := v.(type) {
		case string:
			pal = append(pal, jsonv.NewObject("color", e))
		case *jsonv.Object:
			pal = append(pal, jsonv.Clone(e))
		}
	}
	if indexed && (len(pal) == 0 || !transparentHex(pal[0].(*jsonv.Object).Str("color"))) {
		pal = append([]any{jsonv.NewObject("color", "#00000000", "name", "transparent")}, pal...)
	}
	if len(pal) > core.SpriteMaxPalette {
		return nil, fmt.Errorf("the palette has %d colors with the transparent entry at index 0; the cap is %d", len(pal), core.SpriteMaxPalette)
	}
	return pal, nil
}

func registerSpriteTools(k spriteToolKit) {
	registerSpriteEditTools(k)
	registerSpriteImportTool(k)
	registerRigTools(k)
	registerSpriteAnimTools(k)
	k.add("create_sprite", z.Object(
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "gridWidth", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
		z.Field{Name: "gridHeight", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
		z.Field{Name: "colorMode", Schema: z.Default(z.Enum("indexed", "rgba"), "indexed")},
		z.Field{Name: "palette", Schema: z.Optional(z.Array(z.Union(z.String().Min(1).Max(64), z.Object(
			z.Field{Name: "color", Schema: z.String().Min(1).Max(64)},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(100))},
		))).Max(core.SpriteMaxPalette))},
		z.Field{Name: "frames", Schema: z.Default(z.Int().Min(1).Max(core.SpriteMaxFrames), 1.0)},
		z.Field{Name: "duration", Schema: z.Default(z.Int().Min(1).Max(65_535), 100.0)},
		z.Field{Name: "layers", Schema: z.Optional(z.Array(z.String().Min(1).Max(100)).Min(1).Max(core.SpriteMaxLayers))},
		z.Field{Name: "tags", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
			z.Field{Name: "from", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
			z.Field{Name: "to", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
			z.Field{Name: "direction", Schema: z.Optional(z.Enum("forward", "reverse", "pingpong", "pingpong_reverse"))},
			z.Field{Name: "repeat", Schema: z.Optional(z.Int().Min(0).Max(65_535))},
		)).Max(256))},
		z.Field{Name: "pixelScale", Schema: z.Optional(z.Int().Min(1).Max(64))},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		z.Field{Name: "place", Schema: k.placeSchema},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		gw, gh := int(a.Num("gridWidth")), int(a.Num("gridHeight"))
		indexed := a.Str("colorMode") == "indexed"
		pal, err := spritePaletteArg(a, indexed)
		if err != nil {
			return nil, err
		}
		scale := int(a.Num("pixelScale"))
		if scale == 0 {
			scale = defaultPixelScale(gw, gh)
		}
		frames := make([]any, int(a.Num("frames")))
		for i := range frames {
			frames[i] = jsonv.NewObject("duration", a.Num("duration"))
		}
		names := a.Strings("layers")
		if len(names) == 0 {
			names = []string{"Layer 1"}
		}
		layers := make([]any, len(names))
		for i, n := range names {
			layers[i] = jsonv.NewObject("type", "sprite_layer", "name", n)
		}
		name := a.Str("name")
		if name == "" {
			name = "Sprite"
		}
		node := jsonv.NewObject("type", "sprite", "name", name, "gridWidth", float64(gw), "gridHeight", float64(gh),
			"colorMode", a.Str("colorMode"), "palette", pal, "frames", frames,
			"width", float64(gw*scale), "height", float64(gh*scale), "children", layers)
		if a.Has("tags") {
			node.Set("tags", jsonv.Clone(a.Arr("tags")))
		}
		if !indexed {
			node.Set("transparentIndex", nil)
		}
		for _, key := range []string{"x", "y"} {
			if a.Has(key) {
				node.Set(key, a.Num(key))
			}
		}
		parent, _ := a.Get("parentId")
		here, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		op := jsonv.NewObject("op", "create", "parentId", parent, "node", node)
		if p, use := importPlace(here, a); use {
			op.Set("place", p)
		}
		res, head, err := k.applyHere(a, []any{op}, spriteArgLabel(a, "create sprite"))
		if err != nil {
			return nil, err
		}
		var spriteID string
		for _, id := range res.Created {
			if n := core.GetNode(head.Doc, id); n != nil && n.Str("type") == "sprite" {
				spriteID = id
				break
			}
		}
		sprite := core.GetNode(head.Doc, spriteID)
		palOut := make([]any, 0, len(pal))
		for i, e := range sprite.Arr("palette") {
			palOut = append(palOut, jsonv.NewObject("index", float64(i), "color", e.(*jsonv.Object).Str("color")))
		}
		out := jsonv.NewObject(
			"created", []any{}, "version", float64(head.Version),
			"spriteId", spriteID, "layerIds", jsonv.FromGo(sprite.Strings("children")),
			"gridWidth", float64(gw), "gridHeight", float64(gh), "pixelScale", float64(scale),
			"palette", palOut,
		)
		k.stamp(out, head)
		return resultWithRoots(out, head.Doc, []string{spriteID}), nil
	})

	paintShapeSchema := z.Object(
		z.Field{Name: "type", Schema: z.Enum("line", "rect", "ellipse", "fill", "clear")},
		z.Field{Name: "x", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(2 * core.SpriteMaxGrid))},
		z.Field{Name: "y", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(2 * core.SpriteMaxGrid))},
		z.Field{Name: "x2", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(2 * core.SpriteMaxGrid))},
		z.Field{Name: "y2", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(2 * core.SpriteMaxGrid))},
		z.Field{Name: "w", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "h", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "color", Schema: z.Optional(spriteColorSchema())},
		z.Field{Name: "filled", Schema: z.Optional(z.Bool())},
	)
	paintTransformSchema := z.Object(
		z.Field{Name: "action", Schema: z.Enum("shift", "outline", "recolor")},
		z.Field{Name: "dx", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid))},
		z.Field{Name: "dy", Schema: z.Optional(z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid))},
		z.Field{Name: "wrap", Schema: z.Optional(z.Bool())},
		z.Field{Name: "color", Schema: z.Optional(spriteColorSchema())},
		z.Field{Name: "connectivity", Schema: z.Optional(z.Int().Min(4).Max(8))},
		z.Field{Name: "inside", Schema: z.Optional(z.Bool())},
		z.Field{Name: "map", Schema: z.Optional(z.Array(z.Tuple(spriteColorSchema(), spriteColorSchema())).Min(1).Max(core.SpriteMaxPalette))},
		z.Field{Name: "region", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid - 1)},
			z.Field{Name: "y", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid - 1)},
			z.Field{Name: "w", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
			z.Field{Name: "h", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
		))},
	)
	paintEditItemSchema := z.Object(
		z.Field{Name: "id", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "frame", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxFrames-1), 0.0)},
		z.Field{Name: "shapes", Schema: z.Optional(z.Array(paintShapeSchema).Max(1000))},
		z.Field{Name: "rows", Schema: z.Optional(z.Array(z.String().Max(core.SpriteMaxGrid)).Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "legend", Schema: z.Optional(z.Record(z.String().Min(1).Max(1), spriteColorSchema()))},
		z.Field{Name: "x", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxGrid-1), 0.0)},
		z.Field{Name: "y", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxGrid-1), 0.0)},
		z.Field{Name: "points", Schema: z.Optional(z.Array(z.Tuple(
			z.Int().Min(0).Max(core.SpriteMaxGrid-1), z.Int().Min(0).Max(core.SpriteMaxGrid-1), spriteColorSchema(),
		)).Max(65_536))},
		z.Field{Name: "transform", Schema: z.Optional(paintTransformSchema)},
		z.Field{Name: "unlink", Schema: z.Optional(z.Bool())},
	)

	buildPaintOp := func(doc *core.Document, item *jsonv.Object, defaultID string) (op *jsonv.Object, target spriteTarget, changed int, box [4]int, action string, err error) {
		targetID := item.Str("id")
		if targetID == "" {
			targetID = defaultID
		}
		if targetID == "" {
			return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("paint_pixels requires id")
		}
		t, err := resolveSpriteTarget(doc, targetID, int(item.Num("frame")))
		if err != nil {
			return nil, spriteTarget{}, 0, [4]int{}, "", err
		}
		if owner := core.InstanceOwner(doc, t.layer.Str("id")); owner != nil {
			return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf(`"%s" is an instance: its content comes from the component; edit the component, use overrides or detach it`, owner.Str("id"))
		}
		hasPaint := item.Has("shapes") || item.Has("rows") || item.Has("points")
		trObj := item.Obj("transform")
		if !hasPaint && trObj == nil {
			return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("nothing to paint: pass rows (+ legend), points, shapes, or transform")
		}
		if hasPaint && trObj != nil {
			return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("pass paint inputs (shapes/rows/points) or transform, not both in the same edit")
		}
		if trObj != nil {
			act := trObj.Str("action")
			tr := core.SpritePixelTransform{Kind: act}
			switch act {
			case "shift":
				if !trObj.Has("dx") && !trObj.Has("dy") {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("shift requires dx and/or dy")
				}
				tr.DX = int(trObj.Num("dx"))
				tr.DY = int(trObj.Num("dy"))
				tr.Wrap = trObj.Bool("wrap")
			case "outline":
				v, ok := trObj.Get("color")
				if !ok {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("outline requires color")
				}
				c, err := t.colorValue(doc, v)
				if err != nil {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("outline color: %w", err)
				}
				conn := 4
				if trObj.Has("connectivity") {
					conn = int(trObj.Num("connectivity"))
					if conn != 4 && conn != 8 {
						return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("connectivity must be 4 or 8")
					}
				}
				tr.Color = c
				tr.Connectivity = conn
				tr.Inside = trObj.Bool("inside")
			case "recolor":
				if !trObj.Has("map") {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("recolor requires map [[from, to], ...]")
				}
				for i, raw := range trObj.Arr("map") {
					pair := raw.([]any)
					from, err := t.colorValue(doc, pair[0])
					if err != nil {
						return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("map[%d][0]: %w", i, err)
					}
					to, err := t.colorValue(doc, pair[1])
					if err != nil {
						return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("map[%d][1]: %w", i, err)
					}
					tr.Map = append(tr.Map, core.RecolorPair{From: from, To: to})
				}
			}
			opts := core.SpriteTransformOptions{Unlink: item.Bool("unlink")}
			if r := trObj.Obj("region"); r != nil {
				opts.Region = &core.PixelRegion{X: int(r.Num("x")), Y: int(r.Num("y")), W: int(r.Num("w")), H: int(r.Num("h"))}
			}
			res, err := core.TransformSpritePixels(doc, t.sprite.Str("id"), t.layer.Str("id"), t.frame, tr, opts)
			if err != nil {
				return nil, spriteTarget{}, 0, [4]int{}, "", err
			}
			var b [4]int
			if res.Box != nil {
				b = [4]int{res.Box.X, res.Box.Y, res.Box.W, res.Box.H}
			}
			return res.Op, t, res.Changed, b, act, nil
		}
		before, err := t.layerGrid()
		if err != nil {
			return nil, spriteTarget{}, 0, [4]int{}, "", err
		}
		g := &pixelGrid{before.w, before.h, before.bpp, append([]byte(nil), before.px...)}
		color := func(v any, where string) ([]byte, error) {
			c, err := t.colorValue(doc, v)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", where, err)
			}
			return c, nil
		}
		for i, raw := range item.Arr("shapes") {
			s := raw.(*jsonv.Object)
			where := fmt.Sprintf("shapes[%d] (%s)", i, s.Str("type"))
			if s.Str("type") == "clear" {
				if t.transparent == nil {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("%s: sprite %q has no transparent index", where, t.sprite.Str("id"))
				}
				x, y, w, h := 0, 0, g.w, g.h
				if s.Has("w") || s.Has("h") || s.Has("x") || s.Has("y") {
					x, y, w, h = int(s.Num("x")), int(s.Num("y")), int(s.Num("w")), int(s.Num("h"))
					if !s.Has("w") || !s.Has("h") {
						return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("%s: a clear with a region needs x, y, w and h", where)
					}
				}
				drawRect(g, x, y, w, h, true, t.transparent)
				continue
			}
			v, hasColor := s.Get("color")
			if !hasColor {
				return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("%s needs a color", where)
			}
			c, err := color(v, where)
			if err != nil {
				return nil, spriteTarget{}, 0, [4]int{}, "", err
			}
			need := map[string][]string{"line": {"x", "y", "x2", "y2"}, "rect": {"x", "y", "w", "h"}, "ellipse": {"x", "y", "w", "h"}, "fill": {"x", "y"}}[s.Str("type")]
			for _, key := range need {
				if !s.Has(key) {
					return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("%s needs %s", where, strings.Join(need, ", "))
				}
			}
			x, y := int(s.Num("x")), int(s.Num("y"))
			switch s.Str("type") {
			case "line":
				drawLine(g, x, y, int(s.Num("x2")), int(s.Num("y2")), c)
			case "rect":
				drawRect(g, x, y, int(s.Num("w")), int(s.Num("h")), s.Bool("filled"), c)
			case "ellipse":
				drawEllipse(g, x, y, int(s.Num("w")), int(s.Num("h")), s.Bool("filled"), c)
			case "fill":
				floodFill(g, x, y, c)
			}
		}
		if item.Has("rows") {
			legend := item.Obj("legend")
			ox, oy := int(item.Num("x")), int(item.Num("y"))
			cache := map[rune][]byte{}
			for r, row := range item.Strings("rows") {
				col := 0
				for _, ch := range row {
					x, y := ox+col, oy+r
					col++
					if ch == ' ' {
						continue
					}
					if x >= g.w || y >= g.h {
						return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("rows[%d] column %d is outside the %d×%d grid (origin %d,%d)", r, col-1, g.w, g.h, ox, oy)
					}
					c, ok := cache[ch]
					if !ok {
						var v any
						if legend != nil {
							v, ok = legend.Get(string(ch))
						}
						if !ok {
							if ch != '.' {
								return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("rows[%d] column %d: symbol %q is not in the legend", r, col-1, string(ch))
							}
							v = "."
						}
						var err error
						if c, err = color(v, fmt.Sprintf("legend %q", string(ch))); err != nil {
							return nil, spriteTarget{}, 0, [4]int{}, "", err
						}
						cache[ch] = c
					}
					g.set(x, y, c)
				}
			}
		}
		for i, raw := range item.Arr("points") {
			p := raw.([]any)
			x, y := int(p[0].(float64)), int(p[1].(float64))
			if x >= g.w || y >= g.h {
				return nil, spriteTarget{}, 0, [4]int{}, "", fmt.Errorf("points[%d] (%d,%d) is outside the %d×%d grid", i, x, y, g.w, g.h)
			}
			c, err := color(p[2], fmt.Sprintf("points[%d]", i))
			if err != nil {
				return nil, spriteTarget{}, 0, [4]int{}, "", err
			}
			g.set(x, y, c)
		}
		paintOp, sum := paintOpFor(t, before, g, item.Bool("unlink"))
		return paintOp, t, sum.changed, sum.box, "", nil
	}

	k.add("paint_pixels", z.Object(
		z.Field{Name: "id", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "frame", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxFrames-1), 0.0)},
		z.Field{Name: "shapes", Schema: z.Optional(z.Array(paintShapeSchema).Max(1000))},
		z.Field{Name: "rows", Schema: z.Optional(z.Array(z.String().Max(core.SpriteMaxGrid)).Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "legend", Schema: z.Optional(z.Record(z.String().Min(1).Max(1), spriteColorSchema()))},
		z.Field{Name: "x", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxGrid-1), 0.0)},
		z.Field{Name: "y", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxGrid-1), 0.0)},
		z.Field{Name: "points", Schema: z.Optional(z.Array(z.Tuple(
			z.Int().Min(0).Max(core.SpriteMaxGrid-1), z.Int().Min(0).Max(core.SpriteMaxGrid-1), spriteColorSchema(),
		)).Max(65_536))},
		z.Field{Name: "transform", Schema: z.Optional(paintTransformSchema)},
		z.Field{Name: "edits", Schema: z.Optional(z.Array(paintEditItemSchema).Min(1).Max(200))},
		z.Field{Name: "unlink", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		if a.Has("edits") {
			if a.Has("shapes") || a.Has("rows") || a.Has("points") || a.Has("transform") {
				return nil, fmt.Errorf("pass edits or single-edit fields (shapes/rows/points/transform), not both")
			}
			curDoc := doc
			var ops []any
			var results []any
			totalChanged := 0
			for i, raw := range a.Arr("edits") {
				item := raw.(*jsonv.Object)
				op, t, changed, box, act, err := buildPaintOp(curDoc, item, a.Str("id"))
				if err != nil {
					return nil, fmt.Errorf("edits[%d]: %w", i, err)
				}
				entry := jsonv.NewObject("layerId", t.layer.Str("id"), "spriteId", t.sprite.Str("id"), "frame", float64(t.frame), "changed", float64(changed))
				if act != "" {
					entry.Set("action", act)
				}
				if op != nil {
					entry.Set("box", jsonv.NewObject("x", float64(box[0]), "y", float64(box[1]), "w", float64(box[2]), "h", float64(box[3])))
					ops = append(ops, op)
					probe, err := core.ApplyOpsCOW(curDoc, []any{op}, nil)
					if err != nil {
						return nil, fmt.Errorf("edits[%d]: %w", i, err)
					}
					curDoc = probe.Doc
					totalChanged += changed
				}
				results = append(results, entry)
			}
			if len(ops) == 0 {
				out := jsonv.NewObject("edits", results, "changed", 0.0)
				return jsonv.NewObject("content", []any{jsonv.NewObject("type", "text", "text", "nothing changed: every pixel already had that value")}, "structuredContent", out), nil
			}
			_, head, err := k.applyHere(a, ops, spriteArgLabel(a, fmt.Sprintf("paint pixels (%d edit(s))", len(ops))))
			if err != nil {
				return nil, err
			}
			out := jsonv.NewObject("version", float64(head.Version), "edits", results, "changed", float64(totalChanged))
			k.stamp(out, head)
			return jsonResult(out), nil
		}
		op, t, changed, box, act, err := buildPaintOp(doc, a, "")
		if err != nil {
			return nil, err
		}
		if op == nil {
			out := jsonv.NewObject("id", t.layer.Str("id"), "layerId", t.layer.Str("id"), "spriteId", t.sprite.Str("id"), "frame", float64(t.frame), "changed", 0.0)
			if act != "" {
				out.Set("action", act)
			}
			return jsonv.NewObject("content", []any{jsonv.NewObject("type", "text", "text", "nothing changed: every pixel already had that value")}, "structuredContent", out), nil
		}
		defLbl := "paint pixels"
		if act != "" {
			defLbl = "transform pixels: " + act
		}
		_, head, err := k.applyHere(a, []any{op}, spriteArgLabel(a, defLbl))
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject(
			"version", float64(head.Version),
			"id", t.layer.Str("id"), "layerId", t.layer.Str("id"), "spriteId", t.sprite.Str("id"), "frame", float64(t.frame),
			"changed", float64(changed),
			"box", jsonv.NewObject("x", float64(box[0]), "y", float64(box[1]), "w", float64(box[2]), "h", float64(box[3])),
		)
		if act != "" {
			out.Set("action", act)
		}
		k.stamp(out, head)
		return jsonResult(out), nil
	})

	k.add("get_pixels", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "frame", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxFrames-1), 0.0)},
		z.Field{Name: "region", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid - 1)},
			z.Field{Name: "y", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid - 1)},
			z.Field{Name: "w", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
			z.Field{Name: "h", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
		))},
		z.Field{Name: "format", Schema: z.Default(z.Enum("rows", "png"), "rows")},
		z.Field{Name: "scale", Schema: z.Default(z.Int().Min(1).Max(32), 1.0)},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		frame := int(a.Num("frame"))
		t, err := resolveSpriteTarget(doc, a.Str("id"), frame)
		if err != nil {
			return nil, err
		}
		composite := core.GetNode(doc, a.Str("id")).Str("type") == "sprite"
		W, H := t.gridSize()
		x, y, w, h := 0, 0, W, H
		if r := a.Obj("region"); r != nil {
			x, y, w, h = int(r.Num("x")), int(r.Num("y")), int(r.Num("w")), int(r.Num("h"))
			if x+w > W || y+h > H {
				return nil, fmt.Errorf("region %d,%d %d×%d reaches past the %d×%d grid", x, y, w, h, W, H)
			}
		}
		var g *pixelGrid
		if composite {
			r, err := core.SpriteRaster(doc, t.sprite.Str("id"), float64(frame))
			if err != nil {
				return nil, err
			}
			g = &pixelGrid{r.Width, r.Height, 4, r.Data}
		} else if g, err = t.layerGrid(); err != nil {
			return nil, err
		}
		source := "layer " + t.layer.Str("id")
		if composite {
			source = "composite of " + t.sprite.Str("id")
		}
		sc := jsonv.NewObject("id", a.Str("id"), "frame", float64(frame), "x", float64(x), "y", float64(y), "w", float64(w), "h", float64(h))
		if a.Str("format") == "png" {
			rgba := layerRGBA(doc, t, g)
			s := int(a.Num("scale"))
			out := make([]byte, w*s*h*s*4)
			for yy := range h * s {
				for xx := range w * s {
					copy(out[(yy*w*s+xx)*4:], rgba[((y+yy/s)*g.w+x+xx/s)*4:((y+yy/s)*g.w+x+xx/s)*4+4])
				}
			}
			sc.Set("scale", float64(s))
			return jsonv.NewObject("content", []any{
				jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(core.EncodePNG(w*s, h*s, out)), "mimeType", "image/png"),
				jsonv.NewObject("type", "text", "text", fmt.Sprintf("%s, frame %d, region %d,%d %d×%d, scale %d", source, frame, x, y, w, h, s)),
			}, "structuredContent", sc), nil
		}
		if w > pixelRowsCap || h > pixelRowsCap {
			return nil, fmt.Errorf("rows cover up to %d×%d pixels; pass a region or format \"png\"", pixelRowsCap, pixelRowsCap)
		}
		var read pixelRead
		if !composite && t.bpp == 1 {
			read, err = readIndexedRows(t, doc, g, x, y, w, h)
		} else {
			read, err = readColorRows(g, x, y, w, h)
		}
		if err != nil {
			return nil, err
		}
		sc.Set("rows", jsonv.FromGo(read.rows))
		sc.Set("legend", read.legend)
		var b strings.Builder
		fmt.Fprintf(&b, "%s, frame %d, region %d,%d %d×%d\n", source, frame, x, y, w, h)
		b.WriteString(strings.Join(read.rows, "\n"))
		b.WriteString("\nlegend: ")
		parts := make([]string, 0, read.legend.Len())
		for _, key := range read.legend.Keys() {
			v, _ := read.legend.Get(key)
			switch e := v.(type) {
			case *jsonv.Object:
				parts = append(parts, fmt.Sprintf("%s=%s (%s)", key, jsonv.FormatNumber(e.Num("index")), e.Str("color")))
			default:
				parts = append(parts, fmt.Sprintf("%s=%v", key, e))
			}
		}
		b.WriteString(strings.Join(parts, ", "))
		return jsonv.NewObject("content", []any{jsonv.NewObject("type", "text", "text", b.String())}, "structuredContent", sc), nil
	})
}

func layerRGBA(doc *core.Document, t spriteTarget, g *pixelGrid) []byte {
	if g.bpp == 4 {
		return g.px
	}
	pal := core.PaletteRGBA(doc, t.sprite)
	out := make([]byte, g.w*g.h*4)
	for i, v := range g.px {
		if t.transparent != nil && v == t.transparent[0] || int(v) >= len(pal) || pal[v] == nil {
			continue
		}
		for k := range 4 {
			out[i*4+k] = byte(pal[v][k])
		}
	}
	return out
}

func spriteOf(doc *core.Document, id string) (*core.Node, error) {
	n := core.GetNode(doc, id)
	if n == nil {
		return nil, fmt.Errorf("node %q not found", id)
	}
	if n.Str("type") == "sprite_layer" {
		pid, _ := n.Get("parentId")
		s, _ := pid.(string)
		n = core.GetNode(doc, s)
	}
	if n == nil || n.Str("type") != "sprite" {
		return nil, fmt.Errorf("%q is not a sprite", id)
	}
	return n, nil
}

func paletteEntry(v any) *jsonv.Object {
	switch e := v.(type) {
	case string:
		return jsonv.NewObject("color", e)
	case *jsonv.Object:
		return jsonv.Clone(e).(*jsonv.Object)
	}
	return nil
}

func spriteLayers(doc *core.Document, sprite *core.Node) []*core.Node {
	var out []*core.Node
	for _, id := range sprite.Strings("children") {
		if l := core.GetNode(doc, id); l != nil && l.Str("type") == "sprite_layer" {
			out = append(out, l)
		}
	}
	return out
}

func remapLayerCels(layer *core.Node, table [256]byte) (*jsonv.Object, bool, error) {
	cels := layer.Obj("cels")
	next := jsonv.NewObject()
	changed := false
	for _, key := range cels.Keys() {
		cel := cels.Obj(key)
		if !cel.Has("data") {
			next.Set(key, jsonv.Clone(cel))
			continue
		}
		px, msg := core.DecodeCel(cel, 1)
		if msg != "" {
			return nil, false, fmt.Errorf("cel %s of %q: %s", key, layer.Str("id"), msg)
		}
		for i, v := range px {
			if table[v] != v {
				px[i] = table[v]
				changed = true
			}
		}
		c := jsonv.Clone(cel).(*jsonv.Object)
		c.Set("data", core.EncodeCel(px, 1))
		next.Set(key, c)
	}
	return next, changed, nil
}

func usedIndexes(layers []*core.Node) ([256]bool, error) {
	var used [256]bool
	for _, l := range layers {
		cels := l.Obj("cels")
		for _, key := range cels.Keys() {
			cel := cels.Obj(key)
			if !cel.Has("data") {
				continue
			}
			px, msg := core.DecodeCel(cel, 1)
			if msg != "" {
				return used, fmt.Errorf("cel %s of %q: %s", key, l.Str("id"), msg)
			}
			for _, v := range px {
				used[v] = true
			}
		}
	}
	return used, nil
}

func registerSpriteEditTools(k spriteToolKit) {
	paletteItem := z.Union(z.String().Min(1).Max(64), z.Object(
		z.Field{Name: "color", Schema: z.String().Min(1).Max(64)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(100))},
	))
	k.add("set_palette", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "colors", Schema: z.Optional(z.Array(paletteItem).Max(core.SpriteMaxPalette))},
		z.Field{Name: "set", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "index", Schema: z.Int().Min(0).Max(core.SpriteMaxPalette - 1)},
			z.Field{Name: "color", Schema: z.String().Min(1).Max(64)},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(100))},
		)).Max(core.SpriteMaxPalette))},
		z.Field{Name: "add", Schema: z.Optional(z.Array(paletteItem).Max(core.SpriteMaxPalette))},
		z.Field{Name: "fromTokens", Schema: z.Optional(z.Object(
			z.Field{Name: "prefix", Schema: z.Optional(z.String().Max(100))},
			z.Field{Name: "tokens", Schema: z.Optional(z.Array(z.String().Min(1).Max(101)).Min(1).Max(core.SpriteMaxPalette))},
			z.Field{Name: "replace", Schema: z.Optional(z.Bool())},
			z.Field{Name: "sortByLuminance", Schema: z.Optional(z.Bool())},
		))},
		z.Field{Name: "remap", Schema: z.Optional(z.Array(z.Tuple(z.Int().Min(0).Max(core.SpriteMaxPalette-1), z.Int().Min(0).Max(core.SpriteMaxPalette-1))).Max(core.SpriteMaxPalette))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		if !a.Has("colors") && !a.Has("set") && !a.Has("add") && !a.Has("remap") && !a.Has("fromTokens") {
			return nil, fmt.Errorf("nothing to change: pass colors, set, add, fromTokens or remap")
		}
		indexed := sprite.Str("colorMode") == "indexed"
		var pal []any
		if a.Has("colors") {
			for _, v := range a.Arr("colors") {
				pal = append(pal, paletteEntry(v))
			}
		} else {
			for _, v := range sprite.Arr("palette") {
				pal = append(pal, jsonv.Clone(v))
			}
		}
		for i, raw := range a.Arr("set") {
			s := raw.(*jsonv.Object)
			idx := int(s.Num("index"))
			if idx > len(pal) {
				return nil, fmt.Errorf("set[%d]: index %d is past the end of the palette (%d colors); use add", i, idx, len(pal))
			}
			e := jsonv.NewObject("color", s.Str("color"))
			if s.Has("name") {
				e.Set("name", s.Str("name"))
			}
			if idx == len(pal) {
				pal = append(pal, e)
			} else {
				pal[idx] = e
			}
		}
		firstAdded := len(pal)
		for _, v := range a.Arr("add") {
			pal = append(pal, paletteEntry(v))
		}
		if ft := a.Obj("fromTokens"); ft != nil {
			opts := core.TokenRampOptions{
				Prefix: ft.Str("prefix"),
				Tokens: ft.Strings("tokens"),
				Mode:   core.ModeOf(doc, sprite),
			}
			if ft.Has("sortByLuminance") {
				b := ft.Bool("sortByLuminance")
				opts.SortByLuminance = &b
			}
			ramp := core.PaletteRampFromTokens(doc, opts)
			if len(ramp) == 0 {
				return nil, fmt.Errorf("fromTokens matched no color tokens (prefix %q)", opts.Prefix)
			}
			if ft.Bool("replace") {
				pal = nil
				if indexed {
					pal = append(pal, jsonv.NewObject("color", "#00000000", "name", "transparent"))
				}
				firstAdded = len(pal)
			} else if !a.Has("add") {
				firstAdded = len(pal)
			}
			for _, entry := range ramp {
				pal = append(pal, jsonv.NewObject("color", entry.Color, "name", entry.Name))
			}
		}
		if len(pal) > core.SpriteMaxPalette {
			return nil, fmt.Errorf("the palette would have %d colors; the cap is %d", len(pal), core.SpriteMaxPalette)
		}
		layers := spriteLayers(doc, sprite)
		var ops []any
		if a.Has("remap") {
			if !indexed {
				return nil, fmt.Errorf("remap rewrites palette indexes; sprite %q is rgba", sprite.Str("id"))
			}
			var table [256]byte
			for i := range table {
				table[i] = byte(i)
			}
			for _, raw := range a.Arr("remap") {
				pair := raw.([]any)
				table[int(pair[0].(float64))] = byte(pair[1].(float64))
			}
			for _, l := range layers {
				cels, changed, err := remapLayerCels(l, table)
				if err != nil {
					return nil, err
				}
				if changed {
					ops = append(ops, jsonv.NewObject("op", "update", "id", l.Str("id"), "props", jsonv.NewObject("cels", cels)))
				}
			}
		}
		ops = append([]any{jsonv.NewObject("op", "update", "id", sprite.Str("id"), "props", jsonv.NewObject("palette", pal))}, ops...)
		if indexed {
			probe, err := core.ApplyOpsCOW(doc, ops, nil)
			if err != nil {
				return nil, err
			}
			used, err := usedIndexes(spriteLayers(probe.Doc, core.GetNode(probe.Doc, sprite.Str("id"))))
			if err != nil {
				return nil, err
			}
			var missing []string
			for i := len(pal); i < 256; i++ {
				if used[i] {
					missing = append(missing, fmt.Sprint(i))
				}
			}
			if len(missing) > 0 {
				return nil, fmt.Errorf("pixels still use index(es) %s, past the end of the %d-color palette; keep those entries or remap them", strings.Join(missing, ", "), len(pal))
			}
		}
		_, head, err := k.applyHere(a, ops, spriteArgLabel(a, "set palette"))
		if err != nil {
			return nil, err
		}
		palOut := make([]any, 0, len(pal))
		for i, e := range pal {
			palOut = append(palOut, jsonv.NewObject("index", float64(i), "color", e.(*jsonv.Object).Str("color")))
		}
		out := jsonv.NewObject("version", float64(head.Version), "spriteId", sprite.Str("id"), "palette", palOut, "remappedLayers", float64(len(ops)-1))
		if a.Has("add") || a.Has("fromTokens") {
			added := []any{}
			for i := firstAdded; i < len(pal); i++ {
				added = append(added, float64(i))
			}
			out.Set("added", added)
		}
		k.stamp(out, head)
		return jsonResult(out), nil
	})

	k.add("edit_frames", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "action", Schema: z.Optional(z.Enum("insert", "delete", "move", "duplicate"))},
		z.Field{Name: "at", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames))},
		z.Field{Name: "count", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxFrames))},
		z.Field{Name: "to", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))},
		z.Field{Name: "durations", Schema: z.Optional(z.Array(z.Int().Min(1).Max(65_535)).Min(1).Max(core.SpriteMaxFrames))},
		z.Field{Name: "frameDurations", Schema: z.Optional(z.Union(z.Int().Min(1).Max(65_535), z.Array(z.Int().Min(1).Max(65_535)).Min(1).Max(core.SpriteMaxFrames)))},
		z.Field{Name: "tags", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
			z.Field{Name: "from", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
			z.Field{Name: "to", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
			z.Field{Name: "direction", Schema: z.Optional(z.Enum("forward", "reverse", "pingpong", "pingpong_reverse"))},
			z.Field{Name: "repeat", Schema: z.Optional(z.Int().Min(0).Max(65_535))},
		)).Max(256))},
		label(), batch(), workspaceID(),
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
		if !a.Has("action") && !a.Has("frameDurations") && !a.Has("tags") {
			return nil, fmt.Errorf("nothing to change: pass action, frameDurations or tags")
		}
		var ops []any
		if a.Has("action") {
			if !a.Has("at") {
				return nil, fmt.Errorf("%s needs at (a frame index, from 0)", a.Str("action"))
			}
			op := jsonv.NewObject("op", "sprite_frames", "id", id, "action", a.Str("action"), "at", a.Num("at"))
			for _, key := range []string{"count", "to", "durations"} {
				if v, ok := a.Get(key); ok {
					op.Set(key, jsonv.Clone(v))
				}
			}
			ops = append(ops, op)
		} else {
			for _, key := range []string{"at", "count", "to", "durations"} {
				if a.Has(key) {
					return nil, fmt.Errorf("%s goes with action", key)
				}
			}
		}
		if a.Has("frameDurations") || a.Has("tags") {
			n := len(sprite.Arr("frames"))
			if len(ops) > 0 {
				probe, err := core.ApplyOpsCOW(doc, ops, nil)
				if err != nil {
					return nil, err
				}
				n = len(core.GetNode(probe.Doc, id).Arr("frames"))
			}
			props := jsonv.NewObject()
			if v, ok := a.Get("frameDurations"); ok {
				var ds []any
				if list, isList := v.([]any); isList {
					if len(list) != n {
						return nil, fmt.Errorf("frameDurations has %d entries; the sprite has %d frame(s) after this edit", len(list), n)
					}
					ds = list
				} else {
					ds = make([]any, n)
					for i := range ds {
						ds[i] = v
					}
				}
				frames := make([]any, n)
				for i, d := range ds {
					frames[i] = jsonv.NewObject("duration", d)
				}
				props.Set("frames", frames)
			}
			if a.Has("tags") {
				props.Set("tags", jsonv.Clone(a.Arr("tags")))
			}
			ops = append(ops, jsonv.NewObject("op", "update", "id", id, "props", props))
		}
		_, head, err := k.applyHere(a, ops, spriteArgLabel(a, "edit frames"))
		if err != nil {
			return nil, err
		}
		after := core.GetNode(head.Doc, id)
		durations := []any{}
		for _, f := range after.Arr("frames") {
			durations = append(durations, f.(*jsonv.Object).Num("duration"))
		}
		out := jsonv.NewObject("version", float64(head.Version), "spriteId", id, "frames", float64(len(durations)), "durations", durations, "tags", jsonv.Clone(after.Arr("tags")))
		k.stamp(out, head)
		return jsonResult(out), nil
	})

	k.add("edit_sprite_meta", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "layerGroups", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "id", Schema: core.BoneIDSchema},
			z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
			z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(core.BoneIDSchema))},
			z.Field{Name: "visible", Schema: z.Optional(z.Bool())},
			z.Field{Name: "collapsed", Schema: z.Optional(z.Bool())},
		)).Max(core.SpriteMaxGroups))},
		z.Field{Name: "assignLayers", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "layerId", Schema: z.String().Min(1)},
			z.Field{Name: "groupId", Schema: z.Nullable(core.BoneIDSchema)},
		)).Max(core.SpriteMaxLayers))},
		z.Field{Name: "slices", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "id", Schema: core.BoneIDSchema},
			z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
			z.Field{Name: "x", Schema: z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid)},
			z.Field{Name: "y", Schema: z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid)},
			z.Field{Name: "w", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
			z.Field{Name: "h", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
			z.Field{Name: "pivot", Schema: z.Optional(z.Object(
				z.Field{Name: "x", Schema: z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid)},
				z.Field{Name: "y", Schema: z.Int().Min(-core.SpriteMaxGrid).Max(core.SpriteMaxGrid)},
			))},
			z.Field{Name: "nineSlice", Schema: z.Optional(z.Object(
				z.Field{Name: "x", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid)},
				z.Field{Name: "y", Schema: z.Int().Min(0).Max(core.SpriteMaxGrid)},
				z.Field{Name: "w", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
				z.Field{Name: "h", Schema: z.Int().Min(1).Max(core.SpriteMaxGrid)},
			))},
			z.Field{Name: "kind", Schema: z.Optional(z.Enum("slice", "hitbox", "hurtbox", "anchor"))},
			z.Field{Name: "color", Schema: z.Optional(z.String().Min(1).Max(200))},
		)).Max(core.SpriteMaxSlices))},
		z.Field{Name: "extractTileset", Schema: z.Optional(z.Object(
			z.Field{Name: "layerId", Schema: z.String().Min(1)},
			z.Field{Name: "frame", Schema: z.Default(z.Int().Min(0).Max(core.SpriteMaxFrames-1), 0.0)},
			z.Field{Name: "tileWidth", Schema: z.Int().Min(1).Max(256)},
			z.Field{Name: "tileHeight", Schema: z.Int().Min(1).Max(256)},
			z.Field{Name: "name", Schema: z.Optional(z.String().Min(1).Max(100))},
			z.Field{Name: "keepCels", Schema: z.Optional(z.Bool())},
		))},
		z.Field{Name: "stampTiles", Schema: z.Optional(z.Object(
			z.Field{Name: "layerId", Schema: z.String().Min(1)},
			z.Field{Name: "stamps", Schema: z.Array(z.Object(
				z.Field{Name: "col", Schema: z.Int().Min(0).Max(255)},
				z.Field{Name: "row", Schema: z.Int().Min(0).Max(255)},
				z.Field{Name: "tile", Schema: z.Int().Min(0).Max(core.SpriteMaxTiles - 1)},
			)).Min(1).Max(4096)},
		))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		if owner := core.InstanceOwner(doc, sprite.Str("id")); owner != nil {
			return nil, fmt.Errorf(`"%s" is an instance: its content comes from the component; edit the component, use overrides or detach it`, owner.Str("id"))
		}
		if !a.Has("layerGroups") && !a.Has("assignLayers") && !a.Has("slices") && !a.Has("extractTileset") && !a.Has("stampTiles") {
			return nil, fmt.Errorf("nothing to change: pass layerGroups, assignLayers, slices, extractTileset or stampTiles")
		}
		spriteID := sprite.Str("id")
		var ops []any
		spriteProps := jsonv.NewObject()
		if a.Has("layerGroups") {
			spriteProps.Set("layerGroups", jsonv.Clone(a.Arr("layerGroups")))
		}
		if a.Has("slices") {
			spriteProps.Set("slices", jsonv.Clone(a.Arr("slices")))
		}
		if spriteProps.Len() > 0 {
			ops = append(ops, jsonv.NewObject("op", "update", "id", spriteID, "props", spriteProps))
		}
		for _, item := range a.Arr("assignLayers") {
			row := item.(*jsonv.Object)
			lid := row.Str("layerId")
			l := core.GetNode(doc, lid)
			if l == nil || l.Str("type") != "sprite_layer" || l.Str("parentId") != spriteID {
				return nil, fmt.Errorf("layer %q is not a layer of sprite %q", lid, spriteID)
			}
			gv, _ := row.Get("groupId")
			ops = append(ops, jsonv.NewObject("op", "update", "id", lid, "props", jsonv.NewObject("groupId", gv)))
		}
		var extractedUnique int
		var extractedID string
		if ext := a.Obj("extractTileset"); ext != nil {
			res, err := core.ExtractTilesetFromLayer(doc, spriteID, ext.Str("layerId"), int(ext.Num("frame")), int(ext.Num("tileWidth")), int(ext.Num("tileHeight")), core.ExtractTilesetOptions{
				Name:     ext.Str("name"),
				KeepCels: ext.Bool("keepCels"),
			})
			if err != nil {
				return nil, err
			}
			extractedUnique = res.UniqueTiles
			extractedID = res.Tileset.Str("id")
			ops = append(ops, res.Ops...)
		}
		if st := a.Obj("stampTiles"); st != nil {
			workDoc := doc
			if len(ops) > 0 {
				probe, err := core.ApplyOpsCOW(doc, ops, nil)
				if err != nil {
					return nil, err
				}
				workDoc = probe.Doc
			}
			rawStamps := st.Arr("stamps")
			stamps := make([]core.TileStamp, len(rawStamps))
			for i, item := range rawStamps {
				o := item.(*jsonv.Object)
				stamps[i] = core.TileStamp{Col: int(o.Num("col")), Row: int(o.Num("row")), Tile: int(o.Num("tile"))}
			}
			sops := core.StampTilemapOps(workDoc, spriteID, st.Str("layerId"), stamps)
			if sops == nil {
				return nil, fmt.Errorf("layer %q has no tilemap or no cells changed", st.Str("layerId"))
			}
			ops = append(ops, sops...)
		}
		_, head, err := k.applyHere(a, ops, spriteArgLabel(a, "edit sprite metadata"))
		if err != nil {
			return nil, err
		}
		after := core.GetNode(head.Doc, spriteID)
		out := jsonv.NewObject(
			"spriteId", spriteID,
			"version", float64(head.Version),
			"layerGroups", jsonv.Clone(after.Arr("layerGroups")),
			"slices", jsonv.Clone(after.Arr("slices")),
			"tilesetCount", float64(len(after.Arr("tilesets"))),
		)
		if extractedID != "" {
			out.Set("tilesetId", extractedID)
			out.Set("uniqueTiles", float64(extractedUnique))
		}
		k.stamp(out, head)
		return jsonResult(out), nil
	})

	k.add("export_sprite", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "format", Schema: z.Optional(z.Enum(export.SpriteSheet, export.SpriteGIF, export.SpriteWebP, export.SpriteFrames, export.SpriteFilmstrip, export.SpriteAse))},
		z.Field{Name: "tag", Schema: z.Optional(z.String().Min(1).Max(100))},
		z.Field{Name: "layout", Schema: z.Default(z.Enum("rows", "columns", "packed"), "rows")},
		z.Field{Name: "padding", Schema: z.Default(z.Int().Min(0).Max(64), 0.0)},
		z.Field{Name: "scale", Schema: z.Optional(z.Int().Min(1).Max(64))},
		z.Field{Name: "json", Schema: z.Default(z.Enum("paprika", "aseprite", "godot"), "paprika")},
		z.Field{Name: "once", Schema: z.Optional(z.Bool())},
		z.Field{Name: "columns", Schema: z.Optional(z.Int().Min(1).Max(64))},
		z.Field{Name: "playOrder", Schema: z.Optional(z.Bool())},
		z.Field{Name: "showRig", Schema: z.Optional(z.Bool())},
		z.Field{Name: "onion", Schema: onionFieldSchema()},
		z.Field{Name: "name", Schema: z.Optional(z.String().Min(1).Max(120))},
		z.Field{Name: "dir", Schema: z.Optional(z.String().Min(1).Max(500))},
		z.Field{Name: "audit", Schema: z.Optional(z.Bool())},
		z.Field{Name: "path", Schema: z.Optional(z.String().Min(1).Max(500))},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if a.Has("dir") && a.Has("path") {
			return nil, fmt.Errorf("pass dir or path, not both")
		}
		doc, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		sprite, err := spriteOf(doc, a.Str("id"))
		if err != nil {
			return nil, err
		}
		onion, err := parseOnionArg(a)
		if err != nil {
			return nil, err
		}
		auditMode := a.Bool("audit")
		format := a.Str("format")
		if format == "" {
			if auditMode {
				format = export.SpriteFilmstrip
			} else {
				format = export.SpriteSheet
			}
		}
		if a.Has("path") && format != export.SpriteFilmstrip {
			return nil, fmt.Errorf(`path is only supported for format "filmstrip"; use dir for multi-file exports`)
		}
		scale := int(a.Num("scale"))
		if scale == 0 {
			if auditMode {
				scale = defaultPreviewScale(int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight")))
			} else {
				scale = 1
			}
		}
		playOrder := a.Bool("playOrder")
		if !a.Has("playOrder") && auditMode {
			playOrder = true
		}
		showRig := a.Bool("showRig")
		if !a.Has("showRig") && auditMode {
			showRig = sprite.Obj("rig") != nil && len(sprite.Obj("rig").Arr("bones")) > 0
		}
		base := spriteBaseName(a.Str("name"))
		if !a.Has("name") {
			base = spriteBaseName(sprite.Str("name"))
		}
		res, err := export.ExportSprite(doc, sprite.Str("id"), base, export.SpriteOptions{
			Format: format, Tag: a.Str("tag"), Layout: a.Str("layout"),
			Padding: int(a.Num("padding")), Scale: scale, JSON: a.Str("json"), Once: a.Bool("once"),
			Columns: int(a.Num("columns")), PlayOrder: playOrder, ShowRig: showRig, Onion: onion,
		})
		if err != nil {
			return nil, err
		}
		files := []any{}
		var content []any
		savedPath := ""
		for i, f := range res.Files {
			entry := jsonv.NewObject("name", f.Name, "mimeType", f.Mime, "bytes", float64(len(f.Data)))
			switch {
			case a.Str("path") != "" && i == 0:
				abs, err := writeScreenshot(k.dbPath(), a.Str("path"), f.Data)
				if err != nil {
					return nil, err
				}
				entry.Set("path", abs)
				savedPath = abs
			case a.Str("dir") != "":
				p, err := writeScreenshot(k.dbPath(), a.Str("dir")+"/"+f.Name, f.Data)
				if err != nil {
					return nil, err
				}
				entry.Set("path", p)
			default:
				switch {
				case strings.HasPrefix(f.Mime, "image/"):
					content = append(content, jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(f.Data), "mimeType", f.Mime))
				case f.Mime == "application/json" || strings.HasPrefix(f.Mime, "text/"):
					content = append(content, jsonv.NewObject("type", "text", "text", string(f.Data)))
				default:
					content = append(content, jsonv.NewObject("type", "resource", "resource", jsonv.NewObject("uri", "paprika://export/"+f.Name, "mimeType", f.Mime, "blob", base64.StdEncoding.EncodeToString(f.Data))))
				}
			}
			files = append(files, entry)
		}
		sc := jsonv.NewObject("format", format, "frames", float64(res.Frames), "width", float64(res.Width), "height", float64(res.Height), "files", files, "warnings", jsonv.FromGo(append([]string{}, res.Warnings...)))
		summary := fmt.Sprintf("%s: %d frame(s), %d×%d px", format, res.Frames, res.Width, res.Height)
		if auditMode {
			auditSummary, err := addSpriteAuditDetails(doc, sprite, a.Str("tag"), playOrder, showRig, scale, onion, res, sc)
			if err != nil {
				return nil, err
			}
			summary = auditSummary
		}
		if savedPath != "" {
			sc.Set("path", savedPath)
			summary += "\nsaved: " + savedPath
		}
		if len(res.Warnings) > 0 {
			summary += "\nwarnings: " + strings.Join(res.Warnings, "; ")
		}
		content = append(content, jsonv.NewObject("type", "text", "text", summary))
		return jsonv.NewObject("content", content, "structuredContent", sc), nil
	})
}
