package server

import (
	"crypto/ed25519"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

// Explore search and blocks (PAP-A-172, ADR 0020 section 4).

const (
	// BlocklistDomain binds a block list's signature to block lists, so a publisher key that signs one never signs a
	// package manifest or an entry by accident.
	BlocklistDomain = "paprika-blocklist/1\n"
	// MaxBlocklist is the largest signed block list taken from a subscription.
	MaxBlocklist      = 1 << 20
	maxBlocklistItems = 10000
	maxBlockReason    = 200
	// BlocklistRefresh is how often a subscribed list is fetched again.
	BlocklistRefresh = 24 * time.Hour
)

// ExploreBlock kinds: a publisher key hides everything it signs; a library hides one library of one publisher (value
// "<publisher>/<library>").
const (
	BlockPublisher = "publisher"
	BlockLibrary   = "library"
)

// ExploreBlock is one blocked publisher or library.
type ExploreBlock struct {
	Kind    string `json:"kind"`
	Value   string `json:"value"`
	Reason  string `json:"reason,omitempty"`
	Source  string `json:"source,omitempty"`
	AddedAt int64  `json:"addedAt,omitempty"`
}

// Blocklist is the body of a signed block list.
type Blocklist struct {
	V       int            `json:"v"`
	Name    string         `json:"name"`
	Issued  int64          `json:"issued"` // Unix seconds; a list older than the one held is refused
	Entries []ExploreBlock `json:"entries"`
}

// SignedBlocklist is the wire form: the list's JSON text exactly as signed, the signing key and the signature
// (base64url).
type SignedBlocklist struct {
	List string `json:"list"`
	Key  string `json:"key"`
	Sig  string `json:"sig"`
}

// BlocklistSubscription is a list this instance follows.
type BlocklistSubscription struct {
	URL       string `json:"url"`
	Key       string `json:"key"`
	Name      string `json:"name,omitempty"`
	AddedAt   int64  `json:"addedAt"`
	FetchedAt int64  `json:"fetchedAt,omitempty"`
	Issued    int64  `json:"issued,omitempty"`
	Entries   int    `json:"entries"`
	LastError string `json:"lastError,omitempty"`
}

var (
	ErrBadBlock       = errors.New("block")
	ErrBadBlocklist   = errors.New("block list")
	ErrNoBlocklist    = errors.New("no such block list")
	ErrStaleBlocklist = errors.New("block list older than the one held")
)

func blocklistErr(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrBadBlocklist, fmt.Sprintf(format, args...))
}

// CheckBlock validates a block's kind and value.
func CheckBlock(b ExploreBlock) error {
	if utf8.RuneCountInString(b.Reason) > maxBlockReason {
		return fmt.Errorf("%w: reason longer than %d characters", ErrBadBlock, maxBlockReason)
	}
	switch b.Kind {
	case BlockPublisher:
		if _, err := libpkg.ParsePublisher(b.Value); err != nil {
			return fmt.Errorf("%w: %w", ErrBadBlock, err)
		}
	case BlockLibrary:
		pub, lib, ok := strings.Cut(b.Value, "/")
		if !ok || lib == "" || len(lib) > 64 {
			return fmt.Errorf("%w: a library block is <publisher>/<library>", ErrBadBlock)
		}
		if _, err := libpkg.ParsePublisher(pub); err != nil {
			return fmt.Errorf("%w: %w", ErrBadBlock, err)
		}
	default:
		return fmt.Errorf("%w: kind %q (publisher or library)", ErrBadBlock, b.Kind)
	}
	return nil
}

// SignBlocklist signs l with key and returns the wire form.
func SignBlocklist(l Blocklist, key ed25519.PrivateKey) ([]byte, error) {
	l.V = 1
	if l.Entries == nil {
		l.Entries = []ExploreBlock{}
	}
	for i := range l.Entries {
		l.Entries[i].Source, l.Entries[i].AddedAt = "", 0
		if err := CheckBlock(l.Entries[i]); err != nil {
			return nil, err
		}
	}
	body, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	sig := ed25519.Sign(key, append([]byte(BlocklistDomain), body...))
	return json.MarshalIndent(SignedBlocklist{
		List: string(body),
		Key:  libpkg.PublisherID(key.Public().(ed25519.PublicKey)),
		Sig:  base64.RawURLEncoding.EncodeToString(sig),
	}, "", "  ")
}

