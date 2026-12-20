package core

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type PixelRegion struct {
	X, Y, W, H int
}

type RecolorPair struct {
	From []byte
	To   []byte
}

type SpritePixelTransform struct {
	Kind         string // "shift" | "outline" | "recolor"
	DX, DY       int
	Wrap         bool
	Color        []byte
	Connectivity int // 4 or 8
	Inside       bool
	Map          []RecolorPair
}

type SpriteTransformOptions struct {
	Region *PixelRegion
	Mask   []byte
	Unlink bool
}

type SpriteTransformResult struct {
	Runs    []any
	Changed int
	Box     *PixelRegion
	Op      *jsonv.Object
}

func spriteTransparentBytes(sprite *Node) []byte {
	if sprite.Str("colorMode") == "rgba" {
		return []byte{0, 0, 0, 0}
	}
	if v, ok := sprite.Get("transparentIndex"); ok && v != nil {
		if f, ok := v.(float64); ok {
			return []byte{byte(f)}
		}
	}
	return []byte{0}
}

func spriteTransparentIndex(sprite *Node) int {
	if sprite.Str("colorMode") != "indexed" {
		return -1
	}
	if v, ok := sprite.Get("transparentIndex"); ok && v != nil {
		if f, ok := v.(float64); ok {
			return int(f)
		}
	}
	return -1
}

func isPixelOpaque(px []byte, off, bpp, transparentIdx int) bool {
	if bpp == 1 {
		return transparentIdx < 0 || int(px[off]) != transparentIdx
	}
	return px[off+3] > 0
}

func clampPixelRegion(region *PixelRegion, w, h int) PixelRegion {
	if region == nil {
		return PixelRegion{0, 0, w, h}
	}
	x0 := max(0, min(w, region.X))
	y0 := max(0, min(h, region.Y))
	x1 := max(x0, min(w, region.X+region.W))
	y1 := max(y0, min(h, region.Y+region.H))
	return PixelRegion{x0, y0, x1 - x0, y1 - y0}
}

func readSpriteLayerGrid(sprite, layer *Node, frame int) []byte {
	W, H := int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight"))
	bpp := SpriteBytesPerPixel(sprite)
	out := make([]byte, W*H*bpp)
	clear := spriteTransparentBytes(sprite)
	if bpp == 1 && clear[0] != 0 {
		for i := range out {
			out[i] = clear[0]
		}
	}
	cel := CelFor(layer, frame)
	if cel == nil || !cel.Has("data") {
		return out
	}
	px, msg := DecodeCel(cel, bpp)
	if msg != "" {
		return out
	}
	cx0, cy0, cw, ch := int(cel.Num("x")), int(cel.Num("y")), int(cel.Num("w")), int(cel.Num("h"))
	for cy := range ch {
		gy := cy0 + cy
		if gy >= H {
			break
		}
		w := min(cw, W-cx0)
		if w <= 0 {
			break
		}
		copy(out[(gy*W+cx0)*bpp:], px[(cy*cw)*bpp:(cy*cw+w)*bpp])
	}
	return out
}

func diffGridToRuns(before, after []byte, w, h, bpp int) ([]any, int, *PixelRegion) {
	var runs []any
	changed := 0
	minX, minY, maxX, maxY := w, h, -1, -1
	for y := range h {
		var cur *jsonv.Object
		var vals []any
		flush := func() {
			if cur != nil {
				cur.Set("values", vals)
				runs = append(runs, cur)
				cur = nil
				vals = nil
			}
		}
		for x := range w {
			o := (y*w + x) * bpp
			if slices.Equal(before[o:o+bpp], after[o:o+bpp]) {
				flush()
				continue
			}
			changed++
			if x < minX {
				minX = x
			}
			if x > maxX {
				maxX = x
			}
			if y < minY {
				minY = y
			}
			if y > maxY {
				maxY = y
			}
			if cur == nil {
				cur = jsonv.NewObject("x", float64(x), "y", float64(y))
			}
			for k := range bpp {
				vals = append(vals, float64(after[o+k]))
			}
		}
		flush()
	}
	var box *PixelRegion
	if changed > 0 {
		box = &PixelRegion{X: minX, Y: minY, W: maxX - minX + 1, H: maxY - minY + 1}
	}
	return runs, changed, box
}

