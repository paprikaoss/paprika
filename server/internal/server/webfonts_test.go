package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func fontDoc(t *testing.T, texts ...map[string]any) *core.Document {
	t.Helper()
	ops := []any{parseOp(t, `{"op":"create","node":{"type":"page","id":"pg","name":"P"}}`), parseOp(t, `{"op":"create","parentId":"pg","node":{"type":"frame","id":"f","name":"F","width":300,"height":200}}`)}
	for i, tx := range texts {
		n := jsonv.NewObject("type", "text", "id", fmt.Sprintf("t%d", i), "name", "t")
		for k, v := range tx {
			n.Set(k, v)
		}
		ops = append(ops, jsonv.NewObject("op", "create", "parentId", "f", "node", n))
	}
	res, err := core.ApplyOps(core.CreateDocument("Fonts", "fontdoc"), ops)
	if err != nil {
		t.Fatal(err)
	}
	return res.Doc
}

type fakeFonts struct {
	css, files atomic.Int32
	srv        *httptest.Server
}

func newFakeFonts(t *testing.T) *fakeFonts {
	f := &fakeFonts{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/css2":
			f.css.Add(1)
			fam := r.URL.Query().Get("family")
			if fam != "Lobster" && !strings.HasPrefix(fam, "Noto Sans KR:") {
				w.WriteHeader(http.StatusBadRequest)
				fmt.Fprint(w, "<html>bad</html>")
				return
			}
			name, _, _ := strings.Cut(fam, ":")
			host := "http://" + r.Host
			fmt.Fprintf(w, "/* latin */\n@font-face {\n  font-family: '%s';\n  font-style: normal;\n  font-weight: 400;\n  src: url(%s/files/latin.woff2) format('woff2');\n  unicode-range: U+0000-00FF, U+0131;\n}\n", name, host)
			fmt.Fprintf(w, "/* hangul */\n@font-face {\n  font-family: '%s';\n  font-style: normal;\n  font-weight: 400;\n  src: url(%s/files/hangul.woff2) format('woff2');\n  unicode-range: U+AC00-D7A3;\n}\n", name, host)
		case strings.HasPrefix(r.URL.Path, "/files/"):
			f.files.Add(1)
			fmt.Fprint(w, "WOFF2:"+r.URL.Path)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeFonts) webFonts(dir string) *WebFonts {
	host := strings.TrimPrefix(f.srv.URL, "http://")
	return &WebFonts{Dir: dir, CSSURL: f.srv.URL + "/css2", FileHosts: []string{host}, Timeout: 2 * time.Second}
}

func TestWebFontsFetchOnlyTheSubsetsTheTextUsesAndCacheThem(t *testing.T) {
	f := newFakeFonts(t)
	dir := t.TempDir()
	wf := f.webFonts(dir)
	doc := fontDoc(t,
		map[string]any{"text": "Hello", "fontFamily": "Lobster, cursive", "fontWeight": 700.0},
		map[string]any{"text": "Body", "fontFamily": "Inter, sans-serif"},
		map[string]any{"text": "plain", "fontFamily": "system-ui"},
	)
	css, notes := wf.Faces(context.Background(), doc, "f", "")
	if len(notes) != 0 {
		t.Fatalf("notes: %v", notes)
	}
	if !strings.Contains(css, "font-family: 'Lobster'") || !strings.Contains(css, "data:font/woff2;base64,") || strings.Count(css, "@font-face") != 1 {
		t.Fatalf("css: %s", css)
	}
	if f.css.Load() != 2 || f.files.Load() != 1 {
		t.Fatalf("fetches: css=%d files=%d", f.css.Load(), f.files.Load())
	}
	if got := wf.cssURL(usedFonts(doc, "f", "")[0]); !strings.Contains(got, "family=Lobster:wght@400;700&") {
		t.Fatalf("url: %s", got)
	}
	again := f.webFonts(dir)
	css2, _ := again.Faces(context.Background(), doc, "f", "")
	if css2 != css || f.css.Load() != 2 || f.files.Load() != 1 {
		t.Fatalf("cache missed: css=%d files=%d", f.css.Load(), f.files.Load())
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "files"))
	if len(entries) != 1 {
		t.Fatalf("cached files: %d", len(entries))
	}
}

func TestWebFontsHangulPullsItsOwnSubset(t *testing.T) {
	f := newFakeFonts(t)
	doc := fontDoc(t, map[string]any{"text": "안녕 Paprika", "fontFamily": "Noto Sans KR"})
	css, notes := f.webFonts(t.TempDir()).Faces(context.Background(), doc, "", "")
	if len(notes) != 0 || strings.Count(css, "@font-face") != 2 {
		t.Fatalf("notes=%v faces=%d", notes, strings.Count(css, "@font-face"))
	}
}

