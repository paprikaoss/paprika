import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { buildAgentSnippet, ConnectAgentDialog } from "./index";

describe("buildAgentSnippet", () => {
  const url = "http://127.0.0.1:4777/mcp";

  it("builds authenticated snippets with bearer token placeholders", () => {
    expect(buildAgentSnippet("claudeCode", url)).toBe(
      'claude mcp add --transport http paprika http://127.0.0.1:4777/mcp --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>"',
    );
    expect(JSON.parse(buildAgentSnippet("cursor", url))).toEqual({
      mcpServers: { paprika: { url, headers: { Authorization: "Bearer <PAPRIKA_AGENT_TOKEN>" } } },
    });
    expect(buildAgentSnippet("codex", url)).toContain('bearer_token_env_var = "PAPRIKA_AGENT_TOKEN"');
    expect(JSON.parse(buildAgentSnippet("vscode", url))).toEqual({
      servers: { paprika: { type: "http", url, headers: { Authorization: "Bearer <PAPRIKA_AGENT_TOKEN>" } } },
    });
    expect(JSON.parse(buildAgentSnippet("other", url, "http"))).toEqual({
      mcpServers: { paprika: { type: "http", url, headers: { Authorization: "Bearer <PAPRIKA_AGENT_TOKEN>" } } },
    });
    expect(JSON.parse(buildAgentSnippet("other", url, "stdio"))).toEqual({
      mcpServers: { paprika: { command: "paprika", args: ["mcp"], env: { PAPRIKA_AGENT_TOKEN: "<PAPRIKA_AGENT_TOKEN>" } } },
    });
  });

  it("quotes shell arguments when the URL contains special characters", () => {
    const weird = "http://127.0.0.1:4777/mcp?a=1&b=2";
    expect(buildAgentSnippet("claudeCode", weird)).toBe(
      `claude mcp add --transport http paprika 'http://127.0.0.1:4777/mcp?a=1&b=2' --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>"`,
    );
  });
});

describe("ConnectAgentDialog", () => {
  const url = "http://127.0.0.1:4777/mcp";

  it("switches clients, toggles HTTP/stdio on Other, and copies URL and config", async () => {
    const user = userEvent.setup();
    const copy = vi.fn(async () => true);
    const onOpenChange = vi.fn();

    render(<ConnectAgentDialog open onOpenChange={onOpenChange} mcpUrl={url} copy={copy} />);

    expect(screen.getByTestId("connect-agent-url")).toHaveTextContent(url);
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent(
      'claude mcp add --transport http paprika http://127.0.0.1:4777/mcp --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>"',
    );

    await user.click(screen.getByRole("button", { name: "Copy MCP endpoint URL" }));
    expect(copy).toHaveBeenCalledWith(url);

    await user.click(screen.getByRole("tab", { name: "Cursor" }));
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent('"mcpServers"');
    expect(screen.getByText(/\.cursor\/mcp\.json/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "VS Code" }));
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent('"servers"');

    await user.click(screen.getByRole("tab", { name: "Other" }));
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent('"type": "http"');
    await user.click(screen.getByRole("radio", { name: "stdio (local CLI)" }));
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent('"command": "paprika"');

    await user.click(screen.getByRole("button", { name: "Copy config" }));
    expect(copy).toHaveBeenLastCalledWith(buildAgentSnippet("other", url, "stdio"));
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the auth token notice and navigates to agent tokens when login is active", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onOpenAgentTokens = vi.fn();

    render(<ConnectAgentDialog open onOpenChange={onOpenChange} mcpUrl={url} onOpenAgentTokens={onOpenAgentTokens} />);

    expect(screen.getByText("This server requires an agent token")).toBeInTheDocument();
    expect(screen.getByTestId("connect-agent-snippet")).toHaveTextContent("<PAPRIKA_AGENT_TOKEN>");

    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenAgentTokens).toHaveBeenCalledTimes(1);
  });

  it("shows an alternate-port notice in desktop mode when running outside port 4777", () => {
    const { rerender } = render(<ConnectAgentDialog open onOpenChange={vi.fn()} mcpUrl="http://127.0.0.1:51428/mcp" desktop />);
    expect(screen.getByText("Alternate port active")).toBeInTheDocument();
    expect(screen.getByText(/mcp-url\.txt/)).toBeInTheDocument();

    rerender(<ConnectAgentDialog open onOpenChange={vi.fn()} mcpUrl="http://127.0.0.1:4777/mcp" desktop />);
    expect(screen.queryByText("Alternate port active")).not.toBeInTheDocument();
  });
});
