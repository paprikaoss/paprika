import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: cabeçalho superior do Overview (PAP-A-076)", () => {
  let session!: CanvasSession;
  let page: Page;

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-overview-header-");
    page = session.page;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("exibe marca, versão, MCP em /mcp, idioma e tema no cabeçalho sem duplicar no rodapé da barra lateral", async () => {
    const POLL = { timeout: 10_000 };
    await page.goto(session.url, { waitUntil: "domcontentloaded" });

    // GET /api/version expõe version e mcpPath para o cabeçalho.
    const verRes = await session.external.fetch("/api/version");
    expect(verRes.status).toBe(200);
    const verJson = (await verRes.json()) as { version?: string; mcpPath?: string };
    expect(verJson.version).toBeTruthy();
    expect(verJson.mcpPath).toBe("/mcp");

    const header = page.getByRole("banner", { name: "Cabeçalho da visão geral" });
    await expect.poll(() => header.isVisible(), POLL).toBe(true);
    await expect.poll(() => header.getByRole("img", { name: "Paprika" }).isVisible(), POLL).toBe(true);
    await expect.poll(() => header.getByRole("button", { name: /^Sobre o Paprika/ }).isVisible(), POLL).toBe(true);
    await expect.poll(() => header.getByRole("button", { name: "Conectar agente pelo MCP em /mcp" }).isVisible(), POLL).toBe(true);
    await expect.poll(() => header.getByRole("button", { name: /^Idioma:/ }).isVisible(), POLL).toBe(true);
    await expect.poll(() => header.getByRole("radiogroup", { name: "Tema" }).isVisible(), POLL).toBe(true);

    // Rodapé da barra lateral não duplica idioma, versão nem tema.
    const sidebar = page.getByRole("complementary", { name: "Menu de workspaces" });
    expect(await sidebar.getByRole("button", { name: /^Idioma:/ }).count()).toBe(0);
    expect(await sidebar.getByRole("button", { name: /^Sobre o Paprika/ }).count()).toBe(0);
    expect(await sidebar.getByRole("radiogroup", { name: "Tema" }).count()).toBe(0);

    // Clicar em "MCP em /mcp" abre o diálogo Conectar agente.
    await header.getByRole("button", { name: "Conectar agente pelo MCP em /mcp" }).click();
    await expect.poll(() => page.getByRole("dialog", { name: "Conectar seu agente" }).isVisible(), POLL).toBe(true);
    await page.keyboard.press("Escape");

    // Clicar na versão abre o diálogo Sobre o Paprika.
    await header.getByRole("button", { name: /^Sobre o Paprika/ }).click();
    await expect.poll(() => page.getByRole("dialog", { name: "Sobre o Paprika" }).isVisible(), POLL).toBe(true);
    await page.keyboard.press("Escape");
  });
});
