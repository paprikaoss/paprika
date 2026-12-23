package export

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/color/palette"
	"image/draw"
	"image/gif"
	"math"
	"strings"

	"github.com/gen2brain/avif"
	"github.com/gen2brain/webp"
	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	VideoFormatMP4          = "mp4"
	VideoFormatWebM         = "webm"
	VideoFormatGIF          = "gif"
	VideoFormatAnimatedWebP = "animated-webp"
)

// VideoOptions configures animated frame video export.
type VideoOptions struct {
	Format string
	FPS    int
	Scale  float64
	Loop   *bool
}

// VideoResult holds the encoded animated video bytes and metadata.
type VideoResult struct {
	Data       []byte
	Mime       string
	Ext        string
	Format     string
	Width      int
	Height     int
	Frames     int
	FPS        int
	DurationMs int
	Loop       bool
	Scale      float64
	Warnings   []string
}

// FrameRasterizer renders a single frame document to an RGBA image.
// Returning (img, usedScale, warnings, err).
type FrameRasterizer func(doc *core.Document, rootID string, scale float64) (image.Image, float64, []string, error)

// IsVideoFormat reports whether format is one of the supported animated video export formats.
func IsVideoFormat(format string) bool {
	switch NormalizeVideoFormat(format) {
	case VideoFormatMP4, VideoFormatWebM, VideoFormatGIF, VideoFormatAnimatedWebP:
		return true
	default:
		return false
	}
}

// NormalizeVideoFormat normalizes video format names.
func NormalizeVideoFormat(format string) string {
	return strings.ToLower(strings.TrimSpace(format))
}

// ExportVideo renders an animated frame across its deterministic timeline into MP4 (AV1), WebM (AV1), GIF, or animated WebP.
func ExportVideo(doc *core.Document, rootID string, opts VideoOptions, rasterize FrameRasterizer) (VideoResult, error) {
	format := NormalizeVideoFormat(opts.Format)
	if format == "" {
		format = VideoFormatMP4
	}
	if !IsVideoFormat(format) {
		return VideoResult{}, fmt.Errorf("unsupported video format %q: expected mp4, webm, gif, or animated-webp", opts.Format)
	}
	scale := opts.Scale
	if scale <= 0 {
		scale = 1
	}
	if scale < 0.25 || scale > 2 {
		return VideoResult{}, fmt.Errorf("video scale must be between 0.25 and 2 (got %g)", scale)
	}

	plan, err := core.PlanFrameAnimationVideo(doc, rootID, opts.FPS, opts.Loop)
	if err != nil {
		return VideoResult{}, err
	}

	// Clamp scale so output never exceeds VideoMaxSide on either side.
	frameNode := core.GetNode(doc, rootID)
	fw, fh := frameNode.Num("width"), frameNode.Num("height")
	usedScale := scale
	var warnings []string
	if fw > 0 && fh > 0 {
		maxAllowed := math.Min(float64(core.VideoMaxSide)/fw, float64(core.VideoMaxSide)/fh)
		if maxAllowed > 0 && usedScale > maxAllowed {
			usedScale = math.Max(0.25, maxAllowed)
			warnings = append(warnings, fmt.Sprintf("scale lowered from %.2g to %.2g to stay within %d px video side cap", scale, usedScale, core.VideoMaxSide))
		}
	}

	if rasterize == nil {
		rasterize = func(d *core.Document, id string, s float64) (image.Image, float64, []string, error) {
			img, w, err := Rasterize(d, id, s)
			return img, s, w, err
		}
	}

	needsEven := format == VideoFormatMP4 || format == VideoFormatWebM
	frames := make([]*image.NRGBA, 0, plan.FrameCount)
	warnSeen := map[string]bool{}
	for _, w := range warnings {
		warnSeen[w] = true
	}

	var targetW, targetH int
	for i, tMs := range plan.TimestampsMs {
		frameDoc := core.FrameAnimationDocAt(doc, rootID, float64(tMs))
		rawImg, actualScale, fWarns, err := rasterize(frameDoc, rootID, usedScale)
		if err != nil {
			return VideoResult{}, fmt.Errorf("render frame %d (t=%dms): %w", i, tMs, err)
		}
		if i == 0 && actualScale > 0 {
			usedScale = actualScale
		}
		for _, w := range fWarns {
			if !warnSeen[w] {
				warnSeen[w] = true
				warnings = append(warnings, w)
			}
		}
		b := rawImg.Bounds()
		if i == 0 {
			targetW, targetH = max(1, b.Dx()), max(1, b.Dy())
			if needsEven {
				if targetW%2 != 0 {
					targetW++
				}
				if targetH%2 != 0 {
					targetH++
				}
			}
		}
		frames = append(frames, normalizeVideoFrame(rawImg, targetW, targetH, needsEven))
	}

	delaysMs := make([]int, len(frames))
	for i := range delaysMs {
		delaysMs[i] = plan.DelayMs
	}

	var data []byte
	var mime, ext string
	switch format {
	case VideoFormatMP4:
		track, err := encodeAV1Track(frames, plan.FPS, plan.Loop)
		if err != nil {
			return VideoResult{}, err
		}
		data = muxAV1ToMP4(track)
		mime, ext = "video/mp4", ".mp4"
	case VideoFormatWebM:
		track, err := encodeAV1Track(frames, plan.FPS, plan.Loop)
		if err != nil {
			return VideoResult{}, err
		}
		data = muxAV1ToWebM(track)
		mime, ext = "video/webm", ".webm"
	case VideoFormatGIF:
		var gifWarns []string
		data, gifWarns, err = encodeVideoGIF(frames, delaysMs, !plan.Loop)
		if err != nil {
			return VideoResult{}, err
		}
		warnings = append(warnings, gifWarns...)
		mime, ext = "image/gif", ".gif"
	case VideoFormatAnimatedWebP:
		data, err = encodeVideoWebP(frames, delaysMs, !plan.Loop)
		if err != nil {
			return VideoResult{}, err
		}
		mime, ext = "image/webp", ".webp"
	}

	return VideoResult{
		Data:       data,
		Mime:       mime,
		Ext:        ext,
		Format:     format,
		Width:      targetW,
		Height:     targetH,
		Frames:     len(frames),
		FPS:        plan.FPS,
		DurationMs: plan.DurationMs,
		Loop:       plan.Loop,
		Scale:      usedScale,
		Warnings:   warnings,
	}, nil
}

