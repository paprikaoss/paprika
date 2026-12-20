package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
	"strconv"
	"strings"

	"golang.org/x/image/webp"

	"github.com/paprikaoss/paprika/server/internal/aseprite"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/vision"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

type importedSprite struct {
	name        string
	w, h        int
	mode        string
	bpp         int
	palette     []any
	transp      any
	frames      []any
	tags        []any
	layers      []any
	layerGroups []any
	slices      []any
	warnings    []string
	pixelate    *vision.PixelateResult
}

func spriteHex(r, g, b, a uint8) string {
	if a == 255 {
		return fmt.Sprintf("#%02x%02x%02x", r, g, b)
	}
	return fmt.Sprintf("#%02x%02x%02x%02x", r, g, b, a)
}

func loadSpriteSource(src string) ([]byte, string, error) {
	switch {
	case strings.HasPrefix(src, "data:"):
		data, err := decodeDataURL(src)
		return data, "", err
	case strings.HasPrefix(src, "http://") || strings.HasPrefix(src, "https://"):
		return nil, "", errors.New("src must be a data URL or a local file path: http(s) URLs are not fetched")
	}
	return readImageFile(src)
}

func checkSpriteSize(w, h, frames, layers int) error {
	switch {
	case w > core.SpriteMaxGrid || h > core.SpriteMaxGrid:
		return fmt.Errorf("the sprite is %d×%d; the cap is %d×%d", w, h, core.SpriteMaxGrid, core.SpriteMaxGrid)
	case frames > core.SpriteMaxFrames:
		return fmt.Errorf("the sprite has %d frames; the cap is %d", frames, core.SpriteMaxFrames)
	case layers > core.SpriteMaxLayers:
		return fmt.Errorf("the sprite has %d layers; the cap is %d", layers, core.SpriteMaxLayers)
	case layers == 0:
		return errors.New("the file has no image layer to import")
	}
	return nil
}

type clippedCel struct {
	x, y, w, h int
	px         []byte
}

func clipCel(c aseprite.Cel, bpp, gw, gh int) (clippedCel, bool) {
	x0, y0 := max(c.X, 0), max(c.Y, 0)
	x1, y1 := min(c.X+c.W, gw), min(c.Y+c.H, gh)
	if x1 <= x0 || y1 <= y0 {
		return clippedCel{}, false
	}
	out := clippedCel{x: x0, y: y0, w: x1 - x0, h: y1 - y0}
	out.px = make([]byte, 0, out.w*out.h*bpp)
	for y := y0; y < y1; y++ {
		row := ((y-c.Y)*c.W + (x0 - c.X)) * bpp
		out.px = append(out.px, c.Pixels[row:row+out.w*bpp]...)
	}
	return out, true
}

func grayToRGBA(px []byte) []byte {
	out := make([]byte, len(px)*2)
	for i := 0; i+1 < len(px); i += 2 {
		v := px[i]
		copy(out[i*2:], []byte{v, v, v, px[i+1]})
	}
	return out
}

func countWarning(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}
	return strconv.Itoa(n) + " " + what + "s"
}

var asepriteBlendModes = []string{
	"normal", "multiply", "screen", "overlay", "darken", "lighten",
	"color-dodge", "color-burn", "hard-light", "soft-light",
	"difference", "exclusion", "hue", "saturation", "color", "luminosity",
}

func mapAsepriteBlendMode(mode int) (string, bool) {
	if mode >= 0 && mode < len(asepriteBlendModes) {
		return asepriteBlendModes[mode], true
	}
	return "normal", false
}

