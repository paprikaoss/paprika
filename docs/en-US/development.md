# Development

Running Paprika from source, the repository layout, and the checks to run before a pull request. Back to the [README](../../README.md).

Português: [pt-BR/desenvolvimento.md](../pt-BR/desenvolvimento.md).

## Run from source

Requirements: Node 22+, pnpm 10+, and Go 1.26+.

```bash
pnpm install
pnpm build                                   # canvas + server binary (server/bin/paprika)
server/bin/paprika import packages/e2e/fixtures/demo.paprika.json --db design.db
server/bin/paprika serve --db design.db
# canvas: http://127.0.0.1:4777   ·   MCP: http://127.0.0.1:4777/mcp
```

### Screenshots over MCP

Taking screenshots over MCP requires Chromium. SVG export uses core `layout(doc)` and does not need a browser.

The server finds Playwright's browsers on its own. If none is installed, install Playwright's Chromium or point `PAPRIKA_CHROMIUM` at any Chrome:

```bash
pnpm --filter @paprika/e2e exec playwright install chromium
```

## Layout

```
packages/core     model (zod), atomic applyOps, History, nodeStyle, render/export, lint, outline
server/        the server (Go + SQLite): MCP (stdio and HTTP), WebSocket, HTTP API, screenshot, CLI
packages/e2e      black-box suites against the server binary: MCP/HTTP/WS API and canvas E2E (Playwright); fixtures/ holds the sample documents (demo generated over MCP by scripts/seed-demo.mjs)
apps/web          the web app the server serves by default (TanStack Start SPA, build in `apps/web/dist/client`, entry `_shell.html`): routes `/` and `/w/$workspaceId` on the live data layer (`src/data/`)
apps/site         landing page (drawn in Paprika) + docs site, published to paprikaspice.org
```

### Canvas locale

On first visit, the canvas UI matches the browser language (`en` or `pt-BR`). You can switch languages in the top bar, and the choice is saved in `localStorage` (`paprika.locale`).

- Default page names ("Page 1" / "Página 1") and blank workspace names follow the active UI locale when created from the UI.
- MCP and HTTP fallbacks stay in English, as do HTTP API and MCP error messages.
- E2E suites pin `pt-BR` through `packages/e2e/test/e2e/locale.ts`, except when a test checks English.

## Server (Go + SQLite)

The Go server lives in `server/` and stores documents, tokens, and undo/redo history in SQLite. Use `paprika import` and `paprika export` to move `.paprika.json` files in and out of the database (for example, to commit a design). See [server/README.md](../../server/README.md) for commands, storage layout, and tests, and [ADR 0001](adr/0001-go-server-sqlite.md) for the decision record.

Go linting (`cd server && golangci-lint run`) includes the `modernize` analyzer, so CI checks for gopls-style rewrites such as `errors.AsType` and `slices.Contains`.

## Commands

```bash
pnpm check        # build + typecheck + fixtures up to date + unit and Go tests + API and E2E suites
pnpm dev          # server with the demo (dev.db, reset on start); in another terminal: pnpm --filter @paprika/web dev (proxies /api, /ws, /mcp and /fonts to the server; `PAPRIKA_URL` changes the target)
pnpm test:api     # black-box MCP/HTTP/WS suite against server/bin/paprika
pnpm test:e2e     # canvas E2E (Playwright) against server/bin/paprika
pnpm test:gpu     # DOM × WASM parity on a real GPU (headed Chrome; manual, before a release); PAPRIKA_GPU_HEADLESS=1 runs it headless on SwiftShader, as CI does
pnpm --filter @paprika/e2e test:team  # team mode in two browsers (needs `cargo build` in crates/sync or PAPRIKA_SYNC)
pnpm test:render  # Rust renderer (crates/render): native tests with vello_cpu, then the paprika-render sidecar against the Go client
```

### Reproducing E2E timing issues

