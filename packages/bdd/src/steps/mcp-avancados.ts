import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { PaprikaWorld } from "../world.js";

interface RawToolResult {
  isError?: boolean;
  content: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function ensureAdvancedAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-mcp-avancado", world.clients);
  }
  return world.agent;
}

async function callRaw(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<RawToolResult> {
  const client = await ensureAdvancedAgent(world);
  return (await client.callTool({ name: tool, arguments: args })) as RawToolResult;
}

async function callOk(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<RawToolResult> {
  const res = await callRaw(world, tool, args);
  const text = res.content.map((c) => c.text ?? "").join("\n");
  assert.ok(!res.isError, `${tool} falhou: ${text}`);
  return res;
}

function textOf(res: RawToolResult): string {
  return res.content.map((c) => c.text ?? "").join("\n");
}

async function waitForNode(world: PaprikaWorld, id: string, state: "visible" | "detached" = "visible") {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, { state, timeout: 15_000 });
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function nodeBox(doc: { nodes: Record<string, Record<string, unknown>> }, id: string): Box {
  const n = doc.nodes[id];
  assert.ok(n, `nó "${id}" não encontrado no documento`);
  return {
    x: Number(n.x ?? 0),
    y: Number(n.y ?? 0),
    width: Number(n.width ?? 0),
    height: Number(n.height ?? 0),
  };
}

// ---------------------------------------------------------------- PNG determinístico em memória (sem deps)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crcBuf]);
}

function makeScenePngDataUrl(
  width: number,
  height: number,
  rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; rgb: readonly [number, number, number] }>,
): string {
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      let r = 255;
      let g = 255;
      let b = 255;
      for (const rect of rects) {
        if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) {
          [r, g, b] = rect.rgb;
        }
      }
      const px = rowOff + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

// ---------------------------------------------------------------- Cenário 1: create_nodes com place e overlap

When(
  "o agente cria frames usando os modos de place free, right e below",
  async function (this: PaprikaWorld) {
    const docBefore = (await this.doc()) as unknown as {
      rootIds: string[];
      nodes: Record<string, Record<string, unknown>>;
    };
    // Captura caixas raiz existentes antes de criar os novos frames.
    const existingIds = docBefore.rootIds.filter((id) => docBefore.nodes[id]?.type !== "page");
    this.data.placeExistingBoxes = existingIds.map((id) => nodeBox(docBefore, id));

    await callOk(this, "create_nodes", {
      place: "free",
      nodes: [{ type: "frame", id: "bdd-place-free", name: "Place Free", width: 200, height: 120, fill: "#ffffff" }],
    });
    await callOk(this, "create_nodes", {
      place: "right",
      nodes: [{ type: "frame", id: "bdd-place-right", name: "Place Right", width: 200, height: 120, fill: "#ffffff" }],
    });
    await callOk(this, "create_nodes", {
      place: "below",
      nodes: [{ type: "frame", id: "bdd-place-below", name: "Place Below", width: 200, height: 120, fill: "#ffffff" }],
    });

    for (const id of ["bdd-place-free", "bdd-place-right", "bdd-place-below"]) {
      await waitForNode(this, id);
    }
  },
);

Then(
  "os novos frames ficam posicionados sem sobreposição entre si nem com o conteúdo existente",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const existing = this.data.placeExistingBoxes as Box[];
    const freeBox = nodeBox(doc, "bdd-place-free");
    const rightBox = nodeBox(doc, "bdd-place-right");
    const belowBox = nodeBox(doc, "bdd-place-below");
    const created = [
      { id: "bdd-place-free", box: freeBox },
      { id: "bdd-place-right", box: rightBox },
      { id: "bdd-place-below", box: belowBox },
    ];

    // Nenhum dos criados pode sobrepor nós existentes nem uns aos outros.
    for (const item of created) {
      for (const prev of existing) {
        assert.ok(
          !boxesOverlap(item.box, prev),
          `${item.id} (${JSON.stringify(item.box)}) sobrepõe conteúdo existente (${JSON.stringify(prev)})`,
        );
      }
    }
    for (let i = 0; i < created.length; i++) {
      for (let j = i + 1; j < created.length; j++) {
        assert.ok(
          !boxesOverlap(created[i]!.box, created[j]!.box),
          `${created[i]!.id} sobrepõe ${created[j]!.id}`,
        );
      }
    }

    // Verifica direção esperada: right à direita de free, below abaixo da base de free/right.
    assert.ok(
      rightBox.x >= freeBox.x + freeBox.width,
      `place: "right" deveria ficar à direita de free (right.x=${rightBox.x}, free end=${freeBox.x + freeBox.width})`,
    );
    const maxBottomBeforeBelow = Math.max(
      ...existing.map((b) => b.y + b.height),
      freeBox.y + freeBox.height,
      rightBox.y + rightBox.height,
    );
    assert.ok(
      belowBox.y >= maxBottomBeforeBelow,
      `place: "below" deveria ficar abaixo do conteúdo (below.y=${belowBox.y}, maxBottom=${maxBottomBeforeBelow})`,
    );
  },
);

