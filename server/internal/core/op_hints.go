package core

import (
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	MaxOps             = 1000
	MaxExpandedOps     = 2000
	MaxCreatedNodes    = 5000
	MaxCollectedErrors = 20
	RefPrefix          = "$ref:"
)

var CanonicalOps = []string{
	"create",
	"update",
	"delete",
	"move",
	"restore",
	"set_tokens",
	"update_document",
	"group",
	"arrange",
	"detach",
	"convert",
	"add_page",
	"reveal",
	"combine_paths",
	"paint",
	"sprite_frames",
}

var (
	reRefName  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	reQuotedID = regexp.MustCompile(`"([A-Za-z0-9_-]{1,64})"`)
)

type OpErrorDetail struct {
	OpIndex    int    `json:"opIndex"`
	Op         string `json:"op,omitempty"`
	NodeID     string `json:"nodeId,omitempty"`
	Field      string `json:"field,omitempty"`
	Code       string `json:"code"`
	Message    string `json:"message"`
	Suggestion string `json:"suggestion,omitempty"`
}

func (d OpErrorDetail) ToObject() *jsonv.Object {
	o := jsonv.NewObject("opIndex", float64(d.OpIndex), "code", d.Code, "message", d.Message)
	if d.Op != "" {
		o.Set("op", d.Op)
	}
	if d.NodeID != "" {
		o.Set("nodeId", d.NodeID)
	}
	if d.Field != "" {
		o.Set("field", d.Field)
	}
	if d.Suggestion != "" {
		o.Set("suggestion", d.Suggestion)
	}
	return o
}

type OpError struct {
	Msg        string
	Index      int
	Op         string
	NodeID     string
	Field      string
	Code       string
	Suggestion string
	Errors     []OpErrorDetail
}

func (e *OpError) Error() string { return fmt.Sprintf("op[%d]: %s", e.Index, e.Msg) }

func (e *OpError) Details() []OpErrorDetail {
	if len(e.Errors) > 0 {
		return e.Errors
	}
	code := e.Code
	if code == "" {
		code = "op_error"
	}
	return []OpErrorDetail{{
		OpIndex:    e.Index,
		Op:         e.Op,
		NodeID:     e.NodeID,
		Field:      e.Field,
		Code:       code,
		Message:    e.Msg,
		Suggestion: e.Suggestion,
	}}
}

func opErr(i int, format string, a ...any) *OpError {
	return &OpError{Msg: fmt.Sprintf(format, a...), Index: i, Code: "op_error"}
}

func opErrMeta(i int, opName, nodeID, field, code, suggestion, format string, a ...any) *OpError {
	if code == "" {
		code = "op_error"
	}
	return &OpError{
		Msg:        fmt.Sprintf(format, a...),
		Index:      i,
		Op:         opName,
		NodeID:     nodeID,
		Field:      field,
		Code:       code,
		Suggestion: suggestion,
	}
}

type ApplyOpsOptions struct {
	DryRun          bool
	Mode            string // "" or "atomic" (default), "best_effort"
	EnforceLimits   bool   // enforce MaxOps, MaxExpandedOps, MaxCreatedNodes
	MaxOps          int    // override default MaxOps when > 0 (with EnforceLimits)
	MaxExpandedOps  int    // override default MaxExpandedOps when > 0 (with EnforceLimits)
	MaxCreatedNodes int    // override default MaxCreatedNodes when > 0 (with EnforceLimits)
}

func (o ApplyOpsOptions) limits() (maxOps, maxExpanded, maxCreated int) {
	if !o.EnforceLimits {
		return 0, 0, 0
	}
	maxOps = o.MaxOps
	if maxOps <= 0 {
		maxOps = MaxOps
	}
	maxExpanded = o.MaxExpandedOps
	if maxExpanded <= 0 {
		maxExpanded = MaxExpandedOps
	}
	maxCreated = o.MaxCreatedNodes
	if maxCreated <= 0 {
		maxCreated = MaxCreatedNodes
	}
	return maxOps, maxExpanded, maxCreated
}

