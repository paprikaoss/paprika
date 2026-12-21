package team

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func ops(t *testing.T, s string) []any {
	t.Helper()
	v, err := jsonv.Parse([]byte(s))
	if err != nil {
		t.Fatal(err)
	}
	return v.([]any)
}

func linked(t *testing.T) (*instance, *instance) {
	a, b := newInstance(t, "ana"), newInstance(t, "bruno")
	call(t, b, map[string]any{"t": "peer.add", "addr": a.team.Sidecar().Addr})
	call(t, a, map[string]any{"t": "peer.add", "addr": b.team.Sidecar().Addr})
	eventually(t, "connected", func() bool { s, _ := peerState(t, a); return s == "direct" })
	return a, b
}

func sameSynced(a, b *instance) bool { return synced(a.store.Doc()) == synced(b.store.Doc()) }

func TestWorkspaceSyncsBetweenTwoInstances(t *testing.T) {
	a, b := linked(t)
	if _, err := a.store.Apply(ops(t, base), "agent:claude-code", "base"); err != nil {
		t.Fatal(err)
	}
	if err := a.team.Share(""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives the shared workspace", func() bool { return sameSynced(a, b) })
	if core.GetNode(b.store.Doc(), core.CopyID("inst", "label")) == nil {
		t.Fatal("instance copy missing on B")
	}
	if b.store.Doc().Obj("nodes").Obj("c1").Str("d") == "" {
		t.Fatal("connector not routed on B")
	}
	if b.store.CanUndo() {
		t.Fatal("a remote change entered B's undo stack")
	}

	if _, err := b.store.ApplyBatch(ops(t, `[{"op":"update","id":"r1","props":{"fill":"#00ff00"}}]`), "agent:codex", "pintar", "lote"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.store.ApplyBatch(ops(t, `[{"op":"update","id":"t1","props":{"text":"Olá"}}]`), "agent:codex", "texto", "lote"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "A gets B's batch", func() bool {
		d := a.store.Doc().Obj("nodes")
		return d.Obj("r1").Str("fill") == "#00ff00" && d.Obj("t1").Str("text") == "Olá"
	})
	if ok, err := b.store.Undo("user"); err != nil || !ok {
		t.Fatalf("undo on B: %v %v", ok, err)
	}
	eventually(t, "A gets B's undo", func() bool {
		d := a.store.Doc().Obj("nodes")
		return d.Obj("r1").Str("fill") == "#f00" && d.Obj("t1").Str("text") == "Oi"
	})

	if _, err := a.store.Apply(ops(t, `[{"op":"update","id":"r1","props":{"fill":"#abcdef"}}]`), "user", "a"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.store.Apply(ops(t, `[{"op":"update","id":"r1","props":{"name":"Card"}}]`), "user", "b"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "concurrent edits converge", func() bool {
		r := a.store.Doc().Obj("nodes").Obj("r1")
		return sameSynced(a, b) && r.Str("fill") == "#abcdef" && r.Str("name") == "Card"
	})

	if _, err := b.store.Apply(ops(t, `[{"op":"move","id":"e1","parentId":null},{"op":"delete","id":"f2"}]`), "user", "estrutura"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "structure converges", func() bool {
		return sameSynced(a, b) && core.GetNode(a.store.Doc(), "f2") == nil && core.GetNode(a.store.Doc(), "e1") != nil
	})
}

func TestPinsReplicateBetweenTwoInstances(t *testing.T) {
	a, b := linked(t)
	if err := a.team.Share(""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B shares the workspace", func() bool {
		_, err := b.store.WorkspaceDocument(a.store.DocID())
		return err == nil
	})
	pin, err := a.store.CreatePin("", server.NewPin{Region: server.PinRegion{X: 1, Y: 2, Width: 30, Height: 10}, Text: "Aumente o título"}, "user")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives the pin", func() bool {
		pins, err := b.store.ListPins(server.PinFilter{Status: "all"})
		return err == nil && len(pins) == 1 && pins[0].Text == "Aumente o título" && pins[0].ID == pin.ID
	})
	if _, err := b.store.ReplyPin(pin.ID, "user", "Pode ser semibold?"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "A receives the reply", func() bool {
		got, err := a.store.GetPin(pin.ID)
		return err == nil && len(got.Replies) == 1 && got.Replies[0].Text == "Pode ser semibold?"
	})
	if _, err := a.store.ResolvePin(pin.ID, "agent:claude-code", "Título em 32px"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives the resolve as a reply", func() bool {
		pins, err := b.store.ListPins(server.PinFilter{Status: "resolved"})
		if err != nil || len(pins) != 1 || pins[0].Status != "resolved" {
			return false
		}
		if len(pins[0].Replies) != 2 {
			return false
		}
		return pins[0].Replies[1].Author == "agent:claude-code" && pins[0].Replies[1].Text == "Título em 32px"
	})
	note, err := a.store.CreatePin("", server.NewPin{Region: server.PinRegion{Width: 10, Height: 10}, Text: "Revise o rodapé", To: "person:b"}, "user")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives who the comment is for", func() bool {
		got, err := b.store.GetPin(note.ID)
		return err == nil && got.To == "person:b"
	})
	if _, err := b.store.SetPinTo(note.ID, "agent:claude-code"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "A receives the new recipient", func() bool {
		got, err := a.store.GetPin(note.ID)
		return err == nil && got.To == "agent:claude-code"
	})

	// External references (image blob + labeled http link) replicate over Loro between peers
	img := image.NewRGBA(image.Rect(0, 0, 12, 10))
	img.Set(0, 0, color.RGBA{R: 196, G: 50, B: 31, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	imgBytes := buf.Bytes()
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(imgBytes)
	refPin, err := a.store.CreatePin("", server.NewPin{
		Region: server.PinRegion{X: 5, Y: 5, Width: 40, Height: 20},
		Text:   "Seguir o exemplo anexado",
		References: []server.NewPinReference{
			{Kind: "image", Name: "exemplo.png", DataURL: dataURL},
			{Kind: "link", URL: "https://w3.org/WAI/WCAG22", Label: "WCAG 2.2"},
		},
	}, "user")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives pin references and image blob", func() bool {
		got, err := b.store.GetPin(refPin.ID)
		if err != nil || len(got.References) != 2 {
			return false
		}
		if got.References[0].Kind != "image" || got.References[0].Name != "exemplo.png" || got.References[0].Width != 12 {
			return false
		}
		if got.References[1].Kind != "link" || got.References[1].Label != "WCAG 2.2" || got.References[1].URL != "https://w3.org/WAI/WCAG22" {
			return false
		}
		blob, mime, err := b.store.GetPinRefImage(got.References[0].ID)
		return err == nil && mime == "image/png" && bytes.Equal(blob, imgBytes)
	})
}

