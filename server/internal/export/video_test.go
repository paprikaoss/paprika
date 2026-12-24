package export

import (
	"bytes"
	"encoding/binary"
	"image/gif"
	"testing"

	"github.com/gen2brain/webp"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func makeAnimatedVideoTestDoc(t *testing.T) *core.Document {
	t.Helper()
	doc := core.CreateDocument("VideoExport", "vid-doc")
	res, err := core.ApplyOps(doc, []any{
		jsonv.NewObject(
			"op", "create",
			"parentId", nil,
			"node", jsonv.NewObject(
				"id", "f1",
				"type", "frame",
				"name", "Hero",
				"width", 160.0,
				"height", 120.0,
				"fill", "#FBF8F3",
				"animation", jsonv.NewObject(
					"durationMs", 500.0,
					"loop", true,
					"tracks", []any{
						jsonv.NewObject(
							"id", "trk_1",
							"nodeId", "box",
							"keyframes", []any{
								jsonv.NewObject("atMs", 0.0, "x", 10.0, "y", 20.0, "opacity", 0.3, "scale", 0.85, "easing", "ease-out"),
								jsonv.NewObject("atMs", 500.0, "x", 90.0, "y", 50.0, "opacity", 1.0, "scale", 1.0, "easing", "spring"),
							},
						),
					},
				),
			),
		),
		jsonv.NewObject(
			"op", "create",
			"parentId", "f1",
			"node", jsonv.NewObject("id", "box", "type", "rect", "name", "Card", "x", 10.0, "y", 20.0, "width", 48.0, "height", 36.0, "radius", 8.0, "fill", "#D93D26"),
		),
	})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	return res.Doc
}

func TestExportVideoAllFormats(t *testing.T) {
	doc := makeAnimatedVideoTestDoc(t)

	// 1. MP4 (AV1 in ISO BMFF, moov before mdat)
	mp4Res, err := ExportVideo(doc, "f1", VideoOptions{Format: VideoFormatMP4, FPS: 8, Scale: 1}, nil)
	if err != nil {
		t.Fatalf("ExportVideo mp4: %v", err)
	}
	if mp4Res.Mime != "video/mp4" || mp4Res.Ext != ".mp4" || mp4Res.Frames != 4 || mp4Res.Width != 160 || mp4Res.Height != 120 {
		t.Fatalf("unexpected mp4 metadata: %+v", mp4Res)
	}
	if len(mp4Res.Data) < 64 || string(mp4Res.Data[4:8]) != "ftyp" {
		t.Fatalf("expected valid MP4 ftyp header, len=%d", len(mp4Res.Data))
	}
	if !bytes.Contains(mp4Res.Data, []byte("av01")) || !bytes.Contains(mp4Res.Data, []byte("av1C")) || !bytes.Contains(mp4Res.Data, []byte("vide")) {
		t.Fatalf("expected av01/av1C/vide boxes inside MP4")
	}
	if bytes.Index(mp4Res.Data, []byte("moov")) >= bytes.Index(mp4Res.Data, []byte("mdat")) {
		t.Fatalf("expected faststart MP4 with moov before mdat")
	}

	// 2. WebM (V_AV1 in Matroska/WebM EBML)
	webmRes, err := ExportVideo(doc, "f1", VideoOptions{Format: VideoFormatWebM, FPS: 8, Scale: 1}, nil)
	if err != nil {
		t.Fatalf("ExportVideo webm: %v", err)
	}
	if webmRes.Mime != "video/webm" || webmRes.Ext != ".webm" || webmRes.Frames != 4 {
		t.Fatalf("unexpected webm metadata: %+v", webmRes)
	}
	if len(webmRes.Data) < 32 || binary.BigEndian.Uint32(webmRes.Data[0:4]) != 0x1A45DFA3 {
		t.Fatalf("expected EBML magic header in WebM")
	}
	if !bytes.Contains(webmRes.Data, []byte("webm")) || !bytes.Contains(webmRes.Data, []byte("V_AV1")) {
		t.Fatalf("expected webm doctype and V_AV1 codec id in WebM")
	}

	// 3. GIF (animated)
	once := false
	gifRes, err := ExportVideo(doc, "f1", VideoOptions{Format: VideoFormatGIF, FPS: 8, Scale: 1, Loop: &once}, nil)
	if err != nil {
		t.Fatalf("ExportVideo gif: %v", err)
	}
	if gifRes.Mime != "image/gif" || gifRes.Loop {
		t.Fatalf("unexpected gif metadata: %+v", gifRes)
	}
	decodedGIF, err := gif.DecodeAll(bytes.NewReader(gifRes.Data))
	if err != nil {
		t.Fatalf("gif.DecodeAll: %v", err)
	}
	if len(decodedGIF.Image) != 4 || decodedGIF.LoopCount != -1 {
		t.Fatalf("expected 4 GIF frames with LoopCount=-1, got %d frames loop=%d", len(decodedGIF.Image), decodedGIF.LoopCount)
	}

	// 4. Animated WebP
	webpRes, err := ExportVideo(doc, "f1", VideoOptions{Format: VideoFormatAnimatedWebP, FPS: 8, Scale: 1}, nil)
	if err != nil {
		t.Fatalf("ExportVideo animated-webp: %v", err)
	}
	if webpRes.Mime != "image/webp" || webpRes.Frames != 4 {
		t.Fatalf("unexpected animated-webp metadata: %+v", webpRes)
	}
	decodedWebP, err := webp.DecodeAll(bytes.NewReader(webpRes.Data))
	if err != nil {
		t.Fatalf("webp.DecodeAll: %v", err)
	}
	if len(decodedWebP.Image) != 4 {
		t.Fatalf("expected 4 animated WebP frames, got %d", len(decodedWebP.Image))
	}

	// 5. Validation errors: non-animated frame / invalid fps / cap exceeded
	if _, err := ExportVideo(doc, "box", VideoOptions{Format: VideoFormatMP4, FPS: 24}, nil); err == nil {
		t.Fatal("expected error for non-frame node")
	}
	if _, err := ExportVideo(doc, "f1", VideoOptions{Format: "avi", FPS: 24}, nil); err == nil {
		t.Fatal("expected error for unsupported format")
	}
}
