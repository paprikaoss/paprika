// Steps BDD para Vetores Avançados (PR #744) e Snapping Vetorial + Estilo Hand-Drawn (PR #741).
// Contratos conferidos em server/contract/mcp.json, packages/core/src/{mirror,shapeBuilder,vectorNetwork,sketch}.ts
// e apps/web/src/components/frontends/canvas/{snap,gestures/path-edit,overlays/path-edit}.ts(x).
import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, ensureAgent, nodeById, selectLayerViaPanel } from "./editor-common.js";

type ToolBlock = {
  type?: string;
  text?: string;
};

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<ToolBlock>;
};

type MirrorNodeState = {
  x: number;
  y: number;
  d?: string;
  rotation?: number;
  children?: string[];
};

type ShapeBuilderInspectResult = {
  total: number;
  regions: ReadonlyArray<{
    index: number;
    area: number;
    sources: ReadonlyArray<string>;
  }>;
};

async function callOk(world: PaprikaWorld, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
  const res = (await callAgentTool(world, tool, args)) as ToolResult;
  const text = res.content?.find((c) => c.type === "text")?.text ?? "";
  assert.ok(!res.isError, `ferramenta MCP ${tool} falhou: ${text}`);
  return res;
}

function textOf(res: ToolResult): string {
  return res.content?.find((c) => c.type === "text")?.text ?? "";
}

function jsonOf<T>(res: ToolResult): T {
  const raw = textOf(res);
  assert.ok(raw.length > 0, "resposta MCP sem conteúdo textual JSON");
  return JSON.parse(raw) as T;
}

async function pollUntil(fn: () => Promise<void>, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      await fn();
      return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw lastErr;
}

async function waitForNode(world: PaprikaWorld, id: string, state: "visible" | "detached" = "visible") {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, { state, timeout: 15_000 });
}

async function getDocNodes(world: PaprikaWorld): Promise<Map<string, Record<string, unknown>>> {
  const doc = (await world.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  return new Map(Object.entries(doc.nodes));
}

function extractFirstPathDFromSvg(svg: string): string | null {
  const pathIdx = svg.indexOf("<path");
  if (pathIdx < 0) return null;
  const dAttr = 'd="';
  const dStart = svg.indexOf(dAttr, pathIdx);
  if (dStart < 0) return null;
  const valStart = dStart + dAttr.length;
  const valEnd = svg.indexOf('"', valStart);
  if (valEnd < 0) return null;
  return svg.slice(valStart, valEnd);
}

function parseMoveAndLinePoints(d: string): Array<{ x: number; y: number }> {
  const tokens = d.trim().split(/\s+/);
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    const head = tok.charAt(0);
    if ((head === "M" || head === "L") && i + 1 < tokens.length) {
      const x = Number(tok.slice(1));
      const y = Number(tokens[i + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        points.push({ x, y });
        i += 1;
      }
    }
  }
  return points;
}

function isHalfPixelGrid(value: number): boolean {
  const doubled = value * 2;
  return Math.abs(doubled - Math.round(doubled)) < 1e-4;
}

function hasHalfPixelFraction(value: number): boolean {
  const frac = Math.abs(value - Math.trunc(value));
  return Math.abs(frac - 0.5) < 1e-4;
}

function pickHalfPixelScreenDelta(originLocal: number, targetWorldDelta: number, zoom: number): number {
  const base = Math.round(targetWorldDelta * zoom);
  let best = base;
  let bestDist = Infinity;
  for (let d = base - 8; d <= base + 8; d++) {
    const world = originLocal + d / zoom;
    const frac = ((world % 1) + 1) % 1;
    const dist = Math.abs(frac - 0.5);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

After({ tags: "@vetores" }, async function (this: PaprikaWorld) {
  if (!this.session) return;
  try {
    await this.page.keyboard.up("Shift").catch(() => undefined);
    await this.page.keyboard.up("Control").catch(() => undefined);
    await this.page.mouse.up().catch(() => undefined);
  } catch (err) {
    console.error("[bdd][vetores] falha ao liberar teclado/mouse no After:", err);
  }
});

// ---------------------------------------------------------------- 1. mirror_nodes horizontal in-place (#744)

When(
  "o agente cria um path com arco e rotação e um frame row ordenado para espelhamento",
  async function (this: PaprikaWorld) {
    const pathId = "bdd-mir-arrow";
    const frameId = "bdd-mir-row";
    const initialD = "M0 0 L30 0 A10 10 0 0 1 40 10";
    this.data.mirrorPathId = pathId;
    this.data.mirrorFrameId = frameId;
    this.data.mirrorInitialPath = {
      x: 900,
      y: 120,
      d: initialD,
      rotation: 15,
    } satisfies MirrorNodeState;
    this.data.mirrorInitialFrame = {
      x: 980,
      y: 120,
      children: ["bdd-mir-c1", "bdd-mir-c2"],
    } satisfies MirrorNodeState;

    await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "path",
          id: pathId,
          name: "Seta Arco",
          x: 900,
          y: 120,
          width: 40,
          height: 10,
          rotation: 15,
          d: initialD,
          stroke: { color: "#1d4ed8", width: 2 },
        },
        {
          type: "frame",
          id: frameId,
          name: "Linha Espelho",
          x: 980,
          y: 120,
          width: 140,
          height: 50,
          layout: { mode: "row", gap: 8, padding: 0 },
          children: [
            { type: "rect", id: "bdd-mir-c1", name: "Item 1", width: 40, height: 40, fill: "#ef4444" },
            { type: "rect", id: "bdd-mir-c2", name: "Item 2", width: 40, height: 40, fill: "#3b82f6" },
          ],
        },
      ],
    });
    await waitForNode(this, pathId);
    await waitForNode(this, frameId);
  },
);

