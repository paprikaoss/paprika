🇺🇸 English | [🇧🇷 Português](docs/pt-BR/SECURITY.md)

# Security policy

## Supported versions

Security fixes land on `main` and ship in the next release of the newest 1.x line: a patch (`1.0.1`) when the fix cannot wait for the next minor. Older releases are not patched; there are no maintained release branches. Upgrading within 1.x keeps your data and the MCP contract ([contract stability](docs/en-US/mcp.md#contract-stability-1x)).

| Version | Supported |
|---|---|
| newest `1.x` release | ✅ |
| `main` | ✅ |
| older `1.x` releases | ❌ (upgrade to the newest) |
| `0.x` | ❌ |

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub's **Private Vulnerability Reporting**:

1. Go to the repository's [Security tab](https://github.com/paprikaoss/paprika/security).
2. Click **Report a vulnerability** (or open [a new advisory draft](https://github.com/paprikaoss/paprika/security/advisories/new) directly).
3. Fill in the form. The report is visible only to you and the maintainer.

A useful report includes:

- the affected component (`server`, `packages/e2e`, `packages/core`, `apps/web`, `crates/…`) and commit;
- how Paprika was started (command, flags such as `--host`, stdio or HTTP MCP);
- steps to reproduce or a proof of concept;
- the impact you expect (what an attacker gains, and from where: same machine, LAN, a web page open in the browser, a malicious document, an MCP client).

## What to expect

This is a personal open-source project maintained on a best-effort basis. The goals are:

- an acknowledgement within **7 days**;
- an initial assessment (accepted, needs more info, or out of scope) within **14 days**;
- a fix, or a documented mitigation, as soon as practical for accepted issues, coordinated with you before anything is published.

Once fixed, the issue is disclosed through a GitHub Security Advisory. You will be credited unless you prefer otherwise.

## Threat model and scope

Paprika is a **local** tool: one owner, one instance, on a machine the owner controls. It has two modes, and the threat model depends on which one is running.

| | Without login (default today) | With login (`serve --login`, experimental) |
|---|---|---|
| Who can use the API | anyone who reaches the port (only loopback by default); with `PAPRIKA_TOKEN`, only who has the token | the owner after the password; agents with a per-agent token, within its scope; nobody while locked (`423`) |
| Data at rest | plain SQLite file and team folder | new instances: encrypted database and team folder; the keystore needs the password or a recovery code |
| Backups | `age`-encrypted | `age`-encrypted; the key is in the keystore |

### What protects what

- **Network.** The server binds to `127.0.0.1` by default and validates the `Host` and `Origin` headers to block DNS rebinding and CSRF from pages open in the browser. With `PAPRIKA_TOKEN` set, every surface (`/api/*`, `/ws`, `/mcp` and the app) requires it, as `Authorization: Bearer` or a browser cookie derived from it. `serve` refuses a non-loopback `--host` without it unless `--insecure-no-auth` is given.
- **Login** ([server README](server/README.md#login-experimental), [ADR 0015](docs/en-US/adr/0015-access-encryption-backups.md), [ADR 0021](docs/en-US/adr/0021-account-keys-backups.md)). The server starts locked. The owner unlocks with the password (and a 6-digit TOTP code when 2FA is on, or a one-use recovery code) and gets an `HttpOnly`, `SameSite=Strict` session cookie. Failed attempts slow down after 5. The first setup is reserved for the first loopback browser for 30 minutes. Agents use per-agent tokens (`ppk_…`, stored hashed) whose scope (viewer, commenter, editor) is checked on every MCP call. Locking ends every browser and CLI session and stops agents.
- **CLI sessions** (PAP-A-224). When login and 2FA are active, local CLI commands that read encrypted data or keystore keys require password + TOTP on the first run. While the local server stays unlocked, an ephemeral random CLI session token (hashed in server memory, stored as `0600` in `<db>.cli-session` with no vault or database keys inside) lets subsequent CLI runs reuse allowlisted operational keys (`db`, `publisher`, `backup`) over loopback without re-prompting. Locking the server, restarting, changing the password, enabling 2FA, or using a recovery code invalidates and removes the token immediately. The raw vault master key (`paprika key-file`) is never served over HTTP.
- **Keystore** (`<db>.keys`, mode `0600`). Random keys (database, team identity, team data, backup) live in a vault encrypted with XChaCha20-Poly1305. The vault key is wrapped by Argon2id(password) and by each of the 6 recovery codes. The password never is a key itself, so changing it does not re-encrypt data.
- **Database at rest.** With login, a new instance creates its SQLite database through an encrypting VFS ([Adiantum](https://github.com/ncruces/go-sqlite3/tree/main/vfs/adiantum)): the main file, the journal and the WAL are encrypted, temporary tables stay in memory. Adiantum is length-preserving and deterministic: it hides the content, but someone who keeps several copies of the file can tell which 4 KiB blocks changed, and it does **not** detect tampering (a changed block decrypts to garbage instead of failing).
- **Team folder at rest.** In encrypted mode the sidecar seals the operation log, `team.json` and `invites.json` with XChaCha20-Poly1305 under the `team.data` key, bound to the file name. A changed line is rejected.
- **Backups.** Archives are encrypted with `age` to the backup public key and carry the sealed keystore, so they open with the password or a recovery code. `age` does not prove who made an archive: anyone with the public key (`<db>.backup-pub`) can write one, so restore only archives you made.
- **Key file** (`paprika key-file`, `serve --key-file`). It holds the vault key, so the server can start unlocked with no one at the keyboard (the browser still asks for the password). It is accepted only for an instance already set up with an encrypted database, and only with mode `0600` (or stricter). Whoever reads it opens everything the keystore protects: it trades protection at rest for unattended restarts. Keep it off the backups and away from the database folder. Changing the password does not revoke it; delete the file instead.
- **Remember on this computer** (desktop app only, off by default). The same vault key, kept in the OS keychain (Keychain, Credential Manager, Secret Service) instead of a file, so the app window opens without the password. Anyone who can use your OS session opens the data; other browsers on the computer still ask for the password, because only the app window holds the per-launch secret that lets the server sign it in. The key travels between the shell and the server over the process pipes, never to disk or the logs. **Forget on this computer** deletes the entry; changing the password does not.

### Known gaps

- Databases created before login stay plain text until the owner encrypts them (`POST /api/auth/encrypt`, PAP-A-187), which also removes the old plain `key` files of the team folder. Until then the plain copy it leaves (`<db>.plain-*.bak`) reads like the old database: delete it after checking the workspaces. `addrs.json`, the agent capability file and an old `<db>.backup-key` stay plain text.
- While unlocked, the keys and the open database are in the server's memory. Locking ends sessions but keeps the database open until the process stops. Swap, core dumps and memory inspection by the same user or by root are not addressed.
- MCP clients (agents) are trusted to edit within their scope, but their input is still validated (zod schemas in TypeScript, the equivalent checks in Go) and every write is an atomic transaction.
- Screenshots and raster exports are drawn by the `paprika-render` sidecar, which fetches nothing; the server no longer bundles or launches Chromium (`import_html` with `computed: true` uses the built-in CSS parser). The server does reach out on its own in two cases: font files from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) the first time a family other than Inter is drawn, which can be turned off in **Settings › Fonts**, and the new version check, off by default and toggled in **About Paprika**. Federation and Explore are opt-in and covered by their own pages.

**In scope**, for example:

- bypassing the Host/Origin checks, or reaching the server from a web page or another origin;
- with `PAPRIKA_TOKEN` set, reading or changing data through any surface without the token or the access cookie;
- with login, using the API while locked, without a session or with an agent token beyond its scope; taking over the first setup from another browser; brute-forcing the password faster than the documented backoff;
- with login, reading the content of an encrypted database, sealed team file, keystore or backup without the password, a recovery code or the key file (for example from a stolen disk or a copied folder while the server is off);
- a crafted `.paprika.json` document, MCP call or WebSocket message that leads to code execution, file access outside the document/database, script injection in the canvas or in exported HTML/TSX, or a crash that corrupts data;
- path traversal or arbitrary file writes in the CLI, `import`/`export` or the store;
- SSRF or local file reads through the screenshot pipeline beyond the documented `https://` image fetch;
- SQL injection or data corruption in the Go server's SQLite storage.

**Out of scope**:

- anything that requires running with `--insecure-no-auth`, or publishing the Docker port beyond loopback without `PAPRIKA_TOKEN`, on an untrusted network: this is documented as unsafe;
- on a host where `PAPRIKA_TOKEN` is set, the first local browser (loopback) to open the app after a start receives the access cookie: another local user of the same machine who opens it first gets that access;
- an attacker who controls your user account or root while Paprika runs or is unlocked, or who can read the key file, a remembered key in the OS keychain, the MCP client configuration or a plain-text database;
- the gaps listed above (which blocks changed in an encrypted database, tampering that only garbles data, forged backups made with the public key);
- denial of service through huge documents sent by a trusted local client;
- vulnerabilities in third-party dependencies with no demonstrated impact on Paprika: please report those upstream.

## Safe harbor

Good-faith research that follows this policy, stays on your own machine and data, and gives a reasonable time to fix before disclosure will not be pursued or reported by the maintainer.
