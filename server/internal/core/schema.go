package core

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const Format = "paprika/1"

var (
	reColorForbidden = regexp.MustCompile(`[;{}<>]`)
	reFontForbidden  = regexp.MustCompile(`[;{}<>()]`)
	reImageSrc       = regexp.MustCompile(`^(https?:|data:image/)`)
	reEmbedSrc       = regexp.MustCompile(`^(https?:|data:video/|data:application/json\b|data:application/octet-stream\b|data:application/x-rive\b)`)
	reCodePreviewSrc = regexp.MustCompile(`^/api/code-components/preview\?`)
	reCodeCompName   = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$.]*$`)
	reAssetSrc       = regexp.MustCompile(`^(https?:|data:image/|data:video/|data:application/json\b|data:application/octet-stream\b|data:application/x-rive\b)`)
	reAssetRef       = regexp.MustCompile(`^\$[A-Za-z0-9_.-]+$`)
	reHrefSpace      = regexp.MustCompile("[\x00-\x1f\x7f\\s<>\"']")
	reHrefScheme     = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.-]*:`)
	reHrefSafe       = regexp.MustCompile(`(?i)^(https?:|mailto:|tel:)`)
	reHrefOK         = regexp.MustCompile(`^(https?://|mailto:|[#/])`)
	reHrefBad        = regexp.MustCompile("[\x00-\x1f\x7f\\s<>\"']")
)

func hrefSchema() z.Schema {
	return z.Optional(z.String().Min(1).Max(2000).Refine(func(v string) string {
		if v == "" || reHrefSpace.MatchString(v) || (reHrefScheme.MatchString(v) && !reHrefSafe.MatchString(v)) {
			return "href must be a relative URL, #hash, http(s), mailto: or tel:"
		}
		return ""
	}))
}

func colorValue() *z.StringSchema {
	return z.String().Min(1).Max(200).Refine(func(v string) string {
		if reColorForbidden.MatchString(v) {
			return "a color cannot contain ; { } < >"
		}
		return ""
	})
}

const gradientColorMsg = `a color cannot be a CSS gradient or url(); use the structured gradient field, e.g. gradient: {type: "linear", angle: 90, stops: [{color: "#fff", offset: 0}, {color: "#000", offset: 1}]}`

var reColorGradient = regexp.MustCompile(`(?i)(gradient|url)\s*\(`)

const sizeMsg = `width and height take a number (0..100000), "hug" or "fill"; "$token" values are not accepted here (tokens work for padding, gap, radius, stroke width...)`

func size() z.Schema {
	num := z.Number().Min(0).Max(100_000)
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		if s, ok := v.(string); ok && (s == "hug" || s == "fill") {
			return s, true
		}
		if _, ok := v.(float64); ok {
			return x.Sub(num, v, nil)
		}
		x.Fail(sizeMsg)
		return nil, false
	})
}

var lengthTokenRe = regexp.MustCompile(`^\$[A-Za-z0-9_.-]+$`)

func lengthToken() z.Schema {
	return z.String().Regex(`^\$[A-Za-z0-9_.-]+$`, `/^\$[\w.-]+$/`, "")
}

func lengthAny() z.Schema { return z.NumberOrToken(z.Number(), lengthTokenRe) }

func lengthMin(min float64) z.Schema {
	return z.NumberOrToken(z.Number().Min(min), lengthTokenRe)
}

func lengthMinMax(min, max float64) z.Schema {
	return z.NumberOrToken(z.Number().Min(min).Max(max), lengthTokenRe)
}

