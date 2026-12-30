// BDD steps for the pixel/sprite editor (qa/features/sprites-animation.feature).
// Selectors and flows follow the repository e2e specs (sprite-edit.e2e.test.ts,
// sprite-canvas.e2e.test.ts) and the contracts in server/contract/mcp.json —
// nothing is invented here. Pixel reading via get_pixels: in indexed layers the
// symbol for each palette index is fixed (legendAlphabet in server/internal/server/
// sprite_pixels.go: index 1 -> "1", index 2 -> "2"; transparent -> ".").
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { pressMod } from "./editor-common.js";
import { ensureAgent, nodeById, seededCanvasModule } from "./editor-common.js";

/** Grid size of the "Hero" sprite in these scenarios (create_sprite gridWidth/gridHeight 4). */
const GRID = 4;

/** Maps English feature labels to the pt-BR UI/ARIA labels rendered by the app. */
const UI_BUTTON_LABELS = new Map<string, string>([
  ["Done", "Concluir"],
  ["Unlink and paint", "Separar e pintar"],
  ["Lock Base", "Travar Base"],
  ["Hide Base", "Ocultar Base"],
]);

const PALETTE_COLOR_LABELS = new Map<string, string>([
  ["Color 1", "Cor 1"],
  ["Color 2", "Cor 2"],
]);

const DIALOG_TEXTS = new Map<string, string>([
  ["This cel repeats frame 1", "Este cel repete o frame 1"],
]);

const CEL_LABELS = new Map<string, string>([
  ["Base, frame 1", "Base, frame 1"],
  ["Base, frame 2, repeats frame 1", "Base, frame 2, repete o frame 1"],
]);

async function callToolText(world: PaprikaWorld, tool: string, args: Record<string, unknown>): Promise<string> {
  const { callTool } = await seededCanvasModule();
  const client = await ensureAgent(world);
  const result = await callTool(client, tool, args);
  const blocks: ReadonlyArray<{ type?: string; text?: string }> = result.content;
  return blocks.find((c) => c.type === "text")?.text ?? "";
}

/** Poll until the assertion passes (the document syncs after MCP calls). */
async function pollUntil(fn: () => Promise<void>, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      await fn();
      return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw lastErr;
}

/** Grid cell (cx, cy) in screen coordinates (fraction of the sprite bounding box). */
async function cellPoint(world: PaprikaWorld, cx: number, cy: number) {
  const box = await world.page
    .locator(`[data-canvas-world] [data-paprika-id="${world.data.spriteId}"]`)
    .boundingBox();
  assert.ok(box, "sprite has no bounding box on the canvas");
  return {
    x: box.x + ((cx + 0.5) * box.width) / GRID,
    y: box.y + ((cy + 0.5) * box.height) / GRID,
  };
}

/** Row `row` of `frame` via get_pixels on the layer (4x1 region). */
async function frameRow(world: PaprikaWorld, frame: number, row: number): Promise<string> {
  const { callTool } = await seededCanvasModule();
  const client = await ensureAgent(world);
  const result = (await callTool(client, "get_pixels", {
    id: world.data.spriteLayerId,
    frame,
    region: { x: 0, y: row, w: GRID, h: 1 },
  })) as {
    structuredContent?: { rows?: string[] };
    content?: ReadonlyArray<{ type?: string; text?: string }>;
  };
  // get_pixels returns structuredContent (JSON) + a human-readable text block
  // ("layer <id>, frame ..., region ..." + rows); JSON is the primary source.
  const rows = result.structuredContent?.rows;
  if (rows?.length) return rows[0] ?? "";
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  const body = text.split("\n").slice(1); // skip "layer ..., frame ..." header
  const line = body[0] ?? "";
  assert.ok(line, `get_pixels did not return rows: ${text}`);
  return line;
}

// ---------------------------------------------------------------- Given