var fieldAliases = map[string]string{
	"cornerRadius":    "radius",
	"borderRadius":    "radius",
	"background":      "fill",
	"backgroundColor": "fill",
	"bg":              "fill",
	"bgColor":         "fill",
	"border":          "stroke",
	"borderColor":     "stroke",
	"borderWidth":     "stroke",
	"fontColor":       "color",
	"textColor":       "color",
	"foreground":      "color",
	"content":         "text",
	"value":           "text",
	"label":           "text",
	"w":               "width",
	"h":               "height",
	"left":            "x",
	"top":             "y",
	"angle":           "rotation",
	"rotate":          "rotation",
	"hidden":          "visible",
	"boxShadow":       "shadow",
	"dropShadow":      "shadow",
	"flexGrow":        "layoutGrow",
	"grow":            "layoutGrow",
	"position":        "layoutPositioning",
	"positioning":     "layoutPositioning",
	"font":            "fontFamily",
	"size":            "fontSize",
	"weight":          "fontWeight",
	"leading":         "lineHeight",
	"tracking":        "letterSpacing",
	"alignText":       "textAlign",
	"colour":          "color",
}

var layoutSubfieldAliases = map[string]string{
	"align":     "layout.align",
	"justify":   "layout.justify",
	"gap":       "layout.gap",
	"padding":   "layout.padding",
	"direction": "layout.mode",
	"wrap":      "layout.wrap",
	"columns":   "layout.columns",
	"rows":      "layout.rows",
	"columnGap": "layout.columnGap",
	"rowGap":    "layout.rowGap",
}

func levenshtein(a, b string) int {
	m, n := len(a), len(b)
	if m == 0 {
		return n
	}
	if n == 0 {
		return m
	}
	prev := make([]int, n+1)
	curr := make([]int, n+1)
	for j := 0; j <= n; j++ {
		prev[j] = j
	}
	for i := 1; i <= m; i++ {
		curr[0] = i
		ca := a[i-1]
		for j := 1; j <= n; j++ {
			cost := 1
			if ca == b[j-1] {
				cost = 0
			}
			curr[j] = min(prev[j]+1, min(curr[j-1]+1, prev[j-1]+cost))
		}
		prev, curr = curr, prev
	}
	return prev[n]
}

func SuggestField(nodeType, unknown string) string {
	allowed := KnownKeys(nodeType)
	if allowed["layout"] {
		if lay, ok := layoutSubfieldAliases[unknown]; ok {
			return lay
		}
	}
	if alias, ok := fieldAliases[unknown]; ok && allowed[alias] {
		return alias
	}
	low := strings.ToLower(unknown)
	cands := make([]string, 0, len(allowed))
	for k := range allowed {
		cands = append(cands, k)
	}
	sort.Strings(cands)
	best := ""
	bestDist := 3
	for _, k := range cands {
		d := levenshtein(low, strings.ToLower(k))
		if d < bestDist {
			bestDist = d
			best = k
		}
	}
	if bestDist <= 2 {
		return best
	}
	return ""
}

func formatUnknownFieldError(nodeType string, fields []string, plural bool) (string, string) {
	prefix := "unknown field"
	if plural {
		prefix = "unknown fields"
	}
	base := fmt.Sprintf("%s for %s: %s", prefix, nodeType, strings.Join(fields, ", "))
	var suggestions []string
	for _, f := range fields {
		s := SuggestField(nodeType, f)
		if s != "" && !slices.Contains(suggestions, s) {
			suggestions = append(suggestions, s)
		}
	}
	if len(suggestions) == 0 {
		return base, ""
	}
	var hint string
	if len(suggestions) == 1 {
		hint = fmt.Sprintf(`did you mean "%s"?`, suggestions[0])
	} else {
		quoted := make([]string, len(suggestions))
		for idx, s := range suggestions {
			quoted[idx] = `"` + s + `"`
		}
		hint = "did you mean " + strings.Join(quoted, ", ") + "?"
	}
	return base, hint
}

