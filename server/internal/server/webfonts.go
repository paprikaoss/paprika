package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	webFontsCSSURL    = "https://fonts.googleapis.com/css2"
	webFontsUserAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
	webFontsMaxFile   = 4 << 20
	webFontsMaxCSS    = 1 << 20
	webFontsRetry     = 10 * time.Minute
)

var webFontsFileHosts = []string{"fonts.gstatic.com"}

type WebFonts struct {
	Dir       string
	CSSURL    string
	FileHosts []string
	Client    *http.Client
	Timeout   time.Duration
	Enabled   func() bool

	mu     sync.Mutex
	failed map[string]webFontFailure
}

type webFontFailure struct {
	at      time.Time
	unknown bool
}

type fontUse struct {
	family  string
	weights map[int]bool
	runes   map[rune]bool
}

func NewWebFonts(dir string) *WebFonts {
	return &WebFonts{Dir: dir}
}

var localFamilies = map[string]bool{"inter": true}

func primaryFamily(stack string) string {
	for p := range strings.SplitSeq(stack, ",") {
		name := strings.Trim(strings.TrimSpace(p), `"'`)
		if name == "" {
			continue
		}
		return name
	}
	return ""
}

func usedFonts(doc *core.Document, rootID, mode string) []*fontUse {
	byName := map[string]*fontUse{}
	add := func(family any, weight any, text string) {
		name := primaryFamily(core.ResolvedFontFamily(doc, family, mode))
		lower := strings.ToLower(name)
		if name == "" || localFamilies[lower] || strings.HasPrefix(lower, "ui-") || slices.Contains([]string{"serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong"}, lower) {
			return
		}
		u := byName[lower]
		if u == nil {
			u = &fontUse{family: name, weights: map[int]bool{}, runes: map[rune]bool{}}
			byName[lower] = u
		}
		w := int(core.ResolvedFontWeight(doc, weight, mode))
		if w <= 0 {
			w = 400
		}
		u.weights[max(100, min(900, (w+50)/100*100))] = true
		for _, r := range text {
			u.runes[r] = true
		}
	}
	var visit func(id string)
	visit = func(id string) {
		n := core.GetNode(doc, id)
		if n == nil {
			return
		}
		switch n.Str("type") {
		case "text", "shape":
			fam, _ := n.Get("fontFamily")
			wt, _ := n.Get("fontWeight")
			add(fam, wt, n.Str("text"))
			for _, r := range n.Arr("runs") {
				ro, _ := r.(*jsonv.Object)
				if ro == nil {
					continue
				}
				rf, ok := ro.Get("fontFamily")
				if !ok {
					rf = fam
				}
				rw, ok := ro.Get("fontWeight")
				if !ok {
					rw = wt
				}
				add(rf, rw, n.Str("text"))
			}
		}
		for _, c := range n.Arr("children") {
			if cid, ok := c.(string); ok {
				visit(cid)
			}
		}
	}
	if rootID != "" {
		visit(rootID)
	} else {
		for _, r := range doc.Arr("rootIds") {
			if id, ok := r.(string); ok {
				visit(id)
			}
		}
	}
	out := make([]*fontUse, 0, len(byName))
	for _, u := range byName {
		out = append(out, u)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].family < out[j].family })
	return out
}

func (w *WebFonts) client() *http.Client {
	if w.Client != nil {
		return w.Client
	}
	timeout := w.Timeout
	if timeout == 0 {
		timeout = 10 * time.Second
	}
	allowed := map[string]bool{"fonts.googleapis.com": true}
	hosts := webFontsFileHosts
	if w.FileHosts != nil {
		hosts = w.FileHosts
	}
	for _, h := range hosts {
		allowed[strings.ToLower(h)] = true
	}
	if w.CSSURL != "" {
		if u, err := url.Parse(w.CSSURL); err == nil && u.Host != "" {
			allowed[strings.ToLower(u.Host)] = true
		}
	}
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if w.FileHosts == nil && req.URL.Scheme != "https" {
				return errors.New("redirect away from https")
			}
			if !allowed[strings.ToLower(req.URL.Host)] {
				return fmt.Errorf("redirect to disallowed host: %s", req.URL.Host)
			}
			return nil
		},
	}
}