// normalizeVideoFrame ensures every frame has identical (w, h) bounds.
// For opaque video codecs (MP4/WebM) it composites over solid white so libavif encodes a single primary video track without an auxiliary alpha track.
func normalizeVideoFrame(src image.Image, w, h int, opaque bool) *image.NRGBA {
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	if opaque {
		draw.Draw(dst, dst.Bounds(), image.NewUniform(color.NRGBA{255, 255, 255, 255}), image.Point{}, draw.Src)
		draw.Draw(dst, src.Bounds().Sub(src.Bounds().Min).Intersect(dst.Bounds()), src, src.Bounds().Min, draw.Over)
		// Force alpha=255 so libavif emits a single video track (no alpha aux track).
		for i := 3; i < len(dst.Pix); i += 4 {
			dst.Pix[i] = 255
		}
		return dst
	}
	draw.Draw(dst, src.Bounds().Sub(src.Bounds().Min).Intersect(dst.Bounds()), src, src.Bounds().Min, draw.Src)
	return dst
}

func encodeVideoGIF(frames []*image.NRGBA, delaysMs []int, once bool) ([]byte, []string, error) {
	// Check if all frames fit in an exact <= 255 color palette; otherwise use Plan9 + Floyd-Steinberg dithering.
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
		pal = append(color.Palette{}, palette.Plan9...)
		warnings = append(warnings, "frame animation has more than 255 colors: GIF quantized with Floyd-Steinberg dithering")
	}
	g := &gif.GIF{LoopCount: 0}
	if once {
		g.LoopCount = -1
	}
	for k, m := range frames {
		b := m.Bounds()
		p := image.NewPaletted(b, pal)
		if exact {
			for y := range b.Dy() {
				for x := range b.Dx() {
					o := y*m.Stride + x*4
					if m.Pix[o+3] < 128 {
						continue
					}
					c := color.RGBA{m.Pix[o], m.Pix[o+1], m.Pix[o+2], 255}
					p.Pix[y*p.Stride+x] = seen[c]
				}
			}
		} else {
			// Composite transparent pixels on white before Floyd-Steinberg dithering for crisp UI output.
			flat := normalizeVideoFrame(m, b.Dx(), b.Dy(), true)
			draw.FloydSteinberg.Draw(p, b, flat, b.Min)
		}
		g.Image = append(g.Image, p)
		g.Delay = append(g.Delay, max(1, (delaysMs[k]+5)/10))
		g.Disposal = append(g.Disposal, gif.DisposalBackground)
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, g); err != nil {
		return nil, nil, err
	}
	return buf.Bytes(), warnings, nil
}

