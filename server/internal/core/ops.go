package core

import (
	"crypto/rand"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const idAlphabet = "0123456789abcdefghijklmnopqrstuvwxyz"

func NewID() string {
	b := make([]byte, 10)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	out := make([]byte, len(b))
	for i, c := range b {
		out[i] = idAlphabet[int(c)%len(idAlphabet)]
	}
	return string(out)
}

var NodeInputSchema z.Schema

func init() {
	refNameSchema := z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "ref must be [A-Za-z0-9_-]{1,64}").Refine(func(v string) string {
		if v == "__proto__" {
			return "ref cannot be __proto__"
		}
		return ""
	})
	tokenFieldSchema := z.String().Regex(`^[A-Za-z][A-Za-z.]{0,39}$`, `/^[a-zA-Z][a-zA-Z.]{0,39}$/`, "field must be a token field name")
	NodeInputSchema = z.Lazy(func() z.Schema { return nodeInput })
	nodeInput = z.Object(
		z.Field{Name: "type", Schema: NodeTypeSchema},
		z.Field{Name: "id", Schema: z.Optional(z.String())},
		z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		z.Field{Name: "children", Schema: z.Optional(z.Array(NodeInputSchema))},
	).Catchall(z.Unknown())
	OpSchema = z.DiscriminatedUnion("op",
		z.Option("create", z.Object(
			z.Field{Name: "op", Schema: z.Literal("create")},
			z.Field{Name: "node", Schema: NodeInputSchema},
			z.Field{Name: "parentId", Schema: z.Default(z.Nullable(z.String()), nil)},
			z.Field{Name: "index", Schema: z.Optional(z.Int().Min(0))},
			z.Field{Name: "place", Schema: z.Optional(z.Union(
				z.Enum("free", "below", "right", "none"),
				z.Object(
					z.Field{Name: "near", Schema: z.String().Min(1).Max(64)},
					z.Field{Name: "side", Schema: z.Enum("left", "right", "above", "below")},
				),
			))},
			z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		)),
		z.Option("update", z.Object(
			z.Field{Name: "op", Schema: z.Literal("update")},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(500))},
			z.Field{Name: "props", Schema: z.Record(z.String(), z.Unknown())},
		)),
		z.Option("delete", z.Object(
			z.Field{Name: "op", Schema: z.Literal("delete")},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(500))},
			z.Field{Name: "ignoreMissing", Schema: z.Optional(z.Bool())},
		)),
		z.Option("move", z.Object(
			z.Field{Name: "op", Schema: z.Literal("move")},
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "parentId", Schema: z.Nullable(z.String())},
			z.Field{Name: "index", Schema: z.Optional(z.Union(z.Int().Min(0), z.Enum("front", "back", "forward", "backward")))},
		)),
		z.Option("restore", z.Object(
			z.Field{Name: "op", Schema: z.Literal("restore")},
			z.Field{Name: "nodes", Schema: z.Array(NodeSchema)},
			z.Field{Name: "rootId", Schema: z.String()},
			z.Field{Name: "parentId", Schema: z.Nullable(z.String())},
			z.Field{Name: "index", Schema: z.Int().Min(0)},
		)),
		z.Option("set_tokens", z.Object(
			z.Field{Name: "op", Schema: z.Literal("set_tokens")},
			z.Field{Name: "tokens", Schema: z.Record(TokenNameSchema, z.Nullable(TokenValueSchema))},
			z.Field{Name: "mode", Schema: z.Optional(ModeNameSchema)},
			z.Field{Name: "type", Schema: z.Optional(z.Nullable(TokenTypeSchema))},
			z.Field{Name: "collection", Schema: z.Optional(z.Nullable(CollectionNameSchema))},
			z.Field{Name: "library", Schema: z.Optional(z.Nullable(LibraryTokenSourceSchema))},
		)),
		z.Option("update_document", z.Object(
			z.Field{Name: "op", Schema: z.Literal("update_document")},
			z.Field{Name: "name", Schema: z.Optional(z.String().Min(1).Max(200))},
			z.Field{Name: "assets", Schema: z.Optional(z.Record(AssetNameSchema, z.Nullable(AssetSrcSchema)))},
			z.Field{Name: "fonts", Schema: z.Optional(z.Record(FontAssetNameSchema, z.Nullable(FontAssetSchema)))},
			z.Field{Name: "designSystem", Schema: z.Optional(z.Nullable(DesignSystemSchema))},
		)),
		z.Option("group", z.Object(
			z.Field{Name: "op", Schema: z.Literal("group")},
			z.Field{Name: "action", Schema: z.Optional(z.Enum("group", "wrap", "ungroup"))},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		)),
		z.Option("arrange", z.Object(
			z.Field{Name: "op", Schema: z.Literal("arrange")},
			z.Field{Name: "action", Schema: z.Enum("align", "distribute")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(2).Max(500)},
			z.Field{Name: "edge", Schema: z.Optional(z.Enum("left", "center", "right", "top", "middle", "bottom"))},
			z.Field{Name: "axis", Schema: z.Optional(z.Enum("horizontal", "vertical"))},
		)),
		z.Option("detach", z.Object(
			z.Field{Name: "op", Schema: z.Literal("detach")},
			z.Field{Name: "target", Schema: z.Optional(z.Enum("instances", "tokens"))},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
			z.Field{Name: "fields", Schema: z.Optional(z.Array(tokenFieldSchema).Max(20))},
		)),
		z.Option("convert", z.Object(
			z.Field{Name: "op", Schema: z.Literal("convert")},
			z.Field{Name: "to", Schema: z.Enum("path", "frame", "shape")},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String()).Min(1).Max(500))},
			z.Field{Name: "adopt", Schema: z.Optional(z.Array(z.String()).Max(500))},
			z.Field{Name: "shape", Schema: z.Optional(z.Enum("rect", "ellipse", "path"))},
			z.Field{Name: "radius", Schema: z.Optional(z.Union(z.Number(), z.String()))},
			z.Field{Name: "props", Schema: z.Optional(z.Record(z.String(), z.Unknown()))},
		)),
		z.Option("add_page", z.Object(
			z.Field{Name: "op", Schema: z.Literal("add_page")},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "firstId", Schema: z.Optional(z.String())},
			z.Field{Name: "firstName", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		)),
		z.Option("reveal", z.Object(
			z.Field{Name: "op", Schema: z.Literal("reveal")},
			z.Field{Name: "kind", Schema: z.Enum("hidden", "locked", "all")},
			z.Field{Name: "pageId", Schema: z.Optional(z.String())},
		)),
		z.Option("combine_paths", z.Object(
			z.Field{Name: "op", Schema: z.Literal("combine_paths")},
			z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String()).Min(2).Max(500))},
			z.Field{Name: "operation", Schema: z.Optional(combineOperationSchema)},
			z.Field{Name: "operations", Schema: z.Optional(z.Array(combineStepSchema).Min(1).Max(50))},
			z.Field{Name: "style", Schema: z.Optional(combineStyleSchema)},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		)),
		z.Option("paint", z.Object(
			z.Field{Name: "op", Schema: z.Literal("paint")},
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "frame", Schema: spriteInt(0, SpriteMaxFrames-1)},
			z.Field{Name: "runs", Schema: z.Optional(z.Array(z.Object(
				z.Field{Name: "x", Schema: spriteInt(0, SpriteMaxGrid-1)},
				z.Field{Name: "y", Schema: spriteInt(0, SpriteMaxGrid-1)},
				z.Field{Name: "values", Schema: z.Array(spriteInt(0, 255)).Min(1).Max(4 * SpriteMaxGrid)},
			)).Max(65_536))},
			z.Field{Name: "rect", Schema: z.Optional(z.Object(append(paintBoxFields(), z.Field{Name: "data", Schema: z.String().Max(SpriteMaxLayerData)})...))},
			z.Field{Name: "unlink", Schema: z.Optional(z.Bool())},
			z.Field{Name: "cel", Schema: z.Optional(z.Nullable(z.Union(
				z.Object(paintBoxFields()...),
				z.Object(z.Field{Name: "link", Schema: spriteInt(0, SpriteMaxFrames-1)}),
			)))},
		)),
		z.Option("sprite_frames", z.Object(
			z.Field{Name: "op", Schema: z.Literal("sprite_frames")},
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "action", Schema: z.Enum("insert", "delete", "move", "duplicate")},
			z.Field{Name: "at", Schema: spriteInt(0, SpriteMaxFrames)},
			z.Field{Name: "count", Schema: z.Optional(spriteInt(1, SpriteMaxFrames))},
			z.Field{Name: "to", Schema: z.Optional(spriteInt(0, SpriteMaxFrames-1))},
			z.Field{Name: "durations", Schema: z.Optional(z.Array(spriteInt(1, 65_535)).Max(SpriteMaxFrames))},
		)),
		// Legacy op aliases (preserved for persisted SQLite history & backwards compat)
		z.Option("rename_document", z.Object(
			z.Field{Name: "op", Schema: z.Literal("rename_document")},
			z.Field{Name: "name", Schema: z.String().Min(1).Max(200)},
		)),
		z.Option("ungroup", z.Object(
			z.Field{Name: "op", Schema: z.Literal("ungroup")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		)),
		z.Option("detach_tokens", z.Object(
			z.Field{Name: "op", Schema: z.Literal("detach_tokens")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
			z.Field{Name: "fields", Schema: z.Optional(z.Array(tokenFieldSchema).Max(20))},
		)),
		z.Option("align", z.Object(
			z.Field{Name: "op", Schema: z.Literal("align")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(2).Max(500)},
			z.Field{Name: "edge", Schema: z.Enum("left", "center", "right", "top", "middle", "bottom")},
		)),
		z.Option("distribute", z.Object(
			z.Field{Name: "op", Schema: z.Literal("distribute")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(3).Max(500)},
			z.Field{Name: "axis", Schema: z.Enum("horizontal", "vertical")},
		)),
		z.Option("wrap", z.Object(
			z.Field{Name: "op", Schema: z.Literal("wrap")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "ref", Schema: z.Optional(refNameSchema)},
		)),
		z.Option("convert_to_path", z.Object(
			z.Field{Name: "op", Schema: z.Literal("convert_to_path")},
			z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		)),
		z.Option("convert_to_frame", z.Object(
			z.Field{Name: "op", Schema: z.Literal("convert_to_frame")},
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "adopt", Schema: z.Optional(z.Array(z.String()).Max(500))},
		)),
		z.Option("convert_to_shape", z.Object(
			z.Field{Name: "op", Schema: z.Literal("convert_to_shape")},
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "shape", Schema: z.Enum("rect", "ellipse", "path")},
			z.Field{Name: "radius", Schema: z.Optional(z.Union(z.Number(), z.String()))},
			z.Field{Name: "props", Schema: z.Optional(z.Record(z.String(), z.Unknown()))},
		)),
		z.Option("set_assets", z.Object(
			z.Field{Name: "op", Schema: z.Literal("set_assets")},
			z.Field{Name: "assets", Schema: z.Record(AssetNameSchema, z.Nullable(AssetSrcSchema))},
		)),
		z.Option("set_fonts", z.Object(
			z.Field{Name: "op", Schema: z.Literal("set_fonts")},
			z.Field{Name: "fonts", Schema: z.Record(FontAssetNameSchema, z.Nullable(FontAssetSchema))},
		)),
		z.Option("set_design_system", z.Object(
			z.Field{Name: "op", Schema: z.Literal("set_design_system")},
			z.Field{Name: "designSystem", Schema: z.Nullable(DesignSystemSchema)},
		)),
	)
}

var (
	combineOperationSchema = z.Enum("union", "subtract", "intersect", "exclude")
	combineStepSchema      = z.Object(
		z.Field{Name: "op", Schema: combineOperationSchema},
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(2).Max(500)},
		z.Field{Name: "as", Schema: z.Optional(z.String().Min(1).Max(100))},
	)
	combineStyleSchema = z.Union(
		z.Enum("first", "last", "bottom", "top"),
		z.Object(
			z.Field{Name: "from", Schema: z.Optional(z.String())},
			z.Field{Name: "fill", Schema: z.Optional(colorValue())},
			z.Field{Name: "gradient", Schema: z.Optional(gradientSchema)},
			z.Field{Name: "fills", Schema: z.Optional(paintLayersSchema)},
			z.Field{Name: "blendMode", Schema: z.Optional(blendModeSchema)},
			z.Field{Name: "stroke", Schema: z.Optional(strokeSchema)},
			z.Field{Name: "opacity", Schema: z.Optional(z.Number().Min(0).Max(1))},
			z.Field{Name: "shadow", Schema: z.Optional(shadowValue)},
			z.Field{Name: "outline", Schema: z.Optional(outlineSchema)},
			z.Field{Name: "filter", Schema: z.Optional(filterSchema)},
			z.Field{Name: "backdropFilter", Schema: z.Optional(filterSchema)},
		),
	)
)

var (
	CombineOperationSchema = combineOperationSchema
	CombineStepSchema      = combineStepSchema
	CombineStyleSchema     = combineStyleSchema
)

