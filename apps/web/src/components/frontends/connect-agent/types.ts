export const connectAgentClients = ["claudeCode", "cursor", "codex", "vscode", "other"] as const;
export type ConnectAgentClient = (typeof connectAgentClients)[number];

export type ConnectAgentTransport = "http" | "stdio";

export type ConnectAgentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Full Streamable HTTP endpoint URL for this Paprika server, e.g. `http://127.0.0.1:4777/mcp`. */
  mcpUrl: string;
  /** Whether this server requires a bearer token (`login` or `PAPRIKA_TOKEN` active). */
  authRequired?: boolean;
  /** True when running inside the Tauri desktop app (surfaces alternate-port notice when port != 4777). */
  desktop?: boolean;
  /** Opens Settings › Agents so the user can mint a scoped agent token (`ppk_…`). */
  onOpenAgentTokens?: () => void;
  /** Initial client tab selected when opening. */
  defaultClient?: ConnectAgentClient;
  /** Custom clipboard writer for tests. */
  copy?: (text: string) => Promise<boolean>;
};
