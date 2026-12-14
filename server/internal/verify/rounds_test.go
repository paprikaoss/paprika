package verify

import (
	"context"
	"image/color"
	"path/filepath"
	"strings"
	"testing"
)

func setupLoopManifest(t *testing.T) (string, fakeRenderer, []byte, []byte) {
	t.Helper()
	white := color.RGBA{R: 255, G: 255, B: 255, A: 255}
	red := color.RGBA{R: 220, G: 38, B: 38, A: 255}
	passPNG := solidPNG(160, 100, white)
	failPNG := partialDiffPNG(160, 100, white, red, 0.25)

	doc := makeBoardDoc(t)
	dir := t.TempDir()
	writeBoardFile(t, dir, "boards.paprika.json", doc)
	manifestPath := filepath.Join(dir, "main.light.manifest.json")
	m := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "main",
		Mode:          "light",
		Board:         "boards.paprika.json",
		FrameID:       "screen-main",
		Width:         160,
		Height:        100,
	}
	if err := SaveManifest(manifestPath, m); err != nil {
		t.Fatal(err)
	}
	renderer := fakeRenderer{w: 160, h: 100, c: white}
	lm, err := LoadManifest(manifestPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := RenderReference(context.Background(), lm, renderer, true); err != nil {
		t.Fatal(err)
	}
	return dir, renderer, passPNG, failPNG
}

func TestRunLoopGeneratorFixesOnRoundTwo(t *testing.T) {
	dir, renderer, passPNG, failPNG := setupLoopManifest(t)
	repoRoot := FindRepoRoot(".")
	capturer := stubCapturer{images: map[string][]byte{"main|light": failPNG}}
	genCalls := 0
	gen := GeneratorFunc(func(_ context.Context, nextRound int, prev Report) error {
		genCalls++
		if nextRound != 2 || prev.OK {
			t.Fatalf("unexpected generator call: nextRound=%d prev.OK=%v", nextRound, prev.OK)
		}
		capturer.images["main|light"] = passPNG
		return nil
	})

	outDir := filepath.Join(t.TempDir(), "loop-pass")
	sess, err := RunLoop(context.Background(), LoopOptions{
		Target:    dir,
		OutDir:    outDir,
		RepoRoot:  repoRoot,
		Renderer:  renderer,
		Capturer:  capturer,
		Generator: gen,
	})
	if err != nil {
		t.Fatalf("RunLoop: %v", err)
	}
	if sess.Status != StatusPassed || len(sess.Rounds) != 2 || genCalls != 1 {
		t.Fatalf("want passed in 2 rounds (1 gen call), got status=%s rounds=%d genCalls=%d", sess.Status, len(sess.Rounds), genCalls)
	}
	loaded, err := LoadSession(sess.SessionPath)
	if err != nil {
		t.Fatalf("LoadSession: %v", err)
	}
	if loaded.Status != StatusPassed || loaded.LatestRound != 2 {
		t.Fatalf("loaded session mismatch: %+v", loaded)
	}
}

func TestRunLoopStopsAtThreeRoundsForHumanDecision(t *testing.T) {
	dir, renderer, _, failPNG := setupLoopManifest(t)
	repoRoot := FindRepoRoot(".")
	capturer := stubCapturer{images: map[string][]byte{"main|light": failPNG}}
	genCalls := 0
	gen := GeneratorFunc(func(_ context.Context, _ int, _ Report) error {
		genCalls++
		return nil
	})

	outDir := filepath.Join(t.TempDir(), "loop-fail")
	sess, err := RunLoop(context.Background(), LoopOptions{
		Target:    dir,
		OutDir:    outDir,
		RepoRoot:  repoRoot,
		Renderer:  renderer,
		Capturer:  capturer,
		Generator: gen,
	})
	if err != nil {
		t.Fatalf("RunLoop: %v", err)
	}
	if sess.Status != StatusNeedsHuman || len(sess.Rounds) != MaxRounds || genCalls != MaxRounds-1 {
		t.Fatalf("want needs_human after %d rounds (%d gen calls), got status=%s rounds=%d genCalls=%d",
			MaxRounds, MaxRounds-1, sess.Status, len(sess.Rounds), genCalls)
	}

	// Resuming a 3-round exhausted session must refuse round 4.
	if _, err := RunLoop(context.Background(), LoopOptions{
		Target:              dir,
		OutDir:              outDir,
		PreviousSessionPath: sess.SessionPath,
		RepoRoot:            repoRoot,
		Renderer:            renderer,
		Capturer:            capturer,
	}); err == nil || !strings.Contains(err.Error(), "budget exhausted") {
		t.Fatalf("expected round budget exhausted error, got %v", err)
	}
}

func TestRunLoopIncrementalSessionResume(t *testing.T) {
	dir, renderer, passPNG, failPNG := setupLoopManifest(t)
	repoRoot := FindRepoRoot(".")
	outDir := filepath.Join(t.TempDir(), "loop-inc")

	// Round 1 fails (no generator -> pauses after round 1).
	s1, err := RunLoop(context.Background(), LoopOptions{
		Target:   dir,
		OutDir:   outDir,
		RepoRoot: repoRoot,
		Renderer: renderer,
		Capturer: stubCapturer{images: map[string][]byte{"main|light": failPNG}},
	})
	if err != nil {
		t.Fatalf("round 1: %v", err)
	}
	if len(s1.Rounds) != 1 || s1.Status != StatusNeedsHuman {
		t.Fatalf("round 1 unexpected: %+v", s1)
	}

	// Round 2 resumes session and passes.
	s2, err := RunLoop(context.Background(), LoopOptions{
		Target:              dir,
		OutDir:              outDir,
		PreviousSessionPath: s1.SessionPath,
		RepoRoot:            repoRoot,
		Renderer:            renderer,
		Capturer:            stubCapturer{images: map[string][]byte{"main|light": passPNG}},
	})
	if err != nil {
		t.Fatalf("round 2: %v", err)
	}
	if len(s2.Rounds) != 2 || s2.Status != StatusPassed || s2.Rounds[1].Round != 2 {
		t.Fatalf("round 2 unexpected: status=%s rounds=%d", s2.Status, len(s2.Rounds))
	}
}
