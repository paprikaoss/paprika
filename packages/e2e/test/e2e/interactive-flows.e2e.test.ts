import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, revealLayer, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: fluxos interativos e modo Apresentar / Demo (PAP-A-221)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent: Client;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-flows-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-flows", clients);
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "scr1",
          name: "Onboarding",
          x: 520,
          y: 120,
          width: 390,
          height: 600,
          fill: "#ffffff",
          flowStart: { name: "Fluxo principal" },
          children: [
            {
              type: "text",
              id: "cta1",
              name: "Começar",
              x: 40,
              y: 480,
              text: "Começar agora",
              color: "#111111",
              interactions: [{ id: "nav_home", trigger: "click", action: "navigate", targetId: "scr2" }],
            },
          ],
        },
        {
          type: "frame",
          id: "scr2",
          name: "Home",
          x: 1020,
          y: 120,
          width: 390,
          height: 600,
          fill: "#ffffff",
          children: [
            {
              type: "text",
              id: "open_ov",
              name: "Confirmar",
              x: 40,
              y: 260,
              text: "Abrir confirmação",
              color: "#111111",
              interactions: [
                {
                  id: "ov_confirm",
                  trigger: "click",
                  action: "open-overlay",
                  targetId: "modal1",
                  overlayPosition: "center",
                  closeOnOutsideClick: true,
                },
              ],
            },
          ],
        },
        {
          type: "frame",
          id: "modal1",
          name: "Confirmação",
          x: 1520,
          y: 220,
          width: 280,
          height: 180,
          fill: "#ffffff",
          children: [
            {
              type: "text",
              id: "close_ov",
              name: "Fechar",
              x: 24,
              y: 120,
              text: "Fechar modal",
              color: "#111111",
              interactions: [{ id: "ov_dismiss", trigger: "click", action: "close-overlay" }],
            },
          ],
        },
      ],
    });
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="modal1"]');
  });

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("exibe ligações e selo Início no canvas, abre Apresentar, navega entre telas, abre/fecha overlay e troca aro", async () => {
    // Flow noodles & Start pill visible on canvas
    await page.locator('[data-flow-link="cta1:nav_home"]').waitFor({ state: "visible" });
    await page.locator('[data-flow-start-pill="scr1"]').waitFor({ state: "visible" });

    // Header Flows toggle hides and restores flow links
    await page.locator("[data-flows-toggle]").click();
    await expect.poll(() => page.locator("[data-flows-overlay]").count()).toBe(0);
    await page.locator("[data-flows-toggle]").click();
    await page.locator('[data-flow-start-pill="scr1"]').waitFor({ state: "visible" });

    // Clicking Present button opens interactive demo starting on Onboarding
    await page.getByTestId("present-button").click();
    const player = page.getByTestId("present-player");
    await player.waitFor({ state: "visible" });
    await player.locator('[data-present-active-frame="scr1"]').waitFor({ state: "visible" });

    // Switch device bezel live to Mobile
    await player.locator("[data-present-bezel-select]").click();
    await page.getByRole("option", { name: /Celular|Mobile/ }).click();
    await player.locator('[data-present-bezel="mobile"]').waitFor({ state: "visible" });

    // Click CTA -> navigates to Home
    await player.locator('[data-present-node="cta1"]').click();
    await player.locator('[data-present-active-frame="scr2"]').waitFor({ state: "visible" });

    // Click Confirm -> opens overlay modal, then dismisses it
    await player.locator('[data-present-node="open_ov"]').click();
    await player.locator('[data-present-overlay="modal1"]').waitFor({ state: "visible" });
    await player.locator('[data-present-node="close_ov"]').click();
    await expect.poll(() => player.locator('[data-present-overlay="modal1"]').count()).toBe(0);

    // Back returns to Onboarding
    await player.locator("[data-present-back]").click();
    await player.locator('[data-present-active-frame="scr1"]').waitFor({ state: "visible" });

    // Exit closes Present mode
    await player.locator("[data-present-exit]").click();
    await expect.poll(() => page.getByTestId("present-player").count()).toBe(0);

    // Verify inspector exposes Interactions section for selected CTA
    await revealLayer(page, "cta1");
    await page.locator('[data-layer-id="cta1"]').click();
    await page.locator('[data-interaction-row="nav_home"]').waitFor({ state: "visible" });
  });
});
