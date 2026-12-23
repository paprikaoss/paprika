🇺🇸 English | [🇧🇷 Português](../pt-BR/arquitetura.md)

# Architecture

```
 agent (Claude Code, Cursor…)              human (browser)
        │ MCP stdio | Streamable HTTP /mcp        │ WebSocket /ws
        ▼                                         ▼
 ┌──────────────────────── server (paprika) ────────────────┐
 │ MCP (JSON-RPC) ──┐                       ┌── HTTP API + /ws  │
 │                  ▼                       ▼                   │
 │        Store  (internal/core: applyOps + History, SQLite)    │
 └───────────────────────────┬─────────────────────────────────┘
                             ▼
                    paprika.db (SQLite) ── import/export ── design.paprika.json (git)

 ┌──────────────── @paprika/core (TypeScript) ─────────────────┐
 │ schema (zod) · applyOps (transaction) · History (undo/redo)  │
 │ nodeStyle → React canvas · renderHTML · exportReact          │
 │ lintDocument · outline/queryNodes      (reference for Go)    │
 └──────────────────────────────────────────────────────────────┘
```

## Decisions

### Document model and transactions

Paprika stores documents as a flat node map combined with `children` arrays on container nodes (`frame`, `group`, `page`). This gives agents O(1) lookup by id while keeping an explicit tree for rendering. `parseDocument` enforces structural integrity: no orphans, no duplicates, consistent `parentId`, pages only at the top level, and once any page exists, only pages are allowed at the top level.

Every write passes through `applyOps`. The canvas, MCP tools, and `POST /api/ops` all emit the same operations. Each transaction runs on a clone and commits the updated document only if every operation succeeds, returning inverse operations that feed the shared undo/redo history.

Unknown fields are rejected. Zod would drop typos like `colour` instead of `color` silently; for agents, an explicit error is cheaper than a wrong design.

Composite operations (`group`, `ungroup`, `add_page`) expand inside the transaction. `applyOps` converts them into create, move, update, and delete operations against the live document state (`packages/core/src/structure.ts`), so a canvas or agent working from a slightly stale copy still gets a valid result in a single undo step. A group's bounding box is derived: at the end of every transaction, `fitGroups` fits each group to its children (deepest first) and shifts children so nothing moves on screen. The inverse stores only positions, and `width`/`height` on a group are rejected as input.

### Shared rendering and path engine

`nodeStyle` produces the CSS used by the canvas, screenshot HTML, and React export, so the PNG an agent inspects matches what a human sees.

For `path` nodes, `pathAttrs` plays the same role for `<svg>` and `<path>` attributes. `packages/core/src/path.ts` handles path parsing, normalization, and exact bezier and arc bounds identically on the server, in the canvas, and in tests. Invalid `d` strings are rejected with the offending character position.

### Storage, server model, and workspaces

Documents, tokens, and undo/redo history live in SQLite ([ADR 0001](adr/0001-go-server-sqlite.md)). Each change commits as one transaction before the server replies, and `.paprika.json` files move in and out only through `paprika import` and `paprika export`.

MCP over HTTP is stateless. The server holds no per-connection state that could leak (`Mcp-Session-Id` carries only the client name), all state lives in the store, and write tools reply only after the change commits. The server runs local first, binding to loopback with Host/Origin validation, with optional owner login, encryption at rest, 2FA, scoped agent tokens, and peer-to-peer team roles ([ADR 0018](adr/0018-team-roles.md), [ADR 0021](adr/0021-account-keys-backups.md)).

Each workspace is one document, and the overview lists every document in the server's database:

- `Store` keeps one active document. `openWorkspace` swaps it in place and emits a change with kind `open`, so WebSocket clients, the HTTP API, and MCP tools follow along automatically. Canvas and agents share the active workspace on purpose so the human can watch agent edits.
- A canvas tab at `/w/<id>` is the exception. It sends `{type:"view", workspaceId}` over WebSocket, and the server routes that connection's document, edits, and undo to that workspace (`ApplyIn`/`StepIn`, with `OnAside` events for an inactive workspace). Viewing a URL never switches the active workspace, while connections without a `view` follow the active one.
- Undo history belongs to each workspace and persists in SQLite across workspace switches.
- The active workspace is per process: a separate `paprika mcp` over stdio keeps its own.

### Components and derived instances

