package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	extTasksID            = "io.modelcontextprotocol/tasks"
	codeMissingCapability = -32021

	defaultTaskConcurrency = 16
	defaultTaskMaxRetained = 256
	defaultTaskTTLMs       = 600_000
	defaultTaskPollMs      = 500
	defaultTaskSyncGrace   = 500 * time.Millisecond
	applyOpsAsyncThreshold = 200
)

var asyncEligibleTools = map[string]bool{
	"fit_to_reference":  true,
	"install_library":   true,
	"follow_library":    true,
	"trace_image":       true,
	"analyze_image":     true,
	"render_screenshot": true,
	"export_image":      true,
	"export_sprite":     true,
	"bake_rig":          true,
	"edit_rig":          true,
	"import_markup":     true,
	"import_html":       true,
}

// CreateTaskResult is returned from tools/call with resultType: "task" when the server
// promotes a long-running call to an async MCP Task.
type CreateTaskResult struct {
	mcp.ResultBase
	ResultType     string `json:"resultType"`
	TaskID         string `json:"taskId"`
	Status         string `json:"status"`
	StatusMessage  string `json:"statusMessage,omitempty"`
	CreatedAt      string `json:"createdAt"`
	LastUpdatedAt  string `json:"lastUpdatedAt"`
	TTLMs          *int64 `json:"ttlMs"`
	PollIntervalMs int    `json:"pollIntervalMs,omitempty"`
}

// GetTaskParams is the request parameter shape for tasks/get.
type GetTaskParams struct {
	mcp.ParamsBase
	TaskID string `json:"taskId"`
}

// GetTaskResult is the response shape for tasks/get (DetailedTask with resultType: "complete").
type GetTaskResult struct {
	mcp.ResultBase
	ResultType     string          `json:"resultType"`
	TaskID         string          `json:"taskId"`
	Status         string          `json:"status"`
	StatusMessage  string          `json:"statusMessage,omitempty"`
	CreatedAt      string          `json:"createdAt"`
	LastUpdatedAt  string          `json:"lastUpdatedAt"`
	TTLMs          *int64          `json:"ttlMs"`
	PollIntervalMs int             `json:"pollIntervalMs,omitempty"`
	Result         json.RawMessage `json:"result,omitempty"`
	Error          json.RawMessage `json:"error,omitempty"`
}

// UpdateTaskParams is the request parameter shape for tasks/update.
type UpdateTaskParams struct {
	mcp.ParamsBase
	TaskID         string         `json:"taskId"`
	InputResponses map[string]any `json:"inputResponses,omitempty"`
}

// CancelTaskParams is the request parameter shape for tasks/cancel.
type CancelTaskParams struct {
	mcp.ParamsBase
	TaskID string `json:"taskId"`
}

// TaskAckResult is the empty complete acknowledgement for tasks/cancel and tasks/update.
type TaskAckResult struct {
	mcp.ResultBase
	ResultType string `json:"resultType"`
}

type taskRecord struct {
	id            string
	toolName      string
	principal     string
	status        string
	statusMessage string
	createdAt     time.Time
	lastUpdatedAt time.Time
	ttlMs         int64
	pollMs        int
	result        json.RawMessage
	errPayload    json.RawMessage
	cancel        context.CancelFunc
	cancelReq     bool
}

func (r *taskRecord) isTerminal() bool {
	return r.status == "completed" || r.status == "failed" || r.status == "cancelled"
}

func (r *taskRecord) isExpired(now time.Time) bool {
	return r.ttlMs > 0 && now.Sub(r.createdAt) > time.Duration(r.ttlMs)*time.Millisecond
}

// TaskManager manages bounded asynchronous MCP Tasks (io.modelcontextprotocol/tasks).
type TaskManager struct {
	mu            sync.Mutex
	tasks         map[string]*taskRecord
	order         []string
	running       int
	maxConcurrent int
	maxRetained   int
	ttlMs         int64
	pollMs        int
	syncGrace     time.Duration
	now           func() time.Time
}

// TaskManagerOptions configures a TaskManager; zero values use safe defaults.
type TaskManagerOptions struct {
	MaxConcurrent int
	MaxRetained   int
	TTLMs         int64
	PollMs        int
	SyncGrace     time.Duration
	Now           func() time.Time
}

