package export

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/srwiley/oksvg"
)

func TestNormalizeAlphaColors(t *testing.T) {
	cases := []struct{ in, want string }{
		{`<rect fill="#00000000" stroke="#ff000080"/>`, `<rect fill="none" stroke="#ff0000" stroke-opacity="0.502"/>`},
		{`<stop offset="0" stop-color="#11223300"/>`, `<stop offset="0" stop-color="#112233" stop-opacity="0"/>`},
		{`<rect fill="#f008" fill-opacity="0.5"/>`, `<rect fill="#ff0000" fill-opacity="0.267"/>`},
		{`<rect fill="#112233"/>`, `<rect fill="#112233"/>`},
		{`<rect stroke="rgba(255,255,255,0.08)"/>`, `<rect stroke="#ffffff" stroke-opacity="0.078"/>`},
		{`<rect fill="rgb(17, 34, 51)"/>`, `<rect fill="#112233" fill-opacity="1"/>`},
		{`<rect fill="rgba(0,0,0,0)"/>`, `<rect fill="none"/>`},
	}
	for _, c := range cases {
		if got := normalizeAlphaColors(c.in); got != c.want {
			t.Errorf("normalizeAlphaColors(%s)\n got  %s\n want %s", c.in, got, c.want)
		}
	}
}

func TestPrepareSVGAcceptsAlphaHex(t *testing.T) {
	svg := `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10" fill="#00000000" stroke="#ff000080"/></svg>`
	if _, err := oksvg.ReadIconStream(strings.NewReader(svg)); err == nil {
		t.Fatal("expected oksvg to reject the raw #RRGGBBAA color (guards the premise of this test)")
	}
	if _, err := oksvg.ReadIconStream(strings.NewReader(prepareSVG(svg))); err != nil {
		t.Fatal(err)
	}
}

func TestPrepareSVGAcceptsRGBAFunction(t *testing.T) {
	svg := `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10" fill="#1b1f27" stroke="rgba(255,255,255,0.08)"/></svg>`
	prepared := prepareSVG(svg)
	if strings.Contains(prepared, "rgba(") {
		t.Fatalf("expected prepareSVG to normalize rgba() color, got %s", prepared)
	}
	if _, err := oksvg.ReadIconStream(strings.NewReader(prepared)); err != nil {
		t.Fatal(err)
	}
}

func TestRasterizeTransparentRootBackground(t *testing.T) {
	ops, err := jsonv.Parse([]byte(`[{"op":"create","node":{"type":"path","id":"p","x":0,"y":0,"width":40,"height":40,"d":"M 5 5 L 35 35","stroke":{"color":"#ff0000","width":4}}}]`))
	if err != nil {
		t.Fatal(err)
	}
	res, err := core.ApplyOps(core.CreateDocument("T", "d"), ops.([]any))
	if err != nil {
		t.Fatal(err)
	}
	img, _, err := Rasterize(res.Doc, "p", 1)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, a := img.At(0, 0).RGBA(); a != 0 {
		t.Fatalf("corner is not transparent: %v", img.At(0, 0))
	}
}