When(
  "o agente chama mirror_nodes horizontalmente no path e no frame em uma única chamada",
  async function (this: PaprikaWorld) {
    const pathId = this.data.mirrorPathId as string;
    const frameId = this.data.mirrorFrameId as string;
    await callOk(this, "mirror_nodes", {
      ids: [pathId, frameId],
      axis: "horizontal",
    });
  },
);

Then(
  "o path espelhado tem geometria de arco invertida, rotação negada e posição refletida no documento",
  async function (this: PaprikaWorld) {
    const pathId = this.data.mirrorPathId as string;
    // Bounding box do grupo: minX=900 (arrow 900..940), maxX=1120 (row 980..1120).
    // Espelho horizontal do path: newX = 900 + (1120 - 940) = 1080.
    // Espelho horizontal do d: M0 0 L30 0 A10 10 0 0 1 40 10 -> M40 0 L10 0 A10 10 0 0 0 0 10.
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      assert.equal(node.d, "M40 0 L10 0 A10 10 0 0 0 0 10", `d espelhado inesperado: ${String(node.d)}`);
      assert.equal(node.rotation, -15, `rotação esperada -15, obtida ${String(node.rotation)}`);
      assert.equal(node.x, 1080, `posição x refletida esperada 1080, obtida ${String(node.x)}`);
    });
  },
);

Then("os filhos do frame row têm sua ordem invertida no documento", async function (this: PaprikaWorld) {
  const frameId = this.data.mirrorFrameId as string;
  // Espelho horizontal do frame row: newX = 900 + (1120 - 1120) = 900; children invertidos.
  await pollUntil(async () => {
    const frame = await nodeById(this, frameId);
    assert.deepEqual(frame.children, ["bdd-mir-c2", "bdd-mir-c1"]);
    assert.equal(frame.x, 900, `posição x do frame esperada 900, obtida ${String(frame.x)}`);
  });
});

Then(
  "o path e o frame row restauram integralmente geometria, posições, rotação e ordem original",
  async function (this: PaprikaWorld) {
    const pathId = this.data.mirrorPathId as string;
    const frameId = this.data.mirrorFrameId as string;
    const origPath = this.data.mirrorInitialPath as MirrorNodeState;
    const origFrame = this.data.mirrorInitialFrame as MirrorNodeState;
    await pollUntil(async () => {
      const p = await nodeById(this, pathId);
      const f = await nodeById(this, frameId);
      assert.equal(p.d, origPath.d);
      assert.equal(p.rotation, origPath.rotation);
      assert.equal(p.x, origPath.x);
      assert.equal(p.y, origPath.y);
      assert.equal(f.x, origFrame.x);
      assert.deepEqual(f.children, origFrame.children);
    });
  },
);

// ---------------------------------------------------------------- 2. mirror_nodes vertical com cópia (#744)

When("o agente cria um path assimétrico para cópia espelhada vertical", async function (this: PaprikaWorld) {
  const id = "bdd-mir-vert";
  this.data.mirrorVertId = id;
  await callOk(this, "create_nodes", {
    place: "none",
    nodes: [
      {
        type: "path",
        id,
        name: "Bandeira",
        x: 920,
        y: 260,
        width: 80,
        height: 40,
        d: "M0 0 L80 0 L40 40 Z",
        fill: "#0ea5e9",
      },
    ],
  });
  await waitForNode(this, id);
});

When(
  "o agente chama mirror_nodes verticalmente com cópia e espaçamento {int}",
  async function (this: PaprikaWorld, gap: number) {
    const id = this.data.mirrorVertId as string;
    const res = await callOk(this, "mirror_nodes", {
      ids: [id],
      axis: "vertical",
      copy: true,
      gap,
    });
    const payload = jsonOf<{ ids: string[] }>(res);
    assert.equal(payload.ids.length, 1, `esperava 1 cópia espelhada, recebi ${JSON.stringify(payload)}`);
    this.data.mirrorVertCopyId = payload.ids[0];
    this.data.mirrorVertGap = gap;
  },
);

