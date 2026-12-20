package export

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/color/palette"
	"image/draw"
	"image/gif"
	"image/png"
	"math"
	"strconv"
	"strings"

	"github.com/gen2brain/webp"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	SpriteSheet     = "sheet"
	SpriteGIF       = "gif"
	SpriteWebP      = "webp"
	SpriteFrames    = "frames"
	SpriteFilmstrip = "filmstrip"
	SpriteAse       = "ase"
	spriteMaxOut    = 8192
)

type SpriteOptions struct {
	Format    string
	Tag       string
	Layout    string
	Padding   int
	Scale     int
	JSON      string
	Once      bool
	Columns   int
	PlayOrder bool
	ShowRig   bool
	Onion     *core.SpriteOnionOptions
}

type SpriteFile struct {
	Name string
	Mime string
	Data []byte
}

type SpriteResult struct {
	Files    []SpriteFile
	Width    int
	Height   int
	Frames   int
	Warnings []string
}

type spriteTag struct {
	Name      string
	From, To  int
	Direction string
	Repeat    *int
}

type spriteRun struct {
	frames []int
	tags   []spriteTag
}

func spriteTags(sprite *core.Node) []spriteTag {
	var out []spriteTag
	for _, v := range sprite.Arr("tags") {
		t, ok := v.(*core.Node)
		if !ok {
			continue
		}
		dir := t.Str("direction")
		if dir == "" {
			dir = "forward"
		}
		var rep *int
		if t.Has("repeat") {
			r := int(t.Num("repeat"))
			rep = &r
		}
		out = append(out, spriteTag{t.Str("name"), int(t.Num("from")), int(t.Num("to")), dir, rep})
	}
	return out
}

func spriteDurations(sprite *core.Node) []int {
	var out []int
	for _, v := range sprite.Arr("frames") {
		d := 100
		if f, ok := v.(*core.Node); ok && f.Has("duration") {
			d = int(f.Num("duration"))
		}
		out = append(out, d)
	}
	return out
}

func selectRun(sprite *core.Node, tag string) (spriteRun, error) {
	n := len(sprite.Arr("frames"))
	tags := spriteTags(sprite)
	if tag == "" {
		frames := make([]int, n)
		for i := range frames {
			frames[i] = i
		}
		return spriteRun{frames, tags}, nil
	}
	for _, t := range tags {
		if t.Name != tag {
			continue
		}
		frames := make([]int, 0, t.To-t.From+1)
		for i := t.From; i <= t.To && i < n; i++ {
			frames = append(frames, i)
		}
		return spriteRun{frames, []spriteTag{{t.Name, 0, len(frames) - 1, t.Direction, t.Repeat}}}, nil
	}
	names := make([]string, len(tags))
	for i, t := range tags {
		names[i] = t.Name
	}
	return spriteRun{}, fmt.Errorf("sprite has no tag %q (tags: %s)", tag, strings.Join(names, ", "))
}

func playOrder(frames []int, direction string) []int {
	n := len(frames)
	rev := make([]int, n)
	for i := range frames {
		rev[i] = frames[n-1-i]
	}
	switch direction {
	case "reverse":
		return rev
	case "pingpong":
		if n < 3 {
			return frames
		}
		return append(append([]int{}, frames...), rev[1:n-1]...)
	case "pingpong_reverse":
		if n < 3 {
			return rev
		}
		return append(append([]int{}, rev...), frames[1:n-1]...)
	}
	return frames
}

func frameImage(doc *core.Document, id string, frame, scale int) (*image.NRGBA, error) {
	r, err := core.SpriteRaster(doc, id, float64(frame))
	if err != nil {
		return nil, err
	}
	out := image.NewNRGBA(image.Rect(0, 0, r.Width*scale, r.Height*scale))
	for y := range r.Height * scale {
		src := (y / scale) * r.Width * 4
		dst := y * out.Stride
		for x := range r.Width * scale {
			copy(out.Pix[dst+x*4:dst+x*4+4], r.Data[src+(x/scale)*4:src+(x/scale)*4+4])
		}
	}
	return out, nil
}

func sheetGrid(n int, layout string) (cols, rows int) {
	switch layout {
	case "columns":
		return 1, n
	case "packed":
		cols = int(math.Ceil(math.Sqrt(float64(n))))
		return cols, (n + cols - 1) / cols
	}
	return n, 1
}

func SpriteSheetSize(gridW, gridH, frames, scale, padding int, layout string) (int, int) {
	cols, rows := sheetGrid(frames, layout)
	return cols*gridW*scale + (cols-1)*padding, rows*gridH*scale + (rows-1)*padding
}

