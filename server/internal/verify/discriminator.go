package verify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

// MinSimilarity is the documented similarity bar (95%) enforced by the discriminator.
const MinSimilarity = 0.95

// FailureKind classifies why a screen or round failed verification.
type FailureKind string

const (
	FailureScore      FailureKind = "score"
	FailureCheat      FailureKind = "cheat"
	FailureRegression FailureKind = "regression"
	FailureContrast   FailureKind = "contrast"
)

// Failure is a structured diagnostic emitted into the JSON verification report.
type Failure struct {
	Kind    FailureKind `json:"kind"`
	Code    string      `json:"code"`
	Message string      `json:"message"`
}

// CaptureEntry mirrors a capture record emitted by packages/e2e/test/verify/capture.ts (captures.json).
type CaptureEntry struct {
	Screen      string            `json:"screen"`
	Mode        string            `json:"mode"`
	Scenario    string            `json:"scenario"`
	CapturePath string            `json:"capturePath"`
	PNGHash     string            `json:"pngHash"`
	Width       int               `json:"width"`
	Height      int               `json:"height"`
	Masks       []visualdiff.Mask `json:"masks,omitempty"`
}

// CaptureIndex is the captures.json output produced by the Playwright capture runner.
type CaptureIndex struct {
	SchemaVersion int            `json:"schemaVersion"`
	OutDir        string         `json:"outDir"`
	Captures      []CaptureEntry `json:"captures"`
}

// Capturer captures live app screenshots for every manifest in target into outDir.
type Capturer interface {
	Capture(ctx context.Context, target, outDir string) (CaptureIndex, error)
}

// ExecCapturer invokes `pnpm --filter @paprika/e2e capture:screens` from scratch.
type ExecCapturer struct {
	RepoRoot  string
	BaseURL   string
	Seed      string
	Workspace string
}

func (e ExecCapturer) Capture(ctx context.Context, target, outDir string) (CaptureIndex, error) {
	if err := os.MkdirAll(outDir, 0o750); err != nil {
		return CaptureIndex{}, err
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return CaptureIndex{}, err
	}
	absOut, err := filepath.Abs(outDir)
	if err != nil {
		return CaptureIndex{}, err
	}
	args := []string{"--filter", "@paprika/e2e", "capture:screens", absTarget, "--out", absOut}
	if e.BaseURL != "" {
		args = append(args, "--url", e.BaseURL)
	}
	if e.Seed != "" {
		absSeed, err := filepath.Abs(e.Seed)
		if err != nil {
			return CaptureIndex{}, err
		}
		args = append(args, "--seed", absSeed)
	}
	if e.Workspace != "" {
		args = append(args, "--workspace", e.Workspace)
	}
	cmd := exec.CommandContext(ctx, "pnpm", args...) // #nosec G204 -- fixed pnpm invocation for @paprika/e2e capture runner
	if e.RepoRoot != "" {
		cmd.Dir = e.RepoRoot
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return CaptureIndex{}, fmt.Errorf("capture screens failed: %w\n%s", err, msg)
		}
		return CaptureIndex{}, fmt.Errorf("capture screens failed: %w", err)
	}
	return LoadCaptureIndex(filepath.Join(absOut, "captures.json"))
}

// LoadCaptureIndex reads and decodes a captures.json file.
func LoadCaptureIndex(path string) (CaptureIndex, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return CaptureIndex{}, fmt.Errorf("read capture index %s: %w", path, err)
	}
	var idx CaptureIndex
	if err := json.Unmarshal(raw, &idx); err != nil {
		return CaptureIndex{}, fmt.Errorf("parse capture index %s: %w", path, err)
	}
	return idx, nil
}

