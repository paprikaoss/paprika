package aseprite

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

const (
	headerSize       = 128
	fileMagic        = 0xA5E0
	frameMagic       = 0xF1FA
	maxSide          = 1 << 14
	maxCelBytes      = 64 << 20
	maxTotalCelBytes = 128 << 20
	maxFrames        = 4096
)

const (
	LayerImage   = 0
	LayerGroup   = 1
	LayerTilemap = 2
)

type Color struct {
	R, G, B, A uint8
	Name       string
}

type Layer struct {
	Name       string
	Type       int
	ChildLevel int
	Visible    bool
	Background bool
	Reference  bool
	BlendMode  int
	Opacity    uint8
}

type Cel struct {
	Layer   int
	X, Y    int
	W, H    int
	Opacity uint8
	ZIndex  int
	Link    int
	Tilemap bool
	Pixels  []byte
}

type Frame struct {
	Duration int
	Cels     []Cel
}

type Tag struct {
	Name      string
	From, To  int
	Direction string
	Repeat    int
}

type Slice struct {
	Name                               string
	X, Y, W, H                         int
	HasNineSlice                       bool
	CenterX, CenterY, CenterW, CenterH int
	HasPivot                           bool
	PivotX, PivotY                     int
}

type File struct {
	Width, Height    int
	Depth            int
	TransparentIndex int
	Palette          []Color
	Layers           []Layer
	Frames           []Frame
	Tags             []Tag
	Slices           int
	SliceList        []Slice
	Tilesets         int
}

func IsAseprite(data []byte) bool {
	return len(data) >= 6 && binary.LittleEndian.Uint16(data[4:6]) == fileMagic
}

func (f *File) BytesPerPixel() int {
	switch f.Depth {
	case 8:
		return 1
	case 16:
		return 2
	}
	return 4
}

type reader struct {
	b   []byte
	off int
	err error
}

func (r *reader) need(n int) bool {
	if r.err != nil {
		return false
	}
	if n < 0 || r.off+n > len(r.b) {
		r.err = errors.New("unexpected end of data")
		return false
	}
	return true
}

func (r *reader) u8() int {
	if !r.need(1) {
		return 0
	}
	r.off++
	return int(r.b[r.off-1])
}

func (r *reader) u16() int {
	if !r.need(2) {
		return 0
	}
	r.off += 2
	return int(binary.LittleEndian.Uint16(r.b[r.off-2:]))
}

func (r *reader) i16() int { return int(int16(r.u16())) }

func (r *reader) u32() int {
	if !r.need(4) {
		return 0
	}
	r.off += 4
	return int(binary.LittleEndian.Uint32(r.b[r.off-4:]))
}

func (r *reader) skip(n int) {
	if r.need(n) {
		r.off += n
	}
}

func (r *reader) bytes(n int) []byte {
	if !r.need(n) {
		return nil
	}
	r.off += n
	return r.b[r.off-n : r.off]
}

func (r *reader) str() string { return string(r.bytes(r.u16())) }

var directions = []string{"forward", "reverse", "pingpong", "pingpong_reverse"}

