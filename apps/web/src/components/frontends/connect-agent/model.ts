import type { ConnectAgentClient, ConnectAgentTransport } from "./types";

const TOKEN_PLACEHOLDER = "<PAPRIKA_AGENT_TOKEN>";

/** Quotes a URL or argument for POSIX shells only when it contains shell metacharacters or whitespace. */
function shellArg(value: string): string {
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildAgentSnippet(client: ConnectAgentClient, mcpUrl: string, authRequired: boolean, transport: ConnectAgentTransport = "http"): string {
  const url = mcpUrl.trim();
  const authHeader = authRequired ? { headers: { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` } } : {};

  switch (client) {
    case "claudeCode":
      return authRequired
        ? `claude mcp add --transport http paprika ${shellArg(url)} --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`
        : `claude mcp add --transport http paprika ${shellArg(url)}`;
    case "cursor":
      return JSON.stringify({ mcpServers: { paprika: { url, ...authHeader } } }, null, 2);
    case "codex":
      return authRequired
        ? `[mcp_servers.paprika]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "PAPRIKA_AGENT_TOKEN"`
        : `codex mcp add paprika --url ${shellArg(url)}`;
    case "vscode":
      return JSON.stringify({ servers: { paprika: { type: "http", url, ...authHeader } } }, null, 2);
    case "other":
      if (transport === "stdio") {
        const entry = authRequired
          ? { command: "paprika", args: ["mcp"], env: { PAPRIKA_AGENT_TOKEN: TOKEN_PLACEHOLDER } }
          : { command: "paprika", args: ["mcp"] };
        return JSON.stringify({ mcpServers: { paprika: entry } }, null, 2);
      }
      return JSON.stringify({ mcpServers: { paprika: { type: "http", url, ...authHeader } } }, null, 2);
  }
}

export function hintKeyFor(client: ConnectAgentClient, authRequired: boolean, transport: ConnectAgentTransport) {
  switch (client) {
    case "claudeCode":
      return "frontends.connectAgent.hints.claudeCode" as const;
    case "cursor":
      return "frontends.connectAgent.hints.cursor" as const;
    case "codex":
      return authRequired ? ("frontends.connectAgent.hints.codexAuth" as const) : ("frontends.connectAgent.hints.codexLocal" as const);
    case "vscode":
      return "frontends.connectAgent.hints.vscode" as const;
    case "other":
      return transport === "stdio" ? ("frontends.connectAgent.hints.otherStdio" as const) : ("frontends.connectAgent.hints.otherHttp" as const);
  }
}
