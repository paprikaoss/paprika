import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  closeSeededCanvas,
  openSeededCanvas,
  repoRoot,
  webDist,
  type CanvasSession,
} from "./seededCanvas.js";

const POLL = { timeout: 15_000 };

type SpriteNode = {
  id: string;
  type: string;
  name: string;
  gridWidth: number;
  frames: unknown[];
  layerGroups?: { id: string; name: string }[];
  x: number;
  y: number;
};

describe.skipIf(!existsSync(webDist))(
  "E2E: importing an .aseprite file (PAP-A-115)",
  { timeout: 120_000 },
  () => {
    let session!: CanvasSession;

    beforeAll(async () => {
      session = await openSeededCanvas("paprika-sprite-import-");
    });

    afterAll(async () => {
      await closeSeededCanvas(session, []);
    });

    it("a dropped .aseprite file becomes a sprite at the drop point, with what the import left out in a warning", async () => {
      const page = session.page;
      const bytes = (
        await readFile(join(repoRoot, "packages/e2e/fixtures/knight.aseprite"))
      ).toString("base64");
      const viewport = page.locator('[data-testid="viewport"]');
      const box = (await viewport.boundingBox())!;
      const at = { x: box.x + box.width - 200, y: box.y + box.height - 200 };
      await viewport.evaluate(
        (el, { b64, at }) => {
          const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const transfer = new DataTransfer();
          transfer.items.add(new File([data], "Knight.aseprite"));
          for (const type of ["dragenter", "dragover", "drop"])
            el.dispatchEvent(
              new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: at.x,
                clientY: at.y,
                dataTransfer: transfer,
              }),
            );
        },
        { b64: bytes, at },
      );

      const sprite = async () =>
        Object.values((await session.external.doc()).nodes).find(
          (node) => (node as SpriteNode).type === "sprite",
        ) as SpriteNode | undefined;
      await expect
        .poll(async () => (await sprite())?.name, POLL)
        .toBe("Knight");
      const made = (await sprite())!;
      expect(made.gridWidth).toBe(4);
      expect(made.frames).toHaveLength(2);
      await expect
        .poll(() =>
          page
            .locator(`[data-canvas-world] [data-paprika-id="${made.id}"]`)
            .count(),
        )
        .toBe(1);
      const drawn = (await page
        .locator(`[data-canvas-world] [data-paprika-id="${made.id}"]`)
        .boundingBox())!;
      expect(Math.abs(drawn.x - at.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(drawn.y - at.y)).toBeLessThanOrEqual(2);
      expect(made.layerGroups).toHaveLength(1);
      expect(made.layerGroups?.[0]?.name).toBe("gear");
      await expect
        .poll(() => page.getByText(/Slices ignorados: 1/).count(), POLL)
        .toBeGreaterThan(0);
    });
  },
);