When(
  "o agente cria um frame sobreposto intencionalmente com place none",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const target = nodeBox(doc, "bdd-place-free");
    this.data.overlapResult = await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "frame",
          id: "bdd-place-overlap",
          name: "Overlap Intencional",
          x: target.x + 20,
          y: target.y + 20,
          width: 200,
          height: 120,
          fill: "#111111",
        },
      ],
    });
  },
);

Then(
  "a resposta do MCP inclui um aviso de sobreposição com espaço livre sugerido",
  async function (this: PaprikaWorld) {
    const res = this.data.overlapResult as RawToolResult | undefined;
    assert.ok(res, "create_nodes com overlap não foi chamado");
    const out = textOf(res);
    assert.ok(out.includes("overlaps"), `resposta sem aviso de overlap: ${out}`);
    assert.ok(out.includes("nearest free spot"), `resposta sem sugestão de espaço livre: ${out}`);
  },
);

// ---------------------------------------------------------------- Cenário 2: draw_diagram e relayout com 1 undo

function routeHitsBox(conn: { x: number; y: number; d: string }, box: Box): boolean {
  const nums = conn.d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: conn.x + nums[i]!, y: conn.y + nums[i + 1]! });
  }
  const segIntersectsBox = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
    const steps = 40;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      if (px > box.x && px < box.x + box.width && py > box.y && py < box.y + box.height) return true;
    }
    return false;
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    if (segIntersectsBox(pts[i]!, pts[i + 1]!)) return true;
  }
  return false;
}

When(
  "o agente chama draw_diagram com formas e conectores elbow e straight",
  async function (this: PaprikaWorld) {
    this.data.diagBlocker = { x: 1040, y: 160, width: 80, height: 40 } satisfies Box;
    await callOk(this, "draw_diagram", {
      nodes: [
        { id: "bdd-diag-a", text: "Início", shape: "ellipse", x: 1000, y: 0, width: 160, height: 80 },
        { id: "bdd-diag-b", text: "Fim", shape: "diamond", x: 1000, y: 300, width: 160, height: 80 },
        { id: "bdd-diag-block", text: "Obstáculo", shape: "rect", x: 1040, y: 160, width: 80, height: 40 },
      ],
      edges: [
        { from: "bdd-diag-a", to: "bdd-diag-b", id: "bdd-edge-elbow", route: "elbow", label: "sim" },
        { from: "bdd-diag-a", to: "bdd-diag-b", id: "bdd-edge-straight", route: "straight" },
      ],
    });
    for (const id of ["bdd-diag-a", "bdd-diag-b", "bdd-diag-block", "bdd-edge-elbow", "bdd-edge-straight"]) {
      await waitForNode(this, id);
    }
  },
);

Then(
  "as formas e conectores aparecem no canvas com o cotovelo contornando o obstáculo",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const elbow = doc.nodes["bdd-edge-elbow"] as { x: number; y: number; d: string; route: string; label?: string };
    const straight = doc.nodes["bdd-edge-straight"] as { x: number; y: number; d: string; route: string };
    const blocker = this.data.diagBlocker as Box;

    assert.equal(elbow.route, "elbow");
    assert.equal(elbow.label, "sim");
    assert.equal(straight.route, "straight");
    assert.equal(routeHitsBox(elbow, blocker), false, "conector elbow deveria contornar o obstáculo");
    assert.equal(routeHitsBox(straight, blocker), true, "conector straight deveria cruzar o obstáculo");
  },
);

