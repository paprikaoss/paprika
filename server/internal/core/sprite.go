package core

import (
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"math"
	"strconv"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const b64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

var b64LUT = func() [256]int8 {
	var lut [256]int8
	for i := range lut {
		lut[i] = -1
	}
	for i := range len(b64Alphabet) {
		lut[b64Alphabet[i]] = int8(i)
	}
	return lut
}()

func Base64Encode(b []byte) string {
	return base64.StdEncoding.EncodeToString(b)
}

func Base64Decode(s string) ([]byte, bool) {
	nLen := len(s)
	if nLen%4 != 0 {
		return nil, false
	}
	if nLen == 0 {
		return []byte{}, true
	}
	pad := 0
	if s[nLen-1] == '=' {
		pad = 1
		if s[nLen-2] == '=' {
			pad = 2
		}
	}
	out := make([]byte, nLen/4*3-pad)
	fullEnd := nLen
	if pad > 0 {
		fullEnd -= 4
	}
	o := 0
	for i := 0; i < fullEnd; i += 4 {
		v0 := int(b64LUT[s[i]])
		v1 := int(b64LUT[s[i+1]])
		v2 := int(b64LUT[s[i+2]])
		v3 := int(b64LUT[s[i+3]])
		if (v0 | v1 | v2 | v3) < 0 {
			return nil, false
		}
		n := v0<<18 | v1<<12 | v2<<6 | v3
		out[o] = byte(n >> 16)
		out[o+1] = byte(n >> 8)
		out[o+2] = byte(n)
		o += 3
	}
	if pad > 0 {
		i := fullEnd
		v0 := int(b64LUT[s[i]])
		v1 := int(b64LUT[s[i+1]])
		if (v0 | v1) < 0 {
			return nil, false
		}
		v2 := 0
		if pad == 1 {
			v2 = int(b64LUT[s[i+2]])
			if v2 < 0 {
				return nil, false
			}
		}
		n := v0<<18 | v1<<12 | v2<<6
		out[o] = byte(n >> 16)
		if pad == 1 {
			out[o+1] = byte(n >> 8)
		}
	}
	return out, true
}

func SpriteBytesPerPixel(sprite *Node) int {
	if sprite.Str("colorMode") == "rgba" {
		return 4
	}
	return 1
}

func samePixel(px []byte, a, b, bpp int) bool {
	for k := range bpp {
		if px[a*bpp+k] != px[b*bpp+k] {
			return false
		}
	}
	return true
}

func RLEEncode(px []byte, bpp int) []byte {
	n := len(px) / bpp
	out := make([]byte, 0, len(px)/2+16)
	for i := 0; i < n; {
		run := 1
		for i+run < n && run < 129 && samePixel(px, i, i+run, bpp) {
			run++
		}
		if run >= 2 {
			out = append(out, byte(run+126))
			out = append(out, px[i*bpp:i*bpp+bpp]...)
			i += run
			continue
		}
		start := i
		for i < n && i-start < 128 {
			if i+1 < n && samePixel(px, i, i+1, bpp) {
				break
			}
			i++
		}
		out = append(out, byte(i-start-1))
		out = append(out, px[start*bpp:i*bpp]...)
	}
	return out
}

func RLEDecode(data []byte, bpp, pixels int) ([]byte, string) {
	out := make([]byte, pixels*bpp)
	o, i := 0, 0
	for i < len(data) {
		h := int(data[i])
		i++
		literal := h < 128
		count := h - 126
		need := bpp
		if literal {
			count = h + 1
			need = count * bpp
		}
		if i+need > len(data) {
			return nil, "data ends inside a run"
		}
		if o+count*bpp > len(out) {
			return nil, fmt.Sprintf("data holds more than %d pixels", pixels)
		}
		if literal {
			copy(out[o:], data[i:i+need])
			o += need
		} else if bpp == 1 {
			v := data[i]
			end := o + count
			for ; o < end; o++ {
				out[o] = v
			}
		} else if bpp == 4 {
			b0, b1, b2, b3 := data[i], data[i+1], data[i+2], data[i+3]
			end := o + count*4
			for ; o < end; o += 4 {
				out[o] = b0
				out[o+1] = b1
				out[o+2] = b2
				out[o+3] = b3
			}
		} else {
			for range count {
				copy(out[o:], data[i:i+bpp])
				o += bpp
			}
		}
		i += need
	}
	if o != len(out) {
		return nil, fmt.Sprintf("data holds %d pixels; it needs %d", o/bpp, pixels)
	}
	return out, ""
}

func EncodeCel(px []byte, bpp int) string { return Base64Encode(RLEEncode(px, bpp)) }

func DecodeCel(cel *jsonv.Object, bpp int) ([]byte, string) {
	if !cel.Has("data") || !cel.Has("w") || !cel.Has("h") {
		return nil, "the cel has no pixels"
	}
	raw, ok := Base64Decode(cel.Str("data"))
	if !ok {
		return nil, "data is not base64"
	}
	return RLEDecode(raw, bpp, int(cel.Num("w"))*int(cel.Num("h")))
}

func celLabel(layer *Node, key string) string {
	return fmt.Sprintf("cel %s of %q", key, layer.Str("id"))
}

func layerShapeError(sprite, layer *Node) string {
	frames := len(sprite.Arr("frames"))
	cels := layer.Obj("cels")
	size := 0
	for _, key := range cels.Keys() {
		cel := cels.Obj(key)
		if k, _ := strconv.Atoi(key); k >= frames {
			return fmt.Sprintf("%s is past the last frame (the sprite has %d frame(s))", celLabel(layer, key), frames)
		}
		if cel.Has("link") {
			target := cels.Obj(jsonv.FormatNumber(cel.Num("link")))
			if target == nil || target.Has("link") {
				return fmt.Sprintf("%s links to frame %s, which has no pixels in this layer", celLabel(layer, key), jsonv.FormatNumber(cel.Num("link")))
			}
			continue
		}
		size += jsonv.Len16(cel.Str("data"))
		if cel.Num("x")+cel.Num("w") > 1024 || cel.Num("y")+cel.Num("h") > 1024 {
			return celLabel(layer, key) + " reaches past 1024 pixels"
		}
	}
	if size > SpriteMaxLayerData {
		return fmt.Sprintf("sprite layer %q holds %d characters of cel data; the cap is %d", layer.Str("id"), size, SpriteMaxLayerData)
	}
	return ""
}

func layerPixelError(sprite, layer *Node) string {
	bpp := SpriteBytesPerPixel(sprite)
	cels := layer.Obj("cels")
	for _, key := range cels.Keys() {
		cel := cels.Obj(key)
		if cel.Has("link") {
			continue
		}
		if _, msg := DecodeCel(cel, bpp); msg != "" {
			return celLabel(layer, key) + ": " + msg
		}
	}
	return ""
}

func isComponentHost(n *Node) bool {
	return n.Str("type") == "frame" && (n.Bool("component") || n.Has("instanceOf"))
}

func componentHost(doc *Document, n *Node) string {
	id, _ := n.Get("parentId")
	for range 1000 {
		pid, ok := id.(string)
		if !ok || pid == "" {
			return ""
		}
		p := GetNode(doc, pid)
		if p == nil {
			return ""
		}
		if isComponentHost(p) {
			return pid
		}
		id, _ = p.Get("parentId")
	}
	return ""
}

func spritesUnder(doc *Document, id string, out *[]string, seen map[string]bool) {
	n := GetNode(doc, id)
	if n == nil {
		return
	}
	if n.Str("type") == "sprite" {
		if !seen[id] {
			seen[id] = true
			*out = append(*out, id)
		}
		return
	}
	if IsContainer(n.Str("type")) {
		for _, c := range n.Strings("children") {
			spritesUnder(doc, c, out, seen)
		}
	}
}

func SpriteError(doc *Document, touched []string) string {
	var sprites []string
	seen := map[string]bool{}
	layers := map[string]bool{}
	add := func(id string) {
		if !seen[id] {
			seen[id] = true
			sprites = append(sprites, id)
		}
	}
	for _, id := range touched {
		n := GetNode(doc, id)
		if n == nil {
			continue
		}
		switch n.Str("type") {
		case "frame":
			if isComponentHost(n) {
				spritesUnder(doc, id, &sprites, seen)
			}
		case "sprite":
			add(id)
		case "sprite_layer":
			layers[id] = true
			if pid, ok := n.Get("parentId"); ok {
				if s, ok := pid.(string); ok {
					add(s)
				}
			}
		}
	}
	for _, id := range sprites {
		sprite := GetNode(doc, id)
		if sprite == nil || sprite.Str("type") != "sprite" {
			continue
		}
		kids := sprite.Strings("children")
		if len(kids) > SpriteMaxLayers {
			return fmt.Sprintf("sprite %q has %d layers; the limit is %d", id, len(kids), SpriteMaxLayers)
		}
		if host := componentHost(doc, sprite); host != "" {
			return fmt.Sprintf("sprite %q cannot be inside a component or an instance yet (%q)", id, host)
		}
		var boneIDs map[string]bool
		if rig := sprite.Obj("rig"); rig != nil {
			boneIDs = map[string]bool{}
			for _, item := range rig.Arr("bones") {
				if b, ok := item.(*jsonv.Object); ok {
					boneIDs[b.Str("id")] = true
				}
			}
		}
		var groupIDs map[string]bool
		if groups := sprite.Arr("layerGroups"); len(groups) > 0 {
			groupIDs = map[string]bool{}
			for _, item := range groups {
				if g, ok := item.(*jsonv.Object); ok {
					groupIDs[g.Str("id")] = true
				}
			}
		}
		var tilesetIDs map[string]bool
		if tsets := sprite.Arr("tilesets"); len(tsets) > 0 {
			tilesetIDs = map[string]bool{}
			for _, item := range tsets {
				if ts, ok := item.(*jsonv.Object); ok {
					tilesetIDs[ts.Str("id")] = true
				}
			}
		}
		for _, lid := range kids {
			layer := GetNode(doc, lid)
			if layer == nil || layer.Str("type") != "sprite_layer" {
				typ := "nothing"
				if layer != nil {
					typ = layer.Str("type")
				}
				return fmt.Sprintf("sprite %q only takes sprite_layer children (got %s %q)", id, typ, lid)
			}
			if layer.Has("boneId") {
				bid := layer.Str("boneId")
				if !boneIDs[bid] {
					return fmt.Sprintf("sprite layer %q references unknown bone %q", lid, bid)
				}
			}
			if layer.Has("groupId") {
				gid := layer.Str("groupId")
				if !groupIDs[gid] {
					return fmt.Sprintf("sprite layer %q references unknown layer group %q", lid, gid)
				}
			}
			if tm := layer.Obj("tilemap"); tm != nil {
				tid := tm.Str("tilesetId")
				if !tilesetIDs[tid] {
					return fmt.Sprintf("sprite layer %q references unknown tileset %q", lid, tid)
				}
			}
			if msg := layerShapeError(sprite, layer); msg != "" {
				return msg
			}
			if layers[lid] {
				if msg := layerPixelError(sprite, layer); msg != "" {
					return msg
				}
			}
		}
	}
	return ""
}

func SpriteHasPixels(doc *Document, sprite *Node) bool {
	for _, id := range sprite.Strings("children") {
		if l := GetNode(doc, id); l != nil && l.Str("type") == "sprite_layer" && l.Obj("cels").Len() > 0 {
			return true
		}
	}
	return false
}

func spriteByte(v float64) int {
	return int(math.Min(255, math.Max(0, jsonv.Round(v))))
}

func PaletteRGBA(doc *Document, sprite *Node) [][]int {
	mode := ModeOf(doc, sprite)
	pal := sprite.Arr("palette")
	out := make([][]int, len(pal))
	for i, item := range pal {
		e, _ := item.(*jsonv.Object)
		if e == nil {
			continue
		}
		var value any = e.Str("color")
		if s := e.Str("color"); len(s) > 0 && s[0] == '$' {
			value = ResolveValue(doc, s, mode)
		}
		str, ok := value.(string)
		if !ok {
			continue
		}
		if c, ok := ParseColor(str); ok {
			out[i] = []int{spriteByte(c.R), spriteByte(c.G), spriteByte(c.B), spriteByte(c.A * 255)}
		}
	}
	return out
}

func div255(x int) int { return (x + 127) / 255 }

func blendLum(r, g, b float64) float64 {
	return 0.3*r + 0.59*g + 0.11*b
}

func blendClipColor(r, g, b float64) (float64, float64, float64) {
	l := blendLum(r, g, b)
	n := min(r, min(g, b))
	x := max(r, max(g, b))
	if n < 0 {
		d := l - n
		r = l + ((r-l)*l)/d
		g = l + ((g-l)*l)/d
		b = l + ((b-l)*l)/d
	}
	if x > 1 {
		d := x - l
		r = l + ((r-l)*(1-l))/d
		g = l + ((g-l)*(1-l))/d
		b = l + ((b-l)*(1-l))/d
	}
	return clamp01(r), clamp01(g), clamp01(b)
}

func blendSetLum(r, g, b, l float64) (float64, float64, float64) {
	d := l - blendLum(r, g, b)
	return blendClipColor(r+d, g+d, b+d)
}

func blendSat(r, g, b float64) float64 {
	return max(r, max(g, b)) - min(r, min(g, b))
}

func blendSetSat(r, g, b, s float64) (float64, float64, float64) {
	c := [3]float64{r, g, b}
	idx := [3]int{0, 1, 2}
	if c[idx[0]] > c[idx[1]] {
		idx[0], idx[1] = idx[1], idx[0]
	}
	if c[idx[1]] > c[idx[2]] {
		idx[1], idx[2] = idx[2], idx[1]
	}
	if c[idx[0]] > c[idx[1]] {
		idx[0], idx[1] = idx[1], idx[0]
	}
	iMin, iMid, iMax := idx[0], idx[1], idx[2]
	if c[iMax] > c[iMin] {
		c[iMid] = ((c[iMid] - c[iMin]) * s) / (c[iMax] - c[iMin])
		c[iMax] = s
	} else {
		c[iMid] = 0
		c[iMax] = 0
	}
	c[iMin] = 0
	return c[0], c[1], c[2]
}

func blendChannel(mode string, cb, cs float64) float64 {
	switch mode {
	case "multiply":
		return cb * cs
	case "screen":
		return cb + cs - cb*cs
	case "overlay":
		if cb <= 0.5 {
			return 2 * cb * cs
		}
		return 1 - 2*(1-cb)*(1-cs)
	case "darken":
		if cb < cs {
			return cb
		}
		return cs
	case "lighten":
		if cb > cs {
			return cb
		}
		return cs
	case "color-dodge":
		if cb == 0 {
			return 0
		}
		if cs == 1 {
			return 1
		}
		return min(1, cb/(1-cs))
	case "color-burn":
		if cb == 1 {
			return 1
		}
		if cs == 0 {
			return 0
		}
		return 1 - min(1, (1-cb)/cs)
	case "hard-light":
		if cs <= 0.5 {
			return 2 * cb * cs
		}
		return 1 - 2*(1-cb)*(1-cs)
	case "soft-light":
		if cs <= 0.5 {
			return cb - (1-2*cs)*cb*(1-cb)
		}
		var d float64
		if cb <= 0.25 {
			d = ((16*cb-12)*cb + 4) * cb
		} else {
			d = math.Sqrt(cb)
		}
		return cb + (2*cs-1)*(d-cb)
	case "difference":
		return math.Abs(cb - cs)
	case "exclusion":
		return cb + cs - 2*cb*cs
	default:
		return cs
	}
}

func blendRGB(mode string, br, bg, bb, sr, sg, sb float64) (float64, float64, float64) {
	switch mode {
	case "hue":
		hr, hg, hb := blendSetSat(sr, sg, sb, blendSat(br, bg, bb))
		return blendSetLum(hr, hg, hb, blendLum(br, bg, bb))
	case "saturation":
		hr, hg, hb := blendSetSat(br, bg, bb, blendSat(sr, sg, sb))
		return blendSetLum(hr, hg, hb, blendLum(br, bg, bb))
	case "color":
		return blendSetLum(sr, sg, sb, blendLum(br, bg, bb))
	case "luminosity":
		return blendSetLum(br, bg, bb, blendLum(sr, sg, sb))
	default:
		return blendChannel(mode, br, sr), blendChannel(mode, bg, sg), blendChannel(mode, bb, sb)
	}
}

func compositePixelBlend(out []byte, d, sr, sg, sb, a int, mode string) {
	da := int(out[d+3])
	if da == 0 {
		out[d] = byte(sr)
		out[d+1] = byte(sg)
		out[d+2] = byte(sb)
		out[d+3] = byte(a)
		return
	}
	as := float64(a) / 255
	ab := float64(da) / 255
	br := float64(out[d]) / 255
	bg := float64(out[d+1]) / 255
	bb := float64(out[d+2]) / 255
	csr := float64(sr) / 255
	csg := float64(sg) / 255
	csb := float64(sb) / 255
	mr, mg, mb := blendRGB(mode, br, bg, bb, csr, csg, csb)
	ao := as + ab*(1-as)
	wSrc := (1 - ab) * as
	wMix := ab * as
	wDst := (1 - as) * ab
	out[d] = byte(spriteByte(((wSrc*csr + wMix*mr + wDst*br) / ao) * 255))
	out[d+1] = byte(spriteByte(((wSrc*csg + wMix*mg + wDst*bg) / ao) * 255))
	out[d+2] = byte(spriteByte(((wSrc*csb + wMix*mb + wDst*bb) / ao) * 255))
	out[d+3] = byte(spriteByte(ao * 255))
}

type SpriteRasterResult struct {
	Width, Height int
	Data          []byte
}

func CelFor(layer *Node, frame int) *jsonv.Object {
	cels := layer.Obj("cels")
	cel := cels.Obj(strconv.Itoa(frame))
	if cel != nil && cel.Has("link") {
		return cels.Obj(jsonv.FormatNumber(cel.Num("link")))
	}
	return cel
}

func SpriteRaster(doc *Document, spriteID string, frame float64) (*SpriteRasterResult, error) {
	sprite := GetNode(doc, spriteID)
	if sprite == nil || sprite.Str("type") != "sprite" {
		return nil, fmt.Errorf("%q is not a sprite", spriteID)
	}
	frames := len(sprite.Arr("frames"))
	if frame != math.Trunc(frame) || frame < 0 || int(frame) >= frames {
		return nil, fmt.Errorf("frame %s does not exist; sprite %q has %d frame(s)", jsonv.FormatNumber(frame), spriteID, frames)
	}
	W, H := int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight"))
	out := make([]byte, W*H*4)
	bpp := SpriteBytesPerPixel(sprite)
	var palette [][]int
	if bpp == 1 {
		palette = PaletteRGBA(doc, sprite)
	}
	tv, _ := sprite.Get("transparentIndex")
	transparent := -1
	if f, ok := tv.(float64); ok {
		transparent = int(f)
	}
	var transforms map[string]BoneDeltaTransform
	useRotSprite := false
	if rig := sprite.Obj("rig"); rig != nil && len(rig.Arr("bones")) > 0 {
		transforms = RigLayerTransforms(rig, int(frame))
		useRotSprite = rig.Str("rotationFilter") == "rotsprite"
	}
	var src [4]int
	blendAt := func(x, y int, px []byte, p, op int, mode string) {
		if bpp == 1 {
			v := int(px[p])
			if v == transparent || v >= len(palette) || palette[v] == nil {
				return
			}
			copy(src[:], palette[v])
		} else {
			src = [4]int{int(px[p]), int(px[p+1]), int(px[p+2]), int(px[p+3])}
		}
		a := div255(src[3] * op)
		if a == 0 {
			return
		}
		d := (y*W + x) * 4
		if mode != "" && mode != "normal" {
			compositePixelBlend(out, d, src[0], src[1], src[2], a, mode)
			return
		}
		t := div255(int(out[d+3]) * (255 - a))
		oa := a + t
		for k := range 3 {
			out[d+k] = byte((src[k]*a + int(out[d+k])*t + oa>>1) / oa)
		}
		out[d+3] = byte(oa)
	}
	var tilesetByID map[string]*jsonv.Object
	if tsets := sprite.Arr("tilesets"); len(tsets) > 0 {
		tilesetByID = map[string]*jsonv.Object{}
		for _, item := range tsets {
			if ts, ok := item.(*jsonv.Object); ok {
				tilesetByID[ts.Str("id")] = ts
			}
		}
	}
	for _, lid := range sprite.Strings("children") {
		layer := GetNode(doc, lid)
		if layer == nil || layer.Str("type") != "sprite_layer" || !layer.Bool("visible") || layer.Bool("reference") || !IsSpriteGroupVisible(sprite, layer.Str("groupId")) {
			continue
		}
		op := spriteByte(layer.Num("opacity") * 255)
		mode := layer.Str("blendMode")
		if tm := layer.Obj("tilemap"); tm != nil && tilesetByID != nil {
			if ts := tilesetByID[tm.Str("tilesetId")]; ts != nil {
				tw, th := int(ts.Num("tileWidth")), int(ts.Num("tileHeight"))
				cols, rows := int(tm.Num("cols")), int(tm.Num("rows"))
				cells := tm.Arr("cells")
				tiles := ts.Strings("tiles")
				decoded := map[int][]byte{}
				for r := range rows {
					by := r * th
					if by >= H {
						break
					}
					for c := range cols {
						bx := c * tw
						if bx >= W {
							break
						}
						idx := r*cols + c
						if idx >= len(cells) {
							continue
						}
						tid := int(cells[idx].(float64))
						if tid <= 0 || tid >= len(tiles) {
							continue
						}
						tpx, cached := decoded[tid]
						if !cached {
							raw := tiles[tid]
							if raw != "" {
								if b, ok := Base64Decode(raw); ok {
									if dec, msg := RLEDecode(b, bpp, tw*th); msg == "" {
										tpx = dec
									}
								}
							}
							decoded[tid] = tpx
						}
						if tpx == nil {
							continue
						}
						maxTy := min(th, H-by)
						maxTx := min(tw, W-bx)
						for ty := range maxTy {
							for tx := range maxTx {
								blendAt(bx+tx, by+ty, tpx, (ty*tw+tx)*bpp, op, mode)
							}
						}
					}
				}
			}
		}
		cel := CelFor(layer, int(frame))
		if cel == nil || !cel.Has("data") {
			continue
		}
		px, msg := DecodeCel(cel, bpp)
		if msg != "" {
			continue
		}
		cx0, cy0, cw, ch := int(cel.Num("x")), int(cel.Num("y")), int(cel.Num("w")), int(cel.Num("h"))
		if transforms != nil && layer.Has("boneId") {
			if tr, ok := transforms[layer.Str("boneId")]; ok && !tr.Identity {
				bounds, visible := TransformedCelBounds(cx0, cy0, cw, ch, tr, W, H)
				if !visible {
					continue
				}
				if useRotSprite && RotSpriteSampleReady(tr) {
					up := Scale3xCel(sprite, px, cw, ch, bpp)
					uw, uh := cw*3, ch*3
					for y := bounds.MinY; y <= bounds.MaxY; y++ {
						dy := float64(y) + 0.5 - tr.PY
						dySin := float64(dy * tr.Sin)
						dyCos := float64(dy * tr.Cos)
						for x := bounds.MinX; x <= bounds.MaxX; x++ {
							dx := float64(x) + 0.5 - tr.PX
							fx := tr.RX + float64(dx*tr.Cos) + dySin
							fy := tr.RY - float64(dx*tr.Sin) + dyCos
							ux := int(math.Floor(float64((fx-float64(cx0))*3) + 1e-9))
							uy := int(math.Floor(float64((fy-float64(cy0))*3) + 1e-9))
							if ux < 0 || uy < 0 || ux >= uw || uy >= uh {
								continue
							}
							blendAt(x, y, up, (uy*uw+ux)*bpp, op, mode)
						}
					}
					continue
				}
				for y := bounds.MinY; y <= bounds.MaxY; y++ {
					dy := float64(y) + 0.5 - tr.PY
					dySin := float64(dy * tr.Sin)
					dyCos := float64(dy * tr.Cos)
					for x := bounds.MinX; x <= bounds.MaxX; x++ {
						dx := float64(x) + 0.5 - tr.PX
						sx := int(math.Floor(tr.RX + float64(dx*tr.Cos) + dySin + 1e-9))
						sy := int(math.Floor(tr.RY - float64(dx*tr.Sin) + dyCos + 1e-9))
						if sx < cx0 || sy < cy0 || sx >= cx0+cw || sy >= cy0+ch {
							continue
						}
						blendAt(x, y, px, ((sy-cy0)*cw+(sx-cx0))*bpp, op, mode)
					}
				}
				continue
			}
		}
		for cy := range ch {
			y := cy0 + cy
			if y >= H {
				break
			}
			for cx := range cw {
				x := cx0 + cx
				if x >= W {
					break
				}
				blendAt(x, y, px, (cy*cw+cx)*bpp, op, mode)
			}
		}
	}
	return &SpriteRasterResult{Width: W, Height: H, Data: out}, nil
}

var crcTable = func() [256]uint32 {
	var t [256]uint32
	for n := range 256 {
		c := uint32(n)
		for range 8 {
			if c&1 != 0 {
				c = 0xedb88320 ^ c>>1
			} else {
				c >>= 1
			}
		}
		t[n] = c
	}
	return t
}()

func crc32Of(b []byte) uint32 {
	c := uint32(0xffffffff)
	for _, v := range b {
		c = crcTable[byte(c)^v] ^ c>>8
	}
	return c ^ 0xffffffff
}

func EncodePNG(width, height int, rgba []byte) []byte {
	row := width*4 + 1
	raw := row * height
	blocks := max(1, (raw+65534)/65535)
	out := make([]byte, 0, 8+25+12+2+raw+blocks*5+4+12)
	out = append(out, 137, 80, 78, 71, 13, 10, 26, 10)
	chunk := func(typ string, data []byte) {
		out = binary.BigEndian.AppendUint32(out, uint32(len(data)))
		start := len(out)
		out = append(out, typ...)
		out = append(out, data...)
		out = binary.BigEndian.AppendUint32(out, crc32Of(out[start:]))
	}
	ihdr := binary.BigEndian.AppendUint32(nil, uint32(width))
	ihdr = binary.BigEndian.AppendUint32(ihdr, uint32(height))
	chunk("IHDR", append(ihdr, 8, 6, 0, 0, 0))
	z := make([]byte, 0, 2+raw+blocks*5+4)
	z = append(z, 0x78, 0x01)
	a, b := uint32(1), uint32(0)
	left, i := raw, 0
	for range blocks {
		n := min(65535, left)
		left -= n
		final := byte(0)
		if left == 0 {
			final = 1
		}
		z = append(z, final, byte(n), byte(n>>8), byte(n^0xffff), byte((n^0xffff)>>8))
		for range n {
			x := i % row
			v := byte(0)
			if x != 0 {
				v = rgba[(i/row)*width*4+x-1]
			}
			z = append(z, v)
			a = (a + uint32(v)) % 65521
			b = (b + a) % 65521
			i++
		}
	}
	z = binary.BigEndian.AppendUint32(z, b<<16|a)
	chunk("IDAT", z)
	chunk("IEND", nil)
	return out
}

func SpritePNG(doc *Document, spriteID string, frame float64) ([]byte, error) {
	r, err := SpriteRaster(doc, spriteID, frame)
	if err != nil {
		return nil, err
	}
	return EncodePNG(r.Width, r.Height, r.Data), nil
}

func SpriteDataURL(doc *Document, spriteID string, frame float64) string {
	png, err := SpritePNG(doc, spriteID, frame)
	if err != nil {
		return ""
	}
	return "data:image/png;base64," + Base64Encode(png)
}

func SpriteFrameDoc(doc *Document, frame int) *Document {
	if frame <= 0 {
		return doc
	}
	var nodes *jsonv.Object
	src := Nodes(doc)
	for _, id := range src.Keys() {
		n := src.Obj(id)
		if n == nil || n.Str("type") != "sprite" {
			continue
		}
		f := min(frame, len(n.Arr("frames"))-1)
		if f <= 0 {
			continue
		}
		if nodes == nil {
			nodes = src.Spread()
		}
		if rig := n.Obj("rig"); rig != nil {
			poses := jsonv.NewObject()
			if oldPoses := rig.Obj("poses"); oldPoses != nil {
				if p := oldPoses.Obj(strconv.Itoa(f)); p != nil {
					poses.Set("0", p)
				}
			}
			nr := rig.Spread()
			nr.Set("poses", poses)
			ns := n.Spread()
			ns.Set("rig", nr)
			nodes.Set(id, ns)
		}
		for _, lid := range n.Strings("children") {
			layer := src.Obj(lid)
			if layer == nil || layer.Str("type") != "sprite_layer" {
				continue
			}
			cels := jsonv.NewObject()
			if cel := CelFor(layer, f); cel != nil {
				cels.Set("0", cel)
			}
			l := layer.Spread()
			l.Set("cels", cels)
			nodes.Set(lid, l)
		}
	}
	if nodes == nil {
		return doc
	}
	out := doc.Spread()
	out.Set("nodes", nodes)
	return out
}
