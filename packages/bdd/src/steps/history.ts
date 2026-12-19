// Steps de histórico/undo por autor (qa/features/historico-undo-por-autor.feature).
// Comportamento validado contra packages/e2e/test/e2e/history-undo.e2e.test.ts:
// toasts em pt-BR, painel Ctrl+H, filtro "Só meus", menu "Ações do passo" e
// diálogo destrutivo. O agente BDD conecta como "bdd-agente".
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import {
  agentUpdate,
  clickEmpty,
  ensureAgent,
  focusCanvas,
  nodeById,
  recordOrigin,
  resolveNodeId,
  revealLayer,
} from "./editor-common.js";

const AGENT_NAME = "bdd-agente";

/** Movimento humano com seta do teclado — fluxo idêntico ao spec de histórico. */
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
  const toast = world.page.locator('[data-slot="toast"][data-front]').filter({ hasText: text }).last();
  await toast.waitFor({ state: "visible", timeout: 5_000 });
}

// ---------------------------------------------------------------- Given

Given(
  "que o canvas está aberto com uma conexão de agente MCP ativa",
  async function (this: PaprikaWorld) {
    await ensureAgent(this);
  },
);

Given(
  "que o humano moveu o nó {string} com uma seta do teclado",
  async function (this: PaprikaWorld, ref: string) {
    await humanMove(this, ref);
  },
);

Given(
  "que o agente MCP fez 1 alteração no nó {string}",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await agentUpdate(this, id, { name: "Plano do agente" });
  },
);

Given(
  "que o agente MCP fez 2 alterações no nó {string}",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    await agentUpdate(this, id, { name: "Plano agente 2" });
    await agentUpdate(this, id, { x: 333 });
    this.data.agentPatch = { name: "Plano agente 2", x: 333 };
  },
);

Given(
  "que um passo mais novo do agente tocou o mesmo nó",
  async function (this: PaprikaWorld) {
    // Conflito de footprint (cenário 5 do spec de histórico): o agente toca o
    // mesmo nó que o humano acabou de mover; o undo seletivo deve ser bloqueado.
    const id = this.data.lastSelectedId as string;
    const node = await nodeById(this, id);
    await agentUpdate(this, id, { x: node.x + 50 });
    this.data.agentX = node.x + 50;
    this.data.versionBefore = await this.session!.external.version();
  },
);

Given(
  "que o painel de histórico está aberto",
  async function (this: PaprikaWorld) {
    await this.page.keyboard.press("Control+h");
    await this.page.waitForSelector('[data-testid="history-panel"]', { timeout: 5_000 });
  },
);

// ---------------------------------------------------------------- Quando

When(
  "eu uso o menu do passo do agente e escolho {string}",
  async function (this: PaprikaWorld, item: string) {
    const page = this.page;
    await page.waitForSelector('[data-testid="history-panel"]', { timeout: 5_000 });
    const agentStep = page
      .locator('[data-testid="history-panel"] [data-author="agent"][data-undone="false"]')
      .last();
    await agentStep.hover();
    await agentStep.getByRole("button", { name: /^Ações do passo/ }).click();
    await page.getByRole("menuitem", { name: item }).click();
  },
);

When("eu confirmo", async function (this: PaprikaWorld) {
  // O diálogo destrutivo é role="alertdialog" (history-undo.e2e.test.ts:171).
  await this.page.getByRole("alertdialog").getByRole("button", { name: "Desfazer passo" }).click();
});

Then(
  "um dialog destrutivo de confirmação é exibido",
  async function (this: PaprikaWorld) {
    const dialog = this.page.getByRole("alertdialog");
    await dialog.waitFor({ state: "visible", timeout: 5_000 });
    const heading = await dialog.textContent();
    assert.ok(
      heading?.includes(`Desfazer um passo do ${AGENT_NAME}?`),
      `diálogo de confirmação inesperado: ${heading}`,
    );
  },
);

When("eu ativo o filtro {string}", async function (this: PaprikaWorld, filter: string) {
  await this.page
    .getByRole("radiogroup", { name: "Filtrar histórico" })
    .getByRole("radio", { name: filter })
    .click();
});

// ---------------------------------------------------------------- Então

Then("o nó {string} volta à posição original", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  const node = await nodeById(this, id);
  const origin = (this.data.origins ?? {})[id];
  assert.ok(origin, `sem posição original registrada para "${ref}"`);
  assert.equal(node.x, origin.x, `"${ref}" deveria voltar à posição original`);
});

Then("o toast mostra {string}", async function (this: PaprikaWorld, message: string) {
  await toastByText(this, message);
});

Then(
  "as alterações do agente no nó {string} permanecem",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    const patch = this.data.agentPatch as Record<string, unknown>;
    assert.ok(patch, `nenhum patch de agente registrado para "${ref}"`);
    for (const [key, value] of Object.entries(patch)) {
      assert.equal(node[key], value, `o campo "${key}" do nó "${ref}" não deveria ter sido desfeito`);
    }
  },
);

Then("o passo do agente é desfeito", async function (this: PaprikaWorld) {
  await toastByText(this, `Desfeito o passo do ${AGENT_NAME}`);
});

Then("o passo fica marcado como desfeito no painel", async function (this: PaprikaWorld) {
  await this.page.waitForSelector(
    '[data-testid="history-panel"] [data-author="agent"][data-undone="true"]',
    { timeout: 5_000 },
  );
});

Then("apenas passos do humano são listados", async function (this: PaprikaWorld) {
  const panel = this.page.locator('[data-testid="history-panel"]');
  assert.equal(
    await panel.locator('[data-author="agent"]').count(),
    0,
    "o filtro 'Só meus' deveria esconder os passos do agente",
  );
  assert.ok(
    (await panel.locator('[data-author="human"]').count()) >= 1,
    "deveria listar ao menos um passo do humano",
  );
});

Then("nada é desfeito", async function (this: PaprikaWorld) {
  const version = await this.session!.external.version();
  assert.equal(version, this.data.versionBefore, "a versão do documento não deveria mudar");
});

Then(
  "o toast explica o conflito de footprint",
  async function (this: PaprikaWorld) {
    await toastByText(this, "Não dá para desfazer só este passo");
  },
);

Then(
  "o nó {string} permanece como o agente deixou",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    assert.equal(
      node.x,
      this.data.agentX,
      `"${ref}" deveria permanecer na posição deixada pelo agente`,
    );
  },
);