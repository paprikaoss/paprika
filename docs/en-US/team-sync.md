🇺🇸 English | [🇧🇷 Português](../pt-BR/sincronizacao-time.md)

# Team sync (peer to peer)

Each person runs their own Paprika instance with their own agents. Team instances find each other over [Iroh](https://www.iroh.computer/) and converge on shared workspaces through a [Loro](https://loro.dev) CRDT, without a central server. For the design rationale, see [ADR 0004](adr/0004-p2p-team-sync.md).

```
 person A's machine                                   person B's machine
 ┌────────────── paprika serve --team ─────────────┐  ┌────────────── paprika serve --team ─────────────┐
 │ canvas ─ws─┐   agents ─MCP─┐                     │  │                                                 │
 │            ▼               ▼                     │  │                                                 │
 │       Store (applyOps, SQLite) ◄─► internal/team │  │  internal/team ◄─► Store (applyOps, SQLite)     │
 │                                   │ JSON lines   │  │       │ JSON lines                              │
 │                                   ▼              │  │       ▼                                         │
 │                    paprika-sync (Loro, keys) ◄═══╪══╪═► paprika-sync      QUIC: direct, or via relay   │
 └─────────────────────────────────────────────────┘  └─────────────────────────────────────────────────┘
```

## Running it

Build the `paprika-sync` sidecar, place it beside the `paprika` binary (or point `PAPRIKA_SYNC` to it), and start the server with `--team`:

```bash
cargo build --release --manifest-path crates/sync/Cargo.toml
cp crates/sync/target/release/paprika-sync server/bin/      # next to paprika, or set PAPRIKA_SYNC
server/bin/paprika serve --team --team-name Ana
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--team` | off | Starts the sidecar immediately at boot. When omitted, if `paprika-sync` is found beside `paprika` (or via `PAPRIKA_SYNC`), team mode activates on demand the first time you create or join a team in **Settings › Team** (and reconnects automatically on future boots once `team.json` exists). Without the binary, the server runs locally only. |
| `--team-dir` | `<db>.team/` | Directory for team files, invites, and sealed operation logs (the member key lives in the encrypted keystore). |
| `--team-name` | `$USER` (or owner profile name) | Display name shown to other members. When an owner profile name is configured (saved in Settings › Profile), it takes precedence and syncs to the team on change. |
| `--team-no-relay` | off | Disables public relays and DNS address lookup; restricts connections to loopback and LAN (used in tests). |
| `--team-bind` | any | UDP address for the Iroh endpoint, for example `127.0.0.1:0`. |

The Docker image already ships `paprika-sync` next to `paprika`. With Docker Compose, include `compose.team.yaml` (see [docker.md](docker.md#team-mode)).

## In Settings and on the canvas

Team management lives in **Settings › Team** (`apps/web/src/settings/settings-container.tsx`, reachable with `Ctrl+,` or from the home sidebar). When this instance is in a team, the workspace editor header displays a compact status chip (`Name · N online`) and, on shared workspaces where your role cannot edit, a read-only / comments-only badge; clicking the chip opens **Settings › Team**.

### Creating, joining, and sharing

- Before joining a team, **Settings › Team** lets you create a new team or paste an invite link (`paprika://join/…`) directly on the page to inspect a preview (team name, voice fingerprint, expiry, and your local key) and join. Expired or already-used links display explicit errors.
- Once in a team, **Settings › Team** shows the overall connection and sync status, a **Shared with the team** card listing your workspaces and libraries with individual toggles to share or unshare each one, and each member's network path (direct with RTT, via relay, or offline).
- Toggling a workspace or library off signs a `paprika-doc-share/1` entry in the team file and stops syncing new changes across the team while keeping an independent local copy on each device; toggling it back on resumes syncing cleanly. Only editors and admins can change what is shared; external read-only libraries cannot be shared.
- Agents running on each member's instance appear under that member's row, remote agents render live cursors on the canvas labeled `name @ person`, and remote team members viewing the same shared workspace and page render their live pointer cursor labeled with their display name.

### Invites, roles, and keys

- Open **Invite** (admins only) to generate a single-use link and QR code, pick the role the new member joins with, set an expiry (`15 min`, `1 h`, `24 h`, or `7 days`) with a live countdown, read the team fingerprint aloud to verify out of band, or revoke active links.
- Admins use the **…** menu on a member's row to change their role (reducing permissions asks for confirmation), hand the founding role over to another admin (founder only), or click **Remove from the team**.
- The **Your agents without a token may** card caps local agents' permissions (agents with a token use their token's scope instead). Non-founders also see **Leave the team** in the team overview card, which signs their own removal.
- **Team keys** lists every member's key, who added them, the agents each member runs, removed members, and rejected operations. It provides **Generate new key** on your own row and **Remove** on other rows (founder only), each behind a confirmation dialog.
- A removed instance displays a notice and stops offering invites.

## Roles and permissions

Every member holds one of four roles ([ADR 0018](adr/0018-team-roles.md)): `admin`, `editor`, `commenter`, or `viewer`. Every peer checks the sender's role when accepting an envelope, so permissions are enforced at the protocol level across the team.

| Role | Writes canvas document | Writes `<doc>/pins` & `<doc>/chat` | Invites, removes, changes roles |
| --- | --- | --- | --- |
| `admin` | yes | yes | yes |
| `editor` | yes | yes | no |
| `commenter` | no | yes | no |
| `viewer` | no | no | no |

### Enforcement and document splits

The local Go server rejects disallowed writes before they reach the sidecar. A viewer's instance blocks every write to a shared workspace, and a commenter's instance blocks every write except comments and chat messages. HTTP endpoints (`/api/ops`, workspace rename, pin routes, and `/api/chat`) respond with `403`, while MCP and WebSocket return an error naming the current role and directing the user to ask an admin. Unshared local workspaces stay writable. Even with this early local check, verification on receiving peers remains the authoritative rule.

Publishing a version of a shared library (`publish_library`, `POST /api/libraries/<id>/publish`) runs the same write check as a canvas edit: viewers and commenters receive HTTP `403`, and agents are checked against their cap. A dry run (`dryRun`) performs a read only (`PAP-A-149`).

Pins and workspace chat messages are stored in separate Loro subdocuments so commenters can comment and chat without write access to the canvas (`PAP-A-160`):

- The sidecar splits each incoming change set, routing `pin` and `reply` operations to `<doc>/pins` (log file `<doc>.pins.log`), `chat` messages to `<doc>/chat` (log file `<doc>.chat.log`), and all other changes to the canvas document.
- A deleted pin, reply, or chat entry is written as `{"$deleted": true}` so the deletion wins over older values.
- The `state` and `remote` payloads overlay `<doc>/pins` and `<doc>/chat` onto the canvas document so the Go server still works with one combined state.
- Pins written before this split remain in the canvas document and stay visible until edited; any new edit lands in `<doc>/pins`, with no separate migration commit.
- `docs`, `status`, and `share` never list or accept a `/pins` or `/chat` document id.

The canvas document accepts envelopes from `editor` and `admin` members, while `<doc>/pins` and `<doc>/chat` also accept `commenter` members (including agents capped at `commenter` via their member-signed certificate). A peer drops any disallowed envelope and counts it under `rejected` with the reason `may not write <doc>`.

### Role records in the team file

```json
"members":    [{"key": "<key>", "name": "Bruno", "addedBy": "<admin key>", "at": 1795300000, "role": "commenter", "sig": "<hex>"}],
"roles":      [{"key": "<key>", "role": "viewer", "by": "<admin key>", "at": 1795300700, "upto": {"<doc>": {"<author>": 12}}, "sig": "<hex>"}],
"handovers":  [{"from": "<founder key>", "to": "<admin key>", "at": 1795300800, "sig": "<hex>"}],
"rolesSince": {"by": "<founder key>", "at": 1795300100, "sig": "<hex>"}
```

- Only an admin can create invites, and each invite carries a role (`editor` by default, never `admin`). A member entry containing `role` is signed over `paprika-member/2` (all `/1` fields plus the role) and counts only if the signer was an admin at `at`.
- The founder signs `rolesSince` the first time a build with role support opens the team. Roleless member entries created before `rolesSince` remain valid so existing teams keep their members; any entry after it must be signed by an admin.
- Admins sign role changes over `paprika-role/1`. A member's effective role is their latest valid change, falling back to their invite role, or `editor` for older entries. The founder is always `admin`.
- Demoting a member includes an `upto` cut taken from the signer's log, matching how removals work: envelopes up to the cut are checked under the old role, and later envelopes under the new role. Promoting a member needs no cut.
- The founder can transfer the founder chain to another admin by signing a handover over `paprika-handover/1`. The former founder remains an `admin` and can then leave the team.
- Peers replay authority (founder chain, admins, removals, rotations, and handovers) in `at` order so each action counts only if its signer held the required permission at that point. Every new signature picks an `at` strictly later than all existing timestamps in the team file, preventing an action after a promotion from being ordered before it under clock skew.

## Team file, invites, and keys

### Team file

```json
{"id": "<16-byte hex>", "name": "Estúdio Norte", "founder": "<key>", "nonce": "<hex>",
 "members": [{"key": "<key>", "name": "Ana", "addedBy": "<key>", "at": 1795300000, "sig": "<hex>"}]}
```

The team `id` is the first 16 bytes of the SHA-256 hash of `paprika-team/1`, the founder key, and `nonce`, which prevents another founder from claiming the same id.

A member entry is valid when `addedBy` is the founder or another valid member and `sig` verifies over `paprika-member/1`, team id, `key`, `name`, `addedBy`, and `at`. Merging two team files takes the union of their valid entries.

### Invites

An invite link uses this format:

```
paprika://join/<team id>?n=<team name>&a=<inviter address, base64url JSON>&s=<secret>&e=<expiry, unix seconds>
```

The inviter stores only the SHA-256 hash of the secret, its expiry timestamp, and whether it has been used.

To join, the invitee dials the inviter on ALPN `paprika/join/1` and sends `{team, secret, name, app, format}`. The inviter verifies the secret, expiry, single-use status, and format compatibility, then signs the new member entry and replies with the team file, the other members' addresses, and its own `app` and `format`. The joiner verifies the inviter's versions before saving the team file.

### Removing a member

The team file stores `removals` and `rotations` (omitted from the JSON while empty so older files still load cleanly):

```json
"removals":  [{"key": "<key>", "by": "<founder key>", "at": 1795300500, "upto": {"<doc>": {"<author>": 12}}, "sig": "<hex>"}],
"rotations": [{"old": "<key>", "new": "<key>", "at": 1795300600, "upto": {…}, "sigOld": "<hex>", "sigNew": "<hex>"}]
```

The founder chain starts at the original founder key and follows each key it rotated or handed over to. Any admin can remove members, while the current founder cannot be removed and cannot leave until handing over the founding role.

An admin (or a member leaving voluntarily) signs a removal over `paprika-remove/1`, team id, `key`, `by`, `at`, and the canonical JSON of `upto`, ending that key's membership. Member entries remain valid only if their signer had not left before the entry's `at`. Like member entries, removals and rotations merge by taking the union of entries with valid signatures.

The `upto` field records the cut point: for each workspace and author key (both the member's key and their agents' keys), it stores the highest sequence number still accepted from the departing key. Because it comes from the signer's own log, newcomers can still replay earlier history while rejecting any later envelopes (`rejected`). Envelopes created by the removed member that the founder had not yet received are lost for any peers that did not already have them.

When a removed instance receives the updated team file, it closes its peer connections and reports `team.member: false` in its status. Its local changes stay on that device, and other peers close their connections to the removed key.

### Rotating a key

A key rotation is signed by both the old key and the new key over `paprika-rotate/1` (with the same team, key, `at`, and `upto` fields). The new key inherits the old key's name and rights, and the old key is retired. Only the first rotation for a given old key is valid, and a rotation signed after the key was removed is ignored.

Rotation follows this sequence:

1. The sidecar checks that at least one other team member is online (unless it is a team of one); otherwise it refuses to rotate because the new key would reach no one.
2. It writes the new key to `key.next`, saves the updated team file, revokes all active invites (whose links still embed the old address), pushes the team file to connected peers, and returns.
3. The Go server restarts the sidecar. On startup, the sidecar adopts `key.next` only if the team file contains the matching rotation. Known peer addresses stay in `addrs.json` for initial dials after restart.

### Key storage

The sidecar starts only after the owner unlocks the instance. Instead of reading a key file from disk, it receives the member key over stdin (`--key-stdin`, first line `{"key": "<hex>", "next": "<hex>"}`) from the keystore entry named `iroh`.

- A fresh instance never writes a `key` file on disk. An existing instance copies its `key` (and `key.next`) into the keystore on first unlock, leaving the old file in place until the migration in `PAP-A-187`.
- During key rotation, the sidecar returns the new secret only to the Go server as `nextSecret` (stripped from the HTTP response), and Go stores it under `iroh.next`. On the next start, Go passes both keys; the sidecar adopts `next` only if the team file contains that rotation and reports `adopted` in its `ready` event so Go can promote or discard `iroh.next`.
- Locking the instance later does not stop a sidecar that is already running.

### Encrypted team folder

When the database is encrypted (`PAP-A-186`, part 2), the stdin key line also includes `"data": "<hex>"`, a random key stored in the keystore as `team.data`.

The sidecar seals every line of `docs/*.log`, `team.json`, and `invites.json` using XChaCha20-Poly1305 (`paprika-sealed/1:` followed by the base64-encoded nonce and ciphertext, with the file name as associated data). Plaintext lines and files written before encryption remain readable and are sealed on their next write. A sealed folder refuses to start without the `team.data` key or with a different key.

`addrs.json`, the agent cap, and legacy `key` files stay unsealed (they hold peer addresses, a role name, and files slated for removal in `PAP-A-187`).

## Architecture

| Layer | Where | What it does |
| --- | --- | --- |
| Transport | `crates/sync/src/node.rs`, `proto.rs` | Runs one Iroh endpoint per instance (whose key is the member key). Opens one QUIC connection per peer with one bidirectional stream of length-prefixed JSON frames on ALPN `paprika/sync/1`. Closes connections from keys outside the team before reading any data. |
| CRDT | `crates/sync/src/crdt.rs` | Maintains one Loro document per shared workspace: a `LoroTree` for canvas nodes (fields stored in each tree node's metadata with one last-writer-wins key per field) and maps for the name, tokens, modes, pins, and pin replies. Pins are kept outside the canvas node tree. |
| Security | `crates/sync/src/team.rs`, `envelope.rs`, `keys.rs` | Manages the team allowlist file, signed envelopes, agent delegation certificates, and invites. |
| Go bridge | `server/internal/team` | Starts and supervises the sidecar, translates local commits into change sets and remote states into `applyOps` transactions, serves `/api/team/*`, and broadcasts `{type: "team"}` over `/ws`. |

## HTTP and WebSocket

| Route | Description |
| --- | --- |
| `GET /api/team` | Returns the current sidecar status. |
| `GET /api/team/addr` | Returns this instance's Iroh address. |
| `POST /api/team/peers` `{addr}` | Allows and dials a peer by address. |
| `POST /api/team` `{name}` | Creates a new team. |
| `POST /api/team/invites` `{ttlSecs, role?}` | Creates an invite link (admins only). `role` accepts `editor` (default), `commenter`, or `viewer`. |
| `DELETE /api/team/invites` | Revokes all active invites. |
| `POST /api/team/invites/inspect` `{link}` | Previews an invite link (team, inviter, fingerprint, expiry). |
| `POST /api/team/join` `{link}` | Joins a team using an invite link. |
| `POST /api/team/share` `{doc}` | Shares (or re-shares) a workspace or library with the team (editors and admins). |
| `DELETE /api/team/share/{doc}` | Stops sharing a workspace or library with the team (editors and admins), keeping an independent local copy on each peer. |
| `DELETE /api/team/members/{key}` | Removes a member (admins only; the founder cannot be removed). |
| `PUT /api/team/members/{key}/role` `{role}` | Changes a member's role (admins only). |
| `POST /api/team/handover` `{key}` | Hands the founder role to an admin (founder only). |
| `PUT /api/team/agents/cap` `{role}` | Caps this instance's agents at `editor`, `commenter`, or `viewer`; an empty `role` lifts the cap. Reported by `GET /api/team` as `team.agentCap`. |
| `POST /api/team/leave` | Leaves the team. The founder must hand over first. |
| `POST /api/team/rotate` | Rotates this instance's key and restarts the sidecar. |

Whenever team status changes, `/ws` pushes `{type: "team", status}`. Remote agents arrive as standard `{type: "presence"}` messages whose `agent` starts with `peer:` and whose `actor` ends with ` @ <person>`, so the canvas renders their cursors the same way as local agents. Live pointer positions of remote team members viewing a shared workspace travel over the same presence channel (`kind: "cursor"`) and arrive on `/ws` as `{type: "cursor", peer, name, workspaceId, pageId, x, y}` (or `{type: "cursor", peer, workspaceId, left: true}` when the pointer leaves or the peer disconnects).

## Sidecar protocol (stdio)

The Go server writes one JSON object per line to the sidecar's stdin and reads one JSON object per line from stdout. Commands include an `id`, and the sidecar replies with `{"t": "reply", "id", "ok", "result" | "error"}`. Every other stdout message is an asynchronous event. Closing stdin causes the sidecar to exit.

### Commands

| Command `t` | Fields | Result |
| --- | --- | --- |
| `status` | | `{id, name, fingerprint, app, format, team, peers: [{id, name, state: direct\|relay\|connecting\|offline, rttMs, app, format, presence}], docs, rejected}` |
| `addr` | | This endpoint's address (id, direct addresses, and relay URL). |
| `peer.add` | `addr` | Allows and dials a peer by address (predates teams; retained for tests and LAN setups). |
| `presence` | `data` | Sends a local agent's presence or a local member's cursor (`kind: "cursor"`) to all connected peers. |
| `member.rename` | `name` | Updates this member's display name, signs a `paprika-rename/1` entry in the team file, and broadcasts it to peers. Returns `{name}`. |
| `team.create` | `name` | Creates a team with this instance as founder. |
| `invite.create` | `ttlSecs` | `{link, expiresAt}` for a single-use invite. |
| `invite.revoke` | | Revokes all active invites. |
| `invite.inspect` | `link` | `{team, name, inviter, inviterFingerprint, fingerprint, expiresAt, expired}` previewing a link before joining. |
| `join` | `link` | Joins the team behind the invite; shared workspaces then arrive as `remote` events. |
| `share` | `doc`, `state`, `author` | Starts (or resumes) sharing a workspace or library, turning its current state into envelopes and broadcasting to peers. |
| `unshare` | `doc` | Editors and admins only: signs a `paprika-doc-share/1` unshare entry in the team file, broadcasts it, and stops syncing `doc` while keeping each peer's local copy. |
| `local` | `doc`, `author`, `changes` | Sends one committed local transaction as a change set. |
| `member.remove` | `key` | Admins only (the founder cannot be removed): signs a removal of that member and broadcasts it. Returns `{removed}`. |
| `member.leave` | | Signs this member's own removal and broadcasts it. Returns `{left}`. The founder cannot leave. |
| `key.rotate` | | Replaces this instance's key. Returns `{old, new, fingerprint, restart: true}`, prompting the Go server to restart the sidecar. |

### Events

| Event `t` | Fields |
| --- | --- |
| `ready` | `id` (public key), `addr` |
| `status` | `status` (same shape as the `status` command), emitted on change |
| `peer` | `peer`, `state: connected\|disconnected` |
| `presence` | `peer`, `name`, `data` |
| `remote` | `doc`, `state` (materialized workspace), `authors` |
| `rejected` | `peer`, `reason` (not a member, bad signature, invite used/expired/revoked, incompatible document format, etc.) |
| `log` | `level`, `msg` (for example, a warning when peer app versions differ while the format matches) |
| `joined` | `peer`, `name` when someone joins using an invite from this instance |
| `removed` | `peer` when this instance removes a member |

### Change set (`local`)

After each committed transaction, the Go server diffs the document before and after the commit and emits operations in order. Moves precede deletes so a node moved out of a deleted frame survives on every peer:

```json
[
  {"k": "create", "id": "n1", "parent": "frame1", "fields": {"type": "rect", "name": "Card", "fill": "$panel"}},
  {"k": "move",   "id": "n2", "parent": null},
  {"k": "set",    "id": "n3", "fields": {"fill": "#fff", "shadow": null}},
  {"k": "order",  "parent": "frame1", "children": ["n2", "n1", "n4"]},
  {"k": "delete", "id": "old"},
  {"k": "tokens", "mode": "", "set": {"accent": "#e04a2b", "old": null}},
  {"k": "name",   "value": "Checkout"}
]
```

Setting a field or token to `null` removes it. The server sends `order` for every container whose non-derived children changed, and the sidecar moves tree nodes until the order matches. Derived data never crosses the wire: instance copies, a connector's `x`/`y`/`width`/`height`/`d`, and a group's `width`/`height` are excluded.

#### Sprite cels (16×16 per-tile merge)

Pixel art cels on `sprite_layer` nodes are split into 16×16 RLE+base64 tiles and sent as `{"k":"cel_tiles","id","frame","tiles":{"tx,ty":"<b64>|null"},"link"?:N|null}` instead of overwriting the monolithic `cels` map (`PAP-A-116`). The sidecar stores each tile under its own key in the Loro `sprite_tiles` map and stitches all non-empty tiles back into minimal tight-bounding-box `cels` when materializing `remote` state, so concurrent strokes on different tiles or different frames merge cleanly without overwriting each other.

#### Pins and replies

Pins travel in the same change set through two dedicated entry kinds: `{"k":"pin","id","value"}` for the pin header (`null` removes it) and `{"k":"reply","id","value"}` for a single message.

Each reply uses its own key so two peers can add replies concurrently, while the pin header is last-writer-wins. The Go server writes incoming pins and replies directly to the pins table without calling `applyOps`.

#### Document metadata

Document metadata travels as `{"k":"meta","key","value"}` inside the canvas document, so only editors and admins can write it. Supported keys are `kind` (`workspace` or `library`, sent on `share`; once set, the sidecar rejects any local change that alters `kind`) and `description` (used for libraries).

Documents shared before `kind` was synced receive it on the sharer's next reconcile. Go applies metadata through `Store.AdoptSyncMeta`: a document shared as a library becomes a library on every peer, appears under Libraries, and never converts back to a workspace (ADR 0007, `PAP-A-149`). Older sidecars import the `meta` map and ignore it.

#### Shared library versions

Published versions of a shared library travel as `{"k":"version","key","value"}` in a dedicated document `<doc>/versions` (log file `<doc>.versions.log`), which accepts envelopes only from editors and admins.

The entry key is `<fingerprint>@<createdAt>` and the value is the `library_versions` row with its snapshot (`version`, `notes`, `summary`, `snapshot`, `fingerprint`, `actor`, `createdAt`). Versions cannot be removed, and `state` and `remote` include a `versions` map.

The Go server emits a version after each publish (`Store.OnLibraryPublish`) and on `share`, and adopts remote versions via `Store.AdoptLibraryVersions`, inserting missing versions under their version numbers along with their components and search entries. If two peers publish versions offline with the same version number, they are ordered by `createdAt` and then by key: the earlier version keeps the number, while the later one moves to the next free number on its publishing peer (updating that peer's workspace loads) and is re-sent so every peer converges on the same numbering.

### Materialized state (`remote`)

A `remote` event delivers `{name, meta, rootIds, nodes: {id: {…fields, parentId, children?}}, tokens, modes}` representing the Loro document in tree order.

The Go server diffs this state against its local document and applies the resulting operations in a single transaction outside the local undo stack (`server/internal/team/diff.go`):

1. Move nodes whose parent changed.
2. Delete removed nodes.
3. Walk in tree order to create missing nodes and position the rest.
4. Apply field updates, `set_tokens`, and `rename_document`.

Go records the transaction with actor `peer:<who>` and kind `remote`. If the workspace does not exist locally yet, Go creates it.

## Peer protocol

Peers communicate over ALPN `paprika/sync/1` using one bidirectional QUIC stream carrying frames of a `u32` big-endian length prefix followed by JSON (up to 64 MiB per frame). If both peers dial each other simultaneously, they keep the connection initiated by the smaller endpoint id.

| Message `t` | Fields | When sent |
| --- | --- | --- |
| `hello` | `name`, `addr`, `peers` (addresses of other members), `team`, `have` (`{doc: {author: seq}}`), `app` (`paprika-sync` semver), `format` (document format, e.g. `paprika/1`), `teamFormat` (`paprika-team/2`) | First frame from each side. |
| `envs` | `envs: [envelope]` | Envelopes the peer lacks (right after `hello`), then each new envelope live. Receivers forward new envelopes to their other peers. |
| `team` | `team` | Whenever the team file changes (for example, after a member joins). |
| `presence` | `data` | Ephemeral; never persisted. |

### Version compatibility

ALPN identifiers stay versioned (`paprika/sync/1` and `paprika/join/1`). In every sync `hello` and join request or reply, peers also exchange `app` (the `crates/sync` package version), `format` (the document format string matching `packages/core` `FORMAT`, e.g. `paprika/1`), and `teamFormat` (`paprika-team/2`):

| Case | Behaviour |
| --- | --- |
| Same `format`, same `app` | Sync and join proceed normally. |
| Same `format`, different `app` | Sync and join proceed; both sides emit a warning log naming the peer, both app versions, and that the format matches. |
| Different `teamFormat`, or none (a build without team roles) | Refused with `incompatible team format`, because every member must understand roles before they are enforced. |
| Different `format`, or peer omitted `format` | Sync and join are refused. Both sides receive an actionable error (peer identity, local vs peer format and app version, and instructions to update to the same build or Docker image and reconnect). The sync connection closes with application error code `3`. |

`GET /api/team` and the `{type: "team", status}` WebSocket payload expose local `app` and `format` on the status object and each peer's last known `app` and `format` inside `peers`.

### Envelope

```json
{"doc": "jlrnsejy1z", "author": "<public key>", "seq": 12, "cert": null,
 "blob": "<base64 Loro update>", "sig": "<hex ed25519>"}
```

- `sig` covers `paprika-env/1`, `doc`, `author`, `seq`, and the SHA-256 hash of `blob`.
- Every change inside `blob` uses a Loro peer id derived from the first 8 bytes of `author`. The receiver verifies this with `decode_import_blob_meta` before importing so nobody can sign changes authored under another peer id.
- A peer accepts an envelope only if `author` is a current member or an agent holding a valid certificate from a member. Otherwise the peer drops it and increments `status.rejected`.

#### Agent certificates and caps

When an agent authors an envelope, `cert` holds `{member, agent, name, cap?, sig}`, signed by the member running that agent. The agent's key is derived from its member's key and its MCP client name.

`cap` (`editor`, `commenter`, or `viewer`) limits what that member's agents may do and is configured via `agents.cap` or `PUT /api/team/agents/cap`. Certificates with a `cap` are signed over `paprika-cert/2` (all `/1` fields plus `cap`). Every peer rejects an agent envelope that exceeds either its `cap` or its member's role, and the member's own server rejects the write first with the same `403` used for roles.

An agent connecting with its own token (`ppk_…`) is named after that token and signs with the token's scope as `cap`, overriding the instance cap for that agent. The `local` sidecar command passes this value as `scope`. An agent's effective cap can never exceed its member's role.

## Limits (v1)

- Each instance joins at most one team. A non-founder can leave on their own (`POST /api/team/leave`, a self-signed removal); the founder must hand over to another admin first.
- Removals and rotations are ordered by the `at` timestamp from the signer's clock, so a removed member could backdate an entry they sign and an admin could backdate a role change. A peer that imported envelopes past a cut before learning of the change keeps them. Roles control writes only and do not hide content: every member, including viewers, receives every shared workspace.
- Local undo reverts local transactions only and can partially fail if a peer deleted a node touched by the transaction.
- If a CRDT merge produces a state that core rejects (rare, caused by concurrent structural edits breaking page rules), Go applies it operation by operation and reports the rejected ones; the next edit that restores validity heals the document.
- The entire workspace state crosses stdio on every remote change, which works well for documents of a few thousand nodes.