When(
  "o agente chama draw_diagram com relayout true movendo uma forma",
  async function (this: PaprikaWorld) {
    const histBefore = JSON.parse(textOf(await callOk(this, "get_history", { limit: 20 }))) as {
      entries: unknown[];
    };
    this.data.diagHistoryBefore = histBefore.entries.length;

    const docBefore = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    this.data.diagAYBefore = Number(docBefore.nodes["bdd-diag-a"]?.y ?? 0);

    await callOk(this, "draw_diagram", {
      relayout: true,
      nodes: [{ id: "bdd-diag-a", x: 1000, y: 24 }],
    });
  },
);

Then(
  "a forma e os conectores são atualizados em um único passo de histórico",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    assert.equal(doc.nodes["bdd-diag-a"]?.y, 24, "relayout não moveu a forma bdd-diag-a para y=24");

    const elbow = doc.nodes["bdd-edge-elbow"] as { x: number; y: number; d: string };
    const blocker = this.data.diagBlocker as Box;
    assert.equal(routeHitsBox(elbow, blocker), false, "após relayout, elbow ainda deve contornar o obstáculo");

    const histAfter = JSON.parse(textOf(await callOk(this, "get_history", { limit: 20 }))) as {
      entries: unknown[];
    };
    assert.equal(
      histAfter.entries.length,
      (this.data.diagHistoryBefore as number) + 1,
      `relayout deveria contar como 1 passo de histórico (${histAfter.entries.length} vs ${this.data.diagHistoryBefore})`,
    );
  },
);

When("o agente desfaz o relayout via step_history", async function (this: PaprikaWorld) {
  await callOk(this, "step_history", { direction: "undo" });
});

Then("a forma do diagrama volta à posição anterior ao relayout", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(
    doc.nodes["bdd-diag-a"]?.y,
    this.data.diagAYBefore,
    `undo do relayout não restaurou y=${this.data.diagAYBefore}`,
  );
});

// ---------------------------------------------------------------- Cenário 3: fit_to_reference

Given(
  "que existe um frame de ajuste com um retângulo desalinhado em relação à referência",
  async function (this: PaprikaWorld) {
    await callOk(this, "create_nodes", {
      place: "free",
      nodes: [
        {
          type: "frame",
          id: "bdd-fit-frame",
          name: "Fit Frame",
          width: 300,
          height: 200,
          fill: "#ffffff",
          children: [
            {
              type: "rect",
              id: "bdd-fit-rect",
              name: "Alvo",
              x: 115,
              y: 75,
              width: 108,
              height: 72,
              fill: "#14286e",
            },
          ],
        },
      ],
    });
    await waitForNode(this, "bdd-fit-frame");
    this.data.fitRefPng = makeScenePngDataUrl(300, 200, [{ x: 100, y: 60, w: 120, h: 80, rgb: [20, 40, 110] }]);
  },
);

When("o agente chama fit_to_reference com a imagem de referência", async function (this: PaprikaWorld) {
  this.data.fitFirst = await callOk(this, "fit_to_reference", {
    rootId: "bdd-fit-frame",
    ids: ["bdd-fit-rect"],
    reference: this.data.fitRefPng as string,
  });
  this.data.fitVersionAfterFirst = await this.session!.external.version();
  this.data.fitSecond = await callOk(this, "fit_to_reference", {
    rootId: "bdd-fit-frame",
    ids: ["bdd-fit-rect"],
    reference: this.data.fitRefPng as string,
  });
  this.data.fitVersionAfterSecond = await this.session!.external.version();
});

Then(
  "o ajuste é aplicado aumentando o IoU renderizado de forma determinística",
  async function (this: PaprikaWorld) {
    const first = (this.data.fitFirst as RawToolResult).structuredContent as {
      applied: boolean;
      iou: { rendered: { before: number; after: number } };
    };
    const second = (this.data.fitSecond as RawToolResult).structuredContent as {
      applied: boolean;
      iou: { rendered: { before: number; after: number } };
    };

    assert.equal(first.applied, true, `fit_to_reference deveria ter aplicado o ajuste: ${JSON.stringify(first)}`);
    assert.ok(
      first.iou.rendered.after > first.iou.rendered.before,
      `IoU renderizado não melhorou (${first.iou.rendered.before} -> ${first.iou.rendered.after})`,
    );
    assert.ok(
      first.iou.rendered.after >= 0.95,
      `IoU renderizado após convergência abaixo de 0.95: ${first.iou.rendered.after}`,
    );

    // Determinismo: segunda chamada sobre o mesmo estado já convergido mede o mesmo IoU inicial e não reescreve.
    assert.equal(
      second.iou.rendered.before,
      first.iou.rendered.after,
      `IoU determinístico divergiu (${second.iou.rendered.before} vs ${first.iou.rendered.after})`,
    );
    assert.equal(second.applied, false, "segunda execução já convergida não deveria reescrever");
    assert.equal(this.data.fitVersionAfterSecond, this.data.fitVersionAfterFirst);
  },
);

