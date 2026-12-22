package server

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	liveCoverMetaPrefix      = "cover_live:"
	defaultLiveCoverDebounce = 750 * time.Millisecond
)

// LiveCoverConfig stores the parameters for a workspace's live cover auto-refresh.
type LiveCoverConfig struct {
	RootID     string `json:"rootId,omitempty"`
	Fit        string `json:"fit,omitempty"`
	Background string `json:"background,omitempty"`
}

func (s *Store) SetCoverRenderer(shot Screenshotter) {
	if shot == nil {
		return
	}
	s.liveCoverMu.Lock()
	if s.coverShot == nil {
		s.coverShot = shot
	}
	s.liveCoverMu.Unlock()
}

func (s *Store) SetLiveCoverDebounce(d time.Duration) {
	s.liveCoverMu.Lock()
	s.coverDebounce = d
	s.liveCoverMu.Unlock()
}

func (s *Store) liveCoverConfig(id string) (*LiveCoverConfig, bool) {
	cfg, ok, err := readMetaJSON[LiveCoverConfig](newSQLiteMetaStore(s.db), liveCoverMetaPrefix+id)
	if err != nil || !ok {
		return nil, false
	}
	return &cfg, true
}

func (s *Store) SetLiveCover(id string, cfg *LiveCoverConfig) error {
	s.cancelLiveCoverTimer(id)
	key := liveCoverMetaPrefix + id
	if cfg == nil {
		return newSQLiteMetaStore(s.db).Delete(key)
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	return newSQLiteMetaStore(s.db).Set(key, string(raw))
}

func (s *Store) IsLiveCover(id string) bool {
	_, ok := s.liveCoverConfig(id)
	return ok
}

func (s *Store) cancelLiveCoverTimer(id string) {
	s.liveCoverMu.Lock()
	if t, ok := s.liveCovers[id]; ok {
		t.Stop()
		delete(s.liveCovers, id)
	}
	s.liveCoverMu.Unlock()
}

func (s *Store) stopLiveCovers() {
	s.liveCoverMu.Lock()
	s.liveClosed = true
	for id, t := range s.liveCovers {
		t.Stop()
		delete(s.liveCovers, id)
	}
	s.liveCoverMu.Unlock()
	s.liveCoverWG.Wait()
}

func (s *Store) scheduleLiveCover(id string) {
	s.liveCoverMu.Lock()
	if s.liveClosed || s.coverShot == nil {
		s.liveCoverMu.Unlock()
		return
	}
	shot := s.coverShot
	delay := s.coverDebounce
	if delay <= 0 {
		delay = defaultLiveCoverDebounce
	}
	s.liveCoverMu.Unlock()

	if _, ok := s.liveCoverConfig(id); !ok {
		return
	}

	s.liveCoverMu.Lock()
	if s.liveClosed {
		s.liveCoverMu.Unlock()
		return
	}
	if s.liveCovers == nil {
		s.liveCovers = map[string]*time.Timer{}
	}
	if prev, ok := s.liveCovers[id]; ok {
		prev.Stop()
	}
	s.liveCovers[id] = time.AfterFunc(delay, func() {
		s.liveCoverMu.Lock()
		if s.liveClosed {
			s.liveCoverMu.Unlock()
			return
		}
		delete(s.liveCovers, id)
		s.liveCoverWG.Add(1)
		s.liveCoverMu.Unlock()
		defer s.liveCoverWG.Done()

		cfg, ok := s.liveCoverConfig(id)
		if !ok {
			return
		}
		doc, err := s.WorkspaceDocument(id)
		if err != nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		png, _, _, err := shot.ScreenshotMode(ctx, doc, cfg.RootID, 1, "")
		if err != nil {
			return
		}
		if cfg.Fit == "contain" {
			png, err = export.FitCoverContain(png, cfg.Background)
			if err != nil {
				return
			}
		}
		_, _ = s.SetCover(id, png)
	})
	s.liveCoverMu.Unlock()
}

// encodeCoverDataURL reads the workspace cover from SQLite and returns it as a
// `data:<mime>;base64,...` URL, or "" if the workspace has no cover.
func encodeCoverDataURL(db *sql.DB, id string) (string, error) {
	var mime string
	var data []byte
	err := db.QueryRow(`SELECT mime, data FROM covers WHERE doc_id = ?`, id).Scan(&mime, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if len(data) == 0 {
		return "", nil
	}
	if mime == "" {
		mime = http.DetectContentType(data)
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

// extractCoverDataURL removes the optional top-level "cover" field from a parsed
// document object (before core.ParseDocument rejects unknown keys) and validates
// its base64 image payload.
func extractCoverDataURL(v any) ([]byte, string, error) {
	obj, ok := v.(*jsonv.Object)
	if !ok {
		return nil, "", nil
	}
	raw, has := obj.Get("cover")
	if !has {
		return nil, "", nil
	}
	obj.Delete("cover")
	if raw == nil {
		return nil, "", nil
	}
	s, ok := raw.(string)
	if !ok {
		return nil, "", ErrBadCover
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, "", nil
	}
	if i := strings.Index(s, ";base64,"); strings.HasPrefix(s, "data:") && i > 0 {
		s = s[i+len(";base64,"):]
	} else {
		return nil, "", ErrBadCover
	}
	data, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, "", ErrBadCover
	}
	mime := http.DetectContentType(data)
	if len(data) == 0 || len(data) > MaxCoverBytes || !coverTypes[mime] {
		return nil, "", ErrBadCover
	}
	return data, mime, nil
}