func TransformSpritePixels(doc *Document, spriteID, layerID string, frame int, action SpritePixelTransform, opts SpriteTransformOptions) (*SpriteTransformResult, error) {
	sprite := GetNode(doc, spriteID)
	layer := GetNode(doc, layerID)
	if sprite == nil || sprite.Str("type") != "sprite" {
		return nil, fmt.Errorf("%q is not a sprite", spriteID)
	}
	if layer == nil || layer.Str("type") != "sprite_layer" || layer.Str("parentId") != spriteID {
		return nil, fmt.Errorf("%q is not a layer of sprite %q", layerID, spriteID)
	}
	frames := len(sprite.Arr("frames"))
	if frame < 0 || frame >= frames {
		return nil, fmt.Errorf("frame %d does not exist; sprite %q has %d frame(s)", frame, spriteID, frames)
	}
	W, H := int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight"))
	bpp := SpriteBytesPerPixel(sprite)
	clear := spriteTransparentBytes(sprite)
	transparentIdx := spriteTransparentIndex(sprite)
	before := readSpriteLayerGrid(sprite, layer, frame)
	after := slices.Clone(before)
	reg := clampPixelRegion(opts.Region, W, H)
	var mask []byte
	if len(opts.Mask) == W*H {
		mask = opts.Mask
	}
	inScope := func(x, y int) bool {
		if x < reg.X || y < reg.Y || x >= reg.X+reg.W || y >= reg.Y+reg.H {
			return false
		}
		return mask == nil || mask[y*W+x] == 1
	}

	if reg.W > 0 && reg.H > 0 {
		switch action.Kind {
		case "shift":
			if action.DX != 0 || action.DY != 0 {
				for y := reg.Y; y < reg.Y+reg.H; y++ {
					for x := reg.X; x < reg.X+reg.W; x++ {
						if !inScope(x, y) {
							continue
						}
						copy(after[(y*W+x)*bpp:], clear)
					}
				}
				for y := reg.Y; y < reg.Y+reg.H; y++ {
					for x := reg.X; x < reg.X+reg.W; x++ {
						if !inScope(x, y) {
							continue
						}
						nx, ny := x+action.DX, y+action.DY
						if action.Wrap && mask == nil {
							nx = reg.X + (((nx-reg.X)%reg.W)+reg.W)%reg.W
							ny = reg.Y + (((ny-reg.Y)%reg.H)+reg.H)%reg.H
						} else if mask != nil {
							if nx < 0 || ny < 0 || nx >= W || ny >= H {
								continue
							}
						} else {
							if nx < reg.X || ny < reg.Y || nx >= reg.X+reg.W || ny >= reg.Y+reg.H {
								continue
							}
						}
						so := (y*W + x) * bpp
						if mask != nil && !isPixelOpaque(before, so, bpp, transparentIdx) {
							continue
						}
						copy(after[(ny*W+nx)*bpp:], before[so:so+bpp])
					}
				}
			}
		case "outline":
			if len(action.Color) != bpp {
				return nil, fmt.Errorf("outline color needs %d byte(s)", bpp)
			}
			dirs := [][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
			if action.Connectivity == 8 {
				dirs = append(dirs, [2]int{-1, -1}, [2]int{1, -1}, [2]int{-1, 1}, [2]int{1, 1})
			}
			for y := reg.Y; y < reg.Y+reg.H; y++ {
				for x := reg.X; x < reg.X+reg.W; x++ {
					if !inScope(x, y) {
						continue
					}
					o := (y*W + x) * bpp
					solid := isPixelOpaque(before, o, bpp, transparentIdx)
					if action.Inside {
						if !solid {
							continue
						}
						touchesEmpty := false
						for _, d := range dirs {
							nx, ny := x+d[0], y+d[1]
							if nx < 0 || ny < 0 || nx >= W || ny >= H || !isPixelOpaque(before, (ny*W+nx)*bpp, bpp, transparentIdx) {
								touchesEmpty = true
								break
							}
						}
						if touchesEmpty {
							copy(after[o:], action.Color)
						}
					} else {
						if solid {
							continue
						}
						touchesSolid := false
						for _, d := range dirs {
							nx, ny := x+d[0], y+d[1]
							if nx >= 0 && ny >= 0 && nx < W && ny < H && isPixelOpaque(before, (ny*W+nx)*bpp, bpp, transparentIdx) {
								touchesSolid = true
								break
							}
						}
						if touchesSolid {
							copy(after[o:], action.Color)
						}
					}
				}
			}
		case "recolor":
			if len(action.Map) > 0 {
				for _, pair := range action.Map {
					if len(pair.From) != bpp || len(pair.To) != bpp {
						return nil, fmt.Errorf("recolor entries need %d byte(s)", bpp)
					}
				}
				for y := reg.Y; y < reg.Y+reg.H; y++ {
					for x := reg.X; x < reg.X+reg.W; x++ {
						if !inScope(x, y) {
							continue
						}
						o := (y*W + x) * bpp
						for _, pair := range action.Map {
							if slices.Equal(before[o:o+bpp], pair.From) {
								copy(after[o:], pair.To)
								break
							}
						}
					}
				}
			}
		default:
			return nil, fmt.Errorf("unknown transform action %q", action.Kind)
		}
	}

	runs, changed, box := diffGridToRuns(before, after, W, H, bpp)
	var op *jsonv.Object
	if len(runs) > 0 {
		op = jsonv.NewObject("op", "paint", "id", layerID, "frame", float64(frame), "runs", runs)
		if opts.Unlink {
			op.Set("unlink", true)
		}
	}
	return &SpriteTransformResult{Runs: runs, Changed: changed, Box: box, Op: op}, nil
}

type TokenRampEntry struct {
	Color     string
	Name      string
	Hex       string
	Luminance float64
}

type TokenRampOptions struct {
	Prefix          string
	Tokens          []string
	Mode            string
	SortByLuminance *bool
}

func rampHex(r, g, b, a float64) string {
	rb, gb, bb, ab := spriteByte(r), spriteByte(g), spriteByte(b), spriteByte(a*255)
	if ab == 255 {
		return fmt.Sprintf("#%02x%02x%02x", rb, gb, bb)
	}
	return fmt.Sprintf("#%02x%02x%02x%02x", rb, gb, bb, ab)
}

func PaletteRampFromTokens(doc *Document, opts TokenRampOptions) []TokenRampEntry {
	mode := opts.Mode
	if mode == "" {
		mode = ModeOf(doc, nil)
	}
	prefix := strings.TrimSpace(opts.Prefix)
	tokensObj := doc.Obj("tokens")
	if tokensObj == nil {
		return nil
	}
	var names []string
	if len(opts.Tokens) > 0 {
		for _, t := range opts.Tokens {
			names = append(names, strings.TrimPrefix(t, "$"))
		}
	} else {
		for _, name := range tokensObj.Keys() {
			if prefix == "" || name == prefix || strings.HasPrefix(name, prefix+".") || strings.HasPrefix(name, prefix+"-") || strings.HasPrefix(name, prefix+"/") || strings.HasPrefix(name, prefix) {
				names = append(names, name)
			}
		}
	}
	seen := map[string]bool{}
	var out []TokenRampEntry
	for _, name := range names {
		if seen[name] || !tokensObj.Has(name) {
			continue
		}
		seen[name] = true
		resolved := ResolveValue(doc, "$"+name, mode)
		str, ok := resolved.(string)
		if !ok {
			continue
		}
		parsed, ok := ParseColor(str)
		if !ok {
			continue
		}
		lum := (0.2126*parsed.R + 0.7152*parsed.G + 0.0722*parsed.B) / 255
		out = append(out, TokenRampEntry{
			Color:     "$" + name,
			Name:      name,
			Hex:       rampHex(parsed.R, parsed.G, parsed.B, parsed.A),
			Luminance: jsonv.Round(lum*1_000_000) / 1_000_000,
		})
	}
	sortLum := opts.SortByLuminance == nil || *opts.SortByLuminance
	if sortLum {
		sort.Slice(out, func(i, j int) bool {
			if out[i].Luminance != out[j].Luminance {
				return out[i].Luminance < out[j].Luminance
			}
			return out[i].Name < out[j].Name
		})
	}
	return out
}
