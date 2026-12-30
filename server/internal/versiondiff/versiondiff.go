// Package versiondiff renders and compares two Paprika document versions
// frame-by-frame for CI visual regression checks without requiring a browser.
package versiondiff

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

const (
	SchemaVersion = 1

	// DefaultPixelThreshold matches pixelmatch's 0.1 sensitivity on visualdiff's
	// squared YIQ scale (0.005 * 255^2 ≈ 325), catching real color/token regressions
	// while ignoring sub-pixel rounding noise.
	DefaultPixelThreshold = 0.005

	StatusUnchanged Status = "unchanged"
	StatusChanged   Status = "changed"
	StatusAdded     Status = "added"
	StatusRemoved   Status = "removed"
)

type Status string

// Renderer renders a single root node (or page) of a Paprika document into a PNG.
type Renderer interface {
	ScreenshotMode(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) ([]byte, int, int, error)
}

// PureGoRenderer renders frames with the pure-Go SVG rasterizer so CI environments
// without the paprika-render sidecar can still run deterministic visual diffs.
type PureGoRenderer struct{}

func (PureGoRenderer) ScreenshotMode(_ context.Context, doc *core.Document, rootID string, scale float64, mode string) ([]byte, int, int, error) {
	if scale <= 0 {
		scale = 1
	}
	d := applyMode(doc, rootID, mode)
	res, err := export.Export(d, rootID, export.FormatPNG, scale)
	if err != nil {
		return nil, 0, 0, err
	}
	return res.Data, res.Width, res.Height, nil
}

// Target identifies a drawable root node (frame/group/page/etc.) to compare across versions.
type Target struct {
	RootID   string
	Name     string
	PageID   string
	PageName string
	InBase   bool
	InHead   bool
}

type Dimensions struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

type Entry struct {
	RootID       string      `json:"rootId"`
	Name         string      `json:"name"`
	PageID       string      `json:"pageId,omitempty"`
	PageName     string      `json:"pageName,omitempty"`
	Mode         string      `json:"mode,omitempty"`
	Status       Status      `json:"status"`
	OK           bool        `json:"ok"`
	Similarity   float64     `json:"similarity"`
	DiffPixels   int         `json:"diffPixels"`
	AntiAliased  int         `json:"antiAliased"`
	SizeMismatch int         `json:"sizeMismatch"`
	MaxDelta     float64     `json:"maxDelta"`
	Width        int         `json:"width,omitempty"`
	Height       int         `json:"height,omitempty"`
	BaseSize     *Dimensions `json:"baseSize,omitempty"`
	HeadSize     *Dimensions `json:"headSize,omitempty"`
	BasePath     string      `json:"basePath,omitempty"`
	HeadPath     string      `json:"headPath,omitempty"`
	DiffPath     string      `json:"diffPath,omitempty"`
	DurationMs   int64       `json:"durationMs"`
}

type Summary struct {
	Total             int     `json:"total"`
	Passed            int     `json:"passed"`
	Failed            int     `json:"failed"`
	Unchanged         int     `json:"unchanged"`
	Changed           int     `json:"changed"`
	Added             int     `json:"added"`
	Removed           int     `json:"removed"`
	MinSimilaritySeen float64 `json:"minSimilaritySeen"`
}

type Report struct {
	SchemaVersion  int     `json:"schemaVersion"`
	OK             bool    `json:"ok"`
	BaseLabel      string  `json:"baseLabel"`
	HeadLabel      string  `json:"headLabel"`
	Renderer       string  `json:"renderer"`
	Scale          float64 `json:"scale"`
	MinSimilarity  float64 `json:"minSimilarity"`
	PixelThreshold float64 `json:"pixelThreshold"`
	Summary        Summary `json:"summary"`
	Entries        []Entry `json:"entries"`
	ReportPath     string  `json:"reportPath,omitempty"`
	SummaryPath    string  `json:"summaryPath,omitempty"`
	DurationMs     int64   `json:"durationMs"`
}

