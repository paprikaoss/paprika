package core

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const AutoLineHeight = 1.2

func FontAxesCSS(axes *jsonv.Object) string {
	if axes == nil {
		return ""
	}
	keys := axes.Keys()
	if len(keys) == 0 {
		return ""
	}
	sorted := make([]string, len(keys))
	copy(sorted, keys)
	sort.Strings(sorted)
	parts := make([]string, 0, len(sorted))
	for _, k := range sorted {
		v, ok := axes.Get(k)
		if !ok {
			continue
		}
		if f, isNum := v.(float64); isNum {
			parts = append(parts, `"`+k+`" `+jsonv.FormatNumber(f))
		}
	}
	return strings.Join(parts, ", ")
}

func FontFeaturesCSS(features *jsonv.Object) string {
	if features == nil {
		return ""
	}
	keys := features.Keys()
	if len(keys) == 0 {
		return ""
	}
	sorted := make([]string, len(keys))
	copy(sorted, keys)
	sort.Strings(sorted)
	parts := make([]string, 0, len(sorted))
	for _, k := range sorted {
		v, ok := features.Get(k)
		if !ok {
			continue
		}
		switch tv := v.(type) {
		case bool:
			if tv {
				parts = append(parts, `"`+k+`" 1`)
			} else {
				parts = append(parts, `"`+k+`" 0`)
			}
		case float64:
			parts = append(parts, `"`+k+`" `+jsonv.FormatNumber(tv))
		case int:
			parts = append(parts, `"`+k+`" `+strconv.Itoa(tv))
		}
	}
	return strings.Join(parts, ", ")
}

type CSS = jsonv.Object

func StrokeStyleOf(stroke *jsonv.Object) string {
	if stroke == nil {
		return "solid"
	}
	if s := stroke.Str("style"); s != "" {
		return s
	}
	return "solid"
}

func StrokePositionOf(node *Node) string {
	if st := node.Obj("stroke"); st != nil {
		if p := st.Str("position"); p != "" {
			return p
		}
	}
	if node.Str("type") == "path" {
		return "center"
	}
	return "inside"
}

func strokeDashValue(doc *Document, raw any, vars bool, width float64, style string) string {
	if ref, ok := lengthVar(doc, raw, vars); ok {
		switch style {
		case "dashed":
			return "calc(" + ref + " * 3) calc(" + ref + " * 2.5)"
		case "dotted":
			return "calc(" + ref + " * 1) calc(" + ref + " * 1.5)"
		default:
			return ""
		}
	}
	return StrokeDasharray(width, style)
}

func StrokeDasharray(width float64, style string) string {
	switch style {
	case "dashed":
		return jsonv.FormatNumber(round2(width*3)) + " " + jsonv.FormatNumber(round2(width*2.5))
	case "dotted":
		return jsonv.FormatNumber(round2(width)) + " " + jsonv.FormatNumber(round2(width*1.5))
	default:
		return ""
	}
}

func ModeOf(doc *Document, node *Node) string {
	for n, depth := node, 0; n != nil && depth < 1000; n, depth = parentOf(doc, n), depth+1 {
		if t := n.Str("type"); (t == "frame" || t == "page") && n.Str("mode") != "" {
			return n.Str("mode")
		}
	}
	return ""
}

func TokenValue(doc *Document, name, mode string) (any, bool) {
	if mode != "" {
		if modes := Modes(doc); modes != nil {
			if m := modes.Obj(mode); m != nil {
				if v, ok := m.Get(name); ok {
					return v, true
				}
			}
		}
	}
	return Tokens(doc).Get(name)
}

func resolveValueAt(doc *Document, v any, mode string, depth int) any {
	cur := v
	hops := depth
	for ; hops < 8; hops++ {
		s, ok := cur.(string)
		if !ok || !strings.HasPrefix(s, "$") {
			break
		}
		next, has := TokenValue(doc, s[1:], mode)
		if !has {
			return cur
		}
		cur = next
	}
	if s, ok := cur.(string); ok && hops < 8 {
		if IsCalcExpr(s) {
			if evaluated, ok := EvalCalcExpr(s, func(name string) (float64, bool) {
				r := resolveValueAt(doc, "$"+name, mode, hops+1)
				n, ok := r.(float64)
				if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
					return 0, false
				}
				return n, true
			}); ok {
				return evaluated
			}
		} else if IsColorMixExpr(s) && strings.Contains(s, "$") {
			if expanded, ok := ExpandColorMixRefs(s, func(name string) (string, bool) {
				r := resolveValueAt(doc, "$"+name, mode, hops+1)
				str, ok := r.(string)
				if !ok || strings.HasPrefix(str, "$") {
					return "", false
				}
				return str, true
			}); ok {
				return expanded
			}
		}
	}
	return cur
}

func ResolveValue(doc *Document, v any, mode string) any {
	return resolveValueAt(doc, v, mode, 0)
}

