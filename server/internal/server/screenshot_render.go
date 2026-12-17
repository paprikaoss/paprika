package server

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/render"
	"github.com/paprikaoss/paprika/server/internal/render/renderv1"
)

const sidecarPainter = "paprika-render"

type painterNoter interface {
	PainterNotes(doc *core.Document, rootID, mode string, wasm bool) (painter string, notes []string)
}

func (c *Chrome) sidecar() *render.Client {
	return c.Render
}

func (c *Chrome) sidecarFor(_ *core.Document, _, _ string) *render.Client {
	return c.Render
}

func (c *Chrome) shapeFonts(ctx context.Context) *shapeFonts {
	if c.Shapes == nil {
		return nil
	}
	return newShapeFonts(ctx, c.Shapes)
}

func (c *Chrome) shapeFontsFor(ctx context.Context, doc *core.Document) *shapeFonts {
	return newShapeFontsForDoc(ctx, c.Shapes, doc)
}

func (c *Chrome) FontData(id string) []byte {
	if c.Shapes != nil {
		if f := c.Shapes.ByID(id); f != nil {
			return f.Data
		}
	}
	if raw := workspaceFontBytes(id); raw != nil {
		return raw
	}
	for _, w := range []int{400, 600, 700} {
		if f := interFont(w); f != nil && f.ID == id {
			return f.Data
		}
	}
	return nil
}

type sidecarScene struct {
	list              core.DisplayList
	x, y, w, h        float64
	transparent       bool
	background        []float32
	backgroundDropped bool
	opts              core.DisplayListOptions
	roots             []string
	boxes             map[string]core.LayoutBox
	doc               *core.Document
	fonts             *shapeFonts
}

func buildSidecarScene(doc *core.Document, rootID string, sf *shapeFonts) (*sidecarScene, error) {
	s, _, err := buildSidecarSceneAt(doc, rootID, sf, 0)
	return s, err
}

func buildSidecarSceneAt(doc *core.Document, rootID string, sf *shapeFonts, scale float64) (*sidecarScene, float64, error) {
	pageID := ""
	var roots []string
	var page *core.Node
	if rootID != "" {
		n := core.GetNode(doc, rootID)
		if n == nil {
			return nil, 0, fmt.Errorf(`node "%s" does not exist`, rootID)
		}
		if n.Str("type") == "page" {
			page, pageID = n, rootID
		} else {
			roots = []string{rootID}
		}
	} else if page = core.FirstPage(doc); page != nil {
		pageID = page.Str("id")
	}
	if roots == nil {
		var err error
		if roots, err = core.PageRoots(doc, pageID); err != nil {
			return nil, 0, err
		}
	}
	layoutRoot := rootID
	if layoutRoot == "" {
		layoutRoot = pageID
	}
	var layoutFonts core.FontSet
	if sf != nil {
		layoutFonts = sf
	}
	boxes, err := core.Layout(doc, core.LayoutOptions{RootID: layoutRoot, Fonts: layoutFonts})
	if err != nil {
		return nil, 0, err
	}
	s := &sidecarScene{opts: core.DisplayListOptions{Standalone: true}, roots: roots, boxes: boxes, doc: doc, fonts: sf}
	if sf != nil {
		s.opts.Fonts = sf
	}
	minX, minY, maxX, maxY := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, id := range roots {
		b, ok := boxes[id]
		if !ok {
			continue
		}
		minX, minY = math.Min(minX, b.X), math.Min(minY, b.Y)
		maxX, maxY = math.Max(maxX, b.X+b.Width), math.Max(maxY, b.Y+b.Height)
	}
	if math.IsInf(minX, 1) {
		minX, minY, maxX, maxY = 0, 0, 800, 600
	}
	s.x, s.y = minX, minY
	s.w, s.h = math.Max(1, math.Ceil(maxX-minX)), math.Max(1, math.Ceil(maxY-minY))
	s.transparent = rootID != "" && page == nil
	if !s.transparent {
		s.background = []float32{1, 1, 1, 1}
		if page != nil {
			fill, has := page.Get("fill")
			c, ok := core.SolidColor(doc, fill, has, page.Str("mode"))
			switch {
			case core.PageGradientPaintable(doc, page):
				s.opts.Backdrop, s.opts.BackdropBox = page, core.LayoutBox{X: s.x, Y: s.y, Width: s.w, Height: s.h}
			case page.Obj("gradient") != nil || (has && !ok):
				s.backgroundDropped = true
			case has:
				s.background = []float32{float32(c[0]), float32(c[1]), float32(c[2]), float32(c[3])}
			}
		}
	}
	if scale > 0 {
		scale = math.Max(0.1, math.Min(scale, math.Min(maxSide/s.w, maxSide/s.h)))
		s.opts.DeviceScale = scale
	}
	s.list = core.BuildDisplayListFrom(doc, boxes, roots, s.opts)
	return s, scale, nil
}

