package server

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"
	"unicode"

	"github.com/paprikaoss/paprika/server/contract"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

var Version = "dev"

type Contract struct {
	ServerInfo   *jsonv.Object
	Capabilities *jsonv.Object
	Instructions string
	Tools        []any
}

var mcpContract = func() Contract {
	v, err := jsonv.Parse(contract.MCP)
	if err != nil {
		panic(err)
	}
	o := v.(*jsonv.Object)
	return Contract{o.Obj("serverInfo"), o.Obj("capabilities"), o.Str("instructions"), o.Arr("tools")}
}()

var DesignGuide = contract.GuideEn

func serverInfo() *jsonv.Object {
	return jsonv.NewObject("name", mcpContract.ServerInfo.Str("name"), "version", Version)
}

type ToolResult = *jsonv.Object

func textResult(s string) ToolResult {
	return jsonv.NewObject("content", []any{jsonv.NewObject("type", "text", "text", s)})
}

func jsonResult(v any) ToolResult {
	j := jsonv.FromGo(v)
	res := textResult(jsonv.Stringify(j, "  "))
	if o, ok := j.(*jsonv.Object); ok {
		res.Set("structuredContent", o)
	}
	return res
}

func nodeDim(n *jsonv.Object, key string) any {
	v, ok := n.Get(key)
	if !ok || v == nil {
		return 0.0
	}
	switch v.(type) {
	case float64, string:
		return v
	default:
		return 0.0
	}
}

func createdShape(doc *core.Document, ids []string) (idList []any, roots []any, created []any, lines []string) {
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	idList = make([]any, 0, len(ids))
	created = make([]any, 0, len(ids))
	roots = []any{}
	for _, id := range ids {
		idList = append(idList, id)
		n := core.GetNode(doc, id)
		if n == nil {
			continue
		}
		var parent any
		if v, ok := n.Get("parentId"); ok {
			parent = v
		}
		created = append(created, jsonv.NewObject("id", n.Str("id"), "name", n.Str("name"), "type", n.Str("type"), "parentId", parent))
		if pid, _ := parent.(string); pid != "" && set[pid] {
			continue
		}
		roots = append(roots, jsonv.NewObject(
			"id", n.Str("id"), "name", n.Str("name"), "type", n.Str("type"),
			"x", n.Num("x"), "y", n.Num("y"), "width", nodeDim(n, "width"), "height", nodeDim(n, "height"),
		))
		lines = append(lines, core.DescribeNode(n))
	}
	return idList, roots, created, lines
}

func enrichCreated(out *jsonv.Object, doc *core.Document, ids []string) (*jsonv.Object, []string) {
	idList, roots, created, lines := createdShape(doc, ids)
	next := jsonv.NewObject()
	placed := false
	for _, k := range out.Keys() {
		if k == "created" {
			next.Set("ids", idList)
			next.Set("roots", roots)
			next.Set("created", created)
			placed = true
			continue
		}
		v, _ := out.Get(k)
		next.Set(k, v)
	}
	if !placed {
		next.Set("ids", idList)
		next.Set("roots", roots)
		next.Set("created", created)
	}
	return next, lines
}

func resultWithRoots(out *jsonv.Object, doc *core.Document, ids []string) ToolResult {
	shaped, lines := enrichCreated(out, doc, ids)
	res := jsonResult(shaped)
	if len(lines) > 0 {
		res.Set("content", append(res.Arr("content"), jsonv.NewObject("type", "text", "text", strings.Join(lines, "\n"))))
	}
	return res
}

func pageByName(doc *core.Document, name string) string {
	match := func(id string) string {
		n := core.GetNode(doc, id)
		if n != nil && n.Str("type") == "page" && n.Str("name") == name {
			return id
		}
		return ""
	}
	for _, id := range doc.Strings("rootIds") {
		if found := match(id); found != "" {
			return found
		}
	}
	for _, id := range core.Nodes(doc).Keys() {
		if found := match(id); found != "" {
			return found
		}
	}
	return ""
}

func errorResult(msg string) ToolResult {
	return jsonv.NewObject("content", []any{jsonv.NewObject("type", "text", "text", msg)}, "isError", true)
}

func opErrorResult(oe *core.OpError) ToolResult {
	details := oe.Details()
	arr := make([]any, len(details))
	for i, d := range details {
		arr[i] = d.ToObject()
	}
	return jsonv.NewObject(
		"content", []any{jsonv.NewObject("type", "text", "text", oe.Error())},
		"structuredContent", jsonv.NewObject("errors", arr),
		"isError", true,
	)
}

func wantCompact(a *jsonv.Object, createdCount int) bool {
	if a.Has("compact") {
		return a.Bool("compact")
	}
	return createdCount > 200
}

func appendBatchMeta(out *jsonv.Object, r *core.ApplyResult, dryRun bool) {
	if r == nil {
		return
	}
	if len(r.Refs) > 0 {
		out.Set("refs", jsonv.FromGo(r.Refs))
	}
	out.Set("counts", jsonv.NewObject(
		"created", float64(len(r.Created)),
		"deleted", float64(len(r.Removed)),
	))
	if dryRun {
		out.Set("dryRun", true)
	}
	if len(r.Failed) > 0 {
		failed := make([]any, len(r.Failed))
		for i, f := range r.Failed {
			failed[i] = f.ToObject()
		}
		out.Set("failed", failed)
		out.Set("succeeded", float64(r.Succeeded))
	}
}

type mcpError struct {
	code int
	msg  string
}

func (e *mcpError) Error() string { return fmt.Sprintf("MCP error %d: %s", e.code, e.msg) }

const (
	codeParseError      = -32700
	codeInvalidRequest  = -32600
	codeMethodNotFound  = -32601
	codeInvalidParams   = -32602
	codeInternal        = -32603
	codeSessionNotFound = -32001
)

type tool struct {
	name    string
	schema  *z.ObjectSchema
	handler func(ctx context.Context, args *jsonv.Object) (ToolResult, error)
}

type MCP struct {
	store      *Store
	actor      string
	scope      string
	tokenActor bool
	client     string
	session    string
	tools      map[string]tool
	aliases    map[string]toolAlias
	shot       Screenshotter
}

type Screenshotter interface {
	ScreenshotMode(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) (png []byte, width, height int, err error)
}

func optStr(name string) z.Field { return z.Field{Name: name, Schema: z.Optional(z.String())} }

func propNameArg() z.Schema {
	return z.String().Regex(`^[A-Za-z][A-Za-z0-9_]{0,31}$`, `/^[A-Za-z][A-Za-z0-9_]{0,31}$/`, "prop name must be [A-Za-z][A-Za-z0-9_]{0,31}")
}

func workspaceID() z.Field {
	return z.Field{Name: "workspaceId", Schema: z.Optional(z.String().Min(1))}
}

func label() z.Field { return z.Field{Name: "historyLabel", Schema: z.Optional(z.String().Max(200))} }

func batch() z.Field { return z.Field{Name: "batch", Schema: z.Optional(z.String().Min(1).Max(200))} }

func ActorFromClient(name string) string {
	var b strings.Builder
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || strings.ContainsRune(" ._@:/+-", r) {
			b.WriteRune(r)
		}
	}
	clean := strings.TrimSpace(b.String())
	if rs := []rune(clean); len(rs) > 64 {
		clean = string(rs[:64])
	}
	if clean == "" {
		return ""
	}
	return "agent:" + clean
}

func (m *MCP) SetClient(name string) { m.client = name }

func (m *MCP) SetAgentToken(actor, scope string) {
	m.actor, m.scope, m.tokenActor = actor, scope, true
}

func (m *MCP) SetSession(id string) { m.session = id }

func (m *MCP) actorName() string {
	if m.tokenActor {
		return m.actor
	}
	if a := ActorFromClient(m.client); a != "" {
		return a
	}
	return m.actor
}

