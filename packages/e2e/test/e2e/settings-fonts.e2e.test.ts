import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "playwright";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const robotoPath = resolve(import.meta.dirname, "../../../../server/internal/server/testdata/fonts/Roboto-Regular.ttf");

describe.skipIf(!existsSync(webDist) || !existsSync(robotoPath))("E2E: Configurações › Fontes e inspetor de glifos (PAP-A-226)", () => {
  let session!: CanvasSession;
  let page: Page;

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-settings-fonts-");
    page = session.page;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("importa fonte, exporta o binário, inspeciona glifos e parâmetros OpenType, e remove com confirmação", async () => {
    await page.goto(`${session.url}/settings?section=fonts`, { waitUntil: "domcontentloaded" });
    await expect.poll(() => page.getByRole("heading", { level: 2, name: "Fontes" }).isVisible()).toBe(true);
    await expect.poll(() => page.getByText("Nenhuma fonte importada ainda").isVisible()).toBe(true);

    // 1. Import Roboto-Regular.ttf
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(robotoPath);
    const list = page.getByRole("list", { name: "Fontes do usuário" });
    await expect.poll(() => list.getByRole("listitem").count()).toBe(1);
    await expect.poll(() => list.textContent()).toContain("Roboto");

    // 2. Duplicate upload surfaces a clear error alert
    await fileInput.setInputFiles(robotoPath);
    await expect.poll(() => page.getByRole("alert").filter({ hasText: "já está na sua biblioteca" }).isVisible()).toBe(true);

    // 3. Export link returns the exact original binary
    const exportHref = await page.getByRole("link", { name: /Exportar Roboto/ }).getAttribute("href");
    expect(exportHref).toMatch(/^\/api\/user-fonts\/.+\/file$/);
    const downloaded = await page.request.get(`${session.url}${exportHref}`);
    expect(downloaded.status()).toBe(200);
    expect(downloaded.headers()["content-type"]).toBe("font/ttf");
    expect((await downloaded.body()).length).toBe(readFileSync(robotoPath).length);

    // 4. Glyph browser & parameter inspector renders metrics, filters by U+0041, shows SVG outline & parameters
    await expect.poll(() => page.getByLabel("Métricas da fonte").textContent()).toContain("UPEM");
    const glyphSearch = page.getByRole("searchbox", { name: /Buscar caractere/ });
    await glyphSearch.fill("U+0041");
    const optA = page.getByRole("option", { name: /U\+0041/ }).first();
    await expect.poll(() => optA.isVisible()).toBe(true);
    await optA.click();

    await expect.poll(() => page.getByLabel("Parâmetros do glifo").textContent()).toContain("U+0041");
    await expect.poll(() => page.locator('svg[role="img"] path').count()).toBeGreaterThan(0);

    // Toggle typographic guides off and back on
    await page.getByRole("button", { name: "Ocultar guias tipográficas" }).click();
    await expect.poll(() => page.getByRole("button", { name: "Mostrar guias tipográficas" }).isVisible()).toBe(true);

    // 5. Remove font via confirmation dialog
    await page.getByRole("button", { name: /Remover Roboto/ }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.poll(() => dialog.isVisible()).toBe(true);
    await dialog.getByRole("button", { name: "Remover fonte" }).click();
    await expect.poll(() => page.getByText("Nenhuma fonte importada ainda").isVisible()).toBe(true);
  });
});
