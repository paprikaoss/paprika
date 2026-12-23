package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/paprikaoss/paprika/server/contract"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	metaProtocolVersion    = "io.modelcontextprotocol/protocolVersion"
	metaClientCapabilities = "io.modelcontextprotocol/clientCapabilities"
	metaServerInfo         = "io.modelcontextprotocol/serverInfo"

	codeHeaderMismatch     = -32020
	codeUnsupportedVersion = -32022

	contractTTLMs        = 3_600_000
	defaultToolsPageSize = 100
)

func isModernRequest(header string, o *jsonv.Object) bool {
	if header >= "2026-07-28" {
		return true
	}
	return o.Str("method") != "initialize" && o.Obj("params").Obj("_meta").Has(metaProtocolVersion)
}

func writeRPC(w http.ResponseWriter, status int, body *jsonv.Object) {
	if body == nil {
		w.WriteHeader(status)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, jsonv.Stringify(body, ""))
}

type contractFile struct {
	Tools []struct {
		Name         string               `json:"name"`
		Title        string               `json:"title,omitempty"`
		Description  string               `json:"description,omitempty"`
		InputSchema  json.RawMessage      `json:"inputSchema"`
		OutputSchema json.RawMessage      `json:"outputSchema,omitempty"`
		Annotations  *mcp.ToolAnnotations `json:"annotations,omitempty"`
	} `json:"tools"`
}

var sdkContractTools = func() []*mcp.Tool {
	var cf contractFile
	if err := json.Unmarshal(contract.MCP, &cf); err != nil {
		panic(err)
	}
	out := make([]*mcp.Tool, 0, len(cf.Tools))
	for _, t := range cf.Tools {
		tool := &mcp.Tool{
			Name:        t.Name,
			Title:       t.Title,
			Description: t.Description,
			InputSchema: t.InputSchema,
			Annotations: t.Annotations,
		}
		if len(t.OutputSchema) > 0 {
			tool.OutputSchema = t.OutputSchema
		}
		out = append(out, tool)
	}
	return out
}()

type sdkMCPCtxKey struct{}

// sdkServerConfig tunes page sizes and extension managers (used with defaults in production and overridden in tests).
type sdkServerConfig struct {
	ToolsPageSize  int
	SkillsPageSize int
	EventsPageSize int
	Tasks          *TaskManager
	Events         *EventManager
}

