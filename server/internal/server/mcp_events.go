package server

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	extEventsID = "io.modelcontextprotocol/events"

	codeNotFound              = -32023
	codeForbidden             = -32024
	codeResourceExhausted     = -32025
	codeUnsupported           = -32026
	codeCallbackEndpointError = -32027

	defaultEventsPageSize = 50
	defaultPollMaxEvents  = 50
	maxPollEvents         = 200
	defaultEventPollMs    = 5000
	minEventPollMs        = 1000
	defaultEventHeartbeat = 30_000
	maxEventHeartbeat     = 60_000
	maxEventStreams       = 64
	maxEventPreviewRunes  = 200
)

// eventMinHeartbeatMs is the lower clamp for events/stream heartbeatMs (overridable in tests).
var eventMinHeartbeatMs = 15_000

// eventWorkspaceOpTick is the fallback poll interval for workspace.op streams (overridable in tests).
var eventWorkspaceOpTick = 200 * time.Millisecond

func rpcErrWithData(code int64, msg string, data any) *jsonrpc.Error {
	var raw json.RawMessage
	if data != nil {
		if b, err := json.Marshal(data); err == nil {
			raw = b
		}
	}
	return &jsonrpc.Error{Code: code, Message: msg, Data: raw}
}

// EventDescriptor describes one event type returned by events/list.
type EventDescriptor struct {
	Name          string         `json:"name"`
	Title         string         `json:"title,omitempty"`
	Description   string         `json:"description"`
	Delivery      []string       `json:"delivery"`
	InputSchema   map[string]any `json:"inputSchema"`
	PayloadSchema map[string]any `json:"payloadSchema"`
}

// EventOccurrence is one delivered event item in events/poll or notifications/events/event.
type EventOccurrence struct {
	EventID   string         `json:"eventId"`
	Name      string         `json:"name"`
	Timestamp string         `json:"timestamp"`
	Data      map[string]any `json:"data"`
	Cursor    *string        `json:"cursor,omitempty"`
}

// ListEventsParams is the request parameter shape for events/list.
type ListEventsParams struct {
	mcp.ParamsBase
	Cursor string `json:"cursor,omitempty"`
}

// ListEventsResult is the response shape for events/list.
type ListEventsResult struct {
	mcp.ResultBase
	ResultType string            `json:"resultType"`
	Events     []EventDescriptor `json:"events"`
	NextCursor string            `json:"nextCursor,omitempty"`
}

// PollEventsParams is the request parameter shape for events/poll.
type PollEventsParams struct {
	mcp.ParamsBase
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments,omitempty"`
	Cursor    *string        `json:"cursor,omitempty"`
	MaxAgeMs  *int64         `json:"maxAgeMs,omitempty"`
	MaxEvents *int           `json:"maxEvents,omitempty"`
}

// PollEventsResult is the response shape for events/poll.
type PollEventsResult struct {
	mcp.ResultBase
	ResultType string            `json:"resultType"`
	Events     []EventOccurrence `json:"events"`
	Cursor     *string           `json:"cursor"`
	Truncated  bool              `json:"truncated"`
	HasMore    bool              `json:"hasMore"`
	NextPollMs int               `json:"nextPollMs"`
}

// StreamEventsParams is the request parameter shape for events/stream.
type StreamEventsParams struct {
	mcp.ParamsBase
	Name        string         `json:"name"`
	Arguments   map[string]any `json:"arguments,omitempty"`
	Cursor      *string        `json:"cursor,omitempty"`
	MaxAgeMs    *int64         `json:"maxAgeMs,omitempty"`
	HeartbeatMs *int           `json:"heartbeatMs,omitempty"`
}

// StreamEventsResult is the final frame returned when a server ends an events/stream gracefully.
type StreamEventsResult struct {
	mcp.ResultBase
	ResultType string `json:"resultType"`
}

// SubscribeEventsParams is accepted by events/subscribe and events/unsubscribe so we can return -32026 cleanly.
type SubscribeEventsParams struct {
	mcp.ParamsBase
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments,omitempty"`
}

// EventAuthCheck is an optional predicate re-verified at subscribe and delivery/heartbeat time.
type EventAuthCheck func() bool

type eventStreamCtxKey struct{}

type eventStreamRuntime struct {
	subID     any
	emit      func(method string, params any) error
	checkAuth EventAuthCheck
}

