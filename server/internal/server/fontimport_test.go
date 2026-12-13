package server

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/base64"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-text/typesetting/font"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func testFontPath(t *testing.T, name string) string {
	t.Helper()
	p := filepath.Join("testdata", "fonts", name)
	if _, err := os.Stat(p); err != nil {
		t.Fatalf("missing test font %s: %v", p, err)
	}
	return p
}

func makeRestrictedTTF(t *testing.T, raw []byte, fsType uint16) []byte {
	t.Helper()
	out := append([]byte(nil), raw...)
	numTables := int(binary.BigEndian.Uint16(out[4:6]))
	for i := range numTables {
		off := 12 + i*16
		if string(out[off:off+4]) == "OS/2" {
			tOff := binary.BigEndian.Uint32(out[off+8 : off+12])
			binary.BigEndian.PutUint16(out[tOff+8:tOff+10], fsType)
			return out
		}
	}
	t.Fatal("OS/2 table not found in test TTF")
	return nil
}

func wrapTTFAsWOFF(t *testing.T, sfnt []byte) []byte {
	t.Helper()
	flavor := binary.BigEndian.Uint32(sfnt[0:4])
	numTables := int(binary.BigEndian.Uint16(sfnt[4:6]))
	type entry struct {
		tag          uint32
		origOffset   uint32
		origLength   uint32
		origChecksum uint32
		compData     []byte
		compLen      uint32
		woffOffset   uint32
	}
	entries := make([]entry, numTables)
	for i := range numTables {
		off := 12 + i*16
		e := entry{
			tag:          binary.BigEndian.Uint32(sfnt[off : off+4]),
			origChecksum: binary.BigEndian.Uint32(sfnt[off+4 : off+8]),
			origOffset:   binary.BigEndian.Uint32(sfnt[off+8 : off+12]),
			origLength:   binary.BigEndian.Uint32(sfnt[off+12 : off+16]),
		}
		rawTable := sfnt[e.origOffset : e.origOffset+e.origLength]
		var zbuf bytes.Buffer
		zw := zlib.NewWriter(&zbuf)
		_, _ = zw.Write(rawTable)
		_ = zw.Close()
		if zbuf.Len() < len(rawTable) {
			e.compData = zbuf.Bytes()
		} else {
			e.compData = rawTable
		}
		e.compLen = uint32(len(e.compData))
		entries[i] = e
	}
	headerSize := uint32(44 + numTables*20)
	cur := headerSize
	for i := range entries {
		entries[i].woffOffset = cur
		cur += (entries[i].compLen + 3) &^ 3
	}
	out := make([]byte, cur)
	copy(out[0:4], "wOFF")
	binary.BigEndian.PutUint32(out[4:8], flavor)
	binary.BigEndian.PutUint32(out[8:12], cur)
	binary.BigEndian.PutUint16(out[12:14], uint16(numTables))
	binary.BigEndian.PutUint32(out[16:20], uint32(len(sfnt)))
	for i, e := range entries {
		off := 44 + i*20
		binary.BigEndian.PutUint32(out[off:off+4], e.tag)
		binary.BigEndian.PutUint32(out[off+4:off+8], e.woffOffset)
		binary.BigEndian.PutUint32(out[off+8:off+12], e.compLen)
		binary.BigEndian.PutUint32(out[off+12:off+16], e.origLength)
		binary.BigEndian.PutUint32(out[off+16:off+20], e.origChecksum)
		copy(out[e.woffOffset:e.woffOffset+e.compLen], e.compData)
	}
	return out
}

