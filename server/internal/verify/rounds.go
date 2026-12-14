package verify

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// MaxRounds is the hard ceiling of generator x discriminator rounds before a human decides (PAP-A-153).
const MaxRounds = 3

// LoopStatus summarizes the outcome of a verification session.
type LoopStatus string

const (
	StatusPassed     LoopStatus = "passed"
	StatusNeedsHuman LoopStatus = "needs_human"
)

// DecisionOutcome records a human's explicit resolution when a session needs human review.
type DecisionOutcome string

const (
	DecisionApproved DecisionOutcome = "approved"
	DecisionRejected DecisionOutcome = "rejected"
)

// HumanDecision records who decided and why after rounds exhaust or fail.
type HumanDecision struct {
	Outcome   DecisionOutcome `json:"outcome"`
	Note      string          `json:"note,omitempty"`
	Actor     string          `json:"actor,omitempty"`
	DecidedAt string          `json:"decidedAt"`
}

// Session tracks up to MaxRounds generator x discriminator rounds and any human decision.
type Session struct {
	SchemaVersion int            `json:"schemaVersion"`
	MaxRounds     int            `json:"maxRounds"`
	Status        LoopStatus     `json:"status"`
	LatestRound   int            `json:"latestRound"`
	Timestamp     string         `json:"timestamp"`
	Rounds        []Report       `json:"rounds"`
	Decision      *HumanDecision `json:"decision,omitempty"`
	SessionPath   string         `json:"sessionPath,omitempty"`
}

// Generator updates the app between failing discriminator rounds.
type Generator interface {
	Generate(ctx context.Context, nextRound int, previous Report) error
}

// GeneratorFunc adapts a function to Generator.
type GeneratorFunc func(ctx context.Context, nextRound int, previous Report) error

func (f GeneratorFunc) Generate(ctx context.Context, nextRound int, previous Report) error {
	return f(ctx, nextRound, previous)
}

// ExecGenerator invokes a shell command between rounds with round metadata in env vars.
type ExecGenerator struct {
	Command string
	Dir     string
	OutDir  string
	Stdout  io.Writer
	Stderr  io.Writer
}

func (g ExecGenerator) Generate(ctx context.Context, nextRound int, previous Report) error {
	if strings.TrimSpace(g.Command) == "" {
		return errors.New("generator command is empty")
	}
	cmd := exec.CommandContext(ctx, "sh", "-c", g.Command) // #nosec G204 -- explicit user-supplied --generator-cmd
	if g.Dir != "" {
		cmd.Dir = g.Dir
	}
	cmd.Env = append(os.Environ(),
		"PAPRIKA_VERIFY_ROUND="+strconv.Itoa(nextRound),
		"PAPRIKA_VERIFY_REPORT="+previous.ReportPath,
		"PAPRIKA_VERIFY_OUT="+g.OutDir,
	)
	cmd.Stdout = g.Stdout
	cmd.Stderr = g.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("generator round %d failed: %w", nextRound, err)
	}
	return nil
}

// LoopOptions configures RunLoop (up to MaxRounds generator x discriminator rounds).
type LoopOptions struct {
	Target                 string
	OutDir                 string
	PreviousSessionPath    string
	ExpectedComparatorHash string
	RepoRoot               string
	MaxRounds              int
	Renderer               Renderer
	Capturer               Capturer
	Generator              Generator
}