func CSSVarName(token string) string {
	return "--" + strings.NewReplacer(`\`, `\\`, ".", `\.`).Replace(token)
}

func isKnownToken(doc *Document, name string) bool {
	if Tokens(doc).Has(name) {
		return true
	}
	if modes := Modes(doc); modes != nil {
		for _, k := range modes.Keys() {
			if modes.Obj(k).Has(name) {
				return true
			}
		}
	}
	return false
}

func ResolveLength(doc *Document, v any, mode string) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case string:
		r := ResolveValue(doc, t, mode)
		if f, ok := r.(float64); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
			return f, true
		}
	}
	return 0, false
}

func lengthVar(doc *Document, v any, vars bool) (string, bool) {
	s, ok := v.(string)
	if vars && ok && strings.HasPrefix(s, "$") && isKnownToken(doc, s[1:]) {
		return "var(" + CSSVarName(s[1:]) + ")", true
	}
	return "", false
}

func cssLen(doc *Document, v any, mode string, vars bool) string {
	if ref, ok := lengthVar(doc, v, vars); ok {
		return ref
	}
	if n, ok := ResolveLength(doc, v, mode); ok {
		return px(n)
	}
	if s, ok := v.(string); ok {
		return s
	}
	return px(0)
}

func cssNum(doc *Document, v any, mode string, vars bool) any {
	if s, ok := v.(string); ok && vars && strings.HasPrefix(s, "$") && isKnownToken(doc, s[1:]) && TokenTypeOf(doc, s[1:]) == "lineHeight" {
		return "var(" + CSSVarName(s[1:]) + ")"
	}
	if ref, ok := lengthVar(doc, v, vars); ok {
		return "calc(" + ref + " / 1px)"
	}
	if n, ok := ResolveLength(doc, v, mode); ok {
		return n
	}
	if s, ok := v.(string); ok {
		return s
	}
	return 0.0
}

func strokeWidthAttr(doc *Document, v any, vars bool, resolved float64) any {
	if ref, ok := lengthVar(doc, v, vars); ok {
		return ref
	}
	return resolved
}

func paintValue(doc *Document, v any, mode string, vars bool) any {
	if s, ok := v.(string); vars && ok && strings.HasPrefix(s, "$") && isKnownToken(doc, s[1:]) {
		return "var(" + CSSVarName(s[1:]) + ")"
	}
	resolved := ResolveValue(doc, v, mode)
	if s, ok := resolved.(string); ok {
		return cssVarValue(s)
	}
	return resolved
}

func cssVarValue(v string) string {
	var b strings.Builder
	for _, c := range v {
		switch c {
		case '<', '>', '{', '}', ';', '\\':
			fmt.Fprintf(&b, "\\%x ", c)
		default:
			b.WriteRune(c)
		}
	}
	return b.String()
}

func tokenDecls(doc *Document, tokens *jsonv.Object) string {
	parts := make([]string, 0, tokens.Len())
	for _, k := range tokens.Keys() {
		v, _ := tokens.Get(k)
		var value string
		switch t := v.(type) {
		case float64:
			kind := ""
			if meta := TokenMeta(doc); meta != nil {
				if m := meta.Obj(k); m != nil {
					kind = m.Str("type")
				}
			}
			if kind == "fontWeight" || kind == "lineHeight" {
				value = jsonv.FormatNumber(round2(t))
			} else {
				value = px(t)
			}
		case string:
			if strings.HasPrefix(t, "$") && isKnownToken(doc, t[1:]) {
				value = "var(" + CSSVarName(t[1:]) + ")"
			} else if tokenMetaType(doc, k) == "shadow" {
				value = shadowTokenCSS(doc, t)
			} else if IsCalcExpr(t) {
				kind := tokenMetaType(doc, k)
				if css, ok := CalcToCSSVars(t, CSSVarName, func(name string) bool { return isKnownToken(doc, name) }, kind != "fontWeight" && kind != "lineHeight"); ok {
					value = css
				} else {
					value = cssVarValue(t)
				}
			} else if IsColorMixExpr(t) && strings.Contains(t, "$") {
				if css, ok := ColorMixToCSSVars(t, CSSVarName, func(name string) bool { return isKnownToken(doc, name) }); ok {
					value = css
				} else {
					value = cssVarValue(t)
				}
			} else {
				value = cssVarValue(t)
			}
		}
		parts = append(parts, CSSVarName(k)+":"+value)
	}
	return strings.Join(parts, ";")
}

func TokenStylesheet(doc *Document) string {
	var out strings.Builder
	out.WriteString(":root{" + tokenDecls(doc, Tokens(doc)) + "}")
	if modes := Modes(doc); modes != nil {
		for _, k := range modes.Keys() {
			out.WriteString(`[data-paprika-mode="` + k + `"]{` + tokenDecls(doc, modes.Obj(k)) + "}")
		}
	}
	return out.String()
}

func jsString(v any) string {
	switch t := v.(type) {
	case nil:
		return "null"
	case string:
		return t
	case float64:
		return jsonv.FormatNumber(t)
	case bool:
		if t {
			return "true"
		}
		return "false"
	}
	return "[object Object]"
}

func round2(n float64) float64 { return jsonv.Round(n*100) / 100 }

func px(n float64) string { return jsonv.FormatNumber(round2(n)) + "px" }

func paddingCSS(doc *Document, p any, mode string, vars bool) string {
	one := func(v any) string { return cssLen(doc, v, mode, vars) }
	if arr, ok := p.([]any); ok {
		parts := make([]string, len(arr))
		for i, v := range arr {
			parts[i] = one(v)
		}
		return strings.Join(parts, " ")
	}
	return one(p)
}

func ResolveCorners(doc *Document, radius any, mode string) (out [4]float64) {
	if arr, ok := radius.([]any); ok {
		for i := 0; i < 4 && i < len(arr); i++ {
			if f, ok := ResolveLength(doc, arr[i], mode); ok {
				out[i] = f
			}
		}
		return
	}
	if f, ok := ResolveLength(doc, radius, mode); ok {
		return [4]float64{f, f, f, f}
	}
	return
}

func UsedCornerRadii(w, h float64, radii [4]float64) [4]float64 {
	for i := range radii {
		if radii[i] < 0 {
			radii[i] = 0
		}
	}
	fit := func(sum, limit float64) float64 {
		if sum > limit && limit > 0 {
			return limit / sum
		}
		return 1
	}
	factor := math.Min(math.Min(fit(radii[0]+radii[1], w), fit(radii[3]+radii[2], w)), math.Min(fit(radii[0]+radii[3], h), fit(radii[1]+radii[2], h)))
	for i := range radii {
		radii[i] *= factor
	}
	return radii
}

func radiusCSS(doc *Document, radius any, mode string, vars bool) (string, bool) {
	if arr, ok := radius.([]any); ok {
		parts := make([]string, len(arr))
		nonzero := false
		for i, v := range arr {
			parts[i] = cssLen(doc, v, mode, vars)
			if parts[i] != "0px" {
				nonzero = true
			}
		}
		if !nonzero {
			return "", false
		}
		return strings.Join(parts, " "), true
	}
	if f, isNum := radius.(float64); isNum && f == 0 {
		return "", false
	}
	return cssLen(doc, radius, mode, vars), true
}

func sizeProps(css *CSS, axis string, size any, parentMode string) {
	if n, ok := size.(float64); ok {
		css.Set(axis, px(n))
		css.Set("flexShrink", 0.0)
		return
	}
	if size == "hug" {
		css.Set(axis, "max-content")
		return
	}
	if parentMode == "grid" {
		if axis == "width" {
			css.Set("justifySelf", "stretch")
		} else {
			css.Set("alignSelf", "stretch")
		}
		return
	}
	if parentMode == "row" || parentMode == "column" {
		main := (parentMode == "row" && axis == "width") || (parentMode == "column" && axis == "height")
		if main {
			css.Set("flex", "1 1 0")
			if axis == "width" {
				css.Set("minWidth", 0.0)
			} else {
				css.Set("minHeight", 0.0)
			}
		} else {
			css.Set("alignSelf", "stretch")
		}
		return
	}
	css.Set(axis, "100%")
}

var (
	justifyMap = map[string]string{"start": "flex-start", "center": "center", "end": "flex-end", "between": "space-between"}
	alignMap   = map[string]string{"start": "flex-start", "center": "center", "end": "flex-end", "stretch": "stretch"}
)

var gridJustifyMap = map[string]string{"start": "start", "center": "center", "end": "end", "between": "space-between"}

func gridAreaCSS(p *jsonv.Object) string {
	if p == nil {
		return ""
	}
	start, hasStart := p.Get("start")
	span, hasSpan := p.Get("span")
	switch {
	case !hasStart && !hasSpan:
		return ""
	case !hasStart:
		return "span " + jsonv.FormatNumber(span.(float64))
	case !hasSpan || span.(float64) == 1:
		return jsonv.FormatNumber(start.(float64))
	}
	return jsonv.FormatNumber(start.(float64)) + " / span " + jsonv.FormatNumber(span.(float64))
}

func gridTrackCSS(doc *Document, v any, mode string, vars bool) string {
	if s, ok := v.(string); ok {
		if s == "hug" {
			return "auto"
		}
		if !strings.HasPrefix(s, "$") {
			return "minmax(0, " + s + ")"
		}
	}
	return cssLen(doc, v, mode, vars)
}

func gridCSS(css *CSS, doc *Document, l *jsonv.Object, mode string, vars, visible bool) {
	if visible {
		css.Set("display", "grid")
	} else {
		css.Set("display", "none")
	}
	tracks := func(key string, fallback []any) (string, bool) {
		v, ok := l.Get(key)
		list, _ := v.([]any)
		if !ok {
			if fallback == nil {
				return "", false
			}
			list = fallback
		}
		parts := make([]string, len(list))
		for i, t := range list {
			parts[i] = gridTrackCSS(doc, t, mode, vars)
		}
		return strings.Join(parts, " "), true
	}
	cols, _ := tracks("columns", []any{"1fr"})
	css.Set("gridTemplateColumns", cols)
	if rows, ok := tracks("rows", nil); ok {
		css.Set("gridTemplateRows", rows)
	}
	gap, _ := l.Get("gap")
	css.Set("gap", cssLen(doc, gap, mode, vars))
	if v, ok := l.Get("columnGap"); ok {
		css.Set("columnGap", cssLen(doc, v, mode, vars))
	}
	if v, ok := l.Get("rowGap"); ok {
		css.Set("rowGap", cssLen(doc, v, mode, vars))
	}
	pad, _ := l.Get("padding")
	css.Set("padding", paddingCSS(doc, pad, mode, vars))
	css.Set("justifyItems", l.Str("align"))
	css.Set("alignItems", l.Str("align"))
	css.Set("justifyContent", gridJustifyMap[l.Str("justify")])
	css.Set("alignContent", "start")
}

func parentOf(doc *Document, n *Node) *Node {
	pid, ok := ParentID(n)
	if !ok || pid == "" {
		return nil
	}
	return GetNode(doc, pid)
}

func NodeStyle(doc *Document, node *Node, asRoot bool) *CSS {
	return NodeStyleVars(doc, node, asRoot, false)
}

func Has3DTransform(node *Node) bool {
	if node == nil {
		return false
	}
	return node.Num("rotateX") != 0 || node.Num("rotateY") != 0 || node.Num("translateZ") != 0
}

func Has3DSpace(node *Node) bool {
	return node != nil && node.Str("type") == "frame" && (node.Num("perspective") > 0 || node.Str("transformStyle") == "preserve-3d")
}

func NodeTransformCSS(node *Node) string {
	if node == nil {
		return ""
	}
	var parts []string
	if tz := node.Num("translateZ"); tz != 0 {
		parts = append(parts, "translateZ("+jsonv.FormatNumber(round2(tz))+"px)")
	}
	if rx := node.Num("rotateX"); rx != 0 {
		parts = append(parts, "rotateX("+jsonv.FormatNumber(round2(rx))+"deg)")
	}
	if ry := node.Num("rotateY"); ry != 0 {
		parts = append(parts, "rotateY("+jsonv.FormatNumber(round2(ry))+"deg)")
	}
	if r := node.Num("rotation"); r != 0 {
		parts = append(parts, "rotate("+jsonv.FormatNumber(round2(r))+"deg)")
	}
	return strings.Join(parts, " ")
}

func backfaceHidden(node *Node) bool {
	v, ok := node.Get("backfaceVisible")
	if !ok {
		return false
	}
	b, isBool := v.(bool)
	return isBool && !b
}

func NodeStyleVars(doc *Document, node *Node, asRoot, vars bool) *CSS {
	return nodeStyleInternal(doc, node, asRoot, vars, false)
}

func nodeStyleInternal(doc *Document, rawNode *Node, asRoot, vars, responsiveBase bool) *CSS {
	node := rawNode
	if !responsiveBase {
		node = ResolveResponsiveNode(doc, rawNode)
	}
	vis := node.Bool("visible") && !variantHidden(doc, node)
	if t := node.Str("type"); t == "page" || t == "sprite_layer" {
		return jsonv.NewObject()
	}
	themeMode := ModeOf(doc, node)
	paint := func(v any) any { return paintValue(doc, v, themeMode, vars) }
	parent := parentOf(doc, node)
	if parent != nil && !responsiveBase {
		parent = ResolveResponsiveNode(doc, parent)
	}
	parentMode := ""
	if parent != nil && parent.Str("type") == "frame" {
		if l := parent.Obj("layout"); l != nil && l.Str("mode") != "none" {
			parentMode = l.Str("mode")
		}
	}
	absoluteChild := parentMode != "" && !asRoot && node.Str("layoutPositioning") == "absolute"
	css := jsonv.NewObject("boxSizing", "border-box")
	autoRoot := false
	if asRoot && node.Str("type") != "connector" {
		rw, _ := node.Get("width")
		rh, _ := node.Get("height")
		_, wNum := rw.(float64)
		_, hNum := rh.(float64)
		autoRoot = !wNum || !hNum
	}
	if (parentMode != "" && !asRoot && node.Str("type") != "connector" && !absoluteChild) || autoRoot {
		css.Set("position", "relative")
	} else {
		css.Set("position", "absolute")
		x, y := node.Num("x"), node.Num("y")
		if asRoot {
			x, y = 0, 0
		}
		css.Set("left", px(x))
		css.Set("top", px(y))
	}
	mode := parentMode
	if asRoot || absoluteChild {
		mode = ""
	}
	w, _ := node.Get("width")
	h, _ := node.Get("height")
	sizeProps(css, "width", w, mode)
	sizeProps(css, "height", h, mode)
	if mode == "grid" {
		if col := gridAreaCSS(node.Obj("gridColumn")); col != "" {
			css.Set("gridColumn", col)
		}
		if row := gridAreaCSS(node.Obj("gridRow")); row != "" {
			css.Set("gridRow", row)
		}
	}
	if g := node.Num("layoutGrow"); (mode == "row" || mode == "column") && g != 0 {
		mainSize := h
		if mode == "row" {
			mainSize = w
		}
		if mainSize != "fill" {
			css.Set("flexGrow", g)
		}
	}

	if node.Str("type") == "group" {
		if o := node.Num("opacity"); o != 1 {
			css.Set("opacity", o)
		}
		if bm := nodeBlendMode(node); bm != "" {
			css.Set("mixBlendMode", bm)
		}
		if !vis {
			css.Set("display", "none")
		}
		return css
	}
	if node.Str("type") == "connector" {
		if o := node.Num("opacity"); o != 1 {
			css.Set("opacity", o)
		}
		if bm := nodeBlendMode(node); bm != "" {
			css.Set("mixBlendMode", bm)
		}
		css.Set("overflow", "visible")
		if vis {
			css.Set("display", "block")
		} else {
			css.Set("display", "none")
		}
		return css
	}
	if tr := NodeTransformCSS(node); tr != "" {
		css.Set("transform", tr)
	}
	if backfaceHidden(node) {
		css.Set("backfaceVisibility", "hidden")
	}
	if o := node.Num("opacity"); o != 1 {
		css.Set("opacity", o)
	}
	if bm := nodeBlendMode(node); bm != "" {
		css.Set("mixBlendMode", bm)
	}
	if t := node.Str("type"); (t == "frame" || t == "text") && node.Str("href") != "" {
		css.Set("cursor", "pointer")
		css.Set("textDecoration", "none")
		if t == "frame" {
			css.Set("color", "inherit")
		}
	}
	visible := vis
	if !visible {
		css.Set("display", "none")
	}
	typ := node.Str("type")
	if typ == "path" {
		css.Set("overflow", "visible")
		if visible {
			css.Set("display", "block")
		} else {
			css.Set("display", "none")
		}
		applyShapeEffects(css, doc, node, themeMode, vars, paint)
		return css
	}
	if typ == "shape" {
		if visible {
			css.Set("display", "flex")
		} else {
			css.Set("display", "none")
		}
		if node.Str("shape") == "note" {
			css.Set("alignItems", "flex-start")
		} else {
			css.Set("alignItems", "center")
		}
		css.Set("justifyContent", "center")
		pv, ph := ShapePadding(node)
		css.Set("padding", px(pv)+" "+px(ph))
		applyShapeEffects(css, doc, node, themeMode, vars, paint)
		textCSS(css, doc, node, themeMode, vars, paint)
		return css
	}
	if cp := ContourPathOf(node); cp != nil {
		if paintSVG, _ := ContourMarkup(doc, node, cp, ""); paintSVG != "" {
			css.Set("backgroundImage", contourURL(paintSVG, cp))
			css.Set("backgroundSize", "100% 100%")
			css.Set("backgroundRepeat", "no-repeat")
		}
	} else {
		paintBox(css, doc, node, themeMode, vars, paint)
	}
	applyOutline(css, doc, node, themeMode, vars, paint)
	applyLayerFilter(css, doc, node, themeMode, vars)
	applyBackdrop(css, doc, node, themeMode, vars)

	switch typ {
	case "frame":
		if p := node.Num("perspective"); p > 0 {
			css.Set("perspective", px(round2(p)))
		}
		if node.Str("transformStyle") == "preserve-3d" {
			css.Set("transformStyle", "preserve-3d")
		}
		if node.Bool("clip") {
			if bleed := outlineBleed(doc, node, themeMode); bleed > 0 {
				css.Set("overflow", "clip")
				css.Set("overflowClipMargin", jsString(bleed)+"px")
			} else {
				css.Set("overflow", "hidden")
			}
			if cp := ContourPathOf(node); cp != nil {
				_, mask := ContourMarkup(doc, node, cp, "")
				css.Set("maskImage", contourURL(mask, cp))
				css.Set("maskSize", "100% 100%")
				css.Set("maskRepeat", "no-repeat")
			}
		}
		if cn := node.Str("containerName"); cn != "" || len(node.Arr("responsive")) > 0 {
			css.Set("containerType", "inline-size")
			if cn != "" {
				css.Set("containerName", cn)
			}
		}
		if l := node.Obj("layout"); l != nil && l.Str("mode") == "grid" {
			gridCSS(css, doc, l, themeMode, vars, visible)
		} else if l != nil && l.Str("mode") != "none" {
			if visible {
				css.Set("display", "flex")
			} else {
				css.Set("display", "none")
			}
			css.Set("flexDirection", l.Str("mode"))
			gap, _ := l.Get("gap")
			css.Set("gap", cssLen(doc, gap, themeMode, vars))
			pad, _ := l.Get("padding")
			css.Set("padding", paddingCSS(doc, pad, themeMode, vars))
			css.Set("alignItems", alignMap[l.Str("align")])
			css.Set("justifyContent", justifyMap[l.Str("justify")])
			if l.Bool("wrap") {
				css.Set("flexWrap", "wrap")
			}
		}
	case "text":
		textCSS(css, doc, node, themeMode, vars, paint)
		css.Set("margin", 0.0)
	case "image":
		css.Set("objectFit", node.Str("fit"))
		if node.Str("rendering") == "pixelated" {
			css.Set("imageRendering", "pixelated")
		}
		if visible {
			css.Set("display", "block")
		} else {
			css.Set("display", "none")
		}
	case "embed":
		css.Set("overflow", "hidden")
		if visible {
			css.Set("display", "block")
		} else {
			css.Set("display", "none")
		}
		if node.Str("kind") == "video" {
			css.Set("objectFit", node.Str("fit"))
		}
	case "sprite":
		css.Set("objectFit", "fill")
		css.Set("imageRendering", "pixelated")
		if visible {
			css.Set("display", "block")
		} else {
			css.Set("display", "none")
		}
	}
	return css
}

func shadowNodes(n *Node) []*jsonv.Object {
	if n == nil {
		return nil
	}
	if s := n.Obj("shadow"); s != nil {
		return []*jsonv.Object{s}
	}
	arr := n.Arr("shadow")
	out := make([]*jsonv.Object, 0, len(arr))
	for _, v := range arr {
		if o, ok := v.(*jsonv.Object); ok {
			out = append(out, o)
		}
	}
	return out
}

func shadowFilter(doc *Document, s *Node, mode string, vars bool, paint func(any) any) string {
	x, _ := s.Get("x")
	y, _ := s.Get("y")
	b, _ := s.Get("blur")
	return "drop-shadow(" + cssLen(doc, x, mode, vars) + " " + cssLen(doc, y, mode, vars) + " " + cssLen(doc, b, mode, vars) + " " + jsString(paint(s.Str("color"))) + ")"
}

func shadowBoxCSS(doc *Document, s *jsonv.Object, mode string, vars bool, paint func(any) any) string {
	x, _ := s.Get("x")
	y, _ := s.Get("y")
	b, _ := s.Get("blur")
	sp, _ := s.Get("spread")
	inset := ""
	if s.Bool("inner") {
		inset = "inset "
	}
	return inset + cssLen(doc, x, mode, vars) + " " + cssLen(doc, y, mode, vars) + " " + cssLen(doc, b, mode, vars) + " " + cssLen(doc, sp, mode, vars) + " " + jsString(paint(s.Str("color")))
}

func shadowBoxesCSS(doc *Document, node *Node, mode string, vars bool, paint func(any) any) string {
	parts := []string{}
	for _, s := range shadowsOf(doc, node, mode) {
		parts = append(parts, shadowBoxCSS(doc, s, mode, vars, paint))
	}
	return strings.Join(parts, ", ")
}

func effectNum(n float64) string { return jsonv.FormatNumber(round2(n)) }

func shaderFilterValues(f *jsonv.Object) (t, g, d int) {
	if f == nil {
		return 0, 0, 0
	}
	pct := func(key string) int {
		v, ok := f.Get(key)
		if !ok {
			return 0
		}
		n, ok := v.(float64)
		if !ok || n <= 0 {
			return 0
		}
		return int(math.Floor(clamp01(n)*100 + 0.5))
	}
	return pct("texture"), pct("glass"), pct("distortion")
}

func hasShaderFilter(f *jsonv.Object) bool {
	t, g, d := shaderFilterValues(f)
	return t > 0 || g > 0 || d > 0
}

func svgShaderFilterID(f *jsonv.Object) string {
	t, g, d := shaderFilterValues(f)
	if t <= 0 && g <= 0 && d <= 0 {
		return ""
	}
	return fmt.Sprintf("paprika-fx-t%d-g%d-d%d", t, g, d)
}

func shaderFilterPrimitives(f *jsonv.Object, sourceIn string) string {
	t, g, d := shaderFilterValues(f)
	if t <= 0 && g <= 0 && d <= 0 {
		return ""
	}
	var b strings.Builder
	cur := sourceIn
	if d > 0 {
		dv := float64(d) / 100
		bf := effectNum(0.012 + dv*0.028)
		sc := effectNum(dv * 48)
		b.WriteString(`<feTurbulence type="turbulence" baseFrequency="` + bf + `" numOctaves="2" seed="42" result="paprika-dist-n"/>`)
		b.WriteString(`<feDisplacementMap in="` + cur + `" in2="paprika-dist-n" scale="` + sc + `" xChannelSelector="R" yChannelSelector="B" result="paprika-dist-o"/>`)
		cur = "paprika-dist-o"
	}
	if g > 0 {
		gv := float64(g) / 100
		sd := effectNum(0.5 + gv*2.5)
		sc := effectNum(gv * 26)
		b.WriteString(`<feTurbulence type="turbulence" baseFrequency="0.025 0.08" numOctaves="2" seed="19" result="paprika-glass-n"/>`)
		b.WriteString(`<feGaussianBlur in="` + cur + `" stdDeviation="` + sd + `" result="paprika-glass-b"/>`)
		b.WriteString(`<feDisplacementMap in="paprika-glass-b" in2="paprika-glass-n" scale="` + sc + `" xChannelSelector="R" yChannelSelector="G" result="paprika-glass-o"/>`)
		cur = "paprika-glass-o"
	}
	if t > 0 {
		tv := float64(t) / 100
		ss := effectNum(0.4 + tv*2.4)
		b.WriteString(`<feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="7" result="paprika-tex-n"/>`)
		b.WriteString(`<feDiffuseLighting in="paprika-tex-n" surfaceScale="` + ss + `" lighting-color="#ffffff" result="paprika-tex-l"><feDistantLight azimuth="45" elevation="58"/></feDiffuseLighting>`)
		b.WriteString(`<feComposite in="paprika-tex-l" in2="SourceAlpha" operator="in" result="paprika-tex-m"/>`)
		b.WriteString(`<feBlend in="` + cur + `" in2="paprika-tex-m" mode="multiply" result="paprika-tex-o"/>`)
	}
	return b.String()
}

// ShaderFilterDefs collects unique in-document SVG <filter> definitions for nodes using
// texture, glass, or distortion filters. Returns "" when no node uses shader filters.
func ShaderFilterDefs(doc *Document, rootID string) string {
	seen := map[string]bool{}
	var out strings.Builder
	visitFilter := func(fx *jsonv.Object) {
		id := svgShaderFilterID(fx)
		if id == "" || seen[id] {
			return
		}
		seen[id] = true
		if prims := shaderFilterPrimitives(fx, "SourceGraphic"); prims != "" {
			out.WriteString(`<filter id="` + id + `" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">` + prims + `</filter>`)
		}
	}
	visited := map[string]bool{}
	var walk func(id string)
	walk = func(id string) {
		if visited[id] {
			return
		}
		visited[id] = true
		n := GetNode(doc, id)
		if n == nil {
			return
		}
		visitFilter(n.Obj("filter"))
		visitFilter(n.Obj("backdropFilter"))
		for _, c := range n.Strings("children") {
			walk(c)
		}
	}
	if rootID != "" {
		walk(rootID)
	} else {
		for _, id := range doc.Strings("rootIds") {
			walk(id)
		}
	}
	return out.String()
}

