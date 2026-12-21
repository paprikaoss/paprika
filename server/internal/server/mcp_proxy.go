package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type StdioProxy struct {
	URL    string
	Token  string
	Client *http.Client
}

func (p StdioProxy) client() *http.Client {
	if p.Client != nil {
		return p.Client
	}
	return &http.Client{Timeout: 10 * time.Minute}
}

func (p StdioProxy) streamClient() *http.Client {
	base := p.client()
	cp := *base
	cp.Timeout = 0 // long-lived SSE streams must not hit the default request timeout
	return &cp
}

func proxyHeaderName(method string, params *jsonv.Object) (string, bool) {
	if params == nil {
		return "", false
	}
	var key string
	switch method {
	case "tools/call", "prompts/get", "events/poll", "events/stream", "events/subscribe", "events/unsubscribe":
		key = "name"
	case "resources/read":
		key = "uri"
	case "tasks/get", "tasks/update", "tasks/cancel":
		key = "taskId"
	default:
		return "", false
	}
	if v, ok := params.Get(key); ok {
		if s, isStr := v.(string); isStr && s != "" {
			return s, true
		}
	}
	return "", false
}

func idMapKey(id any) string {
	return jsonv.Stringify(id, "")
}

func (p StdioProxy) Serve(ctx context.Context, in io.Reader, out io.Writer) error {
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 64*1024), maxBody+1024)
	var (
		wmu           sync.Mutex
		session       string
		legacyVersion string
		initLine      []byte

		smu     sync.Mutex
		streams = map[string]context.CancelFunc{}
		wg      sync.WaitGroup
	)
	write := func(data []byte) {
		wmu.Lock()
		defer wmu.Unlock()
		_, _ = out.Write(append(bytes.TrimSpace(data), '\n'))
	}

	defer func() {
		smu.Lock()
		for k, cancel := range streams {
			cancel()
			delete(streams, k)
		}
		smu.Unlock()
		wg.Wait()
	}()

	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		raw, err := jsonv.Parse(line)
		if err != nil {
			write([]byte(jsonv.Stringify(rpcError(nil, codeParseError, "Parse error"), "")))
			continue
		}
		var (
			id       any
			method   string
			isInit   bool
			isModern bool
		)
		extra := map[string]string{}
		if o, ok := raw.(*jsonv.Object); ok {
			id, _ = o.Get("id")
			method = o.Str("method")
			// Intercept stdio cancellation of an active HTTP stream (events/stream, subscriptions/listen).
			if method == "notifications/cancelled" {
				if reqID, has := o.Obj("params").Get("requestId"); has && reqID != nil {
					k := idMapKey(reqID)
					smu.Lock()
					cancel, found := streams[k]
					if found {
						delete(streams, k)
					}
					smu.Unlock()
					if found {
						cancel()
						continue
					}
				}
			}

			isInit = method == "initialize"
			if !isInit {
				if mv, has := o.Obj("params").Obj("_meta").Get(metaProtocolVersion); has {
					if vs, isStr := mv.(string); isStr && vs != "" {
						isModern = true
						extra["MCP-Protocol-Version"] = vs
						if method != "" {
							extra["Mcp-Method"] = method
						}
						if name, hasName := proxyHeaderName(method, o.Obj("params")); hasName {
							extra["Mcp-Name"] = encodeHeaderValue(name)
						}
					}
				}
			}
		}
		if !isModern && !isInit {
			if session != "" {
				extra["Mcp-Session-Id"] = session
			}
			if legacyVersion != "" {
				extra["MCP-Protocol-Version"] = legacyVersion
			}
		}
		if isInit {
			initLine = append([]byte(nil), line...)
		}

		// Long-lived streaming requests run concurrently so stdin can still deliver
		// notifications/cancelled or other requests while SSE frames stream to stdout.
		if isModern && isLongLivedStreamMethod(method) && id != nil {
			sctx, cancel := context.WithCancel(ctx)
			key := idMapKey(id)
			smu.Lock()
			streams[key] = cancel
			smu.Unlock()
			lineCopy := append([]byte(nil), line...)
			wg.Go(func() {
				defer func() {
					smu.Lock()
					delete(streams, key)
					smu.Unlock()
					cancel()
				}()
				_, _, err := p.postStream(sctx, lineCopy, extra, func(frame []byte) {
					write(frame)
				})
				if err != nil && sctx.Err() == nil {
					write([]byte(jsonv.Stringify(rpcError(id, -32603, err.Error()), "")))
				}
			})
			continue
		}

		body, sid, status, err := p.post(ctx, line, extra)
		if err == nil && status == http.StatusNotFound && !isModern && !isInit && session != "" && initLine != nil {
			if fresh, ok := p.reinitialize(ctx, initLine); ok {
				session = fresh
				extra["Mcp-Session-Id"] = fresh
				body, sid, _, err = p.post(ctx, line, extra)
			}
		}
		if !isModern {
			if sid != "" {
				session = sid
			}
			if isInit && err == nil && len(body) > 0 {
				if v, perr := jsonv.Parse(body); perr == nil {
					if ro, ok := v.(*jsonv.Object); ok {
						if negotiated := ro.Obj("result").Str("protocolVersion"); negotiated != "" {
							legacyVersion = negotiated
						}
					}
				}
			}
		}
		if err != nil {
			if id != nil {
				write([]byte(jsonv.Stringify(rpcError(id, -32603, err.Error()), "")))
			}
			continue
		}
		if len(bytes.TrimSpace(body)) > 0 {
			write(withID(body, id))
		}
	}
	return sc.Err()
}

