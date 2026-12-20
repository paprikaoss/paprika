// Steps dos atalhos de teclado do canvas (qa/features/editor-atalhos-canvas.feature).
// Comportamento validado contra apps/web/src/editor/shortcuts.ts e
// apps/web/src/adapters/canvas-keys.ts; fluxo de renome e seleção seguem
// panels.e2e.test.ts / canvas.e2e.test.ts.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { clickEmpty, focusCanvas, isToolActive, nodeById, resolveNodeId } from "./editor-common.js";

// ---------------------------------------------------------------- Quando

Given(
  "que o frame {string} tem filhos no canvas",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    assert.ok((node.children ?? []).length > 0, `o frame "${ref}" deveria ter filhos na fixture`);
  },
);

Given(
  "que o frame {string} tem três ou mais filhos empilhados",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    const count = (node.children ?? []).length;
    assert.ok(count >= 3, `o frame "${ref}" deveria ter 3+ filhos, tem ${count}`);
  },
);

When("eu digito {string} no campo focado", async function (this: PaprikaWorld, text: string) {
  await this.page.keyboard.type(text);
});

When("eu pressiono a seta direita uma vez", async function (this: PaprikaWorld) {
  await focusCanvas(this);
  await this.page.keyboard.press("ArrowRight");
});

When("eu pressiono Shift+seta direita", async function (this: PaprikaWorld) {
  await focusCanvas(this);
  await this.page.keyboard.press("Shift+ArrowRight");
});

When("eu desligo o toggle no header", async function (this: PaprikaWorld) {
  // Toggle "Atalhos de uma tecla" (editor-header.tsx: KeyboardSettings).
  await this.page.getByTestId("keyboard-settings").click();
  await this.page.getByRole("checkbox", { name: "Atalhos de uma tecla" }).click();
});

When("recarrego a página", async function (this: PaprikaWorld) {
  await this.page.reload();
  await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 15_000 });
});

// ---------------------------------------------------------------- Então

Then("a ferramenta {string} está ativa", async function (this: PaprikaWorld, label: string) {
  assert.ok(await isToolActive(this, label), `a ferramenta "${label}" deveria estar ativa (aria-pressed)`);
});

Then("a ferramenta {string} NÃO está ativa", async function (this: PaprikaWorld, label: string) {
  assert.ok(!(await isToolActive(this, label)), `a ferramenta "${label}" não deveria estar ativa`);
});

Then("o caractere {string} foi digitado no campo", async function (this: PaprikaWorld, text: string) {
  const value = await this.page.getByLabel("Nome da camada").inputValue();
  assert.ok(value.endsWith(text), `o campo de renome deveria terminar com "${text}", está "${value}"`);
});

Then("os atalhos de tecla única continuam desativados", async function (this: PaprikaWorld) {
  // Comportamento em vez de estado: com o toggle desligado, "r" não troca a ferramenta.
  await this.page.keyboard.press("r");
  assert.ok(!(await isToolActive(this, "Retângulo")), "o atalho R deveria estar desativado após o toggle");
});

Then("o nó se move {int}px para a direita", async function (this: PaprikaWorld, px: number) {
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const origin = (this.data.origins ?? {})[id];
  assert.ok(origin, `sem posição original registrada para "${id}"`);
  assert.equal(node.x, origin.x + px, `o nó deveria ter se movido ${px}px para a direita`);
  this.data.moveXs = [...((this.data.moveXs ?? []) as number[]), node.x];
});

Then("o nó se moveu mais {int}px para a direita", async function (this: PaprikaWorld, px: number) {
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const xs = (this.data.moveXs ?? []) as number[];
  const previous = xs[xs.length - 1];
  assert.ok(previous !== undefined, `sem movimento anterior registrado para "${id}"`);
  assert.equal(node.x, previous + px, `o nó deveria ter se movido mais ${px}px para a direita`);
  this.data.moveXs = [...xs, node.x];
});