func Decode(data []byte) (*File, error) {
	if len(data) < headerSize || !IsAseprite(data) {
		return nil, errors.New("not an Aseprite file (bad magic number)")
	}
	h := &reader{b: data[:headerSize]}
	h.skip(6)
	f := &File{}
	frames := h.u16()
	f.Width, f.Height, f.Depth = h.u16(), h.u16(), h.u16()
	flags := h.u32()
	speed := h.u16()
	h.skip(8)
	f.TransparentIndex = h.u8()
	h.skip(3)
	colors := h.u16()
	if f.Depth != 8 && f.Depth != 16 && f.Depth != 32 {
		return nil, fmt.Errorf("unsupported color depth %d (expected 8, 16 or 32)", f.Depth)
	}
	if f.Width < 1 || f.Height < 1 || f.Width > maxSide || f.Height > maxSide {
		return nil, fmt.Errorf("invalid canvas size %d×%d", f.Width, f.Height)
	}
	if frames < 1 {
		return nil, errors.New("the file has no frames")
	}
	if frames > maxFrames {
		return nil, fmt.Errorf("too many frames: %d (limit %d)", frames, maxFrames)
	}
	r := &reader{b: data, off: headerSize}
	var newPalette bool
	var oldPalette []Color
	totalCelBytes := 0
	for i := range frames {
		start := r.off
		size := r.u32()
		if r.u16() != frameMagic {
			if r.err != nil {
				return nil, fmt.Errorf("frame %d: %w", i, r.err)
			}
			return nil, fmt.Errorf("frame %d: bad frame magic number", i)
		}
		chunks := r.u16()
		duration := r.u16()
		r.skip(2)
		if n := r.u32(); n != 0 {
			chunks = n
		}
		if r.err != nil {
			return nil, fmt.Errorf("frame %d: %w", i, r.err)
		}
		if duration == 0 {
			duration = speed
		}
		frame := Frame{Duration: duration}
		end := start + size
		if size < 16 || end > len(data) {
			return nil, fmt.Errorf("frame %d: invalid size %d", i, size)
		}
		for c := 0; c < chunks && r.off < end; c++ {
			cs := r.off
			csize := r.u32()
			ctype := r.u16()
			if r.err != nil || csize < 6 || cs+csize > end {
				return nil, fmt.Errorf("frame %d: invalid chunk", i)
			}
			cr := &reader{b: data[:cs+csize], off: r.off}
			var err error
			switch ctype {
			case 0x0004, 0x0011:
				if !newPalette {
					oldPalette = readOldPalette(cr, ctype == 0x0011, oldPalette)
				}
			case 0x2019:
				newPalette = true
				f.Palette = readPalette(cr, f.Palette)
			case 0x2004:
				f.Layers = append(f.Layers, readLayer(cr, flags))
			case 0x2005:
				var cel Cel
				cel, err = readCel(cr, f.BytesPerPixel(), &totalCelBytes)
				if err == nil {
					frame.Cels = append(frame.Cels, cel)
				}
			case 0x2018:
				f.Tags = append(f.Tags, readTags(cr)...)
			case 0x2022:
				f.Slices++
				if sl, ok := readSlice(cr); ok {
					f.SliceList = append(f.SliceList, sl)
				}
			case 0x2023:
				f.Tilesets++
			}
			if err == nil {
				err = cr.err
			}
			if err != nil {
				return nil, fmt.Errorf("frame %d, chunk 0x%04x: %w", i, ctype, err)
			}
			r.off = cs + csize
		}
		r.off = end
		f.Frames = append(f.Frames, frame)
	}
	if !newPalette {
		f.Palette = oldPalette
	}
	if colors > 0 && len(f.Palette) > colors && f.Depth == 8 {
		f.Palette = f.Palette[:colors]
	}
	for _, fr := range f.Frames {
		for _, c := range fr.Cels {
			if c.Layer >= len(f.Layers) {
				return nil, fmt.Errorf("a cel points to layer %d; the file has %d layer(s)", c.Layer, len(f.Layers))
			}
			if c.Link >= len(f.Frames) {
				return nil, fmt.Errorf("a linked cel points to frame %d; the file has %d frame(s)", c.Link, len(f.Frames))
			}
		}
	}
	return f, nil
}

func grow(p []Color, n int) []Color {
	for len(p) < n {
		p = append(p, Color{A: 255})
	}
	return p
}

func readOldPalette(r *reader, six bool, p []Color) []Color {
	packets := r.u16()
	idx := 0
	for range packets {
		idx += r.u8()
		n := r.u8()
		if n == 0 {
			n = 256
		}
		for range n {
			c := Color{R: uint8(r.u8()), G: uint8(r.u8()), B: uint8(r.u8()), A: 255}
			if six {
				c.R, c.G, c.B = c.R*255/63, c.G*255/63, c.B*255/63
			}
			if r.err != nil || idx > 255 {
				return p
			}
			p = grow(p, idx+1)
			p[idx] = c
			idx++
		}
	}
	return p
}

func readPalette(r *reader, p []Color) []Color {
	size, from, to := r.u32(), r.u32(), r.u32()
	r.skip(8)
	if r.err != nil || size > 65536 || to < from || to >= size {
		r.err = errors.New("invalid palette range")
		return p
	}
	p = grow(p, size)[:size]
	for i := from; i <= to; i++ {
		fl := r.u16()
		c := Color{R: uint8(r.u8()), G: uint8(r.u8()), B: uint8(r.u8()), A: uint8(r.u8())}
		if fl&1 != 0 {
			c.Name = r.str()
		}
		p[i] = c
	}
	return p
}