func encodeVideoWebP(frames []*image.NRGBA, delaysMs []int, once bool) ([]byte, error) {
	anim := &webp.WEBP{Delay: delaysMs}
	if once {
		anim.LoopCount = 1
	}
	for _, m := range frames {
		anim.Image = append(anim.Image, m)
	}
	var buf bytes.Buffer
	if err := webp.EncodeAll(&buf, anim, webp.Options{Quality: 88}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ---------------------------------------------------------------------------
// Pure-Go AV1 track extraction (from avif.EncodeAll) + MP4 & WebM muxing
// ---------------------------------------------------------------------------

type av1Sample struct {
	data          []byte
	durationTicks uint32
	keyframe      bool
}

type av1Track struct {
	width     uint32
	height    uint32
	timescale uint32
	av1C      []byte
	samples   []av1Sample
}

func encodeAV1Track(frames []*image.NRGBA, fps int, loop bool) (*av1Track, error) {
	if len(frames) == 0 {
		return nil, errors.New("cannot encode empty video")
	}
	imgs := make([]image.Image, len(frames))
	delays := make([]float64, len(frames))
	dt := 1.0 / float64(fps)
	for i, f := range frames {
		imgs[i] = f
		delays[i] = dt
	}
	loopCount := 0
	if !loop {
		loopCount = 1
	}
	var raw bytes.Buffer
	if err := avif.EncodeAll(&raw, &avif.AVIF{
		Image:     imgs,
		Delay:     delays,
		LoopCount: loopCount,
	}, avif.Options{
		Quality:           72,
		Speed:             9,
		ChromaSubsampling: image.YCbCrSubsampleRatio420,
	}); err != nil {
		return nil, fmt.Errorf("encode AV1 sequence: %w", err)
	}
	return extractAV1TrackFromISOBMFF(raw.Bytes(), uint32(frames[0].Bounds().Dx()), uint32(frames[0].Bounds().Dy()), uint32(fps))
}

type isoBox struct {
	kind   string
	start  int
	header int
	end    int
}

func iterISOBoxes(data []byte, start, end int) []isoBox {
	var out []isoBox
	pos := start
	for pos+8 <= end {
		size32 := binary.BigEndian.Uint32(data[pos : pos+4])
		kind := string(data[pos+4 : pos+8])
		hdr := 8
		var size int64
		switch size32 {
		case 0:
			size = int64(end - pos)
		case 1:
			if pos+16 > end {
				return out
			}
			size = int64(binary.BigEndian.Uint64(data[pos+8 : pos+16]))
			hdr = 16
		default:
			size = int64(size32)
		}
		if size < int64(hdr) || int64(pos)+size > int64(end) {
			break
		}
		out = append(out, isoBox{kind: kind, start: pos, header: hdr, end: pos + int(size)})
		pos += int(size)
	}
	return out
}

func findISOBox(data []byte, start, end int, kind string) (isoBox, bool) {
	for _, b := range iterISOBoxes(data, start, end) {
		if b.kind == kind {
			return b, true
		}
	}
	return isoBox{}, false
}

func extractAV1TrackFromISOBMFF(buf []byte, fallbackW, fallbackH, fps uint32) (*av1Track, error) {
	moov, ok := findISOBox(buf, 0, len(buf), "moov")
	if !ok {
		return nil, errors.New("AV1 stream missing moov box")
	}
	for _, b := range iterISOBoxes(buf, moov.start+moov.header, moov.end) {
		if b.kind != "trak" {
			continue
		}
		track, err := parseAV1Trak(buf, b, fallbackW, fallbackH, fps)
		if err == nil && track != nil {
			return track, nil
		}
	}
	return nil, errors.New("AV1 stream missing primary av01 video track")
}

func parseAV1Trak(buf []byte, trak isoBox, fallbackW, fallbackH, fps uint32) (*av1Track, error) {
	mdia, ok := findISOBox(buf, trak.start+trak.header, trak.end, "mdia")
	if !ok {
		return nil, errors.New("missing mdia")
	}
	// Read mdhd timescale
	timescale := fps * 1000
	if mdhd, ok := findISOBox(buf, mdia.start+mdia.header, mdia.end, "mdhd"); ok {
		p := mdhd.start + mdhd.header
		if p+4 <= mdhd.end {
			ver := buf[p]
			if ver == 0 && p+20 <= mdhd.end {
				if ts := binary.BigEndian.Uint32(buf[p+12 : p+16]); ts > 0 {
					timescale = ts
				}
			} else if ver == 1 && p+28 <= mdhd.end {
				if ts := binary.BigEndian.Uint32(buf[p+20 : p+24]); ts > 0 {
					timescale = ts
				}
			}
		}
	}
	minf, ok := findISOBox(buf, mdia.start+mdia.header, mdia.end, "minf")
	if !ok {
		return nil, errors.New("missing minf")
	}
	stbl, ok := findISOBox(buf, minf.start+minf.header, minf.end, "stbl")
	if !ok {
		return nil, errors.New("missing stbl")
	}
	stsd, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stsd")
	if !ok {
		return nil, errors.New("missing stsd")
	}
	// stsd FullBox header: 4 bytes version/flags + 4 bytes entry_count
	if stsd.start+stsd.header+8 > stsd.end {
		return nil, errors.New("truncated stsd")
	}
	av01, ok := findISOBox(buf, stsd.start+stsd.header+8, stsd.end, "av01")
	if !ok {
		return nil, errors.New("not an av01 track")
	}
	// VisualSampleEntry has 78 bytes of fixed header after the 8-byte box header
	vseStart := av01.start + av01.header
	if vseStart+78 > av01.end {
		return nil, errors.New("truncated av01 sample entry")
	}
	w := uint32(binary.BigEndian.Uint16(buf[vseStart+24 : vseStart+26]))
	h := uint32(binary.BigEndian.Uint16(buf[vseStart+26 : vseStart+28]))
	if w == 0 {
		w = fallbackW
	}
	if h == 0 {
		h = fallbackH
	}
	av1CBox, ok := findISOBox(buf, vseStart+78, av01.end, "av1C")
	if !ok {
		return nil, errors.New("av01 sample entry missing av1C")
	}
	av1C := append([]byte(nil), buf[av1CBox.start+av1CBox.header:av1CBox.end]...)

	// Parse stsz (sample sizes)
	stsz, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stsz")
	if !ok || stsz.start+stsz.header+12 > stsz.end {
		return nil, errors.New("missing stsz")
	}
	p := stsz.start + stsz.header + 4
	defaultSampleSize := binary.BigEndian.Uint32(buf[p : p+4])
	sampleCount := int(binary.BigEndian.Uint32(buf[p+4 : p+8]))
	if sampleCount == 0 {
		return nil, errors.New("empty track")
	}
	sizes := make([]uint32, sampleCount)
	if defaultSampleSize != 0 {
		for i := range sizes {
			sizes[i] = defaultSampleSize
		}
	} else {
		cur := p + 8
		if cur+sampleCount*4 > stsz.end {
			return nil, errors.New("truncated stsz table")
		}
		for i := range sizes {
			sizes[i] = binary.BigEndian.Uint32(buf[cur : cur+4])
			cur += 4
		}
	}

	// Parse stco or co64 (chunk offsets)
	var chunkOffsets []uint64
	if stco, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stco"); ok && stco.start+stco.header+8 <= stco.end {
		n := int(binary.BigEndian.Uint32(buf[stco.start+stco.header+4 : stco.start+stco.header+8]))
		cur := stco.start + stco.header + 8
		if cur+n*4 <= stco.end {
			chunkOffsets = make([]uint64, n)
			for i := range n {
				chunkOffsets[i] = uint64(binary.BigEndian.Uint32(buf[cur : cur+4]))
				cur += 4
			}
		}
	} else if co64, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "co64"); ok && co64.start+co64.header+8 <= co64.end {
		n := int(binary.BigEndian.Uint32(buf[co64.start+co64.header+4 : co64.start+co64.header+8]))
		cur := co64.start + co64.header + 8
		if cur+n*8 <= co64.end {
			chunkOffsets = make([]uint64, n)
			for i := range n {
				chunkOffsets[i] = binary.BigEndian.Uint64(buf[cur : cur+8])
				cur += 8
			}
		}
	}
	if len(chunkOffsets) == 0 {
		return nil, errors.New("missing chunk offsets")
	}

	// Parse stsc (sample-to-chunk)
	type stscEntry struct {
		firstChunk      uint32
		samplesPerChunk uint32
	}
	var stscEntries []stscEntry
	if stsc, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stsc"); ok && stsc.start+stsc.header+8 <= stsc.end {
		n := int(binary.BigEndian.Uint32(buf[stsc.start+stsc.header+4 : stsc.start+stsc.header+8]))
		cur := stsc.start + stsc.header + 8
		if cur+n*12 <= stsc.end {
			stscEntries = make([]stscEntry, n)
			for i := range n {
				stscEntries[i] = stscEntry{
					firstChunk:      binary.BigEndian.Uint32(buf[cur : cur+4]),
					samplesPerChunk: binary.BigEndian.Uint32(buf[cur+4 : cur+8]),
				}
				cur += 12
			}
		}
	}
	if len(stscEntries) == 0 {
		stscEntries = []stscEntry{{firstChunk: 1, samplesPerChunk: uint32(sampleCount)}}
	}

	// Compute per-sample byte offsets from chunkOffsets + stsc
	offsets := make([]uint64, 0, sampleCount)
	for chunkIdx := range len(chunkOffsets) {
		chunkNum := uint32(chunkIdx + 1)
		spc := stscEntries[0].samplesPerChunk
		for _, e := range stscEntries {
			if e.firstChunk <= chunkNum {
				spc = e.samplesPerChunk
			} else {
				break
			}
		}
		off := chunkOffsets[chunkIdx]
		for j := uint32(0); j < spc && len(offsets) < sampleCount; j++ {
			idx := len(offsets)
			offsets = append(offsets, off)
			off += uint64(sizes[idx])
		}
	}
	if len(offsets) != sampleCount {
		return nil, fmt.Errorf("sample offset count mismatch: %d vs %d", len(offsets), sampleCount)
	}

	// Parse stts (sample durations)
	durations := make([]uint32, 0, sampleCount)
	if stts, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stts"); ok && stts.start+stts.header+8 <= stts.end {
		n := int(binary.BigEndian.Uint32(buf[stts.start+stts.header+4 : stts.start+stts.header+8]))
		cur := stts.start + stts.header + 8
		for i := 0; i < n && cur+8 <= stts.end; i++ {
			cnt := int(binary.BigEndian.Uint32(buf[cur : cur+4]))
			delta := binary.BigEndian.Uint32(buf[cur+4 : cur+8])
			for j := 0; j < cnt && len(durations) < sampleCount; j++ {
				durations = append(durations, delta)
			}
			cur += 8
		}
	}
	defaultDelta := max(uint32(1), timescale/max(uint32(1), fps))
	for len(durations) < sampleCount {
		durations = append(durations, defaultDelta)
	}

	// Parse stss (sync/keyframe 1-based sample numbers); if absent, all samples are keyframes.
	sync := map[int]bool{}
	if stss, ok := findISOBox(buf, stbl.start+stbl.header, stbl.end, "stss"); ok && stss.start+stss.header+8 <= stss.end {
		n := int(binary.BigEndian.Uint32(buf[stss.start+stss.header+4 : stss.start+stss.header+8]))
		cur := stss.start + stss.header + 8
		for i := 0; i < n && cur+4 <= stss.end; i++ {
			idx := int(binary.BigEndian.Uint32(buf[cur:cur+4])) - 1
			sync[idx] = true
			cur += 4
		}
	} else {
		for i := range sampleCount {
			sync[i] = true
		}
	}
	sync[0] = true

	samples := make([]av1Sample, sampleCount)
	for i := range sampleCount {
		start := int(offsets[i])
		end := start + int(sizes[i])
		if start < 0 || end > len(buf) {
			return nil, fmt.Errorf("sample %d out of bounds (%d..%d / %d)", i, start, end, len(buf))
		}
		samples[i] = av1Sample{
			data:          append([]byte(nil), buf[start:end]...),
			durationTicks: max(uint32(1), durations[i]),
			keyframe:      sync[i],
		}
	}
	return &av1Track{
		width:     w,
		height:    h,
		timescale: timescale,
		av1C:      av1C,
		samples:   samples,
	}, nil
}