func blameOpIndex(message string, lastOpByNode map[string]int, fallback int) int {
	for _, m := range reQuotedID.FindAllStringSubmatch(message, -1) {
		if len(m) >= 2 {
			if idx, ok := lastOpByNode[m[1]]; ok {
				return idx
			}
		}
	}
	return fallback
}

func isRefString(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok && strings.HasPrefix(s, RefPrefix)
}

type applyCtx struct {
	created         *[]string
	refs            map[string]string
	refOrder        []string
	maxCreatedNodes int
	anyRef          bool
}

func (c *applyCtx) declareRef(name, actualID string, i int, opName string) error {
	if name == "__proto__" || !reRefName.MatchString(name) {
		return opErrMeta(i, opName, "", "ref", "invalid_ref", "", `invalid ref "%s": ref name must be [A-Za-z0-9_-]{1,64}`, name)
	}
	if _, exists := c.refs[name]; exists {
		return opErrMeta(i, opName, "", "ref", "duplicate_ref", "", `ref "%s" is already declared in this batch`, name)
	}
	c.refs[name] = actualID
	c.refOrder = append(c.refOrder, name)
	c.anyRef = true
	return nil
}

func (c *applyCtx) resolveRef(v string, i int, opName, field string) (string, error) {
	if !strings.HasPrefix(v, RefPrefix) {
		return v, nil
	}
	c.anyRef = true
	name := v[len(RefPrefix):]
	if name == "" || name == "__proto__" || !reRefName.MatchString(name) {
		return "", opErrMeta(i, opName, "", field, "invalid_ref", "", `invalid ref "%s": ref name must be [A-Za-z0-9_-]{1,64}`, v)
	}
	actual, ok := c.refs[name]
	if !ok {
		suggestion := "declare a ref on an earlier create/group/add_page/combine_paths op"
		if len(c.refOrder) > 0 {
			suggestion = "available refs: " + strings.Join(c.refOrder, ", ")
		}
		return "", opErrMeta(i, opName, "", field, "unresolved_ref", suggestion, `unresolved ref "%s" (%s)`, v, suggestion)
	}
	return actual, nil
}

func (c *applyCtx) resolveRefList(list []string, i int, opName, field string) ([]string, error) {
	out := make([]string, len(list))
	for k, item := range list {
		r, err := c.resolveRef(item, i, opName, field)
		if err != nil {
			return nil, err
		}
		out[k] = r
	}
	return out, nil
}

func (c *applyCtx) resolveRefPath(v string, i int, opName, field string) (string, error) {
	if !strings.Contains(v, RefPrefix) {
		return v, nil
	}
	parts := strings.Split(v, "/")
	for k, seg := range parts {
		r, err := c.resolveRef(seg, i, opName, field)
		if err != nil {
			return "", err
		}
		parts[k] = r
	}
	return strings.Join(parts, "/"), nil
}

