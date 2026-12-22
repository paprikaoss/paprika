// Steps dos spacing handles (qa/features/spacing-handles.feature).
// Comportamento validado contra overlays/spacing-handles.tsx +
// gestures/spacing-handle.ts e o spec handle-hints.e2e.test.ts
// ([data-spacing="padding-top"], [data-spacing="gap-0"], hint "Padding superior").
// Cada cenário cria um frame controlado via agente MCP (padding 0, gap 0,
// 2 filhos) — payload no formato do spec de handle-hints.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { agentUpdate, callAgentTool, nodeById, selectLayerViaPanel } from "./editor-common.js";

const FRAME_ID = "bdd-spacing-frame";
const COMP_ID = "bdd-spacing-component";
const INSTANCE_ID = "bdd-spacing-instance";

/** Cria o frame controlado (auto-layout, padding 0, gap 0, 2 filhos) e o seleciona.
 *  O frame fica em x:600/y:400 — área livre da fixture (login 0..390, plano
 *  460..780×0..360) — e a câmera é reenquadrada ("Enquadrar") porque a câmera
 *  inicial só enquadra a fixture: sem isso o frame ficaria fora da área do
 *  canvas ([data-viewport] x=249..1119 com o inspetor aberto) e as barras de
 *  spacing cairiam sob o painel direito (diagnóstico do run 4). */
async function spacingFrame(world: PaprikaWorld) {
  await callAgentTool(world, "create_nodes", {
    nodes: [
      {
        type: "frame",
        id: FRAME_ID,
        name: "Frame spacing BDD",
        x: 600,
        y: 400,
        width: 320,
        height: 200,
        fill: "#1e2336",
        // Row: a barra de vão fica vertical e o arrasto para a direita edita o gap
        // (mesmo eixo do spec de handle-hints, frame "h-row").
        layout: { mode: "row", gap: 0, padding: 0 },
        children: [
          { type: "rect", id: "bdd-spacing-a", name: "A", width: 80, height: 60, fill: "#2a3150" },
          { type: "rect", id: "bdd-spacing-b", name: "B", width: 80, height: 60, fill: "#2a3150" },
        ],
      },
    ],
  });
  await world.page.waitForSelector(`[data-paprika-id="${FRAME_ID}"]`, { timeout: 15_000 });
  await selectLayerViaPanel(world, FRAME_ID);
  // O botão "Enquadrar" (toolbar "Zoom"; zoomBarPtBR.fit) ajusta a câmera ao
  // conteúdo total — pode animar, por isso a espera extra de estabilidade.
  const fitButton = world.page.getByRole("button", { name: "Enquadrar" });
  assert.ok(
    (await fitButton.count()) >= 1,
    "o botão de enquadrar (aria-label Enquadrar) não foi encontrado no canvas",
  );
  await fitButton.first().click();
  // Espera a selection box e as barras de spacing antes de calcular
  // coordenadas (o modelo dos handles é computado após o commit da seleção —
  // useLayoutEffect em spacing-handles.tsx).
  await world.page.locator(`[data-selection-box="${FRAME_ID}"]`).waitFor({ state: "attached", timeout: 10_000 });
  await world.page.locator('[data-spacing="padding-top"]').waitFor({ state: "visible", timeout: 10_000 });
  await world.page.waitForTimeout(500);
}

async function spacingFrameNode(world: PaprikaWorld): Promise<Record<string, any>> {
  return nodeById(world, FRAME_ID);
}

/**
 * Zoom efetivo do canvas. A câmera publica `--view-zoom` no overlay
 * (view-store.ts:81); o gesto de spacing converte px de tela em px do mundo
 * (÷ zoom), então o delta do drag é escalado para acertar o valor esperado.
 */
async function canvasZoom(world: PaprikaWorld, selector: string): Promise<number> {
  return world.page.locator(selector).first().evaluate((el) => {
    const raw = getComputedStyle(el).getPropertyValue("--view-zoom").trim();
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : 1;
  });
}

/**
 * O hint de spacing só existe no DOM com o pointer sobre a barra (150ms após
 * pointerenter — HINT_DELAY_MS em handle-hint.tsx). O spec de referência
 * (handle-hints.e2e.test.ts) espera o TEXTO do hint, não visibilidade Playwright.
 */
async function spacingHintText(world: PaprikaWorld): Promise<string | null> {
  return world.page.evaluate(() => {
    const el = document.querySelector('[data-testid="spacing-hint"]');
    const text = el?.textContent?.trim() ?? "";
    return text.length > 0 ? text : null;
  });
}

/**
 * Centro da barra validado com elementFromPoint (padrão cursorAt do spec):
 * se outro elemento estiver por cima do ponto, relê o boundingBox (a câmera
 * pode ter se movido entre a leitura e o hover).
 */