func newSDKServerWithConfig(resolve func(context.Context) *MCP, cfg sdkServerConfig) *mcp.Server {
	toolsPageSize := cfg.ToolsPageSize
	if toolsPageSize <= 0 {
		toolsPageSize = defaultToolsPageSize
	}
	tm := cfg.Tasks
	if tm == nil {
		tm = NewTaskManager(TaskManagerOptions{SyncGrace: defaultTaskSyncGrace})
	}
	em := cfg.Events
	if em == nil {
		em = NewEventManager(maxEventStreams)
	}

	s := mcp.NewServer(
		&mcp.Implementation{
			Name:    mcpContract.ServerInfo.Str("name"),
			Version: Version,
		},
		&mcp.ServerOptions{
			Instructions: mcpContract.Instructions,
			Capabilities: &mcp.ServerCapabilities{
				Tools:     &mcp.ToolCapabilities{},
				Resources: &mcp.ResourceCapabilities{},
				Extensions: map[string]any{
					extSkillsID: map[string]any{"directoryRead": true},
					extEventsID: map[string]any{"listChanged": false},
					extTasksID:  map[string]any{},
				},
			},
			PageSize: max(toolsPageSize, 1000),
			SetCacheable: func(_ context.Context, req mcp.Request, c *mcp.Cacheable) {
				if rrr, ok := req.(*mcp.ReadResourceRequest); ok && rrr.Params != nil && strings.HasPrefix(rrr.Params.URI, "paprika://") {
					c.TTLMs = 0
					c.CacheScope = "private"
					return
				}
				c.TTLMs = contractTTLMs
				c.CacheScope = "public"
			},
		},
	)

	s.AddReceivingMiddleware(func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			m := resolve(ctx)
			if sr, ok := req.(interface{ ClientInfo() *mcp.Implementation }); ok {
				if ci := sr.ClientInfo(); ci != nil && ci.Name != "" {
					m.SetClient(ci.Name)
				}
			}

			hasTasksCap := requestHasTasksCapability(req)
			ctx = context.WithValue(ctx, taskCapCtxKey{}, hasTasksCap)

			if method == "events/stream" {
				if sr, ok := req.(*mcp.ServerRequest[*StreamEventsParams]); ok {
					if rt, has := ctx.Value(eventStreamCtxKey{}).(eventStreamRuntime); has {
						rt.subID = sr.ID.Raw()
						ctx = context.WithValue(ctx, eventStreamCtxKey{}, rt)
					}
				}
			}

			switch method {
			case "tools/list":
				cursor := ""
				if ltr, ok := req.(*mcp.ListToolsRequest); ok && ltr.Params != nil {
					cursor = ltr.Params.Cursor
				}
				qHash := CursorQueryHash("tools/list")
				offset := 0
				if cursor != "" {
					v, ok, err := DecodeIntCursor(cursor, qHash)
					if err != nil {
						return nil, err
					}
					if ok {
						if v < 0 || int(v) > len(sdkContractTools) {
							return nil, InvalidCursorError("offset out of range")
						}
						offset = int(v)
					}
				}
				end := min(offset+toolsPageSize, len(sdkContractTools))
				page := slices.Clone(sdkContractTools[offset:end])
				if page == nil {
					page = []*mcp.Tool{}
				}
				nextCursor := ""
				if end < len(sdkContractTools) {
					nextCursor = EncodeIntCursor(qHash, int64(end))
				}
				return &mcp.ListToolsResult{
					Tools:      page,
					NextCursor: nextCursor,
					Cacheable: mcp.Cacheable{
						TTLMs:      contractTTLMs,
						CacheScope: "public",
					},
				}, nil

			case "tools/call":
				if ctr, ok := req.(*mcp.CallToolRequest); ok && ctr.Params != nil {
					name := ctr.Params.Name
					if !m.hasTool(name) {
						return nil, &jsonrpc.Error{
							Code:    jsonrpc.CodeInvalidParams,
							Message: "Unknown tool: " + name,
						}
					}
					if hasTasksCap && IsAsyncEligibleTool(name, ctr.Params.Arguments) {
						// Snapshot MCP struct so concurrent stdio requests cannot race on m.client.
						mCopy := *m
						rawArgs := bytes.Clone(ctr.Params.Arguments)
						return tm.RunOrPromote(ctx, name, taskPrincipalOf(&mCopy), func(bgCtx context.Context) (*mcp.CallToolResult, error) {
							return mCopy.sdkCallTool(bgCtx, name, rawArgs), nil
						})
					}
					if _, isAlias := m.aliases[name]; isAlias {
						return m.sdkCallTool(ctx, name, ctr.Params.Arguments), nil
					}
				}
			}
			return next(ctx, method, req)
		}
	})

	for _, t := range sdkContractTools {
		name := t.Name
		s.AddTool(t, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			m := resolve(ctx)
			if ci := req.ClientInfo(); ci != nil && ci.Name != "" {
				m.SetClient(ci.Name)
			}
			return m.sdkCallTool(ctx, name, req.Params.Arguments), nil
		})
	}

	registerSkillsExtension(s, resolve, cfg.SkillsPageSize)
	registerEventsExtension(s, em, resolve, cfg.EventsPageSize)
	registerTasksExtension(s, tm, resolve)
	return s
}

func (m *MCP) sdkCallTool(ctx context.Context, name string, raw json.RawMessage) *mcp.CallToolResult {
	var (
		args    any
		present bool
	)
	if len(raw) > 0 {
		v, err := jsonv.Parse(raw)
		if err != nil {
			return toolResultToSDK(errorResult("Input validation error: " + err.Error()))
		}
		args = v
		present = true
	}
	return toolResultToSDK(m.CallTool(ctx, name, args, present))
}

