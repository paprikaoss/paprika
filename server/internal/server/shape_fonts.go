package server

import (
	"bytes"
	"context"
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
)

const (
	shapeFontTimeout  = 20 * time.Second
	layoutFontTimeout = 5 * time.Second
)

func layoutFontsOf(ctx context.Context, shot Screenshotter) (core.FontSet, func()) {
	src := fontSourceOf(shot)
	if src == nil {
		return nil, func() {}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	lctx, cancel := context.WithTimeout(ctx, layoutFontTimeout)
	return newShapeFonts(lctx, src), cancel
}

var genericFamilies = map[string]string{
	"serif":     "Noto Serif",
	"monospace": "Noto Sans Mono",
}

var parsedFonts sync.Map

type shapeFonts struct {
	src    *fonts.Source
	ctx    context.Context
	faces  map[string]*core.ShapeFace
	failed map[string]error
}

func newShapeFonts(ctx context.Context, src *fonts.Source) *shapeFonts {
	if src == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return &shapeFonts{src: src, ctx: ctx, faces: map[string]*core.ShapeFace{}, failed: map[string]error{}}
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
	if g, ok := genericFamilies[strings.ToLower(name)]; ok {
		name = g
	}
	switch strings.ToLower(name) {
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
	if offline && len(s.src.Dirs) > 0 {
		msg += fmt.Sprintf("; put the TTF or OTF files in %s to draw them offline", strings.Join(s.src.Dirs, ", "))
	}
	return []string{msg}
}
