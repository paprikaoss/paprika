🇺🇸 English | [🇧🇷 Português](docs/pt-BR/README.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/en-US/brand/lockup-light.svg">
    <img src="docs/en-US/brand/lockup.svg" alt="Paprika" width="360">
  </picture>
</p>

<p align="center"><em>Throw in a little spice</em>

<div align="center">

[![Latest release](https://img.shields.io/github/v/release/paprikaoss/paprika?sort=semver&label=release)](https://github.com/paprikaoss/paprika/releases/latest)
[![MIT license](https://img.shields.io/github/license/paprikaoss/paprika)](LICENSE)
<br>
[![Go version](https://img.shields.io/github/go-mod/go-version/paprikaoss/paprika?filename=server%2Fgo.mod&logo=go&logoColor=white)](server/go.mod)
[![TypeScript version](https://img.shields.io/github/package-json/dependency-version/paprikaoss/paprika/dev/typescript?logo=typescript&logoColor=white)](package.json)
[![Rust version](https://img.shields.io/badge/rust-1.100%20%C2%B7%20edition%202024-CE422B?logo=rust&logoColor=white)](Dockerfile)
<br>
[![Docker image on GHCR](https://img.shields.io/badge/ghcr.io-paprikaoss%2Fpaprika-2496ED?logo=docker&logoColor=white)](https://github.com/paprikaoss/paprika/pkgs/container/paprika)
[![Docker Hub image](https://img.shields.io/docker/v/paprikaoss/paprika?sort=semver&logo=docker&logoColor=white&label=docker%20hub)](https://hub.docker.com/r/paprikaoss/paprika)
[![Docker Hub pulls](https://img.shields.io/docker/pulls/paprikaoss/paprika?logo=docker&logoColor=white)](https://hub.docker.com/r/paprikaoss/paprika)
<br>
[![CodeQL and govulncheck on main](https://img.shields.io/github/actions/workflow/status/paprikaoss/paprika/main-health.yml?branch=main&label=CodeQL%20%C2%B7%20govulncheck&logo=github)](https://github.com/paprikaoss/paprika/actions/workflows/main-health.yml)
[![SonarCloud quality gate](https://img.shields.io/sonar/quality_gate/leonardo-moraes360_paprika?server=https%3A%2F%2Fsonarcloud.io&logo=sonarcloud)](https://sonarcloud.io/summary/new_code?id=leonardo-moraes360_paprika)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/paprikaoss/paprika/badge)](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18101/badge)](https://www.bestpractices.dev/projects/18101)
<br>
[![M8ven Score](https://m8ven.ai/badge/mcp/leonardo-moraes360-paprika-9m2u9f)](https://m8ven.ai/mcp/leonardo-moraes360-paprika-9m2u9f?s=readme)
[![Paprika MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leonardo-moraes360/paprika/badges/score.svg)](https://glama.ai/mcp/servers/leonardo-moraes360/paprika)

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

You need [Docker](https://docs.docker.com/get-docker/). Then, in a terminal:

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

The first build takes a few minutes. When it finishes:

1. Open **http://localhost:4777** in your browser. You'll see your workspaces; double-click one to open its canvas.
2. Connect your agent to **http://localhost:4777/mcp**. With Claude Code:

   ```bash
   claude mcp add --transport http paprika http://localhost:4777/mcp
   ```

   Other agents: add an MCP server of type "HTTP" (sometimes called "streamable HTTP") with that address.
3. Ask your agent for something, like *"Use Paprika to design a sign-up screen for a coffee shop app."*

Your designs are kept in a Docker volume, so they survive restarts. `docker compose down` stops Paprika; `docker compose up -d` starts it again.

The full documentation is also at [paprikaspice.org/docs](https://paprikaspice.org/docs/).

Rather skip the build? Every release is published as a ready image ([install without building](docs/en-US/install.md#without-building)). A desktop app for Linux, macOS and Windows is in preview ([desktop app](docs/en-US/install.md#desktop-app-preview)). Prefer not to use Docker? See [running from source](docs/en-US/development.md#run-from-source).

### Or let your agent set it up

Copy this prompt into your agent (it works best in one that can run terminal commands, such as Claude Code):

```text
Please set up Paprika for me, a local design tool for AI agents
(https://github.com/paprikaoss/paprika).

1. Check that Docker and Docker Compose are installed and running. If they
   aren't, stop and tell me how to install them; don't install anything
   without asking me first.
2. Clone the repository into a folder of my choice (ask me; default to
   ~/paprika) and run `docker compose up -d --build` inside it. The first
   build can take a few minutes.
3. Wait until http://localhost:4777/api/workspaces answers, then tell me to
   open http://localhost:4777 in my browser.
4. Add Paprika to yourself as an MCP server over HTTP at
   http://localhost:4777/mcp. In Claude Code:
   claude mcp add --transport http paprika http://localhost:4777/mcp
   If you need a restart or a new session to see the new tools, tell me.
5. Once the tools show up, call `get_design_guide`, then draw a small welcome
   frame on the canvas so I can see it working.

If something fails, show me the error and what you'd suggest. Keep host port
4777: the server only accepts that port.
```

## What you can do

- Organize designs into **workspaces**, each with its own pages and a cover on the overview.
- Draw frames, shapes, text, images and free **vector paths** with the pen tool.
- Build **components** and reuse them as instances; switch **light and dark themes** with design tokens.
- Make **diagrams**: boxes, decisions, sticky notes and arrows that follow the shapes.
- Paste SVG or HTML from anywhere and get editable layers; download the result as SVG.
- Share components through **libraries** with published versions, and give a workspace a **design system** that `lint_design` checks.
- Draw and animate **pixel art**: sprites with layers, frames and a palette, and Aseprite import.
- See **every connected agent** on the canvas with its own cursor, name and color.
- Work as a **team without a server**: `paprika serve --team` connects each person's Paprika and agents peer to peer (Iroh + a Loro CRDT), with invites by link or QR and only the team's keys accepted ([Team sync](docs/en-US/team-sync.md)).

The full list of tools and shortcuts is in [Using the canvas](docs/en-US/canvas.md).

## Learn more

| If you want to… | Read |
|---|---|
| Install step by step, or connect a different agent | [Install with Docker](docs/en-US/install.md) · [Connect your agent](docs/en-US/connect-agent.md) |
| Learn the canvas, shortcuts and diagrams | [Using the canvas](docs/en-US/canvas.md) |
| Connect an agent, see every MCP tool and the file format | [Agents and MCP](docs/en-US/mcp.md) |
| Run with Docker: import, export, backups, ports | [Docker](docs/en-US/docker.md) |
| Build from source, run the tests, contribute code | [Development](docs/en-US/development.md) · [CI](docs/en-US/ci.md) · [Performance](docs/en-US/performance.md) |
| Understand how it is built | [Architecture](docs/en-US/architecture.md) · [Go server](server/README.md) · [Decisions (ADRs)](docs/en-US/adr/) |
| Check a screen against its approved board | [Visual verification](docs/en-US/visual-verification.md) |
| See what another agent MCP taught us about ours | [Agent MCP study: Paper 0.5.19](docs/en-US/research/paper-mcp-0.5.19.md) |
| See what's planned | [Roadmap](ROADMAP.md) · [Backlog](docs/en-US/backlog.md) |

## Good to know

- Paprika listens only on your own machine (`localhost`) and has **no login by default**. An owner login with an encrypted database is available as an experimental option ([first setup with login](docs/en-US/docker.md#first-setup-with-login)). Either way, don't expose it to a network you don't trust.
- Screenshots and image exports are drawn by Paprika's own renderer, which the Docker image already includes; no browser is needed.
- Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md), not in a public issue.
- What works with a keyboard, screen readers and reduced motion, what is still missing, and how to report an accessibility problem: [ACCESSIBILITY.md](ACCESSIBILITY.md).

## Contributing

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

Paprika is an original project. Paper (paper.design) was only a conceptual reference ("an HTML/CSS canvas connected to agents"); no code, assets or behavior were copied or reverse-engineered.

## Support Paprika

Paprika is free and always will be. If it helps you, you can support its development through [GitHub Sponsors](https://github.com/sponsors/leonardo-moraes360) or the **Sponsor** button at the top of this repository.

## License

[MIT](LICENSE)
