🇺🇸 English | [🇧🇷 Português](README.pt-BR.md)

# Paprika server in Go

The Paprika server: every MCP tool ([the list](../docs/en-US/mcp.md#mcp-tools)) (stdio and Streamable HTTP at `/mcp`), atomic operations with shared undo/redo, the WebSocket protocol of the canvas (`/ws`), the HTTP API, and lint, export and screenshot. Data lives in **SQLite**; `.paprika.json` files go in and out with `import` and `export`. It started as a port of the former TypeScript server, removed once the Go one covered everything. Why and how: [ADR 0001](../docs/en-US/adr/0001-go-server-sqlite.md).

## Build and run

Requirements: Go 1.26+ (the `go` command downloads the toolchain if needed). Screenshots and raster exports are drawn by the `paprika-render` sidecar (`crates/render`, built by `pnpm build`; `$PAPRIKA_RENDER` or next to the binary), with no browser ([ADR 0012](../docs/en-US/adr/0012-server-render-without-chromium.md)). `import_html` with `computed: true` uses the built-in CSS parser in `internal/core` (no Chromium).

```bash
pnpm install && pnpm build            # builds the web app (apps/web/dist/client) and the server (pnpm go:build)
                                      # → server/bin/paprika

B=server/bin/paprika
$B import packages/e2e/fixtures/demo.paprika.json --db design.db   # prints the document id
$B serve --db design.db
# canvas: http://127.0.0.1:4777   ·   MCP: http://127.0.0.1:4777/mcp
$B export --db design.db -o design.paprika.json       # back to a file, e.g. to commit it
```

Connect an agent over HTTP:

```bash
claude mcp add --transport http paprika http://127.0.0.1:4777/mcp
```

or over stdio:

```json
{ "mcpServers": { "paprika": { "command": "<PATH>/server/bin/paprika", "args": ["mcp", "--db", "<PATH>/design.db"] } } }
```

## Commands

| Command | What it does |
|---|---|
| `paprika serve [--db F] [--doc ID] [--port 4777] [--host 127.0.0.1] [--web DIR] [--team] [--login] [--backup-to D]` | Canvas, HTTP API, MCP over HTTP and WebSocket (`paprika serve --help` lists every flag) |
| `paprika mcp [--db F] [--doc ID] [--port 4777] [--no-ui] [--url U]` | MCP over stdio; also serves the canvas if the port is free. When the database has login (`<db>.keys`) or `--url` is given, it forwards to the running server instead, with `$PAPRIKA_AGENT_TOKEN` |
| `paprika import FILE.paprika.json [--db F] [--replace]` | Validates and stores a document (history starts empty) |
| `paprika export [--db F] [--doc ID] [--root ID] [-o FILE]` | Writes the document as `.paprika.json` (stdout without `-o`) |
| `paprika list [--db F]` | Lists the documents in the database |
| `paprika backup --to DIR\|s3://BUCKET/PREFIX [--db F] [--keep-daily 7] [--keep-weekly 4]` | Writes an encrypted backup into a folder or an S3-compatible bucket ([Backups](#backups)); `paprika backup export-key` prints the key |
| `paprika restore FILE.paprika-backup [--db F] [--key K]` | Restores a backup into a database that does not exist yet |
| `paprika lib export LIBRARY_ID [--db F] [--version N] [-o FILE] [--license SPDX] [--author NAME] [--key K]` | Writes a published library version as a signed `.paprika-lib` package ([Library packages](#library-packages)) |
| `paprika lib import FILE.paprika-lib [--db F] [--accept-new-key]` | Checks a library package and adds its library, or a new version of a library from outside |
| `paprika lib rotate-key [--db F] [--key K] [--port P]` | Replaces the publisher key, with the old one signing the handover |
| `paprika setup-link [--port 4777] [--open URL]` | Prints a one-time link that reserves the first login setup for the browser that opens it (Docker, [Login](#login-experimental)) |
| `paprika key-file --out FILE [--db F]` | After the password, writes the key file `serve --login --key-file` starts unlocked with |
| `paprika federation consent\|off\|status\|publish ID --handle H\|withdraw ID\|follow @H@S\|unfollow @H@S\|poll\|block domain\|actor V\|unblock domain\|actor V [--db F]` | Federation over ActivityPub, opt-in: accept the risks, turn it off, see it, publish or withdraw a library, follow or unfollow a library on another server, read the followed outboxes now, block or unblock a domain or an actor ([federation](../docs/en-US/federation.md)); `serve --federation-listen ADDR` starts the listener |
| `paprika explore consent\|off\|status\|publish ID [--tags T] [--license SPDX]\|withdraw ID\|list\|search [WORDS] [--tag T]\|block\|unblock publisher\|library V\|blocks\|blocklist add URL --key K\|remove URL\|list\|sign FILE --key K [--db F]` | Explore (Community), opt-in and separate from federation: accept the risks, turn it off, see it, announce or stop announcing a library on the gossip topic, list and search the entries heard, block a publisher or a library, subscribe to or sign a block list ([explore](../docs/en-US/explore.md)); `serve` joins the topic while the consent holds |

Every command has its own `--help` (`paprika serve --help`, `paprika help export`). Flags may come before or after positionals. `paprika version` and `-v`/`--version` print the version. Help text is in Portuguese for now.

Shell completion for bash, zsh and fish:

```bash
source <(paprika completion bash)
paprika completion zsh > "${fpath[1]}/_paprika"
paprika completion fish > ~/.config/fish/completions/paprika.fish
```

An unknown command exits with code 2 and suggests the closest one; a bad flag or any runtime error exits with code 1.

Defaults: `--db` is `./paprika.db` (or `$PAPRIKA_DB`); `--doc` is the most recently updated document, and an empty one is created when the database is empty. `--web` (a folder whose entry is `_shell.html` or `index.html`) falls back to `$PAPRIKA_WEB_ROOT` and then to the app (`apps/web/dist/client`, or `web` next to the binary).

## Storage

| Table | Content |
|---|---|
| `documents` | id, format, name, `root_ids` (JSON), version, timestamps |
| `tokens` | one row per token: name, JSON value, order |
| `modes` | one row per theme mode (`document.modes`): name, order and the tokens it overrides as JSON |
| `nodes` | one row per node: id, `parent_id`, `type`, `name`, order and the validated node JSON in `data` |
| `history` | undo and redo stacks: actor, label, ops, inverse ops, time |

Every change (document + history) is one SQLite transaction, committed before the agent or the canvas gets an answer, so undo/redo survives restarts. Only changed nodes, tokens and modes are rewritten. Two processes on the same database (`serve` + `mcp`) pick up each other's commits within ~300 ms (`PRAGMA data_version`). The tables are meant to be read with plain SQL, e.g. `sqlite3 design.db "SELECT id, name FROM nodes WHERE type = 'text'"`; write through the server so validation and history apply.

### Migrations

The schema is versioned with [goose](https://github.com/pressly/goose) ([ADR 0014](../docs/en-US/adr/0014-sqlite-migrations-goose.md)); `goose_db_version` holds the applied versions. `OpenDB` brings the database up to date on open:

- Up to date: nothing runs.
- Behind: it takes `paprika_migration_lock` (one process migrates, the others wait up to 30 s), copies the database to `<db>.v<from>-to-v<to>.<UTC time>.bak` with `VACUUM INTO` when it already has documents, then applies the missing migrations, each in its own transaction. A failed migration is rolled back and retried on the next open.
- Ahead (written by a newer Paprika): it refuses to open. Update Paprika or restore a `.bak`.

To change the schema, add the next version to `internal/server/migrations/`, never edit an applied one:

- SQL: `00003_short_name.sql` starting with `-- +goose Up`.
- Go (for data, e.g. rewriting the JSON in `nodes.data`): append `goose.NewGoMigration(3, &goose.GoFunc{RunTx: fn}, nil)` to `goMigrations` in `migrate.go`.

There are no down migrations; going back is restoring the backup. Add a test in `migrate_test.go` that opens a database at the previous version. The SQLite driver is `github.com/ncruces/go-sqlite3` (SQLite translated from WASM to pure Go, no cgo), registered with FTS5 in `internal/sqlitedriver`; open databases with `sql.Open("sqlite3", …)` after importing that package.

## Layout

```
cmd/paprika        CLI
contract/          MCP contract served verbatim (tool definitions, instructions, pt-BR guide) + measure script of @paprika/core
internal/jsonv     JSON values with JavaScript semantics (key order, number formatting, JSON.stringify)
internal/zod       the subset of zod v4 used by the core, with the same messages
internal/core      port of @paprika/core: schema, applyOps, History, nodeStyle, render/export, lint, outline, path
internal/server    SQLite store, MCP (JSON-RPC over stdio and HTTP), HTTP API, WebSocket, screenshot (paprika-render sidecar)
internal/…         backup, keystore and totp (login), team, federation and explore, libpkg (library packages), export, render, fonts, vision and visualdiff (image tools), aseprite, sqlitedriver
scripts/           fixture and measure-script generators (run with Node against the @paprika/core build)
```

## Tests and the reference core

`@paprika/core` (TypeScript) stays the reference: the canvas runs it, and `internal/core` must produce the same results. Three layers check the server:

1. **Golden fixtures** (`internal/core/testdata/golden.json`, from `scripts/gen-golden.mjs`): operation results and errors, zod error JSON, history, outline, lint, HTML, React, CSS of every node of 23 documents, path parsing/bounds, colors, SVG/HTML import, SVG export (from `layout(doc)`, plus optional synthetic measure overrides) and 500 seeded random steps. `go test` compares byte for byte.
2. **Black-box API suite** (`packages/e2e/test/api.test.ts`): MCP over HTTP and stdio (including the served contract), WebSocket, HTTP API and Host/Origin checks, run against a server process.
3. **Canvas E2E** (`packages/e2e/test/e2e`): Playwright drives the canvas served by the binary, including the WASM renderer.

```bash
pnpm go:test            # go vet + go test (fixtures, SQLite, MCP, HTTP, WebSocket)
pnpm test:api           # black-box API suite against server/bin/paprika
pnpm test:e2e           # canvas E2E against server/bin/paprika
pnpm check              # everything + fails if the fixtures or the measure script are stale
```

`PAPRIKA_SERVER_BIN=<path>` runs both suites against another binary.

After changing `packages/core`: `pnpm build && pnpm go:golden`, then make `pnpm go:test` pass again. The MCP contract (`contract/mcp.json`, `contract/guide.pt-BR.md`) is edited by hand: a new or changed tool updates it, its handler in `internal/server/mcp.go`, a Go test and a scenario in the API suite.

## Behavior notes

- `GET /api/health` returns `file` (the database path), `storage: "sqlite"` and `docId`. `GET /api/export` downloads the active document as `.paprika.json`.
- Workspaces are the documents of the database; opening one (`manage_workspace` with `action: "open"`, or the overview) loads that document's stored undo history.
- No file watching: edit a `.paprika.json` and `import --replace` it, or go through the server.
- `GET /mcp` answers 405 (stateless server without a standalone SSE stream; MCP clients handle it).
- A failing undo keeps its entry in the history instead of dropping it.

## Backups

`paprika backup --to <folder|s3://bucket/prefix>` (or `$PAPRIKA_BACKUP_TO`; `$PAPRIKA_BACKUP_DIR` still works) writes one encrypted archive, `paprika-<UTC time>.paprika-backup`, while the server keeps running ([ADR 0015](../docs/en-US/adr/0015-access-encryption-backups.md), [ADR 0021](../docs/en-US/adr/0021-account-keys-backups.md), PAP-A-179):

- **What goes in:** a consistent copy of the database (`VACUUM INTO`, the WAL included), the login keystore `<db>.keys` when there is one, and the team folder (`<db>.team/` or `--team-dir`). A `manifest.json` inside lists each file with its size and SHA-256.
- **Format `paprika-backup/1`:** a text line with the format, a JSON line with the public header (format, time, recipient), then a tar.gz encrypted with [age](https://age-encryption.org) to a hybrid post-quantum public key (ML-KEM-768 + X25519, age's `age1pq1…` recipients; plain X25519 is deprecated in age 1.4). Without the private key nothing in it can be read. The file is written as `.partial` and renamed when complete, with mode 0600.
- **The key, without login:** the first backup creates `<db>.backup-key` (mode 0600; a looser mode is refused) and says so. **Keep a copy somewhere else** (`paprika backup export-key` prints it): without it the backups do not open. `--key` picks another file, and `paprika restore --key -` reads the key from stdin.
- **The key, with login** ([ADR 0021](../docs/en-US/adr/0021-account-keys-backups.md), D1): the backup key lives in the keystore. The first unlock creates it, or moves an existing `<db>.backup-key` into it, and writes its public half to `<db>.backup-pub`, so `paprika backup` runs with no password. Each archive carries a copy of the sealed keystore in its public header, so **the password or a recovery code opens it**: nothing else has to be kept. `paprika backup` before the first unlock says to unlock once. An old `<db>.backup-key` stays where it was (backups made before login still need it); delete it once you no longer need those. `paprika backup export-key` then asks for the password or a code. Whoever holds an archive can try to guess the password offline, which is why it needs 12 characters or more and Argon2id is slow on purpose; recovery codes cannot be guessed.
- **Retention:** after each backup, the destination keeps the newest one, the newest of each of the last `--keep-daily` days (7) and the newest of each of the last `--keep-weekly` ISO weeks (4). Only files named like an archive are ever deleted.
- **Restore:** `paprika restore <file> --db <new path> [--key <saved key>]` asks for the password or a recovery code when the archive came from an instance with login (on the terminal without echo, or one line on stdin), and otherwise uses the key file. It refuses if the database, `<db>-wal`, `<db>.keys` or the team folder already exist. It checks every file against the manifest and runs `PRAGMA integrity_check` on the database before anything is put in place, so a wrong key or a damaged file leaves nothing behind. A database from an older version is migrated on the next `serve`, with the usual pre-migration copy. The restored instance unlocks with the same password; after a restore with a recovery code, unlock with that code and pick a new password, which retires the code.
- **S3-compatible destination** (PAP-A-180): `--to s3://bucket/prefix` sends the archive to AWS S3, Cloudflare R2, Backblaze B2, MinIO or any S3-compatible store, and applies the retention there. Credentials come only from the environment, never from a flag: `PAPRIKA_BACKUP_S3_ACCESS_KEY_ID` and `PAPRIKA_BACKUP_S3_SECRET_ACCESS_KEY` (or the usual `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`), the endpoint from `PAPRIKA_BACKUP_S3_ENDPOINT` (or `AWS_ENDPOINT_URL_S3`/`AWS_ENDPOINT_URL`; AWS when empty, e.g. `https://<account>.r2.cloudflarestorage.com` for R2) and the region from `PAPRIKA_BACKUP_S3_REGION` (or `AWS_REGION`). Plain `http://` is accepted only for `localhost`. The archive is built next to the database, uploaded, and the local copy removed; an object with the same name is never overwritten. The archive is encrypted before it leaves, so the bucket only ever holds ciphertext. To restore, download the archive first (`aws s3 cp`, `rclone` or the provider's console) and run `paprika restore` on it.
- **Schedule in `serve`** (PAP-A-180): `paprika serve --backup-to <folder|s3://…>` (or `$PAPRIKA_BACKUP_TO`) backs up every `--backup-every` (24h by default; `0` turns it off), with the default retention. The first run is due one interval after the newest archive already in the destination, or right away when there is none. A failed run is retried after 15 minutes. With login, it waits for the first setup and unlock (the backup key is created then) and runs as soon as it happens. `GET /api/backup/status`, behind the same access rules as the rest of `/api`, returns `{configured, destination, everySeconds, retention, running, waiting, next, last: {at, ok, file, size, error}}`; the destination is shown without credentials, and `{configured: false}` means no schedule. `POST /api/backup/run` moves the next scheduled backup to now (`202` with the status; `409` without a schedule or while one runs). The app shows all of this in **Settings › Backups**.
- **Docker:** `docker exec <container> /app/paprika backup --to /data/backups` (the image already sets `PAPRIKA_DB`), then copy the folder out; or set `PAPRIKA_BACKUP_TO` (and the S3 variables) on the container for the schedule.

## Library packages

`paprika lib export` writes one published version of a library as a `.paprika-lib` file, format `paprika-lib/1` ([ADR 0020](../docs/en-US/adr/0020-community-federation.md), section 1; PAP-A-167): a zip with `manifest.json`, its ed25519 `signature`, the version's `snapshot.json` and `summary.json`, each part hashed with BLAKE3 in the manifest. Without `--version` it takes the latest; without `-o` the file is `<id>-v<version>.paprika-lib`. `--license` takes an SPDX expression and `--author` the name people see.

- **The publisher key:** the first export creates `<db>.publisher-key` (ed25519, mode 0600; a looser mode is refused) and prints its fingerprint. Whoever imports your packages recognizes you by it, so **keep a copy somewhere else**. `--key` picks another file. Every backup carries it. With login it lives in the keystore instead: the first unlock copies an old file in (delete the file once a new backup exists), or the first package the server signs creates it there, and `paprika lib export` asks for the password to read it. With login, `paprika lib rotate-key` asks for the owner's password (and 2FA code when enabled) and rotates the key through the running server (`POST /api/auth/publisher-key/rotate`), keeping the previous key in the keystore and the rotation chain in `<db>.publisher-key.rotations` (PAP-A-212).
- **Import** checks the signature and every hash before writing anything, validates the snapshot against the document schema and refuses what would make Paprika fetch from outside: images and assets on another server, SVG images, `url()` or `@import` in any value. Caps: 64 MiB per package, 128 MiB per part once unpacked. The library keeps its id and the version keeps its number, notes and fingerprint; the author (or the key fingerprint) shows as who published it. A local library with the same id is never replaced.
- **Trust** (PAP-A-168): an imported library records where it came from and the publisher key it follows (`library_origins`), shown as `origin` and `readOnly` on the library. It is **read-only**: changes, undo, rename, description and publish are refused (403 over HTTP), and it is not exported again under another key. Importing a later package of the same library adds the new version and updates the live library, when it is signed by the same key or by a key that one handed over to; any other key is refused unless you check with the publisher and pass `--accept-new-key`. A version number already here with other content, or older than the latest, is refused; the same package twice changes nothing.
- **Rotating your key:** `paprika lib rotate-key` makes a new publisher key, the old one signs the handover and stays in `<key>.prev`, and the chain goes into `<key>.rotations`. Every later export carries the chain, so whoever imported your libraries takes the new versions without asking.

## Login (experimental)

`paprika serve --login` (or `PAPRIKA_LOGIN=1`) turns on the owner profile of [ADR 0015](../docs/en-US/adr/0015-access-encryption-backups.md) (PAP-A-182). The app shows the first setup and unlock screens (PAP-A-185); the HTTP flow underneath is:

- Without `<db>.keys` the instance is in **setup**: `/api/*`, `/ws` and `/mcp` answer `423`. The first browser that opens a page over loopback gets a `paprika_setup` cookie, valid for 30 minutes; a second browser is refused, and after the window only a restart opens another. `Authorization: Bearer <PAPRIKA_TOKEN>` can claim the setup too. When the browser is not on loopback (Docker's port mapping, PAP-A-197), `paprika setup-link`, run on the server's computer (inside the container: `docker compose exec paprika /app/paprika setup-link`), asks `POST /api/auth/setup-link` (answered only over loopback, `403` otherwise) for a link `/?setup=<code>` that works once within 10 minutes and claims the setup for whoever opens it; a new link cancels the previous one, and with a claim or an owner in place it answers `409`. `GET /api/auth/state` reports `setup.docker` so the app can show the command.
- `POST /api/auth/setup` `{name, password}` (12 characters or more) returns 6 recovery codes and writes nothing; `POST /api/auth/setup/confirm` `{code}` with one of them writes `<db>.keys` (mode 0600) and the `profile` row, and signs the browser in.
- After a restart the instance is **locked** (`423`, and a JSON-RPC error on `/mcp`, also for the token). `POST /api/auth/unlock` `{password}` unlocks it and signs in; `{code, newPassword}` spends a recovery code and sets a new password. Five wrong attempts from one address start a wait that doubles up to 15 minutes (`429` with `Retry-After`).
- Once unlocked, a browser needs its `paprika_session` cookie (`HttpOnly`, `SameSite=Strict`, plus `Secure` on every remote, proxied or TLS request; omitted only on direct plain-HTTP loopback so WebKitGTK and WKWebView store it; 24 hours idle, 7 days at most) and agents keep using `PAPRIKA_TOKEN`. `GET /api/auth/state` tells which state the instance is in; `POST /api/auth/logout`, `/lock`, `/password` `{current, new}` and `/recovery-codes` `{password}` do what they say. A password change ends the other sessions. For the settings panel (PAP-A-184), with the owner signed in: `GET /api/auth/sessions` lists the open browser sessions (user agent, address, created and last seen, the current one first), `POST /api/auth/sessions/<id>/end` ends one, `POST /api/auth/sessions/end-others` ends all but the current one, and `POST /api/auth/profile` `{name}` renames the owner.
- **Agent tokens** (PAP-A-183): with the owner signed in, `POST /api/auth/agents` `{name, scope, expiresInDays}` creates a token for one agent and returns it once (`ppk_…`); only its SHA-256 is stored. `scope` is `viewer` (read-only tools), `commenter` (also answers pins) or `editor` (the default); `expiresInDays` is 1 to 365, or 0 for no expiry. The agent sends `Authorization: Bearer ppk_…` to `/mcp` only, and its edits are signed with the token's name instead of the client's. `GET /api/auth/agents` lists them without the secret, and `POST /api/auth/agents/<id>/revoke` revokes one. The database gains the `agent_tokens` table (migration 8). `paprika mcp` over stdio no longer opens a database with login: it forwards each message to `http://127.0.0.1:<port>/mcp` (or `--url`) with `PAPRIKA_AGENT_TOKEN`, so a stdio agent gets the same lock, scope and name as an HTTP one.
- With `--team`, the sidecar starts only after the first unlock, with the member key from the keystore ([team sync](../docs/en-US/team-sync.md)).
- **Encrypted database** (PAP-A-186, part 1): when `--login` starts without a database file, the first setup creates it encrypted with SQLite's `adiantum` VFS (every page, the WAL and temporary files) under a random 32-byte key kept in the keystore (`db`). The server then starts without opening it: until the owner unlocks, only the app, `/api/health` and `/api/auth/*` answer, and the first unlock after a start opens the database. Locking from the app keeps it open; stopping the server closes it. The file can no longer be opened by the `sqlite3` tool, and **losing `<db>.keys` together with the password and every recovery code loses the data**: keep backups, which carry the keystore and open with the password or a code. `paprika backup`, `restore`, `list`, `export` and `import` ask for the password (or a code) when the database is encrypted; `paprika serve` without `--login` and `paprika mcp` with no server running refuse it. A database created before login stays in plain text until the migration (PAP-A-187). With `--team`, the team folder of an encrypted instance is sealed too, under a `team.data` key from the keystore ([team sync](../docs/en-US/team-sync.md)).
- **CLI authentication with 2FA and unlock-cycle reuse** (PAP-A-224): when login and TOTP/2FA are enabled, the first CLI invocation that accesses the encrypted database or keystore (`paprika backup`, `list`, `export`, `import`, `lib export`, `lib rotate-key`, `backup export-key`) asks for both the password and the 6-digit 2FA code (a recovery code still opens offline without 2FA). When a local unlocked `paprika serve --login` is running for that database, the first authentication establishes an ephemeral loopback CLI session (`POST /api/auth/cli/session`, token hash kept only in server memory, bearer token stored in `<db>.cli-session` with mode `0600` and carrying no cryptographic keys); subsequent CLI runs (`POST /api/auth/cli/keys`) reuse it without prompting again until the server locks (`POST /api/auth/lock`), restarts, changes password, enables 2FA, or unlocks with a recovery code. When the server is locked or stopped, the CLI unlocks `<db>.keys` locally and still enforces password + TOTP verification (`paprika key-file` and password-based `paprika restore` always verify locally and never use the HTTP CLI session).
- **Key file** (PAP-A-186, part 3): for a server that must restart with no one at the keyboard (a container, a service), `paprika key-file --out <path>` asks for the password (or a code) and writes the vault key to a new file with mode 0600; it never overwrites. `paprika serve --login --key-file <path>` (or `PAPRIKA_KEY_FILE`) then starts unlocked: the database opens, the team starts and agent tokens work right away, while a browser still needs the password. Locking from the app still locks until the password. The server refuses the file unless the keystore and an encrypted database already exist (the first setup always goes through the browser) and unless no one but the owner can read it (`chmod 600`; in Docker, owned by uid 65532, the container user). Whoever reads the file opens the data, so keep it out of backups and away from the database folder; a password change does not revoke it, deleting it does ([SECURITY.md](../SECURITY.md#threat-model-and-scope)).
- With a plain database, deleting `<db>.keys` turns the instance back to setup without losing data. In team mode, the member key created in the keystore goes with it, so the instance would need a new invite.

## Known limitations

- Floating-point math (`Math.pow`, `sin`, `cos`) can differ from V8 in the last bit; the fixtures pass today, but a path whose bounds land exactly on a rounding boundary could round differently.
- The WebSocket error for malformed JSON is worded differently from `JSON.parse`'s message.
- Login is experimental and off by default (see above): without it and without `PAPRIKA_TOKEN` the server answers anyone who reaches the port, so `--host` beyond loopback requires the token (or `--insecure-no-auth`).
