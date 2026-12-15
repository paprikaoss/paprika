import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, revealLayer, webDist, type CanvasSession } from "./seededCanvas.js";

type FrameProbe = {
  type: string;
  width: number;
  height: number;
  deviceFrame?: { kind: string; safeArea?: boolean; assetId?: string };
};

describe.skipIf(!existsSync(webDist))("E2E: presets de tamanho e molduras de dispositivo (PAP-A-107)", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;
  let agent: Client;
  const clients: Client[] = [];

  const getFrame = async (id: string): Promise<FrameProbe | undefined> => {
    const r = (await agent.callTool({ name: "get_nodes", arguments: { ids: [id] } })) as { content: { text: string }[] };
    return (JSON.parse(r.content[0]!.text).nodes as FrameProbe[])[0];
  };

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-device-frames-");
    page = session.page;
    agent = await connectAgent(session.url, "e2e-devices", clients);
    await callTool(agent, "create_nodes", {
      nodes: [{ type: "frame", id: "demo", name: "Demo Screen", x: 520, y: 180, width: 600, height: 420, fill: "#ffffff" }],
    });
    await page.waitForSelector('[data-canvas-world] [data-paprika-id="demo"]');
  });

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("aplica preset, inverte orientação, troca aros Desktop/Notebook/Celular e alterna área segura", async () => {
    await revealLayer(page, "demo");
    await page.locator('[data-layer-id="demo"]').click();
    await page.locator("[data-device-preset]").waitFor({ state: "visible" });

    // Pick Celular (iOS) preset
    await page.locator("[data-device-preset]").click();
    await page.getByRole("option", { name: /390×844/ }).click();
    await expect.poll(async () => {
      const f = await getFrame("demo");
      return f ? `${f.width}x${f.height}` : "";
    }).toBe("390x844");

    // Swap orientation Portrait -> Landscape
    await page.locator("[data-device-swap]").click();
    await expect.poll(async () => {
      const f = await getFrame("demo");
      return f ? `${f.width}x${f.height}` : "";
    }).toBe("844x390");

    // Swap back to Portrait
    await page.locator("[data-device-swap]").click();
    await expect.poll(async () => {
      const f = await getFrame("demo");
      return f ? `${f.width}x${f.height}` : "";
    }).toBe("390x844");

    // Switch bezel to Mobile (iOS)
    await page.locator('[data-device-bezel-category="mobile"]').click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame?.kind).toBe("ios-phone");
    await page.locator('[data-device-frame="demo"][data-device-kind="ios-phone"]').waitFor({ state: "visible" });

    // Toggle safe-area guides on
    await page.locator("[data-device-safe-area-toggle]").click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame?.safeArea).toBe(true);
    await page.locator('[data-device-frame="demo"] [data-device-safe-area]').waitFor({ state: "visible" });

    // Switch bezel to Notebook and Desktop
    await page.locator('[data-device-bezel-category="notebook"]').click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame?.kind).toBe("notebook");
    await page.locator('[data-device-frame="demo"] [data-device-stand="notebook"]').waitFor({ state: "visible" });

    await page.locator('[data-device-bezel-category="desktop"]').click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame?.kind).toBe("desktop-mac");
    await page.locator('[data-device-frame="demo"] [data-device-stand="desktop"]').waitFor({ state: "visible" });

    // Switch Desktop Mac -> PC
    await page.locator('[data-device-bezel-kind="desktop-pc"]').click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame?.kind).toBe("desktop-pc");

    // Remove bezel back to None
    await page.locator('[data-device-bezel-category="none"]').click();
    await expect.poll(async () => (await getFrame("demo"))?.deviceFrame).toBeUndefined();
    await expect.poll(() => page.locator('[data-device-frame="demo"]').count()).toBe(0);
  });
});
