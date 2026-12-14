import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const built = existsSync(webDist);

describe.skipIf(!built)("E2E: chat on the canvas (PAP-A-158..159)", () => {
  let session: CanvasSession;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-chat-");
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("opens chat from the bottom pill and Shift+C, exchanges messages with an MCP agent, cites nodes, and tracks unread when collapsed", async () => {
    const { page, url } = session;
    const agent = await connectAgent(url, "claude-chat", clients);

    // Trigger pill starts collapsed at bottom-center.
    const trigger = page.locator("[data-chat-trigger]");
    await trigger.waitFor({ state: "visible" });
    expect(await page.locator("[data-chat-dock]").count()).toBe(0);

    // Open with Shift+C shortcut.
    await page.keyboard.press("Shift+C");
    const dock = page.locator("[data-chat-dock]");
    await dock.waitFor({ state: "visible" });

    // Select a node in the layers tree, cite it, and send a message.
    await page.locator('[data-layer-id="login"]').click();
    await page.locator("[data-chat-cite]").click();
    await expect.poll(() => page.locator('[data-chat-cited="login"]').count()).toBe(1);

    const input = dock.getByRole("textbox");
    await input.fill("Ajusta o contraste do login");
    await input.press("Enter");
    await expect.poll(() => dock.getByText("Ajusta o contraste do login").count()).toBe(1);

    // MCP agent reads the message via read_chat and replies with a node citation.
    const read = (await callTool(agent, "read_chat", { since: 0 })) as {
      structuredContent?: { messages?: { text: string; nodeIds?: string[] }[] };
    };
    const humanMsg = read.structuredContent?.messages?.find((m) => m.text === "Ajusta o contraste do login");
    expect(humanMsg).toBeDefined();
    expect(humanMsg?.nodeIds).toContain("login");

    await callTool(agent, "post_chat", {
      text: "Contraste ajustado no login.",
      nodeIds: ["login"],
    });

    // Reply arrives live over /ws without reload.
    await expect.poll(() => dock.getByText("Contraste ajustado no login.").count()).toBe(1);

    // Clicking the cited node chip selects the node cleanly.
    await page.locator('[data-layer-id="plano"]').click();
    const chip = dock.locator('[data-chat-node-chip="login"]').last();
    await chip.click();
    await expect.poll(() => page.locator('[data-layer-id="login"]').getAttribute("aria-selected")).toBe("true");

    // Collapse the chat dock and send another agent message: unread badge increments on the collapsed pill.
    await dock.getByRole("button", { name: /Recolher chat|Collapse workspace chat/ }).click();
    await expect.poll(() => page.locator("[data-chat-dock]").count()).toBe(0);
    await trigger.waitFor({ state: "visible" });

    await callTool(agent, "post_chat", { text: "Também revisei o rodapé." });
    await expect.poll(() => page.locator("[data-chat-unread]").textContent()).toBe("1");

    // Re-opening clears the unread badge and shows the new message.
    await trigger.click();
    await dock.waitFor({ state: "visible" });
    await expect.poll(() => dock.getByText("Também revisei o rodapé.").count()).toBe(1);
  }, 30_000);
});
