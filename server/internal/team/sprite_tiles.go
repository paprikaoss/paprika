package team

import (
	"fmt"
	"sort"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const SpriteTileSize = 16

type splitCelResult struct {
	isLink bool
	link   int
	isRaw  bool
	raw    *jsonv.Object
	tiles  map[string]string
}

func spriteSpecForLayer(doc *core.Document, layerID string) (bpp int, transparent int, hasTransp bool) {
	bpp, transparent, hasTransp = 1, 0, true
	if doc == nil {
		return
	}
	layer := core.GetNode(doc, layerID)
	if layer == nil {
		return
	}
	parent := core.GetNode(doc, layer.Str("parentId"))
	if parent == nil || parent.Str("type") != "sprite" {
		return
	}
	bpp = core.SpriteBytesPerPixel(parent)
	if bpp == 4 {
		return 4, 0, false
	}
	if tv, ok := parent.Get("transparentIndex"); ok {
		if tv == nil {
			return 1, 0, false
		}
		if f, ok := tv.(float64); ok {
			return 1, int(f), true
		}
	}
	return 1, 0, true
}

func isTransparentPixel(px []byte, bpp, transparent int, hasTransp bool) bool {
	if bpp == 4 {
		return px[3] == 0
	}
	if hasTransp {
		return int(px[0]) == transparent
	}
	return false
}

func fillTransparentBuf(buf []byte, bpp, transparent int, hasTransp bool) {
	if bpp == 1 && hasTransp {
		b := byte(transparent)
		for i := range buf {
			buf[i] = b
		}
		return
	}
	clear(buf)
}

func splitCelForSync(cel *jsonv.Object, bpp, transparent int, hasTransp bool) splitCelResult {
	if cel == nil {
		return splitCelResult{tiles: map[string]string{}}
	}
	if cel.Has("link") {
		return splitCelResult{isLink: true, link: int(cel.Num("link"))}
	}
	if bpp == 1 && !hasTransp {
		return splitCelResult{isRaw: true, raw: cel}
	}
	if !cel.Has("data") {
		return splitCelResult{tiles: map[string]string{}}
	}
	cx := int(cel.Num("x"))
	cy := int(cel.Num("y"))
	cw := int(cel.Num("w"))
	ch := int(cel.Num("h"))
	if cw <= 0 || ch <= 0 {
		return splitCelResult{tiles: map[string]string{}}
	}
	px, msg := core.DecodeCel(cel, bpp)
	if msg != "" {
		return splitCelResult{isRaw: true, raw: cel}
	}

	tx0 := cx / SpriteTileSize
	ty0 := cy / SpriteTileSize
	tx1 := (cx + cw - 1) / SpriteTileSize
	ty1 := (cy + ch - 1) / SpriteTileSize

	tiles := map[string]string{}
	tileBuf := make([]byte, SpriteTileSize*SpriteTileSize*bpp)
	for ty := ty0; ty <= ty1; ty++ {
		for tx := tx0; tx <= tx1; tx++ {
			fillTransparentBuf(tileBuf, bpp, transparent, hasTransp)
			ox := tx * SpriteTileSize
			oy := ty * SpriteTileSize
			xStart := max(cx, ox)
			yStart := max(cy, oy)
			xEnd := min(cx+cw, ox+SpriteTileSize)
			yEnd := min(cy+ch, oy+SpriteTileSize)
			hasOpaque := false
			for gy := yStart; gy < yEnd; gy++ {
				for gx := xStart; gx < xEnd; gx++ {
					srcOff := ((gy-cy)*cw + (gx - cx)) * bpp
					dstOff := ((gy-oy)*SpriteTileSize + (gx - ox)) * bpp
					pix := px[srcOff : srcOff+bpp]
					copy(tileBuf[dstOff:dstOff+bpp], pix)
					if !isTransparentPixel(pix, bpp, transparent, hasTransp) {
						hasOpaque = true
					}
				}
			}
			if hasOpaque {
				tiles[fmt.Sprintf("%d,%d", tx, ty)] = core.EncodeCel(tileBuf, bpp)
			}
		}
	}
	return splitCelResult{tiles: tiles}
}

func diffSpriteLayerCels(prevDoc, nextDoc *core.Document, layerID string, prevCels, nextCels *jsonv.Object) []Change {
	frameSet := map[string]bool{}
	if prevCels != nil {
		for _, k := range prevCels.Keys() {
			frameSet[k] = true
		}
	}
	if nextCels != nil {
		for _, k := range nextCels.Keys() {
			frameSet[k] = true
		}
	}
	if len(frameSet) == 0 {
		return nil
	}
	frames := make([]string, 0, len(frameSet))
	for f := range frameSet {
		frames = append(frames, f)
	}
	sort.Strings(frames)

	pbpp, ptrans, phas := spriteSpecForLayer(prevDoc, layerID)
	nbpp, ntrans, nhas := spriteSpecForLayer(nextDoc, layerID)
	specChanged := prevDoc != nil && (pbpp != nbpp || ptrans != ntrans || phas != nhas)

	var out []Change
	for _, f := range frames {
		var pObj, nObj *jsonv.Object
		if prevCels != nil {
			pObj = prevCels.Obj(f)
		}
		if nextCels != nil {
			nObj = nextCels.Obj(f)
		}
		if !specChanged && same(pObj, nObj) {
			continue
		}
		prevS := splitCelForSync(pObj, pbpp, ptrans, phas)
		nextS := splitCelForSync(nObj, nbpp, ntrans, nhas)

		if nextS.isLink {
			if prevS.isLink && prevS.link == nextS.link {
				continue
			}
			out = append(out, Change{"k": "cel_tiles", "id": layerID, "frame": f, "link": nextS.link})
			continue
		}
		if nextS.isRaw {
			if prevS.isRaw && same(prevS.raw, nextS.raw) {
				continue
			}
			out = append(out, Change{"k": "cel_tiles", "id": layerID, "frame": f, "raw": raw(nextS.raw)})
			continue
		}

		tileDiff := jsonv.NewObject()
		nextKeys := make([]string, 0, len(nextS.tiles))
		for coord := range nextS.tiles {
			nextKeys = append(nextKeys, coord)
		}
		sort.Strings(nextKeys)
		for _, coord := range nextKeys {
			enc := nextS.tiles[coord]
			if specChanged || prevS.tiles[coord] != enc {
				tileDiff.Set(coord, enc)
			}
		}
		prevKeys := make([]string, 0, len(prevS.tiles))
		for coord := range prevS.tiles {
			prevKeys = append(prevKeys, coord)
		}
		sort.Strings(prevKeys)
		for _, coord := range prevKeys {
			if _, ok := nextS.tiles[coord]; !ok {
				tileDiff.Set(coord, nil)
			}
		}

		ch := Change{"k": "cel_tiles", "id": layerID, "frame": f}
		changed := false
		if tileDiff.Len() > 0 {
			ch["tiles"] = raw(tileDiff)
			changed = true
		}
		if prevS.isLink && len(nextS.tiles) == 0 {
			ch["link"] = nil
			changed = true
		}
		if prevS.isRaw && len(nextS.tiles) == 0 {
			ch["raw"] = nil
			changed = true
		}
		if changed {
			out = append(out, ch)
		}
	}
	return out
}