func spriteFromAseprite(f *aseprite.File) (*importedSprite, error) {
	s := &importedSprite{w: f.Width, h: f.Height, mode: "rgba", bpp: 4, transp: nil}
	var warn []string
	if f.Depth == 8 {
		s.mode, s.bpp, s.transp = "indexed", 1, float64(f.TransparentIndex)
	}
	if f.Depth == 16 {
		warn = append(warn, "grayscale sprite imported as RGBA")
	}
	var tilemaps, blends []string
	type groupFrame struct {
		id    string
		layer aseprite.Layer
	}
	var stack []groupFrame
	mapped := make([]int, len(f.Layers))
	var kept []aseprite.Layer
	var keptGroups []string
	for i, l := range f.Layers {
		if l.ChildLevel < len(stack) {
			stack = stack[:l.ChildLevel]
		}
		mapped[i] = -1
		switch l.Type {
		case aseprite.LayerGroup:
			if len(s.layerGroups) < core.SpriteMaxGroups {
				gid := fmt.Sprintf("g_%d", len(s.layerGroups)+1)
				var parentID any
				if len(stack) > 0 {
					parentID = stack[len(stack)-1].id
				}
				gname := l.Name
				if gname == "" {
					gname = fmt.Sprintf("Group %d", len(s.layerGroups)+1)
				}
				s.layerGroups = append(s.layerGroups, jsonv.NewObject("id", gid, "name", gname, "parentId", parentID, "visible", l.Visible))
				stack = append(stack, groupFrame{id: gid, layer: l})
			}
			continue
		case aseprite.LayerTilemap:
			tilemaps = append(tilemaps, l.Name)
			continue
		}
		if _, ok := mapAsepriteBlendMode(l.BlendMode); !ok {
			blends = append(blends, l.Name)
		}
		mapped[i] = len(kept)
		kept = append(kept, l)
		gid := ""
		if len(stack) > 0 {
			gid = stack[len(stack)-1].id
		}
		keptGroups = append(keptGroups, gid)
		if f.Depth == 8 && l.Background {
			warn = append(warn, fmt.Sprintf("background layer %q: index %d is transparent in Paprika (Aseprite paints it opaque on the background)", l.Name, f.TransparentIndex))
		}
	}
	if err := checkSpriteSize(f.Width, f.Height, len(f.Frames), len(kept)); err != nil {
		return nil, err
	}
	if len(tilemaps) > 0 {
		warn = append(warn, fmt.Sprintf("tilemap layers skipped (%s)", strings.Join(tilemaps, ", ")))
	}
	if len(blends) > 0 {
		warn = append(warn, fmt.Sprintf("blend modes imported as normal (%s)", strings.Join(blends, ", ")))
	}
	for _, c := range f.Palette {
		s.palette = append(s.palette, jsonv.NewObject("color", spriteHex(c.R, c.G, c.B, c.A)))
		if c.Name != "" {
			s.palette[len(s.palette)-1].(*jsonv.Object).Set("name", c.Name)
		}
	}
	if len(s.palette) > core.SpriteMaxPalette {
		warn = append(warn, fmt.Sprintf("palette cut from %d to %d colors", len(s.palette), core.SpriteMaxPalette))
		s.palette = s.palette[:core.SpriteMaxPalette]
	}
	cels := make([]*jsonv.Object, len(kept))
	for i := range cels {
		cels[i] = jsonv.NewObject()
	}
	present := make([]map[int]bool, len(kept))
	for i := range present {
		present[i] = map[int]bool{}
	}
	maxIndex, faded, zMoved, clipped := -1, 0, 0, 0
	for fi, fr := range f.Frames {
		s.frames = append(s.frames, jsonv.NewObject("duration", float64(min(max(fr.Duration, 1), 65_535))))
		for _, c := range fr.Cels {
			li := mapped[c.Layer]
			if li < 0 || c.Tilemap || c.Link >= 0 {
				continue
			}
			if c.Opacity < 255 {
				faded++
			}
			if c.ZIndex != 0 {
				zMoved++
			}
			cc, ok := clipCel(c, f.BytesPerPixel(), f.Width, f.Height)
			if !ok {
				clipped++
				continue
			}
			if cc.w != c.W || cc.h != c.H {
				clipped++
			}
			if f.Depth == 16 {
				cc.px = grayToRGBA(cc.px)
			}
			if s.bpp == 1 {
				for _, v := range cc.px {
					maxIndex = max(maxIndex, int(v))
				}
			}
			cels[li].Set(strconv.Itoa(fi), jsonv.NewObject("x", float64(cc.x), "y", float64(cc.y), "w", float64(cc.w), "h", float64(cc.h), "data", core.EncodeCel(cc.px, s.bpp)))
			present[li][fi] = true
		}
	}
	for fi, fr := range f.Frames {
		for _, c := range fr.Cels {
			if li := mapped[c.Layer]; li >= 0 && c.Link >= 0 && present[li][c.Link] {
				cels[li].Set(strconv.Itoa(fi), jsonv.NewObject("link", float64(c.Link)))
			}
		}
	}
	if s.bpp == 1 && maxIndex >= len(s.palette) {
		warn = append(warn, fmt.Sprintf("palette padded from %d to %d entries to cover the indexes the pixels use", len(s.palette), maxIndex+1))
		for len(s.palette) <= maxIndex {
			s.palette = append(s.palette, jsonv.NewObject("color", "#000000"))
		}
	}
	if faded > 0 {
		warn = append(warn, countWarning(faded, "cel")+" with opacity below 100% imported at full opacity")
	}
	if zMoved > 0 {
		warn = append(warn, countWarning(zMoved, "cel")+" with a z-index imported in layer order")
	}
	if clipped > 0 {
		warn = append(warn, countWarning(clipped, "cel")+" cut to the canvas")
	}
	for i, sl := range f.SliceList {
		if i >= core.SpriteMaxSlices {
			break
		}
		so := jsonv.NewObject(
			"id", fmt.Sprintf("sl_%d", i+1),
			"name", sl.Name,
			"x", float64(sl.X),
			"y", float64(sl.Y),
			"w", float64(sl.W),
			"h", float64(sl.H),
		)
		if sl.HasNineSlice {
			so.Set("nineSlice", jsonv.NewObject("x", float64(sl.CenterX), "y", float64(sl.CenterY), "w", float64(sl.CenterW), "h", float64(sl.CenterH)))
		}
		if sl.HasPivot {
			so.Set("pivot", jsonv.NewObject("x", float64(sl.PivotX), "y", float64(sl.PivotY)))
		}
		s.slices = append(s.slices, so)
	}
	if skippedSlices := f.Slices - len(s.slices); skippedSlices > 0 {
		warn = append(warn, countWarning(skippedSlices, "slice")+" skipped")
	}
	if f.Tilesets > 0 {
		warn = append(warn, countWarning(f.Tilesets, "tileset")+" skipped")
	}
	for i, l := range kept {
		node := jsonv.NewObject("type", "sprite_layer", "name", l.Name, "cels", cels[i])
		if !l.Visible {
			node.Set("visible", false)
		}
		if l.Opacity < 255 {
			node.Set("opacity", float64(l.Opacity)/255)
		}
		if bm, ok := mapAsepriteBlendMode(l.BlendMode); ok && bm != "normal" {
			node.Set("blendMode", bm)
		}
		if keptGroups[i] != "" {
			node.Set("groupId", keptGroups[i])
		}
		if l.Reference {
			node.Set("reference", true)
		}
		s.layers = append(s.layers, node)
	}
	for _, t := range f.Tags {
		if t.From > t.To || t.To >= len(f.Frames) {
			warn = append(warn, fmt.Sprintf("tag %q skipped: frames %d..%d are outside the sprite", t.Name, t.From, t.To))
			continue
		}
		tag := jsonv.NewObject("name", t.Name, "from", float64(t.From), "to", float64(t.To), "direction", t.Direction)
		if t.Repeat > 0 {
			tag.Set("repeat", float64(t.Repeat))
		}
		s.tags = append(s.tags, tag)
	}
	s.warnings = warn
	return s, nil
}