type Options struct {
	Base                *core.Document
	Head                *core.Document
	BaseLabel           string
	HeadLabel           string
	Roots               []string
	Modes               []string
	Scale               float64
	MinSimilarity       float64
	PixelThreshold      float64
	IncludeAntiAliasing bool
	FailOnAddedRemoved  bool
	OutDir              string
	WriteAllImages      bool
	Renderer            Renderer
	RendererName        string
}

// ParseDocumentJSON parses and validates a .paprika.json document, stripping any
// optional top-level "cover" data URL that `paprika export` attaches.
func ParseDocumentJSON(raw []byte) (*core.Document, error) {
	v, err := jsonv.Parse(raw)
	if err != nil {
		return nil, err
	}
	if obj, ok := v.(*jsonv.Object); ok {
		obj.Delete("cover")
	}
	return core.ParseDocument(v)
}

// RewindDocument reconstructs an earlier version of doc purely in memory by
// applying inverse operations from the undo stack without mutating doc.
//
// Supported spec forms:
//   - "", "current", "head": returns a clone of doc ("current")
//   - "-N" (N > 0): rewinds N steps back from head
//   - "0" or "initial": rewinds all undo entries ("initial")
//   - "K" (K > 0): rewinds to the state immediately after history entry Ord == K
func RewindDocument(doc *core.Document, undo []core.HistoryEntry, spec string) (*core.Document, string, error) {
	if doc == nil {
		return nil, "", errors.New("versiondiff: document is required")
	}
	s := strings.TrimSpace(strings.ToLower(spec))
	if s == "" || s == "current" || s == "head" {
		return cloneDoc(doc), "current", nil
	}

	var stopIdx int
	var label string

	switch {
	case s == "0" || s == "initial":
		stopIdx = 0
		label = "initial"
	case strings.HasPrefix(s, "-"):
		n, err := strconv.Atoi(s[1:])
		if err != nil || n <= 0 {
			return nil, "", fmt.Errorf("invalid history spec %q: expected current, 0, -N, or a step id", spec)
		}
		if n > len(undo) {
			return nil, "", fmt.Errorf("cannot rewind %d steps: workspace only has %d history step(s)", n, len(undo))
		}
		stopIdx = len(undo) - n
		if stopIdx == 0 {
			label = "initial"
		} else {
			label = fmt.Sprintf("step %d", undo[stopIdx-1].Ord)
		}
	default:
		ord, err := strconv.ParseInt(s, 10, 64)
		if err != nil || ord < 0 {
			return nil, "", fmt.Errorf("invalid history spec %q: expected current, 0, -N, or a step id", spec)
		}
		found := -1
		for i, e := range undo {
			if e.Ord == ord {
				found = i + 1
				break
			}
		}
		if found < 0 {
			ords := make([]string, 0, len(undo))
			for _, e := range undo {
				ords = append(ords, strconv.FormatInt(e.Ord, 10))
			}
			if len(ords) == 0 {
				return nil, "", fmt.Errorf("history step %d not found (workspace has no undo steps)", ord)
			}
			return nil, "", fmt.Errorf("history step %d not found (available steps: %s)", ord, strings.Join(ords, ", "))
		}
		stopIdx = found
		label = fmt.Sprintf("step %d", ord)
	}

	cur := cloneDoc(doc)
	for i := len(undo) - 1; i >= stopIdx; i-- {
		if len(undo[i].Inverse) == 0 {
			continue
		}
		res, err := core.ApplyOps(cur, undo[i].Inverse)
		if err != nil {
			return nil, "", fmt.Errorf("rewind step %d (%s): %w", undo[i].Ord, undo[i].Label, err)
		}
		cur = res.Doc
	}
	return cur, label, nil
}