func filterCSS(doc *Document, f *jsonv.Object, mode string, vars bool) string {
	if f == nil {
		return ""
	}
	parts := []string{}
	if v, ok := f.Get("blur"); ok {
		parts = append(parts, "blur("+cssLen(doc, v, mode, vars)+")")
	}
	add := func(key, name string, deg bool) {
		v, ok := f.Get(key)
		if !ok {
			return
		}
		n, _ := v.(float64)
		num := effectNum(n)
		if deg {
			parts = append(parts, name+"("+num+"deg)")
			return
		}
		parts = append(parts, name+"("+num+")")
	}
	add("saturate", "saturate", false)
	add("grayscale", "grayscale", false)
	add("brightness", "brightness", false)
	add("sepia", "sepia", false)
	add("invert", "invert", false)
	add("hueRotate", "hue-rotate", true)
	if id := svgShaderFilterID(f); id != "" {
		parts = append(parts, "url(#"+id+")")
	}
	return strings.Join(parts, " ")
}

func applyLayerFilter(css *CSS, doc *Document, node *Node, mode string, vars bool) {
	fx := filterCSS(doc, node.Obj("filter"), mode, vars)
	if fx == "" {
		return
	}
	if cur := css.Str("filter"); cur != "" {
		css.Set("filter", cur+" "+fx)
		return
	}
	css.Set("filter", fx)
}