// ---------------------------------------------------------------------------
// ISO/IEC 14496-12 + AV1-ISOBMFF MP4 Muxer (moov before mdat / faststart)
// ---------------------------------------------------------------------------

func mp4Box(kind string, payload []byte) []byte {
	out := make([]byte, 8+len(payload))
	binary.BigEndian.PutUint32(out[0:4], uint32(len(out)))
	copy(out[4:8], kind)
	copy(out[8:], payload)
	return out
}

func mp4FullBox(kind string, version byte, flags uint32, payload []byte) []byte {
	body := make([]byte, 4+len(payload))
	body[0] = version
	body[1] = byte(flags >> 16)
	body[2] = byte(flags >> 8)
	body[3] = byte(flags)
	copy(body[4:], payload)
	return mp4Box(kind, body)
}

func concatBytes(parts ...[]byte) []byte {
	n := 0
	for _, p := range parts {
		n += len(p)
	}
	out := make([]byte, 0, n)
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func muxAV1ToMP4(t *av1Track) []byte {
	var totalTicks uint64
	var mdatLen int
	for _, s := range t.samples {
		totalTicks += uint64(s.durationTicks)
		mdatLen += len(s.data)
	}
	movieTimescale := uint32(1000)
	movieDuration := uint32(math.Round(float64(totalTicks) * float64(movieTimescale) / float64(t.timescale)))
	if movieDuration == 0 {
		movieDuration = 1
	}

	// ftyp: isom / iso2 / av01 / mp41
	var ftypBody bytes.Buffer
	ftypBody.WriteString("isom")
	_ = binary.Write(&ftypBody, binary.BigEndian, uint32(512))
	ftypBody.WriteString("isomiso2av01mp41")
	ftyp := mp4Box("ftyp", ftypBody.Bytes())

	// mvhd (version 0)
	var mvhd bytes.Buffer
	_ = binary.Write(&mvhd, binary.BigEndian, uint32(0))          // creation_time
	_ = binary.Write(&mvhd, binary.BigEndian, uint32(0))          // modification_time
	_ = binary.Write(&mvhd, binary.BigEndian, movieTimescale)     // timescale
	_ = binary.Write(&mvhd, binary.BigEndian, movieDuration)      // duration
	_ = binary.Write(&mvhd, binary.BigEndian, uint32(0x00010000)) // rate 1.0
	_ = binary.Write(&mvhd, binary.BigEndian, uint16(0x0100))     // volume 1.0
	mvhd.Write(make([]byte, 10))                                  // reserved
	writeUnityMatrix(&mvhd)                                       // 36 bytes
	mvhd.Write(make([]byte, 24))                                  // pre_defined
	_ = binary.Write(&mvhd, binary.BigEndian, uint32(2))          // next_track_ID
	mvhdBox := mp4FullBox("mvhd", 0, 0, mvhd.Bytes())

	// tkhd (version 0, flags = 3: track enabled + in movie)
	var tkhd bytes.Buffer
	_ = binary.Write(&tkhd, binary.BigEndian, uint32(0))     // creation_time
	_ = binary.Write(&tkhd, binary.BigEndian, uint32(0))     // modification_time
	_ = binary.Write(&tkhd, binary.BigEndian, uint32(1))     // track_ID
	_ = binary.Write(&tkhd, binary.BigEndian, uint32(0))     // reserved
	_ = binary.Write(&tkhd, binary.BigEndian, movieDuration) // duration
	tkhd.Write(make([]byte, 8))                              // reserved
	_ = binary.Write(&tkhd, binary.BigEndian, uint16(0))     // layer
	_ = binary.Write(&tkhd, binary.BigEndian, uint16(0))     // alternate_group
	_ = binary.Write(&tkhd, binary.BigEndian, uint16(0))     // volume (video = 0)
	_ = binary.Write(&tkhd, binary.BigEndian, uint16(0))     // reserved
	writeUnityMatrix(&tkhd)                                  // 36 bytes
	_ = binary.Write(&tkhd, binary.BigEndian, t.width<<16)   // width 16.16
	_ = binary.Write(&tkhd, binary.BigEndian, t.height<<16)  // height 16.16
	tkhdBox := mp4FullBox("tkhd", 0, 0x000003, tkhd.Bytes())

	// mdhd (version 0)
	var mdhd bytes.Buffer
	_ = binary.Write(&mdhd, binary.BigEndian, uint32(0))
	_ = binary.Write(&mdhd, binary.BigEndian, uint32(0))
	_ = binary.Write(&mdhd, binary.BigEndian, t.timescale)
	_ = binary.Write(&mdhd, binary.BigEndian, uint32(totalTicks))
	_ = binary.Write(&mdhd, binary.BigEndian, uint16(0x55c4)) // language: und
	_ = binary.Write(&mdhd, binary.BigEndian, uint16(0))
	mdhdBox := mp4FullBox("mdhd", 0, 0, mdhd.Bytes())

	// hdlr (vide)
	var hdlr bytes.Buffer
	_ = binary.Write(&hdlr, binary.BigEndian, uint32(0))
	hdlr.WriteString("vide")
	hdlr.Write(make([]byte, 12))
	hdlr.WriteString("VideoHandler\x00")
	hdlrBox := mp4FullBox("hdlr", 0, 0, hdlr.Bytes())

	// vmhd + dinf
	vmhdBox := mp4FullBox("vmhd", 0, 1, make([]byte, 8))
	urlBox := mp4FullBox("url ", 0, 1, nil)
	var dref bytes.Buffer
	_ = binary.Write(&dref, binary.BigEndian, uint32(1))
	dref.Write(urlBox)
	dinfBox := mp4Box("dinf", mp4FullBox("dref", 0, 0, dref.Bytes()))

	// stsd -> av01 -> av1C + colr(nclx) + pasp(1:1)
	var av01 bytes.Buffer
	av01.Write(make([]byte, 6))                                   // reserved
	_ = binary.Write(&av01, binary.BigEndian, uint16(1))          // data_reference_index
	av01.Write(make([]byte, 16))                                  // pre_defined + reserved
	_ = binary.Write(&av01, binary.BigEndian, uint16(t.width))    // width
	_ = binary.Write(&av01, binary.BigEndian, uint16(t.height))   // height
	_ = binary.Write(&av01, binary.BigEndian, uint32(0x00480000)) // horizresolution 72 dpi
	_ = binary.Write(&av01, binary.BigEndian, uint32(0x00480000)) // vertresolution 72 dpi
	_ = binary.Write(&av01, binary.BigEndian, uint32(0))          // reserved
	_ = binary.Write(&av01, binary.BigEndian, uint16(1))          // frame_count
	av01.Write(make([]byte, 32))                                  // compressorname
	_ = binary.Write(&av01, binary.BigEndian, uint16(0x0018))     // depth = 24
	_ = binary.Write(&av01, binary.BigEndian, int16(-1))          // pre_defined = -1
	av01.Write(mp4Box("av1C", t.av1C))
	var colr bytes.Buffer
	colr.WriteString("nclx")
	_ = binary.Write(&colr, binary.BigEndian, uint16(1))  // BT.709 primaries
	_ = binary.Write(&colr, binary.BigEndian, uint16(13)) // sRGB transfer
	_ = binary.Write(&colr, binary.BigEndian, uint16(1))  // BT.709 matrix
	colr.WriteByte(0x80)                                  // full_range_flag = 1
	av01.Write(mp4Box("colr", colr.Bytes()))
	var pasp bytes.Buffer
	_ = binary.Write(&pasp, binary.BigEndian, uint32(1))
	_ = binary.Write(&pasp, binary.BigEndian, uint32(1))
	av01.Write(mp4Box("pasp", pasp.Bytes()))

	var stsd bytes.Buffer
	_ = binary.Write(&stsd, binary.BigEndian, uint32(1))
	stsd.Write(mp4Box("av01", av01.Bytes()))
	stsdBox := mp4FullBox("stsd", 0, 0, stsd.Bytes())

	// stts (run-length encoded sample durations)
	type sttsRun struct {
		count uint32
		delta uint32
	}
	var runs []sttsRun
	for _, s := range t.samples {
		if len(runs) > 0 && runs[len(runs)-1].delta == s.durationTicks {
			runs[len(runs)-1].count++
		} else {
			runs = append(runs, sttsRun{count: 1, delta: s.durationTicks})
		}
	}
	var stts bytes.Buffer
	_ = binary.Write(&stts, binary.BigEndian, uint32(len(runs)))
	for _, r := range runs {
		_ = binary.Write(&stts, binary.BigEndian, r.count)
		_ = binary.Write(&stts, binary.BigEndian, r.delta)
	}
	sttsBox := mp4FullBox("stts", 0, 0, stts.Bytes())

	// stss (1-based keyframe sample numbers)
	var syncIndices []uint32
	for i, s := range t.samples {
		if s.keyframe {
			syncIndices = append(syncIndices, uint32(i+1))
		}
	}
	var stss bytes.Buffer
	_ = binary.Write(&stss, binary.BigEndian, uint32(len(syncIndices)))
	for _, idx := range syncIndices {
		_ = binary.Write(&stss, binary.BigEndian, idx)
	}
	stssBox := mp4FullBox("stss", 0, 0, stss.Bytes())

	// stsc: 1 chunk holding all samples
	var stsc bytes.Buffer
	_ = binary.Write(&stsc, binary.BigEndian, uint32(1))
	_ = binary.Write(&stsc, binary.BigEndian, uint32(1))
	_ = binary.Write(&stsc, binary.BigEndian, uint32(len(t.samples)))
	_ = binary.Write(&stsc, binary.BigEndian, uint32(1))
	stscBox := mp4FullBox("stsc", 0, 0, stsc.Bytes())

	// stsz
	var stsz bytes.Buffer
	_ = binary.Write(&stsz, binary.BigEndian, uint32(0))
	_ = binary.Write(&stsz, binary.BigEndian, uint32(len(t.samples)))
	for _, s := range t.samples {
		_ = binary.Write(&stsz, binary.BigEndian, uint32(len(s.data)))
	}
	stszBox := mp4FullBox("stsz", 0, 0, stsz.Bytes())

	// Build moov twice: first with placeholder stco offset 0 to compute exact moov size, then with real mdat payload offset.
	buildMoov := func(mdatPayloadOffset uint32) []byte {
		var stco bytes.Buffer
		_ = binary.Write(&stco, binary.BigEndian, uint32(1))
		_ = binary.Write(&stco, binary.BigEndian, mdatPayloadOffset)
		stcoBox := mp4FullBox("stco", 0, 0, stco.Bytes())
		stblBox := mp4Box("stbl", concatBytes(stsdBox, sttsBox, stssBox, stscBox, stszBox, stcoBox))
		minfBox := mp4Box("minf", concatBytes(vmhdBox, dinfBox, stblBox))
		mdiaBox := mp4Box("mdia", concatBytes(mdhdBox, hdlrBox, minfBox))
		trakBox := mp4Box("trak", concatBytes(tkhdBox, mdiaBox))
		return mp4Box("moov", concatBytes(mvhdBox, trakBox))
	}

	probeMoov := buildMoov(0)
	mdatPayloadOffset := uint32(len(ftyp) + len(probeMoov) + 8)
	moov := buildMoov(mdatPayloadOffset)

	mdat := make([]byte, 8+mdatLen)
	binary.BigEndian.PutUint32(mdat[0:4], uint32(len(mdat)))
	copy(mdat[4:8], "mdat")
	pos := 8
	for _, s := range t.samples {
		copy(mdat[pos:], s.data)
		pos += len(s.data)
	}
	return concatBytes(ftyp, moov, mdat)
}

func writeUnityMatrix(w *bytes.Buffer) {
	vals := [9]uint32{0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000}
	for _, v := range vals {
		_ = binary.Write(w, binary.BigEndian, v)
	}
}

// ---------------------------------------------------------------------------
// Matroska / WebM (V_AV1) EBML Muxer
// ---------------------------------------------------------------------------

func ebmlSize(n uint64) []byte {
	switch {
	case n < (1<<7)-1:
		return []byte{byte(n) | 0x80}
	case n < (1<<14)-1:
		return []byte{byte(n>>8) | 0x40, byte(n)}
	case n < (1<<21)-1:
		return []byte{byte(n>>16) | 0x20, byte(n >> 8), byte(n)}
	case n < (1<<28)-1:
		return []byte{byte(n>>24) | 0x10, byte(n >> 16), byte(n >> 8), byte(n)}
	default:
		out := make([]byte, 8)
		binary.BigEndian.PutUint64(out, n)
		out[0] |= 0x01
		return out
	}
}

func ebmlElem(id []byte, body []byte) []byte {
	return concatBytes(id, ebmlSize(uint64(len(body))), body)
}

func ebmlUint(id []byte, v uint64) []byte {
	if v == 0 {
		return ebmlElem(id, []byte{0})
	}
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], v)
	i := 0
	for i < 7 && b[i] == 0 {
		i++
	}
	return ebmlElem(id, b[i:])
}

