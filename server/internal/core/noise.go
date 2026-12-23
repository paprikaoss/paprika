package core

import (
	"encoding/base64"
	"encoding/binary"
	"hash/adler32"
	"hash/crc32"
	"math"
	"strconv"
	"strings"
	"sync"
)

const noiseTileSize = 64

var (
	noiseMu    sync.RWMutex
	noiseCache = map[string]string{}
)

// encodeRGBAPngDataURI encodes a square size×size RGBA buffer (size <= 64) as a stored-DEFLATE PNG data URI.
func encodeRGBAPngDataURI(size int, rgba []byte) string {
	stride := 1 + size*4
	rawLen := size * stride
	zlibLen := 2 + 5 + rawLen + 4
	png := make([]byte, 8+25+12+zlibLen+12)

	copy(png[0:8], []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a})

	p := 8
	binary.BigEndian.PutUint32(png[p:], 13)
	copy(png[p+4:], "IHDR")
	binary.BigEndian.PutUint32(png[p+8:], uint32(size))
	binary.BigEndian.PutUint32(png[p+12:], uint32(size))
	png[p+16] = 8
	png[p+17] = 6
	png[p+18] = 0
	png[p+19] = 0
	png[p+20] = 0
	binary.BigEndian.PutUint32(png[p+21:], crc32.ChecksumIEEE(png[p+4:p+21]))
	p += 25

	binary.BigEndian.PutUint32(png[p:], uint32(zlibLen))
	copy(png[p+4:], "IDAT")
	zStart := p + 8
	png[zStart] = 0x78
	png[zStart+1] = 0x01
	png[zStart+2] = 0x01
	png[zStart+3] = byte(rawLen & 0xff)
	png[zStart+4] = byte((rawLen >> 8) & 0xff)
	nlen := ^uint16(rawLen)
	png[zStart+5] = byte(nlen & 0xff)
	png[zStart+6] = byte((nlen >> 8) & 0xff)

	rawStart := zStart + 7
	cur := rawStart
	rowBytes := size * 4
	for y := range size {
		png[cur] = 0
		cur++
		off := y * rowBytes
		copy(png[cur:cur+rowBytes], rgba[off:off+rowBytes])
		cur += rowBytes
	}
	binary.BigEndian.PutUint32(png[rawStart+rawLen:], adler32.Checksum(png[rawStart:rawStart+rawLen]))
	binary.BigEndian.PutUint32(png[zStart+zlibLen:], crc32.ChecksumIEEE(png[p+4:zStart+zlibLen]))
	p = zStart + zlibLen + 4

	binary.BigEndian.PutUint32(png[p:], 0)
	copy(png[p+4:], "IEND")
	binary.BigEndian.PutUint32(png[p+8:], 0xae426082)

	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
}