var paprikaEventDescriptors = []EventDescriptor{
	{
		Name:        "pin.activity",
		Title:       "Pin activity",
		Description: "Fires when a canvas pin is created, claimed, replied to, resolved, or updated.",
		Delivery:    []string{"poll", "push"},
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workspaceId": map[string]any{"type": "string", "description": "Optional workspace ID filter."},
				"status":      map[string]any{"type": "string", "enum": []string{"open", "claimed", "resolved", "deleted", "all"}, "description": "Filter pins by status (default all)."},
				"to":          map[string]any{"type": "string", "enum": []string{"agents", "people", "all"}, "description": "Filter by recipient audience (default all)."},
			},
			"additionalProperties": false,
		},
		PayloadSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"pinId":       map[string]any{"type": "string"},
				"n":           map[string]any{"type": "integer"},
				"workspaceId": map[string]any{"type": "string"},
				"pageId":      map[string]any{"type": "string"},
				"nodeId":      map[string]any{"type": "string"},
				"status":      map[string]any{"type": "string"},
				"author":      map[string]any{"type": "string"},
				"textPreview": map[string]any{"type": "string"},
				"rev":         map[string]any{"type": "integer"},
			},
		},
	},
	{
		Name:        "chat.message",
		Title:       "Canvas chat message",
		Description: "Fires when a message is posted to workspace chat.",
		Delivery:    []string{"poll", "push"},
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workspaceId": map[string]any{"type": "string", "description": "Optional workspace ID filter."},
				"to":          map[string]any{"type": "string", "enum": []string{"all", "agents", "people"}, "description": "Filter by message recipient (default all)."},
				"excludeSelf": map[string]any{"type": "boolean", "description": "If true, omit messages authored by the subscribing agent."},
			},
			"additionalProperties": false,
		},
		PayloadSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"messageId":   map[string]any{"type": "string"},
				"workspaceId": map[string]any{"type": "string"},
				"author":      map[string]any{"type": "string"},
				"to":          map[string]any{"type": "string"},
				"textPreview": map[string]any{"type": "string"},
				"nodeIds":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"rev":         map[string]any{"type": "integer"},
			},
		},
	},
	{
		Name:        "document.changed",
		Title:       "Document changed",
		Description: "Fires when a workspace document commits a new version (edits, undo, or redo).",
		Delivery:    []string{"poll", "push"},
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workspaceId": map[string]any{"type": "string", "description": "Optional workspace ID filter."},
			},
			"additionalProperties": false,
		},
		PayloadSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workspaceId":   map[string]any{"type": "string"},
				"workspaceName": map[string]any{"type": "string"},
				"version":       map[string]any{"type": "integer"},
			},
		},
	},
	{
		Name:        "library.published",
		Title:       "Library version published",
		Description: "Fires when a component library publishes a new version.",
		Delivery:    []string{"poll", "push"},
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"libraryId": map[string]any{"type": "string", "description": "Optional library ID filter."},
			},
			"additionalProperties": false,
		},
		PayloadSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"libraryId":    map[string]any{"type": "string"},
				"version":      map[string]any{"type": "integer"},
				"actor":        map[string]any{"type": "string"},
				"notesPreview": map[string]any{"type": "string"},
				"fingerprint":  map[string]any{"type": "string"},
			},
		},
	},
	{
		Name:        "workspace.op",
		Title:       "Workspace lifecycle operation",
		Description: "Fires when a workspace is created, renamed, opened, archived, or deleted.",
		Delivery:    []string{"poll", "push"},
		InputSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workspaceId": map[string]any{"type": "string", "description": "Optional workspace ID filter."},
			},
			"additionalProperties": false,
		},
		PayloadSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"seq":           map[string]any{"type": "integer"},
				"op":            map[string]any{"type": "string"},
				"workspaceId":   map[string]any{"type": "string"},
				"workspaceName": map[string]any{"type": "string"},
				"actor":         map[string]any{"type": "string"},
			},
		},
	},
}

// EventManager coordinates MCP Events (io.modelcontextprotocol/events) polling and push streams.
type EventManager struct {
	mu         sync.Mutex
	maxStreams int
	active     int
}

// NewEventManager creates an EventManager bounded to maxStreams concurrent push streams.
func NewEventManager(maxStreams int) *EventManager {
	if maxStreams <= 0 {
		maxStreams = maxEventStreams
	}
	return &EventManager{maxStreams: maxStreams}
}

func (em *EventManager) acquireStream() error {
	em.mu.Lock()
	defer em.mu.Unlock()
	if em.active >= em.maxStreams {
		return rpcErrWithData(codeResourceExhausted, "too many concurrent event streams", map[string]any{
			"limit": "streams",
			"max":   em.maxStreams,
		})
	}
	em.active++
	return nil
}

func (em *EventManager) releaseStream() {
	em.mu.Lock()
	if em.active > 0 {
		em.active--
	}
	em.mu.Unlock()
}

