🇺🇸 English | [🇧🇷 Português](../pt-BR/conectar-agente.md)

# Connect your agent

Paprika gives your agent 87 tools over [MCP](https://modelcontextprotocol.io), the protocol most AI agents use to talk to other programs. Once connected, the agent draws and chats on the same canvas you have open.

Start Paprika first: [Install Paprika](install.md) (desktop app or Docker).

## Quickest way: Connect agent in the app

Click **Connect agent** in the overview sidebar, in the editor header (when no agent is active), in the footer of the active agents popover, or from the desktop app's native menu (**Connect Agent (MCP)…**).

The panel fills in the live `/mcp` URL automatically (including an alternate-port notice if another service is already using `:4777`) and generates ready-to-copy configs for:

- **Claude Code**
- **Cursor**
- **Codex**
- **VS Code**
- Generic **HTTP** and **stdio** MCP clients

Every instance requires a per-agent token (`ppk_…`). The snippet already includes the `Authorization: Bearer <PAPRIKA_AGENT_TOKEN>` header placeholder and a shortcut to **Settings › Agents** to create a scoped token (`admin`, `editor`, `commenter`, or `viewer`).

## Claude Code (CLI)

Create a token in **Settings › Agents** and pass it when adding the server:

```bash
claude mcp add --transport http --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>" paprika http://localhost:4777/mcp
```

Start a new session if the tools don't show up right away.

## Other agents

Add an MCP server of type "HTTP" (sometimes called "streamable HTTP") at `http://localhost:4777/mcp`. For agents that only support stdio, see [MCP tools and file format](mcp.md#connecting-an-agent).

## Ask for a first design

Try a prompt like *"Use Paprika to design a sign-up screen for a coffee shop app."* While it works, you'll see the agent's named cursor moving on the canvas. You can adjust anything by hand, leave comments (`I`) or chat (`Shift+C`), and undo works per author.

## Or let your agent set everything up

Copy this prompt into an agent that can run terminal commands, such as Claude Code. It starts the published Paprika Docker image, connects itself, and draws a welcome frame.

```text
Please set up Paprika for me, a local design tool for AI agents
(https://github.com/paprikaoss/paprika).

1. Check that Docker is installed and running. If it isn't, stop and tell me
   how to install it (or point me to https://paprikaspice.org/downloads/ for
   the desktop app); don't install anything without asking me first.
2. Start Paprika using the published image:
   docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
3. Wait until http://localhost:4777/api/health answers, then run
   `docker exec paprika paprika setup-link` (if first setup) and tell me to
   open the link in my browser, set my password, and create an agent token
   (`ppk_…`) in Settings › Agents.
4. Once I give you the agent token, add Paprika to yourself as an MCP server
   over HTTP at http://localhost:4777/mcp. In Claude Code:
   claude mcp add --transport http --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>" paprika http://localhost:4777/mcp
   If you need a restart or a new session to see the new tools, tell me.
5. Once the tools show up, call `get_design_guide`, then draw a small welcome
   frame on the canvas so I can see it working.

If something fails, show me the error and what you'd suggest. Keep host port
4777: the server only accepts that port.
```

## Next steps

- [MCP tools and file format](mcp.md): all 87 tools the agent gets, plus the document format.
- [Using the canvas](canvas.md): how to leave comments, chat with agents, preview prototypes, and use shortcuts.