func readLayer(r *reader, headerFlags int) Layer {
	fl := r.u16()
	l := Layer{Type: r.u16(), ChildLevel: r.u16(), Visible: fl&1 != 0, Background: fl&8 != 0, Reference: fl&64 != 0}
	r.skip(4)
	l.BlendMode = r.u16()
	l.Opacity = uint8(r.u8())
	if headerFlags&1 == 0 {
		l.Opacity = 255
	}
	r.skip(3)
	l.Name = r.str()
	return l
}

func readCel(r *reader, bpp int, totalBytes *int) (Cel, error) {
	c := Cel{Layer: r.u16(), X: r.i16(), Y: r.i16(), Opacity: uint8(r.u8()), Link: -1}
	kind := r.u16()
	c.ZIndex = r.i16()
	r.skip(5)
	switch kind {
	case 1:
		c.Link = r.u16()
	case 0, 2:
		c.W, c.H = r.u16(), r.u16()
		if r.err != nil {
			return c, r.err
		}
		if c.W < 1 || c.H < 1 || uint64(c.W)*uint64(c.H)*uint64(bpp) > maxCelBytes {
			return c, fmt.Errorf("invalid cel size %d×%d", c.W, c.H)
		}
		n := c.W * c.H * bpp
		if *totalBytes+n > maxTotalCelBytes {
			return c, fmt.Errorf("decoded cel data exceeds the %d MiB limit", maxTotalCelBytes>>20)
		}
		*totalBytes += n
		rest := r.bytes(len(r.b) - r.off)
		if kind == 0 {
			if len(rest) < n {
				return c, errors.New("raw cel is shorter than its size")
			}
			c.Pixels = append([]byte(nil), rest[:n]...)
			break
		}
		zr, err := zlib.NewReader(bytes.NewReader(rest))
		if err != nil {
			return c, fmt.Errorf("cel data: %w", err)
		}
		defer zr.Close()
		c.Pixels = make([]byte, n)
		if _, err := io.ReadFull(zr, c.Pixels); err != nil {
			return c, fmt.Errorf("cel data: %w", err)
		}
	case 3:
		c.Tilemap = true
	default:
		return c, fmt.Errorf("unknown cel type %d", kind)
	}
	return c, nil
}

func readTags(r *reader) []Tag {
	n := r.u16()
	r.skip(8)
	var tags []Tag
	for range n {
		t := Tag{From: r.u16(), To: r.u16()}
		d := r.u8()
		t.Repeat = r.u16()
		r.skip(10)
		t.Name = r.str()
		if r.err != nil {
			return tags
		}
		t.Direction = "forward"
		if d < len(directions) {
			t.Direction = directions[d]
		}
		tags = append(tags, t)
	}
	return tags
}

func (r *reader) i32() int {
	return int(int32(r.u32()))
}

func readSlice(r *reader) (Slice, bool) {
	if len(r.b)-r.off < 14 {
		return Slice{}, false
	}
	count := r.u32()
	flags := r.u32()
	r.skip(4) // reserved
	name := r.str()
	if r.err != nil || count == 0 || name == "" {
		r.err = nil
		return Slice{}, false
	}
	sl := Slice{Name: name}
	// Read the first key (frame 0 / initial geometry)
	_ = r.u32() // frame number
	sl.X = r.i32()
	sl.Y = r.i32()
	sl.W = r.u32()
	sl.H = r.u32()
	if flags&1 != 0 {
		sl.HasNineSlice = true
		sl.CenterX = r.i32()
		sl.CenterY = r.i32()
		sl.CenterW = r.u32()
		sl.CenterH = r.u32()
	}
	if flags&2 != 0 {
		sl.HasPivot = true
		sl.PivotX = r.i32()
		sl.PivotY = r.i32()
	}
	if r.err != nil || sl.W < 1 || sl.H < 1 {
		r.err = nil
		return Slice{}, false
	}
	return sl, true
}
