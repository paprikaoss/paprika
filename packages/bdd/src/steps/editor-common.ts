// Helpers compartilhados dos steps BDD do editor (atalhos de canvas, histórico e
// spacing handles). Seletores e fluxos seguem os specs e2e do repositório
// (history-undo.e2e.test.ts, canvas.e2e.test.ts, panels.e2e.test.ts,
// handle-hints.e2e.test.ts) — nada é inventado aqui.
// O Given da fixture ("servidor Paprika ... fixture demo") vive em overview.ts.
import assert from "node:assert/strict";
import { Given, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";

/** Import dinâmico do harness de e2e (cucumber-js carrega steps via CJS; vitest recusa require()). */
export async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

export async function ensureAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-agente", world.clients);
  }
  return world.agent;
}

export async function callAgentTool(world: PaprikaWorld, tool: string, args: Record<string, unknown>) {
  const { callTool } = await seededCanvasModule();
  return callTool(await ensureAgent(world), tool, args);
}

/** Aplica um patch num nó via agente MCP (update_nodes: updates[{id, props}]). */
export async function agentUpdate(world: PaprikaWorld, nodeId: string, patch: Record<string, unknown>) {
  await callAgentTool(world, "update_nodes", { updates: [{ id: nodeId, props: patch }] });
}

/**
 * Resolve um nó por id (preferencial) ou nome. "login"/"plano" são ids da
 * fixture demo; "Título"/"Campo Senha" são nomes únicos de filhos.
 */
export async function resolveNodeId(world: PaprikaWorld, ref: string): Promise<string> {
  const doc = await world.doc();
  const nodes = (doc as unknown as { nodes: Record<string, { id: string; name?: string }> }).nodes;
  if (nodes[ref]) return ref;
  const found = Object.values(nodes).find((n) => n.name === ref);
  assert.ok(found, `nenhum nó com id ou nome "${ref}" na fixture demo`);
  return found.id;
}

export async function nodeById(world: PaprikaWorld, id: string): Promise<Record<string, any>> {
  const doc = await world.doc();
  const nodes = (doc as unknown as { nodes: Record<string, Record<string, any>> }).nodes;
  const node = nodes[id];
  assert.ok(node, `o nó "${id}" não existe mais no documento`);
  return node;
}

export async function revealLayer(world: PaprikaWorld, id: string) {
  const { revealLayer } = await seededCanvasModule();
  await revealLayer(world.page, id);
}

/** Seleciona um nó clicando na linha da camada (padrão panels/canvas e2e). */
export async function selectLayerViaPanel(world: PaprikaWorld, id: string) {
  await revealLayer(world, id);
  await world.page.locator(`[data-layer-id="${id}"]`).click({ position: { x: 70, y: 14 } });
  world.data.lastSelectedId = id;
}

/** Clique em área vazia do canvas para desselecionar (empty() do spec de histórico). */
export async function clickEmpty(world: PaprikaWorld) {
  await world.page.locator('[data-testid="viewport"]').click({ position: { x: 5, y: 5 } });
}

/** Foca a região Canvas — pré-requisito dos atalhos de escopo canvas (canvas-keys). */
export async function focusCanvas(world: PaprikaWorld) {
  await world.page.getByRole("region", { name: "Canvas" }).focus();
}

/** Botão de ferramenta na barra (aria-label = rótulo pt-BR; labels em i18n/app.ts). */
async function toolButton(world: PaprikaWorld, label: string) {
  return world.page
    .locator('[aria-label="Ferramentas"]')
    .first()
    .locator(`button[aria-label="${label}"]`)
    .first();
}

/** Ferramenta ativa = aria-pressed="true" ou data-pressed (ToolbarToggle). */
export async function isToolActive(world: PaprikaWorld, label: string): Promise<boolean> {
  const btn = await toolButton(world, label);
  const ariaPressed = await btn.getAttribute("aria-pressed");
  const dataPressed = await btn.evaluate((el) => el.hasAttribute("data-pressed"));
  return ariaPressed === "true" || dataPressed;
}