type sheetSlice struct {
	w, h, margin, spacing, count int
}

func decodeSpritePNG(data []byte, label string) (*image.NRGBA, error) {
	if !bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		return nil, fmt.Errorf("%s: import_sprite reads .aseprite/.ase files and PNG images; export the frames as PNG", label)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("%s: invalid PNG: %w", label, err)
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxImageSide || cfg.Height > maxImageSide || uint64(cfg.Width)*uint64(cfg.Height) > maxImagePixels {
		return nil, fmt.Errorf("%s: PNG size %dx%d exceeds the maximum %d pixels", label, cfg.Width, cfg.Height, maxImagePixels)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("%s: invalid PNG: %w", label, err)
	}
	return imageToNRGBA(img), nil
}

func decodeSpriteRaster(data []byte, label string) (*image.NRGBA, error) {
	info, err := sniffRaster(data)
	if err != nil {
		return nil, fmt.Errorf("%s: unsupported raster format for pixelate; expected PNG, JPEG or WebP (%w)", label, err)
	}
	var img image.Image
	switch info.mime {
	case "image/png":
		img, err = png.Decode(bytes.NewReader(data))
	case "image/jpeg":
		img, err = jpeg.Decode(bytes.NewReader(data))
	case "image/webp":
		img, err = webp.Decode(bytes.NewReader(data))
	default:
		return nil, fmt.Errorf("%s: unsupported raster format for pixelate; expected PNG, JPEG or WebP", label)
	}
	if err != nil {
		return nil, fmt.Errorf("%s: invalid raster image: %w", label, err)
	}
	return imageToNRGBA(img), nil
}

func imageToNRGBA(img image.Image) *image.NRGBA {
	b := img.Bounds()
	out := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(out, out.Bounds(), img, b.Min, draw.Src)
	return out
}

func emptyImage(m *image.NRGBA) bool {
	for i := 3; i < len(m.Pix); i += 4 {
		if m.Pix[i] != 0 {
			return false
		}
	}
	return true
}

