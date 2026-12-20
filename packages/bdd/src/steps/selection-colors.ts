// Steps do painel "Cores da seleção" (qa/features/superficies-2-0.feature).
// Fluxo de multi-seleção comprovado em canvas.e2e.test.ts:680-691 (modo
// "Selecionar" + Ctrl+clique nas linhas de camada → multi-panel com
// data-count="2"). A seção vive em
// apps/web/src/components/frontends/properties-panel/sections/
// selection-colors-section.tsx: agrupa as cores da seleção (selection-color-row,
// badge aria-label "N usos") e substitui em lote via ColorValueField
// (Popover → CommitTextField rotulado "Valor", commita em Enter/blur).
import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, revealLayer } from "./editor-common.js";

const SC_IDS = ["bdd-sc1", "bdd-sc2"] as const;

/** fill pode chegar como string ("#rrggbb") ou objeto ({color}) conforme a normalização. */
function fillOf(node: Record<string, unknown> | undefined): string | undefined {
  if (!node) return undefined;
  const fill = node.fill as unknown;
  if (typeof fill === "string") return fill;
  if (fill && typeof fill === "object") return (fill as { color?: string }).color;
  return undefined;
}

When(
  "o agente cria dois retângulos {string} e {string} com fill {string}",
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
  "eu entro no modo seleção e seleciono os dois nós pelas camadas",
  async function (this: PaprikaWorld) {
    // Modo seleção: botão "Selecionar" da toolbar (canvas.e2e.test.ts:682).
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
  "o painel mostra a seção {string} com {string}",
  async function (this: PaprikaWorld, section: string, uses: string) {
    await this.page.getByText(section, { exact: true }).first().waitFor({ state: "visible", timeout: 5_000 });
    await this.page.locator(`[aria-label="${uses}"]`).first().waitFor({ state: "attached", timeout: 5_000 });
  },
);

When("eu substituo a cor por {string}", async function (this: PaprikaWorld, color: string) {
  // Gatilho da linha de cor → popover com o campo de valor (CommitTextField).
  // exact:true evita colidir com o input do picker ("Valor hexadecimal").
  await this.page.locator('[data-testid="selection-color-row"] button').first().click();
  const field = this.page.getByRole("dialog").getByLabel("Valor", { exact: true });
  await field.waitFor({ state: "visible", timeout: 5_000 });
  await field.fill(color);
  await field.press("Enter");
});

Then(
  "os dois retângulos ficam com fill {string}",
  async function (this: PaprikaWorld, fill: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    for (const id of SC_IDS) {
      const actual = fillOf(doc.nodes[id]);
      assert.equal(
        actual?.toLowerCase(),
        fill.toLowerCase(),
        `o fill de "${id}" deveria ser ${fill}, está ${actual ?? "ausente"}`,
      );
    }
  },
);

Then(
  "os dois retângulos voltam a ser {string}",
  async function (this: PaprikaWorld, fill: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    for (const id of SC_IDS) {
      const actual = fillOf(doc.nodes[id]);
      assert.equal(
        actual?.toLowerCase(),
        fill.toLowerCase(),
        `após undo, o fill de "${id}" deveria ser ${fill}, está ${actual ?? "ausente"}`,
      );
    }
  },
);