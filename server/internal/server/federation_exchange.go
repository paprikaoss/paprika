package server

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/federation/ap"
	"github.com/paprikaoss/paprika/server/internal/federation/httpsig"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

// Federation is the part of federation that talks to other servers (PAP-A-170, ADR 0020 section 3): it takes the
// activities that reach the inboxes, keeps the cache of remote keys, delivers what the libraries published here have
// to tell their followers, and follows libraries published elsewhere, by Follow when this instance has a public
// address and by reading their outboxes when it does not.
type Federation struct {
	Source *FederationSource
	// AP builds the URLs and objects of this instance. Nil when it has no public address: then nothing is delivered
	// and followed libraries are read from their outboxes.
	AP     *ap.Handler
	Client *ap.Client
	Log    func(string)
	Now    func() time.Time

	apMu        sync.RWMutex
	failedKeyMu sync.Mutex
	failedKeys  map[string]time.Time
}

func (f *Federation) apHandler() *ap.Handler {
	f.apMu.RLock()
	h := f.AP
	f.apMu.RUnlock()
	return h
}

func (f *Federation) SetAP(h *ap.Handler) {
	f.apMu.Lock()
	f.AP = h
	f.apMu.Unlock()
}

const (
	// pollEvery is how often a library followed without a public address is read; followed ones are read once a day
	// too, in case a delivery was lost.
	pollEvery      = 30 * time.Minute
	pollFollowed   = 24 * time.Hour
	keyRefetchWait = time.Minute
	maxAttempts    = 10
	// sourcePrefix marks a library that came by federation in library_origins.
	sourcePrefix = "activitypub:"
)

// Following states.
const (
	followNew      = "new"
	followPending  = "pending"
	followAccepted = "accepted"
	followRejected = "rejected"
	followPolling  = "polling"
	followUndo     = "unfollow"
)

func (f *Federation) now() time.Time {
	if f.Now != nil {
		return f.Now()
	}
	return time.Now()
}

func (f *Federation) logf(format string, args ...any) {
	if f.Log != nil {
		f.Log("federação: " + fmt.Sprintf(format, args...))
	}
}

func (f *Federation) db() (*sql.DB, error) { return f.Source.db() }

// client returns the HTTP client, signing its GETs as the instance actor when there is a public address.
func (f *Federation) client(db *sql.DB) (*ap.Client, error) {
	c := *f.Client
	h := f.apHandler()
	if h == nil {
		return &c, nil
	}
	key, err := actorKey(db, "instance")
	if err != nil {
		return nil, err
	}
	c.Signer = &httpsig.Signer{KeyID: h.InstanceURL() + "#main-key", Key: key}
	return &c, nil
}

// Blocked says whether actor or its domain (or a parent domain) is blocked.
func (f *Federation) Blocked(ctx context.Context, actor string) (bool, error) {
	db, err := f.db()
	if err != nil {
		return false, err
	}
	return actorBlocked(ctx, db, actor)
}

func actorBlocked(ctx context.Context, db *sql.DB, actor string) (bool, error) {
	u, err := url.Parse(actor)
	if err != nil {
		return true, nil
	}
	host := strings.ToLower(u.Hostname())
	rows, err := db.QueryContext(ctx, `SELECT kind, value FROM federation_blocks`)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, value string
		if err := rows.Scan(&kind, &value); err != nil {
			return false, err
		}
		if (kind == "actor" && value == actor) || (kind == "domain" && (host == value || strings.HasSuffix(host, "."+value))) {
			return true, nil
		}
	}
	return false, rows.Err()
}

