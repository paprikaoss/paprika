import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const SAMPLE_LOTTIE_JSON = JSON.stringify({
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 60,
  w: 120,
  h: 120,
  layers: [
    {
      ty: 4,
      nm: "Orb",
      ip: 0,
      op: 60,
      ks: { p: { a: 0, k: [60, 60] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "el", p: { a: 0, k: [0, 0] }, s: { a: 0, k: [64, 64] } },
            { ty: "fl", c: { a: 0, k: [0.85, 0.24, 0.15, 1] }, o: { a: 0, k: 100 } },
          ],
        },
      ],
    },
  ],
});

const LOTTIE_DATA_URI = `data:application/json;base64,${Buffer.from(SAMPLE_LOTTIE_JSON, "utf8").toString("base64")}`;
const RIVE_DATA_URI = `data:application/octet-stream;base64,${Buffer.from([0x52, 0x49, 0x56, 0x45, 7, 0, 1, 2]).toString("base64")}`;

describe.skipIf(!existsSync(webDist))("E2E: embeds (video, Lottie JSON, Rive) on canvas, inspector, and Present mode", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent: Client;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-embeds-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-embeds", clients);
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "emb_screen",
          name: "Embeds Screen",
          x: 520,
          y: 120,
          width: 480,
          height: 240,
          fill: "#ffffff",
          flowStart: { name: "Embeds Flow" },
          children: [
            {
              type: "embed",
              id: "emb_vid",
              name: "Product Video",
              kind: "video",
              src: "https://example.com/clip.mp4",
              fit: "cover",
              autoplay: false,
              loop: true,
              muted: true,
              controls: true,
              speed: 1,
              title: "Product walkthrough",
              x: 16,
              y: 24,
              width: 140,
              height: 120,
              radius: 8,
            },
            {
              type: "embed",
              id: "emb_lottie",
              name: "Spinner Lottie",
              kind: "lottie",
              src: LOTTIE_DATA_URI,
              fit: "contain",
              autoplay: true,
              loop: true,
              speed: 1,
              title: "Loading orb",
              x: 170,
              y: 24,
              width: 140,
              height: 120,
            },
            {
              type: "embed",
              id: "emb_rive",
              name: "Hero Rive",
              kind: "rive",
              src: RIVE_DATA_URI,
              artboard: "HeroArtboard",
              stateMachine: "HoverMachine",
              title: "Mascot rig",
              x: 324,
              y: 24,
              width: 140,
              height: 120,
            },
          ],
        },
      ],
    });
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="emb_rive"]');
  });

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("renderiza vídeo, Lottie SVG vetorial e card Rive no canvas, edita no inspetor e exibe controles no modo Apresentar", async () => {
    const world = page.locator("[data-canvas-world]");

    // Video renders <video> without controls on canvas (interactive=false)
    const canvasVideo = world.locator('[data-paprika-id="emb_vid"] video[data-paprika-embed="video"]');
    await canvasVideo.waitFor({ state: "visible" });
    expect(await canvasVideo.getAttribute("src")).toBe("https://example.com/clip.mp4");
    expect(await canvasVideo.evaluate((el) => (el as HTMLVideoElement).controls)).toBe(false);

    // Lottie renders zero-dependency SVG player with vector ellipse shape
    const lottieSvg = world.locator('[data-paprika-id="emb_lottie"] svg[data-lottie-player]');
    await lottieSvg.waitFor({ state: "visible" });
    expect(await lottieSvg.locator("ellipse").count()).toBe(1);

    // Rive validates binary header and shows version + artboard + state machine
    const riveCard = world.locator('[data-paprika-id="emb_rive"] [data-paprika-embed="rive"]');
    await riveCard.waitFor({ state: "visible" });
    const riveText = (await riveCard.textContent()) ?? "";
    expect(riveText).toContain("RIVE v7.0");
    expect(riveText).toContain("HeroArtboard");
    expect(riveText).toContain("HoverMachine");

    // Select Rive node in layers panel and inspect EmbedSection
    await page.locator('[data-layer-id="emb_rive"]').click();
    const riveBtn = page.locator('[data-embed-kind="rive"]');
    await riveBtn.waitFor({ state: "visible" });
    expect(await riveBtn.getAttribute("aria-pressed")).toBe("true");

    // Switch to Present / Demo mode and verify interactive <video controls> + Lottie SVG + Rive card
    await page.getByTestId("present-button").click();
    const player = page.getByTestId("present-player");
    await player.waitFor({ state: "visible" });

    const presentVideo = player.locator('video[data-paprika-embed="video"]');
    await presentVideo.waitFor({ state: "visible" });
    expect(await presentVideo.evaluate((el) => (el as HTMLVideoElement).controls)).toBe(true);
    await player.locator("svg[data-lottie-player]").waitFor({ state: "visible" });
    await player.locator('[data-paprika-embed="rive"]').waitFor({ state: "visible" });

    await player.locator("[data-present-exit]").click();
    await expect.poll(() => player.count()).toBe(0);
  });
});