func (c *Chrome) renderSidecar(ctx context.Context, client *render.Client, doc *core.Document, rootID string, scale float64, mode string) ([]byte, int, int, float64, error) {
	doc = docForMode(doc, rootID, mode)
	if scale == 0 {
		scale = 1
	}
	s, scale, err := buildSidecarSceneAt(doc, rootID, c.shapeFontsFor(ctx, doc), scale)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	pw, ph := max(1, int(math.Round(s.w*scale))), max(1, int(math.Round(s.h*scale)))
	res, err := client.Render(ctx, &renderv1.RenderRequest{
		Items:      s.list.Data,
		Paths:      s.list.Paths,
		Texts:      s.list.Texts,
		Gradients:  s.list.Gradients,
		Images:     sidecarImages(doc, s.list.Images),
		Width:      uint32(pw),
		Height:     uint32(ph),
		Tx:         -s.x * scale,
		Ty:         -s.y * scale,
		Zoom:       scale,
		Background: s.background,
		Format:     renderv1.Format_FORMAT_PNG,
		Fonts:      s.list.Fonts,
	})
	if err != nil {
		return nil, 0, 0, 0, fmt.Errorf("screenshot falhou (%s): %w", sidecarPainter, err)
	}
	return res.Data, pw, ph, scale, nil
}

func (c *Chrome) PainterNotes(doc *core.Document, rootID, mode string, wasm bool) (string, []string) {
	if (wasm && c.sidecar() == nil) || c.sidecarFor(doc, rootID, mode) == nil {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	modDoc := docForMode(doc, rootID, mode)
	s, err := buildSidecarScene(modDoc, rootID, c.shapeFontsFor(ctx, modDoc))
	if err != nil {
		return sidecarPainter, nil
	}
	return sidecarPainter, s.notes()
}

func (s *sidecarScene) notes() []string {
	var notes []string
	if s.backgroundDropped {
		notes = append(notes, "page background is not a solid color or a gradient of sRGB colors: drawn white")
	}
	reasons := map[string][]string{}
	var colorless []string
	var walk func(id string)
	walk = func(id string) {
		n := core.GetNode(s.doc, id)
		if n == nil || !n.Bool("visible") {
			return
		}
		t := n.Str("type")
		if t == "image" && s.list.Painted[id] {
			if _, err := sidecarImage(core.ResolveAsset(s.doc, n.Str("src"))); err != nil {
				reasons["image-decode"] = append(reasons["image-decode"], id)
			}
		}
		if t == "sprite" && s.list.Painted[id] {
			if _, err := spritePixels(s.doc, core.SpriteImageSrc(id, 0)); err != nil {
				reasons["image-decode"] = append(reasons["image-decode"], id)
			}
		}
		if s.list.Painted[id] && core.ColorEffectsDropped(n) {
			colorless = append(colorless, id)
		}
		if t != "group" && t != "page" && !s.list.Painted[id] {
			if _, placed := s.boxes[id]; placed && drawsSomething(n) {
				why := "outside its clip"
				var fs core.FontSet
				if s.fonts != nil {
					fs = s.fonts
				}
				if r := core.StandaloneRuleWith(s.doc, n, fs); r != nil {
					why = r.ID
				}
				reasons[why] = append(reasons[why], id)
			}
		}
		if t == "sprite" {
			return
		}
		for _, c := range n.Strings("children") {
			walk(c)
		}
	}
	for _, id := range s.roots {
		walk(id)
	}
	notes = append(notes, s.fonts.notes()...)
	if len(s.list.Missing) > 0 {
		notes = append(notes, fmt.Sprintf("some characters have no glyph in the node's font or the fallback fonts and are drawn as empty boxes in %s", listIDs(s.list.Missing)))
	}
	if len(colorless) > 0 {
		notes = append(notes, fmt.Sprintf("color filters (saturate, grayscale, brightness, sepia, invert, hue-rotate) are drawn without their effect on %s; blur is kept", listIDs(colorless)))
	}
	if len(reasons) == 0 {
		return notes
	}
	keys := make([]string, 0, len(reasons))
	total := 0
	for k, ids := range reasons {
		keys = append(keys, k)
		total += len(ids)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+": "+listIDs(reasons[k]))
	}
	count := fmt.Sprintf("%d nodes are", total)
	if total == 1 {
		count = "1 node is"
	}
	return append(notes, fmt.Sprintf("drawn by %s; %s not drawn yet (%s)", sidecarPainter, count, strings.Join(parts, "; ")))
}

func listIDs(ids []string) string {
	shown := ids
	if len(shown) > 3 {
		shown = shown[:3]
	}
	p := strings.Join(shown, ", ")
	if len(ids) > len(shown) {
		p += fmt.Sprintf(" and %d more", len(ids)-len(shown))
	}
	return p
}

func drawsSomething(n *core.Node) bool {
	switch n.Str("type") {
	case "frame", "rect", "ellipse":
		return n.Has("fill") || n.Obj("stroke") != nil || n.Has("shadow") || n.Obj("gradient") != nil || n.Obj("outline") != nil
	case "text":
		return n.Str("text") != ""
	}
	return true
}