var connectorDerived = map[string]bool{"x": true, "y": true, "width": true, "height": true, "d": true}

const connectorGeometry = "a connector's x, y, width, height and d follow its ends; change from/to (nodeId, side, or x/y of a free end)"

const sourceIDRule = "sourceId is generated by instances; it cannot be written"

func inInstance(inst string) string {
	return fmt.Sprintf(`"%s" is an instance: its content comes from the component; edit the component, use overrides or detach it`, inst)
}

func copyRule(id, inst string) string {
	return fmt.Sprintf(`"%s" is a copy inside the instance "%s": only %s can change (they become overrides); edit the component or detach it`, id, inst, strings.Join(CopyOverrides, ", "))
}

func renormalizeUpdate(node *Node, props *jsonv.Object, i int) (*jsonv.Object, error) {
	if node.Str("type") != "path" {
		return props, nil
	}
	if netObj := props.Obj("network"); netObj != nil && !props.Has("d") {
		if compiled, err := CompileVectorNetworkObj(netObj); err == nil {
			props = props.Spread()
			props.Set("d", compiled)
		}
	}
	on := !props.Has("width") && !props.Has("height") && !props.Has("viewBox")
	if props.Has("normalize") {
		v, _ := props.Get("normalize")
		flag, isBool := v.(bool)
		if !isBool {
			return nil, opErr(i, "normalize must be true or false")
		}
		props = props.Spread()
		props.Delete("normalize")
		on = flag
	}
	dv, _ := props.Get("d")
	ds, isStr := dv.(string)
	if !on || !isStr {
		return props, nil
	}
	if node.Has("viewBox") {
		if vb, has := props.Get("viewBox"); !has || vb != nil {
			return props, nil
		}
	}
	segs, perr := ParsePath(ds)
	if perr != nil {
		return props, nil //nolint:nilerr // unparseable path is left as-is for downstream validation
	}
	moved, origin, b := NormalizePath(segs)
	out := props.Spread()
	out.Set("d", SerializePath(moved))
	out.Set("width", jsMax1(math.Ceil(b.X+b.Width)))
	out.Set("height", jsMax1(math.Ceil(b.Y+b.Height)))
	if origin.X != 0 || origin.Y != 0 {
		x, y := node.Num("x"), node.Num("y")
		if f, ok := props.Get("x"); ok {
			if n, isNum := f.(float64); isNum {
				x = n
			}
		}
		if f, ok := props.Get("y"); ok {
			if n, isNum := f.(float64); isNum {
				y = n
			}
		}
		out.Set("x", Round4(x+origin.X))
		out.Set("y", Round4(y+origin.Y))
		if netObj := out.Obj("network"); netObj != nil {
			out.Set("network", TranslateVectorNetworkObj(netObj, -origin.X, -origin.Y))
		}
	}
	return out, nil
}

func updatePlain(doc *Document, node *Node, props *jsonv.Object, i int) (any, error) {
	id := node.Str("id")
	allowed := KnownKeys(node.Str("type"))
	next := node.Spread()
	prev := jsonv.NewObject()
	for _, k := range props.Keys() {
		v, _ := props.Get(k)
		if ImmutableKeys[k] {
			return nil, opErrMeta(i, "update", id, k, "immutable_field", "", `field "%s" cannot be changed by update (use move/create)`, k)
		}
		if !allowed[k] {
			msg, hint := formatUnknownFieldError(node.Str("type"), []string{k}, false)
			return nil, opErrMeta(i, "update", id, k, "unknown_field", hint, "%s", msg)
		}
		if node.Str("type") == "group" && (k == "width" || k == "height") {
			return nil, opErrMeta(i, "update", id, k, "derived_field", "", "%s", groupSize)
		}
		if node.Str("type") == "connector" && connectorDerived[k] {
			return nil, opErrMeta(i, "update", id, k, "derived_field", "", "%s", connectorGeometry)
		}
		if old, has := node.Get(k); has {
			prev.Set(k, jsonv.Clone(old))
		} else {
			prev.Set(k, nil)
		}
		if v == nil {
			next.Delete(k)
		} else {
			next.Set(k, jsonv.Clone(v))
		}
	}
	parsed, err := z.Parse(NodeSchema, next)
	if err != nil {
		return nil, opErrMeta(i, "update", id, "", "invalid_update", "", `invalid update on "%s": %s`, id, formatZod(err))
	}
	Nodes(doc).Set(id, parsed)
	return jsonv.NewObject("op", "update", "id", id, "props", prev), nil
}

