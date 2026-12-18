package fonts

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-text/typesetting/font"
	ot "github.com/go-text/typesetting/font/opentype"
)

const (
	DefaultCSSURL = "https://fonts.googleapis.com/css2"
	DefaultMax    = 32 << 20
	maxCSS        = 1 << 20
	retryAfter    = 10 * time.Minute
	userAgent     = "paprika"
)

var defaultHosts = []string{"fonts.gstatic.com"}

var (
	ErrUnknownFamily = errors.New("not on Google Fonts")
	ErrDisabled      = errors.New("web fonts are off")
)

type Font struct {
	ID     string
	Data   []byte
	Family string
	Weight int
	Italic bool
}

type Source struct {
	Dirs      []string
	CacheDir  string
	CSSURL    string
	FileHosts []string
	Client    *http.Client
	Offline   bool
	IsOffline func() bool
	MaxFile   int64
	Timeout   time.Duration

	mu      sync.Mutex
	scanned bool
	local   map[string][]localFile
	loaded  map[string]*Font
	byID    map[string]*Font
	failed  map[string]failure
}

type localFile struct {
	path   string
	weight int
	italic bool
}

type failure struct {
	at  time.Time
	err error
}

func FromEnv(dataDir string) *Source {
	s := &Source{}
	if dataDir != "" {
		s.CacheDir = filepath.Join(dataDir, "fonts", "cache")
		s.Dirs = []string{filepath.Join(dataDir, "fonts", "local")}
	}
	if v := strings.TrimSpace(os.Getenv("PAPRIKA_FONT_DIRS")); v != "" {
		s.Dirs = filepath.SplitList(v)
	}
	return s
}

func Key(family string, weight int, italic bool) string {
	return fmt.Sprintf("%s|%d|%t", strings.ToLower(strings.TrimSpace(family)), weight, italic)
}

func NewFont(family string, weight int, italic bool, data []byte) *Font {
	sum := sha256.Sum256(data)
	return &Font{ID: hex.EncodeToString(sum[:]), Data: data, Family: family, Weight: weight, Italic: italic}
}

func (s *Source) ByID(id string) *Font {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.byID[id]
}

func (s *Source) Face(ctx context.Context, family string, weight int, italic bool) (*Font, error) {
	family = strings.TrimSpace(family)
	if family == "" {
		return nil, ErrUnknownFamily
	}
	weight = max(100, min(900, (weight+50)/100*100))
	key := Key(family, weight, italic)
	s.mu.Lock()
	if f := s.loaded[key]; f != nil {
		s.mu.Unlock()
		return f, nil
	}
	if fl, ok := s.failed[key]; ok && time.Since(fl.at) < retryAfter {
		s.mu.Unlock()
		return nil, fl.err
	}
	s.scanLocked()
	path := nearest(s.local[strings.ToLower(family)], weight, italic)
	s.mu.Unlock()

	var f *Font
	var err error
	if path != "" {
		var data []byte
		if data, err = os.ReadFile(path); err == nil {
			f = NewFont(family, weight, italic, data)
		}
	} else {
		f, err = s.remote(ctx, family, weight, italic)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err != nil {
		if ctx.Err() == nil && !errors.Is(err, ErrDisabled) {
			if s.failed == nil {
				s.failed = map[string]failure{}
			}
			s.failed[key] = failure{time.Now(), err}
		}
		return nil, err
	}
	if s.loaded == nil {
		s.loaded, s.byID = map[string]*Font{}, map[string]*Font{}
	}
	s.loaded[key] = f
	s.byID[f.ID] = f
	return f, nil
}

func (s *Source) scanLocked() {
	if s.scanned {
		return
	}
	s.scanned = true
	s.local = map[string][]localFile{}
	for _, dir := range s.Dirs {
		root, err := os.OpenRoot(dir)
		if err != nil {
			continue
		}
		_ = fs.WalkDir(root.FS(), ".", func(rel string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || d.IsDir() {
				return nil //nolint:nilerr // best-effort scan skips unreadable local font entries
			}
			switch strings.ToLower(filepath.Ext(rel)) {
			case ".ttf", ".otf":
			default:
				return nil
			}
			data, err := root.ReadFile(rel)
			if err != nil {
				return nil //nolint:nilerr // best-effort scan skips unreadable font files
			}
			ld, err := ot.NewLoader(bytes.NewReader(data))
			if err != nil {
				return nil //nolint:nilerr // best-effort scan skips malformed font files
			}
			desc, _ := font.Describe(ld, nil)
			name := strings.ToLower(strings.TrimSpace(desc.Family))
			if name == "" {
				return nil
			}
			s.local[name] = append(s.local[name], localFile{filepath.Join(dir, filepath.FromSlash(rel)), int(desc.Aspect.Weight), desc.Aspect.Style == font.StyleItalic})
			return nil
		})
		_ = root.Close()
	}
}

func nearest(files []localFile, weight int, italic bool) string {
	best, score := "", 1<<30
	for _, f := range files {
		d := abs(f.weight - weight)
		if f.italic != italic {
			d += 1000
		}
		if d < score {
			best, score = f.path, d
		}
	}
	return best
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

var (
	reFace   = regexp.MustCompile(`(?s)@font-face\s*\{(.*?)\}`)
	reSrc    = regexp.MustCompile(`url\(([^)]+)\)`)
	reWeight = regexp.MustCompile(`font-weight:\s*(\d+)(?:\s+(\d+))?`)
	reStyle  = regexp.MustCompile(`font-style:\s*(\w+)`)
)

func (s *Source) cssURL(family string, weight int, italic bool, exact bool) string {
	base := s.CSSURL
	if base == "" {
		base = DefaultCSSURL
	}
	q := "family=" + url.QueryEscape(family)
	if exact {
		ital := 0
		if italic {
			ital = 1
		}
		q += ":ital,wght@" + strconv.Itoa(ital) + "," + strconv.Itoa(weight)
	}
	return base + "?" + q
}

func (s *Source) remote(ctx context.Context, family string, weight int, italic bool) (*Font, error) {
	if s.Offline || (s.IsOffline != nil && s.IsOffline()) {
		return nil, ErrDisabled
	}
	if s.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, s.Timeout)
		defer cancel()
	}
	css, status, err := s.fetch(ctx, s.cssURL(family, weight, italic, true), maxCSS)
	if err != nil && status == http.StatusBadRequest {
		css, status, err = s.fetch(ctx, s.cssURL(family, weight, italic, false), maxCSS)
	}
	if err != nil {
		if status == http.StatusBadRequest || status == http.StatusNotFound {
			return nil, ErrUnknownFamily
		}
		return nil, err
	}
	file, score := "", 1<<30
	for _, m := range reFace.FindAllStringSubmatch(string(css), -1) {
		body := m[1]
		src := reSrc.FindStringSubmatch(body)
		if src == nil {
			continue
		}
		lo, hi := 400, 400
		if w := reWeight.FindStringSubmatch(body); w != nil {
			lo, _ = strconv.Atoi(w[1])
			hi = lo
			if w[2] != "" {
				hi, _ = strconv.Atoi(w[2])
			}
		}
		d := 0
		if weight < lo {
			d = lo - weight
		} else if weight > hi {
			d = weight - hi
		}
		if st := reStyle.FindStringSubmatch(body); st != nil && (st[1] == "italic") != italic {
			d += 1000
		}
		if d < score {
			file, score = strings.Trim(src[1], `"'`), d
		}
	}
	if file == "" {
		return nil, ErrUnknownFamily
	}
	fileURL, ok := s.fileURL(file)
	if !ok {
		return nil, fmt.Errorf("font file host not allowed: %s", file)
	}
	limit := s.MaxFile
	if limit <= 0 {
		limit = DefaultMax
	}
	data, _, err := s.fetch(ctx, fileURL, limit)
	if err != nil {
		return nil, err
	}
	if _, err := ot.NewLoader(bytes.NewReader(data)); err != nil {
		return nil, fmt.Errorf("font %s: %w", family, err)
	}
	return NewFont(family, weight, italic, data), nil
}

