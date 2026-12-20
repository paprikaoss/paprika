package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"path"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	MaxPinSnapshotBytes  = 2 << 20
	PinSnapshotMaxSide   = 480
	PinSnapshotPadding   = 24.0
	PinSnapshotPointSize = 160.0
	pinSnapshotMaxRootPx = 2400.0
	pinSnapshotTimeout   = 3 * time.Second
)

type PinSnapshot struct {
	URL    string `json:"url"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Size   int    `json:"size"`
}

type RelatedPinSummary struct {
	ID     string `json:"id"`
	N      int    `json:"n"`
	Status string `json:"status"`
	Text   string `json:"text"`
}

func pinSnapshotURL(pinID string) string {
	return "/api/pins/" + path.Clean(pinID) + "/snapshot"
}

func marshalPinSnapshot(s *PinSnapshot) string {
	if s == nil {
		return ""
	}
	b, _ := json.Marshal(s)
	return string(b)
}

func (s *Store) validateRelatedPin(docID, selfID, relatedID string) (string, error) {
	id := strings.TrimSpace(relatedID)
	if id == "" {
		return "", nil
	}
	if selfID != "" && id == selfID {
		return "", fmt.Errorf("%w: pin cannot relate to itself", ErrPinInput)
	}
	var targetDoc, status string
	err := s.db.QueryRow(`SELECT doc_id, status FROM pins WHERE id = ?`, id).Scan(&targetDoc, &status)
	if errors.Is(err, sql.ErrNoRows) || status == PinDeleted {
		return "", fmt.Errorf("%w: relatedPinId %q does not exist", ErrPinInput, id)
	}
	if err != nil {
		return "", err
	}
	if targetDoc != docID {
		return "", fmt.Errorf("%w: relatedPinId %q belongs to another workspace", ErrPinInput, id)
	}
	return id, nil
}

func (s *Store) attachRelated(pins []Pin) {
	if len(pins) == 0 {
		return
	}
	seen := map[string]*RelatedPinSummary{}
	for _, p := range pins {
		if p.RelatedPinID == "" {
			continue
		}
		if _, ok := seen[p.RelatedPinID]; ok {
			continue
		}
		var sum RelatedPinSummary
		var targetDoc string
		err := s.db.QueryRow(`SELECT id, doc_id, n, status, text FROM pins WHERE id = ?`, p.RelatedPinID).
			Scan(&sum.ID, &targetDoc, &sum.N, &sum.Status, &sum.Text)
		if err != nil || targetDoc != p.WorkspaceID {
			seen[p.RelatedPinID] = nil
			continue
		}
		cp := sum
		seen[p.RelatedPinID] = &cp
	}
	for i := range pins {
		if pins[i].RelatedPinID == "" {
			continue
		}
		if sum := seen[pins[i].RelatedPinID]; sum != nil {
			cp := *sum
			pins[i].RelatedPin = &cp
		}
	}
}

func (s *Store) StorePinSnapshot(pinID string, data []byte) (PinSnapshot, error) {
	if len(data) == 0 {
		return PinSnapshot{}, fmt.Errorf("%w: empty snapshot", ErrPinInput)
	}
	if len(data) > MaxPinSnapshotBytes {
		return PinSnapshot{}, fmt.Errorf("%w: snapshot exceeds %d bytes", ErrPinInput, MaxPinSnapshotBytes)
	}
	info, err := sniffRaster(data)
	if err != nil {
		return PinSnapshot{}, ErrPinRefUnsupported
	}
	if _, ok := allowedPinRefMIME(info.mime); !ok {
		return PinSnapshot{}, ErrPinRefUnsupported
	}
	var docID, status string
	err = s.db.QueryRow(`SELECT doc_id, status FROM pins WHERE id = ?`, pinID).Scan(&docID, &status)
	if errors.Is(err, sql.ErrNoRows) || status == PinDeleted {
		return PinSnapshot{}, ErrNoPin
	}
	if err != nil {
		return PinSnapshot{}, err
	}
	snap := PinSnapshot{
		URL:    pinSnapshotURL(pinID),
		Width:  info.width,
		Height: info.height,
		Size:   len(data),
	}
	now := time.Now().UnixMilli()
	_, err = s.db.Exec(`INSERT INTO pin_snapshots(pin_id, doc_id, mime, width, height, size, data, created_at)
		VALUES(?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(pin_id) DO UPDATE SET mime = excluded.mime, width = excluded.width, height = excluded.height, size = excluded.size, data = excluded.data, created_at = excluded.created_at`,
		pinID, docID, info.mime, info.width, info.height, len(data), data, now)
	if err != nil {
		return PinSnapshot{}, err
	}
	_, err = s.db.Exec(`UPDATE pins SET snapshot = ? WHERE id = ?`, marshalPinSnapshot(&snap), pinID)
	if err != nil {
		return PinSnapshot{}, err
	}
	return snap, nil
}

func (s *Store) GetPinSnapshot(pinID string) ([]byte, string, error) {
	var data []byte
	var mime string
	err := s.db.QueryRow(`SELECT ps.data, ps.mime FROM pin_snapshots ps JOIN pins p ON p.id = ps.pin_id WHERE ps.pin_id = ? AND p.status != 'deleted'`, pinID).
		Scan(&data, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNoPin
	}
	if err != nil {
		return nil, "", err
	}
	return data, mime, nil
}

func pinSnapshotTargetRoot(doc *core.Document, pin Pin) (string, core.Bounds, bool) {
	if doc == nil {
		return "", core.Bounds{}, false
	}
	if pin.NodeID != "" && core.GetNode(doc, pin.NodeID) != nil {
		cur := pin.NodeID
		for {
			n := core.GetNode(doc, cur)
			if n == nil {
				break
			}
			pid := n.Str("parentId")
			if pid == "" {
				if rb, err := core.RootBounds(doc, cur); err == nil && rb.Width > 0 && rb.Height > 0 {
					return cur, rb, true
				}
				break
			}
			p := core.GetNode(doc, pid)
			if p != nil && p.Str("type") == "page" {
				if rb, err := core.RootBounds(doc, cur); err == nil && rb.Width > 0 && rb.Height > 0 {
					return cur, rb, true
				}
				break
			}
			cur = pid
		}
	}
	if pin.PageID != "" {
		if rb, err := core.RootBounds(doc, pin.PageID); err == nil && rb.Width > 0 && rb.Height > 0 {
			return pin.PageID, rb, true
		}
	}
	cb := core.CanvasBounds(doc, "")
	if cb.Width > 0 && cb.Height > 0 {
		return "", cb, true
	}
	return "", core.Bounds{}, false
}

// CapturePinSnapshot renders a compact PNG of the pin's region at creation time so agents keep visual context even after a redraw.
func (s *Store) CapturePinSnapshot(ctx context.Context, shot Screenshotter, pin Pin) (PinSnapshot, error) {
	if shot == nil {
		return PinSnapshot{}, errors.New("renderer unavailable")
	}
	head, err := s.ReadWorkspace(pin.WorkspaceID)
	if err != nil {
		return PinSnapshot{}, err
	}
	rootID, rootBounds, ok := pinSnapshotTargetRoot(head.Doc, pin)
	if !ok {
		return PinSnapshot{}, errors.New("document has no painted bounds")
	}
	rx, ry, rw, rh := pin.Region.X, pin.Region.Y, pin.Region.Width, pin.Region.Height
	if rw <= 0 || rh <= 0 {
		if pin.NodeID != "" {
			if a, found := core.AnchorOf(head.Doc, pin.NodeID); found && a.Width > 0 && a.Height > 0 {
				rx, ry, rw, rh = a.X, a.Y, a.Width, a.Height
			}
		}
		if rw <= 0 || rh <= 0 {
			rx -= PinSnapshotPointSize / 2
			ry -= PinSnapshotPointSize / 2
			rw = PinSnapshotPointSize
			rh = PinSnapshotPointSize
		}
	}
	x0 := math.Max(0, rx-PinSnapshotPadding-rootBounds.X)
	y0 := math.Max(0, ry-PinSnapshotPadding-rootBounds.Y)
	x1 := math.Min(rootBounds.Width, rx+rw+PinSnapshotPadding-rootBounds.X)
	y1 := math.Min(rootBounds.Height, ry+rh+PinSnapshotPadding-rootBounds.Y)
	if x1-x0 <= 1 || y1-y0 <= 1 {
		x0, y0, x1, y1 = 0, 0, rootBounds.Width, rootBounds.Height
	}
	cw, ch := x1-x0, y1-y0
	scale := 1.0
	if longest := math.Max(cw, ch); longest > PinSnapshotMaxSide {
		scale = PinSnapshotMaxSide / longest
	}
	if rootLongest := math.Max(rootBounds.Width, rootBounds.Height); rootLongest*scale > pinSnapshotMaxRootPx {
		scale = pinSnapshotMaxRootPx / rootLongest
	}
	if scale < 0.1 {
		scale = 0.1
	}
	capCtx, cancel := context.WithTimeout(ctx, pinSnapshotTimeout)
	defer cancel()
	raw, w, h, err := shot.ScreenshotMode(capCtx, head.Doc, rootID, scale, "")
	if err != nil {
		return PinSnapshot{}, err
	}
	fw, fh := frameSize(head.Doc, rootID, w, h, scale)
	region := Region{X: x0, Y: y0, W: cw, H: ch}
	cropped, _, _, _, _, err := annotateShot(raw, fw, fh, float64(w)/fw, &region, nil)
	if err != nil {
		return PinSnapshot{}, err
	}
	return s.StorePinSnapshot(pin.ID, cropped)
}
