import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: design system component previews", () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-ds-preview-");
    page = session.page;
    const mcp = await connectAgent(session.url, "ds-preview-setup", clients);

    const nodesRes = await callTool(mcp, "create_nodes", {
      nodes: [
        {
          id: "comp-input",
          type: "frame",
          name: "Text Input",
          x: 0,
          y: 0,
          width: 320,
          height: "hug",
          layout: { mode: "column", gap: 6, padding: 8 },
          children: [
            { id: "comp-input-label", type: "text", text: "Email", width: "fill", height: "hug", fontSize: 13, fontWeight: 500, color: "#e5e7eb" },
            {
              id: "comp-input-box",
              type: "frame",
              width: "fill",
              height: 40,
              fill: "#ffffff",
              radius: 8,
              stroke: { color: "#cbd5e1", width: 1 },
              layout: { mode: "row", padding: [0, 12], align: "center" },
              children: [{ id: "comp-input-val", type: "text", text: "you@example.com", width: "fill", height: "hug", fontSize: 14, color: "#64748b" }],
            },
            { id: "comp-input-helper", type: "text", text: "We will never share your email.", width: "fill", height: "hug", fontSize: 12, color: "#94a3b8" },
          ],
        },
        {
          id: "comp-toast",
          type: "frame",
          name: "Toast / Success",
          x: 0,
          y: 140,
          width: 360,
          height: "hug",
          fill: "#14532d",
          radius: 10,
          stroke: { color: "#22c55e", width: 1 },
          layout: { mode: "column", gap: 4, padding: 14 },
          children: [
            { id: "comp-toast-title", type: "text", text: "Saved", width: "fill", height: "hug", fontSize: 14, fontWeight: 600, color: "#f0fdf4" },
            { id: "comp-toast-msg", type: "text", text: "Your changes have been applied.", width: "fill", height: "hug", fontSize: 12, color: "#bbf7d0" },
          ],
        },
        {
          id: "comp-button",
          type: "frame",
          name: "Primary Button",
          x: 0,
          y: 260,
          width: "hug",
          height: "hug",
          fill: "#e5484d",
          radius: 8,
          layout: { mode: "row", padding: [10, 18], align: "center" },
          children: [{ id: "comp-button-label", type: "text", text: "Create account", width: "hug", height: "hug", fontSize: 14, fontWeight: 600, color: "#ffffff" }],
        },
        {
          id: "comp-shelf",
          type: "frame",
          name: "Shelf",
          x: 420,
          y: 0,
          width: 400,
          height: 200,
          layout: { mode: "column", padding: 20 },
          children: [
            {
              id: "comp-banner",
              type: "frame",
              name: "Fill Banner",
              width: "fill",
              height: "hug",
              fill: "#1e3a8a",
              radius: 8,
              layout: { mode: "row", padding: 14, align: "center" },
              children: [{ id: "comp-banner-text", type: "text", text: "Heads up: scheduled update", width: "fill", height: "hug", fontSize: 13, color: "#dbeafe" }],
            },
          ],
        },
      ],
    });
    expect(nodesRes.isError).not.toBe(true);

    for (const id of ["comp-input", "comp-toast", "comp-button", "comp-banner"]) {
      await callTool(mcp, "create_component", { id });
    }
    await page.reload();
    await page.waitForSelector('[data-testid="design-system-entry"]');
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("renders hug and fill components at their full laid-out aspect ratio rather than a 1px line", async () => {
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    await page.locator('[data-testid="design-system-entry"] button').click();
    await page.waitForSelector('[data-testid="design-system-page"]');

    for (const [id, minVisualW, minVisualH] of [
      ["comp-input", 150, 40],
      ["comp-toast", 150, 28],
      ["comp-button", 100, 32],
      ["comp-banner", 150, 20],
    ] as const) {
      const iframe = page.locator(`[data-component="${id}"] iframe`);
      await expect.poll(() => iframe.count()).toBe(1);
      const box = await iframe.boundingBox();
      expect(box, `visual bounding box for ${id}`).not.toBeNull();
      expect(box!.width, `width for ${id}`).toBeGreaterThanOrEqual(minVisualW);
      expect(box!.height, `height for ${id}`).toBeGreaterThanOrEqual(minVisualH);
      const rendered = page.frameLocator(`[data-component="${id}"] iframe`).locator(`[data-paprika-id="${id}"]`);
      await expect.poll(() => rendered.isVisible()).toBe(true);
    }

    if (process.env.PAPRIKA_DS_PREVIEW_SHOT) {
      await page.screenshot({ path: process.env.PAPRIKA_DS_PREVIEW_SHOT });
    }
  });

  it("keeps both side panel handles visible and interactive above the Design system view", async () => {
    await page.waitForSelector('[data-testid="design-system-view"]');

    for (const side of ["start", "end"] as const) {
      const handle = page.locator(`button[data-side="${side}"]`);
      await expect.poll(() => handle.isVisible()).toBe(true);
      const box = await handle.boundingBox();
      expect(box, `bounding box for ${side} panel handle`).not.toBeNull();

      const hit = await page.evaluate(
        ({ x, y, s }) => {
          const el = document.elementFromPoint(x, y);
          return Boolean(el?.closest(`button[data-side="${s}"]`));
        },
        { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, s: side },
      );
      expect(hit, `${side} panel handle must not be occluded by Design system view`).toBe(true);

      const before = await handle.getAttribute("aria-expanded");
      await handle.click();
      await expect.poll(() => handle.getAttribute("aria-expanded")).not.toBe(before);

      const collapsedBox = await handle.boundingBox();
      expect(collapsedBox, `collapsed bounding box for ${side} panel handle`).not.toBeNull();
      const hitCollapsed = await page.evaluate(
        ({ x, y, s }) => {
          const el = document.elementFromPoint(x, y);
          return Boolean(el?.closest(`button[data-side="${s}"]`));
        },
        { x: collapsedBox!.x + collapsedBox!.width / 2, y: collapsedBox!.y + collapsedBox!.height / 2, s: side },
      );
      expect(hitCollapsed, `${side} collapsed panel handle must remain clickable above Design system view`).toBe(true);

      await handle.click();
      await expect.poll(() => handle.getAttribute("aria-expanded")).toBe(before);
    }
  });
});
