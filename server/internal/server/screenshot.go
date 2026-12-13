package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/render"
)

type Chrome struct {
	mu         sync.Mutex
	saved      map[string][]byte
	savedOrder []string
	Fonts      *WebFonts
	Log        func(string)
	Render     *render.Client
	Shapes     *fonts.Source
}

func (c *Chrome) FontSource() *fonts.Source {
	if c == nil {
		return nil
	}
	return c.Shapes
}

const maxSide = 4096.0

const sidecarMissingMessage = "screenshot unavailable: paprika-render sidecar not found. Build it with 'cargo build --release --features server' in crates/render or set PAPRIKA_RENDER"

const shotArchiveLimit = 32

var shotIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

func rendererStartup(shot Screenshotter) string {
	c, ok := shot.(*Chrome)
	if !ok || c.Render != nil {
		return ""
	}
	return sidecarMissingMessage
}

func (c *Chrome) Screenshot(ctx context.Context, doc *core.Document, rootID string, scale float64) ([]byte, int, int, error) {
	return c.ScreenshotMode(ctx, doc, rootID, scale, "")
}

func (c *Chrome) ScreenshotMode(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) ([]byte, int, int, error) {
	png, w, h, _, err := c.ScreenshotScaled(ctx, doc, rootID, scale, mode)
	return png, w, h, err
}

func (c *Chrome) ScreenshotScaled(ctx context.Context, doc *core.Document, rootID string, scale float64, mode string) ([]byte, int, int, float64, error) {
	if c.Render == nil {
		return nil, 0, 0, 0, errors.New(sidecarMissingMessage)
	}
	return c.renderSidecar(ctx, c.Render, doc, rootID, scale, mode)
}

func (c *Chrome) Close() {
	if c.Render != nil {
		c.Render.Close()
	}
}

type shotArchive interface {
	StorePNG(png []byte) string
	PNG(id string) ([]byte, bool)
}

func (c *Chrome) StorePNG(png []byte) string {
	id := newShotID()
	buf := append([]byte(nil), png...)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.saved == nil {
		c.saved = map[string][]byte{}
	}
	c.saved[id] = buf
	c.savedOrder = append(c.savedOrder, id)
	for len(c.savedOrder) > shotArchiveLimit {
		drop := c.savedOrder[0]
		c.savedOrder = c.savedOrder[1:]
		delete(c.saved, drop)
	}
	return id
}

func (c *Chrome) PNG(id string) ([]byte, bool) {
	if !shotIDRe.MatchString(id) {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	png, ok := c.saved[id]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), png...), true
}

func newShotID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%016x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func docForMode(doc *core.Document, rootID, mode string) *core.Document {
	if mode == "" || doc == nil {
		return doc
	}
	clone, ok := jsonv.Clone(doc).(*jsonv.Object)
	if !ok || clone == nil {
		return doc
	}
	if rootID != "" {
		if n := core.GetNode(clone, rootID); n != nil {
			if target := themeCarrier(clone, n); target != nil {
				target.Set("mode", mode)
			}
		}
		return clone
	}
	if p := core.FirstPage(clone); p != nil {
		p.Set("mode", mode)
		return clone
	}
	for _, id := range clone.Strings("rootIds") {
		n := core.GetNode(clone, id)
		if n != nil && (n.Str("type") == "frame" || n.Str("type") == "page") {
			n.Set("mode", mode)
		}
	}
	return clone
}

func themeCarrier(doc *core.Document, n *core.Node) *core.Node {
	for cur, depth := n, 0; cur != nil && depth < 1000; depth++ {
		if t := cur.Str("type"); t == "frame" || t == "page" {
			return cur
		}
		pid, ok := core.ParentID(cur)
		if !ok || pid == "" {
			return nil
		}
		cur = core.GetNode(doc, pid)
	}
	return nil
}

func screenshotDir(dbPath string) (string, error) {
	raw := os.Getenv("PAPRIKA_SCREENSHOTS")
	if raw == "" {
		raw = filepath.Join(filepath.Dir(dbPath), "screenshots")
	}
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0o750); err != nil { //nolint:gosec // screenshotDir is operator-configured via PAPRIKA_SCREENSHOTS or dbPath
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	return real, nil
}

func writeScreenshot(dbPath, rel string, png []byte) (string, error) {
	dir, err := screenshotDir(dbPath)
	if err != nil {
		return "", err
	}
	clean := filepath.Clean(rel)
	if clean == "." || clean == "" || filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
	}
	abs := filepath.Join(dir, clean)
	if !within(dir, abs) {
		return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
	}
	relParent := filepath.Dir(clean)
	cur := dir
	if relParent != "." {
		for part := range strings.SplitSeq(relParent, string(filepath.Separator)) {
			if part == "" || part == "." {
				continue
			}
			next := filepath.Join(cur, part)
			st, lerr := os.Lstat(next)
			if lerr == nil {
				if st.Mode()&os.ModeSymlink != 0 {
					real, rerr := filepath.EvalSymlinks(next)
					if rerr != nil || (real != dir && !within(dir, real)) {
						return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
					}
					next = real
				}
			} else if errors.Is(lerr, os.ErrNotExist) {
				if err := os.Mkdir(next, 0o750); err != nil && !errors.Is(err, os.ErrExist) {
					return "", err
				}
			} else {
				return "", lerr
			}
			cur = next
		}
	}
	realParent, err := filepath.EvalSymlinks(cur)
	if err != nil || (realParent != dir && !within(dir, realParent)) {
		return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
	}
	dest := filepath.Join(realParent, filepath.Base(abs))
	if !within(dir, dest) {
		return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
	}
	if st, lerr := os.Lstat(dest); lerr == nil && st.Mode()&os.ModeSymlink != 0 {
		real, rerr := filepath.EvalSymlinks(dest)
		if rerr != nil || !within(dir, real) {
			return "", fmt.Errorf("path %q is outside the screenshot directory (%s)", rel, dir)
		}
		dest = real
	}
	if err := os.WriteFile(dest, png, 0o600); err != nil { //nolint:gosec // dest is verified within(dir, dest) after symlink resolution
		return "", err
	}
	return dest, nil
}

func screenshotURL(shot Screenshotter, png []byte) string {
	arc, ok := shot.(shotArchive)
	if !ok {
		return ""
	}
	return "/api/screenshot/" + arc.StorePNG(png)
}