func applyBackdrop(css *CSS, doc *Document, node *Node, mode string, vars bool) {
	if fx := filterCSS(doc, node.Obj("backdropFilter"), mode, vars); fx != "" {
		css.Set("backdropFilter", fx)
	}
}

func outlineBleed(doc *Document, frame *Node, mode string) float64 {
	bleed := 0.0
	seen := map[string]bool{}
	var visit func(ids []string)
	visit = func(ids []string) {
		for _, id := range ids {
			if seen[id] {
				continue
			}
			seen[id] = true
			n := GetNode(doc, id)
			if n == nil {
				continue
			}
			if o := n.Obj("outline"); o != nil {
				wRaw, _ := o.Get("width")
				w, _ := ResolveLength(doc, wRaw, mode)
				off := 0.0
				if offRaw, ok := o.Get("offset"); ok {
					off, _ = ResolveLength(doc, offRaw, mode)
				}
				bleed = math.Max(bleed, math.Ceil(w+off))
			}
			if t := n.Str("type"); t == "group" || (t == "frame" && !n.Bool("clip")) {
				visit(n.Strings("children"))
			}
		}
	}
	visit(frame.Strings("children"))
	return bleed
}

func applyOutline(css *CSS, doc *Document, node *Node, mode string, vars bool, paint func(any) any) {
	o := node.Obj("outline")
	if o == nil {
		return
	}
	wRaw, _ := o.Get("width")
	w := cssLen(doc, wRaw, mode, vars)
	style := "solid"
	if s := o.Str("style"); s != "" {
		style = s
	}
	decl := w + " " + style + " " + jsString(paint(o.Str("color")))
	if _, ok := css.Get("outline"); !ok {
		css.Set("outline", decl)
		if off, ok := o.Get("offset"); ok {
			css.Set("outlineOffset", cssLen(doc, off, mode, vars))
		}
		return
	}
	ring := "0px 0px 0px " + w + " " + jsString(paint(o.Str("color")))
	if cur, ok := css.Get("boxShadow"); ok {
		css.Set("boxShadow", fmt.Sprint(cur)+", "+ring)
		return
	}
	css.Set("boxShadow", ring)
}

func applyShapeEffects(css *CSS, doc *Document, node *Node, mode string, vars bool, paint func(any) any) {
	var drops, inners []string
	for _, s := range shadowsOf(doc, node, mode) {
		if s.Bool("inner") {
			inners = append(inners, shadowBoxCSS(doc, s, mode, vars, paint))
			continue
		}
		drops = append(drops, shadowFilter(doc, s, mode, vars, paint))
	}
	if len(drops) > 0 {
		css.Set("filter", strings.Join(drops, " "))
	}
	if len(inners) > 0 {
		css.Set("boxShadow", strings.Join(inners, ", "))
	}
	applyLayerFilter(css, doc, node, mode, vars)
	applyOutline(css, doc, node, mode, vars, paint)
	applyBackdrop(css, doc, node, mode, vars)
}

func textCSS(css *CSS, doc *Document, node *Node, mode string, vars bool, paint func(any) any) {
	color, _ := node.Get("color")
	css.Set("color", jsString(paint(color)))
	fam, _ := node.Get("fontFamily")
	css.Set("fontFamily", fontFamilyCSS(doc, fam, mode, vars))
	fsv, _ := node.Get("fontSize")
	css.Set("fontSize", cssLen(doc, fsv, mode, vars))
	fw, _ := node.Get("fontWeight")
	css.Set("fontWeight", fontWeightCSS(doc, fw, mode, vars))
	if node.Str("fontStyle") == "italic" {
		css.Set("fontStyle", "italic")
	}
	lh, _ := node.Get("lineHeight")
	if lh == "auto" {
		css.Set("lineHeight", "normal")
	} else {
		css.Set("lineHeight", cssNum(doc, lh, mode, vars))
	}
	if ls, ok := node.Get("letterSpacing"); ok {
		if f, isNum := ls.(float64); !isNum || f != 0 {
			css.Set("letterSpacing", cssLen(doc, ls, mode, vars))
		}
	}
	if axes := FontAxesCSS(node.Obj("fontAxes")); axes != "" {
		css.Set("fontVariationSettings", axes)
	}
	if feats := FontFeaturesCSS(node.Obj("fontFeatures")); feats != "" {
		css.Set("fontFeatureSettings", feats)
	}
	css.Set("textAlign", node.Str("textAlign"))
	css.Set("whiteSpace", "pre-wrap")
	css.Set("overflowWrap", "anywhere")
}

const (
	LinkUnderlineThickness = "max(1px, 0.06em)"
	LinkUnderlineOffset    = "0.15em"
)

func TextRunCSS(doc *Document, node *Node, run *jsonv.Object, vars bool) *CSS {
	css := jsonv.NewObject()
	mode := ModeOf(doc, node)
	if w, ok := run.Get("fontWeight"); ok {
		css.Set("fontWeight", fontWeightCSS(doc, w, mode, vars))
	}
	if c, ok := run.Get("color"); ok {
		css.Set("color", jsString(paintValue(doc, c, mode, vars)))
	}
	if fs, ok := run.Get("fontSize"); ok {
		css.Set("fontSize", cssLen(doc, fs, mode, vars))
	}
	if run.Bool("italic") {
		css.Set("fontStyle", "italic")
	}
	if _, ok := run.Get("href"); ok {
		if _, has := run.Get("color"); !has {
			css.Set("color", "inherit")
		}
		css.Set("textDecoration", "underline")
		css.Set("textDecorationThickness", LinkUnderlineThickness)
		css.Set("textUnderlineOffset", LinkUnderlineOffset)
		css.Set("textDecorationSkipInk", "auto")
	}
	return css
}

