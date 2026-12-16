import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { pinLocale } from "./locale.js";
import { startServer, type ExternalServer } from "../harness.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");
const POLL = { timeout: 10_000 };

describe.skipIf(!existsSync(webRoot))(
  "E2E: copiar e abrir o link de um nó (PAP-A-125)",
  { timeout: 60_000 },
  () => {
    let external: ExternalServer;
    let browser: Browser;
    let agent: Client;
    let ws: string;
    let page: Page;

    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await agent.callTool({
        name,
        arguments: { workspaceId: ws, ...args },
      });
      expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
      return r;
    };
    const active = async () =>
      (
        (await (await fetch(`${external.url}/api/workspaces`)).json()) as {
          active: string;
        }
      ).active;
    const open = async (url: string) => {
      const tab = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      await pinLocale(tab, "pt-BR");
      await tab.goto(url);
      await tab
        .locator('[data-testid="viewport"]')
        .waitFor({ state: "visible" });
      return tab;
    };
    const toast = (tab: Page, title: string) =>
      tab.locator('[data-slot="toast"]').filter({ hasText: title });
    const copiedUrl = async () => {
      const box = toast(page, "Link copiado");
      await box.waitFor({ state: "visible" });
      const url = (await box.innerText()).match(/https?:\/\/\S+/)?.[0];
      for (
        let i = 0;
        i < 10 && (await page.locator('[data-slot="toast"]').count()) > 0;
        i++
      ) {
        await page
          .locator('[data-slot="toast"]')
          .first()
          .getByRole("button", { name: "Fechar notificação" })
          .click({ timeout: 2000 })
          .catch(() => undefined);
      }
      return url!;
    };
    const selectedIds = (tab: Page) =>
      tab
        .locator('[data-layer-id][aria-selected="true"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-layer-id")));
    const currentPage = (tab: Page) =>
      tab
        .locator('[data-page-id][data-active] button[aria-current="page"]')
        .innerText();

    beforeAll(async () => {
      external = await startServer({ webRoot });
      browser = await launchBrowser();
      agent = new Client({ name: "link-agent", version: "0" });
      await agent.connect(
        new StreamableHTTPClientTransport(new URL(`${external.url}/mcp`)),
      );
      const made = await agent.callTool({
        name: "create_workspace",
        arguments: { name: "Links" },
      });
      ws = (
        made as unknown as { structuredContent: { workspace: { id: string } } }
      ).structuredContent.workspace.id;
      await call("create_page", { id: "pg-um", name: "Um" });
      await call("create_page", { id: "pg-dois", name: "Dois" });
      await call("create_nodes", {
        parentId: "pg-um",
        nodes: [
          {
            type: "frame",
            id: "f-um",
            name: "Frame um",
            x: 0,
            y: 0,
            width: 200,
            height: 120,
            fill: "#ffffff",
          },
        ],
      });
      await call("create_nodes", {
        parentId: "pg-dois",
        nodes: [
          {
            type: "frame",
            id: "alvo",
            name: "Alvo",
            x: 40,
            y: 40,
            width: 200,
            height: 120,
            fill: "#3ea75d",
          },
          {
            type: "frame",
            id: "outro",
            name: "Outro",
            x: 300,
            y: 40,
            width: 200,
            height: 120,
            fill: "#ffcc00",
          },
        ],
      });
      page = await open(`${external.url}/w/${ws}`);
      await page.waitForSelector(
        '[data-testid="viewport"] [data-paprika-id="f-um"]',
        POLL,
      );
    }, 60_000);

    afterAll(async () => {
      await agent?.close();
      await browser?.close();
      await external?.stop();
    });

    it("Alt+L copia o link da seleção, e o link abre noutra aba na página certa com os nós selecionados", async () => {
      const before = await active();
      await page
        .getByRole("list", { name: "Páginas" })
        .getByRole("button", { name: "Dois", exact: true })
        .click();
      await page.locator('[data-layer-id="alvo"]').click();
      await page
        .locator('[data-layer-id="outro"]')
        .click({ modifiers: ["Shift"] });
      await page.keyboard.press("Alt+KeyL");
      const url = await copiedUrl();
      expect(url).toBe(`${external.url}/w/${ws}?page=pg-dois&node=alvo,outro`);

      const tab = await open(url);
      await expect
        .poll(() => selectedIds(tab), POLL)
        .toEqual(["alvo", "outro"]);
      expect(await currentPage(tab)).toBe("Dois");
      await expect.poll(() => new URL(tab.url()).search).toBe("");
      const view = await tab.locator('[data-testid="viewport"]').boundingBox();
      const node = await tab
        .locator('[data-testid="viewport"] [data-paprika-id="alvo"]')
        .boundingBox();
      expect(node!.x).toBeGreaterThan(view!.x);
      expect(node!.x + node!.width).toBeLessThan(view!.x + view!.width);
      expect(await active()).toBe(before);
      await tab.close();
    });

    it("o menu do botão direito no canvas tem Copiar link com o atalho", async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      const box = (await page
        .locator('[data-testid="viewport"] [data-paprika-id="alvo"]')
        .boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
        button: "right",
      });
      const item = page.getByTestId("copy-link");
      expect(await item.getAttribute("aria-keyshortcuts")).toBe("Alt+L");
      await item.click();
      expect(await copiedUrl()).toBe(
        `${external.url}/w/${ws}?page=pg-dois&node=alvo`,
      );
    });

    it("o menu de uma página copia o link dela, que abre a página sem seleção", async () => {
      await page.locator('[data-page-id="pg-um"]').click({ button: "right" });
      await page.getByTestId("copy-page-link").click();
      const url = await copiedUrl();
      expect(url).toBe(`${external.url}/w/${ws}?page=pg-um`);
      const tab = await open(url);
      await tab.waitForSelector(
        '[data-testid="viewport"] [data-paprika-id="f-um"]',
        POLL,
      );
      expect(await currentPage(tab)).toBe("Um");
      expect(await selectedIds(tab)).toEqual([]);
      await tab.close();
    });

    it("um nó apagado abre a página dele e avisa", async () => {
      await call("delete_nodes", { ids: ["outro"] });
      const tab = await open(`${external.url}/w/${ws}?page=pg-dois&node=outro`);
      const warning = toast(tab, "Este elemento não existe mais");
      await warning.waitFor({ state: "visible", ...POLL });
      expect(await warning.innerText()).toContain(
        "Abrimos a página Dois, onde ele estava.",
      );
      expect(await currentPage(tab)).toBe("Dois");
      await tab.close();
    });

    it("um link do mesmo workspace colado num pino vira uma etiqueta que leva ao nó", async () => {
      const link = `${external.url}/w/${ws}?page=pg-dois&node=alvo`;
      const res = await fetch(`${external.url}/api/pins`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: ws,
          pageId: "pg-um",
          nodeId: "f-um",
          region: { x: 0, y: 0, width: 200, height: 120 },
          text: `Use o espaçamento de ${link} aqui`,
        }),
      });
      expect(res.ok).toBe(true);
      await page
        .getByRole("list", { name: "Páginas" })
        .getByRole("button", { name: "Um", exact: true })
        .click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+I");
      const panel = page.getByTestId("pins-panel");
      await panel.getByRole("button", { name: /Use o espaçamento de/ }).click();
      const chip = page
        .getByTestId("pin-card")
        .getByRole("button", { name: "Ir para Alvo" });
      await chip.click();
      await expect.poll(() => selectedIds(page), POLL).toEqual(["alvo"]);
      expect(await currentPage(page)).toBe("Dois");
    });
  },
);
