package server

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
)

var (
	ErrUserFontNotFound = errors.New("font not found")
	ErrUserFontExists   = errors.New("this font is already in your library")
)

// UserFontEntry is the JSON metadata returned for a font stored in Settings > Fonts.
type UserFontEntry struct {
	ID           string   `json:"id"`
	Family       string   `json:"family"`
	Weight       int      `json:"weight"`
	Italic       bool     `json:"italic"`
	Format       string   `json:"format"`
	FileName     string   `json:"fileName"`
	Bytes        int      `json:"bytes"`
	SHA256       string   `json:"sha256"`
	FSType       *int     `json:"fsType,omitempty"`
	Embedding    string   `json:"embedding,omitempty"`
	NoSubsetting bool     `json:"noSubsetting,omitempty"`
	GlyphCount   int      `json:"glyphCount"`
	Upem         int      `json:"upem"`
	Warnings     []string `json:"warnings"`
	CreatedAt    string   `json:"createdAt"`
}

func userFontsTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS user_fonts (
  id            TEXT PRIMARY KEY,
  family        TEXT NOT NULL,
  weight        INTEGER NOT NULL DEFAULT 400,
  italic        INTEGER NOT NULL DEFAULT 0,
  format        TEXT NOT NULL,
  file_name     TEXT NOT NULL,
  bytes         INTEGER NOT NULL,
  sha256        TEXT NOT NULL UNIQUE,
  fs_type       INTEGER,
  embedding     TEXT NOT NULL DEFAULT '',
  no_subsetting INTEGER NOT NULL DEFAULT 0,
  glyph_count   INTEGER NOT NULL DEFAULT 0,
  upem          INTEGER NOT NULL DEFAULT 0,
  warnings      TEXT NOT NULL DEFAULT '[]',
  data          BLOB NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS user_fonts_family ON user_fonts(family COLLATE NOCASE, weight, italic)`)
	return err
}

func (s *Store) ListUserFonts() ([]UserFontEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`
SELECT id, family, weight, italic, format, file_name, bytes, sha256,
       fs_type, embedding, no_subsetting, glyph_count, upem, warnings, created_at
FROM user_fonts
ORDER BY family COLLATE NOCASE ASC, weight ASC, italic ASC, created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]UserFontEntry, 0)
	for rows.Next() {
		entry, err := scanUserFontRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, entry)
	}
	return out, rows.Err()
}

func (s *Store) GetUserFont(id string) (UserFontEntry, []byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var (
		e            UserFontEntry
		italic       int
		fsType       sql.NullInt64
		noSubsetting int
		warningsJSON string
		data         []byte
		createdAt    int64
	)
	err := s.db.QueryRow(`
SELECT id, family, weight, italic, format, file_name, bytes, sha256,
       fs_type, embedding, no_subsetting, glyph_count, upem, warnings, data, created_at
FROM user_fonts WHERE id = ?`, id).Scan(
		&e.ID, &e.Family, &e.Weight, &italic, &e.Format, &e.FileName, &e.Bytes, &e.SHA256,
		&fsType, &e.Embedding, &noSubsetting, &e.GlyphCount, &e.Upem, &warningsJSON, &data, &createdAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return UserFontEntry{}, nil, ErrUserFontNotFound
	}
	if err != nil {
		return UserFontEntry{}, nil, err
	}
	e.Italic = italic != 0
	e.NoSubsetting = noSubsetting != 0
	if fsType.Valid {
		v := int(fsType.Int64)
		e.FSType = &v
	}
	e.Warnings = decodeWarningsJSON(warningsJSON)
	e.CreatedAt = time.UnixMilli(createdAt).UTC().Format(time.RFC3339)
	return e, data, nil
}

