package verify

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

type stubCapturer struct {
	images map[string][]byte // "screen|mode" -> PNG bytes
}

func (s stubCapturer) Capture(_ context.Context, target, outDir string) (CaptureIndex, error) {
	manifests, err := LoadManifests(target)
	if err != nil {
		return CaptureIndex{}, err
	}
	if err := os.MkdirAll(outDir, 0o750); err != nil {
		return CaptureIndex{}, err
	}
	idx := CaptureIndex{SchemaVersion: SchemaVersion, OutDir: outDir}
	for _, lm := range manifests {
		m := lm.Manifest
		key := m.Screen + "|" + m.Mode
		raw, ok := s.images[key]
		if !ok {
			continue
		}
		p := filepath.Join(outDir, m.Screen+"."+m.Mode+".capture.png")
		if err := os.WriteFile(p, raw, 0o600); err != nil {
			return CaptureIndex{}, err
		}
		cfg, err := png.DecodeConfig(bytes.NewReader(raw))
		if err != nil {
			return CaptureIndex{}, err
		}
		idx.Captures = append(idx.Captures, CaptureEntry{
			Screen:      m.Screen,
			Mode:        m.Mode,
			Scenario:    m.Screen,
			CapturePath: p,
			PNGHash:     BytesHash(raw),
			Width:       cfg.Width,
			Height:      cfg.Height,
			Masks:       m.Masks,
		})
	}
	return idx, nil
}