var (
	strokeSchema = z.Object(
		z.Field{Name: "color", Schema: colorValue()},
		z.Field{Name: "width", Schema: lengthMinMax(0, 1000)},
		z.Field{Name: "style", Schema: z.Optional(z.Enum("solid", "dashed", "dotted"))},
		z.Field{Name: "position", Schema: z.Optional(z.Enum("inside", "center", "outside"))},
	)
	shadowSchema = z.Object(
		z.Field{Name: "x", Schema: lengthAny()},
		z.Field{Name: "y", Schema: lengthAny()},
		z.Field{Name: "blur", Schema: lengthMin(0)},
		z.Field{Name: "spread", Schema: z.Default(lengthAny(), 0.0)},
		z.Field{Name: "color", Schema: colorValue()},
		z.Field{Name: "inner", Schema: z.Optional(z.Bool())},
	)
	shadowValue   = z.Union(shadowSchema, z.Array(shadowSchema).Min(1).Max(8), z.String().Regex(`^\$[A-Za-z0-9_.-]+$`, `/^\$[\w.-]+$/`, "a shadow token reference must be $name"))
	outlineSchema = z.Object(
		z.Field{Name: "color", Schema: colorValue()},
		z.Field{Name: "width", Schema: lengthMinMax(0, 1000)},
		z.Field{Name: "style", Schema: z.Optional(z.Enum("solid", "dashed", "dotted"))},
		z.Field{Name: "offset", Schema: z.Optional(lengthMinMax(-1000, 1000))},
	)
	filterSchema = z.Object(
		z.Field{Name: "blur", Schema: z.Optional(lengthMinMax(0, 1000))},
		z.Field{Name: "saturate", Schema: z.Optional(z.Number().Min(0).Max(10))},
		z.Field{Name: "grayscale", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "brightness", Schema: z.Optional(z.Number().Min(0).Max(10))},
		z.Field{Name: "sepia", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "invert", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "hueRotate", Schema: z.Optional(z.Number().Min(-360).Max(360))},
		z.Field{Name: "texture", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "glass", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "distortion", Schema: z.Optional(z.Number().Min(0).Max(1))},
	).Check(func(v any) string {
		o, _ := v.(*jsonv.Object)
		if o != nil {
			for _, k := range []string{"blur", "saturate", "grayscale", "brightness", "sepia", "invert", "hueRotate", "texture", "glass", "distortion"} {
				if _, ok := o.Get(k); ok {
					return ""
				}
			}
		}
		return "filter needs at least one of blur, saturate, grayscale, brightness, sepia, invert, hueRotate, texture, glass, distortion"
	})
	padLength     = lengthMin(0)
	paddingSchema = paddingValue()
	cornerOne     = lengthMin(0)
	BlendModes    = []string{
		"normal", "multiply", "screen", "overlay",
		"darken", "lighten", "color-dodge", "color-burn",
		"hard-light", "soft-light", "difference", "exclusion",
		"hue", "saturation", "color", "luminosity",
	}
	blendModeSchema    = z.Enum(BlendModes...)
	gradientStopSchema = z.Object(
		z.Field{Name: "color", Schema: colorValue()},
		z.Field{Name: "offset", Schema: z.Number().Min(0).Max(1)},
	)
	gradientSchema = z.Object(
		z.Field{Name: "type", Schema: z.Enum("linear", "radial", "conic")},
		z.Field{Name: "angle", Schema: z.Default(z.Number().Min(-3600).Max(3600), 180.0)},
		z.Field{Name: "cx", Schema: z.Default(z.Number().Min(0).Max(1), 0.5)},
		z.Field{Name: "cy", Schema: z.Default(z.Number().Min(0).Max(1), 0.5)},
		z.Field{Name: "radius", Schema: z.Default(z.Number().Min(0).Max(2), 0.5)},
		z.Field{Name: "stops", Schema: z.Array(gradientStopSchema).Min(2).Max(12)},
	)
	imageSrcSchema = z.String().Max(5_000_000).Refine(func(v string) string {
		if !reImageSrc.MatchString(v) && !reAssetRef.MatchString(v) {
			return "src must be http(s), data:image/ or $asset"
		}
		return ""
	})
	embedSrcSchema = z.String().Max(5_000_000).Refine(func(v string) string {
		if reEmbedSrc.MatchString(v) || reAssetRef.MatchString(v) {
			return ""
		}
		if reCodePreviewSrc.MatchString(v) && !strings.Contains(v, "..") && !hasControlChar(v) {
			return ""
		}
		return "src must be http(s), data:video/, data:application/json, data:application/octet-stream, data:application/x-rive, /api/code-components/preview?..., or $asset"
	})
	codeComponentNameSchema = z.String().Min(1).Max(120).Refine(func(v string) string {
		if !reCodeCompName.MatchString(v) {
			return "component must be a valid component identifier"
		}
		return ""
	})
	codeModulePathSchema = z.String().Min(1).Max(300).Refine(func(v string) string {
		if strings.Contains(v, "..") || strings.Contains(v, `\`) || strings.HasPrefix(v, "/") || hasControlChar(v) {
			return "modulePath must be a repo-relative path"
		}
		return ""
	})
	codePropValueSchema   = z.Union(z.String().Max(4000), z.Number(), z.Bool(), z.Null())
	codePropsSchema       = z.Record(z.String().Min(1).Max(120), codePropValueSchema)
	solidPaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("solid")},
		z.Field{Name: "color", Schema: colorValue()},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	gradientPaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("gradient")},
		z.Field{Name: "gradient", Schema: gradientSchema},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	imagePaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("image")},
		z.Field{Name: "src", Schema: imageSrcSchema},
		z.Field{Name: "fit", Schema: z.Default(z.Enum("cover", "contain", "tile"), "cover")},
		z.Field{Name: "tileSize", Schema: z.Optional(z.Number().Min(4).Max(4096))},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	noisePaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("noise")},
		z.Field{Name: "amount", Schema: z.Default(z.Number().Min(0).Max(1), 0.25)},
		z.Field{Name: "scale", Schema: z.Default(z.Number().Min(0.25).Max(8), 1.0)},
		z.Field{Name: "monochrome", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "seed", Schema: z.Default(z.Int().Min(0).Max(999_999), 1.0)},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	meshPointSchema = z.Object(
		z.Field{Name: "x", Schema: z.Number().Min(0).Max(1)},
		z.Field{Name: "y", Schema: z.Number().Min(0).Max(1)},
		z.Field{Name: "color", Schema: colorValue()},
	)
	meshPaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("mesh")},
		z.Field{Name: "points", Schema: z.Array(meshPointSchema).Min(2).Max(16)},
		z.Field{Name: "smoothness", Schema: z.Default(z.Number().Min(0.5).Max(6), 2.0)},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	halftonePaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("halftone")},
		z.Field{Name: "color", Schema: z.Default(colorValue(), "#000000")},
		z.Field{Name: "background", Schema: z.Optional(colorValue())},
		z.Field{Name: "size", Schema: z.Default(z.Number().Min(4).Max(64), 12.0)},
		z.Field{Name: "density", Schema: z.Default(z.Number().Min(0.05).Max(0.95), 0.45)},
		z.Field{Name: "angle", Schema: z.Default(z.Number().Min(-180).Max(180), 45.0)},
		z.Field{Name: "shape", Schema: z.Default(z.Enum("dot", "line", "diamond"), "dot")},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	warpPaintLayerSchema = z.Object(
		z.Field{Name: "kind", Schema: z.Literal("warp")},
		z.Field{Name: "colors", Schema: z.Array(colorValue()).Min(2).Max(4)},
		z.Field{Name: "style", Schema: z.Default(z.Enum("fluid", "wave", "swirl"), "fluid")},
		z.Field{Name: "amplitude", Schema: z.Default(z.Number().Min(0).Max(2), 0.45)},
		z.Field{Name: "frequency", Schema: z.Default(z.Number().Min(0.5).Max(8), 2.0)},
		z.Field{Name: "seed", Schema: z.Default(z.Int().Min(0).Max(999_999), 1.0)},
		z.Field{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		z.Field{Name: "blendMode", Schema: z.Default(blendModeSchema, "normal")},
		z.Field{Name: "visible", Schema: z.Default(z.Bool(), true)},
	)
	paintLayerSchema = z.DiscriminatedUnion(
		"kind",
		z.Option("solid", solidPaintLayerSchema),
		z.Option("gradient", gradientPaintLayerSchema),
		z.Option("image", imagePaintLayerSchema),
		z.Option("noise", noisePaintLayerSchema),
		z.Option("mesh", meshPaintLayerSchema),
		z.Option("halftone", halftonePaintLayerSchema),
		z.Option("warp", warpPaintLayerSchema),
	)
	paintLayersSchema = z.Array(paintLayerSchema).Min(1).Max(8)
	layoutSchema      = z.Object(
		z.Field{Name: "mode", Schema: z.Default(z.Enum("none", "row", "column", "grid"), "none")},
		z.Field{Name: "gap", Schema: z.Default(lengthMin(0), 0.0)},
		z.Field{Name: "padding", Schema: z.Default(paddingSchema, 0.0)},
		z.Field{Name: "align", Schema: z.Default(z.Enum("start", "center", "end", "stretch"), "start")},
		z.Field{Name: "justify", Schema: z.Default(z.Enum("start", "center", "end", "between"), "start")},
		z.Field{Name: "wrap", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "columns", Schema: z.Optional(z.Array(gridTrackSchema()).Min(1).Max(24))},
		z.Field{Name: "rows", Schema: z.Optional(z.Array(gridTrackSchema()).Min(1).Max(24))},
		z.Field{Name: "columnGap", Schema: z.Optional(lengthMin(0))},
		z.Field{Name: "rowGap", Schema: z.Optional(lengthMin(0))},
	).Check(func(v any) string {
		o, _ := v.(*jsonv.Object)
		if o != nil && o.Str("mode") == "grid" && !o.Has("columns") {
			return gridColumnsMsg
		}
		return ""
	})
	gridPlaceSchema = z.Object(
		z.Field{Name: "start", Schema: z.Optional(z.Int().Min(1).Max(25))},
		z.Field{Name: "span", Schema: z.Optional(z.Int().Min(1).Max(24))},
	)
)

const (
	trackMsg       = `a grid track is a number (px), a length "$token", "<n>fr" (like "1fr") or "hug"`
	gridColumnsMsg = `layout.mode "grid" needs layout.columns, a list of 1 to 24 tracks (like ["1fr", "1fr"])`
)

var frTrackRe = regexp.MustCompile(`^(\d+(\.\d+)?|\.\d+)fr$`)

func gridTrackSchema() z.Schema {
	num := z.Number().Min(0).Max(100_000)
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		if s, ok := v.(string); ok {
			if s == "hug" || lengthTokenRe.MatchString(s) {
				return s, true
			}
			if frTrackRe.MatchString(s) {
				if f, err := strconv.ParseFloat(strings.TrimSuffix(s, "fr"), 64); err == nil && f > 0 && f <= 1000 {
					return s, true
				}
			}
		}
		if _, ok := v.(float64); ok {
			return x.Sub(num, v, nil)
		}
		x.Fail(trackMsg)
		return nil, false
	})
}

const paddingMsg = `layout.padding takes one value (all sides), [vertical, horizontal] or [top, right, bottom, left]; each a number or "$token"`

func paddingValue() z.Schema {
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		if arr, ok := v.([]any); ok {
			if len(arr) != 2 && len(arr) != 4 {
				x.Fail(paddingMsg)
				return nil, false
			}
			out := make([]any, len(arr))
			for i, item := range arr {
				out[i], _ = x.Sub(padLength, item, i)
			}
			if len(arr) == 2 {
				return []any{out[0], out[1], out[0], out[1]}, true
			}
			return out, true
		}
		if _, isNum := v.(float64); !isNum {
			if str, isStr := v.(string); !isStr || !lengthTokenRe.MatchString(str) {
				x.Fail(paddingMsg)
				return nil, false
			}
		}
		return x.Sub(padLength, v, nil)
	})
}

const lineHeightMsg = "lineHeight is a unitless multiplier of fontSize between 0 and 10 (e.g. 1.4), not pixels; for a 22px line on 16px text use 1.375"

var (
	fontStyleSchema   = z.Enum("normal", "italic")
	openTypeTagSchema = z.String().Regex(`^[A-Za-z0-9_ +-]{4}$`, `/^[A-Za-z0-9_ +-]{4}$/`, "OpenType tag must be 4 characters in [A-Za-z0-9_ +-]")
)

func fontAxesSchema() z.Schema {
	rec := z.Record(openTypeTagSchema, z.Number().Min(-10_000).Max(10_000))
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		parsed, ok := x.Sub(rec, v, nil)
		if !ok {
			return nil, false
		}
		if o, isObj := parsed.(*jsonv.Object); isObj && len(o.Keys()) > 16 {
			x.Fail("at most 16 font axes")
			return nil, false
		}
		return parsed, true
	})
}

func fontFeaturesSchema() z.Schema {
	rec := z.Record(openTypeTagSchema, z.Union(z.Bool(), z.Int().Min(0).Max(99)))
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		parsed, ok := x.Sub(rec, v, nil)
		if !ok {
			return nil, false
		}
		if o, isObj := parsed.(*jsonv.Object); isObj && len(o.Keys()) > 24 {
			x.Fail("at most 24 font features")
			return nil, false
		}
		return parsed, true
	})
}

func lineHeightSchema() z.Schema {
	num := z.NumberOrToken(z.Number().Min(0).Max(10).RangeMsg(lineHeightMsg), lengthTokenRe)
	return z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		if s, ok := v.(string); ok && s == "auto" {
			return "auto", true
		}
		return x.Sub(num, v, nil)
	})
}

func baseFields() []z.Field {
	return []z.Field{
		{Name: "id", Schema: z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "id must be [A-Za-z0-9_-]{1,64}")},
		{Name: "name", Schema: z.Default(z.String().Max(200), "")},
		{Name: "parentId", Schema: z.Default(z.Nullable(z.String()), nil)},
		{Name: "x", Schema: z.Default(z.Number(), 0.0)},
		{Name: "y", Schema: z.Default(z.Number(), 0.0)},
		{Name: "width", Schema: z.Default(size(), 100.0)},
		{Name: "height", Schema: z.Default(size(), 100.0)},
		{Name: "rotation", Schema: z.Default(z.Number(), 0.0)},
		{Name: "rotateX", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
		{Name: "rotateY", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
		{Name: "translateZ", Schema: z.Optional(z.Number().Min(-10_000).Max(10_000))},
		{Name: "backfaceVisible", Schema: z.Optional(z.Bool())},
		{Name: "opacity", Schema: z.Default(z.Number().Min(0).Max(1), 1.0)},
		{Name: "blendMode", Schema: z.Optional(blendModeSchema)},
		{Name: "visible", Schema: z.Default(z.Bool(), true)},
		{Name: "locked", Schema: z.Default(z.Bool(), false)},
		{Name: "layoutPositioning", Schema: z.Optional(z.Enum("auto", "absolute"))},
		{Name: "layoutGrow", Schema: z.Optional(z.Number().Min(0).Max(1000))},
		{Name: "gridColumn", Schema: z.Optional(gridPlaceSchema)},
		{Name: "gridRow", Schema: z.Optional(gridPlaceSchema)},
		{Name: "constraints", Schema: z.Optional(z.Object(
			z.Field{Name: "horizontal", Schema: z.Default(z.Enum("left", "right", "center", "scale"), "left")},
			z.Field{Name: "vertical", Schema: z.Default(z.Enum("top", "bottom", "center", "scale"), "top")},
		))},
		{Name: "fill", Schema: z.Optional(colorValue())},
		{Name: "gradient", Schema: z.Optional(gradientSchema)},
		{Name: "fills", Schema: z.Optional(paintLayersSchema)},
		{Name: "stroke", Schema: z.Optional(strokeSchema)},
		{Name: "radius", Schema: z.Default(lengthMin(0), 0.0)},
		{Name: "shadow", Schema: z.Optional(shadowValue)},
		{Name: "outline", Schema: z.Optional(outlineSchema)},
		{Name: "filter", Schema: z.Optional(filterSchema)},
		{Name: "backdropFilter", Schema: z.Optional(filterSchema)},
		{Name: "notes", Schema: z.Optional(z.String().Max(4000))},
		{Name: "sourceId", Schema: z.Optional(z.String())},
		{Name: "lintIgnore", Schema: z.Optional(z.Array(z.String().Regex(`^[a-z0-9-]{1,40}$`, `/^[a-z0-9-]{1,40}$/`, "lint rule must be [a-z0-9-]{1,40}")).Max(20))},
		{Name: "bind", Schema: z.Optional(bindSchema())},
		{Name: "interactions", Schema: z.Optional(z.Array(interactionSchema()).Max(16))},
	}
}

func animationEasingSchema() z.Schema {
	return z.Enum("linear", "ease-out", "ease-in", "ease-in-out", "spring")
}

func flowTransitionSchema() z.Schema {
	return z.Object(
		z.Field{Name: "kind", Schema: z.Enum("instant", "dissolve", "slide-left", "slide-right", "push-left", "push-right", "smart-animate")},
		z.Field{Name: "durationMs", Schema: z.Optional(z.Number().Min(0).Max(5000))},
		z.Field{Name: "easing", Schema: z.Optional(animationEasingSchema())},
	)
}

func animationKeyframeSchema() z.Schema {
	return z.Object(
		z.Field{Name: "atMs", Schema: z.Number().Min(0).Max(60_000)},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		z.Field{Name: "width", Schema: z.Optional(z.Number().Min(0).Max(100_000))},
		z.Field{Name: "height", Schema: z.Optional(z.Number().Min(0).Max(100_000))},
		z.Field{Name: "rotation", Schema: z.Optional(z.Number().Min(-3600).Max(3600))},
		z.Field{Name: "opacity", Schema: z.Optional(z.Number().Min(0).Max(1))},
		z.Field{Name: "scale", Schema: z.Optional(z.Number().Min(0.01).Max(10))},
		z.Field{Name: "easing", Schema: z.Optional(animationEasingSchema())},
	)
}

func animationTrackSchema() z.Schema {
	return z.Object(
		z.Field{Name: "id", Schema: z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "track id must be [A-Za-z0-9_-]{1,64}")},
		z.Field{Name: "nodeId", Schema: z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "nodeId must be [A-Za-z0-9_-]{1,64}")},
		z.Field{Name: "keyframes", Schema: z.Array(animationKeyframeSchema()).Min(1).Max(32)},
	)
}

func frameAnimationSchema() z.Schema {
	return z.Object(
		z.Field{Name: "durationMs", Schema: z.Number().Min(100).Max(60_000)},
		z.Field{Name: "loop", Schema: z.Optional(z.Bool())},
		z.Field{Name: "tracks", Schema: z.Default(z.Array(animationTrackSchema()).Max(64), []any{})},
	)
}

func interactionSchema() z.Schema {
	idSchema := z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "interaction id must be [A-Za-z0-9_-]{1,64}")
	targetSchema := z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "targetId must be [A-Za-z0-9_-]{1,64}")
	return z.Object(
		z.Field{Name: "id", Schema: idSchema},
		z.Field{Name: "trigger", Schema: z.Enum("click", "hover", "press", "key")},
		z.Field{Name: "key", Schema: z.Optional(z.String().Min(1).Max(32))},
		z.Field{Name: "action", Schema: z.Enum("navigate", "back", "open-overlay", "close-overlay", "swap-variant", "scroll-to")},
		z.Field{Name: "targetId", Schema: z.Optional(targetSchema)},
		z.Field{Name: "overlayPosition", Schema: z.Optional(z.Enum("center", "top", "bottom", "top-left", "top-right"))},
		z.Field{Name: "closeOnOutsideClick", Schema: z.Optional(z.Bool())},
		z.Field{Name: "variantProps", Schema: z.Optional(z.Record(z.String().Min(1).Max(64), z.String().Max(120)))},
		z.Field{Name: "transition", Schema: z.Optional(flowTransitionSchema())},
	)
}

func flowStartSchema() z.Schema {
	return z.Object(
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(120))},
	)
}

func propNameSchema() z.Schema {
	return z.String().Regex(`^[A-Za-z][A-Za-z0-9_]{0,31}$`, `/^[A-Za-z][A-Za-z0-9_]{0,31}$/`, "prop name must be [A-Za-z][A-Za-z0-9_]{0,31}")
}

func variantOptionSchema() z.Schema {
	return z.String().Regex(`^[A-Za-z0-9_-]{1,40}$`, `/^[A-Za-z0-9_-]{1,40}$/`, "variant option must be [A-Za-z0-9_-]{1,40}")
}

func componentPropSchema() z.Schema {
	return z.Object(
		z.Field{Name: "name", Schema: propNameSchema()},
		z.Field{Name: "type", Schema: z.Enum("text", "boolean", "variant")},
		z.Field{Name: "default", Schema: z.Optional(z.Union(z.String().Max(2000), z.Bool()))},
		z.Field{Name: "options", Schema: z.Optional(z.Array(variantOptionSchema()).Min(1).Max(24))},
	)
}

func bindSchema() z.Schema {
	return z.Object(
		z.Field{Name: "text", Schema: z.Optional(propNameSchema())},
		z.Field{Name: "visible", Schema: z.Optional(propNameSchema())},
		z.Field{Name: "variant", Schema: z.Optional(z.Record(propNameSchema(), z.Union(variantOptionSchema(), z.Array(variantOptionSchema()).Min(1).Max(24))))},
	)
}

func propValuesSchema() z.Schema {
	return z.Record(propNameSchema(), z.Union(z.String().Max(2000), z.Bool()))
}

func slotFillsSchema() z.Schema {
	id := z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "id must be [A-Za-z0-9_-]{1,64}")
	return z.Record(propNameSchema(), z.Array(id).Max(40))
}

func nodeSchema(typ string, extra ...z.Field) *z.ObjectSchema {
	fields := append(baseFields(), z.Field{Name: "type", Schema: z.Literal(typ)})
	return z.Object(append(fields, extra...)...)
}

var NodeTypes = []string{"frame", "rect", "ellipse", "text", "image", "embed", "path", "group", "page", "shape", "connector", "sprite", "sprite_layer"}

func baseField(name string) z.Field {
	for _, f := range baseFields() {
		if f.Name == name {
			return f
		}
	}
	panic("unknown base field " + name)
}

func groupSchema() *z.ObjectSchema {
	return z.Object(
		baseField("id"), baseField("name"), baseField("parentId"),
		z.Field{Name: "type", Schema: z.Literal("group")},
		baseField("x"), baseField("y"),
		z.Field{Name: "width", Schema: z.Default(z.Number().Min(0), 0.0)},
		z.Field{Name: "height", Schema: z.Default(z.Number().Min(0), 0.0)},
		baseField("opacity"), baseField("blendMode"), baseField("visible"), baseField("locked"), baseField("notes"), baseField("sourceId"), baseField("lintIgnore"),
		baseField("layoutPositioning"),
		baseField("layoutGrow"),
		baseField("gridColumn"),
		baseField("gridRow"),
		baseField("constraints"),
		z.Field{Name: "children", Schema: z.Default(z.Array(z.String()), []any{})},
		z.Field{Name: "bind", Schema: z.Optional(bindSchema())},
		baseField("interactions"),
		z.Field{Name: "slot", Schema: z.Optional(propNameSchema())},
	)
}

func pageSchema() *z.ObjectSchema {
	return z.Object(
		baseField("id"), baseField("name"), baseField("parentId"),
		z.Field{Name: "type", Schema: z.Literal("page")},
		z.Field{Name: "fill", Schema: z.Optional(colorValue())},
		z.Field{Name: "gradient", Schema: z.Optional(gradientSchema)},
		z.Field{Name: "fills", Schema: z.Optional(paintLayersSchema)},
		z.Field{Name: "mode", Schema: z.Optional(ModeNameSchema)},
		baseField("notes"), baseField("lintIgnore"),
		z.Field{Name: "children", Schema: z.Default(z.Array(z.String()), []any{})},
		z.Field{Name: "system", Schema: z.Optional(z.Enum("libraries"))},
	)
}

func fontFamilySchema() z.Schema {
	return z.Default(z.String().Max(200).Refine(func(v string) string {
		if reFontForbidden.MatchString(v) {
			return "fontFamily cannot contain ; { } < > ( )"
		}
		return ""
	}), "Inter, system-ui, sans-serif")
}

func fontSizeSchema() z.Schema {
	return z.Default(z.Union(
		z.Number().Min(1).Max(1000),
		lengthToken(),
	), 16.0)
}

func fontWeightSchema(def float64) z.Schema {
	return z.Default(z.Union(z.Int().Min(100).Max(900), lengthToken()), def)
}

func runFontWeight() z.Schema {
	return z.Optional(z.Union(z.Int().Min(100).Max(900), lengthToken()))
}

func runFontSize() z.Schema {
	return z.Union(z.Number().Min(1).Max(1000), lengthToken())
}

func runHrefSchema() z.Schema {
	return z.String().Max(2000).Refine(func(v string) string {
		if reHrefOK.MatchString(v) && !reHrefBad.MatchString(v) {
			return ""
		}
		return "href must be http(s), mailto, or a path starting with / or #"
	})
}

func textRunSchema() z.Schema {
	return z.Object(
		z.Field{Name: "start", Schema: z.Int().Min(0)},
		z.Field{Name: "end", Schema: z.Int().Min(0)},
		z.Field{Name: "fontWeight", Schema: runFontWeight()},
		z.Field{Name: "color", Schema: z.Optional(colorValue())},
		z.Field{Name: "fontSize", Schema: z.Optional(runFontSize())},
		z.Field{Name: "italic", Schema: z.Optional(z.Bool())},
		z.Field{Name: "href", Schema: z.Optional(runHrefSchema())},
	)
}

func checkTextRuns(v *jsonv.Object) []z.ObjectIssue {
	runs := v.Arr("runs")
	if len(runs) == 0 {
		return nil
	}
	textLen := len(utf16.Encode([]rune(v.Str("text"))))
	var issues []z.ObjectIssue
	prev := 0
	overlap := false
	for i, item := range runs {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		start := int(o.Num("start"))
		end := int(o.Num("end"))
		if start >= end {
			issues = append(issues, z.ObjectIssue{Path: []any{"runs", i}, Message: "run start must be before end"})
		}
		if end > textLen {
			issues = append(issues, z.ObjectIssue{Path: []any{"runs", i, "end"}, Message: "run ends past the text"})
		}
		_, hasW := o.Get("fontWeight")
		_, hasC := o.Get("color")
		_, hasS := o.Get("fontSize")
		_, hasH := o.Get("href")
		if !hasW && !hasC && !hasS && !o.Bool("italic") && !hasH {
			issues = append(issues, z.ObjectIssue{Path: []any{"runs", i}, Message: "run has no style"})
		}
		if !overlap && start < prev {
			issues = append(issues, z.ObjectIssue{Path: []any{"runs"}, Message: "runs overlap or are out of order"})
			overlap = true
		}
		if start >= prev && start < end {
			prev = end
		}
	}
	return issues
}

var ShapeKinds = []string{"rect", "ellipse", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note"}

func shapeSchema() *z.ObjectSchema {
	fields := baseFields()
	for k, f := range fields {
		switch f.Name {
		case "width":
			fields[k].Schema = z.Default(z.Number().Min(1).Max(100_000), 160.0)
		case "height":
			fields[k].Schema = z.Default(z.Number().Min(1).Max(100_000), 80.0)
		}
	}
	fields = append(fields,
		z.Field{Name: "type", Schema: z.Literal("shape")},
		z.Field{Name: "shape", Schema: z.Default(z.Enum(ShapeKinds...), "rect")},
		z.Field{Name: "text", Schema: z.Default(z.String().Max(20_000), "")},
		z.Field{Name: "color", Schema: z.Default(colorValue(), "#1e2336")},
		z.Field{Name: "fontFamily", Schema: fontFamilySchema()},
		z.Field{Name: "fontSize", Schema: fontSizeSchema()},
		z.Field{Name: "fontWeight", Schema: fontWeightSchema(500)},
		z.Field{Name: "fontStyle", Schema: z.Optional(fontStyleSchema)},
		z.Field{Name: "lineHeight", Schema: z.Default(lineHeightSchema(), 1.3)},
		z.Field{Name: "fontAxes", Schema: z.Optional(fontAxesSchema())},
		z.Field{Name: "fontFeatures", Schema: z.Optional(fontFeaturesSchema())},
		z.Field{Name: "textAlign", Schema: z.Default(z.Enum("left", "center", "right"), "center")},
		z.Field{Name: "handDrawn", Schema: z.Optional(z.Bool())},
		z.Field{Name: "roughness", Schema: z.Optional(z.Number().Min(0.2).Max(3))},
	)
	return z.Object(fields...)
}

func connectorEndSchema() z.Schema {
	return z.Object(
		z.Field{Name: "nodeId", Schema: z.Optional(z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "nodeId must be [A-Za-z0-9_-]{1,64}"))},
		z.Field{Name: "side", Schema: z.Optional(z.Enum("auto", "top", "right", "bottom", "left"))},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
	)
}

func connectorSchema() *z.ObjectSchema {
	return z.Object(
		baseField("id"), baseField("name"), baseField("parentId"),
		z.Field{Name: "type", Schema: z.Literal("connector")},
		baseField("x"), baseField("y"),
		z.Field{Name: "width", Schema: z.Default(z.Number().Min(0), 0.0)},
		z.Field{Name: "height", Schema: z.Default(z.Number().Min(0), 0.0)},
		baseField("opacity"), baseField("blendMode"), baseField("visible"), baseField("locked"), baseField("notes"), baseField("sourceId"), baseField("lintIgnore"),
		baseField("layoutPositioning"),
		z.Field{Name: "from", Schema: connectorEndSchema()},
		z.Field{Name: "to", Schema: connectorEndSchema()},
		z.Field{Name: "route", Schema: z.Default(z.Enum("straight", "elbow", "rounded", "curve"), "straight")},
		z.Field{Name: "radius", Schema: z.Default(z.Number().Min(0).Max(1000), 0.0)},
		z.Field{Name: "control", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number()},
			z.Field{Name: "y", Schema: z.Number()},
		))},
		z.Field{Name: "startArrow", Schema: z.Default(z.Enum("none", "arrow"), "none")},
		z.Field{Name: "endArrow", Schema: z.Default(z.Enum("none", "arrow"), "arrow")},
		z.Field{Name: "stroke", Schema: z.Default(strokeSchema, jsonv.NewObject("color", "#1e2336", "width", 2.0))},
		z.Field{Name: "dashed", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "label", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "d", Schema: z.Default(z.String().Max(10_000), "")},
		z.Field{Name: "handDrawn", Schema: z.Optional(z.Bool())},
		z.Field{Name: "roughness", Schema: z.Optional(z.Number().Min(0.2).Max(3))},
		z.Field{Name: "bind", Schema: z.Optional(bindSchema())},
	)
}

var StrokeSchema = strokeSchema

var ConnectorSideSchema = z.Enum("auto", "top", "right", "bottom", "left")

func IsContainer(typ string) bool { return typ == "frame" || typ == "group" || typ == "page" }

func HasTreeChildren(typ string) bool { return IsContainer(typ) || typ == "sprite" }

func IsScene(n *Node) bool {
	t := n.Str("type")
	return t != "page" && t != "sprite_layer"
}

func PaintRootID(doc *Document, id string) string {
	if n := GetNode(doc, id); n != nil && n.Str("type") == "sprite_layer" {
		if p, ok := n.Get("parentId"); ok {
			if s, ok := p.(string); ok && s != "" {
				return s
			}
		}
	}
	return id
}

func TreeChildren(n *Node) []string {
	if n == nil {
		return nil
	}
	if HasTreeChildren(n.Str("type")) {
		return n.Strings("children")
	}
	return nil
}

func pathDataSchema() z.Schema {
	return z.String().Min(1).Max(200_000).Refine(func(v string) string {
		if msg := PathErrorMessage(v); msg != "" {
			return "invalid d: " + msg
		}
		return ""
	})
}

func contourPathSchema() z.Schema {
	return z.Object(
		z.Field{Name: "d", Schema: pathDataSchema()},
		z.Field{Name: "viewBox", Schema: z.Tuple(z.Number(), z.Number(), z.Number().Positive(), z.Number().Positive())},
		z.Field{Name: "fillRule", Schema: z.Default(z.Enum("nonzero", "evenodd"), "nonzero")},
		z.Field{Name: "strokeCap", Schema: z.Default(z.Enum("butt", "round", "square"), "round")},
		z.Field{Name: "strokeJoin", Schema: z.Default(z.Enum("miter", "round", "bevel"), "round")},
	)
}

func deviceFrameInsetSchema() z.Schema {
	return z.Object(
		z.Field{Name: "top", Schema: z.Number().Min(0).Max(1000)},
		z.Field{Name: "right", Schema: z.Number().Min(0).Max(1000)},
		z.Field{Name: "bottom", Schema: z.Number().Min(0).Max(1000)},
		z.Field{Name: "left", Schema: z.Number().Min(0).Max(1000)},
	)
}

func deviceFrameSchema() z.Schema {
	return z.Object(
		z.Field{Name: "kind", Schema: z.Enum(
			"ios-phone",
			"android-phone",
			"ios-tablet",
			"android-tablet",
			"notebook",
			"desktop-mac",
			"desktop-pc",
			"custom",
		)},
		z.Field{Name: "safeArea", Schema: z.Optional(z.Bool())},
		z.Field{Name: "assetId", Schema: z.Optional(z.String().Min(1).Max(200))},
		z.Field{Name: "inset", Schema: z.Optional(deviceFrameInsetSchema())},
	)
}

func ContourPathOf(n *Node) *jsonv.Object {
	if n == nil || n.Str("type") != "frame" || n.Str("contour") != "path" {
		return nil
	}
	return n.Obj("contourPath")
}

func IsOval(n *Node) bool {
	if n == nil {
		return false
	}
	t := n.Str("type")
	return t == "ellipse" || (t == "frame" && n.Str("contour") == "ellipse")
}

func FirstPage(doc *Document) *Node {
	roots := doc.Strings("rootIds")
	if len(roots) == 0 {
		return nil
	}
	if n := GetNode(doc, roots[0]); n != nil && n.Str("type") == "page" {
		return n
	}
	return nil
}

func PageRoots(doc *Document, pageID string) ([]string, error) {
	var page *Node
	if pageID != "" {
		page = GetNode(doc, pageID)
		if page == nil || page.Str("type") != "page" {
			return nil, fmt.Errorf(`page "%s" does not exist`, pageID)
		}
	} else {
		page = FirstPage(doc)
	}
	if page != nil {
		return page.Strings("children"), nil
	}
	return doc.Strings("rootIds"), nil
}

func cornerRadiusSchema() z.Schema {
	return z.Default(z.Union(cornerOne, z.Tuple(cornerOne, cornerOne, cornerOne, cornerOne)), 0.0)
}

func vectorNetworkSchema() z.Schema {
	tangent := z.Object(
		z.Field{Name: "x", Schema: z.Number()},
		z.Field{Name: "y", Schema: z.Number()},
	)
	vertex := z.Object(
		z.Field{Name: "x", Schema: z.Number()},
		z.Field{Name: "y", Schema: z.Number()},
		z.Field{Name: "cornerRadius", Schema: z.Optional(z.Number().Min(0).Max(10_000))},
	)
	segment := z.Object(
		z.Field{Name: "start", Schema: z.Int().Min(0)},
		z.Field{Name: "end", Schema: z.Int().Min(0)},
		z.Field{Name: "tangentStart", Schema: z.Optional(tangent)},
		z.Field{Name: "tangentEnd", Schema: z.Optional(tangent)},
	)
	region := z.Object(
		z.Field{Name: "loops", Schema: z.Array(z.Array(z.Int().Min(0)).Min(2).Max(2000)).Min(1).Max(64)},
		z.Field{Name: "fillRule", Schema: z.Optional(z.Enum("nonzero", "evenodd"))},
	)
	return z.Object(
		z.Field{Name: "vertices", Schema: z.Array(vertex).Min(2).Max(2000)},
		z.Field{Name: "segments", Schema: z.Array(segment).Min(1).Max(4000)},
		z.Field{Name: "regions", Schema: z.Optional(z.Array(region).Max(256))},
	).Check(func(v any) string {
		obj, ok := v.(*jsonv.Object)
		if !ok {
			return "invalid vector network: expected object"
		}
		net, err := parseVectorNetworkObj(obj)
		if err != nil {
			return "invalid vector network: " + err.Error()
		}
		if msg := VectorNetworkError(net); msg != "" {
			return "invalid vector network: " + msg
		}
		return ""
	})
}

func containerNameSchema() z.Schema {
	return z.String().Regex(`^[A-Za-z_][A-Za-z0-9_-]{0,63}$`, `/^[A-Za-z_][\w-]{0,63}$/`, "containerName must be a valid CSS identifier ([A-Za-z_][\\w-]{0,63})")
}

func responsiveChildOverrideSchema() z.Schema {
	return z.Object(
		z.Field{Name: "visible", Schema: z.Optional(z.Bool())},
		z.Field{Name: "width", Schema: z.Optional(size())},
		z.Field{Name: "height", Schema: z.Optional(size())},
		z.Field{Name: "fontSize", Schema: z.Optional(runFontSize())},
		z.Field{Name: "layoutGrow", Schema: z.Optional(z.Number().Min(0).Max(1000))},
	)
}

func responsiveRuleSchema() z.Schema {
	return z.Object(
		z.Field{Name: "name", Schema: z.Optional(z.String().Min(1).Max(64))},
		z.Field{Name: "minWidth", Schema: z.Optional(lengthMinMax(1, 100_000))},
		z.Field{Name: "maxWidth", Schema: z.Optional(lengthMinMax(1, 100_000))},
		z.Field{Name: "layout", Schema: z.Optional(layoutSchema)},
		z.Field{Name: "children", Schema: z.Optional(z.Record(z.String().Min(1).Max(64), responsiveChildOverrideSchema()))},
	).Check(func(v any) string {
		o, _ := v.(*jsonv.Object)
		if o != nil {
			if _, ok := o.Get("minWidth"); ok {
				return ""
			}
			if _, ok := o.Get("maxWidth"); ok {
				return ""
			}
		}
		return "responsive rule must define minWidth or maxWidth"
	})
}

var NodeSchemas = map[string]*z.ObjectSchema{
	"frame": nodeSchema("frame",
		z.Field{Name: "children", Schema: z.Default(z.Array(z.String()), []any{})},
		z.Field{Name: "clip", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "perspective", Schema: z.Optional(z.Number().Min(1).Max(100_000))},
		z.Field{Name: "transformStyle", Schema: z.Optional(z.Enum("flat", "preserve-3d"))},
		z.Field{Name: "contour", Schema: z.Optional(z.Enum("rect", "ellipse", "path"))},
		z.Field{Name: "contourPath", Schema: z.Optional(contourPathSchema())},
		z.Field{Name: "deviceFrame", Schema: z.Optional(deviceFrameSchema())},
		z.Field{Name: "flowStart", Schema: z.Optional(flowStartSchema())},
		z.Field{Name: "animation", Schema: z.Optional(frameAnimationSchema())},
		z.Field{Name: "layout", Schema: z.Optional(layoutSchema)},
		z.Field{Name: "containerName", Schema: z.Optional(containerNameSchema())},
		z.Field{Name: "responsive", Schema: z.Optional(z.Array(responsiveRuleSchema()).Max(8))},
		z.Field{Name: "component", Schema: z.Optional(z.Bool())},
		z.Field{Name: "instanceOf", Schema: z.Optional(z.String())},
		z.Field{Name: "scale", Schema: z.Optional(z.Number().Min(0.01).Max(100))},
		z.Field{Name: "overrides", Schema: z.Optional(overridesSchema())},
		z.Field{Name: "mode", Schema: z.Optional(ModeNameSchema)},
		z.Field{Name: "scaledMock", Schema: z.Optional(z.Bool())},
		z.Field{Name: "href", Schema: hrefSchema()},
		z.Field{Name: "minWidth", Schema: z.Optional(lengthMinMax(0, 100_000))},
		z.Field{Name: "maxWidth", Schema: z.Optional(lengthMinMax(0, 100_000))},
		z.Field{Name: "slot", Schema: z.Optional(propNameSchema())},
		z.Field{Name: "componentProps", Schema: z.Optional(z.Array(componentPropSchema()).Max(24))},
		z.Field{Name: "propValues", Schema: z.Optional(propValuesSchema())},
		z.Field{Name: "slots", Schema: z.Optional(slotFillsSchema())},
		z.Field{Name: "libraryHidden", Schema: z.Optional(z.Bool())},
		z.Field{Name: "libraryRef", Schema: z.Optional(LibraryRefSchema)},
	).Extend(z.Field{Name: "radius", Schema: cornerRadiusSchema()}),
	"rect":    nodeSchema("rect").Extend(z.Field{Name: "radius", Schema: cornerRadiusSchema()}),
	"ellipse": nodeSchema("ellipse"),
	"text": nodeSchema("text",
		z.Field{Name: "text", Schema: z.Default(z.String().Max(20_000), "")},
		z.Field{Name: "color", Schema: z.Default(colorValue(), "#111111")},
		z.Field{Name: "fontFamily", Schema: z.Default(z.String().Max(200).Refine(func(v string) string {
			if reFontForbidden.MatchString(v) {
				return "fontFamily cannot contain ; { } < > ( )"
			}
			return ""
		}), "Inter, system-ui, sans-serif")},
		z.Field{Name: "fontSize", Schema: fontSizeSchema()},
		z.Field{Name: "fontWeight", Schema: fontWeightSchema(400)},
		z.Field{Name: "fontStyle", Schema: z.Optional(fontStyleSchema)},
		z.Field{Name: "lineHeight", Schema: z.Default(lineHeightSchema(), 1.4)},
		z.Field{Name: "letterSpacing", Schema: z.Default(lengthAny(), 0.0)},
		z.Field{Name: "fontAxes", Schema: z.Optional(fontAxesSchema())},
		z.Field{Name: "fontFeatures", Schema: z.Optional(fontFeaturesSchema())},
		z.Field{Name: "textAlign", Schema: z.Default(z.Enum("left", "center", "right"), "left")},
		z.Field{Name: "href", Schema: hrefSchema()},
		z.Field{Name: "runs", Schema: z.Optional(z.Array(textRunSchema()).Max(200))},
	).Issues(checkTextRuns),
	"image": nodeSchema("image",
		z.Field{Name: "src", Schema: z.String().Max(5_000_000).Refine(func(v string) string {
			if !reImageSrc.MatchString(v) && !reAssetRef.MatchString(v) {
				return "src must be http(s), data:image/ or $asset"
			}
			return ""
		})},
		z.Field{Name: "fit", Schema: z.Default(z.Enum("cover", "contain", "fill"), "cover")},
		z.Field{Name: "alt", Schema: z.Default(z.String().Max(1000), "")},
		z.Field{Name: "decorative", Schema: z.Optional(z.Bool())},
		z.Field{Name: "rendering", Schema: z.Optional(z.Enum("smooth", "pixelated"))},
	).Extend(z.Field{Name: "radius", Schema: cornerRadiusSchema()}),
	"embed": nodeSchema("embed",
		z.Field{Name: "kind", Schema: z.Enum("video", "lottie", "rive", "code")},
		z.Field{Name: "src", Schema: embedSrcSchema},
		z.Field{Name: "poster", Schema: z.Optional(imageSrcSchema)},
		z.Field{Name: "fit", Schema: z.Default(z.Enum("cover", "contain", "fill"), "cover")},
		z.Field{Name: "autoplay", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "loop", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "muted", Schema: z.Default(z.Bool(), true)},
		z.Field{Name: "controls", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "speed", Schema: z.Default(z.Number().Min(0.1).Max(4), 1.0)},
		z.Field{Name: "artboard", Schema: z.Optional(z.String().Max(120))},
		z.Field{Name: "stateMachine", Schema: z.Optional(z.String().Max(120))},
		z.Field{Name: "title", Schema: z.Default(z.String().Max(240), "")},
		z.Field{Name: "component", Schema: z.Optional(codeComponentNameSchema)},
		z.Field{Name: "modulePath", Schema: z.Optional(codeModulePathSchema)},
		z.Field{Name: "props", Schema: z.Optional(codePropsSchema)},
	).Extend(z.Field{Name: "radius", Schema: cornerRadiusSchema()}).Check(func(v any) string {
		if o, ok := v.(*jsonv.Object); ok {
			if p := o.Obj("props"); p != nil && p.Len() > 64 {
				return "props supports at most 64 entries"
			}
		}
		return ""
	}),
	"path": nodeSchema("path",
		z.Field{Name: "d", Schema: pathDataSchema()},
		z.Field{Name: "fillRule", Schema: z.Default(z.Enum("nonzero", "evenodd"), "nonzero")},
		z.Field{Name: "strokeCap", Schema: z.Default(z.Enum("butt", "round", "square"), "round")},
		z.Field{Name: "strokeJoin", Schema: z.Default(z.Enum("miter", "round", "bevel"), "round")},
		z.Field{Name: "viewBox", Schema: z.Optional(z.Tuple(z.Number(), z.Number(), z.Number().Positive(), z.Number().Positive()))},
		z.Field{Name: "preserveAspectRatio", Schema: z.Optional(z.Enum("xMidYMid meet", "none"))},
		z.Field{Name: "network", Schema: z.Optional(vectorNetworkSchema())},
		z.Field{Name: "handDrawn", Schema: z.Optional(z.Bool())},
		z.Field{Name: "roughness", Schema: z.Optional(z.Number().Min(0.2).Max(3))},
	),
	"group":        groupSchema(),
	"page":         pageSchema(),
	"shape":        shapeSchema(),
	"connector":    connectorSchema(),
	"sprite":       spriteSchema(),
	"sprite_layer": spriteLayerSchema(),
}

var NodeSchema = func() *z.DiscUnion {
	opts := make([]struct {
		Value  string
		Schema z.Schema
	}, len(NodeTypes))
	for i, t := range NodeTypes {
		opts[i] = z.Option(t, NodeSchemas[t])
	}
	return z.DiscriminatedUnion("type", opts...)
}()

var NodeTypeSchema = z.Enum(NodeTypes...)

var (
	TokenValueSchema = z.Union(z.String().Max(500), z.Number())
	TokenNameSchema  = z.String().Regex(`^[A-Za-z0-9_.-]{1,100}$`, `/^[\w.-]{1,100}$/`, `token name must be [\w.-]{1,100}`).
				Refine(func(v string) string { return notProto(v, "token name cannot be __proto__") })
	AssetNameSchema = z.String().Regex(`^[A-Za-z0-9_.-]{1,100}$`, `/^[\w.-]{1,100}$/`, `asset name must be [\w.-]{1,100}`).
			Refine(func(v string) string { return notProto(v, "asset name cannot be __proto__") })
	AssetSrcSchema = z.String().Max(5_000_000).Refine(func(v string) string {
		if !reAssetSrc.MatchString(v) {
			return "asset must be http(s), data:image/, data:video/, data:application/json, data:application/octet-stream, or data:application/x-rive"
		}
		return ""
	})
	reFontSrc           = regexp.MustCompile(`^data:font/(ttf|otf|woff|woff2);base64,[A-Za-z0-9+/=]+$`)
	FontAssetNameSchema = z.String().Regex(`^[A-Za-z0-9_.-]{1,100}$`, `/^[\w.-]{1,100}$/`, `font asset name must be [\w.-]{1,100}`).
				Refine(func(v string) string { return notProto(v, "font asset name cannot be __proto__") })
	FontFormatSchema    = z.Enum("ttf", "otf", "woff", "woff2")
	FontEmbeddingSchema = z.Enum("installable", "editable", "preview-print", "restricted", "bitmap-only")
	FontSrcSchema       = z.String().Max(10_000_000).Refine(func(v string) string {
		if !reFontSrc.MatchString(v) {
			return "font src must be a base64 data:font/(ttf|otf|woff|woff2) URI"
		}
		return ""
	})
	FontAssetSchema = z.Object(
		z.Field{Name: "family", Schema: z.String().Min(1).Max(120)},
		z.Field{Name: "weight", Schema: z.Default(z.Int().Min(100).Max(900), 400.0)},
		z.Field{Name: "italic", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "format", Schema: FontFormatSchema},
		z.Field{Name: "src", Schema: FontSrcSchema},
		z.Field{Name: "fsType", Schema: z.Optional(z.Int().Min(0).Max(65535))},
		z.Field{Name: "embedding", Schema: z.Optional(FontEmbeddingSchema)},
		z.Field{Name: "noSubsetting", Schema: z.Optional(z.Bool())},
		z.Field{Name: "fileName", Schema: z.Optional(z.String().Min(1).Max(160))},
	)
)

var DocumentSchema = z.Object(
	z.Field{Name: "format", Schema: z.Literal(Format)},
	z.Field{Name: "id", Schema: z.String()},
	z.Field{Name: "name", Schema: z.Default(z.String(), "Untitled")},
	z.Field{Name: "tokens", Schema: z.Default(z.Record(TokenNameSchema, TokenValueSchema), jsonv.NewObject())},
	z.Field{Name: "modes", Schema: z.Optional(z.Record(ModeNameSchema, z.Record(TokenNameSchema, TokenValueSchema)))},
	z.Field{Name: "tokenMeta", Schema: z.Optional(z.Record(TokenNameSchema, TokenMetaSchema))},
	z.Field{Name: "rootIds", Schema: z.Default(z.Array(z.String()), []any{})},
	z.Field{Name: "nodes", Schema: z.Default(z.ParallelRecord(z.String(), NodeSchema), jsonv.NewObject())},
	z.Field{Name: "assets", Schema: z.Optional(z.Record(AssetNameSchema, AssetSrcSchema))},
	z.Field{Name: "fonts", Schema: z.Optional(z.Record(FontAssetNameSchema, FontAssetSchema))},
	z.Field{Name: "designSystem", Schema: z.Optional(z.Lazy(func() z.Schema { return DesignSystemSchema }))},
)

var ImmutableKeys = map[string]bool{"id": true, "type": true, "parentId": true, "children": true}

func KnownKeys(typ string) map[string]bool {
	out := map[string]bool{}
	for _, k := range NodeSchemas[typ].Keys() {
		out[k] = true
	}
	return out
}

type Document = jsonv.Object

type Node = jsonv.Object

func Nodes(doc *Document) *jsonv.Object { return doc.Obj("nodes") }

func Tokens(doc *Document) *jsonv.Object { return doc.Obj("tokens") }

func GetNode(doc *Document, id string) *Node { return Nodes(doc).Obj(id) }

func IsRootFrame(doc *Document, n *Node) bool {
	if n == nil || n.Str("type") != "frame" {
		return false
	}
	pid, ok := ParentID(n)
	if !ok || pid == "" {
		return true
	}
	p := GetNode(doc, pid)
	return p != nil && p.Str("type") == "page"
}

func ResolveAsset(doc *Document, src string) string {
	if len(src) == 0 || src[0] != '$' {
		return src
	}
	assets := doc.Obj("assets")
	if assets == nil {
		return src
	}
	v, ok := assets.Get(src[1:])
	s, isStr := v.(string)
	if !ok || !isStr {
		return src
	}
	return s
}

func frameFluid(doc *Document, n *Node) (min, max float64, ok bool) {
	if n == nil || n.Str("type") != "frame" {
		return 0, 0, false
	}
	minRaw, hasMin := n.Get("minWidth")
	maxRaw, hasMax := n.Get("maxWidth")
	if !hasMin && !hasMax {
		return 0, 0, false
	}
	w := 0.0
	if wv, has := n.Get("width"); has {
		if f, isNum := wv.(float64); isNum {
			w = f
		}
	}
	mode := ""
	if doc != nil {
		mode = ModeOf(doc, n)
	}
	minVal, okMin := ResolveLength(doc, minRaw, mode)
	maxVal, okMax := ResolveLength(doc, maxRaw, mode)
	if !okMin && !okMax {
		return 0, 0, false
	}
	min = w
	if okMin {
		min = minVal
	}
	if okMax {
		max = maxVal
	} else if w > min {
		max = w
	} else {
		max = min
	}
	return min, max, true
}

func ParentID(n *Node) (string, bool) {
	v, _ := n.Get("parentId")
	s, ok := v.(string)
	return s, ok
}

var ModeNameSchema = z.String().Regex(`^[A-Za-z0-9_-]{1,40}$`, `/^[A-Za-z0-9_-]{1,40}$/`, "mode name must be [A-Za-z0-9_-]{1,40}").
	Refine(func(v string) string { return notProto(v, "mode name cannot be __proto__") })

func notProto(v, msg string) string {
	if v == "__proto__" {
		return msg
	}
	return ""
}

func Modes(doc *Document) *jsonv.Object { return doc.Obj("modes") }

func Assets(doc *Document) *jsonv.Object { return doc.Obj("assets") }

func Fonts(doc *Document) *jsonv.Object { return doc.Obj("fonts") }

func TokenMeta(doc *Document) *jsonv.Object { return doc.Obj("tokenMeta") }

var TokenTypeSchema = z.Enum("color", "length", "fontFamily", "fontWeight", "fontSize", "lineHeight", "letterSpacing", "shadow", "container", "breakpoint")

var CollectionNameSchema = z.String().Regex(`^[A-Za-z0-9_-]{1,40}$`, `/^[A-Za-z0-9_-]{1,40}$/`, "collection name must be [A-Za-z0-9_-]{1,40}").
	Refine(func(v string) string { return notProto(v, "collection name cannot be __proto__") })

var TokenMetaSchema = z.Object(
	z.Field{Name: "type", Schema: z.Optional(TokenTypeSchema)},
	z.Field{Name: "collection", Schema: z.Optional(CollectionNameSchema)},
	z.Field{Name: "library", Schema: z.Optional(LibraryTokenSourceSchema)},
)

var LibraryTokenSourceSchema = z.Object(
	z.Field{Name: "libraryId", Schema: z.String().Min(1).Max(64)},
	z.Field{Name: "version", Schema: z.Int().Min(1)},
)

var LibraryRefSchema = z.Object(
	z.Field{Name: "libraryId", Schema: z.String().Min(1).Max(64)},
	z.Field{Name: "key", Schema: z.String().Min(1).Max(64)},
	z.Field{Name: "version", Schema: z.Int().Min(1)},
	z.Field{Name: "removed", Schema: z.Optional(z.Bool())},
)

func overridesSchema() z.Schema {
	source := z.String().Regex(`^[A-Za-z0-9_-]{1,64}(/[A-Za-z0-9_-]{1,64}){0,6}$`, `/^[A-Za-z0-9_-]{1,64}(\/[A-Za-z0-9_-]{1,64}){0,6}$/`, "override path must be an id or id/id (up to 7 ids)")
	field := z.String().Regex(`^[A-Za-z]{1,32}$`, `/^[A-Za-z]{1,32}$/`, "field must be [A-Za-z]{1,32}")
	return z.Record(source, z.Record(field, z.Unknown()))
}

func hasControlChar(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7f {
			return true
		}
	}
	return false
}