func ShapeSVGCSS() *CSS {
	return jsonv.NewObject("position", "absolute", "left", 0.0, "top", 0.0, "overflow", "visible")
}

func ShapeTextCSS() *CSS { return jsonv.NewObject("position", "relative", "width", "100%") }

func ShapeAttrs(doc *Document, node *Node, vars bool) (svg, path, fold []Attr, inner string) {
	themeMode := ModeOf(doc, node)
	d, f := ShapeOutline(lengthsResolved(doc, node))
	if node.Bool("handDrawn") {
		r, hasR := nodeRoughness(node)
		d = SketchPath(d, SketchSeed(node.Str("id")), r, hasR)
		if f != "" {
			f = SketchPath(f, SketchSeed(node.Str("id")+":fold"), r, hasR)
		}
	}
	fill := "none"
	if painted, extra, ok := svgFillsInner(doc, node, node.Num("width"), node.Num("height"), d, "", vars, ""); ok {
		fill = painted
		inner = extra
	} else if painted, extra, ok := svgGradientInner(doc, node, node.Num("width"), node.Num("height"), vars); ok {
		fill = painted
		inner = extra
	} else if fv, ok := node.Get("fill"); ok {
		fill = jsString(paintValue(doc, fv, themeMode, vars))
	}
	path = []Attr{{"d", d}, {"fill", fill}, {"strokeLinejoin", "round"}}
	if st := node.Obj("stroke"); st != nil {
		w, _ := st.Get("width")
		if sw, ok := ResolveLength(doc, w, themeMode); ok && sw > 0 {
			path = append(path, Attr{"stroke", jsString(paintValue(doc, st.Str("color"), themeMode, vars))}, Attr{"strokeWidth", strokeWidthAttr(doc, w, vars, sw)})
			if dash := strokeDashValue(doc, w, vars, sw, StrokeStyleOf(st)); dash != "" {
				path = append(path, Attr{"strokeDasharray", dash})
			}
		}
	}
	svg = []Attr{{"width", node.Num("width")}, {"height", node.Num("height")}}
	if f != "" {
		fold = []Attr{{"d", f}, {"fill", NoteFoldFill}}
	}
	return svg, path, fold, inner
}

func ConnectorAttrs(doc *Document, node *Node, vars bool) []Attr {
	st := node.Obj("stroke")
	mode := ModeOf(doc, node)
	w, _ := st.Get("width")
	sw, _ := ResolveLength(doc, w, mode)
	cd := node.Str("d")
	if node.Bool("handDrawn") {
		r, hasR := nodeRoughness(node)
		cd = SketchPath(cd, SketchSeed(node.Str("id")), r, hasR)
	}
	a := []Attr{
		{"d", cd},
		{"fill", "none"},
		{"stroke", jsString(paintValue(doc, st.Str("color"), mode, vars))},
		{"strokeWidth", strokeWidthAttr(doc, w, vars, sw)},
		{"strokeLinecap", "round"},
		{"strokeLinejoin", "round"},
	}
	if node.Bool("dashed") {
		if dash := strokeDashValue(doc, w, vars, sw, "dashed"); dash != "" {
			a = append(a, Attr{"strokeDasharray", dash})
		}
	}
	return a
}

var connectorPoint = regexp.MustCompile(`[ML](-?[\d.]+)[ ,](-?[\d.]+)`)

func ConnectorMidpoint(d string) (x, y float64, ok bool) {
	line, _, _ := strings.Cut(d, " M")
	var pts [][2]float64
	for _, m := range connectorPoint.FindAllStringSubmatch(line, -1) {
		px, _ := strconv.ParseFloat(m[1], 64)
		py, _ := strconv.ParseFloat(m[2], 64)
		pts = append(pts, [2]float64{px, py})
	}
	if len(pts) == 0 {
		return 0, 0, false
	}
	seg := func(k int) float64 {
		dx, dy := pts[k+1][0]-pts[k][0], pts[k+1][1]-pts[k][1]
		return math.Sqrt(dx*dx + dy*dy)
	}
	total := 0.0
	for k := 0; k < len(pts)-1; k++ {
		total += seg(k)
	}
	left := total / 2
	for k := 0; k < len(pts)-1; k++ {
		l := seg(k)
		if left <= l && l > 0 {
			t := left / l
			return round2(pts[k][0] + (pts[k+1][0]-pts[k][0])*t), round2(pts[k][1] + (pts[k+1][1]-pts[k][1])*t), true
		}
		left -= l
	}
	return pts[0][0], pts[0][1], true
}

var connectorHaloSkip = regexp.MustCompile(`(?i)gradient|url\(`)

func connectorHalo(doc *Document, node *Node, vars bool) string {
	cur := parentOf(doc, node)
	for cur != nil {
		switch cur.Str("type") {
		case "frame", "page", "rect", "ellipse":
			if nodeGradient(cur) != nil || hasExplicitFills(cur) {
				cur = parentOf(doc, cur)
				continue
			}
			if f := cur.Str("fill"); f != "" && f != "transparent" && !connectorHaloSkip.MatchString(f) {
				return jsString(paintValue(doc, f, ModeOf(doc, cur), vars))
			}
		}
		cur = parentOf(doc, cur)
	}
	return "#ffffff"
}

func ConnectorLabelAttrs(doc *Document, node *Node, vars bool) []Attr {
	if node.Str("label") == "" {
		return nil
	}
	x, y, ok := ConnectorMidpoint(node.Str("d"))
	if !ok {
		return nil
	}
	return []Attr{
		{"x", x}, {"y", y},
		{"fill", jsString(paintValue(doc, node.Obj("stroke").Str("color"), ModeOf(doc, node), vars))},
		{"stroke", connectorHalo(doc, node, vars)},
		{"strokeWidth", 6.0},
		{"strokeLinejoin", "round"},
		{"paintOrder", "stroke"},
		{"fontFamily", "Inter, system-ui, sans-serif"},
		{"fontSize", 12.0},
		{"fontWeight", 600.0},
		{"textAnchor", "middle"},
		{"dominantBaseline", "central"},
	}
}

type Attr struct {
	Key   string
	Value any
}

func PathAttrs(doc *Document, node *Node) (svg, path []Attr, inner string) {
	return PathAttrsVars(doc, node, false)
}

func PathAttrsVars(doc *Document, node *Node, vars bool) (svg, path []Attr, inner string) {
	themeMode := ModeOf(doc, node)
	if vb := node.Arr("viewBox"); node.Has("viewBox") {
		parts := make([]string, len(vb))
		for i, v := range vb {
			parts[i] = jsonv.FormatNumber(round2(v.(float64)))
		}
		par := node.Str("preserveAspectRatio")
		if par == "" {
			par = "xMidYMid meet"
		}
		svg = append(svg, Attr{"viewBox", strings.Join(parts, " ")}, Attr{"preserveAspectRatio", par})
	}
	fill := "none"
	w, h := 1.0, 1.0
	if v, ok := node.Get("width"); ok {
		if f, ok := v.(float64); ok {
			w = f
		}
	}
	if v, ok := node.Get("height"); ok {
		if f, ok := v.(float64); ok {
			h = f
		}
	}
	pd := node.Str("d")
	if node.Bool("handDrawn") {
		r, hasR := nodeRoughness(node)
		pd = SketchPath(pd, SketchSeed(node.Str("id")), r, hasR)
	}
	if painted, extra, ok := svgFillsInner(doc, node, w, h, pd, node.Str("fillRule"), vars, ""); ok {
		fill = painted
		inner = extra
	} else if painted, extra, ok := svgGradientInner(doc, node, w, h, vars); ok {
		fill = painted
		inner = extra
	} else if f, ok := node.Get("fill"); ok {
		fill = jsString(paintValue(doc, f, themeMode, vars))
	}
	path = []Attr{
		{"d", pd},
		{"fill", fill},
		{"fillRule", node.Str("fillRule")},
		{"strokeLinecap", node.Str("strokeCap")},
		{"strokeLinejoin", node.Str("strokeJoin")},
	}
	if st := node.Obj("stroke"); st != nil {
		w, _ := st.Get("width")
		if sw, ok := ResolveLength(doc, w, themeMode); ok && sw > 0 {
			pos := StrokePositionOf(node)
			path = append(path, Attr{"stroke", jsString(paintValue(doc, st.Str("color"), themeMode, vars))})
			if pos == "outside" && (fill != "none" || hasExplicitFills(node)) {
				if ref, ok := lengthVar(doc, w, vars); ok {
					path = append(path, Attr{"strokeWidth", "calc(" + ref + " * 2)"}, Attr{"paintOrder", "stroke fill"})
				} else {
					path = append(path, Attr{"strokeWidth", sw * 2}, Attr{"paintOrder", "stroke fill"})
				}
			} else {
				path = append(path, Attr{"strokeWidth", strokeWidthAttr(doc, w, vars, sw)})
			}
			if dash := strokeDashValue(doc, w, vars, sw, StrokeStyleOf(st)); dash != "" {
				path = append(path, Attr{"strokeDasharray", dash})
			}
		}
	}
	return svg, path, inner
}

var unitless = map[string]bool{"opacity": true, "fontWeight": true, "lineHeight": true, "flexShrink": true, "flexGrow": true, "zIndex": true}

var upperRe = regexp.MustCompile(`[A-Z]`)

func kebab(k string) string {
	return upperRe.ReplaceAllStringFunc(k, func(m string) string { return "-" + strings.ToLower(m) })
}

func CSSToString(css *CSS) string {
	parts := make([]string, 0, css.Len())
	for _, k := range css.Keys() {
		v, _ := css.Get(k)
		val := jsString(v)
		if n, ok := v.(float64); ok && !unitless[k] && n != 0 {
			val = jsonv.FormatNumber(n) + "px"
		}
		parts = append(parts, kebab(k)+":"+val)
	}
	return strings.Join(parts, ";")
}