func NewMCP(store *Store, actor string, shot Screenshotter) *MCP {
	if actor == "" {
		actor = "agent"
	}
	if store != nil && shot != nil {
		store.SetCoverRenderer(shot)
	}
	m := &MCP{store: store, actor: actor, tools: map[string]tool{}, shot: shot}
	add := func(name string, schema *z.ObjectSchema, h func(ctx context.Context, args *jsonv.Object) (ToolResult, error)) {
		m.tools[name] = tool{name, schema, h}
	}
	wsErr := func(id string, err error) error {
		if errors.Is(err, ErrNoWorkspace) {
			return store.WorkspaceChoiceError(id)
		}
		return err
	}
	docOf := func(a *jsonv.Object) (*core.Document, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		return head.Doc, nil
	}
	stamp := func(out *jsonv.Object, head WorkspaceHead) {
		out.Set("workspaceId", head.ID)
		out.Set("workspaceName", head.Name)
		out.Set("changes", docChanges.of(head.ID, head.Doc).object())
	}
	applyHere := func(a *jsonv.Object, ops []any, lbl string) (*core.ApplyResult, WorkspaceHead, error) {
		r, head, err := store.ApplyInWithOptions(a.Str("workspaceId"), ops, m.actorName(), lbl, a.Str("batch"), core.ApplyOpsOptions{EnforceLimits: true})
		if err != nil {
			return nil, WorkspaceHead{}, wsErr(a.Str("workspaceId"), err)
		}
		return r, head, nil
	}
	writeBatch := func(a *jsonv.Object, ops []any, lbl, bt string, extra ...any) (ToolResult, error) {
		r, head, err := store.ApplyInWithOptions(a.Str("workspaceId"), ops, m.actorName(), lbl, bt, core.ApplyOpsOptions{EnforceLimits: true})
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		out := jsonv.NewObject(extra...)
		if wantCompact(a, len(r.Created)) {
			out.Set("totalCreated", float64(len(r.Created)))
		} else {
			out.Set("created", jsonv.FromGo(r.Created))
		}
		out.Set("version", float64(head.Version))
		stamp(out, head)
		return jsonResult(out), nil
	}
	writeWith := func(a *jsonv.Object, ops []any, lbl string, extra ...any) (ToolResult, error) {
		return writeBatch(a, ops, lbl, a.Str("batch"), extra...)
	}
	write := func(a *jsonv.Object, ops []any, lbl string) (ToolResult, error) { return writeWith(a, ops, lbl) }
	shapedWrite := func(a *jsonv.Object, ops []any, lbl string, extra ...any) (ToolResult, *core.Document, error) {
		r, head, err := applyHere(a, ops, lbl)
		if err != nil {
			return nil, nil, err
		}
		out := jsonv.NewObject(extra...)
		if wantCompact(a, len(r.Created)) {
			_, roots, _, lines := createdShape(head.Doc, r.Created)
			out.Set("roots", roots)
			out.Set("totalCreated", float64(len(r.Created)))
			out.Set("version", float64(head.Version))
			stamp(out, head)
			res := jsonResult(out)
			if len(lines) > 0 {
				res.Set("content", append(res.Arr("content"), jsonv.NewObject("type", "text", "text", strings.Join(lines, "\n"))))
			}
			return res, head.Doc, nil
		}
		out.Set("created", []any{})
		out.Set("version", float64(head.Version))
		stamp(out, head)
		return resultWithRoots(out, head.Doc, r.Created), head.Doc, nil
	}
	labelOr := func(args *jsonv.Object, def string) string {
		if args.Has("historyLabel") {
			return args.Str("historyLabel")
		}
		return def
	}
	count := func(n int) string { return jsonv.FormatNumber(float64(n)) }

	add("get_design_guide", z.Object(
		z.Field{Name: "language", Schema: z.Default(z.Enum("en", "pt-BR"), "en")},
		z.Field{Name: "topic", Schema: z.Default(z.Enum("guide", "styles"), "guide")},
		workspaceID(),
	),
		func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
			ptBR := a.Str("language") == "pt-BR"
			switch {
			case a.Str("topic") == "styles" && ptBR:
				return textResult(contract.StylesPtBR), nil
			case a.Str("topic") == "styles":
				return textResult(contract.Styles), nil
			case ptBR:
				return textResult(contract.GuidePtBR), nil
			}
			return textResult(DesignGuide), nil
		})

	add("get_document_outline", z.Object(
		optStr("rootId"),
		z.Field{Name: "depth", Schema: z.Optional(z.Int().Min(0).Max(50))},
		z.Field{Name: "limit", Schema: z.Optional(z.Int().Min(1).Max(5000))},
		cursorField(),
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		d, version := head.Doc, head.Version
		rootID := a.Str("rootId")
		if rootID != "" && core.GetNode(d, rootID) == nil {
			return nil, fmt.Errorf(`node "%s" does not exist`, rootID)
		}
		depth := -1
		if a.Has("depth") {
			depth = int(a.Num("depth"))
		}
		var toks []string
		for _, k := range core.Tokens(d).Keys() {
			v, _ := core.Tokens(d).Get(k)
			line := "$" + k + "=" + jsString(v)
			if meta := core.TokenMeta(d); meta != nil {
				if m := meta.Obj(k); m != nil {
					if t := m.Str("type"); t != "" {
						line += " " + t
					}
					if c := m.Str("collection"); c != "" {
						line += " @" + c
					}
				}
			}
			toks = append(toks, line)
		}
		tokens := strings.Join(toks, " ")
		if tokens == "" {
			tokens = "(none)"
		}
		modes := ""
		if ms := core.Modes(d); ms != nil && ms.Len() > 0 {
			var parts []string
			for _, m := range ms.Keys() {
				var kv []string
				for _, k := range ms.Obj(m).Keys() {
					v, _ := ms.Obj(m).Get(k)
					kv = append(kv, "$"+k+"="+jsString(v))
				}
				parts = append(parts, m+"("+strings.Join(kv, " ")+")")
			}
			modes = "modes: " + strings.Join(parts, " ") + "\n"
		}
		ch := docChanges.of(head.ID, d)
		outlineBody := core.Outline(d, rootID, depth)
		nextCursor := ""
		if a.Has("limit") || a.Has("cursor") {
			allLines := strings.Split(outlineBody, "\n")
			qHash := CursorQueryHash("get_document_outline", head.ID, rootID, fmt.Sprint(depth))
			limit := 200
			if a.Has("limit") {
				limit = int(a.Num("limit"))
			}
			pageLines, nc, perr := paginateSlice(allLines, a.Str("cursor"), qHash, limit)
			if perr != nil {
				return nil, perr
			}
			outlineBody = strings.Join(pageLines, "\n")
			nextCursor = nc
		}
		txt := fmt.Sprintf("workspace %s \"%s\" v%d · %s nodes\nchanges: tokens=%s nodes=%s pages=%s assets=%s\ntokens: %s\nrenderer: %s\n%s\n%s", head.ID, d.Str("name"), version,
			count(core.Nodes(d).Len()), ch.Tokens, ch.Nodes, ch.Pages, ch.Assets, tokens, activeRendererLine(), modes, outlineBody)
		if nextCursor != "" {
			txt += "\nnextCursor: " + nextCursor
		}
		res := textResult(txt)
		if a.Has("limit") || a.Has("cursor") {
			sc := jsonv.NewObject("outline", txt)
			setNextCursor(sc, nextCursor)
			res.Set("structuredContent", sc)
		}
		return res, nil
	})

	add("get_nodes", z.Object(
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(200)},
		z.Field{Name: "resolve", Schema: z.Optional(z.Bool())},
		workspaceID(),
	),
		func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
			d, err := docOf(a)
			if err != nil {
				return nil, err
			}
			ids := a.Strings("ids")
			resolve := a.Bool("resolve")
			missing := []any{}
			out := make([]any, 0, len(ids))
			for _, id := range ids {
				n := core.GetNode(d, id)
				if n == nil {
					missing = append(missing, id)
					continue
				}
				if resolve {
					cp := n.Spread()
					cp.Set("resolved", resolvedNodeInfo(d, n))
					out = append(out, cp)
				} else {
					out = append(out, n)
				}
			}
			if len(out) == 0 {
				return nil, fmt.Errorf("nodes do not exist: %s", strings.Join(a.Strings("ids"), ", "))
			}
			structured := jsonv.NewObject("nodes", out)
			if len(missing) > 0 {
				structured.Set("missing", missing)
			}
			return jsonResult(structured), nil
		})

	add("sql_query", z.Object(
		z.Field{Name: "query", Schema: z.String().Min(1).Max(sqlQueryMaxLen)},
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(sqlQueryMaxCap), float64(sqlQueryDefaultCap))},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		res, err := RunDocumentSQL(ctx, d, a.Str("query"), int(a.Num("limit")))
		if err != nil {
			return nil, err
		}
		return jsonResult(res), nil
	})

	add("find_nodes", z.Object(
		z.Field{Name: "type", Schema: z.Optional(core.NodeTypeSchema)},
		optStr("name"), optStr("text"), optStr("within"),
		z.Field{Name: "exact", Schema: z.Optional(z.Bool())},
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(500), 50.0)},
		cursorField(),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		exact, _ := a.Get("exact")
		if exact == true && a.Str("name") == "" {
			return nil, errors.New("exact needs name")
		}
		limit := int(a.Num("limit"))
		qHash := CursorQueryHash("find_nodes", a.Str("workspaceId"), a.Str("type"), a.Str("name"), a.Str("text"), a.Str("within"), fmt.Sprint(exact == true))
		offset, err := decodePageOffset(a.Str("cursor"), qHash)
		if err != nil {
			return nil, err
		}
		found := core.QueryNodes(d, core.NodeQuery{Type: a.Str("type"), Name: a.Str("name"), Text: a.Str("text"), Within: a.Str("within"), Exact: exact == true, Limit: offset + limit + 1})
		if offset > len(found) {
			return nil, InvalidCursorError("cursor offset exceeds matching nodes")
		}
		truncated := len(found) > offset+limit
		end := min(offset+limit, len(found))
		page := found[offset:end]
		nextCursor := ""
		if truncated {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		}
		lines := make([]string, len(page))
		nodes := make([]any, len(page))
		for i, n := range page {
			lines[i] = core.DescribeNode(n)
			var parent any
			if v, ok := n.Get("parentId"); ok {
				parent = v
			}
			nodes[i] = jsonv.NewObject("id", n.Str("id"), "type", n.Str("type"), "name", n.Str("name"), "parentId", parent,
				"x", n.Num("x"), "y", n.Num("y"), "width", nodeDim(n, "width"), "height", nodeDim(n, "height"))
		}
		text := "(nothing found)"
		if len(lines) > 0 {
			text = strings.Join(lines, "\n")
		}
		res := textResult(text)
		sc := jsonv.NewObject("nodes", nodes, "truncated", truncated)
		setNextCursor(sc, nextCursor)
		res.Set("structuredContent", sc)
		return res, nil
	})

	add("get_bounds", z.Object(
		z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String()).Min(1).Max(500))},
		optStr("rootId"),
		z.Field{Name: "painted", Schema: z.Optional(z.Bool())},
		z.Field{Name: "limit", Schema: z.Optional(z.Int().Min(1).Max(500))},
		cursorField(),
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		if a.Has("ids") && (a.Has("limit") || a.Has("cursor")) {
			return nil, errors.New("limit and cursor are only used when ids is omitted")
		}
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		fonts, cancelFonts := layoutFontsOf(ctx, m.shot, d)
		defer cancelFonts()
		opts := core.LayoutOptions{RootID: a.Str("rootId"), Fonts: fonts}
		if a.Has("ids") {
			opts.IDs = a.Strings("ids")
		}
		boxes, err := core.Layout(d, opts)
		if err != nil {
			return nil, err
		}
		if a.Has("ids") {
			missing := []string{}
			for _, id := range opts.IDs {
				if _, ok := boxes[id]; !ok {
					if core.GetNode(d, id) == nil {
						missing = append(missing, id)
					}
				}
			}
			if len(missing) > 0 {
				return nil, fmt.Errorf("nodes do not exist: %s", strings.Join(missing, ", "))
			}
		}
		boxIDs := make([]string, 0, len(boxes))
		for id := range boxes {
			boxIDs = append(boxIDs, id)
		}
		sort.Strings(boxIDs)
		nextCursor := ""
		if !a.Has("ids") && (a.Has("limit") || a.Has("cursor")) {
			qHash := CursorQueryHash("get_bounds", a.Str("workspaceId"), a.Str("rootId"), fmt.Sprint(a.Bool("painted")))
			limit := 200
			if a.Has("limit") {
				limit = int(a.Num("limit"))
			}
			var perr error
			boxIDs, nextCursor, perr = paginateSlice(boxIDs, a.Str("cursor"), qHash, limit)
			if perr != nil {
				return nil, perr
			}
		}
		out := jsonv.NewObject()
		boxesObj := jsonv.NewObject()
		for _, id := range boxIDs {
			boxesObj.Set(id, core.LayoutBoxJSON(boxes[id]))
		}
		out.Set("boxes", boxesObj)
		if a.Bool("painted") {
			all := boxes
			if a.Has("ids") {
				var withKids []string
				var walk func(id string)
				walk = func(id string) {
					withKids = append(withKids, id)
					if n := core.GetNode(d, id); n != nil {
						for _, c := range n.Strings("children") {
							walk(c)
						}
					}
				}
				for _, id := range opts.IDs {
					walk(id)
				}
				if all, err = core.Layout(d, core.LayoutOptions{RootID: a.Str("rootId"), IDs: withKids, Fonts: fonts}); err != nil {
					return nil, err
				}
			}
			ink := core.PaintedBounds(d, all)
			painted := jsonv.NewObject()
			for _, id := range boxIDs {
				if b, ok := ink[id]; ok {
					painted.Set(id, jsonv.NewObject("x", b.X, "y", b.Y, "width", b.Width, "height", b.Height))
				}
			}
			out.Set("painted", painted)
		}
		if a.Has("ids") {
			var unplaced []any
			seen := map[string]bool{}
			for _, id := range a.Strings("ids") {
				if _, ok := boxes[id]; ok || seen[id] {
					continue
				}
				seen[id] = true
				reason := "not laid out (hidden inside an auto-layout frame, or outside rootId)"
				if n := core.GetNode(d, id); n != nil && n.Str("type") == "page" {
					reason = "a page has no box; its frames sit in canvas coordinates"
				}
				unplaced = append(unplaced, jsonv.NewObject("id", id, "reason", reason))
			}
			if len(unplaced) > 0 {
				out.Set("unplaced", unplaced)
			}
		}
		if !a.Has("ids") {
			sum := core.SummarizePlacement(d, a.Str("rootId"))
			content := jsonv.NewObject()
			if sum.PageID != "" {
				content.Set("page", sum.PageID)
			}
			content.Set("x", sum.Content.X)
			content.Set("y", sum.Content.Y)
			content.Set("width", sum.Content.W)
			content.Set("height", sum.Content.H)
			out.Set("content", content)
			out.Set("next", jsonv.NewObject("x", sum.NextX, "y", sum.NextY))
		}
		setNextCursor(out, nextCursor)
		return jsonResult(out), nil
	})

	add("path_info", z.Object(
		z.Field{Name: "d", Schema: z.Optional(z.String().Max(200_000))},
		optStr("id"),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		src := a.Str("d")
		ox, oy := 0.0, 0.0
		id := a.Str("id")
		var nodeW, nodeH, nodeRot float64
		var doc *core.Document
		if id != "" {
			var err error
			doc, err = docOf(a)
			if err != nil {
				return nil, err
			}
			n := core.GetNode(doc, id)
			if n == nil {
				return nil, fmt.Errorf(`node "%s" does not exist`, id)
			}
			if t := n.Str("type"); t != "path" {
				return nil, fmt.Errorf(`node "%s" is %s, not a path`, id, t)
			}
			src, ox, oy = n.Str("d"), n.Num("x"), n.Num("y")
			nodeW, nodeH, nodeRot = n.Num("width"), n.Num("height"), n.Num("rotation")
		}
		if src == "" {
			return nil, errors.New("pass d or id")
		}
		segs, err := core.ParsePath(src)
		if err != nil {
			return nil, err
		}
		b := core.PathBounds(segs)
		originLocal := core.PathOrigin(segs)
		curves, closed := 0, false
		for _, s := range segs {
			switch s.Cmd {
			case 'C', 'Q', 'A':
				curves++
			case 'Z':
				closed = true
			}
		}
		r := func(v float64) float64 { return jsonv.Round(v*100) / 100 }
		out := jsonv.NewObject(
			"segments", float64(len(segs)),
			"curves", float64(curves),
			"closed", closed,
			"bounds", jsonv.NewObject("x", r(b.X), "y", r(b.Y), "width", r(b.Width), "height", r(b.Height)),
			"origin", jsonv.NewObject("x", r(originLocal.X), "y", r(originLocal.Y)),
		)
		if id != "" {
			out.Set("canvasBounds", jsonv.NewObject("x", r(ox+b.X), "y", r(oy+b.Y), "width", r(b.Width), "height", r(b.Height)))
			boxes, _ := core.Layout(doc, core.LayoutOptions{IDs: []string{id}})
			if lb, ok := boxes[id]; ok {
				out.Set("transformOrigin", jsonv.NewObject("x", r(lb.Origin.X), "y", r(lb.Origin.Y)))
				out.Set("corners", core.LayoutBoxJSON(lb).Arr("corners"))
			} else {
				cx, cy := ox+nodeW/2, oy+nodeH/2
				out.Set("transformOrigin", jsonv.NewObject("x", r(cx), "y", r(cy)))
				_ = nodeRot
			}
		}
		out.Set("normalized", core.SerializePath(segs))
		out.Set("anchors", pathAnchors(segs))
		return jsonResult(out), nil
	})

	pointArg := z.Object(
		z.Field{Name: "x", Schema: z.Number()},
		z.Field{Name: "y", Schema: z.Number()},
	)
	pathHandleArg := z.Object(
		z.Field{Name: "in", Schema: z.Optional(pointArg)},
		z.Field{Name: "out", Schema: z.Optional(pointArg)},
		z.Field{Name: "mirror", Schema: z.Optional(z.Bool())},
	)
	pathEditItemArg := z.Object(
		z.Field{Name: "index", Schema: z.Int().Min(0)},
		z.Field{Name: "position", Schema: z.Optional(pointArg)},
		z.Field{Name: "handles", Schema: z.Optional(pathHandleArg)},
	)
	add("edit_path", z.Object(
		z.Field{Name: "action", Schema: z.Default(z.Enum("move_point", "round_corners", "outline_stroke", "normalize", "from_shape"), "move_point")},
		z.Field{Name: "id", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(5000))},
		z.Field{Name: "rootId", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "d", Schema: z.Optional(z.String().Max(200_000))},
		z.Field{Name: "index", Schema: z.Optional(z.Int().Min(0))},
		z.Field{Name: "position", Schema: z.Optional(pointArg)},
		z.Field{Name: "handles", Schema: z.Optional(pathHandleArg)},
		z.Field{Name: "edits", Schema: z.Optional(z.Array(pathEditItemArg).Min(1).Max(200))},
		z.Field{Name: "radius", Schema: z.Optional(z.Number().Min(0).Max(1e6))},
		z.Field{Name: "radii", Schema: z.Optional(z.Array(z.Nullable(z.Number().Min(0).Max(1e6))).Max(10_000))},
		z.Field{Name: "keepStroke", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		switch a.Str("action") {
		case "move_point":
			id := a.Str("id")
			if id == "" {
				return nil, errors.New(`action "move_point" requires id`)
			}
			doc, err := docOf(a)
			if err != nil {
				return nil, err
			}
			n := core.GetNode(doc, id)
			if n == nil {
				return nil, fmt.Errorf(`node "%s" does not exist`, id)
			}
			if t := n.Str("type"); t != "path" {
				return nil, fmt.Errorf(`node "%s" is %s, not a path`, id, t)
			}
			if n.Bool("locked") {
				return nil, fmt.Errorf(`node "%s" is locked; unlock it before editing its points`, id)
			}
			if owner := core.CopyOwner(doc, n); owner != nil {
				return nil, fmt.Errorf(`%q is a copy inside the instance %q; edit the component or detach it`, id, owner.Str("id"))
			}
			var editList []*jsonv.Object
			if a.Has("edits") {
				if a.Has("index") || a.Has("position") || a.Has("handles") {
					return nil, errors.New("pass edits or single-point index/position/handles, not both")
				}
				for _, raw := range a.Arr("edits") {
					editList = append(editList, raw.(*jsonv.Object))
				}
			} else {
				if !a.Has("index") {
					return nil, errors.New(`action "move_point" requires index (or edits)`)
				}
				editList = []*jsonv.Object{a}
			}
			segs, err := core.ParsePath(n.Str("d"))
			if err != nil {
				return nil, fmt.Errorf("invalid d: %s", err.Error())
			}
			subs := core.PathToSubpaths(segs)
			movedPos := false
			for _, item := range editList {
				if !item.Has("position") && !item.Has("handles") {
					return nil, errors.New("pass position or handles")
				}
				var handleIn, handleOut *jsonv.Object
				mirror := false
				if item.Has("handles") {
					h := item.Obj("handles")
					if h.Has("in") {
						handleIn = h.Obj("in")
					}
					if h.Has("out") {
						handleOut = h.Obj("out")
					}
					if handleIn == nil && handleOut == nil {
						return nil, errors.New("handles needs in or out")
					}
					mirror = h.Bool("mirror")
				}
				ref, ok := core.AnchorByFlatIndex(subs, int(item.Num("index")))
				if !ok {
					nAnchors := 0
					for _, s := range subs {
						nAnchors += len(s.Anchors)
					}
					return nil, fmt.Errorf(`path "%s" has %d anchors; index %d is out of range (see path_info.anchors)`, id, nAnchors, int(item.Num("index")))
				}
				if item.Has("position") {
					p := item.Obj("position")
					subs = core.MoveAnchor(subs, ref, core.Point{X: p.Num("x"), Y: p.Num("y")})
					movedPos = true
				}
				if handleIn != nil {
					subs = core.MoveHandle(subs, ref, "in", core.Point{X: handleIn.Num("x"), Y: handleIn.Num("y")}, mirror && handleOut == nil)
				}
				if handleOut != nil {
					subs = core.MoveHandle(subs, ref, "out", core.Point{X: handleOut.Num("x"), Y: handleOut.Num("y")}, mirror && handleIn == nil)
				}
			}
			edited := core.PathEditProps(core.PathEditNode{X: n.Num("x"), Y: n.Num("y"), ViewBox: n.Has("viewBox")}, subs, pathMoveBox(doc, n))
			if edited == nil {
				return nil, fmt.Errorf(`path "%s" has no points to edit`, id)
			}
			props := jsonv.NewObject("d", edited.D)
			if edited.HasXY {
				props.Set("x", edited.X)
				props.Set("y", edited.Y)
			}
			if edited.HasSize {
				props.Set("width", edited.Width)
				props.Set("height", edited.Height)
			}
			next, err := core.ParsePath(edited.D)
			if err != nil {
				return nil, fmt.Errorf("invalid d: %s", err.Error())
			}
			def := "move handle"
			if movedPos {
				def = "move point"
			}
			op := jsonv.NewObject("op", "update", "id", id, "props", props)
			return writeWith(a, []any{op}, labelOr(a, def), "props", props, "anchors", pathAnchors(next))

		case "round_corners":
			if !a.Has("radius") && !a.Has("radii") {
				return nil, errors.New("pass radius (all corners) or radii (one per vertex)")
			}
			var radii []*float64
			for _, v := range a.Arr("radii") {
				if f, ok := v.(float64); ok {
					radii = append(radii, &f)
				} else {
					radii = append(radii, nil)
				}
			}
			r := func(v float64) float64 { return jsonv.Round(v*100) / 100 }
			if a.Has("ids") {
				if a.Has("id") || a.Has("d") {
					return nil, errors.New("pass ids, id, or d, not more than one")
				}
				doc, err := docOf(a)
				if err != nil {
					return nil, err
				}
				ids := a.Strings("ids")
				ops := make([]any, 0, len(ids))
				results := make([]any, 0, len(ids))
				for _, tid := range ids {
					n := core.GetNode(doc, tid)
					if n == nil {
						return nil, fmt.Errorf(`node "%s" does not exist`, tid)
					}
					if t := n.Str("type"); t != "path" {
						return nil, fmt.Errorf(`node "%s" is %s, not a path`, tid, t)
					}
					d, err := core.RoundPathCorners(n.Str("d"), a.Num("radius"), radii)
					if err != nil {
						return nil, fmt.Errorf(`node "%s": %w`, tid, err)
					}
					segs, _ := core.ParsePath(d)
					b := core.PathBounds(segs)
					bounds := jsonv.NewObject("x", r(b.X), "y", r(b.Y), "width", r(b.Width), "height", r(b.Height))
					ops = append(ops, jsonv.NewObject("op", "update", "id", tid, "props", jsonv.NewObject("d", d)))
					results = append(results, jsonv.NewObject("id", tid, "d", d, "bounds", bounds))
				}
				return writeWith(a, ops, labelOr(a, "round corners"), "results", results)
			}
			src := a.Str("d")
			id := a.Str("id")
			if id != "" {
				doc, err := docOf(a)
				if err != nil {
					return nil, err
				}
				n := core.GetNode(doc, id)
				if n == nil {
					return nil, fmt.Errorf(`node "%s" does not exist`, id)
				}
				if t := n.Str("type"); t != "path" {
					return nil, fmt.Errorf(`node "%s" is %s, not a path`, id, t)
				}
				if a.Has("d") {
					return nil, errors.New("pass d or id, not both")
				}
				src = n.Str("d")
			}
			if src == "" {
				return nil, errors.New("pass d or id (or ids)")
			}
			d, err := core.RoundPathCorners(src, a.Num("radius"), radii)
			if err != nil {
				return nil, err
			}
			segs, _ := core.ParsePath(d)
			b := core.PathBounds(segs)
			bounds := jsonv.NewObject("x", r(b.X), "y", r(b.Y), "width", r(b.Width), "height", r(b.Height))
			if id == "" {
				return jsonResult(jsonv.NewObject("d", d, "bounds", bounds)), nil
			}
			op := jsonv.NewObject("op", "update", "id", id, "props", jsonv.NewObject("d", d))
			return writeWith(a, []any{op}, labelOr(a, "round corners"), "id", id, "d", d, "bounds", bounds)

		case "outline_stroke":
			doc, err := docOf(a)
			if err != nil {
				return nil, err
			}
			if a.Has("ids") {
				if a.Has("id") {
					return nil, errors.New("pass id or ids, not both")
				}
				ids := a.Strings("ids")
				var ops []any
				results := make([]any, 0, len(ids))
				for _, tid := range ids {
					plan, err := core.OutlineStrokeOps(doc, tid, a.Bool("keepStroke"))
					if err != nil {
						return nil, err
					}
					b := plan.Bounds
					ops = append(ops, plan.Ops...)
					results = append(results, jsonv.NewObject("id", plan.ID, "bounds", jsonv.NewObject("x", b.X, "y", b.Y, "width", b.Width, "height", b.Height)))
				}
				return writeWith(a, ops, labelOr(a, "outline stroke"), "results", results)
			}
			id := a.Str("id")
			if id == "" {
				return nil, errors.New(`action "outline_stroke" requires id or ids`)
			}
			plan, err := core.OutlineStrokeOps(doc, id, a.Bool("keepStroke"))
			if err != nil {
				return nil, err
			}
			b := plan.Bounds
			bounds := jsonv.NewObject("x", b.X, "y", b.Y, "width", b.Width, "height", b.Height)
			return writeWith(a, plan.Ops, labelOr(a, "outline stroke"), "id", plan.ID, "bounds", bounds)

		case "normalize":
			if a.Has("ids") && a.Has("rootId") {
				return nil, errors.New("pass ids or rootId, not both")
			}
			doc, err := docOf(a)
			if err != nil {
				return nil, err
			}
			var ids []string
			switch {
			case a.Has("ids"):
				ids = a.Strings("ids")
				for _, id := range ids {
					if core.GetNode(doc, id) == nil {
						return nil, fmt.Errorf(`node "%s" does not exist`, id)
					}
				}
			case a.Has("rootId"):
				if core.GetNode(doc, a.Str("rootId")) == nil {
					return nil, fmt.Errorf(`node "%s" does not exist`, a.Str("rootId"))
				}
				ids = core.SubtreeIDs(doc, a.Str("rootId"))
			default:
				ids = append(ids, core.Nodes(doc).Keys()...)
			}
			fixes, unchanged, skipped := planPathBoxes(doc, ids)
			box := func(x, y, w, h float64) *jsonv.Object {
				return jsonv.NewObject("x", x, "y", y, "width", w, "height", h)
			}
			changed := make([]any, 0, len(fixes))
			ops := make([]any, 0, len(fixes))
			for _, f := range fixes {
				changed = append(changed, jsonv.NewObject("id", f.id, "before", box(f.bx, f.by, f.bw, f.bh), "after", box(f.x, f.y, f.w, f.h)))
				ops = append(ops, jsonv.NewObject("op", "update", "id", f.id, "props",
					jsonv.NewObject("d", f.d, "x", f.x, "y", f.y, "width", f.w, "height", f.h)))
			}
			extra := []any{"normalized", changed, "unchanged", float64(unchanged), "skipped", skipped}
			if skipped == nil {
				extra[5] = []any{}
			}
			if len(ops) == 0 {
				head, err := store.ReadWorkspace(a.Str("workspaceId"))
				if err != nil {
					return nil, wsErr(a.Str("workspaceId"), err)
				}
				out := jsonv.NewObject(extra...)
				out.Set("created", []any{})
				out.Set("version", float64(head.Version))
				stamp(out, head)
				return jsonResult(out), nil
			}
			return writeWith(a, ops, labelOr(a, "normalize "+count(len(ops))+" path box(es)"), extra...)

		case "from_shape":
			ids := a.Strings("ids")
			if len(ids) == 0 && a.Has("id") {
				ids = []string{a.Str("id")}
			}
			if len(ids) == 0 {
				return nil, errors.New(`action "from_shape" requires ids (or id)`)
			}
			op := jsonv.NewObject("op", "convert", "to", "path", "ids", jsonv.FromGo(ids))
			return write(a, []any{op}, labelOr(a, "convert "+count(len(ids))+" node(s) to path"))

		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})

	placeSchema := z.Optional(z.Union(
		z.Enum("free", "below", "right", "none"),
		z.Object(
			z.Field{Name: "near", Schema: z.String().Min(1).Max(64)},
			z.Field{Name: "side", Schema: z.Enum("left", "right", "above", "below")},
		),
	))
	add("create_nodes", z.Object(
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		optStr("pageId"),
		z.Field{Name: "index", Schema: z.Optional(z.Int().Min(0))},
		z.Field{Name: "nodes", Schema: z.Array(core.NodeInputSchema).Min(1).Max(500)},
		z.Field{Name: "place", Schema: placeSchema},
		z.Field{Name: "upsert", Schema: z.Optional(z.Bool())},
		z.Field{Name: "prune", Schema: z.Optional(z.Bool())},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, err := docOf(a)
		if err != nil {
			return nil, err
		}
		nodes := a.Arr("nodes")
		warnings := stripConnectorDerived(nodes)
		if a.Has("parentId") && a.Has("pageId") {
			return nil, errors.New("pass parentId or pageId, not both")
		}
		parentID, _ := a.Get("parentId")
		if a.Has("pageId") {
			pid := a.Str("pageId")
			p := core.GetNode(doc, pid)
			if p == nil || p.Str("type") != "page" {
				return nil, fmt.Errorf("pageId %q is not an existing page", pid)
			}
			parentID = pid
		} else if !a.Has("parentId") {
			if fp := core.FirstPage(doc); fp != nil {
				hasPage := false
				for _, item := range nodes {
					if o, ok := item.(*jsonv.Object); ok && o.Str("type") == "page" {
						hasPage = true
						break
					}
				}
				if !hasPage {
					parentID = fp.Str("id")
				}
			}
		}
		if a.Bool("prune") && !a.Bool("upsert") {
			return nil, fmt.Errorf("prune only works with upsert: true")
		}
		if a.Bool("upsert") && anyExisting(doc, nodes) {
			plan := &upsertPlan{doc: doc, prune: a.Bool("prune"), listed: map[string]bool{}}
			listedIDs(nodes, plan.listed)
			for i, n := range nodes {
				o, ok := n.(*jsonv.Object)
				if !ok {
					continue
				}
				var at any
				if a.Has("index") {
					at = a.Num("index") + float64(i)
				}
				if err := plan.node(o, parentID, at); err != nil {
					return nil, err
				}
			}
			if len(plan.ops) == 0 {
				return nil, fmt.Errorf("upsert: nothing to write (every node exists and gives no field)")
			}
			if a.Bool("dryRun") {
				dr, head, derr := store.DryRunIn(a.Str("workspaceId"), plan.ops, core.ApplyOpsOptions{EnforceLimits: true})
				if derr != nil {
					return nil, wsErr(a.Str("workspaceId"), derr)
				}
				out := jsonv.NewObject("updated", jsonv.FromGo(plan.updated), "deleted", jsonv.FromGo(plan.pruned), "version", float64(head.Version))
				appendBatchMeta(out, dr, true)
				stamp(out, head)
				return jsonResult(out), nil
			}
			r, _, err := shapedWrite(a, plan.ops, labelOr(a, "upsert "+count(len(nodes))+" node(s)"),
				"updated", jsonv.FromGo(plan.updated), "deleted", jsonv.FromGo(plan.pruned))
			if err != nil {
				return nil, err
			}
			if len(warnings) > 0 {
				r.Set("content", append(r.Arr("content"), jsonv.NewObject("type", "text", "text", "warnings: "+strings.Join(warnings, "; "))))
			}
			return r, nil
		}
		ops := make([]any, len(nodes))
		for i, n := range nodes {
			op := jsonv.NewObject("op", "create", "node", n, "parentId", parentID)
			if a.Has("index") {
				op.Set("index", a.Num("index")+float64(i))
			}
			if o, ok := n.(*jsonv.Object); ok {
				if p, use := createPlace(doc, parentID, o, a); use {
					op.Set("place", p)
				} else if a.Has("place") && a.Str("place") == "none" {
					if w := pinAbsolute(doc, parentID, o); w != "" {
						warnings = append(warnings, w)
					}
				}
			}
			ops[i] = op
		}
		if a.Bool("dryRun") {
			dr, head, derr := store.DryRunIn(a.Str("workspaceId"), ops, core.ApplyOpsOptions{EnforceLimits: true})
			if derr != nil {
				return nil, wsErr(a.Str("workspaceId"), derr)
			}
			out := jsonv.NewObject("version", float64(head.Version))
			if !wantCompact(a, len(dr.Created)) {
				out.Set("ids", jsonv.FromGo(dr.Created))
			} else {
				out.Set("totalCreated", float64(len(dr.Created)))
			}
			appendBatchMeta(out, dr, true)
			stamp(out, head)
			return jsonResult(out), nil
		}
		r, wrote, err := shapedWrite(a, ops, labelOr(a, "create "+count(len(nodes))+" node(s)"))
		if err != nil {
			return nil, err
		}
		if len(warnings) > 0 {
			content := r.Arr("content")
			r.Set("content", append(content, jsonv.NewObject("type", "text", "text", "warnings: "+strings.Join(warnings, "; "))))
		}
		appendOverlap(r, wrote)
		reportContours(r, wrote, nodes)
		return r, nil
	})

	add("update_nodes", z.Object(
		z.Field{Name: "updates", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "id", Schema: z.Optional(z.String())},
			z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(500))},
			z.Field{Name: "props", Schema: z.Record(z.String(), z.Unknown())},
		)).Min(1).Max(500))},
		z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(500))},
		z.Field{Name: "props", Schema: z.Optional(z.Record(z.String(), z.Unknown()))},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		hasUpdates := a.Has("updates")
		hasTopIDs := a.Has("ids")
		hasTopProps := a.Has("props")
		if hasTopIDs != hasTopProps {
			return nil, errors.New(`top-level "ids" and "props" must be passed together`)
		}
		if !hasUpdates && !hasTopIDs {
			return nil, errors.New(`pass either "updates" or top-level "ids" and "props"`)
		}
		ops := make([]any, 0)
		targetCount := 0
		if hasTopIDs {
			props, _ := a.Get("props")
			ids := a.Arr("ids")
			targetCount += len(ids)
			if targetCount > 500 {
				return nil, errors.New("update_nodes supports at most 500 node updates per call")
			}
			ops = append(ops, jsonv.NewObject("op", "update", "ids", ids, "props", props))
		}
		if hasUpdates {
			for idx, u := range a.Arr("updates") {
				uo := u.(*jsonv.Object)
				hasID := uo.Has("id")
				hasIDs := uo.Has("ids")
				if hasID && hasIDs {
					return nil, fmt.Errorf(`updates[%d] cannot set both "id" and "ids"`, idx)
				}
				if !hasID && !hasIDs {
					return nil, fmt.Errorf(`updates[%d] requires "id" or "ids"`, idx)
				}
				props, _ := uo.Get("props")
				if hasID {
					targetCount++
					if targetCount > 500 {
						return nil, errors.New("update_nodes supports at most 500 node updates per call")
					}
					ops = append(ops, jsonv.NewObject("op", "update", "id", uo.Str("id"), "props", props))
				} else {
					ids := uo.Arr("ids")
					targetCount += len(ids)
					if targetCount > 500 {
						return nil, errors.New("update_nodes supports at most 500 node updates per call")
					}
					ops = append(ops, jsonv.NewObject("op", "update", "ids", ids, "props", props))
				}
			}
		}
		if a.Bool("dryRun") {
			dr, head, derr := store.DryRunIn(a.Str("workspaceId"), ops, core.ApplyOpsOptions{EnforceLimits: true})
			if derr != nil {
				return nil, wsErr(a.Str("workspaceId"), derr)
			}
			out := jsonv.NewObject("version", float64(head.Version), "updated", float64(targetCount))
			appendBatchMeta(out, dr, true)
			stamp(out, head)
			return jsonResult(out), nil
		}
		return write(a, ops, labelOr(a, "update "+count(targetCount)+" node(s)"))
	})

	add("delete_nodes", z.Object(
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		z.Field{Name: "ignoreMissing", Schema: z.Optional(z.Bool())},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ids := a.Strings("ids")
		op := jsonv.NewObject("op", "delete", "ids", a.Arr("ids"))
		if a.Bool("ignoreMissing") {
			op.Set("ignoreMissing", true)
		}
		ops := []any{op}
		if a.Bool("dryRun") {
			dr, head, derr := store.DryRunIn(a.Str("workspaceId"), ops, core.ApplyOpsOptions{EnforceLimits: true})
			if derr != nil {
				return nil, wsErr(a.Str("workspaceId"), derr)
			}
			deleted := dr.Removed
			if deleted == nil {
				deleted = []string{}
			}
			out := jsonv.NewObject()
			if wantCompact(a, len(deleted)) {
				out.Set("totalDeleted", float64(len(deleted)))
			} else {
				out.Set("deleted", jsonv.FromGo(deleted))
			}
			out.Set("version", float64(head.Version))
			appendBatchMeta(out, dr, true)
			stamp(out, head)
			return jsonResult(out), nil
		}
		r, head, err := applyHere(a, ops, labelOr(a, "delete "+count(len(ids))+" node(s)"))
		if err != nil {
			return nil, err
		}
		deleted := r.Removed
		if deleted == nil {
			deleted = []string{}
		}
		out := jsonv.NewObject()
		if wantCompact(a, len(deleted)) {
			out.Set("totalDeleted", float64(len(deleted)))
		} else {
			out.Set("deleted", jsonv.FromGo(deleted))
		}
		out.Set("version", float64(head.Version))
		stamp(out, head)
		return jsonResult(out), nil
	})

	affectedParents := func(doc *core.Document, parentIDs []string) []any {
		seen := map[string]bool{}
		out := make([]any, 0, len(parentIDs))
		for _, pid := range parentIDs {
			if seen[pid] {
				continue
			}
			seen[pid] = true
			if pid == "" {
				out = append(out, jsonv.NewObject("parentId", nil, "children", jsonv.FromGo(doc.Strings("rootIds"))))
				continue
			}
			n := core.GetNode(doc, pid)
			if n == nil || !n.Has("children") {
				continue
			}
			out = append(out, jsonv.NewObject("parentId", pid, "children", jsonv.FromGo(n.Strings("children"))))
		}
		return out
	}

	add("move_nodes", z.Object(
		z.Field{Name: "moves", Schema: z.Array(z.Object(
			z.Field{Name: "id", Schema: z.String()},
			z.Field{Name: "parentId", Schema: z.Nullable(z.String())},
			z.Field{Name: "index", Schema: z.Optional(z.Union(z.Int().Min(0), z.Enum("front", "back", "forward", "backward")))},
		)).Min(1).Max(core.MaxOps)},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		beforeDoc, err := docOf(a)
		if err != nil {
			return nil, err
		}
		moves := a.Arr("moves")
		ops := make([]any, len(moves))
		parentIDs := make([]string, 0, len(moves)*2)
		for i, mv := range moves {
			mo := mv.(*jsonv.Object)
			if old := core.GetNode(beforeDoc, mo.Str("id")); old != nil {
				parentIDs = append(parentIDs, old.Str("parentId"))
			}
			parentIDs = append(parentIDs, mo.Str("parentId"))
			op := jsonv.NewObject("op", "move")
			for _, k := range mo.Keys() {
				v, _ := mo.Get(k)
				op.Set(k, v)
			}
			ops[i] = op
		}
		r, head, err := applyHere(a, ops, labelOr(a, "move "+count(len(moves))+" node(s)"))
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject("parents", affectedParents(head.Doc, parentIDs))
		out.Set("created", jsonv.FromGo(r.Created))
		out.Set("version", float64(head.Version))
		stamp(out, head)
		return jsonResult(out), nil
	})

	writeSelection := func(opName, resultKey, verb, noun string, extra ...string) func(context.Context, *jsonv.Object) (ToolResult, error) {
		return func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
			beforeDoc, err := docOf(a)
			if err != nil {
				return nil, err
			}
			ids := a.Strings("ids")
			id := a.Str("id")
			if !a.Has("id") {
				id = core.NewID()
			}
			parentIDs := make([]string, 0, 2)
			if len(ids) > 0 {
				if first := core.GetNode(beforeDoc, ids[0]); first != nil {
					parentIDs = append(parentIDs, first.Str("parentId"))
				}
			}
			parentIDs = append(parentIDs, id)
			kv := make([]any, 0, 6+2*len(extra))
			kv = append(kv, "op", opName, "ids", a.Arr("ids"))
			for _, key := range extra {
				kv = append(kv, key, a.Str(key))
			}
			kv = append(kv, "id", id)
			op := jsonv.NewObject(kv...)
			if a.Has("name") {
				op.Set("name", a.Str("name"))
			}
			r, head, err := applyHere(a, []any{op}, labelOr(a, verb+" "+count(len(ids))+" "+noun))
			if err != nil {
				return nil, err
			}
			out := jsonv.NewObject(resultKey, id, "parents", affectedParents(head.Doc, parentIDs))
			out.Set("created", jsonv.FromGo(r.Created))
			out.Set("version", float64(head.Version))
			stamp(out, head)
			return jsonResult(out), nil
		}
	}
	groupAction := writeSelection("group", "group", "group", "node(s)")
	wrapAction := writeSelection("wrap", "frame", "wrap", "node(s)")
	add("group_nodes", z.Object(
		z.Field{Name: "action", Schema: z.Default(z.Enum("group", "wrap", "ungroup"), "group")},
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		optStr("id"),
		label(), batch(), workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		switch a.Str("action") {
		case "group":
			return groupAction(ctx, a)
		case "wrap":
			return wrapAction(ctx, a)
		case "ungroup":
			if a.Has("name") || a.Has("id") {
				return nil, errors.New(`name and id are only used with action "group" or "wrap"`)
			}
			ids := a.Strings("ids")
			d, err := docOf(a)
			if err != nil {
				return nil, err
			}
			_, released, err := core.UngroupOps(d, ids)
			if err != nil {
				return nil, err
			}
			parentIDs := make([]string, 0, len(ids))
			for _, gid := range ids {
				if g := core.GetNode(d, gid); g != nil {
					parentIDs = append(parentIDs, g.Str("parentId"))
				}
			}
			op := jsonv.NewObject("op", "ungroup", "ids", a.Arr("ids"))
			r, head, err := applyHere(a, []any{op}, labelOr(a, "ungroup "+count(len(ids))+" group(s)"))
			if err != nil {
				return nil, err
			}
			out := jsonv.NewObject("released", jsonv.FromGo(released), "parents", affectedParents(head.Doc, parentIDs))
			out.Set("created", jsonv.FromGo(r.Created))
			out.Set("version", float64(head.Version))
			stamp(out, head)
			return jsonResult(out), nil
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})

	add("arrange_nodes", z.Object(
		z.Field{Name: "action", Schema: z.Enum("align", "distribute")},
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(2).Max(500)},
		z.Field{Name: "edge", Schema: z.Optional(z.Enum("left", "center", "right", "top", "middle", "bottom"))},
		z.Field{Name: "axis", Schema: z.Optional(z.Enum("horizontal", "vertical"))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ids := a.Strings("ids")
		switch a.Str("action") {
		case "align":
			if a.Has("axis") {
				return nil, errors.New(`axis goes with action "distribute", not "align"`)
			}
			if !a.Has("edge") {
				return nil, errors.New(`action "align" requires edge`)
			}
			op := jsonv.NewObject("op", "align", "ids", a.Arr("ids"), "edge", a.Str("edge"))
			return write(a, []any{op}, labelOr(a, "align "+count(len(ids))+" node(s) "+a.Str("edge")))
		case "distribute":
			if a.Has("edge") {
				return nil, errors.New(`edge goes with action "align", not "distribute"`)
			}
			if !a.Has("axis") {
				return nil, errors.New(`action "distribute" requires axis`)
			}
			if len(ids) < 3 {
				return nil, errors.New("distribute requires at least 3 ids")
			}
			op := jsonv.NewObject("op", "distribute", "ids", a.Arr("ids"), "axis", a.Str("axis"))
			return write(a, []any{op}, labelOr(a, "distribute "+count(len(ids))+" node(s) "+a.Str("axis")))
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})

	add("reveal_nodes", z.Object(
		z.Field{Name: "kind", Schema: z.Enum("hidden", "locked", "all")},
		optStr("pageId"),
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		pageID := a.Str("pageId")
		kind := a.Str("kind")
		kinds := []string{kind}
		defLabel := "show all"
		if kind == "locked" {
			defLabel = "unlock all"
		} else if kind == "all" {
			kinds = []string{"hidden", "locked"}
			defLabel = "reveal all"
		}
		var ops []any
		seen := map[string]bool{}
		ids := []string{}
		for _, k := range kinds {
			kOps, kIDs, err := core.RevealOps(d, k, pageID)
			if err != nil {
				return nil, err
			}
			if len(kOps) > 0 {
				op := jsonv.NewObject("op", "reveal", "kind", k)
				if a.Has("pageId") {
					op.Set("pageId", pageID)
				}
				ops = append(ops, op)
			}
			for _, id := range kIDs {
				if !seen[id] {
					seen[id] = true
					ids = append(ids, id)
				}
			}
		}
		if len(ops) == 0 {
			head, err := store.ReadWorkspace(a.Str("workspaceId"))
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			out := jsonv.NewObject("ids", jsonv.FromGo(ids), "created", []any{}, "version", float64(head.Version))
			stamp(out, head)
			return jsonResult(out), nil
		}
		return writeWith(a, ops, labelOr(a, defLabel), "ids", jsonv.FromGo(ids))
	})

	add("combine_paths", z.Object(
		z.Field{Name: "ids", Schema: z.Optional(z.Array(z.String()).Min(2).Max(500))},
		z.Field{Name: "operation", Schema: z.Optional(core.CombineOperationSchema)},
		z.Field{Name: "operations", Schema: z.Optional(z.Array(core.CombineStepSchema).Min(1).Max(50))},
		z.Field{Name: "style", Schema: z.Optional(core.CombineStyleSchema)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		optStr("id"),
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id := a.Str("id")
		if !a.Has("id") {
			id = core.NewID()
		}
		op := jsonv.NewObject("op", "combine_paths")
		for _, k := range []string{"ids", "operation", "operations", "style"} {
			if v, ok := a.Get(k); ok {
				op.Set(k, v)
			}
		}
		op.Set("id", id)
		if a.Has("name") {
			op.Set("name", a.Str("name"))
		}
		lbl := "combine " + count(len(a.Strings("ids"))) + " path(s)"
		if a.Has("operations") {
			lbl = "combine " + count(len(a.Arr("operations"))) + " step(s)"
		}
		return writeWith(a, []any{op}, labelOr(a, lbl), "path", id)
	})

	shapeNum := func(name string, min, max float64) z.Field {
		return z.Field{Name: name, Schema: z.Optional(z.Number().Min(min).Max(max))}
	}
	add("create_shape_path", z.Object(
		z.Field{Name: "kind", Schema: z.Enum(core.PathShapeKinds...)},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		shapeNum("radius", 0.01, 1e6), shapeNum("points", 3, 100), shapeNum("sides", 3, 100),
		shapeNum("innerRadius", 0.01, 1e6), shapeNum("thickness", 0.01, 1e6), shapeNum("angle", -3600, 3600),
		shapeNum("startAngle", -3600, 3600), shapeNum("endAngle", -3600, 3600), shapeNum("cornerRadius", 0, 1e6),
		z.Field{Name: "roundCaps", Schema: z.Optional(z.Bool())},
		optStr("id"), optStr("name"),
		z.Field{Name: "props", Schema: z.Optional(z.Record(z.String(), z.Unknown()))},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "index", Schema: z.Optional(z.Int().Min(0))},
		z.Field{Name: "place", Schema: placeSchema},
		label(), batch(), workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		shape, err := core.BuildPathShape(a.Str("kind"), core.ShapeParamsFromJSON(a))
		if err != nil {
			return nil, err
		}
		node := jsonv.NewObject("type", "path")
		if a.Has("id") {
			node.Set("id", a.Str("id"))
		}
		if a.Has("name") {
			node.Set("name", a.Str("name"))
		}
		props := a.Obj("props")
		if props != nil {
			for _, k := range props.Keys() {
				switch k {
				case "type", "d", "x", "y", "width", "height", "viewBox", "children":
					return nil, fmt.Errorf(`props.%s is computed from the shape (x and y are the center: pass them at the top level)`, k)
				}
				v, _ := props.Get(k)
				node.Set(k, v)
			}
		}
		if a.Has("x") {
			node.Set("x", jsonv.Round((a.Num("x")-shape.Center.X)*100)/100)
		}
		if a.Has("y") {
			node.Set("y", jsonv.Round((a.Num("y")-shape.Center.Y)*100)/100)
		}
		node.Set("width", shape.Width)
		node.Set("height", shape.Height)
		node.Set("d", shape.D)
		if shape.EvenOdd && !node.Has("fillRule") {
			node.Set("fillRule", "evenodd")
		}
		if !node.Has("fill") && !node.Has("gradient") && !node.Has("stroke") {
			node.Set("fill", "#000000")
		}
		args := jsonv.NewObject("nodes", []any{node})
		for _, k := range []string{"parentId", "index", "place", "historyLabel", "batch", "workspaceId"} {
			if v, ok := a.Get(k); ok {
				args.Set(k, v)
			}
		}
		if !a.Has("historyLabel") {
			args.Set("historyLabel", "create "+a.Str("kind")+" shape")
		}
		return m.tools["create_nodes"].handler(ctx, args)
	})

	add("mirror_nodes", z.Object(
		z.Field{Name: "ids", Schema: z.Array(z.String().Min(1)).Min(1).Max(500)},
		z.Field{Name: "axis", Schema: z.Enum("horizontal", "vertical")},
		z.Field{Name: "copy", Schema: z.Optional(z.Bool())},
		z.Field{Name: "gap", Schema: z.Optional(z.Number().Min(-1e6).Max(1e6))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		plan, err := core.MirrorOps(d, a.Strings("ids"), a)
		if err != nil {
			return nil, err
		}
		verb := "mirror "
		if a.Bool("copy") {
			verb = "mirror copy "
		}
		lbl := labelOr(a, verb+count(len(plan.IDs))+" node(s) "+a.Str("axis"))
		return writeWith(a, plan.Ops, lbl, "ids", jsonv.FromGo(plan.IDs), "axis", a.Str("axis"), "copied", a.Bool("copy"))
	})

	add("shape_builder", z.Object(
		z.Field{Name: "ids", Schema: z.Array(z.String().Min(1)).Min(2).Max(12)},
		z.Field{Name: "action", Schema: z.Default(z.Enum("inspect", "build"), "inspect")},
		z.Field{Name: "keep", Schema: z.Optional(z.Array(z.Int().Min(0)).Min(1).Max(256))},
		z.Field{Name: "remove", Schema: z.Optional(z.Array(z.Int().Min(0)).Min(1).Max(256))},
		z.Field{Name: "merge", Schema: z.Optional(z.Bool())},
		z.Field{Name: "keepSources", Schema: z.Optional(z.Bool())},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if a.Str("action") == "inspect" {
			head, err := store.ReadWorkspace(a.Str("workspaceId"))
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			res, err := core.ShapeBuilderInspect(head.Doc, a.Strings("ids"))
			if err != nil {
				return nil, err
			}
			out := res.ToJSON()
			stamp(out, head)
			return jsonResult(out), nil
		}
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		plan, err := core.ShapeBuilderOps(d, a.Strings("ids"), a)
		if err != nil {
			return nil, err
		}
		regArr := make([]any, len(plan.Regions))
		for i, reg := range plan.Regions {
			regArr[i] = jsonv.NewObject(
				"index", float64(reg.Index),
				"area", reg.Area,
				"sources", jsonv.FromGo(reg.Sources),
			)
		}
		lbl := labelOr(a, "shape builder ("+count(len(plan.Created))+" path(s))")
		return writeWith(a, plan.Ops, lbl, "paths", jsonv.FromGo(plan.Created), "regions", regArr)
	})
	add("create_page", z.Object(
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		optStr("id"),
		z.Field{Name: "ensure", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if a.Bool("ensure") {
			if !a.Has("name") || strings.TrimSpace(a.Str("name")) == "" {
				return nil, errors.New("create_page ensure requires a name")
			}
			head, err := store.ReadWorkspace(a.Str("workspaceId"))
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			if existing := pageByName(head.Doc, a.Str("name")); existing != "" {
				out := jsonv.NewObject(
					"page", existing,
					"created", []any{},
					"ensured", true,
					"version", float64(head.Version),
				)
				stamp(out, head)
				return jsonResult(out), nil
			}
		}
		id := a.Str("id")
		if !a.Has("id") {
			id = core.NewID()
		}
		op := jsonv.NewObject("op", "add_page", "id", id)
		if a.Has("name") {
			op.Set("name", a.Str("name"))
		}
		return writeWith(a, []any{op}, labelOr(a, "create page"), "page", id)
	})

	instanceSpecFields := []z.Field{
		{Name: "componentId", Schema: z.String().Min(1)},
		{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		{Name: "x", Schema: z.Optional(z.Number())},
		{Name: "y", Schema: z.Optional(z.Number())},
		{Name: "scale", Schema: z.Optional(z.Number().Min(0.01).Max(100))},
		{Name: "name", Schema: z.Optional(z.String().Max(200))},
		{Name: "overrides", Schema: z.Optional(z.Record(z.String(), z.Record(z.String(), z.Unknown())))},
		{Name: "propValues", Schema: z.Optional(z.Record(propNameArg(), z.Union(z.String().Max(2000), z.Bool())))},
		{Name: "slots", Schema: z.Optional(z.Record(propNameArg(), z.Array(z.String()).Max(40)))},
		{Name: "slotNodes", Schema: z.Optional(z.Record(propNameArg(), z.Array(core.NodeInputSchema).Min(1).Max(40)))},
		{Name: "slotParentId", Schema: z.Optional(z.Nullable(z.String()))},
		{Name: "place", Schema: placeSchema},
		optStr("id"),
		{Name: "libraryId", Schema: z.Optional(z.String().Min(1))},
		{Name: "onConflict", Schema: z.Optional(z.Enum(ConflictPrefix, ConflictKeepLocal))},
	}
	buildInstancePlan := func(d *core.Document, spec *jsonv.Object, wsID string, compact bool) (
		ops []any, bring BringResult, iid string, compID string, outCopies *jsonv.Object, slotSources *jsonv.Object, totalCopies int, nextDoc *core.Document, err error,
	) {
		compID = spec.Str("componentId")
		libID := spec.Str("libraryId")
		nextDoc = d
		if libID != "" {
			bring, err = store.bringComponents(wsID, libID, []string{compID}, spec.Str("onConflict"))
			if err != nil {
				return nil, bring, "", "", nil, nil, 0, nil, libraryMCPError(libID, err)
			}
			nextDoc = bring.Doc
			compID = libCopyID(libID, compID)
		}
		comp := core.GetNode(nextDoc, compID)
		inSystem := false
		if sp := systemPage(nextDoc); sp != nil && comp != nil && underNode(nextDoc, compID, sp.Str("id")) {
			inSystem = true
		}
		iid = spec.Str("id")
		if !spec.Has("id") {
			iid = core.NewID()
		}
		hasPlace := spec.Has("place")
		scene := comp != nil && comp.Str("type") != "page" && !inSystem
		nodeType := "frame"
		if comp != nil && comp.Str("type") == "sprite" {
			nodeType = "sprite"
		}
		node := jsonv.NewObject("type", nodeType, "id", iid, "instanceOf", compID)
		switch {
		case spec.Has("name"):
			node.Set("name", spec.Str("name"))
		case comp != nil:
			node.Set("name", comp.Str("name"))
		default:
			node.Set("name", "")
		}
		if v, ok := spec.Get("x"); ok {
			node.Set("x", v)
		} else if !hasPlace && scene {
			w, _ := comp.Get("width")
			wf, _ := w.(float64)
			node.Set("x", comp.Num("x")+wf+40)
		} else if !hasPlace {
			node.Set("x", 0.0)
		}
		if v, ok := spec.Get("y"); ok {
			node.Set("y", v)
		} else if !hasPlace && scene {
			node.Set("y", comp.Num("y"))
		} else if !hasPlace {
			node.Set("y", 0.0)
		}
		if v, ok := spec.Get("scale"); ok {
			node.Set("scale", v)
		}
		if v, ok := spec.Get("overrides"); ok {
			node.Set("overrides", v)
		}
		if v, ok := spec.Get("propValues"); ok {
			node.Set("propValues", v)
		}
		mergedSlots := jsonv.NewObject()
		if sl := spec.Obj("slots"); sl != nil {
			for _, k := range sl.Keys() {
				v, _ := sl.Get(k)
				mergedSlots.Set(k, v)
			}
		}
		var preOps []any
		if sn := spec.Obj("slotNodes"); sn != nil && sn.Len() > 0 {
			var slotParent any
			if v, ok := spec.Get("slotParentId"); ok {
				slotParent = v
			} else if comp != nil && !inSystem {
				slotParent, _ = comp.Get("parentId")
			} else if p := core.FirstPage(nextDoc); p != nil {
				slotParent = p.Str("id")
			}
			slotSources = jsonv.NewObject()
			for _, slotName := range sn.Keys() {
				if mergedSlots.Has(slotName) {
					return nil, bring, "", "", nil, nil, 0, nil, fmt.Errorf(`slot "%s" cannot be set in both slots and slotNodes`, slotName)
				}
				srcIDs := make([]string, 0, len(sn.Arr(slotName)))
				for _, raw := range sn.Arr(slotName) {
					o := raw.(*jsonv.Object).Spread()
					sid := o.Str("id")
					if sid == "" {
						sid = core.NewID()
						o.Set("id", sid)
					}
					srcIDs = append(srcIDs, sid)
					preOps = append(preOps, jsonv.NewObject("op", "create", "parentId", slotParent, "node", o, "place", "free"))
				}
				mergedSlots.Set(slotName, jsonv.FromGo(srcIDs))
				slotSources.Set(slotName, jsonv.FromGo(srcIDs))
			}
		}
		if mergedSlots.Len() > 0 {
			node.Set("slots", mergedSlots)
		}
		var parent any
		if v, ok := spec.Get("parentId"); ok {
			parent = v
		} else if comp != nil && !inSystem {
			parent, _ = comp.Get("parentId")
		} else if p := core.FirstPage(nextDoc); inSystem && p != nil {
			parent = p.Str("id")
		}
		op := jsonv.NewObject("op", "create", "parentId", parent, "node", node)
		if hasPlace {
			pv, _ := spec.Get("place")
			op.Set("place", pv)
		}
		copies := jsonv.NewObject()
		var walk func(root, inst string)
		walk = func(root, inst string) {
			n := core.GetNode(nextDoc, root)
			if n == nil || (!core.IsContainer(n.Str("type")) && n.Str("type") != "sprite") {
				return
			}
			for _, c := range n.Strings("children") {
				ch := core.GetNode(nextDoc, c)
				if ch == nil || ch.Has("sourceId") {
					continue
				}
				cid := core.CopyID(inst, c)
				copies.Set(c, cid)
				totalCopies++
				if core.IsInstance(ch) {
					walk(ch.Str("instanceOf"), cid)
				} else {
					walk(c, inst)
				}
			}
		}
		walk(compID, iid)
		slotCopies := jsonv.NewObject()
		if mergedSlots.Len() > 0 {
			frames := map[string]string{}
			var find func(id string)
			find = func(id string) {
				n := core.GetNode(nextDoc, id)
				if n == nil || !core.IsContainer(n.Str("type")) {
					return
				}
				for _, c := range n.Strings("children") {
					ch := core.GetNode(nextDoc, c)
					if ch == nil || ch.Has("sourceId") {
						continue
					}
					if name := ch.Str("slot"); name != "" {
						frames[name] = c
					}
					if !core.IsInstance(ch) {
						find(c)
					}
				}
			}
			find(compID)
			for _, name := range mergedSlots.Keys() {
				frame := frames[name]
				if frame == "" {
					continue
				}
				for _, src := range mergedSlots.Strings(name) {
					cid := core.CopyID(iid, frame+"/"+src)
					copies.Set(name+"/"+src, cid)
					slotCopies.Set(name+"/"+src, cid)
				}
			}
		}
		outCopies = copies
		if compact {
			outCopies = slotCopies
		}
		ops = append(preOps, op)
		return ops, bring, iid, compID, outCopies, slotSources, totalCopies, nextDoc, nil
	}

	add("create_instance", z.Object(
		z.Field{Name: "componentId", Schema: z.Optional(z.String())},
		z.Field{Name: "instances", Schema: z.Optional(z.Array(z.Object(instanceSpecFields...)).Min(1).Max(200))},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		z.Field{Name: "scale", Schema: z.Optional(z.Number().Min(0.01).Max(100))},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "overrides", Schema: z.Optional(z.Record(z.String(), z.Record(z.String(), z.Unknown())))},
		z.Field{Name: "propValues", Schema: z.Optional(z.Record(propNameArg(), z.Union(z.String().Max(2000), z.Bool())))},
		z.Field{Name: "slots", Schema: z.Optional(z.Record(propNameArg(), z.Array(z.String()).Max(40)))},
		z.Field{Name: "slotNodes", Schema: z.Optional(z.Record(propNameArg(), z.Array(core.NodeInputSchema).Min(1).Max(40)))},
		z.Field{Name: "slotParentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "place", Schema: placeSchema},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		optStr("id"),
		z.Field{Name: "libraryId", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "onConflict", Schema: z.Optional(z.Enum(ConflictPrefix, ConflictKeepLocal))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		compact := a.Bool("compact")
		if a.Has("instances") {
			if a.Has("componentId") {
				return nil, errors.New("pass instances or top-level componentId, not both")
			}
			var allOps []any
			var items []any
			var loadedLibs []struct {
				id  string
				ver int64
			}
			bypass := false
			curDoc := d
			for i, raw := range a.Arr("instances") {
				spec := raw.(*jsonv.Object)
				if !spec.Has("parentId") && a.Has("parentId") {
					spec = spec.Spread()
					pv, _ := a.Get("parentId")
					spec.Set("parentId", pv)
				}
				txOps, bring, iid, compID, outCopies, slotSources, totalCopies, nextDoc, berr := buildInstancePlan(curDoc, spec, a.Str("workspaceId"), compact)
				if berr != nil {
					return nil, fmt.Errorf("instances[%d]: %w", i, berr)
				}
				if len(bring.Ops) > 0 {
					bypass = true
					allOps = append(allOps, bring.Ops...)
				}
				if bring.Loaded {
					loadedLibs = append(loadedLibs, struct {
						id  string
						ver int64
					}{spec.Str("libraryId"), bring.Version})
				}
				allOps = append(allOps, txOps...)
				curDoc = nextDoc
				item := jsonv.NewObject("instance", iid, "component", compID, "copies", outCopies)
				if slotSources != nil {
					item.Set("slotSources", slotSources)
				}
				if compact {
					item.Set("totalCopies", float64(totalCopies))
				}
				items = append(items, item)
			}
			r, head, err := store.applyInWithOptions(a.Str("workspaceId"), allOps, m.actorName(), labelOr(a, "create "+count(len(items))+" instance(s)"), a.Str("batch"), bypass, core.ApplyOpsOptions{EnforceLimits: true})
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			for _, ll := range loadedLibs {
				if err := store.markLoaded(head.ID, ll.id, ll.ver); err != nil {
					return nil, err
				}
			}
			out := jsonv.NewObject("instances", items, "version", float64(head.Version))
			if wantCompact(a, len(r.Created)) {
				out.Set("totalCreated", float64(len(r.Created)))
			} else {
				out.Set("created", jsonv.FromGo(r.Created))
			}
			stamp(out, head)
			return jsonResult(out), nil
		}
		if !a.Has("componentId") {
			return nil, errors.New("create_instance requires componentId (or instances)")
		}
		txOps, bring, iid, compID, outCopies, slotSources, totalCopies, _, err := buildInstancePlan(d, a, a.Str("workspaceId"), compact)
		if err != nil {
			return nil, err
		}
		libID := a.Str("libraryId")
		if libID == "" {
			if !compact && slotSources == nil {
				return writeWith(a, txOps, labelOr(a, "create instance"), "instance", iid, "copies", outCopies)
			}
			r, head, err := applyHere(a, txOps, labelOr(a, "create instance"))
			if err != nil {
				return nil, err
			}
			out := jsonv.NewObject("instance", iid, "copies", outCopies)
			if slotSources != nil {
				out.Set("slotSources", slotSources)
			}
			if compact {
				out.Set("totalCopies", float64(totalCopies))
			} else {
				created := r.Created
				if created == nil {
					created = []string{}
				}
				out.Set("created", jsonv.FromGo(created))
			}
			out.Set("version", float64(head.Version))
			stamp(out, head)
			return jsonResult(out), nil
		}
		ops := append(bring.Ops, txOps...)
		r, head, err := store.applyInWithOptions(a.Str("workspaceId"), ops, m.actorName(), labelOr(a, "create instance from library"), a.Str("batch"), len(bring.Ops) > 0, core.ApplyOpsOptions{EnforceLimits: true})
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		if bring.Loaded {
			if err := store.markLoaded(head.ID, libID, bring.Version); err != nil {
				return nil, err
			}
		}
		out := jsonv.NewObject("instance", iid, "copies", outCopies, "component", compID,
			"library", jsonv.NewObject("libraryId", libID, "version", float64(bring.Version), "loaded", bring.Loaded, "copied", jsonv.FromGo(append([]string{}, bring.Copies...)), "tokens", jsonv.FromGo(append([]string{}, bring.Tokens...))))
		if slotSources != nil {
			out.Set("slotSources", slotSources)
		}
		if compact {
			out.Set("totalCopies", float64(totalCopies))
		} else {
			out.Set("created", jsonv.FromGo(r.Created))
		}
		out.Set("version", float64(head.Version))
		stamp(out, head)
		return jsonResult(out), nil
	})

	detachTokenFields := z.Enum(
		"fill", "fills", "radius", "stroke", "stroke.color", "stroke.width",
		"shadow", "shadow.x", "shadow.y", "shadow.blur", "shadow.spread", "shadow.color",
		"outline", "outline.color", "outline.width", "outline.offset",
		"filter", "filter.blur", "backdropFilter", "backdropFilter.blur",
		"layout", "layout.gap", "layout.padding",
		"color", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
	)
	add("detach", z.Object(
		z.Field{Name: "target", Schema: z.Enum("instances", "tokens")},
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		z.Field{Name: "fields", Schema: z.Optional(z.Array(detachTokenFields).Min(1).Max(40))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ids := a.Strings("ids")
		switch a.Str("target") {
		case "instances":
			if a.Has("fields") {
				return nil, errors.New(`fields is only valid with target "tokens"`)
			}
			op := jsonv.NewObject("op", "detach", "ids", a.Arr("ids"))
			return writeWith(a, []any{op}, labelOr(a, "detach "+count(len(ids))+" instance(s)"), "detached", a.Arr("ids"))
		case "tokens":
			op := jsonv.NewObject("op", "detach_tokens", "ids", a.Arr("ids"))
			if a.Has("fields") {
				op.Set("fields", a.Arr("fields"))
			}
			extra := []any{"detached", a.Arr("ids")}
			if d, err := docOf(a); err == nil {
				if skipped := core.DetachTokensSkipped(d, ids, a.Strings("fields")); len(skipped) > 0 {
					sk := jsonv.NewObject()
					for id, f := range skipped {
						sk.Set(id, jsonv.FromGo(f))
					}
					extra = append(extra, "skipped", sk)
				}
			}
			return writeWith(a, []any{op}, labelOr(a, "detach tokens"), extra...)
		default:
			return nil, fmt.Errorf("unknown target %q", a.Str("target"))
		}
	})

	add("apply_ops", z.Object(
		z.Field{Name: "ops", Schema: z.Array(core.OpSchema).Min(1).Max(core.MaxOps)},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "mode", Schema: z.Default(z.Enum("atomic", "best_effort"), "atomic")},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ops := a.Arr("ops")
		opts := core.ApplyOpsOptions{
			Mode:          a.Str("mode"),
			EnforceLimits: true,
		}
		if a.Bool("dryRun") {
			r, head, err := store.DryRunIn(a.Str("workspaceId"), ops, opts)
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			out := jsonv.NewObject("version", float64(head.Version))
			if wantCompact(a, len(r.Created)) {
				out.Set("totalCreated", float64(len(r.Created)))
			} else {
				out.Set("created", jsonv.FromGo(r.Created))
			}
			appendBatchMeta(out, r, true)
			stamp(out, head)
			return jsonResult(out), nil
		}
		r, head, err := store.ApplyInWithOptions(a.Str("workspaceId"), ops, m.actorName(), labelOr(a, "transaction of "+count(len(ops))+" op(s)"), a.Str("batch"), opts)
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		out := jsonv.NewObject("version", float64(head.Version))
		if wantCompact(a, len(r.Created)) {
			out.Set("totalCreated", float64(len(r.Created)))
		} else {
			out.Set("created", jsonv.FromGo(r.Created))
		}
		appendBatchMeta(out, r, false)
		stamp(out, head)
		return jsonResult(out), nil
	})

	add("propose_tokens", z.Object(
		z.Field{Name: "content", Schema: z.String().Min(1).Max(200_000)},
		z.Field{Name: "format", Schema: z.Default(z.Enum("auto", "css", "tailwind", "json"), "auto")},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		out, err := proposeFromContent(a.Str("content"), a.Str("format"))
		if err != nil {
			return nil, err
		}
		return jsonResult(out), nil
	})

	add("set_tokens", z.Object(
		z.Field{Name: "tokens", Schema: z.Optional(z.Record(z.String(), z.Union(z.String(), z.Number(), z.Null())))},
		z.Field{Name: "type", Schema: z.Optional(z.Nullable(core.TokenTypeSchema))},
		z.Field{Name: "collection", Schema: z.Optional(z.Nullable(core.CollectionNameSchema))},
		optStr("mode"),
		z.Field{Name: "fromWorkspaceId", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "names", Schema: z.Optional(z.Array(z.String().Min(1)))},
		z.Field{Name: "overwrite", Schema: z.Optional(z.Bool())},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if fromWS := a.Str("fromWorkspaceId"); fromWS != "" {
			if a.Has("tokens") {
				return nil, fmt.Errorf("pass either tokens or fromWorkspaceId, not both")
			}
			src, err := store.ReadWorkspace(fromWS)
			if err != nil {
				return nil, wsErr(fromWS, err)
			}
			dst, err := store.ReadWorkspace(a.Str("workspaceId"))
			if err != nil {
				return nil, wsErr(a.Str("workspaceId"), err)
			}
			plan := planCopyTokensOps(dst.Doc, src.Doc, a.Strings("names"), a.Bool("overwrite"))
			if len(plan.ops) == 0 {
				out := jsonv.NewObject(
					"created", []any{},
					"copied", stringSliceToAny(plan.copied),
					"skipped", stringSliceToAny(plan.skipped),
					"modes", stringSliceToAny(plan.modes),
					"version", float64(dst.Version),
				)
				stamp(out, dst)
				return jsonResult(out), nil
			}
			return writeWith(a, plan.ops, labelOr(a, "copy tokens"),
				"copied", stringSliceToAny(plan.copied),
				"skipped", stringSliceToAny(plan.skipped),
				"modes", stringSliceToAny(plan.modes),
			)
		}
		if !a.Has("tokens") {
			return nil, fmt.Errorf("set_tokens requires tokens or fromWorkspaceId")
		}
		tokens, _ := a.Get("tokens")
		op := jsonv.NewObject("op", "set_tokens", "tokens", tokens)
		if a.Has("type") {
			v, _ := a.Get("type")
			op.Set("type", v)
		}
		if a.Has("collection") {
			v, _ := a.Get("collection")
			op.Set("collection", v)
		}
		if m := a.Str("mode"); m != "" {
			op.Set("mode", m)
		}
		return write(a, []any{op}, labelOr(a, "tokens"))
	})

	add("get_design_system", z.Object(
		z.Field{Name: "include", Schema: z.Optional(z.Array(z.Enum("tokens", "components", "rules", "fonts")).Min(1).Max(4))},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		libs, err := store.inheritedDesignSystems(head.ID)
		if err != nil {
			return nil, err
		}
		return jsonResult(designSystemResult(head, libs, a.Strings("include"))), nil
	})

	add("set_design_rules", z.Object(
		z.Field{Name: "rules", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "id", Schema: core.DesignRuleIDSchema},
			z.Field{Name: "text", Schema: z.Optional(z.String().Min(1).Max(500))},
			z.Field{Name: "check", Schema: z.Optional(z.Nullable(core.DesignCheckSchema))},
			z.Field{Name: "remove", Schema: z.Optional(z.Bool())},
		)).Min(1).Max(200))},
		z.Field{Name: "fonts", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "id", Schema: core.DesignRuleIDSchema},
			z.Field{Name: "family", Schema: z.Optional(z.String().Min(1).Max(200))},
			z.Field{Name: "role", Schema: z.Optional(z.Nullable(z.String().Min(1).Max(60)))},
			z.Field{Name: "token", Schema: z.Optional(z.Nullable(core.TokenNameSchema))},
			z.Field{Name: "fontKeys", Schema: z.Optional(z.Nullable(z.Array(core.FontAssetNameSchema).Max(16)))},
			z.Field{Name: "fallback", Schema: z.Optional(z.Nullable(z.String().Max(200)))},
			z.Field{Name: "provider", Schema: z.Optional(z.Nullable(core.DesignFontProviderSchema))},
			z.Field{Name: "remove", Schema: z.Optional(z.Bool())},
		)).Min(1).Max(50))},
		z.Field{Name: "groups", Schema: z.Optional(z.Nullable(z.Array(z.Object(
			z.Field{Name: "name", Schema: z.String().Min(1).Max(80)},
			z.Field{Name: "components", Schema: z.Array(z.String()).Max(200)},
		)).Max(50)))},
		z.Field{Name: "pages", Schema: z.Optional(z.Nullable(z.Array(z.String()).Max(50)))},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		libs, err := store.inheritedDesignSystems(head.ID)
		if err != nil {
			return nil, err
		}
		next, err := mergeDesignRules(head.Doc, libs, a)
		if err != nil {
			return nil, err
		}
		if a.Str("workspaceId") == "" {
			a.Set("workspaceId", head.ID)
		}
		return write(a, []any{jsonv.NewObject("op", "set_design_system", "designSystem", next)}, labelOr(a, "design rules"))
	})

	add("step_history", z.Object(
		z.Field{Name: "direction", Schema: z.Enum("undo", "redo")},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		dir := a.Str("direction")
		isRedo := dir == "redo"
		ok, head, err := store.StepIn(a.Str("workspaceId"), m.actorName(), isRedo)
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		out := jsonv.NewObject("direction", dir, "applied", ok)
		if isRedo {
			out.Set("redone", ok)
		} else {
			out.Set("undone", ok)
		}
		out.Set("version", float64(head.Version))
		out.Set("canUndo", head.CanUndo)
		out.Set("canRedo", head.CanRedo)
		stamp(out, head)
		return jsonResult(out), nil
	})

	add("get_history", z.Object(
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(200), 20.0)},
		cursorField(),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		limit := int(a.Num("limit"))
		qHash := CursorQueryHash("get_history", a.Str("workspaceId"))
		offset, err := decodePageOffset(a.Str("cursor"), qHash)
		if err != nil {
			return nil, err
		}
		v, err := store.HistoryViewIn(a.Str("workspaceId"), offset+limit+1)
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		if offset > len(v.Entries) {
			return nil, InvalidCursorError("cursor offset exceeds history entries")
		}
		end := len(v.Entries) - offset
		start := end - limit
		nextCursor := ""
		if start > 0 {
			nextCursor = EncodeIntCursor(qHash, int64(offset+limit))
		} else {
			start = 0
		}
		out := jsonv.NewObject("entries", jsonv.FromGo(v.Entries[start:end]), "redo", jsonv.FromGo(v.Redo), "steps", jsonv.FromGo(v.Steps), "canUndo", v.CanUndo, "canRedo", v.CanRedo)
		if v.OpenBatch != nil {
			out.Set("openBatch", jsonv.FromGo(v.OpenBatch))
		}
		setNextCursor(out, nextCursor)
		return jsonResult(out), nil
	})

	add("list_workspaces", z.Object(
		z.Field{Name: "includeArchived", Schema: z.Optional(z.Bool())},
		z.Field{Name: "limit", Schema: z.Optional(z.Int().Min(1).Max(200))},
		cursorField(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		ws, err := store.ListWorkspacesFiltered(a.Bool("includeArchived"), false)
		if err != nil {
			return nil, err
		}
		folders, err := store.ListFolders()
		if err != nil {
			return nil, err
		}
		qHash := CursorQueryHash("list_workspaces", fmt.Sprint(a.Bool("includeArchived")))
		limit := 0
		if a.Has("limit") {
			limit = int(a.Num("limit"))
		} else if a.Has("cursor") {
			limit = 50
		}
		page, nextCursor, err := paginateSlice(ws, a.Str("cursor"), qHash, limit)
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject("active", store.DocID(), "workspaces", jsonv.FromGo(page), "folders", jsonv.FromGo(folders))
		setNextCursor(out, nextCursor)
		return jsonResult(out), nil
	})
	add("manage_workspace", z.Object(
		z.Field{Name: "action", Schema: z.Enum("open", "rename", "move", "archive", "unarchive", "favorite", "unfavorite", "set_cover")},
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Min(1).Max(120))},
		z.Field{Name: "folderId", Schema: z.Optional(z.Nullable(z.String().Max(64)))},
		optStr("rootId"),
		optStr("image"),
		z.Field{Name: "clear", Schema: z.Optional(z.Bool())},
		z.Field{Name: "fit", Schema: z.Optional(z.Enum("cover", "contain"))},
		optStr("background"),
		z.Field{Name: "live", Schema: z.Optional(z.Bool())},
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		id := a.Str("id")
		action := a.Str("action")
		if a.Has("name") && action != "rename" {
			return nil, fmt.Errorf(`name is only used with action "rename", not %q`, action)
		}
		if a.Has("folderId") && action != "move" {
			return nil, fmt.Errorf(`folderId is only used with action "move", not %q`, action)
		}
		if action != "set_cover" && (a.Has("rootId") || a.Has("image") || a.Has("clear") || a.Has("fit") || a.Has("background") || a.Has("live")) {
			return nil, fmt.Errorf(`rootId, image, clear, fit, background, and live are only used with action "set_cover", not %q`, action)
		}
		switch action {
		case "open":
			info, err := store.OpenWorkspace(id, m.actorName())
			if errors.Is(err, ErrNoWorkspace) {
				return nil, fmt.Errorf(`workspace "%s" does not exist (see list_workspaces)`, id)
			}
			if err != nil {
				return nil, err
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "version", float64(store.Version()))), nil
		case "rename":
			if !a.Has("name") {
				return nil, errors.New(`action "rename" requires name`)
			}
			info, err := store.RenameWorkspace(id, a.Str("name"), m.actorName())
			if errors.Is(err, ErrNoWorkspace) {
				return nil, fmt.Errorf(`workspace "%s" does not exist (see list_workspaces)`, id)
			}
			if err != nil {
				return nil, err
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info))), nil
		case "move":
			folderID := ""
			if v, ok := a.Get("folderId"); ok && v != nil {
				s, ok := v.(string)
				if !ok {
					return nil, errors.New("folderId must be a string or null")
				}
				folderID = s
			}
			info, err := store.MoveWorkspace(id, folderID, m.actorName())
			switch {
			case errors.Is(err, ErrNoWorkspace):
				return nil, fmt.Errorf(`workspace "%s" does not exist (see list_workspaces)`, id)
			case errors.Is(err, ErrNoFolder):
				return nil, fmt.Errorf(`folder "%s" does not exist (see list_workspaces)`, strings.TrimSpace(folderID))
			case err != nil:
				return nil, err
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info))), nil
		case "archive":
			info, err := store.ArchiveWorkspace(id, m.actorName())
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID())), nil
		case "unarchive":
			info, err := store.UnarchiveWorkspace(id, m.actorName())
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID())), nil
		case "favorite":
			info, err := store.FavoriteWorkspace(id, m.actorName())
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID())), nil
		case "unfavorite":
			info, err := store.UnfavoriteWorkspace(id, m.actorName())
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID())), nil
		case "set_cover":
			fit := a.Str("fit")
			bg := a.Str("background")
			live := a.Bool("live")
			if live && (a.Bool("clear") || a.Str("image") != "") {
				return nil, errors.New("live cover can only be set from a screenshot (not with image or clear)")
			}
			var info WorkspaceInfo
			var err error
			switch {
			case a.Bool("clear"):
				if a.Str("image") != "" || a.Str("rootId") != "" {
					return nil, errors.New("pass only one of rootId, image or clear")
				}
				if a.Has("fit") || bg != "" {
					return nil, errors.New("fit and background cannot be combined with clear")
				}
				info, err = store.ClearCover(id)
			case a.Str("image") != "":
				if a.Str("rootId") != "" {
					return nil, errors.New("pass only one of rootId, image or clear")
				}
				raw := a.Str("image")
				if i := strings.Index(raw, ";base64,"); strings.HasPrefix(raw, "data:") && i > 0 {
					raw = raw[i+len(";base64,"):]
				}
				data, derr := base64.StdEncoding.DecodeString(raw)
				if derr != nil {
					return nil, errors.New("image must be base64 (or a data: URL with ;base64,)")
				}
				if fit == "contain" {
					data, derr = export.FitCoverContain(data, bg)
					if derr != nil {
						return nil, derr
					}
				}
				info, err = store.SetCover(id, data)
				if err == nil {
					_ = store.SetLiveCover(id, nil)
				}
			default:
				if m.shot == nil {
					return nil, errors.New("screenshot unavailable on this server: pass image instead")
				}
				doc, derr := store.WorkspaceDocument(id)
				if derr != nil {
					err = derr
					break
				}
				png, _, _, serr := m.shot.ScreenshotMode(ctx, doc, a.Str("rootId"), 1, "")
				if serr != nil {
					return nil, serr
				}
				if fit == "contain" {
					png, serr = export.FitCoverContain(png, bg)
					if serr != nil {
						return nil, serr
					}
				}
				info, err = store.SetCover(id, png)
				if err == nil {
					if live {
						store.SetCoverRenderer(m.shot)
						_ = store.SetLiveCover(id, &LiveCoverConfig{RootID: a.Str("rootId"), Fit: fit, Background: bg})
					} else {
						_ = store.SetLiveCover(id, nil)
					}
				}
			}
			switch {
			case errors.Is(err, ErrNoWorkspace):
				return nil, fmt.Errorf(`workspace "%s" does not exist (see list_workspaces)`, id)
			case errors.Is(err, ErrBadCover):
				return nil, fmt.Errorf("%w (a screenshot that big: pass a smaller rootId)", err)
			case err != nil:
				return nil, err
			}
			return jsonResult(jsonv.NewObject("workspace", jsonv.FromGo(info), "live", store.IsLiveCover(id))), nil
		default:
			return nil, fmt.Errorf("unknown action %q", action)
		}
	})
	add("create_workspace", z.Object(
		z.Field{Name: "name", Schema: z.String().Max(120)},
		z.Field{Name: "page", Schema: z.Optional(z.Union(z.String().Min(1).Max(200), z.Bool()))},
	),
		func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
			page := ""
			switch v, _ := a.Get("page"); p := v.(type) {
			case string:
				page = strings.TrimSpace(p)
			case bool:
				if p {
					page = core.DefaultPageName(1, "en")
				}
			}
			info, err := store.CreateWorkspaceWithPage(a.Str("name"), page, m.actorName())
			if err != nil {
				return nil, err
			}
			out := jsonv.NewObject("workspace", jsonv.FromGo(info))
			if page != "" {
				head, err := store.ReadWorkspace(info.ID)
				if err != nil {
					return nil, err
				}
				if first := core.FirstPage(head.Doc); first != nil {
					out.Set("pageId", first.Str("id"))
				}
			}
			return jsonResult(out), nil
		})
	add("manage_folder", z.Object(
		z.Field{Name: "action", Schema: z.Enum("create", "rename")},
		z.Field{Name: "name", Schema: z.String().Min(1).Max(120)},
		z.Field{Name: "id", Schema: z.Optional(z.String().Min(1))},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		switch a.Str("action") {
		case "create":
			if a.Has("id") {
				return nil, errors.New(`id is only used with action "rename", not "create"`)
			}
			folder, err := store.CreateFolder(a.Str("name"))
			if err != nil {
				return nil, err
			}
			return jsonResult(jsonv.NewObject("folder", jsonv.FromGo(folder))), nil
		case "rename":
			id := a.Str("id")
			if id == "" {
				return nil, errors.New(`action "rename" requires id`)
			}
			folder, err := store.RenameFolder(id, a.Str("name"))
			if errors.Is(err, ErrNoFolder) {
				return nil, fmt.Errorf(`folder "%s" does not exist (see list_workspaces)`, id)
			}
			if err != nil {
				return nil, err
			}
			return jsonResult(jsonv.NewObject("folder", jsonv.FromGo(folder))), nil
		default:
			return nil, fmt.Errorf("unknown action %q", a.Str("action"))
		}
	})

	add("import_document", z.Object(
		z.Field{Name: "document", Schema: z.Object(z.Field{Name: "format", Schema: z.Optional(z.String())}).Catchall(z.Unknown())},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(120))},
		z.Field{Name: "place", Schema: placeSchema},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		doc, _ := a.Get("document")
		info, err := store.ImportWorkspace(doc, a.Str("name"), m.actorName())
		if err != nil {
			return nil, err
		}
		out := jsonv.NewObject("workspace", jsonv.FromGo(info), "active", store.DocID())
		if a.Has("place") {
			if p, _ := a.Get("place"); p != "none" {
				out.Set("warnings", []any{`import_document keeps the file's coordinates (place "none"): it stores a separate workspace. Use import_svg, import_html or import_image to place artwork on the current page`})
			}
		}
		return jsonResult(out), nil
	})
	add("delete_workspace", z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		optStr("confirmToken"),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		id, token := a.Str("id"), a.Str("confirmToken")
		if token == "" {
			summary, err := store.DescribeWorkspaceDeletion(id)
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			issued, ttl, err := store.IssueDeleteConfirm(id)
			if err != nil {
				return nil, workspaceActionError(id, err)
			}
			return jsonResult(jsonv.NewObject(
				"needsConfirmation", true,
				"summary", jsonv.FromGo(summary),
				"confirmToken", issued,
				"expiresInMs", float64(ttl),
			)), nil
		}
		if err := store.ConsumeDeleteConfirm(id, token); err != nil {
			switch {
			case errors.Is(err, ErrExpiredConfirmToken):
				return nil, fmt.Errorf(`confirmToken for workspace "%s" has expired: call delete_workspace without a token for a fresh summary`, id)
			case errors.Is(err, ErrBadConfirmToken):
				return nil, fmt.Errorf(`confirmToken is not valid for workspace "%s": it is single-use and tied to one workspace, so call delete_workspace without a token again to get the summary and a new token`, id)
			default:
				return nil, workspaceActionError(id, err)
			}
		}
		active, err := store.DeleteWorkspace(id, m.actorName())
		if err != nil {
			return nil, workspaceActionError(id, err)
		}
		return jsonResult(jsonv.NewObject("deleted", id, "active", active, "notice", "tell the human what was deleted: see list_workspace_ops for the entry")), nil
	})

	add("list_workspace_ops", z.Object(
		z.Field{Name: "limit", Schema: z.Default(z.Int().Min(1).Max(200), 20.0)},
		cursorField(),
		optStr("workspaceId"),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		limit := int(a.Num("limit"))
		qHash := CursorQueryHash("list_workspace_ops", a.Str("workspaceId"))
		offset, err := decodePageOffset(a.Str("cursor"), qHash)
		if err != nil {
			return nil, err
		}
		entries, err := store.ListWorkspaceOps(offset+limit+1, a.Str("workspaceId"))
		if err != nil {
			return nil, err
		}
		if offset > len(entries) {
			return nil, InvalidCursorError("cursor offset exceeds workspace ops")
		}
		nextCursor := ""
		end := offset + limit
		if len(entries) > end {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		} else {
			end = len(entries)
		}
		out := jsonv.NewObject("entries", jsonv.FromGo(entries[offset:end]))
		setNextCursor(out, nextCursor)
		return jsonResult(out), nil
	})

	add("lint_design", z.Object(
		optStr("rootId"),
		z.Field{Name: "rootIds", Schema: z.Optional(z.Array(z.String()).Max(50))},
		z.Field{Name: "minSeverity", Schema: z.Optional(z.Enum("info", "warning", "error"))},
		z.Field{Name: "minFontSize", Schema: z.Optional(z.Number().Min(1).Max(1000))},
		z.Field{Name: "maxIds", Schema: z.Default(z.Int().Min(1).Max(50), 8.0)},
		z.Field{Name: "issues", Schema: z.Optional(z.Bool())},
		z.Field{Name: "ignoreRules", Schema: z.Optional(z.Array(z.String()).Max(100))},
		z.Field{Name: "report", Schema: z.Optional(z.Enum("contrast"))},
		z.Field{Name: "limit", Schema: z.Optional(z.Int().Min(1).Max(500))},
		cursorField(),
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		d := head.Doc
		libs, err := store.inheritedDesignSystems(head.ID)
		if err != nil {
			return nil, err
		}
		roots := []string{}
		if id := a.Str("rootId"); id != "" {
			roots = append(roots, id)
		}
		roots = append(roots, a.Strings("rootIds")...)
		seen := map[string]bool{}
		opts := core.LintOpts{MinSeverity: a.Str("minSeverity"), Inherited: inheritedOf(libs)}
		for _, id := range roots {
			if seen[id] {
				continue
			}
			seen[id] = true
			if core.GetNode(d, id) == nil {
				return nil, fmt.Errorf(`node "%s" does not exist`, id)
			}
			if opts.RootID == "" {
				opts.RootID = id
			} else {
				opts.RootIDs = append(opts.RootIDs, id)
			}
		}
		if _, ok := a.Get("minFontSize"); ok {
			opts.MinFontSize = a.Num("minFontSize")
		}
		var pairs []core.ContrastPair
		if a.Str("report") == "contrast" {
			pairs = []core.ContrastPair{}
			opts.Contrast = &pairs
		}
		fonts, cancelFonts := layoutFontsOf(ctx, m.shot, d)
		defer cancelFonts()
		opts.Fonts = fonts
		issues := core.LintDocumentOpts(d, opts)
		skip := a.Strings("ignoreRules")
		if opts.MinSeverity != "error" && !slices.Contains(skip, "missing-glyph") {
			issues = append(issues, missingGlyphLintWith(d, roots, fonts)...)
		}
		if len(skip) > 0 {
			kept := issues[:0:0]
			for _, i := range issues {
				if !slices.Contains(skip, i.Rule) {
					kept = append(kept, i)
				}
			}
			issues = kept
		}
		maxIDs := int(a.Num("maxIds"))
		groups := core.GroupLint(issues, maxIDs)
		groupObjs := make([]any, 0, len(groups))
		for _, g := range groups {
			groupObjs = append(groupObjs, jsonv.NewObject(
				"rule", g.Rule,
				"severity", g.Severity,
				"count", float64(g.Count),
				"nodeIds", jsonv.FromGo(g.NodeIDs),
				"message", g.Message,
				"ignoreHint", fmt.Sprintf("To silence intentional cases on specific nodes, set lintIgnore: [%q] on those nodes (or pass ignoreRules: [%q] to lint_design).", g.Rule, g.Rule),
			))
		}
		counts := map[string]int{"error": 0, "warning": 0, "info": 0}
		for _, i := range issues {
			counts[i.Severity]++
		}
		out := jsonv.NewObject(
			"ok", counts["error"] == 0,
			"counts", jsonv.NewObject("error", float64(counts["error"]), "warning", float64(counts["warning"]), "info", float64(counts["info"])),
			"groups", groupObjs,
		)
		if show, has := a.Get("issues"); !has || show != false {
			pageIssues := issues
			nextCursor := ""
			if a.Has("limit") || a.Has("cursor") {
				qHash := CursorQueryHash("lint_design", head.ID, strings.Join(roots, ","), a.Str("minSeverity"), fmt.Sprint(opts.MinFontSize), strings.Join(skip, ","))
				limit := 100
				if a.Has("limit") {
					limit = int(a.Num("limit"))
				}
				var perr error
				pageIssues, nextCursor, perr = paginateSlice(issues, a.Str("cursor"), qHash, limit)
				if perr != nil {
					return nil, perr
				}
			}
			out.Set("issues", jsonv.FromGo(pageIssues))
			setNextCursor(out, nextCursor)
		}
		if pairs != nil {
			skip := a.Strings("ignoreRules")
			kept := []core.ContrastPair{}
			for _, p := range pairs {
				rule := "contrast"
				if p.Kind == "non-text" {
					rule = "non-text-contrast"
				}
				if !slices.Contains(skip, rule) {
					kept = append(kept, p)
				}
			}
			out.Set("contrast", jsonv.FromGo(kept))
		}
		return jsonResult(out), nil
	})

	add("render_screenshot", z.Object(
		optStr("rootId"),
		z.Field{Name: "rootIds", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(50))},
		z.Field{Name: "format", Schema: z.Optional(z.Enum("png", "jpeg", "webp", "avif", "pdf", "svg", "mp4", "webm", "gif", "animated-webp"))},
		z.Field{Name: "scale", Schema: z.Default(z.Number().Min(0.1).Max(4), 1.0)},
		z.Field{Name: "fps", Schema: z.Optional(z.Int().Min(core.VideoMinFPS).Max(core.VideoMaxFPS))},
		z.Field{Name: "loop", Schema: z.Optional(z.Bool())},
		z.Field{Name: "layout", Schema: z.Optional(z.Enum("grid"))},
		z.Field{Name: "columns", Schema: z.Optional(z.Int().Min(1).Max(12))},
		z.Field{Name: "gap", Schema: z.Optional(z.Number().Min(0).Max(200))},
		optStr("background"),
		optStr("path"),
		z.Field{Name: "mode", Schema: z.Optional(core.ModeNameSchema)},
		z.Field{Name: "renderer", Schema: z.Optional(z.Enum("dom", "wasm"))},
		spriteFrameField(),
		z.Field{Name: "onion", Schema: onionFieldSchema()},
		optStr("compare"),
		z.Field{Name: "grid", Schema: z.Optional(z.Union(z.Bool(), z.Object(
			z.Field{Name: "step", Schema: z.Optional(z.Number().Positive())},
			z.Field{Name: "labels", Schema: z.Optional(z.Bool())},
			optStr("color"),
		)))},
		z.Field{Name: "region", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number()},
			z.Field{Name: "y", Schema: z.Number()},
			z.Field{Name: "width", Schema: z.Number().Positive()},
			z.Field{Name: "height", Schema: z.Number().Positive()},
		))},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		rootID := a.Str("rootId")
		rootIDs := a.Strings("rootIds")
		if rootID != "" && len(rootIDs) > 0 {
			return nil, errors.New("pass either rootId or rootIds, not both")
		}
		if len(rootIDs) == 0 && (a.Has("layout") || a.Has("columns") || a.Has("gap") || a.Has("background")) {
			return nil, errors.New("layout, columns, gap, and background are only used with rootIds")
		}
		formatProvided := a.Has("format")
		format := a.Str("format")
		if format == "" {
			format = "png"
		}
		scale := a.Num("scale")
		isVideo := export.IsVideoFormat(format)
		if !isVideo && (a.Has("fps") || a.Has("loop")) {
			return nil, errors.New(`fps and loop are only supported for video formats ("mp4", "webm", "gif", "animated-webp")`)
		}
		if isVideo {
			if len(rootIDs) > 0 {
				return nil, errors.New(`video export requires a single animated frame via rootId (not rootIds)`)
			}
			if rootID == "" {
				return nil, errors.New(`video export requires rootId pointing to an animated frame`)
			}
			if a.Has("mode") || a.Has("renderer") || a.Has("onion") || a.Has("compare") || a.Has("grid") || a.Has("region") {
				return nil, errors.New(`mode, renderer, onion, compare, grid, and region are not supported for video export`)
			}
			d, err := docOf(a)
			if err != nil {
				return nil, err
			}
			fps := core.VideoDefaultFPS
			if a.Has("fps") {
				fps = int(a.Num("fps"))
			}
			var loopOpt *bool
			if a.Has("loop") {
				v := a.Bool("loop")
				loopOpt = &v
			}
			out, err := exportVideo(ctx, m.shot, d, rootID, export.VideoOptions{
				Format: format,
				FPS:    fps,
				Scale:  scale,
				Loop:   loopOpt,
			})
			if err != nil {
				return nil, err
			}
			summary := fmt.Sprintf("%d×%d %s (%d frames @ %d fps, %dms)", out.Width, out.Height, out.Format, out.Frames, out.FPS, out.DurationMs)
			sc := jsonv.NewObject(
				"width", float64(out.Width),
				"height", float64(out.Height),
				"format", out.Format,
				"mimeType", out.Mime,
				"frames", float64(out.Frames),
				"fps", float64(out.FPS),
				"durationMs", float64(out.DurationMs),
				"loop", out.Loop,
				"scale", out.Scale,
				"bytes", float64(len(out.Data)),
				"warnings", jsonv.FromGo(append([]string{}, out.Warnings...)),
			)
			var content []any
			if rel := strings.TrimSpace(a.Str("path")); rel != "" {
				saved, werr := writeScreenshot(m.store.Path(), rel, out.Data)
				if werr != nil {
					return nil, werr
				}
				sc.Set("path", saved)
				summary += "\nsaved: " + saved
			} else if strings.HasPrefix(out.Mime, "image/") {
				content = append(content, jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(out.Data), "mimeType", out.Mime))
			} else {
				base := videoBaseName(d, rootID, "")
				content = append(content, jsonv.NewObject("type", "resource", "resource", jsonv.NewObject(
					"uri", "paprika://export/"+base+out.Ext,
					"mimeType", out.Mime,
					"blob", base64.StdEncoding.EncodeToString(out.Data),
				)))
			}
			if len(out.Warnings) > 0 {
				summary += "\nwarnings: " + strings.Join(out.Warnings, "; ")
			}
			content = append(content, jsonv.NewObject("type", "text", "text", summary))
			return jsonv.NewObject("content", content, "structuredContent", sc), nil
		}
		hasInspectOpts := a.Has("path") || a.Has("mode") || a.Has("renderer") || a.Has("onion") || a.Has("compare") || a.Has("grid") || a.Has("region")

		// Contact sheet (rootIds) or deliverable export path (absorbed from export_image).
		if len(rootIDs) > 0 || format != "png" || (formatProvided && !hasInspectOpts) {
			if hasInspectOpts && (len(rootIDs) > 0 || format != "png") {
				return nil, errors.New(`path, mode, renderer, onion, compare, grid, and region are only supported for single-root format "png"`)
			}
			d, err := docOf(a)
			if err != nil {
				return nil, err
			}
			d = core.SpriteFrameDoc(d, int(a.Num("frame")))
			if len(rootIDs) > 0 {
				for _, id := range rootIDs {
					if core.GetNode(d, id) == nil {
						return nil, fmt.Errorf(`node "%s" does not exist`, id)
					}
				}
				cols := 0
				if a.Has("columns") {
					cols = int(a.Num("columns"))
				}
				gap := 24.0
				if a.Has("gap") {
					gap = a.Num("gap")
				}
				bg := a.Str("background")
				if format == "pdf" {
					return nil, errors.New(`rootIds contact sheet supports png, jpeg, webp, avif, and svg (not pdf)`)
				}
				if format == "svg" {
					fonts, cancelFonts := layoutFontsOf(ctx, m.shot, d)
					defer cancelFonts()
					resolver := fontResolverOf(ctx, m.shot)
					tiles := make([]export.SVGContactTile, 0, len(rootIDs))
					warnings := []string{}
					for _, id := range rootIDs {
						var measure *core.Measure
						if fonts != nil {
							mLayout, merr := core.MeasureFromLayoutWith(d, id, fonts)
							if merr != nil {
								return nil, merr
							}
							measure = &mLayout
						}
						r, serr := export.ExportSVGWithFonts(d, id, measure, resolver)
						if serr != nil {
							return nil, serr
						}
						tiles = append(tiles, export.SVGContactTile{RootID: id, SVG: r.SVG, Width: r.Width, Height: r.Height})
						warnings = append(warnings, r.Warnings...)
					}
					sheet, cerr := export.ComposeContactSheetSVG(tiles, cols, gap, bg)
					if cerr != nil {
						return nil, cerr
					}
					content := []any{jsonv.NewObject("type", "text", "text", sheet.SVG)}
					if len(warnings) > 0 {
						content = append(content, jsonv.NewObject("type", "text", "text", "warnings: "+strings.Join(warnings, "; ")))
					}
					sc := jsonv.NewObject(
						"width", float64(sheet.Width),
						"height", float64(sheet.Height),
						"format", "svg",
						"mimeType", "image/svg+xml",
						"svg", sheet.SVG,
						"items", jsonv.FromGo(sheet.Items),
						"warnings", jsonv.FromGo(warnings),
					)
					return jsonv.NewObject("content", content, "structuredContent", sc), nil
				}
				tiles := make([]export.ContactTile, 0, len(rootIDs))
				warnings := []string{}
				usedScale := scale
				for _, id := range rootIDs {
					tileOut, terr := m.exportImage(ctx, d, id, export.FormatPNG, scale)
					if terr != nil {
						return nil, terr
					}
					tiles = append(tiles, export.ContactTile{RootID: id, PNG: tileOut.Data})
					warnings = append(warnings, tileOut.Warnings...)
					if tileOut.Scale > 0 && tileOut.Scale < usedScale {
						usedScale = tileOut.Scale
					}
				}
				scaledGap := int(math.Round(gap * usedScale))
				sheet, cerr := export.ComposeContactSheet(tiles, cols, scaledGap, bg, format)
				if cerr != nil {
					return nil, cerr
				}
				warnings = append(warnings, sheet.Warnings...)
				content := []any{
					jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(sheet.Data), "mimeType", sheet.Mime),
					jsonv.NewObject("type", "text", "text", fmt.Sprintf("%d×%d %s (%d items)", sheet.Width, sheet.Height, sheet.Format, len(sheet.Items))),
				}
				sc := jsonv.NewObject(
					"width", float64(sheet.Width),
					"height", float64(sheet.Height),
					"format", sheet.Format,
					"mimeType", sheet.Mime,
					"scale", usedScale,
					"items", jsonv.FromGo(sheet.Items),
					"warnings", jsonv.FromGo(warnings),
				)
				return jsonv.NewObject("content", content, "structuredContent", sc), nil
			}
			if format == "svg" {
				fonts, cancelFonts := layoutFontsOf(ctx, m.shot, d)
				defer cancelFonts()
				var measure *core.Measure
				if fonts != nil {
					mLayout, err := core.MeasureFromLayoutWith(d, rootID, fonts)
					if err != nil {
						return nil, err
					}
					measure = &mLayout
				}
				r, err := export.ExportSVGWithFonts(d, rootID, measure, fontResolverOf(ctx, m.shot))
				if err != nil {
					return nil, err
				}
				content := []any{jsonv.NewObject("type", "text", "text", r.SVG)}
				if len(r.Warnings) > 0 {
					content = append(content, jsonv.NewObject("type", "text", "text", "warnings: "+strings.Join(r.Warnings, "; ")))
				}
				sc := jsonv.NewObject(
					"width", math.Ceil(r.Width),
					"height", math.Ceil(r.Height),
					"format", "svg",
					"mimeType", "image/svg+xml",
					"svg", r.SVG,
					"warnings", jsonv.FromGo(r.Warnings),
				)
				return jsonv.NewObject("content", content, "structuredContent", sc), nil
			}
			out, err := m.exportImage(ctx, d, rootID, format, scale)
			if err != nil {
				return nil, err
			}
			content := []any{
				jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(out.Data), "mimeType", out.Mime),
				jsonv.NewObject("type", "text", "text", fmt.Sprintf("%d×%d %s", out.Width, out.Height, out.Format)),
			}
			sc := jsonv.NewObject(
				"width", float64(out.Width),
				"height", float64(out.Height),
				"format", out.Format,
				"mimeType", out.Mime,
				"scale", out.Scale,
				"warnings", jsonv.FromGo(out.Warnings),
			)
			return jsonv.NewObject("content", content, "structuredContent", sc), nil
		}

		if m.shot == nil {
			return nil, errors.New("screenshot unavailable on this server")
		}
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		onion, err := parseOnionArg(a)
		if err != nil {
			return nil, err
		}
		if a.Str("renderer") == "wasm" && onion != nil {
			return nil, errors.New(`renderer "wasm" paints the canvas as the app shows it and does not take "onion"; omit onion or use renderer "dom"`)
		}
		if onion != nil {
			targetSprite := ""
			if rid := a.Str("rootId"); rid != "" {
				if rn := core.GetNode(d, rid); rn != nil && rn.Str("type") == "sprite" {
					targetSprite = rid
				}
			}
			d, err = core.SpriteOnionFrameDoc(d, int(a.Num("frame")), onion, targetSprite)
			if err != nil {
				return nil, err
			}
		} else {
			d = core.SpriteFrameDoc(d, int(a.Num("frame")))
		}
		var png []byte
		var w, h int
		if a.Str("renderer") == "wasm" {
			ws, ok := m.shot.(WASMScreenshotter)
			if !ok {
				return nil, errors.New(`renderer "wasm" is not available on this server`)
			}
			if a.Num("frame") > 0 {
				return nil, errors.New(`renderer "wasm" paints the canvas as the app shows it and does not take "frame"; omit frame or use renderer "dom"`)
			}
			if a.Str("mode") != "" {
				return nil, errors.New(`renderer "wasm" paints the canvas as the app shows it and does not take "mode"; omit mode or use renderer "dom"`)
			}
			head, herr := store.ReadWorkspace(a.Str("workspaceId"))
			if herr != nil {
				return nil, wsErr(a.Str("workspaceId"), herr)
			}
			png, w, h, err = ws.ScreenshotWASM(ctx, head.ID, d, a.Str("rootId"), a.Num("scale"))
		} else {
			png, w, h, err = m.shot.ScreenshotMode(ctx, d, a.Str("rootId"), a.Num("scale"), a.Str("mode"))
		}
		if err != nil {
			return nil, err
		}
		var fontWarnings []any
		if fn, ok := m.shot.(fontNoter); ok && a.Str("renderer") != "wasm" {
			for _, n := range fn.FontNotes(d, a.Str("rootId"), a.Str("mode")) {
				fontWarnings = append(fontWarnings, n)
			}
		}
		painter := ""
		if pn, ok := m.shot.(painterNoter); ok {
			var notes []string
			mode := a.Str("mode")
			if a.Str("renderer") == "wasm" {
				mode = ""
			}
			painter, notes = pn.PainterNotes(d, a.Str("rootId"), mode, a.Str("renderer") == "wasm")
			for _, n := range notes {
				fontWarnings = append(fontWarnings, n)
			}
		}
		grid, err := parseGridArg(a)
		if err != nil {
			return nil, err
		}
		region := parseRegionArg(a)
		var gridStep float64
		var usedRegion *Region
		if grid != nil || region != nil {
			fw, fh := frameSize(d, a.Str("rootId"), w, h, a.Num("scale"))
			png, w, h, gridStep, usedRegion, err = annotateShot(png, fw, fh, float64(w)/fw, region, grid)
			if err != nil {
				return nil, err
			}
		}
		compared := false
		if src := strings.TrimSpace(a.Str("compare")); src != "" {
			img, _, lerr := loadImportImage(src)
			if lerr != nil {
				return nil, lerr
			}
			png, w, h, err = composeSideBySide(png, img.data)
			if err != nil {
				return nil, err
			}
			compared = true
		}
		shotText := fmt.Sprintf("%d×%dpx", w, h)
		if painter != "" {
			shotText += ", drawn by " + painter
		}
		if compared {
			shotText += " side by side"
		}
		if gridStep > 0 {
			shotText += ", grid step " + formatGridValue(gridStep)
		}
		if usedRegion != nil {
			shotText += fmt.Sprintf(", region x=%s y=%s %s×%s", formatGridValue(usedRegion.X), formatGridValue(usedRegion.Y), formatGridValue(usedRegion.W), formatGridValue(usedRegion.H))
		}
		if onion != nil {
			shotText += ", onion skin"
		}
		extras := func(o *jsonv.Object) {
			o.Set("format", "png")
			o.Set("mimeType", "image/png")
			if painter != "" {
				o.Set("painter", painter)
			}
			if len(fontWarnings) > 0 {
				o.Set("warnings", fontWarnings)
			}
			if gridStep > 0 {
				o.Set("grid", jsonv.NewObject("step", gridStep))
			}
			if usedRegion != nil {
				o.Set("region", jsonv.NewObject("x", usedRegion.X, "y", usedRegion.Y, "width", usedRegion.W, "height", usedRegion.H))
			}
			if onion != nil {
				o.Set("onion", onionSummaryObject(onion))
			}
		}
		if rel := a.Str("path"); rel != "" {
			abs, werr := writeScreenshot(store.Path(), rel, png)
			if werr != nil {
				return nil, werr
			}
			out := jsonv.NewObject("path", abs, "width", float64(w), "height", float64(h))
			if url := screenshotURL(m.shot, png); url != "" {
				out.Set("url", url)
			}
			if compared {
				out.Set("compare", true)
			}
			extras(out)
			return jsonResult(out), nil
		}
		structured := jsonv.NewObject("width", float64(w), "height", float64(h))
		if url := screenshotURL(m.shot, png); url != "" {
			structured.Set("url", url)
		}
		if compared {
			structured.Set("compare", true)
		}
		extras(structured)
		if len(fontWarnings) > 0 {
			parts := make([]string, len(fontWarnings))
			for i, w := range fontWarnings {
				parts[i] = w.(string)
			}
			shotText += "\nwarnings: " + strings.Join(parts, "; ")
		}
		return jsonv.NewObject("content", []any{
			jsonv.NewObject("type", "image", "data", base64.StdEncoding.EncodeToString(png), "mimeType", "image/png"),
			jsonv.NewObject("type", "text", "text", shotText),
		}, "structuredContent", structured), nil
	})

	add("export_code", z.Object(
		z.Field{Name: "rootId", Schema: z.String()},
		z.Field{Name: "format", Schema: z.Default(z.Enum("html", "react", "svg", "tailwind", "tailwind-html", "css-modules", "angular", "svelte"), "react")},
		z.Field{Name: "cssVariables", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "fonts", Schema: z.Default(z.Enum("link", "embed", "none"), "link")},
		spriteFrameField(),
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		d = core.SpriteFrameDoc(d, int(a.Num("frame")))
		rootID := a.Str("rootId")
		cssVars := a.Bool("cssVariables")
		fontsMode := core.ExportFontsMode(a.Str("fonts"))
		codeOpts := core.ExportCodeOptions{CSSVariables: cssVars, Fonts: fontsMode}
		appendFontFiles := func(content []any, files []core.ExportFontFile) ToolResult {
			for _, f := range files {
				content = append(content, jsonv.NewObject("type", "text", "text", "/* "+f.Path+" */\n"+f.Src))
			}
			return jsonv.NewObject("content", content)
		}
		switch a.Str("format") {
		case "html":
			html, _, err := core.RenderHTML(d, core.RenderOptions{RootID: rootID, CSSVariables: cssVars, Fonts: fontsMode})
			if err != nil {
				return nil, err
			}
			plan := core.BuildExportFontPlan(d, rootID, fontsMode)
			if len(plan.Files) > 0 {
				return appendFontFiles([]any{jsonv.NewObject("type", "text", "text", html)}, plan.Files), nil
			}
			return textResult(html), nil
		case "react":
			code, err := core.ExportReactOpts(d, rootID, codeOpts)
			if err != nil {
				return nil, err
			}
			plan := core.BuildExportFontPlan(d, rootID, fontsMode)
			if len(plan.Files) > 0 {
				return appendFontFiles([]any{jsonv.NewObject("type", "text", "text", code)}, plan.Files), nil
			}
			return textResult(code), nil
		case "tailwind":
			code, err := core.ExportTailwindOpts(d, rootID, codeOpts)
			if err != nil {
				return nil, err
			}
			plan := core.BuildExportFontPlan(d, rootID, fontsMode)
			if len(plan.Files) > 0 {
				return appendFontFiles([]any{jsonv.NewObject("type", "text", "text", code)}, plan.Files), nil
			}
			return textResult(code), nil
		case "tailwind-html":
			html, _, err := core.RenderTailwindHTML(d, core.RenderOptions{RootID: rootID, CSSVariables: cssVars, Fonts: fontsMode})
			if err != nil {
				return nil, err
			}
			plan := core.BuildExportFontPlan(d, rootID, fontsMode)
			if len(plan.Files) > 0 {
				return appendFontFiles([]any{jsonv.NewObject("type", "text", "text", html)}, plan.Files), nil
			}
			return textResult(html), nil
		case "css-modules":
			mod, err := core.ExportCSSModulesOpts(d, rootID, codeOpts)
			if err != nil {
				return nil, err
			}
			return appendFontFiles([]any{
				jsonv.NewObject("type", "text", "text", "// "+strings.TrimSuffix(mod.FileName, ".module.css")+".tsx\n"+mod.Component),
				jsonv.NewObject("type", "text", "text", "/* "+mod.FileName+" */\n"+mod.CSS),
			}, mod.FontFiles), nil
		case "angular":
			ang, err := core.ExportAngularOpts(d, rootID, codeOpts)
			if err != nil {
				return nil, err
			}
			return appendFontFiles([]any{
				jsonv.NewObject("type", "text", "text", "// "+ang.FileBase+".component.ts\n"+ang.Typescript),
				jsonv.NewObject("type", "text", "text", "<!-- "+ang.FileBase+".component.html -->\n"+ang.Template),
				jsonv.NewObject("type", "text", "text", "/* "+ang.FileBase+".component.css */\n"+ang.Styles),
			}, ang.FontFiles), nil
		case "svelte":
			sv, err := core.ExportSvelteOpts(d, rootID, codeOpts)
			if err != nil {
				return nil, err
			}
			if len(sv.FontFiles) > 0 {
				return appendFontFiles([]any{jsonv.NewObject("type", "text", "text", "<!-- "+sv.FileName+" -->\n"+sv.Source)}, sv.FontFiles), nil
			}
			return textResult("<!-- " + sv.FileName + " -->\n" + sv.Source), nil
		}
		fonts, cancelFonts := layoutFontsOf(ctx, m.shot, d)
		defer cancelFonts()
		var measure *core.Measure
		if fonts != nil {
			mLayout, err := core.MeasureFromLayoutWith(d, a.Str("rootId"), fonts)
			if err != nil {
				return nil, err
			}
			measure = &mLayout
		}
		r, err := export.ExportSVGWithFonts(d, a.Str("rootId"), measure, fontResolverOf(ctx, m.shot))
		if err != nil {
			return nil, err
		}
		content := []any{jsonv.NewObject("type", "text", "text", r.SVG)}
		if len(r.Warnings) > 0 {
			content = append(content, jsonv.NewObject("type", "text", "text", "warnings: "+strings.Join(r.Warnings, "; ")))
		}
		return jsonv.NewObject("content", content), nil
	})

	importFields := func(first ...z.Field) *z.ObjectSchema {
		return z.Object(append(first,
			z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
			z.Field{Name: "x", Schema: z.Optional(z.Number())},
			z.Field{Name: "y", Schema: z.Optional(z.Number())},
			z.Field{Name: "place", Schema: placeSchema},
			z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
			label(), batch(), workspaceID(),
		)...)
	}
	importWrite := func(r core.ImportResult, a *jsonv.Object, def string) (ToolResult, error) {
		if len(r.Nodes) == 0 {
			msg := strings.Join(r.Warnings, "; ")
			if msg == "" {
				msg = "nothing to import"
			}
			return nil, errors.New(msg)
		}
		parent, _ := a.Get("parentId")
		here, err := docOf(a)
		if err != nil {
			return nil, err
		}
		p, usePlace := importPlace(here, a)
		if !usePlace && a.Str("place") == "none" && (a.Has("x") || a.Has("y")) {
			for _, n := range r.Nodes {
				if w := pinAbsolute(here, parent, n); w != "" {
					r.Warnings = append(r.Warnings, w)
				}
			}
		}
		ops := make([]any, len(r.Nodes))
		for i, n := range r.Nodes {
			op := jsonv.NewObject("op", "create", "parentId", parent, "node", n)
			if usePlace {
				op.Set("place", p)
			}
			ops[i] = op
		}
		res, head, err := applyHere(a, ops, labelOr(a, def))
		if err != nil {
			return nil, err
		}
		ws := make([]any, len(r.Warnings))
		for i, w := range r.Warnings {
			ws[i] = w
		}
		for _, w := range core.OverlapWarnings(head.Doc, res.Created) {
			ws = append(ws, w)
		}
		if wantCompact(a, len(res.Created)) {
			_, roots, _, lines := createdShape(head.Doc, res.Created)
			out := jsonv.NewObject("roots", roots, "totalCreated", float64(len(res.Created)), "version", float64(head.Version), "warnings", ws)
			stamp(out, head)
			tr := jsonResult(out)
			if len(lines) > 0 {
				tr.Set("content", append(tr.Arr("content"), jsonv.NewObject("type", "text", "text", strings.Join(lines, "\n"))))
			}
			return tr, nil
		}
		out := jsonv.NewObject("created", []any{}, "version", float64(head.Version), "warnings", ws)
		stamp(out, head)
		return resultWithRoots(out, head.Doc, res.Created), nil
	}
	importOpts := func(a *jsonv.Object) core.ImportOptions {
		o := core.ImportOptions{X: a.Num("x"), Y: a.Num("y")}
		if a.Has("name") {
			n := a.Str("name")
			o.Name = &n
		}
		return o
	}
	add("draw_diagram", z.Object(
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "direction", Schema: z.Default(z.Enum("down", "right"), "down")},
		z.Field{Name: "gap", Schema: z.Default(z.Number().Min(0).Max(2000), 64.0)},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		z.Field{Name: "relayout", Schema: z.Default(z.Bool(), false)},
		z.Field{Name: "handDrawn", Schema: z.Optional(z.Bool())},
		z.Field{Name: "roughness", Schema: z.Optional(z.Number().Min(0.2).Max(3))},
		z.Field{Name: "nodes", Schema: z.Default(z.Array(z.Object(
			z.Field{Name: "id", Schema: z.String().Regex(`^[A-Za-z0-9_-]{1,64}$`, `/^[A-Za-z0-9_-]{1,64}$/`, "id must be [A-Za-z0-9_-]{1,64}")},
		).Catchall(z.Unknown())).Max(500), []any{})},
		z.Field{Name: "edges", Schema: z.Default(z.Array(z.Object(
			z.Field{Name: "from", Schema: z.String()},
			z.Field{Name: "to", Schema: z.String()},
			optStr("id"),
			z.Field{Name: "fromSide", Schema: z.Optional(core.ConnectorSideSchema)},
			z.Field{Name: "toSide", Schema: z.Optional(core.ConnectorSideSchema)},
			z.Field{Name: "route", Schema: z.Optional(z.Enum("straight", "elbow", "rounded", "curve"))},
			z.Field{Name: "radius", Schema: z.Optional(z.Number().Min(0).Max(1000))},
			z.Field{Name: "control", Schema: z.Optional(z.Object(
				z.Field{Name: "x", Schema: z.Number()},
				z.Field{Name: "y", Schema: z.Number()},
			))},
			z.Field{Name: "startArrow", Schema: z.Optional(z.Enum("none", "arrow"))},
			z.Field{Name: "endArrow", Schema: z.Optional(z.Enum("none", "arrow"))},
			z.Field{Name: "dashed", Schema: z.Optional(z.Bool())},
			z.Field{Name: "stroke", Schema: z.Optional(core.StrokeSchema)},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "label", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "handDrawn", Schema: z.Optional(z.Bool())},
			z.Field{Name: "roughness", Schema: z.Optional(z.Number().Min(0.2).Max(3))},
		)).Max(1000), []any{})},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		plan, err := core.DiagramOps(d, a)
		if err != nil {
			return nil, err
		}
		lbl := labelOr(a, "draw diagram ("+count(len(plan.Nodes))+" shapes, "+count(len(plan.Edges))+" connectors)")
		return writeWith(a, plan.Ops, lbl, "nodes", jsonv.FromGo(plan.Nodes), "edges", jsonv.FromGo(plan.Edges))
	})

	add("import_markup", importFields(
		z.Field{Name: "format", Schema: z.Enum("svg", "html")},
		z.Field{Name: "content", Schema: z.String().Min(1).Max(2_000_000)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "computed", Schema: z.Optional(z.Bool())},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		switch a.Str("format") {
		case "svg":
			if a.Has("computed") {
				return nil, errors.New(`computed is only used with format "html"`)
			}
			r, err := core.ImportSVG(a.Str("content"), importOpts(a))
			if err != nil {
				return nil, err
			}
			return importWrite(r, a, "import SVG")
		case "html":
			opts := importOpts(a)
			opts.Computed = a.Bool("computed")
			r, err := core.ImportHTML(a.Str("content"), opts)
			if err != nil {
				return nil, err
			}
			if opts.Computed {
				r.Warnings = append([]string{"styles were resolved from <style> rules and written inline"}, r.Warnings...)
			}
			return importWrite(r, a, "import HTML")
		default:
			return nil, fmt.Errorf("unknown format %q", a.Str("format"))
		}
	})
	add("import_image", importFields(
		z.Field{Name: "src", Schema: z.Optional(z.String().Min(1).Max(5_000_000))},
		z.Field{Name: "nodeId", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "resize", Schema: z.Optional(z.Union(
			z.Enum("qhd", "hd", "2k", "4k"),
			z.Object(
				z.Field{Name: "width", Schema: z.Number().Min(1).Max(100000)},
				z.Field{Name: "height", Schema: z.Number().Min(1).Max(100000)},
			),
		))},
		z.Field{Name: "width", Schema: z.Optional(z.Number().Min(1).Max(100000))},
		z.Field{Name: "fit", Schema: z.Optional(z.Enum("cover", "contain", "fill"))},
		z.Field{Name: "rendering", Schema: z.Optional(z.Enum("smooth", "pixelated"))},
		z.Field{Name: "crop", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number().Min(0)},
			z.Field{Name: "y", Schema: z.Number().Min(0)},
			z.Field{Name: "width", Schema: z.Number().Min(1)},
			z.Field{Name: "height", Schema: z.Number().Min(1)},
		))},
		z.Field{Name: "asReference", Schema: z.Optional(z.Bool())},
		z.Field{Name: "frameId", Schema: z.Optional(z.String().Min(1))},
		z.Field{Name: "opacity", Schema: z.Optional(z.Number().Min(0.05).Max(1))},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if !a.Has("src") && !a.Has("nodeId") {
			return nil, errors.New("import_image requires src or nodeId")
		}
		here, err := docOf(a)
		if err != nil {
			return nil, err
		}
		var (
			img    rasterInfo
			base   string
			nodeID string
		)
		if a.Has("nodeId") {
			nodeID = a.Str("nodeId")
			n := core.GetNode(here, nodeID)
			if n == nil {
				return nil, fmt.Errorf("node %q not found", nodeID)
			}
			if n.Str("type") != "image" {
				return nil, fmt.Errorf("node %q is not an image", nodeID)
			}
			src := n.Str("src")
			if a.Has("src") {
				src = a.Str("src")
			}
			img, base, err = loadImportImage(src)
		} else {
			img, base, err = loadImportImage(a.Str("src"))
		}
		if err != nil {
			return nil, err
		}
		img, cropWarn, err := applyCrop(a, img)
		if err != nil {
			return nil, err
		}
		if a.Has("resize") {
			if a.Bool("asReference") || a.Has("frameId") {
				return nil, errors.New("resize cannot be combined with asReference or frameId")
			}
			preset, _ := a.Get("resize")
			tw, th, rerr := resolveResizeTarget(preset)
			if rerr != nil {
				return nil, rerr
			}
			fit := "contain"
			if a.Has("fit") {
				fit = a.Str("fit")
			}
			out, rerr := resizeRaster(img, tw, th, fit)
			if rerr != nil {
				return nil, rerr
			}
			warnings := []any{}
			for _, w := range cropWarn {
				warnings = append(warnings, w)
			}
			if out.warning != "" {
				warnings = append(warnings, out.warning)
			}
			srcURL := out.dataURL()
			if nodeID != "" {
				props := jsonv.NewObject("src", srcURL, "width", float64(out.width), "height", float64(out.height))
				res, head, aerr := applyHere(a, []any{jsonv.NewObject("op", "update", "id", nodeID, "props", props)}, labelOr(a, "resize image"))
				if aerr != nil {
					return nil, aerr
				}
				body := jsonv.NewObject(
					"id", nodeID, "created", jsonv.FromGo(res.Created), "version", float64(head.Version),
					"width", float64(out.width), "height", float64(out.height),
					"targetWidth", float64(tw), "targetHeight", float64(th),
					"format", out.format, "sourceFormat", out.srcFmt, "fit", fit, "warnings", warnings,
				)
				stamp(body, head)
				return jsonResult(body), nil
			}
			name := strings.TrimSpace(a.Str("name"))
			if name == "" {
				name = base
			}
			if name == "" {
				name = "Image"
			}
			node := jsonv.NewObject("type", "image", "name", name, "src", srcURL, "x", a.Num("x"), "y", a.Num("y"), "width", float64(out.width), "height", float64(out.height), "fit", fit)
			if a.Has("rendering") {
				node.Set("rendering", a.Str("rendering"))
			}
			parent, _ := a.Get("parentId")
			op := jsonv.NewObject("op", "create", "parentId", parent, "node", node)
			if p, use := importPlace(here, a); use {
				op.Set("place", p)
			}
			res, head, aerr := applyHere(a, []any{op}, labelOr(a, "resize image"))
			if aerr != nil {
				return nil, aerr
			}
			body := jsonv.NewObject(
				"created", jsonv.FromGo(res.Created), "version", float64(head.Version),
				"width", float64(out.width), "height", float64(out.height),
				"targetWidth", float64(tw), "targetHeight", float64(th),
				"format", out.format, "sourceFormat", out.srcFmt, "fit", fit, "warnings", warnings,
			)
			stamp(body, head)
			return jsonResult(body), nil
		}
		if nodeID != "" {
			if a.Bool("asReference") || a.Has("frameId") {
				return nil, errors.New("nodeId cannot be combined with asReference or frameId")
			}
			props := jsonv.NewObject("src", img.dataURL(), "width", float64(img.width), "height", float64(img.height))
			if a.Has("fit") {
				props.Set("fit", a.Str("fit"))
			}
			if a.Has("rendering") {
				props.Set("rendering", a.Str("rendering"))
			}
			res, head, aerr := applyHere(a, []any{jsonv.NewObject("op", "update", "id", nodeID, "props", props)}, labelOr(a, "update image"))
			if aerr != nil {
				return nil, aerr
			}
			warnings := []any{}
			for _, w := range cropWarn {
				warnings = append(warnings, w)
			}
			body := jsonv.NewObject(
				"id", nodeID, "created", jsonv.FromGo(res.Created), "version", float64(head.Version),
				"width", float64(img.width), "height", float64(img.height),
				"naturalWidth", float64(img.width), "naturalHeight", float64(img.height),
				"format", img.format(), "animated", img.animated, "warnings", warnings,
			)
			stamp(body, head)
			return jsonResult(body), nil
		}
		if a.Bool("asReference") {
			frameID := a.Str("frameId")
			if frameID == "" {
				if pid, ok := a.Get("parentId"); ok {
					frameID, _ = pid.(string)
				}
			}
			if frameID == "" {
				return nil, errors.New("asReference: true requires frameId (or parentId)")
			}
			frame := core.GetNode(here, frameID)
			if frame == nil {
				return nil, fmt.Errorf(`node "%s" does not exist`, frameID)
			}
			if frame.Str("type") != "frame" {
				return nil, fmt.Errorf(`node "%s" is a %s, not a frame`, frameID, frame.Str("type"))
			}
			x, y, w, h := referencePlacement(frame, float64(img.width), float64(img.height))
			opacity := 0.5
			if a.Has("opacity") {
				opacity = a.Num("opacity")
			}
			name := strings.TrimSpace(a.Str("name"))
			if name == "" {
				name = "Reference"
			}
			node := jsonv.NewObject(
				"type", "image", "name", name, "src", img.dataURL(),
				"x", x, "y", y, "width", w, "height", h,
				"opacity", opacity, "locked", true, "layoutPositioning", "absolute",
			)
			op := jsonv.NewObject("op", "create", "parentId", frameID, "index", float64(0), "node", node)
			res, head, err := applyHere(a, []any{op}, labelOr(a, "place reference"))
			if err != nil {
				return nil, err
			}
			if len(res.Created) == 0 {
				return nil, errors.New("place reference created no node")
			}
			warnings := []any{}
			for _, w := range cropWarn {
				warnings = append(warnings, w)
			}
			if img.animated {
				warnings = append(warnings, "animated "+strings.ToUpper(img.format())+": kept animated (the original bytes are embedded unchanged); render_screenshot shows a single frame")
			}
			out := jsonv.NewObject(
				"created", []any{},
				"id", res.Created[0],
				"frameId", frameID,
				"locked", true,
				"opacity", opacity,
				"x", x, "y", y, "width", w, "height", h,
				"naturalWidth", float64(img.width), "naturalHeight", float64(img.height),
				"format", img.format(), "animated", img.animated,
				"warnings", warnings,
				"version", float64(head.Version),
			)
			stamp(out, head)
			return resultWithRoots(out, head.Doc, res.Created), nil
		}
		if a.Has("frameId") {
			return nil, errors.New("frameId requires asReference: true (use parentId for normal imports)")
		}
		w, h := fitWidth(img.width, img.height, a.Num("width"))
		name := strings.TrimSpace(a.Str("name"))
		if name == "" {
			name = base
		}
		if name == "" {
			name = "Image"
		}
		node := jsonv.NewObject("type", "image", "name", name, "src", img.dataURL(), "x", a.Num("x"), "y", a.Num("y"), "width", w, "height", h)
		if a.Has("fit") {
			node.Set("fit", a.Str("fit"))
		}
		if a.Has("rendering") {
			node.Set("rendering", a.Str("rendering"))
		}
		if a.Has("opacity") {
			node.Set("opacity", a.Num("opacity"))
		}
		parent, _ := a.Get("parentId")
		op := jsonv.NewObject("op", "create", "parentId", parent, "node", node)
		warnings := []any{}
		for _, w := range cropWarn {
			warnings = append(warnings, w)
		}
		if p, use := importPlace(here, a); use {
			op.Set("place", p)
		} else if a.Str("place") == "none" && (a.Has("x") || a.Has("y")) {
			if w := pinAbsolute(here, parent, node); w != "" {
				warnings = append(warnings, w)
			}
		}
		res, head, err := applyHere(a, []any{op}, labelOr(a, "import image"))
		if err != nil {
			return nil, err
		}
		if img.animated {
			warnings = append(warnings, "animated "+strings.ToUpper(img.format())+": kept animated (the original bytes are embedded unchanged); render_screenshot shows a single frame")
		}
		for _, w := range core.OverlapWarnings(head.Doc, res.Created) {
			warnings = append(warnings, w)
		}
		out := jsonv.NewObject(
			"created", []any{}, "version", float64(head.Version),
			"width", w, "height", h, "naturalWidth", float64(img.width), "naturalHeight", float64(img.height), "format", img.format(), "animated", img.animated,
			"warnings", warnings,
		)
		stamp(out, head)
		return resultWithRoots(out, head.Doc, res.Created), nil
	})

	add("import_font", z.Object(
		z.Field{Name: "src", Schema: z.String().Min(1).Max(10_000_000)},
		optStr("name"),
		optStr("family"),
		z.Field{Name: "weight", Schema: z.Optional(z.Int().Min(100).Max(900))},
		z.Field{Name: "italic", Schema: z.Optional(z.Bool())},
		optStr("fileName"),
		label(),
		batch(),
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		raw, stem, origFile, err := readFontSource(a.Str("src"))
		if err != nil {
			return nil, err
		}
		info, err := fonts.Inspect(raw)
		if err != nil {
			return nil, err
		}
		family := strings.TrimSpace(a.Str("family"))
		if family == "" {
			family = info.Family
		}
		if family == "" {
			family = strings.TrimSpace(stem)
		}
		if family == "" {
			return nil, errors.New("could not infer font family from file; pass family explicitly")
		}
		weight := info.Weight
		if a.Has("weight") {
			weight = int(a.Num("weight"))
		}
		italic := info.Italic
		if a.Has("italic") {
			italic = a.Bool("italic")
		}
		assetName := strings.TrimSpace(a.Str("name"))
		if assetName == "" {
			assetName = fontAssetSlug(family, weight, italic)
		}
		fileName := strings.TrimSpace(a.Str("fileName"))
		if fileName == "" {
			fileName = origFile
		}
		fileName = sanitizeFontFileName(fileName, assetName, info.Format)

		entry := jsonv.NewObject(
			"family", family,
			"weight", float64(weight),
			"italic", italic,
			"format", info.Format,
			"src", fonts.DataURI(info.Format, raw),
			"fileName", fileName,
		)
		if info.HasFSType {
			entry.Set("fsType", float64(info.FSType))
			entry.Set("embedding", string(info.Embedding))
			if info.NoSubsetting {
				entry.Set("noSubsetting", true)
			}
		}
		op := jsonv.NewObject("op", "set_fonts", "fonts", jsonv.NewObject(assetName, entry))
		_, head, err := applyHere(a, []any{op}, labelOr(a, "import font"))
		if err != nil {
			return nil, err
		}
		warnings := make([]any, 0, len(info.Warnings))
		for _, w := range info.Warnings {
			warnings = append(warnings, w)
		}
		out := jsonv.NewObject(
			"name", assetName,
			"family", family,
			"weight", float64(weight),
			"italic", italic,
			"format", info.Format,
			"bytes", float64(len(raw)),
			"fileName", fileName,
			"warnings", warnings,
			"version", float64(head.Version),
		)
		if info.HasFSType {
			out.Set("fsType", float64(info.FSType))
			out.Set("embedding", string(info.Embedding))
			out.Set("noSubsetting", info.NoSubsetting)
		}
		stamp(out, head)
		return jsonResult(out), nil
	})

	add("analyze_image", z.Object(
		optStr("src"),
		optStr("nodeId"),
		z.Field{Name: "frame", Schema: z.Optional(z.Object(
			z.Field{Name: "width", Schema: z.Number().Min(1).Max(100000)},
			z.Field{Name: "height", Schema: z.Number().Min(1).Max(100000)},
		))},
		z.Field{Name: "maxColors", Schema: z.Optional(z.Int().Min(1).Max(16))},
		z.Field{Name: "minArea", Schema: z.Optional(z.Number().Min(0.00001).Max(0.5))},
		z.Field{Name: "region", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number().Min(0)},
			z.Field{Name: "y", Schema: z.Number().Min(0)},
			z.Field{Name: "width", Schema: z.Number().Min(1)},
			z.Field{Name: "height", Schema: z.Number().Min(1)},
		))},
		z.Field{Name: "maxBlobs", Schema: z.Optional(z.Int().Min(1).Max(200))},
		z.Field{Name: "maxPoints", Schema: z.Optional(z.Int().Min(3).Max(200))},
		workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		return analyzeImage(a, func() (*core.Document, error) { return docOf(a) })
	})

	add("trace_image", z.Object(
		optStr("src"),
		optStr("nodeId"),
		optStr("parentId"),
		z.Field{Name: "frame", Schema: z.Optional(z.Object(
			z.Field{Name: "width", Schema: z.Number().Min(1).Max(100000)},
			z.Field{Name: "height", Schema: z.Number().Min(1).Max(100000)},
		))},
		z.Field{Name: "region", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number().Min(0)},
			z.Field{Name: "y", Schema: z.Number().Min(0)},
			z.Field{Name: "width", Schema: z.Number().Min(1)},
			z.Field{Name: "height", Schema: z.Number().Min(1)},
		))},
		z.Field{Name: "maxColors", Schema: z.Optional(z.Int().Min(1).Max(16))},
		z.Field{Name: "minArea", Schema: z.Optional(z.Number().Min(0.00001).Max(0.5))},
		z.Field{Name: "smoothness", Schema: z.Optional(z.Number().Min(10).Max(170))},
		z.Field{Name: "tolerance", Schema: z.Optional(z.Number().Min(0.1).Max(50))},
		z.Field{Name: "colors", Schema: z.Optional(z.Array(z.String().Min(1).Max(20)).Min(1).Max(16))},
		z.Field{Name: "includeBackground", Schema: z.Optional(z.Bool())},
		z.Field{Name: "maxPaths", Schema: z.Optional(z.Int().Min(1).Max(200))},
		z.Field{Name: "blobIds", Schema: z.Optional(z.Array(z.String().Min(1).Max(20)).Min(1).Max(200))},
		z.Field{Name: "exclude", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "x", Schema: z.Number()},
			z.Field{Name: "y", Schema: z.Number()},
			z.Field{Name: "width", Schema: z.Number().Min(0)},
			z.Field{Name: "height", Schema: z.Number().Min(0)},
		)).Min(1).Max(50))},
		z.Field{Name: "group", Schema: z.Optional(z.Bool())},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "place", Schema: placeSchema},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		return traceImage(a, func() (*core.Document, error) { return docOf(a) },
			func(ops []any, lbl string, extra ...any) (ToolResult, error) {
				r, _, err := shapedWrite(a, ops, lbl, extra...)
				return r, err
			})
	})

	add("compare_reference", z.Object(
		z.Field{Name: "reference", Schema: z.String().Min(1).Max(5_000_000)},
		z.Field{Name: "rootId", Schema: z.String().Min(1)},
		z.Field{Name: "target", Schema: z.Optional(z.Number().Min(0.01).Max(1))},
		z.Field{Name: "edgeTarget", Schema: z.Optional(z.Number().Min(0.01).Max(1))},
		z.Field{Name: "mode", Schema: z.Optional(core.ModeNameSchema)},
		z.Field{Name: "scale", Schema: z.Optional(z.Number().Min(0.25).Max(2))},
		z.Field{Name: "top", Schema: z.Optional(z.Int().Min(1).Max(50))},
		z.Field{Name: "rotation", Schema: z.Optional(z.Bool())},
		optStr("path"),
		z.Field{Name: "includeDiff", Schema: z.Optional(z.Bool())},
		workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		return m.compareReference(ctx, a, head)
	})

	add("fit_to_reference", z.Object(
		z.Field{Name: "rootId", Schema: z.String().Min(1)},
		z.Field{Name: "ids", Schema: z.Array(z.String().Min(1)).Min(1).Max(200)},
		z.Field{Name: "reference", Schema: z.String().Min(1).Max(5_000_000)},
		z.Field{Name: "params", Schema: z.Optional(z.Array(z.Enum("position", "size", "rotation", "radius", "pathPoints")).Min(1).Max(5))},
		z.Field{Name: "maxIterations", Schema: z.Optional(z.Int().Min(1).Max(400))},
		z.Field{Name: "target", Schema: z.Optional(z.Number().Min(0.01).Max(1))},
		z.Field{Name: "maxAnchors", Schema: z.Optional(z.Int().Min(1).Max(50))},
		z.Field{Name: "dryRun", Schema: z.Optional(z.Bool())},
		z.Field{Name: "mode", Schema: z.Optional(core.ModeNameSchema)},
		label(), batch(), workspaceID(),
	), func(ctx context.Context, a *jsonv.Object) (ToolResult, error) {
		head, err := store.ReadWorkspace(a.Str("workspaceId"))
		if err != nil {
			return nil, wsErr(a.Str("workspaceId"), err)
		}
		return m.fitToReference(ctx, a, head)
	})

	repeatNum := func(name string, min, max float64) z.Field {
		return z.Field{Name: name, Schema: z.Optional(z.Number().Min(min).Max(max))}
	}
	repeatArgSchema := z.Object(
		z.Field{Name: "count", Schema: z.Int().Min(2).Max(500)},
		z.Field{Name: "mode", Schema: z.Enum(core.RepeatModes...)},
		z.Field{Name: "center", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Number()},
			z.Field{Name: "y", Schema: z.Number()},
		))},
		repeatNum("angle", -3600, 3600),
		z.Field{Name: "rotate", Schema: z.Optional(z.Bool())},
		z.Field{Name: "step", Schema: z.Optional(z.Object(
			z.Field{Name: "x", Schema: z.Optional(z.Number())},
			z.Field{Name: "y", Schema: z.Optional(z.Number())},
		))},
		z.Field{Name: "columns", Schema: z.Optional(z.Int().Min(1).Max(500))},
		z.Field{Name: "rows", Schema: z.Optional(z.Int().Min(1).Max(500))},
		repeatNum("gap", -1e6, 1e6),
	)
	add("duplicate_nodes", z.Object(
		z.Field{Name: "ids", Schema: z.Array(z.String()).Min(1).Max(500)},
		z.Field{Name: "offset", Schema: z.Optional(z.Number())},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "scale", Schema: z.Optional(z.Number().Min(0.01).Max(100))},
		z.Field{Name: "props", Schema: z.Optional(z.Record(z.String(), z.Unknown()))},
		z.Field{Name: "repeat", Schema: z.Optional(repeatArgSchema)},
		z.Field{Name: "compact", Schema: z.Optional(z.Bool())},
		z.Field{Name: "mapDepth", Schema: z.Optional(z.Int().Min(0).Max(50))},
		z.Field{Name: "mapNames", Schema: z.Optional(z.Array(z.String().Min(1)).Min(1).Max(100))},
		z.Field{Name: "place", Schema: placeSchema},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		d, err := docOf(a)
		if err != nil {
			return nil, err
		}
		if rep := a.Obj("repeat"); rep != nil {
			ids := a.Strings("ids")
			if len(ids) != 1 {
				return nil, errors.New("repeat requires exactly 1 node id in ids")
			}
			plan, err := core.RepeatOps(d, ids[0], rep)
			if err != nil {
				return nil, err
			}
			ops := append([]any{}, plan.Ops...)
			if props := a.Obj("props"); props != nil && props.Len() > 0 && len(plan.Copies) > 0 {
				ops = append(ops, jsonv.NewObject("op", "update", "ids", jsonv.FromGo(plan.Copies), "props", props))
			}
			r, _, err := shapedWrite(a, ops, labelOr(a, "repeat "+ids[0]+" x"+count(len(plan.Copies)+1)), "copies", jsonv.FromGo(plan.Copies))
			return r, err
		}
		plan, err := core.DuplicateOps(d, a.Strings("ids"), a)
		if err != nil {
			return nil, err
		}
		compact := a.Bool("compact")
		hasDepth := a.Has("mapDepth")
		maxDepth := int(a.Num("mapDepth"))
		mapNames := a.Strings("mapNames")
		if !compact && !hasDepth && len(mapNames) == 0 {
			r, wrote, err := shapedWrite(a, plan.Ops, labelOr(a, "duplicate "+count(len(plan.Copies))+" node(s)"), "copies", jsonv.FromGo(plan.Copies), "map", plan.Map)
			if err != nil {
				return nil, err
			}
			appendOverlap(r, wrote)
			return r, nil
		}
		resApply, head, err := applyHere(a, plan.Ops, labelOr(a, "duplicate "+count(len(plan.Copies))+" node(s)"))
		if err != nil {
			return nil, err
		}
		filteredMap, matched := filterDuplicateMap(head.Doc, plan, compact, hasDepth, maxDepth, mapNames)
		if !compact {
			out := jsonv.NewObject("copies", jsonv.FromGo(plan.Copies), "map", filteredMap)
			if matched != nil {
				out.Set("matched", matched)
			}
			out.Set("created", []any{})
			out.Set("version", float64(head.Version))
			stamp(out, head)
			r := resultWithRoots(out, head.Doc, resApply.Created)
			appendOverlap(r, head.Doc)
			return r, nil
		}
		_, roots, _, lines := createdShape(head.Doc, resApply.Created)
		out := jsonv.NewObject("copies", jsonv.FromGo(plan.Copies), "map", filteredMap, "roots", roots, "totalCreated", float64(len(resApply.Created)))
		if matched != nil {
			out.Set("matched", matched)
		}
		out.Set("version", float64(head.Version))
		stamp(out, head)
		r := jsonResult(out)
		if len(lines) > 0 {
			r.Set("content", append(r.Arr("content"), jsonv.NewObject("type", "text", "text", strings.Join(lines, "\n"))))
		}
		appendOverlap(r, head.Doc)
		return r, nil
	})
	m.addPinTools(add)
	m.addChatTools(add)
	m.addLibraryTools(add)
	m.addLibraryLoadTools(add)
	m.addOutsideTools(add)
	registerSpriteTools(spriteToolKit{add: add, docOf: docOf, applyHere: applyHere, stamp: stamp, placeSchema: placeSchema, dbPath: store.Path})
	m.registerLegacyAliases()
	return m
}