// NewTaskManager constructs a TaskManager with bounded concurrency, retention, and TTL.
func NewTaskManager(opts TaskManagerOptions) *TaskManager {
	tm := &TaskManager{
		tasks:         map[string]*taskRecord{},
		maxConcurrent: opts.MaxConcurrent,
		maxRetained:   opts.MaxRetained,
		ttlMs:         opts.TTLMs,
		pollMs:        opts.PollMs,
		syncGrace:     opts.SyncGrace,
		now:           opts.Now,
	}
	if tm.maxConcurrent <= 0 {
		tm.maxConcurrent = defaultTaskConcurrency
	}
	if tm.maxRetained <= 0 {
		tm.maxRetained = defaultTaskMaxRetained
	}
	if tm.ttlMs <= 0 {
		tm.ttlMs = defaultTaskTTLMs
	}
	if tm.pollMs <= 0 {
		tm.pollMs = defaultTaskPollMs
	}
	if tm.syncGrace < 0 {
		tm.syncGrace = 0
	}
	if tm.now == nil {
		tm.now = time.Now
	}
	return tm
}

func newTaskID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return "task_" + hex.EncodeToString(b[:])
}

func missingTasksCapabilityErr() *jsonrpc.Error {
	return rpcErrWithData(codeMissingCapability, "Missing required client capability", map[string]any{
		"requiredCapabilities": map[string]any{
			"extensions": map[string]any{
				extTasksID: map[string]any{},
			},
		},
	})
}

func requestHasTasksCapability(req mcp.Request) bool {
	if req == nil {
		return false
	}
	if cc, ok := req.(interface {
		ClientCapabilities() *mcp.ClientCapabilities
	}); ok {
		caps := cc.ClientCapabilities()
		if caps != nil && caps.Extensions != nil {
			_, has := caps.Extensions[extTasksID]
			return has
		}
	}
	return false
}

// IsAsyncEligibleTool reports whether a tools/call is eligible for task promotion.
func IsAsyncEligibleTool(name string, rawArgs json.RawMessage) bool {
	if asyncEligibleTools[name] {
		return true
	}
	if name == "apply_ops" && len(rawArgs) > 0 {
		if v, err := jsonv.Parse(rawArgs); err == nil {
			if o, ok := v.(*jsonv.Object); ok && len(o.Arr("ops")) > applyOpsAsyncThreshold {
				return true
			}
		}
	}
	return false
}

type taskExecOutcome struct {
	res *mcp.CallToolResult
	err error
}

// RunOrPromote executes fn asynchronously and returns either a synchronous *mcp.CallToolResult
// (if it completes within the sync grace window or concurrency cap is full) or a *CreateTaskResult
// (durably registered in the TaskManager before returning).
func (tm *TaskManager) RunOrPromote(
	callCtx context.Context,
	toolName string,
	principal string,
	fn func(ctx context.Context) (*mcp.CallToolResult, error),
) (mcp.Result, error) {
	tm.mu.Lock()
	if tm.running >= tm.maxConcurrent {
		tm.mu.Unlock()
		return fn(callCtx)
	}
	tm.running++
	grace := tm.syncGrace
	tm.mu.Unlock()

	bgCtx, cancel := context.WithCancel(context.Background())
	done := make(chan taskExecOutcome, 1)

	var (
		mu       sync.Mutex
		promoted *taskRecord
	)

	go func() {
		var out taskExecOutcome
		defer func() {
			if r := recover(); r != nil {
				out = taskExecOutcome{
					err: &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: fmt.Sprintf("tool panic: %v", r)},
				}
			}
			mu.Lock()
			rec := promoted
			mu.Unlock()
			if rec != nil {
				tm.finishTask(rec.id, out.res, out.err)
			} else {
				tm.mu.Lock()
				if tm.running > 0 {
					tm.running--
				}
				tm.mu.Unlock()
			}
			cancel()
			done <- out
		}()
		res, err := fn(bgCtx)
		out = taskExecOutcome{res: res, err: err}
	}()

	if grace > 0 {
		timer := time.NewTimer(grace)
		defer timer.Stop()
		select {
		case out := <-done:
			return out.res, out.err
		case <-callCtx.Done():
			cancel()
			return nil, callCtx.Err()
		case <-timer.C:
		}
	}

	// Still running after grace window: durably create task BEFORE returning CreateTaskResult.
	now := tm.now().UTC()
	rec := &taskRecord{
		id:            newTaskID(),
		toolName:      toolName,
		principal:     principal,
		status:        "working",
		statusMessage: fmt.Sprintf("Running %s", toolName),
		createdAt:     now,
		lastUpdatedAt: now,
		ttlMs:         tm.ttlMs,
		pollMs:        tm.pollMs,
		cancel:        cancel,
	}

	tm.mu.Lock()
	tm.pruneLocked(now)
	tm.tasks[rec.id] = rec
	tm.order = append(tm.order, rec.id)
	tm.mu.Unlock()

	mu.Lock()
	promoted = rec
	mu.Unlock()

	// Check if the goroutine already finished right as we promoted it.
	select {
	case out := <-done:
		tm.finishTask(rec.id, out.res, out.err)
	default:
	}

	tm.mu.Lock()
	snapshot := tm.createResultLocked(rec)
	tm.mu.Unlock()
	return snapshot, nil
}

