package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	MaxVerifyRounds    = 3
	MaxVerifyBlobs     = 48
	MaxVerifyBlobBytes = 8 * 1024 * 1024
	MaxVerifyNote      = 1000
	MaxVerifyBodyBytes = 32 * 1024 * 1024
)

var (
	ErrVerifyInput = errors.New("verify report input invalid")
	ErrNoVerify    = errors.New("verification report not found")
	pngMagic       = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
)

// VerifyHumanDecision mirrors verify.HumanDecision on the server wire contract.
type VerifyHumanDecision struct {
	Outcome   string `json:"outcome"`
	Note      string `json:"note,omitempty"`
	Actor     string `json:"actor,omitempty"`
	DecidedAt string `json:"decidedAt"`
}

// VerifyFailure mirrors verify.Failure.
type VerifyFailure struct {
	Kind    string `json:"kind"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

// VerifyContrastResult mirrors verify.ContrastResult.
type VerifyContrastResult struct {
	Label      string  `json:"label"`
	NodeID     string  `json:"nodeId,omitempty"`
	Foreground string  `json:"foreground"`
	Background string  `json:"background"`
	Ratio      float64 `json:"ratio"`
	MinRatio   float64 `json:"minRatio"`
	LargeText  bool    `json:"largeText,omitempty"`
	Pass       bool    `json:"pass"`
}

// VerifyDiffMetrics mirrors visualdiff.Result.
type VerifyDiffMetrics struct {
	Width         int     `json:"width"`
	Height        int     `json:"height"`
	Compared      int     `json:"compared"`
	Masked        int     `json:"masked"`
	MaskedPerMask []int   `json:"maskedPerMask,omitempty"`
	Scored        int     `json:"scored"`
	DiffPixels    int     `json:"diffPixels"`
	AntiAliased   int     `json:"antiAliased"`
	SizeMismatch  int     `json:"sizeMismatch"`
	Similarity    float64 `json:"similarity"`
	MaxDelta      float64 `json:"maxDelta"`
}

// VerifyScreenReport mirrors verify.ScreenReport (sanitized of local host paths).
type VerifyScreenReport struct {
	Screen     string                 `json:"screen"`
	Mode       string                 `json:"mode"`
	FrameID    string                 `json:"frameId"`
	FrameHash  string                 `json:"frameHash,omitempty"`
	CaptureURL string                 `json:"captureUrl,omitempty"`
	DiffURL    string                 `json:"diffUrl,omitempty"`
	OK         bool                   `json:"ok"`
	Similarity float64                `json:"similarity"`
	Diff       *VerifyDiffMetrics     `json:"diff,omitempty"`
	Contrast   []VerifyContrastResult `json:"contrast,omitempty"`
	Failures   []VerifyFailure        `json:"failures,omitempty"`
}

// VerifyRoundSummary mirrors verify.ReportSummary.
type VerifyRoundSummary struct {
	Total            int `json:"total"`
	Passed           int `json:"passed"`
	Failed           int `json:"failed"`
	Cheating         int `json:"cheating"`
	Regressions      int `json:"regressions"`
	ContrastFailures int `json:"contrastFailures"`
}

// VerifyRound mirrors verify.Report.
type VerifyRound struct {
	SchemaVersion  int                  `json:"schemaVersion"`
	Round          int                  `json:"round"`
	Timestamp      string               `json:"timestamp"`
	OK             bool                 `json:"ok"`
	MinSimilarity  float64              `json:"minSimilarity"`
	ComparatorHash string               `json:"comparatorHash,omitempty"`
	Summary        VerifyRoundSummary   `json:"summary"`
	GlobalFailures []VerifyFailure      `json:"globalFailures,omitempty"`
	Screens        []VerifyScreenReport `json:"screens"`
}

// VerifySession mirrors verify.Session stored per workspace for the canvas report overlay.
type VerifySession struct {
	SchemaVersion int                  `json:"schemaVersion"`
	MaxRounds     int                  `json:"maxRounds"`
	Status        string               `json:"status"`
	LatestRound   int                  `json:"latestRound"`
	Timestamp     string               `json:"timestamp"`
	Rounds        []VerifyRound        `json:"rounds"`
	Decision      *VerifyHumanDecision `json:"decision,omitempty"`
}

func validateVerifySession(in *VerifySession) error {
	if len(in.Rounds) == 0 {
		return fmt.Errorf("%w: session must contain at least one round", ErrVerifyInput)
	}
	if len(in.Rounds) > MaxVerifyRounds {
		return fmt.Errorf("%w: at most %d rounds allowed", ErrVerifyInput, MaxVerifyRounds)
	}
	if in.SchemaVersion == 0 {
		in.SchemaVersion = 1
	}
	if in.MaxRounds <= 0 || in.MaxRounds > MaxVerifyRounds {
		in.MaxRounds = MaxVerifyRounds
	}
	if in.Timestamp == "" {
		in.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	for i := range in.Rounds {
		r := &in.Rounds[i]
		if r.SchemaVersion == 0 {
			r.SchemaVersion = 1
		}
		if r.Round <= 0 {
			r.Round = i + 1
		}
		if r.MinSimilarity <= 0 {
			r.MinSimilarity = 0.95
		}
		if r.Screens == nil {
			r.Screens = []VerifyScreenReport{}
		}
	}
	in.LatestRound = in.Rounds[len(in.Rounds)-1].Round
	if in.Status != "passed" && in.Status != "needs_human" {
		if in.Rounds[len(in.Rounds)-1].OK {
			in.Status = "passed"
		} else {
			in.Status = "needs_human"
		}
	}
	return nil
}

func (s *Store) PutVerifySession(workspaceID string, session VerifySession, blobs map[string][]byte, actor string) (VerifySession, int64, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return VerifySession{}, 0, err
	}
	if err := s.checkWrite(docID, actor, false); err != nil {
		return VerifySession{}, 0, err
	}
	if err := validateVerifySession(&session); err != nil {
		return VerifySession{}, 0, err
	}
	if len(blobs) > MaxVerifyBlobs {
		return VerifySession{}, 0, fmt.Errorf("%w: at most %d image blobs allowed", ErrVerifyInput, MaxVerifyBlobs)
	}
	for k, raw := range blobs {
		if len(raw) == 0 || len(raw) > MaxVerifyBlobBytes {
			return VerifySession{}, 0, fmt.Errorf("%w: blob %q size out of bounds", ErrVerifyInput, k)
		}
		if !bytes.HasPrefix(raw, pngMagic) {
			return VerifySession{}, 0, fmt.Errorf("%w: blob %q must be a PNG image", ErrVerifyInput, k)
		}
	}

	tx, err := s.db.Begin()
	if err != nil {
		return VerifySession{}, 0, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM verify_blobs WHERE doc_id = ?`, docID); err != nil {
		return VerifySession{}, 0, err
	}

	now := time.Now().UnixMilli()
	blobURLs := make(map[string]string, len(blobs))
	for k, raw := range blobs {
		id := core.NewID()
		if _, err := tx.Exec(`INSERT INTO verify_blobs(id, doc_id, mime, data, created_at) VALUES(?, ?, 'image/png', ?, ?)`, id, docID, raw, now); err != nil {
			return VerifySession{}, 0, err
		}
		blobURLs[k] = "/api/verify/blob/" + id
	}

	rewriteURL := func(u string) string {
		if key, ok := strings.CutPrefix(u, "blob:"); ok {
			if mapped, found := blobURLs[key]; found {
				return mapped
			}
			return ""
		}
		if strings.HasPrefix(u, "/api/verify/blob/") {
			return u
		}
		return ""
	}
	for i := range session.Rounds {
		r := &session.Rounds[i]
		for j := range r.Screens {
			sc := &r.Screens[j]
			sc.DiffURL = rewriteURL(sc.DiffURL)
			sc.CaptureURL = rewriteURL(sc.CaptureURL)
		}
	}

	rawJSON, err := json.Marshal(session)
	if err != nil {
		return VerifySession{}, 0, err
	}

	var nextRev int64
	if err := tx.QueryRow(`SELECT COALESCE(MAX(rev), 0) + 1 FROM verify_reports`).Scan(&nextRev); err != nil {
		return VerifySession{}, 0, err
	}
	if _, err := tx.Exec(`INSERT INTO verify_reports(doc_id, report_json, updated_at, rev) VALUES(?, ?, ?, ?)
		ON CONFLICT(doc_id) DO UPDATE SET report_json = excluded.report_json, updated_at = excluded.updated_at, rev = excluded.rev`,
		docID, string(rawJSON), now, nextRev); err != nil {
		return VerifySession{}, 0, err
	}
	if err := tx.Commit(); err != nil {
		return VerifySession{}, 0, err
	}
	return session, nextRev, nil
}

