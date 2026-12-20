package core

import (
	"fmt"
	"strconv"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const (
	SpriteMaxGrid      = 1024
	SpriteMaxFrames    = 512
	SpriteMaxLayers    = 64
	SpriteMaxPalette   = 256
	SpriteMaxLayerData = 4_000_000
	SpriteMaxBones     = 64
	celShapeMsg        = "a cel is {x, y, w, h, data} or {link: frame}"
)

var BoneIDSchema = z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "bone id must be [A-Za-z0-9_-]{1,64}").
	Refine(func(v string) string { return notProto(v, "bone id cannot be __proto__") })

var spriteFrameKeySchema = z.String().Regex(`^(0|[1-9][0-9]{0,2})$`, `/^(0|[1-9][0-9]{0,2})$/`, "a cel key is a frame index (0, 1, 2...)")

func spriteBoneSchema() z.Schema {
	return z.Object(
		z.Field{Name: "id", Schema: BoneIDSchema},
		z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
		z.Field{Name: "parentId", Schema: z.Default(z.Nullable(BoneIDSchema), nil)},
		z.Field{Name: "x", Schema: z.Default(z.Number().Min(-10_000).Max(10_000), 0.0)},
		z.Field{Name: "y", Schema: z.Default(z.Number().Min(-10_000).Max(10_000), 0.0)},
		z.Field{Name: "rotation", Schema: z.Default(z.Number().Min(-3600).Max(3600), 0.0)},
		z.Field{Name: "length", Schema: z.Default(z.Number().Min(0).Max(SpriteMaxGrid), 0.0)},
	)
}

