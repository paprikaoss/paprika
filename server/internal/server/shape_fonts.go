package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-text/typesetting/font"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	shapeFontTimeout  = 20 * time.Second
	layoutFontTimeout = 5 * time.Second
)

func layoutFontsOf(ctx context.Context, shot Screenshotter, doc *core.Document) (core.FontSet, func()) {
	src := fontSourceOf(shot)
	if src == nil && core.Fonts(doc) == nil {
		return nil, func() {}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	lctx, cancel := context.WithTimeout(ctx, layoutFontTimeout)
	sf := newShapeFontsForDoc(lctx, src, doc)
	if sf == nil {
		cancel()
		return nil, func() {}
	}
	return sf, cancel
}

var genericFamilies = map[string]string{
	"serif":     "Noto Serif",
	"monospace": "Noto Sans Mono",
}

var (
	parsedFonts        sync.Map
	workspaceFontCache sync.Map
	workspaceFontData  sync.Map
)

type shapeFonts struct {
	src       *fonts.Source
	ctx       context.Context
	faces     map[string]*core.ShapeFace
	failed    map[string]error
	workspace map[string][]*fonts.Font
	woff2Only map[string]bool
}

func newShapeFonts(ctx context.Context, src *fonts.Source) *shapeFonts {
	return newShapeFontsForDoc(ctx, src, nil)
}

func newShapeFontsForDoc(ctx context.Context, src *fonts.Source, doc *core.Document) *shapeFonts {
	ws, woff2 := workspaceFontsOf(doc)
	if src == nil && len(ws) == 0 && len(woff2) == 0 {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return &shapeFonts{
		src:       src,
		ctx:       ctx,
		faces:     map[string]*core.ShapeFace{},
		failed:    map[string]error{},
		workspace: ws,
		woff2Only: woff2,
	}
}

func workspaceFontsOf(doc *core.Document) (map[string][]*fonts.Font, map[string]bool) {
	if doc == nil {
		return nil, nil
	}
	fmap := core.Fonts(doc)
	if fmap == nil || fmap.Len() == 0 {
		return nil, nil
	}
	var out map[string][]*fonts.Font
	var woff2 map[string]bool
	for _, k := range fmap.Keys() {
		raw, _ := fmap.Get(k)
		entry, ok := raw.(*jsonv.Object)
		if !ok {
			continue
		}
		family := strings.TrimSpace(entry.Str("family"))
		src := entry.Str("src")
		if family == "" || src == "" {
			continue
		}
		norm := strings.ToLower(family)
		format := entry.Str("format")
		if format == "woff2" {
			if woff2 == nil {
				woff2 = map[string]bool{}
			}
			woff2[norm] = true
			continue
		}
		weight := int(entry.Num("weight"))
		if weight <= 0 {
			weight = 400
		}
		italic := entry.Bool("italic")
		sum := sha256.Sum256([]byte(src))
		cacheKey := fmt.Sprintf("%s|%s|%d|%t", hex.EncodeToString(sum[:]), norm, weight, italic)
		var f *fonts.Font
		if hit, ok := workspaceFontCache.Load(cacheKey); ok {
			f = hit.(*fonts.Font)
		} else {
			_, data, ok := fonts.DecodeDataURI(src)
			if !ok {
				continue
			}
			sfnt, err := fonts.UnwrapToSFNT(data)
			if err != nil {
				continue
			}
			f = fonts.NewFont(family, weight, italic, sfnt)
			workspaceFontCache.Store(cacheKey, f)
			workspaceFontData.Store(f.ID, f.Data)
		}
		if out == nil {
			out = map[string][]*fonts.Font{}
		}
		out[norm] = append(out[norm], f)
	}
	return out, woff2
}

func nearestWorkspaceFont(list []*fonts.Font, weight int, italic bool) *fonts.Font {
	var best *fonts.Font
	score := 1 << 30
	for _, f := range list {
		d := f.Weight - weight
		if d < 0 {
			d = -d
		}
		if f.Italic != italic {
			d += 1000
		}
		if d < score {
			best, score = f, d
		}
	}
	return best
}

func workspaceFontBytes(id string) []byte {
	if v, ok := workspaceFontData.Load(id); ok {
		return v.([]byte)
	}
	return nil
}

func interFont(weight int) *fonts.Font {
	w := core.MatchInterWeight(float64(weight))
	name := map[int]string{400: "Inter-Regular.ttf", 600: "Inter-SemiBold.ttf", 700: "Inter-Bold.ttf"}[w]
	data, ok := export.InterFile(name)
	if !ok {
		return nil
	}
	key := "inter:" + name
	if f, ok := parsedFonts.Load(key); ok {
		return f.(*fonts.Font)
	}
	f := fonts.NewFont("Inter", w, false, data)
	parsedFonts.Store(key, f)
	return f
}

func (s *shapeFonts) load(family string, weight int, italic bool) *fonts.Font {
	name := strings.TrimSpace(family)
	lower := strings.ToLower(name)
	if list := s.workspace[lower]; len(list) > 0 {
		return nearestWorkspaceFont(list, weight, italic)
	}
	if s.woff2Only[lower] {
		s.failed[name] = errors.New("WOFF2 workspace font renders in the browser canvas; import TTF, OTF, or WOFF for paprika-render")
		return nil
	}
	if g, ok := genericFamilies[lower]; ok {
		name = g
		lower = strings.ToLower(name)
	}
	switch lower {
	case "inter", "sans-serif", "system-ui", "":
		return interFont(weight)
	}
	if s.src == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(s.ctx, shapeFontTimeout)
	defer cancel()
	f, err := s.src.Face(ctx, name, weight, italic)
	if err != nil {
		s.failed[name] = err
		return nil
	}
	return f
}

func (s *shapeFonts) face(f *fonts.Font) *core.ShapeFace {
	if f == nil {
		return nil
	}
	if sf := s.faces[f.ID]; sf != nil {
		return sf
	}
	var parsed *font.Font
	if v, ok := parsedFonts.Load(f.ID); ok {
		parsed = v.(*font.Font)
	} else {
		face, err := font.ParseTTF(bytes.NewReader(f.Data))
		if err != nil {
			s.failed[f.Family] = err
			return nil
		}
		parsed = face.Font
		parsedFonts.Store(f.ID, parsed)
	}
	sf := &core.ShapeFace{ID: f.ID, Face: font.NewFace(parsed)}
	s.faces[f.ID] = sf
	return sf
}

func (s *shapeFonts) Face(family string, weight int, italic bool) *core.ShapeFace {
	key := fonts.Key(family, weight, italic)
	if sf, ok := s.faces[key]; ok {
		return sf
	}
	sf := s.face(s.load(family, weight, italic))
	s.faces[key] = sf
	return sf
}

func (s *shapeFonts) Fallback(r rune, lang string, weight int, italic bool) *core.ShapeFace {
	return s.Face(fonts.FallbackFamily(r, lang), weight, italic)
}

func (s *shapeFonts) notes() []string {
	if s == nil || len(s.failed) == 0 {
		return nil
	}
	names := make([]string, 0, len(s.failed))
	for n := range s.failed {
		names = append(names, n)
	}
	sort.Strings(names)
	parts := make([]string, len(names))
	offline := false
	for i, n := range names {
		err := s.failed[n]
		parts[i] = fmt.Sprintf("%s (%v)", n, err)
		if !errors.Is(err, fonts.ErrUnknownFamily) {
			offline = true
		}
	}
	msg := "fonts not loaded: " + strings.Join(parts, ", ")
	if offline && s.src != nil && len(s.src.Dirs) > 0 {
		msg += fmt.Sprintf("; put the TTF or OTF files in %s to draw them offline", strings.Join(s.src.Dirs, ", "))
	}
	return []string{msg}
}

func fontResolverOf(ctx context.Context, shot Screenshotter) export.FontResolver {
	src := fontSourceOf(shot)
	if src == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return func(family string, weight int, italic bool) ([]byte, bool) {
		fctx, cancel := context.WithTimeout(ctx, layoutFontTimeout)
		defer cancel()
		name := strings.TrimSpace(family)
		if g, ok := genericFamilies[strings.ToLower(name)]; ok {
			name = g
		}
		f, err := src.Face(fctx, name, weight, italic)
		if err != nil || f == nil || len(f.Data) == 0 {
			return nil, false
		}
		return f.Data, true
	}
}
