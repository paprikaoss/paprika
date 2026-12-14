import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

// Hiding a side panel puts its resize separator on the edge of the window. Its hit area (`after:-inset-x-[0.5px]`)
// then sticks out by half a pixel, which used to give the document a horizontal scrollbar and, with classic
// scrollbars, a vertical one too (the shell is `h-dvh`). The editor must never scroll the document.

describe.skipIf(!existsSync(webDist))("E2E: hiding a side panel never scrolls the document", { timeout: 60_000 }, () => {
  let session!: CanvasSession;
  let page: Page;

  const overflow = () =>
    page.evaluate(() => {
      const root = document.documentElement;
      return { x: root.scrollWidth - root.clientWidth, y: root.scrollHeight - root.clientHeight };
    });
  const handle = (name: RegExp) => page.getByRole("button", { name });
  const toggle = async (name: RegExp, expanded: "true" | "false") => {
    await handle(name).click();
    await expect.poll(() => handle(name).getAttribute("aria-expanded")).toBe(expanded);
    await page.waitForTimeout(200);
  };

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-panel-overflow-");
    page = session.page;
  }, 120_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("keeps the document unscrolled with the properties panel hidden, alone and with the layers panel", async () => {
    expect(await overflow()).toEqual({ x: 0, y: 0 });
    await toggle(/painel de propriedades/, "false");
    expect(await overflow()).toEqual({ x: 0, y: 0 });
    await toggle(/painel de camadas/, "false");
    expect(await overflow()).toEqual({ x: 0, y: 0 });
    await toggle(/painel de camadas/, "true");
    await toggle(/painel de propriedades/, "true");
    expect(await overflow()).toEqual({ x: 0, y: 0 });
  });

  it("keeps the canvas as wide as the window once both panels are hidden", async () => {
    await toggle(/painel de propriedades/, "false");
    await toggle(/painel de camadas/, "false");
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    const box = (await page.getByTestId("viewport").boundingBox())!;
    expect(Math.abs(box.width - width)).toBeLessThan(3);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await toggle(/painel de camadas/, "true");
    await toggle(/painel de propriedades/, "true");
  });

  it("expands the right panel and never scrolls the document when opening or hiding the team tab", async () => {
    const teamPayload = {
      id: "ME",
      name: "laptop",
      fingerprint: "A3F9·B71C·44D2·0C1E",
      team: {
        id: "a3f9b71c44d2e5f6",
        name: "Paprika",
        members: [
          { key: "K1", name: "Leonardo", fingerprint: "A3F9·B71C", addedBy: "K1", addedByName: null, at: 1_700_000_000, founder: true, role: "admin", you: true, agents: [] },
        ],
        removed: [],
        invites: [],
        member: true,
        canRemove: true,
        canInvite: true,
        canChangeRoles: true,
        role: "admin",
      },
      peers: [],
      docs: [],
      rejected: 0,
      lastRejected: null,
    };
    await page.route("**/api/team", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(teamPayload) }));
    await page.reload();
    await page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]');
    const chip = page.getByRole("button", { name: /Paprika/ });
    await chip.waitFor();

    await toggle(/painel de propriedades/, "false");
    expect(await overflow()).toEqual({ x: 0, y: 0 });

    // Clicking the team chip expands the collapsed right panel and shows the team tab without scrolling the document.
    await chip.click();
    await expect.poll(() => handle(/painel de propriedades/).getAttribute("aria-expanded")).toBe("true");
    await page.getByTestId("team-panel").waitFor();
    expect(await overflow()).toEqual({ x: 0, y: 0 });

    // Hiding the right panel while the team tab (with its radio group) is mounted must still keep the document unscrolled.
    await toggle(/painel de propriedades/, "false");
    expect(await overflow()).toEqual({ x: 0, y: 0 });

    // Clicking the team chip again when already on the team tab still re-expands the right panel.
    await chip.click();
    await expect.poll(() => handle(/painel de propriedades/).getAttribute("aria-expanded")).toBe("true");
    expect(await overflow()).toEqual({ x: 0, y: 0 });
  });
});
