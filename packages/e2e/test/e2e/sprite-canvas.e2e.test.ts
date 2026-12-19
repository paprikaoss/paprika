import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { encodeCel } from "@paprika/core";
import {
  callTool,
  closeSeededCanvas,
  connectAgent,
  openSeededCanvas,
  repoRoot,
  webDist,
  type CanvasSession,
} from "./seededCanvas.js";

const wasmBuilt = existsSync(
  join(repoRoot, "apps/web/src/wasm/paprika_render.js"),
);
const POLL = { timeout: 15_000 };
const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const GREEN = [0, 255, 0];

function checker(): number[] {
  const px: number[] = [];
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) px.push(x < 2 ? 1 : 2);
  return px;
}

async function pixels(
  page: Page,
  points: [number, number][],
): Promise<number[][]> {
  const box = (await page
    .locator('[data-canvas-world] [data-paprika-id="hero"]')
    .boundingBox())!;
  const shot = await page.screenshot({
    clip: { x: box.x, y: box.y, width: box.width, height: box.height },
  });
  return page.evaluate(
    async ({ b64, pts }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return pts.map(([x, y]) =>
        Array.from(
          ctx
            .getImageData(
              Math.round(x * img.width),
              Math.round(y * img.height),
              1,
              1,
            )
            .data.slice(0, 3),
        ),
      );
    },
    { b64: shot.toString("base64"), pts: points },
  );
}

const near = (got: number[], want: number[]) =>
  got.every((v, i) => Math.abs(v - want[i]!) <= 8);

describe.skipIf(!existsSync(webDist))(
  "E2E: sprites on the canvas (PAP-A-112)",
  { timeout: 120_000 },
  () => {
    let session!: CanvasSession;
    let page: Page;
    let agent: Client;
    const clients: Client[] = [];
    const open = async (renderer: "dom" | "cpu") => {
      const { active } = (await (
        await session.external.fetch("/api/workspaces")
      ).json()) as { active: string };
      await page.goto(
        `${session.url}/w/${encodeURIComponent(active)}?renderer=${renderer}`,
      );
      await page.waitForSelector(
        '[data-canvas-world] [data-paprika-id="hero"]',
        { state: "attached" },
      );
      const box = (await page
        .locator('[data-canvas-world] [data-paprika-id="hero"]')
        .boundingBox())!;
      if (
        box.x < 0 ||
        box.y < 0 ||
        box.x + box.width > 1440 ||
        box.y + box.height > 900
      )
        throw new Error(`sprite off screen: ${JSON.stringify(box)}`);
    };
    const edges = async () =>
      pixels(page, [
        [0.45, 0.5],
        [0.55, 0.5],
        [0.2, 0.2],
        [0.8, 0.8],
      ]);

    beforeAll(async () => {
      session = await openSeededCanvas("paprika-sprite-canvas-");
      page = session.page;
      agent = await connectAgent(session.url, "e2e-sprite-canvas", clients);
      const doc = await session.external.doc();
      const login = doc.nodes["login"] as {
        x: number;
        y: number;
        width: number;
      };
      await callTool(agent, "apply_ops", {
        ops: [
          {
            op: "create",
            parentId: (doc.nodes["login"] as { parentId: string | null })
              .parentId,
            node: {
              type: "sprite",
              id: "hero",
              name: "Hero",
              x: login.x + login.width + 40,
              y: login.y,
              width: 128,
              height: 128,
              gridWidth: 4,
              gridHeight: 4,
              palette: [
                { color: "#00000000" },
                { color: "#ff0000" },
                { color: "#0000ff" },
                { color: "#00ff00" },
              ],
              children: [
                {
                  type: "sprite_layer",
                  id: "hero-l",
                  cels: {
                    "0": {
                      x: 0,
                      y: 0,
                      w: 4,
                      h: 4,
                      data: encodeCel(Uint8Array.from(checker()), 1),
                    },
                  },
                },
              ],
            },
          },
        ],
      });
    }, 60_000);

    afterAll(async () => {
      await closeSeededCanvas(session, clients);
    });

    it("the DOM draws the sprite with hard pixel edges and follows a paint stroke", async () => {
      await open("dom");
      await expect
        .poll(
          async () =>
            (await edges()).map((p, i) => near(p, [RED, BLUE, RED, BLUE][i]!)),
          POLL,
        )
        .toEqual([true, true, true, true]);
      expect(
        await page
          .locator('[data-paprika-id="hero"] [data-sprite-canvas]')
          .evaluate((el) => getComputedStyle(el).imageRendering),
      ).toBe("pixelated");
      await callTool(agent, "apply_ops", {
        ops: [
          {
            op: "paint",
            id: "hero-l",
            frame: 0,
            runs: [{ x: 3, y: 3, values: [3] }],
          },
        ],
      });
      await expect
        .poll(async () => near((await edges())[3]!, GREEN), POLL)
        .toBe(true);
      await page.screenshot({
        path: join(
          process.env.PAPRIKA_SHOTS ?? "/tmp",
          "sprite-canvas-dom.png",
        ),
      });
    });

    it.skipIf(!wasmBuilt)(
      "the WASM layer draws the same pixels and takes the sprite over from the DOM",
      async () => {
        await open("cpu");
        await page.waitForFunction(
          () =>
            ["cpu", "webgpu"].includes(
              document.querySelector<HTMLElement>('[data-testid="wasm-layer"]')
                ?.dataset.backend ?? "",
            ),
          undefined,
          { timeout: 60_000 },
        );
        await expect
          .poll(
            () =>
              page
                .locator("[data-canvas-world]")
                .getAttribute("data-wasm-active"),
            POLL,
          )
          .toBe("1");
        await expect
          .poll(
            () =>
              page
                .locator('[data-paprika-id="hero"] [data-sprite-canvas]')
                .evaluate((el) => getComputedStyle(el).opacity),
            POLL,
          )
          .toBe("0");
        await expect
          .poll(
            async () =>
              (await edges()).map((p, i) =>
                near(p, [RED, BLUE, RED, GREEN][i]!),
              ),
            POLL,
          )
          .toEqual([true, true, true, true]);
        await callTool(agent, "apply_ops", {
          ops: [
            {
              op: "paint",
              id: "hero-l",
              frame: 0,
              runs: [{ x: 0, y: 0, values: [3] }],
            },
          ],
        });
        await expect
          .poll(async () => near((await edges())[2]!, GREEN), POLL)
          .toBe(true);
        await page.screenshot({
          path: join(
            process.env.PAPRIKA_SHOTS ?? "/tmp",
            "sprite-canvas-wasm.png",
          ),
        });
      },
    );
  },
);