func (w *WebFonts) cssURL(u *fontUse) string {
	weights := []int{400}
	for k := range u.weights {
		if k != 400 {
			weights = append(weights, k)
		}
	}
	sort.Ints(weights)
	parts := make([]string, len(weights))
	for i, k := range weights {
		parts[i] = strconv.Itoa(k)
	}
	base := w.CSSURL
	if base == "" {
		base = webFontsCSSURL
	}
	return base + "?family=" + url.QueryEscape(u.family) + ":wght@" + strings.Join(parts, ";") + "&display=swap"
}

func (w *WebFonts) plainCSSURL(u *fontUse) string {
	base := w.CSSURL
	if base == "" {
		base = webFontsCSSURL
	}
	return base + "?family=" + url.QueryEscape(u.family) + "&display=swap"
}

func (w *WebFonts) cachePath(kind, key string) string {
	sum := sha256.Sum256([]byte(key))
	dir := "files"
	if kind == "css" {
		dir = "css"
	}
	return filepath.Join(w.Dir, dir, hex.EncodeToString(sum[:16]))
}

func (w *WebFonts) fetch(ctx context.Context, rawURL string, limit int64, kind string) ([]byte, int, error) {
	if w.Dir != "" {
		if b, err := os.ReadFile(w.cachePath(kind, rawURL)); err == nil {
			return b, http.StatusOK, nil
		}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", webFontsUserAgent)
	res, err := w.client().Do(req)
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
		return nil, res.StatusCode, errors.New("response too large")
	}
	w.store(kind, rawURL, b)
	return b, res.StatusCode, nil
}

func (w *WebFonts) store(kind, key string, b []byte) {
	if w.Dir == "" {
		return
	}
	p := w.cachePath(kind, key)
	dir := filepath.Dir(p)
	if os.MkdirAll(dir, 0o750) != nil {
		return
	}
	f, err := os.CreateTemp(dir, ".wf-*.tmp")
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

var (
	reFontFace = regexp.MustCompile(`(?s)@font-face\s*\{(.*?)\}`)
	reFontSrc  = regexp.MustCompile(`url\(([^)]+)\)\s*format\(['"]?([a-z0-9]+)['"]?\)`)
	reRange    = regexp.MustCompile(`unicode-range:\s*([^;]+);`)
)

func parseUnicodeRange(s string) [][2]rune {
	var out [][2]rune
	for part := range strings.SplitSeq(s, ",") {
		part = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(part), "U+"), "u+"))
		if part == "" {
			continue
		}
		lo, hi := part, part
		if a, b, ok := strings.Cut(part, "-"); ok {
			lo, hi = a, b
		} else if strings.Contains(part, "?") {
			lo, hi = strings.ReplaceAll(part, "?", "0"), strings.ReplaceAll(part, "?", "F")
		}
		l, err1 := strconv.ParseUint(lo, 16, 21)
		h, err2 := strconv.ParseUint(hi, 16, 21)
		if err1 == nil && err2 == nil {
			out = append(out, [2]rune{rune(l), rune(h)})
		}
	}
	return out
}

func coversAny(ranges [][2]rune, runes map[rune]bool) bool {
	if len(ranges) == 0 {
		return true
	}
	for r := range runes {
		for _, rg := range ranges {
			if r >= rg[0] && r <= rg[1] {
				return true
			}
		}
	}
	return false
}

func (w *WebFonts) allowedFile(raw string) bool {
	_, ok := w.fileURL(raw)
	return ok
}

