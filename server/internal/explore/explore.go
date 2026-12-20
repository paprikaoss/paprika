// Package explore runs Explore (ADR 0020 section 4) inside paprika serve: while a person's consent is
// current it keeps a paprika-sync sidecar in Explore mode on the gossip topic, announces the libraries this instance
// publishes there (an entry signed with the publisher key, and the package served by Iroh ticket), and keeps the
// entries it hears.
package explore

import (
	"context"
	"crypto/ed25519"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/team"
)

// Service is Explore for one database.
type Service struct {
	// DB returns the open database, or nil while it is locked.
	DB func() *sql.DB
	// Publisher returns the key that signs entries and packages, and its rotations.
	Publisher func() (ed25519.PrivateKey, []libpkg.Rotation, error)
	// Actor returns the ActivityPub actor of a library published outside, or "".
	Actor func(libraryID string) string
	// Sidecar options: DataDir, Bin, NoRelay, Bind, Bootstrap and Stderr are used; Explore is set here.
	Sidecar team.Options
	Log     func(string)
	Now     func() time.Time
	// Every is how often the service looks at the consent and the announcements (10 s when zero).
	Every time.Duration
	// FetchList fetches a subscribed block list (https only, public addresses). Nil leaves the lists as they are.
	FetchList func(ctx context.Context, url string) ([]byte, error)
	// DefaultBlocklists are subscribed once, when Explore first runs; a person can remove them.
	DefaultBlocklists []server.BlocklistSubscription

	mu         sync.Mutex
	wakeOnce   sync.Once
	wake       chan struct{}
	side       *team.Sidecar
	neighbors  int
	failures   int
	retryAt    time.Time
	prunedAt   time.Time
	sentBlocks string // the blocks the running sidecar has, to send them again only when they change
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) logf(format string, args ...any) {
	if s.Log != nil {
		s.Log("explorar: " + fmt.Sprintf(format, args...))
	}
}

func (s *Service) wakeCh() chan struct{} {
	s.wakeOnce.Do(func() { s.wake = make(chan struct{}, 1) })
	return s.wake
}

// Nudge wakes the Run loop for an immediate tick without starting a concurrent Tick.
func (s *Service) Nudge() {
	select {
	case s.wakeCh() <- struct{}{}:
	default:
	}
}

// Run keeps Explore in step with the consent until ctx ends, then leaves the topic.
func (s *Service) Run(ctx context.Context) {
	every := s.Every
	if every == 0 {
		every = 10 * time.Second
	}
	t := time.NewTicker(every)
	defer t.Stop()
	defer s.stop()
	wake := s.wakeCh()
	for {
		s.Tick(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-wake:
		}
	}
}

// on says whether Explore should run now.
func (s *Service) on() (*sql.DB, bool) {
	db := s.DB()
	if db == nil {
		return nil, false
	}
	c, err := server.ReadExploreConsent(db)
	return db, err == nil && c.Current()
}

// Tick starts or stops the sidecar to follow the consent, and sends the announcements that are due.
func (s *Service) Tick(ctx context.Context) {
	db, on := s.on()
	if !on {
		s.stop()
		return
	}
	if err := server.OfferDefaultBlocklists(db, s.DefaultBlocklists, s.now()); err != nil {
		s.logf("listas de bloqueio padrão: %v", err)
	}
	s.refreshBlocklists(ctx, db)
	side, err := s.ensure(ctx)
	if err != nil || side == nil {
		return
	}
	if err := s.sendBlocks(ctx, db, side); err != nil {
		s.logf("bloqueios: %v", err)
	}
	ids, err := server.DueExploreAnnouncements(db, s.now())
	if err != nil {
		s.logf("%v", err)
		return
	}
	for _, id := range ids {
		if err := s.announce(ctx, db, side, id); err != nil {
			s.logf("anunciar %s: %v", id, err)
		}
	}
	if s.now().Sub(s.prunedAt) > time.Hour {
		s.prunedAt = s.now()
		if err := server.PruneExploreEntries(db, s.now()); err != nil {
			s.logf("%v", err)
		}
	}
}