func updateOverride(doc *Document, inst, node *Node, srcID string, props *jsonv.Object, i int) (any, error) {
	id := node.Str("id")
	leaf := srcID
	if idx := strings.LastIndex(srcID, "/"); idx >= 0 {
		leaf = srcID[idx+1:]
	}
	src := GetNode(doc, leaf)
	prev := jsonv.NewObject()
	allowed := KnownKeys(node.Str("type"))
	var unknown []string
	for _, k := range props.Keys() {
		if !allowed[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		msg, hint := formatUnknownFieldError(node.Str("type"), unknown, false)
		return nil, opErrMeta(i, "update", id, unknown[0], "unknown_field", hint, "%s", msg)
	}
	for _, k := range props.Keys() {
		v, _ := props.Get(k)
		setOverride(inst, srcID, k, v, src)
	}
	next := GetNode(doc, id).Spread()
	for _, k := range props.Keys() {
		v, _ := props.Get(k)
		if old, has := node.Get(k); has {
			prev.Set(k, jsonv.Clone(old))
		} else {
			prev.Set(k, nil)
		}
		if v == nil {
			if sv, has := src.Get(k); src != nil && has {
				next.Set(k, jsonv.Clone(sv))
			} else {
				next.Delete(k)
			}
		} else {
			next.Set(k, jsonv.Clone(v))
		}
	}
	parsed, err := z.Parse(NodeSchema, next)
	if err != nil {
		return nil, opErrMeta(i, "update", id, "", "invalid_update", "", `invalid update on "%s": %s`, id, formatZod(err))
	}
	Nodes(doc).Set(id, parsed)
	return jsonv.NewObject("op", "update", "id", id, "props", prev), nil
}

var nodeInput *z.ObjectSchema

var OpSchema *z.DiscUnion

type ApplyResult struct {
	Doc         *Document
	Inverse     []any
	Created     []string
	Removed     []string
	Touched     []string
	Journal     *Journal
	Scope       *ScopeIndex
	Derived     bool
	Plain       bool
	Refs        map[string]string
	ResolvedOps []any
	Failed      []OpErrorDetail
	Succeeded   int
}

func (r *ApplyResult) Scoped() bool { return r.Touched != nil }

type listRef struct {
	owner *jsonv.Object
	key   string
}

func (l listRef) get() []any  { return l.owner.Arr(l.key) }
func (l listRef) set(v []any) { l.owner.Set(l.key, v) }
func (l listRef) indexOf(id string) int {
	for i, v := range l.get() {
		if v == id {
			return i
		}
	}
	return -1
}

func (l listRef) insertAt(id string, index *int) {
	list := l.get()
	at := len(list)
	if index != nil && *index < at {
		at = *index
	}
	list = append(list, nil)
	copy(list[at+1:], list[at:])
	list[at] = id
	l.set(list)
}

func (l listRef) removeAt(index int) {
	list := l.get()
	if index < 0 {
		index += len(list)
		if index < 0 {
			index = 0
		}
	}
	if index >= len(list) {
		return
	}
	l.set(append(list[:index:index], list[index+1:]...))
}

func container(doc *Document, parentID any, i int) (listRef, error) {
	pid, ok := parentID.(string)
	if !ok {
		return listRef{doc, "rootIds"}, nil
	}
	parent := GetNode(doc, pid)
	if parent == nil {
		return listRef{}, opErr(i, `parent "%s" does not exist`, pid)
	}
	if t := parent.Str("type"); !IsContainer(t) && t != "sprite" {
		return listRef{}, opErr(i, `parent "%s" is %s; only frame, group and page have children`, pid, t)
	}
	return listRef{own(doc, pid), "children"}, nil
}

func subtree(doc *Document, id string) []*Node {
	var out []*Node
	var walk func(string)
	walk = func(nid string) {
		n := GetNode(doc, nid)
		if n == nil {
			return
		}
		out = append(out, n)
		for _, c := range TreeChildren(n) {
			walk(c)
		}
	}
	walk(id)
	return out
}

const (
	pageAtRoot = "a page can only be at the canvas level (parentId null)"
	groupSize  = "a group's width/height follow its children; move or resize the children"
)

const layerInSprite = "a sprite_layer can only be a child of a sprite"

func checkPlacement(doc *Document, typ string, parentID any, i int) error {
	pid, inParent := parentID.(string)
	if typ == "page" && inParent {
		return opErr(i, pageAtRoot)
	}
	parentType := ""
	if inParent && pid != "__proto__" {
		if p := GetNode(doc, pid); p != nil {
			parentType = p.Str("type")
		}
	}
	if typ == "sprite_layer" && parentType != "sprite" {
		return opErr(i, layerInSprite)
	}
	if parentType == "sprite" && typ != "sprite_layer" {
		return opErr(i, "a sprite only takes sprite_layer children (got %s)", typ)
	}
	return nil
}

func isDescendant(doc *Document, maybeChild, ancestor string) bool {
	n := GetNode(doc, maybeChild)
	if n == nil {
		return false
	}
	cur, ok := ParentID(n)
	for ok && cur != "" {
		if cur == ancestor {
			return true
		}
		p := GetNode(doc, cur)
		if p == nil {
			return false
		}
		cur, ok = ParentID(p)
	}
	return false
}

func jsToNumber(v any, present bool) float64 {
	if !present {
		return math.NaN()
	}
	switch t := v.(type) {
	case nil:
		return 0
	case bool:
		if t {
			return 1
		}
		return 0
	case float64:
		return t
	case string:
		return jsonv.ToNumber(t)
	case []any:
		if len(t) == 0 {
			return 0
		}
		if len(t) == 1 {
			switch e := t[0].(type) {
			case float64:
				return e
			case string:
				return jsonv.ToNumber(e)
			case nil:
				return 0
			}
		}
	}
	return math.NaN()
}

func formatZod(err error) string {
	if ze, ok := errors.AsType[*z.Error](err); ok {
		return z.Format(ze)
	}
	return err.Error()
}

func createNode(doc *Document, input *jsonv.Object, parentID any, index *int, i int, ctx *applyCtx, topRef string) (string, *jsonv.Object, error) {
	if ctx.maxCreatedNodes > 0 && len(*ctx.created) >= ctx.maxCreatedNodes {
		return "", nil, opErrMeta(i, "create", "", "", "limit_exceeded", "", "batch would create more than %d nodes", ctx.maxCreatedNodes)
	}
	rest := input.Spread()
	rest.Delete("children")
	nodeRef := ""
	if rv, hasRef := rest.Get("ref"); hasRef {
		nodeRef, _ = rv.(string)
		rest.Delete("ref")
	}
	if topRef != "" && nodeRef != "" && topRef != nodeRef {
		return "", nil, opErrMeta(i, "create", "", "ref", "conflicting_ref", "", `conflicting refs "%s" and "%s" on the same create op`, topRef, nodeRef)
	}
	effectiveRef := topRef
	if effectiveRef == "" {
		effectiveRef = nodeRef
	}
	if err := ctx.resolveNodeRefs(rest, i, "create"); err != nil {
		return "", nil, err
	}
	childrenV, hasChildren := input.Get("children")
	typ := input.Str("type")
	id, hasID := input.Get("id")
	idStr, _ := id.(string)
	if !hasID {
		idStr = NewID()
	}
	if idStr == "__proto__" {
		return "", nil, opErrMeta(i, "create", "", "id", "reserved_id", "", `id "__proto__" is reserved`)
	}
	if GetNode(doc, idStr) != nil {
		return "", nil, opErrMeta(i, "create", idStr, "id", "duplicate_id", "", `id "%s" already exists`, idStr)
	}
	if hasChildren && !IsContainer(typ) && typ != "sprite" && !IsFlatShape(typ) {
		return "", nil, opErr(i, "only frame, group, page and sprite take children, and a rect, ellipse or path with children becomes a frame with that contour (got %s)", typ)
	}
	doNormalize := typ == "path" && !rest.Has("width") && !rest.Has("height") && !rest.Has("viewBox")
	if rest.Has("normalize") {
		if typ != "path" {
		} else {
			v, _ := rest.Get("normalize")
			switch b := v.(type) {
			case bool:
				doNormalize = b
				rest.Delete("normalize")
			default:
				return "", nil, opErr(i, "normalize must be true or false")
			}
		}
	}
	if rest.Has("preset") && typ == "frame" {
		v, _ := rest.Get("preset")
		ps, ok := v.(string)
		if !ok {
			return "", nil, opErr(i, "preset must be one of: %s", DevicePresetIDList())
		}
		preset, found := LookupDevicePreset(ps)
		if !found {
			return "", nil, opErr(i, `unknown frame preset "%s" (valid: %s)`, ps, DevicePresetIDList())
		}
		if !rest.Has("width") {
			rest.Set("width", preset.Width)
		}
		if !rest.Has("height") {
			rest.Set("height", preset.Height)
		}
		rest.Delete("preset")
	}
	allowed := KnownKeys(typ)
	var unknown []string
	for _, k := range rest.Keys() {
		if !allowed[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		msg, hint := formatUnknownFieldError(typ, unknown, true)
		return "", nil, opErrMeta(i, "create", idStr, unknown[0], "unknown_field", hint, "%s", msg)
	}
	if rest.Has("parentId") {
		return "", nil, opErr(i, "use the operation's parentId, not the node's")
	}
	if typ == "group" && (rest.Has("width") || rest.Has("height")) {
		return "", nil, opErr(i, groupSize)
	}
	if typ == "connector" {
		for _, k := range rest.Keys() {
			if connectorDerived[k] {
				return "", nil, opErr(i, connectorGeometry)
			}
		}
	}
	if rest.Has("sourceId") {
		return "", nil, opErr(i, sourceIDRule)
	}
	if owner := InstanceOwner(doc, parentID); owner != nil {
		return "", nil, opErr(i, "%s", inInstance(owner.Str("id")))
	}
	if inst, ok := rest.Get("instanceOf"); ok {
		if _, isStr := inst.(string); isStr && hasChildren && len(childrenV.([]any)) > 0 {
			return "", nil, opErr(i, "an instance's children come from the component; create the instance without children")
		}
	}
	list, err := container(doc, parentID, i)
	if err != nil {
		return "", nil, err
	}
	if err := checkPlacement(doc, typ, parentID, i); err != nil {
		return "", nil, err
	}
	props := rest.Spread()
	if typ == "path" {
		if netObj := props.Obj("network"); netObj != nil {
			if d, ok := props.Get("d"); !ok || d == "" {
				if compiled, err := CompileVectorNetworkObj(netObj); err == nil {
					props.Set("d", compiled)
				}
			}
		}
	}
	if doNormalize && typ == "path" {
		if d, ok := props.Get("d"); ok {
			if ds, isStr := d.(string); isStr {
				if segs, perr := ParsePath(ds); perr == nil {
					moved, origin, _ := NormalizePath(segs)
					props.Set("d", SerializePath(moved))
					if origin.X != 0 || origin.Y != 0 {
						x := 0.0
						y := 0.0
						if v, has := props.Get("x"); has {
							x = jsToNumber(v, true)
						}
						if v, has := props.Get("y"); has {
							y = jsToNumber(v, true)
						}
						props.Set("x", Round4(x+origin.X))
						props.Set("y", Round4(y+origin.Y))
						if netObj := props.Obj("network"); netObj != nil {
							props.Set("network", TranslateVectorNetworkObj(netObj, -origin.X, -origin.Y))
						}
					}
				}
			}
		}
	}
	if d, ok := props.Get("d"); ok && typ == "path" {
		if ds, isStr := d.(string); isStr && (!props.Has("width") || !props.Has("height")) {
			var w, h float64
			if vb, isArr := props.Arr("viewBox"), props.Has("viewBox"); isArr && vb != nil {
				w = jsToNumberAt(vb, 2)
				h = jsToNumberAt(vb, 3)
			} else if segs, perr := ParsePath(ds); perr == nil {
				b := PathBounds(segs)
				w, h = b.X+b.Width, b.Y+b.Height
			} else {
				w, h = 100, 100
			}
			for _, kv := range []struct {
				key string
				val float64
			}{{"width", w}, {"height", h}} {
				if v, has := props.Get(kv.key); !has || v == nil {
					props.Set(kv.key, jsMax1(math.Ceil(kv.val)))
				}
			}
		}
	}
	if typ == "text" {
		for _, k := range []string{"width", "height"} {
			if v, has := props.Get(k); !has || v == nil {
				props.Set(k, "hug")
			}
		}
	}
	if typ == "shape" {
		kind := "rect"
		if k, ok := props.Get("shape"); ok {
			if ks, isStr := k.(string); isStr {
				kind = ks
			}
		}
		if kind == "rect" || kind == "ellipse" || kind == "diamond" || kind == "triangle" || kind == "cylinder" || kind == "parallelogram" || kind == "cloud" || kind == "note" {
			defaults := ShapeDefaults(kind)
			for _, k := range defaults.Keys() {
				if !props.Has(k) {
					v, _ := defaults.Get(k)
					props.Set(k, v)
				}
			}
		}
	}
	if typ == "frame" || typ == "sprite" {
		if compID, isStr := props.Get("instanceOf"); isStr && props.Has("fill") {
			if cid, ok := compID.(string); ok {
				fill, _ := props.Get("fill")
				props.Delete("fill")
				base := GetNode(doc, cid)
				if fill != nil && !(base != nil && jsonEqual(fill, sourceValue(base, "fill"))) {
					ovs := props.Obj("overrides")
					if ovs == nil {
						ovs = jsonv.NewObject()
					} else {
						ovs = ovs.Spread()
					}
					own := ovs.Obj(cid)
					if own == nil {
						own = jsonv.NewObject()
					} else {
						own = own.Spread()
					}
					own.Set("fill", fill)
					ovs.Set(cid, own)
					props.Set("overrides", ovs)
				}
			}
		}
	}
	props.Set("id", idStr)
	props.Set("parentId", parentID)
	if IsContainer(typ) || typ == "sprite" {
		props.Set("children", []any{})
	} else {
		props.Delete("children")
	}
	parsed, perr := z.Parse(NodeSchema, props)
	if perr != nil {
		return "", nil, opErrMeta(i, "create", idStr, "", "invalid_node", "", "invalid node: %s", formatZod(perr))
	}
	if hasChildren && IsFlatShape(typ) {
		framed, ferr := frameFromShape(doc, parsed.(*jsonv.Object))
		if ferr != nil {
			return "", nil, opErr(i, "%s", ferr.Error())
		}
		if parsed, perr = z.Parse(NodeSchema, framed); perr != nil {
			return "", nil, opErrMeta(i, "create", idStr, "", "invalid_node", "", "invalid node: %s", formatZod(perr))
		}
	}
	Nodes(doc).Set(idStr, parsed)
	list.insertAt(idStr, index)
	*ctx.created = append(*ctx.created, idStr)
	if effectiveRef != "" {
		if err := ctx.declareRef(effectiveRef, idStr, i, "create"); err != nil {
			return "", nil, err
		}
	}
	resolvedNode := rest.Spread()
	resolvedNode.Set("type", typ)
	resolvedNode.Set("id", idStr)
	if hasChildren {
		ch := childrenV.([]any)
		resolvedKids := make([]any, len(ch))
		for k, child := range ch {
			_, rChild, err := createNode(doc, child.(*jsonv.Object), idStr, nil, i, ctx, "")
			if err != nil {
				return "", nil, err
			}
			resolvedKids[k] = rChild
		}
		resolvedNode.Set("children", resolvedKids)
	}
	return idStr, resolvedNode, nil
}

func jsToNumberAt(arr []any, i int) float64 {
	if i >= len(arr) {
		return math.NaN()
	}
	return jsToNumber(arr[i], true)
}

func jsMax1(v float64) float64 {
	if math.IsNaN(v) {
		return v
	}
	return math.Max(1, v)
}

func optIndex(op *jsonv.Object) *int {
	v, ok := op.Get("index")
	if !ok {
		return nil
	}
	n := int(v.(float64))
	return &n
}

const zIndexHint = `props.index must be a number (0 is the back) or "front", "back", "forward" or "backward"`

func validZIndex(v any) bool {
	switch t := v.(type) {
	case float64:
		return !math.IsInf(t, 0) && !math.IsNaN(t) && t == math.Trunc(t) && t >= 0
	case string:
		switch t {
		case "front", "back", "forward", "backward":
			return true
		}
	}
	return false
}

func zStepToIndex(v any, fromIndex int) *int {
	switch t := v.(type) {
	case nil:
		return nil
	case float64:
		n := int(t)
		return &n
	case string:
		switch t {
		case "front":
			return nil
		case "back":
			n := 0
			return &n
		case "forward":
			n := fromIndex + 1
			return &n
		default:
			n := max(fromIndex-1, 0)
			return &n
		}
	}
	return nil
}

func moveIndex(op *jsonv.Object, fromIndex int) *int {
	v, ok := op.Get("index")
	if !ok {
		return nil
	}
	return zStepToIndex(v, fromIndex)
}

func withReorder(inv any, reorder []any) any {
	if len(reorder) == 0 {
		return inv
	}
	return append(flatten(inv), reorder...)
}

func gradientColorProblem(input any, path []string) string {
	switch t := input.(type) {
	case []any:
		for k, v := range t {
			if m := gradientColorProblem(v, append(slices.Clip(path), strconv.Itoa(k))); m != "" {
				return m
			}
		}
	case *jsonv.Object:
		for _, key := range t.Keys() {
			v, _ := t.Get(key)
			if s, ok := v.(string); ok && (key == "fill" || key == "color") && reColorGradient.MatchString(s) {
				return strings.Join(append(slices.Clip(path), key), ".") + ": " + gradientColorMsg
			}
			if m := gradientColorProblem(v, append(slices.Clip(path), key)); m != "" {
				return m
			}
		}
	}
	return ""
}

type patchedField struct {
	existed bool
	subs    *jsonv.Object
}

func expandPatch(node *Node, props *jsonv.Object, i int) (*jsonv.Object, map[string]*patchedField, []string, error) {
	out := jsonv.NewObject()
	fields := map[string]*patchedField{}
	var order []string
	for _, key := range props.Keys() {
		v, _ := props.Get(key)
		field, sub, found := strings.Cut(key, ".")
		if !found {
			out.Set(key, v)
			continue
		}
		if field == "" || sub == "" || strings.Contains(sub, ".") {
			return nil, nil, nil, opErr(i, `"%s": a patch key is "field.key", one level deep`, key)
		}
		if props.Has(field) {
			return nil, nil, nil, opErr(i, `"%s" and "%s" in the same update: send one or the other`, key, field)
		}
		cur, has := node.Get(field)
		base, isObj := cur.(*jsonv.Object)
		if has && cur != nil && !isObj {
			return nil, nil, nil, opErr(i, `"%s": %s of "%s" is not an object, so it cannot be patched by key; set the whole %s`, key, field, node.Str("id"), field)
		}
		entry := fields[field]
		if entry == nil {
			entry = &patchedField{existed: isObj, subs: jsonv.NewObject()}
			fields[field] = entry
			order = append(order, field)
			if isObj {
				out.Set(field, base.Spread())
			} else {
				out.Set(field, jsonv.NewObject())
			}
		}
		var prev any
		if isObj {
			if pv, ok := base.Get(sub); ok {
				prev = jsonv.Clone(pv)
			}
		}
		entry.subs.Set(sub, prev)
		target := out.Obj(field)
		if v == nil {
			target.Delete(sub)
		} else {
			target.Set(sub, v)
		}
	}
	return out, fields, order, nil
}

func patchInverse(inv any, id string, fields map[string]*patchedField, order []string) any {
	list := flatten(inv)
	for j, raw := range list {
		o, ok := raw.(*jsonv.Object)
		if !ok || o.Str("op") != "update" || o.Str("id") != id {
			continue
		}
		props := o.Obj("props").Spread()
		for _, field := range order {
			entry := fields[field]
			if !props.Has(field) || !entry.existed {
				continue
			}
			props.Delete(field)
			for _, sub := range entry.subs.Keys() {
				pv, _ := entry.subs.Get(sub)
				props.Set(field+"."+sub, pv)
			}
		}
		next := o.Spread()
		next.Set("props", props)
		list[j] = next
	}
	return list
}

func applyUpdateDocument(doc *Document, op *jsonv.Object, i int, opName string) (any, error) {
	hasName := op.Has("name")
	hasAssets := op.Has("assets")
	hasFonts := op.Has("fonts")
	hasDS := op.Has("designSystem")
	if !hasName && !hasAssets && !hasFonts && !hasDS {
		return nil, opErrMeta(i, opName, "", "", "empty_update", "", "update_document requires at least one of name, assets, fonts or designSystem")
	}
	prev := jsonv.NewObject("op", "update_document")
	if hasName {
		prev.Set("name", doc.Str("name"))
		doc.Set("name", op.Str("name"))
	}
	if hasAssets {
		ownDocMaps(doc)
		prevAssets := jsonv.NewObject()
		assets := doc.Obj("assets")
		if assets == nil {
			assets = jsonv.NewObject()
			doc.Set("assets", assets)
		}
		in := op.Obj("assets")
		for _, k := range in.Keys() {
			if k == "__proto__" {
				continue
			}
			v, _ := in.Get(k)
			if old, has := assets.Get(k); has && old != nil {
				prevAssets.Set(k, old)
			} else {
				prevAssets.Set(k, nil)
			}
			if v == nil {
				assets.Delete(k)
			} else {
				assets.Set(k, v)
			}
		}
		if assets.Len() == 0 {
			doc.Delete("assets")
		}
		prev.Set("assets", prevAssets)
	}
	if hasFonts {
		ownDocMaps(doc)
		prevFonts := jsonv.NewObject()
		fonts := doc.Obj("fonts")
		if fonts == nil {
			fonts = jsonv.NewObject()
			doc.Set("fonts", fonts)
		}
		in := op.Obj("fonts")
		for _, k := range in.Keys() {
			if k == "__proto__" {
				continue
			}
			v, _ := in.Get(k)
			if old, has := fonts.Get(k); has && old != nil {
				prevFonts.Set(k, jsonv.Clone(old))
			} else {
				prevFonts.Set(k, nil)
			}
			if v == nil {
				fonts.Delete(k)
			} else {
				fonts.Set(k, jsonv.Clone(v))
			}
		}
		if fonts.Len() == 0 {
			doc.Delete("fonts")
		}
		prev.Set("fonts", prevFonts)
	}
	if hasDS {
		var prevDS any
		if cur := DesignSystemOf(doc); cur != nil {
			prevDS = jsonv.Clone(cur)
		}
		if next := op.Obj("designSystem"); !designSystemEmpty(next) {
			doc.Set("designSystem", jsonv.Clone(next))
		} else {
			doc.Delete("designSystem")
		}
		prev.Set("designSystem", prevDS)
	}
	return prev, nil
}

func stringsToAny(list []string) []any {
	out := make([]any, len(list))
	for i, s := range list {
		out[i] = s
	}
	return out
}

func applyOne(doc *Document, op *jsonv.Object, i int, ctx *applyCtx, origDoc *Document, deleted map[string]bool) (any, *jsonv.Object, error) {
	opName := op.Str("op")
	if opName == "update" {
		hasID := op.Has("id")
		hasIDs := op.Has("ids")
		if hasID && hasIDs {
			return nil, nil, opErrMeta(i, "update", "", "", "invalid_op", "", `update cannot set both "id" and "ids"`)
		}
		if !hasID && !hasIDs {
			return nil, nil, opErrMeta(i, "update", "", "", "invalid_op", "", `update requires "id" or "ids"`)
		}
		if hasIDs {
			ids, err := ctx.resolveRefList(op.Strings("ids"), i, "update", "ids")
			if err != nil {
				return nil, nil, err
			}
			propsCopy := op.Obj("props").Spread()
			if err := ctx.resolveNodeRefs(propsCopy, i, "update"); err != nil {
				return nil, nil, err
			}
			var inverse []any
			for _, id := range ids {
				inv, _, err := applyOne(doc, jsonv.NewObject("op", "update", "id", id, "props", propsCopy), i, ctx, origDoc, deleted)
				if err != nil {
					return nil, nil, err
				}
				inverse = append(flatten(inv), inverse...)
			}
			return inverse, jsonv.NewObject("op", "update", "ids", stringsToAny(ids), "props", propsCopy), nil
		}
		id, err := ctx.resolveRef(op.Str("id"), i, "update", "id")
		if err != nil {
			return nil, nil, err
		}
		propsIn := op.Obj("props").Spread()
		if err := ctx.resolveNodeRefs(propsIn, i, "update"); err != nil {
			return nil, nil, err
		}
		resolvedUpdate := jsonv.NewObject("op", "update", "id", id, "props", propsIn)
		if slices.ContainsFunc(propsIn.Keys(), func(k string) bool { return strings.Contains(k, ".") }) {
			node := GetNode(doc, id)
			if node == nil {
				return nil, nil, opErrMeta(i, "update", id, "", "not_found", "", `node "%s" does not exist`, id)
			}
			expanded, fields, order, err := expandPatch(node, propsIn, i)
			if err != nil {
				return nil, nil, err
			}
			next := jsonv.NewObject("op", "update", "id", id, "props", expanded)
			inv, _, err := applyOne(doc, next, i, ctx, origDoc, deleted)
			if err != nil {
				return nil, nil, err
			}
			return patchInverse(inv, id, fields, order), resolvedUpdate, nil
		}
		if m := gradientColorProblem(propsIn, nil); m != "" {
			return nil, nil, opErrMeta(i, "update", id, "", "invalid_props", "", "invalid props: %s", m)
		}
		node := GetNode(doc, id)
		if node == nil {
			return nil, nil, opErrMeta(i, "update", id, "", "not_found", "", `node "%s" does not exist`, id)
		}
		props := propsIn
		var reorder []any
		if props.Has("index") {
			v, _ := props.Get("index")
			if !validZIndex(v) {
				return nil, nil, opErrMeta(i, "update", id, "index", "invalid_value", "", "%s (got %s)", zIndexHint, jsonv.Stringify(v, ""))
			}
			if owner := CopyOwner(doc, node); owner != nil {
				return nil, nil, opErrMeta(i, "update", id, "", "instance_copy", "", "%s", copyRule(id, owner.Str("id")))
			}
			parentID := mustGet(node, "parentId")
			list, err := container(doc, parentID, i)
			if err != nil {
				return nil, nil, err
			}
			fromIndex := list.indexOf(id)
			list.removeAt(fromIndex)
			list.insertAt(id, zStepToIndex(v, fromIndex))
			reorder = append(reorder, jsonv.NewObject("op", "move", "id", id, "parentId", parentID, "index", float64(fromIndex)))
			props = props.Spread()
			props.Delete("index")
		}
		if inst, key, ok := CopyOverrideTarget(doc, node); ok {
			if node.Str("type") == "sprite_layer" {
				return nil, nil, opErrMeta(i, "update", id, "", "instance_copy", "", "%s", inInstance(inst.Str("id")))
			}
			var bad []string
			for _, k := range props.Keys() {
				if !inList(OverrideFields(node), k) {
					bad = append(bad, k)
				}
			}
			if len(bad) > 0 {
				return nil, nil, opErrMeta(i, "update", id, bad[0], "instance_copy", "", "%s (got %s)", copyRule(id, inst.Str("id")), strings.Join(bad, ", "))
			}
			inv, err := updateOverride(doc, ownNode(doc, inst), node, key, props, i)
			if err != nil {
				return nil, nil, err
			}
			return withReorder(inv, reorder), resolvedUpdate, nil
		}
		if props.Has("sourceId") && InstanceOwner(doc, mustGet(node, "parentId")) != nil {
			return nil, nil, opErrMeta(i, "update", id, "sourceId", "immutable_field", "", sourceIDRule)
		}
		if node.Str("type") == "sprite" && props.Has("colorMode") {
			if v, _ := props.Get("colorMode"); v != node.Str("colorMode") && SpriteHasPixels(doc, node) {
				return nil, nil, opErrMeta(i, "update", id, "colorMode", "invalid_state", "", `sprite "%s" has pixels; colorMode can change only while its layers are empty`, id)
			}
		}
		if !IsInstance(node) {
			np, err := renormalizeUpdate(node, props, i)
			if err != nil {
				return nil, nil, err
			}
			inv, err := updatePlain(doc, node, np, i)
			if err != nil {
				return nil, nil, err
			}
			return withReorder(inv, reorder), resolvedUpdate, nil
		}
		var derived []string
		for _, k := range props.Keys() {
			if isRootDerivedFor(k, node.Str("type")) && k != "fill" {
				derived = append(derived, k)
			}
		}
		if len(derived) > 0 {
			return nil, nil, opErrMeta(i, "update", id, derived[0], "instance_derived", "", `%s of "%s" come from the component "%s"; edit the component, change scale or detach it`, strings.Join(derived, ", "), id, node.Str("instanceOf"))
		}
		rest := props.Spread()
		rest.Delete("fill")
		inverse := []any{}
		if rest.Len() > 0 {
			inv, err := updatePlain(doc, node, rest, i)
			if err != nil {
				return nil, nil, err
			}
			inverse = append(inverse, inv)
		}
		if fill, ok := props.Get("fill"); ok {
			cur := GetNode(doc, id)
			fp := jsonv.NewObject("fill", fill)
			var inv any
			var err error
			if IsInstance(cur) {
				inv, err = updateOverride(doc, ownNode(doc, cur), cur, cur.Str("instanceOf"), fp, i)
			} else {
				inv, err = updatePlain(doc, cur, fp, i)
			}
			if err != nil {
				return nil, nil, err
			}
			inverse = append([]any{inv}, inverse...)
		}
		return withReorder(inverse, reorder), resolvedUpdate, nil
	}
	if opName == "create" {
		if m := gradientColorProblem(op.Obj("node"), nil); m != "" {
			return nil, nil, opErrMeta(i, "create", "", "", "invalid_node", "", "invalid node: %s", m)
		}
	}
	switch opName {
	case "create":
		parentID, _ := op.Get("parentId")
		if ps, ok := parentID.(string); ok {
			resolvedParent, err := ctx.resolveRef(ps, i, "create", "parentId")
			if err != nil {
				return nil, nil, err
			}
			parentID = resolvedParent
		}
		node := op.Obj("node")
		var placeVal any
		hasPlace := op.Has("place")
		if hasPlace {
			placeVal, _ = op.Get("place")
			if po, isObj := placeVal.(*jsonv.Object); isObj {
				if near := po.Str("near"); strings.HasPrefix(near, RefPrefix) {
					rn, err := ctx.resolveRef(near, i, "create", "place.near")
					if err != nil {
						return nil, nil, err
					}
					nextPo := po.Spread()
					nextPo.Set("near", rn)
					placeVal = nextPo
				}
			}
			if placeVal != "none" {
				next, err := ResolvePlace(doc, parentID, node, placeVal)
				if err != nil {
					return nil, nil, opErrMeta(i, "create", "", "place", "invalid_place", "", "%s", err.Error())
				}
				parentID = next
			}
		}
		topRef := op.Str("ref")
		createdID, resolvedNode, err := createNode(doc, node, parentID, optIndex(op), i, ctx, topRef)
		if err != nil {
			return nil, nil, err
		}
		resolved := jsonv.NewObject("op", "create", "node", resolvedNode, "parentId", parentID)
		if idx, ok := op.Get("index"); ok {
			resolved.Set("index", idx)
		}
		if hasPlace {
			resolved.Set("place", placeVal)
		}
		return jsonv.NewObject("op", "delete", "id", createdID), resolved, nil

	case "delete":
		hasID := op.Has("id")
		hasIDs := op.Has("ids")
		if hasID && hasIDs {
			return nil, nil, opErrMeta(i, "delete", "", "", "invalid_op", "", `delete cannot set both "id" and "ids"`)
		}
		if !hasID && !hasIDs {
			return nil, nil, opErrMeta(i, "delete", "", "", "invalid_op", "", `delete requires "id" or "ids"`)
		}
		ignoreMissing := op.Bool("ignoreMissing")
		if hasIDs {
			ids, err := ctx.resolveRefList(op.Strings("ids"), i, "delete", "ids")
			if err != nil {
				return nil, nil, err
			}
			var inverse []any
			for _, id := range ids {
				if deleted != nil && GetNode(doc, id) == nil && !deleted[id] && origDoc != nil {
					if orig := GetNode(origDoc, id); orig != nil && orig.Str("type") == "connector" {
						deleted[id] = true
						continue
					}
				}
				if deleted != nil {
					deleted[id] = true
				}
				sub := jsonv.NewObject("op", "delete", "id", id)
				if ignoreMissing {
					sub.Set("ignoreMissing", true)
				}
				inv, _, err := applyOne(doc, sub, i, ctx, origDoc, deleted)
				if err != nil {
					return nil, nil, err
				}
				inverse = append(flatten(inv), inverse...)
			}
			resolved := jsonv.NewObject("op", "delete", "ids", stringsToAny(ids))
			if ignoreMissing {
				resolved.Set("ignoreMissing", true)
			}
			return inverse, resolved, nil
		}
		id, err := ctx.resolveRef(op.Str("id"), i, "delete", "id")
		if err != nil {
			return nil, nil, err
		}
		resolved := jsonv.NewObject("op", "delete", "id", id)
		if ignoreMissing {
			resolved.Set("ignoreMissing", true)
		}
		node := GetNode(doc, id)
		if node == nil {
			if ignoreMissing {
				return []any{}, resolved, nil
			}
			return nil, nil, opErrMeta(i, "delete", id, "", "not_found", "", `node "%s" does not exist`, id)
		}
		if owner := CopyOwner(doc, node); owner != nil {
			return nil, nil, opErrMeta(i, "delete", id, "", "instance_copy", "", "%s; to hide it, use visible: false", copyRule(id, owner.Str("id")))
		}
		gone := map[string]bool{}
		for _, n := range subtree(doc, id) {
			gone[n.Str("id")] = true
		}
		var attached []string
		for _, cid := range ConnectorsAttachedTo(doc, gone) {
			if CopyOwner(doc, GetNode(doc, cid)) == nil {
				attached = append(attached, cid)
			}
		}
		if len(attached) > 0 {
			var inverse []any
			for _, cid := range attached {
				inv, _, err := applyOne(doc, jsonv.NewObject("op", "delete", "id", cid), i, ctx, nil, nil)
				if err != nil {
					return nil, nil, err
				}
				inverse = append(flatten(inv), inverse...)
			}
			main, _, err := applyOne(doc, jsonv.NewObject("op", "delete", "id", id), i, ctx, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			return append(flatten(main), inverse...), resolved, nil
		}
		nodes := subtree(doc, id)
		parentID, _ := node.Get("parentId")
		list, err := container(doc, parentID, i)
		if err != nil {
			return nil, nil, err
		}
		index := list.indexOf(id)
		list.removeAt(index)
		saved := make([]any, len(nodes))
		goneIDs := make([]string, len(nodes))
		for k, n := range nodes {
			saved[k] = jsonv.Clone(n)
			goneIDs[k] = n.Str("id")
		}
		Nodes(doc).DeleteAll(goneIDs)
		return jsonv.NewObject("op", "restore", "nodes", saved, "rootId", id, "parentId", parentID, "index", float64(index)), resolved, nil

	case "restore":
		rootID, err := ctx.resolveRef(op.Str("rootId"), i, "restore", "rootId")
		if err != nil {
			return nil, nil, err
		}
		parentID, _ := op.Get("parentId")
		if ps, ok := parentID.(string); ok {
			rp, err := ctx.resolveRef(ps, i, "restore", "parentId")
			if err != nil {
				return nil, nil, err
			}
			parentID = rp
		}
		nodes := op.Arr("nodes")
		for _, n := range nodes {
			nid := n.(*jsonv.Object).Str("id")
			if nid == "__proto__" {
				return nil, nil, opErr(i, `id "__proto__" is reserved`)
			}
			if GetNode(doc, nid) != nil {
				return nil, nil, opErr(i, `id "%s" already exists`, nid)
			}
		}
		list, err := container(doc, parentID, i)
		if err != nil {
			return nil, nil, err
		}
		for _, n := range nodes {
			if no := n.(*jsonv.Object); no.Str("id") == rootID {
				if err := checkPlacement(doc, no.Str("type"), parentID, i); err != nil {
					return nil, nil, err
				}
				break
			}
		}
		for _, n := range nodes {
			no := n.(*jsonv.Object)
			Nodes(doc).Set(no.Str("id"), jsonv.Clone(no))
		}
		list.insertAt(rootID, optIndex(op))
		resolved := op.Spread()
		resolved.Set("rootId", rootID)
		resolved.Set("parentId", parentID)
		return jsonv.NewObject("op", "delete", "id", rootID), resolved, nil

	case "move":
		id, err := ctx.resolveRef(op.Str("id"), i, "move", "id")
		if err != nil {
			return nil, nil, err
		}
		target, _ := op.Get("parentId")
		if ps, ok := target.(string); ok {
			rt, err := ctx.resolveRef(ps, i, "move", "parentId")
			if err != nil {
				return nil, nil, err
			}
			target = rt
		}
		node := GetNode(doc, id)
		if node == nil {
			return nil, nil, opErrMeta(i, "move", id, "", "not_found", "", `node "%s" does not exist`, id)
		}
		if ts, ok := target.(string); ok && (ts == id || isDescendant(doc, ts, id)) {
			return nil, nil, opErrMeta(i, "move", id, "", "cycle", "", `moving "%s" into itself would create a cycle`, id)
		}
		if owner := CopyOwner(doc, node); owner != nil {
			return nil, nil, opErrMeta(i, "move", id, "", "instance_copy", "", "%s", copyRule(id, owner.Str("id")))
		}
		if t := InstanceOwner(doc, target); t != nil {
			return nil, nil, opErrMeta(i, "move", id, "", "instance_copy", "", "%s", inInstance(t.Str("id")))
		}
		oldParent, _ := node.Get("parentId")
		from, err := container(doc, oldParent, i)
		if err != nil {
			return nil, nil, err
		}
		fromIndex := from.indexOf(id)
		to, err := container(doc, target, i)
		if err != nil {
			return nil, nil, err
		}
		if err := checkPlacement(doc, node.Str("type"), target, i); err != nil {
			return nil, nil, err
		}
		if node.Str("type") == "sprite_layer" && target != oldParent {
			return nil, nil, opErrMeta(i, "move", id, "", "invalid_placement", "", `a sprite_layer cannot leave its sprite "%v"`, oldParent)
		}
		from.removeAt(fromIndex)
		to.insertAt(id, moveIndex(op, fromIndex))
		own(doc, id).Set("parentId", target)
		resolved := op.Spread()
		resolved.Set("id", id)
		resolved.Set("parentId", target)
		return jsonv.NewObject("op", "move", "id", id, "parentId", oldParent, "index", float64(fromIndex)), resolved, nil

	case "set_tokens":
		ownDocMaps(doc)
		inv, err := applySetTokens(doc, op, i)
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "update_document":
		inv, err := applyUpdateDocument(doc, op, i, "update_document")
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "rename_document":
		inv, err := applyUpdateDocument(doc, jsonv.NewObject("name", op.Str("name")), i, "rename_document")
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "set_assets":
		v, _ := op.Get("assets")
		inv, err := applyUpdateDocument(doc, jsonv.NewObject("assets", v), i, "set_assets")
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "set_fonts":
		v, _ := op.Get("fonts")
		inv, err := applyUpdateDocument(doc, jsonv.NewObject("fonts", v), i, "set_fonts")
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "set_design_system":
		v, _ := op.Get("designSystem")
		inv, err := applyUpdateDocument(doc, jsonv.NewObject("designSystem", v), i, "set_design_system")
		if err != nil {
			return nil, nil, err
		}
		return inv, op, nil

	case "detach_tokens":
		ownDocMaps(doc)
		return applyDetachTokens(doc, op, i, ctx)

	case "detach":
		target := op.Str("target")
		if target == "" {
			target = "instances"
		}
		ids, err := ctx.resolveRefList(op.Strings("ids"), i, "detach", "ids")
		if err != nil {
			return nil, nil, err
		}
		if target == "tokens" {
			ownDocMaps(doc)
			sub := jsonv.NewObject("op", "detach_tokens", "ids", stringsToAny(ids))
			if op.Has("fields") {
				f, _ := op.Get("fields")
				sub.Set("fields", f)
			}
			inv, _, err := applyDetachTokens(doc, sub, i, ctx)
			if err != nil {
				return nil, nil, err
			}
			resolved := jsonv.NewObject("op", "detach", "target", "tokens", "ids", stringsToAny(ids))
			if op.Has("fields") {
				f, _ := op.Get("fields")
				resolved.Set("fields", f)
			}
			return inv, resolved, nil
		}
		if op.Has("fields") {
			return nil, nil, opErrMeta(i, "detach", "", "fields", "invalid_op", "", `fields is only valid with target "tokens"`)
		}
		if err := SyncInstances(doc); err != nil {
			return nil, nil, opErrMeta(i, "detach", "", "", "op_error", "", "%s", err.Error())
		}
		plan, err := DetachOps(doc, ids)
		if err != nil {
			return nil, nil, opErrMeta(i, "detach", "", "", "op_error", "", "%s", err.Error())
		}
		var inverse []any
		for _, sub := range plan {
			parsed, perr := z.Parse(OpSchema, sub)
			if perr != nil {
				return nil, nil, opErr(i, "invalid operation: %s", formatZod(perr))
			}
			inv, _, aerr := applyOne(doc, parsed.(*jsonv.Object), i, ctx, nil, nil)
			if aerr != nil {
				return nil, nil, aerr
			}
			inverse = append(flatten(inv), inverse...)
		}
		resolved := jsonv.NewObject("op", "detach", "ids", stringsToAny(ids))
		if op.Has("target") {
			resolved.Set("target", op.Str("target"))
		}
		return inverse, resolved, nil

	case "convert":
		to := op.Str("to")
		if to == "path" {
			if op.Has("adopt") || op.Has("shape") || op.Has("radius") || op.Has("props") {
				return nil, nil, opErrMeta(i, "convert", "", "", "invalid_op", "", `adopt, shape, radius and props are not valid with convert to "path"`)
			}
			var rawIDs []string
			if op.Has("ids") {
				rawIDs = op.Strings("ids")
			} else if op.Has("id") {
				rawIDs = []string{op.Str("id")}
			} else {
				return nil, nil, opErrMeta(i, "convert", "", "", "invalid_op", "", `convert to "path" requires id or ids`)
			}
			ids, err := ctx.resolveRefList(rawIDs, i, "convert", "ids")
			if err != nil {
				return nil, nil, err
			}
			inv, _, err := applyOne(doc, jsonv.NewObject("op", "convert_to_path", "ids", stringsToAny(ids)), i, ctx, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			return inv, jsonv.NewObject("op", "convert", "to", "path", "ids", stringsToAny(ids)), nil
		}
		if to == "frame" {
			if op.Has("ids") || op.Has("shape") || op.Has("radius") || op.Has("props") {
				return nil, nil, opErrMeta(i, "convert", "", "", "invalid_op", "", `ids, shape, radius and props are not valid with convert to "frame"`)
			}
			if !op.Has("id") {
				return nil, nil, opErrMeta(i, "convert", "", "id", "invalid_op", "", `convert to "frame" requires id`)
			}
			id, err := ctx.resolveRef(op.Str("id"), i, "convert", "id")
			if err != nil {
				return nil, nil, err
			}
			sub := jsonv.NewObject("op", "convert_to_frame", "id", id)
			resolved := jsonv.NewObject("op", "convert", "to", "frame", "id", id)
			if op.Has("adopt") {
				adopt, err := ctx.resolveRefList(op.Strings("adopt"), i, "convert", "adopt")
				if err != nil {
					return nil, nil, err
				}
				sub.Set("adopt", stringsToAny(adopt))
				resolved.Set("adopt", stringsToAny(adopt))
			}
			inv, _, err := applyOne(doc, sub, i, ctx, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			return inv, resolved, nil
		}
		// to == "shape"
		if op.Has("ids") || op.Has("adopt") {
			return nil, nil, opErrMeta(i, "convert", "", "", "invalid_op", "", `ids and adopt are not valid with convert to "shape"`)
		}
		if !op.Has("id") {
			return nil, nil, opErrMeta(i, "convert", "", "id", "invalid_op", "", `convert to "shape" requires id`)
		}
		if !op.Has("shape") {
			return nil, nil, opErrMeta(i, "convert", "", "shape", "invalid_op", "", `convert to "shape" requires shape ("rect", "ellipse" or "path")`)
		}
		id, err := ctx.resolveRef(op.Str("id"), i, "convert", "id")
		if err != nil {
			return nil, nil, err
		}
		sub := jsonv.NewObject("op", "convert_to_shape", "id", id, "shape", op.Str("shape"))
		resolved := jsonv.NewObject("op", "convert", "to", "shape", "id", id, "shape", op.Str("shape"))
		if v, ok := op.Get("radius"); ok {
			sub.Set("radius", v)
			resolved.Set("radius", v)
		}
		if v, ok := op.Get("props"); ok {
			sub.Set("props", v)
			resolved.Set("props", v)
		}
		inv, _, err := applyOne(doc, sub, i, ctx, nil, nil)
		if err != nil {
			return nil, nil, err
		}
		return inv, resolved, nil

	case "convert_to_frame":
		return convertToFrame(doc, op, i, ctx)

	case "convert_to_shape":
		return convertToShape(doc, op, i, ctx)

	case "paint", "sprite_frames":
		id, err := ctx.resolveRef(op.Str("id"), i, opName, "id")
		if err != nil {
			return nil, nil, err
		}
		resolved := op.Spread()
		resolved.Set("id", id)
		if opName == "paint" {
			if layer := GetNode(doc, id); layer != nil {
				owner := CopyOwner(doc, layer)
				if owner == nil {
					p, _ := layer.Get("parentId")
					owner = InstanceOwner(doc, p)
				}
				if owner != nil {
					return nil, nil, opErrMeta(i, "paint", id, "", "instance_copy", "", "%s", inInstance(owner.Str("id")))
				}
			}
		} else {
			if sp := GetNode(doc, id); sp != nil {
				owner := CopyOwner(doc, sp)
				if IsInstance(sp) {
					owner = sp
				}
				if owner != nil {
					return nil, nil, opErrMeta(i, "sprite_frames", id, "", "instance_copy", "", "%s", inInstance(owner.Str("id")))
				}
			}
		}
		var inv []any
		if opName == "paint" {
			inv, err = ApplyPaint(doc, resolved)
		} else {
			inv, err = ApplySpriteFrames(doc, resolved)
		}
		if err != nil {
			return nil, nil, opErrMeta(i, opName, id, "", "op_error", "", "%s", err.Error())
		}
		return inv, resolved, nil

	case "arrange":
		ids, err := ctx.resolveRefList(op.Strings("ids"), i, "arrange", "ids")
		if err != nil {
			return nil, nil, err
		}
		if op.Str("action") == "align" {
			if op.Has("axis") {
				return nil, nil, opErrMeta(i, "arrange", "", "axis", "invalid_op", "", `axis goes with action "distribute", not "align"`)
			}
			if !op.Has("edge") {
				return nil, nil, opErrMeta(i, "arrange", "", "edge", "invalid_op", "", `action "align" requires edge`)
			}
			edge := op.Str("edge")
			inv, _, err := applyOne(doc, jsonv.NewObject("op", "align", "ids", stringsToAny(ids), "edge", edge), i, ctx, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			return inv, jsonv.NewObject("op", "arrange", "action", "align", "ids", stringsToAny(ids), "edge", edge), nil
		}
		if op.Has("edge") {
			return nil, nil, opErrMeta(i, "arrange", "", "edge", "invalid_op", "", `edge goes with action "align", not "distribute"`)
		}
		if !op.Has("axis") {
			return nil, nil, opErrMeta(i, "arrange", "", "axis", "invalid_op", "", `action "distribute" requires axis`)
		}
		if len(ids) < 3 {
			return nil, nil, opErrMeta(i, "arrange", "", "ids", "invalid_op", "", `distribute requires at least 3 ids`)
		}
		axis := op.Str("axis")
		inv, _, err := applyOne(doc, jsonv.NewObject("op", "distribute", "ids", stringsToAny(ids), "axis", axis), i, ctx, nil, nil)
		if err != nil {
			return nil, nil, err
		}
		return inv, jsonv.NewObject("op", "arrange", "action", "distribute", "ids", stringsToAny(ids), "axis", axis), nil

	case "group":
		action := op.Str("action")
		if action == "" {
			action = "group"
		}
		ids, err := ctx.resolveRefList(op.Strings("ids"), i, "group", "ids")
		if err != nil {
			return nil, nil, err
		}
		if action == "ungroup" {
			if op.Has("id") || op.Has("name") || op.Has("ref") {
				return nil, nil, opErrMeta(i, "group", "", "", "invalid_op", "", `id, name and ref are only used with action "group" or "wrap"`)
			}
			inv, _, err := applyOne(doc, jsonv.NewObject("op", "ungroup", "ids", stringsToAny(ids)), i, ctx, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			return inv, jsonv.NewObject("op", "group", "action", "ungroup", "ids", stringsToAny(ids)), nil
		}
		var plan []any
		var createdID string
		if action == "wrap" {
			plan, createdID, err = WrapOps(doc, ids, op.Str("id"), op.Str("name"))
		} else {
			plan, createdID, err = GroupOps(doc, ids, op.Str("id"), op.Str("name"))
		}
		if err != nil {
			return nil, nil, opErrMeta(i, "group", "", "", "op_error", "", "%s", err.Error())
		}
		var inverse []any
		for _, sub := range plan {
			parsed, perr := z.Parse(OpSchema, sub)
			if perr != nil {
				return nil, nil, opErr(i, "invalid operation: %s", formatZod(perr))
			}
			inv, _, aerr := applyOne(doc, parsed.(*jsonv.Object), i, ctx, nil, nil)
			if aerr != nil {
				return nil, nil, aerr
			}
			inverse = append(flatten(inv), inverse...)
		}
		if ref := op.Str("ref"); ref != "" {
			if err := ctx.declareRef(ref, createdID, i, "group"); err != nil {
				return nil, nil, err
			}
		}
		resolved := jsonv.NewObject("op", "group", "ids", stringsToAny(ids), "id", createdID)
		if op.Has("action") {
			resolved.Set("action", op.Str("action"))
		}
		if op.Has("name") {
			resolved.Set("name", op.Str("name"))
		}
		return inverse, resolved, nil

	case "ungroup", "add_page", "combine_paths", "align", "distribute", "wrap", "reveal", "convert_to_path":
		var plan []any
		var createdID string
		var err error
		resolved := op
		switch opName {
		case "ungroup":
			ids, rerr := ctx.resolveRefList(op.Strings("ids"), i, "ungroup", "ids")
			if rerr != nil {
				return nil, nil, rerr
			}
			plan, _, err = UngroupOps(doc, ids)
			resolved = jsonv.NewObject("op", "ungroup", "ids", stringsToAny(ids))
		case "combine_paths":
			nextOp := op.Spread()
			if nextOp.Has("ids") {
				ids, rerr := ctx.resolveRefList(nextOp.Strings("ids"), i, "combine_paths", "ids")
				if rerr != nil {
					return nil, nil, rerr
				}
				nextOp.Set("ids", stringsToAny(ids))
			}
			if steps := nextOp.Arr("operations"); steps != nil {
				nextSteps := make([]any, len(steps))
				for k, st := range steps {
					so := st.(*jsonv.Object).Spread()
					sids, rerr := ctx.resolveRefList(so.Strings("ids"), i, "combine_paths", "operations.ids")
					if rerr != nil {
						return nil, nil, rerr
					}
					so.Set("ids", stringsToAny(sids))
					nextSteps[k] = so
				}
				nextOp.Set("operations", nextSteps)
			}
			if st := nextOp.Obj("style"); st != nil {
				if from := st.Str("from"); strings.HasPrefix(from, RefPrefix) {
					rf, rerr := ctx.resolveRef(from, i, "combine_paths", "style.from")
					if rerr != nil {
						return nil, nil, rerr
					}
					nst := st.Spread()
					nst.Set("from", rf)
					nextOp.Set("style", nst)
				}
			}
			plan, createdID, err = CombinePathsOps(doc, nextOp)
			resolved = nextOp.Spread()
			resolved.Delete("ref")
			resolved.Set("id", createdID)
		case "align":
			ids, rerr := ctx.resolveRefList(op.Strings("ids"), i, "align", "ids")
			if rerr != nil {
				return nil, nil, rerr
			}
			plan, err = AlignOps(doc, ids, op.Str("edge"))
			resolved = jsonv.NewObject("op", "align", "ids", stringsToAny(ids), "edge", op.Str("edge"))
		case "distribute":
			ids, rerr := ctx.resolveRefList(op.Strings("ids"), i, "distribute", "ids")
			if rerr != nil {
				return nil, nil, rerr
			}
			plan, err = DistributeOps(doc, ids, op.Str("axis"))
			resolved = jsonv.NewObject("op", "distribute", "ids", stringsToAny(ids), "axis", op.Str("axis"))
		case "wrap":
			ids, rerr := ctx.resolveRefList(op.Strings("ids"), i, "wrap", "ids")
			if rerr != nil {
				return nil, nil, rerr
			}
			plan, createdID, err = WrapOps(doc, ids, op.Str("id"), op.Str("name"))
			resolved = jsonv.NewObject("op", "wrap", "ids", stringsToAny(ids), "id", createdID)
			if op.Has("name") {
				resolved.Set("name", op.Str("name"))
			}
		case "reveal":
			pageID := op.Str("pageId")
			if op.Has("pageId") {
				rp, rerr := ctx.resolveRef(pageID, i, "reveal", "pageId")
				if rerr != nil {
					return nil, nil, rerr
				}
				pageID = rp
			}
			plan, _, err = RevealOps(doc, op.Str("kind"), pageID)
			resolved = jsonv.NewObject("op", "reveal", "kind", op.Str("kind"))
			if op.Has("pageId") {
				resolved.Set("pageId", pageID)
			}
		case "convert_to_path":
			ids, rerr := ctx.resolveRefList(op.Strings("ids"), i, "convert_to_path", "ids")
			if rerr != nil {
				return nil, nil, rerr
			}
			plan, err = ConvertToPathOps(doc, ids)
			resolved = jsonv.NewObject("op", "convert_to_path", "ids", stringsToAny(ids))
		default:
			plan, createdID = AddPageOps(doc, op.Str("id"), op.Str("name"), op.Str("firstId"), op.Str("firstName"))
			resolved = op.Spread()
			resolved.Delete("ref")
			resolved.Set("id", createdID)
		}
		if err != nil {
			return nil, nil, opErrMeta(i, opName, "", "", "op_error", "", "%s", err.Error())
		}
		var inverse []any
		for _, sub := range plan {
			parsed, perr := z.Parse(OpSchema, sub)
			if perr != nil {
				return nil, nil, opErr(i, "invalid operation: %s", formatZod(perr))
			}
			inv, _, aerr := applyOne(doc, parsed.(*jsonv.Object), i, ctx, nil, nil)
			if aerr != nil {
				return nil, nil, aerr
			}
			inverse = append(flatten(inv), inverse...)
		}
		if ref := op.Str("ref"); ref != "" && createdID != "" {
			if err := ctx.declareRef(ref, createdID, i, opName); err != nil {
				return nil, nil, err
			}
		}
		return inverse, resolved, nil
	}
	return nil, nil, opErr(i, "unknown operation")
}

func ApplyOps(doc *Document, ops []any) (*ApplyResult, error) {
	return applyOpsWithOpts(doc, ops, false, nil, ApplyOpsOptions{})
}

func ApplyOpsWithOptions(doc *Document, ops []any, opts ApplyOpsOptions) (*ApplyResult, error) {
	return applyOpsWithOpts(doc, ops, false, nil, opts)
}

func ValidateOps(doc *Document, ops []any) (*ApplyResult, []OpErrorDetail) {
	res, err := ApplyOpsWithOptions(doc, ops, ApplyOpsOptions{DryRun: true})
	if err != nil {
		if oe, ok := errors.AsType[*OpError](err); ok {
			return nil, oe.Details()
		}
		return nil, []OpErrorDetail{{OpIndex: 0, Code: "op_error", Message: err.Error()}}
	}
	return res, nil
}

// ApplyOpsCOW applies ops with copy-on-write journaling against an already-settled document (e.g. remote sync).
func ApplyOpsCOW(doc *Document, ops []any, idx *ScopeIndex) (*ApplyResult, error) {
	return ApplyOpsCOWWithOptions(doc, ops, idx, ApplyOpsOptions{})
}

func ApplyOpsCOWWithOptions(doc *Document, ops []any, idx *ScopeIndex, opts ApplyOpsOptions) (*ApplyResult, error) {
	if !isShared(doc) {
		jsonv.Freeze(doc)
	}
	if idx == nil {
		idx = BuildScopeIndex(doc)
	}
	if !opts.DryRun && opts.Mode != "best_effort" {
		maxOps, maxExpanded, _ := opts.limits()
		if r, ok := applyScopedWithLimits(doc, ops, idx, maxOps, maxExpanded); ok {
			r.Scope = idx
			r.Derived = true
			r.Plain = true
			return r, nil
		}
	}
	return applyOpsWithOpts(doc, ops, true, idx, opts)
}

func applyOpsWithOpts(doc *Document, ops []any, settled bool, idx *ScopeIndex, opts ApplyOpsOptions) (r *ApplyResult, err error) {
	maxOps, _, _ := opts.limits()
	if maxOps > 0 && len(ops) > maxOps {
		return nil, opErrMeta(0, "", "", "", "limit_exceeded", "", "too many operations: %d (limit %d)", len(ops), maxOps)
	}
	if opts.Mode == "best_effort" {
		if !isShared(doc) {
			return applyOpsBestEffort(doc, ops, settled, false, nil, opts)
		}
		defer func() {
			p := recover()
			if p == nil {
				return
			}
			if _, ok := p.(*jsonv.FrozenError); !ok || strictOwnership.Load() {
				panic(p)
			}
			ownershipFallbacks.Add(1)
			r, err = applyOpsBestEffort(doc, ops, settled, false, nil, opts)
			if err == nil && !opts.DryRun {
				jsonv.Freeze(r.Doc)
			}
		}()
		return applyOpsBestEffort(doc, ops, settled, true, idx, opts)
	}
	if !isShared(doc) {
		return applyOpsOn(doc, jsonv.Clone(doc).(*jsonv.Object), ops, settled, false, nil, opts)
	}
	defer func() {
		p := recover()
		if p == nil {
			return
		}
		if _, ok := p.(*jsonv.FrozenError); !ok || strictOwnership.Load() {
			panic(p)
		}
		ownershipFallbacks.Add(1)
		r, err = applyOpsOn(doc, jsonv.Clone(doc).(*jsonv.Object), ops, settled, false, nil, opts)
		if err == nil && !opts.DryRun {
			jsonv.Freeze(r.Doc)
		}
	}()
	return applyOpsOn(doc, newDraft(doc), ops, settled, true, idx, opts)
}

func expandedOpCount(op *jsonv.Object) int {
	name := op.Str("op")
	if (name == "update" || name == "delete") && op.Has("ids") {
		return len(op.Arr("ids"))
	}
	return 1
}

func rawOpNameOf(raw any) string {
	switch o := raw.(type) {
	case *jsonv.Object:
		return o.Str("op")
	case map[string]any:
		if s, ok := o["op"].(string); ok {
			return s
		}
	}
	return ""
}

func recordOpTouched(draft *Document, op *jsonv.Object, i int, touched *[]string, restored map[string]bool, lastOpByNode map[string]int) {
	switch op.Str("op") {
	case "update":
		if op.Has("id") {
			id := op.Str("id")
			*touched = append(*touched, id)
			lastOpByNode[id] = i
		}
		if op.Has("ids") {
			for _, id := range op.Strings("ids") {
				*touched = append(*touched, id)
				lastOpByNode[id] = i
			}
		}
	case "move", "sprite_frames", "convert_to_frame", "convert_to_shape":
		id := op.Str("id")
		*touched = append(*touched, id)
		lastOpByNode[id] = i
	case "convert":
		if op.Has("id") {
			id := op.Str("id")
			*touched = append(*touched, id)
			lastOpByNode[id] = i
		}
		if op.Has("ids") {
			for _, id := range op.Strings("ids") {
				*touched = append(*touched, id)
				lastOpByNode[id] = i
			}
		}
	case "paint":
		id := op.Str("id")
		lastOpByNode[id] = i
		if l := GetNode(draft, id); l != nil {
			if p, ok := l.Get("parentId"); ok && p != nil {
				*touched = append(*touched, p.(string))
			}
		}
	case "restore":
		for _, n := range op.Arr("nodes") {
			if no, ok := n.(*jsonv.Object); ok {
				nid := no.Str("id")
				*touched = append(*touched, nid)
				restored[nid] = true
				lastOpByNode[nid] = i
			}
		}
	case "delete":
		if op.Has("id") {
			lastOpByNode[op.Str("id")] = i
		}
		if op.Has("ids") {
			for _, id := range op.Strings("ids") {
				lastOpByNode[id] = i
			}
		}
	}
}

func opErrDetailFrom(err error, i int, opName string) OpErrorDetail {
	if oe, ok := errors.AsType[*OpError](err); ok {
		return oe.Details()[0]
	}
	return OpErrorDetail{OpIndex: i, Op: opName, Code: "op_error", Message: err.Error()}
}

func applyOpsBestEffort(doc *Document, ops []any, settled, cow bool, idx *ScopeIndex, opts ApplyOpsOptions) (*ApplyResult, error) {
	cur := doc
	if !cow {
		cur = jsonv.Clone(doc).(*jsonv.Object)
	}
	var inverse []any
	created := []string{}
	deleted := map[string]bool{}
	var touched []string
	restored := map[string]bool{}
	lastOpByNode := map[string]int{}
	refs := map[string]string{}
	refOrder := []string{}
	anyRef := false
	resolvedOps := []any{}
	failed := []OpErrorDetail{}
	succeeded := 0
	expandedTotal := 0
	lastSucceededIdx := 0
	var journalNodes []jsonv.JournalEntry
	var journalDoc []jsonv.JournalEntry

	_, maxExpanded, maxCreated := opts.limits()
	for i, raw := range ops {
		rawOpName := rawOpNameOf(raw)
		parsed, err := z.Parse(OpSchema, raw)
		if err != nil {
			failed = append(failed, OpErrorDetail{
				OpIndex: i,
				Op:      rawOpName,
				Code:    "invalid_op",
				Message: "invalid operation: " + formatZod(err),
			})
			continue
		}
		op := parsed.(*jsonv.Object)
		expandedTotal += expandedOpCount(op)
		if maxExpanded > 0 && expandedTotal > maxExpanded {
			failed = append(failed, OpErrorDetail{
				OpIndex: i,
				Op:      op.Str("op"),
				Code:    "limit_exceeded",
				Message: fmt.Sprintf("too many expanded operations: %d (limit %d)", expandedTotal, maxExpanded),
			})
			break
		}
		var stepDoc *Document
		if cow {
			stepDoc = newDraft(cur)
		} else {
			stepDoc = jsonv.Clone(cur).(*jsonv.Object)
		}
		stepRefs := maps.Clone(refs)
		stepRefOrder := slices.Clone(refOrder)
		stepDeleted := maps.Clone(deleted)
		stepCreatedBuf := slices.Clone(created)
		beforeCreated := len(stepCreatedBuf)
		stepCtx := &applyCtx{
			created:         &stepCreatedBuf,
			refs:            stepRefs,
			refOrder:        stepRefOrder,
			maxCreatedNodes: maxCreated,
			anyRef:          anyRef,
		}
		var stepInv any
		stepResolved := op
		skipped := false
		if op.Str("op") == "delete" && op.Has("id") && !strings.HasPrefix(op.Str("id"), RefPrefix) {
			id := op.Str("id")
			if GetNode(stepDoc, id) == nil && !stepDeleted[id] {
				if orig := GetNode(doc, id); orig != nil && orig.Str("type") == "connector" {
					stepDeleted[id] = true
					skipped = true
				}
			}
			stepDeleted[id] = true
		}
		var aerr error
		if !skipped {
			stepInv, stepResolved, aerr = applyOne(stepDoc, op, i, stepCtx, doc, stepDeleted)
		}
		if aerr != nil {
			failed = append(failed, opErrDetailFrom(aerr, i, op.Str("op")))
			continue
		}
		if cow {
			sj := sealDraft(stepDoc)
			journalNodes = append(journalNodes, sj.Nodes...)
			journalDoc = append(journalDoc, sj.Doc...)
		}
		cur = stepDoc
		refs = stepCtx.refs
		refOrder = stepCtx.refOrder
		anyRef = stepCtx.anyRef
		maps.Copy(deleted, stepDeleted)
		for k := beforeCreated; k < len(stepCreatedBuf); k++ {
			cid := stepCreatedBuf[k]
			created = append(created, cid)
			lastOpByNode[cid] = i
		}
		if !skipped {
			inverse = append(flatten(stepInv), inverse...)
		}
		resolvedOps = append(resolvedOps, stepResolved)
		recordOpTouched(cur, stepResolved, i, &touched, restored, lastOpByNode)
		succeeded++
		lastSucceededIdx = i
	}

	if succeeded == 0 && len(failed) > 0 {
		first := failed[0]
		return nil, &OpError{
			Msg:        first.Message,
			Index:      first.OpIndex,
			Op:         first.Op,
			NodeID:     first.NodeID,
			Field:      first.Field,
			Code:       first.Code,
			Suggestion: first.Suggestion,
			Errors:     failed,
		}
	}
	if succeeded > 0 {
		finalDoc := cur
		if cow {
			finalDoc = newDraft(cur)
		}
		check := &slotCheck{prev: doc, restored: restored}
		if err := checkPages(finalDoc, lastSucceededIdx, lastOpByNode); err != nil {
			return nil, err
		}
		applyConstraints(doc, finalDoc)
		inverse = append(fitGroups(finalDoc), inverse...)
		var base *Document
		if settled {
			base = doc
		}
		if err := syncInstances(base, finalDoc, false, check, nil); err != nil {
			return nil, opErrMeta(blameOpIndex(err.Error(), lastOpByNode, lastSucceededIdx), "", "", "", "instance_error", "", "%s", err.Error())
		}
		inverse = append(fitGroups(finalDoc), inverse...)
		if msg := LengthTokenError(finalDoc); msg != "" {
			return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, lastSucceededIdx), "", "", "", "token_error", "", "%s", msg)
		}
		if msg := webSemanticsError(finalDoc); msg != "" {
			return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, lastSucceededIdx), "", "", "", "web_semantics", "", "%s", msg)
		}
		if msg := NestingError(doc, finalDoc); msg != "" {
			return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, lastSucceededIdx), "", "", "", "nesting_limit", "", "%s", msg)
		}
		if msg := SpriteError(finalDoc, append(touched, created...)); msg != "" {
			return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, lastSucceededIdx), "", "", "", "sprite_error", "", "%s", msg)
		}
		if err := RouteConnectors(finalDoc); err != nil {
			return nil, opErrMeta(blameOpIndex(err.Error(), lastOpByNode, lastSucceededIdx), "", "", "", "connector_error", "", "%s", err.Error())
		}
		if cow && !opts.DryRun {
			fj := sealDraft(finalDoc)
			journalNodes = append(journalNodes, fj.Nodes...)
			journalDoc = append(journalDoc, fj.Doc...)
		}
		cur = finalDoc
	}
	if inverse == nil {
		inverse = []any{}
	}
	res := &ApplyResult{
		Doc:       cur,
		Inverse:   inverse,
		Created:   created,
		Failed:    failed,
		Succeeded: succeeded,
	}
	if len(refs) > 0 {
		res.Refs = refs
	}
	if anyRef || len(failed) > 0 {
		res.ResolvedOps = resolvedOps
	}
	if cow && !opts.DryRun {
		res.Journal = &Journal{Nodes: journalNodes, Doc: journalDoc}
	}
	return res, nil
}