func (s *Source) fileURL(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return "", false
	}
	scheme, hosts := "https", defaultHosts
	if s.FileHosts != nil {
		hosts = s.FileHosts
		if u.Scheme == "http" {
			scheme = "http"
		}
	}
	if u.Scheme != scheme {
		return "", false
	}
	for _, h := range hosts {
		if u.Host == h {
			out := scheme + "://" + h + "/" + strings.TrimPrefix(u.EscapedPath(), "/")
			if u.RawQuery != "" {
				out += "?" + u.RawQuery
			}
			return out, true
		}
	}
	return "", false
}

func (s *Source) cachePath(key string) string {
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(s.CacheDir, hex.EncodeToString(sum[:16]))
}

func (s *Source) httpClient() *http.Client {
	if s.Client != nil {
		return s.Client
	}
	timeout := s.Timeout
	if timeout == 0 {
		timeout = 15 * time.Second
	}
	allowed := map[string]bool{"fonts.googleapis.com": true}
	hosts := defaultHosts
	if s.FileHosts != nil {
		hosts = s.FileHosts
	}
	for _, h := range hosts {
		allowed[strings.ToLower(h)] = true
	}
	if s.CSSURL != "" {
		if u, err := url.Parse(s.CSSURL); err == nil && u.Host != "" {
			allowed[strings.ToLower(u.Host)] = true
		}
	}
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if s.FileHosts == nil && req.URL.Scheme != "https" {
				return errors.New("redirect away from https")
			}
			if !allowed[strings.ToLower(req.URL.Host)] {
				return fmt.Errorf("redirect to disallowed host: %s", req.URL.Host)
			}
			return nil
		},
	}
}

func (s *Source) fetch(ctx context.Context, rawURL string, limit int64) ([]byte, int, error) {
	if s.CacheDir != "" {
		if b, err := os.ReadFile(s.cachePath(rawURL)); err == nil {
			return b, http.StatusOK, nil
		}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	res, err := s.httpClient().Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, res.StatusCode, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return nil, res.StatusCode, err
	}
	if int64(len(b)) > limit {
		return nil, res.StatusCode, fmt.Errorf("font file over %d MB", (limit+(1<<20)-1)>>20)
	}
	s.store(rawURL, b)
	return b, res.StatusCode, nil
}

func (s *Source) store(key string, b []byte) {
	if s.CacheDir == "" {
		return
	}
	p := s.cachePath(key)
	dir := filepath.Dir(p)
	if os.MkdirAll(dir, 0o750) != nil {
		return
	}
	f, err := os.CreateTemp(dir, ".font-*.tmp")
	if err != nil {
		return
	}
	tmp := f.Name()
	_, werr := f.Write(b)
	cerr := f.Close()
	if werr != nil || cerr != nil || os.Rename(tmp, p) != nil {
		_ = os.Remove(tmp)
	}
}
