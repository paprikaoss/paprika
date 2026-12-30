import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: abas para arquivos abertos", () => {
  let session!: CanvasSession;
  let page: Page;
  let secondWorkspaceId = "";
  let libraryId = "";

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-open-file-tabs-");
    page = session.page;

    const wsRes = await session.external.fetch("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Mobile App" }),
    });
    expect(wsRes.status).toBe(201);
    secondWorkspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const libRes = await session.external.fetch("/api/libraries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "UI Kit" }),
    });
    expect(libRes.status).toBe(201);
    libraryId = ((await libRes.json()) as { library: { id: string } }).library.id;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("abre workspaces e bibliotecas em abas, preserva página ativa ao alternar, fecha com Alt+W e oculta no modo foco", async () => {
    const POLL = { timeout: 10_000 };
    const strip = page.getByTestId("file-tabs-strip");
    await expect.poll(() => strip.isVisible(), POLL).toBe(true);
    await expect.poll(() => strip.getByRole("button", { name: "Demo Paprika", exact: true }).getAttribute("aria-current"), POLL).toBe("page");

    // Cria uma segunda página em Demo Paprika e seleciona-a para validar preservação por aba.
    await page.getByRole("button", { name: "Nova página" }).click();
    const pagesList = page.getByRole("list", { name: "Páginas" }).getByRole("listitem");
    await expect.poll(() => pagesList.count(), POLL).toBe(2);
    const secondPageBtn = pagesList.nth(1).getByRole("button").first();
    await secondPageBtn.click();
    await expect.poll(() => secondPageBtn.getAttribute("aria-current"), POLL).toBe("page");

    // Abre Mobile App pelo seletor rápido (+).
    await page.getByTestId("file-tabs-add").click();
    const filter = page.getByRole("searchbox", { name: "Filtrar workspaces e bibliotecas" });
    await expect.poll(() => filter.isVisible(), POLL).toBe(true);
    await filter.fill("Mobile");
    await page.locator(`[data-switcher-item="${secondWorkspaceId}"]`).click();
    await expect.poll(() => page.url(), POLL).toContain(`/w/${secondWorkspaceId}`);
    await expect.poll(() => strip.getByRole("button", { name: "Mobile App", exact: true }).getAttribute("aria-current"), POLL).toBe("page");
    await expect.poll(() => strip.getByRole("button", { name: "Demo Paprika", exact: true }).getAttribute("aria-current"), POLL).toBeNull();

    // Abre a biblioteca UI Kit também como aba.
    await page.getByTestId("file-tabs-add").click();
    await expect.poll(() => page.locator(`[data-switcher-item="${libraryId}"]`).isVisible(), POLL).toBe(true);
    await page.locator(`[data-switcher-item="${libraryId}"]`).click();
    await expect.poll(() => page.url(), POLL).toContain(`/w/${libraryId}`);
    await expect.poll(() => strip.getByRole("button", { name: /^UI Kit.*Biblioteca$/ }).getAttribute("aria-current"), POLL).toBe("page");

    // Volta para Demo Paprika com clique na aba e verifica que a segunda página continuou ativa.
    await strip.getByRole("button", { name: "Demo Paprika", exact: true }).click();
    await expect.poll(() => strip.getByRole("button", { name: "Demo Paprika", exact: true }).getAttribute("aria-current"), POLL).toBe("page");
    await expect.poll(() => page.getByRole("list", { name: "Páginas" }).getByRole("listitem").nth(1).getByRole("button").first().getAttribute("aria-current"), POLL).toBe("page");

    // Modo foco (Ctrl+\) oculta a barra de abas junto com o cabeçalho, e restaura ao repetir.
    await page.locator("body").focus();
    await page.keyboard.press("Control+\\");
    await expect.poll(() => strip.isVisible(), POLL).toBe(false);
    await page.keyboard.press("Control+\\");
    await expect.poll(() => strip.isVisible(), POLL).toBe(true);

    // Atalho Ctrl+Shift+] alterna para a próxima aba (Mobile App).
    await page.keyboard.press("Control+Shift+]");
    await expect.poll(() => page.url(), POLL).toContain(`/w/${secondWorkspaceId}`);
    await expect.poll(() => strip.getByRole("button", { name: "Mobile App", exact: true }).getAttribute("aria-current"), POLL).toBe("page");

    // Fecha a aba inativa (UI Kit) pelo botão X sem sair de Mobile App.
    await page.getByTestId(`file-tab-close-${libraryId}`).click();
    await expect.poll(() => strip.getByRole("button", { name: /^UI Kit/ }).count(), POLL).toBe(0);
    expect(page.url()).toContain(`/w/${secondWorkspaceId}`);

    // Alt+W fecha Mobile App e ativa a aba restante (Demo Paprika).
    await page.keyboard.press("Alt+w");
    await expect.poll(() => strip.getByRole("button", { name: "Demo Paprika", exact: true }).getAttribute("aria-current"), POLL).toBe("page");
    await expect.poll(() => strip.getByRole("button", { name: "Mobile App", exact: true }).count(), POLL).toBe(0);

    // Alt+W na última aba volta para o Overview (/).
    await page.keyboard.press("Alt+w");
    await expect.poll(() => new URL(page.url()).pathname, POLL).toBe("/");
  }, 60_000);
});
