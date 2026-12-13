package verify

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/png"
	"os"
	"path/filepath"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

// PainterName identifies the reference renderer recorded in every manifest.
const PainterName = "paprika-render"

// Renderer renders a frame from a Paprika document in a given theme mode ("light" or "dark").
// *server.Chrome satisfies this interface directly using the paprika-render sidecar.
type Renderer interface {
	ScreenshotMode(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) (pngBytes []byte, width, height int, err error)
}

// RefStatus reports the result of rendering or checking a single reference manifest.
type RefStatus struct {
	Screen        string   `json:"screen"`
	Mode          string   `json:"mode"`
	ManifestPath  string   `json:"manifestPath"`
	ReferencePath string   `json:"referencePath"`
	FrameID       string   `json:"frameId"`
	FrameHash     string   `json:"frameHash,omitempty"`
	PNGHash       string   `json:"pngHash,omitempty"`
	Width         int      `json:"width"`
	Height        int      `json:"height"`
	OK            bool     `json:"ok"`
	Wrote         bool     `json:"wrote,omitempty"`
	Issues        []string `json:"issues,omitempty"`
}

// LoadDocument loads the board document referenced by manifest m (.paprika.json or SQLite DB).
func LoadDocument(m Manifest, manifestDir string) (*core.Document, error) {
	if err := m.Validate(); err != nil {
		return nil, err
	}
	if m.Board != "" {
		boardPath := ResolvePath(manifestDir, m.Board)
		raw, err := os.ReadFile(boardPath)
		if err != nil {
			return nil, fmt.Errorf("read board %s: %w", boardPath, err)
		}
		v, err := jsonv.Parse(raw)
		if err != nil {
			return nil, fmt.Errorf("parse board JSON %s: %w", boardPath, err)
		}
		doc, err := core.ParseDocument(v)
		if err != nil {
			return nil, fmt.Errorf("parse board document %s: %w", boardPath, err)
		}
		return doc, nil
	}
	dbPath := ResolvePath(manifestDir, m.DB)
	db, err := server.OpenDB(dbPath)
	if err != nil {
		return nil, fmt.Errorf("open db %s: %w", dbPath, err)
	}
	defer db.Close()
	wsID := m.Workspace
	if wsID == "" {
		docs, err := server.ListDocuments(db)
		if err != nil {
			return nil, fmt.Errorf("list documents in %s: %w", dbPath, err)
		}
		if len(docs) == 0 {
			return nil, fmt.Errorf("verify: database %s contains no documents", dbPath)
		}
		if len(docs) > 1 {
			return nil, fmt.Errorf("verify: database %s has %d documents; set \"workspace\" in the manifest", dbPath, len(docs))
		}
		wsID = docs[0].ID
	}
	doc, _, err := server.LoadDocument(db, wsID)
	if err != nil {
		return nil, fmt.Errorf("load workspace %q from %s: %w", wsID, dbPath, err)
	}
	return doc, nil
}

// RenderReference renders the manifest's board frame via paprika-render, validates its
// pixel dimensions against the manifest, computes FrameHash and PNGHash, and (when write
// is true) atomically writes both the reference PNG and the updated manifest.
func RenderReference(ctx context.Context, lm LoadedManifest, r Renderer, write bool) (RefStatus, error) {
	if r == nil {
		return RefStatus{}, errors.New("verify: renderer is required")
	}
	m := lm.Manifest
	relPNG := m.ReferenceRelPath()
	absPNG := ResolvePath(lm.Dir, relPNG)
	st := RefStatus{
		Screen:        m.Screen,
		Mode:          m.Mode,
		ManifestPath:  lm.Path,
		ReferencePath: absPNG,
		FrameID:       m.FrameID,
	}

	doc, err := LoadDocument(m, lm.Dir)
	if err != nil {
		return st, err
	}
	scale := m.EffectiveScale()
	frameHash, err := FrameHash(doc, m.FrameID, m.Mode, scale)
	if err != nil {
		return st, err
	}
	pngBytes, w, h, err := r.ScreenshotMode(ctx, doc, m.FrameID, scale, m.Mode)
	if err != nil {
		return st, fmt.Errorf("render %s/%s (%s): %w", m.Screen, m.Mode, m.FrameID, err)
	}
	if w <= 0 || h <= 0 {
		cfg, decErr := png.DecodeConfig(bytes.NewReader(pngBytes))
		if decErr != nil {
			return st, fmt.Errorf("decode rendered PNG %s/%s: %w", m.Screen, m.Mode, decErr)
		}
		w, h = cfg.Width, cfg.Height
	}
	wantW, wantH := m.ExpectedPixelSize()
	if w != wantW || h != wantH {
		return st, fmt.Errorf("verify: rendered frame %q (%s/%s) is %dx%d, manifest expects %dx%d", m.FrameID, m.Screen, m.Mode, w, h, wantW, wantH)
	}
	pngHash := BytesHash(pngBytes)

	st.FrameHash = frameHash
	st.PNGHash = pngHash
	st.Width = w
	st.Height = h
	st.OK = true

	if write {
		if err := os.MkdirAll(filepath.Dir(absPNG), 0o750); err != nil {
			return st, err
		}
		tmp := absPNG + ".tmp"
		if err := os.WriteFile(tmp, pngBytes, 0o644); err != nil {
			return st, err
		}
		if err := os.Rename(tmp, absPNG); err != nil {
			return st, err
		}
		m.Reference = &ReferenceRecord{
			Path:      relPNG,
			FrameHash: frameHash,
			PNGHash:   pngHash,
			Width:     w,
			Height:    h,
			Painter:   PainterName,
		}
		if err := SaveManifest(lm.Path, m); err != nil {
			return st, err
		}
		st.Wrote = true
	}
	return st, nil
}

