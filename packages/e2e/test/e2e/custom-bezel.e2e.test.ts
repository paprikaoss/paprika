import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: aros de dispositivo personalizados pelo usuário (PAP-A-223)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent: Client;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-custom-bezel-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-custom-bezel", clients);
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "kiosk1",
          name: "Totem PDV",
          x: 520,
          y: 120,
          width: 390,
          height: 600,
          fill: "#ffffff",
          flowStart: { name: "Totem" },
          children: [
            { type: "text", id: "kiosk_title", name: "Título", x: 32, y: 40, text: "Pedido #42", color: "#111111" },
          ],
        },
      ],
    });
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="kiosk1"]');
  });

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("envia um aro SVG próprio, calibra inset, renderiza no canvas e herda no modo Apresentar", async () => {
    // Select frame from layers tree
    await page.locator('[role="treeitem"]', { hasText: "Totem PDV" }).first().click();
    const customRadio = page.locator('[data-device-bezel-category="custom"]');
    await customRadio.waitFor({ state: "visible" });
    await customRadio.click();

    // Calibrator dialog opens automatically when no saved custom bezel exists
    const dialog = page.locator("[data-custom-bezel-dialog]");
    await dialog.waitFor({ state: "visible" });

    // Upload a real SVG bezel image
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 430 672"><path fill-rule="evenodd" d="M 0 0 H 430 V 672 H 0 Z M 20 28 H 410 V 628 H 20 Z" fill="#1e2336"/></svg>';
    await dialog.locator("[data-custom-bezel-file-input]").setInputFiles({
      name: "totem-pdv.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(svg, "utf8"),
    });

    await expect.poll(() => dialog.locator("[data-custom-bezel-name]").inputValue()).toBe("bezel_totem-pdv");

    // Adjust top and bottom inset
    await dialog.locator('[data-custom-bezel-inset="top"]').fill("28");
    await dialog.locator('[data-custom-bezel-inset="bottom"]').fill("44");
    await dialog.locator("[data-custom-bezel-apply]").click();
    await expect.poll(() => dialog.count()).toBe(0);

    await expect.poll(async () => {
      const r = (await agent.callTool({ name: "get_nodes", arguments: { ids: ["kiosk1"] } })) as { content: { text: string }[] };
      return JSON.parse(r.content[0]!.text).nodes[0]?.deviceFrame?.assetId ?? "";
    }).toBe("$bezel_totem-pdv");

    // Canvas renders the custom bezel overlay image
    await page.locator('[data-device-frame="kiosk1"] [data-device-custom-asset="$bezel_totem-pdv"]').waitFor({ state: "visible" });

    // Present / Demo mode inherits the custom bezel automatically
    await page.getByTestId("present-button").click();
    const player = page.getByTestId("present-player");
    await player.waitFor({ state: "visible" });
    await player.locator('[data-present-bezel="custom"] [data-present-custom-bezel-img]').waitFor({ state: "visible" });
    await player.locator("[data-present-exit]").click();
    await expect.poll(() => player.count()).toBe(0);
  });
});
