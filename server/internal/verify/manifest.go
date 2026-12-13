package verify

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

// SchemaVersion is the current manifest schema version for visual verification.
const SchemaVersion = 1

// ManifestSuffix is the standard file suffix for per-screen/mode reference manifests.
const ManifestSuffix = ".manifest.json"

var screenSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`)

// CaptureSpec holds optional Playwright screen-capture instructions (PAP-A-151).
type CaptureSpec struct {
	Scenario string `json:"scenario,omitempty"` // defaults to Manifest.Screen
	Locale   string `json:"locale,omitempty"`   // "en" (default) | "pt-BR"
	Selector string `json:"selector,omitempty"` // optional element selector; empty captures the full viewport
}

// ContrastCheck declares an explicit foreground/background WCAG contrast requirement
// checked by the discriminator in addition to automatic text-node contrast auditing.
type ContrastCheck struct {
	Name       string           `json:"name"`
	Foreground string           `json:"foreground"` // hex or $token
	Background string           `json:"background"` // hex or $token
	Large      bool             `json:"large,omitempty"`
	Level      visualdiff.Level `json:"level,omitempty"` // "AA" (default) | "AAA"
}

// Manifest describes one reference screen and mode (light or dark) rendered from a
// Paprika design board, together with the recorded reference metadata and hashes.
type Manifest struct {
	SchemaVersion int               `json:"schemaVersion"`
	Screen        string            `json:"screen"`
	Mode          string            `json:"mode"`
	Workspace     string            `json:"workspace,omitempty"`
	Board         string            `json:"board,omitempty"`
	DB            string            `json:"db,omitempty"`
	FrameID       string            `json:"frameId"`
	Width         int               `json:"width"`
	Height        int               `json:"height"`
	Scale         float64           `json:"scale,omitempty"`
	Masks         []visualdiff.Mask `json:"masks,omitempty"`
	Contrast      []ContrastCheck   `json:"contrast,omitempty"`
	Capture       *CaptureSpec      `json:"capture,omitempty"`
	Reference     *ReferenceRecord  `json:"reference,omitempty"`
}

// ReferenceRecord holds the rendered reference PNG path and anti-tamper hashes.
type ReferenceRecord struct {
	Path      string `json:"path"`
	FrameHash string `json:"frameHash"`
	PNGHash   string `json:"pngHash"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	Painter   string `json:"painter"`
}

// LoadedManifest pairs a parsed Manifest with its on-disk file path.
type LoadedManifest struct {
	Path     string
	Dir      string
	Manifest Manifest
}

// EffectiveScale returns the scale to render at (defaulting to 1 when omitted).
func (m Manifest) EffectiveScale() float64 {
	if m.Scale <= 0 {
		return 1
	}
	return m.Scale
}

// ExpectedPixelSize returns the expected rendered PNG dimensions at EffectiveScale.
func (m Manifest) ExpectedPixelSize() (int, int) {
	sc := m.EffectiveScale()
	return int(math.Round(float64(m.Width) * sc)), int(math.Round(float64(m.Height) * sc))
}

// DefaultReferenceRelPath returns the default relative PNG filename for this screen and mode.
func (m Manifest) DefaultReferenceRelPath() string {
	return fmt.Sprintf("%s.%s.ref.png", m.Screen, m.Mode)
}

// ReferenceRelPath returns the manifest's recorded relative PNG path, or the default filename.
func (m Manifest) ReferenceRelPath() string {
	if m.Reference != nil && strings.TrimSpace(m.Reference.Path) != "" {
		return m.Reference.Path
	}
	return m.DefaultReferenceRelPath()
}

// ResolvePath resolves a manifest-relative path against manifestDir.
func ResolvePath(manifestDir, p string) string {
	if filepath.IsAbs(p) {
		return filepath.Clean(p)
	}
	return filepath.Clean(filepath.Join(manifestDir, p))
}

