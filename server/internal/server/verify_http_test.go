package server

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"testing"
)

func minimalPNGBytes() []byte {
	raw, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
	return raw
}

func TestVerifyReportHTTPAndRoles(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// Empty initially.
	code, body, _ := httpDo(t, srv, http.MethodGet, "/api/verify/report", nil, "")
	if code != http.StatusOK {
		t.Fatalf("GET empty: %d %s", code, body)
	}
	var empty struct {
		Session *VerifySession `json:"session"`
		Rev     int64          `json:"rev"`
	}
	if err := json.Unmarshal([]byte(body), &empty); err != nil {
		t.Fatal(err)
	}
	if empty.Session != nil {
		t.Fatalf("expected nil session initially, got %+v", empty.Session)
	}

	// Publish a 3-round failing session with diff PNG blob.
	pngBytes := minimalPNGBytes()
	payload := map[string]any{
		"session": map[string]any{
			"schemaVersion": 1,
			"maxRounds":     3,
			"status":        "needs_human",
			"latestRound":   3,
			"rounds": []map[string]any{
				{
					"round":         1,
					"ok":            false,
					"minSimilarity": 0.95,
					"summary":       map[string]any{"total": 1, "passed": 0, "failed": 1},
					"screens": []map[string]any{
						{"screen": "login", "mode": "dark", "frameId": "login", "ok": false, "similarity": 0.918, "diffUrl": "blob:d1"},
					},
				},
			},
		},
		"blobs": map[string]string{
			"d1": base64.StdEncoding.EncodeToString(pngBytes),
		},
	}
	rawPayload, _ := json.Marshal(payload)
	code, body, _ = httpDo(t, srv, http.MethodPost, "/api/verify/report", nil, string(rawPayload))
	if code != http.StatusCreated {
		t.Fatalf("POST /api/verify/report: %d %s", code, body)
	}
	var posted struct {
		Session VerifySession `json:"session"`
		Rev     int64         `json:"rev"`
	}
	if err := json.Unmarshal([]byte(body), &posted); err != nil {
		t.Fatal(err)
	}
	if posted.Rev < 1 || len(posted.Session.Rounds) != 1 {
		t.Fatalf("posted = %+v", posted)
	}
	diffURL := posted.Session.Rounds[0].Screens[0].DiffURL
	if diffURL == "" || diffURL == "blob:d1" {
		t.Fatalf("expected rewritten /api/verify/blob/... url, got %q", diffURL)
	}

	// Fetch stored diff PNG blob.
	code, blobBody, headers := httpDo(t, srv, http.MethodGet, diffURL, nil, "")
	if code != http.StatusOK || headers.Get("Content-Type") != "image/png" || headers.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("GET blob: code=%d ct=%q nosniff=%q", code, headers.Get("Content-Type"), headers.Get("X-Content-Type-Options"))
	}
	if blobBody != string(pngBytes) {
		t.Fatalf("blob bytes mismatch")
	}

	// Record human decision.
	code, body, _ = httpDo(t, srv, http.MethodPost, "/api/verify/decision", nil, `{"outcome":"approved","note":"Accepted for v1.3"}`)
	if code != http.StatusOK {
		t.Fatalf("POST /api/verify/decision: %d %s", code, body)
	}
	var decided struct {
		Session VerifySession `json:"session"`
		Rev     int64         `json:"rev"`
	}
	if err := json.Unmarshal([]byte(body), &decided); err != nil {
		t.Fatal(err)
	}
	if decided.Session.Decision == nil || decided.Session.Decision.Outcome != "approved" || decided.Session.Decision.Note != "Accepted for v1.3" {
		t.Fatalf("unexpected decision: %+v", decided.Session.Decision)
	}
	if decided.Rev <= posted.Rev {
		t.Fatalf("rev should advance after decision: %d <= %d", decided.Rev, posted.Rev)
	}

	// Reject non-PNG blobs and commenter/viewer writes.
	badPayload := `{"session":{"rounds":[{"round":1,"ok":true,"screens":[]}]},"blobs":{"bad":"bm90LWEtcG5n"}}`
	code, _, _ = httpDo(t, srv, http.MethodPost, "/api/verify/report", nil, badPayload)
	if code != http.StatusBadRequest {
		t.Fatalf("non-PNG blob should return 400, got %d", code)
	}

	s.SetWriteGuard(func(_ string, _ string, isComment bool) error {
		if !isComment {
			return ErrReadOnly
		}
		return nil
	})
	if _, _, err := s.RecordVerifyDecision("", "rejected", "", "user"); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("commenter/viewer should get ErrReadOnly, got %v", err)
	}
	s.SetWriteGuard(nil)

	// Clear report and confirm blob is deleted and rev increments.
	code, body, _ = httpDo(t, srv, http.MethodDelete, "/api/verify/report", nil, "")
	if code != http.StatusOK {
		t.Fatalf("DELETE /api/verify/report: %d %s", code, body)
	}
	code, _, _ = httpDo(t, srv, http.MethodGet, diffURL, nil, "")
	if code != http.StatusNotFound {
		t.Fatalf("blob should be deleted after clear, got %d", code)
	}
	sessAfter, revAfter, err := s.GetVerifySession("")
	if err != nil || sessAfter != nil || revAfter <= decided.Rev {
		t.Fatalf("after clear: sess=%v rev=%d err=%v", sessAfter, revAfter, err)
	}
}

func BenchmarkVerifyPutAndGetSession(b *testing.B) {
	s, err := OpenStore(filepath.Join(b.TempDir(), "verify-bench.db"), OpenOptions{})
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	pngBytes := minimalPNGBytes()
	sess := VerifySession{
		SchemaVersion: 1,
		MaxRounds:     3,
		Status:        "needs_human",
		Rounds: []VerifyRound{
			{
				Round:         1,
				OK:            false,
				MinSimilarity: 0.95,
				Summary:       VerifyRoundSummary{Total: 2, Passed: 1, Failed: 1},
				Screens: []VerifyScreenReport{
					{Screen: "login", Mode: "light", FrameID: "login-l", OK: true, Similarity: 0.984, DiffURL: "blob:d1"},
					{Screen: "login", Mode: "dark", FrameID: "login-d", OK: false, Similarity: 0.918, DiffURL: "blob:d2"},
				},
			},
		},
	}
	blobs := map[string][]byte{"d1": pngBytes, "d2": pngBytes}
	b.ResetTimer()
	for range b.N {
		if _, _, err := s.PutVerifySession("", sess, blobs, "user"); err != nil {
			b.Fatal(err)
		}
		if got, _, err := s.GetVerifySession(""); err != nil || got == nil {
			b.Fatalf("GetVerifySession: err=%v got=%v", err, got)
		}
	}
}