func partialDiffPNG(w, h int, base, diffCol color.RGBA, diffFrac float64) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	diffRows := int(float64(h) * diffFrac)
	for y := range h {
		c := base
		if y < diffRows {
			c = diffCol
		}
		for x := range w {
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func hasFailure(failures []Failure, kind FailureKind, code string) bool {
	for _, f := range failures {
		if f.Kind == kind && (code == "" || f.Code == code) {
			return true
		}
	}
	return false
}

func TestCheckComparatorCanaryAndSourceHash(t *testing.T) {
	if err := CheckComparatorCanary(); err != nil {
		t.Fatalf("CheckComparatorCanary: %v", err)
	}
	root := FindRepoRoot(".")
	if root == "" {
		t.Fatal("FindRepoRoot failed to locate repository root")
	}
	h1, err := ComparatorSourceHash(root)
	if err != nil {
		t.Fatalf("ComparatorSourceHash: %v", err)
	}
	h2, err := ComparatorSourceHash(root)
	if err != nil {
		t.Fatal(err)
	}
	if h1 != h2 || len(h1) != len("sha256:")+64 {
		t.Fatalf("unexpected comparator hash: %q vs %q", h1, h2)
	}
}

func TestDiscriminatorPassScoreCheatRegressionAndContrast(t *testing.T) {
	white := color.RGBA{R: 255, G: 255, B: 255, A: 255}
	red := color.RGBA{R: 220, G: 38, B: 38, A: 255}
	repoRoot := FindRepoRoot(".")

	setup := func(t *testing.T, doc *core.Document, extraContrast ...ContrastCheck) (manifestDir string, renderer fakeRenderer) {
		t.Helper()
		dir := t.TempDir()
		writeBoardFile(t, dir, "boards.paprika.json", doc)
		mPath := filepath.Join(dir, "main.light.manifest.json")
		m := Manifest{
			SchemaVersion: SchemaVersion,
			Screen:        "main",
			Mode:          "light",
			Board:         "boards.paprika.json",
			FrameID:       "screen-main",
			Width:         160,
			Height:        100,
			Contrast:      extraContrast,
		}
		if err := SaveManifest(mPath, m); err != nil {
			t.Fatal(err)
		}
		renderer = fakeRenderer{w: 160, h: 100, c: white}
		lm, err := LoadManifest(mPath)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := RenderReference(t.Context(), lm, renderer, true); err != nil {
			t.Fatal(err)
		}
		return dir, renderer
	}

	t.Run("passing round writes report.json and annotated diff PNG", func(t *testing.T) {
		doc := makeBoardDoc(t)
		dir, renderer := setup(t, doc)
		outDir := filepath.Join(t.TempDir(), "round1")
		cap := stubCapturer{images: map[string][]byte{"main|light": solidPNG(160, 100, white)}}

		rep, err := Run(t.Context(), RunOptions{
			Target:   dir,
			OutDir:   outDir,
			RepoRoot: repoRoot,
			Renderer: renderer,
			Capturer: cap,
		})
		if err != nil {
			t.Fatalf("Run: %v", err)
		}
		if !rep.OK || rep.Summary.Passed != 1 || rep.Summary.Failed != 0 || rep.ComparatorHash == "" {
			t.Fatalf("expected clean pass, got %+v", rep)
		}
		if _, err := os.Stat(rep.ReportPath); err != nil {
			t.Fatalf("report.json missing: %v", err)
		}
		if _, err := os.Stat(rep.Screens[0].DiffPath); err != nil {
			t.Fatalf("diff PNG missing: %v", err)
		}
	})

	t.Run("fails on score below 95% and records regression against round 1", func(t *testing.T) {
		doc := makeBoardDoc(t)
		dir, renderer := setup(t, doc)
		r1Dir := filepath.Join(t.TempDir(), "round1")
		r1, err := Run(t.Context(), RunOptions{
			Target:   dir,
			OutDir:   r1Dir,
			RepoRoot: repoRoot,
			Renderer: renderer,
			Capturer: stubCapturer{images: map[string][]byte{"main|light": solidPNG(160, 100, white)}},
		})
		if err != nil || !r1.OK {
			t.Fatalf("round 1 failed unexpectedly: %+v err=%v", r1, err)
		}

		// Round 2: 20% of pixels differ -> 80% similarity (< 95%) AND regression from round 1!
		r2Dir := filepath.Join(t.TempDir(), "round2")
		r2, err := Run(t.Context(), RunOptions{
			Target:             dir,
			OutDir:             r2Dir,
			PreviousReportPath: r1.ReportPath,
			RepoRoot:           repoRoot,
			Renderer:           renderer,
			Capturer:           stubCapturer{images: map[string][]byte{"main|light": partialDiffPNG(160, 100, white, red, 0.20)}},
		})
		if err != nil {
			t.Fatalf("Run round 2: %v", err)
		}
		if r2.OK || r2.Round != 2 || r2.Summary.Regressions != 1 {
			t.Fatalf("expected round 2 failure with 1 regression, got %+v", r2)
		}
		fails := r2.Screens[0].Failures
		if !hasFailure(fails, FailureScore, "below_threshold") {
			t.Fatalf("expected below_threshold failure, got %+v", fails)
		}
		if !hasFailure(fails, FailureRegression, "screen_regressed") {
			t.Fatalf("expected screen_regressed failure, got %+v", fails)
		}
	})

	t.Run("anti-cheat catches edited reference PNG, edited board frame, and changed comparator", func(t *testing.T) {
		doc := makeBoardDoc(t)
		dir, renderer := setup(t, doc)
		cap := stubCapturer{images: map[string][]byte{"main|light": solidPNG(160, 100, white)}}

		// 1. Tamper with stored reference PNG on disk.
		refPath := filepath.Join(dir, "main.light.ref.png")
		origRef, _ := os.ReadFile(refPath)
		_ = os.WriteFile(refPath, solidPNG(160, 100, red), 0o600)
		repPNG, err := Run(t.Context(), RunOptions{
			Target: dir, OutDir: t.TempDir(), RepoRoot: repoRoot, Renderer: renderer, Capturer: cap,
		})
		if err != nil {
			t.Fatal(err)
		}
		if repPNG.OK || !hasFailure(repPNG.Screens[0].Failures, FailureCheat, "reference_png_edited") {
			t.Fatalf("expected reference_png_edited cheat, got %+v", repPNG.Screens[0].Failures)
		}
		_ = os.WriteFile(refPath, origRef, 0o600)

		// 2. Tamper with board frame without re-approving manifest.
		edited, err := core.ApplyOps(doc, []any{
			jsonv.NewObject("op", "update", "id", "title", "props", jsonv.NewObject("text", "Sneaky edit")),
		})
		if err != nil {
			t.Fatal(err)
		}
		writeBoardFile(t, dir, "boards.paprika.json", edited.Doc)
		repBoard, err := Run(t.Context(), RunOptions{
			Target: dir, OutDir: t.TempDir(), RepoRoot: repoRoot, Renderer: renderer, Capturer: cap,
		})
		if err != nil {
			t.Fatal(err)
		}
		if repBoard.OK || !hasFailure(repBoard.Screens[0].Failures, FailureCheat, "reference_frame_edited") {
			t.Fatalf("expected reference_frame_edited cheat, got %+v", repBoard.Screens[0].Failures)
		}
		writeBoardFile(t, dir, "boards.paprika.json", doc)

		// 3. Mismatched pinned comparator hash -> global cheat violation.
		repComp, err := Run(t.Context(), RunOptions{
			Target:                 dir,
			OutDir:                 t.TempDir(),
			RepoRoot:               repoRoot,
			ExpectedComparatorHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
			Renderer:               renderer,
			Capturer:               cap,
		})
		if err != nil {
			t.Fatal(err)
		}
		if repComp.OK || !hasFailure(repComp.GlobalFailures, FailureCheat, "comparator_changed") {
			t.Fatalf("expected comparator_changed cheat, got %+v", repComp.GlobalFailures)
		}
	})

	t.Run("fails on low WCAG contrast even at 100% pixel similarity", func(t *testing.T) {
		doc := makeBoardDoc(t)
		// Make title illegible light-grey on white (#cccccc on #ffffff -> ~1.61:1 < 4.5:1).
		lowContrast, err := core.ApplyOps(doc, []any{
			jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("ink", "#cccccc")),
		})
		if err != nil {
			t.Fatal(err)
		}
		dir, renderer := setup(t, lowContrast.Doc, ContrastCheck{
			Name:       "Explicit subtle label",
			Foreground: "$ink",
			Background: "$bg",
			Level:      visualdiff.LevelAA,
		})
		rep, err := Run(t.Context(), RunOptions{
			Target:   dir,
			OutDir:   t.TempDir(),
			RepoRoot: repoRoot,
			Renderer: renderer,
			Capturer: stubCapturer{images: map[string][]byte{"main|light": solidPNG(160, 100, white)}},
		})
		if err != nil {
			t.Fatal(err)
		}
		if rep.OK || rep.Screens[0].Similarity != 1 || rep.Summary.ContrastFailures == 0 {
			t.Fatalf("expected 100%% similarity to still fail WCAG contrast, got %+v", rep)
		}
		if !hasFailure(rep.Screens[0].Failures, FailureContrast, "contrast_below_wcag") {
			t.Fatalf("expected contrast_below_wcag failure, got %+v", rep.Screens[0].Failures)
		}
	})
}

func BenchmarkDiscriminatorRun(b *testing.B) {
	white := color.RGBA{R: 255, G: 255, B: 255, A: 255}
	doc := makeBoardDoc(b)
	dir := b.TempDir()
	writeBoardFile(b, dir, "boards.paprika.json", doc)
	mPath := filepath.Join(dir, "main.light.manifest.json")
	m := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "main",
		Mode:          "light",
		Board:         "boards.paprika.json",
		FrameID:       "screen-main",
		Width:         320,
		Height:        200,
	}
	if err := SaveManifest(mPath, m); err != nil {
		b.Fatal(err)
	}
	renderer := fakeRenderer{w: 320, h: 200, c: white}
	lm, _ := LoadManifest(mPath)
	if _, err := RenderReference(context.Background(), lm, renderer, true); err != nil {
		b.Fatal(err)
	}
	cap := stubCapturer{images: map[string][]byte{"main|light": solidPNG(320, 200, white)}}
	repoRoot := FindRepoRoot(".")
	outDir := b.TempDir()

	b.ResetTimer()
	for range b.N {
		rep, err := Run(context.Background(), RunOptions{
			Target:   dir,
			OutDir:   outDir,
			RepoRoot: repoRoot,
			Renderer: renderer,
			Capturer: cap,
		})
		if err != nil || !rep.OK {
			b.Fatalf("Run failed: %+v err=%v", rep, err)
		}
	}
}