Given(
  'the sprite "Hero" exists with a 4x4 grid, 2 frames, and layer "Base"',
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as {
      nodes: Record<string, { x: number; y: number; width: number }>;
    };
    const login = doc.nodes["login"];
    assert.ok(login, 'the demo fixture is missing the "login" node to position the sprite');
    const text = await callToolText(this, "create_sprite", {
      name: "Hero",
      gridWidth: GRID,
      gridHeight: GRID,
      colorMode: "indexed",
      palette: ["#00000000", "#ff0000", "#0000ff"],
      frames: 2,
      duration: 100,
      layers: ["Base"],
      // Same placement verified in sprite-edit.e2e.test.ts.
      x: Math.round(login.x + login.width + 40),
      y: Math.round(login.y + 320),
    });
    const parsed = JSON.parse(text) as { spriteId?: string; layerIds?: string[] };
    this.data.spriteId = parsed.spriteId ?? "";
    this.data.spriteLayerId = parsed.layerIds?.[0] ?? "";
    assert.ok(
      this.data.spriteId && this.data.spriteLayerId,
      `create_sprite did not return spriteId/layerIds: ${text}`,
    );
    await this.page.waitForSelector(`[data-paprika-id="${this.data.spriteId}"]`, {
      state: "visible",
      timeout: 15_000,
    });
  },
);

Given(
  "frame {int} has a red pixel at \\({int}, {int}\\)",
  async function (this: PaprikaWorld, frame: number, x: number, y: number) {
    await callToolText(this, "paint_pixels", {
      id: this.data.spriteLayerId,
      frame,
      rows: ["r"],
      legend: { r: "#ff0000" },
      x,
      y,
    });
  },
);

Given(
  "frame 1 repeats frame 0",
  async function (this: PaprikaWorld) {
    // Link frame 1's cel to frame 0 (format from sprite-edit.e2e.test.ts).
    await callToolText(this, "apply_ops", {
      ops: [{ op: "paint", id: this.data.spriteLayerId, frame: 1, cel: { link: 0 } }],
    });
  },
);

Given(
  "the document node count was recorded",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    this.data.nodeCount = Object.keys(doc.nodes ?? {}).length;
  },
);

// ---------------------------------------------------------------- When

When(
  'the agent double-clicks the sprite "Hero"',
  async function (this: PaprikaWorld) {
    // Single click selects/focuses; double-click enters pixel mode
    // (use-pixel-edit.ts; flow verified in the sprite e2e suite).
    const loc = this.page.locator(
      `[data-canvas-world] [data-paprika-id="${this.data.spriteId}"]`,
    );
    await loc.click();
    await loc.dblclick();
    await this.page.getByTestId("pixel-edit").waitFor({ state: "visible", timeout: 10_000 });
  },
);

When(
  "the agent paints a stroke from cell \\({int}, {int}\\) to cell \\({int}, {int}\\)",
  async function (this: PaprikaWorld, x0: number, y0: number, x1: number, y1: number) {
    const a = await cellPoint(this, x0, y0);
    const b = await cellPoint(this, x1, y1);
    await this.page.mouse.move(a.x, a.y);
    await this.page.mouse.down();
    await this.page.mouse.move(b.x, b.y, {
      steps: Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 4,
    });
    await this.page.mouse.up();
  },
);

When(
  "the agent clicks cell \\({int}, {int}\\)",
  async function (this: PaprikaWorld, cx: number, cy: number) {
    const p = await cellPoint(this, cx, cy);
    await this.page.mouse.click(p.x, p.y);
  },
);

When(
  "the agent presses the {string} key and clicks cell \\({int}, {int}\\)",
  async function (this: PaprikaWorld, key: string, cx: number, cy: number) {
    await this.page.keyboard.press(key);
    const p = await cellPoint(this, cx, cy);
    await this.page.mouse.click(p.x, p.y);
  },
);

When(
  "the agent presses the {string} key",
  async function (this: PaprikaWorld, key: string) {
    if (key.startsWith("Control+")) {
      await pressMod(this.page, key.slice("Control+".length));
    } else {
      await this.page.keyboard.press(key);
    }
  },
);

When(
  "the agent clicks {string}",
  async function (this: PaprikaWorld, label: string) {
    const ariaName = UI_BUTTON_LABELS.get(label) ?? label;
    await this.page.getByRole("button", { name: ariaName, exact: true }).click();
  },
);