func (tm *TaskManager) createResultLocked(rec *taskRecord) *CreateTaskResult {
	ttl := rec.ttlMs
	return &CreateTaskResult{
		ResultType:     "task",
		TaskID:         rec.id,
		Status:         rec.status,
		StatusMessage:  rec.statusMessage,
		CreatedAt:      rec.createdAt.UTC().Format(time.RFC3339),
		LastUpdatedAt:  rec.lastUpdatedAt.UTC().Format(time.RFC3339),
		TTLMs:          &ttl,
		PollIntervalMs: rec.pollMs,
	}
}

func (tm *TaskManager) finishTask(id string, res *mcp.CallToolResult, err error) {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	rec, ok := tm.tasks[id]
	if !ok || rec.isTerminal() {
		return
	}
	if tm.running > 0 {
		tm.running--
	}
	now := tm.now().UTC()
	rec.lastUpdatedAt = now
	rec.cancel = nil

	switch {
	case rec.cancelReq && (errors.Is(err, context.Canceled) || res == nil):
		rec.status = "cancelled"
		rec.statusMessage = "Task cancelled"
	case err != nil:
		var rpcErr *jsonrpc.Error
		if !errors.As(err, &rpcErr) {
			rpcErr = &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: err.Error()}
		}
		b, _ := json.Marshal(rpcErr)
		rec.status = "failed"
		rec.statusMessage = rpcErr.Message
		rec.errPayload = b
	default:
		// Per ext-tasks spec, tool-level errors (isError: true) are terminal "completed",
		// carrying the CallToolResult in the result field.
		if res == nil {
			res = &mcp.CallToolResult{}
		}
		b, merr := marshalTaskToolResult(res)
		if merr != nil {
			rpcErr := &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: merr.Error()}
			eb, _ := json.Marshal(rpcErr)
			rec.status = "failed"
			rec.statusMessage = rpcErr.Message
			rec.errPayload = eb
			return
		}
		rec.status = "completed"
		rec.statusMessage = ""
		rec.result = b
	}
}

func marshalTaskToolResult(res *mcp.CallToolResult) (json.RawMessage, error) {
	wire := struct {
		Content           []mcp.Content `json:"content"`
		StructuredContent any           `json:"structuredContent,omitempty"`
		IsError           bool          `json:"isError"`
	}{
		Content:           res.Content,
		StructuredContent: res.StructuredContent,
		IsError:           res.IsError,
	}
	if wire.Content == nil {
		wire.Content = []mcp.Content{}
	}
	return json.Marshal(wire)
}

func (tm *TaskManager) pruneLocked(now time.Time) {
	for id, r := range tm.tasks {
		if r.isExpired(now) && r.isTerminal() {
			delete(tm.tasks, id)
		}
	}
	if len(tm.tasks) < tm.maxRetained {
		return
	}
	// Evict oldest terminal tasks until under retention cap.
	kept := tm.order[:0]
	for _, id := range tm.order {
		r, ok := tm.tasks[id]
		if !ok {
			continue
		}
		if len(tm.tasks) >= tm.maxRetained && r.isTerminal() {
			delete(tm.tasks, id)
			continue
		}
		kept = append(kept, id)
	}
	tm.order = kept
}

func (tm *TaskManager) lookupLocked(taskID, principal string) (*taskRecord, error) {
	if strings.TrimSpace(taskID) == "" {
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "taskId is required"}
	}
	rec, ok := tm.tasks[taskID]
	if !ok || rec.principal != principal {
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "Failed to retrieve task: Task not found"}
	}
	now := tm.now().UTC()
	if rec.isExpired(now) {
		if rec.cancel != nil {
			rec.cancel()
		}
		delete(tm.tasks, taskID)
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "Failed to retrieve task: Task has expired"}
	}
	return rec, nil
}

