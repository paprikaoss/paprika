import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: animações de tela, timeline e preview ao vivo (PAP-A-222)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent: Client;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-anim-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-anim", clients);
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "anim_scr1",
          name: "Hero",
          x: 520,
          y: 120,
          width: 390,
          height: 600,
          fill: "#ffffff",
          flowStart: { name: "Anim Flow" },
          animation: {
            durationMs: 1000,
            loop: false,
            tracks: [
              {
                id: "trk_1",
                nodeId: "hero_card",
                keyframes: [
                  { atMs: 0, y: 200, opacity: 0.2, scale: 0.9, easing: "ease-out" },
                  { atMs: 500, y: 60, opacity: 1, scale: 1, easing: "spring" },
                ],
              },
            ],
          },
          children: [
            {
              type: "rect",
              id: "hero_card",
              name: "Hero Card",
              x: 24,
              y: 60,
              width: 342,
              height: 160,
              fill: "#e5484d",
              opacity: 1,
            },
            {
              type: "text",
              id: "hero_cta",
              name: "Continuar",
              x: 24,
              y: 480,
              text: "Ir para detalhe",
              color: "#111111",
              interactions: [
                {
                  id: "go_detail",
                  trigger: "click",
                  action: "navigate",
                  targetId: "anim_scr2",
                  transition: { kind: "smart-animate", durationMs: 280, easing: "spring" },
                },
              ],
            },
          ],
        },
        {
          type: "frame",
          id: "anim_scr2",
          name: "Detalhe",
          x: 1020,
          y: 120,
          width: 390,
          height: 600,
          fill: "#ffffff",
          children: [
            {
              type: "rect",
              id: "hero_card_2",
              name: "Hero Card",
              x: 16,
              y: 120,
              width: 358,
              height: 220,
              fill: "#e5484d",
              opacity: 1,
            },
            {
              type: "text",
              id: "detail_title",
              name: "Título",
              x: 24,
              y: 380,
              text: "Tela de detalhe",
              color: "#111111",
            },
          ],
        },
      ],
    });
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="anim_scr2"]');
  });

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("abre a timeline com Shift+A, faz scrubbing ao vivo no canvas sem mutar o documento e roda smart-animate no Apresentar", async () => {
    // Open Animation Timeline via Shift+A
    await page.locator("[data-workspace]").focus();
    await page.keyboard.press("Shift+A");
    const timeline = page.locator("[data-animation-timeline]");
    await timeline.waitFor({ state: "visible" });

    // Jump to keyframe at 0ms and verify live ephemeral opacity override on canvas node
    await timeline.locator('[data-timeline-keyframe="hero_card:0"]').click();
    await expect.poll(async () => {
      return await page.locator('[data-canvas-world] [data-paprika-id="hero_card"]').evaluate((el) => Number(getComputedStyle(el).opacity));
    }).toBeCloseTo(0.2, 1);

    // Scrub via keyboard ArrowRight (+50ms) and verify clock advances
    const scrubber = timeline.locator("[data-timeline-scrubber]");
    await scrubber.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await timeline.locator("[data-timeline-clock]").textContent()) ?? "").toContain("50 / 1000 ms");

    // Close timeline via close button and verify node restores its saved opacity (1)
    await timeline.locator("[data-timeline-close]").click();
    await expect.poll(() => timeline.count()).toBe(0);
    await expect.poll(async () => {
      return await page.locator('[data-canvas-world] [data-paprika-id="hero_card"]').evaluate((el) => Number(getComputedStyle(el).opacity));
    }).toBeCloseTo(1, 1);

    // Open Present / Demo mode and navigate with smart-animate transition
    await page.getByTestId("present-button").click();
    const player = page.getByTestId("present-player");
    await player.waitFor({ state: "visible" });
    await player.locator('[data-present-active-frame="anim_scr1"]').waitFor({ state: "visible" });

    await player.getByText("Ir para detalhe").click();
    await player.locator('[data-present-active-frame="anim_scr2"]').waitFor({ state: "visible" });
    await player.getByText("Tela de detalhe").waitFor({ state: "visible" });

    await player.locator("[data-present-exit]").click();
    await expect.poll(() => player.count()).toBe(0);
  });
});
