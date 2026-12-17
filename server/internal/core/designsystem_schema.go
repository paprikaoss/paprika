package core

import (
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var DesignTokenProps = []string{"fill", "stroke", "color", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "radius", "gap", "padding", "shadow"}

var DesignScaleProps = []string{"gap", "padding", "radius", "fontSize", "lineHeight", "letterSpacing", "strokeWidth"}

var DesignRuleIDSchema = z.String().Regex(`^[A-Za-z0-9_-]{1,40}$`, `/^[A-Za-z0-9_-]{1,40}$/`, "rule id must be [A-Za-z0-9_-]{1,40}").
	Refine(func(v string) string { return notProto(v, "rule id cannot be __proto__") })

func designNodeID() z.Schema {
	return z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "id must be [A-Za-z0-9_-]{1,64}")
}

var DesignCheckSchema = z.DiscriminatedUnion("kind",
	z.Option("token-only", z.Object(
		z.Field{Name: "kind", Schema: z.Literal("token-only")},
		z.Field{Name: "props", Schema: z.Array(z.Enum(DesignTokenProps...)).Min(1).Max(12)},
	)),
	z.Option("scale", z.Object(
		z.Field{Name: "kind", Schema: z.Literal("scale")},
		z.Field{Name: "props", Schema: z.Array(z.Enum(DesignScaleProps...)).Min(1).Max(7)},
		z.Field{Name: "collection", Schema: z.Optional(CollectionNameSchema)},
		z.Field{Name: "tokens", Schema: z.Optional(z.Array(TokenNameSchema).Min(1).Max(100))},
	).Check(func(v any) string {
		o, _ := v.(*jsonv.Object)
		if o != nil && !o.Has("collection") && !o.Has("tokens") {
			return "scale check needs a collection or tokens"
		}
		return ""
	})),
	z.Option("font", z.Object(
		z.Field{Name: "kind", Schema: z.Literal("font")},
		z.Field{Name: "tokens", Schema: z.Array(TokenNameSchema).Min(1).Max(40)},
	)),
	z.Option("prefer-component", z.Object(
		z.Field{Name: "kind", Schema: z.Literal("prefer-component")},
		z.Field{Name: "component", Schema: designNodeID()},
		z.Field{Name: "match", Schema: z.String().Min(1).Max(80)},
	)),
)

var DesignRuleSchema = z.Object(
	z.Field{Name: "id", Schema: DesignRuleIDSchema},
	z.Field{Name: "text", Schema: z.String().Min(1).Max(500)},
	z.Field{Name: "check", Schema: z.Optional(DesignCheckSchema)},
)

var DesignFontProviderSchema = z.Enum("workspace", "google", "system")

var DesignFontSchema = z.Object(
	z.Field{Name: "id", Schema: DesignRuleIDSchema},
	z.Field{Name: "family", Schema: z.String().Min(1).Max(200)},
	z.Field{Name: "role", Schema: z.Optional(z.String().Min(1).Max(60))},
	z.Field{Name: "token", Schema: z.Optional(TokenNameSchema)},
	z.Field{Name: "fontKeys", Schema: z.Optional(z.Array(FontAssetNameSchema).Max(16))},
	z.Field{Name: "fallback", Schema: z.Optional(z.String().Max(200))},
	z.Field{Name: "provider", Schema: z.Optional(DesignFontProviderSchema)},
)

var DesignSystemSchema = z.Object(
	z.Field{Name: "pages", Schema: z.Optional(z.Array(designNodeID()).Max(50))},
	z.Field{Name: "groups", Schema: z.Optional(z.Array(z.Object(
		z.Field{Name: "name", Schema: z.String().Min(1).Max(80)},
		z.Field{Name: "components", Schema: z.Array(designNodeID()).Max(200)},
	)).Max(50))},
	z.Field{Name: "rules", Schema: z.Optional(z.Array(DesignRuleSchema).Max(200))},
	z.Field{Name: "fonts", Schema: z.Optional(z.Array(DesignFontSchema).Max(50))},
).Check(func(v any) string {
	o, _ := v.(*jsonv.Object)
	if o == nil {
		return ""
	}
	seen := map[string]bool{}
	for _, r := range o.Arr("rules") {
		id := asObj(r).Str("id")
		if seen[id] {
			return "rule ids must be unique"
		}
		seen[id] = true
	}
	seenFonts := map[string]bool{}
	for _, f := range o.Arr("fonts") {
		id := asObj(f).Str("id")
		if seenFonts[id] {
			return "font ids must be unique"
		}
		seenFonts[id] = true
	}
	return ""
})

func DesignSystemOf(doc *Document) *jsonv.Object { return doc.Obj("designSystem") }

func designSystemEmpty(ds *jsonv.Object) bool {
	return ds == nil || (!ds.Has("pages") && !ds.Has("groups") && !ds.Has("rules") && !ds.Has("fonts"))
}
