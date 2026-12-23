package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/export"
)

func exportVideo(ctx context.Context, shot Screenshotter, d *core.Document, rootID string, opts export.VideoOptions) (export.VideoResult, error) {
	var rasterize export.FrameRasterizer
	if shot != nil {
		rasterize = func(frameDoc *core.Document, id string, scale float64) (image.Image, float64, []string, error) {
			var rawPNG []byte
			used := scale
			var err error
			if sc, ok := shot.(scaledShooter); ok {
				rawPNG, _, _, used, err = sc.ScreenshotScaled(ctx, frameDoc, id, scale, "")
			} else {
				rawPNG, _, _, err = shot.ScreenshotMode(ctx, frameDoc, id, scale, "")
			}
			if err == nil {
				img, derr := png.Decode(bytes.NewReader(rawPNG))
				if derr == nil {
					return img, used, nil, nil
				}
				err = derr
			}
			img, warns, rerr := export.Rasterize(frameDoc, id, scale)
			if rerr != nil {
				return nil, 0, nil, rerr
			}
			warns = append([]string{"paprika-render unavailable (" + err.Error() + "): rendered with the built-in rasterizer"}, warns...)
			return img, scale, warns, nil
		}
	}
	return export.ExportVideo(d, rootID, opts, rasterize)
}

func videoBaseName(doc *core.Document, rootID, raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" && doc != nil && rootID != "" {
		if n := core.GetNode(doc, rootID); n != nil {
			s = strings.TrimSpace(n.Str("name"))
		}
	}
	if s == "" && doc != nil {
		s = strings.TrimSpace(doc.Str("name"))
	}
	return spriteBaseName(s)
}

func registerVideoRoute(engine *gin.Engine, store *Store, opts HTTPOptions, logf func(string)) {
	engine.Any("/api/video", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, 405, errBody("method not allowed"), "")
			return
		}
		format := export.NormalizeVideoFormat(c.DefaultQuery("format", export.VideoFormatMP4))
		if !export.IsVideoFormat(format) {
			send(c.Writer, 400, errBody(`unsupported video format "`+format+`": expected mp4, webm, gif, or animated-webp`), "")
			return
		}
		rootID := strings.TrimSpace(c.Query("root"))
		if rootID == "" {
			send(c.Writer, 400, errBody("root (animated frame id) is required"), "")
			return
		}
		fps := core.VideoDefaultFPS
		if raw := strings.TrimSpace(c.Query("fps")); raw != "" {
			parsed, err := strconv.Atoi(raw)
			if err != nil || parsed < core.VideoMinFPS || parsed > core.VideoMaxFPS {
				send(c.Writer, 400, errBody(fmt.Sprintf("fps must be an integer between %d and %d", core.VideoMinFPS, core.VideoMaxFPS)), "")
				return
			}
			fps = parsed
		}
		scale := 1.0
		if raw := strings.TrimSpace(c.Query("scale")); raw != "" {
			parsed, err := strconv.ParseFloat(raw, 64)
			if err != nil || parsed < 0.25 || parsed > 2 {
				send(c.Writer, 400, errBody("scale must be a number between 0.25 and 2"), "")
				return
			}
			scale = parsed
		}
		var loopOpt *bool
		if raw := strings.TrimSpace(c.Query("loop")); raw != "" {
			switch strings.ToLower(raw) {
			case "true", "1":
				v := true
				loopOpt = &v
			case "false", "0":
				v := false
				loopOpt = &v
			default:
				send(c.Writer, 400, errBody("loop must be true or false"), "")
				return
			}
		}
		id := c.Query("workspaceId")
		head, err := store.ReadWorkspace(id)
		if errors.Is(err, ErrNoWorkspace) {
			send(c.Writer, 404, errBody(`workspace "`+id+`" does not exist`), "")
			return
		}
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		if _, err := core.PlanFrameAnimationVideo(head.Doc, rootID, fps, loopOpt); err != nil {
			send(c.Writer, 400, errBody(err.Error()), "")
			return
		}
		res, err := exportVideo(c.Request.Context(), opts.Shot, head.Doc, rootID, export.VideoOptions{
			Format: format,
			FPS:    fps,
			Scale:  scale,
			Loop:   loopOpt,
		})
		if err != nil {
			logf("erro HTTP /api/video: " + err.Error())
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		base := videoBaseName(head.Doc, rootID, c.Query("name"))
		h := c.Writer.Header()
		h.Set("content-disposition", mime.FormatMediaType("attachment", map[string]string{"filename": base + res.Ext}))
		h.Set("x-paprika-video", fmt.Sprintf("%dx%d;frames=%d;fps=%d;durationMs=%d", res.Width, res.Height, res.Frames, res.FPS, res.DurationMs))
		if len(res.Warnings) > 0 {
			h.Set("x-paprika-warning", strings.Join(res.Warnings, "; "))
		}
		send(c.Writer, 200, res.Data, res.Mime)
	})
}
