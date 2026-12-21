package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const tasksMeta = `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"task-agent","version":"1"},"io.modelcontextprotocol/clientCapabilities":{"extensions":{"io.modelcontextprotocol/tasks":{}}}}`

type slowScreenshotter struct {
	delay     time.Duration
	fail      bool
	cancelled atomic.Bool
}

func (s *slowScreenshotter) ScreenshotMode(ctx context.Context, _ *core.Document, _ string, _ float64, _ string) ([]byte, int, int, error) {
	select {
	case <-time.After(s.delay):
		if s.fail {
			return nil, 0, 0, io.ErrUnexpectedEOF
		}
		// 1x1 PNG header bytes (non-empty placeholder for tool result).
		return []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}, 1, 1, nil
	case <-ctx.Done():
		s.cancelled.Store(true)
		return nil, 0, 0, ctx.Err()
	}
}

func postJSONAt(t *testing.T, url string, headers map[string]string, body string) (int, *jsonv.Object) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	v, err := jsonv.Parse(b)
	if err != nil {
		t.Fatalf("parse %q: %v", b, err)
	}
	return res.StatusCode, v.(*jsonv.Object)
}

func TestTasksPromotePollCompleteAndToolErrorIsCompleted(t *testing.T) {
	s, _ := openTemp(t)
	shot := &slowScreenshotter{delay: 60 * time.Millisecond}
	tm := NewTaskManager(TaskManagerOptions{SyncGrace: 10 * time.Millisecond, PollMs: 20, TTLMs: 60_000})
	srv := httptest.NewServer(newSDKHTTPHandlerWithConfig(s, shot, nil, sdkServerConfig{Tasks: tm}))
	defer srv.Close()

	// 1. Client WITHOUT io.modelcontextprotocol/tasks capability MUST receive synchronous CallToolResult, never CreateTaskResult.
	code, syncRes := postJSONAt(t, srv.URL, modernHeaders("tools/call", "render_screenshot"),
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"render_screenshot","arguments":{},`+modernMeta+`}}`)
	if code != 200 || syncRes.Obj("result").Str("resultType") != "complete" {
		t.Fatalf("non-tasks client must get complete result: %d %s", code, jsonv.Stringify(syncRes, ""))
	}

	// 2. Client WITH io.modelcontextprotocol/tasks capability exceeding sync grace gets CreateTaskResult (resultType: "task").
	code, taskRes := postJSONAt(t, srv.URL, modernHeaders("tools/call", "render_screenshot"),
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"render_screenshot","arguments":{},`+tasksMeta+`}}`)
	if code != 200 {
		t.Fatalf("task call status=%d %s", code, jsonv.Stringify(taskRes, ""))
	}
	tr := taskRes.Obj("result")
	taskID := tr.Str("taskId")
	if tr.Str("resultType") != "task" || !strings.HasPrefix(taskID, "task_") || tr.Str("status") != "working" || tr.Num("ttlMs") != 60_000 {
		t.Fatalf("CreateTaskResult: %s", jsonv.Stringify(tr, ""))
	}

	// 3. Missing/mismatched Mcp-Name on tasks/get -> 400 + -32020.
	code, badHdr := postJSONAt(t, srv.URL, modernHeaders("tasks/get", "wrong_id"),
		`{"jsonrpc":"2.0","id":3,"method":"tasks/get","params":{"taskId":"`+taskID+`",`+tasksMeta+`}}`)
	if code != 400 || errCode(badHdr) != codeHeaderMismatch {
		t.Fatalf("tasks/get header mismatch: %d %s", code, jsonv.Stringify(badHdr, ""))
	}

	// 4. Calling tasks/get WITHOUT tasks capability -> -32021 MissingRequiredClientCapability.
	_, noCap := postJSONAt(t, srv.URL, modernHeaders("tasks/get", taskID),
		`{"jsonrpc":"2.0","id":4,"method":"tasks/get","params":{"taskId":"`+taskID+`",`+modernMeta+`}}`)
	if errCode(noCap) != codeMissingCapability {
		t.Fatalf("tasks/get without capability: want -32021, got %s", jsonv.Stringify(noCap, ""))
	}

	// 5. Different principal MUST NOT see task (-32602 Task not found).
	otherMeta := `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"other-agent","version":"1"},"io.modelcontextprotocol/clientCapabilities":{"extensions":{"io.modelcontextprotocol/tasks":{}}}}`
	_, wrongPrincipal := postJSONAt(t, srv.URL, modernHeaders("tasks/get", taskID),
		`{"jsonrpc":"2.0","id":5,"method":"tasks/get","params":{"taskId":"`+taskID+`",`+otherMeta+`}}`)
	if errCode(wrongPrincipal) != codeInvalidParams {
		t.Fatalf("wrong principal tasks/get: want -32602, got %s", jsonv.Stringify(wrongPrincipal, ""))
	}

	// 6. Poll until completed.
	var completed *jsonv.Object
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		code, pollRes := postJSONAt(t, srv.URL, modernHeaders("tasks/get", taskID),
			`{"jsonrpc":"2.0","id":6,"method":"tasks/get","params":{"taskId":"`+taskID+`",`+tasksMeta+`}}`)
		if code != 200 {
			t.Fatalf("tasks/get failed: %d %s", code, jsonv.Stringify(pollRes, ""))
		}
		pr := pollRes.Obj("result")
		if pr.Str("resultType") != "complete" {
			t.Fatalf("tasks/get resultType must be complete: %s", jsonv.Stringify(pr, ""))
		}
		if pr.Str("status") == "completed" {
			completed = pr
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if completed == nil || completed.Obj("result").Bool("isError") {
		t.Fatalf("expected completed non-error result, got %v", completed)
	}

	// 7. Tool error (isError: true) MUST reach status "completed" with isError: true inside result (NOT "failed")!
	shot.fail = true
	_, errTask := postJSONAt(t, srv.URL, modernHeaders("tools/call", "render_screenshot"),
		`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"render_screenshot","arguments":{},`+tasksMeta+`}}`)
	errTaskID := errTask.Obj("result").Str("taskId")
	if errTaskID == "" {
		t.Fatalf("expected task creation for failing screenshot: %s", jsonv.Stringify(errTask, ""))
	}
	var errCompleted *jsonv.Object
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		_, pollRes := postJSONAt(t, srv.URL, modernHeaders("tasks/get", errTaskID),
			`{"jsonrpc":"2.0","id":8,"method":"tasks/get","params":{"taskId":"`+errTaskID+`",`+tasksMeta+`}}`)
		pr := pollRes.Obj("result")
		if pr.Str("status") != "working" {
			errCompleted = pr
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if errCompleted == nil || errCompleted.Str("status") != "completed" || !errCompleted.Obj("result").Bool("isError") {
		t.Fatalf("tool error must complete with status=completed + result.isError=true, got %s", jsonv.Stringify(errCompleted, ""))
	}
}

func TestTasksCancelUpdateAndStdio(t *testing.T) {
	s, _ := openTemp(t)
	shot := &slowScreenshotter{delay: 2 * time.Second}
	tm := NewTaskManager(TaskManagerOptions{SyncGrace: 10 * time.Millisecond, PollMs: 20, TTLMs: 60_000})
	srv := httptest.NewServer(newSDKHTTPHandlerWithConfig(s, shot, nil, sdkServerConfig{Tasks: tm}))
	defer srv.Close()

	_, createRes := postJSONAt(t, srv.URL, modernHeaders("tools/call", "render_screenshot"),
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"render_screenshot","arguments":{},`+tasksMeta+`}}`)
	taskID := createRes.Obj("result").Str("taskId")
	if taskID == "" {
		t.Fatalf("expected taskId, got %s", jsonv.Stringify(createRes, ""))
	}

	// tasks/update acknowledges cleanly and ignores unknown keys.
	code, updRes := postJSONAt(t, srv.URL, modernHeaders("tasks/update", taskID),
		`{"jsonrpc":"2.0","id":2,"method":"tasks/update","params":{"taskId":"`+taskID+`","inputResponses":{"unknown":{"action":"accept"}},`+tasksMeta+`}}`)
	if code != 200 || updRes.Obj("result").Str("resultType") != "complete" {
		t.Fatalf("tasks/update: %d %s", code, jsonv.Stringify(updRes, ""))
	}

	// tasks/cancel cooperatively cancels background work.
	code, cancelRes := postJSONAt(t, srv.URL, modernHeaders("tasks/cancel", taskID),
		`{"jsonrpc":"2.0","id":3,"method":"tasks/cancel","params":{"taskId":"`+taskID+`",`+tasksMeta+`}}`)
	if code != 200 || cancelRes.Obj("result").Str("resultType") != "complete" {
		t.Fatalf("tasks/cancel: %d %s", code, jsonv.Stringify(cancelRes, ""))
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		_, pollRes := postJSONAt(t, srv.URL, modernHeaders("tasks/get", taskID),
			`{"jsonrpc":"2.0","id":4,"method":"tasks/get","params":{"taskId":"`+taskID+`",`+tasksMeta+`}}`)
		if pollRes.Obj("result").Str("status") == "cancelled" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !shot.cancelled.Load() {
		t.Fatal("expected screenshot context to be cancelled")
	}

	// Verify stdio tasks/get unknown returns -32602.
	var out bytes.Buffer
	in := `{"jsonrpc":"2.0","id":9,"method":"tasks/get","params":{"taskId":"task_missing",` + tasksMeta + `}}` + "\n"
	if err := serveStdioSDKWithConfig(context.Background(), NewMCP(s, "agent:stdio", shot), strings.NewReader(in), &out, sdkServerConfig{Tasks: tm}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), `"code":-32602`) {
		t.Fatalf("stdio tasks/get unknown: %s", out.String())
	}
}