A component is a frame with `component: true`. It can declare `componentProps` (`text`, `boolean`, `variant`) and contain frames or groups named with `slot`. An instance is a frame with `instanceOf`, plus optional `scale`, `propValues`, `slots`, and `overrides`.

- Overrides target a component node id or a path `instance/copy`. Copies allow `fill`, `color`, `text`, `src`, `alt`, `visible`, and `opacity`; the root allows `fill`; a nested instance path allows `propValues` and `slots`.
- Nodes inside a component can `bind` a `text` prop to their text, a `boolean` prop to `visible`, or a variant map that omits the node unless every pair matches (each pair may list several options, and any matching option counts). On the component itself, only the default variant is drawn while others stay hidden in the document. Bindings are checked when the transaction ends, so a component and its bound children can be created in one call.
- Slot fills clone existing nodes into the slot. Instances may nest, and cycles are rejected.

At the end of every transaction, `syncInstances` (`packages/core/src/component.ts`) validates these rules and rebuilds each instance's children from its component. Each copy gets a deterministic id (`copyId`, FNV-1a of instance + source id, matching the Go port) and a `sourceId`.

Copies are ordinary nodes, so renderers, exports, and lint rules work unchanged. Because they are derived, undo never stores them: undoing a change to the component or instance and syncing again restores them.

An `update` on a copy turns into an override on the outermost instance, keyed by the joined path, while moving, deleting, or adding children inside an instance is rejected. `detach` converts an instance into a plain frame with the same ids and removes `bind` from the copies. `detach_tokens` on an instance or copy touches only the overrides it owns and reports the derived fields it skipped.

### Diagram shapes and connectors

A `shape` node (`rect`, `ellipse`, `diamond`, `triangle`, `cylinder`, `parallelogram`, `cloud`, `note`) is a box with text inside. `shapeAttrs` paints it as an `<svg>` outline behind the text in the canvas, screenshots, React export, and SVG export.

A `connector` stores only its ends (`from`/`to`: a `nodeId` with an optional side, or free `x`/`y` coordinates in the parent), its route (`straight`, `elbow`, `rounded` with `radius`, or `curve` with optional `control`), and its appearance.

- `routeConnectors` (`packages/core/src/diagram.ts`) recomputes `x`, `y`, `width`, `height`, and `d` at the end of every transaction, after instance sync. Passing these fields as input is rejected, and like instance copies, this derived geometry stores no inverse for undo.
- Endpoints clip to the shape's outline using only `sqrt` (no trigonometry), so the Go port computes identical numbers.
- Deleting a node deletes all connectors attached to it in the same operation (undo brings both back), and a connector never counts in its group's bounding box.
- `draw_diagram` is a pure function of the document (`diagramOps`). It ranks shapes by longest path (ignoring back edges found by DFS), centers each layer, and returns plain `create` ops.
- `elbow` and `rounded` connectors bend around other shape boxes in the same parent with 8px of clearance; `straight` and `curve` routes do not.
- `relayout: true` accepts existing shape ids and returns `update` ops (`x`/`y` when given, otherwise the current `x`) so attached connectors re-route in the same undo step.

### Resize constraints

Any scene node other than a page or connector can set `constraints: { horizontal: left|right|center|scale, vertical: top|bottom|center|scale }`. Omitted axes default to `left` and `top`.

At the end of a transaction, before `fitGroups` and `syncInstances`, a frame whose numeric width or height changed moves or scales each non-flow child (when the frame has no row/column layout, or the child has `layoutPositioning: "absolute"`):

- `left` / `top`: keeps the box position.
- `right` / `bottom`: preserves the far margin.
- `center`: preserves the distance to the parent's center.
- `scale`: multiplies `x`/`y` and numeric `width`/`height` by the parent's size ratio. `hug` and `fill` sizes stay unchanged, so only the position scales.

The calculation uses the stored box and ignores rotated bounds. A frame sized `fill` or `hug` (on an axis that was also non-numeric before the transaction) repositions its pinned non-flow children by the change in its laid-out size. The pass compares layout-engine boxes before and after the transaction, so a `fill` frame in a column receives the full delta of a resized ancestor and one in a row receives its share of the free space.

A group's `scale` constraint scales descendant boxes down to any nested frame, whose children then follow their own constraints. An instance's width and height stay controlled by its component, so `scale` on an instance only moves it. Like connector geometry, these adjustments are derived: undo resizes the parent and runs the pass again. The inspector shows both axes on eligible children.