func (s *Store) GetVerifySession(workspaceID string) (*VerifySession, int64, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return nil, 0, err
	}
	var raw string
	var rev int64
	err = s.db.QueryRow(`SELECT report_json, rev FROM verify_reports WHERE doc_id = ?`, docID).Scan(&raw, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	if strings.TrimSpace(raw) == "" {
		return nil, rev, nil
	}
	var sess VerifySession
	if err := json.Unmarshal([]byte(raw), &sess); err != nil {
		return nil, rev, err
	}
	return &sess, rev, nil
}

func (s *Store) RecordVerifyDecision(workspaceID, outcome, note, actor string) (VerifySession, int64, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return VerifySession{}, 0, err
	}
	if err := s.checkWrite(docID, actor, false); err != nil {
		return VerifySession{}, 0, err
	}
	if outcome != "approved" && outcome != "rejected" {
		return VerifySession{}, 0, fmt.Errorf("%w: outcome must be 'approved' or 'rejected'", ErrVerifyInput)
	}
	cleanedNote := cleanText(note)
	if len([]rune(cleanedNote)) > MaxVerifyNote {
		return VerifySession{}, 0, fmt.Errorf("%w: note exceeds %d characters", ErrVerifyInput, MaxVerifyNote)
	}

	sess, _, err := s.GetVerifySession(docID)
	if err != nil {
		return VerifySession{}, 0, err
	}
	if sess == nil {
		return VerifySession{}, 0, ErrNoVerify
	}
	sess.Decision = &VerifyHumanDecision{
		Outcome:   outcome,
		Note:      cleanedNote,
		Actor:     actor,
		DecidedAt: time.Now().UTC().Format(time.RFC3339),
	}
	rawJSON, err := json.Marshal(sess)
	if err != nil {
		return VerifySession{}, 0, err
	}
	now := time.Now().UnixMilli()
	var nextRev int64
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(rev), 0) + 1 FROM verify_reports`).Scan(&nextRev); err != nil {
		return VerifySession{}, 0, err
	}
	if _, err := s.db.Exec(`UPDATE verify_reports SET report_json = ?, updated_at = ?, rev = ? WHERE doc_id = ?`, string(rawJSON), now, nextRev, docID); err != nil {
		return VerifySession{}, 0, err
	}
	return *sess, nextRev, nil
}

func (s *Store) ClearVerifySession(workspaceID, actor string) (int64, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return 0, err
	}
	if err := s.checkWrite(docID, actor, false); err != nil {
		return 0, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(`DELETE FROM verify_blobs WHERE doc_id = ?`, docID); err != nil {
		return 0, err
	}
	var nextRev int64
	if err := tx.QueryRow(`SELECT COALESCE(MAX(rev), 0) + 1 FROM verify_reports`).Scan(&nextRev); err != nil {
		return 0, err
	}
	now := time.Now().UnixMilli()
	if _, err := tx.Exec(`INSERT INTO verify_reports(doc_id, report_json, updated_at, rev) VALUES(?, '', ?, ?)
		ON CONFLICT(doc_id) DO UPDATE SET report_json = '', updated_at = excluded.updated_at, rev = excluded.rev`,
		docID, now, nextRev); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return nextRev, nil
}

func (s *Store) ReadVerifyBlob(blobID string) ([]byte, string, error) {
	var data []byte
	var mime string
	err := s.db.QueryRow(`SELECT data, mime FROM verify_blobs WHERE id = ?`, blobID).Scan(&data, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNoVerify
	}
	return data, mime, err
}

func (s *Store) VerifyRev() int64 {
	var rev int64
	_ = s.db.QueryRow(`SELECT COALESCE(MAX(rev), 0) FROM verify_reports`).Scan(&rev)
	return rev
}

type verifyRevEntry struct {
	DocID string
	Rev   int64
}

func (s *Store) VerifyRevsAfter(since int64) ([]verifyRevEntry, int64) {
	rows, err := s.db.Query(`SELECT doc_id, rev FROM verify_reports WHERE rev > ? ORDER BY rev ASC`, since)
	if err != nil {
		return nil, since
	}
	defer rows.Close()
	var out []verifyRevEntry
	maxRev := since
	for rows.Next() {
		var e verifyRevEntry
		if rows.Scan(&e.DocID, &e.Rev) == nil {
			out = append(out, e)
			if e.Rev > maxRev {
				maxRev = e.Rev
			}
		}
	}
	if err := rows.Err(); err != nil {
		return out, maxRev
	}
	return out, maxRev
}