func ExportSprite(doc *core.Document, id, base string, o SpriteOptions) (SpriteResult, error) {
	sprite := core.GetNode(doc, id)
	if sprite == nil || sprite.Str("type") != "sprite" {
		return SpriteResult{}, fmt.Errorf("%q is not a sprite", id)
	}
	if o.Scale < 1 || o.Scale > 64 {
		return SpriteResult{}, fmt.Errorf("scale must be a whole number from 1 to 64")
	}
	if o.Padding < 0 || o.Padding > 64 {
		return SpriteResult{}, fmt.Errorf("padding must be a whole number from 0 to 64")
	}
	run, err := selectRun(sprite, o.Tag)
	if err != nil {
		return SpriteResult{}, err
	}
	w := int(sprite.Num("gridWidth")) * o.Scale
	h := int(sprite.Num("gridHeight")) * o.Scale
	if w > spriteMaxOut || h > spriteMaxOut {
		return SpriteResult{}, fmt.Errorf("a frame would be %d×%d px; the cap is %d px per side", w, h, spriteMaxOut)
	}
	durations := spriteDurations(sprite)
	images := map[int]*image.NRGBA{}
	img := func(f int) (*image.NRGBA, error) {
		if m, ok := images[f]; ok {
			return m, nil
		}
		m, err := frameImage(doc, id, f, o.Scale)
		images[f] = m
		return m, err
	}
	switch o.Format {
	case SpriteSheet:
		return spriteSheet(doc, sprite, run, durations, w, h, base, o, img)
	case SpriteGIF, SpriteWebP:
		dir := "forward"
		if o.Tag != "" {
			dir = run.tags[0].Direction
		}
		order := playOrder(run.frames, dir)
		frames := make([]*image.NRGBA, len(order))
		delays := make([]int, len(order))
		total := 0
		for i, f := range order {
			if frames[i], err = img(f); err != nil {
				return SpriteResult{}, err
			}
			delays[i] = durations[f]
			total += delays[i]
		}
		var data []byte
		var mime, ext string
		var warnings []string
		if o.Format == SpriteGIF {
			data, warnings, err = encodeGIF(frames, delays, o.Once)
			mime, ext = "image/gif", ".gif"
		} else {
			data, err = encodeAnimatedWebP(frames, delays, o.Once)
			mime, ext = "image/webp", ".webp"
		}
		if err != nil {
			return SpriteResult{}, err
		}
		return SpriteResult{Files: []SpriteFile{{base + ext, mime, data}}, Width: w, Height: h, Frames: len(order), Warnings: warnings}, nil
	case SpriteFrames:
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		for i, f := range run.frames {
			m, err := img(f)
			if err != nil {
				return SpriteResult{}, err
			}
			fw, err := zw.Create(fmt.Sprintf("%s-%d.png", base, i+1))
			if err != nil {
				return SpriteResult{}, err
			}
			if err := png.Encode(fw, m); err != nil {
				return SpriteResult{}, err
			}
		}
		if err := zw.Close(); err != nil {
			return SpriteResult{}, err
		}
		return SpriteResult{Files: []SpriteFile{{base + "-frames.zip", "application/zip", buf.Bytes()}}, Width: w, Height: h, Frames: len(run.frames)}, nil
	case SpriteFilmstrip:
		return spriteFilmstrip(doc, sprite, run, durations, w, h, base, o)
	case SpriteAse:
		return spriteAseprite(doc, sprite, run, durations, base)
	}
	return SpriteResult{}, fmt.Errorf("unsupported sprite format %q: expected sheet, gif, webp, frames, filmstrip or ase", o.Format)
}

type sheetRect struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

type sheetSize struct {
	W int `json:"w"`
	H int `json:"h"`
}

type sheetTag struct {
	Name      string `json:"name"`
	From      int    `json:"from"`
	To        int    `json:"to"`
	Direction string `json:"direction"`
	Repeat    *int   `json:"repeat,omitempty"`
}

type sheetRigBone struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	ParentID      *string `json:"parentId"`
	X             float64 `json:"x"`
	Y             float64 `json:"y"`
	Rotation      float64 `json:"rotation"`
	Length        float64 `json:"length"`
	WorldX        float64 `json:"worldX"`
	WorldY        float64 `json:"worldY"`
	WorldRotation float64 `json:"worldRotation"`
	TipX          float64 `json:"tipX"`
	TipY          float64 `json:"tipY"`
}

type sheetRig struct {
	RotationFilter string                    `json:"rotationFilter,omitempty"`
	Bones          []sheetRigBone            `json:"bones"`
	Bindings       map[string]string         `json:"bindings"`
	Poses          map[string]map[string]any `json:"poses"`
}