func applyOpsOn(doc, draft *Document, ops []any, settled, cow bool, idx *ScopeIndex, opts ApplyOpsOptions) (*ApplyResult, error) {
	parsedOps := make([]*jsonv.Object, len(ops))
	var schemaErrors []OpErrorDetail
	expandedTotal := 0
	for i, raw := range ops {
		parsed, err := z.Parse(OpSchema, raw)
		if err != nil {
			schemaErrors = append(schemaErrors, OpErrorDetail{
				OpIndex: i,
				Op:      rawOpNameOf(raw),
				Code:    "invalid_op",
				Message: "invalid operation: " + formatZod(err),
			})
			if len(schemaErrors) >= MaxCollectedErrors {
				break
			}
			continue
		}
		op := parsed.(*jsonv.Object)
		parsedOps[i] = op
		expandedTotal += expandedOpCount(op)
	}
	if len(schemaErrors) > 0 {
		first := schemaErrors[0]
		return nil, &OpError{
			Msg:    first.Message,
			Index:  first.OpIndex,
			Op:     first.Op,
			Code:   first.Code,
			Errors: schemaErrors,
		}
	}
	_, maxExpanded, maxCreated := opts.limits()
	if maxExpanded > 0 && expandedTotal > maxExpanded {
		return nil, opErrMeta(0, "", "", "", "limit_exceeded", "", "too many expanded operations: %d (limit %d)", expandedTotal, maxExpanded)
	}

	var inverse []any
	var scope *ScopeIndex
	derived, plain := false, false
	created := []string{}
	deleted := map[string]bool{}
	var touched []string
	restored := map[string]bool{}
	lastOpByNode := map[string]int{}
	ctx := &applyCtx{created: &created, refs: map[string]string{}, maxCreatedNodes: maxCreated}
	resolvedOps := make([]any, 0, len(parsedOps))
	for i, op := range parsedOps {
		beforeCreated := len(created)
		if op.Str("op") == "delete" && op.Has("id") && !strings.HasPrefix(op.Str("id"), RefPrefix) {
			id := op.Str("id")
			if GetNode(draft, id) == nil && !deleted[id] {
				if orig := GetNode(doc, id); orig != nil && orig.Str("type") == "connector" {
					deleted[id] = true
					resolvedOps = append(resolvedOps, op)
					continue
				}
			}
			deleted[id] = true
		}
		inv, resolvedOp, err := applyOne(draft, op, i, ctx, doc, deleted)
		if err != nil {
			return nil, err
		}
		inverse = append(flatten(inv), inverse...)
		resolvedOps = append(resolvedOps, resolvedOp)
		for k := beforeCreated; k < len(created); k++ {
			lastOpByNode[created[k]] = i
		}
		recordOpTouched(draft, resolvedOp, i, &touched, restored, lastOpByNode)
	}
	if len(ops) > 0 {
		last := len(ops) - 1
		check := &slotCheck{prev: doc, restored: restored}
		if err := checkPages(draft, last, lastOpByNode); err != nil {
			return nil, err
		}
		var d *derivedScope
		if cow && settled && idx != nil && !ScopedDerivedOff {
			if d = planDerived(doc, draft, idx); d != nil && !d.prepare() {
				d = nil
			}
		}
		if d != nil {
			first := d.beforeSync()
			if !d.plain {
				if err := syncInstances(doc, draft, !d.structural, check, idx); err != nil {
					return nil, opErrMeta(blameOpIndex(err.Error(), lastOpByNode, last), "", "", "", "instance_error", "", "%s", err.Error())
				}
			}
			inv, err := d.afterSync(last, first, lastOpByNode)
			if err != nil {
				return nil, err
			}
			if msg := SpriteError(draft, append(touched, created...)); msg != "" {
				return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, last), "", "", "", "sprite_error", "", "%s", msg)
			}
			inverse = append(inv, inverse...)
			derived = true
			plain = d.plain
			if d.plain || (!d.structural && Nodes(draft).Len() == Nodes(doc).Len()) {
				scope = d.next
			}
		} else {
			applyConstraints(doc, draft)
			inverse = append(fitGroups(draft), inverse...)
			var base *Document
			if settled {
				base = doc
			}
			if err := syncInstances(base, draft, false, check, nil); err != nil {
				return nil, opErrMeta(blameOpIndex(err.Error(), lastOpByNode, last), "", "", "", "instance_error", "", "%s", err.Error())
			}
			inverse = append(fitGroups(draft), inverse...)
			if msg := LengthTokenError(draft); msg != "" {
				return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, last), "", "", "", "token_error", "", "%s", msg)
			}
			if msg := webSemanticsError(draft); msg != "" {
				return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, last), "", "", "", "web_semantics", "", "%s", msg)
			}
			if msg := NestingError(doc, draft); msg != "" {
				return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, last), "", "", "", "nesting_limit", "", "%s", msg)
			}
			if msg := SpriteError(draft, append(touched, created...)); msg != "" {
				return nil, opErrMeta(blameOpIndex(msg, lastOpByNode, last), "", "", "", "sprite_error", "", "%s", msg)
			}
			if err := RouteConnectors(draft); err != nil {
				return nil, opErrMeta(blameOpIndex(err.Error(), lastOpByNode, last), "", "", "", "connector_error", "", "%s", err.Error())
			}
		}
	}
	if inverse == nil {
		inverse = []any{}
	}
	res := &ApplyResult{Doc: draft, Inverse: inverse, Created: created, Scope: scope, Derived: derived, Plain: plain}
	if len(ctx.refs) > 0 {
		res.Refs = ctx.refs
	}
	if ctx.anyRef {
		res.ResolvedOps = resolvedOps
	}
	if cow && !opts.DryRun {
		res.Journal = sealDraft(draft)
	}
	return res, nil
}