func lengthsResolved(doc *Document, n *Node) *Node {
	mode := ModeOf(doc, n)
	c := jsonv.Clone(n).(*Node)
	if v, ok := n.Get("radius"); ok {
		if f, ok := ResolveLength(doc, v, mode); ok {
			c.Set("radius", f)
		}
	}
	if st := n.Obj("stroke"); st != nil {
		if w, ok := st.Get("width"); ok {
			if f, ok := ResolveLength(doc, w, mode); ok && c.Obj("stroke") != nil {
				c.Obj("stroke").Set("width", f)
			}
		}
	}
	return c
}

func jsonNum(n float64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func TokenTypeOf(doc *Document, name string) string {
	return tokenTypeOf(doc, name, 0)
}

func tokenTypeOf(doc *Document, name string, depth int) string {
	if depth > 8 {
		return ""
	}
	if meta := TokenMeta(doc); meta != nil {
		if m := meta.Obj(name); m != nil {
			if t := m.Str("type"); t != "" {
				return t
			}
		}
	}
	if v, ok := Tokens(doc).Get(name); ok {
		if s, ok := v.(string); ok && strings.HasPrefix(s, "$") {
			return tokenTypeOf(doc, s[1:], depth+1)
		}
	}
	return ""
}

func ResolvedFontFamily(doc *Document, v any, mode string) string {
	r := ResolveValue(doc, v, mode)
	if s, ok := r.(string); ok {
		return s
	}
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func ResolvedFontWeight(doc *Document, v any, mode string) float64 {
	if n, ok := v.(float64); ok {
		return n
	}
	r := ResolveValue(doc, v, mode)
	if n, ok := r.(float64); ok {
		return n
	}
	return 400
}

var genericFamilies = map[string]bool{"serif": true, "sans-serif": true, "monospace": true, "cursive": true, "fantasy": true, "system-ui": true, "ui-serif": true, "ui-sans-serif": true, "ui-monospace": true, "ui-rounded": true, "math": true, "emoji": true, "fangsong": true}

var (
	serifNameRe = regexp.MustCompile(`(?i)(^|[\s-])(serif|georgia|times|garamond|palatino|merriweather|playfair|lora|cambria|baskerville|didot|bodoni|caslon|charter)`)
	monoNameRe  = regexp.MustCompile(`(?i)mono|code|courier|consolas|menlo|monaco`)
	sansNameRe  = regexp.MustCompile(`(?i)sans`)
)

func splitFamilies(list string) []string {
	var out []string
	depth := 0
	var quote rune
	var cur strings.Builder
	for _, ch := range list {
		switch {
		case quote != 0:
			if ch == quote {
				quote = 0
			}
		case ch == '"' || ch == '\'':
			quote = ch
		case ch == '(':
			depth++
		case ch == ')':
			if depth > 0 {
				depth--
			}
		case ch == ',' && depth == 0:
			out = append(out, strings.TrimSpace(cur.String()))
			cur.Reset()
			continue
		}
		cur.WriteRune(ch)
	}
	if t := strings.TrimSpace(cur.String()); t != "" {
		out = append(out, t)
	}
	return out
}

func WithGenericFamily(list string) string {
	parts := splitFamilies(list)
	var names []string
	for _, p := range parts {
		if genericFamilies[strings.ToLower(p)] {
			return list
		}
		if !strings.HasPrefix(p, "var(") {
			names = append(names, p)
		}
	}
	joined := strings.Join(names, " ")
	generic := "sans-serif"
	if monoNameRe.MatchString(joined) {
		generic = "monospace"
	} else if serifNameRe.MatchString(joined) && !sansNameRe.MatchString(joined) {
		generic = "serif"
	}
	if strings.TrimSpace(list) == "" {
		return generic
	}
	return list + ", " + generic
}

func fontFamilyCSS(doc *Document, v any, mode string, vars bool) string {
	s, _ := v.(string)
	if vars && strings.HasPrefix(s, "$") && isKnownToken(doc, s[1:]) {
		kind := TokenTypeOf(doc, s[1:])
		raw, _ := TokenValue(doc, s[1:], mode)
		if kind == "fontFamily" || (kind == "" && isString(raw)) {
			resolved := ResolvedFontFamily(doc, v, mode)
			return "var(" + CSSVarName(s[1:]) + ")" + WithGenericFamily(resolved)[len(resolved):]
		}
	}
	return WithGenericFamily(ResolvedFontFamily(doc, v, mode))
}

func fontWeightCSS(doc *Document, v any, mode string, vars bool) any {
	if s, ok := v.(string); ok && vars && strings.HasPrefix(s, "$") && isKnownToken(doc, s[1:]) && TokenTypeOf(doc, s[1:]) == "fontWeight" {
		return "var(" + CSSVarName(s[1:]) + ")"
	}
	return ResolvedFontWeight(doc, v, mode)
}

func isString(v any) bool {
	_, ok := v.(string)
	return ok
}

func typeMismatchAny(doc *Document, id, field string, value any, expected ...string) string {
	s, ok := value.(string)
	if !ok || !strings.HasPrefix(s, "$") || len(expected) == 0 {
		return ""
	}
	declared := TokenTypeOf(doc, s[1:])
	if declared == "" {
		return ""
	}
	if slices.Contains(expected, declared) {
		return ""
	}
	return fmt.Sprintf("node %q %s: token %q has type %s, expected %s", id, field, s, declared, strings.Join(expected, " | "))
}

func typeMismatch(doc *Document, id, field string, value any, expected string) string {
	if expected == "" {
		return ""
	}
	return typeMismatchAny(doc, id, field, value, expected)
}

func lengthProblem(doc *Document, id, field string, value any, min, max *float64, mode, expected string) string {
	if expected == "" {
		return lengthProblemAny(doc, id, field, value, min, max, mode)
	}
	return lengthProblemAny(doc, id, field, value, min, max, mode, expected)
}

func lengthProblemAny(doc *Document, id, field string, value any, min, max *float64, mode string, expected ...string) string {
	if msg := typeMismatchAny(doc, id, field, value, expected...); msg != "" {
		return msg
	}
	s, ok := value.(string)
	if !ok || !strings.HasPrefix(s, "$") {
		return ""
	}
	resolved := ResolveValue(doc, s, mode)
	if t, ok := resolved.(string); ok && strings.HasPrefix(t, "$") {
		return ""
	}
	n, isNum := resolved.(float64)
	if !isNum || math.IsNaN(n) || math.IsInf(n, 0) {
		shown, _ := json.Marshal(resolved)
		return fmt.Sprintf("node %q %s: token %q resolved to %s, expected a length", id, field, s, shown)
	}
	shown := jsonNum(n)
	if min != nil && max != nil && (n < *min || n > *max) {
		return fmt.Sprintf("node %q %s: token %q is %s, expected a number >= %s and <= %s", id, field, s, shown, jsonNum(*min), jsonNum(*max))
	}
	if min != nil && n < *min {
		return fmt.Sprintf("node %q %s: token %q is %s, expected a number >= %s", id, field, s, shown, jsonNum(*min))
	}
	if max != nil && n > *max {
		return fmt.Sprintf("node %q %s: token %q is %s, expected a number <= %s", id, field, s, shown, jsonNum(*max))
	}
	return ""
}

func shadowTokenProblem(doc *Document, id, ref, mode string) string {
	if msg := typeMismatch(doc, id, "shadow", ref, "shadow"); msg != "" {
		return msg
	}
	resolved := ResolveValue(doc, ref, mode)
	s, ok := resolved.(string)
	if ok && strings.HasPrefix(s, "$") {
		return ""
	}
	if !ok {
		return fmt.Sprintf("node %q shadow: token %q resolved to %s, expected a shadow", id, ref, shownJSON(resolved))
	}
	if _, err := ParseShadowToken(s, doc); err != "" {
		return fmt.Sprintf("node %q shadow: token %q: %s", id, ref, err)
	}
	return ""
}

var (
	reColorTokenForbidden = regexp.MustCompile(`[;{}<>\\]`)
	reColorTokenFunc      = regexp.MustCompile(`(?i)(gradient|url|image-set)\s*\(`)
)

func SafeStyleCSS(css string) string {
	css = strings.ReplaceAll(css, "</", `\3c /`)
	return strings.ReplaceAll(css, "<!--", `\3c !--`)
}

func colorTokenProblem(doc *Document, id, field string, value any, mode string) string {
	if msg := typeMismatch(doc, id, field, value, "color"); msg != "" {
		return msg
	}
	s, ok := value.(string)
	if !ok || !strings.HasPrefix(s, "$") {
		return ""
	}
	resolved := ResolveValue(doc, s, mode)
	if t, ok := resolved.(string); ok && strings.HasPrefix(t, "$") {
		return ""
	}
	text, isStr := resolved.(string)
	if !isStr || text == "" || len(text) > 200 || reColorTokenForbidden.MatchString(text) || reColorTokenFunc.MatchString(text) {
		shown, _ := json.Marshal(resolved)
		return fmt.Sprintf("node %q %s: token %q resolved to %s, expected a color", id, field, s, shown)
	}
	return ""
}

func fontFamilyProblem(doc *Document, id string, value any, mode string) string {
	if msg := typeMismatch(doc, id, "fontFamily", value, "fontFamily"); msg != "" {
		return msg
	}
	s, ok := value.(string)
	if !ok || !strings.HasPrefix(s, "$") {
		return ""
	}
	resolved := ResolveValue(doc, s, mode)
	if t, ok := resolved.(string); ok && strings.HasPrefix(t, "$") {
		return ""
	}
	text, isStr := resolved.(string)
	if !isStr || text == "" || len(text) > 200 || reFontForbidden.MatchString(text) {
		shown, _ := json.Marshal(resolved)
		return fmt.Sprintf("node %q fontFamily: token %q resolved to %s, expected a font family", id, s, shown)
	}
	return ""
}

func fontWeightProblem(doc *Document, id string, value any, mode string) string {
	if msg := typeMismatch(doc, id, "fontWeight", value, "fontWeight"); msg != "" {
		return msg
	}
	s, ok := value.(string)
	if !ok || !strings.HasPrefix(s, "$") {
		return ""
	}
	resolved := ResolveValue(doc, s, mode)
	if t, ok := resolved.(string); ok && strings.HasPrefix(t, "$") {
		return ""
	}
	n, isNum := resolved.(float64)
	shown, _ := json.Marshal(resolved)
	if !isNum || n != math.Trunc(n) || n < 100 || n > 900 {
		return fmt.Sprintf("node %q fontWeight: token %q is %s, expected an integer >= 100 and <= 900", id, s, shown)
	}
	return ""
}

func lengthOwnProblem(doc *Document, n *Node) string {
	if Tokens(doc).Len() == 0 && Modes(doc).Len() == 0 && TokenMeta(doc).Len() == 0 {
		return ""
	}
	typ := n.Str("type")
	switch typ {
	case "group":
		return ""
	case "page":
		pMode := ""
		if Modes(doc).Len() > 0 {
			pMode = ModeOf(doc, n)
		}
		if fill, ok := n.Get("fill"); ok {
			if m := colorTokenProblem(doc, n.Str("id"), "fill", fill, pMode); m != "" {
				return m
			}
		}
		if g := n.Obj("gradient"); g != nil {
			for i, item := range g.Arr("stops") {
				if st, ok := item.(*jsonv.Object); ok {
					c, _ := st.Get("color")
					if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("gradient.stops.%d.color", i), c, pMode); m != "" {
						return m
					}
				}
			}
		}
		if m := fillsColorTokenProblem(doc, n, pMode); m != "" {
			return m
		}
		return ""
	}
	mode := ""
	if Modes(doc).Len() > 0 {
		mode = ModeOf(doc, n)
	}
	check := func(field string, value any, min, max *float64, expected string) string {
		return lengthProblem(doc, n.Str("id"), field, value, min, max, mode, expected)
	}
	var msg string
	if typ == "connector" {
		if st := n.Obj("stroke"); st != nil {
			w, _ := st.Get("width")
			msg = check("stroke.width", w, new(float64(0)), new(float64(1000)), "length")
			c, _ := st.Get("color")
			if msg == "" {
				msg = colorTokenProblem(doc, n.Str("id"), "stroke.color", c, mode)
			}
		}
	} else {
		if v, ok := n.Get("radius"); ok {
			if arr, isArr := v.([]any); isArr {
				for i, item := range arr {
					if msg == "" {
						msg = check(fmt.Sprintf("radius.%d", i), item, new(float64(0)), nil, "length")
					}
				}
			} else {
				msg = check("radius", v, new(float64(0)), nil, "length")
			}
		}
		if st := n.Obj("stroke"); st != nil && msg == "" {
			w, _ := st.Get("width")
			msg = check("stroke.width", w, new(float64(0)), new(float64(1000)), "length")
			c, _ := st.Get("color")
			if msg == "" {
				msg = colorTokenProblem(doc, n.Str("id"), "stroke.color", c, mode)
			}
		}
		if ref, ok := shadowTokenRef(n); ok && msg == "" {
			msg = shadowTokenProblem(doc, n.Str("id"), ref, mode)
		}
		if msg == "" {
			list := shadowsOf(doc, n, mode)
			indexed := n.Obj("shadow") == nil && n.Arr("shadow") != nil
			for i, sh := range list {
				p := "shadow"
				if indexed {
					p = fmt.Sprintf("shadow.%d", i)
				}
				x, _ := sh.Get("x")
				y, _ := sh.Get("y")
				b, _ := sh.Get("blur")
				sp, _ := sh.Get("spread")
				msg = check(p+".x", x, nil, nil, "length")
				if msg == "" {
					msg = check(p+".y", y, nil, nil, "length")
				}
				if msg == "" {
					msg = check(p+".blur", b, new(float64(0)), nil, "length")
				}
				if msg == "" {
					msg = check(p+".spread", sp, nil, nil, "length")
				}
				c, _ := sh.Get("color")
				if msg == "" {
					msg = colorTokenProblem(doc, n.Str("id"), p+".color", c, mode)
				}
				if msg != "" {
					break
				}
			}
		}
		if o := n.Obj("outline"); o != nil && msg == "" {
			w, _ := o.Get("width")
			msg = check("outline.width", w, new(float64(0)), new(float64(1000)), "length")
			if msg == "" {
				if off, ok := o.Get("offset"); ok {
					msg = check("outline.offset", off, new(float64(-1000)), new(float64(1000)), "length")
				}
			}
			if msg == "" {
				c, _ := o.Get("color")
				msg = colorTokenProblem(doc, n.Str("id"), "outline.color", c, mode)
			}
		}
		if f := n.Obj("filter"); f != nil && msg == "" {
			if b, ok := f.Get("blur"); ok {
				msg = check("filter.blur", b, new(float64(0)), new(float64(1000)), "length")
			}
		}
		if f := n.Obj("backdropFilter"); f != nil && msg == "" {
			if b, ok := f.Get("blur"); ok {
				msg = check("backdropFilter.blur", b, new(float64(0)), new(float64(1000)), "length")
			}
		}
		if msg == "" {
			if fill, ok := n.Get("fill"); ok {
				msg = colorTokenProblem(doc, n.Str("id"), "fill", fill, mode)
			}
		}
		if g := n.Obj("gradient"); g != nil && msg == "" {
			for i, item := range g.Arr("stops") {
				if st, ok := item.(*jsonv.Object); ok {
					c, _ := st.Get("color")
					if msg = colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("gradient.stops.%d.color", i), c, mode); msg != "" {
						break
					}
				}
			}
		}
		if msg == "" {
			msg = fillsColorTokenProblem(doc, n, mode)
		}
		if typ == "frame" && msg == "" {
			bpTypes := []string{"length", "container", "breakpoint"}
			if v, ok := n.Get("minWidth"); ok {
				msg = lengthProblemAny(doc, n.Str("id"), "minWidth", v, new(float64(0)), new(float64(100_000)), mode, bpTypes...)
			}
			if msg == "" {
				if v, ok := n.Get("maxWidth"); ok {
					msg = lengthProblemAny(doc, n.Str("id"), "maxWidth", v, new(float64(0)), new(float64(100_000)), mode, bpTypes...)
				}
			}
			if msg == "" {
				if l := n.Obj("layout"); l != nil {
					g, _ := l.Get("gap")
					msg = check("layout.gap", g, new(float64(0)), nil, "length")
					if msg == "" {
						p, _ := l.Get("padding")
						if arr, ok := p.([]any); ok {
							for i, v := range arr {
								if msg = check(fmt.Sprintf("layout.padding.%d", i), v, new(float64(0)), nil, "length"); msg != "" {
									break
								}
							}
						} else {
							msg = check("layout.padding", p, new(float64(0)), nil, "length")
						}
					}
				}
			}
			if msg == "" {
				for i, item := range n.Arr("responsive") {
					r, ok := item.(*jsonv.Object)
					if !ok {
						continue
					}
					if v, has := r.Get("minWidth"); has {
						if msg = lengthProblemAny(doc, n.Str("id"), fmt.Sprintf("responsive.%d.minWidth", i), v, new(float64(1)), new(float64(100_000)), mode, bpTypes...); msg != "" {
							break
						}
					}
					if v, has := r.Get("maxWidth"); has {
						if msg = lengthProblemAny(doc, n.Str("id"), fmt.Sprintf("responsive.%d.maxWidth", i), v, new(float64(1)), new(float64(100_000)), mode, bpTypes...); msg != "" {
							break
						}
					}
					if rl := r.Obj("layout"); rl != nil {
						g, _ := rl.Get("gap")
						if msg = check(fmt.Sprintf("responsive.%d.layout.gap", i), g, new(float64(0)), nil, "length"); msg != "" {
							break
						}
						p, _ := rl.Get("padding")
						if arr, ok := p.([]any); ok {
							for j, v := range arr {
								if msg = check(fmt.Sprintf("responsive.%d.layout.padding.%d", i, j), v, new(float64(0)), nil, "length"); msg != "" {
									break
								}
							}
						} else {
							msg = check(fmt.Sprintf("responsive.%d.layout.padding", i), p, new(float64(0)), nil, "length")
						}
						if msg != "" {
							break
						}
					}
					if kids := r.Obj("children"); kids != nil {
						for _, cid := range kids.Keys() {
							ov := kids.Obj(cid)
							if ov == nil {
								continue
							}
							if fs, has := ov.Get("fontSize"); has {
								if msg = check(fmt.Sprintf("responsive.%d.children.%s.fontSize", i, cid), fs, new(float64(1)), new(float64(1000)), "fontSize"); msg != "" {
									break
								}
							}
						}
						if msg != "" {
							break
						}
					}
				}
			}
		}
		if (typ == "text" || typ == "shape") && msg == "" {
			fs, _ := n.Get("fontSize")
			msg = check("fontSize", fs, new(float64(1)), new(float64(1000)), "fontSize")
			if msg == "" {
				lh, _ := n.Get("lineHeight")
				if lh != "auto" {
					msg = check("lineHeight", lh, new(float64(0)), new(float64(10)), "lineHeight")
				}
			}
			if msg == "" {
				color, _ := n.Get("color")
				msg = colorTokenProblem(doc, n.Str("id"), "color", color, mode)
			}
			if msg == "" {
				fam, _ := n.Get("fontFamily")
				msg = fontFamilyProblem(doc, n.Str("id"), fam, mode)
			}
			if msg == "" {
				fw, _ := n.Get("fontWeight")
				msg = fontWeightProblem(doc, n.Str("id"), fw, mode)
			}
		}
		if typ == "text" && msg == "" {
			ls, _ := n.Get("letterSpacing")
			msg = check("letterSpacing", ls, nil, nil, "letterSpacing")
		}
	}
	return msg
}