func TestSharedWorkspaceIsCreatedOnThePeer(t *testing.T) {
	a, b := linked(t)
	info, err := a.store.CreateWorkspace("Landing", "user")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.OpenWorkspace(info.ID, "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.Apply(ops(t, `[{"op":"create","node":{"type":"frame","id":"hero","width":100,"height":50}}]`), "user", "hero"); err != nil {
		t.Fatal(err)
	}
	if err := a.team.Share(info.ID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the workspace appears on B", func() bool {
		doc, err := b.store.WorkspaceDocument(info.ID)
		return err == nil && doc.Str("name") == "Landing" && core.GetNode(doc, "hero") != nil
	})
	if _, err := b.store.OpenWorkspace(info.ID, "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.store.Apply(ops(t, `[{"op":"update","id":"hero","props":{"fill":"#ff0000"}}]`), "user", "fill"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "A follows B's edit", func() bool {
		return a.store.Doc().Obj("nodes").Obj("hero").Str("fill") == "#ff0000"
	})
}

func TestSpritePerTileConcurrentSyncBetweenTwoInstances(t *testing.T) {
	a, b := linked(t)
	if _, err := a.store.Apply(ops(t, `[
		{"op":"create","node":{"type":"sprite","id":"sp","name":"Knight","gridWidth":32,"gridHeight":16,
		 "palette":[{"color":"#00000000"},{"color":"#ff0000"},{"color":"#0000ff"}],"frames":[{"duration":100},{"duration":100}],
		 "children":[{"type":"sprite_layer","id":"l0","name":"Body"}]}}]`), "user", "sprite"); err != nil {
		t.Fatal(err)
	}
	if err := a.team.Share(""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B receives sprite and layer", func() bool {
		return sameSynced(a, b) && core.GetNode(b.store.Doc(), "l0") != nil
	})

	// Peer A paints in tile (0,0) at (2,3) and Peer B concurrently paints in tile (1,0) at (20,5) on the SAME layer and frame 0.
	if _, err := a.store.Apply(ops(t, `[{"op":"paint","id":"l0","frame":0,"runs":[{"x":2,"y":3,"values":[1]}]}]`), "user", "paint-a"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.store.Apply(ops(t, `[{"op":"paint","id":"l0","frame":0,"runs":[{"x":20,"y":5,"values":[2]}]}]`), "user", "paint-b"); err != nil {
		t.Fatal(err)
	}

	hasBothPixels := func(doc *core.Document) bool {
		r, err := core.SpriteRaster(doc, "sp", 0)
		if err != nil {
			return false
		}
		offA := (3*32 + 2) * 4
		offB := (5*32 + 20) * 4
		return r.Data[offA] == 255 && r.Data[offA+2] == 0 && r.Data[offA+3] == 255 &&
			r.Data[offB] == 0 && r.Data[offB+2] == 255 && r.Data[offB+3] == 255
	}

	eventually(t, "both peers merge concurrent tiles and converge", func() bool {
		return sameSynced(a, b) && hasBothPixels(a.store.Doc()) && hasBothPixels(b.store.Doc())
	})
}