// VerifyBlocklist checks a signed list against the key the subscriber pinned.
func VerifyBlocklist(raw []byte, key string, now time.Time) (Blocklist, error) {
	var l Blocklist
	if len(raw) > MaxBlocklist {
		return l, blocklistErr("larger than %d bytes", MaxBlocklist)
	}
	var s SignedBlocklist
	if err := json.Unmarshal(raw, &s); err != nil {
		return l, blocklistErr("%v", err)
	}
	if s.Key != key {
		return l, blocklistErr("signed by %s, not by the key subscribed to", s.Key)
	}
	pub, err := libpkg.ParsePublisher(key)
	if err != nil {
		return l, blocklistErr("%v", err)
	}
	sig, err := base64.RawURLEncoding.DecodeString(s.Sig)
	if err != nil || !ed25519.Verify(pub, append([]byte(BlocklistDomain), s.List...), sig) {
		return l, blocklistErr("bad signature")
	}
	if err := json.Unmarshal([]byte(s.List), &l); err != nil {
		return l, blocklistErr("%v", err)
	}
	switch {
	case l.V != 1:
		return l, blocklistErr("version %d", l.V)
	case len(l.Entries) > maxBlocklistItems:
		return l, blocklistErr("more than %d entries", maxBlocklistItems)
	case time.Unix(l.Issued, 0).After(now.Add(exploreSkew)):
		return l, blocklistErr("issued in the future")
	case utf8.RuneCountInString(l.Name) > maxExploreName:
		return l, blocklistErr("name too long")
	}
	for _, b := range l.Entries {
		if err := CheckBlock(b); err != nil {
			return l, blocklistErr("%v", err)
		}
	}
	return l, nil
}

// CheckBlocklistURL accepts only https list URLs.
func CheckBlocklistURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil {
		return fmt.Errorf("%w: %q is not a URL", ErrBadBlocklist, raw)
	}
	if u.Scheme != "https" {
		return fmt.Errorf("%w: the URL must be https", ErrBadBlocklist)
	}
	return nil
}

// SubscribeBlocklist follows the list at rawURL, signed by key. The server fetches it at its next tick.
func SubscribeBlocklist(db *sql.DB, rawURL, key string, now time.Time) error {
	if err := CheckBlocklistURL(rawURL); err != nil {
		return err
	}
	if _, err := libpkg.ParsePublisher(key); err != nil {
		return fmt.Errorf("%w: key: %w", ErrBadBlocklist, err)
	}
	_, err := db.Exec(`INSERT INTO explore_blocklists(url, key, added_at) VALUES (?,?,?)
		ON CONFLICT(url) DO UPDATE SET key = excluded.key, issued = CASE WHEN explore_blocklists.key = excluded.key THEN explore_blocklists.issued ELSE 0 END`,
		rawURL, key, now.UnixMilli())
	return err
}

// UnsubscribeBlocklist stops following a list and drops its blocks.
func UnsubscribeBlocklist(db *sql.DB, rawURL string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`DELETE FROM explore_blocklists WHERE url = ?`, rawURL)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoBlocklist
	}
	if _, err := tx.Exec(`DELETE FROM explore_blocks WHERE source = ?`, rawURL); err != nil {
		return err
	}
	return tx.Commit()
}