func LengthTokenErrorFor(doc *Document, ids []string) string {
	for _, id := range ids {
		if n := GetNode(doc, id); n != nil {
			if msg := lengthOwnProblem(doc, n); msg != "" {
				return msg
			}
		}
	}
	return ""
}

func LengthTokenError(doc *Document) string {
	seen := map[string]bool{}
	var walk func(id string) string
	walk = func(id string) string {
		if seen[id] {
			return ""
		}
		seen[id] = true
		n := GetNode(doc, id)
		if n == nil {
			return ""
		}
		if msg := lengthOwnProblem(doc, n); msg != "" {
			return msg
		}
		if typ := n.Str("type"); typ == "group" || typ == "page" || typ == "frame" {
			for _, c := range n.Strings("children") {
				if m := walk(c); m != "" {
					return m
				}
			}
		}
		return ""
	}
	for _, id := range doc.Strings("rootIds") {
		if m := walk(id); m != "" {
			return m
		}
	}
	return ""
}

func fillsColorTokenProblem(doc *Document, n *Node, mode string) string {
	for i, item := range n.Arr("fills") {
		layer, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		if layer.Str("kind") == "solid" {
			c, _ := layer.Get("color")
			if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.color", i), c, mode); m != "" {
				return m
			}
			continue
		}
		if layer.Str("kind") == "mesh" {
			for j, ptItem := range layer.Arr("points") {
				if pt, ok := ptItem.(*jsonv.Object); ok {
					c, _ := pt.Get("color")
					if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.points.%d.color", i, j), c, mode); m != "" {
						return m
					}
				}
			}
			continue
		}
		if layer.Str("kind") == "halftone" {
			c, _ := layer.Get("color")
			if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.color", i), c, mode); m != "" {
				return m
			}
			if bg, ok := layer.Get("background"); ok && bg != nil {
				if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.background", i), bg, mode); m != "" {
					return m
				}
			}
			continue
		}
		if layer.Str("kind") == "warp" {
			for j, c := range layer.Arr("colors") {
				if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.colors.%d", i, j), c, mode); m != "" {
					return m
				}
			}
			continue
		}
		if g := layer.Obj("gradient"); g != nil {
			for j, stopItem := range g.Arr("stops") {
				if st, ok := stopItem.(*jsonv.Object); ok {
					c, _ := st.Get("color")
					if m := colorTokenProblem(doc, n.Str("id"), fmt.Sprintf("fills.%d.gradient.stops.%d.color", i, j), c, mode); m != "" {
						return m
					}
				}
			}
		}
	}
	return ""
}

