// Canvas keyboard shortcut steps (qa/features/editor-canvas-shortcuts.feature).
// Behavior validated against apps/web/src/editor/shortcuts.ts and
// apps/web/src/adapters/canvas-keys.ts; rename and selection flows follow
// panels.e2e.test.ts / canvas.e2e.test.ts.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { clickEmpty, focusCanvas, getOrigin, isToolActive, nodeById, pollNode, pressMod, resolveNodeId } from "./editor-common.js";

/** Maps English BDD labels to the seeded pt-BR UI text for focus mode controls. */
const FOCUS_UI_PT = new Map<string, string>([
  ["Focus mode", "Modo foco"],
  ["Exit", "Sair"],
]);

// ---------------------------------------------------------------- Given / When

Given(
  "the frame {string} has children on the canvas",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    assert.ok((node.children ?? []).length > 0, `frame "${ref}" should have children in the fixture`);
  },
);

Given(
  "the frame {string} has three or more stacked children",
  async function (this: PaprikaWorld, ref: string) {
    const id = await resolveNodeId(this, ref);
    const node = await nodeById(this, id);
    const count = (node.children ?? []).length;
    assert.ok(count >= 3, `frame "${ref}" should have 3+ children, has ${count}`);
  },
);

When("I type {string} in the focused field", async function (this: PaprikaWorld, text: string) {
  await this.page.keyboard.type(text);
});

When("I press the right arrow once", async function (this: PaprikaWorld) {
  await focusCanvas(this);
  await this.page.keyboard.press("ArrowRight");
});

When("I press Shift+right arrow", async function (this: PaprikaWorld) {
  await focusCanvas(this);
  await this.page.keyboard.press("Shift+ArrowRight");
});

When("I turn off the header toggle", async function (this: PaprikaWorld) {
  // "Atalhos de uma tecla" toggle (editor-header.tsx: KeyboardSettings).
  await this.page.getByTestId("keyboard-settings").click();
  await this.page.getByRole("checkbox", { name: "Atalhos de uma tecla" }).click();
});

When("I reload the page", async function (this: PaprikaWorld) {
  await this.page.reload();
  await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 15_000 });
});

// ---------------------------------------------------------------- Then

Then("the {string} tool is active", async function (this: PaprikaWorld, label: string) {
  assert.ok(await isToolActive(this, label), `tool "${label}" should be active (aria-pressed)`);
});

Then("the {string} tool is NOT active", async function (this: PaprikaWorld, label: string) {
  assert.ok(!(await isToolActive(this, label)), `tool "${label}" should not be active`);
});

Then("the character {string} was typed in the field", async function (this: PaprikaWorld, text: string) {
  const value = await this.page.getByLabel("Nome da camada").inputValue();
  assert.ok(value.endsWith(text), `rename field should end with "${text}", got "${value}"`);
});

Then("single-key shortcuts remain disabled", async function (this: PaprikaWorld) {
  // Behavior over state: with the toggle off, "r" does not switch tools.
  await this.page.keyboard.press("r");
  assert.ok(!(await isToolActive(this, "Rectangle")), "R shortcut should stay disabled after toggling off");
});

Then("the node moves {int}px to the right", async function (this: PaprikaWorld, px: number) {
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const origin = getOrigin(this, id);
  assert.ok(origin, `no recorded origin for "${id}"`);
  assert.equal(node.x, origin.x + px, `node should have moved ${px}px to the right`);
  this.data.moveXs = [...((this.data.moveXs ?? []) as number[]), node.x];
});

Then("the node moved another {int}px to the right", async function (this: PaprikaWorld, px: number) {
  const id = this.data.lastSelectedId as string;
  const node = await nodeById(this, id);
  const xs = (this.data.moveXs ?? []) as number[];
  const previous = xs[xs.length - 1];
  assert.ok(previous !== undefined, `no previous move recorded for "${id}"`);
  assert.equal(node.x, previous + px, `node should have moved another ${px}px to the right`);
  this.data.moveXs = [...xs, node.x];
});

