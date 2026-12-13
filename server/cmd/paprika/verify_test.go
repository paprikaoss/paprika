package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/verify"
)

type stubVerifyRenderer struct {
	w, h int
}

func (s stubVerifyRenderer) ScreenshotMode(_ context.Context, _ *core.Document, _ string, _ float64, mode string) ([]byte, int, int, error) {
	col := color.RGBA{R: 245, G: 245, B: 245, A: 255}
	if mode == "dark" {
		col = color.RGBA{R: 20, G: 22, B: 28, A: 255}
	}
	img := image.NewRGBA(image.Rect(0, 0, s.w, s.h))
	for y := range s.h {
		for x := range s.w {
			img.SetRGBA(x, y, col)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes(), s.w, s.h, nil
}

func TestVerifyRefsCLIEndToEnd(t *testing.T) {
	dir := t.TempDir()
	doc := core.CreateDocument("CLI Board", "cli-board")
	applied, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero", "x", 0.0, "y", 0.0, "width", 160.0, "height", 100.0, "fill", "#ffffff", "visible", true,
		)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "board.paprika.json"), []byte(jsonv.Stringify(applied.Doc, "  ")), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"light", "dark"} {
		m := verify.Manifest{
			SchemaVersion: verify.SchemaVersion,
			Screen:        "hero",
			Mode:          mode,
			Board:         "board.paprika.json",
			FrameID:       "hero",
			Width:         160,
			Height:        100,
		}
		if err := verify.SaveManifest(filepath.Join(dir, "hero."+mode+".manifest.json"), m); err != nil {
			t.Fatal(err)
		}
	}

	// Reject incompatible --write and --rerender flags with usage exit code 2.
	var out, errOut bytes.Buffer
	if code := execute([]string{"verify", "refs", dir, "--write", "--rerender"}, &out, &errOut); code != 2 {
		t.Fatalf("expected exit 2 for --write --rerender, got %d (%s)", code, errOut.String())
	}

	// Write references via stub renderer and inspect JSON output.
	out.Reset()
	errOut.Reset()
	if err := runVerifyRefs(verifyRefsOptions{Target: dir, Write: true, JSON: true}, &out, &errOut, stubVerifyRenderer{w: 160, h: 100}); err != nil {
		t.Fatalf("runVerifyRefs --write: %v", err)
	}
	var rep verifyRefsReport
	if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
		t.Fatalf("parse JSON report: %v\n%s", err, out.String())
	}
	if !rep.OK || len(rep.Results) != 2 {
		t.Fatalf("unexpected write report: %+v", rep)
	}

	// Check via full Cobra execute() (offline hash check needs no renderer).
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"verify", "refs", dir}, &out, &errOut); code != 0 {
		t.Fatalf("expected exit 0 on clean check, got %d (%s / %s)", code, out.String(), errOut.String())
	}
	if !strings.Contains(out.String(), "OK    hero (light)") || !strings.Contains(out.String(), "OK    hero (dark)") {
		t.Fatalf("unexpected stdout:\n%s", out.String())
	}

	// Tamper with one PNG and verify CLI exits non-zero with a clear diagnostic.
	if err := os.WriteFile(filepath.Join(dir, "hero.light.ref.png"), []byte("not-the-original-png"), 0o644); err != nil {
		t.Fatal(err)
	}
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"verify", "refs", dir}, &out, &errOut); code != 1 {
		t.Fatalf("expected exit 1 on tampered PNG, got %d (%s)", code, errOut.String())
	}
	if !strings.Contains(out.String(), "FAIL  hero (light)") || !strings.Contains(out.String(), "edited on disk") {
		t.Fatalf("expected tampered PNG diagnostic, got:\n%s", out.String())
	}
}

type stubVerifyCapturer struct {
	w, h int
	col  color.RGBA
}

func (s stubVerifyCapturer) Capture(_ context.Context, target, outDir string) (verify.CaptureIndex, error) {
	manifests, err := verify.LoadManifests(target)
	if err != nil {
		return verify.CaptureIndex{}, err
	}
	if err := os.MkdirAll(outDir, 0o750); err != nil {
		return verify.CaptureIndex{}, err
	}
	idx := verify.CaptureIndex{SchemaVersion: verify.SchemaVersion, OutDir: outDir}
	for _, lm := range manifests {
		m := lm.Manifest
		img := image.NewRGBA(image.Rect(0, 0, s.w, s.h))
		for y := range s.h {
			for x := range s.w {
				img.SetRGBA(x, y, s.col)
			}
		}
		var buf bytes.Buffer
		_ = png.Encode(&buf, img)
		p := filepath.Join(outDir, m.Screen+"."+m.Mode+".capture.png")
		if err := os.WriteFile(p, buf.Bytes(), 0o600); err != nil {
			return verify.CaptureIndex{}, err
		}
		idx.Captures = append(idx.Captures, verify.CaptureEntry{
			Screen:      m.Screen,
			Mode:        m.Mode,
			Scenario:    m.Screen,
			CapturePath: p,
			PNGHash:     verify.BytesHash(buf.Bytes()),
			Width:       s.w,
			Height:      s.h,
		})
	}
	return idx, nil
}

func TestVerifyRunCLIEndToEnd(t *testing.T) {
	dir := t.TempDir()
	doc := core.CreateDocument("Verify CLI", "verify-cli")
	applied, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero", "x", 0.0, "y", 0.0, "width", 160.0, "height", 100.0, "fill", "#ffffff", "visible", true,
		)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "board.paprika.json"), []byte(jsonv.Stringify(applied.Doc, "  ")), 0o644); err != nil {
		t.Fatal(err)
	}
	m := verify.Manifest{
		SchemaVersion: verify.SchemaVersion,
		Screen:        "hero",
		Mode:          "light",
		Board:         "board.paprika.json",
		FrameID:       "hero",
		Width:         160,
		Height:        100,
	}
	if err := verify.SaveManifest(filepath.Join(dir, "hero.light.manifest.json"), m); err != nil {
		t.Fatal(err)
	}

	var out, errOut bytes.Buffer
	outDir := filepath.Join(t.TempDir(), "out")
	err = runVerify(verifyRunOptions{Target: dir, OutDir: outDir, JSON: true}, &out, &errOut,
		stubVerifyRenderer{w: 160, h: 100},
		stubVerifyCapturer{w: 160, h: 100, col: color.RGBA{R: 245, G: 245, B: 245, A: 255}},
	)
	if err != nil {
		t.Fatalf("runVerify expected pass, got %v", err)
	}
	var rep verify.Report
	if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
		t.Fatalf("decode report JSON: %v", err)
	}
	if !rep.OK || rep.Summary.Passed != 1 || rep.Screens[0].DiffPath == "" {
		t.Fatalf("unexpected CLI report: %+v", rep)
	}

	// Mismatched capture pixels fail runVerify cleanly.
	out.Reset()
	errOut.Reset()
	err = runVerify(verifyRunOptions{Target: dir, OutDir: filepath.Join(t.TempDir(), "fail")}, &out, &errOut,
		stubVerifyRenderer{w: 160, h: 100},
		stubVerifyCapturer{w: 160, h: 100, col: color.RGBA{R: 10, G: 10, B: 10, A: 255}},
	)
	if err == nil || !strings.Contains(err.Error(), "verificação visual reprovada") {
		t.Fatalf("expected failure error, got %v", err)
	}
	if !strings.Contains(out.String(), "FAIL  hero (light)") || !strings.Contains(out.String(), "[score/below_threshold]") {
		t.Fatalf("unexpected fail stdout:\n%s", out.String())
	}
}
