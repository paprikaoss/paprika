package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
)

const (
	MaxChatText      = 4000
	MaxChatLimit     = 200
	DefaultChatLimit = 50
	MaxChatNodeIDs   = 12
	MaxChatWait      = 60 * time.Second
	chatWaitPoll     = 150 * time.Millisecond
)

var (
	ErrChatInput = errors.New("invalid chat message")
)

type ChatNodeRef struct {
	ID      string `json:"id"`
	Name    string `json:"name,omitempty"`
	Type    string `json:"type,omitempty"`
	PageID  string `json:"pageId,omitempty"`
	Missing bool   `json:"missing,omitempty"`
}

type ChatMessage struct {
	ID          string        `json:"id"`
	Seq         int64         `json:"seq"`
	WorkspaceID string        `json:"workspaceId"`
	Author      string        `json:"author"`
	To          string        `json:"to"`
	Text        string        `json:"text"`
	NodeIDs     []string      `json:"nodeIds,omitempty"`
	Nodes       []ChatNodeRef `json:"nodes,omitempty"`
	Links       []PinLink     `json:"links,omitempty"`
	CreatedAt   int64         `json:"createdAt"`
	Rev         int64         `json:"rev"`
}

type NewChatMessage struct {
	Text    string
	To      string
	NodeIDs []string
}

type ChatFilter struct {
	WorkspaceID string
	AfterRev    int64
	BeforeSeq   int64
	Limit       int
	To          string
	Agent       string
}

type ChatList struct {
	Messages []ChatMessage `json:"messages"`
	Rev      int64         `json:"rev"`
	HasMore  bool          `json:"hasMore"`
}

func scanChatMessage(row interface{ Scan(...any) error }) (ChatMessage, error) {
	var m ChatMessage
	var rawNodes string
	if err := row.Scan(&m.ID, &m.WorkspaceID, &m.Seq, &m.Author, &m.To, &m.Text, &rawNodes, &m.CreatedAt, &m.Rev); err != nil {
		return ChatMessage{}, err
	}
	if rawNodes != "" && rawNodes != "[]" {
		var ids []string
		if json.Unmarshal([]byte(rawNodes), &ids) == nil && len(ids) > 0 {
			m.NodeIDs = ids
		}
	}
	return m, nil
}

func (s *Store) decorateChatMessages(docID string, messages []ChatMessage) {
	if len(messages) == 0 {
		return
	}
	ld := &linkDocs{store: s, docs: map[string]*core.Document{}}
	doc := ld.doc(docID)
	for i := range messages {
		m := &messages[i]
		if links := ld.resolve(m.Text); len(links) > 0 {
			m.Links = links
		}
		if len(m.NodeIDs) == 0 {
			continue
		}
		refs := make([]ChatNodeRef, 0, len(m.NodeIDs))
		for _, id := range m.NodeIDs {
			ref := ChatNodeRef{ID: id}
			if doc != nil {
				if n := core.GetNode(doc, id); n != nil {
					ref.Name = n.Str("name")
					ref.Type = n.Str("type")
					if pid := core.PageOf(doc, id); pid != "" && pid != id {
						ref.PageID = pid
					}
				} else {
					ref.Missing = true
				}
			}
			refs = append(refs, ref)
		}
		m.Nodes = refs
	}
}

func normalizeChatNodeIDs(doc *core.Document, raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(raw))
	for _, entry := range raw {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if link, ok := ParseNodeLink(entry); ok {
			for _, id := range link.targets() {
				if !slices.Contains(out, id) {
					out = append(out, id)
				}
			}
			continue
		}
		if !slices.Contains(out, entry) {
			out = append(out, entry)
		}
	}
	if len(out) > MaxChatNodeIDs {
		return nil, fmt.Errorf("%w: at most %d nodeIds per message", ErrChatInput, MaxChatNodeIDs)
	}
	if doc != nil {
		for _, id := range out {
			if core.GetNode(doc, id) == nil {
				return nil, fmt.Errorf(`%w: node "%s" does not exist in this workspace`, ErrChatInput, id)
			}
		}
	}
	return out, nil
}