### Import and SVG export

`importSVG` and `importHTML` (`packages/core/src/svgImport.ts`, `htmlImport.ts`, built over a tolerant reader in `markup.ts`) are pure functions in the core. They return `NodeInput` trees plus `warnings`, and callers write them with ordinary `create` ops, so pasting uses the same validation and creates one undo step.

- `importSVG` turns `<text>` into text nodes and expands `<use>`/`<symbol>` sprites; images, gradients, masks, and `<style>` stay warnings.
- `importHTML` is the inverse of `nodeStyle`: HTML from `renderHTML` (which tags each element with `data-paprika-type`) comes back with the same types and fields. The pure function reads only inline styles.
- `import_markup` with `format: "html"` and `computed: true` (legacy alias `import_html`) resolves `<style>` rules in the Go CSS parser and writes matched styles inline before passing the result to `importHTML` (no browser required).
- `exportSVG` builds SVG from boxes computed by core `layout(doc)` (auto layout, `hug`/`fill`). Text splits on `\n`, and glyph wrapping stays approximate. An optional `Measure` hook still overrides boxes and lines for goldens and legacy paths; `MEASURE_SCRIPT` remains for that.

### WebSocket sync and page-by-page loading

#### Snapshots and deltas

A `/ws` connection receives a full snapshot `{type:"doc", doc, version, actor, label, kind, canUndo, canRedo}` on open, after `view`, when the server swaps the active workspace or reloads from the database, and when the connection falls behind.

Every other write broadcasts a delta: `{type:"delta", id, version, base, actor, label, kind, canUndo, canRedo, name?, rootIds?, nodes?, tokens?, modes?, tokenMeta?, assets?}`.

- `id` is the workspace id, and `base` is the version the delta applies on (always `version - 1`).
- Each map patch uses `{set?: {key: value}, del?: [key]}`: `nodes.set` carries the new value of every changed or created node, `nodes.del` lists removed ids, and `rootIds` and `name` appear only when they changed.
- When a node's row exceeds 16 KB and it already existed with the same type, it goes out as a key patch: `nodes.patch: {id: {set?: {path: value}, del?: [path]}}`. A path is either a field (`"name"`) or one key of an object field (`"cels.3"`), so a paint stroke sends one cel instead of the whole layer (PAP-A-123). Reconnect resumes still send whole nodes.
- The server computes the delta while persisting the write (`writeDocument` already compares previous and new rows), avoiding an extra pass over the document. When a change cannot fit this format (a map appearing or disappearing, unexpected key order, `open`, `reload`, or import), the event carries no delta and the server sends a snapshot.

#### Outbox queuing and client sync

The per-connection outbox (`wsoutbox.go`) never coalesces or drops deltas; they queue in order behind the document slot. A snapshot in the slot supersedes pending deltas up to its version, and later deltas apply on top of it. If more than 256 deltas or 2 MiB are pending for a connection, or if a delta would leave a gap, the queue collapses into one fresh snapshot so the connection stays open.

The canvas applies a delta only when `base` matches its applied version and the workspace matches; otherwise it re-sends `view` to request a snapshot (`apps/web/src/data/live/doc-delta.ts`, `live-store.ts`). Applying a delta copies the `nodes` map while keeping object identity for every untouched node, and changed or created ids come directly from the message without serializing anything to find them. Clients that only understand `doc` must send `view` after every `delta` to stay in sync; the canvas, e2e helpers, and perf suite understand both.

#### Page-by-page loading

A tab that sends `{type:"hello", pages:true}` before `view` opens one page at a time ([ADR 0008](adr/0008-page-snapshots.md), `pageview.go`):