func toolResultToSDK(res ToolResult) *mcp.CallToolResult {
	out := &mcp.CallToolResult{
		IsError: res.Bool("isError"),
	}
	for _, item := range res.Arr("content") {
		o, ok := item.(*jsonv.Object)
		if !ok {
			continue
		}
		switch o.Str("type") {
		case "text":
			out.Content = append(out.Content, &mcp.TextContent{Text: o.Str("text")})
		case "image":
			data, _ := base64.StdEncoding.DecodeString(o.Str("data"))
			out.Content = append(out.Content, &mcp.ImageContent{
				Data:     data,
				MIMEType: o.Str("mimeType"),
			})
		case "resource":
			if r := o.Obj("resource"); r != nil {
				rc := &mcp.ResourceContents{
					URI:      r.Str("uri"),
					MIMEType: r.Str("mimeType"),
					Text:     r.Str("text"),
				}
				if b64 := r.Str("blob"); b64 != "" {
					if data, err := base64.StdEncoding.DecodeString(b64); err == nil {
						rc.Blob = data
					}
				}
				out.Content = append(out.Content, &mcp.EmbeddedResource{Resource: rc})
			}
		}
	}
	if sc := res.Obj("structuredContent"); sc != nil {
		out.StructuredContent = json.RawMessage(jsonv.Stringify(sc, ""))
	}
	return out
}

func validateExtensionHTTPNameHeader(r *http.Request, method string, params *jsonv.Object) (int, *jsonv.Object) {
	var (
		field string
		want  string
	)
	switch {
	case isTaskMethodWithID(method):
		field = "taskId"
		if params != nil {
			want = params.Str("taskId")
		}
	case isEventMethodWithName(method):
		field = "name"
		if params != nil {
			want = params.Str("name")
		}
	default:
		return 0, nil
	}

	vals := r.Header.Values("Mcp-Name")
	if len(vals) == 0 {
		return http.StatusBadRequest, jsonv.NewObject("code", float64(codeHeaderMismatch), "message", fmt.Sprintf("missing required Mcp-Name header for method %q", method))
	}
	if len(vals) > 1 {
		return http.StatusBadRequest, jsonv.NewObject("code", float64(codeHeaderMismatch), "message", "header mismatch: duplicate Mcp-Name header")
	}
	decoded, ok := decodeHeaderValue(vals[0])
	if !ok {
		return http.StatusBadRequest, jsonv.NewObject("code", float64(codeHeaderMismatch), "message", "header mismatch: Mcp-Name header contains invalid Base64 encoding")
	}
	if decoded != want {
		return http.StatusBadRequest, jsonv.NewObject("code", float64(codeHeaderMismatch), "message", fmt.Sprintf("header mismatch: Mcp-Name header value %q does not match params.%s %q", decoded, field, want))
	}
	return 0, nil
}

func newSDKHTTPHandler(store *Store, shot Screenshotter, lg *login) http.Handler {
	return newSDKHTTPHandlerWithConfig(store, shot, lg, sdkServerConfig{})
}