Then(
  "a cópia espelhada vertical aparece posicionada abaixo com geometria invertida no documento e no canvas",
  async function (this: PaprikaWorld) {
    const origId = this.data.mirrorVertId as string;
    const copyId = this.data.mirrorVertCopyId as string;
    const gap = this.data.mirrorVertGap as number;
    await waitForNode(this, copyId);
    await pollUntil(async () => {
      const orig = await nodeById(this, origId);
      const copy = await nodeById(this, copyId);
      assert.equal(copy.x, orig.x);
      assert.equal(copy.y, (orig.y as number) + (orig.height as number) + gap);
      assert.equal(copy.d, "M0 40 L80 40 L40 0 Z", `geometria vertical inesperada: ${String(copy.d)}`);
    });
  },
);

Then("a cópia espelhada vertical é removida do documento e do canvas", async function (this: PaprikaWorld) {
  const copyId = this.data.mirrorVertCopyId as string;
  await waitForNode(this, copyId, "detached");
  await pollUntil(async () => {
    const nodes = await getDocNodes(this);
    assert.ok(!nodes.has(copyId), `cópia "${copyId}" ainda presente no documento após undo`);
  });
});

// ---------------------------------------------------------------- 3. shape_builder (#744)

When("o agente cria dois retângulos sobrepostos para o shape_builder", async function (this: PaprikaWorld) {
  const idA = "bdd-sb-a";
  const idB = "bdd-sb-b";
  this.data.sbIds = [idA, idB] as const;
  await callOk(this, "create_nodes", {
    place: "none",
    nodes: [
      { type: "rect", id: idA, name: "SB A", x: 900, y: 400, width: 100, height: 100, fill: "#ef4444" },
      { type: "rect", id: idB, name: "SB B", x: 950, y: 400, width: 100, height: 100, fill: "#3b82f6" },
    ],
  });
  await waitForNode(this, idA);
  await waitForNode(this, idB);
});

When("o agente inspeciona as regiões via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", { ids, action: "inspect" });
  this.data.sbInspect = jsonOf<ShapeBuilderInspectResult>(res);
});

Then(
  "o shape_builder reporta {int} regiões elementares sem alterar o documento",
  async function (this: PaprikaWorld, expectedTotal: number) {
    const info = this.data.sbInspect as ShapeBuilderInspectResult;
    assert.equal(info.total, expectedTotal, `total de regiões esperado ${expectedTotal}, obtido ${info.total}`);
    assert.equal(info.regions.length, expectedTotal);
    const sources = info.regions.map((r) => [...r.sources]);
    assert.deepEqual(sources, [["bdd-sb-a"], ["bdd-sb-a", "bdd-sb-b"], ["bdd-sb-b"]]);
    const nodes = await getDocNodes(this);
    assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"), "inspect não deve modificar o documento");
  },
);

When("o agente subtrai a região central e une as restantes via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", {
    ids,
    action: "build",
    remove: [1],
    merge: true,
    name: "Recorte SB",
  });
  const payload = jsonOf<{ paths: string[] }>(res);
  assert.equal(payload.paths.length, 1, `esperava 1 path gerado, recebi ${JSON.stringify(payload)}`);
  this.data.sbBuiltId = payload.paths[0];
});

Then("o resultado vetorial substitui os retângulos originais no documento e no canvas", async function (this: PaprikaWorld) {
  const builtId = this.data.sbBuiltId as string;
  await waitForNode(this, builtId);
  await waitForNode(this, "bdd-sb-a", "detached");
  await waitForNode(this, "bdd-sb-b", "detached");
  await pollUntil(async () => {
    const nodes = await getDocNodes(this);
    assert.ok(!nodes.has("bdd-sb-a"), "bdd-sb-a deveria ter sido removido");
    assert.ok(!nodes.has("bdd-sb-b"), "bdd-sb-b deveria ter sido removido");
    const built = nodes.get(builtId);
    assert.ok(built, `nó "${builtId}" não encontrado no documento`);
    assert.equal(built.type, "path");
    assert.equal(built.width, 150);
    assert.equal(built.height, 100);
  });
});

Then(
  "os dois retângulos originais do shape_builder retornam ao documento e ao canvas",
  async function (this: PaprikaWorld) {
    const builtId = this.data.sbBuiltId as string;
    await waitForNode(this, "bdd-sb-a");
    await waitForNode(this, "bdd-sb-b");
    await waitForNode(this, builtId, "detached");
    await pollUntil(async () => {
      const nodes = await getDocNodes(this);
      assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"));
      assert.ok(!nodes.has(builtId));
    });
  },
);