// Get returns the current DetailedTask state for tasks/get.
func (tm *TaskManager) Get(taskID, principal string) (*GetTaskResult, error) {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	rec, err := tm.lookupLocked(taskID, principal)
	if err != nil {
		return nil, err
	}
	ttl := rec.ttlMs
	out := &GetTaskResult{
		ResultType:     "complete",
		TaskID:         rec.id,
		Status:         rec.status,
		StatusMessage:  rec.statusMessage,
		CreatedAt:      rec.createdAt.UTC().Format(time.RFC3339),
		LastUpdatedAt:  rec.lastUpdatedAt.UTC().Format(time.RFC3339),
		TTLMs:          &ttl,
		PollIntervalMs: rec.pollMs,
	}
	switch rec.status {
	case "completed":
		out.Result = rec.result
	case "failed":
		out.Error = rec.errPayload
	}
	return out, nil
}

// Cancel cooperatively signals cancellation for a running task (tasks/cancel).
func (tm *TaskManager) Cancel(taskID, principal string) (*TaskAckResult, error) {
	tm.mu.Lock()
	rec, err := tm.lookupLocked(taskID, principal)
	if err != nil {
		tm.mu.Unlock()
		return nil, err
	}
	var cancelFn context.CancelFunc
	if !rec.isTerminal() {
		rec.cancelReq = true
		rec.lastUpdatedAt = tm.now().UTC()
		cancelFn = rec.cancel
	}
	tm.mu.Unlock()
	if cancelFn != nil {
		cancelFn()
	}
	return &TaskAckResult{ResultType: "complete"}, nil
}

// Update handles tasks/update (currently acknowledges and ignores unknown/satisfied inputResponses keys per spec).
func (tm *TaskManager) Update(taskID, principal string) (*TaskAckResult, error) {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	if _, err := tm.lookupLocked(taskID, principal); err != nil {
		return nil, err
	}
	return &TaskAckResult{ResultType: "complete"}, nil
}

type taskCapCtxKey struct{}

func taskPrincipalOf(m *MCP) string {
	if m == nil {
		return ""
	}
	// Bind to authenticated token actor when present, else client actor name.
	if m.tokenActor {
		return "token:" + m.actor + ":" + m.scope
	}
	return m.actorName()
}

func registerTasksExtension(s *mcp.Server, tm *TaskManager, resolve func(context.Context) *MCP) {
	checkCap := func(ctx context.Context) error {
		if ok, _ := ctx.Value(taskCapCtxKey{}).(bool); !ok {
			return missingTasksCapabilityErr()
		}
		return nil
	}

	_ = mcp.AddReceivingCustomMethod(s, "tasks/get", func(ctx context.Context, _ *mcp.ServerSession, params *GetTaskParams) (*GetTaskResult, error) {
		if err := checkCap(ctx); err != nil {
			return nil, err
		}
		if params == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "taskId is required"}
		}
		return tm.Get(params.TaskID, taskPrincipalOf(resolve(ctx)))
	})

	_ = mcp.AddReceivingCustomMethod(s, "tasks/cancel", func(ctx context.Context, _ *mcp.ServerSession, params *CancelTaskParams) (*TaskAckResult, error) {
		if err := checkCap(ctx); err != nil {
			return nil, err
		}
		if params == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "taskId is required"}
		}
		return tm.Cancel(params.TaskID, taskPrincipalOf(resolve(ctx)))
	})

	_ = mcp.AddReceivingCustomMethod(s, "tasks/update", func(ctx context.Context, _ *mcp.ServerSession, params *UpdateTaskParams) (*TaskAckResult, error) {
		if err := checkCap(ctx); err != nil {
			return nil, err
		}
		if params == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "taskId is required"}
		}
		return tm.Update(params.TaskID, taskPrincipalOf(resolve(ctx)))
	})
}

// isTaskMethodWithID returns true for tasks/* methods that require Mcp-Name == params.taskId on Streamable HTTP >= 2026-07-28.
func isTaskMethodWithID(method string) bool {
	switch method {
	case "tasks/get", "tasks/update", "tasks/cancel":
		return true
	}
	return false
}