// DiscoverTargets enumerates drawable root nodes across base and head in a stable
// deterministic order. If filterRoots is non-empty, only those IDs are returned.
func DiscoverTargets(base, head *core.Document, filterRoots []string) ([]Target, error) {
	if base == nil || head == nil {
		return nil, errors.New("versiondiff: both base and head documents are required")
	}

	if len(filterRoots) > 0 {
		seen := map[string]bool{}
		out := make([]Target, 0, len(filterRoots))
		for _, id := range filterRoots {
			id = strings.TrimSpace(id)
			if id == "" || seen[id] {
				continue
			}
			seen[id] = true
			bn := core.GetNode(base, id)
			hn := core.GetNode(head, id)
			if bn == nil && hn == nil {
				return nil, fmt.Errorf("root %q does not exist in base or head document", id)
			}
			t := Target{RootID: id, InBase: bn != nil, InHead: hn != nil}
			fillTargetMeta(&t, base, head, bn, hn)
			out = append(out, t)
		}
		return out, nil
	}

	baseList := collectDrawableRoots(base)
	headList := collectDrawableRoots(head)
	headSet := map[string]Target{}
	for _, t := range headList {
		headSet[t.RootID] = t
	}
	seen := map[string]bool{}
	out := make([]Target, 0, len(baseList)+len(headList))
	for _, bt := range baseList {
		seen[bt.RootID] = true
		ht, inHead := headSet[bt.RootID]
		t := bt
		t.InBase = true
		t.InHead = inHead
		if inHead {
			if ht.Name != "" {
				t.Name = ht.Name
			}
			if ht.PageID != "" {
				t.PageID = ht.PageID
				t.PageName = ht.PageName
			}
		}
		out = append(out, t)
	}
	for _, ht := range headList {
		if seen[ht.RootID] {
			continue
		}
		t := ht
		t.InBase = false
		t.InHead = true
		out = append(out, t)
	}
	return out, nil
}

func collectDrawableRoots(doc *core.Document) []Target {
	var out []Target
	var pages []*core.Node
	for _, id := range doc.Strings("rootIds") {
		if n := core.GetNode(doc, id); n != nil && n.Str("type") == "page" {
			pages = append(pages, n)
		}
	}
	if len(pages) > 0 {
		for _, page := range pages {
			pid := page.Str("id")
			pname := page.Str("name")
			children := page.Strings("children")
			addedChild := false
			for _, cid := range children {
				n := core.GetNode(doc, cid)
				if n == nil || !n.Bool("visible") {
					continue
				}
				addedChild = true
				out = append(out, Target{
					RootID:   cid,
					Name:     nodeDisplayName(n, cid),
					PageID:   pid,
					PageName: pname,
				})
			}
			if !addedChild {
				out = append(out, Target{
					RootID:   pid,
					Name:     nodeDisplayName(page, pid),
					PageID:   pid,
					PageName: pname,
				})
			}
		}
		return out
	}

	for _, id := range doc.Strings("rootIds") {
		n := core.GetNode(doc, id)
		if n == nil || !n.Bool("visible") {
			continue
		}
		out = append(out, Target{
			RootID: id,
			Name:   nodeDisplayName(n, id),
		})
	}
	return out
}

func fillTargetMeta(t *Target, base, head *core.Document, bn, hn *core.Node) {
	pick := hn
	pickDoc := head
	if pick == nil {
		pick = bn
		pickDoc = base
	}
	t.Name = nodeDisplayName(pick, t.RootID)
	if pick.Str("type") == "page" {
		t.PageID = t.RootID
		t.PageName = pick.Str("name")
		return
	}
	if pid, ok := core.ParentID(pick); ok && pid != "" {
		if p := core.GetNode(pickDoc, pid); p != nil && p.Str("type") == "page" {
			t.PageID = pid
			t.PageName = p.Str("name")
		}
	}
}

func nodeDisplayName(n *core.Node, fallback string) string {
	if n != nil {
		if name := strings.TrimSpace(n.Str("name")); name != "" {
			return name
		}
	}
	return fallback
}

