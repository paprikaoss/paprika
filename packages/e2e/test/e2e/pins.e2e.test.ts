import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { authenticatePage, repoRoot, startServer, waitFor, type ExternalServer } from "../harness.js";
import { pinLocale } from "./locale.js";
import { webDist as webRoot } from "./seededCanvas.js";
const NODE = '[data-paprika-id="plano"]';

type Pin = { id: string; n: number; nodeId?: string; region: { x: number; y: number; width: number; height: number }; text: string; status: string; reply?: string };

describe.skipIf(!existsSync(webRoot))("E2E: comentários (apontamentos)", () => {
  let server: ExternalServer;
  let browser: Browser;
  let page: Page;
  let session = "";

  const pins = async () => ((await (await server.fetch("/api/pins?status=all")).json()) as { pins: Pin[] }).pins;
  const mcp = async (method: string, params: unknown) => {
    const res = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...server.mcpHeaders,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    return (await res.json()) as { result: { structuredContent?: Record<string, unknown>; isError?: boolean } };
  };
  const tool = async (name: string, args: Record<string, unknown>) => (await mcp("tools/call", { name, arguments: args })).result;

  beforeAll(async () => {
    server = await startServer({ seed: join(repoRoot, "packages/e2e/fixtures/demo.paprika.json"), webRoot });
    await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pin-agent", version: "1" } });
    browser = await launchBrowser();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await pinLocale(page, "pt-BR");
    await authenticatePage(page, server.url);
    const { active } = (await (await server.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${server.url}/w/${encodeURIComponent(active)}`);
    await page.waitForSelector(NODE);
    await page.waitForTimeout(300);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.stop();
  });

  it("clique num elemento cria um apontamento preso a ele", async () => {
    const box = (await page.locator(NODE).boundingBox())!;
    await page.keyboard.press("i");
    await page.mouse.click(box.x + box.width / 2, box.y + 8);
    const composer = page.getByTestId("new-pin-form");
    await composer.waitFor();
    await expect(composer.textContent()).resolves.toContain("Alvo");
    await page.keyboard.type("Deixe este plano com cantos de 16px");
    await page.keyboard.press("Control+Enter");
    await page.getByTestId("pin-badge").waitFor();
    const [pin] = await pins();
    expect(pin).toMatchObject({ n: 1, nodeId: "plano", text: "Deixe este plano com cantos de 16px", status: "open" });
    await expect.poll(() => page.getByTestId("new-pin-form").count()).toBe(0);
  }, 20_000);

  it("arrastar marca uma área; Esc cancela sem salvar", async () => {
    const vp = (await page.getByTestId("viewport").boundingBox())!;
    const drag = async () => {
      await page.keyboard.press("i");
      await page.mouse.move(vp.x + 60, vp.y + 600);
      await page.mouse.down();
      await page.mouse.move(vp.x + 160, vp.y + 650, { steps: 6 });
      await page.mouse.move(vp.x + 260, vp.y + 700, { steps: 6 });
      await page.getByTestId("pin-drag").waitFor();
      await page.mouse.up();
      await page.getByTestId("new-pin-form").waitFor();
    };
    await drag();
    await page.keyboard.type("descartado");
    await page.keyboard.press("Escape");
    await expect.poll(() => page.getByTestId("new-pin-form").count()).toBe(0);
    expect(await pins()).toHaveLength(1);

    await drag();
    await page.keyboard.type("Troque esta área por uma ilustração");
    await page.getByTestId("new-pin-form").getByRole("button", { name: "Enviar" }).click();
    await waitFor(async () => (await pins()).length === 2);
    const area = (await pins()).find((p) => p.n === 2)!;
    expect(area.nodeId).toBeUndefined();
    expect(area.region.width).toBeGreaterThan(150);
    expect(area.region.height).toBeGreaterThan(80);
    await page.locator('[data-pin="2"]').waitFor({ state: "attached" });
  }, 20_000);

  it("o agente lista, pega e resolve; o canvas acompanha", async () => {
    const listed = await tool("list_pins", {});
    expect((listed.structuredContent!.pins as Pin[]).map((p) => p.n)).toEqual([1, 2]);
    const [first, second] = listed.structuredContent!.pins as Pin[];

    await tool("act_on_pin", { action: "claim", id: second!.id });
    await page.locator('[data-pin="2"][data-pin-status="claimed"]').waitFor({ state: "attached" });

    const done = await tool("act_on_pin", { action: "resolve", id: first!.id, text: "Cantos em 16px" });
    expect(done.isError).toBeFalsy();
    await page.locator('[data-pin="1"]').waitFor({ state: "detached" });
    await page.keyboard.press("Shift+I");
    const panel = page.getByTestId("pins-panel");
    await panel.waitFor();
    await panel.getByRole("radio", { name: /Resolvidos 1/ }).click();
    await panel.getByRole("button", { name: /Deixe este plano com cantos de 16px/ }).click();
    const card = page.getByTestId("pin-card");
    await card.waitFor();
    await expect(card.textContent()).resolves.toContain("Cantos em 16px");

    await card.getByRole("button", { name: "Reabrir" }).click();
    await page.locator('[data-pin="1"][data-pin-status="open"]').waitFor({ state: "attached" });
    expect((await pins()).find((p) => p.n === 1)?.status).toBe("open");
  }, 20_000);

  it("um comentário só como nota fica em Para mim e não vira tarefa para o agente", async () => {
    const box = (await page.locator(NODE).boundingBox())!;
    await page.locator('[aria-label^="Comentar"]').first().click();
    await page.mouse.click(box.x + box.width / 2, box.y + 8);
    const composer = page.getByTestId("new-pin-form");
    await composer.waitFor();
    await composer.getByRole("textbox").fill("Revisar o texto depois");
    await composer.getByRole("combobox", { name: "Para" }).click();
    await page.getByRole("option", { name: "Só uma nota" }).click();
    await composer.getByRole("button", { name: "Enviar" }).click();
    await waitFor(async () => (await pins()).some((p) => p.text === "Revisar o texto depois"));
    const note = (await pins()).find((p) => p.text === "Revisar o texto depois")!;
    expect(note).toMatchObject({ to: "people", status: "open" });
    const listed = await tool("list_pins", {});
    expect((listed.structuredContent!.pins as Pin[]).map((p) => p.id)).not.toContain(note.id);
    const claim = await tool("act_on_pin", { action: "claim", id: note.id });
    expect(claim.isError).toBe(true);
    const chip = page.getByRole("button", { name: "Mostrar 1 comentário para você" });
    await chip.waitFor();
    const panel = page.getByTestId("pins-panel");
    if (!(await panel.isVisible())) await chip.click();
    await panel.getByRole("radio", { name: /Para mim 1/ }).click();
    await panel.getByRole("radio", { name: /Abertos/ }).click();
    await panel.getByRole("button", { name: /Revisar o texto depois/ }).waitFor();
    await expect(panel.getByRole("button", { name: /Deixe este plano/ }).count()).resolves.toBe(0);
  }, 30_000);

  it("compositor de comentários: contador sem sobreposição, alça de redimensionamento e referências externas (PAP-A-218)", async () => {
    const box = (await page.locator(NODE).boundingBox())!;
    await page.locator('[aria-label^="Comentar"]').first().click();
    await page.mouse.click(box.x + box.width / 2, box.y + 8);
    const composer = page.getByTestId("new-pin-form");
    await composer.waitFor();

    // 1. Dedicated quiet footer strip below the scrolling textarea (zero overlap)
    const textarea = composer.getByRole("textbox");
    const footer = composer.locator('[data-slot="textarea-footer"]');
    const longText = Array.from({ length: 12 }, (_, i) => `Linha ${i + 1} do prompt detalhado para o agente.`).join("\n");
    await textarea.fill(longText);
    const taBox = (await textarea.boundingBox())!;
    const footerBox = (await footer.boundingBox())!;
    expect(footerBox.y).toBeGreaterThanOrEqual(taBox.y + taBox.height - 1);
    await expect(footer.textContent()).resolves.toContain(`${longText.length}/2000`);

    // 2. Vertical resize handle grows up to capped max height without overflowing viewport
    const handle = composer.getByTestId("textarea-resize-handle");
    await handle.focus();
    await page.keyboard.press("End");
    const grownBox = (await textarea.boundingBox())!;
    expect(grownBox.height).toBeGreaterThan(taBox.height);
    expect(grownBox.height).toBeLessThanOrEqual(282);

    // 3. Attach image and labeled link reference, submit, and verify in PinCard & MCP
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await composer.getByTestId("pin-ref-file-input").setInputFiles({
      name: "ref-layout.png",
      mimeType: "image/png",
      buffer: png,
    });
    await composer.locator('[data-ref-item="image"]').waitFor();

    await composer.getByRole("button", { name: "Link" }).click();
    await composer.getByRole("textbox", { name: "URL de referência" }).fill("https://stripe.com/pricing");
    await composer.getByRole("textbox", { name: "Rótulo (opcional)" }).fill("Tabela Stripe");
    await composer.getByRole("button", { name: "Adicionar" }).click();
    await composer.locator('[data-ref-item="link"]').waitFor();

    await composer.getByRole("button", { name: "Enviar" }).click();
    await waitFor(async () => (await pins()).some((p) => p.text.startsWith("Linha 1 do prompt")));

    // Open PinCard and verify both image thumbnail and external link render
    const panel = page.getByTestId("pins-panel");
    if (!(await panel.isVisible())) await page.keyboard.press("Shift+I");
    await panel.waitFor();
    await panel.getByRole("radio", { name: /Todos/ }).first().click();
    await panel.getByRole("button", { name: /Linha 1 do prompt/ }).click();
    const card = page.getByTestId("pin-card");
    await card.waitFor();
    const refs = card.getByTestId("pin-card-references");
    await refs.waitFor();
    await expect(refs.textContent()).resolves.toContain("ref-layout.png");
    await expect(refs.textContent()).resolves.toContain("Tabela Stripe");
    const imgLoaded = await refs.locator("img").evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0);
    expect(imgLoaded).toBe(true);
    await expect(refs.getByRole("link", { name: "Abrir Tabela Stripe" }).getAttribute("href")).resolves.toBe("https://stripe.com/pricing");
  }, 30_000);
});
