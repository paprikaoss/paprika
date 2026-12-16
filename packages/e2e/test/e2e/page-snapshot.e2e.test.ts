import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { pinLocale } from "./locale.js";
import { seedTwoPages, type WorkspaceCall } from "./two-pages.js";
import { startServer, type ExternalServer } from "../harness.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");
const POLL = { timeout: 10_000 };

type Frame = { type: string; doc?: { id: string; nodes: Record<string, unknown> }; partial?: { loaded: string[] }; nodes?: Record<string, unknown>; pageId?: string };

describe.skipIf(!existsSync(webRoot))("E2E: abrir o workspace por página (ADR 0008)", () => {
  let external: ExternalServer;
  let browser: Browser;
  let agent: Client;
  let ws: string;

  let call: WorkspaceCall;

  beforeAll(async () => {
    external = await startServer({ webRoot });
    browser = await launchBrowser();
    agent = new Client({ name: "pages-agent", version: "0" });
    await agent.connect(new StreamableHTTPClientTransport(new URL(`${external.url}/mcp`)));
    ({ id: ws, call } = await seedTwoPages(agent, "Páginas"));
  }, 60_000);

  afterAll(async () => {
    await agent?.close();
    await browser?.close();
    await external?.stop();
  });

  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await pinLocale(page, "pt-BR");
    const frames: Frame[] = [];
    const sent: Record<string, unknown>[] = [];
    page.on("websocket", (socket) => {
      socket.on("framereceived", ({ payload }) => {
        if (typeof payload === "string" && /^\{"type":"(doc|nodes)"/.test(payload)) frames.push(JSON.parse(payload) as Frame);
      });
      socket.on("framesent", ({ payload }) => {
        if (typeof payload === "string") sent.push(JSON.parse(payload) as Record<string, unknown>);
      });
    });
    await page.goto(`${external.url}/w/${ws}`);
    return { page, frames, sent };
  };
  const pageButton = (page: Page, name: string) => page.getByRole("list", { name: "Páginas" }).getByRole("button", { name, exact: true });

  it("o primeiro load leva só a página aberta e as outras chegam ao abrir", async () => {
    const { page, frames, sent } = await open();
    await page.waitForSelector('[data-paprika-id="f-um"]', POLL);
    expect(sent.find((m) => m.type === "hello")).toMatchObject({ pages: true });
    // The server may first send the active workspace (its short wait before a view): the snapshot that counts is this workspace's.
    const snapshot = frames.find((f) => f.type === "doc" && f.partial && f.doc?.id === ws);
    expect(snapshot?.partial?.loaded).toEqual(["pg-um"]);
    expect(snapshot?.doc?.nodes["f-dois"]).toBeUndefined();
    expect(snapshot?.doc?.nodes["pg-dois"]).toBeDefined();

    await pageButton(page, "Dois").click();
    await page.waitForSelector('[data-paprika-id="f-dois"]', POLL);
    expect(frames.find((f) => f.type === "nodes")).toMatchObject({ pageId: "pg-dois" });
    expect(await page.getByRole("status", { name: /Carregando a página/ }).count()).toBe(0);
    await page.context().close();
  });

  it("uma edição de agente numa página não carregada aparece quando a página é aberta", async () => {
    const { page } = await open();
    await page.waitForSelector('[data-paprika-id="f-um"]', POLL);
    await call("update_nodes", { updates: [{ id: "f-dois", props: { name: "Frame dois editado", fill: "#00aa55" } }] });
    await call("create_nodes", { parentId: "pg-dois", nodes: [{ type: "rect", id: "r-novo", x: 260, width: 80, height: 80, fill: "#3366ff" }] });
    expect(await page.locator('[data-paprika-id="r-novo"]').count()).toBe(0);
    await pageButton(page, "Dois").click();
    await page.waitForSelector('[data-paprika-id="r-novo"]', POLL);
    await expect.poll(() => page.locator('[data-paprika-id="f-dois"]').evaluate((el) => getComputedStyle(el).backgroundColor), POLL).toBe("rgb(0, 170, 85)");

    await call("update_nodes", { updates: [{ id: "r-novo", props: { fill: "#ff0000" } }] });
    await expect.poll(() => page.locator('[data-paprika-id="r-novo"]').evaluate((el) => getComputedStyle(el).backgroundColor), POLL).toBe("rgb(255, 0, 0)");

    await pageButton(page, "Um").click();
    await page.waitForSelector('[data-paprika-id="f-um"]', POLL);
    await page.context().close();
  });
});