func newSDKHTTPHandlerWithConfig(store *Store, shot Screenshotter, lg *login, cfg sdkServerConfig) http.Handler {
	clients := newClientNames(1024)
	if cfg.Tasks == nil {
		cfg.Tasks = NewTaskManager(TaskManagerOptions{SyncGrace: defaultTaskSyncGrace})
	}
	if cfg.Events == nil {
		cfg.Events = NewEventManager(maxEventStreams)
	}
	em := cfg.Events

	// Reuse one *mcp.Server so the contract tools and extensions are registered once at startup.
	sharedServer := newSDKServerWithConfig(func(ctx context.Context) *MCP {
		if m, ok := ctx.Value(sdkMCPCtxKey{}).(*MCP); ok && m != nil {
			return m
		}
		return NewMCP(store, "agent:http", shot)
	}, cfg)
	sdkHandler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server {
		return sharedServer
	}, &mcp.StreamableHTTPOptions{
		Stateless:                  true,
		JSONResponse:               true,
		DisableLocalhostProtection: true,
		MaxRequestBodyBytes:        maxBody,
	})

	// Build per-request *MCP (actor/token/session) and bridge legacy Mcp-Session-Id
	// on top of Stateless:true (go-sdk's stateful mode rejects 2026-07-28 requests
	// and stateless mode neither issues nor validates Mcp-Session-Id).
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Body == nil {
			sdkHandler.ServeHTTP(w, r)
			return
		}
		data, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
		if err != nil || len(data) > maxBody {
			r.Body = io.NopCloser(bytes.NewReader(data))
			sdkHandler.ServeHTTP(w, r)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(data))

		ua := r.Header.Get("User-Agent")
		if ua == "" {
			ua = "http"
		}
		actor := "agent:" + strings.SplitN(ua, "/", 2)[0]
		m := NewMCP(store, actor, shot)
		var checkAuth EventAuthCheck
		if lg != nil {
			if a, ok := lg.agentFor(r); ok {
				m.SetAgentToken(a.Actor(), a.Scope)
				// Re-verify agent token is still active (unrevoked & unexpired) during streams/polls.
				reqClone := r.Clone(context.Background())
				checkAuth = func() bool {
					_, stillOK := lg.agentFor(reqClone)
					return stillOK
				}
			}
		}

		if raw, perr := jsonv.Parse(data); perr == nil {
			if o, ok := raw.(*jsonv.Object); ok && o.Str("jsonrpc") == "2.0" {
				hdrVer := r.Header.Get("Mcp-Protocol-Version")
				modern := isModernRequest(hdrVer, o)
				method := o.Str("method")
				id, _ := o.Get("id")

				if modern {
					if hdrVer >= "2026-07-28" && (isTaskMethodWithID(method) || isEventMethodWithName(method)) {
						// Verify protocol version and Mcp-Method first so mismatched headers get accurate codes.
						bodyVer := o.Obj("params").Obj("_meta").Str(metaProtocolVersion)
						if hdrVer != "2026-07-28" {
							// Let SDK handle unsupported version or header mismatch below, except for events/stream.
							if method != "events/stream" {
								goto dispatchSDK
							}
						}
						if bodyVer != "" && bodyVer != hdrVer {
							writeRPC(w, http.StatusBadRequest, rpcError(id, codeHeaderMismatch, fmt.Sprintf("header mismatch: Mcp-Protocol-Version %q does not match body %q", hdrVer, bodyVer)))
							return
						}
						if mm := r.Header.Get("Mcp-Method"); mm != method {
							writeRPC(w, http.StatusBadRequest, rpcError(id, codeHeaderMismatch, fmt.Sprintf("header mismatch: Mcp-Method %q does not match body %q", mm, method)))
							return
						}
						if status, errObj := validateExtensionHTTPNameHeader(r, method, o.Obj("params")); errObj != nil {
							writeRPC(w, status, jsonv.NewObject("jsonrpc", "2.0", "id", id, "error", errObj))
							return
						}
					}

					if method == "events/stream" {
						serveHTTPEventStream(w, r, store, em, m, o, checkAuth)
						return
					}
				} else {
					if method == "initialize" {
						if v, has := o.Obj("params").Obj("clientInfo").Get("name"); has {
							if name, isStr := v.(string); isStr {
								w.Header().Set("Mcp-Session-Id", clients.remember(name))
							}
						}
					} else if sid := r.Header.Get("Mcp-Session-Id"); sid != "" {
						name, ok := clients.get(sid)
						if !ok {
							writeRPC(w, http.StatusNotFound, rpcError(id, codeSessionNotFound, "Session not found: send initialize again to start a new session"))
							return
						}
						m.SetSession(sid)
						if name != "" {
							m.SetClient(name)
						}
					}
				}
			}
		}

	dispatchSDK:
		ctx := context.WithValue(r.Context(), sdkMCPCtxKey{}, m)
		if checkAuth != nil {
			ctx = context.WithValue(ctx, eventStreamCtxKey{}, eventStreamRuntime{checkAuth: checkAuth})
		}
		r = r.WithContext(ctx)
		sdkHandler.ServeHTTP(w, r)
	})
}