// Known says whether actor follows a library here or is followed from here.
func (f *Federation) Known(ctx context.Context, actor string) (bool, error) {
	db, err := f.db()
	if err != nil {
		return false, err
	}
	var n int
	err = db.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM federation_followers WHERE actor = ?) + (SELECT COUNT(*) FROM federation_following WHERE actor = ?)`, actor, actor).Scan(&n)
	return n > 0, err
}

func (f *Federation) keyRecentlyFailed(keyID string) bool {
	f.failedKeyMu.Lock()
	defer f.failedKeyMu.Unlock()
	at, ok := f.failedKeys[keyID]
	if !ok {
		return false
	}
	if f.now().Sub(at) >= keyRefetchWait {
		delete(f.failedKeys, keyID)
		return false
	}
	return true
}

func (f *Federation) markKeyFailed(keyID string) {
	f.failedKeyMu.Lock()
	defer f.failedKeyMu.Unlock()
	if f.failedKeys == nil {
		f.failedKeys = map[string]time.Time{}
	}
	now := f.now()
	if len(f.failedKeys) >= 4096 {
		for k, t := range f.failedKeys {
			if now.Sub(t) >= keyRefetchWait {
				delete(f.failedKeys, k)
			}
		}
		if len(f.failedKeys) >= 4096 {
			clear(f.failedKeys)
		}
	}
	f.failedKeys[keyID] = now
}

// ActorKey returns the key keyID names and its owner, from the cache unless fresh (or not cached). A fresh fetch
// happens at most once a minute per actor, so a forged signature cannot make Paprika fetch on every request.
func (f *Federation) ActorKey(ctx context.Context, keyID string, fresh bool) (crypto.PublicKey, string, error) {
	db, err := f.db()
	if err != nil {
		return nil, "", err
	}
	var uri, pemText string
	var fetched int64
	err = db.QueryRowContext(ctx, `SELECT uri, public_pem, fetched_at FROM federation_actors WHERE key_id = ?`, keyID).Scan(&uri, &pemText, &fetched)
	switch {
	case err == nil && (!fresh || f.now().Sub(time.UnixMilli(fetched)) < keyRefetchWait):
	case err == nil || errors.Is(err, sql.ErrNoRows):
		if f.keyRecentlyFailed(keyID) {
			return nil, "", fmt.Errorf("key %s recently failed to resolve", keyID)
		}
		a, err := f.fetchKeyOwner(ctx, db, keyID)
		if err != nil {
			f.markKeyFailed(keyID)
			return nil, "", err
		}
		uri, pemText = a.ID, a.PublicKeyPEM
	default:
		return nil, "", err
	}
	pub, err := httpsig.ParsePublicKeyPEM(pemText)
	if err != nil {
		return nil, "", err
	}
	return pub, uri, nil
}

// fetchKeyOwner fetches the document keyID points at, finds the actor that owns the key, and caches that actor.
// Mastodon's key ids are the actor URL with #main-key; GoToSocial serves a small actor at …/main-key.
func (f *Federation) fetchKeyOwner(ctx context.Context, db *sql.DB, keyID string) (ap.RemoteActor, error) {
	c, err := f.client(db)
	if err != nil {
		return ap.RemoteActor{}, err
	}
	docURL, _, _ := strings.Cut(keyID, "#")
	doc, err := c.GetJSON(ctx, docURL)
	if err != nil {
		return ap.RemoteActor{}, err
	}
	owner := ap.Str(doc, "owner")
	if k, ok := doc["publicKey"].(map[string]any); ok && ap.Str(k, "id") == keyID {
		owner = ap.Str(k, "owner")
		if owner == "" {
			owner = ap.Str(doc, "id")
		}
	}
	if owner == "" || !ap.SameHost(owner, keyID) {
		return ap.RemoteActor{}, fmt.Errorf("no actor on %s owns the key %s", docURL, keyID)
	}
	// GoToSocial serves a stub actor (no inbox) at the key URL: then the full actor is fetched.
	a, err := ap.ParseActor(doc, owner)
	if err != nil || ap.Str(doc, "id") != owner {
		a, err = c.FetchActor(ctx, owner)
	}
	if err != nil {
		return a, err
	}
	if a.KeyID != keyID || a.PublicKeyPEM == "" {
		return a, fmt.Errorf("%s does not publish the key %s", owner, keyID)
	}
	return a, f.cacheActor(ctx, db, a)
}

func (f *Federation) cacheActor(ctx context.Context, db *sql.DB, a ap.RemoteActor) error {
	_, err := db.ExecContext(ctx, `INSERT INTO federation_actors(uri, inbox, shared_inbox, outbox, key_id, public_pem, fetched_at)
		VALUES (?,?,?,?,?,?,?) ON CONFLICT(uri) DO UPDATE SET inbox = excluded.inbox, shared_inbox = excluded.shared_inbox,
		outbox = excluded.outbox, key_id = excluded.key_id, public_pem = excluded.public_pem, fetched_at = excluded.fetched_at`,
		a.ID, a.Inbox, a.SharedInbox, a.Outbox, a.KeyID, a.PublicKeyPEM, f.now().UnixMilli())
	return err
}

// remoteActor returns the cached actor, fetching it when it is not cached.
func (f *Federation) remoteActor(ctx context.Context, db *sql.DB, uri string) (ap.RemoteActor, string, error) {
	a := ap.RemoteActor{ID: uri}
	var software string
	err := db.QueryRowContext(ctx, `SELECT inbox, shared_inbox, outbox, key_id, public_pem, software FROM federation_actors WHERE uri = ?`, uri).
		Scan(&a.Inbox, &a.SharedInbox, &a.Outbox, &a.KeyID, &a.PublicKeyPEM, &software)
	if err == nil {
		return a, software, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return a, "", err
	}
	c, err := f.client(db)
	if err != nil {
		return a, "", err
	}
	if a, err = c.FetchActor(ctx, uri); err != nil {
		return a, "", err
	}
	return a, "", f.cacheActor(ctx, db, a)
}

// software returns the NodeInfo software of actor's server, asking it once and keeping the answer.
func (f *Federation) software(ctx context.Context, db *sql.DB, actor, known string) string {
	if known != "" {
		return known
	}
	c, err := f.client(db)
	if err != nil {
		return ""
	}
	u, _ := url.Parse(actor)
	name, err := c.Software(ctx, u.Host)
	if err != nil {
		f.logf("NodeInfo de %s: %v", u.Host, err)
		name = "unknown"
	}
	_, _ = db.ExecContext(ctx, `UPDATE federation_actors SET software = ? WHERE uri = ?`, name, actor)
	return name
}

// Receive acts on an activity whose signature was checked.
func (f *Federation) Receive(ctx context.Context, a ap.Activity) error {
	db, err := f.db()
	if err != nil {
		return err
	}
	switch a.Type {
	case "Follow":
		return f.receiveFollow(ctx, db, a)
	case "Undo":
		inner := a.ObjectMap()
		if inner == nil || ap.Str(inner, "type") != "Follow" || ap.Str(inner, "actor") != a.Actor {
			return nil
		}
		_, err := db.ExecContext(ctx, `DELETE FROM federation_followers WHERE actor = ? AND (follow_id = ? OR library_id IN
			(SELECT library_id FROM federated_libraries WHERE handle = ?))`, a.Actor, ap.Str(inner, "id"), f.handleOf(ap.Str(inner, "object")))
		return err
	case "Accept", "Reject":
		state := followAccepted
		if a.Type == "Reject" {
			state = followRejected
		}
		followID := a.ObjectID()
		_, err := db.ExecContext(ctx, `UPDATE federation_following SET state = ? WHERE actor = ? AND follow_id = ? AND state IN (?, ?)`,
			state, a.Actor, followID, followPending, followAccepted)
		return err
	case "Create":
		obj := a.ObjectMap()
		if obj == nil || ap.Str(obj, "type") != "LibraryVersion" {
			return nil // a Note, a reply…: nothing for Paprika
		}
		var state string
		err := db.QueryRowContext(ctx, `SELECT state FROM federation_following WHERE actor = ?`, a.Actor).Scan(&state)
		if errors.Is(err, sql.ErrNoRows) || state == followRejected || state == followUndo {
			return fmt.Errorf("%w: this instance does not follow %s", ap.ErrRejected, a.Actor)
		}
		if err != nil {
			return err
		}
		return f.importVersion(ctx, db, a.Actor, obj)
	case "Update":
		obj := a.ObjectMap()
		if obj == nil || ap.Str(obj, "id") != a.Actor {
			return nil
		}
		known, err := f.Known(ctx, a.Actor)
		if err != nil {
			return err
		}
		if !known {
			return nil
		}
		ra, err := ap.ParseActor(obj, a.Actor)
		if err != nil {
			return fmt.Errorf("%w: %w", ap.ErrRejected, err)
		}
		return f.cacheActor(ctx, db, ra)
	case "Delete":
		if a.ObjectID() != a.Actor {
			return nil
		}
		now := f.now().UnixMilli()
		if _, err := db.ExecContext(ctx, `DELETE FROM federation_followers WHERE actor = ?`, a.Actor); err != nil {
			return err
		}
		_, err := db.ExecContext(ctx, `UPDATE federation_following SET withdrawn_at = ? WHERE actor = ? AND withdrawn_at IS NULL`, now, a.Actor)
		if err == nil {
			f.logf("%s foi retirada pelo autor; a cópia fica, só leitura", a.Actor)
		}
		return err
	}
	return nil
}

func (f *Federation) handleOf(actorURL string) string {
	h := f.apHandler()
	if h == nil {
		return ""
	}
	return h.HandleOf(actorURL)
}

func (f *Federation) receiveFollow(ctx context.Context, db *sql.DB, a ap.Activity) error {
	handle := f.handleOf(a.ObjectID())
	if handle == "" || (a.Inbox != "" && a.Inbox != handle) {
		return fmt.Errorf("%w: only the libraries published here can be followed", ap.ErrRejected)
	}
	lib, err := f.Source.Library(ctx, handle)
	if err != nil {
		return err
	}
	if lib == nil {
		return fmt.Errorf("%w: no library @%s here", ap.ErrRejected, handle)
	}
	ra, software, err := f.remoteActor(ctx, db, a.Actor)
	if err != nil {
		return err
	}
	software = f.software(ctx, db, a.Actor, software)
	paprika := 0
	if software == "paprika" {
		paprika = 1
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO federation_followers(library_id, actor, inbox, paprika, follow_id, created_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(library_id, actor) DO UPDATE SET inbox = excluded.inbox, paprika = excluded.paprika, follow_id = excluded.follow_id`,
		lib.ID, a.Actor, ra.DeliveryInbox(), paprika, a.ID, f.now().UnixMilli()); err != nil {
		return err
	}
	follow := map[string]any{"id": a.ID, "type": "Follow", "actor": a.Actor, "object": a.ObjectID()}
	h := f.apHandler()
	if h == nil {
		return nil
	}
	return f.enqueue(ctx, db, lib.ID, ra.Inbox, ap.Accept(h.ActorURL(handle), follow))
}