// Run renders and compares all discovered targets across base and head.
func Run(ctx context.Context, opts Options) (*Report, error) {
	started := time.Now()
	if opts.Base == nil || opts.Head == nil {
		return nil, errors.New("versiondiff: both base and head documents are required")
	}
	scale := opts.Scale
	if scale == 0 {
		scale = 1
	}
	if math.IsNaN(scale) || scale < 0.1 || scale > 4 {
		return nil, fmt.Errorf("versiondiff: scale %v must be between 0.1 and 4", scale)
	}
	minSim := opts.MinSimilarity
	if minSim == 0 {
		minSim = 1.0
	}
	if math.IsNaN(minSim) || minSim < 0 || minSim > 1 {
		return nil, fmt.Errorf("versiondiff: min-similarity %v must be between 0 and 1", minSim)
	}
	pixelThreshold := opts.PixelThreshold
	if pixelThreshold == 0 {
		pixelThreshold = DefaultPixelThreshold
	}
	if math.IsNaN(pixelThreshold) || pixelThreshold < 0 || pixelThreshold > 1 {
		return nil, fmt.Errorf("versiondiff: pixel-threshold %v must be between 0 and 1", pixelThreshold)
	}

	renderer := opts.Renderer
	rendererName := opts.RendererName
	if renderer == nil {
		renderer = PureGoRenderer{}
		if rendererName == "" {
			rendererName = "pure-go"
		}
	}
	if rendererName == "" {
		rendererName = "custom"
	}

	targets, err := DiscoverTargets(opts.Base, opts.Head, opts.Roots)
	if err != nil {
		return nil, err
	}

	modes := normalizeModes(opts.Modes)
	if opts.OutDir != "" {
		if err := os.MkdirAll(opts.OutDir, 0o750); err != nil {
			return nil, fmt.Errorf("versiondiff: create out dir: %w", err)
		}
	}

	baseLabel := opts.BaseLabel
	if baseLabel == "" {
		baseLabel = "base"
	}
	headLabel := opts.HeadLabel
	if headLabel == "" {
		headLabel = "head"
	}

	rep := &Report{
		SchemaVersion:  SchemaVersion,
		OK:             true,
		BaseLabel:      baseLabel,
		HeadLabel:      headLabel,
		Renderer:       rendererName,
		Scale:          scale,
		MinSimilarity:  minSim,
		PixelThreshold: pixelThreshold,
		Summary: Summary{
			MinSimilaritySeen: 1.0,
		},
		Entries: make([]Entry, 0, len(targets)*len(modes)),
	}

	usedSlugs := map[string]int{}
	for _, target := range targets {
		for _, mode := range modes {
			entry, err := compareTarget(ctx, renderer, opts, target, mode, scale, minSim, pixelThreshold, usedSlugs)
			if err != nil {
				return nil, err
			}
			rep.Entries = append(rep.Entries, entry)
			rep.Summary.Total++
			switch entry.Status {
			case StatusUnchanged:
				rep.Summary.Unchanged++
			case StatusChanged:
				rep.Summary.Changed++
			case StatusAdded:
				rep.Summary.Added++
			case StatusRemoved:
				rep.Summary.Removed++
			}
			if entry.OK {
				rep.Summary.Passed++
			} else {
				rep.Summary.Failed++
				rep.OK = false
			}
			if entry.Status == StatusUnchanged || entry.Status == StatusChanged {
				if entry.Similarity < rep.Summary.MinSimilaritySeen {
					rep.Summary.MinSimilaritySeen = entry.Similarity
				}
			}
		}
	}
	if rep.Summary.Unchanged+rep.Summary.Changed == 0 {
		rep.Summary.MinSimilaritySeen = 1.0
	}
	rep.DurationMs = time.Since(started).Milliseconds()

	if opts.OutDir != "" {
		summaryPath := filepath.Join(opts.OutDir, "summary.md")
		if err := os.WriteFile(summaryPath, []byte(FormatMarkdown(rep)), 0o644); err != nil {
			return nil, err
		}
		rep.SummaryPath = summaryPath

		reportPath := filepath.Join(opts.OutDir, "report.json")
		rep.ReportPath = reportPath
		data, err := json.MarshalIndent(rep, "", "  ")
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(reportPath, append(data, '\n'), 0o644); err != nil {
			return nil, err
		}
	}

	return rep, nil
}

