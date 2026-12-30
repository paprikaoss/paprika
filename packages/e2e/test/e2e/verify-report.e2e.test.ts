import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

const built = existsSync(webDist);

// Minimal valid 1x1 red RGBA PNG encoded as base64.
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

describe.skipIf(!built)("E2E: visual verification report on the canvas (PAP-A-153)", () => {
  let session: CanvasSession;
  const clients: Client[] = [];

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-verify-report-");
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, clients);
  });

  it("receives live reports over /ws, overlays diffs on frames, switches rounds, records a human decision, and clears cleanly", async () => {
    const { page, url } = session;

    // Idle state: no verification report UI is mounted.
    expect(await page.locator("[data-verify-header-pill]").count()).toBe(0);
    expect(await page.locator("[data-verify-overlay]").count()).toBe(0);
    expect(await page.locator("[data-verify-panel]").count()).toBe(0);
    expect(await page.locator("[data-verify-legend]").count()).toBe(0);

    const payload = {
      session: {
        schemaVersion: 1,
        maxRounds: 3,
        status: "needs_human",
        latestRound: 2,
        timestamp: "2026-12-14T20:04:00Z",
        rounds: [
          {
            schemaVersion: 1,
            round: 1,
            timestamp: "2026-12-14T20:01:00Z",
            ok: false,
            minSimilarity: 0.95,
            summary: { total: 2, passed: 1, failed: 1, cheating: 0, regressions: 0, contrastFailures: 0 },
            screens: [
              {
                screen: "login",
                mode: "light",
                frameId: "login",
                ok: false,
                similarity: 0.82,
                diffUrl: "blob:diff-r1-login",
                diff: {
                  width: 320,
                  height: 480,
                  compared: 153600,
                  masked: 0,
                  scored: 153600,
                  diffPixels: 27648,
                  antiAliased: 120,
                  sizeMismatch: 0,
                  similarity: 0.82,
                  maxDelta: 0.42,
                },
                failures: [{ kind: "score", code: "below_threshold", message: "82.0% < 95.0%" }],
              },
              {
                screen: "plano",
                mode: "light",
                frameId: "plano",
                ok: true,
                similarity: 0.985,
                diff: {
                  width: 320,
                  height: 480,
                  compared: 153600,
                  masked: 0,
                  scored: 153600,
                  diffPixels: 2304,
                  antiAliased: 40,
                  sizeMismatch: 0,
                  similarity: 0.985,
                  maxDelta: 0.14,
                },
              },
            ],
          },
          {
            schemaVersion: 1,
            round: 2,
            timestamp: "2026-12-14T20:03:00Z",
            ok: false,
            minSimilarity: 0.95,
            summary: { total: 2, passed: 1, failed: 1, cheating: 0, regressions: 0, contrastFailures: 1 },
            screens: [
              {
                screen: "login",
                mode: "light",
                frameId: "login",
                ok: false,
                similarity: 0.914,
                diffUrl: "blob:diff-r2-login",
                diff: {
                  width: 320,
                  height: 480,
                  compared: 153600,
                  masked: 0,
                  scored: 153600,
                  diffPixels: 13209,
                  antiAliased: 90,
                  sizeMismatch: 0,
                  similarity: 0.914,
                  maxDelta: 0.31,
                },
                contrast: [
                  {
                    nodeId: "login-sub",
                    label: "Subtítulo",
                    foreground: "#999999",
                    background: "#ffffff",
                    ratio: 2.8,
                    minRatio: 4.5,
                    largeText: false,
                    pass: false,
                  },
                ],
                failures: [{ kind: "score", code: "below_threshold", message: "91.4% < 95.0%" }],
              },
              {
                screen: "plano",
                mode: "light",
                frameId: "plano",
                ok: true,
                similarity: 0.982,
                diff: {
                  width: 320,
                  height: 480,
                  compared: 153600,
                  masked: 0,
                  scored: 153600,
                  diffPixels: 2764,
                  antiAliased: 45,
                  sizeMismatch: 0,
                  similarity: 0.982,
                  maxDelta: 0.12,
                },
              },
            ],
          },
        ],
      },
      blobs: {
        "diff-r1-login": TINY_PNG_BASE64,
        "diff-r2-login": TINY_PNG_BASE64,
      },
    };

    const res = await session.external.fetch("/api/verify/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(201);

    // Live /ws update surfaces the header pill, frame score badges, diff image, and legend bar without reload.
    const headerPill = page.locator("[data-verify-header-pill]");
    await headerPill.waitFor({ state: "visible" });
    await expect.poll(() => headerPill.textContent()).toContain("1/2");

    const loginBadge = page.locator('[data-verify-frame-badge="login"]');
    const planoBadge = page.locator('[data-verify-frame-badge="plano"]');
    await loginBadge.waitFor({ state: "visible" });
    await planoBadge.waitFor({ state: "visible" });
    expect(await loginBadge.textContent()).toContain("91.4%");
    expect(await planoBadge.textContent()).toContain("98.2%");

    // Failing frame shows its diff overlay PNG immediately and loads cleanly.
    const diffImg = page.locator('[data-verify-overlay-img="login"]');
    await diffImg.waitFor({ state: "visible" });
    await expect
      .poll(() => diffImg.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))
      .toBe(true);
    await page.locator("[data-verify-legend]").waitFor({ state: "visible" });

    // Toggling the per-frame overlay button hides and restores the diff image.
    // Pan slightly down so the frame's top badge clears the floating top toolbar cleanly.
    const vpBox = await page.locator('[data-testid="viewport"]').boundingBox();
    if (vpBox) {
      await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
      await page.mouse.wheel(0, -120);
    }
    const frameToggle = page.locator('[data-verify-frame-toggle="login"]');
    await frameToggle.click();
    await expect.poll(() => page.locator('[data-verify-overlay-img="login"]').count()).toBe(0);
    await frameToggle.click();
    await diffImg.waitFor({ state: "visible" });

    // Open the report panel from the header pill.
    await headerPill.click();
    const panel = page.locator("[data-verify-panel]");
    await panel.waitFor({ state: "visible" });

    // Switch to round 1 and verify the canvas badge updates to 82.0%, then back to round 2.
    await panel.locator('[data-verify-round="1"]').click();
    await expect.poll(() => loginBadge.textContent()).toContain("82.0%");
    await panel.locator('[data-verify-round="2"]').click();
    await expect.poll(() => loginBadge.textContent()).toContain("91.4%");

    // Submit a human decision and verify persistence across reload.
    const decisionBox = panel.locator("[data-verify-decision]");
    await decisionBox.waitFor({ state: "visible" });
    await decisionBox.getByRole("textbox").fill("Aprovado para este corte");
    await decisionBox.getByRole("button", { name: /Aprovar mesmo assim|Approve anyway/ }).click();

    const badge = panel.locator("[data-verify-decision-badge]");
    await badge.waitFor({ state: "visible" });
    expect(await badge.textContent()).toContain("Aprovado para este corte");

    // Reload and confirm persisted report + decision.
    await page.reload();
    await page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]');
    await headerPill.waitFor({ state: "visible" });
    await headerPill.click();
    await panel.waitFor({ state: "visible" });
    await badge.waitFor({ state: "visible" });
    expect(await badge.textContent()).toContain("Aprovado para este corte");

    // Clear the report and confirm everything unmounts cleanly.
    await panel.getByRole("button", { name: /Limpar relatório|Clear report/ }).click();
    await expect.poll(() => page.locator("[data-verify-header-pill]").count()).toBe(0);
    await expect.poll(() => page.locator("[data-verify-overlay]").count()).toBe(0);
    await expect.poll(() => page.locator("[data-verify-panel]").count()).toBe(0);
  }, 45_000);
});
