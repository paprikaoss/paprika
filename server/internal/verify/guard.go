package verify

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	"image/color"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

// CheckComparatorCanary verifies that the compiled visualdiff comparator still obeys the
// documented scoring, threshold, size-mismatch, and mask-audit invariants.
// Any violation indicates the comparator was weakened to let a screen pass.
func CheckComparatorCanary() error {
	if visualdiff.DefaultThreshold != 0.1 {
		return fmt.Errorf("comparator default threshold changed to %v (expected 0.1)", visualdiff.DefaultThreshold)
	}
	wantPad := color.RGBA{R: 0xff, G: 0x00, B: 0xff, A: 0xff}
	if visualdiff.PadColor != wantPad {
		return fmt.Errorf("comparator pad color changed to %+v (expected %+v)", visualdiff.PadColor, wantPad)
	}

	white4 := makeSolidRGBA(4, 4, color.RGBA{R: 255, G: 255, B: 255, A: 255})
	black4 := makeSolidRGBA(4, 4, color.RGBA{R: 0, G: 0, B: 0, A: 255})
	white2x4 := makeSolidRGBA(2, 4, color.RGBA{R: 255, G: 255, B: 255, A: 255})

	// 1. Identical images must score 1.0 with 0 diff pixels.
	eq, err := visualdiff.Compare(white4, white4, nil)
	if err != nil {
		return fmt.Errorf("comparator identical canary failed: %w", err)
	}
	if eq.Similarity != 1 || eq.DiffPixels != 0 {
		return fmt.Errorf("comparator identical canary returned similarity=%v diff=%d", eq.Similarity, eq.DiffPixels)
	}

	// 2. Opposite images must score 0.0 with all pixels differing.
	opp, err := visualdiff.Compare(white4, black4, nil)
	if err != nil {
		return fmt.Errorf("comparator opposite canary failed: %w", err)
	}
	if opp.Similarity != 0 || opp.DiffPixels != 16 || opp.MaxDelta < 0.5 {
		return fmt.Errorf("comparator opposite canary returned similarity=%v diff=%d maxDelta=%v", opp.Similarity, opp.DiffPixels, opp.MaxDelta)
	}

	// 3. Size mismatch must pad and penalize missing area.
	sz, err := visualdiff.Compare(white4, white2x4, nil)
	if err != nil {
		return fmt.Errorf("comparator size-mismatch canary failed: %w", err)
	}
	if sz.SizeMismatch != 8 || sz.Similarity != 0.5 {
		return fmt.Errorf("comparator size-mismatch canary returned mismatch=%d similarity=%v", sz.SizeMismatch, sz.Similarity)
	}

	// 4. Unreasoned mask must be rejected.
	if _, err := visualdiff.Compare(white4, black4, &visualdiff.Options{
		Threshold: visualdiff.DefaultThreshold,
		Masks:     []visualdiff.Mask{{X: 0, Y: 0, Width: 2, Height: 2, Reason: ""}},
	}); err == nil {
		return fmt.Errorf("comparator accepted a mask without a reason")
	}

	// 5. Full-canvas mask (0 scored pixels) must be rejected.
	if _, err := visualdiff.Compare(white4, black4, &visualdiff.Options{
		Threshold: visualdiff.DefaultThreshold,
		Masks:     []visualdiff.Mask{{X: 0, Y: 0, Width: 4, Height: 4, Reason: "cover everything"}},
	}); err == nil {
		return fmt.Errorf("comparator accepted a mask covering 100%% of the canvas")
	}
	return nil
}

func makeSolidRGBA(w, h int, c color.RGBA) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.SetRGBA(x, y, c)
		}
	}
	return img
}

// ComparatorSourceHash hashes all non-test Go source files in server/internal/visualdiff
// so the discriminator can detect edits to the comparator between rounds or against a pinned hash.
func ComparatorSourceHash(repoRoot string) (string, error) {
	dir := filepath.Join(repoRoot, "server", "internal", "visualdiff")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	var files []string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if strings.HasSuffix(name, ".go") && !strings.HasSuffix(name, "_test.go") {
			files = append(files, name)
		}
	}
	slices.Sort(files)
	if len(files) == 0 {
		return "", fmt.Errorf("verify: no visualdiff source files found in %s", dir)
	}
	h := sha256.New()
	for _, name := range files {
		raw, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return "", err
		}
		_, _ = fmt.Fprintf(h, "%s\n%d\n", name, len(raw))
		h.Write(raw)
		h.Write([]byte{'\n'})
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil)), nil
}

// FindRepoRoot walks upward from startDir looking for server/internal/visualdiff/visualdiff.go.
func FindRepoRoot(startDir string) string {
	cur, err := filepath.Abs(startDir)
	if err != nil {
		return ""
	}
	for range 12 {
		probe := filepath.Join(cur, "server", "internal", "visualdiff", "visualdiff.go")
		if _, err := os.Stat(probe); err == nil {
			return cur
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return ""
}