// ensure returns the running sidecar, starting it when needed; a sidecar that keeps failing is tried again with a
// growing wait, up to 10 minutes.
func (s *Service) ensure(ctx context.Context) (*team.Sidecar, error) {
	s.mu.Lock()
	side := s.side
	s.mu.Unlock()
	if side != nil {
		select {
		case <-side.Done():
			s.logf("o paprika-sync do Explorar parou; subindo de novo")
			s.mu.Lock()
			s.side = nil
			s.mu.Unlock()
		default:
			return side, nil
		}
	}
	if s.now().Before(s.retryAt) {
		return nil, nil
	}
	opts := s.Sidecar
	opts.Explore, opts.Keys = true, nil
	side, err := team.Start(ctx, opts, s.event)
	if err != nil {
		s.failures++
		s.retryAt = s.now().Add(min(time.Duration(s.failures)*30*time.Second, 10*time.Minute))
		s.logf("não subiu: %v", err)
		return nil, err
	}
	s.failures = 0
	s.mu.Lock()
	if ctx.Err() != nil || s.side != nil {
		existing := s.side
		s.mu.Unlock()
		side.Close()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return existing, nil
	}
	s.side, s.sentBlocks = side, ""
	s.mu.Unlock()
	s.logf("no tópico como %s", side.ID)
	return side, nil
}

func (s *Service) stop() {
	s.mu.Lock()
	side := s.side
	s.side, s.neighbors, s.sentBlocks = nil, 0, ""
	s.mu.Unlock()
	if side != nil {
		side.Close()
		s.logf("saiu do tópico")
	}
}

// Neighbors is how many peers the node talks to directly on the topic.
func (s *Service) Neighbors() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.neighbors
}

// Addr is the node's endpoint address as JSON (a bootstrap value for others), or nil when it is not running.
func (s *Service) Addr() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.side == nil {
		return nil
	}
	return s.side.Addr
}

// Running says whether the node is on the topic.
func (s *Service) Running() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.side != nil
}

func (s *Service) event(ev team.Event) {
	switch ev.Type() {
	case "entry":
		raw, err := json.Marshal(ev["entry"])
		if err != nil {
			return
		}
		db := s.DB()
		if db == nil {
			return
		}
		if _, err := server.StoreExploreEntry(db, raw, s.now()); err != nil && !errors.Is(err, server.ErrBadExploreItem) {
			s.logf("%v", err)
		}
	case "neighbors":
		n, _ := ev["count"].(float64)
		s.mu.Lock()
		s.neighbors = int(n)
		s.mu.Unlock()
	case "warn":
		if m, ok := ev["message"].(string); ok {
			s.logf("%s", m)
		}
	}
}

// announce serves the latest version's package by ticket and sends the signed entry that points at it.
func (s *Service) announce(ctx context.Context, db *sql.DB, side *team.Sidecar, id string) error {
	key, rotations, err := s.Publisher()
	if err != nil {
		return err
	}
	_, draft, err := server.BuildExploreEntry(db, id, server.ExploreSource{}, key, s.now())
	if err != nil {
		return err
	}
	pkg, _, err := server.ExportLibraryPackage(db, id, server.PackageOptions{Version: draft.Version, License: draft.License, Rotations: rotations}, key)
	if err != nil {
		return err
	}
	dir := filepath.Join(s.Sidecar.DataDir, "explore", "out")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(dir, fmt.Sprintf("%s-v%d%s", id, draft.Version, libpkg.Ext))
	if err := os.WriteFile(path, pkg, 0o600); err != nil {
		return err
	}
	cctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	res, err := side.Call(cctx, map[string]any{"cmd": "add_blob", "path": path})
	_ = os.Remove(path)
	if err != nil {
		return err
	}
	var blob struct {
		Ticket string `json:"ticket"`
		Size   int64  `json:"size"`
	}
	if err := json.Unmarshal(res, &blob); err != nil {
		return err
	}
	src := server.ExploreSource{Ticket: blob.Ticket, Size: blob.Size}
	if s.Actor != nil {
		src.Actor = s.Actor(id)
	}
	raw, e, err := server.BuildExploreEntry(db, id, src, key, s.now())
	if err != nil {
		return err
	}
	if _, err := side.Call(cctx, map[string]any{"cmd": "announce", "entry": string(raw)}); err != nil {
		return err
	}
	s.logf("%s v%d anunciada", e.Name, e.Version)
	return server.MarkExploreAnnounced(db, id, e.Version, s.now())
}