func paintBox(css *CSS, doc *Document, node *Node, themeMode string, vars bool, paint func(any) any) {
	if hasExplicitFills(node) {
		if fc, ok := fillsCSS(doc, node, themeMode, vars); ok {
			css.Set("backgroundImage", fc.backgroundImage)
			if fc.backgroundBlend != "" {
				css.Set("backgroundBlendMode", fc.backgroundBlend)
			}
			if fc.backgroundSize != "" {
				css.Set("backgroundSize", fc.backgroundSize)
			}
			if fc.backgroundRepeat != "" {
				css.Set("backgroundRepeat", fc.backgroundRepeat)
			}
			if fc.backgroundPosition != "" {
				css.Set("backgroundPosition", fc.backgroundPosition)
			}
		}
	} else if g := nodeGradient(node); g != nil {
		css.Set("background", gradientCSS(doc, g, themeMode, vars))
	} else if fill, ok := node.Get("fill"); ok {
		css.Set("background", jsString(paint(fill)))
	}
	if st := node.Obj("stroke"); st != nil {
		wRaw, _ := st.Get("width")
		w := cssLen(doc, wRaw, themeMode, vars)
		c := jsString(paint(st.Str("color")))
		style := StrokeStyleOf(st)
		pos := StrokePositionOf(node)
		if pos == "inside" {
			css.Set("border", w+" "+style+" "+c)
		} else {
			css.Set("outline", w+" "+style+" "+c)
			if pos == "center" {
				if ref, ok := lengthVar(doc, wRaw, vars); ok {
					css.Set("outlineOffset", "calc("+ref+" / -2)")
				} else {
					n, _ := ResolveLength(doc, wRaw, themeMode)
					css.Set("outlineOffset", "-"+jsonv.FormatNumber(round2(n/2))+"px")
				}
			} else {
				css.Set("outlineOffset", "0px")
			}
		}
	}
	if IsOval(node) {
		css.Set("borderRadius", "50%")
	} else if rv, ok := node.Get("radius"); ok {
		if cssR, ok := radiusCSS(doc, rv, themeMode, vars); ok {
			css.Set("borderRadius", cssR)
		}
	}
	if ref, ok := shadowTokenRef(node); ok && vars && isKnownToken(doc, ref[1:]) && TokenTypeOf(doc, ref[1:]) == "shadow" {
		css.Set("boxShadow", "var("+CSSVarName(ref[1:])+")")
	} else if boxes := shadowBoxesCSS(doc, node, themeMode, vars, paint); boxes != "" {
		css.Set("boxShadow", boxes)
	}
}

var svgURLEscaper = strings.NewReplacer("%", "%25", "#", "%23", "<", "%3C", ">", "%3E", `"`, "%22")

func viewBoxString(cp *jsonv.Object, f func(float64) string) string {
	vb := cp.Arr("viewBox")
	parts := make([]string, len(vb))
	for i, v := range vb {
		n, _ := v.(float64)
		parts[i] = f(n)
	}
	return strings.Join(parts, " ")
}

func contourURL(inner string, cp *jsonv.Object) string {
	vb := viewBoxString(cp, func(n float64) string { return jsonv.FormatNumber(round2(n)) })
	svg := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="` + vb + `" preserveAspectRatio="none">` + inner + `</svg>`
	return `url("data:image/svg+xml,` + svgURLEscaper.Replace(svg) + `")`
}

func ContourMarkup(doc *Document, node *Node, cp *jsonv.Object, prefix string) (paintSVG, mask string) {
	mode := ModeOf(doc, node)
	d := xmlEscape(cp.Str("d"))
	rule := cp.Str("fillRule")
	if rule == "" {
		rule = "nonzero"
	}
	w, h := 1.0, 1.0
	if v, ok := node.Get("width"); ok {
		if n, ok := v.(float64); ok {
			w = n
		}
	}
	if v, ok := node.Get("height"); ok {
		if n, ok := v.(float64); ok {
			h = n
		}
	}
	fill := "none"
	defs := ""
	body := ""
	if hasExplicitFills(node) {
		if _, extra, ok := svgFillsInner(doc, node, w, h, cp.Str("d"), rule, false, prefix+"f-"+node.Str("id")); ok {
			body = extra
		}
	} else {
		if painted, extra, ok := svgGradientInner(doc, node, w, h, false); ok {
			fill, defs = painted, extra
		} else if fv, ok := node.Get("fill"); ok {
			fill = xmlEscape(jsString(ResolveValue(doc, fv, mode)))
		}
		if fill != "none" {
			body = `<path d="` + d + `" fill="` + fill + `" fill-rule="` + rule + `"/>`
		}
	}
	mask = `<path d="` + d + `" fill="#000" fill-rule="` + rule + `"/>`
	if st := node.Obj("stroke"); st != nil {
		wRaw, _ := st.Get("width")
		if sw, ok := ResolveLength(doc, wRaw, mode); ok && sw > 0 {
			pos := StrokePositionOf(node)
			width := sw * 2
			if pos == "center" {
				width = sw
			}
			ws := jsonv.FormatNumber(round2(width))
			dash := ""
			if v := StrokeDasharray(sw, StrokeStyleOf(st)); v != "" {
				dash = ` stroke-dasharray="` + v + `"`
			}
			ends := ` stroke-linecap="` + cp.Str("strokeCap") + `" stroke-linejoin="` + cp.Str("strokeJoin") + `"`
			line := `<path d="` + d + `" fill="none" stroke="` + xmlEscape(jsString(ResolveValue(doc, st.Str("color"), mode))) + `" stroke-width="` + ws + `"` + ends + dash + ` vector-effect="non-scaling-stroke"`
			switch pos {
			case "inside":
				defs += `<clipPath id="` + prefix + `c"><path d="` + d + `" clip-rule="` + rule + `"/></clipPath>`
				body += line + ` clip-path="url(#` + prefix + `c)"/>`
			default:
				if pos == "outside" {
					big := `x="-100000" y="-100000" width="200000" height="200000"`
					defs += `<mask id="` + prefix + `m" maskUnits="userSpaceOnUse" ` + big + `><rect ` + big + ` fill="#fff"/><path d="` + d + `" fill="#000" fill-rule="` + rule + `"/></mask>`
					body += line + ` mask="url(#` + prefix + `m)"/>`
				} else {
					body += line + `/>`
				}
				mask += `<path d="` + d + `" fill="none" stroke="#000" stroke-width="` + ws + `"` + ends + ` vector-effect="non-scaling-stroke"/>`
			}
		}
	}
	if body == "" {
		return "", mask
	}
	return defs + body, mask
}