func (s *Store) PostChat(workspaceID string, in NewChatMessage, author string) (ChatMessage, error) {
	docID, err := s.resolveWorkspace(workspaceID)
	if err != nil {
		return ChatMessage{}, err
	}
	// checkWrite with isComment=true allows admin, editor and commenter while refusing viewer.
	if err := s.checkWrite(docID, author, true); err != nil {
		return ChatMessage{}, err
	}
	text := cleanText(in.Text)
	if text == "" {
		return ChatMessage{}, fmt.Errorf("%w: text cannot be blank", ErrChatInput)
	}
	if len([]rune(text)) > MaxChatText {
		return ChatMessage{}, fmt.Errorf("%w: text is longer than %d characters", ErrChatInput, MaxChatText)
	}
	if err := ValidPinTo(in.To); err != nil {
		return ChatMessage{}, fmt.Errorf("%w: %s", ErrChatInput, strings.TrimPrefix(err.Error(), ErrPinInput.Error()+": "))
	}
	var doc *core.Document
	if head, err := s.ReadWorkspace(docID); err == nil {
		doc = head.Doc
	}
	nodeIDs, err := normalizeChatNodeIDs(doc, in.NodeIDs)
	if err != nil {
		return ChatMessage{}, err
	}
	nodesJSON := "[]"
	if len(nodeIDs) > 0 {
		if b, err := json.Marshal(nodeIDs); err == nil {
			nodesJSON = string(b)
		}
	}
	now := time.Now().UnixMilli()
	id := core.NewID()
	_, err = s.db.Exec(`INSERT INTO chat_messages(id, doc_id, seq, author, recipient, text, node_ids, created_at, rev)
		VALUES(?, ?,
			(SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE doc_id = ?),
			?, ?, ?, ?, ?,
			(SELECT COALESCE(MAX(rev), 0) + 1 FROM chat_messages))`,
		id, docID, docID, author, in.To, text, nodesJSON, now)
	if err != nil {
		return ChatMessage{}, err
	}
	msg, err := scanChatMessage(s.db.QueryRow(`SELECT id, doc_id, seq, author, recipient, text, node_ids, created_at, rev FROM chat_messages WHERE id = ?`, id))
	if err != nil {
		return ChatMessage{}, err
	}
	list := []ChatMessage{msg}
	s.decorateChatMessages(docID, list)
	s.notifyChat(docID)
	return list[0], nil
}

func (s *Store) ChatRev() int64 {
	var rev int64
	_ = s.db.QueryRow(`SELECT COALESCE(MAX(rev), 0) FROM chat_messages`).Scan(&rev)
	return rev
}

type chatRevEntry struct {
	DocID string
	Rev   int64
}

func (s *Store) ChatRevsAfter(since int64) ([]chatRevEntry, int64) {
	rows, err := s.db.Query(`SELECT doc_id, MAX(rev) FROM chat_messages WHERE rev > ? GROUP BY doc_id ORDER BY MAX(rev) ASC`, since)
	if err != nil {
		return nil, since
	}
	defer rows.Close()
	var out []chatRevEntry
	maxRev := since
	for rows.Next() {
		var e chatRevEntry
		if rows.Scan(&e.DocID, &e.Rev) == nil {
			out = append(out, e)
			if e.Rev > maxRev {
				maxRev = e.Rev
			}
		}
	}
	if err := rows.Err(); err != nil {
		return out, maxRev
	}
	return out, maxRev
}

func chatToClause(to, agent string) (string, []any) {
	switch to {
	case "agents":
		if strings.HasPrefix(agent, "agent:") {
			return " AND (recipient = '' OR recipient = ?)", []any{agent}
		}
		return " AND (recipient = '' OR recipient LIKE 'agent:%')", nil
	case "people":
		return " AND (recipient = 'people' OR recipient LIKE 'person:%')", nil
	default:
		return "", nil
	}
}

