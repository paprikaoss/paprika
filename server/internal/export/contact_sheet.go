package export

import (
	"bytes"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"math"
	"regexp"
	"strconv"
	"strings"

	xdraw "golang.org/x/image/draw"
)

const (
	defaultSheetGap = 24
	defaultSheetBg  = "#f4f4f5"
	maxSheetSide    = 4096
)

type ContactTile struct {
	RootID string
	PNG    []byte
}

type ContactSheetItem struct {
	RootID string `json:"rootId"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

type ContactSheetResult struct {
	Result
	Items []ContactSheetItem
}

// ComposeContactSheet lays out rendered PNG tiles in a grid and encodes the
// composite image in the requested raster format. If the sheet would exceed
// 4096 px on either side, it scales down smoothly and emits a warning.
func ComposeContactSheet(tiles []ContactTile, columns int, gap int, bgColor string, format string) (ContactSheetResult, error) {
	if len(tiles) == 0 {
		return ContactSheetResult{}, fmt.Errorf("contact sheet requires at least one tile")
	}
	if gap < 0 {
		gap = 0
	}
	if bgColor == "" {
		bgColor = defaultSheetBg
	}
	bg, err := parseCoverBackground(bgColor)
	if err != nil {
		return ContactSheetResult{}, err
	}

	imgs := make([]image.Image, len(tiles))
	for i, tile := range tiles {
		img, derr := png.Decode(bytes.NewReader(tile.PNG))
		if derr != nil {
			return ContactSheetResult{}, fmt.Errorf("decode tile %q: %w", tile.RootID, derr)
		}
		imgs[i] = img
	}

	cols := columns
	if cols <= 0 {
		cols = int(math.Ceil(math.Sqrt(float64(len(tiles)))))
	}
	if cols > len(tiles) {
		cols = len(tiles)
	}
	rows := (len(tiles) + cols - 1) / cols

	colW := make([]int, cols)
	rowH := make([]int, rows)
	for i, img := range imgs {
		b := img.Bounds()
		c, r := i%cols, i/cols
		if b.Dx() > colW[c] {
			colW[c] = b.Dx()
		}
		if b.Dy() > rowH[r] {
			rowH[r] = b.Dy()
		}
	}

	pad := gap
	totalW := pad*2 + gap*(cols-1)
	for _, w := range colW {
		totalW += w
	}
	totalH := pad*2 + gap*(rows-1)
	for _, h := range rowH {
		totalH += h
	}
	if totalW < 1 {
		totalW = 1
	}
	if totalH < 1 {
		totalH = 1
	}

	colX := make([]int, cols)
	x := pad
	for c := range cols {
		colX[c] = x
		x += colW[c] + gap
	}
	rowY := make([]int, rows)
	y := pad
	for r := range rows {
		rowY[r] = y
		y += rowH[r] + gap
	}

	var warnings []string
	downscale := 1.0
	if totalW > maxSheetSide || totalH > maxSheetSide {
		downscale = math.Min(float64(maxSheetSide)/float64(totalW), float64(maxSheetSide)/float64(totalH))
		warnings = append(warnings, fmt.Sprintf("contact sheet scaled by %.3f to stay within %d px per side", downscale, maxSheetSide))
	}

	outW := max(1, int(math.Round(float64(totalW)*downscale)))
	outH := max(1, int(math.Round(float64(totalH)*downscale)))
	dst := image.NewRGBA(image.Rect(0, 0, outW, outH))
	if bg.A > 0 {
		draw.Draw(dst, dst.Bounds(), image.NewUniform(bg), image.Point{}, draw.Src)
	}

	items := make([]ContactSheetItem, len(tiles))
	for i, img := range imgs {
		b := img.Bounds()
		c, r := i%cols, i/cols
		cx := colX[c] + (colW[c]-b.Dx())/2
		cy := rowY[r] + (rowH[r]-b.Dy())/2
		dx := int(math.Round(float64(cx) * downscale))
		dy := int(math.Round(float64(cy) * downscale))
		dw := max(1, int(math.Round(float64(b.Dx())*downscale)))
		dh := max(1, int(math.Round(float64(b.Dy())*downscale)))
		target := image.Rect(dx, dy, dx+dw, dy+dh)
		if dw == b.Dx() && dh == b.Dy() {
			draw.Draw(dst, target, img, b.Min, draw.Over)
		} else {
			xdraw.CatmullRom.Scale(dst, target, img, b, draw.Over, nil)
		}
		items[i] = ContactSheetItem{
			RootID: tiles[i].RootID,
			X:      dx,
			Y:      dy,
			Width:  dw,
			Height: dh,
		}
	}

	data, mime, err := EncodeImage(dst, format)
	if err != nil {
		return ContactSheetResult{}, err
	}
	return ContactSheetResult{
		Result: Result{
			Data:     data,
			Mime:     mime,
			Width:    outW,
			Height:   outH,
			Format:   format,
			Warnings: warnings,
		},
		Items: items,
	}, nil
}

type SVGContactTile struct {
	RootID string
	SVG    string
	Width  float64
	Height float64
}

type SVGContactSheetResult struct {
	SVG    string
	Width  int
	Height int
	Items  []ContactSheetItem
}

var (
	reSVGDefID   = regexp.MustCompile(`\bid="([^"]+)"`)
	reSVGURLRef  = regexp.MustCompile(`url\(#([^)]+)\)`)
	reSVGHrefRef = regexp.MustCompile(`\b((?:xlink:)?href)="#([^"]+)"`)
	reSVGOpenTag = regexp.MustCompile(`^<svg\b[^>]*>`)
)

