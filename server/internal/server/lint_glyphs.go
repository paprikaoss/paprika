package server

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
)

const glyphLintTimeout = 5 * time.Second

type fontSourceProvider interface {
	FontSource() *fonts.Source
}

func fontSourceOf(shot Screenshotter) *fonts.Source {
	if p, ok := shot.(fontSourceProvider); ok {
		return p.FontSource()
	}
	return nil
}

func concreteFontFamilies(stack string) []string {
	var out []string
	for part := range strings.SplitSeq(stack, ",") {
		name := strings.TrimSpace(part)
		name = strings.Trim(name, `"'`)
		if name == "" {
			continue
		}
		switch strings.ToLower(name) {
		case "sans-serif", "serif", "monospace", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "cursive", "fantasy", "emoji", "math", "fangsong":
			continue
		}
		out = append(out, name)
	}
	return out
}

func isIgnorableGlyphRune(r rune) bool {
	if unicode.IsSpace(r) || unicode.IsControl(r) {
		return true
	}
	switch r {
	case '\u00AD', '\u200B', '\u200C', '\u200D', '\uFE0E', '\uFE0F', '\uFEFF':
		return true
	}
	return false
}

func collectLintScopeIDs(doc *core.Document, roots []string) []string {
	if len(roots) == 0 {
		return core.Nodes(doc).Keys()
	}
	seen := make(map[string]bool)
	var out []string
	var walk func(id string)
	walk = func(id string) {
		if seen[id] {
			return
		}
		n := core.GetNode(doc, id)
		if n == nil {
			return
		}
		seen[id] = true
		out = append(out, id)
		if core.IsContainer(n.Str("type")) {
			for _, cid := range n.Strings("children") {
				walk(cid)
			}
		}
	}
	for _, r := range roots {
		walk(r)
	}
	return out
}

func nodeVisibleInTree(doc *core.Document, n *core.Node) bool {
	for cur := n; cur != nil; {
		if cur.Has("visible") && !cur.Bool("visible") {
			return false
		}
		pid, ok := core.ParentID(cur)
		if !ok || pid == "" {
			break
		}
		cur = core.GetNode(doc, pid)
	}
	return true
}

func missingGlyphLint(ctx context.Context, doc *core.Document, roots []string, src *fonts.Source) []core.LintIssue {
	if ctx == nil {
		ctx = context.Background()
	}
	lctx, cancel := context.WithTimeout(ctx, glyphLintTimeout)
	defer cancel()
	sf := newShapeFontsForDoc(lctx, src, doc)
	if sf == nil {
		sf = &shapeFonts{ctx: lctx, faces: map[string]*core.ShapeFace{}, failed: map[string]error{}}
	}
	return missingGlyphLintWith(doc, roots, sf)
}

func missingGlyphLintWith(doc *core.Document, roots []string, sf core.FontSet) []core.LintIssue {
	if sf == nil {
		s := newShapeFontsForDoc(context.Background(), nil, doc)
		if s == nil {
			s = &shapeFonts{ctx: context.Background(), faces: map[string]*core.ShapeFace{}, failed: map[string]error{}}
		}
		sf = s
	}

	ids := collectLintScopeIDs(doc, roots)
	var issues []core.LintIssue
	for _, id := range ids {
		n := core.GetNode(doc, id)
		if n == nil {
			continue
		}
		typ := n.Str("type")
		if typ != "text" && typ != "shape" {
			continue
		}
		txt := n.Str("text")
		if txt == "" {
			continue
		}
		if !nodeVisibleInTree(doc, n) {
			continue
		}
		if slices.Contains(n.Strings("lintIgnore"), "missing-glyph") {
			continue
		}

		mode := core.ModeOf(doc, n)
		ffRaw, _ := n.Get("fontFamily")
		stack := core.ResolvedFontFamily(doc, ffRaw, mode)
		families := concreteFontFamilies(stack)
		displayFamily := "Inter"
		if len(families) > 0 {
			displayFamily = families[0]
		} else {
			families = []string{"Inter"}
		}

		fwRaw, _ := n.Get("fontWeight")
		weight := int(core.ResolvedFontWeight(doc, fwRaw, mode))
		italic := n.Bool("italic")

		var faces []*core.ShapeFace
		for _, fam := range families {
			if face := sf.Face(fam, weight, italic); face != nil {
				faces = append(faces, face)
			}
		}
		if len(faces) == 0 {
			continue
		}

		seenMissing := map[rune]bool{}
		var missing []rune
		for _, r := range txt {
			if isIgnorableGlyphRune(r) || seenMissing[r] {
				continue
			}
			covered := false
			for _, face := range faces {
				if _, ok := face.Face.NominalGlyph(r); ok {
					covered = true
					break
				}
			}
			if !covered {
				seenMissing[r] = true
				missing = append(missing, r)
			}
		}
		if len(missing) == 0 {
			continue
		}

		limit := min(len(missing), 4)
		parts := make([]string, limit)
		for i := range limit {
			r := missing[i]
			parts[i] = fmt.Sprintf(`"%c" (U+%04X)`, r, r)
		}
		listed := strings.Join(parts, ", ")
		if len(missing) > limit {
			listed += fmt.Sprintf(" (+%d more)", len(missing)-limit)
		}
		issues = append(issues, core.LintIssue{
			Rule:     "missing-glyph",
			Severity: "warning",
			NodeID:   id,
			Message:  fmt.Sprintf(`font "%s" is missing glyph(s) for %s; replace the character, use a vector path, or pick a font that covers it`, displayFamily, listed),
		})
	}
	return issues
}