func (f *Federation) enqueue(ctx context.Context, db *sql.DB, actor, inbox string, body map[string]any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	now := f.now().UnixMilli()
	_, err = db.ExecContext(ctx, `INSERT INTO federation_deliveries(actor, inbox, body, next_at, created_at) VALUES (?,?,?,?,?)`, actor, inbox, string(raw), now, now)
	return err
}

// importVersion fetches the package a LibraryVersion from actor points at and imports it, checked as any package
// (PAP-A-167, PAP-A-168): the publisher key must be the one the library already follows.
func (f *Federation) importVersion(ctx context.Context, db *sql.DB, actor string, obj map[string]any) error {
	if ap.Str(obj, "attributedTo") != actor {
		return fmt.Errorf("%w: the version is attributed to someone else", ap.ErrRejected)
	}
	href := ""
	if atts, ok := obj["attachment"].([]any); ok {
		for _, x := range atts {
			if m, ok := x.(map[string]any); ok && ap.Str(m, "mediaType") == ap.PackageType {
				href = ap.Str(m, "href")
			}
		}
	}
	if href == "" || !ap.SameHost(href, actor) {
		return fmt.Errorf("%w: the version has no package on the actor's server", ap.ErrRejected)
	}
	c, err := f.client(db)
	if err != nil {
		return err
	}
	raw, _, err := c.Get(ctx, href, ap.PackageType, libpkg.MaxPackage)
	if err != nil {
		return err
	}
	res, err := ImportLibraryPackage(db, raw, ImportOptions{Source: sourcePrefix + actor})
	if err != nil {
		_, _ = db.ExecContext(ctx, `UPDATE federation_following SET last_error = ? WHERE actor = ?`, err.Error(), actor)
		return fmt.Errorf("%w: %w", ap.ErrRejected, err)
	}
	m := res.Package.Manifest
	_, err = db.ExecContext(ctx, `UPDATE federation_following SET library_id = ?, last_version = MAX(last_version, ?), last_error = '' WHERE actor = ?`,
		m.Library.ID, m.Version, actor)
	if err == nil && !res.Unchanged {
		f.logf("%s v%d recebida de %s", m.Library.Name, m.Version, actor)
	}
	return err
}

