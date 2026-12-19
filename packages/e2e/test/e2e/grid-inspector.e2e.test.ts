import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { FrameNode } from "@paprika/core";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, repoRoot, revealLayer, webDist, type CanvasSession } from "./seededCanvas.js";

const wasmBuilt = existsSync(join(repoRoot, "apps/web/src/wasm/paprika_render.js"));
const POLL = { timeout: 10_000 };

describe.skipIf(!existsSync(webDist))("E2E: grade no inspector e no canvas (ADR 0011)", { timeout: 90_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  const open = async (renderer: "dom" | "cpu") => {
    const { active } = (await (await session.external.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${session.url}/w/${encodeURIComponent(active)}?renderer=${renderer}`);
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="g-a"]');
    if (renderer === "cpu") {
      await page.waitForFunction(() => ["cpu", "webgpu"].includes(document.querySelector<HTMLElement>('[data-testid="wasm-layer"]')?.dataset.backend ?? ""));
    }
    await page.waitForTimeout(300);
  };
  const select = async (id: string) => {
    await revealLayer(page, id);
    await page.locator(`[data-layer-id="${id}"]`).click();
    await page.locator(`[data-selection-box="${id}"]`).waitFor({ state: "attached" });
  };
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const layoutOf = async () => ((await session.external.doc()).nodes["g-bento"] as FrameNode).layout!;
  const labels = (axis: "column" | "row") => page.$$eval(`[data-grid-label^="${axis}-"]`, (els) => els.map((el) => el.textContent ?? ""));

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-grid-inspector-");
    page = session.page;
    const agent = await connectAgent(session.url, "e2e-grid", clients);
    const tile = (id: string, extra: Record<string, unknown> = {}) => ({ type: "rect", id, name: id, width: "fill", height: "fill", fill: "#2a3150", ...extra });
    await callTool(agent, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "g-bento",
          name: "Bento",
          x: -1200,
          y: 0,
          width: 560,
          height: "hug",
          fill: "#1e2336",
          layout: { mode: "grid", columns: ["1fr", "1fr", 160], rows: [120, 120], gap: 12, padding: 16 },
          children: [
            tile("g-a", { gridColumn: { span: 2 }, gridRow: { span: 2 } }),
            tile("g-b"),
            tile("g-c"),
            tile("g-d", { height: 48 }),
            tile("g-e", { height: 48 }),
            tile("g-f", { height: 48 }),
          ],
        },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  for (const renderer of ["dom", "cpu"] as const) {
    it.skipIf(renderer === "cpu" && !wasmBuilt)(`renderizador ${renderer}: trilhas, alças de gap e área do filho`, async () => {
      await open(renderer);
      await select("g-bento");
      await expect.poll(() => page.locator("[data-grid-cell]").count(), POLL).toBe(9);
      expect(await labels("column")).toEqual(["1fr", "1fr", "160"]);
      expect(await labels("row")).toEqual(["120", "120", "hug"]);
      expect(await page.locator('[data-spacing^="gap-"]').count()).toBe(4);
      await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", `grid-frame-${renderer}.png`) });

      const a = await box('[data-canvas-world] [data-paprika-id="g-a"]');
      const b = await box('[data-canvas-world] [data-paprika-id="g-b"]');
      const f = await box('[data-canvas-world] [data-paprika-id="g-f"]');
      const cellA = await box('[data-grid-cell="1-1"]');
      const cellF = await box('[data-grid-cell="3-3"]');
      expect(cellA.x).toBeCloseTo(a.x, 0);
      expect(cellA.y).toBeCloseTo(a.y, 0);
      expect(cellF.x).toBeCloseTo(f.x, 0);
      expect(cellF.y).toBeCloseTo(f.y, 0);
      expect(cellF.width).toBeCloseTo(f.width, 0);

      const firstGap = await box('[data-spacing="gap-column-0"]');
      expect(firstGap.y + firstGap.height / 2).toBeGreaterThan(a.y + a.height);
      const gap = await box('[data-spacing="gap-column-1"]');
      expect(gap.x + gap.width / 2).toBeCloseTo((a.x + a.width + b.x) / 2, 0);

      await page.mouse.move(gap.x + gap.width / 2, gap.y + gap.height / 2);
      await page.mouse.down();
      await page.mouse.move(gap.x + gap.width / 2 + 24, gap.y + gap.height / 2, { steps: 6 });
      await expect.poll(() => page.locator('[data-testid="spacing-hint"]').textContent(), POLL).toMatch(/^Gap entre colunas · \d+$/);
      expect(await page.locator('[data-testid="spacing-band"]').count()).toBe(1);
      await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", `grid-gap-drag-${renderer}.png`) });
      expect((await layoutOf()).gap).toBe(12);
      await page.mouse.up();
      await expect.poll(async () => (await layoutOf()).gap as number, POLL).toBeGreaterThan(12);
      await page.mouse.move(gap.x - 200, gap.y - 200);
      await expect.poll(() => page.locator('[data-testid="spacing-hint"]').count(), POLL).toBe(0);
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(async () => (await layoutOf()).gap, POLL).toBe(12);

      await select("g-a");
      await expect.poll(() => page.locator('[data-testid="grid-area-label"]').textContent(), POLL).toBe("col auto / span 2 · lin auto / span 2");
      const area = await box('[data-testid="grid-area"]');
      const shownA = await box('[data-canvas-world] [data-paprika-id="g-a"]');
      expect(area.x).toBeCloseTo(shownA.x, 0);
      expect(area.width).toBeCloseTo(shownA.width, 0);
      expect(area.height).toBeCloseTo(shownA.height, 0);
      expect(await page.locator("[data-grid-label]").count()).toBe(0);
      await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", `grid-child-${renderer}.png`) });
    });
  }

  it("inspector: modo grade, trilha nova e célula do filho", async () => {
    await open("dom");
    await select("g-bento");
    const cols = page.locator('[data-grid-tracks="columns"]');
    await expect.poll(() => cols.locator("[data-grid-track]").count(), POLL).toBe(3);
    await cols.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", "grid-inspector-frame.png") });
    await page.getByRole("button", { name: "+ coluna" }).click();
    await expect.poll(async () => (await layoutOf()).columns, POLL).toEqual(["1fr", "1fr", 160, 160]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await layoutOf()).columns, POLL).toEqual(["1fr", "1fr", 160]);

    await select("g-b");
    const start = page.getByRole("textbox", { name: "Coluna de início" });
    expect(await start.inputValue()).toBe("auto");
    await page.getByRole("textbox", { name: "Colunas ocupadas" }).fill("2");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await session.external.doc()).nodes["g-b"] as { gridColumn?: unknown }, POLL).toMatchObject({ gridColumn: { span: 2 } });
    expect(await page.getByText(/Span além da grade/).count()).toBe(0);
    await page.getByRole("textbox", { name: "Coluna de início" }).click();
    await expect.poll(() => page.getByRole("textbox", { name: "Colunas ocupadas" }).inputValue(), POLL).toBe("2");
    await page.getByRole("textbox", { name: "Coluna de início" }).fill("3");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await session.external.doc()).nodes["g-b"] as { gridColumn?: unknown }, POLL).toMatchObject({ gridColumn: { start: 3, span: 2 } });
    await expect.poll(() => page.getByText(/Span além da grade/).count(), POLL).toBe(1);
    await page.locator("[data-grid-cell]").first().scrollIntoViewIfNeeded().catch(() => undefined);
    await page.screenshot({ path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", "grid-inspector-child.png") });
  });
});
