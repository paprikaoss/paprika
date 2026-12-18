package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/federation/ap"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

// FederationConsentVersion is the version of the consent text for federation (ADR 0020 section 7). Raising it, when
// what federation exposes changes, turns federation off until a person accepts again. Version 2 (PAP-A-170) adds the
// inbox and fetching from other servers.
const FederationConsentVersion = 2

const federationConsentKey = "federation.consent"

// FederationConsent records who accepted the federation risks, when, and which text.
type FederationConsent struct {
	By      string `json:"by"`
	At      int64  `json:"at"`
	Version int    `json:"version"`
}

// Current says the consent is for the text in force.
func (c *FederationConsent) Current() bool { return c != nil && c.Version == FederationConsentVersion }

// ReadFederationConsent returns the recorded consent, or nil.
func ReadFederationConsent(db *sql.DB) (*FederationConsent, error) {
	c, err := readConsent(db, federationConsentKey)
	return (*FederationConsent)(c), err
}

// RecordFederationConsent stores that by accepted the current consent text.
func RecordFederationConsent(db *sql.DB, by string) (FederationConsent, error) {
	c, err := recordConsent(db, federationConsentKey, by, FederationConsentVersion)
	return FederationConsent(c), err
}

// RevokeFederationConsent turns federation off: the listener no longer starts.
func RevokeFederationConsent(db *sql.DB) error { return revokeConsent(db, federationConsentKey) }

// consent is who accepted the risks of an opt-in feature, when, and which version of its text (ADR 0020 section 7).
type consent struct {
	By      string `json:"by"`
	At      int64  `json:"at"`
	Version int    `json:"version"`
}

func readConsent(db *sql.DB, key string) (*consent, error) {
	c, ok, err := readMetaJSON[consent](newSQLiteMetaStore(db), key)
	if err != nil || !ok {
		return nil, err
	}
	return &c, nil
}

func recordConsent(db *sql.DB, key, by string, version int) (consent, error) {
	c := consent{By: by, At: time.Now().UnixMilli(), Version: version}
	err := writeMetaJSON(newSQLiteMetaStore(db), key, c)
	return c, err
}

func revokeConsent(db *sql.DB, key string) error {
	return newSQLiteMetaStore(db).Delete(key)
}

// FederatedLibrary is a library published outside.
type FederatedLibrary struct {
	LibraryID   string `json:"libraryId"`
	Name        string `json:"name"`
	Handle      string `json:"handle"`
	License     string `json:"license"`
	Author      string `json:"author"`
	PublishedAt int64  `json:"publishedAt"`
	WithdrawnAt int64  `json:"withdrawnAt,omitempty"`
}

var (
	ErrBadHandle           = errors.New("a handle is 1 to 30 lower-case letters, digits or _")
	ErrHandleTaken         = errors.New("another library already uses this handle")
	ErrNotPublishedOutside = errors.New("this library is not published outside")
)