func (em *EventManager) ActiveStreams() int {
	em.mu.Lock()
	defer em.mu.Unlock()
	return em.active
}

func hasEventDescriptor(name string) bool {
	for _, d := range paprikaEventDescriptors {
		if d.Name == name {
			return true
		}
	}
	return false
}

func validateEventArgs(name string, args map[string]any) error {
	if !hasEventDescriptor(name) {
		return rpcErrWithData(codeNotFound, "unknown event type: "+name, map[string]any{"kind": "event"})
	}
	allowedStr := func(k string, valid ...string) error {
		v, ok := args[k]
		if !ok || v == nil {
			return nil
		}
		s, ok := v.(string)
		if !ok {
			return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: fmt.Sprintf("argument %q must be a string", k)}
		}
		if len(valid) > 0 && !slices.Contains(valid, s) {
			return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: fmt.Sprintf("argument %q must be one of %v", k, valid)}
		}
		return nil
	}
	checkUnknown := func(allowed ...string) error {
		for k := range args {
			if !slices.Contains(allowed, k) {
				return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: fmt.Sprintf("unknown argument %q for event %q", k, name)}
			}
		}
		return nil
	}

	switch name {
	case "pin.activity":
		if err := checkUnknown("workspaceId", "status", "to"); err != nil {
			return err
		}
		if err := allowedStr("workspaceId"); err != nil {
			return err
		}
		if err := allowedStr("status", "open", "claimed", "resolved", "deleted", "all"); err != nil {
			return err
		}
		return allowedStr("to", "agents", "people", "all")
	case "chat.message":
		if err := checkUnknown("workspaceId", "to", "excludeSelf"); err != nil {
			return err
		}
		if err := allowedStr("workspaceId"); err != nil {
			return err
		}
		if err := allowedStr("to", "all", "agents", "people"); err != nil {
			return err
		}
		if v, ok := args["excludeSelf"]; ok && v != nil {
			if _, ok := v.(bool); !ok {
				return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: `argument "excludeSelf" must be a boolean`}
			}
		}
		return nil
	case "document.changed":
		if err := checkUnknown("workspaceId"); err != nil {
			return err
		}
		return allowedStr("workspaceId")
	case "library.published":
		if err := checkUnknown("libraryId"); err != nil {
			return err
		}
		return allowedStr("libraryId")
	case "workspace.op":
		if err := checkUnknown("workspaceId"); err != nil {
			return err
		}
		return allowedStr("workspaceId")
	default:
		return rpcErrWithData(codeNotFound, "unknown event type: "+name, map[string]any{"kind": "event"})
	}
}

func argString(args map[string]any, key string) string {
	if args == nil {
		return ""
	}
	s, _ := args[key].(string)
	return s
}

func argBool(args map[string]any, key string) bool {
	if args == nil {
		return false
	}
	b, _ := args[key].(bool)
	return b
}

func truncatePreview(s string, maxRunes int) string {
	rs := []rune(s)
	if len(rs) <= maxRunes {
		return s
	}
	return string(rs[:maxRunes]) + "…"
}

func isoTimeMillis(ms int64) string {
	if ms <= 0 {
		return time.Now().UTC().Format(time.RFC3339)
	}
	return time.UnixMilli(ms).UTC().Format(time.RFC3339)
}

func eventQueryHash(name string) string {
	return CursorQueryHash("events", name)
}

func (em *EventManager) headPos(store *Store, name string) (int64, error) {
	if store == nil || store.db == nil {
		return 0, &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: "store unavailable"}
	}
	var head int64
	var q string
	switch name {
	case "pin.activity":
		q = `SELECT COALESCE(MAX(rev), 0) FROM pins`
	case "chat.message":
		q = `SELECT COALESCE(MAX(rev), 0) FROM chat_messages`
	case "document.changed":
		q = `SELECT COALESCE(MAX(rowid), 0) FROM doc_changes`
	case "library.published":
		q = `SELECT COALESCE(MAX(rowid), 0) FROM library_versions`
	case "workspace.op":
		q = `SELECT COALESCE(MAX(seq), 0) FROM workspace_ops`
	default:
		return 0, rpcErrWithData(codeNotFound, "unknown event type: "+name, map[string]any{"kind": "event"})
	}
	if err := store.db.QueryRow(q).Scan(&head); err != nil {
		return 0, err
	}
	return head, nil
}

type eventPollRow struct {
	pos        int64
	atMs       int64
	occurrence EventOccurrence
}