func compareTarget(
	ctx context.Context,
	renderer Renderer,
	opts Options,
	target Target,
	mode string,
	scale, minSim, pixelThreshold float64,
	usedSlugs map[string]int,
) (Entry, error) {
	t0 := time.Now()
	e := Entry{
		RootID:   target.RootID,
		Name:     target.Name,
		PageID:   target.PageID,
		PageName: target.PageName,
		Mode:     mode,
	}

	slug := uniqueSlug(usedSlugs, target.RootID, mode)

	switch {
	case !target.InBase && target.InHead:
		pngHead, w, h, err := renderer.ScreenshotMode(ctx, opts.Head, target.RootID, scale, mode)
		if err != nil {
			return e, fmt.Errorf("render head %q: %w", target.RootID, err)
		}
		e.Status = StatusAdded
		e.OK = !opts.FailOnAddedRemoved
		e.Width, e.Height = w, h
		e.HeadSize = &Dimensions{Width: w, Height: h}
		if opts.OutDir != "" {
			rel := slug + ".head.png"
			if err := os.WriteFile(filepath.Join(opts.OutDir, rel), pngHead, 0o644); err != nil {
				return e, err
			}
			e.HeadPath = rel
		}
		e.DurationMs = time.Since(t0).Milliseconds()
		return e, nil

	case target.InBase && !target.InHead:
		pngBase, w, h, err := renderer.ScreenshotMode(ctx, opts.Base, target.RootID, scale, mode)
		if err != nil {
			return e, fmt.Errorf("render base %q: %w", target.RootID, err)
		}
		e.Status = StatusRemoved
		e.OK = !opts.FailOnAddedRemoved
		e.Width, e.Height = w, h
		e.BaseSize = &Dimensions{Width: w, Height: h}
		if opts.OutDir != "" {
			rel := slug + ".base.png"
			if err := os.WriteFile(filepath.Join(opts.OutDir, rel), pngBase, 0o644); err != nil {
				return e, err
			}
			e.BasePath = rel
		}
		e.DurationMs = time.Since(t0).Milliseconds()
		return e, nil
	}

	pngBase, bw, bh, err := renderer.ScreenshotMode(ctx, opts.Base, target.RootID, scale, mode)
	if err != nil {
		return e, fmt.Errorf("render base %q: %w", target.RootID, err)
	}
	pngHead, hw, hh, err := renderer.ScreenshotMode(ctx, opts.Head, target.RootID, scale, mode)
	if err != nil {
		return e, fmt.Errorf("render head %q: %w", target.RootID, err)
	}

	e.BaseSize = &Dimensions{Width: bw, Height: bh}
	e.HeadSize = &Dimensions{Width: hw, Height: hh}
	e.Width = max(bw, hw)
	e.Height = max(bh, hh)

	if bytes.Equal(pngBase, pngHead) {
		e.Status = StatusUnchanged
		e.Similarity = 1.0
		e.OK = true
		if opts.OutDir != "" && opts.WriteAllImages {
			if err := writePair(opts.OutDir, slug, pngBase, pngHead, &e); err != nil {
				return e, err
			}
		}
		e.DurationMs = time.Since(t0).Milliseconds()
		return e, nil
	}

	imgBase, err := decodePNG(pngBase)
	if err != nil {
		return e, fmt.Errorf("decode base PNG %q: %w", target.RootID, err)
	}
	imgHead, err := decodePNG(pngHead)
	if err != nil {
		return e, fmt.Errorf("decode head PNG %q: %w", target.RootID, err)
	}

	diffRes, err := visualdiff.Compare(imgBase, imgHead, &visualdiff.Options{
		Threshold:           pixelThreshold,
		IncludeAntiAliasing: opts.IncludeAntiAliasing,
		OmitDiff:            opts.OutDir == "",
	})
	if err != nil {
		return e, fmt.Errorf("compare %q: %w", target.RootID, err)
	}

	e.Width = diffRes.Width
	e.Height = diffRes.Height
	e.Similarity = diffRes.Similarity
	e.DiffPixels = diffRes.DiffPixels
	e.AntiAliased = diffRes.AntiAliased
	e.SizeMismatch = diffRes.SizeMismatch
	e.MaxDelta = diffRes.MaxDelta

	if diffRes.DiffPixels == 0 && diffRes.SizeMismatch == 0 {
		e.Status = StatusUnchanged
	} else {
		e.Status = StatusChanged
	}
	e.OK = e.Similarity >= minSim

	writeImages := opts.OutDir != "" && (opts.WriteAllImages || e.Status != StatusUnchanged || !e.OK)
	if writeImages {
		if err := writePair(opts.OutDir, slug, pngBase, pngHead, &e); err != nil {
			return e, err
		}
		if diffRes.Diff != nil {
			diffRel := slug + ".diff.png"
			var buf bytes.Buffer
			if err := diffRes.WriteDiffPNG(&buf); err != nil {
				return e, err
			}
			if err := os.WriteFile(filepath.Join(opts.OutDir, diffRel), buf.Bytes(), 0o644); err != nil {
				return e, err
			}
			e.DiffPath = diffRel
		}
	}

	e.DurationMs = time.Since(t0).Milliseconds()
	return e, nil
}