// ListBlocklists lists the subscriptions with how many blocks each brought.
func ListBlocklists(db *sql.DB) ([]BlocklistSubscription, error) {
	rows, err := db.Query(`SELECT l.url, l.key, l.name, l.added_at, l.fetched_at, l.issued, l.last_error,
		(SELECT COUNT(*) FROM explore_blocks b WHERE b.source = l.url) FROM explore_blocklists l ORDER BY l.added_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BlocklistSubscription{}
	for rows.Next() {
		var s BlocklistSubscription
		if err := rows.Scan(&s.URL, &s.Key, &s.Name, &s.AddedAt, &s.FetchedAt, &s.Issued, &s.LastError, &s.Entries); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// DueBlocklists lists the subscriptions to fetch now: never fetched, or fetched longer ago than BlocklistRefresh.
func DueBlocklists(db *sql.DB, now time.Time) ([]BlocklistSubscription, error) {
	all, err := ListBlocklists(db)
	if err != nil {
		return nil, err
	}
	out := []BlocklistSubscription{}
	for _, s := range all {
		if s.FetchedAt == 0 || now.Sub(time.UnixMilli(s.FetchedAt)) >= BlocklistRefresh {
			out = append(out, s)
		}
	}
	return out, nil
}

// ApplyBlocklist stores a fetched list for the subscription at rawURL: its blocks replace the ones it brought before,
// and the entries they hide are dropped. A list older than the one held is refused, so a stale copy cannot lift
// blocks.
func ApplyBlocklist(db *sql.DB, rawURL string, raw []byte, now time.Time) (Blocklist, error) {
	var key string
	var issued int64
	if err := db.QueryRow(`SELECT key, issued FROM explore_blocklists WHERE url = ?`, rawURL).Scan(&key, &issued); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Blocklist{}, ErrNoBlocklist
		}
		return Blocklist{}, err
	}
	l, err := VerifyBlocklist(raw, key, now)
	if err == nil && l.Issued < issued {
		err = ErrStaleBlocklist
	}
	if err != nil {
		_, _ = db.Exec(`UPDATE explore_blocklists SET fetched_at = ?, last_error = ? WHERE url = ?`, now.UnixMilli(), err.Error(), rawURL)
		return l, err
	}
	tx, err := db.Begin()
	if err != nil {
		return l, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM explore_blocks WHERE source = ?`, rawURL); err != nil {
		return l, err
	}
	for _, b := range l.Entries {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO explore_blocks(kind, value, source, reason, added_at) VALUES (?,?,?,?,?)`,
			b.Kind, b.Value, rawURL, b.Reason, now.UnixMilli()); err != nil {
			return l, err
		}
	}
	if _, err := tx.Exec(`UPDATE explore_blocklists SET name = ?, issued = ?, fetched_at = ?, last_error = '' WHERE url = ?`,
		l.Name, l.Issued, now.UnixMilli(), rawURL); err != nil {
		return l, err
	}
	if err := dropBlockedEntries(tx); err != nil {
		return l, err
	}
	return l, tx.Commit()
}

// FailBlocklist records a fetch that did not work.
func FailBlocklist(db *sql.DB, rawURL string, cause error, now time.Time) error {
	_, err := db.Exec(`UPDATE explore_blocklists SET fetched_at = ?, last_error = ? WHERE url = ?`, now.UnixMilli(), cause.Error(), rawURL)
	return err
}

// AddExploreBlock blocks a publisher or a library on this instance and drops what it hides.
func AddExploreBlock(db *sql.DB, b ExploreBlock, now time.Time) error {
	if err := CheckBlock(b); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`INSERT INTO explore_blocks(kind, value, source, reason, added_at) VALUES (?,?,'',?,?)
		ON CONFLICT(kind, value, source) DO UPDATE SET reason = excluded.reason`, b.Kind, b.Value, b.Reason, now.UnixMilli()); err != nil {
		return err
	}
	if err := dropBlockedEntries(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// RemoveExploreBlock lifts one of the person's own blocks (a list's blocks go with the list).
func RemoveExploreBlock(db *sql.DB, kind, value string) (bool, error) {
	res, err := db.Exec(`DELETE FROM explore_blocks WHERE kind = ? AND value = ? AND source = ''`, kind, value)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ListExploreBlocks lists every block, the person's own first.
func ListExploreBlocks(db *sql.DB) ([]ExploreBlock, error) {
	rows, err := db.Query(`SELECT kind, value, source, reason, added_at FROM explore_blocks ORDER BY source, kind, value`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ExploreBlock{}
	for rows.Next() {
		var b ExploreBlock
		if err := rows.Scan(&b.Kind, &b.Value, &b.Source, &b.Reason, &b.AddedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// BlockedPublishers and BlockedLibraries give the sidecar what to stop relaying.
func BlockedPublishers(db *sql.DB) (publishers, libraries []string, err error) {
	rows, err := db.Query(`SELECT DISTINCT kind, value FROM explore_blocks ORDER BY kind, value`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	publishers, libraries = []string{}, []string{}
	for rows.Next() {
		var kind, value string
		if err := rows.Scan(&kind, &value); err != nil {
			return nil, nil, err
		}
		if kind == BlockPublisher {
			publishers = append(publishers, value)
		} else {
			libraries = append(libraries, value)
		}
	}
	return publishers, libraries, rows.Err()
}

func exploreBlocked(db interface {
	QueryRow(string, ...any) *sql.Row
}, publisher, library string) (bool, error) {
	var n int
	err := db.QueryRow(`SELECT COUNT(*) FROM explore_blocks WHERE (kind = 'publisher' AND value = ?) OR (kind = 'library' AND value = ?)`,
		publisher, publisher+"/"+library).Scan(&n)
	return n > 0, err
}

func dropBlockedEntries(tx *sql.Tx) error {
	_, err := tx.Exec(`DELETE FROM explore_entries WHERE EXISTS (SELECT 1 FROM explore_blocks b
		WHERE (b.kind = 'publisher' AND b.value = explore_entries.publisher)
		   OR (b.kind = 'library' AND b.value = explore_entries.publisher || '/' || explore_entries.library))`)
	return err
}

// ExploreSearch asks the local index.
type ExploreSearch struct {
	Query string // words, matched as prefixes in name, description and tags
	Tag   string // only entries with this tag
	Limit int    // 1..200, 50 by default
}

// SearchExploreEntries searches the entries this instance heard that have not expired, best match first (newest
// first without words). It works offline: nothing leaves the instance.
func SearchExploreEntries(db *sql.DB, q ExploreSearch, now time.Time) ([]ExploreEntry, error) {
	if q.Limit <= 0 || q.Limit > 200 {
		q.Limit = 50
	}
	tag := strings.ToLower(strings.TrimSpace(q.Tag))
	match := ftsQuery(q.Query)
	var rows *sql.Rows
	var err error
	if match != "" {
		rows, err = db.Query(`SELECT e.raw FROM explore_entries_fts f JOIN explore_entries e ON e.rowid = f.rowid
			WHERE explore_entries_fts MATCH ? AND e.expires > ?
			  AND (? = '' OR EXISTS (SELECT 1 FROM json_each(e.tags) t WHERE t.value = ?))
			ORDER BY bm25(explore_entries_fts, 10, 3, 5), e.time DESC LIMIT ?`, match, now.Unix(), tag, tag, q.Limit)
	} else {
		rows, err = db.Query(`SELECT e.raw FROM explore_entries e WHERE e.expires > ?
			  AND (? = '' OR EXISTS (SELECT 1 FROM json_each(e.tags) t WHERE t.value = ?))
			ORDER BY e.time DESC LIMIT ?`, now.Unix(), tag, tag, q.Limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ExploreEntry{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var s SignedExploreEntry
		var e ExploreEntry
		if json.Unmarshal([]byte(raw), &s) == nil && json.Unmarshal([]byte(s.Entry), &e) == nil {
			out = append(out, e)
		}
	}
	return out, rows.Err()
}

const exploreDefaultsKey = "explore.blocklist_defaults"

// OfferDefaultBlocklists subscribes to the default lists that were never offered before (ADR 0020 section 4: the
// project's list is on by default and can be removed). A list the person removed stays removed: each URL is offered
// once, recorded in meta.
func OfferDefaultBlocklists(db *sql.DB, defaults []BlocklistSubscription, now time.Time) error {
	if len(defaults) == 0 {
		return nil
	}
	meta := newSQLiteMetaStore(db)
	offered := []string{}
	if raw, ok, err := meta.Get(exploreDefaultsKey); err != nil {
		return err
	} else if ok {
		_ = json.Unmarshal([]byte(raw), &offered)
	}
	changed := false
	for _, d := range defaults {
		if slices.Contains(offered, d.URL) {
			continue
		}
		if err := SubscribeBlocklist(db, d.URL, d.Key, now); err != nil {
			return err
		}
		offered = append(offered, d.URL)
		changed = true
	}
	if !changed {
		return nil
	}
	return writeMetaJSON(meta, exploreDefaultsKey, offered)
}