func TestMCPImportFontTTFAndPersistence(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "fonts.sqlite")
	s, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	shot := &Chrome{Shapes: &fonts.Source{Offline: true}}
	m := NewMCP(s, "agent:test", shot)

	raw, err := os.ReadFile(testFontPath(t, "Roboto-Regular.ttf"))
	if err != nil {
		t.Fatal(err)
	}
	dataURI := "data:font/ttf;base64," + base64.StdEncoding.EncodeToString(raw)

	out, isErr := callText(t, m, "import_font", obj("src", dataURI, "family", "Acme Brand", "fileName", "AcmeBrand-Regular.ttf"))
	if isErr {
		t.Fatalf("import_font failed: %s", out)
	}
	res := parseJSONObj(t, out)
	if res.Str("name") != "acme-brand-400" {
		t.Fatalf("unexpected asset name: %q", res.Str("name"))
	}
	if res.Str("family") != "Acme Brand" || res.Str("format") != "ttf" || int(res.Num("weight")) != 400 || res.Bool("italic") {
		t.Fatalf("unexpected metadata: %s", out)
	}
	if res.Str("embedding") != "installable" {
		t.Fatalf("expected installable embedding, got %q", res.Str("embedding"))
	}

	// Offline missing-glyph lint resolves the workspace-imported font directly from doc.fonts.
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "card", "name", "Card", "width", 300.0, "height", 100.0, "fill", "#ffffff", "children", []any{
			obj("type", "text", "id", "t1", "name", "Title", "text", "Operador ▾", "fontFamily", "Acme Brand, sans-serif", "x", 16.0, "y", 16.0, "color", "#111111"),
		}),
	}))
	lintOut, isErr := callText(t, m, "lint_design", obj("rootId", "card", "ignoreRules", []any{"raw-color"}))
	if isErr {
		t.Fatalf("lint_design failed: %s", lintOut)
	}
	lintRes := parseJSONObj(t, lintOut)
	issues := lintRes.Arr("issues")
	if len(issues) == 0 || !strings.Contains(issues[0].(*jsonv.Object).Str("message"), `font "Acme Brand" is missing glyph(s) for "▾" (U+25BE)`) {
		t.Fatalf("expected missing-glyph on workspace font Acme Brand, got:\n%s", lintOut)
	}

	// RenderHTML includes the @font-face rule for the workspace font.
	html, _, err := core.RenderHTML(s.Doc(), core.RenderOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(html, `@font-face{font-family:"Acme Brand";font-weight:400;font-style:normal;`) {
		t.Fatalf("expected @font-face in RenderHTML output")
	}

	// Close and reopen SQLite store: doc.fonts must persist intact.
	_ = s.Close()
	s2, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s2.Close() }()
	f := core.Fonts(s2.Doc())
	if f == nil || f.Obj("acme-brand-400") == nil {
		t.Fatalf("doc.fonts lost across SQLite reopen")
	}
	if f.Obj("acme-brand-400").Str("family") != "Acme Brand" {
		t.Fatalf("unexpected persisted family: %q", f.Obj("acme-brand-400").Str("family"))
	}
}

func TestMCPImportFontWOFFAndSidecarFontSet(t *testing.T) {
	s, _ := openTemp(t)
	shot := &Chrome{Shapes: &fonts.Source{Offline: true}}
	m := NewMCP(s, "agent:test", shot)

	rawTTF, err := os.ReadFile(testFontPath(t, "Roboto-Regular.ttf"))
	if err != nil {
		t.Fatal(err)
	}
	woff := wrapTTFAsWOFF(t, rawTTF)
	dataURI := "data:font/woff;base64," + base64.StdEncoding.EncodeToString(woff)

	out, isErr := callText(t, m, "import_font", obj("src", dataURI, "family", "Custom WOFF"))
	if isErr {
		t.Fatalf("import_font WOFF failed: %s", out)
	}
	res := parseJSONObj(t, out)
	if res.Str("format") != "woff" {
		t.Fatalf("expected format woff, got %q", res.Str("format"))
	}

	// Resolve face through shapeFontsFor(doc) and verify FontData returns valid SFNT for paprika-render.
	sf := shot.shapeFontsFor(context.Background(), s.Doc())
	loaded := sf.load("Custom WOFF", 400, false)
	if loaded == nil || loaded.ID == "" {
		t.Fatalf("expected workspace WOFF face to load offline, got %+v", loaded)
	}
	sfntBytes := shot.FontData(loaded.ID)
	if len(sfntBytes) == 0 {
		t.Fatalf("expected FontData(%q) to return unwrapped SFNT bytes", loaded.ID)
	}
	if _, err := font.ParseTTF(bytes.NewReader(sfntBytes)); err != nil {
		t.Fatalf("FontData returned invalid SFNT: %v", err)
	}
}