func writePair(outDir, slug string, pngBase, pngHead []byte, e *Entry) error {
	baseRel := slug + ".base.png"
	headRel := slug + ".head.png"
	if err := os.WriteFile(filepath.Join(outDir, baseRel), pngBase, 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(outDir, headRel), pngHead, 0o644); err != nil {
		return err
	}
	e.BasePath = baseRel
	e.HeadPath = headRel
	return nil
}

// FormatMarkdown renders a CI-ready Markdown summary suitable for GitHub Actions
// $GITHUB_STEP_SUMMARY or pull request comments.
func FormatMarkdown(r *Report) string {
	var b strings.Builder
	verdict := "PASS"
	if !r.OK {
		verdict = "FAIL"
	}
	fmt.Fprintf(&b, "## Paprika Visual Diff — %s\n\n", verdict)
	fmt.Fprintf(&b, "- **Base:** `%s` → **Head:** `%s`\n", r.BaseLabel, r.HeadLabel)
	fmt.Fprintf(&b, "- **Renderer:** `%s` · **Scale:** `%.2gx` · **Min similarity:** `%.2f%%`\n", r.Renderer, r.Scale, r.MinSimilarity*100)
	fmt.Fprintf(&b, "- **Summary:** %d/%d passed (%d unchanged, %d changed, %d added, %d removed)\n\n",
		r.Summary.Passed, r.Summary.Total, r.Summary.Unchanged, r.Summary.Changed, r.Summary.Added, r.Summary.Removed)

	if len(r.Entries) == 0 {
		b.WriteString("_No drawable frames found to compare._\n")
		return b.String()
	}

	b.WriteString("| Status | Target | Mode | Similarity | Diff px | Size | Artifact |\n")
	b.WriteString("|---|---|---|---:|---:|---|---|\n")
	for _, e := range r.Entries {
		state := "PASS"
		if !e.OK {
			state = "FAIL"
		}
		targetLabel := escapeMD(e.Name)
		if e.Name != e.RootID {
			targetLabel += fmt.Sprintf(" (`%s`)", escapeMD(e.RootID))
		}
		mode := e.Mode
		if mode == "" {
			mode = "default"
		}
		sim := "—"
		diffPx := "—"
		if e.Status == StatusUnchanged || e.Status == StatusChanged {
			sim = fmt.Sprintf("%.2f%%", e.Similarity*100)
			diffPx = strconv.Itoa(e.DiffPixels)
		}
		sizeStr := formatSize(e)
		artifact := e.DiffPath
		if artifact == "" {
			artifact = e.HeadPath
		}
		if artifact == "" {
			artifact = e.BasePath
		}
		if artifact == "" {
			artifact = "—"
		} else {
			artifact = fmt.Sprintf("`%s`", artifact)
		}
		fmt.Fprintf(&b, "| %s (%s) | %s | %s | %s | %s | %s | %s |\n",
			state, e.Status, targetLabel, escapeMD(mode), sim, diffPx, sizeStr, artifact)
	}
	return b.String()
}

