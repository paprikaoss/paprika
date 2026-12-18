package fonts

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func interFile(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "export", "fonts", name))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

type fakeGoogle struct {
	srv   *httptest.Server
	css   atomic.Int32
	files atomic.Int32
}

func newFakeGoogle(t *testing.T, faces map[int][]byte) *fakeGoogle {
	g := &fakeGoogle{}
	mux := http.NewServeMux()
	mux.HandleFunc("/css2", func(w http.ResponseWriter, r *http.Request) {
		g.css.Add(1)
		fam := r.URL.Query().Get("family")
		name, spec, _ := strings.Cut(fam, ":")
		if name != "Fake Sans" {
			http.Error(w, "unknown", http.StatusBadRequest)
			return
		}
		if spec != "" && !strings.HasSuffix(spec, ",400") && !strings.HasSuffix(spec, ",700") {
			http.Error(w, "no such weight", http.StatusBadRequest)
			return
		}
		var b strings.Builder
		for _, wt := range []int{400, 700} {
			if spec != "" && !strings.HasSuffix(spec, ","+itoa(wt)) {
				continue
			}
			b.WriteString("@font-face {\n  font-family: 'Fake Sans';\n  font-style: normal;\n  font-weight: " + itoa(wt) + ";\n  src: url(" + g.srv.URL + "/f/" + itoa(wt) + ".ttf) format('truetype');\n}\n")
		}
		w.Write([]byte(b.String()))
	})
	mux.HandleFunc("/f/", func(w http.ResponseWriter, r *http.Request) {
		g.files.Add(1)
		if strings.HasSuffix(r.URL.Path, "/700.ttf") {
			w.Write(faces[700])
			return
		}
		w.Write(faces[400])
	})
	g.srv = httptest.NewServer(mux)
	t.Cleanup(g.srv.Close)
	return g
}

func itoa(v int) string {
	if v == 400 {
		return "400"
	}
	return "700"
}

func (g *fakeGoogle) source(t *testing.T) *Source {
	host := strings.TrimPrefix(g.srv.URL, "http://")
	return &Source{CSSURL: g.srv.URL + "/css2", FileHosts: []string{host}, CacheDir: t.TempDir()}
}

func TestRemoteFaceFetchesCachesAndPicksTheWeight(t *testing.T) {
	regular, bold := interFile(t, "Inter-Regular.ttf"), interFile(t, "Inter-Bold.ttf")
	g := newFakeGoogle(t, map[int][]byte{400: regular, 700: bold})
	s := g.source(t)
	ctx := context.Background()

	f, err := s.Face(ctx, "Fake Sans", 680, false)
	if err != nil {
		t.Fatal(err)
	}
	if f.Weight != 700 || len(f.Data) != len(bold) || len(f.ID) != 64 {
		t.Fatalf("bold: weight %d, %d bytes", f.Weight, len(f.Data))
	}
	if s.ByID(f.ID) != f {
		t.Fatal("ByID")
	}
	again, _ := s.Face(ctx, "fake sans", 700, false)
	if again != f || g.files.Load() != 1 {
		t.Fatalf("memory cache: same=%v files=%d", again == f, g.files.Load())
	}

	semi, err := s.Face(ctx, "Fake Sans", 600, false)
	if err != nil || len(semi.Data) != len(bold) {
		t.Fatalf("600 falls back to the nearest weight: %v", err)
	}

	cold := g.source(t)
	cold.CacheDir = s.CacheDir
	before := g.css.Load() + g.files.Load()
	if _, err := cold.Face(ctx, "Fake Sans", 700, false); err != nil {
		t.Fatal(err)
	}
	if g.css.Load()+g.files.Load() != before {
		t.Fatal("a new source should read the disk cache, not the network")
	}
}

