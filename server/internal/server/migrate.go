package server

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/pressly/goose/v3"

	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

var (
	migrationLockTimeout = 30 * time.Second
	migrationLockLease   = 2 * time.Minute
)

var ErrNewerDatabase = errors.New("banco gravado por uma versão mais nova do Paprika")

var goMigrations = []*goose.Migration{
	goose.NewGoMigration(2, &goose.GoFunc{RunTx: legacyColumns}, nil),
	goose.NewGoMigration(3, &goose.GoFunc{RunTx: pinRecipientColumn}, nil),
	goose.NewGoMigration(4, &goose.GoFunc{RunTx: designSystemMigration}, nil),
	goose.NewGoMigration(5, &goose.GoFunc{RunTx: libraryTables}, nil),
	goose.NewGoMigration(6, &goose.GoFunc{RunTx: libraryLoadConflict}, nil),
	goose.NewGoMigration(7, &goose.GoFunc{RunTx: profileTable}, nil),
	goose.NewGoMigration(8, &goose.GoFunc{RunTx: agentTokensTable}, nil),
	goose.NewGoMigration(9, &goose.GoFunc{RunTx: libraryOriginsTable}, nil),
	goose.NewGoMigration(10, &goose.GoFunc{RunTx: federationTables}, nil),
	goose.NewGoMigration(11, &goose.GoFunc{RunTx: federationExchangeTables}, nil),
	goose.NewGoMigration(12, &goose.GoFunc{RunTx: exploreTables}, nil),
	goose.NewGoMigration(13, &goose.GoFunc{RunTx: exploreIndex}, nil),
	goose.NewGoMigration(14, &goose.GoFunc{RunTx: pinReferencesMigration}, nil),
	goose.NewGoMigration(15, &goose.GoFunc{RunTx: workspaceFontsTable}, nil),
	goose.NewGoMigration(16, &goose.GoFunc{RunTx: chatMessagesTable}, nil),
	goose.NewGoMigration(17, &goose.GoFunc{RunTx: verifyReportsTables}, nil),
	goose.NewGoMigration(18, &goose.GoFunc{RunTx: spriteCelsTable}, nil),
	goose.NewGoMigration(19, &goose.GoFunc{RunTx: userFontsTable}, nil),
	goose.NewGoMigration(20, &goose.GoFunc{RunTx: workspaceFavoritesAndOpened}, nil),
	goose.NewGoMigration(21, &goose.GoFunc{RunTx: pinRelatedAndSnapshotMigration}, nil),
}

func workspaceFavoritesAndOpened(ctx context.Context, tx *sql.Tx) error {
	return addColumns(ctx, tx, []columnAdd{
		{"documents", "favorited", `ALTER TABLE documents ADD COLUMN favorited INTEGER NOT NULL DEFAULT 0`},
		{"documents", "last_opened_at", `ALTER TABLE documents ADD COLUMN last_opened_at INTEGER NOT NULL DEFAULT 0`},
	})
}

func pinRelatedAndSnapshotMigration(ctx context.Context, tx *sql.Tx) error {
	if err := addColumns(ctx, tx, []columnAdd{
		{"pins", "related_pin_id", `ALTER TABLE pins ADD COLUMN related_pin_id TEXT NOT NULL DEFAULT ''`},
		{"pins", "snapshot", `ALTER TABLE pins ADD COLUMN snapshot TEXT NOT NULL DEFAULT ''`},
	}); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS pin_snapshots (
  pin_id     TEXT PRIMARY KEY REFERENCES pins(id) ON DELETE CASCADE,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  size       INTEGER NOT NULL,
  data       BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pin_snapshots_doc ON pin_snapshots(doc_id)`)
	return err
}

type columnAdd struct{ table, column, alter string }

func legacyColumns(ctx context.Context, tx *sql.Tx) error {
	return addColumns(ctx, tx, []columnAdd{
		{"history", "meta", `ALTER TABLE history ADD COLUMN meta TEXT NOT NULL DEFAULT ''`},
		{"documents", "archived", `ALTER TABLE documents ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`},
		{"documents", "folder_id", `ALTER TABLE documents ADD COLUMN folder_id TEXT NOT NULL DEFAULT ''`},
	})
}

func pinRecipientColumn(ctx context.Context, tx *sql.Tx) error {
	return addColumns(ctx, tx, []columnAdd{
		{"pins", "recipient", `ALTER TABLE pins ADD COLUMN recipient TEXT NOT NULL DEFAULT ''`},
	})
}

func pinReferencesMigration(ctx context.Context, tx *sql.Tx) error {
	if err := addColumns(ctx, tx, []columnAdd{
		{"pins", "refs", `ALTER TABLE pins ADD COLUMN refs TEXT NOT NULL DEFAULT '[]'`},
	}); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS pin_ref_blobs (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  size       INTEGER NOT NULL,
  data       BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pin_ref_blobs_doc ON pin_ref_blobs(doc_id)`)
	return err
}

func workspaceFontsTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS fonts (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name   TEXT NOT NULL,
  ord    INTEGER NOT NULL,
  data   TEXT NOT NULL,
  PRIMARY KEY (doc_id, name)
)`)
	return err
}

func chatMessagesTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS chat_messages (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  author     TEXT NOT NULL,
  recipient  TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL,
  node_ids   TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  rev        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_doc_seq ON chat_messages(doc_id, seq);
CREATE INDEX IF NOT EXISTS chat_messages_rev ON chat_messages(rev)`)
	return err
}

func designSystemMigration(ctx context.Context, tx *sql.Tx) error {
	return addColumns(ctx, tx, []columnAdd{
		{"documents", "design_system", `ALTER TABLE documents ADD COLUMN design_system TEXT NOT NULL DEFAULT ''`},
	})
}

func profileTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS profile (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`)
	return err
}

func agentTokensTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS agent_tokens (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  hash         BLOB NOT NULL UNIQUE,
  hint         TEXT NOT NULL,
  scope        TEXT NOT NULL CHECK (scope IN ('viewer', 'commenter', 'editor')),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER,
  last_used_at INTEGER,
  revoked_at   INTEGER
)`)
	return err
}

// libraryOriginsTable records where a library from outside came from and which key signs it. A library
// with a row here is read-only; a local library has none.
func libraryOriginsTable(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS library_origins (
  library_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,              -- file | activitypub:<actor URI> | explore:<entry id>
  publisher  TEXT NOT NULL,              -- ed25519:<base64url> of the key that signs its versions
  added_at   INTEGER NOT NULL,           -- Unix ms
  updated_at INTEGER NOT NULL            -- Unix ms of the last version or key change
)`)
	return err
}

// federationTables hold the libraries published outside over ActivityPub and the RSA keys of their actors.
// Withdrawing a library keeps its row so its URLs answer 410 Gone.
func federationTables(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS federated_libraries (
  library_id   TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  handle       TEXT NOT NULL UNIQUE,     -- the actor's preferredUsername: @handle@domain
  license      TEXT NOT NULL DEFAULT '', -- SPDX expression carried by its packages
  author       TEXT NOT NULL DEFAULT '',
  published_at INTEGER NOT NULL,         -- Unix ms
  withdrawn_at INTEGER                   -- Unix ms; its objects then answer 410
);
CREATE TABLE IF NOT EXISTS federation_keys (
  actor       TEXT PRIMARY KEY,          -- "instance" or a library id
  private_pem TEXT NOT NULL,             -- RSA-2048 PKCS#8 PEM, for HTTP Signatures
  created_at  INTEGER NOT NULL
)`)
	return err
}

func libraryTables(ctx context.Context, tx *sql.Tx) error {
	if err := addColumns(ctx, tx, []columnAdd{
		{"documents", "kind", `ALTER TABLE documents ADD COLUMN kind TEXT NOT NULL DEFAULT 'workspace' CHECK (kind IN ('workspace', 'library'))`},
		{"documents", "description", `ALTER TABLE documents ADD COLUMN description TEXT NOT NULL DEFAULT ''`},
	}); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS library_versions (
  library_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  notes      TEXT NOT NULL,
  summary    TEXT NOT NULL,
  snapshot   TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  actor      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (library_id, version)
);
CREATE TABLE IF NOT EXISTS library_components (
  library_id  TEXT NOT NULL,
  version     INTEGER NOT NULL,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL,
  spec        TEXT NOT NULL,
  PRIMARY KEY (library_id, version, key),
  FOREIGN KEY (library_id, version) REFERENCES library_versions(library_id, version) ON DELETE CASCADE
);
CREATE VIRTUAL TABLE IF NOT EXISTS library_components_fts USING fts5(
  library_id UNINDEXED, version UNINDEXED, key UNINDEXED, name, description, props,
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS library_components_fts_delete AFTER DELETE ON library_components BEGIN
  DELETE FROM library_components_fts WHERE library_id = old.library_id AND version = old.version AND key = old.key;
END;
CREATE TABLE IF NOT EXISTS library_loads (
  doc_id          TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  library_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
  version         INTEGER NOT NULL,
  skipped_version INTEGER NOT NULL DEFAULT 0,
  loaded_at       INTEGER NOT NULL,
  PRIMARY KEY (doc_id, library_id)
);
CREATE INDEX IF NOT EXISTS library_loads_library ON library_loads(library_id);`)
	return err
}

func libraryLoadConflict(ctx context.Context, tx *sql.Tx) error {
	return addColumns(ctx, tx, []columnAdd{
		{"library_loads", "on_conflict", `ALTER TABLE library_loads ADD COLUMN on_conflict TEXT NOT NULL DEFAULT ''`},
	})
}

func verifyReportsTables(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS verify_reports (
  doc_id      TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  report_json TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  rev         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS verify_reports_rev ON verify_reports(rev);
CREATE TABLE IF NOT EXISTS verify_blobs (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  data       BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS verify_blobs_doc ON verify_blobs(doc_id)`)
	return err
}

