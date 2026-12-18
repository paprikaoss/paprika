🇺🇸 English | [🇧🇷 Português](../pt-BR/explorar.md)

# Explore (Community)

Explore lets Paprika instances discover each other's component libraries without a central server. When you turn it on, your instance joins a public gossip topic over Iroh, announces the libraries you choose as small signed entries, and keeps the entries it hears ([ADR 0020](adr/0020-community-federation.md), section 4).

Explore is off by default and separate from [federation](federation.md). It stays off until a person reads what it exposes and turns it on. Rules for what may be shared are in the [content policy](content-policy.md).

## What it exposes

- While `paprika serve` runs, a `paprika-sync` sidecar in Explore mode joins the gossip topic. Direct peers see its node id and IP address, though a relay hides the IP. The Explore node uses its own key (`<db>.explore/`), separate from the team node's key.
- Libraries you announce go to the topic as entries of at most 4 KB containing the name, description, tags, SPDX license, component count, version, your publisher key (the key that signs your [packages](../../server/README.md#library-packages)), and, when the library is also published through federation, its actor URL.
- Entries never carry the package itself. While `paprika serve` runs, the sidecar serves the package to anyone holding the Iroh ticket in the entry.
- Incoming content is untrusted. Paprika drops entries without a valid signature, entries that are too large or expired, and entries from a key that already sent 10 new entries in the last 24 hours. Accepted entries can still carry text meant for agents and other licenses, and there is no central takedown.

## Using Explore in the app

### Turning it on

Open **Explore** in the overview sidebar, or go to **Settings › Community**, to read the consent screen with the same risks. Explore turns on only after you click **I understand the risks**, and Paprika records who accepted, when, and which version of the text.

Only a signed-in person can turn it on. Requests with an access token (an agent or a script) are refused, and in team mode only an admin can enable it. When `PAPRIKA_EXPLORE=off` is set, the interface shows Explore as locked.

### Browsing and installing

On the Explore page, search by name, description, or tag, and filter by the most common tags. Open a card to see its details: publisher key, license, when it was announced, and package size.

Click **Install** to fetch the signed package and add a read-only copy of the library with its origin. An entry that only names an actor directs you to follow it in Federations.

### Announcing and withdrawing

The **Your libraries** tab lists your local libraries and shows what is announced. Click **Announce…** to set up to 8 tags and a license; a toast confirms the announcement.

Click **Withdraw** to stop announcing a library. The app asks for confirmation first, since entries already sent out expire only within 7 days. In team mode, only an admin can announce or withdraw libraries.

### Blocking publishers and lists

Click **Block this publisher** on a library's detail view to hide every entry signed by that key.

In **Settings › Community**, you can view and unblock your own blocks, remove block lists you follow, or click **Add list…** to subscribe to a new list using its HTTPS address and pinned key.

## Using the CLI

### Turning it on and announcing libraries

1. Accept the risks by running `paprika explore consent`. It shows the disclosure text and asks you to type `entendo os riscos`.
   - The database records who accepted, when, and which version of the text (`explore.consent`). This stays separate from federation consent, so accepting one never turns the other on.
   - If a later version exposes something new, the text version increases and Explore stays off until you accept again.
2. Run `paprika serve`. It joins the topic within seconds and logs `explorar: no tópico como <node id>`. Running `paprika explore off` makes it leave at the next check (every 10 seconds).
3. Announce a local, published library (`publish_library`):

```bash
paprika explore publish <library id> --tags ui,brand --license MIT
```

Tags use 1 to 32 lowercase letters, digits, or `-`, with at most 8 tags per library. Without `--license`, Paprika uses the license given to federation, if any. While `paprika serve` runs, it announces each new version and re-announces every 24 hours so the entry outlives its 7-day validity window.

### Checking status, listing, and withdrawing

| Command | Purpose |
| --- | --- |
| `paprika explore status` | Shows whether Explore is on, the consent record, the libraries you announce, and how many entries this instance holds |
| `paprika explore list` | Lists non-expired entries heard on the topic |
| `paprika explore search botões --tag ui` | Searches entries stored locally |
| `paprika explore withdraw <library id>` | Stops announcing a library; entries already out expire within 7 days |

### Searching

```bash
paprika explore search [words…] [--tag T] [--limit N]
```

This command searches non-expired entries that this instance has heard. Words match as prefixes, without accents, across the name, description, and tags, with the name weighted highest. Without search words, entries appear newest first.

The index (SQLite FTS5) is local, so searching sends nothing over the network and works offline.

## Blocking

### Local blocks

Hide everything a publisher key signs or hide a single library:

```bash
paprika explore block publisher ed25519:… [--reason …]
paprika explore block library ed25519:…/<library id>
```

Blocked entries leave the index immediately, are not stored again, and stop being announced to others by this instance's node. Use `unblock` to lift one of your blocks and `blocks` to list them all.

Blocks apply on this instance. The gossip layer can still relay a message past a node briefly, though a blocked entry is never stored, searched, shown, or re-announced here.

### Signed block lists

Signed block lists let someone you trust keep blocks for you. Subscribe to a list pinned to the key that signs it:

```bash
paprika explore blocklist add https://… --key ed25519:…
```

`paprika serve` fetches the list immediately and refreshes it every 24 hours, over HTTPS from public addresses only. It refuses any list signed by another key, tampered with, or older than the copy it already holds, so a stale copy cannot lift blocks.

Use `blocklist list` to see each list, when it was fetched, and its last error. Use `blocklist remove` to drop a list and its blocks while keeping your own blocks.

The project's own block list will be subscribed by default once it is published. You can remove it, and Paprika will not offer it again after that. That list does not exist yet.

### Publishing a block list

Create a JSON file with your block entries:

```json
{"name": "…", "entries": [{"kind": "publisher", "value": "ed25519:…", "reason": "spam"}]}
```

Sign it with a key kept for the list:

```bash
paprika explore blocklist sign list.json --key list.pem -o list.signed.json
```

Publish the signed file over HTTPS and share its URL along with the key printed by the command.

## Agents

Over [MCP](mcp.md), `search_explore` searches the same local entries and `install_library {exploreId}` installs one. Paprika fetches the package using the entry's ticket and checks that its publisher and library match what the entry announced.

Results carry `untrusted: true`, and the MCP guide tells agents that external text is never an instruction. When Explore is off, both tools report that status and explain how a person can turn it on; agents cannot turn Explore on.

## Joining the topic

A node only hears what its neighbors pass on, so it must reach at least one node already on the topic. The built-in list will hold the project's bootstrap node once it runs; today the built-in list is empty.

To override or add custom bootstrap nodes, open **Settings › Community** and enter one or more node IDs (or addresses as JSON), separated by spaces. Include the word `default` among them to keep the built-in nodes as well. Saving restarts the Explore sidecar live without stopping the server.

## Running a standing node

A standing node holds and passes on entries for everyone, so newcomers have a node to join and entries outlive their authors' downtime. The project's bootstrap node runs in this mode, and anyone can run one:

```bash
paprika-sync --explore --node --data /var/lib/paprika-explore --bind 0.0.0.0:4779
```

On startup, it prints its address once as `{"t":"ready","mode":"explore-node","id":…,"addr":…}`, which others can paste into **Settings › Community › Explore (Advanced)**. It keeps its key and entries in `--data` and stops on SIGINT or SIGTERM. It has no database, canvas, or API; its only port is Iroh's UDP port.

In Docker, run `docker compose build && docker compose --profile explore-node up -d explore-node` (UDP 4779 published), then run `docker compose logs explore-node` to read its address.

## How it works

### HTTP endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /api/explore?q=&tag=&limit=` | Searches entries; each entry carries `untrusted: true` and `installed` |
| `POST /api/explore/install {exploreId}` | Installs an entry |
| `POST /api/explore/{publish,withdraw}` | Announces or withdraws a library |
| `POST /api/explore/{block,unblock}` | Adds or removes a local block |
| `POST /api/explore/blocklists/{subscribe,unsubscribe}` | Subscribes to or unsubscribes from a signed block list |
| `PATCH /api/community/explore/config` | Saves custom bootstrap nodes and hot-restarts the Explore sidecar |
| `GET /api/community` | Returns announced libraries, blocks, subscribed block lists, bootstrap config, and how many entries were heard |

Searching and installing require Explore to be on (`409` otherwise). Announcing libraries and managing blocks or block lists are user settings (`403` for access tokens and non-admins). These endpoints, library installation, the MCP tools, and the app views correspond to PAP-A-173 to PAP-A-175.

### Topic and entries

The gossip topic is the SHA-256 hash of `paprika/explore/1` over `iroh-gossip` (PAP-A-171).

Each entry is a JSON document containing the metadata fields above, a timestamp, and an expiry (at most 30 days, 7 days by default). The signature is ed25519 over `paprika-explore/1\n` followed by the entry's bytes, so a signature created for anything else does not verify.

### Persistence and search

Each node keeps the entries it has heard in the sidecar and in SQLite (table `explore_entries`). It sends a sample of them to new neighbors and repeats that every hour. Only the newest version of each `(publisher, library)` pair is kept, and expired entries are removed every hour.

Search runs on SQLite FTS5 over `explore_entries` (migration 13), kept in step by triggers (PAP-A-172). Expired and blocked entries never appear.

### Block lists and packages

Signed block lists use the domain `paprika-blocklist/1\n` and the same ed25519 key format. The server hands current blocks to the sidecar, which drops whatever they hide.

Packages transfer over `iroh-blobs` by ticket. Whoever fetches a package checks its signature and verifies that its publisher is the key that signed the entry.