func pathMoveBox(doc *core.Document, n *core.Node) bool {
	if n.Str("type") == "page" {
		return false
	}
	if n.Str("layoutPositioning") == "absolute" {
		return true
	}
	pid, ok := core.ParentID(n)
	if !ok || pid == "" {
		return true
	}
	p := core.GetNode(doc, pid)
	if p == nil || p.Str("type") != "frame" {
		return true
	}
	layout := p.Obj("layout")
	if layout == nil {
		return true
	}
	mode := layout.Str("mode")
	return mode == "" || mode == "none"
}

func pathAnchors(segs []core.Segment) []any {
	subs := core.PathToSubpaths(segs)
	r := func(v float64) float64 { return jsonv.Round(v*100) / 100 }
	pt := func(p core.Point) *jsonv.Object { return jsonv.NewObject("x", r(p.X), "y", r(p.Y)) }
	out := []any{}
	index := 0
	for si, s := range subs {
		for ai, a := range s.Anchors {
			o := jsonv.NewObject("index", float64(index), "sub", float64(si), "at", float64(ai), "x", r(a.X), "y", r(a.Y))
			if a.In != nil {
				o.Set("in", pt(*a.In))
			}
			if a.Out != nil {
				o.Set("out", pt(*a.Out))
			}
			out = append(out, o)
			index++
		}
	}
	return out
}