/** Registra a posição original de um nó (para asserções de "volta ao original"). */
export async function recordOrigin(world: PaprikaWorld, id: string) {
  const node = await nodeById(world, id);
  world.data.origins = { ...(world.data.origins ?? {}), [id]: { x: node.x, y: node.y } };
}

// ---------------------------------------------------------------- Given

Given(
  "que o nó {string} está selecionado",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await selectLayerViaPanel(this, id);
    await recordOrigin(this, id);
  },
);

Given(
  "que o filho {string} está selecionado",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await selectLayerViaPanel(this, id);
    const node = await nodeById(this, id);
    const parent = node.parentId ? await nodeById(this, node.parentId) : null;
    // Ordem Z atual do filho dentro do pai (para o cenário Page Up/Down).
    this.data.zBefore = parent ? (parent.children ?? []).indexOf(id) : -1;
  },
);

Given(
  "que o campo de renome da camada está focado",
  async function (this: PaprikaWorld) {
    // Renomeia via duplo clique na linha (fluxo comprovado em panels.e2e.test.ts).
    const id = this.data.lastSelectedId as string;
    await this.page.locator(`[data-layer-id="${id}"]`).dblclick({ position: { x: 70, y: 14 } });
    const input = this.page.getByLabel("Nome da camada");
    await input.waitFor({ state: "visible", timeout: 5_000 });
    await input.focus();
  },
);

// ---------------------------------------------------------------- Quando (genérico)

/** Sincroniza lastSelectedId com a seleção visível no painel de camadas. */
async function syncSelectedFromPanel(world: PaprikaWorld) {
  const sel = world.page.locator('[data-layer-id][aria-selected="true"]').first();
  if (await sel.count()) {
    const id = await sel.getAttribute("data-layer-id");
    if (id) world.data.lastSelectedId = id;
  }
}

/**
 * Tecla única/combinação pressionada no canvas. O foco de cada tecla segue o
 * padrão comprovado pelos runs da suíte e pelos specs e2e:
 * - Ctrl+Z: esseleciona antes (empty() do spec de histórico); undo é escopo
 *   "app" (works anywhere in the editor — shortcuts.ts), então o foco é livre.
 * - Esc/Enter: exigem alvo em [data-viewport] (onCanvasSurface); clicar o nó
 *   no canvas (+8,+8, padrão canvas.e2e.test.ts "hierarquia") dá esse foco sem
 *   alterar a seleção. Com foco na região Canvas (focusCanvas) o Enter era
 *   ignorado — a região não está dentro do viewport.
 * - Page Up/Page Down: são ignoradas com foco na árvore de camadas (OWNS_ARROWS
 *   inclui [role="tree"] — standsAside em shortcuts.ts) e o clique no nó não
 *   tira o foco da árvore; focusCanvas (região Canvas, sobre a edit surface e
 *   fora da árvore) é o padrão que fez o cenário passar no run 2.
 */
const KEY_MAP: Record<string, string> = {
  V: "v",
  R: "r",
  T: "t",
  "Ctrl+Z": "Control+z",
  Esc: "Escape",
  Enter: "Enter",
  "Page Up": "PageUp",
  "Page Down": "PageDown",
  "Control+barra": "Control+\\",
};

When(
  "eu pressiono {string}",
  async function (this: PaprikaWorld, key: string) {
    const pressKey = KEY_MAP[key] ?? key;
    const id = this.data.lastSelectedId as string | undefined;
    if (key === "Ctrl+Z") {
      await clickEmpty(this);
    } else if (key === "Esc" || key === "Enter") {
      if (id) {
        const box = await this.page.locator(`[data-paprika-id="${id}"]`).boundingBox();
        if (box) await this.page.mouse.click(box.x + 8, box.y + 8);
      }
    } else if (key === "Page Up" || key === "Page Down") {
      await focusCanvas(this);
    }
    await this.page.keyboard.press(pressKey);
    if (key === "Esc" || key === "Enter") {
      await syncSelectedFromPanel(this);
    }
  },
);