async function barCenter(world: PaprikaWorld, selector: string) {
  const page = world.page;
  let lastDiag = "";
  let prev: { x: number; y: number } | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box, `a barra ${selector} não está visível no canvas`);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Estabilidade: a câmera pode ainda estar assentando (fit animado);
    // enquanto o centro se move, só relê sem gastar o hit-test.
    if (prev && Math.abs(prev.x - cx) > 2) {
      prev = { x: cx, y: cy };
      await page.waitForTimeout(150);
      continue;
    }
    prev = { x: cx, y: cy };
    const diag = await page.evaluate(
      ([x, y, sel]) => {
        const el = document.elementFromPoint(x, y);
        const vp = document.querySelector("[data-viewport]");
        const vpBox = vp ? vp.getBoundingClientRect() : null;
        const zoomRaw = getComputedStyle(document.documentElement).getPropertyValue("--view-zoom").trim();
        const info = {
          top: el
            ? `${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 80)}" parent="${el.parentElement?.tagName.toLowerCase()}.${String(el.parentElement?.className).slice(0, 40)}"`
            : "null",
          viewport: vpBox ? `x=${Math.round(vpBox.x)} y=${Math.round(vpBox.y)} w=${Math.round(vpBox.width)} h=${Math.round(vpBox.height)}` : "none",
          zoom: zoomRaw || "unset",
          win: `${window.innerWidth}x${window.innerHeight}`,
        };
        if (!el) return `null (ponto fora do viewport) | ${JSON.stringify(info)}`;
        if (el.closest(sel)) return "HIT";
        return `top: ${info.top} | ${JSON.stringify(info)}`;
      },
      [cx, cy, selector] as const,
    );
    if (diag === "HIT") return { cx, cy };
    lastDiag = `tentativa ${attempt + 1}: ponto=(${Math.round(cx)},${Math.round(cy)}) box=(${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)}x${Math.round(box.height)}) ${diag}`;
    await page.waitForTimeout(150);
  }
  throw new Error(`nenhum ponto livre sobre ${selector} — ${lastDiag}`);
}

/**
 * Passa o mouse na barra até o hint aparecer (padrão do spec handle-hints:
 * poll do texto), então arrasta em passos. O pointerdown no handle inicia o
 * gesto de spacing (stepSpacing, packages/core); o pointerup comita como um
 * único passo. dx/dy são px de tela; alt aciona a edição dos 4 lados.
 */
async function dragSpacingBar(world: PaprikaWorld, selector: string, dx: number, dy: number, alt = false) {
  const page = world.page;
  const { cx, cy } = await barCenter(world, selector);
  const zoom = await canvasZoom(world, selector);
  let hint: string | null = null;
  for (let attempt = 0; attempt < 3 && !hint; attempt++) {
    if (attempt > 0) {
      // Sai e volta para forçar pointerleave/pointerenter limpos.
      await page.mouse.move(cx - 30, cy - 30);
    }
    await page.mouse.move(cx, cy);
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && !hint) {
      hint = await spacingHintText(world);
      if (!hint) await page.waitForTimeout(100);
    }
  }
  assert.ok(
    hint,
    `o hint de spacing não apareceu ao passar o mouse sobre ${selector} (barra fora do canvas ou coberta?)`,
  );
  const versionBefore = await world.session!.external.version();
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(cx + dx * zoom, cy + dy * zoom, { steps: 5 });
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
  // Aguarda o commit assíncrono via WebSocket refletir na versão do servidor
  // antes do passo seguinte (evita corrida entre drag, Ctrl+Z e leitura HTTP).
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if ((await world.session!.external.version()) > versionBefore) return;
    await page.waitForTimeout(50);
  }
}

// ---------------------------------------------------------------- Given

Given(
  "que o canvas está aberto com um frame com auto-layout selecionado",
  async function (this: PaprikaWorld) {
    await spacingFrame(this);
  },
);

Given("que o frame selecionado está travado", async function (this: PaprikaWorld) {
  await agentUpdate(this, FRAME_ID, { locked: true });
  const node = await spacingFrameNode(this);
  assert.equal(node.locked, true, `o frame ${FRAME_ID} deveria estar travado`);
  // Mantém o frame selecionado para confirmar que a ocultação vem do lock, não de desseleção.
  await selectLayerViaPanel(this, FRAME_ID);
});

