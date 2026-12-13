package fonts

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"math/bits"
	"slices"
	"strings"

	"github.com/go-text/typesetting/font"
	ot "github.com/go-text/typesetting/font/opentype"
)

// MaxAssetBytes caps an imported workspace font file at 6 MiB (~8 MiB base64, below the 10 MB schema cap).
const MaxAssetBytes = 6 << 20

type Embedding string

const (
	EmbeddingInstallable  Embedding = "installable"
	EmbeddingEditable     Embedding = "editable"
	EmbeddingPreviewPrint Embedding = "preview-print"
	EmbeddingRestricted   Embedding = "restricted"
	EmbeddingBitmapOnly   Embedding = "bitmap-only"
)

type Info struct {
	Format       string
	Family       string
	Weight       int
	Italic       bool
	FSType       uint16
	HasFSType    bool
	Embedding    Embedding
	NoSubsetting bool
	Warnings     []string
	SFNT         []byte
}

func DetectFormat(data []byte) (string, error) {
	if len(data) < 12 {
		return "", errors.New("font file is too small")
	}
	sig := string(data[:4])
	switch {
	case sig == "\x00\x01\x00\x00" || sig == "true":
		return "ttf", nil
	case sig == "OTTO":
		return "otf", nil
	case sig == "wOFF":
		return "woff", nil
	case sig == "wOF2":
		return "woff2", nil
	default:
		return "", errors.New("unsupported font format: expected TTF, OTF, WOFF or WOFF2")
	}
}

func DecodeFSType(fsType uint16) (embedding Embedding, noSubsetting bool) {
	noSubsetting = fsType&0x0100 != 0
	if fsType&0x0200 != 0 {
		return EmbeddingBitmapOnly, noSubsetting
	}
	// OpenType OS/2 spec: bits 0-3 specify embedding permissions; when multiple
	// permission bits are set, the least restrictive permission applies.
	usage := fsType & 0x000F
	switch {
	case usage&0x0008 != 0:
		return EmbeddingEditable, noSubsetting
	case usage&0x0004 != 0:
		return EmbeddingPreviewPrint, noSubsetting
	case usage&0x0002 != 0:
		return EmbeddingRestricted, noSubsetting
	default:
		return EmbeddingInstallable, noSubsetting
	}
}

func Inspect(data []byte) (Info, error) {
	if len(data) > MaxAssetBytes {
		return Info{}, fmt.Errorf("font file is too large (%d bytes, max %d)", len(data), MaxAssetBytes)
	}
	format, err := DetectFormat(data)
	if err != nil {
		return Info{}, err
	}
	if format == "woff2" {
		if len(data) < 48 {
			return Info{}, errors.New("invalid WOFF2 header: file truncated")
		}
		length := binary.BigEndian.Uint32(data[8:12])
		numTables := binary.BigEndian.Uint16(data[12:14])
		totalSfnt := binary.BigEndian.Uint32(data[16:20])
		if int(length) != len(data) || numTables == 0 || totalSfnt == 0 || totalSfnt > DefaultMax {
			return Info{}, errors.New("invalid WOFF2 header")
		}
		return Info{
			Format: format,
			Weight: 400,
			Warnings: []string{
				"WOFF2 renders in the browser canvas via @font-face; server-side rendering (paprika-render) and OS/2 fsType license inspection require TTF, OTF, or WOFF",
			},
		}, nil
	}

	ld, err := ot.NewLoader(bytes.NewReader(data))
	if err != nil {
		return Info{}, fmt.Errorf("invalid %s font: %w", strings.ToUpper(format), err)
	}
	desc, _ := font.Describe(ld, nil)
	weight := int(desc.Aspect.Weight)
	if weight <= 0 {
		weight = 400
	} else {
		weight = max(100, min(900, (weight+50)/100*100))
	}
	info := Info{
		Format: format,
		Family: strings.TrimSpace(desc.Family),
		Weight: weight,
		Italic: desc.Aspect.Style == font.StyleItalic,
	}
	if os2, err := ld.RawTable(ot.MustNewTag("OS/2")); err == nil && len(os2) >= 10 {
		fsType := binary.BigEndian.Uint16(os2[8:10])
		emb, noSub := DecodeFSType(fsType)
		info.FSType = fsType
		info.HasFSType = true
		info.Embedding = emb
		info.NoSubsetting = noSub
		label := info.Family
		if label == "" {
			label = "font"
		}
		switch emb {
		case EmbeddingRestricted:
			info.Warnings = append(info.Warnings, fmt.Sprintf(`font %q has OS/2 fsType=0x%04x (restricted license embedding): confirm your license permits embedding before sharing or exporting`, label, fsType))
		case EmbeddingBitmapOnly:
			info.Warnings = append(info.Warnings, fmt.Sprintf(`font %q has OS/2 fsType=0x%04x (bitmap embedding only): outline embedding in SVG/PDF exports is disallowed`, label, fsType))
		}
		if noSub {
			info.Warnings = append(info.Warnings, fmt.Sprintf(`font %q has OS/2 fsType=0x%04x (no subsetting): full font data must be preserved when exporting`, label, fsType))
		}
	}

	if format == "woff" {
		sfnt, err := unwrapWOFF(ld, data)
		if err != nil {
			return Info{}, fmt.Errorf("decode WOFF tables: %w", err)
		}
		info.SFNT = sfnt
	} else {
		info.SFNT = data
	}
	return info, nil
}