func namespaceSVG(svg string, prefix string) string {
	svg = reSVGDefID.ReplaceAllString(svg, `id="`+prefix+`$1"`)
	svg = reSVGURLRef.ReplaceAllString(svg, `url(#`+prefix+`$1)`)
	svg = reSVGHrefRef.ReplaceAllString(svg, `$1="#`+prefix+`$2"`)
	return svg
}

func stripOuterSVG(svg string) string {
	s := strings.TrimSpace(svg)
	s = reSVGOpenTag.ReplaceAllString(s, "")
	s = strings.TrimSuffix(s, "</svg>")
	return s
}

// ComposeContactSheetSVG composes multiple exported SVGs into a single grid SVG
// document, namespacing internal def IDs per cell to avoid collisions.
func ComposeContactSheetSVG(tiles []SVGContactTile, columns int, gap float64, bgColor string) (SVGContactSheetResult, error) {
	if len(tiles) == 0 {
		return SVGContactSheetResult{}, fmt.Errorf("contact sheet requires at least one tile")
	}
	if gap < 0 {
		gap = 0
	}
	if bgColor == "" {
		bgColor = defaultSheetBg
	}
	bg, err := parseCoverBackground(bgColor)
	if err != nil {
		return SVGContactSheetResult{}, err
	}

	cols := columns
	if cols <= 0 {
		cols = int(math.Ceil(math.Sqrt(float64(len(tiles)))))
	}
	if cols > len(tiles) {
		cols = len(tiles)
	}
	rows := (len(tiles) + cols - 1) / cols

	colW := make([]int, cols)
	rowH := make([]int, rows)
	tileW := make([]int, len(tiles))
	tileH := make([]int, len(tiles))
	for i, tile := range tiles {
		w := max(1, int(math.Ceil(tile.Width)))
		h := max(1, int(math.Ceil(tile.Height)))
		tileW[i], tileH[i] = w, h
		c, r := i%cols, i/cols
		if w > colW[c] {
			colW[c] = w
		}
		if h > rowH[r] {
			rowH[r] = h
		}
	}

	g := int(math.Round(gap))
	pad := g
	totalW := pad*2 + g*(cols-1)
	for _, w := range colW {
		totalW += w
	}
	totalH := pad*2 + g*(rows-1)
	for _, h := range rowH {
		totalH += h
	}

	colX := make([]int, cols)
	x := pad
	for c := range cols {
		colX[c] = x
		x += colW[c] + g
	}
	rowY := make([]int, rows)
	y := pad
	for r := range rows {
		rowY[r] = y
		y += rowH[r] + g
	}

	var b strings.Builder
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">`, totalW, totalH, totalW, totalH)
	if bg.A > 0 {
		if bg.A == 255 {
			fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="#%02x%02x%02x"/>`, totalW, totalH, bg.R, bg.G, bg.B)
		} else {
			fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="rgba(%d,%d,%d,%s)"/>`, totalW, totalH, bg.R, bg.G, bg.B, strconv.FormatFloat(float64(bg.A)/255.0, 'f', 3, 64))
		}
	}

	items := make([]ContactSheetItem, len(tiles))
	for i, tile := range tiles {
		c, r := i%cols, i/cols
		w, h := tileW[i], tileH[i]
		cx := colX[c] + (colW[c]-w)/2
		cy := rowY[r] + (rowH[r]-h)/2
		inner := stripOuterSVG(namespaceSVG(tile.SVG, fmt.Sprintf("cs%d_", i)))
		fmt.Fprintf(&b, `<svg x="%d" y="%d" width="%d" height="%d" viewBox="0 0 %d %d">%s</svg>`, cx, cy, w, h, w, h, inner)
		items[i] = ContactSheetItem{
			RootID: tile.RootID,
			X:      cx,
			Y:      cy,
			Width:  w,
			Height: h,
		}
	}
	b.WriteString(`</svg>`)

	return SVGContactSheetResult{
		SVG:    b.String(),
		Width:  totalW,
		Height: totalH,
		Items:  items,
	}, nil
}
