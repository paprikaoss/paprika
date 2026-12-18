package server

import (
	"crypto/ed25519"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

// A library package (ADR 0020 section 1) carries one published version of a library: the snapshot and
// summary that library_versions keeps, signed by the publisher. Export reads the version as it was published;
// import checks the package, refuses content that would reach outside the document, and adds the library with that
// version, the way a team peer adds a synced version.

// PackageOptions are the fields of the manifest that the database does not hold.
type PackageOptions struct {
	Version   int64 // 0 = the latest published version
	License   string
	Author    string
	Rotations []libpkg.Rotation // the chain of the publisher key's rotations, oldest first
}

// ErrNotPublished means the library has no published version to export (or not the one asked for).
var ErrNotPublished = errors.New("the library has no such published version: publish it first")

// ExportLibraryPackage builds a signed paprika-lib/1 package of a published version of library id.
func ExportLibraryPackage(db *sql.DB, id string, o PackageOptions, key ed25519.PrivateKey) ([]byte, libpkg.Manifest, error) {
	var kind, name, description string
	err := db.QueryRow(`SELECT kind, name, description FROM documents WHERE id = ?`, id).Scan(&kind, &name, &description)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, libpkg.Manifest{}, ErrNoWorkspace
	}
	if err != nil {
		return nil, libpkg.Manifest{}, err
	}
	if kind != KindLibrary {
		return nil, libpkg.Manifest{}, ErrNotLibrary
	}
	if origin, err := libraryOrigin(db, id); err != nil || origin != nil {
		if err == nil {
			err = ErrForeignExport
		}
		return nil, libpkg.Manifest{}, err
	}
	version := o.Version
	if version <= 0 {
		if err := db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM library_versions WHERE library_id = ?`, id).Scan(&version); err != nil {
			return nil, libpkg.Manifest{}, err
		}
	}
	var notes, summary, snapshot, fingerprint string
	var createdAt int64
	err = db.QueryRow(`SELECT notes, summary, snapshot, fingerprint, created_at FROM library_versions WHERE library_id = ? AND version = ?`, id, version).
		Scan(&notes, &summary, &snapshot, &fingerprint, &createdAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, libpkg.Manifest{}, ErrNotPublished
	}
	if err != nil {
		return nil, libpkg.Manifest{}, err
	}
	m := libpkg.Manifest{
		Library:     libpkg.Library{ID: id, Name: name, Description: description},
		Version:     version,
		Notes:       notes,
		CreatedAt:   createdAt,
		Fingerprint: fingerprint,
		License:     strings.TrimSpace(o.License),
		Author:      strings.TrimSpace(o.Author),
		Rotations:   o.Rotations,
	}
	raw, err := libpkg.Build(m, []byte(snapshot), []byte(summary), key)
	if err != nil {
		return nil, libpkg.Manifest{}, err
	}
	p, err := libpkg.Open(raw)
	if err != nil {
		return nil, libpkg.Manifest{}, fmt.Errorf("the package just built does not open (bug?): %w", err)
	}
	return raw, p.Manifest, nil
}

// ErrLibraryExists means the package's library id is a local library (or a workspace) here: an import never
// overwrites one.
var ErrLibraryExists = errors.New("a local library or workspace with this id is already here; an import never replaces it")

// ErrVersionClash means the package carries a version number this library already has, with other content.
var ErrVersionClash = errors.New("this library already has that version number with other content")

// ErrOlderVersion means the package carries a version older than the one already here.
var ErrOlderVersion = errors.New("this library already has a newer version")

// ErrForeignExport refuses to export a library from outside: it would be signed by another key than its publisher's.
var ErrForeignExport = errors.New("this library came from outside: share the package its publisher made instead")

// KeyChangedError means the package is signed by a key that the library's publisher did not hand over to. Importing
// it anyway takes an explicit choice (ImportOptions.AcceptNewKey).
type KeyChangedError struct {
	Library string
	Old     string // fingerprint of the key the library follows
	New     string // fingerprint of the key that signed the package
}

func (e *KeyChangedError) Error() string {
	return fmt.Sprintf("library %q is signed by key %s, but this package by key %s, with no rotation from the old key: it may not be from the same publisher", e.Library, e.Old, e.New)
}

// ImportOptions tune ImportLibraryPackage.
type ImportOptions struct {
	Source       string // where the package came from; SourceFile when empty
	AcceptNewKey bool   // take a version signed by a key the library's publisher did not hand over to
}

// ImportResult says what an import did.
type ImportResult struct {
	Package    *libpkg.Package
	Updated    bool   // a new version of a library already here
	Unchanged  bool   // the library already had this version
	KeyChanged bool   // the library now follows another key (a signed rotation, or AcceptNewKey)
	OldKey     string // fingerprint of the key it followed before, when KeyChanged
}

// UnsafeContentError names the first value of a package that would make Paprika fetch something from outside.
type UnsafeContentError struct {
	Where  string
	Reason string
}

func (e *UnsafeContentError) Error() string {
	return fmt.Sprintf("the package is refused: %s %s", e.Where, e.Reason)
}

var (
	reRemote        = regexp.MustCompile(`(?i)^https?:`)
	reSVGData       = regexp.MustCompile(`(?i)^data:image/svg`)
	reAllowedImgURI = regexp.MustCompile(`(?i)^data:image/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$`)
	reCSSFetches    = regexp.MustCompile(`(?i)(?:url|image-set|expression)\s*\(|@import|<\s*/?\s*(?:style|script|iframe|object|embed)\b`)
	reCSSEscape     = regexp.MustCompile(`\\`)
)

// checkPackageContent refuses what would reach outside the document when the library is drawn: images and assets
// on another server (fetching them tells that server who opened the library), SVG images (they can carry scripts
// and references of their own) and CSS that fetches (url(), image-set(), @import, escapes) in any text value.
func checkPackageContent(doc *core.Document) error {
	for _, id := range core.Nodes(doc).Keys() {
		n := core.GetNode(doc, id)
		if n.Str("type") == "image" {
			if err := checkImageSrc(n.Str("src"), "image "+id, true); err != nil {
				return err
			}
		}
	}
	if assets := core.Assets(doc); assets != nil {
		for _, name := range assets.Keys() {
			v, _ := assets.Get(name)
			s, _ := v.(string)
			if err := checkImageSrc(s, "asset "+name, false); err != nil {
				return err
			}
		}
	}
	var walk func(where string, v any, strictCSS bool) error
	walk = func(where string, v any, strictCSS bool) error {
		switch t := v.(type) {
		case string:
			if reCSSFetches.MatchString(t) {
				return &UnsafeContentError{Where: where, Reason: "has CSS that fetches from outside (url(), image-set(), @import)"}
			}
			if strictCSS && reCSSEscape.MatchString(t) {
				return &UnsafeContentError{Where: where, Reason: "has CSS escape sequences (\\)"}
			}
		case *jsonv.Object:
			for _, k := range t.Keys() {
				c, _ := t.Get(k)
				if err := walk(where, c, strictCSS); err != nil {
					return err
				}
			}
		case []any:
			for _, c := range t {
				if err := walk(where, c, strictCSS); err != nil {
					return err
				}
			}
		}
		return nil
	}
	for _, field := range []string{"nodes", "tokens", "modes", "tokenMeta", "designSystem"} {
		if v, ok := doc.Get(field); ok {
			strictCSS := field == "tokens" || field == "modes"
			if err := walk(field, v, strictCSS); err != nil {
				return err
			}
		}
	}
	return nil
}

func checkImageSrc(src, where string, allowRef bool) error {
	s := strings.TrimSpace(src)
	switch {
	case s == "":
		return nil
	case allowRef && strings.HasPrefix(s, "$") && !strings.ContainsAny(s, ":/\\ \t\r\n"):
		return nil
	case reRemote.MatchString(s):
		return &UnsafeContentError{Where: where, Reason: "points to another server; a package carries its images inside"}
	case reSVGData.MatchString(s):
		return &UnsafeContentError{Where: where, Reason: "is an SVG image; a package takes PNG, JPEG, GIF or WebP"}
	case !reAllowedImgURI.MatchString(s):
		return &UnsafeContentError{Where: where, Reason: "must be an embedded PNG, JPEG, GIF or WebP data URI"}
	}
	return nil
}

// libraryFromSnapshot is the live document of an imported library: the snapshot's components on one page (the
// page of the version before, when there is one, so its id stays).
func libraryFromSnapshot(snap *core.Document, name string, page *core.Node) (*core.Document, error) {
	doc := jsonv.Clone(snap).(*jsonv.Object)
	doc.Set("name", name)
	live, err := core.ParseDocument(doc)
	if err != nil {
		return nil, err
	}
	if core.FirstPage(live) != nil {
		return live, nil
	}
	pageID, pageName := "", "Components"
	if page != nil {
		pageID, pageName = page.Str("id"), page.Str("name")
	}
	ops, _ := core.AddPageOps(live, "", "", pageID, pageName)
	res, err := core.ApplyOps(live, ops[:len(ops)-1])
	if err != nil {
		return nil, err
	}
	return res.Doc, nil
}

// ImportLibraryPackage checks a paprika-lib/1 package and adds its library, or a new version of a library that came
// from outside before: only when the package is signed by the key the library follows, or by a key that
// key handed over to through a signed rotation, or with AcceptNewKey. Nothing is written unless the signature, every
// hash, the schema, the content checks and the key check pass.
func ImportLibraryPackage(db *sql.DB, raw []byte, o ImportOptions) (ImportResult, error) {
	p, err := libpkg.Open(raw)
	if err != nil {
		return ImportResult{}, err
	}
	out := ImportResult{Package: p}
	m := p.Manifest
	parsed, err := jsonv.Parse(p.Snapshot)
	if err != nil {
		return out, fmt.Errorf("%w: snapshot: %w", libpkg.ErrNotPackage, err)
	}
	snap, err := core.ParseDocument(parsed)
	if err != nil {
		return out, fmt.Errorf("%w: snapshot: %w", libpkg.ErrNotPackage, err)
	}
	if snap.Str("id") != m.Library.ID {
		return out, fmt.Errorf("%w: the snapshot is of %q, the manifest says %q", libpkg.ErrNotPackage, snap.Str("id"), m.Library.ID)
	}
	if len(sharedComponents(snap)) == 0 {
		return out, fmt.Errorf("%w: the snapshot has no shared component", libpkg.ErrNotPackage)
	}
	if err := checkPackageContent(snap); err != nil {
		return out, err
	}
	var summary map[string]any
	if err := json.Unmarshal(p.Summary, &summary); err != nil {
		return out, fmt.Errorf("%w: summary: %w", libpkg.ErrNotPackage, err)
	}
	source := o.Source
	if source == "" {
		source = SourceFile
	}
	actor := m.Author
	if actor == "" {
		actor = "publisher:" + libpkg.KeyFingerprint(p.Publisher)
	}
	tx, err := db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	var kind string
	err = tx.QueryRow(`SELECT kind FROM documents WHERE id = ?`, m.Library.ID).Scan(&kind)
	exists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return out, err
	}
	now := time.Now().UnixMilli()
	if exists {
		origin, err := libraryOrigin(tx, m.Library.ID)
		if err != nil {
			return out, err
		}
		if origin == nil || kind != KindLibrary {
			return out, ErrLibraryExists
		}
		if !p.Succeeds(origin.Publisher) {
			if !o.AcceptNewKey {
				return out, &KeyChangedError{Library: m.Library.Name, Old: origin.KeyFingerprint, New: libpkg.KeyFingerprint(p.Publisher)}
			}
		}
		if origin.Publisher != m.Publisher {
			out.KeyChanged, out.OldKey = true, origin.KeyFingerprint
		}
		var have string
		err = tx.QueryRow(`SELECT fingerprint FROM library_versions WHERE library_id = ? AND version = ?`, m.Library.ID, m.Version).Scan(&have)
		switch {
		case err == nil && have == m.Fingerprint:
			out.Unchanged = true
		case err == nil:
			return out, fmt.Errorf("%w (v%d)", ErrVersionClash, m.Version)
		case !errors.Is(err, sql.ErrNoRows):
			return out, err
		}
		var top int64
		if err := tx.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM library_versions WHERE library_id = ?`, m.Library.ID).Scan(&top); err != nil {
			return out, err
		}
		if !out.Unchanged && m.Version < top {
			return out, fmt.Errorf("%w (v%d here, the package has v%d)", ErrOlderVersion, top, m.Version)
		}
		if out.Unchanged && !out.KeyChanged {
			return out, nil
		}
		if !out.Unchanged {
			prev, docVersion, err := LoadDocument(tx, m.Library.ID)
			if err != nil {
				return out, err
			}
			live, err := libraryFromSnapshot(snap, m.Library.Name, core.FirstPage(prev))
			if err != nil {
				return out, fmt.Errorf("%w: %w", libpkg.ErrNotPackage, err)
			}
			if err := writeDocument(tx, live, prev, docVersion+1, now, nil); err != nil {
				return out, err
			}
			for _, q := range []string{`DELETE FROM history WHERE doc_id = ?`, `DELETE FROM history_steps WHERE doc_id = ?`} {
				if _, err := tx.Exec(q, m.Library.ID); err != nil {
					return out, err
				}
			}
			if _, err := tx.Exec(`UPDATE documents SET description = ? WHERE id = ?`, strings.TrimSpace(m.Library.Description), m.Library.ID); err != nil {
				return out, err
			}
			v := SyncedVersion{Version: m.Version, Notes: m.Notes, Summary: p.Summary, Snapshot: p.Snapshot, Fingerprint: m.Fingerprint, Actor: actor, CreatedAt: m.CreatedAt}
			if err := writeSynced(tx, m.Library.ID, v); err != nil {
				return out, err
			}
			out.Updated = true
		}
		if _, err := tx.Exec(`UPDATE library_origins SET publisher = ?, updated_at = ? WHERE library_id = ?`, m.Publisher, now, m.Library.ID); err != nil {
			return out, err
		}
		return out, tx.Commit()
	}
	live, err := libraryFromSnapshot(snap, m.Library.Name, nil)
	if err != nil {
		return out, fmt.Errorf("%w: %w", libpkg.ErrNotPackage, err)
	}
	if err := writeDocument(tx, live, nil, 0, now, nil); err != nil {
		return out, err
	}
	if _, err := tx.Exec(`UPDATE documents SET kind = ?, description = ? WHERE id = ?`, KindLibrary, strings.TrimSpace(m.Library.Description), m.Library.ID); err != nil {
		return out, err
	}
	v := SyncedVersion{Version: m.Version, Notes: m.Notes, Summary: p.Summary, Snapshot: p.Snapshot, Fingerprint: m.Fingerprint, Actor: actor, CreatedAt: m.CreatedAt}
	if err := writeSynced(tx, m.Library.ID, v); err != nil {
		return out, err
	}
	if _, err := tx.Exec(`INSERT INTO library_origins(library_id, source, publisher, added_at, updated_at) VALUES(?,?,?,?,?)`,
		m.Library.ID, source, m.Publisher, now, now); err != nil {
		return out, err
	}
	return out, tx.Commit()
}