func sliceSheet(sheet *image.NRGBA, sl sheetSlice) ([]*image.NRGBA, int, error) {
	W, H := sheet.Bounds().Dx(), sheet.Bounds().Dy()
	cols := (W - 2*sl.margin + sl.spacing) / (sl.w + sl.spacing)
	rows := (H - 2*sl.margin + sl.spacing) / (sl.h + sl.spacing)
	if cols < 1 || rows < 1 {
		return nil, 0, fmt.Errorf("a %d×%d cell does not fit in the %d×%d sheet", sl.w, sl.h, W, H)
	}
	var out []*image.NRGBA
	for r := range rows {
		for c := range cols {
			x, y := sl.margin+c*(sl.w+sl.spacing), sl.margin+r*(sl.h+sl.spacing)
			cell := image.NewNRGBA(image.Rect(0, 0, sl.w, sl.h))
			draw.Draw(cell, cell.Bounds(), sheet, image.Pt(x, y), draw.Src)
			out = append(out, cell)
		}
	}
	if sl.count > 0 {
		if sl.count > len(out) {
			return nil, 0, fmt.Errorf("count is %d but the sheet holds %d cells of %d×%d", sl.count, len(out), sl.w, sl.h)
		}
		return out[:sl.count], 0, nil
	}
	dropped := 0
	for len(out) > 1 && emptyImage(out[len(out)-1]) {
		out = out[:len(out)-1]
		dropped++
	}
	return out, dropped, nil
}

func spriteFromImages(frames []*image.NRGBA, mode string, duration float64, target *targetPalette) (*importedSprite, error) {
	w, h := frames[0].Bounds().Dx(), frames[0].Bounds().Dy()
	for i, f := range frames {
		if f.Bounds().Dx() != w || f.Bounds().Dy() != h {
			return nil, fmt.Errorf("frame %d is %d×%d; frame 0 is %d×%d (every frame must have the same size)", i, f.Bounds().Dx(), f.Bounds().Dy(), w, h)
		}
	}
	if err := checkSpriteSize(w, h, len(frames), 1); err != nil {
		return nil, err
	}
	index := map[[4]uint8]int{}
	var colors [][4]uint8
	for _, f := range frames {
		for i := 0; i < len(f.Pix); i += 4 {
			if f.Pix[i+3] == 0 {
				continue
			}
			c := [4]uint8{f.Pix[i], f.Pix[i+1], f.Pix[i+2], f.Pix[i+3]}
			if _, ok := index[c]; !ok && (target != nil || len(colors) <= core.SpriteMaxPalette) {
				index[c] = len(colors) + 1
				colors = append(colors, c)
			}
		}
	}
	fits := len(colors) < core.SpriteMaxPalette
	s := &importedSprite{w: w, h: h, mode: "rgba", bpp: 4}
	if target != nil {
		mapped, warn, err := target.mapColors(colors)
		if err != nil {
			return nil, err
		}
		index, s.warnings = mapped, warn
		s.mode, s.bpp, s.transp, s.palette = "indexed", 1, 0.0, target.entries
	} else if mode == "indexed" && !fits {
		return nil, fmt.Errorf("the image has more than %d colors; import it with colorMode \"rgba\"", core.SpriteMaxPalette-1)
	} else if mode == "indexed" || mode == "auto" && fits {
		s.mode, s.bpp, s.transp = "indexed", 1, 0.0
		s.palette = []any{jsonv.NewObject("color", "#00000000", "name", "transparent")}
		for _, c := range colors {
			s.palette = append(s.palette, jsonv.NewObject("color", spriteHex(c[0], c[1], c[2], c[3])))
		}
	} else if mode == "auto" {
		s.warnings = append(s.warnings, fmt.Sprintf("more than %d colors: imported as RGBA", core.SpriteMaxPalette-1))
	}
	cels := jsonv.NewObject()
	for fi, f := range frames {
		s.frames = append(s.frames, jsonv.NewObject("duration", duration))
		if emptyImage(f) {
			continue
		}
		px := f.Pix
		if s.bpp == 1 {
			px = make([]byte, w*h)
			for i := range px {
				if f.Pix[i*4+3] != 0 {
					px[i] = byte(index[[4]uint8{f.Pix[i*4], f.Pix[i*4+1], f.Pix[i*4+2], f.Pix[i*4+3]}])
				}
			}
		}
		cels.Set(strconv.Itoa(fi), jsonv.NewObject("x", 0.0, "y", 0.0, "w", float64(w), "h", float64(h), "data", core.EncodeCel(px, s.bpp)))
	}
	s.layers = []any{jsonv.NewObject("type", "sprite_layer", "name", "Layer 1", "cels", cels)}
	return s, nil
}

func importSpriteArgs(a *jsonv.Object) ([]string, error) {
	switch v, _ := a.Get("src"); s := v.(type) {
	case string:
		return []string{s}, nil
	case []any:
		out := make([]string, len(s))
		for i, e := range s {
			out[i], _ = e.(string)
		}
		return out, nil
	}
	return nil, errors.New("src is a data URL or a path, or a list of them (one PNG per frame)")
}