Then("um único Ctrl+Z desfaz apenas o último movimento", async function (this: PaprikaWorld) {
  await clickEmpty(this);
  await this.page.keyboard.press("Control+z");
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const xs = (this.data.moveXs ?? []) as number[];
  const expected = xs.length >= 2 ? xs[xs.length - 2] : xs[0];
  assert.ok(expected !== undefined, `sem histórico de movimento para "${id}"`);
  assert.equal(node.x, expected, "um único Ctrl+Z deveria desfazer apenas o último movimento");
});

Then("o frame {string} está selecionado", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  await this.page
    .locator(`[data-layer-id="${id}"][aria-selected="true"]`)
    .waitFor({ state: "attached", timeout: 5_000 });
});

Then("o filho {string} está selecionado", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  await this.page
    .locator(`[data-layer-id="${id}"][aria-selected="true"]`)
    .waitFor({ state: "attached", timeout: 5_000 });
});

Then("{string} desce um passo na ordem Z", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  const node = await nodeById(this, id);
  assert.ok(node.parentId, `"${ref}" deveria ter um pai`);
  const parent = await nodeById(this, node.parentId);
  const index = (parent.children ?? []).indexOf(id);
  assert.equal(
    index,
    (this.data.zBefore as number) - 1,
    `"${ref}" deveria descer um passo na ordem Z (antes: ${this.data.zBefore}, depois: ${index})`,
  );
});

Then("a operação conta como um único passo de undo", async function (this: PaprikaWorld) {
  await clickEmpty(this);
  await this.page.keyboard.press("Control+z");
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const parent = await nodeById(this, node.parentId);
  const index = (parent.children ?? []).indexOf(id);
  assert.equal(index, this.data.zBefore, "um único Ctrl+Z deveria desfazer a reordenação Z");
});

// ---------------------------------------------------------------- G4: modo foco e nudge configurável
// Modo foco: shortcuts.ts:175 registra Mod+\\ (escopo "app"); stage.tsx:238-263
// desmonta o StageToolbar e mostra o pill "Modo foco" + botão "Sair" sem
// desmontar o canvas. Nudge: NudgeStepPopover (zoom-bar.tsx, testid
// nudge-step-trigger) grava o passo no editor-store (paprika.nudge) e as setas
// leem o passo configurado (selection-ops.ts nudgePlan). O passo é definido no
// spinbutton "Pequeno (setas)" do popover (mesmo role usado em
// zoom-bar.test.tsx:166).

Then(
  "o pill {string} aparece com o botão {string}",
  async function (this: PaprikaWorld, label: string, exitLabel: string) {
    await this.page
      .getByText(label, { exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 5_000 });
    await this.page
      .getByRole("button", { name: exitLabel, exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then("o pill {string} desaparece", async function (this: PaprikaWorld, label: string) {
  await this.page
    .getByText(label, { exact: true })
    .first()
    .waitFor({ state: "hidden", timeout: 5_000 });
});

Then("o canvas continua montado", async function (this: PaprikaWorld) {
  await this.page
    .locator('[data-testid="viewport"]')
    .waitFor({ state: "visible", timeout: 5_000 });
});

When(
  "eu defino o passo pequeno de nudge como {int}",
  async function (this: PaprikaWorld, small: number) {
    await this.page.getByTestId("nudge-step-trigger").click();
    // PR #695 trocou o TextField(type=number) por NumberField do SDK (textbox +
    // inputmode=numeric, sem role spinbutton). Alinhar ao teste do produto
    // (zoom-bar.test.tsx usa getByRole("textbox", { name: "Small (Arrows)" })).
    const field = this.page.getByRole("dialog").getByRole("textbox", { name: /Pequeno/ });
    await field.waitFor({ state: "visible", timeout: 5_000 });
    await field.fill(String(small));
    await field.press("Enter");
  },
);
