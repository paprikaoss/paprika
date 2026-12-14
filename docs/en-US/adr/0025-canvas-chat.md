🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0025-chat-no-canvas.md)

# ADR 0025: Chat on the canvas as a workspace channel

- Status: Accepted (maintainer decision, 2026-12-14: option B)
- Date: 2026-12-14
- Backlog: PAP-A-157 (this ADR), PAP-A-158 (server + MCP), PAP-A-159 (canvas UI), PAP-A-160 (team sync)
- Code today: `server/internal/server/pins.go`, `pins_http.go`, `pins_mcp.go`, `agents.go`, `migrate.go`; `apps/web/src/components/frontends/pins/`, `apps/web/src/editor/regions/stage.tsx`

## Context

Paprika already has spatial comments (**pins**, section I / `#409` / `#411`): numbered pins anchored to a node or region on a page, with a **To** recipient (`""` any agent, `"agent:<name>"`, `"people"`, `"person:<id>"`), a claim/reply/resolve lifecycle, and optional reference attachments (`PAP-A-218`).

Pins work well for localized review and anchored tasks, but they are awkward for open-ended conversation with connected MCP agents ("create a pricing screen matching the design system", "why did `lint_design` flag the header?", "hand this off to `reviewer`"). Creating a pin requires picking a point on the canvas and leaves an open badge to claim and resolve.

Wave 4 fixed one core constraint: **Paprika ships no built-in LLM client and holds no API keys**. The chat channel only stores, syncs, and routes messages between people on the canvas and the agents already connected through the local MCP server.

PAP-A-157 asks to settle five decisions before implementing PAP-A-158 and PAP-A-159:

1. Data model: unanchored rows in `pins` vs a dedicated `chat_messages` channel sharing the comments vocabulary.
2. History and pagination.
3. Addressing / mentioning agents (`To`).
4. Size limits.
5. Permissions for `viewer` and `commenter` roles (ADR 0018, ADR 0021) and forward compatibility with team sync (PAP-A-160).

## Options

### Option A: Unanchored rows inside `pins`

Store chat messages in the existing `pins` table with `node_id = ''`, `region = '{}'`, and a new `kind = 'chat'` discriminator.

- Pros: reuses `pins.recipient`, `pins.rev`, and the `<doc>/pins` sync stream directly.
- Cons:
  - `pins` models spatial tasks with a sequential canvas number (`n`), page/region coordinates, a four-state workflow (`open | claimed | resolved | deleted`), `claimed_by`, `resolved_by`, and nested `pin_replies`. Chat has none of those: it is a flat, append-only workspace stream.
  - Every existing query and UI consumer (`ListPins`, `CountOpenPins`, `wait_for_pins`, `PinsPanel`, canvas badges, and the `openPins` reminder appended to MCP mutations) would have to filter `kind != 'chat'`, risking 1.x regressions for agents that already rely on `list_pins` / `wait_for_pins`.

### Option B: Dedicated `chat_messages` table sharing the comments vocabulary (recommended)

Store chat in its own append-only `chat_messages` table (migration 16) while reusing the exact recipient vocabulary (`ValidPinTo`), actor format (`user` / `person:<id>` / `agent:<name>`), node citation links (`PAP-A-125`), and `commenter` role rules from comments.

- Pros:
  - Clean separation: `pins` stays spatial and task-oriented with zero breaking changes to 1.x MCP tools or UI.
  - Flat chronological stream (`seq` per workspace, `rev` globally) maps directly to `read_chat {since, limit}` and `wait_for_chat {since, timeoutMs}` without synthetic coordinates or fake `open`/`resolved` statuses.
  - Forward-compatible with `PAP-A-160`: in team sync, chat messages can live under a dedicated `chat` map inside the existing `<doc>/pins` Loro document so `commenter` envelope checks in `paprika-team/2` keep working without a protocol bump.
- Cons:
  - One small new SQLite table and HTTP/MCP surface (`POST/GET /api/chat`, `post_chat`, `read_chat`, `wait_for_chat`), mirroring the existing `pins*.go` pattern.

## Proposed design (Option B)

### 1. Storage and history (`chat_messages`, migration 16)

```sql
CREATE TABLE IF NOT EXISTS chat_messages (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,           -- monotonic per workspace (1, 2, 3...)
  author     TEXT NOT NULL,              -- "user", "person:<id>", or "agent:<name>"
  recipient  TEXT NOT NULL DEFAULT '',   -- ValidPinTo: "", "agent:<name>", "people", "person:<id>"
  text       TEXT NOT NULL,              -- plain text, max 4000 runes (may contain PAP-A-125 links)
  created_at INTEGER NOT NULL,           -- Unix ms
  rev        INTEGER NOT NULL            -- global monotonic counter for wait_for_chat and /ws
);
CREATE INDEX IF NOT EXISTS chat_messages_doc_seq ON chat_messages(doc_id, seq);
CREATE INDEX IF NOT EXISTS chat_messages_rev ON chat_messages(rev);
```

