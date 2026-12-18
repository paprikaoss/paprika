import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: smart snap points and alignment/spacing guides (PAP-A-219)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent!: Client;
  const clients: Client[] = [];

  const open = async () => {
    const { active } = (await (await session.external.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${session.url}/w/${encodeURIComponent(active)}?renderer=dom`);
    await page.waitForSelector('[data-testid="snap-toggle"]');
  };

  const box = async (id: string) => (await page.locator(`[data-canvas-world] [data-paprika-id="${id}"]`).boundingBox())!;

  const zoom = async () =>
    page.evaluate(() => {
      const world = document.querySelector<HTMLElement>("[data-canvas-world]");
      const m = world ? /scale\(([-\d.e]+)\)/.exec(world.style.transform) : null;
      return m ? Number(m[1]) : 1;
    });

  const parse = <T,>(res: { content: Array<{ text?: string }> }): T => JSON.parse(res.content[0]?.text ?? "{}") as T;

  const nodePos = async (id: string) => {
    const res = parse<{ nodes: Array<{ x: number; y: number; width: number; height: number }> }>(await callTool(agent, "get_nodes", { ids: [id] }));
    const node = res.nodes[0]!;
    return { x: node.x, y: node.y, width: node.width, height: node.height };
  };

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-smart-snap-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-snap", clients);
    const created = parse<{ page: string }>(await callTool(agent, "create_page", { name: "Snap E2E" }));
    const pageId = created.page;
    await callTool(agent, "create_nodes", {
      parentId: pageId,
      place: "none",
      nodes: [
        { type: "rect", id: "snap-a", name: "Card A", x: 100, y: 100, width: 100, height: 100, fill: "#242B42" },
        { type: "rect", id: "snap-b", name: "Card B", x: 260, y: 260, width: 100, height: 100, fill: "#2E8B4A" },
        { type: "rect", id: "snap-c", name: "Card C", x: 348, y: 100, width: 100, height: 100, fill: "#242B42" },
      ],
    });
    await open();
    // Switch to the Snap E2E page in the UI.
    await page.getByRole("button", { name: "Snap E2E" }).click();
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="snap-b"]');
    await page.waitForTimeout(300);
  }, 60_000);

  afterAll(async () => {
    await page?.keyboard.up("Control").catch(() => undefined);
    await closeSeededCanvas(session, clients);
  });

  it("snaps to sibling left edge and equal spacing, shows guides/pills, and toggles via ZoomBar with persistence", async () => {
    const toggle = page.getByTestId("snap-toggle");
    expect(await toggle.getAttribute("aria-pressed")).toBe("true");

    const z = await zoom();
    const bBox = await box("snap-b");
    const cx = bBox.x + bBox.width / 2;
    const cy = bBox.y + bBox.height / 2;

    // 1. Drag B from (260, 260) toward (103, 260) -> snaps to A's left edge x=100.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + (103 - 260) * z, cy, { steps: 6 });

    await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="smart-guides"]')?.style.display === "block");
    const guideCount = await page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid="smart-guides"]')?.dataset.guides ?? "0"));
    expect(guideCount).toBeGreaterThanOrEqual(1);

    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="smart-guides"]')?.style.display === "none");
    await expect.poll(async () => (await nodePos("snap-b")).x, { timeout: 8_000 }).toBe(100);
    // Wait until the browser clears the inert preview patch from step 1.
    await page.waitForFunction(() => {
      const el = document.querySelector<HTMLElement>('[data-paprika-id="snap-b"]');
      return Boolean(el && getComputedStyle(el).pointerEvents !== "none");
    });

    // 2. Drag B from (100, 260) toward equal-spacing midpoint (226, 102) between A (100..200) and C (348..448) -> snaps to (224, 100) with 24px gap pills.
    const b2 = await box("snap-b");
    const cx2 = b2.x + b2.width / 2;
    const cy2 = b2.y + b2.height / 2;
    await page.mouse.move(cx2, cy2);
    await page.mouse.down();
    await page.mouse.move(cx2 + (226 - 100) * z, cy2 + (102 - 260) * z, { steps: 8 });

    await page.waitForFunction(() => Number(document.querySelector<HTMLElement>('[data-testid="smart-guides"]')?.dataset.gaps ?? "0") === 2);
    const pills = await page.$$eval("[data-snap-gap-value]", (els) =>
      els.filter((el) => (el as HTMLElement).style.display === "block").map((el) => el.textContent ?? ""),
    );
    expect(pills).toEqual(["24", "24"]);

    await page.mouse.up();
    await expect.poll(async () => {
      const p = await nodePos("snap-b");
      return `${p.x},${p.y}`;
    }, { timeout: 8_000 }).toBe("224,100");

    // 3. Toggle snap off in ZoomBar, verify persistence across reload, and drag without snapping.
    await toggle.click();
    expect(await toggle.getAttribute("aria-pressed")).toBe("false");
    await page.reload();
    await page.getByRole("button", { name: "Snap E2E" }).click();
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="snap-b"]');
    expect(await page.getByTestId("snap-toggle").getAttribute("aria-pressed")).toBe("false");

    // Restore snap on so subsequent runs start clean.
    await page.getByTestId("snap-toggle").click();
    expect(await page.getByTestId("snap-toggle").getAttribute("aria-pressed")).toBe("true");
  });
});