func parsePixelateArg(po *jsonv.Object, skipQuantize bool) vision.PixelateOptions {
	opts := vision.PixelateOptions{
		Mode:         po.Str("mode"),
		SkipQuantize: skipQuantize,
	}
	if po.Has("targetWidth") {
		opts.TargetWidth = int(po.Num("targetWidth"))
	}
	if po.Has("targetHeight") {
		opts.TargetHeight = int(po.Num("targetHeight"))
	}
	if po.Has("cleanAlpha") {
		v := po.Bool("cleanAlpha")
		opts.CleanAlpha = &v
	}
	if po.Has("alphaThreshold") {
		opts.AlphaThreshold = int(po.Num("alphaThreshold"))
	}
	if po.Has("maxColors") {
		opts.MaxColors = int(po.Num("maxColors"))
	}
	if po.Has("sharedPalette") {
		v := po.Bool("sharedPalette")
		opts.SharedPalette = &v
	}
	if po.Has("outlineWeight") {
		opts.OutlineWeight = po.Num("outlineWeight")
	}
	return opts
}

func pixelateSummaryObject(r *vision.PixelateResult) *jsonv.Object {
	if r == nil {
		return nil
	}
	out := jsonv.NewObject(
		"mode", r.Mode,
		"targetWidth", float64(r.TargetWidth),
		"targetHeight", float64(r.TargetHeight),
		"paletteColors", float64(r.PaletteColors),
	)
	if r.Mode == vision.PixelateAutoGrid {
		out.Set("detectedStepX", float64(r.DetectedStepX))
		out.Set("detectedStepY", float64(r.DetectedStepY))
	}
	return out
}

func buildImportedSprite(a *jsonv.Object) (*importedSprite, error) {
	srcs, err := importSpriteArgs(a)
	if err != nil {
		return nil, err
	}
	hasPixelate := a.Has("pixelate")
	var images []*image.NRGBA
	var name string
	for i, src := range srcs {
		data, base, err := loadSpriteSource(src)
		label := "src"
		if len(srcs) > 1 {
			label = fmt.Sprintf("src[%d]", i)
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", label, err)
		}
		if name == "" {
			name = base
		}
		if aseprite.IsAseprite(data) {
			if len(srcs) > 1 {
				return nil, fmt.Errorf("%s: an .aseprite file is imported alone, not in a list", label)
			}
			for _, k := range []string{"slice", "colorMode", "duration", "tags", "palette", "paletteMatch", "pixelate"} {
				if a.Has(k) {
					return nil, fmt.Errorf("%s does not apply to an .aseprite file: its frames, colors and tags come from the file", k)
				}
			}
			f, err := aseprite.Decode(data)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", label, err)
			}
			s, err := spriteFromAseprite(f)
			if s != nil {
				s.name = name
			}
			return s, err
		}
		var img *image.NRGBA
		if hasPixelate {
			img, err = decodeSpriteRaster(data, label)
		} else {
			img, err = decodeSpritePNG(data, label)
		}
		if err != nil {
			return nil, err
		}
		images = append(images, img)
	}
	var dropped int
	if sl := a.Obj("slice"); sl != nil {
		if len(images) > 1 {
			return nil, errors.New("slice cuts one sheet: pass a single src")
		}
		images, dropped, err = sliceSheet(images[0], sheetSlice{int(sl.Num("width")), int(sl.Num("height")), int(sl.Num("margin")), int(sl.Num("spacing")), int(sl.Num("count"))})
		if err != nil {
			return nil, err
		}
	}
	var pixRes *vision.PixelateResult
	if po := a.Obj("pixelate"); po != nil {
		pixRes, err = vision.PixelateFrames(images, parsePixelateArg(po, a.Has("palette")))
		if err != nil {
			return nil, err
		}
		images = pixRes.Frames
	}
	mode, duration := "auto", 100.0
	if a.Has("colorMode") {
		mode = a.Str("colorMode")
	}
	if a.Has("duration") {
		duration = a.Num("duration")
	}
	var target *targetPalette
	if v, ok := a.Get("palette"); ok {
		if mode == "rgba" {
			return nil, errors.New(`palette makes an indexed sprite; leave colorMode out or set it to "indexed"`)
		}
		match := a.Str("paletteMatch")
		if match == "" && hasPixelate {
			match = "nearest"
		}
		if target, err = buildTargetPalette(v, match); err != nil {
			return nil, err
		}
	} else if a.Has("paletteMatch") {
		return nil, errors.New("paletteMatch needs palette")
	}
	s, err := spriteFromImages(images, mode, duration, target)
	if err != nil {
		return nil, err
	}
	if pixRes != nil {
		s.pixelate = pixRes
		s.warnings = append(s.warnings, pixRes.Warnings...)
	}
	if dropped > 0 {
		s.warnings = append(s.warnings, countWarning(dropped, "empty cell")+" at the end of the sheet skipped (pass count to keep them)")
	}
	if a.Has("tags") {
		s.tags = jsonv.Clone(a.Arr("tags")).([]any)
	}
	s.name = name
	return s, nil
}