When("o agente une duas regiões adjacentes preservando as origens via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", {
    ids,
    action: "build",
    keep: [0, 1],
    merge: true,
    keepSources: true,
    name: "União Adjacente",
  });
  const payload = jsonOf<{ paths: string[] }>(res);
  assert.equal(payload.paths.length, 1);
  this.data.sbKeptId = payload.paths[0];
});

Then(
  "o novo path unido coexiste com os retângulos originais e é removido ao desfazer",
  async function (this: PaprikaWorld) {
    const keptId = this.data.sbKeptId as string;
    await waitForNode(this, keptId);
    await pollUntil(async () => {
      const nodes = await getDocNodes(this);
      assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"), "origens deveriam ser preservadas com keepSources");
      const kept = nodes.get(keptId);
      assert.ok(kept, `path unido "${keptId}" ausente`);
      assert.equal(kept.type, "path");
      assert.equal(kept.width, 100);
      assert.equal(kept.height, 100);
    });
    await callOk(this, "step_history", { direction: "undo" });
    await waitForNode(this, keptId, "detached");
    await pollUntil(async () => {
      const nodes = await getDocNodes(this);
      assert.ok(!nodes.has(keptId), "path unido deveria sair após undo");
      assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"));
    });
  },
);

// ---------------------------------------------------------------- 4. Vector networks (#744)

When(
  "o agente cria uma vector network com região fechada, junção em T e curva Bézier",
  async function (this: PaprikaWorld) {
    const id = "bdd-vnet-1";
    this.data.vnetId = id;
    await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "path",
          id,
          name: "Rede Vetorial",
          x: 900,
          y: 540,
          fill: "#dbeafe",
          stroke: { color: "#1d4ed8", width: 2 },
          network: {
            vertices: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 100 },
              { x: 0, y: 100 },
              { x: 50, y: 50 },
              { x: 140, y: 50 },
            ],
            segments: [
              { start: 0, end: 1 },
              { start: 1, end: 2 },
              { start: 2, end: 3 },
              { start: 3, end: 0 },
              { start: 4, end: 1, tangentStart: { x: 15, y: -10 }, tangentEnd: { x: -10, y: 15 } },
              { start: 4, end: 5 },
            ],
            regions: [{ loops: [[0, 1, 2, 3]] }],
          },
        },
      ],
    });
    await waitForNode(this, id);
  },
);

Then(
  "a vector network persiste vértices, segmentos e região com path compilado no documento e no canvas",
  async function (this: PaprikaWorld) {
    const id = this.data.vnetId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      const net = node.network as
        | { vertices?: unknown[]; segments?: unknown[]; regions?: unknown[] }
        | undefined;
      assert.ok(net, "propriedade network não persistida no path");
      assert.equal(net.vertices?.length, 6);
      assert.equal(net.segments?.length, 6);
      assert.equal(net.regions?.length, 1);
      const d = String(node.d ?? "");
      assert.ok(d.includes("Z"), `path compilado deveria conter fechamento Z: ${d}`);
      assert.ok(d.includes("C"), `path compilado deveria conter curva cúbica C: ${d}`);
      assert.equal(node.width, 140);
      assert.equal(node.height, 100);
      const box = await this.page.locator(`[data-paprika-id="${id}"]`).boundingBox();
      assert.ok(box && box.width > 10 && box.height > 10, "vector network não renderizada com dimensões visíveis no canvas");
    });
  },
);

When("o agente atualiza os vértices da vector network", async function (this: PaprikaWorld) {
  const id = this.data.vnetId as string;
  await callOk(this, "update_nodes", {
    updates: [
      {
        id,
        props: {
          network: {
            vertices: [
              { x: 0, y: 0 },
              { x: 80, y: 0 },
              { x: 80, y: 60 },
              { x: 0, y: 60 },
              { x: 40, y: 30 },
              { x: 110, y: 30 },
            ],
            segments: [
              { start: 0, end: 1 },
              { start: 1, end: 2 },
              { start: 2, end: 3 },
              { start: 3, end: 0 },
              { start: 4, end: 1, tangentStart: { x: 10, y: -8 }, tangentEnd: { x: -8, y: 10 } },
              { start: 4, end: 5 },
            ],
            regions: [{ loops: [[0, 1, 2, 3]] }],
          },
        },
      },
    ],
  });
});

Then(
  "o path compilado e as dimensões da vector network são recalculados no documento",
  async function (this: PaprikaWorld) {
    const id = this.data.vnetId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.width, 110);
      assert.equal(node.height, 60);
      const d = String(node.d ?? "");
      assert.ok(d.includes("Z") && d.includes("C"), `path recompilado inesperado: ${d}`);
      assert.ok(d.includes("110"), `path recompilado não reflete vértice atualizado (x=110): ${d}`);
    });
  },
);

