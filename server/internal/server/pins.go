package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	PinOpen     = "open"
	PinClaimed  = "claimed"
	PinResolved = "resolved"
	PinDeleted  = "deleted"
)

const (
	MaxPinText          = 2000
	MaxPinReply         = 2000
	MaxPinReferences    = 6
	MaxPinRefImageBytes = 5 << 20
	MaxPinRefURL        = 2048
	MaxPinRefLabel      = 160
	MaxPinRefName       = 160
)

type PinReference struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"` // "image" | "link"
	Name   string `json:"name,omitempty"`
	URL    string `json:"url"`
	Label  string `json:"label,omitempty"`
	MIME   string `json:"mime,omitempty"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
	Size   int    `json:"size,omitempty"`
}

// PinSyncReference extends PinReference with base64-encoded image bytes used only inside Loro team sync payloads.
type PinSyncReference struct {
	PinReference
	Data string `json:"data,omitempty"`
}

type NewPinReference struct {
	ID      string
	Kind    string
	Name    string
	URL     string
	Label   string
	DataURL string
}

type PinReply struct {
	ID        string `json:"id"`
	Author    string `json:"author"`
	Text      string `json:"text"`
	CreatedAt int64  `json:"createdAt"`
}

type PinRegion struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

type Pin struct {
	ID           string             `json:"id"`
	N            int                `json:"n"`
	WorkspaceID  string             `json:"workspaceId"`
	PageID       string             `json:"pageId,omitempty"`
	NodeID       string             `json:"nodeId,omitempty"`
	NodeName     string             `json:"nodeName,omitempty"`
	NodeMissing  bool               `json:"nodeMissing,omitempty"`
	RelatedPinID string             `json:"relatedPinId,omitempty"`
	RelatedPin   *RelatedPinSummary `json:"relatedPin,omitempty"`
	Snapshot     *PinSnapshot       `json:"snapshot,omitempty"`
	Region       PinRegion          `json:"region"`
	Text         string             `json:"text"`
	Author       string             `json:"author"`
	To           string             `json:"to"`
	Status       string             `json:"status"`
	ClaimedBy    string             `json:"claimedBy,omitempty"`
	Reply        string             `json:"reply,omitempty"`
	Replies      []PinReply         `json:"replies,omitempty"`
	References   []PinReference     `json:"references,omitempty"`
	ResolvedBy   string             `json:"resolvedBy,omitempty"`
	CreatedAt    int64              `json:"createdAt"`
	UpdatedAt    int64              `json:"updatedAt"`
	Rev          int64              `json:"rev"`
}

var (
	ErrNoPin        = errors.New("pin not found")
	ErrPinClaimed   = errors.New("pin claimed by another agent")
	ErrPinResolved  = errors.New("pin already resolved")
	ErrPinInput     = errors.New("invalid pin")
	ErrPinForPeople = errors.New("pin is a comment for people")
	ErrPinForAgent  = errors.New("pin is for another agent")
)

const (
	PinToAnyAgent = ""
	PinToPeople   = "people"
)

func IsAgentPin(to string) bool { return to == PinToAnyAgent || strings.HasPrefix(to, "agent:") }

func ValidPinTo(to string) error {
	switch {
	case to == PinToAnyAgent, to == PinToPeople:
		return nil
	case strings.HasPrefix(to, "agent:") && strings.TrimSpace(strings.TrimPrefix(to, "agent:")) != "",
		strings.HasPrefix(to, "person:") && strings.TrimSpace(strings.TrimPrefix(to, "person:")) != "":
		if len([]rune(to)) > 200 {
			return fmt.Errorf("%w: to is longer than 200 characters", ErrPinInput)
		}
		return nil
	}
	return fmt.Errorf(`%w: to must be "" (any agent), "agent:<name>", "people" or "person:<id>"`, ErrPinInput)
}

func agentMayWork(p Pin, actor string) error {
	if !strings.HasPrefix(actor, "agent:") {
		return nil
	}
	if !IsAgentPin(p.To) {
		return ErrPinForPeople
	}
	if p.To != PinToAnyAgent && p.To != actor {
		return fmt.Errorf("%w (%s)", ErrPinForAgent, p.To)
	}
	return nil
}

type NewPin struct {
	PageID          string
	NodeID          string
	RelatedPinID    string
	SnapshotDataURL string
	Region          PinRegion
	Text            string
	To              string
	References      []NewPinReference
}

func scanPin(row interface{ Scan(...any) error }) (Pin, error) {
	var p Pin
	var region, refs, snap string
	if err := row.Scan(&p.ID, &p.WorkspaceID, &p.N, &p.PageID, &p.NodeID, &region, &p.Text, &p.Author, &p.To, &p.Status,
		&p.ClaimedBy, &p.Reply, &p.ResolvedBy, &p.CreatedAt, &p.UpdatedAt, &p.Rev, &refs, &p.RelatedPinID, &snap); err != nil {
		return Pin{}, err
	}
	_ = json.Unmarshal([]byte(region), &p.Region)
	if refs != "" && refs != "[]" {
		var list []PinReference
		if json.Unmarshal([]byte(refs), &list) == nil && len(list) > 0 {
			p.References = list
		}
	}
	if snap != "" {
		var s PinSnapshot
		if json.Unmarshal([]byte(snap), &s) == nil && s.URL != "" {
			p.Snapshot = &s
		}
	}
	return p, nil
}

func (s *Store) resolveWorkspace(id string) (string, error) {
	if id == "" {
		return s.DocID(), nil
	}
	if _, err := s.workspaceInfo(id); err != nil {
		return "", err
	}
	return id, nil
}

func (s *Store) decoratePins(docID string, pins []Pin) {
	var doc *core.Document
	if head, err := s.ReadWorkspace(docID); err == nil {
		doc = head.Doc
	}
	for i := range pins {
		if pins[i].NodeID == "" || doc == nil {
			continue
		}
		if n := core.GetNode(doc, pins[i].NodeID); n != nil {
			pins[i].NodeName = n.Str("name")
		} else {
			pins[i].NodeMissing = true
		}
	}
}

func cleanText(s string) string { return strings.TrimSpace(s) }

func (s *Store) CreatePin(workspaceID string, in NewPin, author string) (Pin, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return Pin{}, err
	}
	if err := s.checkWrite(docID, author, true); err != nil {
		return Pin{}, err
	}
	text := cleanText(in.Text)
	if text == "" {
		return Pin{}, fmt.Errorf("%w: text cannot be blank", ErrPinInput)
	}
	if len([]rune(text)) > MaxPinText {
		return Pin{}, fmt.Errorf("%w: text is longer than %d characters", ErrPinInput, MaxPinText)
	}
	if err := ValidPinTo(in.To); err != nil {
		return Pin{}, err
	}
	if in.Region.Width < 0 || in.Region.Height < 0 {
		return Pin{}, fmt.Errorf("%w: region width and height cannot be negative", ErrPinInput)
	}
	relatedID, err := s.validateRelatedPin(docID, "", in.RelatedPinID)
	if err != nil {
		return Pin{}, err
	}
	var snapData []byte
	if strings.TrimSpace(in.SnapshotDataURL) != "" {
		raw, derr := decodePinRefDataURL(strings.TrimSpace(in.SnapshotDataURL))
		if derr != nil {
			return Pin{}, derr
		}
		if len(raw) == 0 || len(raw) > MaxPinSnapshotBytes {
			return Pin{}, fmt.Errorf("%w: snapshot must be between 1 and %d bytes", ErrPinInput, MaxPinSnapshotBytes)
		}
		info, serr := sniffRaster(raw)
		if serr != nil {
			return Pin{}, fmt.Errorf("%w: %w", ErrPinInput, ErrPinRefUnsupported)
		}
		if _, ok := allowedPinRefMIME(info.mime); !ok {
			return Pin{}, fmt.Errorf("%w: %w", ErrPinInput, ErrPinRefUnsupported)
		}
		snapData = raw
	}
	refs, err := s.resolveNewPinRefs(docID, in.References, author)
	if err != nil {
		return Pin{}, err
	}
	refsJSON := marshalPinRefs(refs)
	region, _ := json.Marshal(in.Region)
	now := time.Now().UnixMilli()
	id := core.NewID()
	_, err = s.db.Exec(`INSERT INTO pins(id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot) VALUES(?, ?,
		(SELECT COALESCE(MAX(n), 0) + 1 FROM pins WHERE doc_id = ?), ?, ?, ?, ?, ?, ?, 'open', '', '', '', ?, ?,
		(SELECT COALESCE(MAX(rev), 0) + 1 FROM pins), ?, ?, '')`,
		id, docID, docID, in.PageID, in.NodeID, string(region), text, author, in.To, now, now, refsJSON, relatedID)
	if err != nil {
		return Pin{}, err
	}
	if len(snapData) > 0 {
		if _, serr := s.StorePinSnapshot(id, snapData); serr != nil {
			return Pin{}, serr
		}
	}
	p, err := s.GetPin(id)
	if err == nil {
		s.notifyPins(docID)
	}
	return p, err
}

func (s *Store) GetPin(id string) (Pin, error) {
	p, err := scanPin(s.db.QueryRow(`SELECT id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot FROM pins WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Pin{}, ErrNoPin
	}
	if err != nil {
		return Pin{}, err
	}
	pins := []Pin{p}
	s.decoratePins(p.WorkspaceID, pins)
	s.attachReplies(pins)
	s.attachRelated(pins)
	return pins[0], nil
}