func addColumns(ctx context.Context, tx *sql.Tx, cols []columnAdd) error {
	for _, c := range cols {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, c.table, c.column).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, c.alter); err != nil {
			return err
		}
	}
	return nil
}

func OpenDB(path string) (*sql.DB, error) { return OpenDBKey(path, nil) }

func OpenDBKey(path string, key []byte) (*sql.DB, error) {
	if err := sqlitedriver.CheckKey(key); err != nil {
		return nil, err
	}
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, err
		}
	}
	params := []string{"_pragma=busy_timeout(5000)", "_pragma=journal_mode(WAL)", "_pragma=foreign_keys(1)", "_pragma=synchronous(NORMAL)", "_txlock=immediate"}
	if key != nil {
		params = append(params, "_pragma=temp_store(memory)")
	}
	db, err := sql.Open("sqlite3", sqlitedriver.URI(path, key, params...))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := connect(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("abrindo %s: %w", path, err)
	}
	if _, err := migrateDB(context.Background(), db, path, key, migrationFiles, goMigrations); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrando %s: %w", path, err)
	}
	return db, nil
}

type migrationRun struct {
	From    int64
	To      int64
	Applied int
	Backup  string
}

func newMigrationProvider(db *sql.DB, files fs.FS, gm []*goose.Migration) (*goose.Provider, error) {
	sub, err := fs.Sub(files, "migrations")
	if err != nil {
		return nil, err
	}
	return goose.NewProvider(goose.DialectSQLite3, db, sub, goose.WithGoMigrations(gm...))
}

func latestMigration(files fs.FS, gm []*goose.Migration) (int64, error) {
	names, err := fs.Glob(files, "migrations/*.sql")
	if err != nil {
		return 0, err
	}
	var latest int64
	for _, name := range names {
		v, err := goose.NumericComponent(name)
		if err != nil {
			return 0, err
		}
		latest = max(latest, v)
	}
	for _, m := range gm {
		latest = max(latest, m.Version)
	}
	return latest, nil
}

func checkVersion(ctx context.Context, db *sql.DB, latest int64) (int64, error) {
	from, err := appliedVersion(ctx, db)
	if err != nil {
		return 0, err
	}
	if from > latest {
		return from, fmt.Errorf("%w: o banco está na migração %d e esta versão conhece até a %d; atualize o Paprika ou restaure um backup", ErrNewerDatabase, from, latest)
	}
	return from, nil
}

func migrateDB(ctx context.Context, db *sql.DB, path string, key []byte, files fs.FS, gm []*goose.Migration) (migrationRun, error) {
	var run migrationRun
	latest, err := latestMigration(files, gm)
	if err != nil {
		return run, err
	}
	run.From, err = checkVersion(ctx, db, latest)
	run.To = run.From
	if err != nil || run.From == latest {
		return run, err
	}
	release, err := lockMigrations(ctx, db)
	if err != nil {
		return run, err
	}
	defer release()
	run.From, err = checkVersion(ctx, db, latest)
	run.To = run.From
	if err != nil || run.From == latest {
		return run, err
	}
	hadData, err := tableExists(ctx, db, "documents")
	if err != nil {
		return run, err
	}
	if hadData && path != "" {
		run.Backup = backupPath(path, run.From, latest)
		if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, sqlitedriver.URI(run.Backup, key)); err != nil {
			return run, fmt.Errorf("backup antes de migrar (%s): %w", run.Backup, err)
		}
	}
	p, err := newMigrationProvider(db, files, gm)
	if err != nil {
		return run, err
	}
	results, err := p.Up(ctx)
	run.Applied = len(results)
	if err != nil {
		if partial, ok := errors.AsType[*goose.PartialError](err); ok {
			run.Applied = len(partial.Applied)
		}
		return run, err
	}
	run.To = latest
	return run, nil
}

