import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { pinLocale } from "./locale.js";
import { authenticateContext, startServer, type ExternalServer } from "../harness.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");

type Sample = { at: number; vt: string; pattern: boolean; route: string };

/**
 * Overview → canvas (design "App · nova interface", "2 · Editor", "Transição da home para o canvas"): records, from the
 * click, which view transition is in flight (`data-view-transition`), whether the brand pattern is up and which route
 * is in the DOM. The server's messages can be held back to make the document slow. For `view`, the test stubs
 * `navigator.gpu` because headless Chromium without a GPU resolves to `simple`; for `simple`, it simulates software rendering.
 */
describe.skipIf(!existsSync(webRoot))("E2E: transição do overview para o canvas", () => {
  let external: ExternalServer;
  let browser: Browser;

  const workspace = async (name: string) =>
    ((await (await external.fetch("/api/workspaces", { method: "POST", headers: { "content-type": "application/json", origin: external.url }, body: JSON.stringify({ name }) })).json()) as { workspace: { id: string } }).workspace.id;

  async function open(id: string, { delay = 0, reducedMotion = false, transition = "view" } = {}): Promise<{ page: Page; samples: Sample[] }> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: reducedMotion ? "reduce" : "no-preference" });
    await authenticateContext(context, external.url);
    const page = await context.newPage();
    if (transition === "view") {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
      });
    } else {
      await page.addInitScript(() => {
        (window as unknown as { __PAPRIKA_DESKTOP_CHROME__?: { softwareRendering: boolean } }).__PAPRIKA_DESKTOP_CHROME__ = { softwareRendering: true };
      });
    }
    await pinLocale(page, "pt-BR");
    const held = { ms: 0 };
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        if (held.ms) setTimeout(() => ws.send(message), held.ms);
        else ws.send(message);
      });
    });
    await page.goto(`${external.url}/`);
    await page.locator(`[data-workspace-id="${id}"]`).waitFor();
    await page.evaluate(() => {
      const w = window as unknown as { __samples: Sample[]; __t0: number };
      w.__samples = [];
      w.__t0 = performance.now();
      const sample = () => {
        const route = document.querySelector("[data-workspace-route]")?.getAttribute("data-workspace-route") ?? "overview";
        const next = { at: Math.round(performance.now() - w.__t0), vt: document.documentElement.dataset.viewTransition ?? "-", pattern: !!document.querySelector(".brand-pattern"), route };
        const last = w.__samples.at(-1);
        if (!last || last.vt !== next.vt || last.pattern !== next.pattern || last.route !== next.route) w.__samples.push(next);
      };
      new MutationObserver(sample).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-view-transition"] });
    });
    held.ms = delay;
    await page.evaluate(() => {
      (window as unknown as { __t0: number }).__t0 = performance.now();
    });
    await page.locator(`[data-workspace-id="${id}"]`).click({ position: { x: 60, y: 60 } });
    await page.waitForURL(`**/w/${id}`, { timeout: 15_000 });
    await page.locator('[data-workspace-route="editor"]').waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => !document.documentElement.dataset.viewTransition, null, { timeout: 5_000 });
    const samples = await page.evaluate(() => (window as unknown as { __samples: Sample[] }).__samples);
    return { page, samples };
  }

  beforeAll(async () => {
    external = await startServer({ webRoot });
    browser = await launchBrowser();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await external?.stop();
  });

  it("documento rápido: o card vira o canvas e o padrão nem aparece", async () => {
    const id = await workspace("Rápido");
    const { page, samples } = await open(id);
    expect(samples.some((s) => s.pattern)).toBe(false);
    expect(samples.some((s) => s.vt === "open-card")).toBe(true);
    await page.context().close();
  }, 30_000);

  it("documento lento: o padrão cobre a tela, fica no mínimo um ciclo e sai revelando o canvas", async () => {
    const id = await workspace("Lento");
    const { page, samples } = await open(id, { delay: 1200 });
    const shown = samples.find((s) => s.pattern);
    const reveal = samples.find((s) => s.vt === "open-reveal");
    expect(shown?.at).toBeGreaterThanOrEqual(250);
    expect(reveal).toBeDefined();
    expect((reveal?.at ?? 0) - (shown?.at ?? 0)).toBeGreaterThanOrEqual(850);
    expect(samples.some((s) => s.vt === "open-card")).toBe(false);
    await page.context().close();
  }, 30_000);

  it("prefers-reduced-motion: só um fade, sem padrão", async () => {
    const id = await workspace("Sem movimento");
    const { page, samples } = await open(id, { delay: 1200, reducedMotion: true });
    expect(samples.some((s) => s.pattern)).toBe(false);
    expect(samples.some((s) => s.vt === "open-fade")).toBe(true);
    await page.context().close();
  }, 30_000);

  it("modo simple, documento rápido: abre sem view transition e sem padrão", async () => {
    const id = await workspace("Simples rápido");
    const { page, samples } = await open(id, { transition: "simple" });
    expect(samples.some((s) => s.vt !== "-")).toBe(false);
    expect(samples.some((s) => s.pattern)).toBe(false);
    expect(samples.at(-1)?.route).toBe("editor");
    await page.context().close();
  }, 30_000);

  it("modo simple, documento lento: o padrão cobre a espera e a rota o substitui, sem view transition", async () => {
    const id = await workspace("Simples lento");
    const { page, samples } = await open(id, { delay: 1200, transition: "simple" });
    const shown = samples.find((s) => s.pattern);
    const editor = samples.find((s) => s.route === "editor");
    expect(shown?.at).toBeGreaterThanOrEqual(250);
    expect((editor?.at ?? 0) - (shown?.at ?? 0)).toBeGreaterThanOrEqual(850);
    expect(samples.some((s) => s.vt !== "-")).toBe(false);
    await page.context().close();
  }, 30_000);
});