Then("o export_code em SVG da vector network preserva a geometria compilada", async function (this: PaprikaWorld) {
  const id = this.data.vnetId as string;
  const res = await callOk(this, "export_code", { rootId: id, format: "svg" });
  const svg = textOf(res);
  assert.ok(svg.includes("<svg"), `export_code SVG sem tag <svg>: ${svg.slice(0, 120)}`);
  const d = extractFirstPathDFromSvg(svg);
  assert.ok(d, `export_code SVG sem atributo d em <path>: ${svg.slice(0, 200)}`);
  assert.ok(d.includes("Z") && d.includes("C"), `SVG exportado sem região fechada/curva da vector network: ${d}`);
});

Then(
  "o agente recebe erro ao enviar uma vector network com índice de segmento inválido",
  async function (this: PaprikaWorld) {
    const client = await ensureAgent(this);
    const res = (await client.callTool({
      name: "create_nodes",
      arguments: {
        nodes: [
          {
            type: "path",
            id: "bdd-vnet-bad",
            network: {
              vertices: [
                { x: 0, y: 0 },
                { x: 20, y: 20 },
              ],
              segments: [{ start: 0, end: 9 }],
            },
          },
        ],
      },
    })) as ToolResult;
    assert.ok(res.isError, "esperava erro MCP ao enviar índice de segmento fora do intervalo");
    const msg = textOf(res);
    assert.ok(msg.toLowerCase().includes("out of range") || msg.toLowerCase().includes("invalid"), `mensagem inesperada: ${msg}`);
  },
);

// ---------------------------------------------------------------- 5. Estilo hand-drawn (#741)

When(
  "o agente cria um diagrama e um path com estilo hand-drawn e rugosidade configurada",
  async function (this: PaprikaWorld) {
    this.data.hdShapeA = "bdd-hd-start";
    this.data.hdShapeB = "bdd-hd-end";
    this.data.hdEdge = "bdd-hd-edge";
    this.data.hdPath = "bdd-hd-path";
    this.data.hdRawD = "M0 0 L120 0 L120 80 L0 80 Z";

    await callOk(this, "draw_diagram", {
      handDrawn: true,
      roughness: 1.4,
      nodes: [
        { id: "bdd-hd-start", text: "Início", shape: "note", x: 900, y: 700, width: 160, height: 80 },
        { id: "bdd-hd-end", text: "Fim", shape: "rect", x: 1140, y: 700, width: 160, height: 80 },
      ],
      edges: [{ from: "bdd-hd-start", to: "bdd-hd-end", id: "bdd-hd-edge", label: "segue" }],
    });
    await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "path",
          id: "bdd-hd-path",
          name: "Quadro Rabisco",
          x: 900,
          y: 820,
          width: 120,
          height: 80,
          d: this.data.hdRawD as string,
          fill: "#fef3c7",
          stroke: { color: "#1e2336", width: 2 },
          handDrawn: true,
          roughness: 1.8,
        },
      ],
    });
    await waitForNode(this, "bdd-hd-start");
    await waitForNode(this, "bdd-hd-edge");
    await waitForNode(this, "bdd-hd-path");
  },
);

Then("o documento persiste handDrawn e roughness nas formas, conector e path", async function (this: PaprikaWorld) {
  await pollUntil(async () => {
    const start = await nodeById(this, this.data.hdShapeA as string);
    const end = await nodeById(this, this.data.hdShapeB as string);
    const edge = await nodeById(this, this.data.hdEdge as string);
    const path = await nodeById(this, this.data.hdPath as string);
    assert.equal(start.handDrawn, true);
    assert.equal(start.roughness, 1.4);
    assert.equal(end.handDrawn, true);
    assert.equal(end.roughness, 1.4);
    assert.equal(edge.handDrawn, true);
    assert.equal(edge.roughness, 1.4);
    assert.equal(path.handDrawn, true);
    assert.equal(path.roughness, 1.8);
  });
});