func jsString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return jsonv.FormatNumber(t)
	case nil:
		return "null"
	case bool:
		if t {
			return "true"
		}
		return "false"
	}
	return jsonv.Stringify(v, "")
}

func (m *MCP) ToolNames() []string {
	out := make([]string, 0, len(m.tools))
	for k := range m.tools {
		out = append(out, k)
	}
	return out
}

func (m *MCP) runTool(ctx context.Context, name string, args *jsonv.Object) (ToolResult, error) {
	var postRes func(*jsonv.Object, ToolResult) ToolResult
	origArgs := args
	t, ok := m.tools[name]
	if !ok {
		if alias, isAlias := m.aliases[name]; isAlias {
			t, ok = m.tools[alias.target]
			if ok {
				postRes = alias.mapRes
				if alias.mapArg != nil {
					if args == nil {
						args = jsonv.NewObject()
					}
					args = alias.mapArg(args)
				}
			}
		}
	}
	if !ok {
		return nil, fmt.Errorf("tool %s not found", name)
	}
	parsed, err := z.Parse(t.schema, args)
	if err != nil {
		return nil, err
	}
	res, err := t.handler(ctx, parsed.(*jsonv.Object))
	if err != nil {
		return nil, err
	}
	if postRes != nil {
		res = postRes(origArgs, res)
	}
	return res, nil
}