func (s *Store) ListChat(f ChatFilter) (ChatList, error) {
	docID, err := s.resolveWorkspace(f.WorkspaceID)
	if err != nil {
		return ChatList{}, err
	}
	limit := f.Limit
	if limit <= 0 {
		limit = DefaultChatLimit
	}
	if limit > MaxChatLimit {
		limit = MaxChatLimit
	}
	toSQL, toArgs := chatToClause(f.To, f.Agent)

	var query string
	var args []any
	reverse := false

	switch {
	case f.AfterRev > 0:
		query = `SELECT id, doc_id, seq, author, recipient, text, node_ids, created_at, rev FROM chat_messages WHERE doc_id = ? AND rev > ?` + toSQL + ` ORDER BY seq ASC LIMIT ?`
		args = append([]any{docID, f.AfterRev}, toArgs...)
		args = append(args, limit+1)
	case f.BeforeSeq > 0:
		query = `SELECT id, doc_id, seq, author, recipient, text, node_ids, created_at, rev FROM chat_messages WHERE doc_id = ? AND seq < ?` + toSQL + ` ORDER BY seq DESC LIMIT ?`
		args = append([]any{docID, f.BeforeSeq}, toArgs...)
		args = append(args, limit+1)
		reverse = true
	default:
		query = `SELECT id, doc_id, seq, author, recipient, text, node_ids, created_at, rev FROM chat_messages WHERE doc_id = ?` + toSQL + ` ORDER BY seq DESC LIMIT ?`
		args = append([]any{docID}, toArgs...)
		args = append(args, limit+1)
		reverse = true
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return ChatList{}, err
	}
	defer rows.Close()
	out := []ChatMessage{}
	for rows.Next() {
		m, err := scanChatMessage(rows)
		if err != nil {
			return ChatList{}, err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return ChatList{}, err
	}
	hasMore := false
	if len(out) > limit {
		hasMore = true
		out = out[:limit]
	}
	if reverse {
		slices.Reverse(out)
	}
	s.decorateChatMessages(docID, out)
	return ChatList{Messages: out, Rev: s.ChatRev(), HasMore: hasMore}, nil
}

func (s *Store) WaitForChat(ctx context.Context, workspaceID, agent string, since int64, timeout time.Duration) ([]ChatMessage, int64, error) {
	if timeout < 0 {
		timeout = 0
	}
	if timeout > MaxChatWait {
		timeout = MaxChatWait
	}
	wake := make(chan struct{}, 1)
	unsub := s.OnChat(func(string) {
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
		list, err := s.ListChat(ChatFilter{
			WorkspaceID: workspaceID,
			AfterRev:    since,
			Limit:       DefaultChatLimit,
			To:          "agents",
			Agent:       agent,
		})
		if err != nil {
			return nil, since, err
		}
		fresh := make([]ChatMessage, 0, len(list.Messages))
		for _, m := range list.Messages {
			if agent != "" && m.Author == agent {
				continue
			}
			fresh = append(fresh, m)
		}
		if len(fresh) > 0 || timeout == 0 {
			return fresh, list.Rev, nil
		}
		select {
		case <-ctx.Done():
			return []ChatMessage{}, list.Rev, nil
		case <-deadline.C:
			return fresh, list.Rev, nil
		case <-wake:
		case <-fallback.C:
		}
	}
}

// SyncJSON returns the wire payload for a chat message synced over team mode.
func (m ChatMessage) SyncJSON() string {
	b, _ := json.Marshal(struct {
		Author    string   `json:"author"`
		To        string   `json:"to,omitempty"`
		Text      string   `json:"text"`
		NodeIDs   []string `json:"nodeIds,omitempty"`
		CreatedAt int64    `json:"createdAt"`
	}{
		Author:    m.Author,
		To:        m.To,
		Text:      m.Text,
		NodeIDs:   m.NodeIDs,
		CreatedAt: m.CreatedAt,
	})
	return string(b)
}

// ExportChat returns all chat messages for a workspace in deterministic chronological order.
func (s *Store) ExportChat(docID string) ([]ChatMessage, error) {
	rows, err := s.db.Query(`SELECT id, doc_id, seq, author, recipient, text, node_ids, created_at, rev
		FROM chat_messages WHERE doc_id = ? ORDER BY created_at ASC, id ASC`, docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChatMessage{}
	for rows.Next() {
		m, err := scanChatMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// ChatSyncMap builds the id -> JSON payload map used when sharing a workspace with a team.
func (s *Store) ChatSyncMap(docID string) map[string]json.RawMessage {
	out := map[string]json.RawMessage{}
	list, err := s.ExportChat(docID)
	if err != nil {
		return out
	}
	for _, m := range list {
		out[m.ID] = json.RawMessage(m.SyncJSON())
	}
	return out
}

// ApplySyncedChat inserts a verified remote team chat message idempotently without re-firing OnChat.
func (s *Store) ApplySyncedChat(docID string, msg ChatMessage) error {
	if msg.ID == "" || docID == "" {
		return fmt.Errorf("%w: missing id", ErrChatInput)
	}
	text := cleanText(msg.Text)
	if text == "" {
		return fmt.Errorf("%w: text cannot be blank", ErrChatInput)
	}
	if len([]rune(text)) > MaxChatText {
		return fmt.Errorf("%w: text is longer than %d characters", ErrChatInput, MaxChatText)
	}
	if err := ValidPinTo(msg.To); err != nil {
		return fmt.Errorf("%w: %s", ErrChatInput, strings.TrimPrefix(err.Error(), ErrPinInput.Error()+": "))
	}
	author := strings.TrimSpace(msg.Author)
	if author == "" {
		author = "user"
	}
	var nodeIDs []string
	for _, id := range msg.NodeIDs {
		id = strings.TrimSpace(id)
		if id == "" || slices.Contains(nodeIDs, id) {
			continue
		}
		nodeIDs = append(nodeIDs, id)
		if len(nodeIDs) >= MaxChatNodeIDs {
			break
		}
	}
	nodesJSON := "[]"
	if len(nodeIDs) > 0 {
		if b, err := json.Marshal(nodeIDs); err == nil {
			nodesJSON = string(b)
		}
	}
	createdAt := msg.CreatedAt
	if createdAt <= 0 {
		createdAt = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(`INSERT OR IGNORE INTO chat_messages(id, doc_id, seq, author, recipient, text, node_ids, created_at, rev)
		VALUES(?, ?,
			(SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE doc_id = ?),
			?, ?, ?, ?, ?,
			(SELECT COALESCE(MAX(rev), 0) + 1 FROM chat_messages))`,
		msg.ID, docID, docID, author, msg.To, text, nodesJSON, createdAt)
	return err
}