- Messages are **append-only** and scoped to one workspace (`ON DELETE CASCADE` with the document).
- Pagination uses `limit` (default `50`, max `200`):
  - HTTP `GET /api/chat?workspaceId=&limit=&before=<seq>` loads the newest page and paginates backward (`hasMore: boolean`) for infinite scroll / "Load earlier messages".
  - MCP `read_chat {since, limit, to, workspaceId}` reads forward from `rev > since` (default `since: 0`, returning the latest `limit` messages when `since == 0`, and chronological `rev > since` deltas when `since > 0`), returning `{ messages, rev, hasMore }`.

### 2. Addressing and mentioning agents (`To`)

Chat reuses `ValidPinTo`:

| `to` value | Meaning | Wakes `wait_for_chat`? |
| --- | --- | --- |
| `""` | Any connected agent (default from canvas composer) | Yes, for every connected agent |
| `"agent:<name>"` | Directed to a specific agent | Yes, only for `agent:<name>` |
| `"people"` | For people / team discussion (default from agent `post_chat`) | No (agents still see it in `read_chat {to: "all"}`) |
| `"person:<id>"` | Directed to a specific teammate | No |

- Typing `@<agent>` or picking from the **To** dropdown in the composer sets `to = "agent:<name>"`.
- Agents never wake on their own messages (`author != actor`).

### 3. Node citations (`PAP-A-125`)

Messages may include standard Paprika workspace links (`/w/<id>?page=<p>&node=<n>`). In `post_chat`, agents can also pass optional `nodeIds: [...]`; the server validates the ids against the workspace, appends canonical node links when not already present in `text`, and returns structured `links` alongside the message. The canvas renders them with the same clickable pill component (`PinText`) that selects and centers the target node.

### 4. Size limits

- `MaxChatText = 4000` runes (trimmed; empty text rejected with `400`). Larger than `MaxPinText` (2000) to accommodate structured agent summaries and design explanations while staying bounded.
- `recipient` max `200` runes (same as `ValidPinTo`).
- `MaxChatWait = 60s` (`wait_for_chat` default `timeoutMs: 30000`, matching `wait_for_pins`).
- `nodeIds` on `post_chat`: max `12` ids per message.

### 5. Roles (`commenter` and `viewer`)

Consistent with ADR 0018 and ADR 0021:

| Role / token scope | `GET /api/chat`, `read_chat`, `wait_for_chat` | `POST /api/chat`, `post_chat` |
| --- | --- | --- |
| `admin` / `editor` | Yes | Yes |
| `commenter` | Yes | Yes (`post_chat` joins `commenterTools` alongside `act_on_pin`) |
| `viewer` | Yes | Refused (`403` HTTP / role error on MCP) |

### 6. Live updates and typing / answering indicators

- Persisted messages broadcast `{ type: "chat", workspaceId, rev }` over `/ws` (mirroring `{ type: "pins", rev }`).
- Ephemeral typing and answering signals travel over `/ws` without touching SQLite:
  - Client sends `{ type: "chat_typing", typing: boolean }` → server broadcasts `{ type: "chat_activity", workspaceId, actor, state: "typing" | "idle" }` (auto-expires after 4 s).
  - Connected agents already emit `Presence` while calling MCP tools; when an agent has active presence (or explicitly posts via `post_chat`), the canvas shows `"<agent> is answering…"` while tools are running and clears it as soon as `post_chat` lands or presence goes idle.

### 7. MCP contract (1.x additive, `PAP-A-158`)

Three new tools in `server/contract/mcp.json`:

- `post_chat` (`readOnlyHint: false`, `idempotentHint: false`): `{ text, to?, nodeIds?, workspaceId? }` → `{ message, rev }`
- `read_chat` (`readOnlyHint: true`): `{ since?, limit?, to?, workspaceId? }` → `{ messages, rev, hasMore }` (`to`: `"all"` default, `"agents"`, `"people"`)
- `wait_for_chat` (`readOnlyHint: true`): `{ since?, timeoutMs?, workspaceId? }` → `{ messages, rev, timedOut }`

No existing MCP tool signature or response changes.

### 8. Canvas UI (`PAP-A-159`, design-first)

Floating bottom-center channel over the canvas:

- **Collapsed**: compact pill (`Chat`, unread count badge, live answering indicator, `Shift+C` toggle respecting `singleKeyShortcuts`).
- **Expanded**: collapsible floating card (`min(520px, calc(100% - 2rem))`), clears `ZoomBar` (bottom-right) and shifts upward automatically when the toolbar is docked at `bottom`. Includes header with connected-agent pill, scrollable message list with `PinText` node-link chips, live typing/answering strip, and composer with **To** selector, quiet `N/4000` counter, **Cite selection** button, and read-only banner for `viewer`.

## Consequences

- Zero breaking changes in 1.x (purely additive migration 16, `/api/chat`, `/ws` `chat`/`chat_activity` frames, and 3 new MCP tools).
- `pins` stays lean and focused on spatial review; chat has clean chronological history and pagination.
- `PAP-A-160` (team sync) can replicate `chat_messages` inside `<doc>/pins` without bumping `paprika-team/2`.