To reproduce race conditions that only appear on a busy CI runner, set `PAPRIKA_E2E_CPU_THROTTLE=4` (which slows the page's CPU four times via CDP) and run two suites in parallel. Setting `CI=1` runs two workers, matching CI.

Every `expect.poll` in `packages/e2e` waits up to 8 s (the Playwright action timeout), overriding Vitest's 1 s default. After a failed test, `canvas.e2e` restores the demo workspace so one failure does not take down the rest of the file.

### CI and verification harness

CI runs only on pull requests and picks jobs based on the files the PR changes. See [docs/en-US/ci.md](ci.md) for details.

This repository uses [toolbelt](https://github.com/leonardo-moraes360/toolbelt) (`tb`) as its agent harness. Invariants live in `.toolbelt/invariants.yaml` (`tb mem list`), and you run `tb verify run` or `tb stack verify guard` before calling work done. Claude Code cloud sessions install the pinned `tb` on start ([docs/en-US/agent-sessions.md](agent-sessions.md)).

### Render sidecar protobuf

The render sidecar (`paprika-render`, [ADR 0012](adr/0012-server-render-without-chromium.md)) speaks gRPC over a Unix socket using the contract in `proto/render/v1/render.proto`. Rust generates its side at build time with `protox` (without `protoc`), while the Go code in `server/internal/render/renderv1` is committed.

After editing `proto/render/v1/render.proto`, regenerate the Go code (CI fails when it is out of date):

1. Build the pinned tools (versions and checksums live in `proto/tools/go.mod`):
   `go -C proto/tools build -o <dir>/ github.com/bufbuild/buf/cmd/buf google.golang.org/protobuf/cmd/protoc-gen-go google.golang.org/grpc/cmd/protoc-gen-go-grpc`
2. Put `<dir>` on `PATH`.
3. Run `buf lint && buf generate` in `proto/`.

### Font metrics

Text measurement uses advance and kerning tables generated from the embedded Inter font files. Do not edit these tables by hand.

After changing a font in `server/internal/export/fonts`:

1. Regenerate `packages/core/src/fontMetrics.ts` and `server/internal/core/fontmetrics_data.go`:
   `python3 -m venv /tmp/paprika-fonts && /tmp/paprika-fonts/bin/pip install -r scripts/fonts/requirements.txt && /tmp/paprika-fonts/bin/python scripts/fonts/gen-metrics.py`
2. Run `pnpm go:golden`.

## CLI

The `paprika` binary uses [Cobra](https://cobra.dev/), with one command per subcommand (`serve`, `mcp`, `import`, `export`, `list`, `backup`, `restore`, `key-file`, `lib`, `version`). Each subcommand has its own flags and `paprika <command> --help`.

```bash
server/bin/paprika --help
server/bin/paprika export --help
source <(server/bin/paprika completion bash)    # also zsh and fish
```

`server/cmd/paprika/cli_test.go` tests the CLI surface:

- Golden `--help` output and flag tables in `server/cmd/paprika/testdata/`. Refresh them with `cd server && go test ./cmd/paprika -update` when you change a flag on purpose.
- The invocations used by `Dockerfile`, `compose.team.yaml`, `package.json`, and `packages/e2e/test/harness.ts`.
- Exit codes: 2 for an unknown command, and 1 for a bad flag or runtime error.

## Security

- The server binds to `127.0.0.1` by default and validates Host and Origin to block DNS rebinding and CSRF from pages open in the browser.
- Owner login and encryption at rest are always active in v2.0. Agents authenticate with per-agent tokens (`ppk_…`, created in **Settings › Agents**; see [mcp](mcp.md#connecting-an-agent)).
- The Docker image binds `0.0.0.0` inside the container. Publish it on the host's loopback (`-p 127.0.0.1:4777:4777`, as `compose.yaml` does), and put TLS in front before exposing it elsewhere ([docker.md](docker.md)).
- Chromium fetches `https://` images when taking screenshots.

To report a vulnerability, see [SECURITY.md](../../SECURITY.md).