func (m *MCP) CallTool(ctx context.Context, name string, rawArgs any, present bool) ToolResult {
	var postRes func(*jsonv.Object, ToolResult) ToolResult
	var origObj *jsonv.Object
	if o, ok := rawArgs.(*jsonv.Object); ok {
		origObj = o
	}
	t, ok := m.tools[name]
	if !ok {
		alias, isAlias := m.aliases[name]
		if !isAlias {
			return errorResult((&mcpError{codeInvalidParams, fmt.Sprintf("Tool %s not found", name)}).Error())
		}
		t, ok = m.tools[alias.target]
		if !ok {
			return errorResult((&mcpError{codeInvalidParams, fmt.Sprintf("Tool %s not found", name)}).Error())
		}
		name = alias.target
		postRes = alias.mapRes
		if alias.mapArg != nil {
			if !present || rawArgs == nil {
				rawArgs = jsonv.NewObject()
			}
			if o, isObj := rawArgs.(*jsonv.Object); isObj {
				origObj = o
				rawArgs = alias.mapArg(o)
				present = true
			}
		}
	}
	if msg := scopeRefusalWithArgs(m.scope, name, rawArgs); msg != "" {
		return errorResult(msg)
	}
	args := jsonv.NewObject()
	if t.schema != nil {
		if !present || rawArgs == nil {
			rawArgs = jsonv.NewObject()
		}
		if o, ok := rawArgs.(*jsonv.Object); ok {
			o = applyArgAliases(o, t.schema.Keys())
			if msg := unknownArgs(name, o, t.schema.Keys()); msg != "" {
				return errorResult((&mcpError{codeInvalidParams, "Input validation error: Invalid arguments for tool " + name + ": " + msg}).Error())
			}
			linked, lerr := expandNodeLinks(o, t.schema.Keys())
			if lerr != nil {
				return errorResult((&mcpError{codeInvalidParams, "Input validation error: Invalid arguments for tool " + name + ": " + lerr.Error()}).Error())
			}
			rawArgs = linked
		}
		parsed, err := z.Parse(t.schema, rawArgs)
		if err != nil {
			ze, _ := errors.AsType[*z.Error](err)
			return errorResult((&mcpError{codeInvalidParams, "Input validation error: Invalid arguments for tool " + name + ": " + z.SDKFormat(ze)}).Error())
		}
		args = parsed.(*jsonv.Object)
	}
	res, err := func() (r ToolResult, err error) {
		defer func() {
			if p := recover(); p != nil {
				err = fmt.Errorf("%v", p)
			}
		}()
		return t.handler(ctx, args)
	}()
	var structured *jsonv.Object
	if err == nil && res != nil {
		structured = res.Obj("structuredContent")
	}
	actor := m.actorName()
	doc := m.store.Doc()
	if name != "release_nodes" {
		targets := PresenceTargets(args, structured, doc)
		m.store.Presence.ReportOn(PresenceKey(m.session, actor), actor, name, targets, PresencePages(doc, targets))
	}
	if err != nil {
		if oe, ok := errors.AsType[*core.OpError](err); ok {
			return opErrorResult(oe)
		}
		return errorResult(err.Error())
	}
	res = m.withOpenPins(name, res)
	if postRes != nil {
		res = postRes(origObj, res)
	}
	return res
}

