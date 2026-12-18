/**
 * Team mode in the browser: two Go servers, each with its paprika-sync sidecar, talking over loopback (no relays). Everything a
 * person does goes through the app: create the team, invite, join with the link, share the workspace, edit the canvas. The Go
 * tests in server/internal/team cover the sync itself; this covers the app on top of it (team chip and panel, invite and join
 * dialogs, a peer's edit reaching the canvas over the WebSocket).
 *
 *   pnpm --filter @paprika/e2e test:team
 *
 * Needs the sidecar: `cargo build` in crates/sync (found in target/debug or target/release) or PAPRIKA_SYNC=<path>. Without it the
 * run fails instead of skipping, since CI runs it on purpose.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { authenticatePage, serverAuth, startServer, type ExternalServer } from "../harness.js";
import { pinLocale } from "../e2e/locale.js";
import { repoRoot, webDist } from "../e2e/seededCanvas.js";

const enabled = process.env.PAPRIKA_TEAM === "1";

function sidecar(): string {
  const env = process.env.PAPRIKA_SYNC;
  if (env) return env;
  for (const profile of ["release", "debug"]) {
    const p = join(repoRoot, "crates/sync/target", profile, "paprika-sync");
    if (existsSync(p)) return p;
  }
  throw new Error("paprika-sync not built: run `cargo build` in crates/sync, or set PAPRIKA_SYNC");
}

type Peer = { name: string; server: ExternalServer; page: Page; errors: string[] };

async function peer(browser: Browser, name: string, bin: string): Promise<Peer> {
  const server = await startServer({
    seed: join(repoRoot, "packages/e2e/fixtures/demo.paprika.json"),
    webRoot: webDist,
    env: { PAPRIKA_SYNC: bin },
    args: ["--team", "--team-name", name, "--team-no-relay", "--team-bind", "127.0.0.1:0"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await pinLocale(page, "pt-BR");
  await authenticatePage(page, server.url);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { name, server, page, errors };
}

async function activeId(base: string): Promise<string> {
  return ((await (await fetch(`${base}/api/workspaces`, { headers: serverAuth(base)?.authHeaders })).json()) as { active: string }).active;
}

describe.skipIf(!enabled)("E2E: team mode between two browsers", () => {
  let browser: Browser;
  let ana: Peer;
  let bruno: Peer;
  let docId: string;

  beforeAll(async () => {
    const bin = sidecar();
    browser = await launchBrowser();
    [ana, bruno] = await Promise.all([peer(browser, "Ana", bin), peer(browser, "Bruno", bin)]);
    docId = await activeId(ana.server.url);
    await ana.page.goto(`${ana.server.url}/w/${encodeURIComponent(docId)}`);
    await ana.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]');
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await Promise.all([ana?.server.stop(), bruno?.server.stop()]);
  });

  it("creates the team, invites, joins directly in Settings and shares the workspace", async () => {
    const a = ana.page;
    await a.goto(`${ana.server.url}/settings?section=team`);
    await a.getByTestId("team-create-card").waitFor({ timeout: 20_000 });
    await a.getByRole("textbox", { name: "Nome" }).fill("Estúdio Norte");
    await a.getByRole("button", { name: "Criar time" }).click();
    await a.getByRole("button", { name: "Convidar" }).click();
    const field = a.getByRole("textbox", { name: "Link de convite" });
    await expect.poll(() => field.inputValue(), { timeout: 20_000 }).toMatch(/^paprika:\/\/join\//);
    const link = await field.inputValue();
    await a.keyboard.press("Escape");

    const b = bruno.page;
    await b.goto(`${bruno.server.url}/settings?section=team`);
    const joinCard = b.getByTestId("team-join-card");
    await joinCard.waitFor({ timeout: 20_000 });
    await joinCard.getByRole("textbox", { name: "Link de convite" }).fill(link);
    await joinCard.getByTestId("invite-preview").waitFor({ timeout: 20_000 });
    await joinCard.getByRole("button", { name: "Entrar no time", exact: true }).click();
    await b
      .getByTestId("team-overview-card")
      .waitFor({ timeout: 30_000 })
      .catch(async (e: Error) => {
        throw new Error(`${e.message}\nalerts: ${(await b.getByRole("alert").allInnerTexts()).join(" | ")}\nserver: ${bruno.server.log().slice(-3000)}`);
      });

    const sharedRow = a.locator(`[data-shared-doc="${docId}"]`);
    await sharedRow.waitFor({ timeout: 20_000 });
    await sharedRow.getByRole("switch").click();
    await expect.poll(() => sharedRow.getByRole("switch").getAttribute("aria-checked"), { timeout: 30_000 }).toBe("true");

    await a.goto(`${ana.server.url}/w/${encodeURIComponent(docId)}`);
    await a.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 30_000 });
    await expect.poll(() => a.locator("header button", { hasText: /Estúdio Norte · 2 online/ }).count(), { timeout: 30_000 }).toBe(1);

    await expect
      .poll(async () => ((await (await bruno.server.fetch("/api/workspaces")).json()) as { workspaces: { id: string }[] }).workspaces.some((w) => w.id === docId), { timeout: 30_000 })
      .toBe(true);
    await b.goto(`${bruno.server.url}/w/${encodeURIComponent(docId)}`);
    await b.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 30_000 });
    await expect.poll(() => b.locator("header button", { hasText: /Estúdio Norte · 2 online/ }).count(), { timeout: 30_000 }).toBe(1);
  }, 120_000);

  it("an edit in one browser reaches the other one's canvas, both ways", async () => {
    const opacityOf = (page: Page) => page.locator('[data-testid="viewport"] [data-paprika-id="login"]').evaluate((el) => getComputedStyle(el).opacity);
    const setOpacity = async (page: Page, value: string) => {
      await page.locator('[data-layer-id="login"]').click();
      await expect.poll(() => page.getByLabel("Nome", { exact: true }).inputValue(), { timeout: 10_000 }).toBe("Login · mobile");
      const field = page.getByLabel("Opacidade", { exact: true });
      await field.selectText();
      await field.pressSequentially(value);
      await field.press("Enter");
    };
    await setOpacity(ana.page, "50");
    await expect.poll(() => opacityOf(bruno.page), { timeout: 30_000 }).toBe("0.5");
    await setOpacity(bruno.page, "80");
    await expect.poll(() => opacityOf(ana.page), { timeout: 30_000 }).toBe("0.8");
    expect(ana.errors).toEqual([]);
    expect(bruno.errors).toEqual([]);
  }, 90_000);

  it("chat messages sync both ways between two browsers in team mode (PAP-A-160)", async () => {
    // Ana opens chat, cites the login frame, and sends a message.
    await ana.page.locator("[data-chat-trigger]").click();
    const anaDock = ana.page.locator("[data-chat-dock]");
    await anaDock.waitFor({ state: "visible" });
    await ana.page.locator('[data-layer-id="login"]').click();
    await ana.page.locator("[data-chat-cite]").click();
    const anaInput = anaDock.getByRole("textbox");
    await anaInput.fill("Oi Bruno, revisa o login!");
    await anaInput.press("Enter");
    await expect.poll(() => anaDock.getByText("Oi Bruno, revisa o login!").count(), { timeout: 10_000 }).toBe(1);

    // Bruno opens chat and receives Ana's message live with its node citation chip.
    await bruno.page.locator("[data-chat-trigger]").click();
    const brunoDock = bruno.page.locator("[data-chat-dock]");
    await brunoDock.waitFor({ state: "visible" });
    await expect.poll(() => brunoDock.getByText("Oi Bruno, revisa o login!").count(), { timeout: 30_000 }).toBe(1);
    await expect.poll(() => brunoDock.locator('[data-chat-node-chip="login"]').count(), { timeout: 10_000 }).toBe(1);

    // Bruno replies and Ana receives it live.
    const brunoInput = brunoDock.getByRole("textbox");
    await brunoInput.fill("Feito, Ana! Olhando agora.");
    await brunoInput.press("Enter");
    await expect.poll(() => anaDock.getByText("Feito, Ana! Olhando agora.").count(), { timeout: 30_000 }).toBe(1);

    expect(ana.errors).toEqual([]);
    expect(bruno.errors).toEqual([]);
  }, 90_000);
});