func (em *EventManager) queryEventsAfter(store *Store, agent string, name string, args map[string]any, afterPos int64, limit int) (rowsOut []eventPollRow, head int64, truncated bool, err error) {
	head, err = em.headPos(store, name)
	if err != nil {
		return nil, 0, false, err
	}
	if afterPos > head {
		// Cursor ahead of current head (e.g. DB reset): treat as truncated and reset to head.
		return nil, head, true, nil
	}
	qLimit := limit + 1
	switch name {
	case "pin.activity":
		wsID := argString(args, "workspaceId")
		status := argString(args, "status")
		to := argString(args, "to")
		sb := strings.Builder{}
		sb.WriteString(`SELECT id, doc_id, n, page_id, node_id, status, author, text, updated_at, rev FROM pins WHERE rev > ?`)
		qArgs := []any{afterPos}
		if wsID != "" {
			sb.WriteString(` AND doc_id = ?`)
			qArgs = append(qArgs, wsID)
		}
		if status != "" && status != "all" {
			sb.WriteString(` AND status = ?`)
			qArgs = append(qArgs, status)
		}
		if to != "" && to != "all" {
			clause, extra := chatToClause(to, agent)
			sb.WriteString(clause)
			qArgs = append(qArgs, extra...)
		}
		sb.WriteString(` ORDER BY rev ASC LIMIT ?`)
		qArgs = append(qArgs, qLimit)
		r, qerr := store.db.Query(sb.String(), qArgs...)
		if qerr != nil {
			return nil, head, false, qerr
		}
		defer r.Close()
		for r.Next() {
			var id, docID, pageID, nodeID, st, author, text string
			var n int
			var updatedAt, rev int64
			if err := r.Scan(&id, &docID, &n, &pageID, &nodeID, &st, &author, &text, &updatedAt, &rev); err != nil {
				return nil, head, false, err
			}
			rowsOut = append(rowsOut, eventPollRow{
				pos:  rev,
				atMs: updatedAt,
				occurrence: EventOccurrence{
					EventID:   fmt.Sprintf("pin:%s:%d", id, rev),
					Name:      name,
					Timestamp: isoTimeMillis(updatedAt),
					Data: map[string]any{
						"pinId":       id,
						"n":           n,
						"workspaceId": docID,
						"pageId":      pageID,
						"nodeId":      nodeID,
						"status":      st,
						"author":      author,
						"textPreview": truncatePreview(text, maxEventPreviewRunes),
						"rev":         rev,
					},
				},
			})
		}
		return rowsOut, head, false, r.Err()

	case "chat.message":
		wsID := argString(args, "workspaceId")
		to := argString(args, "to")
		excludeSelf := argBool(args, "excludeSelf")
		sb := strings.Builder{}
		sb.WriteString(`SELECT id, doc_id, author, recipient, text, node_ids, created_at, rev FROM chat_messages WHERE rev > ?`)
		qArgs := []any{afterPos}
		if wsID != "" {
			sb.WriteString(` AND doc_id = ?`)
			qArgs = append(qArgs, wsID)
		}
		if to != "" && to != "all" {
			clause, extra := chatToClause(to, agent)
			sb.WriteString(clause)
			qArgs = append(qArgs, extra...)
		}
		if excludeSelf && agent != "" {
			sb.WriteString(` AND author != ?`)
			qArgs = append(qArgs, agent)
		}
		sb.WriteString(` ORDER BY rev ASC LIMIT ?`)
		qArgs = append(qArgs, qLimit)
		r, qerr := store.db.Query(sb.String(), qArgs...)
		if qerr != nil {
			return nil, head, false, qerr
		}
		defer r.Close()
		for r.Next() {
			var id, docID, author, recipient, text, nodeIDsJSON string
			var createdAt, rev int64
			if err := r.Scan(&id, &docID, &author, &recipient, &text, &nodeIDsJSON, &createdAt, &rev); err != nil {
				return nil, head, false, err
			}
			var nodeIDs []string
			_ = json.Unmarshal([]byte(nodeIDsJSON), &nodeIDs)
			if nodeIDs == nil {
				nodeIDs = []string{}
			}
			rowsOut = append(rowsOut, eventPollRow{
				pos:  rev,
				atMs: createdAt,
				occurrence: EventOccurrence{
					EventID:   "chat:" + id,
					Name:      name,
					Timestamp: isoTimeMillis(createdAt),
					Data: map[string]any{
						"messageId":   id,
						"workspaceId": docID,
						"author":      author,
						"to":          recipient,
						"textPreview": truncatePreview(text, maxEventPreviewRunes),
						"nodeIds":     nodeIDs,
						"rev":         rev,
					},
				},
			})
		}
		return rowsOut, head, false, r.Err()

	case "document.changed":
		wsID := argString(args, "workspaceId")
		// Detect pruning gap in doc_changes (bounded by changeLogKeep).
		var minRow int64
		_ = store.db.QueryRow(`SELECT COALESCE(MIN(rowid), 0) FROM doc_changes`).Scan(&minRow)
		if afterPos > 0 && minRow > 0 && afterPos < minRow-1 {
			truncated = true
		}
		sb := strings.Builder{}
		sb.WriteString(`SELECT dc.rowid, dc.doc_id, dc.version, COALESCE(d.name, ''), COALESCE(d.updated_at, 0)
			FROM doc_changes dc LEFT JOIN documents d ON d.id = dc.doc_id WHERE dc.rowid > ?`)
		qArgs := []any{afterPos}
		if wsID != "" {
			sb.WriteString(` AND dc.doc_id = ?`)
			qArgs = append(qArgs, wsID)
		}
		sb.WriteString(` ORDER BY dc.rowid ASC LIMIT ?`)
		qArgs = append(qArgs, qLimit)
		r, qerr := store.db.Query(sb.String(), qArgs...)
		if qerr != nil {
			return nil, head, truncated, qerr
		}
		defer r.Close()
		for r.Next() {
			var rowid, ver, updatedAt int64
			var docID, docName string
			if err := r.Scan(&rowid, &docID, &ver, &docName, &updatedAt); err != nil {
				return nil, head, truncated, err
			}
			rowsOut = append(rowsOut, eventPollRow{
				pos:  rowid,
				atMs: updatedAt,
				occurrence: EventOccurrence{
					EventID:   fmt.Sprintf("doc:%s:v%d", docID, ver),
					Name:      name,
					Timestamp: isoTimeMillis(updatedAt),
					Data: map[string]any{
						"workspaceId":   docID,
						"workspaceName": docName,
						"version":       ver,
					},
				},
			})
		}
		return rowsOut, head, truncated, r.Err()

	case "library.published":
		libID := argString(args, "libraryId")
		sb := strings.Builder{}
		sb.WriteString(`SELECT rowid, library_id, version, actor, notes, fingerprint, created_at FROM library_versions WHERE rowid > ?`)
		qArgs := []any{afterPos}
		if libID != "" {
			sb.WriteString(` AND library_id = ?`)
			qArgs = append(qArgs, libID)
		}
		sb.WriteString(` ORDER BY rowid ASC LIMIT ?`)
		qArgs = append(qArgs, qLimit)
		r, qerr := store.db.Query(sb.String(), qArgs...)
		if qerr != nil {
			return nil, head, false, qerr
		}
		defer r.Close()
		for r.Next() {
			var rowid, ver, createdAt int64
			var id, actor, notes, fp string
			if err := r.Scan(&rowid, &id, &ver, &actor, &notes, &fp, &createdAt); err != nil {
				return nil, head, false, err
			}
			rowsOut = append(rowsOut, eventPollRow{
				pos:  rowid,
				atMs: createdAt,
				occurrence: EventOccurrence{
					EventID:   fmt.Sprintf("lib:%s:v%d", id, ver),
					Name:      name,
					Timestamp: isoTimeMillis(createdAt),
					Data: map[string]any{
						"libraryId":    id,
						"version":      ver,
						"actor":        actor,
						"notesPreview": truncatePreview(notes, maxEventPreviewRunes),
						"fingerprint":  fp,
					},
				},
			})
		}
		return rowsOut, head, false, r.Err()

	case "workspace.op":
		wsID := argString(args, "workspaceId")
		sb := strings.Builder{}
		sb.WriteString(`SELECT seq, at, actor, op, doc_id, doc_name FROM workspace_ops WHERE seq > ?`)
		qArgs := []any{afterPos}
		if wsID != "" {
			sb.WriteString(` AND doc_id = ?`)
			qArgs = append(qArgs, wsID)
		}
		sb.WriteString(` ORDER BY seq ASC LIMIT ?`)
		qArgs = append(qArgs, qLimit)
		r, qerr := store.db.Query(sb.String(), qArgs...)
		if qerr != nil {
			return nil, head, false, qerr
		}
		defer r.Close()
		for r.Next() {
			var seq, at int64
			var actor, op, docID, docName string
			if err := r.Scan(&seq, &at, &actor, &op, &docID, &docName); err != nil {
				return nil, head, false, err
			}
			rowsOut = append(rowsOut, eventPollRow{
				pos:  seq,
				atMs: at,
				occurrence: EventOccurrence{
					EventID:   fmt.Sprintf("wsop:%d", seq),
					Name:      name,
					Timestamp: isoTimeMillis(at),
					Data: map[string]any{
						"seq":           seq,
						"op":            op,
						"workspaceId":   docID,
						"workspaceName": docName,
						"actor":         actor,
					},
				},
			})
		}
		return rowsOut, head, false, r.Err()
	}
	return nil, 0, false, rpcErrWithData(codeNotFound, "unknown event type: "+name, map[string]any{"kind": "event"})
}

