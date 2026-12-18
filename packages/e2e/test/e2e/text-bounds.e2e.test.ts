import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  callTool,
  closeSeededCanvas,
  connectAgent,
  openSeededCanvas,
  repoRoot,
  webDist,
  type CanvasSession,
} from "./seededCanvas.js";

const fixtureFontsDir = join(repoRoot, "server/internal/server/testdata/fonts");

type Box = { x: number; y: number; width: number; height: number };

const SAMPLES = [
  "Jogue um pouco de tempero",
  "AVAWAY Tolerance",
  "Throw in a little spice",
  "Creme, vermelho e verde de feira",
  "çãõéü ÀÉÎ ñ 1234567890",
  "#f7efe1 · 16px · Inter",
];

describe.skipIf(!existsSync(webDist))(
  "E2E: text boxes from the core match what Chromium lays out (ADR 0012)",
  () => {
    let session!: CanvasSession;
    let page: Page;
    let agent: Client;
    const clients: Client[] = [];

    beforeAll(async () => {
      session = await openSeededCanvas("paprika-text-bounds-", {
        env: { PAPRIKA_FONT_DIRS: fixtureFontsDir },
      });
      await fetch(`${session.url}/api/settings/fonts`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ webFonts: false }),
      });
      page = session.page;
      agent = await connectAgent(session.url, "e2e-text", clients);
    }, 60_000);

    afterAll(async () => {
      await closeSeededCanvas(session, clients);
    });

    const boundsOf = async (ids: string[]) => {
      const res = await callTool(agent, "get_bounds", { ids });
      return (
        JSON.parse(res.content.map((c) => c.text ?? "").join("")) as {
          boxes: Record<string, Box>;
        }
      ).boxes;
    };

    const domSizes = (ids: string[]) =>
      page.evaluate(async (list) => {
        await document.fonts.ready;
        const world = document.querySelector<HTMLElement>(
          "[data-canvas-world]",
        )!;
        const zoom = new DOMMatrix(getComputedStyle(world).transform).a || 1;
        const out: Record<string, { width: number; height: number }> = {};
        for (const id of list) {
          const el = document.querySelector<HTMLElement>(
            `[data-canvas-world] [data-paprika-id="${id}"]`,
          )!;
          const r = el.getBoundingClientRect();
          out[id] = { width: r.width / zoom, height: r.height / zoom };
        }
        return out;
      }, ids);

    const check = async (
      nodes: Record<string, unknown>[],
      tolerance: number,
    ) => {
      await callTool(agent, "create_nodes", { place: "none", nodes });
      const ids = nodes.map((n) => n.id as string);
      await expect
        .poll(() =>
          page
            .locator(`[data-canvas-world] [data-paprika-id="${ids.at(-1)}"]`)
            .count(),
        )
        .toBe(1);
      const want = await boundsOf(ids);
      const dom = await domSizes(ids);
      const misses: string[] = [];
      for (const id of ids) {
        const dw = Math.abs(dom[id]!.width - want[id]!.width);
        const dh = Math.abs(dom[id]!.height - want[id]!.height);
        if (dw > tolerance || dh > 0.5)
          misses.push(
            `${id}: dom ${dom[id]!.width.toFixed(2)}×${dom[id]!.height.toFixed(2)} core ${want[id]!.width}×${want[id]!.height}`,
          );
      }
      expect(misses).toEqual([]);
    };

    it("hug text in Inter at three weights, five sizes and letter spacing", async () => {
      const nodes: Record<string, unknown>[] = [];
      let y = 0;
      SAMPLES.forEach((text, i) => {
        for (const [weight, size, spacing] of [
          [400, 12, 0],
          [500, 16, 0],
          [600, 24, 0],
          [700, 40, 0],
          [400, 16, 2],
        ] as const) {
          nodes.push({
            type: "text",
            id: `th${i}-${weight}-${size}-${spacing}`,
            x: 0,
            y: (y += size * 2),
            text,
            fontFamily: "Inter",
            fontWeight: weight,
            fontSize: size,
            letterSpacing: spacing,
            lineHeight: 1.4,
          });
        }
      });
      await check(nodes, 0.5);
    });

    it("fixed-width text wraps at the same words, and a long word breaks inside", async () => {
      const nodes = [
        {
          type: "text",
          id: "tw-sentence",
          x: 800,
          y: 0,
          width: 180,
          text: "Jogue um pouco de tempero na interface e veja o resultado",
          fontSize: 16,
          fontWeight: 400,
          lineHeight: 1.4,
        },
        {
          type: "text",
          id: "tw-bold",
          x: 800,
          y: 200,
          width: 220,
          text: "Throw in a little spice and see what happens next",
          fontSize: 20,
          fontWeight: 700,
          lineHeight: 1.3,
        },
        {
          type: "text",
          id: "tw-long",
          x: 800,
          y: 400,
          width: 90,
          text: "Supercalifragilisticexpialidocious word",
          fontSize: 14,
          fontWeight: 600,
          lineHeight: 1.4,
        },
        {
          type: "text",
          id: "tw-lines",
          x: 800,
          y: 600,
          width: 260,
          text: "Primeira linha\nsegunda linha mais longa que a largura disponível do texto",
          fontSize: 15,
          fontWeight: 500,
          lineHeight: 1.5,
        },
      ];
      await check(nodes, 0.5);
    });

    it("hug and fixed-width text in non-Inter fonts match Chromium once the font loads (PAP-A-133)", async () => {
      // Load the exact same local TTF faces into Chromium that the Go server reads via PAPRIKA_FONT_DIRS.
      const loadFace = async (family: string, file: string, weight: string) => {
        const b64 = readFileSync(join(fixtureFontsDir, file)).toString("base64");
        await page.evaluate(
          async ({ family: f, weight: w, b64: data }) => {
            const bin = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            const face = new FontFace(f, bin.buffer, { weight: w, style: "normal" });
            await face.load();
            document.fonts.add(face);
          },
          { family, weight, b64 },
        );
      };
      await loadFace("Roboto", "Roboto-Regular.ttf", "400");
      await loadFace("Noto Serif", "NotoSerif-Bold.ttf", "700");

      const nodes = [
        {
          type: "text",
          id: "ni-roboto-narrow",
          x: 1600,
          y: 0,
          text: "iiiiiiiiii",
          fontFamily: "Roboto, sans-serif",
          fontSize: 16,
          fontWeight: 400,
          lineHeight: 1.4,
        },
        {
          type: "text",
          id: "ni-roboto-wide",
          x: 1600,
          y: 40,
          text: "WWWWWWWWWW",
          fontFamily: "Roboto, sans-serif",
          fontSize: 16,
          fontWeight: 400,
          lineHeight: 1.4,
        },
        {
          type: "text",
          id: "ni-roboto-sample",
          x: 1600,
          y: 80,
          text: "AVAWAY Tolerance · 16px · Roboto",
          fontFamily: "Roboto, sans-serif",
          fontSize: 16,
          fontWeight: 400,
          letterSpacing: 1,
          lineHeight: 1.4,
        },
        {
          type: "text",
          id: "ni-serif-hug",
          x: 1600,
          y: 120,
          text: "Editorial Headline in Noto Serif",
          fontFamily: "Noto Serif, serif",
          fontSize: 24,
          fontWeight: 700,
          lineHeight: 1.3,
        },
        {
          type: "text",
          id: "ni-serif-wrap",
          x: 1600,
          y: 180,
          width: 220,
          text: "Throw in a little spice and see how Noto Serif wraps across lines",
          fontFamily: "Noto Serif, serif",
          fontSize: 18,
          fontWeight: 700,
          lineHeight: 1.4,
        },
      ];
      await check(nodes, 1.5);
    });
  },
);