func CreateDocument(name, id string) *Document {
	if id == "" {
		id = NewID()
	}
	out, err := z.Parse(DocumentSchema, jsonv.NewObject("format", Format, "id", id, "name", name))
	if err != nil {
		panic(err)
	}
	return out.(*Document)
}

func ParseDocument(input any) (*Document, error) {
	out, err := z.Parse(DocumentSchema, input)
	if err != nil {
		return nil, err
	}
	doc := out.(*Document)
	seen := map[string]bool{}
	var check func(ids []string, parentID any, level int) error
	check = func(ids []string, parentID any, level int) error {
		for _, id := range ids {
			if level > MaxNesting {
				return fmt.Errorf(`inconsistent document: "%s" is nested %d levels deep; the limit is %d levels`, id, level, MaxNesting)
			}
			n := GetNode(doc, id)
			if n == nil {
				return fmt.Errorf(`inconsistent document: "%s" is referenced but missing`, id)
			}
			if seen[id] {
				return fmt.Errorf(`inconsistent document: "%s" appears more than once`, id)
			}
			if p, _ := n.Get("parentId"); p != parentID {
				return fmt.Errorf(`inconsistent document: parentId of "%s" differs`, id)
			}
			if n.Str("type") == "page" && parentID != nil {
				return fmt.Errorf(`inconsistent document: page "%s" outside the top level`, id)
			}
			seen[id] = true
			if n.Str("type") == "sprite_layer" {
				if p, _ := parentID.(string); p == "" || GetNode(doc, p) == nil || GetNode(doc, p).Str("type") != "sprite" {
					return fmt.Errorf(`inconsistent document: %s ("%s")`, layerInSprite, id)
				}
			}
			if n.Str("type") == "sprite" {
				for _, c := range n.Strings("children") {
					if cn := GetNode(doc, c); cn != nil && cn.Str("type") != "sprite_layer" {
						return fmt.Errorf(`inconsistent document: sprite "%s" only takes sprite_layer children (got %s "%s")`, id, cn.Str("type"), c)
					}
				}
			}
			if err := check(TreeChildren(n), id, level+1); err != nil {
				return err
			}
		}
		return nil
	}
	if err := check(doc.Strings("rootIds"), nil, 1); err != nil {
		return nil, err
	}
	pages, loose := 0, 0
	for _, id := range doc.Strings("rootIds") {
		if GetNode(doc, id).Str("type") == "page" {
			pages++
		} else {
			loose++
		}
	}
	if pages > 0 && loose > 0 {
		return nil, errors.New("inconsistent document: with pages, every top-level node must be a page")
	}
	var orphans []string
	for _, id := range Nodes(doc).Keys() {
		if !seen[id] {
			orphans = append(orphans, id)
		}
	}
	if len(orphans) > 0 {
		return nil, fmt.Errorf("inconsistent document: orphan nodes %s", strings.Join(orphans, ", "))
	}
	if msg := webSemanticsError(doc); msg != "" {
		return nil, fmt.Errorf("inconsistent document: %s", msg)
	}
	return doc, nil
}