type PinFilter struct {
	WorkspaceID string
	Status      string
	PageID      string
	AfterRev    int64
	To          string
	Agent       string
}

const listPinsSQL = `SELECT id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot FROM pins
	WHERE doc_id = ? AND status IN (?, ?, ?) AND (? = '' OR page_id = ?) AND rev > ? AND (? = 'all'
	OR (? = 'agents' AND (recipient = '' OR (recipient LIKE 'agent:%' AND (? = '' OR recipient = ?))))
	OR (? = 'people' AND recipient != '' AND recipient NOT LIKE 'agent:%'))
	ORDER BY n`

const countOpenPinsSQL = `SELECT COUNT(*) FROM pins WHERE doc_id = ? AND status = 'open' AND (? = 'all'
	OR (? = 'agents' AND (recipient = '' OR (recipient LIKE 'agent:%' AND (? = '' OR recipient = ?))))
	OR (? = 'people' AND recipient != '' AND recipient NOT LIKE 'agent:%'))`

func pinToArgs(to, agent string) ([]any, error) {
	switch to {
	case "", "all":
		to = "all"
	case "agents", "people":
	default:
		return nil, fmt.Errorf("%w: to must be agents, people or all", ErrPinInput)
	}
	return []any{to, to, agent, agent, to}, nil
}

