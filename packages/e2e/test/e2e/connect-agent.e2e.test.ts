import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: painel Conectar seu agente", () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-connect-agent-");
    page = session.page;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("abre pelo cabeçalho do editor, mostra o endereço real /mcp e alterna entre clientes", async () => {
    const mcpUrl = `${session.url}/mcp`;

    // Editor header entry point when no agent is active yet.
    const trigger = page.getByRole("banner").getByRole("button", { name: "Conectar agente" });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Conectar seu agente" });
    await expect.poll(() => dialog.isVisible()).toBe(true);
    await expect.poll(() => dialog.getByTestId("connect-agent-url").innerText()).toBe(mcpUrl);
    await expect.poll(() => dialog.getByTestId("connect-agent-snippet").innerText()).toBe(
      `claude mcp add --transport http paprika ${mcpUrl} --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>"`,
    );

    await dialog.getByRole("tab", { name: "Cursor" }).click();
    await expect.poll(() => dialog.getByTestId("connect-agent-snippet").innerText()).toContain(`"url": "${mcpUrl}"`);

    await dialog.getByRole("tab", { name: "Codex" }).click();
    await expect.poll(() => dialog.getByTestId("connect-agent-snippet").innerText()).toBe(
      `[mcp_servers.paprika]\nurl = "${mcpUrl}"\nbearer_token_env_var = "PAPRIKA_AGENT_TOKEN"`,
    );

    await dialog.getByRole("tab", { name: "VS Code" }).click();
    await expect.poll(() => dialog.getByTestId("connect-agent-snippet").innerText()).toContain('"servers"');

    await dialog.getByRole("tab", { name: "Outro" }).click();
    await dialog.getByRole("radio", { name: "stdio (CLI local)" }).click();
    await expect.poll(() => dialog.getByTestId("connect-agent-snippet").innerText()).toContain('"command": "paprika"');

    await dialog.getByRole("button", { name: "Concluir" }).click();
    await expect.poll(() => dialog.isVisible()).toBe(false);
  });

  it("continua acessível pelo rodapé do popover de agentes e pela barra lateral da visão geral", async () => {
    const mcpUrl = `${session.url}/mcp`;
    const agent = await connectAgent(session.url, "e2e-agent", clients);
    await callTool(agent, "get_document_outline", {});

    const toggle = page.getByRole("banner").getByRole("button", { name: /agentes? ativos?/ });
    await expect.poll(() => toggle.isVisible()).toBe(true);
    await toggle.click();

    const roster = page.getByRole("dialog", { name: /agentes? ativos?/ });
    await roster.getByRole("button", { name: "Conectar outro agente" }).click();

    const dialog = page.getByRole("dialog", { name: "Conectar seu agente" });
    await expect.poll(() => dialog.isVisible()).toBe(true);
    await expect.poll(() => dialog.getByTestId("connect-agent-url").innerText()).toBe(mcpUrl);
    await page.keyboard.press("Escape");
    await expect.poll(() => dialog.isVisible()).toBe(false);

    // Overview sidebar profile menu entry point.
    await page.goto(session.url);
    await page.getByRole("button", { name: /Abrir menu do perfil/ }).click();
    await page.getByRole("menuitem", { name: "Conectar agente" }).click();
    await expect.poll(() => dialog.isVisible()).toBe(true);
    await expect.poll(() => dialog.getByTestId("connect-agent-url").innerText()).toBe(mcpUrl);
    await dialog.getByRole("button", { name: "Concluir" }).click();
    await expect.poll(() => dialog.isVisible()).toBe(false);
  });
});