// NoiseDataURI generates a deterministic 64×64 RGBA PNG data URI of procedural grain.
// Produces byte-for-byte identical output with packages/core/src/noise.ts.
func NoiseDataURI(amount float64, monochrome bool, seed int, opacity float64) string {
	a := math.Max(0, math.Min(1, amount)) * math.Max(0, math.Min(1, opacity))
	alpha := int(math.Round(a * 255))
	if alpha <= 0 {
		return ""
	}
	normSeed := int32(seed)
	prefix := "c:"
	if monochrome {
		prefix = "m:"
	}
	key := prefix + strconv.Itoa(int(normSeed)) + ":" + strconv.Itoa(alpha)

	noiseMu.RLock()
	if hit, ok := noiseCache[key]; ok {
		noiseMu.RUnlock()
		return hit
	}
	noiseMu.RUnlock()

	const size = noiseTileSize
	const stride = 1 + size*4
	const rawLen = size * stride // 16448 <= 65535 (single stored DEFLATE block)
	const zlibLen = 2 + 5 + rawLen + 4
	png := make([]byte, 8+25+12+zlibLen+12)

	// Signature
	copy(png[0:8], []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a})

	// IHDR chunk
	p := 8
	binary.BigEndian.PutUint32(png[p:], 13)
	copy(png[p+4:], "IHDR")
	binary.BigEndian.PutUint32(png[p+8:], size)
	binary.BigEndian.PutUint32(png[p+12:], size)
	png[p+16] = 8 // bit depth
	png[p+17] = 6 // RGBA
	png[p+18] = 0 // compression
	png[p+19] = 0 // filter
	png[p+20] = 0 // interlace
	binary.BigEndian.PutUint32(png[p+21:], crc32.ChecksumIEEE(png[p+4:p+21]))
	p += 25

	// IDAT chunk
	binary.BigEndian.PutUint32(png[p:], zlibLen)
	copy(png[p+4:], "IDAT")
	zStart := p + 8
	png[zStart] = 0x78
	png[zStart+1] = 0x01
	png[zStart+2] = 0x01 // BFINAL=1, BTYPE=00 (stored)
	png[zStart+3] = byte(rawLen & 0xff)
	png[zStart+4] = byte((rawLen >> 8) & 0xff)
	nlen := ^uint16(rawLen)
	png[zStart+5] = byte(nlen & 0xff)
	png[zStart+6] = byte((nlen >> 8) & 0xff)

	rawStart := zStart + 7
	s := uint32(normSeed) ^ 0x9e3779b9
	if s == 0 {
		s = 0x6d2b79f5
	}
	nextByte := func() byte {
		s ^= s << 13
		s ^= s >> 17
		s ^= s << 5
		return byte(s >> 24)
	}

	cur := rawStart
	al := byte(alpha)
	for range size {
		png[cur] = 0 // filter: None
		cur++
		if monochrome {
			for range size {
				v := nextByte()
				png[cur] = v
				png[cur+1] = v
				png[cur+2] = v
				png[cur+3] = al
				cur += 4
			}
		} else {
			for range size {
				png[cur] = nextByte()
				png[cur+1] = nextByte()
				png[cur+2] = nextByte()
				png[cur+3] = al
				cur += 4
			}
		}
	}
	binary.BigEndian.PutUint32(png[rawStart+rawLen:], adler32.Checksum(png[rawStart:rawStart+rawLen]))
	binary.BigEndian.PutUint32(png[zStart+zlibLen:], crc32.ChecksumIEEE(png[p+4:zStart+zlibLen]))
	p = zStart + zlibLen + 4

	// IEND chunk
	binary.BigEndian.PutUint32(png[p:], 0)
	copy(png[p+4:], "IEND")
	binary.BigEndian.PutUint32(png[p+8:], 0xae426082)

	uri := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)

	noiseMu.Lock()
	if len(noiseCache) >= 64 {
		clear(noiseCache)
	}
	noiseCache[key] = uri
	noiseMu.Unlock()
	return uri
}

func dataURIDimensions(uri string) (int, int, bool) {
	if !strings.HasPrefix(uri, "data:image/") {
		return 0, 0, false
	}
	_, b64, ok := strings.Cut(uri, ";base64,")
	if !ok {
		return 0, 0, false
	}
	if len(b64) > 36 {
		b64 = b64[:36]
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil && len(raw) < 10 {
		// Try trimming to a multiple of 4 without padding.
		if rem := len(b64) % 4; rem != 0 {
			b64 = b64[:len(b64)-rem]
		}
		raw, _ = base64.StdEncoding.DecodeString(b64)
	}
	// PNG
	if len(raw) >= 24 && raw[0] == 0x89 && raw[1] == 0x50 && raw[2] == 0x4e && raw[3] == 0x47 {
		w := int(binary.BigEndian.Uint32(raw[16:20]))
		h := int(binary.BigEndian.Uint32(raw[20:24]))
		if w > 0 && h > 0 {
			return w, h, true
		}
	}
	// GIF
	if len(raw) >= 10 && raw[0] == 0x47 && raw[1] == 0x49 && raw[2] == 0x46 {
		w := int(binary.LittleEndian.Uint16(raw[6:8]))
		h := int(binary.LittleEndian.Uint16(raw[8:10]))
		if w > 0 && h > 0 {
			return w, h, true
		}
	}
	return 0, 0, false
}