func (s *Store) ListPins(f PinFilter) ([]Pin, error) {
	docID, err := s.resolveWorkspace(f.WorkspaceID)
	if err != nil {
		return nil, err
	}
	var statuses [3]string
	switch f.Status {
	case "", PinOpen:
		statuses = [3]string{PinOpen, PinClaimed, PinClaimed}
	case PinClaimed, PinResolved:
		statuses = [3]string{f.Status, f.Status, f.Status}
	case "all":
		statuses = [3]string{PinOpen, PinClaimed, PinResolved}
	default:
		return nil, fmt.Errorf("%w: status must be open, claimed, resolved or all", ErrPinInput)
	}
	toArgs, err := pinToArgs(f.To, f.Agent)
	if err != nil {
		return nil, err
	}
	args := append([]any{docID, statuses[0], statuses[1], statuses[2], f.PageID, f.PageID, f.AfterRev}, toArgs...)
	rows, err := s.db.Query(listPinsSQL, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Pin{}
	for rows.Next() {
		p, err := scanPin(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.decoratePins(docID, out)
	s.attachReplies(out)
	s.attachRelated(out)
	return out, nil
}

func (s *Store) CountOpenPins(workspaceID, agent string) int {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return 0
	}
	toArgs, _ := pinToArgs("agents", agent)
	var n int
	if err := s.db.QueryRow(countOpenPinsSQL, append([]any{docID}, toArgs...)...).Scan(&n); err != nil {
		return 0
	}
	return n
}

func (s *Store) PinsRev() int64 {
	var rev int64
	_ = s.db.QueryRow(`SELECT COALESCE(MAX(rev), 0) FROM pins`).Scan(&rev)
	return rev
}

const (
	claimPinSQL   = `UPDATE pins SET status = 'claimed', claimed_by = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status = 'open'`
	resolvePinSQL = `UPDATE pins SET status = 'resolved', reply = ?, resolved_by = ?,
		claimed_by = CASE WHEN claimed_by = '' THEN ? ELSE claimed_by END, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins)
		WHERE id = ? AND status IN ('open', 'claimed')`
	resolveAnchorPinSQL = `UPDATE pins SET node_id = ?, page_id = ?, region = ?, status = 'resolved', reply = ?, resolved_by = ?,
		claimed_by = CASE WHEN claimed_by = '' THEN ? ELSE claimed_by END, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins)
		WHERE id = ? AND status IN ('open', 'claimed')`
	anchorPinSQL    = `UPDATE pins SET node_id = ?, page_id = ?, region = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status IN ('open', 'claimed')`
	reopenPinSQL    = `UPDATE pins SET status = 'open', claimed_by = '', updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status IN ('claimed', 'resolved')`
	replyPinSQL     = `UPDATE pins SET reply = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status != 'deleted'`
	recipientPinSQL = `UPDATE pins SET recipient = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status != 'deleted'`
	relatedPinSQL   = `UPDATE pins SET related_pin_id = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status != 'deleted'`
	editPinSQL      = `UPDATE pins SET text = ?, updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status IN ('open', 'claimed')`
	deletePinSQL    = `UPDATE pins SET status = 'deleted', updated_at = ?, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ? AND status IN ('open', 'claimed', 'resolved')`
)

func (s *Store) updatePin(id, actor, stmt string, args ...any) (Pin, error) {
	cur, err := s.GetPin(id)
	if err != nil {
		return Pin{}, err
	}
	if cur.Status == PinDeleted {
		return Pin{}, ErrNoPin
	}
	if err := s.checkWrite(cur.WorkspaceID, actor, true); err != nil {
		return Pin{}, err
	}
	res, err := s.db.Exec(stmt, append(args, time.Now().UnixMilli(), id)...)
	if err != nil {
		return Pin{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Pin{}, errors.New("pin changed meanwhile: read it again")
	}
	p, err := s.GetPin(id)
	if err == nil {
		s.notifyPins(p.WorkspaceID)
	}
	return p, err
}

func (s *Store) workablePin(id, actor string) (Pin, error) {
	cur, err := s.GetPin(id)
	if err != nil {
		return Pin{}, err
	}
	if cur.Status == PinDeleted {
		return Pin{}, ErrNoPin
	}
	if err := agentMayWork(cur, actor); err != nil {
		return Pin{}, err
	}
	if cur.Status == PinResolved {
		return Pin{}, ErrPinResolved
	}
	return cur, nil
}

func (s *Store) agentWorkablePin(id, actor string) (Pin, error) {
	cur, err := s.workablePin(id, actor)
	if err == nil && cur.Status == PinClaimed && cur.ClaimedBy != actor && strings.HasPrefix(actor, "agent:") {
		return Pin{}, fmt.Errorf("%w (%s)", ErrPinClaimed, cur.ClaimedBy)
	}
	return cur, err
}

func (s *Store) ClaimPin(id, actor string) (Pin, error) {
	cur, err := s.workablePin(id, actor)
	if err != nil {
		return Pin{}, err
	}
	if cur.Status == PinClaimed {
		if cur.ClaimedBy == actor {
			return cur, nil
		}
		return Pin{}, fmt.Errorf("%w (%s)", ErrPinClaimed, cur.ClaimedBy)
	}
	return s.updatePin(id, actor, claimPinSQL, actor)
}

func (s *Store) anchorArgs(workspaceID, nodeID string) ([]any, error) {
	head, err := s.ReadWorkspace(workspaceID)
	if err != nil {
		return nil, err
	}
	a, ok := core.AnchorOf(head.Doc, nodeID)
	if !ok {
		return nil, fmt.Errorf("%w: node %q does not exist in this workspace or is a page: call find_nodes for the current ids", ErrPinInput, nodeID)
	}
	region, _ := json.Marshal(PinRegion{X: a.X, Y: a.Y, Width: a.Width, Height: a.Height})
	return []any{nodeID, a.PageID, string(region)}, nil
}

func (s *Store) ReanchorPin(id, actor, nodeID string) (Pin, error) {
	if nodeID == "" {
		return Pin{}, fmt.Errorf("%w: nodeId cannot be blank", ErrPinInput)
	}
	cur, err := s.agentWorkablePin(id, actor)
	if err != nil {
		return Pin{}, err
	}
	args, err := s.anchorArgs(cur.WorkspaceID, nodeID)
	if err != nil {
		return Pin{}, err
	}
	return s.updatePin(id, actor, anchorPinSQL, args...)
}

func (s *Store) ResolvePin(id, actor, reply string) (Pin, error) {
	return s.ResolvePinAt(id, actor, reply, "")
}

func (s *Store) ResolvePinAt(id, actor, reply, nodeID string) (Pin, error) {
	reply = cleanText(reply)
	if reply == "" {
		return Pin{}, fmt.Errorf("%w: reply cannot be blank: say what was done", ErrPinInput)
	}
	if len([]rune(reply)) > MaxPinReply {
		return Pin{}, fmt.Errorf("%w: reply is longer than %d characters", ErrPinInput, MaxPinReply)
	}
	cur, err := s.agentWorkablePin(id, actor)
	if err != nil {
		return Pin{}, err
	}
	if err := s.checkWrite(cur.WorkspaceID, actor, true); err != nil {
		return Pin{}, err
	}
	stmt, args := resolvePinSQL, []any{reply, actor, actor}
	if nodeID != "" {
		anchor, err := s.anchorArgs(cur.WorkspaceID, nodeID)
		if err != nil {
			return Pin{}, err
		}
		stmt, args = resolveAnchorPinSQL, append(anchor, reply, actor, actor)
	}
	row, err := s.insertReply(id, actor, reply, time.Now().UnixMilli())
	if err != nil {
		return Pin{}, err
	}
	p, err := s.updatePin(id, actor, stmt, args...)
	if err != nil {
		_, _ = s.db.Exec(`DELETE FROM pin_replies WHERE id = ?`, row.ID)
		return Pin{}, err
	}
	return p, nil
}

func (s *Store) ReplyPin(id, actor, text string) (Pin, error) {
	text = cleanText(text)
	if text == "" {
		return Pin{}, fmt.Errorf("%w: reply cannot be blank", ErrPinInput)
	}
	if len([]rune(text)) > MaxPinReply {
		return Pin{}, fmt.Errorf("%w: reply is longer than %d characters", ErrPinInput, MaxPinReply)
	}
	cur, err := s.GetPin(id)
	if err != nil {
		return Pin{}, err
	}
	if cur.Status == PinDeleted {
		return Pin{}, ErrNoPin
	}
	if err := s.checkWrite(cur.WorkspaceID, actor, true); err != nil {
		return Pin{}, err
	}
	if _, err := s.insertReply(id, actor, text, time.Now().UnixMilli()); err != nil {
		return Pin{}, err
	}
	return s.updatePin(id, actor, replyPinSQL, text)
}

func (s *Store) ReopenPin(id string) (Pin, error) {
	return s.updatePin(id, "user", reopenPinSQL)
}

func (s *Store) EditPin(id, text string) (Pin, error) {
	text = cleanText(text)
	if text == "" {
		return Pin{}, fmt.Errorf("%w: text cannot be blank", ErrPinInput)
	}
	if len([]rune(text)) > MaxPinText {
		return Pin{}, fmt.Errorf("%w: text is longer than %d characters", ErrPinInput, MaxPinText)
	}
	return s.updatePin(id, "user", editPinSQL, text)
}

func (s *Store) SetPinTo(id, to string) (Pin, error) {
	if err := ValidPinTo(to); err != nil {
		return Pin{}, err
	}
	return s.updatePin(id, "user", recipientPinSQL, to)
}

func (s *Store) SetPinRelated(id, relatedPinID string) (Pin, error) {
	cur, err := s.GetPin(id)
	if err != nil {
		return Pin{}, err
	}
	if cur.Status == PinDeleted {
		return Pin{}, ErrNoPin
	}
	validated, err := s.validateRelatedPin(cur.WorkspaceID, id, relatedPinID)
	if err != nil {
		return Pin{}, err
	}
	return s.updatePin(id, "user", relatedPinSQL, validated)
}

func (s *Store) DeletePin(id string) (Pin, error) {
	return s.updatePin(id, "user", deletePinSQL)
}

func (s *Store) insertReply(pinID, author, text string, at int64) (PinReply, error) {
	row := PinReply{ID: core.NewID(), Author: author, Text: text, CreatedAt: at}
	_, err := s.db.Exec(`INSERT INTO pin_replies(id, pin_id, author, text, created_at) VALUES(?, ?, ?, ?, ?)`,
		row.ID, pinID, row.Author, row.Text, row.CreatedAt)
	if err != nil {
		return PinReply{}, err
	}
	return row, nil
}

func (s *Store) attachReplies(pins []Pin) {
	if len(pins) == 0 {
		return
	}
	by := map[string][]PinReply{}
	loadPinReplies := func(pinID string) ([]PinReply, bool) {
		rows, err := s.db.Query(`SELECT id, author, text, created_at FROM pin_replies WHERE pin_id = ? ORDER BY created_at, id`, pinID)
		if err != nil {
			return nil, false
		}
		defer rows.Close()
		var list []PinReply
		for rows.Next() {
			var r PinReply
			if err := rows.Scan(&r.ID, &r.Author, &r.Text, &r.CreatedAt); err != nil {
				return nil, false
			}
			list = append(list, r)
		}
		if rows.Err() != nil {
			return nil, false
		}
		return list, true
	}
	for _, p := range pins {
		list, ok := loadPinReplies(p.ID)
		if !ok {
			return
		}
		by[p.ID] = list
	}
	for i := range pins {
		rs := by[pins[i].ID]
		if len(rs) == 0 && pins[i].Reply != "" {
			author := pins[i].ResolvedBy
			if author == "" {
				author = "user"
			}
			rs = []PinReply{{ID: "legacy-" + pins[i].ID, Author: author, Text: pins[i].Reply, CreatedAt: pins[i].UpdatedAt}}
		}
		if len(rs) > 0 {
			pins[i].Replies = rs
		}
	}
}

type pinSyncHeader struct {
	N            int            `json:"n"`
	PageID       string         `json:"pageId"`
	NodeID       string         `json:"nodeId"`
	RelatedPinID string         `json:"relatedPinId,omitempty"`
	Region       PinRegion      `json:"region"`
	Text         string         `json:"text"`
	Author       string         `json:"author"`
	To           string         `json:"to,omitempty"`
	Status       string         `json:"status"`
	ClaimedBy    string         `json:"claimedBy"`
	Reply        string         `json:"reply"`
	ResolvedBy   string         `json:"resolvedBy"`
	References   []PinReference `json:"references,omitempty"`
	CreatedAt    int64          `json:"createdAt"`
	UpdatedAt    int64          `json:"updatedAt"`
}

func (p Pin) syncHeader() pinSyncHeader {
	return pinSyncHeader{p.N, p.PageID, p.NodeID, p.RelatedPinID, p.Region, p.Text, p.Author, p.To, p.Status, p.ClaimedBy, p.Reply, p.ResolvedBy, p.References, p.CreatedAt, p.UpdatedAt}
}

func (p Pin) HeaderJSON() string {
	b, _ := json.Marshal(p.syncHeader())
	return string(b)
}

func (r PinReply) SyncJSON(pinID string) string {
	b, _ := json.Marshal(struct {
		PinID     string `json:"pinId"`
		Author    string `json:"author"`
		Text      string `json:"text"`
		CreatedAt int64  `json:"createdAt"`
	}{pinID, r.Author, r.Text, r.CreatedAt})
	return string(b)
}

func (s *Store) ExportPins(docID string) ([]Pin, error) {
	rows, err := s.db.Query(`SELECT id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot FROM pins WHERE doc_id = ? ORDER BY n`, docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Pin{}
	for rows.Next() {
		p, err := scanPin(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.attachReplies(out)
	return out, nil
}

func (s *Store) PinSyncMaps(docID string) (pins, replies map[string]json.RawMessage) {
	pins = map[string]json.RawMessage{}
	replies = map[string]json.RawMessage{}
	list, err := s.ExportPins(docID)
	if err != nil {
		return pins, replies
	}
	for _, p := range list {
		pins[p.ID] = json.RawMessage(s.PinSyncPayload(p))
		for _, r := range p.Replies {
			replies[r.ID] = json.RawMessage(r.SyncJSON(p.ID))
		}
	}
	return pins, replies
}

func (s *Store) ApplySyncedPin(docID string, p Pin) error {
	if p.ID == "" || docID == "" {
		return fmt.Errorf("%w: missing id", ErrPinInput)
	}
	cur, err := scanPin(s.db.QueryRow(`SELECT id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot FROM pins WHERE id = ?`, p.ID))
	missing := errors.Is(err, sql.ErrNoRows)
	if err != nil && !missing {
		return err
	}
	if !missing && cur.WorkspaceID != docID {
		return nil
	}
	region, _ := json.Marshal(p.Region)
	refsJSON := marshalPinRefs(p.References)
	changed := missing || cur.HeaderJSON() != p.HeaderJSON()
	if missing {
		_, err = s.db.Exec(`INSERT INTO pins(id, doc_id, n, page_id, node_id, region, text, author, recipient, status, claimed_by, reply, resolved_by, created_at, updated_at, rev, refs, related_pin_id, snapshot)
			VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins), ?, ?, '')`,
			p.ID, docID, p.N, p.PageID, p.NodeID, string(region), p.Text, p.Author, p.To, p.Status, p.ClaimedBy, p.Reply, p.ResolvedBy, p.CreatedAt, p.UpdatedAt, refsJSON, p.RelatedPinID)
		if err != nil {
			return err
		}
	} else if changed {
		_, err = s.db.Exec(`UPDATE pins SET n=?, page_id=?, node_id=?, region=?, text=?, author=?, recipient=?, status=?, claimed_by=?, reply=?, resolved_by=?, created_at=?, updated_at=?, rev=(SELECT COALESCE(MAX(rev), 0) + 1 FROM pins), refs=?, related_pin_id=? WHERE id=? AND doc_id=?`,
			p.N, p.PageID, p.NodeID, string(region), p.Text, p.Author, p.To, p.Status, p.ClaimedBy, p.Reply, p.ResolvedBy, p.CreatedAt, p.UpdatedAt, refsJSON, p.RelatedPinID, p.ID, docID)
		if err != nil {
			return err
		}
	}
	added := false
	for _, r := range p.Replies {
		if r.ID == "" {
			continue
		}
		res, err := s.db.Exec(`INSERT INTO pin_replies(id, pin_id, author, text, created_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
			r.ID, p.ID, r.Author, r.Text, r.CreatedAt)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			added = true
		}
	}
	if !changed && added {
		_, err = s.db.Exec(`UPDATE pins SET rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM pins) WHERE id = ?`, p.ID)
	}
	return err
}

const (
	pinsWaitPoll         = 150 * time.Millisecond
	waitFallbackInterval = 2 * time.Second
)

func (s *Store) WaitForPins(ctx context.Context, workspaceID, agent string, since int64, timeout time.Duration) ([]Pin, int64, error) {
	if timeout < 0 {
		timeout = 0
	}
	if timeout > MaxPinWait {
		timeout = MaxPinWait
	}
	wake := make(chan struct{}, 1)
	unsub := s.OnPins(func(string) {
		select {
		case wake <- struct{}{}:
		default:
		}
	})
	defer unsub()

	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	fallback := time.NewTicker(waitFallbackInterval)
	defer fallback.Stop()

	for {
		pins, err := s.ListPins(PinFilter{WorkspaceID: workspaceID, Status: PinOpen, AfterRev: since, To: "agents", Agent: agent})
		if err != nil {
			return nil, since, err
		}
		fresh := pins[:0]
		for _, p := range pins {
			if p.Status == PinOpen {
				fresh = append(fresh, p)
			}
		}
		rev := s.PinsRev()
		if len(fresh) > 0 || timeout == 0 {
			return fresh, rev, nil
		}
		select {
		case <-ctx.Done():
			return []Pin{}, rev, nil
		case <-deadline.C:
			return fresh, rev, nil
		case <-wake:
		case <-fallback.C:
		}
	}
}

// WaitEventsResult holds results from WaitForEvents across pins and/or chat channels.
type WaitEventsResult struct {
	Pins     []Pin
	PinsRev  int64
	Messages []ChatMessage
	ChatRev  int64
	TimedOut bool
}

// WaitForEvents blocks until new open pins and/or chat messages for the agent arrive on any requested channel, or timeout expires.
func (s *Store) WaitForEvents(ctx context.Context, workspaceID, agent string, wantPins, wantChat bool, pinSince, chatSince int64, timeout time.Duration) (WaitEventsResult, error) {
	if timeout < 0 {
		timeout = 0
	}
	if timeout > MaxPinWait {
		timeout = MaxPinWait
	}
	wake := make(chan struct{}, 1)
	signal := func(string) {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
	if wantPins {
		unsub := s.OnPins(signal)
		defer unsub()
	}
	if wantChat {
		unsub := s.OnChat(signal)
		defer unsub()
	}

	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	fallback := time.NewTicker(waitFallbackInterval)
	defer fallback.Stop()

	for {
		var res WaitEventsResult
		if wantPins {
			pins, err := s.ListPins(PinFilter{WorkspaceID: workspaceID, Status: PinOpen, AfterRev: pinSince, To: "agents", Agent: agent})
			if err != nil {
				return WaitEventsResult{}, err
			}
			fresh := make([]Pin, 0, len(pins))
			for _, p := range pins {
				if p.Status == PinOpen {
					fresh = append(fresh, p)
				}
			}
			res.Pins = fresh
			res.PinsRev = s.PinsRev()
		}
		if wantChat {
			list, err := s.ListChat(ChatFilter{
				WorkspaceID: workspaceID,
				AfterRev:    chatSince,
				Limit:       DefaultChatLimit,
				To:          "agents",
				Agent:       agent,
			})
			if err != nil {
				return WaitEventsResult{}, err
			}
			fresh := make([]ChatMessage, 0, len(list.Messages))
			for _, m := range list.Messages {
				if agent != "" && m.Author == agent {
					continue
				}
				fresh = append(fresh, m)
			}
			res.Messages = fresh
			res.ChatRev = list.Rev
		}
		hasAny := len(res.Pins) > 0 || len(res.Messages) > 0
		if hasAny || timeout == 0 {
			res.TimedOut = !hasAny
			return res, nil
		}
		select {
		case <-ctx.Done():
			res.TimedOut = true
			return res, nil
		case <-deadline.C:
			res.TimedOut = true
			return res, nil
		case <-wake:
		case <-fallback.C:
		}
	}
}