func (c *applyCtx) resolveNodeRefs(props *jsonv.Object, i int, opName string) error {
	for _, endKey := range []string{"from", "to"} {
		if end := props.Obj(endKey); end != nil {
			if raw, ok := end.Get("nodeId"); ok {
				if rs, isRef := isRefString(raw); isRef {
					resolved, err := c.resolveRef(rs, i, opName, endKey+".nodeId")
					if err != nil {
						return err
					}
					nextEnd := end.Spread()
					nextEnd.Set("nodeId", resolved)
					props.Set(endKey, nextEnd)
				}
			}
		}
		dotKey := endKey + ".nodeId"
		if raw, ok := props.Get(dotKey); ok {
			if rs, isRef := isRefString(raw); isRef {
				resolved, err := c.resolveRef(rs, i, opName, dotKey)
				if err != nil {
					return err
				}
				props.Set(dotKey, resolved)
			}
		}
	}
	if raw, ok := props.Get("instanceOf"); ok {
		if rs, isRef := isRefString(raw); isRef {
			resolved, err := c.resolveRef(rs, i, opName, "instanceOf")
			if err != nil {
				return err
			}
			props.Set("instanceOf", resolved)
		}
	}
	if slots := props.Obj("slots"); slots != nil {
		changed := false
		nextSlots := jsonv.NewObject()
		for _, slotName := range slots.Keys() {
			val, _ := slots.Get(slotName)
			if arr, isArr := val.([]any); isArr {
				arrChanged := false
				nextArr := make([]any, len(arr))
				for k, elem := range arr {
					if rs, isRef := isRefString(elem); isRef {
						resolved, err := c.resolveRef(rs, i, opName, "slots."+slotName)
						if err != nil {
							return err
						}
						nextArr[k] = resolved
						arrChanged = true
					} else {
						nextArr[k] = elem
					}
				}
				if arrChanged {
					changed = true
					nextSlots.Set(slotName, nextArr)
					continue
				}
			}
			nextSlots.Set(slotName, val)
		}
		if changed {
			props.Set("slots", nextSlots)
		}
	}
	for _, k := range props.Keys() {
		if strings.HasPrefix(k, "slots.") {
			if arr := props.Arr(k); arr != nil {
				arrChanged := false
				nextArr := make([]any, len(arr))
				for idx, elem := range arr {
					if rs, isRef := isRefString(elem); isRef {
						resolved, err := c.resolveRef(rs, i, opName, k)
						if err != nil {
							return err
						}
						nextArr[idx] = resolved
						arrChanged = true
					} else {
						nextArr[idx] = elem
					}
				}
				if arrChanged {
					props.Set(k, nextArr)
				}
			}
		}
	}
	if ov := props.Obj("overrides"); ov != nil {
		hasRef := false
		for _, ok := range ov.Keys() {
			if strings.Contains(ok, RefPrefix) {
				hasRef = true
				break
			}
		}
		if hasRef {
			nextOv := jsonv.NewObject()
			for _, ok := range ov.Keys() {
				oval, _ := ov.Get(ok)
				rk, err := c.resolveRefPath(ok, i, opName, "overrides."+ok)
				if err != nil {
					return err
				}
				nextOv.Set(rk, oval)
			}
			props.Set("overrides", nextOv)
		}
	}
	for _, k := range append([]string(nil), props.Keys()...) {
		if strings.HasPrefix(k, "overrides.") && strings.Contains(k, RefPrefix) {
			sub := k[len("overrides."):]
			rk, err := c.resolveRefPath(sub, i, opName, k)
			if err != nil {
				return err
			}
			val, _ := props.Get(k)
			props.Delete(k)
			props.Set("overrides."+rk, val)
		}
	}
	if inters := props.Arr("interactions"); inters != nil {
		changed := false
		next := make([]any, len(inters))
		for idx, it := range inters {
			if rec, ok := it.(*jsonv.Object); ok {
				if raw, has := rec.Get("targetId"); has {
					if rs, isRef := isRefString(raw); isRef {
						resolved, err := c.resolveRef(rs, i, opName, "interactions.targetId")
						if err != nil {
							return err
						}
						nr := rec.Spread()
						nr.Set("targetId", resolved)
						next[idx] = nr
						changed = true
						continue
					}
				}
			}
			next[idx] = it
		}
		if changed {
			props.Set("interactions", next)
		}
	}
	if anim := props.Obj("animation"); anim != nil {
		if tracks := anim.Arr("tracks"); tracks != nil {
			changed := false
			nextTracks := make([]any, len(tracks))
			for idx, tr := range tracks {
				if rec, ok := tr.(*jsonv.Object); ok {
					if raw, has := rec.Get("nodeId"); has {
						if rs, isRef := isRefString(raw); isRef {
							resolved, err := c.resolveRef(rs, i, opName, "animation.tracks.nodeId")
							if err != nil {
								return err
							}
							nr := rec.Spread()
							nr.Set("nodeId", resolved)
							nextTracks[idx] = nr
							changed = true
							continue
						}
					}
				}
				nextTracks[idx] = tr
			}
			if changed {
				nextAnim := anim.Spread()
				nextAnim.Set("tracks", nextTracks)
				props.Set("animation", nextAnim)
			}
		}
	}
	return nil
}