func TestRemoteFaceErrors(t *testing.T) {
	g := newFakeGoogle(t, map[int][]byte{400: []byte("not a font")})
	s := g.source(t)
	ctx := context.Background()
	if _, err := s.Face(ctx, "Nope", 400, false); !errors.Is(err, ErrUnknownFamily) {
		t.Fatalf("unknown family: %v", err)
	}
	calls := g.css.Load()
	if _, err := s.Face(ctx, "Nope", 400, false); !errors.Is(err, ErrUnknownFamily) || g.css.Load() != calls {
		t.Fatalf("a failure is remembered: %v, %d calls", err, g.css.Load()-calls)
	}
	if _, err := s.Face(ctx, "Fake Sans", 400, false); err == nil || !strings.Contains(err.Error(), "Fake Sans") {
		t.Fatalf("broken file: %v", err)
	}

	big := g.source(t)
	big.MaxFile = 5
	if _, err := big.Face(ctx, "Fake Sans", 400, false); err == nil || !strings.Contains(err.Error(), "over") {
		t.Fatalf("size limit: %v", err)
	}

	other := g.source(t)
	other.FileHosts = []string{"elsewhere.test"}
	if _, err := other.Face(ctx, "Fake Sans", 400, false); err == nil || !strings.Contains(err.Error(), "not allowed") {
		t.Fatalf("host allowlist: %v", err)
	}

	off := g.source(t)
	off.Offline = true
	if _, err := off.Face(ctx, "Fake Sans", 400, false); !errors.Is(err, ErrDisabled) {
		t.Fatalf("offline: %v", err)
	}
}

func TestLocalFolderWinsAndWorksOffline(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"Inter-Regular.ttf", "Inter-Bold.ttf"} {
		if err := os.WriteFile(filepath.Join(dir, "sub", n), interFile(t, n), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("x"), 0o644)
	os.WriteFile(filepath.Join(dir, "broken.ttf"), []byte("x"), 0o644)
	s := &Source{Dirs: []string{dir}, Offline: true}
	f, err := s.Face(context.Background(), "Inter", 800, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Data) != len(interFile(t, "Inter-Bold.ttf")) {
		t.Fatal("800 should pick the bold file")
	}
	if _, err := s.Face(context.Background(), "Missing", 400, false); !errors.Is(err, ErrDisabled) {
		t.Fatalf("missing offline: %v", err)
	}
}

func TestFromEnv(t *testing.T) {
	t.Setenv("PAPRIKA_FONT_DIRS", "")
	s := FromEnv("/data")
	if s.CacheDir != filepath.Join("/data", "fonts", "cache") || len(s.Dirs) != 1 || s.Dirs[0] != filepath.Join("/data", "fonts", "local") || s.Offline {
		t.Fatalf("defaults: %+v", s)
	}
	t.Setenv("PAPRIKA_FONT_DIRS", "/a"+string(os.PathListSeparator)+"/b")
	s = FromEnv("/data")
	if len(s.Dirs) != 2 || s.Dirs[1] != "/b" || s.Offline {
		t.Fatalf("env: %+v", s)
	}
}

func TestFallbackFamily(t *testing.T) {
	cases := []struct {
		r    rune
		lang string
		want string
	}{
		{'漢', "", "Noto Sans JP"},
		{'漢', "zh-CN", "Noto Sans SC"},
		{'漢', "zh-Hant", "Noto Sans TC"},
		{'漢', "ko", "Noto Sans KR"},
		{'ひ', "", "Noto Sans JP"},
		{'한', "", "Noto Sans KR"},
		{'ب', "", "Noto Sans Arabic"},
		{'א', "", "Noto Sans Hebrew"},
		{'क', "", "Noto Sans Devanagari"},
		{'ก', "", "Noto Sans Thai"},
		{'😀', "", EmojiFamily},
		{'☀', "", EmojiFamily},
		{'ǅ', "", SansFamily},
	}
	for _, c := range cases {
		if got := FallbackFamily(c.r, c.lang); got != c.want {
			t.Errorf("%q %q: %s, want %s", c.r, c.lang, got, c.want)
		}
	}
}