func serveHTTPEventStream(w http.ResponseWriter, r *http.Request, store *Store, em *EventManager, m *MCP, o *jsonv.Object, checkAuth EventAuthCheck) {
	id, hasID := o.Get("id")
	if !hasID || id == nil {
		writeRPC(w, http.StatusBadRequest, rpcError(nil, codeInvalidRequest, "events/stream requires a request id"))
		return
	}
	paramsObj := o.Obj("params")
	meta := paramsObj.Obj("_meta")
	hdrVer := r.Header.Get("Mcp-Protocol-Version")
	bodyVer := meta.Str(metaProtocolVersion)
	if bodyVer == "" {
		writeRPC(w, http.StatusBadRequest, rpcError(id, codeInvalidParams, "missing required _meta.io.modelcontextprotocol/protocolVersion"))
		return
	}
	if hdrVer != "" && hdrVer != bodyVer {
		writeRPC(w, http.StatusBadRequest, rpcError(id, codeHeaderMismatch, fmt.Sprintf("header mismatch: Mcp-Protocol-Version %q does not match body %q", hdrVer, bodyVer)))
		return
	}
	if bodyVer != "2026-07-28" {
		errObj := jsonv.NewObject(
			"code", float64(codeUnsupportedVersion),
			"message", "unsupported protocol version: "+bodyVer,
			"data", jsonv.NewObject("requested", bodyVer, "supported", []any{"2026-07-28"}),
		)
		writeRPC(w, http.StatusBadRequest, jsonv.NewObject("jsonrpc", "2.0", "id", id, "error", errObj))
		return
	}
	if !meta.Has(metaClientCapabilities) {
		writeRPC(w, http.StatusBadRequest, rpcError(id, codeInvalidParams, "missing required _meta.io.modelcontextprotocol/clientCapabilities"))
		return
	}
	if mm := r.Header.Get("Mcp-Method"); mm != "events/stream" {
		writeRPC(w, http.StatusBadRequest, rpcError(id, codeHeaderMismatch, fmt.Sprintf("header mismatch: Mcp-Method %q does not match body %q", mm, "events/stream")))
		return
	}
	if status, errObj := validateExtensionHTTPNameHeader(r, "events/stream", paramsObj); errObj != nil {
		writeRPC(w, status, jsonv.NewObject("jsonrpc", "2.0", "id", id, "error", errObj))
		return
	}
	if ci := meta.Obj("io.modelcontextprotocol/clientInfo"); ci != nil && ci.Str("name") != "" {
		m.SetClient(ci.Str("name"))
	}

	var params StreamEventsParams
	if paramsObj != nil {
		if err := json.Unmarshal([]byte(jsonv.Stringify(paramsObj, "")), &params); err != nil {
			writeRPC(w, http.StatusBadRequest, rpcError(id, codeInvalidParams, "invalid params: "+err.Error()))
			return
		}
	}

	flusher, _ := w.(http.Flusher)
	var (
		writeMu sync.Mutex
		started bool
	)
	emit := func(method string, payload any) error {
		msg := map[string]any{
			"jsonrpc": "2.0",
			"method":  method,
			"params":  payload,
		}
		b, err := json.Marshal(msg)
		if err != nil {
			return err
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		if !started {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-cache, no-transform")
			w.WriteHeader(http.StatusOK)
			started = true
		}
		if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
			return err
		}
		if flusher != nil {
			flusher.Flush()
		}
		return nil
	}

	err := em.Stream(r.Context(), store, m.actorName(), eventStreamRuntime{
		subID:     id,
		emit:      emit,
		checkAuth: checkAuth,
	}, &params)
	if err != nil {
		if !started {
			writeJSONRPCErr(w, http.StatusBadRequest, id, err)
		}
		return
	}

	// If server ended the stream while the HTTP connection is still open (e.g. terminated),
	// write the final StreamEventsResult frame per ext-events spec.
	if started && r.Context().Err() == nil {
		final := map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"result": map[string]any{
				"resultType": "complete",
				"_meta": map[string]any{
					"io.modelcontextprotocol/subscriptionId": id,
					metaServerInfo: map[string]any{
						"name":    mcpContract.ServerInfo.Str("name"),
						"version": Version,
					},
				},
			},
		}
		if b, merr := json.Marshal(final); merr == nil {
			writeMu.Lock()
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			if flusher != nil {
				flusher.Flush()
			}
			writeMu.Unlock()
		}
	}
}

func writeJSONRPCErr(w http.ResponseWriter, status int, id any, err error) {
	var rpcErr *jsonrpc.Error
	if !errors.As(err, &rpcErr) {
		rpcErr = &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: err.Error()}
	}
	errObj := jsonv.NewObject("code", float64(rpcErr.Code), "message", rpcErr.Message)
	if len(rpcErr.Data) > 0 {
		if v, perr := jsonv.Parse(rpcErr.Data); perr == nil {
			errObj.Set("data", v)
		}
	}
	writeRPC(w, status, jsonv.NewObject("jsonrpc", "2.0", "id", id, "error", errObj))
}

