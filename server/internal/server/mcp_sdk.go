package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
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

	contractTTLMs = 3_600_000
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

func newSDKServer(resolve func(context.Context) *MCP) *mcp.Server {
	s := mcp.NewServer(
		&mcp.Implementation{
			Name:    mcpContract.ServerInfo.Str("name"),
			Version: Version,
		},
		&mcp.ServerOptions{
			Instructions: mcpContract.Instructions,
			Capabilities: &mcp.ServerCapabilities{
				Tools: &mcp.ToolCapabilities{},
			},
			PageSize: 1000,
			SetCacheable: func(_ context.Context, _ mcp.Request, c *mcp.Cacheable) {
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
			switch method {
			case "tools/list":
				res, err := next(ctx, method, req)
				if err != nil {
					return nil, err
				}
				// Preserve server/contract/mcp.json order instead of SDK's alphabetical sort.
				if lt, ok := res.(*mcp.ListToolsResult); ok && len(lt.Tools) == len(sdkContractTools) {
					lt.Tools = sdkContractTools
				}
				return res, nil
			case "tools/call":
				if ctr, ok := req.(*mcp.CallToolRequest); ok && ctr.Params != nil {
					name := ctr.Params.Name
					if _, isAlias := m.aliases[name]; isAlias {
						return m.sdkCallTool(ctx, name, ctr.Params.Arguments), nil
					}
					if !m.hasTool(name) {
						return nil, &jsonrpc.Error{
							Code:    jsonrpc.CodeInvalidParams,
							Message: "Unknown tool: " + name,
						}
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
				if b := r.Str("blob"); b != "" {
					data, _ := base64.StdEncoding.DecodeString(b)
					rc.Blob = data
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

func newSDKHTTPHandler(store *Store, shot Screenshotter, lg *login) http.Handler {
	clients := newClientNames(1024)
	// Reuse one *mcp.Server so the 87 contract tools are registered once at startup.
	sharedServer := newSDKServer(func(ctx context.Context) *MCP {
		if m, ok := ctx.Value(sdkMCPCtxKey{}).(*MCP); ok && m != nil {
			return m
		}
		return NewMCP(store, "agent:http", shot)
	})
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
		if lg != nil {
			if a, ok := lg.agentFor(r); ok {
				m.SetAgentToken(a.Actor(), a.Scope)
			}
		}

		if raw, perr := jsonv.Parse(data); perr == nil {
			if o, ok := raw.(*jsonv.Object); ok && o.Str("jsonrpc") == "2.0" && !isModernRequest(r.Header.Get("Mcp-Protocol-Version"), o) {
				if o.Str("method") == "initialize" {
					if v, has := o.Obj("params").Obj("clientInfo").Get("name"); has {
						if name, isStr := v.(string); isStr {
							w.Header().Set("Mcp-Session-Id", clients.remember(name))
						}
					}
				} else if sid := r.Header.Get("Mcp-Session-Id"); sid != "" {
					name, ok := clients.get(sid)
					if !ok {
						id, _ := o.Get("id")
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
		r = r.WithContext(context.WithValue(r.Context(), sdkMCPCtxKey{}, m))
		sdkHandler.ServeHTTP(w, r)
	})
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

// drainOnEOFTransport wraps mcp.IOTransport so that when stdin hits io.EOF
// (e.g. piped scripts or unit tests), in-flight requests finish writing their
// responses instead of being immediately cancelled by jsonrpc2.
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
		done:       make(chan struct{}, 1),
	}, nil
}

type drainOnEOFConn struct {
	mcp.Connection
	mu       sync.Mutex
	inFlight int
	done     chan struct{}
}

func (c *drainOnEOFConn) Read(ctx context.Context) (jsonrpc.Message, error) {
	// Wait for any previous call's response before reading the next frame or EOF,
	// preserving request order and avoiding premature EOF cancellation on piped stdin.
	for {
		c.mu.Lock()
		n := c.inFlight
		c.mu.Unlock()
		if n == 0 {
			break
		}
		select {
		case <-c.done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	msg, err := c.Connection.Read(ctx)
	if err == nil {
		if req, ok := msg.(*jsonrpc.Request); ok && req.IsCall() {
			c.mu.Lock()
			c.inFlight++
			c.mu.Unlock()
		}
	}
	return msg, err
}

func (c *drainOnEOFConn) Write(ctx context.Context, msg jsonrpc.Message) error {
	err := c.Connection.Write(ctx, msg)
	if _, ok := msg.(*jsonrpc.Response); ok {
		c.mu.Lock()
		if c.inFlight > 0 {
			c.inFlight--
		}
		if c.inFlight == 0 {
			select {
			case c.done <- struct{}{}:
			default:
			}
		}
		c.mu.Unlock()
	}
	return err
}

func serveStdioSDK(ctx context.Context, m *MCP, in io.Reader, out io.Writer) error {
	s := newSDKServer(func(context.Context) *MCP { return m })
	t := drainOnEOFTransport{
		inner: &mcp.IOTransport{
			Reader:        io.NopCloser(in),
			Writer:        &nopWriteCloser{w: out},
			MaxLineLength: maxBody + 1024,
		},
	}
	err := s.Run(ctx, t)
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}