var argAliases = map[string][]string{
	"id":        {"rootId", "ids"},
	"nodeId":    {"rootId", "id"},
	"node":      {"rootId", "id"},
	"frameId":   {"rootId"},
	"frame":     {"rootId"},
	"root":      {"rootId"},
	"page":      {"pageId", "rootId"},
	"ids":       {"rootIds"},
	"nodeIds":   {"rootIds", "ids"},
	"rootIds":   {"rootId", "ids"},
	"workspace": {"workspaceId"},
	"label":     {"historyLabel"},
}

var renamedArgs = [][2]string{{"id", "rootId"}, {"id", "nodeId"}, {"pageId", "within"}}

func applyArgAliases(args *jsonv.Object, valid []string) *jsonv.Object {
	for _, al := range renamedArgs {
		args = argAlias(args, valid, al[0], al[1])
	}
	return args
}

func argAlias(args *jsonv.Object, valid []string, from, to string) *jsonv.Object {
	if !args.Has(from) || args.Has(to) || !slices.Contains(valid, to) || slices.Contains(valid, from) {
		return args
	}
	out := jsonv.NewObject()
	for _, k := range args.Keys() {
		v, _ := args.Get(k)
		if k == from {
			k = to
		}
		out.Set(k, v)
	}
	return out
}

