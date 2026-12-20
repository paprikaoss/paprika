package server

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path"
	"strings"
	"time"
	"unicode"

	"github.com/paprikaoss/paprika/server/internal/core"
)

var (
	ErrPinRefUnsupported = errors.New("unsupported image format: expected PNG, JPEG, WebP or GIF")
	ErrPinRefTooLarge    = fmt.Errorf("image exceeds %d bytes", MaxPinRefImageBytes)
)

func allowedPinRefMIME(mime string) (string, bool) {
	switch mime {
	case "image/png":
		return "png", true
	case "image/jpeg":
		return "jpg", true
	case "image/webp":
		return "webp", true
	case "image/gif":
		return "gif", true
	default:
		return "", false
	}
}

func sanitizePinRefName(name, fallbackExt string) string {
	name = strings.TrimSpace(name)
	name = strings.ReplaceAll(name, "\\", "/")
	if idx := strings.LastIndex(name, "/"); idx >= 0 {
		name = name[idx+1:]
	}
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." {
		return "reference." + fallbackExt
	}
	runes := []rune(name)
	if len(runes) > MaxPinRefName {
		name = string(runes[:MaxPinRefName])
	}
	return name
}

func validatePinRefLink(rawURL, label string) (string, string, error) {
	u := strings.TrimSpace(rawURL)
	if u == "" {
		return "", "", fmt.Errorf("%w: link reference requires url", ErrPinInput)
	}
	if len([]rune(u)) > MaxPinRefURL {
		return "", "", fmt.Errorf("%w: link url is longer than %d characters", ErrPinInput, MaxPinRefURL)
	}
	parsed, err := url.Parse(u)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || strings.TrimSpace(parsed.Host) == "" {
		return "", "", fmt.Errorf("%w: link url must use http:// or https://", ErrPinInput)
	}
	lbl := strings.TrimSpace(label)
	if len([]rune(lbl)) > MaxPinRefLabel {
		return "", "", fmt.Errorf("%w: reference label is longer than %d characters", ErrPinInput, MaxPinRefLabel)
	}
	return u, lbl, nil
}

func decodePinRefDataURL(src string) ([]byte, error) {
	if !strings.HasPrefix(src, "data:") {
		return nil, fmt.Errorf("%w: image dataUrl must be a base64 data URL", ErrPinInput)
	}
	comma := strings.IndexByte(src, ',')
	if comma < 0 {
		return nil, fmt.Errorf("%w: malformed image dataUrl", ErrPinInput)
	}
	meta := src[5:comma]
	if !strings.HasSuffix(meta, ";base64") {
		return nil, fmt.Errorf("%w: image dataUrl must be base64-encoded", ErrPinInput)
	}
	raw, err := base64.StdEncoding.DecodeString(src[comma+1:])
	if err != nil {
		return nil, fmt.Errorf("%w: invalid base64 image data", ErrPinInput)
	}
	return raw, nil
}

func pinRefURL(id string) string {
	return "/api/pin-references/" + path.Clean(id)
}

func marshalPinRefs(refs []PinReference) string {
	if len(refs) == 0 {
		return "[]"
	}
	b, _ := json.Marshal(refs)
	return string(b)
}