func TestWebFontsUnknownAndOfflineFamiliesFallBackWithANote(t *testing.T) {
	f := newFakeFonts(t)
	wf := f.webFonts(t.TempDir())
	doc := fontDoc(t, map[string]any{"text": "x", "fontFamily": "Comic Nope"})
	css, notes := wf.Faces(context.Background(), doc, "f", "")
	if css != "" || len(notes) != 1 || !strings.Contains(notes[0], `"Comic Nope" is not on Google Fonts`) {
		t.Fatalf("unknown: %q %v", css, notes)
	}
	before := f.css.Load()
	if _, notes := wf.Faces(context.Background(), doc, "f", ""); len(notes) != 1 || f.css.Load() != before {
		t.Fatalf("unknown family is retried at once: %d → %d", before, f.css.Load())
	}
	if got := wf.Notes(doc, "f", ""); len(got) != 1 {
		t.Fatalf("Notes: %v", got)
	}

	offline := &WebFonts{Dir: t.TempDir(), CSSURL: "http://127.0.0.1:1/css2", Timeout: time.Second}
	lob := fontDoc(t, map[string]any{"text": "x", "fontFamily": "Lobster"})
	css, notes = offline.Faces(context.Background(), lob, "f", "")
	if css != "" || len(notes) != 1 || !strings.Contains(notes[0], "could not be fetched") {
		t.Fatalf("offline: %q %v", css, notes)
	}
}

func TestWebFontsRefuseFilesFromOtherHosts(t *testing.T) {
	f := newFakeFonts(t)
	wf := f.webFonts(t.TempDir())
	u := &fontUse{family: "Lobster", weights: map[int]bool{400: true}, runes: map[rune]bool{'a': true}}
	if !wf.allowedFile(f.srv.URL+"/files/a.woff2") || wf.allowedFile("https://evil.example/x.woff2") {
		t.Fatal("host allowlist")
	}
	prod := &WebFonts{}
	if !prod.allowedFile("https://fonts.gstatic.com/s/x.woff2") || prod.allowedFile("http://fonts.gstatic.com/s/x.woff2") || prod.allowedFile("https://fonts.gstatic.com.evil.example/x.woff2") || prod.allowedFile("https://u@fonts.gstatic.com/x.woff2") {
		t.Fatal("production allowlist")
	}
	if _, err := wf.faceCSS(context.Background(), u); err != nil {
		t.Fatalf("faceCSS: %v", err)
	}
}

func TestUnicodeRangeParsing(t *testing.T) {
	got := parseUnicodeRange("U+0000-00FF, U+0131, u+4??")
	want := [][2]rune{{0, 0xff}, {0x131, 0x131}, {0x400, 0x4ff}}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("%v", got)
	}
}

func TestWebFontsCanBeTurnedOff(t *testing.T) {
	wf := NewWebFonts(t.TempDir())
	wf.Enabled = func() bool { return false }
	if css, notes := wf.Faces(context.Background(), fontDoc(t), "", ""); css != "" || notes != nil {
		t.Fatal("disabled WebFonts")
	}
	var nilWF *WebFonts
	if css, notes := nilWF.Faces(context.Background(), fontDoc(t), "", ""); css != "" || notes != nil {
		t.Fatal("nil WebFonts")
	}
}

func TestRenderScreenshotListsFontsItCouldNotLoad(t *testing.T) {
	f := newFakeFonts(t)
	wf := f.webFonts(t.TempDir())
	s, _ := openTemp(t)
	shot := sidecarChrome(t)
	shot.Shapes = &fonts.Source{Dirs: []string{t.TempDir()}, Offline: true}
	shot.Render.FontData = shot.FontData
	m := NewMCP(s, "agent:test", shot)
	if _, isErr := callText(t, m, "create_nodes", obj("nodes", []any{obj("type", "frame", "id", "f", "name", "F", "width", 200.0, "height", 80.0, "children", []any{
		obj("type", "text", "id", "a", "text", "Hello", "fontFamily", "Lobster"),
		obj("type", "text", "id", "b", "text", "Nope", "fontFamily", "Comic Nope", "y", 30.0),
	})})); isErr {
		t.Fatal("create")
	}
	_, notes := wf.Faces(context.Background(), s.Doc(), "f", "")
	if len(notes) != 1 || !strings.Contains(notes[0], `"Comic Nope"`) {
		t.Fatalf("faces notes: %v", notes)
	}
	if f.files.Load() == 0 {
		t.Fatal("Lobster was not fetched")
	}
	res := m.CallTool(context.Background(), "render_screenshot", obj("rootId", "f"), true)
	if res.Bool("isError") {
		t.Fatalf("screenshot: %s", jsonv.Stringify(res, ""))
	}
	warnings := res.Obj("structuredContent").Arr("warnings")
	found := false
	for _, w := range warnings {
		if strings.Contains(w.(string), "Comic Nope") {
			found = true
		}
	}
	if !found {
		t.Fatalf("warnings: %v", warnings)
	}
	text := res.Arr("content")[1].(*jsonv.Object).Str("text")
	if !strings.Contains(text, "Comic Nope") {
		t.Fatalf("text: %q", text)
	}
}