Given(
  "que o nó selecionado é uma instância de componente",
  async function (this: PaprikaWorld) {
    // Cria um componente local destravado com auto-layout e instancia no canvas
    // para validar que ser instância, por si só, oculta as barras de spacing.
    await callAgentTool(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: COMP_ID,
          name: "Componente spacing BDD",
          x: 600,
          y: 660,
          width: 240,
          height: 120,
          fill: "#1e2336",
          layout: { mode: "row", gap: 8, padding: 8 },
          children: [
            { type: "rect", id: "bdd-spacing-comp-a", name: "CA", width: 60, height: 40, fill: "#2a3150" },
            { type: "rect", id: "bdd-spacing-comp-b", name: "CB", width: 60, height: 40, fill: "#2a3150" },
          ],
        },
      ],
    });
    await callAgentTool(this, "create_component", { id: COMP_ID });
    await callAgentTool(this, "create_instance", {
      componentId: COMP_ID,
      id: INSTANCE_ID,
      name: "Instância spacing BDD",
      x: 900,
      y: 660,
    });
    await this.page.waitForSelector(`[data-paprika-id="${INSTANCE_ID}"]`, { timeout: 15_000 });
    const inst = await nodeById(this, INSTANCE_ID);
    assert.equal(inst.instanceOf, COMP_ID, `o nó ${INSTANCE_ID} deveria ser instância de ${COMP_ID}`);
    assert.ok(!inst.locked, `a instância ${INSTANCE_ID} não deveria estar travada`);
    await selectLayerViaPanel(this, INSTANCE_ID);
    await this.page
      .locator(`[data-selection-box="${INSTANCE_ID}"]`)
      .waitFor({ state: "attached", timeout: 10_000 });
  },
);

// ---------------------------------------------------------------- Quando

When(
  "eu arrasto a barra de padding do topo em {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="padding-top"]', 0, px);
  },
);

When(
  "eu seguro Alt e arrasto a barra de padding do topo em {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="padding-top"]', 0, px, true);
  },
);

When(
  "eu arrasto a barra de vão para a direita em {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="gap-0"]', px, 0);
  },
);

When("eu clico na barra de padding sem arrastar", async function (this: PaprikaWorld) {
  this.data.versionBeforeClick = await this.session!.external.version();
  await this.page.locator('[data-spacing="padding-top"]').click();
});

// ---------------------------------------------------------------- Então

/**
 * Normaliza `layout.padding` para [top, right, bottom, left]. O core aceita
 * escalar (todos os lados), [vertical, horizontal] ou o array de 4 (schema.ts:90)
 * e grava a forma canônica: o drag com Alt (4 lados iguais) grava escalar.
 */
function paddingOf(node: Record<string, any>): number[] {
  const p = node.layout?.padding;
  if (typeof p === "number") return [p, p, p, p];
  if (Array.isArray(p)) {
    if (p.length === 2) return [p[0], p[1], p[0], p[1]];
    if (p.length === 4) return [p[0], p[1], p[2], p[3]];
  }
  return [0, 0, 0, 0];
}

/**
 * Faz polling no nó do frame no servidor até que o predicado seja satisfeito
 * (ou esgote o timeout), evitando corridas entre commits assíncronos via WS
 * (drag / Ctrl+Z) e leituras HTTP subsequentes.
 */
async function pollSpacingFrame(
  world: PaprikaWorld,
  predicate: (node: Record<string, any>) => boolean,
  timeoutMs = 5_000,
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  let node = await spacingFrameNode(world);
  while (!predicate(node) && Date.now() < deadline) {
    await world.page.waitForTimeout(50);
    node = await spacingFrameNode(world);
  }
  return node;
}

Then("o padding top do frame é {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => paddingOf(n)[0] === px);
  const padding = paddingOf(node);
  assert.equal(padding[0], px, `o padding top deveria ser ${px}, está ${JSON.stringify(node.layout?.padding)}`);
});

Then("os outros três lados permanecem 0", async function (this: PaprikaWorld) {
  const node = await spacingFrameNode(this);
  const padding = paddingOf(node);
  assert.deepEqual(padding.slice(1), [0, 0, 0], `os outros lados deveriam ser 0: ${JSON.stringify(node.layout?.padding)}`);
});

Then("os quatro lados do padding são {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => {
    const p = paddingOf(n);
    return p[0] === px && p[1] === px && p[2] === px && p[3] === px;
  });
  const padding = paddingOf(node);
  assert.deepEqual(padding, [px, px, px, px], `os quatro lados deveriam ser ${px}: ${JSON.stringify(node.layout?.padding)}`);
});

Then("o padding volta ao valor original em um único undo", async function (this: PaprikaWorld) {
  const node = await pollSpacingFrame(this, (n) => paddingOf(n)[0] === 0);
  const padding = paddingOf(node);
  assert.equal(
    padding[0],
    0,
    `o padding top deveria voltar a 0 após um único undo: ${JSON.stringify(node.layout?.padding)}`,
  );
});

Then("o layout.gap do frame é {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => n.layout?.gap === px);
  assert.equal(node.layout?.gap, px, `o gap deveria ser ${px}, está ${node.layout?.gap}`);
});

Then("a versão do documento não muda", async function (this: PaprikaWorld) {
  const version = await this.session!.external.version();
  assert.equal(version, this.data.versionBeforeClick, "a versão do documento não deveria mudar");
});

Then("as barras de spacing não são exibidas", async function (this: PaprikaWorld) {
  await this.page
    .locator('[data-testid="spacing-handles"]')
    .waitFor({ state: "detached", timeout: 10_000 });
  const bars = await this.page.locator("[data-spacing]").count();
  assert.equal(bars, 0, `as barras de spacing deveriam estar ocultas, mas ${bars} permanecem visíveis`);
});