func spriteSheetRig(doc *core.Document, sprite *core.Node, frames []int) *sheetRig {
	rig := sprite.Obj("rig")
	if rig == nil || len(rig.Arr("bones")) == 0 {
		return nil
	}
	rawBones := rig.Arr("bones")
	world := core.RigWorldBones(rig, nil)
	bones := make([]sheetRigBone, 0, len(world))
	for i, wb := range world {
		rb, _ := rawBones[i].(*core.Node)
		if rb == nil {
			continue
		}
		var par *string
		if s, ok := wb.ParentID.(string); ok && s != "" {
			par = &s
		}
		bones = append(bones, sheetRigBone{
			ID: wb.ID, Name: wb.Name, ParentID: par,
			X: rb.Num("x"), Y: rb.Num("y"), Rotation: rb.Num("rotation"), Length: rb.Num("length"),
			WorldX: wb.X, WorldY: wb.Y, WorldRotation: wb.Rotation, TipX: wb.TipX, TipY: wb.TipY,
		})
	}
	bindings := map[string]string{}
	for _, lid := range sprite.Strings("children") {
		if l := core.GetNode(doc, lid); l != nil && l.Str("type") == "sprite_layer" && l.Has("boneId") {
			bindings[lid] = l.Str("boneId")
		}
	}
	poses := map[string]map[string]any{}
	if allPoses := rig.Obj("poses"); allPoses != nil {
		for _, f := range frames {
			key := strconv.Itoa(f)
			fp := allPoses.Obj(key)
			if fp == nil || fp.Len() == 0 {
				continue
			}
			m := map[string]any{}
			for _, bid := range fp.Keys() {
				bp := fp.Obj(bid)
				if bp == nil {
					continue
				}
				entry := map[string]any{}
				if bp.Has("dx") {
					entry["dx"] = bp.Num("dx")
				}
				if bp.Has("dy") {
					entry["dy"] = bp.Num("dy")
				}
				if bp.Has("rotation") {
					entry["rotation"] = bp.Num("rotation")
				}
				m[bid] = entry
			}
			if len(m) > 0 {
				poses[key] = m
			}
		}
	}
	return &sheetRig{RotationFilter: rig.Str("rotationFilter"), Bones: bones, Bindings: bindings, Poses: poses}
}

func spriteSheet(doc *core.Document, sprite *core.Node, run spriteRun, durations []int, w, h int, base string, o SpriteOptions, img func(int) (*image.NRGBA, error)) (SpriteResult, error) {
	n := len(run.frames)
	cols, _ := sheetGrid(n, o.Layout)
	sw, sh := SpriteSheetSize(w, h, n, 1, o.Padding, o.Layout)
	if sw > spriteMaxOut || sh > spriteMaxOut {
		return SpriteResult{}, fmt.Errorf("the sheet would be %d×%d px; the cap is %d px per side", sw, sh, spriteMaxOut)
	}
	sheet := image.NewNRGBA(image.Rect(0, 0, sw, sh))
	rects := make([]sheetRect, n)
	for i, f := range run.frames {
		m, err := img(f)
		if err != nil {
			return SpriteResult{}, err
		}
		x, y := (i%cols)*(w+o.Padding), (i/cols)*(h+o.Padding)
		draw.Draw(sheet, image.Rect(x, y, x+w, y+h), m, image.Point{}, draw.Src)
		rects[i] = sheetRect{x, y, w, h}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, sheet); err != nil {
		return SpriteResult{}, err
	}
	imageName := base + "-sheet.png"
	if o.JSON == "godot" {
		tres := godotSpriteFrames(run, durations, rects, imageName)
		return SpriteResult{
			Files:  []SpriteFile{{imageName, "image/png", pngBuf.Bytes()}, {base + ".tres", "text/plain; charset=utf-8", tres}},
			Width:  sw,
			Height: sh,
			Frames: n,
		}, nil
	}
	tags := make([]sheetTag, 0, len(run.tags))
	for _, t := range run.tags {
		tags = append(tags, sheetTag(t))
	}
	var meta any
	if o.JSON == "aseprite" {
		type aseFrame struct {
			Filename         string    `json:"filename"`
			Frame            sheetRect `json:"frame"`
			Rotated          bool      `json:"rotated"`
			Trimmed          bool      `json:"trimmed"`
			SpriteSourceSize sheetRect `json:"spriteSourceSize"`
			SourceSize       sheetSize `json:"sourceSize"`
			Duration         int       `json:"duration"`
		}
		frames := make([]aseFrame, n)
		for i, f := range run.frames {
			frames[i] = aseFrame{fmt.Sprintf("%s %d", base, i), rects[i], false, false, sheetRect{0, 0, w, h}, sheetSize{w, h}, durations[f]}
		}
		aseTags := make([]aseFrameTag, 0, len(run.tags))
		for _, t := range run.tags {
			at := aseFrameTag{Name: t.Name, From: t.From, To: t.To, Direction: t.Direction}
			if t.Repeat != nil {
				at.Repeat = strconv.Itoa(*t.Repeat)
			}
			aseTags = append(aseTags, at)
		}
		meta = map[string]any{
			"frames": frames,
			"meta": map[string]any{
				"app": "https://paprikaspice.org", "version": "1", "image": imageName, "format": "RGBA8888",
				"size": sheetSize{sw, sh}, "scale": fmt.Sprint(o.Scale), "frameTags": aseTags, "layers": spriteSheetLayers(doc, sprite), "slices": spriteSheetAseSlices(sprite, o.Scale),
			},
		}
	} else {
		type ownFrame struct {
			Frame    int `json:"frame"`
			X        int `json:"x"`
			Y        int `json:"y"`
			W        int `json:"w"`
			H        int `json:"h"`
			Duration int `json:"duration"`
		}
		frames := make([]ownFrame, n)
		for i, f := range run.frames {
			frames[i] = ownFrame{f, rects[i].X, rects[i].Y, w, h, durations[f]}
		}
		m := map[string]any{
			"image": imageName, "size": sheetSize{sw, sh}, "frameSize": sheetSize{w, h},
			"scale": o.Scale, "frames": frames, "tags": tags, "animations": spriteSheetAnimations(run, durations),
		}
		if rigMeta := spriteSheetRig(doc, sprite, run.frames); rigMeta != nil {
			m["rig"] = rigMeta
		}
		if rawSlices := sprite.Arr("slices"); len(rawSlices) > 0 {
			m["slices"] = rawSlices
		}
		meta = m
	}
	js, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return SpriteResult{}, err
	}
	return SpriteResult{
		Files:  []SpriteFile{{imageName, "image/png", pngBuf.Bytes()}, {base + "-sheet.json", "application/json", append(js, '\n')}},
		Width:  sw,
		Height: sh,
		Frames: n,
	}, nil
}