// UnwrapToSFNT returns raw SFNT (TTF/OTF) bytes for TTF, OTF, or WOFF font data.
func UnwrapToSFNT(data []byte) ([]byte, error) {
	format, err := DetectFormat(data)
	if err != nil {
		return nil, err
	}
	switch format {
	case "ttf", "otf":
		return data, nil
	case "woff":
		ld, err := ot.NewLoader(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		return unwrapWOFF(ld, data)
	default:
		return nil, fmt.Errorf("cannot unwrap %s to SFNT", format)
	}
}

func unwrapWOFF(ld *ot.Loader, woff []byte) ([]byte, error) {
	if len(woff) < 44 {
		return nil, errors.New("truncated WOFF header")
	}
	flavor := woff[4:8]
	tags := slices.Clone(ld.Tables())
	slices.Sort(tags)
	numTables := len(tags)
	if numTables == 0 {
		return nil, errors.New("WOFF font has no tables")
	}

	type rawTbl struct {
		tag  ot.Tag
		data []byte
	}
	tables := make([]rawTbl, 0, numTables)
	totalLen := 12 + numTables*16
	for _, tag := range tags {
		raw, err := ld.RawTable(tag)
		if err != nil {
			return nil, err
		}
		tables = append(tables, rawTbl{tag: tag, data: raw})
		totalLen += (len(raw) + 3) &^ 3
		if totalLen > DefaultMax {
			return nil, errors.New("unwrapped WOFF exceeds maximum font size")
		}
	}

	out := make([]byte, totalLen)
	copy(out[0:4], flavor)
	binary.BigEndian.PutUint16(out[4:6], uint16(numTables))
	// Standard SFNT binary search header parameters.
	maxPow2 := 1 << (bits.Len(uint(numTables)) - 1)
	searchRange := uint16(maxPow2 * 16)
	entrySelector := uint16(bits.Len(uint(numTables)) - 1)
	rangeShift := uint16(numTables*16) - searchRange
	binary.BigEndian.PutUint16(out[6:8], searchRange)
	binary.BigEndian.PutUint16(out[8:10], entrySelector)
	binary.BigEndian.PutUint16(out[10:12], rangeShift)

	offset := 12 + numTables*16
	for i, t := range tables {
		entry := out[12+i*16 : 12+(i+1)*16]
		binary.BigEndian.PutUint32(entry[0:4], uint32(t.tag))
		binary.BigEndian.PutUint32(entry[4:8], sfntChecksum(t.data))
		binary.BigEndian.PutUint32(entry[8:12], uint32(offset))
		binary.BigEndian.PutUint32(entry[12:16], uint32(len(t.data)))
		copy(out[offset:], t.data)
		offset += (len(t.data) + 3) &^ 3
	}
	return out, nil
}

func sfntChecksum(b []byte) uint32 {
	var sum uint32
	n := len(b) &^ 3
	for i := 0; i < n; i += 4 {
		sum += binary.BigEndian.Uint32(b[i : i+4])
	}
	if rem := len(b) - n; rem > 0 {
		var tail [4]byte
		copy(tail[:], b[n:])
		sum += binary.BigEndian.Uint32(tail[:])
	}
	return sum
}

// DataURI encodes font bytes as a base64 data:font/<format> URI.
func DataURI(format string, data []byte) string {
	return "data:font/" + format + ";base64," + base64.StdEncoding.EncodeToString(data)
}

// DecodeDataURI decodes a data:font/<format>;base64,... URI back to format and bytes.
func DecodeDataURI(src string) (format string, data []byte, ok bool) {
	rest, found := strings.CutPrefix(src, "data:font/")
	if !found {
		return "", nil, false
	}
	fmtPart, b64, found := strings.Cut(rest, ";base64,")
	if !found {
		return "", nil, false
	}
	switch fmtPart {
	case "ttf", "otf", "woff", "woff2":
	default:
		return "", nil, false
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "", nil, false
	}
	return fmtPart, raw, true
}
