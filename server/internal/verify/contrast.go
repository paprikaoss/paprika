package verify

import (
	"fmt"
	"image/color"
	"math"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

// ContrastResult records a single WCAG 2.1 contrast evaluation for a screen.
type ContrastResult struct {
	Name       string           `json:"name"`
	NodeID     string           `json:"nodeId,omitempty"`
	Foreground string           `json:"foreground"`
	Background string           `json:"background"`
	Ratio      float64          `json:"ratio"`
	Required   float64          `json:"required"`
	Large      bool             `json:"large"`
	Level      visualdiff.Level `json:"level"`
	OK         bool             `json:"ok"`
	Error      string           `json:"error,omitempty"`
}

func resolveColorInMode(doc *core.Document, raw any, mode string) (string, color.Color, bool) {
	resolved := strings.TrimSpace(fmt.Sprint(core.ResolveValue(doc, raw, mode)))
	if resolved == "" || resolved == "<nil>" || resolved == "none" || resolved == "transparent" {
		return "", nil, false
	}
	if c, err := visualdiff.ParseHex(resolved); err == nil {
		return resolved, c, true
	}
	if rgba, ok := core.ParseColor(resolved); ok {
		clamp255 := func(v float64) uint8 { return uint8(math.Round(max(0, min(255, v)))) }
		return resolved, color.NRGBA{
			R: clamp255(rgba.R),
			G: clamp255(rgba.G),
			B: clamp255(rgba.B),
			A: uint8(math.Round(max(0, min(1, rgba.A)) * 255)),
		}, true
	}
	return resolved, nil, false
}

func isOpaque(c color.Color) bool {
	_, _, _, a := c.RGBA()
	return a >= 0xff00
}

func compositeColors(fg, bg color.Color) color.RGBA {
	fr, fgC, fb, fa := fg.RGBA()
	br, bgC, bb, _ := bg.RGBA()
	a := float64(fa) / 65535.0
	blend := func(fc, bc uint32) uint8 {
		v := (float64(fc)/65535.0)*a + (float64(bc)/65535.0)*(1-a)
		return uint8(math.Round(max(0, min(1, v)) * 255))
	}
	return color.RGBA{R: blend(fr, br), G: blend(fgC, bgC), B: blend(fb, bb), A: 255}
}

// AuditContrast evaluates both explicit manifest Contrast checks and every visible text node
// inside frameID in the requested theme mode against WCAG 2.1 thresholds.
func AuditContrast(doc *core.Document, m Manifest) []ContrastResult {
	var out []ContrastResult
	if doc == nil {
		return out
	}

	// 1. Explicit manifest contrast pairs.
	for _, chk := range m.Contrast {
		lvl := chk.Level
		if lvl == "" {
			lvl = visualdiff.LevelAA
		}
		fgStr, fgCol, okFg := resolveColorInMode(doc, chk.Foreground, m.Mode)
		bgStr, bgCol, okBg := resolveColorInMode(doc, chk.Background, m.Mode)
		if !okFg || !okBg {
			out = append(out, ContrastResult{
				Name:       chk.Name,
				Foreground: chk.Foreground,
				Background: chk.Background,
				Large:      chk.Large,
				Level:      lvl,
				OK:         false,
				Error:      fmt.Sprintf("could not parse colors foreground=%q background=%q", chk.Foreground, chk.Background),
			})
			continue
		}
		ratio, req, ok := visualdiff.MeetsContrast(fgCol, bgCol, chk.Large, lvl)
		out = append(out, ContrastResult{
			Name:       chk.Name,
			Foreground: fgStr,
			Background: bgStr,
			Ratio:      math.Round(ratio*100) / 100,
			Required:   req,
			Large:      chk.Large,
			Level:      lvl,
			OK:         ok,
		})
	}

	// 2. Automatic WCAG AA check over every visible text node inside frameID.
	root := core.GetNode(doc, m.FrameID)
	if root == nil {
		return out
	}
	defaultBgHex := "#ffffff"
	defaultBgCol := color.Color(color.RGBA{R: 255, G: 255, B: 255, A: 255})
	if m.Mode == "dark" {
		defaultBgHex = "#14161f"
		defaultBgCol = color.RGBA{R: 20, G: 22, B: 31, A: 255}
	}

	var walk func(n *core.Node, bgHex string, bgCol color.Color)
	walk = func(n *core.Node, bgHex string, bgCol color.Color) {
		if n == nil || !n.Bool("visible") {
			return
		}
		curBgHex, curBgCol := bgHex, bgCol
		if fillRaw, ok := n.Get("fill"); ok && n.Str("type") != "text" {
			if fHex, fCol, okFill := resolveColorInMode(doc, fillRaw, m.Mode); okFill {
				if isOpaque(fCol) {
					curBgHex, curBgCol = fHex, fCol
				} else {
					comp := compositeColors(fCol, bgCol)
					curBgHex = fmt.Sprintf("#%02x%02x%02x", comp.R, comp.G, comp.B)
					curBgCol = comp
				}
			}
		}

		if n.Str("type") == "text" && strings.TrimSpace(n.Str("text")) != "" {
			if colRaw, ok := n.Get("color"); ok {
				if fgHex, fgCol, okFg := resolveColorInMode(doc, colRaw, m.Mode); okFg {
					size := 16.0
					if fsRaw, ok := n.Get("fontSize"); ok {
						if v, okNum := core.ResolveValue(doc, fsRaw, m.Mode).(float64); okNum && v > 0 {
							size = v
						}
					}
					weight := 400.0
					if fwRaw, ok := n.Get("fontWeight"); ok {
						weight = core.ResolvedFontWeight(doc, fwRaw, m.Mode)
					}
					large := size >= 24 || (size >= 18 && weight >= 700)
					ratio, req, okC := visualdiff.MeetsContrast(fgCol, curBgCol, large, visualdiff.LevelAA)
					label := n.Str("name")
					if label == "" {
						label = n.Str("id")
					}
					out = append(out, ContrastResult{
						Name:       label,
						NodeID:     n.Str("id"),
						Foreground: fgHex,
						Background: curBgHex,
						Ratio:      math.Round(ratio*100) / 100,
						Required:   req,
						Large:      large,
						Level:      visualdiff.LevelAA,
						OK:         okC,
					})
				}
			}
		}

		for _, childID := range n.Strings("children") {
			walk(core.GetNode(doc, childID), curBgHex, curBgCol)
		}
	}
	walk(root, defaultBgHex, defaultBgCol)
	return out
}
