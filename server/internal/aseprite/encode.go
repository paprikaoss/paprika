package aseprite

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"fmt"
)

type encBuf struct{ bytes.Buffer }

func (b *encBuf) u8(v int)   { b.WriteByte(byte(v)) }
func (b *encBuf) u16(v int)  { _ = binary.Write(b, binary.LittleEndian, uint16(v)) }
func (b *encBuf) i16(v int)  { _ = binary.Write(b, binary.LittleEndian, int16(v)) }
func (b *encBuf) u32(v int)  { _ = binary.Write(b, binary.LittleEndian, uint32(v)) }
func (b *encBuf) i32(v int)  { _ = binary.Write(b, binary.LittleEndian, int32(v)) }
func (b *encBuf) zero(n int) { b.Write(make([]byte, n)) }
func (b *encBuf) str(s string) {
	b.u16(len(s))
	b.WriteString(s)
}

func writeChunk(out *encBuf, kind int, body []byte) {
	out.u32(len(body) + 6)
	out.u16(kind)
	out.Write(body)
}

var encodeTagDirs = map[string]int{
	"forward":          0,
	"reverse":          1,
	"pingpong":         2,
	"pingpong_reverse": 3,
}

// Encode serializes a File into the standard Aseprite binary format (.ase / .aseprite).
func Encode(f *File) ([]byte, error) {
	if f == nil || f.Width < 1 || f.Height < 1 {
		return nil, fmt.Errorf("invalid sprite dimensions")
	}
	if f.Depth != 8 && f.Depth != 32 {
		return nil, fmt.Errorf("unsupported color depth %d (expected 8 or 32)", f.Depth)
	}
	if len(f.Frames) == 0 {
		return nil, fmt.Errorf("sprite has no frames")
	}

	var frames encBuf
	for i, fr := range f.Frames {
		var chunks encBuf
		n := 0
		if i == 0 {
			for _, l := range f.Layers {
				var c encBuf
				flags := 0
				if l.Visible {
					flags |= 1
				}
				if l.Background {
					flags |= 8
				}
				if l.Reference {
					flags |= 64
				}
				c.u16(flags)
				c.u16(l.Type)
				c.u16(l.ChildLevel)
				c.zero(4) // default width/height
				c.u16(l.BlendMode)
				c.u8(int(l.Opacity))
				c.zero(3)
				c.str(l.Name)
				writeChunk(&chunks, 0x2004, c.Bytes())
				n++
			}
			if len(f.Palette) > 0 {
				var c encBuf
				c.u32(len(f.Palette))
				c.u32(0)
				c.u32(len(f.Palette) - 1)
				c.zero(8)
				for _, p := range f.Palette {
					if p.Name != "" {
						c.u16(1)
					} else {
						c.u16(0)
					}
					c.u8(int(p.R))
					c.u8(int(p.G))
					c.u8(int(p.B))
					c.u8(int(p.A))
					if p.Name != "" {
						c.str(p.Name)
					}
				}
				writeChunk(&chunks, 0x2019, c.Bytes())
				n++
			}
			if len(f.Tags) > 0 {
				var c encBuf
				c.u16(len(f.Tags))
				c.zero(8)
				for _, t := range f.Tags {
					c.u16(t.From)
					c.u16(t.To)
					c.u8(encodeTagDirs[t.Direction])
					c.u16(t.Repeat)
					c.zero(10)
					c.str(t.Name)
				}
				writeChunk(&chunks, 0x2018, c.Bytes())
				n++
			}
			for _, sl := range f.SliceList {
				var c encBuf
				flags := 0
				if sl.HasNineSlice {
					flags |= 1
				}
				if sl.HasPivot {
					flags |= 2
				}
				c.u32(1) // 1 key
				c.u32(flags)
				c.u32(0) // reserved
				c.str(sl.Name)
				c.u32(0) // frame 0
				c.i32(sl.X)
				c.i32(sl.Y)
				c.u32(sl.W)
				c.u32(sl.H)
				if sl.HasNineSlice {
					c.i32(sl.CenterX)
					c.i32(sl.CenterY)
					c.u32(sl.CenterW)
					c.u32(sl.CenterH)
				}
				if sl.HasPivot {
					c.i32(sl.PivotX)
					c.i32(sl.PivotY)
				}
				writeChunk(&chunks, 0x2022, c.Bytes())
				n++
			}
		}

		for _, cel := range fr.Cels {
			var c encBuf
			c.u16(cel.Layer)
			c.i16(cel.X)
			c.i16(cel.Y)
			c.u8(int(cel.Opacity))
			if cel.Link >= 0 {
				c.u16(1) // linked cel
				c.i16(cel.ZIndex)
				c.zero(5)
				c.u16(cel.Link)
			} else {
				c.u16(2) // compressed image cel
				c.i16(cel.ZIndex)
				c.zero(5)
				c.u16(cel.W)
				c.u16(cel.H)
				zw := zlib.NewWriter(&c)
				if _, err := zw.Write(cel.Pixels); err != nil {
					return nil, err
				}
				if err := zw.Close(); err != nil {
					return nil, err
				}
			}
			writeChunk(&chunks, 0x2005, c.Bytes())
			n++
		}

		dur := fr.Duration
		if dur < 1 {
			dur = 100
		}
		if dur > 65535 {
			dur = 65535
		}
		frames.u32(16 + chunks.Len())
		frames.u16(frameMagic)
		frames.u16(min(n, 0xFFFF))
		frames.u16(dur)
		frames.zero(2)
		frames.u32(n)
		frames.Write(chunks.Bytes())
	}

	var out encBuf
	out.u32(headerSize + frames.Len())
	out.u16(fileMagic)
	out.u16(len(f.Frames))
	out.u16(f.Width)
	out.u16(f.Height)
	out.u16(f.Depth)
	out.u32(1) // layer opacity has valid value
	out.u16(100)
	out.zero(8)
	out.u8(f.TransparentIndex)
	out.zero(3)
	out.u16(len(f.Palette))
	out.zero(headerSize - out.Len())
	out.Write(frames.Bytes())
	return out.Bytes(), nil
}