func TestMCPImportFontFSTypeWarningsWOFF2AndSecurity(t *testing.T) {
	s, _ := openTemp(t)
	shot := &Chrome{Shapes: &fonts.Source{Offline: true}}
	m := NewMCP(s, "agent:test", shot)

	rawTTF, err := os.ReadFile(testFontPath(t, "Roboto-Regular.ttf"))
	if err != nil {
		t.Fatal(err)
	}

	// 1. Restricted license + noSubsetting triggers license warnings.
	restricted := makeRestrictedTTF(t, rawTTF, 0x0102)
	out, isErr := callText(t, m, "import_font", obj("src", "data:font/ttf;base64,"+base64.StdEncoding.EncodeToString(restricted), "family", "Restricted Sans"))
	if isErr {
		t.Fatalf("import_font restricted failed: %s", out)
	}
	res := parseJSONObj(t, out)
	if res.Str("embedding") != "restricted" || !res.Bool("noSubsetting") {
		t.Fatalf("expected restricted + noSubsetting, got %s", out)
	}
	joinedWarn := strings.ToLower(strings.Join(strSlice(res.Arr("warnings")), " | "))
	if !strings.Contains(joinedWarn, "restricted license") || !strings.Contains(joinedWarn, "no subsetting") {
		t.Fatalf("expected restricted + no subsetting warnings, got: %s", joinedWarn)
	}

	// 2. WOFF2 is stored for browser @font-face and warns about server-side rendering.
	woff2 := make([]byte, 64)
	copy(woff2[0:4], "wOF2")
	binary.BigEndian.PutUint32(woff2[4:8], 0x00010000)
	binary.BigEndian.PutUint32(woff2[8:12], uint32(len(woff2)))
	binary.BigEndian.PutUint16(woff2[12:14], 4)
	binary.BigEndian.PutUint32(woff2[16:20], 4096)
	out2, isErr := callText(t, m, "import_font", obj("src", "data:font/woff2;base64,"+base64.StdEncoding.EncodeToString(woff2), "family", "Web Only"))
	if isErr {
		t.Fatalf("import_font WOFF2 failed: %s", out2)
	}
	res2 := parseJSONObj(t, out2)
	if res2.Str("format") != "woff2" {
		t.Fatalf("expected woff2, got %s", out2)
	}
	if !strings.Contains(strings.Join(strSlice(res2.Arr("warnings")), " | "), "WOFF2") {
		t.Fatalf("expected WOFF2 server-render warning, got %s", out2)
	}

	// 3. File path outside PAPRIKA_IMPORT_DIRS is rejected.
	allowDir := t.TempDir()
	t.Setenv("PAPRIKA_IMPORT_DIRS", allowDir)
	_, isErr = callText(t, m, "import_font", obj("src", testFontPath(t, "Roboto-Regular.ttf")))
	if !isErr {
		t.Fatalf("expected path outside PAPRIKA_IMPORT_DIRS to be refused")
	}

	// 4. File inside PAPRIKA_IMPORT_DIRS succeeds.
	allowedPath := filepath.Join(allowDir, "Allowed.ttf")
	if err := os.WriteFile(allowedPath, rawTTF, 0o644); err != nil {
		t.Fatal(err)
	}
	out4, isErr := callText(t, m, "import_font", obj("src", allowedPath))
	if isErr {
		t.Fatalf("expected allowed path to import, got: %s", out4)
	}
	if parseJSONObj(t, out4).Str("fileName") != "Allowed.ttf" {
		t.Fatalf("unexpected fileName: %s", out4)
	}
}

