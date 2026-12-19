import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { PaprikaWorld } from "../world.js";

// Import dinâmico: evita o require() de vitest pelo cucumber-js (ver hooks.ts).
// Três níveis acima: src/steps → src → packages/bdd → packages.
async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function ensureAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-agente", world.clients);
  }
  return world.agent;
}

async function callToolText(world: PaprikaWorld, tool: string, args: Record<string, unknown>): Promise<string> {
  const { callTool } = await seededCanvasModule();
  const client = await ensureAgent(world);
  const result = await callTool(client, tool, args);
  const blocks: ReadonlyArray<{ type?: string; text?: string }> = result.content;
  return blocks.find((c) => c.type === "text")?.text ?? "";
}

async function waitForNode(world: PaprikaWorld, id: string, state: "visible" | "detached" = "visible") {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, { state, timeout: 15_000 });
}

// ---------------------------------------------------------------- Contexto

Given("que o canvas está aberto na página inicial", async function (this: PaprikaWorld) {
  // openSeededCanvas já deixou o canvas aberto no workspace ativo da fixture demo.
  await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]');
});

// ---------------------------------------------------------------- Quando

When(
  "o agente chama create_nodes com um retângulo nomeado {string}",
  async function (this: PaprikaWorld, name: string) {
    this.data.cardId = "bdd-card";
    await callToolText(this, "create_nodes", {
      nodes: [{ type: "rect", id: this.data.cardId, name, width: 200, height: 120, fill: "#ff6600" }],
    });
    await waitForNode(this, this.data.cardId);
  },
);

When(
  "o agente chama create_nodes com batch agrupando 5 retângulos",
  async function (this: PaprikaWorld) {
    const ids: readonly string[] = ["bdd-b1", "bdd-b2", "bdd-b3", "bdd-b4", "bdd-b5"] as const;
    this.data.batchIds = ids;
    await callToolText(this, "create_nodes", {
      nodes: ids.map((id: string, i: number) => ({
        type: "rect",
        id,
        name: `Lote ${i + 1}`,
        width: 80,
        height: 60,
        fill: "#339966",
        x: 40 + i * 100,
        y: 400,
      })),
    });
    for (const id of ids) await waitForNode(this, id);
  },
);

When(
  "o agente chama create_nodes criando um frame {string}",
  async function (this: PaprikaWorld, name: string) {
    this.data.frameId = "bdd-header";
    await callToolText(this, "create_nodes", {
      nodes: [{ type: "frame", id: this.data.frameId, name, width: 320, height: 120, fill: "#ffffff" }],
    });
    await waitForNode(this, this.data.frameId);
  },
);

When(
  "o agente chama step_history com direction {string}",
  async function (this: PaprikaWorld, direction: string) {
    await callToolText(this, "step_history", { direction });
  },
);

When("o agente chama get_document_outline", async function (this: PaprikaWorld) {
  this.data.outline = await callToolText(this, "get_document_outline", {});
});

// ---------------------------------------------------------------- Então

Then(
  "o nó {string} aparece no canvas",
  async function (this: PaprikaWorld, _name: string) {
    await waitForNode(this, this.data.cardId);
  },
);

Then(
  "get_document_outline lista o nó {string}",
  async function (this: PaprikaWorld, name: string) {
    const outline = await callToolText(this, "get_document_outline", {});
    assert.ok(outline.includes(name), `get_document_outline não lista "${name}"`);
  },
);

Then(
  "os 5 retângulos desaparecem de uma só vez",
  async function (this: PaprikaWorld) {
    for (const id of this.data.batchIds as readonly string[]) {
      await waitForNode(this, id, "detached");
    }
  },
);

Then(
  "o frame {string} é removido do canvas",
  async function (this: PaprikaWorld, _name: string) {
    await waitForNode(this, this.data.frameId, "detached");
  },
);

Then(
  "a resposta inicia com a linha 'workspace <id> \"<nome>\"'",
  async function (this: PaprikaWorld) {
    const first = String(this.data.outline).split("\n")[0] ?? "";
    assert.match(first, /^workspace \S+ ".+"/, `primeira linha inesperada: ${first}`);
  },
);

Then(
  "inclui a linha {string} indicando wasm ou dom",
  async function (this: PaprikaWorld, prefixo: string) {
    assert.ok(String(this.data.outline).includes(prefixo), `outline sem a linha "${prefixo}"`);
  },
);