func encodeGIF(frames []*image.NRGBA, delays []int, once bool) ([]byte, []string, error) {
	seen := map[color.RGBA]uint8{}
	pal := color.Palette{color.RGBA{}}
	exact := true
	for _, m := range frames {
		for i := 0; i < len(m.Pix) && exact; i += 4 {
			if m.Pix[i+3] < 128 {
				continue
			}
			c := color.RGBA{m.Pix[i], m.Pix[i+1], m.Pix[i+2], 255}
			if _, ok := seen[c]; ok {
				continue
			}
			if len(pal) == 256 {
				exact = false
				break
			}
			seen[c] = uint8(len(pal))
			pal = append(pal, c)
		}
	}
	var warnings []string
	if !exact {
		pal = append(color.Palette{color.RGBA{}}, palette.Plan9[:255]...)
		warnings = append(warnings, "the sprite has more than 255 colors: the GIF maps them to a fixed 255-color palette")
	}
	g := &gif.GIF{LoopCount: 0}
	if once {
		g.LoopCount = -1
	}
	for k, m := range frames {
		b := m.Bounds()
		p := image.NewPaletted(b, pal)
		for y := range b.Dy() {
			for x := range b.Dx() {
				o := y*m.Stride + x*4
				if m.Pix[o+3] < 128 {
					continue
				}
				c := color.RGBA{m.Pix[o], m.Pix[o+1], m.Pix[o+2], 255}
				if idx, ok := seen[c]; ok && exact {
					p.Pix[y*p.Stride+x] = idx
				} else {
					p.Pix[y*p.Stride+x] = uint8(1 + pal[1:].Index(c))
				}
			}
		}
		g.Image = append(g.Image, p)
		g.Delay = append(g.Delay, max(1, (delays[k]+5)/10))
		g.Disposal = append(g.Disposal, gif.DisposalBackground)
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, g); err != nil {
		return nil, nil, err
	}
	return buf.Bytes(), warnings, nil
}

func encodeAnimatedWebP(frames []*image.NRGBA, delays []int, once bool) ([]byte, error) {
	anim := &webp.WEBP{Delay: delays}
	if once {
		anim.LoopCount = 1
	}
	for _, m := range frames {
		anim.Image = append(anim.Image, m)
	}
	var buf bytes.Buffer
	if err := webp.EncodeAll(&buf, anim, webp.Options{Lossless: true, Exact: true}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
