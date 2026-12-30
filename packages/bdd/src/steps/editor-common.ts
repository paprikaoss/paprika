// Shared helpers for editor BDD steps (canvas shortcuts, history, and
// spacing handles). Selectors and flows follow the repository's e2e specs
// (history-undo.e2e.test.ts, canvas.e2e.test.ts, panels.e2e.test.ts,
// handle-hints.e2e.test.ts) — nothing is invented here.
// The fixture Given ("the Paprika server is running with the ... fixture") lives in overview.ts.
import assert from "node:assert/strict";
import { Given, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";

/** Dynamic import of the e2e harness (cucumber-js loads steps via CJS; vitest rejects require()). */
export async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

export async function ensureAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-agent", world.clients);
  }
  return world.agent;
}

export async function callAgentTool(world: PaprikaWorld, tool: string, args: Record<string, unknown>) {
  const { callTool } = await seededCanvasModule();
  return callTool(await ensureAgent(world), tool, args);
}

/** Applies a patch to a node via the MCP agent (update_nodes: updates[{id, props}]). */
export async function agentUpdate(world: PaprikaWorld, nodeId: string, patch: Record<string, unknown>) {
  await callAgentTool(world, "update_nodes", { updates: [{ id: nodeId, props: patch }] });
}

/**
 * Resolves a node by id (preferred) or name. "login"/"plano" are ids from the
 * demo fixture; "Título"/"Campo Senha" are unique child names.
 */
export async function resolveNodeId(world: PaprikaWorld, ref: string): Promise<string> {
  const doc = await world.doc();
  const nodes = (doc as unknown as { nodes: Record<string, { id: string; name?: string }> }).nodes;
  if (Object.hasOwn(nodes, ref)) return ref;
  const found = Object.values(nodes).find((n) => n.name === ref);
  assert.ok(found, `no node with id or name "${ref}" in the demo fixture`);
  return found.id;
}

export async function nodeById(world: PaprikaWorld, id: string): Promise<Record<string, any>> {
  const doc = await world.doc();
  const nodes = (doc as unknown as { nodes: Record<string, Record<string, any>> }).nodes;
  const node = Object.hasOwn(nodes, id) ? nodes[id] : undefined;
  assert.ok(node, `node "${id}" no longer exists in the document`);
  return node;
}

export async function revealLayer(world: PaprikaWorld, id: string) {
  const { revealLayer } = await seededCanvasModule();
  await revealLayer(world.page, id);
}

/** Selects a node by clicking its layer row (panels/canvas e2e pattern). */
export async function selectLayerViaPanel(world: PaprikaWorld, id: string) {
  await revealLayer(world, id);
  await world.page.locator(`[data-layer-id="${id}"]`).click({ position: { x: 70, y: 14 } });
  world.data.lastSelectedId = id;
}

/** Clicks an empty area on the canvas to deselect (empty() from the history spec). */
export async function clickEmpty(world: PaprikaWorld) {
  await world.page.locator('[data-testid="viewport"]').click({ position: { x: 5, y: 5 } });
}

/** Focuses the Canvas region — prerequisite for canvas-scoped shortcuts (canvas-keys). */
export async function focusCanvas(world: PaprikaWorld) {
  await world.page.getByRole("region", { name: "Canvas" }).focus();
}

/**
 * Resolves the primary modifier (`Meta` on macOS / macOS-UA WebKit, `Control`
 * elsewhere) to match `@tanstack/hotkeys`'s `detectPlatform()` behavior.
 * Playwright WebKit on Linux spoofs a macOS Safari User-Agent, so `Mod+*`
 * bindings listen for `Meta+*` rather than `Control+*`.
 */
export async function modModifier(page: PaprikaWorld["page"]): Promise<"Meta" | "Control"> {
  const isMac = await page.evaluate(
    () => /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent),
  );
  return isMac ? "Meta" : "Control";
}

/** Presses a `Mod+<key>` shortcut using the modifier resolved for the page's platform/UA. */
export async function pressMod(page: PaprikaWorld["page"], key: string): Promise<void> {
  const mod = await modModifier(page);
  await page.keyboard.press(`${mod}+${key}`);
}

/** Polls an async predicate until true or timeout (avoids races between async WS commits and HTTP reads). */
export async function pollNode<T>(
  world: PaprikaWorld,
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!predicate(value) && Date.now() < deadline) {
    await world.page.waitForTimeout(50);
    value = await read();
  }
  return value;
}

/** Maps English BDD tool names to the seeded pt-BR toolbar aria-labels. */
const TOOL_LABELS_PT = new Map<string, string>([
  ["Select", "Selecionar"],
  ["Rectangle", "Retângulo"],
  ["Text", "Texto"],
  ["Frame", "Frame"],
  ["Ellipse", "Elipse"],
  ["Hand", "Mão"],
]);

