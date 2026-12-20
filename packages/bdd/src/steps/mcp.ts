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

// ---------------------------------------------------------------- Presença do agente no canvas
//
// O canvas desenha [data-testid="agent-cursor"] por agente do roster
// (apps/web/src/editor/canvas-collab.tsx): presença ouvida nos últimos 120s (AGENT_SHOW_MS);
// ocioso após 15s (AGENT_IDLE_MS) ganha data-idle + opacidade 45%. O ticker de 2s
// (COLLAB_TICK_MS) reavalia o idle mesmo sem mensagens novas. release_nodes limpa a presença
// no servidor (server/internal/server/presence_release_test.go) e o cursor sai do DOM.
// Só tool calls com alvo de nó desenham o cursor (PresenceTargets): structured.created ou as
// chaves ids/id/rootId/componentId/within/parentId nos args.

async function cursorBoxOf(world: PaprikaWorld, agentId: string): Promise<{ x: number; y: number } | null> {
  // NÃO medir o container [data-testid="agent-cursor"]: ele é o root estático do AgentMark
  // (box 0x0, posição de fluxo, nunca se move). A seta do cursor é o svg dentro do filho
  // posicionado por style.translate no canto INFERIOR DIREITO da união dos boxes do agente
  // (agent-cursors.tsx, tipX/tipY). O viewBox "0 0 18 22" identifica a seta sem ambiguidade
  // (o ícone do tag também é um svg).
  const el = world.page
    .locator(`[data-testid="agent-cursor"][data-agent="${agentId}"] svg[viewBox="0 0 18 22"]`)
    .first();
  if ((await el.count()) === 0) return null;
  return await el.boundingBox(); // null quando display:none (cursor escondido pelo overlay)
}

