package export

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"math"
	"net/http"

	"github.com/gen2brain/webp"
	xdraw "golang.org/x/image/draw"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	coverAspectRatio = 2.0
	maxCoverWidth    = 1200
	maxCoverHeight   = 600
)

// FitCoverContain places the whole input image centered inside a 2:1 PNG canvas
// (matching the overview card preview slot) without cropping, using bgColor for
// any letterbox/pillarbox bars. Large images are scaled down to fit within 1200×600.
func FitCoverContain(data []byte, bgColor string) ([]byte, error) {
	img, err := decodeCoverImage(data)
	if err != nil {
		return nil, err
	}
	bg, err := parseCoverBackground(bgColor)
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw <= 0 || sh <= 0 {
		return nil, fmt.Errorf("cover image has empty dimensions")
	}

	// Choose a 2:1 canvas large enough to hold the source cleanly, capped at 1200×600.
	cw := max(sw, int(math.Round(float64(sh)*coverAspectRatio)))
	ch := int(math.Round(float64(cw) / coverAspectRatio))
	if cw > maxCoverWidth || ch > maxCoverHeight {
		cw = maxCoverWidth
		ch = maxCoverHeight
	}
	if cw < 2 {
		cw = 2
	}
	if ch < 1 {
		ch = 1
	}

	scale := math.Min(float64(cw)/float64(sw), float64(ch)/float64(sh))
	if scale > 1 {
		scale = 1
	}
	dw := max(1, int(math.Round(float64(sw)*scale)))
	dh := max(1, int(math.Round(float64(sh)*scale)))
	ox := (cw - dw) / 2
	oy := (ch - dh) / 2

	dst := image.NewRGBA(image.Rect(0, 0, cw, ch))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(bg), image.Point{}, draw.Src)
	target := image.Rect(ox, oy, ox+dw, oy+dh)
	if dw == sw && dh == sh {
		draw.Draw(dst, target, img, b.Min, draw.Over)
	} else {
		xdraw.CatmullRom.Scale(dst, target, img, b, draw.Over, nil)
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, dst); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func decodeCoverImage(data []byte) (image.Image, error) {
	if http.DetectContentType(data) == "image/webp" {
		return webp.Decode(bytes.NewReader(data))
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, err
}

func parseCoverBackground(s string) (color.NRGBA, error) {
	if s == "" {
		return color.NRGBA{R: 255, G: 255, B: 255, A: 255}, nil
	}
	c, ok := core.ParseColor(s)
	if !ok {
		return color.NRGBA{}, fmt.Errorf("invalid background color %q", s)
	}
	clampByte := func(v float64) uint8 {
		if v < 0 {
			return 0
		}
		if v > 255 {
			return 255
		}
		return uint8(math.Round(v))
	}
	return color.NRGBA{
		R: clampByte(c.R),
		G: clampByte(c.G),
		B: clampByte(c.B),
		A: clampByte(c.A * 255),
	}, nil
}
