🇺🇸 English | [🇧🇷 Português](../../pt-BR/research/quic-http3-webtransport.md)

# Evaluation: QUIC between browser and server (HTTP/3 and WebTransport)

This evaluation (PAP-A-075) examines whether `paprika serve` should add HTTP/3 (for app assets and API calls) and WebTransport (alongside `/ws`, with WebSocket kept as fallback) between the browser canvas and the Go server, for example using `quic-go` and `webtransport-go`.

Team sync between Paprika instances already runs over QUIC via Iroh ([ADR 0004](../adr/0004-p2p-team-sync.md)) and is out of scope here.

Baseline (`main` at `fddef3fe`, 2026-12-20): Go 1.27, Gin, `nhooyr`/`coder` WebSocket with RFC 7692 permessage-deflate (PAP-A-070), IndexedDB cached reopen with version deltas (PAP-A-073), and per-version server snapshot cache (PAP-A-074).

## Recommendation

**Defer — do not bundle HTTP/3 or WebTransport into `paprika serve` at this stage.**

1. **Primary deployments gain nothing:** Paprika's default deployment is loopback (`127.0.0.1:4777`) for local agents and the Tauri desktop app ([ADR 0017](../adr/0017-desktop-app-tauri.md)), where RTT is < 0.2 ms, packet loss is 0%, and network handovers do not occur.
2. **Existing transport optimizations already captured the large wins:** On the 15,086-node worst-case workspace (`packages/e2e/test/perf`), permessage-deflate (PAP-A-070) cut the open snapshot by 91% (`5.93 MB -> 505 KB`; `8.4 MB -> 1.25 MB` on the maintainer's 17k-node workspace), delta writes (PAP-A-057) send `608 B` per edit (a single TCP segment), and IndexedDB reopen (PAP-A-073) makes reconnects delta-only.
3. **High operational complexity for local/LAN installs:** QUIC mandates TLS 1.3. Browser-trusted HTTP/3 for static assets cannot use `serverCertificateHashes`; it requires a locally trusted CA on `localhost`/LAN. WebTransport with `serverCertificateHashes` requires rotating ECDSA P-256 certificates every ≤ 14 days, only works from secure contexts (unavailable on plain `http://<lan-ip>`), and is cross-scheme against `http://127.0.0.1:4777` (so `HttpOnly` `paprika_session` cookies cannot be reused without a ticket mechanism).
4. **Desktop WebViews still require `/ws`:** Linux Tauri runs on WebKitGTK (system libsoup) and macOS runs on host `WKWebView`, where WebTransport availability lags behind desktop Chromium/Firefox. WebSocket must stay first-class indefinitely, doubling client/server transport maintenance if WebTransport were added.
5. **Remote self-hosted deployments already get HTTP/3 for free:** Placing `paprika serve` behind a standard reverse proxy (Caddy, nginx, or Cloudflare) already provides TLS 1.3 and HTTP/3 for `apps/web/dist/client` assets with zero code or binary-size cost in Paprika.

Revisit this decision only if Paprika introduces a WAN-hosted collaborative mode with high-frequency multi-user cursor/freehand streaming where unreliable WebTransport datagrams and QUIC connection migration justify the TLS, auth, and dual-transport surface.

## 1. Browser and WebView support

| Client | HTTP/3 | WebTransport | Notes for Paprika |
| --- | --- | --- | --- |
| Chrome / Edge (Chromium) | Yes | Yes (97+ / 98+) | Full support including `serverCertificateHashes` |
| Firefox | Yes | Yes (114+) | Full support including `serverCertificateHashes` |
| Safari (macOS / iOS) | Yes | Yes (modern Baseline WebKit / Safari 26.4) | Follows OS WebKit version |
| Tauri desktop — Windows (WebView2) | Yes | Yes | Chromium-based |
| Tauri desktop — macOS (`WKWebView`) | OS-dependent | OS-dependent | Tied to host macOS WebKit version; older macOS falls back to WS |
| Tauri desktop — Linux (`WebKitGTK`) | Partial / distro-dependent | Incomplete / unavailable on common distros | Depends on system `webkit2gtk` + `libsoup`; `/ws` fallback is mandatory |

**Takeaway:** WebTransport reached Baseline across evergreen desktop browsers, but Paprika's Tauri desktop shell on Linux (`WebKitGTK`) and older macOS cannot rely on it. WebSocket (`/ws`) cannot be retired or downgraded to second-class.

## 2. TLS certificate constraints on `localhost` and LAN

QUIC requires TLS 1.3; there is no plaintext mode. That creates two distinct certificate surfaces:

### A. HTTP/3 for the web app and static assets
- Browsers only upgrade page navigations and `<script>` / `<link>` / `fetch()` requests to HTTP/3 over a **CA-trusted `https://` origin** (advertised via `Alt-Svc: h3=":443"` or direct HTTPS).
- Self-signed certificates without a locally installed root CA trigger browser interstitials and break `fetch()` / ES module loading.
- Generating and installing a local root CA into the OS/browser trust store (`mkcert`-style) violates Paprika's zero-config localhost and Docker experience (`docker compose up` -> open `http://127.0.0.1:4777`).

### B. WebTransport alongside plain-HTTP `localhost` (`serverCertificateHashes`)
- The W3C WebTransport API allows connecting to a self-signed server without a trusted CA via `new WebTransport(url, { serverCertificateHashes: [...] })`, **only if all of the following hold**:
  1. The certificate uses **ECDSA (P-256)** (RSA is rejected).
  2. Certificate validity is **≤ 14 days** (the server must automatically generate, rotate, and expose the current SHA-256 fingerprint).
  3. The calling page is in a **secure context**.
- **Consequences for Paprika:**
  - `http://127.0.0.1:4777` and `http://localhost:4777` are secure contexts, so `serverCertificateHashes` can connect from localhost — **but** `http://192.168.x.x:4777` (LAN access without a reverse proxy) is **not** a secure context, so `window.WebTransport` is unavailable on plain LAN HTTP.
  - Because the page lives on `http://127.0.0.1:4777` and WebTransport connects to `https://127.0.0.1:<udp-port>/wt`, the two origins differ by **scheme** (`http` vs `https`). Under `SameSite=Strict` + `Secure` cookie rules (`server/internal/server/login.go`), `/wt` cannot simply reuse the existing `paprika_session` cookie without either migrating the whole app to HTTPS or adding a dedicated short-lived WebTransport auth ticket endpoint.
  - Docker users would also have to publish UDP port mappings (`-p 4777:4777/udp`) alongside TCP (`-p 4777:4777/tcp`), and many corporate firewalls/VPNs block or throttle UDP/443 or non-443 UDP, forcing WebSocket fallback anyway.

## 3. Compatibility with Gin and MCP clients

- **Gin router:** `github.com/quic-go/quic-go/http3.Server` takes a standard `http.Handler`, so Paprika's existing `*gin.Engine` can be passed directly to an `http3.Server` alongside the existing TCP `http.Server`. `github.com/quic-go/webtransport-go` attaches to a dedicated route (e.g. `/wt`) via `wtServer.Upgrade(c.Writer, c.Request)` while enforcing the same `CheckOrigin` / DNS-rebinding policy as `/ws`.
- **MCP clients (`/mcp`):** Existing MCP clients (Claude Code, Cursor, Codex, official Go/TS SDKs, and `paprika mcp` stdio proxy) speak HTTP/1.1 or HTTP/2 over TCP to `http://127.0.0.1:4777/mcp`. Keeping the TCP listener untouched guarantees 100% compatibility for MCP clients; MCP traffic is request/response JSON-RPC + SSE on loopback and does not benefit from WebTransport.
- **Build & binary footprint:** Adding `quic-go` + `webtransport-go` adds a nontrivial pure-Go cryptography/UDP dependency graph and ~4–6 MB to the static `paprika` binary (plus Linux UDP socket buffer tuning warnings such as `net.core.rmem_max`).

## 4. Measured baseline vs expected gain on slow/lossy links

### What Paprika sends over `/ws` today (measured in `packages/e2e/test/perf`)

| Traffic type | Before P2/P3 optimizations | Today (`main` `fddef3fe`) | Mechanism |
| --- | --- | --- | --- |
| Open snapshot (15,086-node worst case) | 5.93 MB uncompressed | **505 KB** (9% of JSON) | `permessage-deflate` (PAP-A-070) |
| Open snapshot (17,139-node real workspace) | 8.40 MB uncompressed | **1.25 MB** | `permessage-deflate` (PAP-A-070) |
| Server snapshot serialization (15k worst case) | 58.4 ms | **7–8 ms** | Per-version cache (PAP-A-074) |
| Reopen / reconnect after brief drop | Full 505 KB snapshot | **Missed deltas only** (~0–2 KB) | IndexedDB version cache (PAP-A-073) |
| Single-property write delta | 7.23 MB | **608 B** | Fine-grained deltas (PAP-A-057) |
| 200-pixel sprite paint stroke | 18.9 MB | **96 KB** | Cel key patch (PAP-A-123) |

### Analytical comparison on a slow/lossy link (e.g. 100 ms RTT, 2% packet loss, 10 Mbps)

- **Document open (505 KB compressed):**
  - Over TCP + TLS 1.3 + WS (`permessage-deflate`), 505 KB is ~360 MSS-sized packets (~400 ms serialization at 10 Mbps). At 2% loss, ~7 packets retransmit (each adding ~1 RTT = 100 ms); TCP and QUIC transfer a **single ordered stream** of one JSON snapshot at essentially the same rate (QUIC saves 1 RTT on handshake — ~100 ms once per connection — and recovers slightly faster via RACK/PTO, typically ~5–15% faster on a single stream).
  - By comparison, **PAP-A-070 alone reduced transfer time by ~91%** (saving ~4.3 seconds on a 10 Mbps link!), and **PAP-A-073 eliminates the snapshot transfer completely on reconnects**.
- **Document writes (`608 B` per edit):**
  - Document mutations carry strict sequential versions (`v -> v+1`). Even on WebTransport, applying `v+2` before `v+1` is invalid unless reordered/buffered by version — so a lost delta packet **still blocks applying subsequent document edits** in both TCP and QUIC.
  - Because `608 B` fits in a single datagram/segment, steady-state latency without loss is identical (~0.5 RTT).
- **Where WebTransport genuinely beats WebSocket on a lossy WAN:**
  1. **Ephemeral cursor presence (`presence` messages):** Sending cursor coordinates over **unreliable WebTransport datagrams** prevents a dropped cursor packet from stalling a document delta (and prevents a 96 KB sprite cel delta from stalling cursor updates). Over TCP/WS, both share one ordered byte stream (head-of-line blocking).
  2. **Independent streams for pins/chat vs doc deltas:** A large pin or sprite delta would not delay a chat message or pin rev notice.
  3. **QUIC connection migration:** Switching Wi-Fi <-> 5G preserves the QUIC connection without a TCP reconnect. However, because `PAP-A-073` already resumes `/ws` with only missed deltas, a WebSocket reconnect on network switch only costs ~1–2 RTTs (~200 ms) rather than re-downloading the document.

## Summary of trade-offs

| Criterion | HTTP/1.1 + WS (today) | Reverse proxy HTTP/3 + WS | Built-in `quic-go` HTTP/3 + WebTransport |
| --- | --- | --- | --- |
| Zero-config localhost & Docker | Yes | N/A (remote only) | No (TLS cert rotation, UDP ports, cross-scheme auth) |
| Works on plain LAN HTTP | Yes | Via proxy HTTPS | No (not a secure context) |
| Tauri Linux (`WebKitGTK`) & macOS | 100% | 100% | Needs WS fallback everywhere |
| MCP clients compatibility | 100% | 100% | 100% (TCP stays) |
| Gain over PAP-A-070/073/074 on loopback | Baseline | None | None |
| Gain on lossy WAN (2% loss, 100 ms RTT) | Baseline | Faster asset load (HTTP/3) | Unreliable presence datagrams + seamless Wi-Fi/5G migration; small (~1 RTT) gain on doc writes |

## Conclusion

For Paprika's current architecture (local-first server, Tauri desktop app, optional self-hosted remote behind a reverse proxy), **PAP-A-070 + PAP-A-073 + PAP-A-074 already deliver >90% of the practical network win** without TLS/CA friction, cross-scheme cookie complexity, or dual WS/WebTransport client stacks. Built-in QUIC/WebTransport is therefore **deferred**, while remote deployments are encouraged to enable HTTP/3 at their reverse proxy (e.g. Caddy).