Then(
  "o canvas e o export_code em SVG renderizam curvas orgânicas determinísticas para o estilo hand-drawn",
  async function (this: PaprikaWorld) {
    const shapeId = this.data.hdShapeA as string;
    const pathId = this.data.hdPath as string;
    const rawD = this.data.hdRawD as string;

    // handDrawn: true cai para renderização DOM (wasmFallbackRule "hand-drawn"), expondo o <path d="...">.
    await pollUntil(async () => {
      const shapeD = await this.page.locator(`[data-paprika-id="${shapeId}"] svg path`).first().getAttribute("d");
      assert.ok(shapeD && shapeD.includes("C"), `forma hand-drawn deveria renderizar curvas C no DOM: ${String(shapeD)}`);
      const pathD = await this.page.locator(`svg[data-paprika-id="${pathId}"] path`).first().getAttribute("d");
      assert.ok(pathD && pathD.includes("C") && pathD !== rawD, `path hand-drawn deveria renderizar curvas C: ${String(pathD)}`);
      this.data.hdRenderedD = pathD;
    });

    // Determinismo: duas exportações SVG consecutivas devem ser idênticas byte a byte e conter curvas C.
    const svg1 = textOf(await callOk(this, "export_code", { rootId: shapeId, format: "svg" }));
    const svg2 = textOf(await callOk(this, "export_code", { rootId: shapeId, format: "svg" }));
    assert.equal(svg1, svg2, "exportação SVG hand-drawn deveria ser determinística para o mesmo nó");
    const exportedD = extractFirstPathDFromSvg(svg1);
    assert.ok(exportedD && exportedD.includes("C"), `SVG exportado hand-drawn sem curvas C: ${String(exportedD)}`);
  },
);

When("o agente desativa o estilo hand-drawn do path e desfaz com step_history", async function (this: PaprikaWorld) {
  const pathId = this.data.hdPath as string;
  await callOk(this, "update_nodes", {
    updates: [{ id: pathId, props: { handDrawn: false } }],
  });
  await pollUntil(async () => {
    const node = await nodeById(this, pathId);
    assert.equal(node.handDrawn, false);
  });
  await callOk(this, "step_history", { direction: "undo" });
});

Then("o path restaura o estilo hand-drawn anterior no documento e no canvas", async function (this: PaprikaWorld) {
  const pathId = this.data.hdPath as string;
  const expectedRenderedD = this.data.hdRenderedD as string;
  await pollUntil(async () => {
    const node = await nodeById(this, pathId);
    assert.equal(node.handDrawn, true);
    assert.equal(node.roughness, 1.8);
    const renderedD = await this.page.locator(`svg[data-paprika-id="${pathId}"] path`).first().getAttribute("d");
    assert.equal(renderedD, expectedRenderedD, "o traço hand-drawn determinístico deveria voltar idêntico após undo");
  });
});

// ---------------------------------------------------------------- 6. Snapping de ponto vetorial & meio-pixel (#741)

async function canvasZoom(world: PaprikaWorld): Promise<number> {
  return world.page.evaluate(() => {
    const el = document.querySelector<HTMLElement>("[data-canvas-world]");
    if (!el) return 1;
    const t = el.style.transform;
    const idx = t.indexOf("scale(");
    if (idx < 0) return 1;
    const end = t.indexOf(")", idx + 6);
    if (end < 0) return 1;
    const parsed = Number(t.slice(idx + 6, end));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  });
}

Given(
  "que existe uma página dedicada com um retângulo de referência e um path com traço de 1px",
  async function (this: PaprikaWorld) {
    const created = jsonOf<{ page: string }>(await callOk(this, "create_page", { name: "Snap Vetorial" }));
    const pageId = created.page;
    this.data.snapPageId = pageId;
    this.data.snapRefId = "bdd-vsnap-ref";
    this.data.snapPathId = "bdd-vsnap-path";

    await callOk(this, "create_nodes", {
      parentId: pageId,
      place: "none",
      nodes: [
        {
          type: "rect",
          id: "bdd-vsnap-ref",
          name: "Ref Snap",
          x: 320,
          y: 100,
          width: 100,
          height: 120,
          fill: "#242B42",
        },
        {
          type: "path",
          id: "bdd-vsnap-path",
          name: "Path Snap 1px",
          x: 100,
          y: 100,
          d: "M0 0 L120 0 L120 120 Z",
          fill: "#dbeafe",
          stroke: { color: "#111111", width: 1 },
        },
      ],
    });

    // Abre a página em ?renderer=dom para estabilidade de hit-test e DOM (mesmo padrão de smart-snap.e2e.test.ts).
    const activeRes = (await (await this.session!.external.fetch("/api/workspaces")).json()) as { active: string };
    await this.page.goto(`${this.url}/w/${encodeURIComponent(activeRes.active)}?renderer=dom`);
    await this.page.waitForSelector('[data-testid="snap-toggle"]');
    await this.page.getByRole("button", { name: "Snap Vetorial" }).click();
    await waitForNode(this, "bdd-vsnap-path");
    await waitForNode(this, "bdd-vsnap-ref");
    // Enquadra os nós no centro útil do canvas e aplica zoom >= 1.5x para que pixels de tela
    // mapeiem para sub-pixels no mundo (permitindo exercitar o grid de meio-pixel .5).
    await this.page.getByRole("button", { name: "Enquadrar" }).click();
    const zoomIn = this.page.getByRole("button", { name: "Aumentar zoom" });
    for (let i = 0; i < 6 && (await canvasZoom(this)) < 1.5; i++) {
      await zoomIn.click();
    }
    const toggle = this.page.getByTestId("snap-toggle");
    if ((await toggle.getAttribute("aria-pressed")) !== "true") {
      await toggle.click();
    }
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  },
);