// Run does the federation work every few seconds until ctx ends.
func (f *Federation) Run(ctx context.Context) {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		f.Tick(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Tick tells followers what changed, sends the pending follows and unfollows, delivers what is due and reads the
// outboxes that are due. It does nothing while the database is locked or federation is off.
func (f *Federation) Tick(ctx context.Context) {
	db, err := f.db()
	if err != nil {
		return
	}
	for _, step := range []struct {
		name string
		run  func(context.Context, *sql.DB) error
	}{
		{"anúncios", f.announce},
		{"seguir", f.sendFollows},
		{"entrega", f.deliver},
		{"outbox", f.pollDue},
	} {
		if ctx.Err() != nil {
			return
		}
		if err := step.run(ctx, db); err != nil {
			f.logf("%s: %v", step.name, err)
		}
	}
}

type follower struct {
	inbox   string
	paprika bool
}

func followersOf(ctx context.Context, db *sql.DB, libraryID string) ([]follower, error) {
	rows, err := db.QueryContext(ctx, `SELECT DISTINCT inbox, paprika FROM federation_followers WHERE library_id = ? ORDER BY inbox`, libraryID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []follower
	for rows.Next() {
		var fl follower
		if err := rows.Scan(&fl.inbox, &fl.paprika); err != nil {
			return nil, err
		}
		out = append(out, fl)
	}
	return out, rows.Err()
}

func libraryProfile(db *sql.DB, id string) (string, error) {
	var name, description string
	if err := db.QueryRow(`SELECT name, description FROM documents WHERE id = ?`, id).Scan(&name, &description); err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(name + "\n" + description))
	return hex.EncodeToString(sum[:8]), nil
}

// announce queues, for every library published here, the versions its followers were not told about yet (a Create
// with the LibraryVersion for Paprika, with the Note for the others), an Update when its name or description
// changed, and a Delete when it was withdrawn.
func (f *Federation) announce(ctx context.Context, db *sql.DB) error {
	h := f.apHandler()
	if h == nil {
		return nil
	}
	type pending struct {
		id, handle, profile string
		announced, latest   int64
		withdrawn           bool
	}
	var todo []pending
	if err := func() error {
		rows, err := db.QueryContext(ctx, `SELECT library_id, handle, announced_version, announced_profile, withdrawn_at IS NOT NULL,
			(SELECT COALESCE(MAX(version), 0) FROM library_versions v WHERE v.library_id = federated_libraries.library_id)
			FROM federated_libraries WHERE announced_version >= 0`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var p pending
			if err := rows.Scan(&p.id, &p.handle, &p.announced, &p.profile, &p.withdrawn, &p.latest); err != nil {
				return err
			}
			todo = append(todo, p)
		}
		return rows.Err()
	}(); err != nil {
		return err
	}
	for _, p := range todo {
		fls, err := followersOf(ctx, db, p.id)
		if err != nil {
			return err
		}
		actor := h.ActorURL(p.handle)
		if p.withdrawn {
			for _, fl := range fls {
				if err := f.enqueue(ctx, db, p.id, fl.inbox, ap.Delete(actor)); err != nil {
					return err
				}
			}
			if _, err := db.ExecContext(ctx, `DELETE FROM federation_followers WHERE library_id = ?`, p.id); err != nil {
				return err
			}
			if _, err := db.ExecContext(ctx, `UPDATE federated_libraries SET announced_version = -1 WHERE library_id = ?`, p.id); err != nil {
				return err
			}
			continue
		}
		profile, err := libraryProfile(db, p.id)
		if err != nil {
			return err
		}
		if profile == p.profile && p.latest <= p.announced {
			continue
		}
		lib, err := f.Source.Library(ctx, p.handle)
		if err != nil || lib == nil {
			continue
		}
		if profile != p.profile {
			doc := h.ActorDocument(lib)
			for _, fl := range fls {
				if err := f.enqueue(ctx, db, p.id, fl.inbox, ap.Update(doc, profile)); err != nil {
					return err
				}
			}
		}
		vs, err := f.Source.Versions(ctx, p.id)
		if err != nil {
			return err
		}
		last := p.announced
		for _, v := range vs {
			if v.Number <= p.announced {
				continue
			}
			for _, fl := range fls {
				if err := f.enqueue(ctx, db, p.id, fl.inbox, h.VersionActivity(lib, v, !fl.paprika)); err != nil {
					return err
				}
			}
			last = max(last, v.Number)
		}
		if _, err := db.ExecContext(ctx, `UPDATE federated_libraries SET announced_version = ?, announced_profile = ? WHERE library_id = ?`, last, profile, p.id); err != nil {
			return err
		}
	}
	return nil
}

func randomID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// sendFollows sends the Follow of a library followed from here, and the Undo of one no longer followed. Without a
// public address nothing is sent: the library is read from its outbox instead.
func (f *Federation) sendFollows(ctx context.Context, db *sql.DB) error {
	type row struct{ actor, inbox, state, followID string }
	var todo []row
	if err := func() error {
		rows, err := db.QueryContext(ctx, `SELECT actor, inbox, state, follow_id FROM federation_following WHERE state IN (?, ?)`, followNew, followUndo)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.actor, &r.inbox, &r.state, &r.followID); err != nil {
				return err
			}
			todo = append(todo, r)
		}
		return rows.Err()
	}(); err != nil {
		return err
	}
	h := f.apHandler()
	for _, r := range todo {
		if r.state == followUndo {
			if h != nil && r.followID != "" {
				undo := ap.Undo(h.InstanceURL(), ap.Follow(r.followID, h.InstanceURL(), r.actor))
				if err := f.enqueue(ctx, db, "instance", r.inbox, undo); err != nil {
					return err
				}
			}
			if _, err := db.ExecContext(ctx, `DELETE FROM federation_following WHERE actor = ?`, r.actor); err != nil {
				return err
			}
			continue
		}
		if h == nil {
			if _, err := db.ExecContext(ctx, `UPDATE federation_following SET state = ? WHERE actor = ?`, followPolling, r.actor); err != nil {
				return err
			}
			continue
		}
		id := h.InstanceURL() + "#follows/" + randomID()
		if err := f.enqueue(ctx, db, "instance", r.inbox, ap.Follow(id, h.InstanceURL(), r.actor)); err != nil {
			return err
		}
		if _, err := db.ExecContext(ctx, `UPDATE federation_following SET state = ?, follow_id = ? WHERE actor = ?`, followPending, id, r.actor); err != nil {
			return err
		}
	}
	return nil
}