// Poll executes a stateless events/poll call per io.modelcontextprotocol/events.
func (em *EventManager) Poll(store *Store, agent string, checkAuth EventAuthCheck, params *PollEventsParams) (*PollEventsResult, error) {
	if params == nil || strings.TrimSpace(params.Name) == "" {
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "events/poll requires params.name"}
	}
	if err := validateEventArgs(params.Name, params.Arguments); err != nil {
		return nil, err
	}
	if checkAuth != nil && !checkAuth() {
		return nil, rpcErrWithData(codeForbidden, "Forbidden", map[string]any{"reason": "Access denied"})
	}
	limit := defaultPollMaxEvents
	if params.MaxEvents != nil {
		if *params.MaxEvents <= 0 {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "maxEvents must be positive"}
		}
		limit = min(*params.MaxEvents, maxPollEvents)
	}
	if params.MaxAgeMs != nil && *params.MaxAgeMs < 0 {
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "maxAgeMs must be non-negative"}
	}

	qHash := eventQueryHash(params.Name)
	// cursor == nil or empty means "start from now": return empty events + fresh head cursor.
	if params.Cursor == nil || *params.Cursor == "" {
		head, err := em.headPos(store, params.Name)
		if err != nil {
			return nil, err
		}
		c := EncodeIntCursor(qHash, head)
		return &PollEventsResult{
			ResultType: "complete",
			Events:     []EventOccurrence{},
			Cursor:     &c,
			Truncated:  false,
			HasMore:    false,
			NextPollMs: max(defaultEventPollMs, minEventPollMs),
		}, nil
	}

	afterPos, _, err := DecodeIntCursor(*params.Cursor, qHash)
	if err != nil {
		return nil, err
	}
	rows, head, truncated, err := em.queryEventsAfter(store, agent, params.Name, params.Arguments, afterPos, limit)
	if err != nil {
		return nil, err
	}

	hasMore := false
	if len(rows) > limit {
		hasMore = true
		rows = rows[:limit]
	}

	var floorMs int64
	if params.MaxAgeMs != nil && *params.MaxAgeMs > 0 {
		floorMs = time.Now().UnixMilli() - *params.MaxAgeMs
	}

	events := make([]EventOccurrence, 0, len(rows))
	nextPos := afterPos
	if len(rows) == 0 {
		nextPos = head
	}
	for _, r := range rows {
		if r.pos > nextPos {
			nextPos = r.pos
		}
		if floorMs > 0 && r.atMs > 0 && r.atMs < floorMs {
			truncated = true
			continue
		}
		events = append(events, r.occurrence)
	}
	if !hasMore && head > nextPos {
		nextPos = head
	}
	c := EncodeIntCursor(qHash, nextPos)
	return &PollEventsResult{
		ResultType: "complete",
		Events:     events,
		Cursor:     &c,
		Truncated:  truncated,
		HasMore:    hasMore,
		NextPollMs: max(defaultEventPollMs, minEventPollMs),
	}, nil
}