Given(
  "que existe um frame recortado cujo ajuste pioraria o IoU renderizado",
  async function (this: PaprikaWorld) {
    // O rasterizador de máscara de fit_to_reference não modela clip: true do ancestral.
    // A referência forma um degrau contínuo: faixa mais baixa dentro do recorte (x=60..140, y=70..130)
    // ligada a um bloco mais alto fora do recorte (x=140..240, y=50..150).
    // Com params: ["position"], mover o retângulo 80×100 para a direita aumenta monotonicamente o IoU
    // da máscara (de 60→160), mas o paprika-render recorta tudo após x=140, derrubando o IoU renderizado
    // para 0 e acionando a guarda contra regressão.
    await callOk(this, "create_nodes", {
      place: "free",
      nodes: [
        {
          type: "frame",
          id: "bdd-fit-clip-root",
          name: "Fit Clip Root",
          width: 300,
          height: 200,
          fill: "#ffffff",
          children: [
            {
              type: "frame",
              id: "bdd-fit-clip-inner",
              name: "Janela Recortada",
              x: 0,
              y: 0,
              width: 140,
              height: 200,
              clip: true,
              children: [
                {
                  type: "rect",
                  id: "bdd-fit-clip-rect",
                  name: "Alvo Recortado",
                  x: 60,
                  y: 50,
                  width: 80,
                  height: 100,
                  fill: "#14286e",
                },
              ],
            },
          ],
        },
      ],
    });
    await waitForNode(this, "bdd-fit-clip-root");
    this.data.fitClipRefPng = makeScenePngDataUrl(300, 200, [
      { x: 60, y: 70, w: 80, h: 60, rgb: [20, 40, 110] },
      { x: 140, y: 50, w: 100, h: 100, rgb: [20, 40, 110] },
    ]);
    this.data.fitClipVersionBefore = await this.session!.external.version();
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    this.data.fitClipBoxBefore = nodeBox(doc, "bdd-fit-clip-rect");
  },
);

When("o agente chama fit_to_reference no retângulo recortado", async function (this: PaprikaWorld) {
  this.data.fitClipResult = await callOk(this, "fit_to_reference", {
    rootId: "bdd-fit-clip-root",
    ids: ["bdd-fit-clip-rect"],
    params: ["position"],
    reference: this.data.fitClipRefPng as string,
  });
});

Then(
  "fit_to_reference não sobrescreve o documento quando a mudança piora o encaixe",
  async function (this: PaprikaWorld) {
    const res = this.data.fitClipResult as RawToolResult;
    const sc = res.structuredContent as {
      applied: boolean;
      iou: { rendered: { before: number; after: number }; mask: { before: number; after: number } };
      warnings: string[];
    };
    const versionAfter = await this.session!.external.version();
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const boxAfter = nodeBox(doc, "bdd-fit-clip-rect");

    assert.equal(sc.applied, false, `não deveria aplicar quando o IoU renderizado piora: ${JSON.stringify(sc)}`);
    assert.ok(
      sc.iou.rendered.after < sc.iou.rendered.before,
      `esperava IoU renderizado pior após proposta da máscara (${sc.iou.rendered.before} -> ${sc.iou.rendered.after})`,
    );
    assert.ok(
      sc.warnings.some((w) => w.includes("not applied") && w.includes("worse")),
      `aviso de rejeição por regressão ausente: ${JSON.stringify(sc.warnings)}`,
    );
    assert.equal(versionAfter, this.data.fitClipVersionBefore, "versão do documento mudou mesmo sem aplicar");
    assert.deepEqual(boxAfter, this.data.fitClipBoxBefore, "geometria do nó mudou mesmo sem aplicar");
  },
);

// ---------------------------------------------------------------- Cenário 4: create_shape_path, round_path_corners e normalize_paths