const MaxNesting = 64

func nesting(doc *Document) (int, string) {
	max, first := 0, ""
	var visit func(id string, level int)
	visit = func(id string, level int) {
		n := GetNode(doc, id)
		if n == nil {
			return
		}
		if level > max {
			max = level
		}
		if level > MaxNesting && first == "" {
			first = id
		}
		for _, c := range TreeChildren(n) {
			visit(c, level+1)
		}
	}
	for _, id := range doc.Strings("rootIds") {
		visit(id, 1)
	}
	return max, first
}

func NestingError(prev, doc *Document) string {
	max, first := nesting(doc)
	if first == "" {
		return ""
	}
	if prev != nil {
		if pmax, _ := nesting(prev); pmax >= max {
			return ""
		}
	}
	return fmt.Sprintf(`"%s" would be nested %d levels deep; the limit is %d levels (a top-level node is level 1). Ungroup wrapper groups or frames, or move the content to a shallower parent`, first, MaxNesting+1, MaxNesting)
}

func contourError(n *Node) string {
	if n.Str("type") != "frame" {
		return ""
	}
	id := n.Str("id")
	if n.Str("contour") == "path" {
		if n.Obj("contourPath") == nil {
			return fmt.Sprintf(`frame "%s" has contour "path" but no contourPath {d, viewBox}`, id)
		}
		if _, ref := shadowTokenRef(n); ref || len(shadowNodes(n)) > 0 {
			return fmt.Sprintf(`frame "%s" has contour "path": shadow is not supported on it yet; put a path with the same d behind the frame and give it the shadow`, id)
		}
		if g := nodeGradient(n); g != nil && g.Str("type") == "conic" {
			return fmt.Sprintf(`frame "%s" has contour "path": use a linear or radial gradient, a conic gradient is not supported on it yet`, id)
		}
		for _, item := range n.Arr("fills") {
			if l, ok := item.(*jsonv.Object); ok && l.Str("kind") == "gradient" {
				if g := l.Obj("gradient"); g != nil && g.Str("type") == "conic" {
					return fmt.Sprintf(`frame "%s" has contour "path": use a linear or radial gradient, a conic gradient is not supported on it yet`, id)
				}
			}
		}
	}
	return ""
}

