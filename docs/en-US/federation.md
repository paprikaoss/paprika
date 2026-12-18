🇺🇸 English | [🇧🇷 Português](../pt-BR/federacao.md)

# Federation (F2P)

Paprika can publish component libraries to the fediverse over ActivityPub ([ADR 0020](adr/0020-community-federation.md)). Other Paprika instances can follow and install those libraries, and people on Mastodon or GoToSocial can follow a library to see its new versions as posts.

Federation is **off by default**. It stays off until a person reads what it exposes and turns it on.

## What it exposes

Turning on federation starts a dedicated ActivityPub listener (PAP-A-169) and allows outbound fetches to remote servers.

### Public data and withdrawal

Anyone on the internet can read the libraries you publish outside: each library's name, description, version notes, and `.paprika-lib` packages. Publishing is per library. A library that came from outside is never re-published from your instance.

Withdrawing a library makes its URLs answer `410 Gone`. Copies that already left are not deleted anywhere, and there is no central takedown.

### Network isolation and listener routes

The federation listener runs separately from the main server. The canvas, `/api`, `/ws`, and `/mcp` do not exist on it and stay on `127.0.0.1`.

The listener exposes only these routes:

- `/.well-known/webfinger`, `/.well-known/nodeinfo`, and `/nodeinfo/2.1`
- `/fed/actor` (the instance actor)
- `/fed/libraries/<handle>` (one `Service` actor per published library, with its outbox, one `LibraryVersion` and one preview `Note` per version, and the signed `.paprika-lib` packages)

Inboxes accept activities from any server. Paprika checks each incoming activity's HTTP signature against the sender's key, which it fetches once and caches. You can block a domain or an actor with `paprika federation block`.

Following a library on another server makes your instance fetch documents and packages from that server, which sees your address. Paprika fetches only `https` URLs on public addresses, so a remote document cannot point requests at your local network.

### Keys and signing

Each published library actor has its own RSA-2048 key, because Mastodon and GoToSocial do not accept ed25519 actor keys. Paprika keeps actor keys in the database, so they are encrypted at rest when login is enabled.

