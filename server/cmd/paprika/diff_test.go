package main

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/versiondiff"
)

func writeSampleDoc(t *testing.T, path, fill string) {
	t.Helper()
	doc := core.CreateDocument("CI Board", "ci-board")
	applied, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero",
			"x", 0.0, "y", 0.0, "width", 120.0, "height", 80.0,
			"fill", "#ffffff", "visible", true,
		)),
		jsonv.NewObject("op", "create", "parentId", "hero", "node", jsonv.NewObject(
			"id", "cta", "type", "rect", "name", "CTA",
			"x", 20.0, "y", 20.0, "width", 80.0, "height", 40.0,
			"fill", fill, "visible", true,
		)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(jsonv.Stringify(applied.Doc, "  ")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDiffCLIFilesMode(t *testing.T) {
	dir := t.TempDir()
	basePath := filepath.Join(dir, "base.paprika.json")
	samePath := filepath.Join(dir, "same.paprika.json")
	changedPath := filepath.Join(dir, "changed.paprika.json")

	writeSampleDoc(t, basePath, "#1c91a1")
	writeSampleDoc(t, samePath, "#1c91a1")
	writeSampleDoc(t, changedPath, "#c4321f")

	// Usage error -> exit 2.
	var out, errOut bytes.Buffer
	if code := execute([]string{"diff"}, &out, &errOut); code != 2 {
		t.Fatalf("expected exit 2 on missing args, got %d (%s)", code, errOut.String())
	}

	// Identical files -> exit 0.
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", basePath, samePath, "--renderer", "pure-go"}, &out, &errOut); code != 0 {
		t.Fatalf("expected exit 0 for identical files, got %d (%s / %s)", code, out.String(), errOut.String())
	}
	if !strings.Contains(out.String(), "PASS  unchanged hero 100.00%") {
		t.Fatalf("unexpected stdout:\n%s", out.String())
	}

	// Visual regression -> exit 1 + JSON + artifacts + markdown.
	outDir := filepath.Join(dir, "artifacts")
	mdPath := filepath.Join(dir, "step-summary.md")
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", basePath, changedPath, "--renderer", "pure-go", "--out", outDir, "--markdown", mdPath, "--json"}, &out, &errOut); code != 1 {
		t.Fatalf("expected exit 1 on visual regression, got %d (%s / %s)", code, out.String(), errOut.String())
	}
	var rep versiondiff.Report
	if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
		t.Fatalf("parse JSON output: %v\n%s", err, out.String())
	}
	if rep.OK || rep.Summary.Changed != 1 || rep.Summary.Failed != 1 {
		t.Fatalf("unexpected regression report: %+v", rep)
	}
	if _, err := os.Stat(filepath.Join(outDir, "hero.diff.png")); err != nil {
		t.Fatalf("expected hero.diff.png: %v", err)
	}
	mdBytes, err := os.ReadFile(mdPath)
	if err != nil {
		t.Fatalf("read markdown summary: %v", err)
	}
	if !strings.Contains(string(mdBytes), "Paprika Visual Diff — FAIL") {
		t.Fatalf("unexpected markdown:\n%s", string(mdBytes))
	}

	// Relaxed min-similarity allows small change -> exit 0.
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", basePath, changedPath, "--renderer", "pure-go", "--min-similarity", "0.5"}, &out, &errOut); code != 0 {
		t.Fatalf("expected exit 0 with relaxed threshold, got %d (%s / %s)", code, out.String(), errOut.String())
	}
}

func TestDiffCLIGitMode(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Fatalf("git not installed: %v", err)
	}
	repo := t.TempDir()
	runGit := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo}, args...)...)
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=Paprika Test",
			"GIT_AUTHOR_EMAIL=test@paprika.local",
			"GIT_COMMITTER_NAME=Paprika Test",
			"GIT_COMMITTER_EMAIL=test@paprika.local",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
		}
	}

	runGit("init")
	boardPath := filepath.Join(repo, "design", "landing.paprika.json")
	if err := os.MkdirAll(filepath.Dir(boardPath), 0o750); err != nil {
		t.Fatal(err)
	}
	writeSampleDoc(t, boardPath, "#1c91a1")
	runGit("add", "design/landing.paprika.json")
	runGit("commit", "-m", "v1")

	// Working tree matches HEAD -> exit 0.
	var out, errOut bytes.Buffer
	if code := execute([]string{"diff", "--git", "HEAD", boardPath, "--renderer", "pure-go"}, &out, &errOut); code != 0 {
		t.Fatalf("expected exit 0 vs HEAD, got %d (%s / %s)", code, out.String(), errOut.String())
	}

	// Modify working tree and diff against HEAD -> exit 1.
	writeSampleDoc(t, boardPath, "#c4321f")
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", "--git", "HEAD", boardPath, "--renderer", "pure-go", "--json"}, &out, &errOut); code != 1 {
		t.Fatalf("expected exit 1 vs HEAD after edit, got %d (%s / %s)", code, out.String(), errOut.String())
	}
	var rep versiondiff.Report
	if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
		t.Fatalf("parse git diff json: %v", err)
	}
	if rep.BaseLabel != "HEAD:design/landing.paprika.json" || rep.Summary.Changed != 1 {
		t.Fatalf("unexpected git diff report: %+v", rep)
	}

	// Commit v2 and compare HEAD~1..HEAD -> exit 1.
	runGit("add", "design/landing.paprika.json")
	runGit("commit", "-m", "v2")
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", "--git", "HEAD~1..HEAD", boardPath, "--renderer", "pure-go"}, &out, &errOut); code != 1 {
		t.Fatalf("expected exit 1 for HEAD~1..HEAD, got %d (%s / %s)", code, out.String(), errOut.String())
	}
}

func TestDiffCLIDBHistoryMode(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "history.db")
	st, err := server.OpenStore(dbPath, server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	docID := st.Doc().Str("id")
	if _, err := st.Apply([]any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero",
			"x", 0.0, "y", 0.0, "width", 120.0, "height", 80.0,
			"fill", "#1c91a1", "visible", true,
		)),
	}, "user", "create hero"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Apply([]any{
		jsonv.NewObject("op", "update", "id", "hero", "props", jsonv.NewObject("fill", "#c4321f")),
	}, "user", "recolor hero"); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	var out, errOut bytes.Buffer
	if code := execute([]string{"diff", "--db", dbPath, "--doc", docID, "--from", "-1", "--renderer", "pure-go", "--json"}, &out, &errOut); code != 1 {
		t.Fatalf("expected exit 1 comparing --from -1, got %d (%s / %s)", code, out.String(), errOut.String())
	}
	var rep versiondiff.Report
	if err := json.Unmarshal(out.Bytes(), &rep); err != nil {
		t.Fatalf("parse db history json: %v", err)
	}
	if rep.Summary.Changed != 1 || !strings.HasPrefix(rep.BaseLabel, docID+"@step ") {
		t.Fatalf("unexpected history diff report: %+v", rep)
	}

	// Comparing current to current passes with exit 0.
	out.Reset()
	errOut.Reset()
	if code := execute([]string{"diff", "--db", dbPath, "--doc", docID, "--from", "current", "--to", "current", "--renderer", "pure-go"}, &out, &errOut); code != 0 {
		t.Fatalf("expected exit 0 comparing current to current, got %d (%s / %s)", code, out.String(), errOut.String())
	}
}
