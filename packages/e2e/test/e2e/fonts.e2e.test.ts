import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const built = existsSync(webDist);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

describe.skipIf(!built)("canvas fonts", () => {
  let session: CanvasSession;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-fonts-");
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("gives a bare family a generic fallback and loads the embedded Inter", async () => {
    const writer = await connectAgent(session.url, "e2e-fonts", clients);
    await callTool(writer, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "font-card",
          x: 900,
          y: 40,
          width: 240,
          height: 80,
          fill: "#ffffff",
          children: [
            { type: "text", id: "font-inter", text: "Inter text", x: 16, y: 16, width: 200, height: 24, fontFamily: "Inter", fontSize: 16, color: "#141827" },
            { type: "text", id: "font-semi", text: "Semi text", x: 16, y: 44, width: 200, height: 24, fontFamily: "Inter", fontSize: 16, fontWeight: 600, color: "#141827" },
          ],
        },
      ],
    });
    const { page } = session;
    await page.waitForSelector('[data-paprika-id="font-inter"]');
    const family = await page.evaluate(() => getComputedStyle(document.querySelector('[data-paprika-id="font-inter"]')!).fontFamily);
    expect(family).toMatch(/Inter/);
    expect(family).toMatch(/(^|,\s*)(sans-serif|serif|monospace)\s*$/);

    const loaded = await page.evaluate(async () => {
      await Promise.all([document.fonts.load("400 16px Inter"), document.fonts.load("600 16px Inter")]);
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded").map((f) => f.weight);
    });
    expect(loaded.length).toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.evaluate(() => document.fonts.check("600 16px Inter"))).toBe(true);
  });

  it("loads a workspace-imported font via @font-face when an agent calls import_font", async () => {
    const writer = await connectAgent(session.url, "e2e-workspace-font", clients);
    const ttf = readFileSync(join(repoRoot, "server/internal/server/testdata/fonts/Roboto-Regular.ttf"));
    await callTool(writer, "import_font", {
      src: `data:font/ttf;base64,${ttf.toString("base64")}`,
      family: "WorkspaceCustom",
      fileName: "WorkspaceCustom-Regular.ttf",
    });
    await callTool(writer, "create_nodes", {
      nodes: [
        {
          type: "text",
          id: "font-custom",
          text: "Workspace custom font",
          x: 900,
          y: 160,
          width: 240,
          height: 28,
          fontFamily: "WorkspaceCustom",
          fontSize: 18,
          color: "#141827",
        },
      ],
    });
    const { page } = session;
    await page.waitForSelector('[data-paprika-id="font-custom"]');
    await page.waitForFunction(() => document.head.querySelector("style[data-paprika-workspace-fonts]")?.textContent?.includes("WorkspaceCustom") ?? false);

    await page.evaluate(async () => {
      await document.fonts.load('400 18px "WorkspaceCustom"');
      await document.fonts.ready;
    });
    await expect.poll(() => page.evaluate(() => document.fonts.check('400 18px "WorkspaceCustom"'))).toBe(true);
  });

  it("imports a font through the Workspace fonts UI dialog, shows OS/2 fsType warnings, and loads @font-face", async () => {
    const { page } = session;
    const ttf = Buffer.from(readFileSync(join(repoRoot, "server/internal/server/testdata/fonts/Roboto-Regular.ttf")));
    // Patch OS/2 fsType to 0x0102 (restricted + no-subsetting).
    const numTables = ttf.readUInt16BE(4);
    for (let i = 0; i < numTables; i++) {
      const off = 12 + i * 16;
      if (ttf.subarray(off, off + 4).toString("ascii") === "OS/2") {
        const tOff = ttf.readUInt32BE(off + 8);
        ttf.writeUInt16BE(0x0102, tOff + 8);
        break;
      }
    }

    // Select the text node so Typography / FontPicker is shown in Properties.
    await page.locator('[data-paprika-id="font-custom"]').click();
    const toggleBtn = page.getByRole("button", { name: /Show fonts|Mostrar fontes/ });
    await toggleBtn.waitFor({ state: "visible" });
    await toggleBtn.click();

    const importEntry = page.getByRole("button", { name: /Import fonts…|Importar fontes…/ });
    await importEntry.waitFor({ state: "visible" });
    await importEntry.click();

    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible" });

    // Upload the restricted TTF into the dropzone's file input.
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "UIBrandFont-Regular.ttf",
      mimeType: "font/ttf",
      buffer: ttf,
    });

    // Review screen shows fsType warning and editable Family field.
    await dialog.getByText(/0x0102/).first().waitFor({ state: "visible" });
    const familyInput = dialog.getByLabel(/Family|Família/);
    await familyInput.fill("UIBrandFont");
    await dialog.getByRole("button", { name: /Import 1 font|Importar 1 fonte/ }).click();

    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.head.querySelector("style[data-paprika-workspace-fonts]")?.textContent?.includes("UIBrandFont") ?? false);

    await page.evaluate(async () => {
      await document.fonts.load('400 18px "UIBrandFont"');
      await document.fonts.ready;
    });
    await expect.poll(() => page.evaluate(() => document.fonts.check('400 18px "UIBrandFont"'))).toBe(true);
  });
});