func (p StdioProxy) reinitialize(ctx context.Context, initLine []byte) (string, bool) {
	v, err := jsonv.Parse(initLine)
	if err != nil {
		return "", false
	}
	o, ok := v.(*jsonv.Object)
	if !ok {
		return "", false
	}
	o = o.Spread()
	o.Set("id", "paprika-proxy-reinitialize")
	_, sid, status, err := p.post(ctx, []byte(jsonv.Stringify(o, "")), nil)
	if err != nil || status != http.StatusOK || sid == "" {
		return "", false
	}
	note := jsonv.NewObject("jsonrpc", "2.0", "method", "notifications/initialized")
	_, _, _, _ = p.post(ctx, []byte(jsonv.Stringify(note, "")), map[string]string{"Mcp-Session-Id": sid})
	return sid, true
}

func (p StdioProxy) newRequest(ctx context.Context, body []byte, extra map[string]string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("User-Agent", "paprika-mcp-stdio/"+Version)
	if p.Token != "" {
		req.Header.Set("Authorization", "Bearer "+p.Token)
	}
	for k, v := range extra {
		req.Header.Set(k, v)
	}
	return req, nil
}

func (p StdioProxy) postStream(ctx context.Context, body []byte, extra map[string]string, onFrame func([]byte)) (string, int, error) {
	req, err := p.newRequest(ctx, body, extra)
	if err != nil {
		return "", 0, err
	}
	res, err := p.streamClient().Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("the Paprika server at %s is not answering: %w", p.URL, err)
	}
	defer res.Body.Close()
	sid := res.Header.Get("Mcp-Session-Id")

	if strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		sc := bufio.NewScanner(res.Body)
		sc.Buffer(make([]byte, 64*1024), maxBody+1024)
		for sc.Scan() {
			line := bytes.TrimRight(sc.Bytes(), "\r")
			if rest, ok := bytes.CutPrefix(line, []byte("data:")); ok {
				frame := bytes.TrimSpace(rest)
				if len(frame) > 0 {
					onFrame(frame)
				}
			}
		}
		if serr := sc.Err(); serr != nil && ctx.Err() == nil {
			return sid, res.StatusCode, serr
		}
		return sid, res.StatusCode, nil
	}

	data, err := io.ReadAll(io.LimitReader(res.Body, maxBody+1))
	if err != nil {
		return sid, res.StatusCode, err
	}
	if res.StatusCode == http.StatusAccepted {
		return sid, res.StatusCode, nil
	}
	if res.StatusCode >= 400 && !jsonRPCBody(data) {
		return sid, res.StatusCode, fmt.Errorf("the Paprika server answered %s", res.Status)
	}
	if len(bytes.TrimSpace(data)) > 0 {
		onFrame(data)
	}
	return sid, res.StatusCode, nil
}

