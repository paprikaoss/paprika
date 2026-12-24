package core

import (
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const DisplayStride = 33

const (
	kindRect     = 0
	kindEllipse  = 1
	kindPushClip = 2
	kindPopClip  = 3
	kindPath     = 4
	kindText     = 5
	kindShadow   = 6
	kindInner    = 7
	kindImage    = 8
	kindFilter   = 9
	kindBackdrop = 10
	kindBlend    = 11
)

var blendModeCode = map[string]float64{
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

var imageFitCode = map[string]float64{"cover": 0, "contain": 1, "fill": 2}

func SpriteImageSrc(id string, frame int) string {
	return "sprite:" + id + "@" + strconv.Itoa(frame)
}

func imageLike(t string) bool { return t == "image" || t == "sprite" }

func imageRenderingCode(n *Node) float64 {
	if n.Str("rendering") == "pixelated" || n.Str("type") == "sprite" {
		return 1
	}
	return 0
}

var rasterSrcRe = regexp.MustCompile(`(?i)^data:image/(png|jpeg|webp|avif)[;,]`)

type DisplayList struct {
	Data       []float32
	Paths      string
	Texts      string
	Gradients  string
	Images     []string
	Fonts      []string
	Missing    []string
	Count      int
	Painted    map[string]bool
	DOMPainted map[string]bool
}

type DisplayListOptions struct {
	NoText        bool
	Hidden        map[string]bool
	DeviceScale   float64
	GeometricText bool
	Standalone    bool
	Backdrop      *Node
	BackdropBox   LayoutBox
	Fonts         FontSet
}

type WASMRule struct {
	ID     string
	Reason string
	blocks func(doc *Document, n *Node) bool
}

type rgba4 = [4]float64

var spaceRunRe = regexp.MustCompile(`\s+`)

func filterEffects(f *jsonv.Object) bool {
	if f == nil {
		return false
	}
	return slices.ContainsFunc([]string{"blur", "saturate", "grayscale", "brightness", "sepia", "invert", "hueRotate"}, f.Has) || hasShaderFilter(f)
}

func colorEffects(f *jsonv.Object) bool {
	if f == nil {
		return false
	}
	return slices.ContainsFunc([]string{"saturate", "grayscale", "brightness", "sepia", "invert", "hueRotate"}, f.Has)
}

func colorFilterTuple(f *jsonv.Object) ([6]float64, bool) {
	if !colorEffects(f) {
		return [6]float64{}, false
	}
	numOr := func(key string, def float64) float64 {
		if !f.Has(key) {
			return def
		}
		return f.Num(key)
	}
	return [6]float64{
		numOr("saturate", 1),
		numOr("grayscale", 0),
		numOr("brightness", 1),
		numOr("sepia", 0),
		numOr("invert", 0),
		numOr("hueRotate", 0),
	}, true
}

func layerBlur(doc *Document, n *Node) float64 {
	f := n.Obj("filter")
	if f == nil {
		return 0
	}
	b := 0.0
	if f.Has("blur") {
		b = math.Max(0, lengthOf(doc, f, "blur", ModeOf(doc, n)))
	}
	if f.Has("glass") {
		b += math.Max(0, f.Num("glass")) * 3.0
	}
	return b
}

func backdropBlur(doc *Document, n *Node) float64 {
	f := n.Obj("backdropFilter")
	if f == nil {
		return 0
	}
	b := 0.0
	if f.Has("blur") {
		b = math.Max(0, lengthOf(doc, f, "blur", ModeOf(doc, n)))
	}
	if f.Has("glass") {
		b += math.Max(0, f.Num("glass")) * 3.0
	}
	return b
}

func SolidColor(doc *Document, value any, present bool, mode string) (rgba4, bool) {
	if !present {
		return rgba4{}, true
	}
	css := strings.ToLower(jsonv.Trim(jsString(ResolveValue(doc, value, mode))))
	if css == "transparent" || css == "none" {
		return rgba4{}, true
	}
	c, ok := ParseColor(css)
	if !ok {
		return rgba4{}, false
	}
	return rgba4{c.R / 255, c.G / 255, c.B / 255, c.A}, true
}

func fieldColor(doc *Document, o *jsonv.Object, key, mode string) (rgba4, bool) {
	v, ok := o.Get(key)
	return SolidColor(doc, v, ok, mode)
}

func isDisplayShape(n *Node) bool {
	switch n.Str("type") {
	case "frame", "rect", "ellipse", "path", "image", "sprite":
		return true
	}
	return false
}

func unevenCorners(doc *Document, n *Node) bool {
	t := n.Str("type")
	if t != "frame" && t != "rect" && !imageLike(t) {
		return false
	}
	r, _ := n.Get("radius")
	if _, ok := r.([]any); !ok {
		return false
	}
	c := ResolveCorners(doc, r, ModeOf(doc, n))
	return !(c[0] == c[1] && c[1] == c[2] && c[2] == c[3])
}

func underAncestor(doc *Document, n *Node, test func(p *Node) bool) bool {
	seen := map[string]bool{}
	id, _ := n.Get("parentId")
	for {
		s, ok := id.(string)
		if !ok || s == "" || seen[s] {
			return false
		}
		seen[s] = true
		p := GetNode(doc, s)
		if p == nil {
			return false
		}
		if test(p) {
			return true
		}
		id, _ = p.Get("parentId")
	}
}

func ovalFrame(n *Node) bool { return n.Str("type") == "frame" && IsOval(n) }

func pathFrame(n *Node) bool { return ContourPathOf(n) != nil }

func strokeWidthOf(doc *Document, n *Node) float64 {
	st := n.Obj("stroke")
	if st == nil {
		return 0
	}
	w, _ := st.Get("width")
	v, _ := ResolveLength(doc, w, ModeOf(doc, n))
	return v
}

func lengthOf(doc *Document, o *jsonv.Object, key, mode string) float64 {
	v, _ := o.Get(key)
	f, _ := ResolveLength(doc, v, mode)
	return f
}

var WASMFallbackRules = []WASMRule{
	{"non-shape", "only frame, rect, ellipse, path, image, sprite and text are drawn by the WASM layer; group, connector and shape stay on the DOM", func(_ *Document, n *Node) bool {
		return !isDisplayShape(n) && n.Str("type") != "text"
	}},
	{"image-source", "the WASM layer draws PNG, JPEG, WebP and AVIF images embedded as data URLs; remote URLs, GIF (it may animate) and SVG stay on the DOM", func(doc *Document, n *Node) bool {
		return n.Str("type") == "image" && !rasterSrcRe.MatchString(ResolveAsset(doc, n.Str("src")))
	}},
	{"text-font", "the WASM layer has the embedded Inter weights only; other font families are drawn by the browser", func(doc *Document, n *Node) bool {
		if n.Str("type") != "text" {
			return false
		}
		ff, _ := n.Get("fontFamily")
		return TextFaceFor(ResolvedFontFamily(doc, ff, ModeOf(doc, n)), 400).kind != "inter"
	}},
	{"text-runs", "rich text runs (per-range size, weight, color, style) are drawn by the browser", func(_ *Document, n *Node) bool {
		return n.Str("type") == "text" && len(n.Arr("runs")) > 0
	}},
	{"text-opentype", "italic fontStyle, auto lineHeight, variable fontAxes, and OpenType fontFeatures are drawn by the browser", func(_ *Document, n *Node) bool {
		if n.Str("type") != "text" {
			return false
		}
		if n.Str("fontStyle") == "italic" {
			return true
		}
		if lh, _ := n.Get("lineHeight"); lh == "auto" {
			return true
		}
		if axes := n.Obj("fontAxes"); axes != nil && len(axes.Keys()) > 0 {
			return true
		}
		if feats := n.Obj("fontFeatures"); feats != nil && len(feats.Keys()) > 0 {
			return true
		}
		return false
	}},
	{"text-link", "a link is underlined by the browser", func(_ *Document, n *Node) bool {
		return n.Str("type") == "text" && n.Str("href") != ""
	}},
	{"text-color", "text color is not a color the core can resolve to sRGB", func(doc *Document, n *Node) bool {
		if n.Str("type") != "text" {
			return false
		}
		_, ok := fieldColor(doc, n, "color", ModeOf(doc, n))
		return !ok
	}},
	{"uneven-corner-shadow", "a shadow under per-corner radii: the Rust renderer blurs a box with one radius", func(doc *Document, n *Node) bool {
		return unevenCorners(doc, n) && n.Has("shadow") && len(nodeShadows(doc, n)) > 0
	}},
	{"oval-frame", "a frame with an ellipse contour paints and clips an oval; the Rust renderer draws frames as rounded rectangles", func(_ *Document, n *Node) bool {
		return ovalFrame(n)
	}},
	{"under-oval-frame", "an ancestor frame has an ellipse contour and clips its content with an oval mask the WASM layer cannot draw", func(doc *Document, n *Node) bool {
		return underAncestor(doc, n, func(p *Node) bool { return p.Str("type") == "frame" && p.Bool("clip") && ovalFrame(p) })
	}},
	{"path-contour-frame", "a frame with a path contour paints and clips that path; the Rust renderer draws frames as rounded rectangles", func(_ *Document, n *Node) bool {
		return pathFrame(n)
	}},
	{"under-path-contour-frame", "an ancestor frame has a path contour and clips its content with a mask the WASM layer cannot draw", func(doc *Document, n *Node) bool {
		return underAncestor(doc, n, func(p *Node) bool { return p.Str("type") == "frame" && p.Bool("clip") && pathFrame(p) })
	}},
	{"under-rotated-ancestor", "an ancestor is rotated: the display list rotates a box about its own centre only, so a descendant would be drawn unrotated", func(doc *Document, n *Node) bool {
		return underAncestor(doc, n, func(p *Node) bool { return p.Num("rotation") != 0 })
	}},
	{"transform-3d", "3D transforms (rotateX, rotateY, translateZ, perspective, preserve-3d, hidden backface) and their descendants are drawn by the browser DOM", func(doc *Document, n *Node) bool {
		if Has3DTransform(n) || Has3DSpace(n) || backfaceHidden(n) {
			return true
		}
		return underAncestor(doc, n, func(p *Node) bool { return Has3DTransform(p) || Has3DSpace(p) })
	}},
	{"gradient", "the Rust renderer fills frames, rectangles and ellipses with gradients of colors the core resolves to sRGB; other nodes and other colors stay on the DOM", func(doc *Document, n *Node) bool {
		g := nodeGradient(n)
		if g == nil {
			return false
		}
		if t := n.Str("type"); t != "frame" && t != "rect" && t != "ellipse" && !imageLike(t) {
			return true
		}
		for _, s := range gradientStops(g) {
			if _, ok := fieldColor(doc, s, "color", ModeOf(doc, n)); !ok {
				return true
			}
		}
		return false
	}},
	{"non-solid-fill", "fill is not a color the core can resolve to sRGB (a named color outside the basic set, or a CSS function it does not parse)", func(doc *Document, n *Node) bool {
		if !n.Has("fill") {
			return false
		}
		_, ok := fieldColor(doc, n, "fill", ModeOf(doc, n))
		return !ok
	}},
	{"non-solid-stroke-color", "stroke color is not a color the core can resolve to sRGB", func(doc *Document, n *Node) bool {
		st := n.Obj("stroke")
		if st == nil {
			return false
		}
		_, ok := fieldColor(doc, st, "color", ModeOf(doc, n))
		return !ok
	}},
	{"outline", "an outline on a path follows its box in CSS; the Rust renderer draws outlines on frames, rectangles, ellipses and text", func(_ *Document, n *Node) bool {
		return n.Str("type") == "path" && n.Obj("outline") != nil
	}},
	{"non-solid-outline-color", "outline color is not a color the core can resolve to sRGB", func(doc *Document, n *Node) bool {
		o := n.Obj("outline")
		if o == nil {
			return false
		}
		_, ok := fieldColor(doc, o, "color", ModeOf(doc, n))
		return !ok
	}},
	{"backdrop-filter", "backdrop filter functions other than blur (saturate, grayscale, brightness, sepia, invert, hue-rotate), or a backdrop filter on a path or an ellipse", func(_ *Document, n *Node) bool {
		f := n.Obj("backdropFilter")
		return colorEffects(f) || ((n.Str("type") == "path" || n.Str("type") == "ellipse") && filterEffects(f))
	}},
	{"inner-shadow", "the Rust renderer draws inset shadows in frames, rectangles and images only", func(doc *Document, n *Node) bool {
		if t := n.Str("type"); t == "frame" || t == "rect" || imageLike(t) || !n.Has("shadow") {
			return false
		}
		for _, s := range nodeShadows(doc, n) {
			if s.Bool("inner") {
				return true
			}
		}
		return false
	}},
	{"path-shadow", "a path shadow follows the glyph outline in CSS, not the box", func(doc *Document, n *Node) bool {
		return n.Str("type") == "path" && n.Has("shadow") && len(nodeShadows(doc, n)) > 0
	}},
	{"non-solid-shadow-color", "shadow color is not a color the core can resolve to sRGB", func(doc *Document, n *Node) bool {
		if !n.Has("shadow") {
			return false
		}
		for _, s := range nodeShadows(doc, n) {
			if _, ok := fieldColor(doc, s, "color", ModeOf(doc, n)); !ok {
				return true
			}
		}
		return false
	}},
	{"blend-mode", "a node with a non-normal blendMode composites against elements behind it on the DOM", func(_ *Document, n *Node) bool {
		return nodeBlendMode(n) != ""
	}},
	{"multi-fill", "multiple layered fills (fills[]) are painted by the DOM with CSS background-image and background-blend-mode", func(_ *Document, n *Node) bool {
		return hasExplicitFills(n)
	}},
	{"stroke-position", "WASM strokes a path on its centre line only; an inside or outside path stroke is clipped by SVG", func(doc *Document, n *Node) bool {
		return n.Str("type") == "path" && n.Obj("stroke") != nil && strokeWidthOf(doc, n) > 0 && StrokePositionOf(n) != "center"
	}},
	{"hand-drawn", "a hand-drawn path is sketched into organic cubic curves on the DOM", func(_ *Document, n *Node) bool {
		return n.Str("type") == "path" && n.Bool("handDrawn")
	}},
	{"shader-filter", "SVG surface filters (texture, glass, distortion) are drawn by the browser DOM", func(_ *Document, n *Node) bool {
		return hasShaderFilter(n.Obj("filter")) || hasShaderFilter(n.Obj("backdropFilter"))
	}},
}

func WASMFallbackRule(doc *Document, n *Node) *WASMRule {
	for i := range WASMFallbackRules {
		if WASMFallbackRules[i].blocks(doc, n) {
			return &WASMFallbackRules[i]
		}
	}
	return nil
}

func WASMPaintable(doc *Document, n *Node) bool { return WASMFallbackRule(doc, n) == nil }

func StandalonePaintable(doc *Document, n *Node) bool {
	return StandaloneRule(doc, n) == nil
}

func StandaloneRule(doc *Document, n *Node) *WASMRule { return StandaloneRuleWith(doc, n, nil) }

func fillsStandalonePaintable(doc *Document, n *Node) bool {
	t := n.Str("type")
	if t != "frame" && t != "rect" && t != "ellipse" && t != "path" && !imageLike(t) {
		return false
	}
	mode := ModeOf(doc, n)
	for _, layer := range visibleFillLayers(n) {
		switch layer.Str("kind") {
		case "solid":
			if _, ok := fieldColor(doc, layer, "color", mode); !ok {
				return false
			}
		case "gradient":
			g := layer.Obj("gradient")
			if g == nil {
				return false
			}
			for _, s := range gradientStops(g) {
				if _, ok := fieldColor(doc, s, "color", mode); !ok {
					return false
				}
			}
		case "image":
			if ResolveAsset(doc, layer.Str("src")) == "" {
				return false
			}
		case "noise", "mesh", "halftone", "warp":
			// Deterministic procedural PNGs, always standalone paintable.
		default:
			return false
		}
	}
	return true
}

func StandaloneRuleWith(doc *Document, n *Node, fonts FontSet) *WASMRule {
	for i := range WASMFallbackRules {
		r := &WASMFallbackRules[i]
		if !r.blocks(doc, n) {
			continue
		}
		if r.ID == "blend-mode" || r.ID == "shader-filter" {
			continue
		}
		if r.ID == "non-shape" && n.Str("type") == "embed" {
			continue
		}
		if r.ID == "multi-fill" && fillsStandalonePaintable(doc, n) {
			continue
		}
		if !ColorOnlyRule(r.ID, n) && (r.ID != "text-font" || !ShapedTextFace(doc, n, fonts)) {
			return r
		}
	}
	return nil
}

func PageGradientPaintable(doc *Document, page *Node) bool {
	g := nodeGradient(page)
	if g == nil {
		return false
	}
	for _, s := range gradientStops(g) {
		if _, ok := fieldColor(doc, s, "color", ModeOf(doc, page)); !ok {
			return false
		}
	}
	return true
}

func ColorOnlyRule(id string, n *Node) bool {
	if id == "backdrop-filter" {
		t := n.Str("type")
		return t != "path" && t != "ellipse"
	}
	return false
}

func ColorEffectsDropped(n *Node) bool {
	return colorEffects(n.Obj("backdropFilter"))
}

type aabb struct{ minX, minY, maxX, maxY float64 }

type pivot struct{ cx, cy, rad float64 }

const blurPad = 2

func spin(x, y, cx, cy, rad float64) (float64, float64) {
	if rad == 0 {
		return x, y
	}
	cos, sin := math.Cos(rad), math.Sin(rad)
	dx, dy := x-cx, y-cy
	return cx + dx*cos - dy*sin, cy + dx*sin + dy*cos
}

func placedBox(r aabb, ox, oy, rotation float64, pivots []pivot) aabb {
	pts := [4][2]float64{{r.minX, r.minY}, {r.maxX, r.minY}, {r.maxX, r.maxY}, {r.minX, r.maxY}}
	for i := range pts {
		pts[i][0], pts[i][1] = spin(pts[i][0], pts[i][1], ox, oy, rotation*math.Pi/180)
	}
	for _, p := range pivots {
		for i := range pts {
			pts[i][0], pts[i][1] = spin(pts[i][0], pts[i][1], p.cx, p.cy, p.rad)
		}
	}
	out := aabb{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	for _, p := range pts {
		out.minX = math.Min(out.minX, p[0])
		out.minY = math.Min(out.minY, p[1])
		out.maxX = math.Max(out.maxX, p[0])
		out.maxY = math.Max(out.maxY, p[1])
	}
	return out
}

func clipTo(a aabb, clips []aabb) (aabb, bool) {
	r := a
	for _, c := range clips {
		minX, minY := math.Max(r.minX, c.minX), math.Max(r.minY, c.minY)
		maxX, maxY := math.Min(r.maxX, c.maxX), math.Min(r.maxY, c.maxY)
		if minX >= maxX || minY >= maxY {
			return aabb{}, false
		}
		r = aabb{minX, minY, maxX, maxY}
	}
	return r, true
}

func overlaps(a, b aabb) bool {
	return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

func displayPathScale(n *Node, w, h float64) float64 {
	vb := n.Arr("viewBox")
	if n.Str("type") != "path" || len(vb) != 4 {
		return 1
	}
	vw, _ := vb[2].(float64)
	vh, _ := vb[3].(float64)
	if !(vw > 0 && vh > 0) {
		return 1
	}
	if n.Str("preserveAspectRatio") == "none" {
		return math.Max(w/vw, h/vh)
	}
	return math.Min(w/vw, h/vh)
}

func strokeOutset(doc *Document, n *Node, b LayoutBox) float64 {
	if n.Obj("stroke") == nil {
		return 0
	}
	w := strokeWidthOf(doc, n) * displayPathScale(n, b.Width, b.Height)
	if w <= 0 {
		return 0
	}
	if n.Str("type") == "connector" {
		return w / 2
	}
	switch StrokePositionOf(n) {
	case "outside":
		return w
	case "center":
		return w / 2
	}
	return 0
}

func coversArea(doc *Document, n *Node) bool {
	mode := ModeOf(doc, n)
	switch n.Str("type") {
	case "group", "page":
		return false
	case "image", "sprite", "shape", "connector":
		return true
	case "text":
		if n.Str("text") != "" {
			return true
		}
	}
	if nodeBlendMode(n) != "" {
		return true
	}
	if len(visibleFillLayers(n)) > 0 {
		return true
	}
	if nodeGradient(n) != nil {
		return true
	}
	if f, ok := n.Get("fill"); ok {
		css := strings.ToLower(jsonv.Trim(jsString(ResolveValue(doc, f, mode))))
		if css != "" && css != "transparent" && css != "none" {
			return true
		}
	}
	if n.Obj("stroke") != nil && strokeWidthOf(doc, n) > 0 {
		return true
	}
	if n.Has("shadow") {
		for _, s := range nodeShadows(doc, n) {
			if !s.Bool("inner") {
				return true
			}
		}
	}
	if o := n.Obj("outline"); o != nil && lengthOf(doc, o, "width", mode) > 0 {
		return true
	}
	return filterEffects(n.Obj("filter")) || filterEffects(n.Obj("backdropFilter"))
}

func coverage(doc *Document, n *Node, b LayoutBox) aabb {
	mode := ModeOf(doc, n)
	pad := math.Max(strokeOutset(doc, n, b), 0)
	if o := n.Obj("outline"); o != nil {
		w := lengthOf(doc, o, "width", mode)
		off := 0.0
		if o.Has("offset") {
			off = lengthOf(doc, o, "offset", mode)
		}
		pad = math.Max(pad, w+math.Max(0, off))
	}
	if f := n.Obj("filter"); f != nil && f.Has("blur") {
		pad = math.Max(pad, lengthOf(doc, f, "blur", mode)*blurPad)
	}
	r := aabb{b.X - pad, b.Y - pad, b.X + b.Width + pad, b.Y + b.Height + pad}
	if n.Has("shadow") {
		for _, s := range nodeShadows(doc, n) {
			if s.Bool("inner") {
				continue
			}
			reach := math.Max(0, lengthOf(doc, s, "spread", mode)) + lengthOf(doc, s, "blur", mode)*blurPad
			dx, dy := lengthOf(doc, s, "x", mode), lengthOf(doc, s, "y", mode)
			r.minX = math.Min(r.minX, b.X+dx-reach)
			r.minY = math.Min(r.minY, b.Y+dy-reach)
			r.maxX = math.Max(r.maxX, b.X+b.Width+dx+reach)
			r.maxY = math.Max(r.maxY, b.Y+b.Height+dy+reach)
		}
	}
	return r
}

func boxPainted(n *Node) bool {
	return n.Has("fill") || hasExplicitFills(n) || n.Obj("stroke") != nil || n.Has("shadow")
}

func numList(vs []float64) string {
	parts := make([]string, len(vs))
	for i, v := range vs {
		parts[i] = jsonv.FormatNumber(v)
	}
	return strings.Join(parts, " ")
}

func BuildDisplayList(doc *Document, boxes map[string]LayoutBox, pageID string, opts DisplayListOptions) DisplayList {
	roots, _ := PageRoots(doc, pageID)
	return BuildDisplayListFrom(doc, boxes, roots, opts)
}

func BuildDisplayListFrom(rawDoc *Document, boxes map[string]LayoutBox, roots []string, opts DisplayListOptions) DisplayList {
	doc := ResolveResponsiveDoc(rawDoc)
	var out []float64
	var paths, texts, gradients, images []string
	imageIndex := map[string]int{}
	var fontIDs, missingGlyphs []string
	var shaper shapeMeasurer
	fontSlots := map[string]int{}
	fontIndex := func(id string) int {
		if i, ok := fontSlots[id]; ok {
			return i
		}
		fontSlots[id] = len(fontIDs)
		fontIDs = append(fontIDs, id)
		return len(fontIDs) - 1
	}
	painted := map[string]bool{}
	domPainted := map[string]bool{}
	var regions, clips []aabb
	scale := opts.DeviceScale
	if scale <= 0 {
		scale = 1
	}
	snapBox := func(b LayoutBox, rotation float64) LayoutBox {
		if rotation != 0 {
			snap := func(v float64) float64 { return math.Floor(v*scale+0.5) / scale }
			return LayoutBox{X: snap(b.X), Y: snap(b.Y), Width: snap(b.Width), Height: snap(b.Height)}
		}
		x0 := math.Floor(b.X*scale + 0.5)
		y0 := math.Floor(b.Y*scale + 0.5)
		b.Width = (math.Floor((b.X+b.Width)*scale+0.5) - x0) / scale
		b.Height = (math.Floor((b.Y+b.Height)*scale+0.5) - y0) / scale
		b.X, b.Y = x0/scale, y0/scale
		return b
	}
	snapWidth := func(w float64) float64 { return snapBorderWidth(w, scale) }

	cornerRadius := func(n *Node, mode string) float64 {
		if t := n.Str("type"); t == "ellipse" || t == "path" {
			return 0
		}
		r, _ := n.Get("radius")
		if _, isArr := r.([]any); isArr {
			return ResolveCorners(doc, r, mode)[0]
		}
		v, _ := ResolveLength(doc, r, mode)
		return v
	}

	encodeGradient := func(g *jsonv.Object, mode string) float64 {
		parts := []string{g.Str("type") + " " + numList([]float64{g.Num("angle"), g.Num("cx"), g.Num("cy"), g.Num("radius")})}
		for _, s := range gradientStops(g) {
			c, _ := fieldColor(doc, s, "color", mode)
			parts = append(parts, numList([]float64{s.Num("offset"), c[0], c[1], c[2], c[3]}))
		}
		gradients = append(gradients, strings.Join(parts, "|"))
		return float64(len(gradients))
	}

	gradientIndex := func(n *Node, mode string) float64 {
		g := nodeGradient(n)
		if g == nil || n.Str("type") == "path" {
			return 0
		}
		return encodeGradient(g, mode)
	}

	pushBlend := func(code float64) {
		item := make([]float64, DisplayStride)
		item[0], item[1] = kindBlend, code
		out = append(out, item...)
	}

	popLayer := func() {
		out = append(out, kindPopClip)
		out = append(out, make([]float64, DisplayStride-1)...)
	}

	strokeOutline := func(n *Node) bool {
		return n.Obj("stroke") != nil && StrokePositionOf(n) != "inside"
	}

	shadowList := func(n *Node) []*jsonv.Object {
		var list []*jsonv.Object
		if n.Has("shadow") {
			list = nodeShadows(doc, n)
		}
		if o := n.Obj("outline"); o != nil && strokeOutline(n) {
			w, _ := o.Get("width")
			c, _ := o.Get("color")
			list = append(list, jsonv.NewObject("x", 0.0, "y", 0.0, "blur", 0.0, "spread", w, "color", c, "inner", false))
		}
		return list
	}

	emit := func(kind float64, n *Node, b LayoutBox, opacity float64, paint bool, part string) {
		mode := ModeOf(doc, n)
		grad := 0.0
		if paint && part != "stroke" {
			grad = gradientIndex(n, mode)
		}
		var f rgba4
		if paint && part != "stroke" && grad == 0 {
			f, _ = fieldColor(doc, n, "fill", mode)
		}
		st := n.Obj("stroke")
		rawSw, sw := 0.0, 0.0
		if st != nil {
			rawSw = lengthOf(doc, st, "width", mode)
			sw = rawSw
			if n.Str("type") != "path" {
				sw = snapWidth(rawSw)
			}
		}
		var s rgba4
		hasS := false
		if paint && part != "fill" && st != nil && sw > 0 {
			s, hasS = fieldColor(doc, st, "color", mode)
		}
		var one *jsonv.Object
		if paint && part != "stroke" {
			for _, x := range shadowList(n) {
				if !x.Bool("inner") {
					one = x
					break
				}
			}
		}
		var sh rgba4
		hasSh := false
		if one != nil {
			sh, hasSh = fieldColor(doc, one, "color", mode)
		}
		out = append(out, kind, b.X, b.Y, b.Width, b.Height, cornerRadius(n, mode), n.Num("rotation"), opacity, f[0], f[1], f[2], f[3])
		switch {
		case hasS:
			out = append(out, sw, s[0], s[1], s[2], s[3])
		case !paint && kind == kindPushClip && st != nil && StrokePositionOf(n) == "inside":
			out = append(out, sw, 0, 0, 0, 0)
		default:
			out = append(out, 0, 0, 0, 0, 0)
		}
		if hasSh {
			out = append(out, lengthOf(doc, one, "x", mode), lengthOf(doc, one, "y", mode), lengthOf(doc, one, "blur", mode), lengthOf(doc, one, "spread", mode), sh[0], sh[1], sh[2], sh[3])
		} else {
			out = append(out, 0, 0, 0, 0, 0, 0, 0, 0)
		}
		dashW, rawDashW := 0.0, 0.0
		if hasS {
			dashW, rawDashW = sw, rawSw
		}
		out = append(out, displayExtras(doc, n, dashW, rawDashW, mode, scale)...)
		out = append(out, grad)
	}

	shadowItem := func(kind float64, n *Node, b LayoutBox, opacity float64, sh *jsonv.Object) {
		mode := ModeOf(doc, n)
		border := 0.0
		if st := n.Obj("stroke"); kind == kindInner && st != nil && StrokePositionOf(n) == "inside" {
			border = snapWidth(lengthOf(doc, st, "width", mode))
		}
		radius := cornerRadius(n, mode)
		if n.Str("type") == "ellipse" {
			radius = math.Min(b.Width, b.Height) / 2
		}
		c, _ := fieldColor(doc, sh, "color", mode)
		out = append(out, kind, b.X, b.Y, b.Width, b.Height, radius, n.Num("rotation"), opacity, 0, 0, 0, 0, border, 0, 0, 0, 0,
			lengthOf(doc, sh, "x", mode), lengthOf(doc, sh, "y", mode), lengthOf(doc, sh, "blur", mode), lengthOf(doc, sh, "spread", mode),
			c[0], c[1], c[2], c[3], -1, -1, -1, 0, 0, 0, 0, 0)
	}

	emitFillLayers := func(kind float64, n *Node, b LayoutBox, opacity float64, pathIdx int) {
		vis := visibleFillLayers(n)
		if len(vis) == 0 {
			return
		}
		mode := ModeOf(doc, n)
		hasBlend := false
		for _, layer := range vis {
			if layerBlendMode(layer) != "normal" {
				hasBlend = true
				break
			}
		}
		if hasBlend {
			pushBlend(0)
		}
		r := cornerRadius(n, mode)
		extras := displayExtras(doc, n, 0, 0, mode, scale)
		nodeRadii := func() [4]float64 {
			if kind == kindEllipse || kind == kindPath {
				return [4]float64{}
			}
			rv, _ := n.Get("radius")
			if _, isArr := rv.([]any); isArr {
				return ResolveCorners(doc, rv, mode)
			}
			v, _ := ResolveLength(doc, rv, mode)
			return [4]float64{v, v, v, v}
		}()
		clipShape := 0.0
		if kind == kindEllipse {
			clipShape = 1.0
		} else if kind == kindPath {
			clipShape = float64(pathIdx + 2)
		}
		emitImageLayer := func(src string, fit float64, tileSize float64, layerOp float64) {
			if src == "" {
				return
			}
			index, exists := imageIndex[src]
			if !exists {
				index = len(images)
				images = append(images, src)
				imageIndex[src] = index
			}
			out = append(out, kindImage, b.X, b.Y, b.Width, b.Height, nodeRadii[0], n.Num("rotation"), layerOp, fit, 0, tileSize, clipShape)
			out = append(out, make([]float64, 13)...)
			out = append(out, nodeRadii[1], nodeRadii[2], nodeRadii[3], 0, 0, 0, 0, float64(index+1))
		}
		for _, layer := range vis {
			layerOp := layerOpacity(layer)
			op := opacity * layerOp
			bmCode := blendModeCode[layerBlendMode(layer)]
			if bmCode != 0 {
				pushBlend(bmCode)
			}
			switch layer.Str("kind") {
			case "image":
				resolved := ResolveAsset(doc, layer.Str("src"))
				fit := 0.0
				tileSize := 0.0
				switch layer.Str("fit") {
				case "contain":
					fit = 1.0
				case "tile":
					fit = 3.0
					if v, ok := layer.Get("tileSize"); ok {
						if ts, ok := v.(float64); ok {
							tileSize = ts
						}
					}
				}
				emitImageLayer(resolved, fit, tileSize, op)
			case "noise":
				amount, nScale, mono, seed := layerNoiseParams(layer)
				uri := NoiseDataURI(amount, mono, seed, layerOp)
				emitImageLayer(uri, 3.0, noiseTileSize*nScale, opacity)
			case "mesh", "halftone", "warp":
				if pr, ok := proceduralLayerRender(doc, layer, mode, layerOp); ok {
					if pr.tiled {
						emitImageLayer(pr.uri, 3.0, pr.tileSize, opacity)
					} else {
						emitImageLayer(pr.uri, 2.0, 0, opacity)
					}
				}
			default:
				var f rgba4
				grad := 0.0
				if layer.Str("kind") == "solid" {
					f, _ = fieldColor(doc, layer, "color", mode)
				} else if g := layer.Obj("gradient"); g != nil {
					grad = encodeGradient(g, mode)
				}
				slot5 := r
				if kind == kindPath {
					slot5 = float64(pathIdx)
				}
				out = append(out, kind, b.X, b.Y, b.Width, b.Height, slot5, n.Num("rotation"), op, f[0], f[1], f[2], f[3],
					0, 0, 0, 0, 0,
					0, 0, 0, 0, 0, 0, 0, 0)
				out = append(out, extras...)
				out = append(out, grad)
			}
			if bmCode != 0 {
				popLayer()
			}
		}
		if hasBlend {
			popLayer()
		}
	}

	paintShape := func(kind float64, n *Node, b LayoutBox, opacity float64) {
		var outers, inners []*jsonv.Object
		for _, x := range shadowList(n) {
			if x.Bool("inner") {
				inners = append(inners, x)
			} else {
				outers = append(outers, x)
			}
		}
		if hasExplicitFills(n) {
			for _, sh := range slices.Backward(outers) {
				shadowItem(kindShadow, n, b, opacity, sh)
			}
			fillKind := kind
			if fillKind == kindPushClip {
				fillKind = kindRect
			}
			emitFillLayers(fillKind, n, b, opacity, 0)
			for _, sh := range slices.Backward(inners) {
				shadowItem(kindInner, n, b, opacity, sh)
			}
			emit(kind, n, b, opacity, true, "stroke")
			return
		}
		if len(outers) > 1 {
			for _, sh := range slices.Backward(outers[1:]) {
				shadowItem(kindShadow, n, b, opacity, sh)
			}
		}
		if len(inners) == 0 {
			emit(kind, n, b, opacity, true, "all")
			return
		}
		if hasExplicitFills(n) {
			emitFillLayers(kindRect, n, b, opacity, 0)
		} else {
			emit(kindRect, n, b, opacity, true, "fill")
		}
		for _, sh := range slices.Backward(inners) {
			shadowItem(kindInner, n, b, opacity, sh)
		}
		emit(kind, n, b, opacity, true, "stroke")
	}

	outlineItem := func(n *Node, b LayoutBox, opacity float64) {
		ol := n.Obj("outline")
		if ol == nil || strokeOutline(n) {
			return
		}
		mode := ModeOf(doc, n)
		rawW := lengthOf(doc, ol, "width", mode)
		w := snapWidth(rawW)
		c, ok := fieldColor(doc, ol, "color", mode)
		if w <= 0 || !ok || c[3] <= 0 {
			return
		}
		off := 0.0
		if ol.Has("offset") {
			off = snapOutlineOffset(lengthOf(doc, ol, "offset", mode), scale)
		}
		grow := func(r float64) float64 {
			if r > 0 {
				return math.Max(0, r+off)
			}
			return 0
		}
		radii := [4]float64{}
		if t := n.Str("type"); t != "ellipse" && t != "path" {
			r, _ := n.Get("radius")
			if _, isArr := r.([]any); isArr {
				radii = ResolveCorners(doc, r, mode)
			} else {
				v, _ := ResolveLength(doc, r, mode)
				radii = [4]float64{v, v, v, v}
			}
		}
		style := ol.Str("style")
		sharp := n.Str("type") != "ellipse" && grow(radii[0]) <= 0 && grow(radii[1]) <= 0 && grow(radii[2]) <= 0 && grow(radii[3]) <= 0
		dash := [3]float64{}
		switch style {
		case "dashed":
			dw := rawW
			if sharp {
				dw = w
			}
			d, g := borderDash(dw, scale)
			dash = [3]float64{d, g, 0}
		case "dotted":
			dash = [3]float64{rawW, rawW, 1}
		}
		kind := float64(kindRect)
		if n.Str("type") == "ellipse" {
			kind = kindEllipse
		}
		out = append(out, kind, b.X-off, b.Y-off, b.Width+2*off, b.Height+2*off, grow(radii[0]), n.Num("rotation"), opacity, 0, 0, 0, 0, w, c[0], c[1], c[2], c[3],
			0, 0, 0, 0, 0, 0, 0, 0, grow(radii[1]), grow(radii[2]), grow(radii[3]), strokePositionCode["outside"], dash[0], dash[1], dash[2], 0)
	}

	imageItem := func(n *Node, b LayoutBox, opacity float64) {
		mode := ModeOf(doc, n)
		src := ResolveAsset(doc, n.Str("src"))
		if n.Str("type") == "sprite" {
			src = SpriteImageSrc(n.Str("id"), 0)
		} else if n.Str("type") == "embed" {
			src = ResolveAsset(doc, n.Str("poster"))
		}
		index, seen := imageIndex[src]
		if !seen {
			index = len(images)
			images = append(images, src)
			imageIndex[src] = index
		}
		border := 0.0
		if st := n.Obj("stroke"); st != nil && StrokePositionOf(n) == "inside" {
			border = snapWidth(lengthOf(doc, st, "width", mode))
		}
		r, _ := n.Get("radius")
		var radii [4]float64
		if _, isArr := r.([]any); isArr {
			radii = ResolveCorners(doc, r, mode)
		} else {
			v, _ := ResolveLength(doc, r, mode)
			radii = [4]float64{v, v, v, v}
		}
		for i := range radii {
			radii[i] = math.Max(0, radii[i]-border)
		}
		fit := n.Str("fit")
		if fit == "" {
			fit = "cover"
		}
		if n.Str("type") == "sprite" {
			fit = "fill"
		}
		out = append(out, kindImage, b.X+border, b.Y+border, math.Max(0, b.Width-2*border), math.Max(0, b.Height-2*border), radii[0], n.Num("rotation"), opacity, imageFitCode[fit], imageRenderingCode(n))
		out = append(out, make([]float64, 15)...)
		out = append(out, radii[1], radii[2], radii[3], 0, 0, 0, 0, float64(index+1))
	}

	paintImage := func(n *Node, b LayoutBox, opacity float64) {
		var outers, inners []*jsonv.Object
		for _, x := range shadowList(n) {
			if x.Bool("inner") {
				inners = append(inners, x)
			} else {
				outers = append(outers, x)
			}
		}
		if len(outers) > 1 {
			for _, sh := range slices.Backward(outers[1:]) {
				shadowItem(kindShadow, n, b, opacity, sh)
			}
		}
		if hasExplicitFills(n) {
			emitFillLayers(kindRect, n, b, opacity, 0)
		} else {
			emit(kindRect, n, b, opacity, true, "fill")
		}
		for _, sh := range slices.Backward(inners) {
			shadowItem(kindInner, n, b, opacity, sh)
		}
		imageItem(n, b, opacity)
		emit(kindRect, n, b, opacity, true, "stroke")
		outlineItem(n, b, opacity)
	}

	var blendRegions []aabb
	if !opts.Standalone {
		hasBlended := false
		for id := range boxes {
			if n := GetNode(doc, id); n != nil && n.Bool("visible") && nodeBlendMode(n) != "" {
				hasBlended = true
				break
			}
		}
		if hasBlended {
			var bClips []aabb
			var collectBlend func(id string, pivots []pivot, inBlend bool)
			collectBlend = func(id string, pivots []pivot, inBlend bool) {
				n := GetNode(doc, id)
				b, ok := boxes[id]
				if n == nil || n.Str("type") == "page" || !ok || !n.Bool("visible") || variantHidden(doc, n) {
					return
				}
				blended := inBlend || nodeBlendMode(n) != ""
				t := n.Str("type")
				if t == "group" {
					for _, c := range n.Strings("children") {
						collectBlend(c, pivots, blended)
					}
					return
				}
				rot := n.Num("rotation")
				originX, originY := b.X+b.Width/2, b.Y+b.Height/2
				visual := placedBox(coverage(doc, n, b), originX, originY, rot, pivots)
				clipped, inside := clipTo(visual, bClips)
				if blended && inside {
					blendRegions = append(blendRegions, clipped)
				}
				if t == "frame" {
					bleed := 0.0
					if n.Bool("clip") && !ovalFrame(n) {
						bleed = outlineBleed(doc, n, ModeOf(doc, n))
					}
					childPivots := pivots
					if rot != 0 {
						childPivots = append([]pivot{{originX, originY, rot * math.Pi / 180}}, pivots...)
					}
					if n.Bool("clip") {
						bClips = append(bClips, placedBox(aabb{b.X - bleed, b.Y - bleed, b.X + b.Width + bleed, b.Y + b.Height + bleed}, originX, originY, rot, pivots))
					}
					for _, c := range n.Strings("children") {
						collectBlend(c, childPivots, blended)
					}
					if n.Bool("clip") {
						bClips = bClips[:len(bClips)-1]
					}
				}
			}
			for _, id := range roots {
				collectBlend(id, nil, false)
			}
		}
	}

	var walk func(id string, parentOpacity float64, pivots []pivot, inBlend bool)
	walk = func(id string, parentOpacity float64, pivots []pivot, inBlend bool) {
		n := GetNode(doc, id)
		b, ok := boxes[id]
		if n == nil || n.Str("type") == "page" || !ok || !n.Bool("visible") || variantHidden(doc, n) {
			return
		}
		o := parentOpacity * n.Num("opacity")
		t := n.Str("type")
		blended := !opts.Standalone && (inBlend || nodeBlendMode(n) != "")
		if t == "group" {
			groupBlend := opts.Standalone && nodeBlendMode(n) != ""
			if groupBlend {
				pushBlend(blendModeCode[nodeBlendMode(n)])
			}
			for _, c := range n.Strings("children") {
				walk(c, o, pivots, blended)
			}
			if groupBlend {
				popLayer()
			}
			return
		}
		rot := n.Num("rotation")
		originX, originY := b.X+b.Width/2, b.Y+b.Height/2
		visual := placedBox(coverage(doc, n, b), originX, originY, rot, pivots)
		clipped, inside := clipTo(visual, clips)
		blocked := false
		if inside {
			for _, r := range regions {
				if overlaps(clipped, r) {
					blocked = true
					break
				}
			}
			if !blocked {
				for _, r := range blendRegions {
					if overlaps(clipped, r) {
						blocked = true
						break
					}
				}
			}
		}
		off := (t == "text" && opts.NoText) || opts.Hidden[id]
		paintable := !blended && WASMPaintable(doc, n)
		if opts.Standalone {
			paintable, blocked = StandaloneRuleWith(doc, n, opts.Fonts) == nil, false
		}
		onWASM := !off && paintable && inside && !blocked
		if isDisplayShape(n) {
			if onWASM {
				painted[id] = true
			} else {
				domPainted[id] = true
			}
		} else if t == "text" && onWASM {
			painted[id] = true
		}
		if !onWASM && o > 0 && coversArea(doc, n) && inside {
			regions = append(regions, clipped)
		}
		childPivots := pivots
		if rot != 0 {
			childPivots = append([]pivot{{originX, originY, rot * math.Pi / 180}}, pivots...)
		}
		pushBlendNode := opts.Standalone && nodeBlendMode(n) != ""
		if pushBlendNode {
			pushBlend(blendModeCode[nodeBlendMode(n)])
		}
		blur := 0.0
		var colorFx [6]float64
		hasColorFx := false
		if onWASM {
			blur = layerBlur(doc, n)
			colorFx, hasColorFx = colorFilterTuple(n.Obj("filter"))
		}
		pushFilter := blur > 0 || hasColorFx
		if pushFilter {
			item := make([]float64, DisplayStride)
			item[0], item[19] = kindFilter, blur
			if hasColorFx {
				item[12] = 1
				for k, v := range colorFx {
					item[13+k] = v
				}
			}
			out = append(out, item...)
		}
		pb := snapBox(b, rot)
		if onWASM && isDisplayShape(n) {
			if bd := backdropBlur(doc, n); bd > 0 {
				emit(kindBackdrop, n, pb, o, false, "all")
				out[len(out)-DisplayStride+19] = bd
			}
		}
		switch t {
		case "frame":
			clip := n.Bool("clip") && !ovalFrame(n)
			bleed := 0.0
			if clip {
				bleed = outlineBleed(doc, n, ModeOf(doc, n))
			}
			switch {
			case clip && bleed > 0:
				if onWASM {
					paintShape(kindRect, n, pb, o)
				}
				cb := LayoutBox{X: pb.X - bleed, Y: pb.Y - bleed, Width: pb.Width + bleed*2, Height: pb.Height + bleed*2}
				emit(kindPushClip, n, cb, o, false, "all")
				base := len(out) - DisplayStride
				for _, idx := range []int{5, 25, 26, 27} {
					if out[base+idx] > 0 {
						out[base+idx] += bleed
					}
				}
				out[base+12] = 0
			case clip && onWASM:
				paintShape(kindPushClip, n, pb, o)
			case clip:
				emit(kindPushClip, n, pb, o, false, "all")
			case onWASM:
				paintShape(kindRect, n, pb, o)
			}
			if n.Bool("clip") {
				clips = append(clips, placedBox(aabb{b.X - bleed, b.Y - bleed, b.X + b.Width + bleed, b.Y + b.Height + bleed}, originX, originY, rot, pivots))
			}
			for _, c := range n.Strings("children") {
				walk(c, o, childPivots, blended)
			}
			if n.Bool("clip") {
				clips = clips[:len(clips)-1]
			}
			if clip {
				out = append(out, kindPopClip)
				out = append(out, make([]float64, DisplayStride-1)...)
			}
			if onWASM {
				outlineItem(n, pb, o)
			}
		case "rect":
			if onWASM {
				paintShape(kindRect, n, pb, o)
				outlineItem(n, pb, o)
			}
		case "ellipse":
			if onWASM {
				paintShape(kindEllipse, n, pb, o)
				outlineItem(n, pb, o)
			}
		case "path":
			if onWASM {
				vb := []float64{0, 0, 0, 0}
				if arr := n.Arr("viewBox"); len(arr) == 4 {
					for i, v := range arr {
						vb[i], _ = v.(float64)
					}
				}
				par := ""
				if n.Str("preserveAspectRatio") == "none" {
					par = " none"
				}
				paths = append(paths, numList(vb)+" "+n.Str("fillRule")+" "+n.Str("strokeCap")+" "+n.Str("strokeJoin")+par+"|"+spaceRunRe.ReplaceAllString(n.Str("d"), " "))
				pathBox := b
				pathBox.X, pathBox.Y = math.Floor(b.X*scale+0.5)/scale, math.Floor(b.Y*scale+0.5)/scale
				pIdx := len(paths) - 1
				if hasExplicitFills(n) {
					emitFillLayers(kindPath, n, pathBox, o, pIdx)
					emit(kindPath, n, pathBox, o, true, "stroke")
					out[len(out)-DisplayStride+5] = float64(pIdx)
				} else {
					emit(kindPath, n, pathBox, o, true, "all")
					out[len(out)-DisplayStride+5] = float64(pIdx)
				}
			}
		case "image", "sprite":
			if onWASM {
				paintImage(n, pb, o)
			}
		case "embed":
			if onWASM {
				if poster := ResolveAsset(doc, n.Str("poster")); poster != "" && rasterSrcRe.MatchString(poster) {
					paintImage(n, pb, o)
				} else {
					paintShape(kindRect, n, pb, o)
					outlineItem(n, pb, o)
				}
			}
		case "text":
			if onWASM {
				if boxPainted(n) {
					paintShape(kindRect, n, pb, o)
				}
				color, ok := fieldColor(doc, n, "color", ModeOf(doc, n))
				if shaped := shaper.shapedRunOf(doc, n, b.Width, scale, opts.Fonts); shaped != nil {
					if shaped.Missing > 0 {
						missingGlyphs = append(missingGlyphs, id)
					}
					if len(shaped.Lines) > 0 && ok && color[3] > 0 {
						texts = append(texts, encodeShapedRun(shaped, fontIndex))
						out = append(out, kindText, b.X, b.Y, b.Width, b.Height, float64(len(texts)-1), n.Num("rotation"), o, color[0], color[1], color[2], color[3])
						out = append(out, make([]float64, DisplayStride-12)...)
					}
					outlineItem(n, pb, o)
					break
				}
				run := textGlyphRunOf(doc, n, b.Width, scale, opts.GeometricText)
				if run != nil && len(run.Lines) > 0 && ok && color[3] > 0 {
					var line strings.Builder
					line.WriteString(strconv.Itoa(run.Weight) + " " + jsonv.FormatNumber(run.FontSize))
					for _, l := range run.Lines {
						baseline := l.Baseline
						if opts.GeometricText {
							if n.Num("rotation") != 0 {
								baseline = math.Floor(baseline + 0.5)
							} else {
								baseline = math.Floor(b.Y+baseline+0.5) - b.Y
							}
							baseline = math.Floor(baseline*1e6+0.5) / 1e6
						}
						line.WriteString("|" + numList(append([]float64{baseline}, l.Glyphs...)))
					}
					texts = append(texts, line.String())
					out = append(out, kindText, b.X, b.Y, b.Width, b.Height, float64(len(texts)-1), n.Num("rotation"), o, color[0], color[1], color[2], color[3])
					out = append(out, make([]float64, DisplayStride-12)...)
				}
				outlineItem(n, pb, o)
			}
		}
		if pushFilter {
			popLayer()
		}
		if pushBlendNode {
			popLayer()
		}
	}
	if opts.Backdrop != nil {
		bb := snapBox(opts.BackdropBox, 0)
		if hasExplicitFills(opts.Backdrop) {
			emitFillLayers(kindRect, opts.Backdrop, bb, 1, 0)
		} else {
			emit(kindRect, opts.Backdrop, bb, 1, true, "fill")
		}
	}
	for _, id := range roots {
		walk(id, 1, nil, false)
	}
	data := make([]float32, len(out))
	for i, v := range out {
		data[i] = float32(v)
	}
	return DisplayList{data, strings.Join(paths, "\n"), strings.Join(texts, "\n"), strings.Join(gradients, "\n"), images, fontIDs, missingGlyphs, len(out) / DisplayStride, painted, domPainted}
}

type GlyphLine struct {
	Baseline float64
	Glyphs   []float64
}

type GlyphRun struct {
	Weight   int
	FontSize float64
	Lines    []GlyphLine
}

func TextGlyphRunOf(doc *Document, n *Node, boxWidth, scale float64) *GlyphRun {
	return textGlyphRunOf(doc, n, boxWidth, scale, false)
}

func textGlyphRunOf(doc *Document, n *Node, boxWidth, scale float64, geometric bool) *GlyphRun {
	if scale <= 0 {
		scale = 1
	}
	mode := ModeOf(doc, n)
	fsRaw, _ := n.Get("fontSize")
	fontSize := 16.0
	switch v := ResolveValue(doc, fsRaw, mode).(type) {
	case float64:
		fontSize = v
	case string:
		if f, err := parseFloat(v); err == nil && f != 0 {
			fontSize = f
		}
	}
	fontWeight := 400.0
	fwRaw, _ := n.Get("fontWeight")
	if v, ok := ResolveValue(doc, fwRaw, mode).(float64); ok {
		fontWeight = v
	}
	ffRaw, _ := n.Get("fontFamily")
	face := TextFaceFor(ResolvedFontFamily(doc, ffRaw, mode), fontWeight)
	if face.kind != "inter" {
		return nil
	}
	lhRaw, _ := n.Get("lineHeight")
	var lineHeight float64
	if lhRaw == "auto" {
		lineHeight = AutoLineHeight
	} else {
		var ok bool
		lineHeight, ok = ResolveLength(doc, lhRaw, mode)
		if !ok {
			lineHeight = 1.4
		}
	}
	lsRaw, _ := n.Get("letterSpacing")
	letterSpacing, _ := ResolveLength(doc, lsRaw, mode)
	style := TextStyleAt{Face: face, FontSize: fontSize}
	w, _ := n.Get("width")
	hug := w == "hug"
	_, lines := BreakLines(n.Str("text"), func(int) TextStyleAt { return style }, letterSpacing, boxWidth, !hug, fontSize, true)
	s := scale
	if geometric {
		s = 1
	}
	roundedAscent := math.Floor(InterAscent*fontSize*s+0.5) / s
	content := roundedAscent + math.Floor(InterDescent*fontSize*s+0.5)/s
	ascent := roundedAscent
	if geometric {
		ascent = content - math.Ceil(InterDescent*fontSize)
	}
	run := &GlyphRun{Weight: MatchInterWeight(fontWeight), FontSize: fontSize}
	top := 0.0
	for _, line := range lines {
		lh := math.Floor(line.MaxSize*lineHeight*s*64+1e-6) / (s * 64)
		baseline := top + math.Floor((lh-content)/2*s+1e-6)/s + ascent
		offset := 0.0
		switch n.Str("textAlign") {
		case "center":
			offset = (boxWidth - line.Width) / 2
		case "right":
			offset = boxWidth - line.Width
		}
		placed := make([]float64, 0, len(line.Glyphs))
		for i := 0; i+1 < len(line.Glyphs); i += 2 {
			placed = append(placed, line.Glyphs[i], Round4(line.Glyphs[i+1]+offset))
		}
		if len(placed) > 0 {
			run.Lines = append(run.Lines, GlyphLine{Round4(baseline), placed})
		}
		top += lh
	}
	return run
}

var strokePositionCode = map[string]float64{"inside": 0, "center": 1, "outside": 2}

func snapBorderWidth(w, scale float64) float64 {
	switch {
	case w <= 0:
		return 0
	case w*scale < 1:
		return 1 / scale
	}
	return math.Floor(w*scale+1e-6) / scale
}

func snapOutlineOffset(o, scale float64) float64 {
	switch {
	case o > 0:
		return snapBorderWidth(o, scale)
	case o < 0:
		return -snapBorderWidth(-o, scale)
	}
	return 0
}

func borderDash(w, scale float64) (float64, float64) {
	if math.Floor(w*scale+0.5) >= 3 {
		return w * 2, w
	}
	return w * 3, w * 2
}

func strokePlace(pos string, sw, scale float64) float64 {
	if pos != "center" || sw <= 0 {
		return strokePositionCode[pos]
	}
	inset := -snapOutlineOffset(-sw/2, scale) - sw/2
	return 1 - 2*inset/sw
}

func displayExtras(doc *Document, n *Node, sw, rawSw float64, mode string, scale float64) []float64 {
	out := []float64{-1, -1, -1, 0, 0, 0, 0}
	sharp := true
	t := n.Str("type")
	if t == "frame" || t == "rect" || imageLike(t) {
		if r, _ := n.Get("radius"); r != nil {
			if _, isArr := r.([]any); isArr {
				c := ResolveCorners(doc, r, mode)
				out[0], out[1], out[2] = c[1], c[2], c[3]
				sharp = c[0] <= 0 && c[1] <= 0 && c[2] <= 0 && c[3] <= 0
			} else if v, _ := ResolveLength(doc, r, mode); v > 0 {
				sharp = false
			}
		}
	} else if t == "ellipse" || t == "path" {
		sharp = false
	} else if r, _ := n.Get("radius"); r != nil {
		if v, _ := ResolveLength(doc, r, mode); v > 0 {
			sharp = false
		}
	}
	st := n.Obj("stroke")
	if st != nil {
		if t == "path" {
			out[3] = strokePositionCode["center"]
		} else {
			out[3] = strokePlace(StrokePositionOf(n), sw, scale)
		}
	}
	if sw > 0 && st != nil {
		switch StrokeStyleOf(st) {
		case "dashed":
			if t == "path" {
				out[4], out[5] = sw*3, sw*2.5
			} else if sharp {
				out[4], out[5] = borderDash(sw, scale)
			} else {
				out[4], out[5] = borderDash(rawSw, scale)
			}
		case "dotted":
			if t == "path" {
				out[4], out[5], out[6] = sw, sw*1.5, 1
			} else {
				out[4], out[5], out[6] = rawSw, rawSw, 1
			}
		}
	}
	return out
}
