package server

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

// LibraryOrigin says where a library from outside came from (ADR 0020 section 2). Such a library is
// read-only here: it changes only by a new version signed by the same publisher.
type LibraryOrigin struct {
	Source         string `json:"source"`         // file, activitypub:<actor URI> or explore:<entry id>
	Publisher      string `json:"publisher"`      // ed25519:<base64url>
	KeyFingerprint string `json:"keyFingerprint"` // the first 8 bytes of the key's BLAKE3, in hex
	AddedAt        int64  `json:"addedAt"`
	UpdatedAt      int64  `json:"updatedAt"`
}

// SourceFile is the source of a library imported from a .paprika-lib file.
const SourceFile = "file"

// ReadOnlyLibraryError refuses a change to a library from outside. It is an ErrReadOnly.
type ReadOnlyLibraryError struct {
	Library string
	Origin  LibraryOrigin
}

func (e *ReadOnlyLibraryError) Error() string {
	return fmt.Sprintf("library %q came from outside (%s, key %s) and is read-only: it changes only with a new version from its publisher",
		e.Library, e.Origin.Source, e.Origin.KeyFingerprint)
}

func (e *ReadOnlyLibraryError) Unwrap() error { return ErrReadOnly }

// libraryOrigin is the origin of library id, or nil for a local library (or any other document).
func libraryOrigin(q querier, id string) (*LibraryOrigin, error) {
	var o LibraryOrigin
	err := q.QueryRow(`SELECT source, publisher, added_at, updated_at FROM library_origins WHERE library_id = ?`, id).
		Scan(&o.Source, &o.Publisher, &o.AddedAt, &o.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	o.KeyFingerprint = keyFingerprintOf(o.Publisher)
	return &o, nil
}

func keyFingerprintOf(publisher string) string {
	pub, err := libpkg.ParsePublisher(publisher)
	if err != nil {
		return ""
	}
	return libpkg.KeyFingerprint(pub)
}

// checkLocal refuses a change to a library from outside.
func checkLocal(q querier, id string) error {
	o, err := libraryOrigin(q, id)
	if err != nil || o == nil {
		return err
	}
	var name string
	_ = q.QueryRow(`SELECT name FROM documents WHERE id = ?`, id).Scan(&name)
	return &ReadOnlyLibraryError{Library: name, Origin: *o}
}