- `view` accepts a `pageId`. The snapshot carries every page node as a stub (with its `children`), the subtree of each loaded page, the recursive reference closure (`instanceOf`, every id in `sourceId`, `slots`, connector ends, and each master's ancestors), only the assets used by those nodes, and `partial: {loaded}`.
- `{type:"page", pageId | nodeId}` loads another page (or the page containing a node) and replies with `{type:"nodes", id, version, pageId, loaded, nodes, assets?}` plus an ack with `pageId`. The tab merges those nodes without changing its version.
- Deltas to a page-scoped connection are filtered against its closure: nodes entering it arrive in `nodes.set` with their subtrees, nodes leaving go into `nodes.del`, and `loaded` is sent when a loaded page is deleted.
- Presence carries `pages` (the page of each node) so a tab can follow an agent onto a page it has not loaded.
- Clients without this capability, MCP, the HTTP API, export, and team sync continue working on the full document.

### Agent presence

Agent presence is implicit and ephemeral. Agents never call a presence tool: every MCP tool call that reaches its handler reports `{agent, actor, tool, nodes}` to the store's `PresenceHub` (`server/internal/server/presence.go`), and `/ws` broadcasts `{type: "presence", agent, actor, tool, nodes, idle}`.

- `nodes` holds the ids the call created or, if none, the existing ids named in its arguments.
- `agent` is a hash of the HTTP `Mcp-Session-Id` (so two sessions of one client appear as two agents) or the actor on stdio.
- Presence never touches the document, history, or disk. A canvas that connects gets each agent's last presence from the past 2 minutes right after the document.
- The canvas measures nodes in the DOM (keeping auto layout and `hug` accurate) and draws the cursor, outline, and roster (`apps/web/src/components/frontends/canvas/overlays/agent-cursors.tsx`).
- Nodes an agent creates appear in the document right away with full styling. The client animates only the agent's outline across the created ids (`BuildReplay` in `agents.ts`, one pass per actor, up to about 2 s per write, disabled under `prefers-reduced-motion`).

### Web app data layer and shortcuts

`apps/web` reaches the server only through `src/data/`:

- `data/api.ts` is the HTTP entry point and raises errors as `ApiError`. A non-JSON 200 response (such as `GET /api/team` without `--team`) is treated as invalid by `api()`. `fetchTeamStatus` bypasses `api()` and returns `null` for a non-JSON 200, a refusal, or a network failure, which the editor reads as "no team".
- `data/live/` is the React-free `/ws` client: `socket.ts` manages the connection, backoff (1 s, 2 s, then 5 s), and `reqId` requests; `doc-delta.ts` applies deltas copy-on-write; `live-store.ts` holds state, batches frames within one animation frame into a single update, and resyncs with `view` when `base` mismatches or an ack announces a version that never arrives.
- `LiveProvider` creates one client per app. Containers read state with `useLive(selector)` and write with `useLiveActions().apply(ops, label)`, which returns a promise settled by the `ack` or `error` of its `reqId`. Nothing is applied optimistically.

The remaining layers sit above `src/data/`: `adapters/` holds pure functions mapping server shapes to frontend props, and `editor/` and `overview/` hold containers (each editor region sits inside a `RegionProfiler`, see `src/perf`). `src/test/architecture.ts` enforces these rules by keeping network calls (including any `/api` path in a string), stores, and sockets (even inside an object literal or an immediately invoked function) out of every other layer, and by keeping adapters free of storage, hooks, impure `lib` modules, and mutable module state (`let`).

Keyboard shortcuts are split into two scopes (`editor/shortcuts.ts`, `KeyScope`):

- Selection keys (Delete, Backspace, Ctrl+A/G/D, arrows, tool letters, and the selection part of Esc) apply only when focus is on the page, stage, layers tree, or stage toolbar.
- App keys (undo, history, import, export, pins) work anywhere in the editor except inside a dialog, menu, or text field.

Integration made two additive updates to the frontend contracts: `history-step.time` and `properties-panel` `ActivityEntry.time` accept a `ReactNode` (strings still work), and the overview sidebar includes an inline new-project field.

## Server and core

`server/` is the only server; the TypeScript server it was ported from has been removed. `server/internal/core` is a Go port of `@paprika/core`, which runs in the canvas and stays the reference implementation. Fixtures generated from the TypeScript core (`pnpm go:golden`) lock the Go port byte for byte.

The MCP contract (tool definitions and instructions) lives in `server/contract/mcp.json` and is served verbatim. `packages/e2e` tests the compiled binary from outside across MCP, HTTP, WebSocket, and the canvas.

### HTTP layer

`StartHTTP` mounts the canvas, `/api/*`, team routes, `/ws`, and Streamable HTTP `/mcp` on [Gin](https://gin-gonic.com/) (`gin.New()`, release mode, trusted proxies disabled). Panic recovery and the Host/Origin check (`AllowedRequest`) run as middleware before every route, including 404s.

`/ws` uses `github.com/coder/websocket` inside a Gin handler, and `team.Service.Routes` attaches to a Gin router. The MCP protocol (`MCP.Handle`, tools, schemas) and stdio (`ServeStdio`) stay outside Gin.

## Known limitations

### Processes and presence

- Two processes on the same database (`serve` + `mcp`) see each other's commits within ~300 ms, while each keeps its own active workspace. To use MCP and the canvas together, prefer `paprika serve` with MCP over HTTP.
- Agent presence reaches only canvases of the same process. A `paprika mcp` (stdio) process whose port was taken runs without a canvas, so its cursor does not show in the `paprika serve` canvas. Use MCP over HTTP to be seen.
- CLI help text is in Brazilian Portuguese; the agent guide and MCP messages are in English.

### Canvas, layout, and styling

- Boolean operations on paths exist only as an MCP tool (`combine_paths`); the canvas has no menu for them. Points of an existing path can be edited on the canvas (double-click a selected path) or with `edit_path`.
- Dragging on the canvas moves only nodes whose parent has no auto layout (in row/column frames, order comes from the layout).
- Groups have no rotation of their own (rotate the children instead), and children sized `hug`/`fill` count as a point when the group box is fitted. Nodes inside a row/column frame cannot be grouped because their position comes from the flow.
- `layout()` follows `flex-wrap` as `nodeStyle` emits it: items go on a line while they fit (`fill` counts as 0 wide), lines are as tall as their tallest item and share leftover cross space equally (`align-content` stays at its CSS default), `justify` and `align` apply per line, and one `gap` sets both column and row gap. A row that hugs its width never wraps (CSS `max-content`), so a wrapping frame needs a fixed width or `fill` inside a parent that has one. Flex shrink and baseline alignment are not modeled.
- `scale` does not scale a `fontSize` that is a token.
- Contrast lint ignores gradients and background images.

### Import, export, and fonts

- SVG import skips text, images, gradients/patterns (filled gray), masks, clip paths, and `<style>` CSS.
- HTML import reads only inline `style=""` attributes (no classes or stylesheets).
- SVG export leaves out CSS gradient strings and background images, and emits structured `gradient` values as SVG gradients (linear and radial) or `foreignObject` (conic).
- In SVG export, shadows on frames, rectangles, ellipses, and images render as CSS box shadows (spread and inner shadows included, clipped as in the browser). Nodes with `filter` wrap in an SVG filter, and `backdropFilter` paints as a filtered copy of what lies behind the node clipped to its box. Paths and diagram shapes stay on `feDropShadow` without spread or inner shadow (with a warning). Export uses `layout(doc)` without headless Chromium, so text glyph wrap is approximate.
- Any `fontFamily` without a generic family (`serif`, `sans-serif`, `monospace`, ...) gets one appended in `nodeStyle` (`sans-serif` unless the name looks serif or mono), so a missing face never falls back to the browser's default serif. The `Inter` font embedded in exports is also served by the Go server (`/fonts/inter.css`, `/fonts/Inter-*.ttf`) and injected into screenshots, so `Inter` looks the same on the canvas and in `render_screenshot` (across PNG, JPEG, WebP, AVIF, PDF, and SVG formats). Other families are drawn by `paprika-render` using font files fetched from Google Fonts on first use or from local folders ([ADR 0016](adr/0016-server-text-beyond-inter.md), [Docker](docker.md)); on the canvas they still depend on the fonts the browser has.

## Decision records

| ADR | Status | Summary |
| --- | --- | --- |
| [ADR 0001: Go server with SQLite](adr/0001-go-server-sqlite.md) | Accepted | Single Go server backed by SQLite. |
| [ADR 0002: Canvas renderer in Rust/WASM (WebGPU with a CPU fallback)](adr/0002-canvas-renderer-rust-wasm.md) | Accepted | Opt-in hybrid renderer; DOM stays the default. |
| [ADR 0003: Tailwind CSS for the canvas app UI](adr/0003-tailwind-css.md) | Accepted (amended by ADR 0009) | Tailwind v4 without Preflight so app CSS never changes how a document renders. ADR 0009 turns Preflight on in `apps/web` and isolates the document inside the canvas world instead. |
| [ADR 0004: Peer-to-peer team sync (Iroh, Loro, Rust sidecar)](adr/0004-p2p-team-sync.md) | Accepted | Peer-to-peer sync protocol documented in [team-sync.md](team-sync.md). |
| [ADR 0005: shadcn components on Paprika's closed theme](adr/0005-shadcn-ui.md) | Superseded by ADR 0009 | Amended ADR 0003 with copied primitives and `ui-*` semantic tokens, still without Preflight. Described `web-legacy`, replaced by `apps/web` without shadcn. |
| [ADR 0006: Astro (static) for the site](adr/0006-astro-site.md) | Accepted | `apps/site` builds the landing page from a Paprika document and every doc page from Markdown in `docs/`, with search, grouped sidebar, and light/dark themes. |
| [ADR 0007: Component libraries](adr/0007-component-libraries.md) | Accepted (2026-12-03), implemented (PAP-A-145..149) | Libraries are `kind: "library"` documents listed under Libraries in the overview and loaded by workspaces as read-only linked copies. Updates arrive via published versions; **Open in library** and **Back to <workspace>** links navigate between them. |
| [ADR 0008: Open a workspace one page at a time](adr/0008-page-snapshots.md) | Accepted, implemented (PAP-A-071) | Opening snapshot carries the active page and the masters it uses; other pages load on demand as an additive extension to `/ws`. |
| [ADR 0009: The web app on TanStack Start and the UI SDK](adr/0009-web-app-tanstack-ui-sdk.md) | Accepted | `apps/web` as a TanStack Start SPA served by the Go server, data only through `src/data/`, per-instance TanStack stores, headless UI SDK on brand tokens (no shadcn), Tailwind with Preflight, i18next. |
| [ADR 0010: Any shape holds children through a frame outline](adr/0010-frame-outline.md) | Accepted, implemented (PAP-A-069) | Only frames, groups, and pages keep `children`. A frame gets a `contour` (`rect`, `ellipse`, or `path`) that paints and clips it, with one nesting limit of 64 levels. |
| [ADR 0011: Grid layout on frames](adr/0011-grid-layout.md) | Accepted (2026-11-30), implemented (steps 1 to 3) | `layout.mode: "grid"` with column and row tracks (px, `fr`, `hug`), `gridColumn`/`gridRow` spans on children, and one grid engine in each core checked against Chromium. |
| [ADR 0012: Server rendering without Chromium](adr/0012-server-render-without-chromium.md) | Accepted (2026-11-30, option C) for PAP-A-089 | Rust renderer paints on the server as a native sidecar (`paprika-render`), with real text measurement in the cores and a 0.99 parity gate before Chrome leaves the image. |
| [ADR 0013: Sprite nodes for pixel art](adr/0013-sprite-nodes.md) | Accepted (2026-12-02, option D), implemented (PAP-A-110..115) | `sprite` node with `sprite_layer` children holding RLE cels, `paint` and `sprite_frames` ops, and one `spriteRaster` feeding the display list as a pixelated image. |
| [ADR 0014: SQLite migrations with goose](adr/0014-sqlite-migrations-goose.md) | Accepted (2026-12-02), implemented | Versioned migrations embedded in the binary (SQL or Go), a cross-process lock in SQLite, `VACUUM INTO` backups instead of down migrations, and refusal to open a newer database. |
| [ADR 0015: Access control, encryption at rest and encrypted backups](adr/0015-access-encryption-backups.md) | Accepted (2026-12-02), implemented through ADR 0021 (PAP-A-178..189) | Threat model and recommended rollout for login, per-agent tokens, password-wrapped keystore, encrypted SQLite, and age-encrypted backups. |
| [ADR 0016: Server text beyond Inter: fonts on demand, shaping in Go](adr/0016-server-text-beyond-inter.md) | Accepted (2026-12-03), implemented (PAP-A-122) | `paprika-render` draws any Google Fonts family and the main scripts, fetching and caching fonts on demand (plus local folders and a Noto fallback chain), shaping in Go with `go-text/typesetting`, and loading each font into the sidecar once. |
| [ADR 0017: Desktop app with Tauri](adr/0017-desktop-app-tauri.md) | Accepted (2026-12-05), implemented (PAP-A-136..140, 161, 189) | Tauri 2 shell running the Go server, `paprika-render`, and `paprika-sync` sidecars with login enabled, native OS menu, Stable/Beta channels, pre-update versioned backups, and startup rollback recovery (macOS/Windows signing pending). |
| [ADR 0018: Roles in a team](adr/0018-team-roles.md) | Accepted (2026-12-03), implemented (item M) | Option B: admin, editor, commenter, and viewer, enforced by every peer on each envelope. Only admins invite; the founder can hand over and leave and shows a Founder label. Signed role grants live in the team file, pins in their own document, using team format `paprika-team/2`. |
| [ADR 0019: A design system per workspace](adr/0019-design-system.md) | Accepted (2026-12-03, option A), implemented (PAP-A-142..144) | `designSystem` field with rules and groups, virtual page drawn by the app, `get_design_system` tool, and lint checks derived from the rules. |
| [ADR 0020: Community and federation](adr/0020-community-federation.md) | Accepted (2026-12-06) | Signed `.paprika-lib` package per published library version, ActivityPub on an opt-in listener serving only federation routes, Explore via gossip in `paprika-sync`, and Iroh tickets for publishers without a public address. Signed packages, trust, federation listener, following, and receiving done (PAP-A-167..170, [federation](federation.md)); Explore gossip node, search, and block lists done (PAP-A-171..172, [explore](explore.md)). |
| [ADR 0021: Account, keys and backups](adr/0021-account-keys-backups.md) | Accepted (2026-12-10), implemented (PAP-A-178..189) | Builds on ADR 0015: password or recovery code restores a backup (backup key travels wrapped in the archive), one profile per instance, opt-in OS keychain in the desktop app only, per-agent token scopes bounded by member role, and all private keys in the keystore. |
| [ADR 0022: Pixel art rigging and skeleton](adr/0022-sprite-rigging.md) | Accepted (2026-12-04), implemented | Bones and poses on sprites (`edit_rig` actions `set`/`pose`/`bake`/`interpolate`, with legacy aliases `set_rig`, `pose_rig`, `bake_rig`, `interpolate_rig`). |
| [ADR 0023: Pixel art animation suite](adr/0023-sprite-animation-suite.md) | Accepted (2026-12-04), implemented | Onion skin, filmstrip verification, and engine presets for sprite exports. |
| [ADR 0024: Deterministic pixel art animation toolkit](adr/0024-pixel-art-animation-toolkit.md) | Accepted (2026-12-06), implemented (PAP-A-190..195) | Five slices in the cores and MCP; canvas gestures are deferred. |
| [ADR 0025: Chat on the canvas](adr/0025-canvas-chat.md) | Accepted (2026-12-14, option B), implemented (PAP-A-157..159) | Dedicated `chat_messages` channel per workspace (separate from pins), `post_chat`/`read_chat`/`wait_for_events` MCP tools (legacy alias `wait_for_chat`), `/api/chat` + `/ws` live frames, and floating collapsible canvas dock. |
| [ADR 0026: Native GPU canvas renderer inside the Linux desktop shell](adr/0026-desktop-native-gpu-canvas-linux.md) | Accepted (2026-12-18, option A, default-on) | Native Linux `wgpu`/Vulkan backend enabled by default in the Tauri shell with cached `vello::Scene`, binary IPC readback, atomic software-2D `putImageData` canvas resize+blit (avoiding WebKitGTK overlap-promotion of zoomed DOM text; 1.28 ms p95 @ 1080p on RTX 5090, 4.16 ms on AMD RADV iGPU), environment-scoped Vulkan/WebGPU menu options, and automatic fallback to `vello_cpu`. |
| [ADR 0027: Adopt the official MCP Go SDK (`modelcontextprotocol/go-sdk`) for MCP transport](adr/0027-mcp-go-sdk.md) | Accepted (2026-12-18), implemented | Replaces hand-rolled HTTP/stdio MCP framing with `github.com/modelcontextprotocol/go-sdk` (`StreamableHTTPHandler` + `IOTransport`) over one shared `*mcp.Server`, keeping `server/contract/mcp.json`, `internal/zod`, `internal/jsonv`, hidden legacy aliases, and `Mcp-Session-Id` presence/re-init intact. |
| [ADR 0028: Zero product feature flags and UI-first configuration (v2.0)](adr/0028-v2-zero-feature-flags.md) | Accepted (2026-12-18), implemented | Removes user-facing feature flags and legacy 1.x aliases: owner login and Adiantum SQLite encryption at rest are always on, Explore/Federation/Web Fonts/Update Check are configured 100% through Settings with live hot-reload, and the canvas renderer defaults to Automatic (`Linux Vulkan → WebGPU → DOM`) with Compatibility mode (DOM). |
