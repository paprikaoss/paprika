import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser } from "playwright";
import { launchBrowser } from "../browser.js";
import { startServer, type ExternalServer } from "../harness.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");
const TOKEN = "e2e-access-token";

describe.skipIf(!existsSync(webRoot))("E2E: credencial de acesso no app (PAP-A-178)", { timeout: 60_000 }, () => {
  let external: ExternalServer;
  let browser: Browser;
  const bearer = { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

  beforeAll(async () => {
    external = await startServer({ webRoot, env: { PAPRIKA_TOKEN: TOKEN } });
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser?.close();
    await external?.stop();
  });

  it("o link com ?token= abre o canvas, o WebSocket segue com o cookie e o token sai da URL", async () => {
    const { active } = (await (await fetch(`${external.url}/api/workspaces`, { headers: bearer })).json()) as { active: string };
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${external.url}/w/${active}?token=${TOKEN}`);
    await page.locator('[data-testid="viewport"]').waitFor({ state: "visible" });
    expect(page.url()).not.toContain(TOKEN);
    const cookies = await context.cookies();
    const access = cookies.find((c) => c.name === "paprika_access");
    expect(access?.httpOnly).toBe(true);
    expect(access?.value).not.toContain(TOKEN);
    const res = await fetch(`${external.url}/api/ops`, {
      method: "POST",
      headers: bearer,
      body: JSON.stringify({ ops: [{ op: "create", node: { type: "rect", id: "acesso", name: "Acesso", x: 40, y: 40, width: 80, height: 60, fill: "#e4572e" } }], label: "e2e" }),
    });
    expect(res.status).toBe(200);
    await page.locator('[data-paprika-id="acesso"]').waitFor({ state: "attached", timeout: 10_000 });
    await context.close();
  });

  it("outro navegador sem o cookie recebe 401 e não vê o app", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const response = await page.goto(`${external.url}/`);
    expect(response?.status()).toBe(401);
    expect(await page.locator("body").innerText()).toContain("?token=");
    await context.close();
  });
});