func unknownArgs(tool string, args *jsonv.Object, valid []string) string {
	has := map[string]bool{}
	for _, k := range valid {
		has[k] = true
	}
	var msgs []string
	for _, k := range args.Keys() {
		if has[k] {
			continue
		}
		msg := fmt.Sprintf("unknown argument %q", k)
		hint := ""
		for _, c := range argAliases[k] {
			if has[c] {
				hint = c
				break
			}
		}
		if hint == "" {
			for _, c := range []string{k + "s", strings.TrimSuffix(k, "s")} {
				if c != k && has[c] {
					hint = c
					break
				}
			}
		}
		if hint != "" {
			msg += fmt.Sprintf(" (did you mean %q?)", hint)
		}
		msgs = append(msgs, msg)
	}
	if len(msgs) == 0 {
		return ""
	}
	sorted := append([]string(nil), valid...)
	sort.Strings(sorted)
	return strings.Join(msgs, "; ") + "; valid arguments: " + strings.Join(sorted, ", ")
}

func rpcResult(id any, result any) *jsonv.Object {
	return jsonv.NewObject("result", result, "jsonrpc", "2.0", "id", id)
}

func rpcError(id any, code int, msg string) *jsonv.Object {
	return jsonv.NewObject("jsonrpc", "2.0", "id", id, "error", jsonv.NewObject("code", float64(code), "message", msg))
}