When(
  "o agente cria uma estrela e um polígono com create_shape_path",
  async function (this: PaprikaWorld) {
    await callOk(this, "create_shape_path", {
      kind: "star",
      id: "bdd-star",
      name: "Estrela BDD",
      x: 1000,
      y: 120,
      points: 5,
      radius: 48,
      props: { fill: "#c43d27" },
    });
    await callOk(this, "create_shape_path", {
      kind: "polygon",
      id: "bdd-poly",
      name: "Hexágono BDD",
      x: 1140,
      y: 120,
      sides: 6,
      radius: 44,
      props: { fill: "#1e40af" },
    });
    await waitForNode(this, "bdd-star");
    await waitForNode(this, "bdd-poly");
  },
);

Then("ambos os nós são criados como path e exibidos no canvas", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(doc.nodes["bdd-star"]?.type, "path");
  assert.equal(doc.nodes["bdd-poly"]?.type, "path");
  this.data.polySharpD = String(doc.nodes["bdd-poly"]?.d ?? "");
  assert.ok(this.data.polySharpD.length > 0, "polígono criado sem path data d");
  assert.ok(!this.data.polySharpD.includes("A"), "polígono sem cornerRadius não deveria conter arcos");
});

When(
  "o agente arredonda os cantos do polígono com round_path_corners",
  async function (this: PaprikaWorld) {
    await callOk(this, "round_path_corners", {
      id: "bdd-poly",
      radius: 6,
    });
  },
);

Then(
  "o caminho do polígono passa a conter arcos e o undo restaura os cantos retos",
  async function (this: PaprikaWorld) {
    const docRounded = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const roundedD = String(docRounded.nodes["bdd-poly"]?.d ?? "");
    assert.ok(roundedD.includes("A"), `round_path_corners não gerou comandos de arco: ${roundedD}`);

    await callOk(this, "step_history", { direction: "undo" });
    const docUndone = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    assert.equal(
      docUndone.nodes["bdd-poly"]?.d,
      this.data.polySharpD,
      "undo de round_path_corners não restaurou os cantos retos originais",
    );
  },
);

When(
  "o agente normaliza caminhos desalinhados com normalize_paths",
  async function (this: PaprikaWorld) {
    await callOk(this, "create_nodes", {
      place: "free",
      nodes: [
        {
          type: "frame",
          id: "bdd-norm-frame",
          name: "Norm Frame",
          width: 300,
          height: 220,
          fill: "#ffffff",
          children: [
            {
              type: "path",
              id: "bdd-norm-offset",
              name: "Path Desalinhado",
              x: 0,
              y: 0,
              d: "M120 80 L180 80 L150 140 Z",
              normalize: false,
              fill: "#c43d27",
            },
            {
              type: "path",
              id: "bdd-norm-vb",
              name: "Path ViewBox",
              x: 10,
              y: 10,
              width: 24,
              height: 24,
              viewBox: [0, 0, 24, 24],
              d: "M4 4 L20 4 L20 20 Z",
              fill: "#111111",
            },
          ],
        },
      ],
    });
    await waitForNode(this, "bdd-norm-frame");
    const docBefore = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    this.data.normBeforeBox = nodeBox(docBefore, "bdd-norm-offset");
    this.data.normResult = await callOk(this, "normalize_paths", { rootId: "bdd-norm-frame" });
  },
);

Then(
  "a caixa do caminho passa a abraçar a tinta, paths com viewBox são pulados e o undo restaura a caixa original",
  async function (this: PaprikaWorld) {
    const out = textOf(this.data.normResult as RawToolResult);
    assert.ok(out.includes("viewBox"), `normalize_paths deveria relatar skip de viewBox: ${out}`);

    const docAfter = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const afterBox = nodeBox(docAfter, "bdd-norm-offset");
    assert.deepEqual(afterBox, { x: 120, y: 80, width: 60, height: 60 });

    const vbBox = nodeBox(docAfter, "bdd-norm-vb");
    assert.deepEqual(vbBox, { x: 10, y: 10, width: 24, height: 24 });

    await callOk(this, "step_history", { direction: "undo" });
    const docUndone = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    assert.deepEqual(
      nodeBox(docUndone, "bdd-norm-offset"),
      this.data.normBeforeBox,
      "undo de normalize_paths não restaurou a caixa original",
    );
  },
);
