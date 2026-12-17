import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: reordenar páginas no workspace (PAP-A-225)", () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  const pageNames = () =>
    page
      .getByRole("list", { name: "Páginas", exact: true })
      .getByRole("listitem")
      .evaluateAll((els) => els.map((el) => el.querySelector("[data-page-select]")?.textContent?.trim() ?? ""));

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-reorder-pages-");
    page = session.page;
    const mcp = await connectAgent(session.url, "reorder-pages-setup", clients);
    await callTool(mcp, "create_page", { name: "Onboarding" });
    await callTool(mcp, "create_page", { name: "Checkout" });
    await page.reload();
    await page.waitForSelector('[data-layer-id="login"]');
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("reordena páginas por teclado (Alt+↑/↓), menu de contexto, arraste e desfaz com Ctrl+Z mantendo a página ativa e bloqueando durante busca", async () => {
    const pagesList = page.getByRole("list", { name: "Páginas", exact: true });
    const pageBtn = (name: string) => pagesList.getByRole("button", { name, exact: true });
    await expect.poll(pageNames).toEqual(["Page 1", "Onboarding", "Checkout"]);

    // Open "Onboarding" so we verify the active page stays open across reorders.
    await pageBtn("Onboarding").click();
    await expect.poll(() => pageBtn("Onboarding").getAttribute("aria-current")).toBe("page");

    // 1. Keyboard Alt+ArrowUp on focused "Checkout" moves it before "Onboarding" and keeps focus.
    const checkoutBtn = pageBtn("Checkout");
    await checkoutBtn.focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(pageNames).toEqual(["Page 1", "Checkout", "Onboarding"]);
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Checkout");
    await expect.poll(() => pageBtn("Onboarding").getAttribute("aria-current")).toBe("page");

    // 2. Context menu "Mover para cima" moves "Checkout" to first place; "Mover para cima" then becomes disabled.
    await pageBtn("Checkout").click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Ações da página" });
    await menu.getByRole("menuitem", { name: /Mover para cima/ }).click();
    await expect.poll(pageNames).toEqual(["Checkout", "Page 1", "Onboarding"]);

    await pageBtn("Checkout").click({ button: "right" });
    await expect.poll(() => menu.getByRole("menuitem", { name: /Mover para cima/ }).getAttribute("aria-disabled")).toBe("true");
    await page.keyboard.press("Escape");

    // 3. Drag-and-drop "Checkout" below "Onboarding" reorders in one undoable step without switching the active page.
    const fromBox = await pageBtn("Checkout").boundingBox();
    const toBox = await pageBtn("Onboarding").boundingBox();
    expect(fromBox).not.toBeNull();
    expect(toBox).not.toBeNull();
    await page.mouse.move(fromBox!.x + fromBox!.width / 2, fromBox!.y + fromBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox!.x + toBox!.width / 2, toBox!.y + toBox!.height * 0.85, { steps: 10 });
    await page.mouse.up();
    await expect.poll(pageNames).toEqual(["Page 1", "Onboarding", "Checkout"]);
    await expect.poll(() => pageBtn("Onboarding").getAttribute("aria-current")).toBe("page");

    // 4. Undo (Ctrl+Z) reverts the drag reorder in a single step.
    await page.locator("[data-viewport]").focus();
    await page.keyboard.press("Control+z");
    await expect.poll(pageNames).toEqual(["Checkout", "Page 1", "Onboarding"]);

    // 5. While left-panel search filter is active, reorder actions are hidden/disabled.
    const search = page.getByRole("searchbox", { name: "Buscar páginas e camadas" });
    await search.fill("o");
    await expect.poll(pageNames).toEqual(["Checkout", "Onboarding"]);
    await pageBtn("Onboarding").click({ button: "right" });
    await expect.poll(() => page.getByRole("menu", { name: "Ações da página" }).getByRole("menuitem", { name: /Mover para cima/ }).count()).toBe(0);
    await page.keyboard.press("Escape");
    await search.fill("");
    await expect.poll(pageNames).toEqual(["Checkout", "Page 1", "Onboarding"]);
  });
});