/** Tool button in the toolbar (seeded UI aria-label is pt-BR; labels in i18n/app.ts). */
async function toolButton(world: PaprikaWorld, label: string) {
  const uiLabel = TOOL_LABELS_PT.get(label) ?? label;
  return world.page
    .locator('[aria-label="Ferramentas"]')
    .first()
    .locator(`button[aria-label="${uiLabel}"]`)
    .first();
}

/** Active tool = aria-pressed="true" or data-pressed (ToolbarToggle). */
export async function isToolActive(world: PaprikaWorld, label: string): Promise<boolean> {
  const btn = await toolButton(world, label);
  const ariaPressed = await btn.getAttribute("aria-pressed");
  const dataPressed = await btn.evaluate((el) => el.hasAttribute("data-pressed"));
  return ariaPressed === "true" || dataPressed;
}

/** Records a node's original position (for "returns to original position" assertions). */
export async function recordOrigin(world: PaprikaWorld, id: string) {
  const node = await nodeById(world, id);
  let origins = world.data.origins as Map<string, { x: number; y: number }> | undefined;
  if (!(origins instanceof Map)) {
    origins = new Map<string, { x: number; y: number }>();
    world.data.origins = origins;
  }
  origins.set(id, { x: node.x, y: node.y });
}

/** Retrieves a previously recorded origin for a node. */
export function getOrigin(world: PaprikaWorld, id: string): { x: number; y: number } | undefined {
  const origins = world.data.origins as Map<string, { x: number; y: number }> | undefined;
  return origins instanceof Map ? origins.get(id) : undefined;
}

// ---------------------------------------------------------------- Given

Given(
  "the node {string} is selected",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await selectLayerViaPanel(this, id);
    await recordOrigin(this, id);
  },
);

Given(
  "the child {string} is selected",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await selectLayerViaPanel(this, id);
    const node = await nodeById(this, id);
    const parent = node.parentId ? await nodeById(this, node.parentId) : null;
    // Current Z order of the child inside its parent (for the Page Up/Down scenario).
    this.data.zBefore = parent ? (parent.children ?? []).indexOf(id) : -1;
  },
);

Given(
  "the layer rename field is focused",
  async function (this: PaprikaWorld) {
    // Rename via double-clicking the row (verified flow in panels.e2e.test.ts).
    const id = this.data.lastSelectedId as string;
    await this.page.locator(`[data-layer-id="${id}"]`).dblclick({ position: { x: 70, y: 14 } });
    const input = this.page.getByLabel("Nome da camada");
    await input.waitFor({ state: "visible", timeout: 5_000 });
    await input.focus();
  },
);

// ---------------------------------------------------------------- When (generic)

/** Syncs lastSelectedId with the visible selection in the layers panel. */
async function syncSelectedFromPanel(world: PaprikaWorld) {
  const sel = world.page.locator('[data-layer-id][aria-selected="true"]').first();
  if (await sel.count()) {
    const id = await sel.getAttribute("data-layer-id");
    if (id) world.data.lastSelectedId = id;
  }
}

/**
 * Single key or shortcut pressed on the canvas. Focus setup follows the
 * patterns verified by suite runs and e2e specs:
 * - Ctrl+Z: deselects first (empty() from the history spec); undo has "app"
 *   scope (works anywhere in the editor — shortcuts.ts), so focus is free.
 * - Esc/Enter: require target inside [data-viewport] (onCanvasSurface); clicking
 *   the node on the canvas (+8,+8, canvas.e2e.test.ts "hierarchy" pattern) gives
 *   that focus without changing the selection. With focus on the Canvas region
 *   (focusCanvas), Enter was ignored because the region is outside the viewport.
 * - Page Up/Page Down: ignored when focus is in the layers tree (OWNS_ARROWS
 *   includes [role="tree"] — standsAside in shortcuts.ts) and clicking the node
 *   does not move focus out of the tree; focusCanvas (Canvas region, over the
 *   edit surface and outside the tree) is the pattern verified in run 2.
 */
const KEY_MAP = new Map<string, string>([
  ["V", "v"],
  ["R", "r"],
  ["T", "t"],
  ["Esc", "Escape"],
  ["Enter", "Enter"],
  ["Page Up", "PageUp"],
  ["Page Down", "PageDown"],
]);

const MOD_KEY_MAP = new Map<string, string>([
  ["Ctrl+Z", "z"],
  ["Ctrl+Y", "y"],
  ["Ctrl+Shift+Z", "Shift+z"],
  ["Ctrl+H", "h"],
  ["Control+backslash", "\\"],
  ["Ctrl+\\", "\\"],
]);

When(
  "I press {string}",
  async function (this: PaprikaWorld, key: string) {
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
    const modKey = MOD_KEY_MAP.get(key);
    if (modKey) {
      await pressMod(this.page, modKey);
    } else {
      const pressKey = KEY_MAP.get(key) ?? key;
      await this.page.keyboard.press(pressKey);
    }
    if (key === "Esc" || key === "Enter") {
      await syncSelectedFromPanel(this);
    }
  },
);
