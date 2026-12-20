// Steps BDD do editor de pixels/sprites (qa/features/sprites-animacao.feature).
// Seletores e fluxos seguem os specs e2e do repositório (sprite-edit.e2e.test.ts,
// sprite-canvas.e2e.test.ts) e os contratos de server/contract/mcp.json — nada é
// inventado aqui. Leitura de pixels via get_pixels: em camadas indexed o símbolo
// de cada índice de paleta é fixo (legendAlphabet em server/internal/server/
// sprite_pixels.go: índice 1 → "1", índice 2 → "2"; transparente → ".").
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { ensureAgent, nodeById, seededCanvasModule } from "./editor-common.js";

/** Grade do sprite "Herói" dos cenários (create_sprite gridWidth/gridHeight 4). */
const GRID = 4;

async function callToolText(world: PaprikaWorld, tool: string, args: Record<string, unknown>): Promise<string> {
  const { callTool } = await seededCanvasModule();
  const client = await ensureAgent(world);
  const result = await callTool(client, tool, args);
  const blocks: ReadonlyArray<{ type?: string; text?: string }> = result.content;
  return blocks.find((c) => c.type === "text")?.text ?? "";
}

/** Poll até a asserção passar (o documento sincroniza após chamadas MCP). */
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

/** Célula (cx, cy) da grade em coordenadas de tela (fração da bounding box do sprite). */
async function cellPoint(world: PaprikaWorld, cx: number, cy: number) {
  const box = await world.page
    .locator(`[data-canvas-world] [data-paprika-id="${world.data.spriteId}"]`)
    .boundingBox();
  assert.ok(box, "o sprite não tem bounding box no canvas");
  return {
    x: box.x + ((cx + 0.5) * box.width) / GRID,
    y: box.y + ((cy + 0.5) * box.height) / GRID,
  };
}

/** Linha `row` do frame `frame` via get_pixels na camada (região 4×1). */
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
  // get_pixels devolve structuredContent (JSON) + um bloco de texto legível
  // ("layer <id>, frame …, region …" + rows); o JSON é a fonte primária.
  const rows = result.structuredContent?.rows;
  if (rows?.length) return rows[0] ?? "";
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  const body = text.split("\n").slice(1); // pula o cabeçalho "layer …, frame …"
  const line = body[0] ?? "";
  assert.ok(line, `get_pixels não retornou rows: ${text}`);
  return line;
}

// ---------------------------------------------------------------- Given

Given(
  'que existe o sprite "Herói" com grade 4×4, 2 frames e camada "Base"',
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as {
      nodes: Record<string, { x: number; y: number; width: number }>;
    };
    const login = doc.nodes["login"];
    assert.ok(login, "a fixture demo não tem o nó \"login\" para posicionar o sprite");
    const text = await callToolText(this, "create_sprite", {
      name: "Herói",
      gridWidth: GRID,
      gridHeight: GRID,
      colorMode: "indexed",
      palette: ["#00000000", "#ff0000", "#0000ff"],
      frames: 2,
      duration: 100,
      layers: ["Base"],
      // Mesmo posicionamento comprovado em sprite-edit.e2e.test.ts.
      x: Math.round(login.x + login.width + 40),
      y: Math.round(login.y + 320),
    });
    const parsed = JSON.parse(text) as { spriteId?: string; layerIds?: string[] };
    this.data.spriteId = parsed.spriteId ?? "";
    this.data.spriteLayerId = parsed.layerIds?.[0] ?? "";
    assert.ok(
      this.data.spriteId && this.data.spriteLayerId,
      `create_sprite não retornou spriteId/layerIds: ${text}`,
    );
    await this.page.waitForSelector(`[data-paprika-id="${this.data.spriteId}"]`, {
      state: "visible",
      timeout: 15_000,
    });
  },
);

Given(
  "que o frame {int} tem o pixel vermelho em \\({int}, {int}\\)",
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
  "que o frame 1 repete o frame 0",
  async function (this: PaprikaWorld) {
    // Vincula o cel do frame 1 ao frame 0 (formato do sprite-edit.e2e.test.ts).
    await callToolText(this, "apply_ops", {
      ops: [{ op: "paint", id: this.data.spriteLayerId, frame: 1, cel: { link: 0 } }],
    });
  },
);

Given(
  "que a contagem de nós do documento foi registrada",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    this.data.nodeCount = Object.keys(doc.nodes ?? {}).length;
  },
);

// ---------------------------------------------------------------- Quando

When(
  'o agente dá duplo clique no sprite "Herói"',
  async function (this: PaprikaWorld) {
    // Clique seleciona/foca; duplo clique entra no modo de pixels
    // (use-pixel-edit.ts; fluxo comprovado no e2e de sprite).
    const loc = this.page.locator(
      `[data-canvas-world] [data-paprika-id="${this.data.spriteId}"]`,
    );
    await loc.click();
    await loc.dblclick();
    await this.page.getByTestId("pixel-edit").waitFor({ state: "visible", timeout: 10_000 });
  },
);