// PublishOutside makes library id an ActivityPub actor @handle on the federation listener. The library must be local
// and published; a library from outside is never published again here. Publishing a withdrawn library again brings it
// back under the same handle.
func PublishOutside(db *sql.DB, id, handle, license, author string) (FederatedLibrary, error) {
	handle = strings.TrimSpace(handle)
	if !ap.HandleRe.MatchString(handle) {
		return FederatedLibrary{}, ErrBadHandle
	}
	license, author = strings.TrimSpace(license), strings.TrimSpace(author)
	if license != "" {
		if err := (libpkg.Manifest{Format: libpkg.Format, Library: libpkg.Library{ID: "x", Name: "x"}, Version: 1, Fingerprint: "x", License: license}).Check(); err != nil {
			return FederatedLibrary{}, err
		}
	}
	var kind, name string
	err := db.QueryRow(`SELECT kind, name FROM documents WHERE id = ?`, id).Scan(&kind, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return FederatedLibrary{}, ErrNoWorkspace
	}
	if err != nil {
		return FederatedLibrary{}, err
	}
	if kind != KindLibrary {
		return FederatedLibrary{}, ErrNotLibrary
	}
	if origin, err := libraryOrigin(db, id); err != nil || origin != nil {
		if err == nil {
			err = ErrForeignExport
		}
		return FederatedLibrary{}, err
	}
	var versions int
	if err := db.QueryRow(`SELECT COUNT(*) FROM library_versions WHERE library_id = ?`, id).Scan(&versions); err != nil {
		return FederatedLibrary{}, err
	}
	if versions == 0 {
		return FederatedLibrary{}, ErrNotPublished
	}
	var owner string
	err = db.QueryRow(`SELECT library_id FROM federated_libraries WHERE handle = ?`, handle).Scan(&owner)
	if err == nil && owner != id {
		return FederatedLibrary{}, ErrHandleTaken
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return FederatedLibrary{}, err
	}
	if _, err := actorKey(db, id); err != nil {
		return FederatedLibrary{}, err
	}
	profile, err := libraryProfile(db, id)
	if err != nil {
		return FederatedLibrary{}, err
	}
	// Followers are told only about what comes after: the versions already published are in the outbox.
	now := time.Now().UnixMilli()
	if _, err := db.Exec(`INSERT INTO federated_libraries(library_id, handle, license, author, published_at, announced_version, announced_profile)
		VALUES (?,?,?,?,?,(SELECT MAX(version) FROM library_versions WHERE library_id = ?),?)
		ON CONFLICT(library_id) DO UPDATE SET handle = excluded.handle, license = excluded.license, author = excluded.author,
		withdrawn_at = NULL, announced_version = excluded.announced_version, announced_profile = excluded.announced_profile`,
		id, handle, license, author, now, id, profile); err != nil {
		return FederatedLibrary{}, err
	}
	return federatedLibrary(db, id)
}

// WithdrawOutside withdraws library id: its actor and objects answer 410 Gone from now on, and the delivery worker tells
// its followers (Delete).
func WithdrawOutside(db *sql.DB, id string) (FederatedLibrary, error) {
	res, err := db.Exec(`UPDATE federated_libraries SET withdrawn_at = ? WHERE library_id = ? AND withdrawn_at IS NULL`, time.Now().UnixMilli(), id)
	if err != nil {
		return FederatedLibrary{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return FederatedLibrary{}, ErrNotPublishedOutside
	}
	return federatedLibrary(db, id)
}

func federatedLibrary(db *sql.DB, id string) (FederatedLibrary, error) {
	var f FederatedLibrary
	var withdrawn sql.NullInt64
	err := db.QueryRow(`SELECT f.library_id, d.name, f.handle, f.license, f.author, f.published_at, f.withdrawn_at
		FROM federated_libraries f JOIN documents d ON d.id = f.library_id WHERE f.library_id = ?`, id).
		Scan(&f.LibraryID, &f.Name, &f.Handle, &f.License, &f.Author, &f.PublishedAt, &withdrawn)
	if errors.Is(err, sql.ErrNoRows) {
		return f, ErrNotPublishedOutside
	}
	f.WithdrawnAt = withdrawn.Int64
	return f, err
}

// ListFederatedLibraries lists the libraries published outside, withdrawn ones included.
func ListFederatedLibraries(db *sql.DB) ([]FederatedLibrary, error) {
	rows, err := db.Query(`SELECT f.library_id, d.name, f.handle, f.license, f.author, f.published_at, f.withdrawn_at
		FROM federated_libraries f JOIN documents d ON d.id = f.library_id ORDER BY f.handle`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FederatedLibrary{}
	for rows.Next() {
		var f FederatedLibrary
		var withdrawn sql.NullInt64
		if err := rows.Scan(&f.LibraryID, &f.Name, &f.Handle, &f.License, &f.Author, &f.PublishedAt, &withdrawn); err != nil {
			return nil, err
		}
		f.WithdrawnAt = withdrawn.Int64
		out = append(out, f)
	}
	return out, rows.Err()
}

// actorKey returns the RSA-2048 key of actor ("instance" or a library id), making it on first use. Mastodon and
// GoToSocial refuse ed25519 actor keys (PAP-A-166).
func actorKey(db *sql.DB, actor string) (*rsa.PrivateKey, error) {
	var raw string
	err := db.QueryRow(`SELECT private_pem FROM federation_keys WHERE actor = ?`, actor).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		key, err := rsa.GenerateKey(rand.Reader, 2048)
		if err != nil {
			return nil, err
		}
		der, err := x509.MarshalPKCS8PrivateKey(key)
		if err != nil {
			return nil, err
		}
		pemText := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
		if _, err := db.Exec(`INSERT INTO federation_keys(actor, private_pem, created_at) VALUES (?,?,?) ON CONFLICT(actor) DO NOTHING`, actor, pemText, time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		return actorKey(db, actor)
	}
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode([]byte(raw))
	if block == nil {
		return nil, fmt.Errorf("federation key of %s is not PEM", actor)
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	key, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("federation key of %s is not RSA", actor)
	}
	return key, nil
}

func publicPEM(key *rsa.PrivateKey) (string, error) {
	der, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return "", err
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})), nil
}