When(
  "the agent clicks palette color {string}",
  async function (this: PaprikaWorld, name: string) {
    // Left click picks the primary color (palette hint, pixelEditor.ts).
    const ariaName = PALETTE_COLOR_LABELS.get(name) ?? name;
    await this.page.getByRole("button", { name: ariaName, exact: true }).click();
  },
);

When(
  "the agent calls set_palette changing index {int} to {string}",
  async function (this: PaprikaWorld, index: number, color: string) {
    await callToolText(this, "set_palette", {
      id: this.data.spriteId,
      set: [{ index, color }],
    });
  },
);

// ---------------------------------------------------------------- Then

Then(
  "pixel edit mode is visible",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-edit").waitFor({ state: "visible", timeout: 5_000 });
    await this.page
      .getByRole("toolbar", { name: "Modo de edição de pixels" })
      .waitFor({ state: "visible", timeout: 5_000 });
    await this.page.getByTestId("pixel-palette").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "pixel edit mode disappears",
  async function (this: PaprikaWorld) {
    await pollUntil(async () => {
      const count = await this.page.getByTestId("pixel-edit").count();
      assert.equal(count, 0, "pixel edit mode is still visible");
    });
  },
);

Then(
  "the color palette is visible",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-palette").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "frame {int} of sprite {string} has row {int} {string}",
  async function (this: PaprikaWorld, frame: number, _sprite: string, row: number, expected: string) {
    await pollUntil(async () => {
      const rows = await frameRow(this, frame, row);
      assert.equal(rows, expected, `row ${row} of frame ${frame}`);
    });
  },
);

Then(
  "the dialog {string} appears",
  async function (this: PaprikaWorld, text: string) {
    const expectedText = DIALOG_TEXTS.get(text) ?? text;
    await pollUntil(async () => {
      const dialog = this.page.getByRole("alertdialog");
      const content = (await dialog.textContent()) ?? "";
      assert.ok(content.includes(expectedText), `dialog does not contain "${expectedText}": "${content}"`);
    });
  },
);

Then(
  "the cel link on frame 1 was removed",
  async function (this: PaprikaWorld) {
    const layer = await nodeById(this, this.data.spriteLayerId as string);
    const cel = layer.cels?.["1"];
    assert.ok(!cel?.link, `cel on frame 1 is still linked: ${JSON.stringify(cel)}`);
  },
);

Then(
  "the palette of sprite {string} has color {string} at index {int}",
  async function (this: PaprikaWorld, _sprite: string, color: string, index: number) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.spriteId as string);
      const stored = String(node.palette?.[index]?.color ?? "").toLowerCase();
      assert.ok(
        stored.startsWith(color.toLowerCase()),
        `palette[${index}] = "${stored}", expected to start with "${color}"`,
      );
    });
  },
);

Then(
  "the sprite timeline is visible",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-timeline").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "the timeline shows the cel {string}",
  async function (this: PaprikaWorld, name: string) {
    const ariaName = CEL_LABELS.get(name) ?? name;
    await this.page
      .getByTestId("pixel-timeline")
      .getByRole("button", { name: ariaName, exact: true })
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "layer {string} is locked in the document",
  async function (this: PaprikaWorld, layerName: string) {
    await pollUntil(async () => {
      const layer = await nodeById(this, this.data.spriteLayerId as string);
      assert.equal(layer.locked, true, `layer "${layerName}" is not locked`);
    });
  },
);

Then(
  "layer {string} is hidden in the document",
  async function (this: PaprikaWorld, layerName: string) {
    await pollUntil(async () => {
      const layer = await nodeById(this, this.data.spriteLayerId as string);
      assert.equal(layer.visible, false, `layer "${layerName}" is not hidden`);
    });
  },
);

Then(
  "the animation timeline is visible",
  async function (this: PaprikaWorld) {
    await this.page
      .getByRole("region", { name: "Timeline de animação" })
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "the animation timeline disappears",
  async function (this: PaprikaWorld) {
    await this.page
      .getByRole("region", { name: "Timeline de animação" })
      .waitFor({ state: "hidden", timeout: 5_000 });
  },
);

Then(
  "the document node count did not change",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    const count = Object.keys(doc.nodes ?? {}).length;
    assert.equal(count, this.data.nodeCount, "the document node count changed");
  },
);
