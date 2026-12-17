import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "playwright";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const robotoPath = resolve(import.meta.dirname, "../../../../server/internal/server/testdata/fonts/Roboto-Regular.ttf");

describe.skipIf(!existsSync(webDist) || !existsSync(robotoPath))("E2E: Fontes no Design System e uso no workspace (PAP-A-227)", () => {
  let session!: CanvasSession;
  let page: Page;

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-ds-fonts-");
    page = session.page;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("adiciona fonte da biblioteca do usuário ao Design System, aplica no FontPicker do workspace e remove", async () => {
    // 1. Seed Roboto-Regular.ttf into Settings › Fonts (/api/user-fonts)
    const uploadRes = await page.request.post(`${session.url}/api/user-fonts?name=Roboto-Regular.ttf`, {
      headers: { "content-type": "application/octet-stream" },
      data: readFileSync(robotoPath),
    });
    expect(uploadRes.status()).toBe(201);

    // 2. Seed an explicit page + text node so we can switch between Design system and the canvas page
    const opsRes = await page.request.post(`${session.url}/api/ops`, {
      data: {
        label: "seed ds fonts e2e",
        ops: [
          { op: "add_page", id: "p-fonts", name: "Tipografia", firstName: "Principal" },
          {
            op: "create",
            parentId: "p-fonts",
            node: {
              id: "hero-title",
              type: "text",
              name: "Hero Title",
              x: 40,
              y: 40,
              width: 320,
              height: 48,
              text: "Hello Design System",
              fontFamily: "Inter",
              fontSize: 28,
              color: "#1a1a1a",
            },
          },
        ],
      },
    });
    expect(opsRes.status()).toBe(200);

    // Reload so the workspace sees the seeded page & node cleanly
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => page.getByRole("button", { name: "Design system", exact: true }).isVisible()).toBe(true);

    // 3. Open Design System page and add Roboto from My library with role Display
    await page.getByRole("button", { name: "Design system", exact: true }).click();
    await expect.poll(() => page.getByTestId("design-system-page").isVisible()).toBe(true);

    await page.getByRole("button", { name: "Adicionar fonte" }).click();
    const dialog = page.getByTestId("ds-font-dialog");
    await expect.poll(() => dialog.isVisible()).toBe(true);
    await expect.poll(() => dialog.getByRole("option", { name: /Roboto/ }).isVisible()).toBe(true);
    await dialog.getByRole("option", { name: /Roboto/ }).click();
    await dialog.getByRole("button", { name: "Display", exact: true }).click();
    await page.getByRole("button", { name: "Adicionar ao design system" }).click();

    await expect.poll(() => page.locator('[data-font="display"]').isVisible()).toBe(true);
    const fontCard = page.locator('[data-font="display"]');
    await expect.poll(() => fontCard.textContent()).toContain("Roboto");
    await expect.poll(() => fontCard.textContent()).toContain("Display");
    await expect.poll(() => fontCard.textContent()).toContain("$font-display");

    // 4. Switch to Tipografia page, select text node, and pick Roboto from the Design system group in FontPicker
    await page.getByRole("button", { name: "Tipografia", exact: true }).click();
    await expect.poll(() => page.getByTestId("design-system-view").isVisible()).toBe(false);

    await page.getByRole("treeitem", { name: /Hero Title/ }).click();
    const toggleFonts = page.getByRole("button", { name: "Mostrar fontes" });
    await expect.poll(() => toggleFonts.isVisible()).toBe(true);
    await toggleFonts.click();

    await expect
      .poll(() => page.locator('[data-slot="combobox-group-label"]', { hasText: "Design system" }).isVisible())
      .toBe(true);
    const robotoOption = page.getByRole("option", { name: /Roboto/ }).first();
    await expect.poll(() => robotoOption.textContent()).toContain("Display");
    await robotoOption.click();

    // Confirm the server document updated hero-title's fontFamily to Roboto and embedded doc.fonts
    await expect
      .poll(async () => {
        const res = await page.request.get(`${session.url}/api/document`);
        const json = (await res.json()) as { doc: { nodes: Record<string, { fontFamily?: string }>; fonts?: Record<string, { family: string }> } };
        return {
          fontFamily: json.doc.nodes["hero-title"]?.fontFamily,
          hasEmbedded: Object.values(json.doc.fonts ?? {}).some((f) => f.family === "Roboto"),
        };
      })
      .toEqual({ fontFamily: "Roboto", hasEmbedded: true });

    // 5. Return to Design system and remove the font
    await page.getByRole("button", { name: "Design system", exact: true }).click();
    await expect.poll(() => page.locator('[data-font="display"]').isVisible()).toBe(true);
    await page.getByRole("button", { name: "Remover fonte Roboto" }).click();
    await expect.poll(() => page.locator('[data-font="display"]').count()).toBe(0);
  });
});