func (s *Store) StorePinRefImage(workspaceID, name string, data []byte, actor string) (PinReference, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return PinReference{}, err
	}
	if err := s.checkWrite(docID, actor, true); err != nil {
		return PinReference{}, err
	}
	if len(data) == 0 {
		return PinReference{}, fmt.Errorf("%w: empty image", ErrPinInput)
	}
	if len(data) > MaxPinRefImageBytes {
		return PinReference{}, ErrPinRefTooLarge
	}
	info, err := sniffRaster(data)
	if err != nil {
		return PinReference{}, ErrPinRefUnsupported
	}
	ext, ok := allowedPinRefMIME(info.mime)
	if !ok {
		return PinReference{}, ErrPinRefUnsupported
	}
	id := core.NewID()
	cleanName := sanitizePinRefName(name, ext)
	now := time.Now().UnixMilli()
	_, err = s.db.Exec(`INSERT INTO pin_ref_blobs(id, doc_id, mime, width, height, size, data, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
		id, docID, info.mime, info.width, info.height, len(data), data, now)
	if err != nil {
		return PinReference{}, err
	}
	return PinReference{
		ID:     id,
		Kind:   "image",
		Name:   cleanName,
		URL:    pinRefURL(id),
		MIME:   info.mime,
		Width:  info.width,
		Height: info.height,
		Size:   len(data),
	}, nil
}

func (s *Store) GetPinRefImage(id string) ([]byte, string, error) {
	var data []byte
	var mime string
	err := s.db.QueryRow(`SELECT data, mime FROM pin_ref_blobs WHERE id = ?`, id).Scan(&data, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNoPin
	}
	if err != nil {
		return nil, "", err
	}
	return data, mime, nil
}

func (s *Store) resolveNewPinRefs(docID string, in []NewPinReference, actor string) ([]PinReference, error) {
	if len(in) == 0 {
		return nil, nil
	}
	if len(in) > MaxPinReferences {
		return nil, fmt.Errorf("%w: at most %d references per pin", ErrPinInput, MaxPinReferences)
	}
	out := make([]PinReference, 0, len(in))
	seen := map[string]bool{}
	for _, r := range in {
		switch r.Kind {
		case "link":
			u, lbl, err := validatePinRefLink(r.URL, r.Label)
			if err != nil {
				return nil, err
			}
			out = append(out, PinReference{
				ID:    core.NewID(),
				Kind:  "link",
				URL:   u,
				Label: lbl,
			})
		case "image":
			if r.DataURL != "" {
				raw, err := decodePinRefDataURL(r.DataURL)
				if err != nil {
					return nil, err
				}
				ref, err := s.StorePinRefImage(docID, r.Name, raw, actor)
				if err != nil {
					if errors.Is(err, ErrPinRefUnsupported) || errors.Is(err, ErrPinRefTooLarge) {
						return nil, fmt.Errorf("%w: %w", ErrPinInput, err)
					}
					return nil, err
				}
				seen[ref.ID] = true
				out = append(out, ref)
				continue
			}
			id := strings.TrimSpace(r.ID)
			if id == "" || seen[id] {
				return nil, fmt.Errorf("%w: image reference requires an uploaded id or dataUrl", ErrPinInput)
			}
			var mime string
			var width, height, size int
			err := s.db.QueryRow(`SELECT mime, width, height, size FROM pin_ref_blobs WHERE id = ? AND doc_id = ?`, id, docID).
				Scan(&mime, &width, &height, &size)
			if errors.Is(err, sql.ErrNoRows) {
				return nil, fmt.Errorf("%w: image reference %q not found in this workspace", ErrPinInput, id)
			}
			if err != nil {
				return nil, err
			}
			ext, ok := allowedPinRefMIME(mime)
			if !ok {
				return nil, fmt.Errorf("%w: %w", ErrPinInput, ErrPinRefUnsupported)
			}
			seen[id] = true
			out = append(out, PinReference{
				ID:     id,
				Kind:   "image",
				Name:   sanitizePinRefName(r.Name, ext),
				URL:    pinRefURL(id),
				MIME:   mime,
				Width:  width,
				Height: height,
				Size:   size,
			})
		default:
			return nil, fmt.Errorf("%w: reference kind must be image or link", ErrPinInput)
		}
	}
	return out, nil
}

type pinSyncWire struct {
	N            int                `json:"n"`
	PageID       string             `json:"pageId"`
	NodeID       string             `json:"nodeId"`
	RelatedPinID string             `json:"relatedPinId,omitempty"`
	Region       PinRegion          `json:"region"`
	Text         string             `json:"text"`
	Author       string             `json:"author"`
	To           string             `json:"to,omitempty"`
	Status       string             `json:"status"`
	ClaimedBy    string             `json:"claimedBy"`
	Reply        string             `json:"reply"`
	ResolvedBy   string             `json:"resolvedBy"`
	References   []PinSyncReference `json:"references,omitempty"`
	CreatedAt    int64              `json:"createdAt"`
	UpdatedAt    int64              `json:"updatedAt"`
}

// PinSyncPayload encodes a pin for Loro team sync, attaching base64 bytes for image references so peers can serve them locally.
func (s *Store) PinSyncPayload(p Pin) string {
	var syncRefs []PinSyncReference
	if len(p.References) > 0 {
		syncRefs = make([]PinSyncReference, 0, len(p.References))
		for _, r := range p.References {
			sr := PinSyncReference{PinReference: r}
			if r.Kind == "image" && r.ID != "" {
				if data, _, err := s.GetPinRefImage(r.ID); err == nil && len(data) > 0 && len(data) <= MaxPinRefImageBytes {
					sr.Data = base64.StdEncoding.EncodeToString(data)
				}
			}
			syncRefs = append(syncRefs, sr)
		}
	}
	b, _ := json.Marshal(pinSyncWire{
		N: p.N, PageID: p.PageID, NodeID: p.NodeID, RelatedPinID: p.RelatedPinID, Region: p.Region, Text: p.Text,
		Author: p.Author, To: p.To, Status: p.Status, ClaimedBy: p.ClaimedBy, Reply: p.Reply,
		ResolvedBy: p.ResolvedBy, References: syncRefs, CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt,
	})
	return string(b)
}

// ApplySyncedPinRefs validates and stores remote pin references (including any synced image blobs) for docID.
func (s *Store) ApplySyncedPinRefs(docID string, in []PinSyncReference) []PinReference {
	if len(in) == 0 {
		return nil
	}
	if len(in) > MaxPinReferences {
		in = in[:MaxPinReferences]
	}
	out := make([]PinReference, 0, len(in))
	for _, r := range in {
		switch r.Kind {
		case "link":
			u, lbl, err := validatePinRefLink(r.URL, r.Label)
			if err != nil {
				continue
			}
			id := strings.TrimSpace(r.ID)
			if id == "" {
				id = core.NewID()
			}
			out = append(out, PinReference{ID: id, Kind: "link", URL: u, Label: lbl})
		case "image":
			id := strings.TrimSpace(r.ID)
			if id == "" || strings.ContainsAny(id, "/\\") {
				continue
			}
			ref := PinReference{
				ID:     id,
				Kind:   "image",
				Name:   r.Name,
				URL:    pinRefURL(id),
				MIME:   r.MIME,
				Width:  r.Width,
				Height: r.Height,
				Size:   r.Size,
			}
			if r.Data != "" {
				raw, err := base64.StdEncoding.DecodeString(r.Data)
				if err == nil && len(raw) > 0 && len(raw) <= MaxPinRefImageBytes {
					if info, err := sniffRaster(raw); err == nil {
						if ext, ok := allowedPinRefMIME(info.mime); ok {
							ref.Name = sanitizePinRefName(r.Name, ext)
							ref.MIME = info.mime
							ref.Width = info.width
							ref.Height = info.height
							ref.Size = len(raw)
							_, _ = s.db.Exec(`INSERT INTO pin_ref_blobs(id, doc_id, mime, width, height, size, data, created_at)
								VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
								id, docID, info.mime, info.width, info.height, len(raw), raw, time.Now().UnixMilli())
						}
					}
				}
			}
			if ext, ok := allowedPinRefMIME(ref.MIME); ok {
				ref.Name = sanitizePinRefName(ref.Name, ext)
				out = append(out, ref)
			}
		}
	}
	return out
}
