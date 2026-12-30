// Author-aware history/undo steps (qa/features/author-aware-undo-history.feature).
// Behavior validated against packages/e2e/test/e2e/history-undo.e2e.test.ts:
// pt-BR toasts, Ctrl+H panel, "Só meus" filter, "Ações do passo" menu, and
// destructive confirmation dialog. The BDD agent connects as "bdd-agent".
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import {
  agentUpdate,
  clickEmpty,
  ensureAgent,
  focusCanvas,
  getOrigin,
  nodeById,
  pollNode,
  pressMod,
  recordOrigin,
  resolveNodeId,
  revealLayer,
} from "./editor-common.js";

const AGENT_NAME = "bdd-agent";

/** Maps English BDD labels/messages to the seeded pt-BR UI text. */
const HISTORY_UI_PT = new Map<string, string>([
  ["Undo this step", "Desfazer este passo"],
  ["Mine only", "Só meus"],
  ["Undone: move", "Desfeito: mover"],
  ["2 newer agent steps were kept", "2 passos de agentes mais recentes foram mantidos"],
]);

/** Human keyboard arrow nudge — identical flow to the history e2e spec. */
async function humanMove(world: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(world, ref);
  await recordOrigin(world, id);
  const page = world.page;
  await revealLayer(world, id);
  await page.locator(`[data-layer-id="${id}"]`).click({ position: { x: 70, y: 14 } });
  await clickEmpty(world);
  await page.locator(`[data-paprika-id="${id}"]`).click({ position: { x: 70, y: 14 } });
  await focusCanvas(world);
  await page.keyboard.press("ArrowRight");
  world.data.lastSelectedId = id;
}

async function toastByText(world: PaprikaWorld, text: string) {
  const uiText = HISTORY_UI_PT.get(text) ?? text;
  const toast = world.page.locator('[data-slot="toast"][data-front]').filter({ hasText: uiText }).last();
  await toast.waitFor({ state: "visible", timeout: 5_000 });
}

// ---------------------------------------------------------------- Given

Given(
  "the canvas is open with an active MCP agent connection",
  async function (this: PaprikaWorld) {
    await ensureAgent(this);
  },
);

Given(
  "the human moved the node {string} with a keyboard arrow",
  async function (this: PaprikaWorld, ref: string) {
    await humanMove(this, ref);
  },
);

Given(
  "the MCP agent made 1 edit to the node {string}",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await agentUpdate(this, id, { name: "Agent plan" });
  },
);

Given(
  "the MCP agent made 2 edits to the node {string}",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await agentUpdate(this, id, { name: "Agent plan 2" });
    await agentUpdate(this, id, { x: 333 });
    this.data.agentPatch = { name: "Agent plan 2", x: 333 };
  },
);

Given(
  "a newer agent step touched the same node",
  async function (this: PaprikaWorld) {
    // Footprint conflict (scenario 5 of history spec): the agent touches the
    // same node the human just moved; selective undo must be blocked.
    const id = this.data.lastSelectedId as string;
    const node = await nodeById(this, id);
    await agentUpdate(this, id, { x: node.x + 50 });
    this.data.agentX = node.x + 50;
    this.data.versionBefore = await this.session!.external.version();
  },
);

Given(
  "the history panel is open",
  async function (this: PaprikaWorld) {
    await pressMod(this.page, "h");
    await this.page.waitForSelector('[data-testid="history-panel"]', { timeout: 5_000 });
  },
);

// ---------------------------------------------------------------- When

When(
  "I open the agent step menu and choose {string}",
  async function (this: PaprikaWorld, item: string) {
    const uiItem = HISTORY_UI_PT.get(item) ?? item;
    const page = this.page;
    await page.waitForSelector('[data-testid="history-panel"]', { timeout: 5_000 });
    const agentStep = page
      .locator('[data-testid="history-panel"] [data-author="agent"][data-undone="false"]')
      .last();
    await agentStep.hover();
    await agentStep.getByRole("button", { name: /^Ações do passo/ }).click();
    await page.getByRole("menuitem", { name: uiItem }).click();
  },
);

When("I confirm", async function (this: PaprikaWorld) {
  // The destructive dialog uses role="alertdialog" (history-undo.e2e.test.ts:171).
  await this.page.getByRole("alertdialog").getByRole("button", { name: "Desfazer passo" }).click();
});

Then(
  "a destructive confirmation dialog is displayed",
  async function (this: PaprikaWorld) {
    const dialog = this.page.getByRole("alertdialog");
    await dialog.waitFor({ state: "visible", timeout: 5_000 });
    const heading = await dialog.textContent();
    assert.ok(
      heading?.includes(`Desfazer um passo do ${AGENT_NAME}?`),
      `unexpected confirmation dialog: ${heading}`,
    );
  },
);

When("I enable the {string} filter", async function (this: PaprikaWorld, filter: string) {
  const uiFilter = HISTORY_UI_PT.get(filter) ?? filter;
  await this.page
    .getByRole("radiogroup", { name: "Filtrar histórico" })
    .getByRole("radio", { name: uiFilter })
    .click();
});

// ---------------------------------------------------------------- Then

Then("the node {string} returns to its original position", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  const origin = getOrigin(this, id);
  assert.ok(origin, `no recorded origin for "${ref}"`);
  const node = await pollNode(this, () => nodeById(this, id), (n) => n.x === origin.x);
  assert.equal(node.x, origin.x, `"${ref}" should return to its original position`);
});

Then("the toast shows {string}", async function (this: PaprikaWorld, message: string) {
  await toastByText(this, message);
});

Then(
  "the agent edits to the node {string} remain",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    const patch = this.data.agentPatch as Record<string, unknown>;
    assert.ok(patch, `no agent patch recorded for "${ref}"`);
    for (const [key, value] of Object.entries(patch)) {
      assert.equal(node[key], value, `field "${key}" on node "${ref}" should not have been undone`);
    }
  },
);

Then("the agent step is undone", async function (this: PaprikaWorld) {
  await toastByText(this, `Desfeito o passo do ${AGENT_NAME}`);
});

Then("the step is marked as undone in the panel", async function (this: PaprikaWorld) {
  await this.page.waitForSelector(
    '[data-testid="history-panel"] [data-author="agent"][data-undone="true"]',
    { timeout: 5_000 },
  );
});

Then("only human steps are listed", async function (this: PaprikaWorld) {
  const panel = this.page.locator('[data-testid="history-panel"]');
  assert.equal(
    await panel.locator('[data-author="agent"]').count(),
    0,
    '"Mine only" filter should hide agent steps',
  );
  assert.ok(
    (await panel.locator('[data-author="human"]').count()) >= 1,
    "should list at least one human step",
  );
});

Then("nothing is undone", async function (this: PaprikaWorld) {
  const version = await this.session!.external.version();
  assert.equal(version, this.data.versionBefore, "document version should not change");
});

Then(
  "the toast explains the footprint conflict",
  async function (this: PaprikaWorld) {
    await toastByText(this, "Não dá para desfazer só este passo");
  },
);

Then(
  "the node {string} remains as the agent left it",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    assert.equal(
      node.x,
      this.data.agentX,
      `"${ref}" should remain at the position left by the agent`,
    );
  },
);