// ScreenReport holds the full discriminator outcome for one screen and mode.
type ScreenReport struct {
	Screen        string             `json:"screen"`
	Mode          string             `json:"mode"`
	ManifestPath  string             `json:"manifestPath"`
	FrameID       string             `json:"frameId"`
	FrameHash     string             `json:"frameHash,omitempty"`
	ReferencePath string             `json:"referencePath,omitempty"`
	CapturePath   string             `json:"capturePath,omitempty"`
	DiffPath      string             `json:"diffPath,omitempty"`
	CaptureURL    string             `json:"captureUrl,omitempty"`
	DiffURL       string             `json:"diffUrl,omitempty"`
	OK            bool               `json:"ok"`
	Similarity    float64            `json:"similarity"`
	Diff          *visualdiff.Result `json:"diff,omitempty"`
	Contrast      []ContrastResult   `json:"contrast,omitempty"`
	Failures      []Failure          `json:"failures,omitempty"`
}

// ReportSummary aggregates counts across all screens in a verification round.
type ReportSummary struct {
	Total            int `json:"total"`
	Passed           int `json:"passed"`
	Failed           int `json:"failed"`
	Cheating         int `json:"cheating"`
	Regressions      int `json:"regressions"`
	ContrastFailures int `json:"contrastFailures"`
}

// Report is the complete JSON output of one `paprika verify` discriminator round.
type Report struct {
	SchemaVersion  int            `json:"schemaVersion"`
	Round          int            `json:"round"`
	Timestamp      string         `json:"timestamp"`
	OK             bool           `json:"ok"`
	MinSimilarity  float64        `json:"minSimilarity"`
	ComparatorHash string         `json:"comparatorHash,omitempty"`
	ReportPath     string         `json:"reportPath,omitempty"`
	Summary        ReportSummary  `json:"summary"`
	GlobalFailures []Failure      `json:"globalFailures,omitempty"`
	Screens        []ScreenReport `json:"screens"`
}

// RunOptions configures one full from-scratch discriminator verification round.
type RunOptions struct {
	Target                 string
	OutDir                 string
	PreviousReportPath     string
	ExpectedComparatorHash string
	RepoRoot               string
	Renderer               Renderer
	Capturer               Capturer
}

// LoadReport reads a previous round's report.json for regression and anti-cheat comparison.
func LoadReport(path string) (Report, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return Report{}, fmt.Errorf("read previous report %s: %w", path, err)
	}
	var rep Report
	if err := json.Unmarshal(raw, &rep); err != nil {
		return Report{}, fmt.Errorf("parse previous report %s: %w", path, err)
	}
	if rep.SchemaVersion != SchemaVersion {
		return Report{}, fmt.Errorf("unsupported previous report schemaVersion %d", rep.SchemaVersion)
	}
	return rep, nil
}