// Fetch downloads the package an entry's ticket points at into path, at most max bytes.
func (s *Service) Fetch(ctx context.Context, ticket, path string, max int64) error {
	s.mu.Lock()
	side := s.side
	s.mu.Unlock()
	if side == nil {
		return errors.New("o Explorar não está ligado")
	}
	_, err := side.Call(ctx, map[string]any{"cmd": "fetch_blob", "ticket": ticket, "path": path, "max": max})
	return err
}

// refreshBlocklists fetches the subscribed lists that are due and applies them.
func (s *Service) refreshBlocklists(ctx context.Context, db *sql.DB) {
	if s.FetchList == nil {
		return
	}
	due, err := server.DueBlocklists(db, s.now())
	if err != nil {
		s.logf("%v", err)
		return
	}
	for _, l := range due {
		cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		raw, err := s.FetchList(cctx, l.URL)
		cancel()
		if err != nil {
			_ = server.FailBlocklist(db, l.URL, err, s.now())
			s.logf("lista de bloqueio %s: %v", l.URL, err)
			continue
		}
		got, err := server.ApplyBlocklist(db, l.URL, raw, s.now())
		if err != nil {
			s.logf("lista de bloqueio %s: %v", l.URL, err)
			continue
		}
		s.logf("lista de bloqueio %q: %d bloqueios", got.Name, len(got.Entries))
	}
}

// sendBlocks hands the blocks to the sidecar when they changed, so it drops what they hide and does not pass it on.
func (s *Service) sendBlocks(ctx context.Context, db *sql.DB, side *team.Sidecar) error {
	pubs, libs, err := server.BlockedPublishers(db)
	if err != nil {
		return err
	}
	sig := strings.Join(pubs, ",") + "|" + strings.Join(libs, ",")
	s.mu.Lock()
	same := s.sentBlocks == sig
	s.mu.Unlock()
	if same {
		return nil
	}
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if _, err := side.Call(cctx, map[string]any{"cmd": "block", "publishers": pubs, "libraries": libs}); err != nil {
		return err
	}
	s.mu.Lock()
	s.sentBlocks = sig
	s.mu.Unlock()
	return nil
}

// DefaultBootstrap lists the nodes a new instance joins the topic through: the project's bootstrap node (decision D6
// of ADR 0020) once it runs. Empty until then; custom bootstrap nodes from Settings > Community add or replace nodes.
var DefaultBootstrap = []string{}

// DefaultBlocklists lists the block lists subscribed by default: the project's list once it is published. Empty until
// then.
var DefaultBlocklists = []server.BlocklistSubscription{}

// Bootstrap resolves a custom bootstrap list: empty means the defaults; otherwise the listed nodes replace them, and
// the word "default" among them brings the defaults back.
func Bootstrap(raw string) []string {
	fields := strings.Fields(raw)
	if len(fields) == 0 {
		return slices.Clone(DefaultBootstrap)
	}
	out := []string{}
	for _, f := range fields {
		if f == "default" {
			out = append(out, DefaultBootstrap...)
		} else {
			out = append(out, f)
		}
	}
	return out
}