// Stream runs a long-lived push subscription for events/stream on either HTTP SSE or stdio.
func (em *EventManager) Stream(ctx context.Context, store *Store, agent string, rt eventStreamRuntime, params *StreamEventsParams) error {
	if params == nil || strings.TrimSpace(params.Name) == "" {
		return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "events/stream requires params.name"}
	}
	if err := validateEventArgs(params.Name, params.Arguments); err != nil {
		return err
	}
	if rt.checkAuth != nil && !rt.checkAuth() {
		return rpcErrWithData(codeForbidden, "Forbidden", map[string]any{"reason": "Access denied"})
	}
	if params.MaxAgeMs != nil && *params.MaxAgeMs < 0 {
		return &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "maxAgeMs must be non-negative"}
	}

	qHash := eventQueryHash(params.Name)
	var (
		curPos    int64
		truncated bool
	)
	if params.Cursor == nil || *params.Cursor == "" {
		head, err := em.headPos(store, params.Name)
		if err != nil {
			return err
		}
		curPos = head
	} else {
		v, _, err := DecodeIntCursor(*params.Cursor, qHash)
		if err != nil {
			return err
		}
		curPos = v
	}

	hbMs := defaultEventHeartbeat
	if params.HeartbeatMs != nil {
		hbMs = *params.HeartbeatMs
	}
	if hbMs < eventMinHeartbeatMs {
		hbMs = eventMinHeartbeatMs
	}
	if hbMs > maxEventHeartbeat {
		hbMs = maxEventHeartbeat
	}

	if err := em.acquireStream(); err != nil {
		return err
	}
	defer em.releaseStream()

	subMeta := map[string]any{"io.modelcontextprotocol/subscriptionId": rt.subID}

	// Subscribe to Store wake signals BEFORE initial catchup so no events slip between query and listen.
	wake := make(chan struct{}, 1)
	signalWake := func() {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
	var unsubs []func()
	switch params.Name {
	case "pin.activity":
		unsubs = append(unsubs, store.OnPins(func(string) { signalWake() }))
	case "chat.message":
		unsubs = append(unsubs, store.OnChat(func(string) { signalWake() }))
	case "document.changed":
		unsubs = append(unsubs, store.OnChange(func(ChangeEvent) { signalWake() }))
		unsubs = append(unsubs, store.OnAside(func(AsideEvent) { signalWake() }))
	case "library.published":
		unsubs = append(unsubs, store.OnLibraryPublish(func(string) { signalWake() }))
	}
	defer func() {
		for _, fn := range unsubs {
			fn()
		}
	}()

	// Initial catchup check for truncation & starting cursor.
	var initialRows []eventPollRow
	var floorMs int64
	if params.Cursor != nil && *params.Cursor != "" {
		if params.MaxAgeMs != nil && *params.MaxAgeMs > 0 {
			floorMs = time.Now().UnixMilli() - *params.MaxAgeMs
		}
		rows, head, trunc, err := em.queryEventsAfter(store, agent, params.Name, params.Arguments, curPos, maxPollEvents)
		if err != nil {
			return err
		}
		truncated = trunc
		if len(rows) == 0 && head > curPos {
			curPos = head
		} else if len(rows) > 0 {
			filtered := make([]eventPollRow, 0, len(rows))
			for _, r := range rows {
				if floorMs > 0 && r.atMs > 0 && r.atMs < floorMs {
					truncated = true
					if r.pos > curPos {
						curPos = r.pos
					}
					continue
				}
				filtered = append(filtered, r)
			}
			initialRows = filtered
		}
	}

	activeCursor := EncodeIntCursor(qHash, curPos)
	if err := rt.emit("notifications/events/active", map[string]any{
		"cursor":      activeCursor,
		"truncated":   truncated,
		"heartbeatMs": hbMs,
		"_meta":       subMeta,
	}); err != nil {
		return nil
	}

	emitOccurrence := func(r eventPollRow) error {
		if r.pos > curPos {
			curPos = r.pos
		}
		c := EncodeIntCursor(qHash, curPos)
		return rt.emit("notifications/events/event", map[string]any{
			"eventId":   r.occurrence.EventID,
			"name":      r.occurrence.Name,
			"timestamp": r.occurrence.Timestamp,
			"data":      r.occurrence.Data,
			"cursor":    c,
			"_meta":     subMeta,
		})
	}

	for _, r := range initialRows {
		if err := emitOccurrence(r); err != nil {
			return nil
		}
	}

	drain := func() (terminated bool) {
		if rt.checkAuth != nil && !rt.checkAuth() {
			_ = rt.emit("notifications/events/terminated", map[string]any{
				"error": map[string]any{
					"code":    codeForbidden,
					"message": "Forbidden",
					"data":    map[string]any{"reason": "Access revoked"},
				},
				"_meta": subMeta,
			})
			return true
		}
		rows, head, trunc, qerr := em.queryEventsAfter(store, agent, params.Name, params.Arguments, curPos, maxPollEvents)
		if qerr != nil {
			_ = rt.emit("notifications/events/error", map[string]any{
				"error": map[string]any{
					"code":    jsonrpc.CodeInternalError,
					"message": qerr.Error(),
				},
				"_meta": subMeta,
			})
			return false
		}
		if trunc {
			curPos = head
			c := EncodeIntCursor(qHash, curPos)
			if err := rt.emit("notifications/events/active", map[string]any{
				"cursor":      c,
				"truncated":   true,
				"heartbeatMs": hbMs,
				"_meta":       subMeta,
			}); err != nil {
				return true
			}
		}
		for _, r := range rows {
			if err := emitOccurrence(r); err != nil {
				return true
			}
		}
		if len(rows) == 0 && head > curPos {
			curPos = head
		}
		return false
	}

	hbTicker := time.NewTicker(time.Duration(hbMs) * time.Millisecond)
	defer hbTicker.Stop()

	var wsOpTicker *time.Ticker
	var wsOpCh <-chan time.Time
	if params.Name == "workspace.op" {
		wsOpTicker = time.NewTicker(eventWorkspaceOpTick)
		defer wsOpTicker.Stop()
		wsOpCh = wsOpTicker.C
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-wake:
			if drain() {
				return nil
			}
		case <-wsOpCh:
			if drain() {
				return nil
			}
		case <-hbTicker.C:
			if rt.checkAuth != nil && !rt.checkAuth() {
				_ = rt.emit("notifications/events/terminated", map[string]any{
					"error": map[string]any{
						"code":    codeForbidden,
						"message": "Forbidden",
						"data":    map[string]any{"reason": "Access revoked"},
					},
					"_meta": subMeta,
				})
				return nil
			}
			if head, err := em.headPos(store, params.Name); err == nil && head > curPos {
				if drain() {
					return nil
				}
			}
			c := EncodeIntCursor(qHash, curPos)
			if err := rt.emit("notifications/events/heartbeat", map[string]any{
				"cursor": c,
				"_meta":  subMeta,
			}); err != nil {
				return nil
			}
		}
	}
}