When("eu entro na edição de pontos do path no canvas", async function (this: PaprikaWorld) {
  const pathId = this.data.snapPathId as string;
  await selectLayerViaPanel(this, pathId);
  await pollUntil(async () => {
    const sel = await this.page.locator(`[data-selection-box="${pathId}"]`).count();
    assert.equal(sel, 1, "caixa de seleção do path não apareceu");
  });
  // Duplo clique sobre a área preenchida do path já selecionado ativa startPathEdit (gestures/path-edit.ts).
  const box = await this.page.locator(`[data-canvas-world] [data-paprika-id="${pathId}"]`).boundingBox();
  assert.ok(box, "boundingBox do path não encontrado");
  await this.page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.25);
  await this.page.waitForSelector('svg[data-path-edit] [data-path-anchor="0:1"]', {
    state: "visible",
    timeout: 10_000,
  });
});

When(
  "arrasto uma âncora do path para perto da borda do retângulo de referência",
  async function (this: PaprikaWorld) {
    // Âncora 0:1 está em local (120, 0) => world (220, 100).
    // Borda esquerda do retângulo de referência está em world x=320 => deltaX = +100.
    // Arrastamos para +98.5 (1.5px antes da borda, bem dentro do limiar de snap) e conferimos guias + snap para local x=220 (world 320).
    const z = await canvasZoom(this);
    const anchor = this.page.locator('svg[data-path-edit] [data-path-anchor="0:1"]');
    const aBox = await anchor.boundingBox();
    assert.ok(aBox, "âncora 0:1 não encontrada");
    const cx = aBox.x + aBox.width / 2;
    const cy = aBox.y + aBox.height / 2;

    await this.page.mouse.move(cx, cy);
    await this.page.mouse.down();
    await this.page.mouse.move(cx + 98.5 * z, cy + 40 * z, { steps: 8 });

    let guideCount = 0;
    await pollUntil(async () => {
      const state = await this.page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-testid="smart-guides"]');
        return { display: el?.style.display ?? "", guides: Number(el?.dataset.guides ?? "0") };
      });
      assert.equal(state.display, "block", "smart-guides não ficou visível durante arraste de âncora");
      assert.ok(state.guides >= 1, `esperava ao menos 1 guia de alinhamento, recebi ${state.guides}`);
      guideCount = state.guides;
    }, 8_000);
    this.data.snapGuideCount = guideCount;

    await this.page.mouse.up();
  },
);

Then(
  "as guias de alinhamento aparecem durante o arraste e a âncora encaixa na borda do retângulo",
  async function (this: PaprikaWorld) {
    assert.ok((this.data.snapGuideCount as number) >= 1, "nenhuma guia registrada durante o arraste");
    const pathId = this.data.snapPathId as string;
    // Borda esquerda de bdd-vsnap-ref é world x=320; path.x=100 => âncora 0:1 deve encaixar exatamente em local x=220.
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      const pts = parseMoveAndLinePoints(String(node.d ?? ""));
      assert.ok(pts.length >= 2, `pontos insuficientes em d="${String(node.d)}"`);
      const worldX = (node.x as number) + pts[1]!.x;
      assert.equal(worldX, 320, `âncora 0:1 deveria encaixar na borda x=320, obtido worldX=${worldX} (d="${String(node.d)}")`);
    });
  },
);

When(
  "arrasto a âncora do path de traço 1px para uma posição livre sem alinhamento",
  async function (this: PaprikaWorld) {
    const z = await canvasZoom(this);
    assert.ok(z >= 1.5, `zoom insuficiente para testar meio-pixel: ${z}`);

    const pathId = this.data.snapPathId as string;
    const beforeNode = await nodeById(this, pathId);
    const beforeD = String(beforeNode.d ?? "");
    const pts = parseMoveAndLinePoints(beforeD);
    assert.ok(pts.length >= 2, `pontos insuficientes antes do arraste livre: ${beforeD}`);
    this.data.beforeFreeD = beforeD;

    const anchor = this.page.locator('svg[data-path-edit] [data-path-anchor="0:1"]');
    const aBox = await anchor.boundingBox();
    assert.ok(aBox, "âncora 0:1 não encontrada para arraste livre");
    const cx = Math.round(aBox.x + aBox.width / 2);
    const cy = Math.round(aBox.y + aBox.height / 2);

    // Zona livre: ~ -55px em X (world ~265, longe de 100/220/320/370/420) e ~ -18px em Y (longe de 100/160/220).
    // Como stroke.width=1 (ímpar centralizado), preferHalfPixel(node) é true e o eixo livre fixa em .5.
    const dxScreen = pickHalfPixelScreenDelta(pts[1]!.x, -55, z);
    const dyScreen = pickHalfPixelScreenDelta(pts[1]!.y, -18, z);

    await this.page.mouse.move(cx, cy);
    await this.page.mouse.down();
    await this.page.mouse.move(cx + dxScreen, cy + dyScreen, { steps: 6 });
    await this.page.mouse.up();
  },
);