// Run executes the independent discriminator loop from scratch:
// 1. Verifies comparator integrity (behavioral canary + source-tree hash).
// 2. Validates every manifest (including written mask reasons).
// 3. Re-renders every reference from the board with paprika-render and checks anti-tamper hashes.
// 4. Re-captures every live app screen via Capturer at the reference size.
// 5. Re-runs visualdiff.Compare from scratch and writes an annotated diff PNG per screen.
// 6. Runs WCAG 2.1 contrast checks (automatic text nodes + explicit manifest pairs).
// 7. Fails on score < 95%, cheating, regression against the previous round, or contrast failure.
// 8. Writes report.json into OutDir.
func Run(ctx context.Context, opts RunOptions) (Report, error) {
	if opts.Renderer == nil {
		return Report{}, errors.New("verify: renderer (paprika-render) is required")
	}
	if opts.Capturer == nil {
		return Report{}, errors.New("verify: capturer is required")
	}
	if strings.TrimSpace(opts.OutDir) == "" {
		return Report{}, errors.New("verify: output directory is required")
	}
	outDir, err := filepath.Abs(opts.OutDir)
	if err != nil {
		return Report{}, err
	}
	refsDir := filepath.Join(outDir, "refs")
	capturesDir := filepath.Join(outDir, "captures")
	diffsDir := filepath.Join(outDir, "diffs")
	for _, d := range []string{outDir, refsDir, capturesDir, diffsDir} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			return Report{}, err
		}
	}

	report := Report{
		SchemaVersion: SchemaVersion,
		Round:         1,
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
		OK:            true,
		MinSimilarity: MinSimilarity,
		ReportPath:    filepath.Join(outDir, "report.json"),
		Screens:       []ScreenReport{},
	}

	// 1. Load optional previous round report for regression and comparator-drift checks.
	var prevReport *Report
	prevScreens := map[string]ScreenReport{}
	if opts.PreviousReportPath != "" {
		prev, err := LoadReport(opts.PreviousReportPath)
		if err != nil {
			return Report{}, err
		}
		prevReport = &prev
		report.Round = prev.Round + 1
		for _, s := range prev.Screens {
			prevScreens[s.Screen+"|"+s.Mode] = s
		}
	}

	// 2. Comparator anti-cheat checks (behavioral canary + source-tree hash).
	if err := CheckComparatorCanary(); err != nil {
		report.GlobalFailures = append(report.GlobalFailures, Failure{
			Kind:    FailureCheat,
			Code:    "comparator_tampered",
			Message: err.Error(),
		})
	}
	repoRoot := opts.RepoRoot
	if repoRoot == "" {
		if cwd, cerr := os.Getwd(); cerr == nil {
			repoRoot = FindRepoRoot(cwd)
		}
	}
	if repoRoot != "" {
		if compHash, herr := ComparatorSourceHash(repoRoot); herr == nil {
			report.ComparatorHash = compHash
			if opts.ExpectedComparatorHash != "" && compHash != opts.ExpectedComparatorHash {
				report.GlobalFailures = append(report.GlobalFailures, Failure{
					Kind:    FailureCheat,
					Code:    "comparator_changed",
					Message: fmt.Sprintf("visualdiff comparator source changed (expected %s, got %s)", opts.ExpectedComparatorHash, compHash),
				})
			}
			if prevReport != nil && prevReport.ComparatorHash != "" && compHash != prevReport.ComparatorHash {
				report.GlobalFailures = append(report.GlobalFailures, Failure{
					Kind:    FailureCheat,
					Code:    "comparator_changed",
					Message: fmt.Sprintf("visualdiff comparator changed since round %d (previous %s, current %s)", prevReport.Round, prevReport.ComparatorHash, compHash),
				})
			}
		}
	}

	// 3. Load and strictly validate manifests (unreasoned masks fail here).
	manifests, err := LoadManifests(opts.Target)
	if err != nil {
		return Report{}, err
	}

	// Check for screens silently removed since the previous round.
	present := map[string]bool{}
	for _, lm := range manifests {
		present[lm.Manifest.Screen+"|"+lm.Manifest.Mode] = true
	}
	if prevReport != nil {
		var missingKeys []string
		for k := range prevScreens {
			if !present[k] {
				missingKeys = append(missingKeys, k)
			}
		}
		slices.Sort(missingKeys)
		for _, k := range missingKeys {
			report.GlobalFailures = append(report.GlobalFailures, Failure{
				Kind:    FailureCheat,
				Code:    "screen_removed",
				Message: fmt.Sprintf("screen %q from round %d was removed from manifests", strings.ReplaceAll(k, "|", "/"), prevReport.Round),
			})
		}
	}

	// 4. Re-capture all live app screens from scratch.
	captureIdx, err := opts.Capturer.Capture(ctx, opts.Target, capturesDir)
	if err != nil {
		return Report{}, err
	}
	capturesByKey := map[string]CaptureEntry{}
	for _, c := range captureIdx.Captures {
		capturesByKey[c.Screen+"|"+c.Mode] = c
	}

	// 5. For each manifest: redo reference from scratch, audit hashes, compare pixels,
	//    write diff PNG, audit WCAG contrast, and check regression against previous round.
	for _, lm := range manifests {
		m := lm.Manifest
		sr := ScreenReport{
			Screen:       m.Screen,
			Mode:         m.Mode,
			ManifestPath: lm.Path,
			FrameID:      m.FrameID,
			OK:           true,
		}

		doc, err := LoadDocument(m, lm.Dir)
		if err != nil {
			return Report{}, err
		}
		scale := m.EffectiveScale()
		frameHash, err := FrameHash(doc, m.FrameID, m.Mode, scale)
		if err != nil {
			return Report{}, err
		}
		sr.FrameHash = frameHash

		// Anti-cheat: verify recorded reference hashes if present in manifest.
		if m.Reference != nil {
			if frameHash != m.Reference.FrameHash {
				sr.Failures = append(sr.Failures, Failure{
					Kind:    FailureCheat,
					Code:    "reference_frame_edited",
					Message: fmt.Sprintf("board frame %q changed since reference was recorded (manifest %s != current %s)", m.FrameID, m.Reference.FrameHash, frameHash),
				})
			}
			storedRefPath := ResolvePath(lm.Dir, m.Reference.Path)
			storedBytes, rerr := os.ReadFile(storedRefPath)
			if rerr != nil {
				sr.Failures = append(sr.Failures, Failure{
					Kind:    FailureCheat,
					Code:    "reference_missing",
					Message: fmt.Sprintf("recorded reference PNG %q is missing or unreadable: %v", m.Reference.Path, rerr),
				})
			} else if gotHash := BytesHash(storedBytes); gotHash != m.Reference.PNGHash {
				sr.Failures = append(sr.Failures, Failure{
					Kind:    FailureCheat,
					Code:    "reference_png_edited",
					Message: fmt.Sprintf("reference PNG %q was edited on disk (manifest %s != disk %s)", m.Reference.Path, m.Reference.PNGHash, gotHash),
				})
			}
		}

		// Redo reference render from scratch via paprika-render.
		freshRefBytes, w, h, err := opts.Renderer.ScreenshotMode(ctx, doc, m.FrameID, scale, m.Mode)
		if err != nil {
			return Report{}, fmt.Errorf("render fresh reference %s/%s: %w", m.Screen, m.Mode, err)
		}
		freshRefImg, err := png.Decode(bytes.NewReader(freshRefBytes))
		if err != nil {
			return Report{}, fmt.Errorf("decode fresh reference PNG %s/%s: %w", m.Screen, m.Mode, err)
		}
		if w <= 0 || h <= 0 {
			b := freshRefImg.Bounds()
			w, h = b.Dx(), b.Dy()
		}
		wantW, wantH := m.ExpectedPixelSize()
		if w != wantW || h != wantH {
			sr.Failures = append(sr.Failures, Failure{
				Kind:    FailureCheat,
				Code:    "reference_size_mismatch",
				Message: fmt.Sprintf("freshly rendered frame %q is %dx%d, manifest declares %dx%d", m.FrameID, w, h, wantW, wantH),
			})
		}
		freshRefPath := filepath.Join(refsDir, fmt.Sprintf("%s.%s.ref.png", m.Screen, m.Mode))
		if err := os.WriteFile(freshRefPath, freshRefBytes, 0o600); err != nil {
			return Report{}, err
		}
		sr.ReferencePath = freshRefPath

		// Look up fresh live capture and run visualdiff.Compare from scratch.
		capEntry, hasCap := capturesByKey[m.Screen+"|"+m.Mode]
		if !hasCap {
			sr.Failures = append(sr.Failures, Failure{
				Kind:    FailureScore,
				Code:    "capture_missing",
				Message: fmt.Sprintf("capture runner did not produce a screenshot for %s/%s", m.Screen, m.Mode),
			})
		} else {
			sr.CapturePath = capEntry.CapturePath
			capBytes, cerr := os.ReadFile(capEntry.CapturePath)
			if cerr != nil {
				sr.Failures = append(sr.Failures, Failure{
					Kind:    FailureScore,
					Code:    "capture_unreadable",
					Message: fmt.Sprintf("capture PNG %q unreadable: %v", capEntry.CapturePath, cerr),
				})
			} else {
				capImg, derr := png.Decode(bytes.NewReader(capBytes))
				if derr != nil {
					sr.Failures = append(sr.Failures, Failure{
						Kind:    FailureScore,
						Code:    "capture_invalid_png",
						Message: fmt.Sprintf("capture PNG %q invalid: %v", capEntry.CapturePath, derr),
					})
				} else {
					diffRes, cmpErr := visualdiff.Compare(freshRefImg, capImg, &visualdiff.Options{
						Threshold: visualdiff.DefaultThreshold,
						Masks:     m.Masks,
					})
					if cmpErr != nil {
						sr.Failures = append(sr.Failures, Failure{
							Kind:    FailureCheat,
							Code:    "comparator_rejected_options",
							Message: cmpErr.Error(),
						})
					} else {
						sr.Diff = diffRes
						sr.Similarity = math.Round(diffRes.Similarity*10000) / 10000
						diffPath := filepath.Join(diffsDir, fmt.Sprintf("%s.%s.diff.png", m.Screen, m.Mode))
						if err := writeDiffFile(diffPath, diffRes); err != nil {
							return Report{}, err
						}
						sr.DiffPath = diffPath
						if diffRes.Similarity < MinSimilarity {
							sr.Failures = append(sr.Failures, Failure{
								Kind:    FailureScore,
								Code:    "below_threshold",
								Message: fmt.Sprintf("similarity %.2f%% is below minimum %.0f%% (%d diff pixels of %d scored, %d masked, %d size mismatch)", diffRes.Similarity*100, MinSimilarity*100, diffRes.DiffPixels, diffRes.Scored, diffRes.Masked, diffRes.SizeMismatch),
							})
						}
					}
				}
			}
		}

		// WCAG 2.1 contrast audit (automatic visible text nodes + explicit manifest checks).
		contrastResults := AuditContrast(doc, m)
		sr.Contrast = contrastResults
		for _, cr := range contrastResults {
			if !cr.OK {
				msg := cr.Error
				if msg == "" {
					msg = fmt.Sprintf("contrast %.2f:1 for %q (%s on %s) is below WCAG %s %.1f:1", cr.Ratio, cr.Name, cr.Foreground, cr.Background, cr.Level, cr.Required)
				}
				sr.Failures = append(sr.Failures, Failure{
					Kind:    FailureContrast,
					Code:    "contrast_below_wcag",
					Message: msg,
				})
			}
		}

		// Regression check: if this screen passed in the previous round, any failure now is a regression.
		if prev, ok := prevScreens[m.Screen+"|"+m.Mode]; ok && prev.OK && len(sr.Failures) > 0 {
			sr.Failures = append(sr.Failures, Failure{
				Kind:    FailureRegression,
				Code:    "screen_regressed",
				Message: fmt.Sprintf("screen %s/%s passed round %d (%.2f%%) and failed round %d (%.2f%%)", m.Screen, m.Mode, prevReport.Round, prev.Similarity*100, report.Round, sr.Similarity*100),
			})
		}

		sr.OK = len(sr.Failures) == 0
		report.Screens = append(report.Screens, sr)
	}

	// Tally summary counters.
	report.Summary.Total = len(report.Screens)
	for _, gf := range report.GlobalFailures {
		if gf.Kind == FailureCheat {
			report.Summary.Cheating++
		}
		if gf.Kind == FailureRegression {
			report.Summary.Regressions++
		}
	}
	for _, s := range report.Screens {
		if s.OK {
			report.Summary.Passed++
			continue
		}
		report.Summary.Failed++
		for _, f := range s.Failures {
			switch f.Kind {
			case FailureCheat:
				report.Summary.Cheating++
			case FailureRegression:
				report.Summary.Regressions++
			case FailureContrast:
				report.Summary.ContrastFailures++
			}
		}
	}
	report.OK = len(report.GlobalFailures) == 0 && report.Summary.Failed == 0

	// Atomically write report.json.
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return Report{}, err
	}
	data = append(data, '\n')
	tmp := report.ReportPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return Report{}, err
	}
	if err := os.Rename(tmp, report.ReportPath); err != nil {
		return Report{}, err
	}
	return report, nil
}

func writeDiffFile(path string, res *visualdiff.Result) error {
	var buf bytes.Buffer
	if err := res.WriteDiffPNG(&buf); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, buf.Bytes(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