When(
  "o agente pinta o traço da célula \\({int}, {int}\\) até a célula \\({int}, {int}\\)",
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
  "o agente clica na célula \\({int}, {int}\\)",
  async function (this: PaprikaWorld, cx: number, cy: number) {
    const p = await cellPoint(this, cx, cy);
    await this.page.mouse.click(p.x, p.y);
  },
);

When(
  "o agente pressiona a tecla {string} e clica na célula \\({int}, {int}\\)",
  async function (this: PaprikaWorld, key: string, cx: number, cy: number) {
    await this.page.keyboard.press(key);
    const p = await cellPoint(this, cx, cy);
    await this.page.mouse.click(p.x, p.y);
  },
);

When(
  "o agente pressiona a tecla {string}",
  async function (this: PaprikaWorld, key: string) {
    await this.page.keyboard.press(key);
  },
);

When(
  "o agente clica em {string}",
  async function (this: PaprikaWorld, label: string) {
    await this.page.getByRole("button", { name: label, exact: true }).click();
  },
);

When(
  "o agente clica na cor {string} da paleta",
  async function (this: PaprikaWorld, name: string) {
    // Clique esquerdo escolhe a cor primária (dica da paleta, pixelEditor.ts).
    await this.page.getByRole("button", { name, exact: true }).click();
  },
);

When(
  "o agente chama set_palette mudando o índice {int} para {string}",
  async function (this: PaprikaWorld, index: number, color: string) {
    await callToolText(this, "set_palette", {
      id: this.data.spriteId,
      set: [{ index, color }],
    });
  },
);

// ---------------------------------------------------------------- Então

Then(
  "o modo de edição de pixels está visível",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-edit").waitFor({ state: "visible", timeout: 5_000 });
    await this.page
      .getByRole("toolbar", { name: "Modo de edição de pixels" })
      .waitFor({ state: "visible", timeout: 5_000 });
    await this.page.getByTestId("pixel-palette").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "o modo de edição de pixels desaparece",
  async function (this: PaprikaWorld) {
    await pollUntil(async () => {
      const count = await this.page.getByTestId("pixel-edit").count();
      assert.equal(count, 0, "o modo de edição de pixels ainda está visível");
    });
  },
);

Then(
  "a paleta de cores está visível",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-palette").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "o frame {int} do sprite {string} tem a linha {int} {string}",
  async function (this: PaprikaWorld, frame: number, _sprite: string, row: number, expected: string) {
    await pollUntil(async () => {
      const rows = await frameRow(this, frame, row);
      assert.equal(rows, expected, `linha ${row} do frame ${frame}`);
    });
  },
);

Then(
  "o diálogo {string} aparece",
  async function (this: PaprikaWorld, text: string) {
    await pollUntil(async () => {
      const dialog = this.page.getByRole("alertdialog");
      const content = (await dialog.textContent()) ?? "";
      assert.ok(content.includes(text), `diálogo não contém "${text}": "${content}"`);
    });
  },
);

Then(
  "o vínculo do cel do frame 1 foi removido",
  async function (this: PaprikaWorld) {
    const layer = await nodeById(this, this.data.spriteLayerId as string);
    const cel = layer.cels?.["1"];
    assert.ok(!cel?.link, `o cel do frame 1 ainda está vinculado: ${JSON.stringify(cel)}`);
  },
);

Then(
  "a paleta do sprite {string} tem a cor {string} no índice {int}",
  async function (this: PaprikaWorld, _sprite: string, color: string, index: number) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.spriteId as string);
      const stored = String(node.palette?.[index]?.color ?? "").toLowerCase();
      assert.ok(
        stored.startsWith(color.toLowerCase()),
        `paleta[${index}] = "${stored}", esperado começar com "${color}"`,
      );
    });
  },
);

Then(
  "a linha do tempo do sprite está visível",
  async function (this: PaprikaWorld) {
    await this.page.getByTestId("pixel-timeline").waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "a linha do tempo mostra o cel {string}",
  async function (this: PaprikaWorld, name: string) {
    await this.page
      .getByTestId("pixel-timeline")
      .getByRole("button", { name, exact: true })
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  'a camada {string} está travada no documento',
  async function (this: PaprikaWorld, layerName: string) {
    await pollUntil(async () => {
      const layer = await nodeById(this, this.data.spriteLayerId as string);
      assert.equal(layer.locked, true, `a camada "${layerName}" não está travada`);
    });
  },
);

Then(
  'a camada {string} está oculta no documento',
  async function (this: PaprikaWorld, layerName: string) {
    await pollUntil(async () => {
      const layer = await nodeById(this, this.data.spriteLayerId as string);
      assert.equal(layer.visible, false, `a camada "${layerName}" não está oculta`);
    });
  },
);

Then(
  "a timeline de animação está visível",
  async function (this: PaprikaWorld) {
    await this.page
      .getByRole("region", { name: "Timeline de animação" })
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then(
  "a timeline de animação desaparece",
  async function (this: PaprikaWorld) {
    await this.page
      .getByRole("region", { name: "Timeline de animação" })
      .waitFor({ state: "hidden", timeout: 5_000 });
  },
);

Then(
  "a contagem de nós do documento não mudou",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    const count = Object.keys(doc.nodes ?? {}).length;
    assert.equal(count, this.data.nodeCount, "a contagem de nós do documento mudou");
  },
);