// LoadSession reads a saved session.json file (or wraps a single report.json into a 1-round session).
func LoadSession(path string) (Session, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return Session{}, fmt.Errorf("read verify session %s: %w", path, err)
	}
	var probe struct {
		Rounds  []json.RawMessage `json:"rounds"`
		Screens []json.RawMessage `json:"screens"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		return Session{}, fmt.Errorf("parse verify session %s: %w", path, err)
	}
	if len(probe.Rounds) > 0 {
		var s Session
		if err := json.Unmarshal(raw, &s); err != nil {
			return Session{}, fmt.Errorf("parse verify session %s: %w", path, err)
		}
		if s.SchemaVersion == 0 {
			s.SchemaVersion = 1
		}
		if s.MaxRounds <= 0 || s.MaxRounds > MaxRounds {
			s.MaxRounds = MaxRounds
		}
		if s.LatestRound == 0 {
			s.LatestRound = len(s.Rounds)
		}
		return s, nil
	}
	var rep Report
	if err := json.Unmarshal(raw, &rep); err != nil {
		return Session{}, fmt.Errorf("parse verify report %s: %w", path, err)
	}
	return SessionFromReport(rep), nil
}

// SessionFromReport wraps a single discriminator Report as a Session.
func SessionFromReport(rep Report) Session {
	round := rep.Round
	if round <= 0 {
		round = 1
		rep.Round = 1
	}
	status := StatusNeedsHuman
	if rep.OK {
		status = StatusPassed
	}
	ts := rep.Timestamp
	if ts == "" {
		ts = time.Now().UTC().Format(time.RFC3339)
	}
	return Session{
		SchemaVersion: 1,
		MaxRounds:     MaxRounds,
		Status:        status,
		LatestRound:   round,
		Timestamp:     ts,
		Rounds:        []Report{rep},
	}
}

// SaveSession writes session.json atomically-ish with 0o600 permissions.
func SaveSession(path string, s Session) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return err
	}
	s.SessionPath = path
	raw, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(raw, '\n'), 0o600)
}

// RunLoop runs up to MaxRounds (3) discriminator rounds, chaining --previous across rounds and invoking
// Generator between failing rounds. Supports resuming an existing session via PreviousSessionPath.
func RunLoop(ctx context.Context, opts LoopOptions) (Session, error) {
	maxRounds := opts.MaxRounds
	if maxRounds == 0 {
		maxRounds = MaxRounds
	}
	if maxRounds < 1 || maxRounds > MaxRounds {
		return Session{}, fmt.Errorf("maxRounds must be between 1 and %d (got %d)", MaxRounds, maxRounds)
	}
	if opts.OutDir == "" {
		return Session{}, errors.New("verify loop requires an output directory")
	}
	if err := os.MkdirAll(opts.OutDir, 0o750); err != nil {
		return Session{}, err
	}

	session := Session{
		SchemaVersion: 1,
		MaxRounds:     maxRounds,
		Status:        StatusNeedsHuman,
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
	}
	var prevReportPath string
	if opts.PreviousSessionPath != "" {
		loaded, err := LoadSession(opts.PreviousSessionPath)
		if err != nil {
			return Session{}, err
		}
		if loaded.Status == StatusPassed {
			return loaded, nil
		}
		if len(loaded.Rounds) >= maxRounds {
			return loaded, fmt.Errorf("round budget exhausted (%d/%d): human decision required", len(loaded.Rounds), maxRounds)
		}
		session.Rounds = append(session.Rounds, loaded.Rounds...)
		session.LatestRound = len(session.Rounds)
		if last := session.Rounds[len(session.Rounds)-1]; last.ReportPath != "" {
			prevReportPath = last.ReportPath
		}
	}

	for len(session.Rounds) < maxRounds {
		roundNum := len(session.Rounds) + 1
		roundOut := filepath.Join(opts.OutDir, fmt.Sprintf("round-%d", roundNum))
		report, err := Run(ctx, RunOptions{
			Target:                 opts.Target,
			OutDir:                 roundOut,
			PreviousReportPath:     prevReportPath,
			ExpectedComparatorHash: opts.ExpectedComparatorHash,
			RepoRoot:               opts.RepoRoot,
			Renderer:               opts.Renderer,
			Capturer:               opts.Capturer,
		})
		if err != nil {
			return session, err
		}
		report.Round = roundNum
		if report.ReportPath != "" {
			if raw, mErr := json.MarshalIndent(report, "", "  "); mErr == nil {
				_ = os.WriteFile(report.ReportPath, append(raw, '\n'), 0o600)
			}
			prevReportPath = report.ReportPath
		}
		session.Rounds = append(session.Rounds, report)
		session.LatestRound = roundNum
		session.Timestamp = time.Now().UTC().Format(time.RFC3339)

		if report.OK {
			session.Status = StatusPassed
			break
		}
		// Never keep looping automatically if cheating was detected or no generator can act between rounds.
		if report.Summary.Cheating > 0 || opts.Generator == nil || len(session.Rounds) >= maxRounds {
			session.Status = StatusNeedsHuman
			break
		}
		if err := opts.Generator.Generate(ctx, roundNum+1, report); err != nil {
			session.Status = StatusNeedsHuman
			sessionPath := filepath.Join(opts.OutDir, "session.json")
			_ = SaveSession(sessionPath, session)
			session.SessionPath = sessionPath
			return session, err
		}
	}

	sessionPath := filepath.Join(opts.OutDir, "session.json")
	if err := SaveSession(sessionPath, session); err != nil {
		return session, err
	}
	session.SessionPath = sessionPath
	return session, nil
}

// PublishPayload is the JSON request body accepted by POST /api/verify/report.
type PublishPayload struct {
	WorkspaceID string            `json:"workspaceId,omitempty"`
	Session     Session           `json:"session"`
	Blobs       map[string]string `json:"blobs,omitempty"`
}

// PublishSession uploads a verification Session and its referenced diff/capture PNGs to a Paprika server.
func PublishSession(ctx context.Context, serverURL, token, workspaceID string, session Session) error {
	base := strings.TrimRight(strings.TrimSpace(serverURL), "/")
	if base == "" {
		return errors.New("publish URL is required")
	}
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return fmt.Errorf("invalid publish URL %q", serverURL)
	}
	if len(session.Rounds) == 0 {
		return errors.New("cannot publish an empty verification session")
	}

	// Copy session so we can rewrite local paths to blob keys without mutating caller state.
	copied := session
	copied.Rounds = make([]Report, len(session.Rounds))
	blobs := map[string]string{}
	addBlob := func(path string) string {
		if path == "" {
			return ""
		}
		raw, rErr := os.ReadFile(path)
		if rErr != nil || len(raw) == 0 {
			return ""
		}
		key := fmt.Sprintf("blob-%d", len(blobs)+1)
		blobs[key] = base64.StdEncoding.EncodeToString(raw)
		return key
	}

	for i, r := range session.Rounds {
		rc := r
		rc.Screens = make([]ScreenReport, len(r.Screens))
		for j, sc := range r.Screens {
			scc := sc
			if key := addBlob(sc.DiffPath); key != "" {
				scc.DiffURL = "blob:" + key
			}
			if key := addBlob(sc.CapturePath); key != "" {
				scc.CaptureURL = "blob:" + key
			}
			rc.Screens[j] = scc
		}
		copied.Rounds[i] = rc
	}

	body, err := json.Marshal(PublishPayload{
		WorkspaceID: workspaceID,
		Session:     copied,
		Blobs:       blobs,
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/verify/report", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req) // #nosec G107 -- explicit user-provided Paprika server URL validated above
	if err != nil {
		return fmt.Errorf("publish verification report: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("publish verification report: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}