func (s *importedSprite) node(scale int) *jsonv.Object {
	node := jsonv.NewObject("type", "sprite", "name", s.name, "gridWidth", float64(s.w), "gridHeight", float64(s.h),
		"colorMode", s.mode, "palette", jsonv.FromGo(s.palette), "transparentIndex", s.transp, "frames", s.frames,
		"width", float64(s.w*scale), "height", float64(s.h*scale), "children", s.layers)
	if s.palette == nil {
		node.Set("palette", []any{})
	}
	if len(s.tags) > 0 {
		node.Set("tags", s.tags)
	}
	if len(s.layerGroups) > 0 {
		node.Set("layerGroups", s.layerGroups)
	}
	if len(s.slices) > 0 {
		node.Set("slices", s.slices)
	}
	return node
}

func asepriteSpriteNode(data []byte, name string) (*jsonv.Object, []string, error) {
	if !aseprite.IsAseprite(data) {
		return nil, nil, errors.New("the file is not an Aseprite sprite (.ase or .aseprite)")
	}
	f, err := aseprite.Decode(data)
	if err != nil {
		return nil, nil, err
	}
	s, err := spriteFromAseprite(f)
	if err != nil {
		return nil, nil, err
	}
	s.name = name
	if s.name == "" {
		s.name = "Sprite"
	}
	return s.node(defaultPixelScale(s.w, s.h)), append([]string{}, s.warnings...), nil
}

type httpPixelateImportOpts struct {
	pixelate  vision.PixelateOptions
	slice     *sheetSlice
	colorMode string
	duration  float64
}

func pixelatedSpriteNode(data []byte, name string, opts httpPixelateImportOpts) (*jsonv.Object, []string, *jsonv.Object, error) {
	img, err := decodeSpriteRaster(data, "body")
	if err != nil {
		return nil, nil, nil, err
	}
	images := []*image.NRGBA{img}
	dropped := 0
	if opts.slice != nil {
		images, dropped, err = sliceSheet(img, *opts.slice)
		if err != nil {
			return nil, nil, nil, err
		}
	}
	pixRes, err := vision.PixelateFrames(images, opts.pixelate)
	if err != nil {
		return nil, nil, nil, err
	}
	mode := opts.colorMode
	if mode == "" {
		mode = "auto"
	}
	duration := opts.duration
	if duration <= 0 {
		duration = 100
	}
	s, err := spriteFromImages(pixRes.Frames, mode, duration, nil)
	if err != nil {
		return nil, nil, nil, err
	}
	s.warnings = append(s.warnings, pixRes.Warnings...)
	if dropped > 0 {
		s.warnings = append(s.warnings, countWarning(dropped, "empty cell")+" at the end of the sheet skipped (pass sliceCount to keep them)")
	}
	s.name = name
	if s.name == "" {
		s.name = "Sprite"
	}
	return s.node(defaultPixelScale(s.w, s.h)), append([]string{}, s.warnings...), pixelateSummaryObject(pixRes), nil
}

