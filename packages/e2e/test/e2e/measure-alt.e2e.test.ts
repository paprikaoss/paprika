import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, repoRoot, revealLayer, webDist, type CanvasSession } from "./seededCanvas.js";

const wasmBuilt = existsSync(join(repoRoot, "apps/web/src/wasm/paprika_render.js"));

describe.skipIf(!existsSync(webDist))("E2E: medir distâncias com Alt (PAP-A-037)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  const open = async (renderer: "dom" | "cpu") => {
    const { active } = (await (await session.external.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${session.url}/w/${encodeURIComponent(active)}?renderer=${renderer}`);
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="m-label"]');
    if (renderer === "cpu") {
      await page.waitForFunction(() => ["cpu", "webgpu"].includes(document.querySelector<HTMLElement>('[data-testid="wasm-layer"]')?.dataset.backend ?? ""));
    }
    await page.waitForTimeout(300);
  };
  const box = async (id: string) => (await page.locator(`[data-canvas-world] [data-paprika-id="${id}"]`).boundingBox())!;
  const hover = async (id: string, fx = 0.5, fy = 0.5) => {
    const b = await box(id);
    await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 2 });
  };
  const values = async () => {
    await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="measure"]')?.style.display === "block");
    return page.$$eval('[data-measure-value]', (els) => els.filter((el) => (el as HTMLElement).style.display !== "none").map((el) => el.textContent ?? ""));
  };
  const target = () => page.locator('[data-testid="measure"]').getAttribute("data-target");
  const selectLabel = async () => {
    await revealLayer(page, "m-label");
    await page.locator('[data-layer-id="m-label"]').click();
    await page.locator('[data-selection-box="m-label"]').waitFor({ state: "attached" });
  };
  const measuring = () => page.locator('[data-testid="measure"]').count();

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-measure-alt-");
    page = session.page;
    const agent = await connectAgent(session.url, "e2e-measure", clients);
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "m-card",
          name: "Card",
          x: -900,
          y: 0,
          width: 420,
          height: 116,
          fill: "#232A40",
          layout: { mode: "none" },
          children: [
            {
              type: "frame",
              id: "m-head",
              name: "Cabeçalho",
              x: 20,
              y: 24,
              width: 380,
              height: 44,
              fill: "#1A1F31",
              layout: { mode: "none" },
              children: [
                { type: "rect", id: "m-label", name: "Rótulo", x: 34, y: 14, width: 59, height: 17, fill: "#9AA3BF" },
                { type: "rect", id: "m-plus", name: "Mais", x: 346, y: 12, width: 20, height: 20, fill: "#9AA3BF" },
              ],
            },
          ],
        },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    await page?.keyboard.up("Alt").catch(() => undefined);
    await closeSeededCanvas(session, clients);
  });

  for (const renderer of ["dom", "cpu"] as const) {
    it.skipIf(renderer === "cpu" && !wasmBuilt)(`renderizador ${renderer}: insets até o pai e o ancestral, vão até o irmão`, async () => {
      await open(renderer);
      await selectLabel();
      expect(await measuring()).toBe(0);

      await hover("m-head", 0.6, 0.85);
      await page.keyboard.down("Alt");
      expect(await target()).toBe("m-head");
      expect(await values()).toEqual(["34", "287", "14", "13"]);
      expect(await page.getByText("59 × 17", { exact: true }).isVisible()).toBe(false);

      await hover("m-label");
      expect(await target()).toBe("m-head");

      await hover("m-card", 0.5, 0.95);
      expect(await target()).toBe("m-card");
      expect(await values()).toEqual(["54", "307", "38", "61"]);

      await hover("m-plus");
      expect(await target()).toBe("m-plus");
      expect(await values()).toEqual(["253"]);

      const line = await page.locator("[data-measure-line]").first().boundingBox();
      const zoom = await page.evaluate(() => Number(getComputedStyle(document.querySelector('[data-testid="canvas-overlays"]')!).getPropertyValue("--view-zoom")) || 1);
      expect(line!.height).toBeCloseTo(1, 0);
      expect(line!.width).toBeCloseTo(253 * zoom, 0);

      await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", `measure-alt-${renderer}.png`) });
      await page.keyboard.up("Alt");
      await expect.poll(measuring).toBe(0);
      await expect.poll(() => page.getByText("59 × 17", { exact: true }).isVisible()).toBe(true);
    });
  }
});
