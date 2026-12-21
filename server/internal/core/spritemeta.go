package core

import (
	"fmt"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func IsSpriteGroupVisible(sprite *Node, groupID string) bool {
	if groupID == "" {
		return true
	}
	groups := sprite.Arr("layerGroups")
	if len(groups) == 0 {
		return true
	}
	byID := map[string]*jsonv.Object{}
	for _, item := range groups {
		if g, ok := item.(*jsonv.Object); ok {
			byID[g.Str("id")] = g
		}
	}
	cur := groupID
	for range 64 {
		g := byID[cur]
		if g == nil {
			return true
		}
		if g.Has("visible") && !g.Bool("visible") {
			return false
		}
		pv, _ := g.Get("parentId")
		pid, ok := pv.(string)
		if !ok || pid == "" {
			return true
		}
		cur = pid
	}
	return true
}

type ExtractTilesetOptions struct {
	TilesetID string
	Name      string
	KeepCels  bool
}

type ExtractTilesetResult struct {
	Tileset     *jsonv.Object
	Tilemap     *jsonv.Object
	UniqueTiles int
	Ops         []any
}

func isTileEmpty(px []byte, bpp, transparentIdx int) bool {
	if bpp == 1 {
		if transparentIdx < 0 {
			return false
		}
		for _, v := range px {
			if int(v) != transparentIdx {
				return false
			}
		}
		return true
	}
	for i := 3; i < len(px); i += 4 {
		if px[i] > 0 {
			return false
		}
	}
	return true
}

func ExtractTilesetFromLayer(doc *Document, spriteID, layerID string, frame, tileW, tileH int, opts ExtractTilesetOptions) (*ExtractTilesetResult, error) {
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
	if tileW < 1 || tileW > 256 || tileH < 1 || tileH > 256 {
		return nil, fmt.Errorf("tileWidth and tileHeight must be integers between 1 and 256")
	}
	W, H := int(sprite.Num("gridWidth")), int(sprite.Num("gridHeight"))
	bpp := SpriteBytesPerPixel(sprite)
	transparentIdx := spriteTransparentIndex(sprite)
	grid := readSpriteLayerGrid(sprite, layer, frame)
	cols := (W + tileW - 1) / tileW
	rows := (H + tileH - 1) / tileH
	tiles := []any{""}
	seen := map[string]int{}
	cells := make([]any, cols*rows)
	buf := make([]byte, tileW*tileH*bpp)
	fillByte := byte(0)
	if bpp == 1 && transparentIdx > 0 {
		fillByte = byte(transparentIdx)
	}
	for r := range rows {
		for c := range cols {
			if bpp == 1 {
				for i := range buf {
					buf[i] = fillByte
				}
			} else {
				clear(buf)
			}
			for ty := range tileH {
				gy := r*tileH + ty
				if gy >= H {
					break
				}
				copyW := min(tileW, W-c*tileW)
				if copyW <= 0 {
					break
				}
				srcOff := (gy*W + c*tileW) * bpp
				copy(buf[ty*tileW*bpp:], grid[srcOff:srcOff+copyW*bpp])
			}
			if isTileEmpty(buf, bpp, transparentIdx) {
				cells[r*cols+c] = 0.0
				continue
			}
			key := string(buf)
			idx, ok := seen[key]
			if !ok {
				if len(tiles) >= SpriteMaxTiles {
					return nil, fmt.Errorf("tileset exceeds the %d unique tile cap", SpriteMaxTiles)
				}
				idx = len(tiles)
				tiles = append(tiles, EncodeCel(buf, bpp))
				seen[key] = idx
			}
			cells[r*cols+c] = float64(idx)
		}
	}

	existing := sprite.Arr("tilesets")
	usedIDs := map[string]bool{}
	for _, item := range existing {
		if ts, ok := item.(*jsonv.Object); ok {
			usedIDs[ts.Str("id")] = true
		}
	}
	tsID := opts.TilesetID
	if tsID == "" {
		tsID = "ts_" + layerID
		for n := 2; usedIDs[tsID]; n++ {
			tsID = fmt.Sprintf("ts_%s_%d", layerID, n)
		}
	}
	tsName := opts.Name
	if tsName == "" {
		base := layer.Str("name")
		if base == "" {
			base = layerID
		}
		tsName = base + " tiles"
	}
	tileset := jsonv.NewObject("id", tsID, "name", tsName, "tileWidth", float64(tileW), "tileHeight", float64(tileH), "tiles", tiles)
	tilemap := jsonv.NewObject("tilesetId", tsID, "cols", float64(cols), "rows", float64(rows), "cells", cells)

	var nextTilesets []any
	for _, item := range existing {
		if ts, ok := item.(*jsonv.Object); ok && ts.Str("id") != tsID {
			nextTilesets = append(nextTilesets, jsonv.Clone(ts))
		}
	}
	nextTilesets = append(nextTilesets, tileset)
	layerProps := jsonv.NewObject("tilemap", tilemap)
	if !opts.KeepCels {
		layerProps.Set("cels", jsonv.NewObject())
	}
	ops := []any{
		jsonv.NewObject("op", "update", "id", spriteID, "props", jsonv.NewObject("tilesets", nextTilesets)),
		jsonv.NewObject("op", "update", "id", layerID, "props", layerProps),
	}
	return &ExtractTilesetResult{
		Tileset:     tileset,
		Tilemap:     tilemap,
		UniqueTiles: len(tiles) - 1,
		Ops:         ops,
	}, nil
}

type TileStamp struct {
	Col, Row, Tile int
}

func StampTilemapOps(doc *Document, spriteID, layerID string, stamps []TileStamp) []any {
	sprite := GetNode(doc, spriteID)
	layer := GetNode(doc, layerID)
	if sprite == nil || sprite.Str("type") != "sprite" || layer == nil || layer.Str("type") != "sprite_layer" {
		return nil
	}
	tm := layer.Obj("tilemap")
	if tm == nil {
		return nil
	}
	var ts *jsonv.Object
	for _, item := range sprite.Arr("tilesets") {
		if o, ok := item.(*jsonv.Object); ok && o.Str("id") == tm.Str("tilesetId") {
			ts = o
			break
		}
	}
	if ts == nil {
		return nil
	}
	cols, rows := int(tm.Num("cols")), int(tm.Num("rows"))
	tileCount := len(ts.Arr("tiles"))
	next := make([]any, len(tm.Arr("cells")))
	copy(next, tm.Arr("cells"))
	changed := false
	for _, s := range stamps {
		if s.Col < 0 || s.Row < 0 || s.Col >= cols || s.Row >= rows || s.Tile < 0 || s.Tile >= tileCount {
			continue
		}
		idx := s.Row*cols + s.Col
		if int(next[idx].(float64)) != s.Tile {
			next[idx] = float64(s.Tile)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	nextTM := jsonv.Clone(tm).(*jsonv.Object)
	nextTM.Set("cells", next)
	return []any{jsonv.NewObject("op", "update", "id", layerID, "props", jsonv.NewObject("tilemap", nextTM))}
}