func registerSpriteImportTool(k spriteToolKit) {
	k.add("import_sprite", z.Object(
		z.Field{Name: "src", Schema: z.Optional(spriteSrcSchema)},
		z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
		z.Field{Name: "slice", Schema: spriteSliceSchema},
		z.Field{Name: "colorMode", Schema: z.Optional(z.Enum("auto", "indexed", "rgba"))},
		z.Field{Name: "duration", Schema: z.Optional(z.Int().Min(1).Max(65_535))},
		z.Field{Name: "palette", Schema: z.Optional(z.Union(z.String().Min(1).Max(200_000), z.Array(z.Union(z.String().Min(1).Max(64), z.Object(
			z.Field{Name: "color", Schema: z.String().Min(1).Max(64)},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(100))},
		))).Min(1).Max(core.SpriteMaxPalette)))},
		z.Field{Name: "paletteMatch", Schema: z.Optional(z.Enum("exact", "nearest"))},
		z.Field{Name: "pixelate", Schema: spritePixelateSchema},
		z.Field{Name: "tags", Schema: spriteTagsSchema},
		z.Field{Name: "items", Schema: z.Optional(z.Array(z.Object(
			z.Field{Name: "src", Schema: spriteSrcSchema},
			z.Field{Name: "name", Schema: z.Optional(z.String().Max(200))},
			z.Field{Name: "slice", Schema: spriteSliceSchema},
			z.Field{Name: "tags", Schema: spriteTagsSchema},
		)).Min(1).Max(spriteBatchMax))},
		z.Field{Name: "grid", Schema: z.Optional(z.Object(
			z.Field{Name: "columns", Schema: z.Int().Min(1).Max(spriteBatchMax)},
			z.Field{Name: "gap", Schema: z.Optional(z.Int().Min(0).Max(4096))},
		))},
		z.Field{Name: "pixelScale", Schema: z.Optional(z.Int().Min(1).Max(64))},
		z.Field{Name: "parentId", Schema: z.Optional(z.Nullable(z.String()))},
		z.Field{Name: "x", Schema: z.Optional(z.Number())},
		z.Field{Name: "y", Schema: z.Optional(z.Number())},
		z.Field{Name: "place", Schema: k.placeSchema},
		label(), batch(), workspaceID(),
	), func(_ context.Context, a *jsonv.Object) (ToolResult, error) {
		if a.Has("items") {
			return importSpriteBatch(k, a)
		}
		if !a.Has("src") {
			return nil, errors.New("give src (one sprite) or items (several sprites)")
		}
		if a.Has("grid") {
			return nil, errors.New("grid lays out items: pass the sprites in items")
		}
		s, err := buildImportedSprite(a)
		if err != nil {
			return nil, err
		}
		if a.Has("name") {
			s.name = a.Str("name")
		}
		if s.name == "" {
			s.name = "Sprite"
		}
		scale := spriteImportScale(a, s)
		node := s.node(scale)
		for _, key := range []string{"x", "y"} {
			if a.Has(key) {
				node.Set(key, a.Num(key))
			}
		}
		here, err := k.docOf(a)
		if err != nil {
			return nil, err
		}
		parent, _ := a.Get("parentId")
		op := jsonv.NewObject("op", "create", "parentId", parent, "node", node)
		if p, use := importPlace(here, a); use {
			op.Set("place", p)
		}
		res, head, err := k.applyHere(a, []any{op}, spriteArgLabel(a, "import sprite"))
		if err != nil {
			return nil, err
		}
		ids := createdSprites(res, head)
		out := importedSpriteSummary(s, scale, ids[0], head)
		out.Set("created", []any{})
		out.Set("version", float64(head.Version))
		k.stamp(out, head)
		return resultWithRoots(out, head.Doc, ids), nil
	})
}

const spriteBatchMax = 64

var (
	spriteSrcSchema   = z.Union(z.String().Min(1).Max(5_000_000), z.Array(z.String().Min(1).Max(5_000_000)).Min(1).Max(core.SpriteMaxFrames))
	spriteSliceSchema = z.Optional(z.Object(
		z.Field{Name: "width", Schema: z.Int().Min(1).Max(4096)},
		z.Field{Name: "height", Schema: z.Int().Min(1).Max(4096)},
		z.Field{Name: "margin", Schema: z.Optional(z.Int().Min(0).Max(4096))},
		z.Field{Name: "spacing", Schema: z.Optional(z.Int().Min(0).Max(4096))},
		z.Field{Name: "count", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxFrames))},
	))
	spritePixelateSchema = z.Optional(z.Object(
		z.Field{Name: "mode", Schema: z.Optional(z.Enum(vision.PixelateAutoGrid, vision.PixelateKCentroid, vision.PixelatePixelOE))},
		z.Field{Name: "targetWidth", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "targetHeight", Schema: z.Optional(z.Int().Min(1).Max(core.SpriteMaxGrid))},
		z.Field{Name: "cleanAlpha", Schema: z.Optional(z.Bool())},
		z.Field{Name: "alphaThreshold", Schema: z.Optional(z.Int().Min(1).Max(255))},
		z.Field{Name: "maxColors", Schema: z.Optional(z.Int().Min(2).Max(core.SpriteMaxPalette - 1))},
		z.Field{Name: "sharedPalette", Schema: z.Optional(z.Bool())},
		z.Field{Name: "outlineWeight", Schema: z.Optional(z.Number().Min(0).Max(1))},
	))
	spriteTagsSchema = z.Optional(z.Array(z.Object(
		z.Field{Name: "name", Schema: z.String().Min(1).Max(100)},
		z.Field{Name: "from", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
		z.Field{Name: "to", Schema: z.Int().Min(0).Max(core.SpriteMaxFrames - 1)},
		z.Field{Name: "direction", Schema: z.Optional(z.Enum("forward", "reverse", "pingpong", "pingpong_reverse"))},
	)).Max(256))
)

func spriteImportScale(a *jsonv.Object, s *importedSprite) int {
	if scale := int(a.Num("pixelScale")); scale > 0 {
		return scale
	}
	return defaultPixelScale(s.w, s.h)
}

