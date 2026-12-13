package fonts

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/go-text/typesetting/font"
	ot "github.com/go-text/typesetting/font/opentype"
)

func buildWOFFFromSFNT(t *testing.T, sfnt []byte) []byte {
	t.Helper()
	ld, err := ot.NewLoader(bytes.NewReader(sfnt))
	if err != nil {
		t.Fatal(err)
	}
	tags := slices.Clone(ld.Tables())
	slices.Sort(tags)
	numTables := len(tags)

	type entry struct {
		tag     ot.Tag
		comp    []byte
		origLen uint32
		csum    uint32
	}
	entries := make([]entry, 0, numTables)
	totalSfnt := 12 + numTables*16
	dataOff := 44 + numTables*20
	for _, tag := range tags {
		raw, err := ld.RawTable(tag)
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		zw := zlib.NewWriter(&buf)
		if _, err := zw.Write(raw); err != nil {
			t.Fatal(err)
		}
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		comp := buf.Bytes()
		if len(comp) >= len(raw) {
			comp = raw
		}
		entries = append(entries, entry{tag: tag, comp: comp, origLen: uint32(len(raw)), csum: sfntChecksum(raw)})
		totalSfnt += (len(raw) + 3) &^ 3
	}
	totalWoff := dataOff
	for _, e := range entries {
		totalWoff += (len(e.comp) + 3) &^ 3
	}

	out := make([]byte, totalWoff)
	copy(out[0:4], "wOFF")
	copy(out[4:8], sfnt[0:4])
	binary.BigEndian.PutUint32(out[8:12], uint32(totalWoff))
	binary.BigEndian.PutUint16(out[12:14], uint16(numTables))
	binary.BigEndian.PutUint32(out[16:20], uint32(totalSfnt))

	cur := dataOff
	for i, e := range entries {
		rec := out[44+i*20 : 44+(i+1)*20]
		binary.BigEndian.PutUint32(rec[0:4], uint32(e.tag))
		binary.BigEndian.PutUint32(rec[4:8], uint32(cur))
		binary.BigEndian.PutUint32(rec[8:12], uint32(len(e.comp)))
		binary.BigEndian.PutUint32(rec[12:16], e.origLen)
		binary.BigEndian.PutUint32(rec[16:20], e.csum)
		copy(out[cur:], e.comp)
		cur += (len(e.comp) + 3) &^ 3
	}
	return out
}

func patchFSType(t *testing.T, sfnt []byte, fsType uint16) []byte {
	t.Helper()
	out := slices.Clone(sfnt)
	numTables := int(binary.BigEndian.Uint16(out[4:6]))
	for i := range numTables {
		rec := out[12+i*16 : 12+(i+1)*16]
		if string(rec[0:4]) == "OS/2" {
			off := int(binary.BigEndian.Uint32(rec[8:12]))
			binary.BigEndian.PutUint16(out[off+8:off+10], fsType)
			return out
		}
	}
	t.Fatal("OS/2 table not found")
	return nil
}

func TestInspectTTFAndWOFFAndWOFF2AndFSType(t *testing.T) {
	robotoPath := filepath.Join("..", "server", "testdata", "fonts", "Roboto-Regular.ttf")
	ttf, err := os.ReadFile(robotoPath)
	if err != nil {
		t.Fatal(err)
	}

	// 1. TTF
	info, err := Inspect(ttf)
	if err != nil {
		t.Fatalf("Inspect TTF: %v", err)
	}
	if info.Format != "ttf" || info.Family != "Roboto" || info.Weight != 400 || info.Italic || !info.HasFSType || len(info.SFNT) == 0 {
		t.Fatalf("unexpected TTF info: %+v", info)
	}

	// 2. WOFF 1.0 unwraps cleanly to valid SFNT for HarfBuzz / paprika-render
	woff := buildWOFFFromSFNT(t, ttf)
	woffInfo, err := Inspect(woff)
	if err != nil {
		t.Fatalf("Inspect WOFF: %v", err)
	}
	if woffInfo.Format != "woff" || woffInfo.Family != "Roboto" || len(woffInfo.SFNT) == 0 {
		t.Fatalf("unexpected WOFF info: %+v", woffInfo)
	}
	if _, err := font.ParseTTF(bytes.NewReader(woffInfo.SFNT)); err != nil {
		t.Fatalf("unwrapped WOFF SFNT failed ParseTTF: %v", err)
	}

	// 3. Restricted fsType triggers warning
	restricted := patchFSType(t, ttf, 0x0002)
	rInfo, err := Inspect(restricted)
	if err != nil {
		t.Fatal(err)
	}
	if rInfo.Embedding != EmbeddingRestricted || len(rInfo.Warnings) == 0 || !strings.Contains(rInfo.Warnings[0], "restricted license") {
		t.Fatalf("expected restricted embedding warning, got %+v", rInfo)
	}

	// 4. No-subsetting + bitmap-only flags
	noSub := patchFSType(t, ttf, 0x0104)
	nsInfo, err := Inspect(noSub)
	if err != nil {
		t.Fatal(err)
	}
	if nsInfo.Embedding != EmbeddingPreviewPrint || !nsInfo.NoSubsetting || len(nsInfo.Warnings) == 0 {
		t.Fatalf("expected preview-print + noSubsetting warning, got %+v", nsInfo)
	}
	bm := patchFSType(t, ttf, 0x0200)
	bmInfo, err := Inspect(bm)
	if err != nil {
		t.Fatal(err)
	}
	if bmInfo.Embedding != EmbeddingBitmapOnly || len(bmInfo.Warnings) == 0 {
		t.Fatalf("expected bitmap-only warning, got %+v", bmInfo)
	}

	// 5. Minimal valid WOFF2 header is accepted with canvas-only warning
	woff2 := make([]byte, 64)
	copy(woff2[0:4], "wOF2")
	copy(woff2[4:8], "\x00\x01\x00\x00")
	binary.BigEndian.PutUint32(woff2[8:12], uint32(len(woff2)))
	binary.BigEndian.PutUint16(woff2[12:14], 8)
	binary.BigEndian.PutUint32(woff2[16:20], 4096)
	w2Info, err := Inspect(woff2)
	if err != nil {
		t.Fatalf("Inspect WOFF2: %v", err)
	}
	if w2Info.Format != "woff2" || len(w2Info.Warnings) == 0 || w2Info.SFNT != nil {
		t.Fatalf("unexpected WOFF2 info: %+v", w2Info)
	}

	// 6. Invalid bytes rejected
	if _, err := Inspect([]byte("not a valid font file at all")); err == nil {
		t.Fatal("expected error for invalid font bytes")
	}

	// 7. DataURI round-trip
	uri := DataURI("woff", woff)
	fmtGot, bytesGot, ok := DecodeDataURI(uri)
	if !ok || fmtGot != "woff" || !bytes.Equal(bytesGot, woff) {
		t.Fatalf("DataURI round-trip failed: ok=%v fmt=%q len=%d", ok, fmtGot, len(bytesGot))
	}
}