// backoff is the wait before delivery attempt n+1: 30 s doubling up to 12 h, about two days over all attempts.
func backoff(attempts int) time.Duration {
	return min(30*time.Second<<attempts, 12*time.Hour)
}

// deliver posts the deliveries that are due, signed by their actor's key, and plans the next attempt of those that
// fail. A permanent refusal (a 4xx other than 408 and 429), or the tenth failure, drops the delivery.
func (f *Federation) deliver(ctx context.Context, db *sql.DB) error {
	h := f.apHandler()
	if h == nil {
		return nil
	}
	type row struct {
		id                         int64
		actor, inbox, body, handle string
		attempts                   int
	}
	var due []row
	if err := func() error {
		rows, err := db.QueryContext(ctx, `SELECT d.id, d.actor, d.inbox, d.body, d.attempts, COALESCE(l.handle, '') FROM federation_deliveries d
			LEFT JOIN federated_libraries l ON l.library_id = d.actor WHERE d.next_at <= ? ORDER BY d.id LIMIT 20`, f.now().UnixMilli())
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.id, &r.actor, &r.inbox, &r.body, &r.attempts, &r.handle); err != nil {
				return err
			}
			due = append(due, r)
		}
		return rows.Err()
	}(); err != nil {
		return err
	}
	for _, r := range due {
		keyID := h.InstanceURL() + "#main-key"
		if r.actor != "instance" {
			if r.handle == "" {
				_, _ = db.ExecContext(ctx, `DELETE FROM federation_deliveries WHERE id = ?`, r.id)
				continue
			}
			keyID = h.ActorURL(r.handle) + "#main-key"
		}
		key, err := actorKey(db, r.actor)
		if err != nil {
			return err
		}
		pctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		err = f.Client.Post(pctx, r.inbox, []byte(r.body), httpsig.Signer{KeyID: keyID, Key: key})
		cancel()
		var se *ap.StatusError
		switch {
		case err == nil:
			_, err = db.ExecContext(ctx, `DELETE FROM federation_deliveries WHERE id = ?`, r.id)
		case (errors.As(err, &se) && se.Permanent()) || r.attempts+1 >= maxAttempts || errors.Is(err, ap.ErrForbiddenAddress):
			f.logf("entrega para %s desistida: %v", r.inbox, err)
			_, err = db.ExecContext(ctx, `DELETE FROM federation_deliveries WHERE id = ?`, r.id)
		default:
			next := f.now().Add(backoff(r.attempts)).UnixMilli()
			_, err = db.ExecContext(ctx, `UPDATE federation_deliveries SET attempts = attempts + 1, next_at = ?, last_error = ? WHERE id = ?`, next, err.Error(), r.id)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// pollDue reads the outboxes that are due: every 30 minutes for a library followed without a public address, once a
// day for the others.
func (f *Federation) pollDue(ctx context.Context, db *sql.DB) error {
	now := f.now()
	var due []string
	if err := func() error {
		rows, err := db.QueryContext(ctx, `SELECT actor FROM federation_following WHERE withdrawn_at IS NULL AND
			((state = ? AND polled_at <= ?) OR (state IN (?, ?) AND polled_at <= ?)) ORDER BY polled_at LIMIT 5`,
			followPolling, now.Add(-pollEvery).UnixMilli(), followPending, followAccepted, now.Add(-pollFollowed).UnixMilli())
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var a string
			if err := rows.Scan(&a); err != nil {
				return err
			}
			due = append(due, a)
		}
		return rows.Err()
	}(); err != nil {
		return err
	}
	for _, a := range due {
		if _, err := f.Poll(ctx, db, a); err != nil {
			f.logf("outbox de %s: %v", a, err)
		}
	}
	return nil
}

// Poll reads the outbox of a followed library and imports the versions newer than the last one here, oldest first.
// It returns how many it imported.
func (f *Federation) Poll(ctx context.Context, db *sql.DB, actor string) (int, error) {
	var outbox string
	var last int64
	if err := db.QueryRowContext(ctx, `SELECT outbox, last_version FROM federation_following WHERE actor = ?`, actor).Scan(&outbox, &last); err != nil {
		return 0, err
	}
	_, _ = db.ExecContext(ctx, `UPDATE federation_following SET polled_at = ? WHERE actor = ?`, f.now().UnixMilli(), actor)
	c, err := f.client(db)
	if err != nil {
		return 0, err
	}
	items, err := outboxItems(ctx, c, outbox)
	if err != nil {
		_, _ = db.ExecContext(ctx, `UPDATE federation_following SET last_error = ? WHERE actor = ?`, err.Error(), actor)
		return 0, err
	}
	var versions []map[string]any
	for _, it := range items {
		act, ok := it.(map[string]any)
		if !ok || ap.Str(act, "type") != "Create" || ap.Str(act, "actor") != actor {
			continue
		}
		obj, ok := act["object"].(map[string]any)
		if !ok || ap.Str(obj, "type") != "LibraryVersion" || versionOf(obj) <= last {
			continue
		}
		versions = append(versions, obj)
	}
	slices.SortFunc(versions, func(a, b map[string]any) int { return int(versionOf(a) - versionOf(b)) })
	n := 0
	for _, v := range versions {
		if err := f.importVersion(ctx, db, actor, v); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

func versionOf(obj map[string]any) int64 {
	switch v := obj["version"].(type) {
	case float64:
		return int64(v)
	case string:
		n, _ := strconv.ParseInt(v, 10, 64)
		return n
	}
	return 0
}

// outboxItems reads an outbox: its items inline, or its first page.
func outboxItems(ctx context.Context, c *ap.Client, outbox string) ([]any, error) {
	box, err := c.GetJSON(ctx, outbox)
	if err != nil {
		return nil, err
	}
	if items, ok := box["orderedItems"].([]any); ok {
		return items, nil
	}
	page, ok := box["first"].(map[string]any)
	if !ok {
		first := ap.Str(box, "first")
		if first == "" {
			return nil, nil
		}
		if !ap.SameHost(first, outbox) {
			return nil, fmt.Errorf("the outbox's first page is on another server")
		}
		if page, err = c.GetJSON(ctx, first); err != nil {
			return nil, err
		}
	}
	items, _ := page["orderedItems"].([]any)
	return items, nil
}

// FollowedLibrary is a library on another server that this instance follows.
type FollowedLibrary struct {
	Actor       string `json:"actor"`
	Acct        string `json:"acct"`
	State       string `json:"state"`
	LibraryID   string `json:"libraryId,omitempty"`
	LastVersion int64  `json:"lastVersion"`
	LastError   string `json:"lastError,omitempty"`
	PolledAt    int64  `json:"polledAt,omitempty"`
	WithdrawnAt int64  `json:"withdrawnAt,omitempty"`
}

// ListFollowing lists the libraries followed from here.
func ListFollowing(db *sql.DB) ([]FollowedLibrary, error) {
	rows, err := db.Query(`SELECT actor, acct, state, COALESCE(library_id, ''), last_version, last_error, polled_at, COALESCE(withdrawn_at, 0)
		FROM federation_following ORDER BY acct`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FollowedLibrary{}
	for rows.Next() {
		var l FollowedLibrary
		if err := rows.Scan(&l.Actor, &l.Acct, &l.State, &l.LibraryID, &l.LastVersion, &l.LastError, &l.PolledAt, &l.WithdrawnAt); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// FollowLibrary starts following the library at acct (handle@host): it finds its actor, records it and reads its
// outbox once, so the library is here at once. The Follow itself is sent by the worker when this instance has a
// public address; without one the outbox is read from time to time.
func (f *Federation) FollowLibrary(ctx context.Context, db *sql.DB, acct string) (FollowedLibrary, int, error) {
	c, err := f.client(db)
	if err != nil {
		return FollowedLibrary{}, 0, err
	}
	uri, err := c.WebFinger(ctx, acct)
	if err != nil {
		return FollowedLibrary{}, 0, err
	}
	if blocked, err := actorBlocked(ctx, db, uri); err != nil || blocked {
		if err == nil {
			err = fmt.Errorf("%s está bloqueado", uri)
		}
		return FollowedLibrary{}, 0, err
	}
	a, err := c.FetchActor(ctx, uri)
	if err != nil {
		return FollowedLibrary{}, 0, err
	}
	if a.Outbox == "" {
		return FollowedLibrary{}, 0, fmt.Errorf("%s has no outbox", uri)
	}
	if err := f.cacheActor(ctx, db, a); err != nil {
		return FollowedLibrary{}, 0, err
	}
	acct = strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(acct), "acct:"), "@")
	if _, err := db.ExecContext(ctx, `INSERT INTO federation_following(actor, acct, inbox, outbox, state, created_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(actor) DO UPDATE SET acct = excluded.acct, inbox = excluded.inbox, outbox = excluded.outbox,
		state = CASE WHEN federation_following.state IN ('rejected', 'unfollow') THEN excluded.state ELSE federation_following.state END`,
		a.ID, acct, a.Inbox, a.Outbox, followNew, f.now().UnixMilli()); err != nil {
		return FollowedLibrary{}, 0, err
	}
	n, err := f.Poll(ctx, db, a.ID)
	if err != nil {
		return FollowedLibrary{}, n, err
	}
	libs, err := ListFollowing(db)
	for _, l := range libs {
		if l.Actor == a.ID {
			return l, n, err
		}
	}
	return FollowedLibrary{}, n, err
}

// UnfollowLibrary stops following actor (or acct); the worker sends the Undo. The library stays, read-only.
func UnfollowLibrary(db *sql.DB, who string) error {
	who = strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(who), "acct:"), "@")
	res, err := db.Exec(`UPDATE federation_following SET state = ? WHERE actor = ? OR acct = ?`, followUndo, who, who)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("esta instância não segue %s", who)
	}
	return nil
}

// FederationBlock is a blocked domain or actor.
type FederationBlock struct {
	Kind  string `json:"kind"`
	Value string `json:"value"`
	At    int64  `json:"at"`
}

// Block blocks a domain (and its subdomains) or an actor: their activities are refused, they stop following the
// libraries here, and this instance stops following them.
func Block(db *sql.DB, kind, value string) error {
	value = strings.TrimSpace(value)
	switch kind {
	case "domain":
		value = strings.ToLower(strings.TrimPrefix(value, "*."))
		if value == "" || strings.ContainsAny(value, "/:@ ") {
			return fmt.Errorf("%q não é um domínio", value)
		}
	case "actor":
		if _, err := ap.RemoteURL(value); err != nil {
			return err
		}
	default:
		return fmt.Errorf("bloqueio é por domain ou actor, não %q", kind)
	}
	if _, err := db.Exec(`INSERT INTO federation_blocks(kind, value, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING`, kind, value, time.Now().UnixMilli()); err != nil {
		return err
	}
	ctx := context.Background()
	followers, err := blockedActors(ctx, db, `SELECT DISTINCT actor FROM federation_followers`)
	if err != nil {
		return err
	}
	for _, a := range followers {
		if _, err := db.Exec(`DELETE FROM federation_followers WHERE actor = ?`, a); err != nil {
			return err
		}
	}
	following, err := blockedActors(ctx, db, `SELECT actor FROM federation_following`)
	if err != nil {
		return err
	}
	for _, a := range following {
		if _, err := db.Exec(`DELETE FROM federation_following WHERE actor = ?`, a); err != nil {
			return err
		}
	}
	return nil
}

func blockedActors(ctx context.Context, db *sql.DB, query string) ([]string, error) {
	var actors []string
	if err := func() error {
		rows, err := db.QueryContext(ctx, query)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var a string
			if err := rows.Scan(&a); err != nil {
				return err
			}
			actors = append(actors, a)
		}
		return rows.Err()
	}(); err != nil {
		return nil, err
	}
	var out []string
	for _, a := range actors {
		if blocked, err := actorBlocked(ctx, db, a); err != nil {
			return nil, err
		} else if blocked {
			out = append(out, a)
		}
	}
	return out, nil
}

// Unblock removes a block.
func Unblock(db *sql.DB, kind, value string) error {
	value = strings.TrimSpace(value)
	if kind == "domain" {
		value = strings.ToLower(value)
	}
	res, err := db.Exec(`DELETE FROM federation_blocks WHERE kind = ? AND value = ?`, kind, value)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("%s %s não está bloqueado", kind, value)
	}
	return nil
}

// ListBlocks lists the blocks.
func ListBlocks(db *sql.DB) ([]FederationBlock, error) {
	rows, err := db.Query(`SELECT kind, value, created_at FROM federation_blocks ORDER BY kind, value`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FederationBlock{}
	for rows.Next() {
		var b FederationBlock
		if err := rows.Scan(&b.Kind, &b.Value, &b.At); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// FollowerCount is how many actors follow library id.
func FollowerCount(ctx context.Context, db *sql.DB, id string) (int, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM federation_followers WHERE library_id = ?`, id).Scan(&n)
	return n, err
}

// QueuedDeliveries is how many deliveries wait in the queue.
func QueuedDeliveries(db *sql.DB) (int, error) {
	var n int
	err := db.QueryRow(`SELECT COUNT(*) FROM federation_deliveries`).Scan(&n)
	return n, err
}