func registerEventsExtension(s *mcp.Server, em *EventManager, resolve func(context.Context) *MCP, pageSize int) {
	if pageSize <= 0 {
		pageSize = defaultEventsPageSize
	}

	// events/list
	_ = mcp.AddReceivingCustomMethod(s, "events/list", func(_ context.Context, _ *mcp.ServerSession, params *ListEventsParams) (*ListEventsResult, error) {
		qHash := CursorQueryHash("events/list")
		offset := 0
		if params != nil && params.Cursor != "" {
			v, ok, err := DecodeIntCursor(params.Cursor, qHash)
			if err != nil {
				return nil, err
			}
			if ok {
				if v < 0 || int(v) > len(paprikaEventDescriptors) {
					return nil, InvalidCursorError("offset out of range")
				}
				offset = int(v)
			}
		}
		end := min(offset+pageSize, len(paprikaEventDescriptors))
		page := slices.Clone(paprikaEventDescriptors[offset:end])
		if page == nil {
			page = []EventDescriptor{}
		}
		nextCursor := ""
		if end < len(paprikaEventDescriptors) {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		}
		return &ListEventsResult{
			ResultType: "complete",
			Events:     page,
			NextCursor: nextCursor,
		}, nil
	})

	// events/poll
	_ = mcp.AddReceivingCustomMethod(s, "events/poll", func(ctx context.Context, _ *mcp.ServerSession, params *PollEventsParams) (*PollEventsResult, error) {
		m := resolve(ctx)
		if m == nil || m.store == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: "store unavailable"}
		}
		var checkAuth EventAuthCheck
		if rt, ok := ctx.Value(eventStreamCtxKey{}).(eventStreamRuntime); ok {
			checkAuth = rt.checkAuth
		}
		return em.Poll(m.store, m.actorName(), checkAuth, params)
	})

	// events/stream (stdio push path; HTTP push is intercepted with SSE in newSDKHTTPHandler)
	_ = mcp.AddReceivingCustomMethod(s, "events/stream", func(ctx context.Context, _ *mcp.ServerSession, params *StreamEventsParams) (*StreamEventsResult, error) {
		m := resolve(ctx)
		if m == nil || m.store == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: "store unavailable"}
		}
		rt, ok := ctx.Value(eventStreamCtxKey{}).(eventStreamRuntime)
		if !ok || rt.emit == nil {
			return nil, rpcErrWithData(codeUnsupported, "push event streams require SSE or stdio transport", map[string]any{
				"feature": "deliveryMode",
				"value":   "push",
			})
		}
		if err := em.Stream(ctx, m.store, m.actorName(), rt, params); err != nil {
			return nil, err
		}
		res := &StreamEventsResult{ResultType: "complete"}
		res.SetMeta(map[string]any{"io.modelcontextprotocol/subscriptionId": rt.subID})
		return res, nil
	})

	// Webhook mode is intentionally deferred on local-first Paprika.
	webhookUnsupported := func(_ context.Context, _ *mcp.ServerSession, _ *SubscribeEventsParams) (*StreamEventsResult, error) {
		return nil, rpcErrWithData(codeUnsupported, "webhook delivery mode is not supported on this server; use poll or push", map[string]any{
			"feature": "deliveryMode",
			"value":   "webhook",
		})
	}
	_ = mcp.AddReceivingCustomMethod(s, "events/subscribe", webhookUnsupported)
	_ = mcp.AddReceivingCustomMethod(s, "events/unsubscribe", webhookUnsupported)
}

// isEventMethodWithName returns true for events/* methods that require Mcp-Name == params.name on Streamable HTTP >= 2026-07-28.
func isEventMethodWithName(method string) bool {
	switch method {
	case "events/poll", "events/stream", "events/subscribe", "events/unsubscribe":
		return true
	}
	return false
}
