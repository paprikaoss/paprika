import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  callTool,
  closeSeededCanvas,
  connectAgent,
  openSeededCanvas,
  revealLayer,
  webDist,
  type CanvasSession,
} from "./seededCanvas.js";

const SPRITE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAARElEQVR42mNggAItKZH/yJgBGYAErmnLgTEIgGi4IpgkTAIZgxUh68ZqCrrdWN0CYvw/ZPwfDoBsFIeCFaABrD7B5k0ATeBoH9HWfRYAAAAASUVORK5CYII=";
const POLL = { timeout: 10_000 };

describe.skipIf(!existsSync(webDist))(
  "E2E: ampliação da imagem no inspector (PAP-A-109)",
  { timeout: 90_000 },
  () => {
    let session!: CanvasSession;
    let page: Page;
    const clients: Client[] = [];
    const rendering = async () =>
      ((await session.external.doc()).nodes["sprite"] as { rendering?: string })
        .rendering;
    const imageRendering = () =>
      page
        .locator('[data-canvas-world] [data-paprika-id="sprite"]')
        .evaluate((el) => getComputedStyle(el).imageRendering);

    beforeAll(async () => {
      session = await openSeededCanvas("paprika-image-scaling-");
      page = session.page;
      const agent = await connectAgent(
        session.url,
        "e2e-image-scaling",
        clients,
      );
      await callTool(agent, "create_nodes", {
        nodes: [
          {
            type: "image",
            id: "sprite",
            name: "Sprite",
            x: -800,
            y: 0,
            width: 128,
            height: 128,
            src: SPRITE,
            fit: "fill",
            alt: "Sprite",
          },
        ],
      });
    }, 60_000);

    afterAll(async () => {
      await closeSeededCanvas(session, clients);
    });

    it("Pixelado grava rendering e o canvas amplia sem suavizar; desfazer volta ao suave", async () => {
      const { active } = (await (
        await session.external.fetch("/api/workspaces")
      ).json()) as { active: string };
      await page.goto(
        `${session.url}/w/${encodeURIComponent(active)}?renderer=dom`,
      );
      await page.waitForSelector(
        '[data-canvas-world] [data-paprika-id="sprite"]',
        { state: "attached" },
      );
      await revealLayer(page, "sprite");
      await page.locator('[data-layer-id="sprite"]').click();
      await page
        .locator('[data-selection-box="sprite"]')
        .waitFor({ state: "attached" });

      const shown = await page
        .locator('[data-canvas-world] [data-paprika-id="sprite"]')
        .boundingBox();
      expect(shown!.width).toBeCloseTo(shown!.height, 0);
      expect(shown!.width).toBeGreaterThan(0);
      const field = page.getByRole("combobox", { name: "Ampliação" });
      await field.scrollIntoViewIfNeeded();
      await expect.poll(() => field.innerText(), POLL).toMatch(/Suave/);
      expect(await imageRendering()).toBe("auto");

      await field.click();
      await page.getByRole("option", { name: "Pixelado" }).click();
      await expect.poll(rendering, POLL).toBe("pixelated");
      await expect.poll(imageRendering, POLL).toBe("pixelated");
      await expect.poll(() => field.innerText(), POLL).toMatch(/Pixelado/);
      await page.screenshot({
        path: join(
          process.env.PAPRIKA_SHOTS ?? "/tmp",
          "image-scaling-pixelated.png",
        ),
      });

      await page.locator('[data-layer-id="sprite"]').click();
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(rendering, POLL).toBeUndefined();
      await expect.poll(imageRendering, POLL).toBe("auto");
    });
  },
);
