import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  callTool,
  closeSeededCanvas,
  connectAgent,
  openSeededCanvas,
  repoRoot,
  revealLayer,
  webDist,
  type CanvasSession,
} from "./seededCanvas.js";

const wasmBuilt = existsSync(
  join(repoRoot, "apps/web/src/wasm/paprika_render.js"),
);
const POLL = { timeout: 10_000 };

describe.skipIf(!existsSync(webDist))(
  "E2E: alças mostram o que mudam antes do arrasto (PAP-A-121)",
  { timeout: 90_000 },
  () => {
    let session!: CanvasSession;
    let page: Page;
    const clients: Client[] = [];

    const open = async (renderer: "dom" | "cpu") => {
      const { active } = (await (
        await session.external.fetch("/api/workspaces")
      ).json()) as { active: string };
      await page.goto(
        `${session.url}/w/${encodeURIComponent(active)}?renderer=${renderer}`,
      );
      await page.waitForSelector(
        '[data-canvas-world] [data-paprika-id="h-row"]',
      );
      if (renderer === "cpu") {
        await page.waitForFunction(() =>
          ["cpu", "webgpu"].includes(
            document.querySelector<HTMLElement>('[data-testid="wasm-layer"]')
              ?.dataset.backend ?? "",
          ),
        );
      }
      await page.waitForTimeout(300);
    };
    const select = async (id: string) => {
      await revealLayer(page, id);
      await page.locator(`[data-layer-id="${id}"]`).click();
      await page
        .locator(`[data-selection-box="${id}"]`)
        .waitFor({ state: "attached" });
    };
    const center = async (selector: string) => {
      const b = (await page.locator(selector).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const cursorAt = (p: { x: number; y: number }) =>
      page.evaluate(
        ([x, y]) => getComputedStyle(document.elementFromPoint(x!, y!)!).cursor,
        [p.x, p.y],
      );
    const shot = (name: string) =>
      page.screenshot({
        path: join(process.env.PAPRIKA_SHOTS ?? "/tmp", name),
      });

    beforeAll(async () => {
      session = await openSeededCanvas("paprika-handle-hints-");
      page = session.page;
      const agent = await connectAgent(session.url, "e2e-hints", clients);
      const tile = (id: string) => ({
        type: "rect",
        id,
        name: id,
        width: 80,
        height: 60,
        fill: "#2a3150",
      });
      await callTool(agent, "create_nodes", {
        nodes: [
          {
            type: "frame",
            id: "h-row",
            name: "Linha",
            x: -1200,
            y: 0,
            width: 320,
            height: 140,
            fill: "#1e2336",
            layout: { mode: "row", gap: 20, padding: 16 },
            children: [tile("h-a"), tile("h-b")],
          },
        ],
      });
    }, 60_000);

    afterAll(async () => {
      await closeSeededCanvas(session, clients);
    });

    for (const renderer of ["dom", "cpu"] as const) {
      it.skipIf(renderer === "cpu" && !wasmBuilt)(
        `renderizador ${renderer}: padding, gap e canto dizem o que mudam`,
        async () => {
          await open(renderer);
          await select("h-row");

          const top = await center('[data-spacing="padding-top"]');
          expect(await cursorAt(top)).toBe("ns-resize");
          await page.mouse.move(top.x, top.y);
          await expect
            .poll(
              () => page.locator('[data-testid="spacing-hint"]').textContent(),
              POLL,
            )
            .toBe("Padding superior · 16");
          expect(
            await page.locator('[data-spacing-band="padding-top"]').count(),
          ).toBe(1);
          await shot(`handle-hint-padding-${renderer}.png`);

          const gap = await center('[data-spacing="gap-0"]');
          expect(await cursorAt(gap)).toBe("ew-resize");
          await page.mouse.move(gap.x, gap.y);
          await expect
            .poll(
              () => page.locator('[data-testid="spacing-hint"]').textContent(),
              POLL,
            )
            .toBe("Gap · 20");
          await page.mouse.down();
          await page.mouse.move(gap.x + 10, gap.y, { steps: 4 });
          await expect
            .poll(
              async () =>
                Number(
                  (
                    await page
                      .locator('[data-testid="spacing-hint"]')
                      .textContent()
                  )?.match(/^Gap · (\d+)$/)?.[1] ?? 0,
                ),
              POLL,
            )
            .toBeGreaterThan(20);
          await page.mouse.up();
          await page.keyboard.press("ControlOrMeta+z");

          const corner = await center(
            '[data-selection-handles] [data-handle="ne"]',
          );
          expect(await cursorAt(corner)).toBe("nesw-resize");
          await page.mouse.move(corner.x, corner.y);
          await expect
            .poll(
              () => page.locator('[data-testid="handle-hint"]').textContent(),
              POLL,
            )
            .toBe("Largura e altura · 320 × 140");
          expect(await page.locator('[data-handle-edge="ne"]').count()).toBe(2);
          await shot(`handle-hint-corner-${renderer}.png`);

          const knob = await center(
            "[data-selection-handles] [data-rotate-handle]",
          );
          await page.mouse.move(knob.x, knob.y);
          await expect
            .poll(
              () => page.locator('[data-testid="handle-hint"]').textContent(),
              POLL,
            )
            .toBe("Rotação · 0°");
          expect(await cursorAt(knob)).toMatch(/^url\(/);

          await page.mouse.move(knob.x - 400, knob.y - 300);
          await expect
            .poll(
              () => page.locator('[data-testid="handle-hint"]:visible').count(),
              POLL,
            )
            .toBe(0);
        },
      );
    }
  },
);