type nopWriteCloser struct {
	mu sync.Mutex
	w  io.Writer
}

func (n *nopWriteCloser) Write(p []byte) (int, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.w.Write(p)
}

func (n *nopWriteCloser) Close() error { return nil }

func isLongLivedStreamMethod(method string) bool {
	return method == "events/stream" || method == "subscriptions/listen"
}

// drainOnEOFTransport wraps mcp.IOTransport so that:
//  1. Normal piped requests preserve deterministic order and finish writing responses
//     when stdin hits io.EOF (instead of premature EOF cancellation by jsonrpc2).
//  2. Long-lived streaming requests (events/stream, subscriptions/listen) do NOT block
//     reading subsequent stdin frames (e.g. notifications/cancelled or concurrent tools/call).
type drainOnEOFTransport struct {
	inner mcp.Transport
}

func (t drainOnEOFTransport) Connect(ctx context.Context) (mcp.Connection, error) {
	conn, err := t.inner.Connect(ctx)
	if err != nil {
		return nil, err
	}
	return &drainOnEOFConn{
		Connection: conn,
		streamIDs:  map[any]bool{},
		done:       make(chan struct{}, 1),
	}, nil
}

type drainOnEOFConn struct {
	mcp.Connection
	mu           sync.Mutex
	syncInFlight int
	streamIDs    map[any]bool
	done         chan struct{}
}

func (c *drainOnEOFConn) waitSyncInFlight(ctx context.Context) error {
	for {
		c.mu.Lock()
		n := c.syncInFlight
		c.mu.Unlock()
		if n == 0 {
			return nil
		}
		select {
		case <-c.done:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func (c *drainOnEOFConn) Read(ctx context.Context) (jsonrpc.Message, error) {
	// Wait for any previous synchronous call's response before reading the next frame or EOF,
	// while never blocking on long-lived streaming calls (events/stream, subscriptions/listen).
	if err := c.waitSyncInFlight(ctx); err != nil {
		return nil, err
	}
	msg, err := c.Connection.Read(ctx)
	if err != nil {
		if errors.Is(err, io.EOF) {
			_ = c.waitSyncInFlight(ctx)
		}
		return nil, err
	}
	if req, ok := msg.(*jsonrpc.Request); ok && req.IsCall() {
		c.mu.Lock()
		if isLongLivedStreamMethod(req.Method) {
			c.streamIDs[req.ID.Raw()] = true
		} else {
			c.syncInFlight++
		}
		c.mu.Unlock()
	}
	return msg, nil
}

func (c *drainOnEOFConn) Write(ctx context.Context, msg jsonrpc.Message) error {
	err := c.Connection.Write(ctx, msg)
	if resp, ok := msg.(*jsonrpc.Response); ok {
		c.mu.Lock()
		rawID := resp.ID.Raw()
		if c.streamIDs[rawID] {
			delete(c.streamIDs, rawID)
		} else if c.syncInFlight > 0 {
			c.syncInFlight--
			if c.syncInFlight == 0 {
				select {
				case c.done <- struct{}{}:
				default:
				}
			}
		}
		c.mu.Unlock()
	}
	return err
}

func serveStdioSDK(ctx context.Context, m *MCP, in io.Reader, out io.Writer) error {
	return serveStdioSDKWithConfig(ctx, m, in, out, sdkServerConfig{})
}

func serveStdioSDKWithConfig(ctx context.Context, m *MCP, in io.Reader, out io.Writer, cfg sdkServerConfig) error {
	writer := &nopWriteCloser{w: out}
	stdioEmit := func(method string, payload any) error {
		b, err := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"method":  method,
			"params":  payload,
		})
		if err != nil {
			return err
		}
		_, err = writer.Write(append(b, '\n'))
		return err
	}

	s := newSDKServerWithConfig(func(context.Context) *MCP { return m }, cfg)
	t := drainOnEOFTransport{
		inner: &mcp.IOTransport{
			Reader:        io.NopCloser(in),
			Writer:        writer,
			MaxLineLength: maxBody + 1024,
		},
	}
	runCtx := context.WithValue(ctx, eventStreamCtxKey{}, eventStreamRuntime{emit: stdioEmit})
	err := s.Run(runCtx, t)
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}