func appliedVersion(ctx context.Context, db *sql.DB) (int64, error) {
	ok, err := tableExists(ctx, db, "goose_db_version")
	if err != nil || !ok {
		return 0, err
	}
	var v int64
	err = db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version_id), 0) FROM goose_db_version WHERE is_applied = 1`).Scan(&v)
	return v, err
}

func backupPath(path string, from, to int64) string {
	base := fmt.Sprintf("%s.v%d-to-v%d.%s", path, from, to, time.Now().UTC().Format("20060102T150405Z"))
	name := base + ".bak"
	for i := 2; ; i++ {
		if _, err := os.Stat(name); errors.Is(err, fs.ErrNotExist) {
			return name
		}
		name = fmt.Sprintf("%s-%d.bak", base, i)
	}
}

func tableExists(ctx context.Context, db *sql.DB, name string) (bool, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&n)
	return n > 0, err
}

func lockMigrations(ctx context.Context, db *sql.DB) (func(), error) {
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS paprika_migration_lock (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  owner      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`); err != nil {
		return nil, err
	}
	var b [8]byte
	_, _ = rand.Read(b[:])
	owner := hex.EncodeToString(b[:])
	deadline := time.Now().Add(migrationLockTimeout)
	for {
		now := time.Now()
		res, err := db.ExecContext(ctx, `INSERT INTO paprika_migration_lock(id, owner, expires_at) VALUES (1, ?, ?)
ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
WHERE paprika_migration_lock.expires_at < ?`, owner, now.Add(migrationLockLease).UnixMilli(), now.UnixMilli())
		if err != nil && !isBusy(err) {
			return nil, err
		}
		if err == nil {
			if n, _ := res.RowsAffected(); n == 1 {
				return func() {
					_, _ = db.Exec(`DELETE FROM paprika_migration_lock WHERE id = 1 AND owner = ?`, owner)
				}, nil
			}
		}
		if now.After(deadline) {
			return nil, fmt.Errorf("outro processo está migrando o banco há mais de %s", migrationLockTimeout)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}

func connect(db *sql.DB) error {
	deadline := time.Now().Add(5 * time.Second)
	for {
		err := db.Ping()
		if err == nil || !isBusy(err) || time.Now().After(deadline) {
			return err
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func isBusy(err error) bool {
	s := err.Error()
	return strings.Contains(s, "SQLITE_BUSY") || strings.Contains(s, "database is locked")
}

// federationExchangeTables hold what federation exchanges with other servers: who follows each library
// published here, which libraries this instance follows, the cache of remote actors and their keys, the delivery
// queue and the blocks. announced_* on federated_libraries record what the followers were already told.
func federationExchangeTables(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS federation_followers (
  library_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  actor      TEXT NOT NULL,              -- the follower's actor URI
  inbox      TEXT NOT NULL,              -- where to deliver: its shared inbox when it has one
  paprika    INTEGER NOT NULL DEFAULT 0, -- 1 when its server is a Paprika: it gets the LibraryVersion, others the Note
  follow_id  TEXT NOT NULL,              -- id of its Follow, for Undo
  created_at INTEGER NOT NULL,
  PRIMARY KEY (library_id, actor)
);
CREATE TABLE IF NOT EXISTS federation_following (
  actor        TEXT PRIMARY KEY,         -- the followed library actor's URI
  acct         TEXT NOT NULL,            -- handle@host as typed
  inbox        TEXT NOT NULL DEFAULT '',
  outbox       TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL,            -- new | pending | accepted | rejected | polling | unfollow
  follow_id    TEXT NOT NULL DEFAULT '',
  library_id   TEXT,                     -- the local copy, once a version came in
  last_version INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT NOT NULL DEFAULT '',
  polled_at    INTEGER NOT NULL DEFAULT 0,
  withdrawn_at INTEGER,                  -- the author withdrew it (Delete); the copy stays, read-only
  created_at   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS federation_actors (
  uri        TEXT PRIMARY KEY,
  inbox      TEXT NOT NULL,
  shared_inbox TEXT NOT NULL DEFAULT '',
  outbox     TEXT NOT NULL DEFAULT '',
  key_id     TEXT NOT NULL DEFAULT '',
  public_pem TEXT NOT NULL DEFAULT '',
  software   TEXT NOT NULL DEFAULT '',   -- NodeInfo software name of its server, '' until asked
  fetched_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS federation_actors_key ON federation_actors(key_id);
CREATE TABLE IF NOT EXISTS federation_deliveries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,              -- the local actor that signs: "instance" or a library id
  inbox      TEXT NOT NULL,
  body       TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  next_at    INTEGER NOT NULL,
  last_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS federation_deliveries_next ON federation_deliveries(next_at);
CREATE TABLE IF NOT EXISTS federation_blocks (
  kind       TEXT NOT NULL CHECK (kind IN ('domain', 'actor')),
  value      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kind, value)
)`)
	if err != nil {
		return err
	}
	return addColumns(ctx, tx, []columnAdd{
		{"federated_libraries", "announced_version", `ALTER TABLE federated_libraries ADD COLUMN announced_version INTEGER NOT NULL DEFAULT 0`},
		{"federated_libraries", "announced_profile", `ALTER TABLE federated_libraries ADD COLUMN announced_profile TEXT NOT NULL DEFAULT ''`},
	})
}

// exploreTables hold Explore: the libraries this instance announces on the gossip topic, and the signed
// entries heard there, one per (publisher key, library), keeping the newest. exploreIndex indexes them for search.
func exploreTables(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS explore_published (
  library_id   TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  tags         TEXT NOT NULL DEFAULT '[]', -- JSON array of short tags
  license      TEXT NOT NULL DEFAULT '',   -- SPDX expression
  published_at INTEGER NOT NULL,
  announced_at INTEGER NOT NULL DEFAULT 0, -- last time an entry went out
  announced_version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS explore_entries (
  publisher   TEXT NOT NULL,               -- ed25519:<base64url>, the key that signs the entry and the packages
  library     TEXT NOT NULL,
  version     INTEGER NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  license     TEXT NOT NULL DEFAULT '',
  components  INTEGER NOT NULL DEFAULT 0,
  actor       TEXT NOT NULL DEFAULT '',    -- ActivityPub actor to follow, when the publisher has a public address
  ticket      TEXT NOT NULL DEFAULT '',    -- Iroh blob ticket of the package
  size        INTEGER NOT NULL DEFAULT 0,
  time        INTEGER NOT NULL,            -- Unix seconds, signed
  expires     INTEGER NOT NULL,            -- Unix seconds, signed
  raw         TEXT NOT NULL,               -- the signed entry as received
  received_at INTEGER NOT NULL,
  PRIMARY KEY (publisher, library)
);
CREATE INDEX IF NOT EXISTS explore_entries_expires ON explore_entries(expires)`)
	return err
}

// exploreIndex indexes the heard entries for search and keeps the blocks: the person's own and the ones
// from signed block lists they subscribe to (source is the list URL, empty for their own).
func exploreIndex(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE VIRTUAL TABLE IF NOT EXISTS explore_entries_fts USING fts5(
  name, description, tags, content = 'explore_entries', content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS explore_entries_fts_insert AFTER INSERT ON explore_entries BEGIN
  INSERT INTO explore_entries_fts(rowid, name, description, tags) VALUES (new.rowid, new.name, new.description, new.tags);
END;
CREATE TRIGGER IF NOT EXISTS explore_entries_fts_delete AFTER DELETE ON explore_entries BEGIN
  INSERT INTO explore_entries_fts(explore_entries_fts, rowid, name, description, tags) VALUES ('delete', old.rowid, old.name, old.description, old.tags);
END;
CREATE TRIGGER IF NOT EXISTS explore_entries_fts_update AFTER UPDATE ON explore_entries BEGIN
  INSERT INTO explore_entries_fts(explore_entries_fts, rowid, name, description, tags) VALUES ('delete', old.rowid, old.name, old.description, old.tags);
  INSERT INTO explore_entries_fts(rowid, name, description, tags) VALUES (new.rowid, new.name, new.description, new.tags);
END;
INSERT INTO explore_entries_fts(explore_entries_fts) VALUES ('rebuild');
CREATE TABLE IF NOT EXISTS explore_blocklists (
  url        TEXT PRIMARY KEY,           -- https URL of the signed list
  key        TEXT NOT NULL,              -- ed25519:<base64url> that must sign it
  name       TEXT NOT NULL DEFAULT '',
  added_at   INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL DEFAULT 0,
  issued     INTEGER NOT NULL DEFAULT 0, -- the list's own time; an older one is refused
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS explore_blocks (
  kind     TEXT NOT NULL,                -- publisher | library (value publisher/library)
  value    TEXT NOT NULL,
  source   TEXT NOT NULL DEFAULT '',     -- '' for the person's own, else the list URL
  reason   TEXT NOT NULL DEFAULT '',
  added_at INTEGER NOT NULL,
  PRIMARY KEY (kind, value, source)
)`)
	return err
}