func webSemanticsNodeError(doc *Document, n *Node) string {
	if n == nil {
		return ""
	}
	if msg := contourError(n); msg != "" {
		return msg
	}
	id := n.Str("id")
	switch n.Str("type") {
	case "frame":
		minRaw, hasMin := n.Get("minWidth")
		maxRaw, hasMax := n.Get("maxWidth")
		if hasMin || hasMax {
			if !IsRootFrame(doc, n) {
				return fmt.Sprintf(`minWidth and maxWidth are only valid on a root frame ("%s")`, id)
			}
			mode := ModeOf(doc, n)
			minW, okMin := ResolveLength(doc, minRaw, mode)
			maxW, okMax := ResolveLength(doc, maxRaw, mode)
			if okMin && okMax && minW > maxW {
				return fmt.Sprintf(`minWidth cannot be greater than maxWidth on "%s"`, id)
			}
		}
		if rules := n.Arr("responsive"); len(rules) > 0 {
			mode := ModeOf(doc, n)
			for i, item := range rules {
				r, ok := item.(*jsonv.Object)
				if !ok {
					continue
				}
				minW, maxW, okMin, okMax := ResolveRuleBounds(doc, r, mode)
				if okMin && okMax && minW > maxW {
					return fmt.Sprintf(`responsive[%d]: minWidth cannot be greater than maxWidth on "%s"`, i, id)
				}
			}
		}
	case "image":
		if src := n.Str("src"); strings.HasPrefix(src, "$") {
			name := src[1:]
			assets := doc.Obj("assets")
			if assets == nil || !assets.Has(name) {
				return fmt.Sprintf(`image "%s" src "%s" does not match an asset (set_assets)`, id, src)
			}
		}
	case "embed":
		assets := doc.Obj("assets")
		if src := n.Str("src"); strings.HasPrefix(src, "$") {
			if assets == nil || !assets.Has(src[1:]) {
				return fmt.Sprintf(`embed "%s" src "%s" does not match an asset (set_assets)`, id, src)
			}
		}
		if poster := n.Str("poster"); strings.HasPrefix(poster, "$") {
			if assets == nil || !assets.Has(poster[1:]) {
				return fmt.Sprintf(`embed "%s" poster "%s" does not match an asset (set_assets)`, id, poster)
			}
		}
	}
	return ""
}