// FederationSource serves the federation listener from a database. DB returns nil while an encrypted database is
// still locked; the listener then answers 503.
type FederationSource struct {
	DB func() *sql.DB
	// Publisher returns the key that signs packages and its chain of rotations.
	Publisher func() (ed25519.PrivateKey, []libpkg.Rotation, error)
}

// ErrFederationLocked means the database is not open yet.
var ErrFederationLocked = fmt.Errorf("%w: the database is locked", ap.ErrUnavailable)

func (f *FederationSource) db() (*sql.DB, error) {
	db := f.DB()
	if db == nil {
		return nil, ErrFederationLocked
	}
	return db, nil
}

func (f *FederationSource) Instance(ctx context.Context) (ap.Instance, error) {
	db, err := f.db()
	if err != nil {
		return ap.Instance{}, err
	}
	key, err := actorKey(db, "instance")
	if err != nil {
		return ap.Instance{}, err
	}
	pub, err := publicPEM(key)
	if err != nil {
		return ap.Instance{}, err
	}
	in := ap.Instance{Version: Version, PublicKeyPEM: pub}
	err = db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM((SELECT COUNT(*) FROM library_versions v WHERE v.library_id = f.library_id)), 0)
		FROM federated_libraries f WHERE f.withdrawn_at IS NULL`).Scan(&in.Libraries, &in.Versions)
	return in, err
}

func (f *FederationSource) Library(ctx context.Context, handle string) (*ap.Library, error) {
	db, err := f.db()
	if err != nil {
		return nil, err
	}
	var lib ap.Library
	var published int64
	var withdrawn sql.NullInt64
	err = db.QueryRowContext(ctx, `SELECT f.library_id, f.handle, d.name, d.description, f.published_at, f.withdrawn_at
		FROM federated_libraries f JOIN documents d ON d.id = f.library_id WHERE f.handle = ?`, handle).
		Scan(&lib.ID, &lib.Handle, &lib.Name, &lib.Description, &published, &withdrawn)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if withdrawn.Valid {
		return nil, ap.ErrGone
	}
	key, err := actorKey(db, lib.ID)
	if err != nil {
		return nil, err
	}
	if lib.PublicKeyPEM, err = publicPEM(key); err != nil {
		return nil, err
	}
	lib.PublishedAt = time.UnixMilli(published)
	if lib.Followers, err = FollowerCount(ctx, db, lib.ID); err != nil {
		return nil, err
	}
	return &lib, nil
}

func (f *FederationSource) Versions(ctx context.Context, libraryID string) ([]ap.Version, error) {
	db, err := f.db()
	if err != nil {
		return nil, err
	}
	var license string
	if err := db.QueryRowContext(ctx, `SELECT license FROM federated_libraries WHERE library_id = ?`, libraryID).Scan(&license); err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `SELECT version, notes, fingerprint, created_at FROM library_versions WHERE library_id = ? ORDER BY version`, libraryID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ap.Version
	for rows.Next() {
		var v ap.Version
		var at int64
		if err := rows.Scan(&v.Number, &v.Notes, &v.Fingerprint, &at); err != nil {
			return nil, err
		}
		v.CreatedAt, v.License = time.UnixMilli(at), license
		out = append(out, v)
	}
	return out, rows.Err()
}

func (f *FederationSource) Package(ctx context.Context, libraryID string, version int64) ([]byte, error) {
	db, err := f.db()
	if err != nil {
		return nil, err
	}
	fl, err := federatedLibrary(db, libraryID)
	if err != nil {
		return nil, err
	}
	key, rotations, err := f.Publisher()
	if err != nil {
		return nil, err
	}
	raw, _, err := ExportLibraryPackage(db, libraryID, PackageOptions{Version: version, License: fl.License, Author: fl.Author, Rotations: rotations}, key)
	return raw, err
}