func ebmlFloat64(id []byte, v float64) []byte {
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], math.Float64bits(v))
	return ebmlElem(id, b[:])
}

func ebmlString(id []byte, s string) []byte {
	return ebmlElem(id, []byte(s))
}

func muxAV1ToWebM(t *av1Track) []byte {
	var totalTicks uint64
	for _, s := range t.samples {
		totalTicks += uint64(s.durationTicks)
	}
	totalMs := float64(totalTicks) * 1000.0 / float64(t.timescale)
	defaultDurNs := uint64(math.Round(float64(t.samples[0].durationTicks) * 1e9 / float64(t.timescale)))

	// EBML Header (0x1A45DFA3)
	ebmlHeader := ebmlElem([]byte{0x1A, 0x45, 0xDF, 0xA3}, concatBytes(
		ebmlUint([]byte{0x42, 0x86}, 1),        // EBMLVersion
		ebmlUint([]byte{0x42, 0xF7}, 1),        // EBMLReadVersion
		ebmlUint([]byte{0x42, 0xF2}, 4),        // EBMLMaxIDLength
		ebmlUint([]byte{0x42, 0xF3}, 8),        // EBMLMaxSizeLength
		ebmlString([]byte{0x42, 0x82}, "webm"), // DocType
		ebmlUint([]byte{0x42, 0x87}, 4),        // DocTypeVersion
		ebmlUint([]byte{0x42, 0x85}, 2),        // DocTypeReadVersion
	))

	// Info (0x1549A966)
	info := ebmlElem([]byte{0x15, 0x49, 0xA9, 0x66}, concatBytes(
		ebmlUint([]byte{0x2A, 0xD7, 0xB1}, 1_000_000), // TimestampScale = 1 ms
		ebmlFloat64([]byte{0x44, 0x89}, totalMs),      // Duration in ms
		ebmlString([]byte{0x4D, 0x80}, "paprika"),     // MuxingApp
		ebmlString([]byte{0x57, 0x41}, "paprika"),     // WritingApp
	))

	// Tracks (0x1654AE6B) -> TrackEntry (0xAE)
	video := ebmlElem([]byte{0xE0}, concatBytes(
		ebmlUint([]byte{0xB0}, uint64(t.width)),  // PixelWidth
		ebmlUint([]byte{0xBA}, uint64(t.height)), // PixelHeight
	))
	trackEntry := ebmlElem([]byte{0xAE}, concatBytes(
		ebmlUint([]byte{0xD7}, 1),       // TrackNumber
		ebmlUint([]byte{0x73, 0xC5}, 1), // TrackUID
		ebmlUint([]byte{0x83}, 1),       // TrackType = video
		ebmlUint([]byte{0x9C}, 0),       // FlagLacing = 0
		ebmlUint([]byte{0x23, 0xE3, 0x83}, defaultDurNs),
		ebmlString([]byte{0x86}, "V_AV1"),    // CodecID
		ebmlElem([]byte{0x63, 0xA2}, t.av1C), // CodecPrivate = av1C
		video,
	))
	tracks := ebmlElem([]byte{0x16, 0x54, 0xAE, 0x6B}, trackEntry)

	// Clusters (0x1F43B675) with SimpleBlocks (0xA3)
	var clusters [][]byte
	var curBlocks [][]byte
	var clusterStartMs uint64
	var curTicks uint64

	flushCluster := func() {
		if len(curBlocks) == 0 {
			return
		}
		parts := append([][]byte{ebmlUint([]byte{0xE7}, clusterStartMs)}, curBlocks...)
		clusters = append(clusters, ebmlElem([]byte{0x1F, 0x43, 0xB6, 0x75}, concatBytes(parts...)))
		curBlocks = nil
	}

	for i, s := range t.samples {
		tsMs := uint64(math.Round(float64(curTicks) * 1000.0 / float64(t.timescale)))
		if i == 0 || (s.keyframe && len(curBlocks) > 0) || tsMs-clusterStartMs > 30_000 {
			flushCluster()
			clusterStartMs = tsMs
		}
		rel := int16(tsMs - clusterStartMs)
		flags := byte(0x00)
		if s.keyframe {
			flags = 0x80
		}
		sb := make([]byte, 4+len(s.data))
		sb[0] = 0x81 // Track 1 VINT
		binary.BigEndian.PutUint16(sb[1:3], uint16(rel))
		sb[3] = flags
		copy(sb[4:], s.data)
		curBlocks = append(curBlocks, ebmlElem([]byte{0xA3}, sb))
		curTicks += uint64(s.durationTicks)
	}
	flushCluster()

	segParts := append([][]byte{info, tracks}, clusters...)
	segment := ebmlElem([]byte{0x18, 0x53, 0x80, 0x67}, concatBytes(segParts...))
	return concatBytes(ebmlHeader, segment)
}
