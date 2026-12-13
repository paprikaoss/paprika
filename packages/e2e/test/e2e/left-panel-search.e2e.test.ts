import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callTool, closeSeededCanvas, connectAgent, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: barra de pesquisa de páginas e camadas (PAP-A-213)", () => {
  let session!: CanvasSession;
  let page: Page;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-search-");
    page = session.page;
    const mcp = await connectAgent(session.url, "search-setup", clients);
    const created = await callTool(mcp, "create_page", { name: "Checkout Faturas" });
    const pageId = (JSON.parse(created.content[0]?.text ?? "{}") as { page: string }).page;
    await callTool(mcp, "create_nodes", {
      parentId: pageId,
      nodes: [
        {
          type: "frame",
          name: "Card fatura mensal",
          x: 0,
          y: 0,
          width: 320,
          height: 180,
          children: [{ type: "text", name: "Resumo", text: "Baixar comprovante PDF", x: 16, y: 16, width: 200, height: 24 }],
        },
      ],
    });
    await page.reload();
    await page.waitForSelector('[data-layer-id="login"]');
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("foca com Ctrl+K, filtra páginas e camadas por nome/texto, salta entre páginas e limpa com Esc", async () => {
    const search = page.getByRole("searchbox", { name: "Buscar páginas e camadas" });
    await expect.poll(() => search.isVisible()).toBe(true);

    // Ctrl+K focuses the search input from the canvas.
    await page.locator('[data-viewport]').focus();
    await page.keyboard.press("Control+k");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Buscar páginas e camadas");

    // Filter pages by name even before visiting the second page (ADR 0008 stub), then open it.
    const pagesList = page.getByRole("list", { name: "Páginas" });
    await search.fill("fatura");
    await expect.poll(() => pagesList.getByRole("listitem").count()).toBe(1);
    await pagesList.getByRole("button", { name: "Checkout Faturas" }).click();
    const layersTree = page.getByRole("tree", { name: "Camadas" });
    await expect.poll(() => layersTree.getByRole("treeitem", { name: "Card fatura mensal" }).count()).toBe(1);

    // Clear via the clear button and switch back to Page 1.
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await expect.poll(() => search.inputValue()).toBe("");
    await expect.poll(() => pagesList.getByRole("listitem").count()).toBe(2);
    await pagesList.getByRole("button", { name: /Page 1|Página 1/ }).click();
    await expect.poll(() => layersTree.getByRole("treeitem", { name: "Login · mobile" }).count()).toBe(1);

    // Filter layers on the active page by text content ("Esqueci minha senha" -> node "Link").
    await search.fill("esqueci");
    await expect.poll(() => layersTree.getByRole("treeitem").count()).toBe(2);
    await expect.poll(() => layersTree.getByRole("treeitem", { name: "Link" }).count()).toBe(1);
    await expect.poll(() => layersTree.getByRole("treeitem", { name: "Login · mobile" }).getAttribute("data-dimmed")).toBe("");

    // Cross-page match: searching "comprovante" finds the text node on the loaded "Checkout Faturas" page.
    await search.fill("comprovante");
    const otherList = page.getByRole("list", { name: "Resultados em outras páginas" });
    const jump = otherList.getByRole("button", { name: /Resumo em Checkout Faturas/ });
    await expect.poll(() => jump.count()).toBe(1);
    await jump.click();

    // Switched to "Checkout Faturas" and selected the matched layer.
    await expect.poll(() => layersTree.getByRole("treeitem", { name: "Resumo" }).getAttribute("aria-selected")).toBe("true");

    // Pressing Escape in the search box resets the filter and shows Checkout Faturas active.
    await search.focus();
    await page.keyboard.press("Escape");
    await expect.poll(() => search.inputValue()).toBe("");
    await expect.poll(() => pagesList.getByRole("listitem").count()).toBe(2);
    await expect.poll(() => pagesList.getByRole("button", { name: "Checkout Faturas" }).getAttribute("aria-current")).toBe("page");
  });
});