func (w *WebFonts) fileURL(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return "", false
	}
	scheme := "https"
	hosts := webFontsFileHosts
	if w.FileHosts != nil {
		hosts = w.FileHosts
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

func (w *WebFonts) faceCSS(ctx context.Context, u *fontUse) (string, error) {
	css, status, err := w.fetch(ctx, w.cssURL(u), webFontsMaxCSS, "css")
	if err != nil && status == http.StatusBadRequest {
		css, status, err = w.fetch(ctx, w.plainCSSURL(u), webFontsMaxCSS, "css")
		if err == nil {
			w.store("css", w.cssURL(u), css)
		}
	}
	if err != nil {
		if status == http.StatusBadRequest || status == http.StatusNotFound {
			return "", errUnknownFamily
		}
		return "", err
	}
	runes := u.runes
	if len(runes) == 0 {
		runes = map[rune]bool{'a': true}
	}
	var b strings.Builder
	for _, m := range reFontFace.FindAllStringSubmatch(string(css), -1) {
		body := m[1]
		if strings.ContainsAny(body, "<>") {
			continue
		}
		var ranges [][2]rune
		if r := reRange.FindStringSubmatch(body + ";"); r != nil {
			ranges = parseUnicodeRange(r[1])
		}
		if !coversAny(ranges, runes) {
			continue
		}
		src := reFontSrc.FindStringSubmatch(body)
		if src == nil {
			continue
		}
		rawFile := strings.Trim(src[1], `"'`)
		fileURL, ok := w.fileURL(rawFile)
		if !ok {
			return "", fmt.Errorf("font file host not allowed: %s", rawFile)
		}
		data, _, err := w.fetch(ctx, fileURL, webFontsMaxFile, "files")
		if err != nil {
			return "", err
		}
		inline := "url(data:font/" + src[2] + ";base64," + base64.StdEncoding.EncodeToString(data) + ") format('" + src[2] + "')"
		b.WriteString("@font-face{" + strings.Replace(body, src[0], inline, 1) + "}\n")
	}
	if !reFontFace.MatchString(string(css)) {
		return "", errUnknownFamily
	}
	return b.String(), nil
}

var errUnknownFamily = errors.New("not on Google Fonts")

func (w *WebFonts) Faces(ctx context.Context, doc *core.Document, rootID, mode string) (string, []string) {
	if w == nil || (w.Enabled != nil && !w.Enabled()) {
		return "", nil
	}
	uses := usedFonts(doc, rootID, mode)
	if len(uses) == 0 {
		return "", nil
	}
	timeout := w.Timeout
	if timeout == 0 {
		timeout = 8 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var css strings.Builder
	var notes []string
	for _, u := range uses {
		key := strings.ToLower(u.family)
		w.mu.Lock()
		f, failed := w.failed[key]
		w.mu.Unlock()
		if failed && time.Since(f.at) < webFontsRetry {
			notes = append(notes, fontNote(u.family, f.unknown))
			continue
		}
		face, err := w.faceCSS(ctx, u)
		if err != nil {
			unknown := errors.Is(err, errUnknownFamily)
			w.mu.Lock()
			if w.failed == nil {
				w.failed = map[string]webFontFailure{}
			}
			w.failed[key] = webFontFailure{at: time.Now(), unknown: unknown}
			w.mu.Unlock()
			notes = append(notes, fontNote(u.family, unknown))
			continue
		}
		w.mu.Lock()
		delete(w.failed, key)
		w.mu.Unlock()
		css.WriteString(face)
	}
	return css.String(), notes
}

func (w *WebFonts) Notes(doc *core.Document, rootID, mode string) []string {
	if w == nil || (w.Enabled != nil && !w.Enabled()) {
		return nil
	}
	var notes []string
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, u := range usedFonts(doc, rootID, mode) {
		if f, ok := w.failed[strings.ToLower(u.family)]; ok {
			notes = append(notes, fontNote(u.family, f.unknown))
		}
	}
	return notes
}

func fontNote(family string, unknown bool) string {
	if unknown {
		return fmt.Sprintf("font %q is not on Google Fonts and not built in: the screenshot uses a fallback font", family)
	}
	return fmt.Sprintf("font %q could not be fetched from Google Fonts (offline or blocked): the screenshot uses a fallback font", family)
}

func (c *Chrome) FontNotes(doc *core.Document, rootID, mode string) []string {
	if c.sidecar() != nil {
		return nil
	}
	return c.Fonts.Notes(docForMode(doc, rootID, mode), rootID, mode)
}

type fontNoter interface {
	FontNotes(doc *core.Document, rootID, mode string) []string
}
