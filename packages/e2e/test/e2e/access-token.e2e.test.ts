import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser } from "playwright";
import { launchBrowser } from "../browser.js";
import { E2E_OWNER_PASSWORD, startServer, type ExternalServer } from "../harness.js";
import { pinLocale } from "./locale.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");

describe.skipIf(!existsSync(webRoot))("E2E: login e sessão do dono no app (v2.0)", { timeout: 60_000 }, () => {
  let external: ExternalServer;
  let browser: Browser;

  beforeAll(async () => {
    external = await startServer({ webRoot });
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser?.close();
    await external?.stop();
  });

  it("navegador sem sessão vê a tela de entrada e destrava com a senha do dono", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await pinLocale(page, "pt-BR");
    await page.goto(`${external.url}/`);
    const passwordInput = page.getByLabel("Senha", { exact: true });
    await passwordInput.waitFor({ state: "visible" });
    expect(await page.locator('[data-testid="viewport"]').count()).toBe(0);
    await passwordInput.fill(E2E_OWNER_PASSWORD);
    await page.getByRole("button", { name: /^(Entrar|Destravar)$/ }).click();
    await page.getByRole("button", { name: /Novo workspace/ }).waitFor({ state: "visible", timeout: 15_000 });
    const cookies = await context.cookies();
    const session = cookies.find((c) => c.name === "paprika_session");
    expect(session?.httpOnly).toBe(true);
    expect(session?.value).not.toContain(E2E_OWNER_PASSWORD);
    const { active } = (await (await external.fetch("/api/workspaces")).json()) as { active: string };
    await page.goto(`${external.url}/w/${active}`);
    await page.locator('[data-testid="viewport"]').waitFor({ state: "visible" });
    const res = await external.fetch("/api/ops", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ops: [{ op: "create", node: { type: "rect", id: "acesso", name: "Acesso", x: 40, y: 40, width: 80, height: 60, fill: "#e4572e" } }], label: "e2e" }),
    });
    expect(res.status).toBe(200);
    await page.locator('[data-paprika-id="acesso"]').waitFor({ state: "attached", timeout: 10_000 });
    await context.close();
  });

  it("outro navegador sem sessão não acessa a API e recebe 401", async () => {
    expect((await fetch(`${external.url}/api/document`)).status).toBe(401);
    expect((await fetch(`${external.url}/api/workspaces`)).status).toBe(401);
  });
});