// Validate checks every manifest field, rejecting invalid modes, missing sources,
// non-positive dimensions, and any mask without a written reason.
func (m Manifest) Validate() error {
	if m.SchemaVersion != SchemaVersion {
		return fmt.Errorf("verify: unsupported schemaVersion %d (expected %d)", m.SchemaVersion, SchemaVersion)
	}
	if !screenSlugRe.MatchString(m.Screen) {
		return fmt.Errorf("verify: invalid screen %q (expected lowercase slug [a-z0-9][a-z0-9_-]*)", m.Screen)
	}
	if m.Mode != "light" && m.Mode != "dark" {
		return fmt.Errorf("verify: invalid mode %q (expected \"light\" or \"dark\")", m.Mode)
	}
	hasBoard := strings.TrimSpace(m.Board) != ""
	hasDB := strings.TrimSpace(m.DB) != ""
	if hasBoard == hasDB {
		return errors.New("verify: manifest must specify exactly one of \"board\" (.paprika.json) or \"db\" (SQLite)")
	}
	if strings.TrimSpace(m.FrameID) == "" {
		return errors.New("verify: frameId is required")
	}
	if m.Width <= 0 || m.Height <= 0 {
		return fmt.Errorf("verify: size %dx%d must have positive width and height", m.Width, m.Height)
	}
	if math.IsNaN(m.Scale) || m.Scale < 0 || m.Scale > 4 {
		return fmt.Errorf("verify: scale %v must be between 0 and 4", m.Scale)
	}
	for i, mask := range m.Masks {
		if mask.Width <= 0 || mask.Height <= 0 {
			return fmt.Errorf("verify: mask %d has non-positive size %dx%d", i, mask.Width, mask.Height)
		}
		if mask.X < 0 || mask.Y < 0 {
			return fmt.Errorf("verify: mask %d has negative origin (%d,%d)", i, mask.X, mask.Y)
		}
		if strings.TrimSpace(mask.Reason) == "" {
			return fmt.Errorf("verify: mask %d (%dx%d at %d,%d) has no reason: every mask requires a written explanation", i, mask.Width, mask.Height, mask.X, mask.Y)
		}
	}
	for i, c := range m.Contrast {
		if strings.TrimSpace(c.Name) == "" {
			return fmt.Errorf("verify: contrast[%d] requires a name", i)
		}
		if strings.TrimSpace(c.Foreground) == "" || strings.TrimSpace(c.Background) == "" {
			return fmt.Errorf("verify: contrast[%d] (%s) requires foreground and background", i, c.Name)
		}
		if c.Level != "" && c.Level != visualdiff.LevelAA && c.Level != visualdiff.LevelAAA {
			return fmt.Errorf("verify: contrast[%d] (%s) has invalid level %q (expected AA or AAA)", i, c.Name, c.Level)
		}
	}
	if m.Capture != nil {
		if m.Capture.Scenario != "" && !screenSlugRe.MatchString(m.Capture.Scenario) {
			return fmt.Errorf("verify: invalid capture.scenario %q", m.Capture.Scenario)
		}
		if m.Capture.Locale != "" && m.Capture.Locale != "en" && m.Capture.Locale != "pt-BR" {
			return fmt.Errorf("verify: invalid capture.locale %q (expected \"en\" or \"pt-BR\")", m.Capture.Locale)
		}
	}
	if m.Reference != nil {
		if strings.TrimSpace(m.Reference.Path) == "" {
			return errors.New("verify: reference.path is required when reference is present")
		}
		if !strings.HasPrefix(m.Reference.FrameHash, "sha256:") || len(m.Reference.FrameHash) != len("sha256:")+64 {
			return fmt.Errorf("verify: invalid reference.frameHash %q", m.Reference.FrameHash)
		}
		if !strings.HasPrefix(m.Reference.PNGHash, "sha256:") || len(m.Reference.PNGHash) != len("sha256:")+64 {
			return fmt.Errorf("verify: invalid reference.pngHash %q", m.Reference.PNGHash)
		}
		if m.Reference.Width <= 0 || m.Reference.Height <= 0 {
			return fmt.Errorf("verify: invalid reference size %dx%d", m.Reference.Width, m.Reference.Height)
		}
	}
	return nil
}

// LoadManifest reads, strictly decodes, and validates a single manifest JSON file.
func LoadManifest(path string) (LoadedManifest, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return LoadedManifest{}, err
	}
	raw, err := os.ReadFile(abs)
	if err != nil {
		return LoadedManifest{}, fmt.Errorf("read manifest %s: %w", path, err)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var m Manifest
	if err := dec.Decode(&m); err != nil {
		return LoadedManifest{}, fmt.Errorf("parse manifest %s: %w", path, err)
	}
	if err := m.Validate(); err != nil {
		return LoadedManifest{}, fmt.Errorf("%s: %w", path, err)
	}
	return LoadedManifest{
		Path:     abs,
		Dir:      filepath.Dir(abs),
		Manifest: m,
	}, nil
}

// LoadManifests loads either a single manifest file or all *.manifest.json files under a directory.
// Duplicate (screen, mode) entries across loaded manifests are rejected.
func LoadManifests(pathOrDir string) ([]LoadedManifest, error) {
	info, err := os.Stat(pathOrDir)
	if err != nil {
		return nil, err
	}
	var paths []string
	if !info.IsDir() {
		paths = []string{pathOrDir}
	} else {
		err = filepath.WalkDir(pathOrDir, func(p string, d fs.DirEntry, werr error) error {
			if werr != nil {
				return werr
			}
			if !d.IsDir() && strings.HasSuffix(d.Name(), ManifestSuffix) {
				paths = append(paths, p)
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		slices.Sort(paths)
		if len(paths) == 0 {
			return nil, fmt.Errorf("verify: no *%s files found in %s", ManifestSuffix, pathOrDir)
		}
	}

	out := make([]LoadedManifest, 0, len(paths))
	seen := map[string]string{}
	for _, p := range paths {
		lm, err := LoadManifest(p)
		if err != nil {
			return nil, err
		}
		key := lm.Manifest.Screen + "|" + lm.Manifest.Mode
		if prev, dup := seen[key]; dup {
			return nil, fmt.Errorf("verify: duplicate manifest for screen %q mode %q (%s and %s)", lm.Manifest.Screen, lm.Manifest.Mode, prev, p)
		}
		seen[key] = p
		out = append(out, lm)
	}
	return out, nil
}

// SaveManifest validates and atomically writes a manifest JSON file with stable formatting.
func SaveManifest(path string, m Manifest) error {
	if err := m.Validate(); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return err
	}
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