func webSemanticsError(doc *Document) string {
	for _, id := range Nodes(doc).Keys() {
		if msg := webSemanticsNodeError(doc, GetNode(doc, id)); msg != "" {
			return msg
		}
	}
	return ""
}

func checkPages(doc *Document, fallback int, lastOpByNode map[string]int) error {
	var loose []string
	var looseIDs []string
	hasPage := false
	for _, id := range doc.Strings("rootIds") {
		if n := GetNode(doc, id); n != nil && n.Str("type") == "page" {
			hasPage = true
		} else {
			loose = append(loose, `"`+id+`"`)
			looseIDs = append(looseIDs, id)
		}
	}
	if !hasPage || len(loose) == 0 {
		return nil
	}
	idx := fallback
	for _, id := range looseIDs {
		if hit, ok := lastOpByNode[id]; ok {
			idx = hit
			break
		}
	}
	return opErrMeta(idx, "", looseIDs[0], "", "page_required", "", "the document has pages, but %s is at the canvas level; move it to a page (parentId = the page id)", strings.Join(loose, ", "))
}

func Round4(v float64) float64 { return jsonv.Round(v*10_000)/10_000 + 0 }

const fitEps = 1e-3

type Box struct{ MinX, MinY, MaxX, MaxY float64 }

func numOr0(n *Node, key string) float64 {
	if v, ok := n.Get(key); ok {
		if f, isNum := v.(float64); isNum {
			return f
		}
	}
	return 0
}

func LocalBox(n *Node) Box {
	return LocalBoxSized(n, numOr0(n, "width"), numOr0(n, "height"))
}

func LocalBoxSized(n *Node, w, h float64) Box {
	if n.Str("type") == "page" {
		return Box{}
	}
	x, y := n.Num("x"), n.Num("y")
	rotation := 0.0
	if t := n.Str("type"); t != "group" && t != "connector" {
		rotation = n.Num("rotation")
	}
	if rotation == 0 {
		return Box{x, y, x + w, y + h}
	}
	rad := rotation * math.Pi / 180
	cos := math.Abs(math.Cos(rad))
	sin := math.Abs(math.Sin(rad))
	hw := (w*cos + h*sin) / 2
	hh := (w*sin + h*cos) / 2
	cx := x + w/2
	cy := y + h/2
	return Box{cx - hw, cy - hh, cx + hw, cy + hh}
}

func fitGroups(doc *Document) []any {
	var inverse []any
	var visit func(id string)
	visit = func(id string) {
		n := GetNode(doc, id)
		if n == nil || !IsContainer(n.Str("type")) {
			return
		}
		for _, c := range n.Strings("children") {
			visit(c)
		}
		if n.Str("type") == "group" && !n.Has("sourceId") {
			inverse = fitGroup(doc, n, inverse)
		}
	}
	for _, id := range doc.Strings("rootIds") {
		visit(id)
	}
	return inverse
}

func fitGroup(doc *Document, g *Node, inverse []any) []any {
	var kids []*Node
	for _, c := range g.Strings("children") {
		if k := GetNode(doc, c); k != nil && k.Str("type") != "page" && k.Str("type") != "connector" {
			kids = append(kids, k)
		}
	}
	if len(kids) == 0 {
		return inverse
	}
	minX, minY := math.Inf(1), math.Inf(1)
	maxX, maxY := math.Inf(-1), math.Inf(-1)
	for _, k := range kids {
		b := LocalBox(k)
		minX = math.Min(minX, b.MinX)
		minY = math.Min(minY, b.MinY)
		maxX = math.Max(maxX, b.MaxX)
		maxY = math.Max(maxY, b.MaxY)
	}
	minX = Round4(minX)
	minY = Round4(minY)
	w := Round4(maxX - minX)
	h := Round4(maxY - minY)
	shift := math.Abs(minX) >= fitEps || math.Abs(minY) >= fitEps
	if !shift && math.Abs(w-g.Num("width")) < fitEps && math.Abs(h-g.Num("height")) < fitEps {
		return inverse
	}
	g = own(doc, g.Str("id"))
	if shift {
		for i, k := range kids {
			k = own(doc, k.Str("id"))
			kids[i] = k
			inverse = append(inverse, jsonv.NewObject("op", "update", "id", k.Str("id"), "props", jsonv.NewObject("x", k.Num("x"), "y", k.Num("y"))))
			k.Set("x", Round4(k.Num("x")-minX))
			k.Set("y", Round4(k.Num("y")-minY))
		}
		inverse = append(inverse, jsonv.NewObject("op", "update", "id", g.Str("id"), "props", jsonv.NewObject("x", g.Num("x"), "y", g.Num("y"))))
		g.Set("x", Round4(g.Num("x")+minX))
		g.Set("y", Round4(g.Num("y")+minY))
	}
	g.Set("width", w)
	g.Set("height", h)
	return inverse
}

func mustGet(n *Node, k string) any {
	v, _ := n.Get(k)
	return v
}

func flatten(inv any) []any {
	if list, ok := inv.([]any); ok {
		return list
	}
	return []any{inv}
}