func TestWSDeltaFonts(t *testing.T) {
	s, _ := openTemp(t)
	var lastDelta *jsonv.Object
	unsub := s.OnChange(func(e ChangeEvent) {
		if e.Delta != nil && e.Delta.usable() {
			lastDelta = deltaObject(e, true, false)
		}
	})
	defer unsub()

	// Seed doc.fonts (nil -> non-nil sends a full doc, matching assets); subsequent edits produce deltas.
	seed := parseOps(t, `[{"op":"set_fonts","fonts":{"brand-400":{"family":"Brand","weight":400,"italic":false,"format":"ttf","src":"data:font/ttf;base64,AAEAAA=="}}}]`)
	if _, err := s.Apply(seed, "agent:x", "seed font"); err != nil {
		t.Fatal(err)
	}
	ops := parseOps(t, `[{"op":"set_fonts","fonts":{"brand-700":{"family":"Brand","weight":700,"italic":false,"format":"ttf","src":"data:font/ttf;base64,AAEAAA=="}}}]`)
	if _, err := s.Apply(ops, "agent:x", "import bold"); err != nil {
		t.Fatal(err)
	}
	if lastDelta == nil || lastDelta.Obj("fonts") == nil || lastDelta.Obj("fonts").Obj("set").Obj("brand-700").Str("family") != "Brand" {
		t.Fatalf("expected fonts delta on set_fonts, got %v", lastDelta)
	}
	opsDel := parseOps(t, `[{"op":"set_fonts","fonts":{"brand-700":null}}]`)
	if _, err := s.Apply(opsDel, "agent:x", "remove bold"); err != nil {
		t.Fatal(err)
	}
	if lastDelta == nil || lastDelta.Obj("fonts") == nil || len(lastDelta.Obj("fonts").Arr("del")) != 1 {
		t.Fatalf("expected fonts del delta, got %v", lastDelta)
	}
}

func parseJSONObj(t *testing.T, s string) *jsonv.Object {
	t.Helper()
	v, err := jsonv.Parse([]byte(s))
	if err != nil {
		t.Fatalf("parse json %q: %v", s, err)
	}
	o, ok := v.(*jsonv.Object)
	if !ok {
		t.Fatalf("expected object, got %T", v)
	}
	return o
}

func strSlice(arr []any) []string {
	out := make([]string, 0, len(arr))
	for _, v := range arr {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func TestHTTPInspectFont(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = srv.Close() }()

	raw, err := os.ReadFile(testFontPath(t, "Roboto-Regular.ttf"))
	if err != nil {
		t.Fatal(err)
	}
	restricted := makeRestrictedTTF(t, raw, 0x0102)

	code, body, _ := httpDo(t, srv, "POST", "/api/fonts/inspect?name=BrandDisplay-Regular.ttf", nil, string(restricted))
	if code != 200 {
		t.Fatalf("expected 200, got %d: %s", code, body)
	}
	res := parseJSONObj(t, body)
	if res.Str("format") != "ttf" || res.Str("embedding") != "restricted" || !res.Bool("noSubsetting") {
		t.Fatalf("unexpected inspect response: %s", body)
	}
	if !strings.HasPrefix(res.Str("src"), "data:font/ttf;base64,") {
		t.Fatalf("expected data URI src, got %q", res.Str("src"))
	}
	if len(res.Arr("warnings")) < 2 {
		t.Fatalf("expected license warnings, got %s", body)
	}

	if code, _, _ = httpDo(t, srv, "GET", "/api/fonts/inspect", nil, ""); code != 405 {
		t.Fatalf("expected 405 for GET, got %d", code)
	}
	if code, _, _ = httpDo(t, srv, "POST", "/api/fonts/inspect", nil, ""); code != 400 {
		t.Fatalf("expected 400 for empty body, got %d", code)
	}
	if code, _, _ = httpDo(t, srv, "POST", "/api/fonts/inspect?name=bad.eot", nil, "not a font"); code != 422 {
		t.Fatalf("expected 422 for invalid font, got %d", code)
	}
}