func formatSize(e Entry) string {
	switch {
	case e.BaseSize != nil && e.HeadSize != nil && *e.BaseSize != *e.HeadSize:
		return fmt.Sprintf("%dx%d → %dx%d", e.BaseSize.Width, e.BaseSize.Height, e.HeadSize.Width, e.HeadSize.Height)
	case e.Width > 0 && e.Height > 0:
		return fmt.Sprintf("%dx%d", e.Width, e.Height)
	default:
		return "—"
	}
}

func escapeMD(s string) string {
	return strings.ReplaceAll(s, "|", "\\|")
}

func normalizeModes(modes []string) []string {
	var out []string
	for _, raw := range modes {
		for part := range strings.SplitSeq(raw, ",") {
			p := strings.TrimSpace(part)
			if p != "" && !slices.Contains(out, p) {
				out = append(out, p)
			}
		}
	}
	if len(out) == 0 {
		return []string{""}
	}
	return out
}

func uniqueSlug(used map[string]int, rootID, mode string) string {
	base := sanitizeSlug(rootID)
	if mode != "" {
		base += "." + sanitizeSlug(mode)
	}
	if count := used[base]; count > 0 {
		used[base] = count + 1
		return fmt.Sprintf("%s-%d", base, count+1)
	}
	used[base] = 1
	return base
}

func sanitizeSlug(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_':
			b.WriteRune(r)
		default:
			b.WriteByte('_')
		}
	}
	out := strings.Trim(b.String(), "_")
	if out == "" {
		return "root"
	}
	return out
}

func decodePNG(data []byte) (image.Image, error) {
	return png.Decode(bytes.NewReader(data))
}

func cloneDoc(doc *core.Document) *core.Document {
	cloned, ok := jsonv.Clone(doc).(*jsonv.Object)
	if !ok || cloned == nil {
		return doc
	}
	return cloned
}

func applyMode(doc *core.Document, rootID, mode string) *core.Document {
	if mode == "" || doc == nil {
		return doc
	}
	clone := cloneDoc(doc)
	if rootID != "" {
		if n := core.GetNode(clone, rootID); n != nil {
			for cur, depth := n, 0; cur != nil && depth < 1000; depth++ {
				if t := cur.Str("type"); t == "frame" || t == "page" {
					cur.Set("mode", mode)
					break
				}
				pid, ok := core.ParentID(cur)
				if !ok || pid == "" {
					break
				}
				cur = core.GetNode(clone, pid)
			}
		}
		return clone
	}
	if p := core.FirstPage(clone); p != nil {
		p.Set("mode", mode)
		return clone
	}
	for _, id := range clone.Strings("rootIds") {
		if n := core.GetNode(clone, id); n != nil && (n.Str("type") == "frame" || n.Str("type") == "page") {
			n.Set("mode", mode)
		}
	}
	return clone
}