var connectorDerivedFields = []string{"x", "y", "width", "height", "d"}

func parentIsTop(doc *core.Document, parent any) bool {
	s, ok := parent.(string)
	if !ok || s == "" {
		return true
	}
	n := core.GetNode(doc, s)
	return n != nil && n.Str("type") == "page"
}

func createPlace(doc *core.Document, parent any, node *jsonv.Object, args *jsonv.Object) (any, bool) {
	if node.Str("type") == "connector" || node.Str("type") == "page" {
		return nil, false
	}
	if args.Has("place") {
		p, _ := args.Get("place")
		if p == "none" {
			return nil, false
		}
		return p, true
	}
	if !parentIsTop(doc, parent) || node.Has("x") || node.Has("y") {
		return nil, false
	}
	return "free", true
}

func pinAbsolute(doc *core.Document, parent any, node *jsonv.Object) string {
	if !node.Has("x") && !node.Has("y") || node.Has("layoutPositioning") {
		return ""
	}
	if t := node.Str("type"); t == "connector" || t == "page" {
		return ""
	}
	s, ok := parent.(string)
	if !ok || s == "" {
		return ""
	}
	pn := core.GetNode(doc, s)
	if pn == nil {
		return ""
	}
	mode := pn.Obj("layout").Str("mode")
	if mode != "row" && mode != "column" {
		return ""
	}
	node.Set("layoutPositioning", "absolute")
	name := node.Str("name")
	if name == "" {
		name = node.Str("type")
	}
	return fmt.Sprintf("%q: parent %q has %s layout, so layoutPositioning was set to \"absolute\" to keep x/y (pass layoutPositioning:\"auto\" to join the flow)", name, s, mode)
}

func importPlace(doc *core.Document, args *jsonv.Object) (any, bool) {
	parent, _ := args.Get("parentId")
	if args.Has("place") {
		p, _ := args.Get("place")
		if p == "none" {
			return nil, false
		}
		return p, true
	}
	if args.Has("x") || args.Has("y") || !parentIsTop(doc, parent) {
		return nil, false
	}
	return "free", true
}

func appendOverlap(r ToolResult, doc *core.Document) {
	if r == nil {
		return
	}
	sc := r.Obj("structuredContent")
	if sc == nil {
		return
	}
	ids := sc.Strings("created")
	if len(ids) == 0 {
		ids = sc.Strings("ids")
	}
	if len(ids) == 0 {
		ids = sc.Strings("copies")
	}
	extra := core.OverlapWarnings(doc, ids)
	if len(extra) == 0 {
		return
	}
	cur := sc.Arr("warnings")
	for _, w := range extra {
		cur = append(cur, w)
	}
	sc.Set("warnings", cur)
	content := r.Arr("content")
	if len(content) == 0 {
		return
	}
	if o, ok := content[0].(*jsonv.Object); ok && o.Str("type") == "text" {
		o.Set("text", jsonv.Stringify(sc, "  "))
	}
}

func filterDuplicateMap(doc *core.Document, plan *core.DuplicatePlan, compact, hasDepth bool, maxDepth int, mapNames []string) (*jsonv.Object, []any) {
	rootSet := make(map[string]bool, len(plan.Copies))
	depths := make(map[string]int, len(plan.Copies))
	queue := make([]string, 0, len(plan.Copies))
	for _, id := range plan.Copies {
		rootSet[id] = true
		depths[id] = 0
		queue = append(queue, id)
	}
	for head := 0; head < len(queue); head++ {
		id := queue[head]
		n := core.GetNode(doc, id)
		if n == nil {
			continue
		}
		d := depths[id] + 1
		for _, cid := range n.Strings("children") {
			if _, seen := depths[cid]; !seen {
				depths[cid] = d
				queue = append(queue, cid)
			}
		}
	}
	var needles []string
	for _, raw := range mapNames {
		if s := strings.ToLower(strings.TrimSpace(raw)); s != "" {
			needles = append(needles, s)
		}
	}
	wantMatched := hasDepth || len(needles) > 0
	var matched []any
	if wantMatched {
		matched = []any{}
	}
	filtered := jsonv.NewObject()
	for _, srcID := range plan.Map.Keys() {
		copyID := plan.Map.Str(srcID)
		n := core.GetNode(doc, copyID)
		isRoot := rootSet[copyID]
		depth, hasNodeDepth := depths[copyID]
		inDepth := true
		if hasDepth {
			inDepth = hasNodeDepth && depth <= maxDepth
		} else if len(needles) == 0 && compact {
			inDepth = isRoot
		}
		nameMatch := len(needles) == 0
		if !nameMatch && n != nil {
			lower := strings.ToLower(n.Str("name"))
			for _, needle := range needles {
				if strings.Contains(lower, needle) {
					nameMatch = true
					break
				}
			}
		}
		keepMatch := inDepth && nameMatch
		if isRoot || keepMatch {
			filtered.Set(srcID, copyID)
		}
		if wantMatched && keepMatch && n != nil {
			var parent any
			if v, ok := n.Get("parentId"); ok {
				parent = v
			}
			matched = append(matched, jsonv.NewObject(
				"id", copyID,
				"sourceId", srcID,
				"name", n.Str("name"),
				"type", n.Str("type"),
				"parentId", parent,
			))
		}
	}
	return filtered, matched
}

type shapeHolder struct {
	at  int
	typ string
}

func shapeHolders(nodes []any, at *int, out *[]shapeHolder) {
	for _, n := range nodes {
		o, ok := n.(*jsonv.Object)
		if !ok {
			continue
		}
		kids, has := o.Get("children")
		if has && core.IsFlatShape(o.Str("type")) {
			*out = append(*out, shapeHolder{*at, o.Str("type")})
		}
		*at++
		if list, isList := kids.([]any); isList {
			shapeHolders(list, at, out)
		}
	}
}

func reportContours(r ToolResult, doc *core.Document, nodes []any) {
	var holders []shapeHolder
	at := 0
	shapeHolders(nodes, &at, &holders)
	sc := r.Obj("structuredContent")
	if len(holders) == 0 || sc == nil {
		return
	}
	ids := sc.Strings("ids")
	converted := []any{}
	cur := sc.Arr("warnings")
	for _, h := range holders {
		if h.at >= len(ids) {
			continue
		}
		id := ids[h.at]
		if n := core.GetNode(doc, id); n == nil || n.Str("type") != "frame" {
			continue
		}
		converted = append(converted, jsonv.NewObject("id", id, "from", h.typ, "contour", h.typ))
		cur = append(cur, fmt.Sprintf(`%q was given children, so it was created as a frame with contour %q instead of a %s; edit it as a frame`, id, h.typ, h.typ))
	}
	if len(converted) == 0 {
		return
	}
	sc.Set("converted", converted)
	sc.Set("warnings", cur)
	if content := r.Arr("content"); len(content) > 0 {
		if o, ok := content[0].(*jsonv.Object); ok && o.Str("type") == "text" {
			o.Set("text", jsonv.Stringify(sc, "  "))
		}
	}
}

func stripConnectorDerived(nodes []any) []string {
	var warnings []string
	var walk func(n any)
	walk = func(n any) {
		o, ok := n.(*jsonv.Object)
		if !ok {
			return
		}
		if o.Str("type") == "connector" {
			var dropped []string
			for _, k := range connectorDerivedFields {
				if o.Has(k) {
					o.Delete(k)
					dropped = append(dropped, k)
				}
			}
			if len(dropped) > 0 {
				id := o.Str("id")
				if id == "" {
					id = "(new)"
				}
				warnings = append(warnings, fmt.Sprintf("connector %q: %s are derived from from/to and were ignored", id, strings.Join(dropped, ", ")))
			}
		}
		for _, c := range o.Arr("children") {
			walk(c)
		}
	}
	for _, n := range nodes {
		walk(n)
	}
	return warnings
}

func spriteFrameField() z.Field {
	return z.Field{Name: "frame", Schema: z.Optional(z.Int().Min(0).Max(core.SpriteMaxFrames - 1))}
}

func workspaceActionError(id string, err error) error {
	switch {
	case errors.Is(err, ErrNoWorkspace):
		return fmt.Errorf(`workspace "%s" does not exist (see list_workspaces)`, id)
	case errors.Is(err, ErrLastWorkspace):
		return fmt.Errorf(`workspace "%s" is the only one and cannot be deleted`, id)
	case errors.Is(err, ErrArchiveOnly):
		return fmt.Errorf(`workspace "%s" is the only one and cannot be archived`, id)
	}
	return err
}

type scaledShooter interface {
	ScreenshotScaled(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) (png []byte, width, height int, used float64, err error)
}

func (m *MCP) exportImage(ctx context.Context, d *core.Document, rootID, format string, scale float64) (export.Result, error) {
	return exportImage(ctx, m.shot, d, rootID, format, scale)
}

func exportImage(ctx context.Context, shot Screenshotter, d *core.Document, rootID, format string, scale float64) (export.Result, error) {
	format = strings.ToLower(strings.TrimSpace(format))
	if scale <= 0 {
		scale = 1
	}
	if shot == nil || format == export.FormatPDF || scale < 0.1 || scale > 4 {
		out, err := export.ExportWithFonts(d, rootID, format, scale, fontResolverOf(ctx, shot))
		out.Scale = scale
		return out, err
	}
	var png []byte
	used := scale
	var err error
	if sc, ok := shot.(scaledShooter); ok {
		png, _, _, used, err = sc.ScreenshotScaled(ctx, d, rootID, scale, "")
	} else {
		png, _, _, err = shot.ScreenshotMode(ctx, d, rootID, scale, "")
	}
	if err == nil {
		var out export.Result
		if out, err = export.FromPNG(png, format); err == nil {
			out.Scale = used
			out.Warnings = []string{}
			if used < scale-1e-9 {
				out.Warnings = append(out.Warnings, fmt.Sprintf("scale lowered from %s to %s: a side would exceed %d px (the cap); output is %d×%d", jsonv.FormatNumber(scale), jsonv.FormatNumber(math.Round(used*10000)/10000), int(maxSide), out.Width, out.Height))
			}
			return out, nil
		}
	}
	out, ferr := export.ExportWithFonts(d, rootID, format, scale, fontResolverOf(ctx, shot))
	if ferr != nil {
		return out, ferr
	}
	out.Scale = scale
	out.Warnings = append([]string{"paprika-render unavailable (" + err.Error() + "): rendered with the built-in rasterizer, which can differ from render_screenshot in glyphs and strokes"}, out.Warnings...)
	return out, nil
}