Packages are signed with your publisher key. With login enabled, the key lives in the keystore; otherwise it sits in `<db>.publisher-key`. Every backup includes it (see the [server README](../../server/README.md#library-packages)).

## Turning it on

### Setup steps

1. Accept the risks.
   - In the app: click **Federations (F2P)** in the overview sidebar (or open **Settings > Community** with login enabled), read the risk notice, tick **I understand the risks**, and turn it on.
   - From the command line: run `paprika federation consent`, read the text, and type `entendo os riscos`.
   - Only a person can turn federation on. Requests with an `Authorization` header (an agent or a script using an access token) are refused. When login is enabled, only a signed-in browser session counts, and in team mode only an admin can enable it.
   - The database records who accepted, when, and which version of the text they agreed to. If a later version of Paprika exposes something new, that version increments and the listener stays off until you accept again.

2. Publish a library outside:

   ```bash
   paprika federation publish <library id> --handle brand --license CC-BY-4.0 --author "Your name"
   ```

   The library must be local and already published (`publish_library`). A handle takes 1 to 30 lowercase letters, digits, or `_`, so `brand` becomes `@brand@your.domain`.

3. Configure your public HTTPS address in **Settings › Community**:

   Enter the public `https://` URL (and optionally override the ActivityPub listener address; default is `127.0.0.1:4778`, or `0.0.0.0:4778` inside Docker). Saving or clearing the address starts or stops the listener live without restarting the server. Outside Docker, the listener only accepts loopback addresses so a TLS reverse proxy always sits in front.

4. Put TLS in front of the listener (see [Exposing it](#exposing-it)). The public URL must use `https://`, except `localhost` and `*.test` for tests.

### Managing federation in the app

Once federation is on, the **Federations** page in the overview sidebar (PAP-A-173) shows the listener, the delivery queue, and three tabs:

- **Following**: follow a library by handle, check for updates now, or unfollow.
- **Published**: publish one of your local libraries outside with a handle and a license, or withdraw it.
- **Blocks**: manage blocked domains and actors.

In the editor, **Import › Origin** also lets you follow a library by handle, or leads to the risk prompt while federation is off. **Turn off** is on the **Federations** page and in **Settings > Community**.

### Other CLI commands

- `paprika federation status`: shows whether federation is on, the consent record, libraries published outside, libraries followed, blocks, and how many deliveries are waiting.
- `paprika federation withdraw <library id>`: withdraws one library.
- `paprika federation off`: turns federation off. The listener stops answering at once (`503`) until a new consent is accepted.

### Local HTTP API

The app interface calls these local endpoints:

- `GET /api/community`
- `POST /api/community/{explore|federation}/consent` with `{version, understood: true}`
- `POST /api/community/{explore|federation}/off`
- `PATCH /api/community/federation/config` with `{publicUrl, listenAddr}`
- `POST /api/federation/{follow|unfollow|poll|publish|withdraw|block|unblock}`

## Being followed

With the listener on, anyone can follow a published library like a regular account (PAP-A-170). Search for `@brand@fed.example.org` on Mastodon or GoToSocial and follow it. Paprika accepts follows automatically without approval.

Every new version you publish (`publish_library`) reaches followers within seconds:

- Another Paprika instance gets a `Create` activity with the `LibraryVersion` and installs the package.
- Mastodon, GoToSocial, and other servers get a `Create` activity with the preview `Note`, shown as a post.

A new name or description goes out as an `Update`. Withdrawing the library sends a `Delete`, and Mastodon and GoToSocial drop the account and its posts.

### Delivery queue and follower count

Pending deliveries wait in a database queue. Failed deliveries retry with a growing wait (starting at 30 seconds and doubling up to 12 hours) for about two days. A server that answers `4xx` (other than `408` and `429`) is not retried.

`GET /fed/libraries/<handle>/followers` returns how many follow, never who.

## Following a library

Run `paprika federation follow @brand@fed.example.org` to find the library's actor, fetch its newest version right away, and keep it up to date. The installed library is read-only and verified by its signature like any [package](../../server/README.md#library-packages).

Run `paprika federation unfollow @brand@fed.example.org` to stop following. When your instance has a public address, Paprika sends an `Undo` activity. The library stays locally, read-only, with its source intact. If the author withdraws a library, `status` marks it as withdrawn and your copy stays.

### Push and polling

How new versions arrive depends on whether your instance has a public federation address:

- With a public address configured in **Settings › Community**, `serve` sends a `Follow` signed by the instance actor and new versions arrive through the inbox. Paprika also reads the remote outbox once a day in case a delivery was lost.
- Without a public address, nothing is sent. While `serve` runs, it reads each followed library's outbox every 30 minutes. Run `paprika federation poll` to check them all now.

### Signature verification

Paprika installs a version only when it is signed by the key the library already follows, or by a key it handed over to ([trust](adr/0020-community-federation.md)). Anything else is refused and shows as `lastError` in `status`.

### Following from an agent (MCP)

An agent follows over MCP with `follow_library {actor}` (PAP-A-175, [MCP](mcp.md)). It requires the same human consent: while federation is off, it answers how a person turns it on. What it returns carries `untrusted: true`.

## Blocking

You can block a whole domain or a single actor from the CLI (or in the **Blocks** tab):

- `paprika federation block domain spam.example` refuses every activity from that domain and its subdomains, drops its accounts from your followers, and stops following its libraries.
- `paprika federation block actor https://spam.example/users/x` does the same for one actor.
- `unblock` undoes either block.

Paprika checks blocks before fetching any remote key.

## Exposing it

The listener speaks plain HTTP on the loopback interface. Put a reverse proxy with TLS or a tunnel in front of it, and point only the federation routes at it. Never point it at port 4777.

### Docker Compose

The optional `federation-proxy` service (Caddy, with an automatic Let's Encrypt certificate) runs only with the `federation` profile:

```bash
PAPRIKA_FEDERATION_DOMAIN=fed.example.org \
docker compose --profile federation up -d
```

Then open **Settings › Community**, turn Federation on, and save `https://fed.example.org` as the public HTTPS address. The listener starts live on `0.0.0.0:4778` inside the Docker network.

The domain must point at the host, with ports 80 and 443 open. Port 4778 is never published on the host.

### Reverse proxy or tunnel

If you use your own proxy, forward `https://fed.example.org/*` to `http://127.0.0.1:4778`. Keep the `Host` header so WebFinger answers for `acct:<handle>@fed.example.org`.

A tunnel (Cloudflare Tunnel, Tailscale Funnel, and the like) works the same way. Set the public HTTPS URL in **Settings › Community** to the tunnel's address.

### Listener limits and caching

The listener enforces its own limits and headers:

- About 30 requests per second per client address (behind a proxy, this becomes a limit for the whole listener).
- 1 MiB bodies, 16 KiB headers, and short timeouts.
- `nosniff` and `default-src 'none'` on every answer.

Answers are cacheable for 5 minutes, and packages for 1 hour.