Then("a coordenada gravada no path obedece ao grid de meio-pixel", async function (this: PaprikaWorld) {
  const pathId = this.data.snapPathId as string;
  const beforeD = this.data.beforeFreeD as string;
  await pollUntil(async () => {
    const node = await nodeById(this, pathId);
    const d = String(node.d ?? "");
    assert.notEqual(d, beforeD, "o path não foi atualizado após o arraste livre da âncora");
    const pts = parseMoveAndLinePoints(d);
    assert.ok(pts.length >= 2, `pontos insuficientes em d="${d}"`);
    const p1 = pts[1]!;
    assert.ok(
      isHalfPixelGrid(p1.x) && isHalfPixelGrid(p1.y),
      `coordenadas da âncora (${p1.x}, ${p1.y}) fora do grid de meio-pixel (d="${d}")`,
    );
    assert.ok(
      hasHalfPixelFraction(p1.x) || hasHalfPixelFraction(p1.y),
      `esperava ao menos uma coordenada em meio-pixel (.5) para traço de 1px, obtido (${p1.x}, ${p1.y}) em d="${d}"`,
    );
  });
});

When(
  "eu desativo o snap na barra de zoom e arrasto a âncora perto da borda de referência",
  async function (this: PaprikaWorld) {
    const toggle = this.page.getByTestId("snap-toggle");
    await toggle.click();
    await pollUntil(async () => {
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    });

    // Garante que ainda estamos em modo de edição de pontos (clicar na barra de zoom não limpa seleção,
    // mas reabre se tiver saído).
    const anchorSel = 'svg[data-path-edit] [data-path-anchor="0:1"]';
    if ((await this.page.locator(anchorSel).count()) === 0) {
      const pathId = this.data.snapPathId as string;
      await selectLayerViaPanel(this, pathId);
      const box = await this.page.locator(`[data-canvas-world] [data-paprika-id="${pathId}"]`).boundingBox();
      assert.ok(box, "boundingBox do path ausente ao reentrar em edição");
      await this.page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.25);
      await this.page.waitForSelector(anchorSel, { state: "visible", timeout: 10_000 });
    }

    const z = await canvasZoom(this);
    const nodeBefore = await nodeById(this, this.data.snapPathId as string);
    const ptsBefore = parseMoveAndLinePoints(String(nodeBefore.d ?? ""));
    const curWorldX = (nodeBefore.x as number) + ptsBefore[1]!.x;
    // Move até x ≈ 317 (3px antes da borda esquerda do retângulo de referência x=320).
    const dxWorld = 317 - curWorldX;

    const aBox = await this.page.locator(anchorSel).boundingBox();
    assert.ok(aBox, "âncora 0:1 não encontrada com snap desligado");
    const cx = aBox.x + aBox.width / 2;
    const cy = aBox.y + aBox.height / 2;

    await this.page.mouse.move(cx, cy);
    await this.page.mouse.down();
    await this.page.mouse.move(cx + dxWorld * z, cy + 5 * z, { steps: 6 });

    const guideState = await this.page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="smart-guides"]');
      return { display: el?.style.display ?? "none" };
    });
    this.data.guidesWhileSnapOff = guideState;

    const beforeSnapOffD = String(nodeBefore.d ?? "");
    this.data.beforeSnapOffD = beforeSnapOffD;

    await this.page.mouse.up();
    // Restaura snap ligado no estado da UI.
    await toggle.click();
  },
);

Then(
  "as guias de alinhamento não aparecem durante o arraste com snap desligado",
  async function (this: PaprikaWorld) {
    const state = this.data.guidesWhileSnapOff as { display: string };
    assert.notEqual(state.display, "block", "smart-guides não deveria ficar visível com snap desligado");
    const pathId = this.data.snapPathId as string;
    const beforeD = this.data.beforeSnapOffD as string;
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      const d = String(node.d ?? "");
      assert.notEqual(d, beforeD, "o path não foi atualizado após arraste com snap desligado");
      const pts = parseMoveAndLinePoints(d);
      assert.ok(pts.length >= 2, `pontos insuficientes em d="${d}"`);
      const worldX = (node.x as number) + pts[1]!.x;
      assert.ok(
        Math.abs(worldX - 320) >= 1,
        `âncora não deveria ter encaixado na borda x=320 com snap desligado (obtido worldX=${worldX})`,
      );
    });
  },
);