func (p StdioProxy) post(ctx context.Context, body []byte, extra map[string]string) ([]byte, string, int, error) {
	req, err := p.newRequest(ctx, body, extra)
	if err != nil {
		return nil, "", 0, err
	}
	res, err := p.client().Do(req)
	if err != nil {
		return nil, "", 0, fmt.Errorf("the Paprika server at %s is not answering: %w", p.URL, err)
	}
	defer res.Body.Close()
	sid := res.Header.Get("Mcp-Session-Id")
	if strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		var frames [][]byte
		sc := bufio.NewScanner(res.Body)
		sc.Buffer(make([]byte, 64*1024), maxBody+1024)
		for sc.Scan() {
			line := bytes.TrimRight(sc.Bytes(), "\r")
			if rest, ok := bytes.CutPrefix(line, []byte("data:")); ok {
				frame := bytes.TrimSpace(rest)
				if len(frame) > 0 {
					frames = append(frames, append([]byte(nil), frame...))
				}
			}
		}
		if serr := sc.Err(); serr != nil {
			return nil, sid, res.StatusCode, serr
		}
		return bytes.Join(frames, []byte("\n")), sid, res.StatusCode, nil
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxBody+1))
	if err != nil {
		return nil, "", res.StatusCode, err
	}
	if res.StatusCode == http.StatusAccepted {
		return nil, sid, res.StatusCode, nil
	}
	if res.StatusCode >= 400 && !jsonRPCBody(data) {
		return nil, sid, res.StatusCode, fmt.Errorf("the Paprika server answered %s", res.Status)
	}
	return data, sid, res.StatusCode, nil
}

func jsonRPCBody(data []byte) bool {
	v, err := jsonv.Parse(data)
	if err != nil {
		return false
	}
	o, ok := v.(*jsonv.Object)
	return ok && o.Str("jsonrpc") == "2.0"
}

func sseData(data []byte) []byte {
	var out [][]byte
	for line := range bytes.SplitSeq(data, []byte("\n")) {
		if rest, ok := bytes.CutPrefix(bytes.TrimRight(line, "\r"), []byte("data:")); ok {
			out = append(out, bytes.TrimSpace(rest))
		}
	}
	return bytes.Join(out, []byte("\n"))
}

func withID(body []byte, id any) []byte {
	if id == nil {
		return body
	}
	v, err := jsonv.Parse(body)
	if err != nil {
		return body
	}
	o, ok := v.(*jsonv.Object)
	if !ok {
		return body
	}
	if cur, has := o.Get("id"); has && cur != nil {
		return body
	}
	o.Set("id", id)
	return []byte(jsonv.Stringify(o, ""))
}

func encodeHeaderValue(v string) string {
	needsEncode := (strings.HasPrefix(v, "=?base64?") && strings.HasSuffix(v, "?=")) || strings.TrimSpace(v) != v
	if !needsEncode {
		for _, c := range []byte(v) {
			if c < 0x20 || c > 0x7e {
				needsEncode = true
				break
			}
		}
	}
	if needsEncode {
		return "=?base64?" + base64.StdEncoding.EncodeToString([]byte(v)) + "?="
	}
	return v
}

func decodeHeaderValue(v string) (string, bool) {
	if strings.HasPrefix(v, "=?base64?") && strings.HasSuffix(v, "?=") && len(v) >= len("=?base64??=") {
		b, err := base64.StdEncoding.DecodeString(v[len("=?base64?") : len(v)-len("?=")])
		if err != nil || !utf8.Valid(b) {
			return "", false
		}
		return string(b), true
	}
	for _, c := range []byte(v) {
		if (c < 0x20 || c > 0x7e) && c != '\t' {
			return "", false
		}
	}
	return v, true
}
