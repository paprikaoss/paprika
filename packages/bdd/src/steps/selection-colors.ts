// Selection colors panel steps (qa/features/surfaces-2-0.feature).
// Multi-selection flow verified in canvas.e2e.test.ts:680-691 ("Selecionar"
// mode + Ctrl+click on layer rows -> multi-panel with data-count="2"). The
// section lives in apps/web/src/components/frontends/properties-panel/sections/
// selection-colors-section.tsx: aggregates selection colors (selection-color-row,
// badge aria-label "N usos") and batch-replaces via ColorValueField
// (Popover -> CommitTextField labeled "Valor", commits on Enter/blur).
import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, revealLayer } from "./editor-common.js";

const SC_IDS = ["bdd-sc1", "bdd-sc2"] as const;

/** Maps English BDD labels to the seeded pt-BR UI text. */
const SECTION_UI_PT = new Map<string, string>([
  ["Selection colors", "Cores da seleção"],
  ["2 uses", "2 usos"],
  ["1 use", "1 uso"],
]);

/** fill may arrive as a string ("#rrggbb") or an object ({color}) depending on normalization. */
function fillOf(node: Record<string, unknown> | undefined): string | undefined {
  if (!node) return undefined;
  const fill = node.fill as unknown;
  if (typeof fill === "string") return fill;
  if (fill && typeof fill === "object") return (fill as { color?: string }).color;
  return undefined;
}

When(
  "the agent creates two rectangles {string} and {string} with fill {string}",
  async function (this: PaprikaWorld, nameA: string, nameB: string, fill: string) {
    await callAgentTool(this, "create_nodes", {
      nodes: [
        { type: "rect", id: SC_IDS[0], name: nameA, x: 1100, y: 150, width: 120, height: 90, fill },
        { type: "rect", id: SC_IDS[1], name: nameB, x: 1260, y: 150, width: 120, height: 90, fill },
      ],
    });
    for (const id of SC_IDS) {
      await this.page.waitForSelector(`[data-paprika-id="${id}"]`, { timeout: 15_000 });
    }
  },
);

When(
  "I enter select mode and select both nodes from the layers panel",
  async function (this: PaprikaWorld) {
    // Select mode: "Selecionar" button in the toolbar (canvas.e2e.test.ts:682).
    await this.page.getByRole("button", { name: "Selecionar", exact: true }).first().click();
    for (const [index, id] of SC_IDS.entries()) {
      await revealLayer(this, id);
      await this.page
        .locator(`[data-layer-id="${id}"]`)
        .click({
          position: { x: 70, y: 14 },
          ...(index > 0 ? { modifiers: ["ControlOrMeta"] as const } : {}),
        });
    }
    await this.page
      .locator('[data-testid="selection"][data-count="2"]')
      .waitFor({ state: "attached", timeout: 5_000 });
  },
);

Then(
  "the panel shows the {string} section with {string}",
  async function (this: PaprikaWorld, section: string, uses: string) {
    const uiSection = SECTION_UI_PT.get(section) ?? section;
    const uiUses = SECTION_UI_PT.get(uses) ?? uses;
    await this.page.getByText(uiSection, { exact: true }).first().waitFor({ state: "visible", timeout: 5_000 });
    await this.page.locator(`[aria-label="${uiUses}"]`).first().waitFor({ state: "attached", timeout: 5_000 });
  },
);

When("I replace the color with {string}", async function (this: PaprikaWorld, color: string) {
  // Color row trigger -> popover with the value input (CommitTextField).
  // exact:true avoids colliding with the picker's "Valor hexadecimal" input.
  await this.page.locator('[data-testid="selection-color-row"] button').first().click();
  const field = this.page.getByRole("dialog").getByLabel("Valor", { exact: true });
  await field.waitFor({ state: "visible", timeout: 5_000 });
  await field.fill(color);
  await field.press("Enter");
});

Then(
  "both rectangles have fill {string}",
  async function (this: PaprikaWorld, fill: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    for (const id of SC_IDS) {
      const actual = fillOf(Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined);
      assert.equal(
        actual?.toLowerCase(),
        fill.toLowerCase(),
        `fill of "${id}" should be ${fill}, got ${actual ?? "missing"}`,
      );
    }
  },
);

Then(
  "both rectangles revert to {string}",
  async function (this: PaprikaWorld, fill: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    for (const id of SC_IDS) {
      const actual = fillOf(Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined);
      assert.equal(
        actual?.toLowerCase(),
        fill.toLowerCase(),
        `after undo, fill of "${id}" should be ${fill}, got ${actual ?? "missing"}`,
      );
    }
  },
);