Then("a single Ctrl+Z undoes only the last move", async function (this: PaprikaWorld) {
  await clickEmpty(this);
  await pressMod(this.page, "z");
  const id = this.data.lastSelectedId as string;
  const xs = (this.data.moveXs ?? []) as number[];
  const expected = xs.length >= 2 ? xs[xs.length - 2] : xs[0];
  assert.ok(expected !== undefined, `no move history for "${id}"`);
  const node = await pollNode(this, () => nodeById(this, id), (n) => n.x === expected);
  assert.equal(node.x, expected, "a single Ctrl+Z should undo only the last move");
});

Then("the frame {string} becomes selected", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  await this.page
    .locator(`[data-layer-id="${id}"][aria-selected="true"]`)
    .waitFor({ state: "attached", timeout: 5_000 });
});

Then("the child {string} becomes selected", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  await this.page
    .locator(`[data-layer-id="${id}"][aria-selected="true"]`)
    .waitFor({ state: "attached", timeout: 5_000 });
});

Then("{string} moves down one step in Z order", async function (this: PaprikaWorld, ref: string) {
  const id = await resolveNodeId(this, ref);
  const node = await nodeById(this, id);
  assert.ok(node.parentId, `"${ref}" should have a parent`);
  const parent = await nodeById(this, node.parentId);
  const index = (parent.children ?? []).indexOf(id);
  assert.equal(
    index,
    (this.data.zBefore as number) - 1,
    `"${ref}" should move down one step in Z order (before: ${this.data.zBefore}, after: ${index})`,
  );
});

Then("the operation counts as a single undo step", async function (this: PaprikaWorld) {
  await clickEmpty(this);
  await pressMod(this.page, "z");
  const id = this.data.lastSelectedId as string;
  const index = await pollNode(
    this,
    async () => {
      const node = await nodeById(this, id);
      const parent = await nodeById(this, node.parentId);
      return (parent.children ?? []).indexOf(id);
    },
    (idx) => idx === this.data.zBefore,
  );
  assert.equal(index, this.data.zBefore, "a single Ctrl+Z should undo the Z reorder");
});

// ---------------------------------------------------------------- G4: focus mode and configurable nudge
// Focus mode: shortcuts.ts:175 registers Mod+\ ("app" scope); stage.tsx:238-263
// unmounts StageToolbar and shows the "Modo foco" pill + "Sair" button without
// unmounting the canvas. Nudge: NudgeStepPopover (zoom-bar.tsx, testid
// nudge-step-trigger) saves the step in editor-store (paprika.nudge) and arrow
// keys read the configured step (selection-ops.ts nudgePlan).

Then(
  "the {string} pill appears with the {string} button",
  async function (this: PaprikaWorld, label: string, exitLabel: string) {
    const uiLabel = FOCUS_UI_PT.get(label) ?? label;
    const uiExitLabel = FOCUS_UI_PT.get(exitLabel) ?? exitLabel;
    await this.page
      .getByText(uiLabel, { exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 5_000 });
    await this.page
      .getByRole("button", { name: uiExitLabel, exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 5_000 });
  },
);

Then("the {string} pill disappears", async function (this: PaprikaWorld, label: string) {
  const uiLabel = FOCUS_UI_PT.get(label) ?? label;
  await this.page
    .getByText(uiLabel, { exact: true })
    .first()
    .waitFor({ state: "hidden", timeout: 5_000 });
});

Then("the canvas remains mounted", async function (this: PaprikaWorld) {
  await this.page
    .locator('[data-testid="viewport"]')
    .waitFor({ state: "visible", timeout: 5_000 });
});

When(
  "I set the small nudge step to {int}",
  async function (this: PaprikaWorld, small: number) {
    await this.page.getByTestId("nudge-step-trigger").click();
    // PR #695 replaced TextField(type=number) with SDK NumberField (textbox +
    // inputmode=numeric, no spinbutton role). Align with the product test
    // (zoom-bar.test.tsx uses getByRole("textbox", { name: "Small (Arrows)" })).
    const field = this.page.getByRole("dialog").getByRole("textbox", { name: /Pequeno/ });
    await field.waitFor({ state: "visible", timeout: 5_000 });
    await field.fill(String(small));
    await field.press("Enter");
  },
);