async function waitForCursorBox(world: PaprikaWorld, agentId: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const box = await cursorBoxOf(world, agentId);
    if (box) return box;
    if (Date.now() > deadline) throw new Error(`cursor do agente "${agentId}" não ficou visível no canvas`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function waitForCursorBoxMoved(
  world: PaprikaWorld,
  agentId: string,
  from: { x: number; y: number },
  timeoutMs: number,
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const box = await cursorBoxOf(world, agentId);
    if (box && (Math.abs(box.x - from.x) > 2 || Math.abs(box.y - from.y) > 2)) return box;
    if (Date.now() > deadline) {
      throw new Error(`cursor do agente "${agentId}" não se moveu a partir de ${JSON.stringify(from)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

Given(
  "que o agente chamou uma ferramenta com alvo, como get_nodes",
  async function (this: PaprikaWorld) {
    // get_nodes usa a chave "ids" nos args — PresenceTargets vira o alvo e o cursor é desenhado
    // no canto do nó ("login" é frame raiz da fixture, visível na página inicial).
    await callToolText(this, "get_nodes", { ids: ["login"] });
    const el = this.page.locator('[data-testid="agent-cursor"]').first();
    await el.waitFor({ state: "attached", timeout: 10_000 });
    this.data.agentCursorId = await el.getAttribute("data-agent");
    assert.ok(this.data.agentCursorId, "cursor do agente sem atributo data-agent");
  },
);

When("o agente para de chamar ferramentas por 15 segundos", async function (this: PaprikaWorld) {
  await this.page.waitForTimeout(16_000);
});

Then("o cursor do agente desvanece no canvas", async function (this: PaprikaWorld) {
  await this.page
    .locator(`[data-testid="agent-cursor"][data-agent="${this.data.agentCursorId}"][data-idle]`)
    .waitFor({ state: "attached", timeout: 20_000 });
});

When("o agente chama release_nodes", async function (this: PaprikaWorld) {
  await callToolText(this, "release_nodes", {});
});

Then("a presença do agente é limpa imediatamente", async function (this: PaprikaWorld) {
  const sel = `[data-testid="agent-cursor"][data-agent="${this.data.agentCursorId}"]`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    if ((await this.page.locator(sel).count()) === 0) return;
    if (Date.now() > deadline) {
      throw new Error(`presença "${String(this.data.agentCursorId)}" ainda no canvas após release_nodes`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
});

When(
  "o agente chama uma ferramenta de leitura com alvo, como get_nodes, em dois nós diferentes",
  async function (this: PaprikaWorld) {
    await ensureAgent(this);
    // Escolhe dois nós REALMENTE renderizados na página atual (via [data-paprika-id]).
    // rootIds pode conter frames de outras páginas — o cursor só é desenhado para
    // nós com box na página atual (PresenceTargets + visibleBox em agent-cursors.tsx).
    // O cursor fica no canto INFERIOR DIREITO da união dos boxes (tipX/tipY), então a
    // comparação de pares usa os bottom-right corners (>2px) para o movimento ser visível.
    const candidates = await this.page.evaluate(() => {
      const out: { id: string; bx: number; by: number }[] = [];
      for (const el of document.querySelectorAll("[data-paprika-id]")) {
        const id = el.getAttribute("data-paprika-id");
        if (!id) continue;
        const r = el.getBoundingClientRect();
        out.push({ id, bx: r.x + r.width, by: r.y + r.height });
      }
      return out;
    });
    let idA = "";
    let idB = "";
    for (const a of candidates) {
      for (const b of candidates) {
        if (a.id !== b.id && (Math.abs(a.bx - b.bx) > 2 || Math.abs(a.by - b.by) > 2)) {
          idA = a.id;
          idB = b.id;
          break;
        }
      }
      if (idA) break;
    }
    assert.ok(idA && idB, "nenhum par de nós renderizados na página atual com cantos inferiores direitos distintos");

    await callToolText(this, "get_nodes", { ids: [idA] });
    const el = this.page.locator('[data-testid="agent-cursor"]').first();
    await el.waitFor({ state: "attached", timeout: 10_000 });
    this.data.agentCursorId = await el.getAttribute("data-agent");
    this.data.cursorBoxA = await waitForCursorBox(this, String(this.data.agentCursorId), 10_000);

    // segunda tool call com outro alvo: o cursor se move para o canto do nó B
    await callToolText(this, "get_nodes", { ids: [idB] });
    this.data.cursorBoxB = await waitForCursorBoxMoved(
      this,
      String(this.data.agentCursorId),
      this.data.cursorBoxA as { x: number; y: number },
      10_000,
    );
  },
);

Then("o cursor de presença do agente se move no canvas", async function (this: PaprikaWorld) {
  const a = this.data.cursorBoxA as { x: number; y: number } | null;
  const b = this.data.cursorBoxB as { x: number; y: number } | null;
  assert.ok(a && b, `esperava posição antes/depois, recebi A=${JSON.stringify(a)} B=${JSON.stringify(b)}`);
  assert.ok(
    Math.abs(a!.x - b!.x) > 2 || Math.abs(a!.y - b!.y) > 2,
    `cursor parado entre as duas tool calls: A=${JSON.stringify(a)} B=${JSON.stringify(b)}`,
  );
});

// ---------------------------------------------------------------- G4: combine_paths / layoutGrow
// combine_paths: server/contract/mcp.json ({ids, operation, id}); o resultado é
// um path e os insumos são consumidos (boolean_test.go cobre a geometria em Go;
// aqui prova-se a fiação MCP → documento → undo). layoutGrow: packages/core/src/
// style.ts — filho com layoutGrow:1 ocupa o espaço restante do frame row; a
// largura é verificada pela caixa renderizada (boundingBox), não pelo valor
// declarado.

When(
  "o agente cria dois retângulos sobrepostos {string} e {string}",
  async function (this: PaprikaWorld, nameA: string, nameB: string) {
    this.data.unionIds = ["bdd-union-a", "bdd-union-b"] as const;
    await callToolText(this, "create_nodes", {
      nodes: [
        { type: "rect", id: "bdd-union-a", name: nameA, x: 900, y: 150, width: 100, height: 100, fill: "#339966" },
        { type: "rect", id: "bdd-union-b", name: nameB, x: 950, y: 200, width: 100, height: 100, fill: "#339966" },
      ],
    });
    await waitForNode(this, "bdd-union-a");
    await waitForNode(this, "bdd-union-b");
  },
);

When(
  "o agente chama combine_paths com operation {string}",
  async function (this: PaprikaWorld, operation: string) {
    this.data.combineResult = await callToolText(this, "combine_paths", {
      ids: [...(this.data.unionIds as readonly string[])],
      operation,
      id: "bdd-union-result",
    });
  },
);

Then(
  "resta um único nó do tipo {string}",
  async function (this: PaprikaWorld, type: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const result = doc.nodes["bdd-union-result"];
    assert.ok(result, "o nó resultante de combine_paths não existe no documento");
    assert.equal(result.type, type, `o resultado deveria ser do tipo "${type}", está "${result.type}"`);
    for (const id of this.data.unionIds as readonly string[]) {
      assert.ok(!doc.nodes[id], `o insumo "${id}" deveria ter sido consumido pela união`);
    }
  },
);

Then(
  "get_document_outline não lista mais os retângulos originais",
  async function (this: PaprikaWorld) {
    const outline = await callToolText(this, "get_document_outline", {});
    for (const id of this.data.unionIds as readonly string[]) {
      assert.ok(!outline.includes(id), `get_document_outline ainda lista "${id}" após a união`);
    }
  },
);

Then(
  "os dois retângulos voltam ao canvas",
  async function (this: PaprikaWorld) {
    for (const id of this.data.unionIds as readonly string[]) {
      await waitForNode(this, id);
    }
  },
);

When(
  "o agente cria um frame row {string} com dois filhos de 100px e layoutGrow 1 no segundo",
  async function (this: PaprikaWorld, name: string) {
    this.data.growChildId = "bdd-grow-b";
    await callToolText(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-grow-frame",
          name,
          x: 900,
          y: 400,
          width: 400,
          height: 80,
          layout: { mode: "row", gap: 0, padding: 0 },
          children: [
            { type: "rect", id: "bdd-grow-a", name: "Fixo", x: 0, y: 0, width: 100, height: 80, fill: "#339966" },
            { type: "rect", id: "bdd-grow-b", name: "Grow", x: 0, y: 0, width: 100, height: 80, layoutGrow: 1, fill: "#cc4444" },
          ],
        },
      ],
    });
    await waitForNode(this, "bdd-grow-frame");
    await waitForNode(this, "bdd-grow-b");
  },
);

When(
  "o agente define layoutGrow {int} no filho com layoutGrow",
  async function (this: PaprikaWorld, grow: number) {
    // Contrato: layoutGrow (number >= 0, omit = 0) — 0 desliga o flex-grow e
    // o filho volta ao tamanho próprio do eixo principal.
    await callToolText(this, "update_nodes", {
      updates: [{ id: this.data.growChildId as string, props: { layoutGrow: grow } }],
    });
  },
);

Then(
  "o filho com layoutGrow mede {int}px de largura",
  async function (this: PaprikaWorld, width: number) {
    const id = this.data.growChildId as string;
    const frameId = "bdd-grow-frame";
    // O zoom do canvas pode não ser 100% (fit-to-content): a caixa absoluta
    // depende do zoom. Comparamos a proporção entre a caixa do filho e a do
    // frame row (400px declarados no Quando), que é invariante de zoom.
    const expectedRatio = width / 400;
    let childBox: { width: number } | null = null;
    let frameBox: { width: number } | null = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      childBox = await this.page.locator(`[data-paprika-id="${id}"]`).boundingBox();
      frameBox = await this.page.locator(`[data-paprika-id="${frameId}"]`).boundingBox();
      if (
        childBox &&
        frameBox &&
        frameBox.width > 0 &&
        Math.abs(childBox.width / frameBox.width - expectedRatio) <= 0.01
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.ok(childBox && frameBox, `os nós "${id}"/"${frameId}" não foram renderizados no canvas`);
    const ratio = childBox.width / frameBox.width;
    assert.ok(
      Math.abs(ratio - expectedRatio) <= 0.01,
      `o filho com layoutGrow deveria ocupar ${(expectedRatio * 100).toFixed(0)}% do frame ` +
        `row de 400px (filho ${childBox.width.toFixed(1)}px / frame ${frameBox.width.toFixed(1)}px ` +
        `= ${(ratio * 100).toFixed(1)}%)`,
    );
  },
);
