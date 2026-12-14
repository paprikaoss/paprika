package server

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func verifyError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNoWorkspace), errors.Is(err, ErrNoVerify):
		send(w, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrVerifyInput):
		send(w, 400, errBody(err.Error()), "")
	case errors.Is(err, ErrReadOnly):
		send(w, 403, errBody(err.Error()), "")
	default:
		send(w, 500, errBody(err.Error()), "")
	}
}

type verifyPostPayload struct {
	WorkspaceID string            `json:"workspaceId"`
	Session     *VerifySession    `json:"session"`
	Report      *VerifyRound      `json:"report"`
	Blobs       map[string]string `json:"blobs"`
}

type verifyDecisionPayload struct {
	WorkspaceID string `json:"workspaceId"`
	Outcome     string `json:"outcome"`
	Note        string `json:"note"`
}

func registerVerifyRoutes(engine *gin.Engine, store *Store) {
	engine.Any("/api/verify/report", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			sess, rev, err := store.GetVerifySession(c.Query("workspaceId"))
			if err != nil {
				verifyError(c.Writer, err)
				return
			}
			var sessVal any
			if sess != nil {
				sessVal = jsonv.FromGo(sess)
			}
			send(c.Writer, 200, jsonv.NewObject("session", sessVal, "rev", float64(rev)), "")
		case http.MethodPost:
			raw, err := io.ReadAll(io.LimitReader(c.Request.Body, MaxVerifyBodyBytes+1))
			if err != nil {
				send(c.Writer, 400, errBody("invalid request body"), "")
				return
			}
			if int64(len(raw)) > MaxVerifyBodyBytes {
				send(c.Writer, 413, errBody("verification report payload too large"), "")
				return
			}
			var payload verifyPostPayload
			if err := json.Unmarshal(raw, &payload); err != nil {
				send(c.Writer, 400, errBody("invalid JSON body"), "")
				return
			}
			var session VerifySession
			switch {
			case payload.Session != nil:
				session = *payload.Session
			case payload.Report != nil:
				r := *payload.Report
				if r.Round <= 0 {
					r.Round = 1
				}
				status := "needs_human"
				if r.OK {
					status = "passed"
				}
				session = VerifySession{
					SchemaVersion: 1,
					MaxRounds:     MaxVerifyRounds,
					Status:        status,
					LatestRound:   r.Round,
					Timestamp:     r.Timestamp,
					Rounds:        []VerifyRound{r},
				}
			default:
				send(c.Writer, 400, errBody("session or report is required"), "")
				return
			}
			decodedBlobs := make(map[string][]byte, len(payload.Blobs))
			for k, b64 := range payload.Blobs {
				b, dErr := base64.StdEncoding.DecodeString(b64)
				if dErr != nil {
					send(c.Writer, 400, errBody("invalid base64 blob "+k), "")
					return
				}
				decodedBlobs[k] = b
			}
			wsID := payload.WorkspaceID
			if wsID == "" {
				wsID = c.Query("workspaceId")
			}
			stored, rev, err := store.PutVerifySession(wsID, session, decodedBlobs, "user")
			if err != nil {
				verifyError(c.Writer, err)
				return
			}
			send(c.Writer, 201, jsonv.NewObject("session", jsonv.FromGo(stored), "rev", float64(rev)), "")
		case http.MethodDelete:
			rev, err := store.ClearVerifySession(c.Query("workspaceId"), "user")
			if err != nil {
				verifyError(c.Writer, err)
				return
			}
			send(c.Writer, 200, jsonv.NewObject("ok", true, "rev", float64(rev)), "")
		default:
			send(c.Writer, 405, errBody("method not allowed"), "")
		}
	})

	engine.POST("/api/verify/decision", func(c *gin.Context) {
		raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 64*1024))
		if err != nil {
			send(c.Writer, 400, errBody("invalid request body"), "")
			return
		}
		var payload verifyDecisionPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			send(c.Writer, 400, errBody("invalid JSON body"), "")
			return
		}
		wsID := payload.WorkspaceID
		if wsID == "" {
			wsID = c.Query("workspaceId")
		}
		stored, rev, err := store.RecordVerifyDecision(wsID, payload.Outcome, payload.Note, "user")
		if err != nil {
			verifyError(c.Writer, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("session", jsonv.FromGo(stored), "rev", float64(rev)), "")
	})

	engine.GET("/api/verify/blob/:id", func(c *gin.Context) {
		data, mime, err := store.ReadVerifyBlob(c.Param("id"))
		if err != nil {
			verifyError(c.Writer, err)
			return
		}
		c.Writer.Header().Set("Content-Type", mime)
		c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
		c.Writer.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		c.Writer.WriteHeader(http.StatusOK)
		_, _ = c.Writer.Write(data)
	})
}

func broadcastVerify(store *Store, hub *wsHub) func() {
	last := store.VerifyRev()
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(chatWaitPoll)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
			}
			entries, next := store.VerifyRevsAfter(last)
			if next == last {
				continue
			}
			last = next
			for _, e := range entries {
				msg := jsonv.Stringify(jsonv.NewObject("type", "verify", "workspaceId", e.DocID, "rev", float64(e.Rev)), "")
				hub.broadcast(msg)
			}
		}
	}()
	var once sync.Once
	return func() { once.Do(func() { close(stop) }) }
}