func createdSprites(res *core.ApplyResult, head WorkspaceHead) []string {
	var ids []string
	for _, id := range res.Created {
		if n := core.GetNode(head.Doc, id); n != nil && n.Str("type") == "sprite" {
			ids = append(ids, id)
		}
	}
	return ids
}

func importedSpriteSummary(s *importedSprite, scale int, id string, head WorkspaceHead) *jsonv.Object {
	tagNames := []any{}
	for _, t := range s.tags {
		tagNames = append(tagNames, t.(*jsonv.Object).Str("name"))
	}
	out := jsonv.NewObject(
		"spriteId", id, "layerIds", jsonv.FromGo(core.GetNode(head.Doc, id).Strings("children")),
		"gridWidth", float64(s.w), "gridHeight", float64(s.h), "colorMode", s.mode, "pixelScale", float64(scale),
		"frames", float64(len(s.frames)), "paletteSize", float64(len(s.palette)), "tags", tagNames,
		"warnings", jsonv.FromGo(append([]string{}, s.warnings...)),
	)
	if s.pixelate != nil {
		out.Set("pixelate", pixelateSummaryObject(s.pixelate))
	}
	return out
}

func importSpriteBatch(k spriteToolKit, a *jsonv.Object) (ToolResult, error) {
	for _, key := range []string{"src", "name", "slice", "tags"} {
		if a.Has(key) {
			return nil, fmt.Errorf("%s goes inside each entry of items, not beside it", key)
		}
	}
	items := a.Arr("items")
	sprites := make([]*importedSprite, len(items))
	scales := make([]int, len(items))
	nodes := make([]*jsonv.Object, len(items))
	cellW, cellH := 0, 0
	for i, raw := range items {
		item := raw.(*jsonv.Object)
		args := a.Spread()
		args.DeleteAll([]string{"items", "grid"})
		for _, key := range []string{"src", "slice", "tags"} {
			if v, ok := item.Get(key); ok {
				args.Set(key, v)
			}
		}
		s, err := buildImportedSprite(args)
		if err != nil {
			return nil, fmt.Errorf("items[%d]: %w", i, err)
		}
		if item.Has("name") {
			s.name = item.Str("name")
		}
		if s.name == "" {
			s.name = fmt.Sprintf("Sprite %d", i+1)
		}
		sprites[i] = s
		scales[i] = spriteImportScale(a, s)
		nodes[i] = s.node(scales[i])
		cellW = max(cellW, s.w*scales[i])
		cellH = max(cellH, s.h*scales[i])
	}
	columns, gap := len(items), 40
	if g := a.Obj("grid"); g != nil {
		columns = min(int(g.Num("columns")), len(items))
		if g.Has("gap") {
			gap = int(g.Num("gap"))
		}
	}
	rows := (len(items) + columns - 1) / columns
	here, err := k.docOf(a)
	if err != nil {
		return nil, err
	}
	parent, _ := a.Get("parentId")
	block := jsonv.NewObject("type", "frame", "width", float64(columns*cellW+(columns-1)*gap), "height", float64(rows*cellH+(rows-1)*gap))
	var originX, originY float64
	if a.Has("x") || a.Has("y") {
		originX, originY = a.Num("x"), a.Num("y")
	} else if p, use := importPlace(here, a); use {
		resolved, err := core.ResolvePlace(here, parent, block, p)
		if err != nil {
			return nil, err
		}
		parent = resolved
		originX, originY = block.Num("x"), block.Num("y")
	}
	ops := make([]any, len(items))
	for i, node := range nodes {
		node.Set("x", originX+float64((i%columns)*(cellW+gap)))
		node.Set("y", originY+float64((i/columns)*(cellH+gap)))
		ops[i] = jsonv.NewObject("op", "create", "parentId", parent, "node", node)
	}
	res, head, err := k.applyHere(a, ops, spriteArgLabel(a, fmt.Sprintf("import %d sprites", len(items))))
	if err != nil {
		return nil, err
	}
	ids := createdSprites(res, head)
	if len(ids) != len(items) {
		return nil, fmt.Errorf("created %d of %d sprites", len(ids), len(items))
	}
	list := make([]any, len(items))
	for i, s := range sprites {
		entry := importedSpriteSummary(s, scales[i], ids[i], head)
		entry.Set("name", s.name)
		list[i] = entry
	}
	out := jsonv.NewObject("created", []any{}, "version", float64(head.Version), "spriteIds", jsonv.FromGo(ids), "sprites", list,
		"grid", jsonv.NewObject("columns", float64(columns), "rows", float64(rows), "cellWidth", float64(cellW), "cellHeight", float64(cellH), "gap", float64(gap), "x", originX, "y", originY))
	k.stamp(out, head)
	return resultWithRoots(out, head.Doc, ids), nil
}
