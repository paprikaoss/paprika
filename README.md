🇺🇸 English | [🇧🇷 Português](docs/pt-BR/README.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/en-US/brand/lockup-light.svg">
    <img src="docs/en-US/brand/lockup.svg" alt="Paprika" width="360">
  </picture>
</p>

<p align="center"><em>Throw in a little spice</em> · <a href="https://paprikaspice.org/">paprikaspice.org</a> · <a href="https://x.com/paprikaoss">@paprikaoss on X</a> · <a href="https://www.youtube.com/@paprikaoss">YouTube</a></p>

<div align="center">

[![Latest release](https://img.shields.io/github/v/release/paprikaoss/paprika?sort=semver&label=release&style=flat)](https://github.com/paprikaoss/paprika/releases/latest)
[![MIT license](https://img.shields.io/github/license/paprikaoss/paprika?style=flat)](LICENSE)
[![Docker image on GHCR](https://img.shields.io/badge/ghcr.io-paprikaoss%2Fpaprika-2496ED?logo=docker&logoColor=white&style=flat)](https://github.com/paprikaoss/paprika/pkgs/container/paprika)
[![Docker Hub pulls](https://img.shields.io/docker/pulls/paprikaoss/paprika?logo=docker&logoColor=white&style=flat)](https://hub.docker.com/r/paprikaoss/paprika)
[![Follow @paprikaoss on X](https://img.shields.io/badge/X-%40paprikaoss-000000?logo=x&logoColor=white&style=flat)](https://x.com/paprikaoss)
[![Subscribe to @paprikaoss on YouTube](https://img.shields.io/badge/YouTube-%40paprikaoss-FF0000?logo=youtube&logoColor=white&style=flat)](https://www.youtube.com/@paprikaoss)
<br>
[![Security checks on main](https://img.shields.io/github/actions/workflow/status/paprikaoss/paprika/main-health.yml?branch=main&label=security%20checks&logo=github&style=flat)](https://github.com/paprikaoss/paprika/actions/workflows/main-health.yml)
[![SonarCloud quality gate](https://img.shields.io/sonar/quality_gate/leonardo-moraes360_paprika?server=https%3A%2F%2Fsonarcloud.io&label=SonarCloud&logo=sonarcloud&style=flat)](https://sonarcloud.io/summary/new_code?id=leonardo-moraes360_paprika)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/paprikaoss/paprika/badge)](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18101/badge)](https://www.bestpractices.dev/projects/18101)
<br>
[![Paprika MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leonardo-moraes360/paprika/badges/score.svg)](https://glama.ai/mcp/servers/leonardo-moraes360/paprika)
[![M8ven Score](https://m8ven.ai/badge/mcp/leonardo-moraes360-paprika-9m2u9f)](https://m8ven.ai/mcp/leonardo-moraes360-paprika-9m2u9f?s=readme)

</div>

<p align="center"><img src="docs/en-US/assets/paprika-window.png" alt="Paprika editor open on the default workspace, paprika: layers on the left, the workspace cover frame on the canvas, workspace panel on the right" width="900"></p>

# Paprika

**A design tool where you and your AI agent draw together.**

You open a canvas in your browser. Your agent (Claude Code, or any other agent that speaks [MCP](https://modelcontextprotocol.io)) gets its own set of tools to create screens, components and diagrams on that same canvas. You watch its cursor move while it works, fix things by hand whenever you like, and undo anything either of you did.

Everything runs on your own computer. There is no account to create, no usage limit and no cloud service holding your designs.

## Why you might like it

- **Your agent can design, not only write code.** Ask for a login screen, a flowchart or a set of icons and see it appear.
- **You stay in control.** You see what the agent is touching as it happens, and you share one history: Ctrl+Z undoes your own last change, and the history panel undoes any step, yours or the agent's.
- **The agent checks its own work.** It can take screenshots and run checks for color contrast, text that doesn't fit and missing design tokens before it tells you it's done.
- **From design to code.** A frame exports as HTML, React, Tailwind, CSS Modules, Angular, Svelte or SVG, and as PNG, JPEG, WebP, AVIF or PDF.
- **It stays yours.** Designs live in a local database and can be exported to a plain file you can keep in git.

## Get started

### Desktop app (fastest)

Download the desktop app for Linux (`.deb`, AppImage), macOS (Apple Silicon / Intel `.dmg`), or Windows (`.exe`) from **[paprikaspice.org/downloads](https://paprikaspice.org/downloads/)** (or the latest [GitHub release](https://github.com/paprikaoss/paprika/releases/latest)). It bundles the server, `paprika-render` (screenshots and raster/PDF exports), and `paprika-sync` (P2P team mode and Explore) with local login and encryption at rest.

### Docker (one command, no build)

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

Also published on Docker Hub (`paprikaoss/paprika:latest`, `linux/amd64` and `linux/arm64`). When it starts:

1. In Docker, run `docker exec paprika /app/paprika setup-link` and open the printed link in your browser to create your owner password (in the desktop app, just launch the app). Double-click a workspace to open its canvas.
2. Click **Connect agent** in the app (or **Settings › Agents**) to create a scoped per-agent token (`ppk_…`) and copy a ready-made config for Claude Code, Cursor, Codex, VS Code, or any MCP client — or run:

   ```bash
   claude mcp add --transport http paprika http://localhost:4777/mcp \
     --header "Authorization: Bearer $PAPRIKA_AGENT_TOKEN"
   ```

3. Ask your agent for something, like *"Use Paprika to design a sign-up screen for a coffee shop app."*

Your designs live in the app data folder or the `paprika-data` Docker volume, so they survive restarts and upgrades.

The full documentation is at [paprikaspice.org/docs](https://paprikaspice.org/docs/). Prefer to build locally with Docker Compose or run from source? See [Install Paprika](docs/en-US/install.md) and [running from source](docs/en-US/development.md#run-from-source).

### Or let your agent set it up

Copy this prompt into your agent (it works best in one that can run terminal commands, such as Claude Code):

```text
Please set up Paprika for me, a local design tool for AI agents
(https://github.com/paprikaoss/paprika).

1. Check that Docker is installed and running. If it isn't, stop and tell me
   how to install it (or point me to https://paprikaspice.org/downloads/ for
   the desktop app); don't install anything without asking me first.
2. Start Paprika using the published image:
   docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
3. Wait until http://localhost:4777/api/health answers, then run
   `docker exec paprika /app/paprika setup-link` and show me the printed link
   so I can create my owner password in the browser and generate a per-agent
   token in Settings › Agents (exporting it as PAPRIKA_AGENT_TOKEN).
4. Add Paprika to yourself as an MCP server over HTTP at
   http://localhost:4777/mcp with the bearer token. In Claude Code:
   claude mcp add --transport http paprika http://localhost:4777/mcp --header "Authorization: Bearer $PAPRIKA_AGENT_TOKEN"
   If you need a restart or a new session to see the new tools, tell me.
5. Once the tools show up, call `get_design_guide`, then draw a small welcome
   frame on the canvas so I can see it working.

If something fails, show me the error and what you'd suggest. Keep host port
4777: the server only accepts that port.
```

## What you can do

- Organize designs into **workspaces**, each with its own pages, search (`Ctrl/Cmd+K`), and a cover on the overview.
- Draw frames, shapes, text, images, and free **vector paths** with smart snap guides, aspect-ratio lock, and custom **workspace fonts** (TTF/OTF/WOFF/WOFF2).
- Build **components** and reuse them as instances; switch **light and dark themes** with design tokens.
- Build **interactive prototypes and animations**: clickable flows, overlays, variant swaps, keyframe timelines (`Shift+A`), `smart-animate`, **Present / Demo** mode (`Shift+P`), and built-in or custom **device bezels**.
- Make **diagrams**: boxes, decisions, sticky notes, and arrows that follow the shapes.
- Paste SVG or HTML from anywhere and get editable layers; export frames to HTML, React, Tailwind, CSS Modules, Angular, Svelte, SVG, PNG, JPEG, WebP, AVIF, and PDF.
- Share components through versioned **libraries**, give a workspace a **design system** checked by `lint_design` (25 checks), and optionally share or discover libraries via **Explore** and **Federation**.
- Draw and animate **pixel art**: sprites with layers, frames, palettes, rigging, deterministic animation audit, and Aseprite import.
- Collaborate with **every connected agent** via live cursors, **canvas chat** (`Shift+C`), comments with image/link references (`I`), and **visual verification** (`paprika verify`).
- Work as a **team without a server**: manage teams in **Settings › Team** (`Ctrl+,`) or with `paprika serve --team` to connect each person's Paprika and agents peer to peer (Iroh + Loro CRDT) with roles, per-workspace sharing, synced chat, live member cursors, and invites by link or QR ([Team sync](docs/en-US/team-sync.md)).
- Keep data private by default with **owner login, Adiantum SQLite encryption at rest, optional 2FA, scoped per-agent tokens (`ppk_…`), and `age`-encrypted backups**.

The full list of tools and shortcuts is in [Using the canvas](docs/en-US/canvas.md).

## Learn more

| If you want to… | Read |
|---|---|
| Install desktop or Docker, or connect an agent | [Install Paprika](docs/en-US/install.md) · [Downloads](https://paprikaspice.org/downloads/) · [Connect your agent](docs/en-US/connect-agent.md) |
| Learn the canvas, shortcuts and diagrams | [Using the canvas](docs/en-US/canvas.md) |
| Connect an agent, see every MCP tool and the file format | [Agents and MCP](docs/en-US/mcp.md) |
| Run with Docker: import, export, backups, ports | [Docker](docs/en-US/docker.md) |
| Build from source, run the tests, contribute code | [Development](docs/en-US/development.md) · [CI](docs/en-US/ci.md) · [Performance](docs/en-US/performance.md) |
| Understand how it is built | [Architecture](docs/en-US/architecture.md) · [Go server](server/README.md) · [Decisions (ADRs)](docs/en-US/adr/) |
| Check a screen against its approved board | [Visual verification](docs/en-US/visual-verification.md) |
| See what another agent MCP taught us about ours | [Agent MCP study: Paper 0.5.19](docs/en-US/research/paper-mcp-0.5.19.md) |
| See what's planned | [Roadmap](ROADMAP.md) · [Backlog](docs/en-US/backlog.md) |
| Follow releases, demos and updates | [@paprikaoss on X](https://x.com/paprikaoss) · [@paprikaoss on YouTube](https://www.youtube.com/@paprikaoss) |

## Good to know

- Paprika binds to `localhost` by default and always protects your data with owner login, an encrypted SQLite database (Adiantum VFS), optional 2FA, scoped per-agent tokens (`ppk_…`), and `age`-encrypted backups ([first setup](docs/en-US/docker.md#first-setup), [upgrading to v2.0](docs/en-US/upgrading-v2.md)). Even so, don't expose it to a network you don't trust.
- Screenshots and image/PDF exports are drawn by Paprika's own `paprika-render` sidecar, included in both the desktop app and the Docker image; no browser is needed.
- Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md), not in a public issue.
- Desktop build signing and privacy guarantees: [Code signing policy](docs/en-US/code-signing-policy.md).
- What works with a keyboard, screen readers and reduced motion, what is still missing, and how to report an accessibility problem: [ACCESSIBILITY.md](ACCESSIBILITY.md).

## Contributing

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

Paprika is an original project. Paper (paper.design) was only a conceptual reference ("an HTML/CSS canvas connected to agents"); no code, assets or behavior were copied or reverse-engineered.

## Support Paprika

Paprika is free and always will be. If it helps you, you can support its development through [GitHub Sponsors](https://github.com/sponsors/leonardo-moraes360) or the **Sponsor** button at the top of this repository.

Container hosting on Docker Hub is supported by the [Docker-Sponsored Open Source Program](https://www.docker.com/community/open-source/application/) (no anonymous pull rate limits on [`paprikaoss/paprika`](https://hub.docker.com/r/paprikaoss/paprika)).

## License

[MIT](LICENSE)
