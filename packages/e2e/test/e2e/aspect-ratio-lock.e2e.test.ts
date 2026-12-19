import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: aspect-ratio lock on create, inspector, and canvas resize (PAP-A-220)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent!: Client;
  const clients: Client[] = [];

  const parse = <T,>(res: { content: Array<{ text?: string }> }): T => JSON.parse(res.content[0]?.text ?? "{}") as T;

  const nodeBox = async (id: string) => {
    const res = parse<{ nodes: Array<{ x: number; y: number; width: number; height: number }> }>(await callTool(agent, "get_nodes", { ids: [id] }));
    return res.nodes[0]!;
  };

  const zoom = async () =>
    page.evaluate(() => {
      const world = document.querySelector<HTMLElement>("[data-canvas-world]");
      const m = world ? /scale\(([-\d.e]+)\)/.exec(world.style.transform) : null;
      return m ? Number(m[1]) : 1;
    });

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-ratio-lock-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-ratio", clients);
    const created = parse<{ page: string }>(await callTool(agent, "create_page", { name: "Ratio E2E" }));
    await callTool(agent, "create_nodes", {
      parentId: created.page,
      place: "none",
      nodes: [
        { type: "rect", id: "ratio-card", name: "Banner", x: 100, y: 100, width: 200, height: 100, fill: "#242B42" },
      ],
    });
    const { active } = (await (await session.external.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${session.url}/w/${encodeURIComponent(active)}?renderer=dom`);
    await page.getByRole("button", { name: "Ratio E2E" }).click();
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="ratio-card"]');
    await page.waitForTimeout(250);
  }, 60_000);

  afterAll(async () => {
    await page?.keyboard.up("Shift").catch(() => undefined);
    await closeSeededCanvas(session, clients);
  });

  it("creates a 1:1 ellipse with Shift, persists inspector ratio lock, and preserves ratio on canvas resize", async () => {
    // 1. Draw an ellipse while holding Shift -> creates a 1:1 circle.
    await page.getByRole("button", { name: /Ellipse|Elipse/i }).click();
    const vp = (await page.getByTestId("viewport").boundingBox())!;
    const sx = vp.x + vp.width * 0.72;
    const sy = vp.y + vp.height * 0.45;
    await page.keyboard.down("Shift");
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 100, sy + 40, { steps: 6 });
    const sizeText = await page.getByTestId("create-size").textContent();
    expect(sizeText).toContain("1:1");
    await page.mouse.up();
    await page.keyboard.up("Shift");

    await expect.poll(async () => {
      const found = await callTool(agent, "find_nodes", { type: "ellipse" });
      const text = found.content[0]?.text ?? "";
      const match = /ellipse#([a-zA-Z0-9_-]+)/.exec(text);
      if (!match) return false;
      const box = await nodeBox(match[1]!);
      return box.width === box.height && box.width > 20;
    }, { timeout: 8_000 }).toBe(true);

    // 2. Select ratio-card (200×100), turn on Lock aspect ratio in inspector, and verify persistence across reload.
    await page.locator('[data-canvas-world] [data-paprika-id="ratio-card"]').click();
    const toggle = page.getByTestId("ratio-lock-toggle");
    await toggle.waitFor({ state: "visible" });
    expect(await toggle.getAttribute("aria-pressed")).toBe("false");
    await toggle.click();
    expect(await toggle.getAttribute("aria-pressed")).toBe("true");

    await page.reload();
    await page.getByRole("button", { name: "Ratio E2E" }).click();
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="ratio-card"]');
    await page.locator('[data-canvas-world] [data-paprika-id="ratio-card"]').click();
    await page.getByTestId("ratio-lock-toggle").waitFor({ state: "visible" });
    expect(await page.getByTestId("ratio-lock-toggle").getAttribute("aria-pressed")).toBe("true");

    // 3. Resize SE handle without Shift -> keeps 2:1 ratio (e.g. +80px width -> 280 × 140).
    const z = await zoom();
    const se = (await page.locator('[data-handle="se"]').boundingBox())!;
    const hx = se.x + se.width / 2;
    const hy = se.y + se.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 80 * z, hy + 10 * z, { steps: 6 });
    await page.getByTestId("resize-lock-hint").waitFor({ state: "visible" });
    await page.mouse.up();

    await expect.poll(async () => {
      const b = await nodeBox("ratio-card");
      return `${b.width}x${b.height}`;
    }, { timeout: 8_000 }).toBe("280x140");

    // Reset preference off so other suites start at default.
    await page.getByTestId("ratio-lock-toggle").click();
    expect(await page.getByTestId("ratio-lock-toggle").getAttribute("aria-pressed")).toBe("false");
  });
});