// CheckReference verifies that a manifest's recorded reference PNG exists, has the
// expected dimensions and PNGHash, and matches the board frame's current FrameHash.
// Any discrepancy (edited board frame or edited PNG on disk) sets OK=false and records
// actionable issues instead of trusting stale files.
func CheckReference(lm LoadedManifest) (RefStatus, error) {
	m := lm.Manifest
	relPNG := m.ReferenceRelPath()
	absPNG := ResolvePath(lm.Dir, relPNG)
	st := RefStatus{
		Screen:        m.Screen,
		Mode:          m.Mode,
		ManifestPath:  lm.Path,
		ReferencePath: absPNG,
		FrameID:       m.FrameID,
	}

	if m.Reference == nil {
		st.Issues = append(st.Issues, "manifest has no rendered reference record (run `paprika verify refs --write`)")
		return st, nil
	}
	doc, err := LoadDocument(m, lm.Dir)
	if err != nil {
		return st, err
	}
	currentFrameHash, err := FrameHash(doc, m.FrameID, m.Mode, m.EffectiveScale())
	if err != nil {
		return st, err
	}
	st.FrameHash = currentFrameHash
	if currentFrameHash != m.Reference.FrameHash {
		st.Issues = append(st.Issues, fmt.Sprintf("frame %q changed on board since reference was rendered (manifest %s != current %s)", m.FrameID, m.Reference.FrameHash, currentFrameHash))
	}

	pngBytes, err := os.ReadFile(absPNG)
	if err != nil {
		st.Issues = append(st.Issues, fmt.Sprintf("reference PNG missing or unreadable (%s): %v", relPNG, err))
		return st, nil
	}
	currentPNGHash := BytesHash(pngBytes)
	st.PNGHash = currentPNGHash
	if currentPNGHash != m.Reference.PNGHash {
		st.Issues = append(st.Issues, fmt.Sprintf("reference PNG %q was edited on disk (manifest %s != disk %s)", relPNG, m.Reference.PNGHash, currentPNGHash))
	}

	cfg, err := png.DecodeConfig(bytes.NewReader(pngBytes))
	if err != nil {
		st.Issues = append(st.Issues, fmt.Sprintf("reference PNG %q is not a valid PNG: %v", relPNG, err))
		return st, nil
	}
	st.Width = cfg.Width
	st.Height = cfg.Height
	wantW, wantH := m.ExpectedPixelSize()
	if cfg.Width != wantW || cfg.Height != wantH {
		st.Issues = append(st.Issues, fmt.Sprintf("reference PNG %q has size %dx%d, manifest expects %dx%d", relPNG, cfg.Width, cfg.Height, wantW, wantH))
	}

	st.OK = len(st.Issues) == 0
	return st, nil
}

// CheckReferenceFresh runs CheckReference and also re-renders the frame from scratch with
// paprika-render, failing if the freshly rendered pixels differ from the stored reference PNG.
func CheckReferenceFresh(ctx context.Context, lm LoadedManifest, r Renderer) (RefStatus, error) {
	if r == nil {
		return RefStatus{}, errors.New("verify: renderer is required for --rerender")
	}
	st, err := CheckReference(lm)
	if err != nil {
		return st, err
	}
	if !st.OK {
		return st, nil
	}
	m := lm.Manifest
	doc, err := LoadDocument(m, lm.Dir)
	if err != nil {
		return st, err
	}
	freshBytes, _, _, err := r.ScreenshotMode(ctx, doc, m.FrameID, m.EffectiveScale(), m.Mode)
	if err != nil {
		return st, fmt.Errorf("re-render %s/%s (%s): %w", m.Screen, m.Mode, m.FrameID, err)
	}
	if BytesHash(freshBytes) == st.PNGHash {
		return st, nil
	}
	diskBytes, err := os.ReadFile(st.ReferencePath)
	if err != nil {
		st.Issues = append(st.Issues, fmt.Sprintf("read reference PNG: %v", err))
		st.OK = false
		return st, nil
	}
	diskImg, err := png.Decode(bytes.NewReader(diskBytes))
	if err != nil {
		st.Issues = append(st.Issues, fmt.Sprintf("decode reference PNG: %v", err))
		st.OK = false
		return st, nil
	}
	freshImg, err := png.Decode(bytes.NewReader(freshBytes))
	if err != nil {
		st.Issues = append(st.Issues, fmt.Sprintf("decode freshly rendered PNG: %v", err))
		st.OK = false
		return st, nil
	}
	diff, err := visualdiff.Compare(diskImg, freshImg, &visualdiff.Options{Threshold: 0, IncludeAntiAliasing: true, OmitDiff: true})
	if err != nil {
		return st, err
	}
	if diff.DiffPixels > 0 || diff.SizeMismatch > 0 {
		st.Issues = append(st.Issues, fmt.Sprintf("reference PNG %q disagrees with fresh paprika-render output (%d diff pixels, %d size mismatch)", m.ReferenceRelPath(), diff.DiffPixels, diff.SizeMismatch))
		st.OK = false
	}
	return st, nil
}