func spriteBonePoseSchema() z.Schema {
	return z.Object(
		z.Field{Name: "dx", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "dy", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		z.Field{Name: "rotation", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
	)
}

func spriteRigSchema() z.Schema {
	return z.Object(
		z.Field{Name: "bones", Schema: z.Default(z.Array(spriteBoneSchema()).Max(SpriteMaxBones), []any{})},
		z.Field{Name: "poses", Schema: z.Default(z.Record(spriteFrameKeySchema, z.Record(BoneIDSchema, spriteBonePoseSchema())), jsonv.NewObject())},
		z.Field{Name: "rotationFilter", Schema: z.Optional(z.Enum("nearest", "rotsprite"))},
	)
}

func spriteInt(min, max float64) z.Schema { return z.Int().Min(min).Max(max) }

func spritePaletteEntrySchema() z.Schema {
	return z.Object(
		z.Field{Name: "color", Schema: z.String().Regex(`^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|\$[A-Za-z0-9_.-]+)$`, `/^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|\$[\w.-]+)$/`, `a palette color is "#rrggbb", "#rrggbbaa" or "$token"`)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(100))},
	)
}

func spriteFrameSchema() z.Schema {
	return z.Object(z.Field{Name: "duration", Schema: z.Default(spriteInt(1, 65_535), 100.0)})
}

func spriteTagSchema() z.Schema {
	return z.Object(
		z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
		z.Field{Name: "from", Schema: spriteInt(0, SpriteMaxFrames-1)},
		z.Field{Name: "to", Schema: spriteInt(0, SpriteMaxFrames-1)},
		z.Field{Name: "direction", Schema: z.Default(z.Enum("forward", "reverse", "pingpong", "pingpong_reverse"), "forward")},
		z.Field{Name: "repeat", Schema: z.Optional(spriteInt(0, 65_535))},
	)
}

func spriteCelSchema() z.Schema {
	return z.Object(
		z.Field{Name: "x", Schema: z.Optional(spriteInt(0, SpriteMaxGrid-1))},
		z.Field{Name: "y", Schema: z.Optional(spriteInt(0, SpriteMaxGrid-1))},
		z.Field{Name: "w", Schema: z.Optional(spriteInt(1, SpriteMaxGrid))},
		z.Field{Name: "h", Schema: z.Optional(spriteInt(1, SpriteMaxGrid))},
		z.Field{Name: "data", Schema: z.Optional(z.String().Max(SpriteMaxLayerData))},
		z.Field{Name: "link", Schema: z.Optional(spriteInt(0, SpriteMaxFrames-1))},
	).Check(func(v any) string {
		o, _ := v.(*jsonv.Object)
		if o == nil {
			return ""
		}
		pixels := 0
		for _, k := range []string{"x", "y", "w", "h", "data"} {
			if o.Has(k) {
				pixels++
			}
		}
		if o.Has("link") && pixels == 0 || !o.Has("link") && pixels == 5 {
			return ""
		}
		return celShapeMsg
	})
}

func spriteSchema() *z.ObjectSchema {
	return nodeSchema("sprite",
		z.Field{Name: "children", Schema: z.Default(z.Array(z.String()).Max(SpriteMaxLayers), []any{})},
		z.Field{Name: "gridWidth", Schema: z.Default(spriteInt(1, SpriteMaxGrid), 16.0)},
		z.Field{Name: "gridHeight", Schema: z.Default(spriteInt(1, SpriteMaxGrid), 16.0)},
		z.Field{Name: "colorMode", Schema: z.Default(z.Enum("indexed", "rgba"), "indexed")},
		z.Field{Name: "palette", Schema: z.Default(z.Array(spritePaletteEntrySchema()).Max(SpriteMaxPalette), []any{})},
		z.Field{Name: "transparentIndex", Schema: z.Default(z.Nullable(spriteInt(0, SpriteMaxPalette-1)), 0.0)},
		z.Field{Name: "frames", Schema: z.Default(z.Array(spriteFrameSchema()).Min(1).Max(SpriteMaxFrames), []any{jsonv.NewObject("duration", 100.0)})},
		z.Field{Name: "tags", Schema: z.Default(z.Array(spriteTagSchema()).Max(256), []any{})},
		z.Field{Name: "rig", Schema: z.Optional(spriteRigSchema())},
	).Extend(z.Field{Name: "radius", Schema: cornerRadiusSchema()}).Issues(checkSprite)
}

func checkSprite(v *jsonv.Object) []z.ObjectIssue {
	frames := len(v.Arr("frames"))
	var issues []z.ObjectIssue
	for k, item := range v.Arr("tags") {
		t, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		from, to := int(t.Num("from")), int(t.Num("to"))
		if from > to {
			issues = append(issues, z.ObjectIssue{Path: []any{"tags", k}, Message: fmt.Sprintf("tag %q starts after it ends (from %d, to %d)", t.Str("name"), from, to)})
		} else if to >= frames {
			issues = append(issues, z.ObjectIssue{Path: []any{"tags", k}, Message: fmt.Sprintf("tag %q ends at frame %d; the sprite has %d frame(s)", t.Str("name"), to, frames)})
		}
	}
	if rig := v.Obj("rig"); rig != nil {
		bones := rig.Arr("bones")
		byID := map[string]*jsonv.Object{}
		for k, item := range bones {
			b, ok := item.(*jsonv.Object)
			if !ok {
				continue
			}
			bid := b.Str("id")
			if _, dup := byID[bid]; dup {
				issues = append(issues, z.ObjectIssue{Path: []any{"rig", "bones", k, "id"}, Message: fmt.Sprintf("duplicate bone id %q", bid)})
			} else {
				byID[bid] = b
			}
		}
		for k, item := range bones {
			b, ok := item.(*jsonv.Object)
			if !ok {
				continue
			}
			bid := b.Str("id")
			pv, _ := b.Get("parentId")
			pid, hasParent := pv.(string)
			if !hasParent || pid == "" {
				continue
			}
			if _, exists := byID[pid]; !exists {
				issues = append(issues, z.ObjectIssue{Path: []any{"rig", "bones", k, "parentId"}, Message: fmt.Sprintf("bone %q references missing parent bone %q", bid, pid)})
				continue
			}
			seen := map[string]bool{bid: true}
			cur := pid
			for cur != "" {
				if cur == bid {
					issues = append(issues, z.ObjectIssue{Path: []any{"rig", "bones", k, "parentId"}, Message: fmt.Sprintf("bone %q is part of a cycle", bid)})
					break
				}
				if seen[cur] {
					break
				}
				seen[cur] = true
				parent := byID[cur]
				if parent == nil {
					break
				}
				nextV, _ := parent.Get("parentId")
				nextS, _ := nextV.(string)
				cur = nextS
			}
		}
		if poses := rig.Obj("poses"); poses != nil {
			for _, key := range poses.Keys() {
				f, _ := strconv.Atoi(key)
				if f >= frames {
					issues = append(issues, z.ObjectIssue{Path: []any{"rig", "poses", key}, Message: fmt.Sprintf("pose for frame %s is past the last frame (the sprite has %d frame(s))", key, frames)})
				}
				if fp := poses.Obj(key); fp != nil {
					for _, bid := range fp.Keys() {
						if _, exists := byID[bid]; !exists {
							issues = append(issues, z.ObjectIssue{Path: []any{"rig", "poses", key, bid}, Message: fmt.Sprintf("pose for frame %s references unknown bone %q", key, bid)})
						}
					}
				}
			}
		}
	}
	return issues
}

func spriteLayerSchema() *z.ObjectSchema {
	return z.Object(
		baseField("id"), baseField("name"), baseField("parentId"),
		z.Field{Name: "type", Schema: z.Literal("sprite_layer")},
		baseField("opacity"), baseField("blendMode"), baseField("visible"), baseField("locked"),
		z.Field{Name: "reference", Schema: z.Optional(z.Bool())},
		z.Field{Name: "boneId", Schema: z.Optional(BoneIDSchema)},
		z.Field{Name: "cels", Schema: z.Default(z.Record(spriteFrameKeySchema, spriteCelSchema()), jsonv.NewObject())},
	)
}

func paintBoxFields() []z.Field {
	return []z.Field{
		{Name: "x", Schema: spriteInt(0, SpriteMaxGrid-1)},
		{Name: "y", Schema: spriteInt(0, SpriteMaxGrid-1)},
		{Name: "w", Schema: spriteInt(1, SpriteMaxGrid)},
		{Name: "h", Schema: spriteInt(1, SpriteMaxGrid)},
	}
}