func (s *Store) ImportUserFont(data []byte, rawName string) (UserFontEntry, error) {
	if len(data) == 0 {
		return UserFontEntry{}, errors.New("empty font file")
	}
	if len(data) > fonts.MaxAssetBytes {
		return UserFontEntry{}, fontTooLarge(int64(len(data)))
	}
	info, err := fonts.Inspect(data)
	if err != nil {
		return UserFontEntry{}, err
	}
	details, err := fonts.InspectDetails(data)
	if err != nil {
		return UserFontEntry{}, err
	}

	rawName = strings.TrimSpace(rawName)
	stem := strings.TrimSuffix(filepath.Base(rawName), filepath.Ext(rawName))
	family := strings.TrimSpace(info.Family)
	if family == "" {
		family = strings.TrimSpace(stem)
	}
	if family == "" {
		family = "Custom Font"
	}
	weight := info.Weight
	if weight < 100 || weight > 900 {
		weight = 400
	}
	slug := fontAssetSlug(family, weight, info.Italic)
	fileName := sanitizeFontFileName(rawName, slug, info.Format)

	sum := sha256.Sum256(data)
	shaHex := hex.EncodeToString(sum[:])

	warnings := info.Warnings
	if warnings == nil {
		warnings = []string{}
	}
	warningsBytes, err := json.Marshal(warnings)
	if err != nil {
		return UserFontEntry{}, err
	}

	nowMs := time.Now().UnixMilli()
	id := core.NewID()

	s.mu.Lock()
	defer s.mu.Unlock()

	var existingID string
	if err := s.db.QueryRow(`SELECT id FROM user_fonts WHERE sha256 = ?`, shaHex).Scan(&existingID); err == nil {
		return UserFontEntry{}, ErrUserFontExists
	} else if !errors.Is(err, sql.ErrNoRows) {
		return UserFontEntry{}, err
	}

	var fsTypeArg any
	var fsTypePtr *int
	if info.HasFSType {
		v := int(info.FSType)
		fsTypeArg = v
		fsTypePtr = &v
	}
	italicInt := 0
	if info.Italic {
		italicInt = 1
	}
	noSubInt := 0
	if info.NoSubsetting {
		noSubInt = 1
	}

	if _, err := s.db.Exec(`
INSERT INTO user_fonts (
  id, family, weight, italic, format, file_name, bytes, sha256,
  fs_type, embedding, no_subsetting, glyph_count, upem, warnings, data, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, family, weight, italicInt, info.Format, fileName, len(data), shaHex,
		fsTypeArg, string(info.Embedding), noSubInt, details.Metrics.GlyphCount, details.Metrics.Upem,
		string(warningsBytes), data, nowMs,
	); err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return UserFontEntry{}, ErrUserFontExists
		}
		return UserFontEntry{}, err
	}

	return UserFontEntry{
		ID:           id,
		Family:       family,
		Weight:       weight,
		Italic:       info.Italic,
		Format:       info.Format,
		FileName:     fileName,
		Bytes:        len(data),
		SHA256:       shaHex,
		FSType:       fsTypePtr,
		Embedding:    string(info.Embedding),
		NoSubsetting: info.NoSubsetting,
		GlyphCount:   details.Metrics.GlyphCount,
		Upem:         details.Metrics.Upem,
		Warnings:     warnings,
		CreatedAt:    time.UnixMilli(nowMs).UTC().Format(time.RFC3339),
	}, nil
}

func (s *Store) DeleteUserFont(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM user_fonts WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrUserFontNotFound
	}
	return nil
}

func scanUserFontRow(rows *sql.Rows) (UserFontEntry, error) {
	var (
		e            UserFontEntry
		italic       int
		fsType       sql.NullInt64
		noSubsetting int
		warningsJSON string
		createdAt    int64
	)
	if err := rows.Scan(
		&e.ID, &e.Family, &e.Weight, &italic, &e.Format, &e.FileName, &e.Bytes, &e.SHA256,
		&fsType, &e.Embedding, &noSubsetting, &e.GlyphCount, &e.Upem, &warningsJSON, &createdAt,
	); err != nil {
		return UserFontEntry{}, err
	}
	e.Italic = italic != 0
	e.NoSubsetting = noSubsetting != 0
	if fsType.Valid {
		v := int(fsType.Int64)
		e.FSType = &v
	}
	e.Warnings = decodeWarningsJSON(warningsJSON)
	e.CreatedAt = time.UnixMilli(createdAt).UTC().Format(time.RFC3339)
	return e, nil
}

func decodeWarningsJSON(raw string) []string {
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func fontMIME(format string) string {
	switch format {
	case "ttf":
		return "font/ttf"
	case "otf":
		return "font/otf"
	case "woff":
		return "font/woff"
	case "woff2":
		return "font/woff2"
	default:
		return "application/octet-stream"
	}
}

func sendJSONValue(w http.ResponseWriter, status int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		send(w, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(b)
}

func registerUserFontsRoutes(engine *gin.Engine, store *Store) {
	engine.Any("/api/user-fonts", func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet:
			list, err := store.ListUserFonts()
			if err != nil {
				send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
				return
			}
			sendJSONValue(c.Writer, http.StatusOK, map[string]any{"fonts": list})
		case http.MethodPost:
			data, err := io.ReadAll(io.LimitReader(c.Request.Body, fonts.MaxAssetBytes+1))
			if err != nil {
				send(c.Writer, http.StatusBadRequest, errBody(err.Error()), "")
				return
			}
			if len(data) == 0 {
				send(c.Writer, http.StatusBadRequest, errBody("empty font file"), "")
				return
			}
			if len(data) > fonts.MaxAssetBytes {
				send(c.Writer, http.StatusRequestEntityTooLarge, errBody(fontTooLarge(int64(len(data))).Error()), "")
				return
			}
			entry, err := store.ImportUserFont(data, c.Query("name"))
			if err != nil {
				switch {
				case errors.Is(err, ErrUserFontExists):
					send(c.Writer, http.StatusConflict, errBody(err.Error()), "")
				default:
					send(c.Writer, http.StatusUnprocessableEntity, errBody(err.Error()), "")
				}
				return
			}
			sendJSONValue(c.Writer, http.StatusCreated, map[string]any{"font": entry})
		default:
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		}
	})

	engine.Any("/api/user-fonts/:id", func(c *gin.Context) {
		if c.Request.Method != http.MethodDelete {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		id := c.Param("id")
		if err := store.DeleteUserFont(id); err != nil {
			if errors.Is(err, ErrUserFontNotFound) {
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
				return
			}
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		sendJSONValue(c.Writer, http.StatusOK, map[string]any{"deleted": id})
	})

	engine.Any("/api/user-fonts/:id/file", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		entry, data, err := store.GetUserFont(c.Param("id"))
		if err != nil {
			if errors.Is(err, ErrUserFontNotFound) {
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
				return
			}
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		safeName := strings.ReplaceAll(strings.ReplaceAll(entry.FileName, `"`, ""), "\r", "")
		safeName = strings.ReplaceAll(safeName, "\n", "")
		if safeName == "" {
			safeName = "font." + entry.Format
		}
		disp := "attachment"
		if c.Query("inline") == "1" {
			disp = "inline"
		}
		c.Writer.Header().Set("Content-Type", fontMIME(entry.Format))
		c.Writer.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disp, safeName))
		c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
		c.Writer.Header().Set("Content-Length", strconv.Itoa(len(data)))
		c.Writer.Header().Set("Cache-Control", "private, max-age=3600")
		c.Writer.WriteHeader(http.StatusOK)
		if c.Request.Method == http.MethodGet {
			_, _ = c.Writer.Write(data)
		}
	})

	engine.Any("/api/user-fonts/:id/asset", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		entry, data, err := store.GetUserFont(c.Param("id"))
		if err != nil {
			if errors.Is(err, ErrUserFontNotFound) {
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
				return
			}
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		assetName := fontAssetSlug(entry.Family, entry.Weight, entry.Italic)
		warnings := entry.Warnings
		if warnings == nil {
			warnings = []string{}
		}
		out := map[string]any{
			"name":     assetName,
			"family":   entry.Family,
			"weight":   entry.Weight,
			"italic":   entry.Italic,
			"format":   entry.Format,
			"bytes":    len(data),
			"fileName": entry.FileName,
			"src":      fonts.DataURI(entry.Format, data),
			"warnings": warnings,
		}
		if entry.FSType != nil {
			out["fsType"] = *entry.FSType
			out["embedding"] = entry.Embedding
			out["noSubsetting"] = entry.NoSubsetting
		}
		sendJSONValue(c.Writer, http.StatusOK, out)
	})

	engine.Any("/api/user-fonts/:id/glyphs", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		entry, data, err := store.GetUserFont(c.Param("id"))
		if err != nil {
			if errors.Is(err, ErrUserFontNotFound) {
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
				return
			}
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		details, err := fonts.InspectDetails(data)
		if err != nil {
			send(c.Writer, http.StatusUnprocessableEntity, errBody(err.Error()), "")
			return
		}
		sendJSONValue(c.Writer, http.StatusOK, map[string]any{
			"font":                     entry,
			"glyphInspectionSupported": details.GlyphInspectionSupported,
			"metrics":                  details.Metrics,
			"features":                 details.Features,
			"axes":                     details.Axes,
			"glyphs":                   details.Glyphs,
		})
	})

	engine.Any("/api/user-fonts/:id/glyphs/:gid", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		gid64, err := strconv.ParseUint(c.Param("gid"), 10, 32)
		if err != nil {
			send(c.Writer, http.StatusBadRequest, errBody("invalid glyph id"), "")
			return
		}
		_, data, err := store.GetUserFont(c.Param("id"))
		if err != nil {
			if errors.Is(err, ErrUserFontNotFound) {
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
				return
			}
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		detail, err := fonts.InspectGlyph(data, uint32(gid64))
		if err != nil {
			switch {
			case errors.Is(err, fonts.ErrGlyphNotFound):
				send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
			case errors.Is(err, fonts.ErrGlyphInspectionUnsupported):
				send(c.Writer, http.StatusUnprocessableEntity, errBody(err.Error()), "")
			default:
				send(c.Writer, http.StatusUnprocessableEntity, errBody(err.Error()), "")
			}
			return
		}
		sendJSONValue(c.Writer, http.StatusOK, map[string]any{"glyph": detail})
	})
}
