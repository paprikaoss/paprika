// Steps BDD das superfícies v2.1 / v2.2 (qa/features/superficies-2-2.feature).
// Contratos conferidos em server/contract/mcp.json e seletores reais em
// apps/web/src/components/frontends/overview/overview-header.tsx e canvas/node-view.tsx.
import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, nodeById } from "./editor-common.js";

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<{
    type?: string;
    text?: string;
    data?: string;
    resource?: { uri?: string; blob?: string };
  }>;
  structuredContent?: Record<string, any>;
};

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGP4z8DAwMAAABcAAwF+Q5q7AAAAAElFTkSuQmCC";

async function callOk(world: PaprikaWorld, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
  const res = (await callAgentTool(world, tool, args)) as ToolResult;
  const text = res.content?.find((c) => c.type === "text")?.text ?? "";
  assert.ok(!res.isError, `ferramenta MCP ${tool} falhou: ${text}`);
  return res;
}

function textOf(res: ToolResult): string {
  return res.content?.find((c) => c.type === "text")?.text ?? "";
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
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastErr;
}

async function waitForNodeVisible(world: PaprikaWorld, id: string) {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, { state: "visible", timeout: 15_000 });
}

// ---------------------------------------------------------------- 1. Blend modes & múltiplos fills (PAP-A-102)

When(
  "o agente cria um card {string} com múltiplos fills e blendMode {string}",
  async function (this: PaprikaWorld, name: string, blendMode: string) {
    const id = "bdd-v22-blend";
    this.data.blendId = id;
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id,
          name,
          x: 920,
          y: 80,
          width: 240,
          height: 150,
          radius: 12,
          blendMode,
          fills: [
            {
              kind: "gradient",
              gradient: {
                type: "linear",
                angle: 135,
                stops: [
                  { color: "#1a1f31", offset: 0 },
                  { color: "#7c2d12", offset: 1 },
                ],
              },
              opacity: 1,
              blendMode: "normal",
              visible: true,
            },
            {
              kind: "solid",
              color: "#f59e0b",
              opacity: 0.4,
              blendMode: "overlay",
              visible: true,
            },
          ],
        },
      ],
    });
    await waitForNodeVisible(this, id);
  },
);

Then(
  "o nó {string} persiste os múltiplos fills e blendMode {string} no documento",
  async function (this: PaprikaWorld, _name: string, blendMode: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.blendId as string);
      assert.equal(node.blendMode, blendMode, `blendMode esperado "${blendMode}", obtido "${node.blendMode}"`);
      assert.ok(Array.isArray(node.fills) && node.fills.length === 2, `esperava 2 fills, recebi ${JSON.stringify(node.fills)}`);
      assert.equal(node.fills[0]?.kind, "gradient");
      assert.equal(node.fills[1]?.kind, "solid");
      assert.equal(node.fills[1]?.blendMode, "overlay");
    });
  },
);

Then(
  "o canvas renderiza o nó {string} com mixBlendMode {string} e camadas de fill",
  async function (this: PaprikaWorld, _name: string, blendMode: string) {
    const id = this.data.blendId as string;
    await pollUntil(async () => {
      const styles = await this.page.locator(`[data-paprika-id="${id}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          mixBlendMode: cs.mixBlendMode,
          backgroundImage: cs.backgroundImage,
          backgroundBlendMode: cs.backgroundBlendMode,
        };
      });
      assert.equal(styles.mixBlendMode, blendMode, `mixBlendMode no canvas: ${styles.mixBlendMode}`);
      assert.ok(
        styles.backgroundImage.includes("linear-gradient") && styles.backgroundImage.split("linear-gradient").length >= 3,
        `backgroundImage sem múltiplas camadas: ${styles.backgroundImage}`,
      );
      assert.ok(
        styles.backgroundBlendMode.includes("overlay"),
        `backgroundBlendMode sem "overlay": ${styles.backgroundBlendMode}`,
      );
    });
  },
);

When(
  "o agente exporta o nó {string} em HTML e Tailwind",
  async function (this: PaprikaWorld, _name: string) {
    const rootId = this.data.blendId as string;
    this.data.blendHtml = textOf(await callOk(this, "export_code", { rootId, format: "html" }));
    this.data.blendTailwind = textOf(await callOk(this, "export_code", { rootId, format: "tailwind" }));
  },
);

Then("as exportações preservam o blendMode e as camadas de fill do nó", async function (this: PaprikaWorld) {
  const html = String(this.data.blendHtml ?? "");
  const tw = String(this.data.blendTailwind ?? "");
  assert.ok(html.includes("mix-blend-mode:multiply"), `HTML sem mix-blend-mode:multiply: ${html.slice(0, 400)}`);
  assert.ok(html.includes("background-blend-mode:overlay, normal"), `HTML sem background-blend-mode: ${html.slice(0, 400)}`);
  assert.ok(tw.includes("mix-blend-multiply"), `Tailwind sem mix-blend-multiply: ${tw.slice(0, 400)}`);
  assert.ok(tw.includes("backgroundBlendMode"), `Tailwind sem backgroundBlendMode: ${tw.slice(0, 400)}`);
});

// ---------------------------------------------------------------- 2. Fills de imagem, padrão e ruído (PAP-A-103)

When(
  "o agente registra uma textura e cria um card {string} com fill de imagem tile e ruído procedural",
  async function (this: PaprikaWorld, name: string) {
    const pageErrors: string[] = [];
    const onError = (err: Error) => pageErrors.push(err.message);
    this.page.on("pageerror", onError);
    this.data.texturePageErrors = pageErrors;

    try {
      await callOk(this, "set_assets", { assets: { bddGrainTex: TINY_PNG } });
      const id = "bdd-v22-texture";
      this.data.textureId = id;
      await callOk(this, "create_nodes", {
        nodes: [
          {
            type: "frame",
            id,
            name,
            x: 920,
            y: 260,
            width: 240,
            height: 150,
            radius: 10,
            fills: [
              { kind: "solid", color: "#1e1b4b" },
              { kind: "image", src: "$bddGrainTex", fit: "tile", tileSize: 24, opacity: 0.8, blendMode: "soft-light" },
              { kind: "noise", amount: 0.25, scale: 1.5, monochrome: true, seed: 7, blendMode: "overlay" },
            ],
          },
        ],
      });
      await waitForNodeVisible(this, id);
    } finally {
      this.page.off("pageerror", onError);
    }
  },
);

Then(
  "o nó {string} persiste os fills de imagem e ruído no documento",
  async function (this: PaprikaWorld, _name: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.textureId as string);
      assert.ok(Array.isArray(node.fills) && node.fills.length === 3, `esperava 3 fills, obtido ${JSON.stringify(node.fills)}`);
      assert.equal(node.fills[1]?.kind, "image");
      assert.equal(node.fills[1]?.fit, "tile");
      assert.equal(node.fills[1]?.tileSize, 24);
      assert.equal(node.fills[2]?.kind, "noise");
      assert.equal(node.fills[2]?.monochrome, true);
      assert.equal(node.fills[2]?.seed, 7);
    });
  },
);

Then(
  "o canvas renderiza o nó {string} com repetição de padrão e sem erros de página",
  async function (this: PaprikaWorld, _name: string) {
    const id = this.data.textureId as string;
    await pollUntil(async () => {
      const loc = this.page.locator(`[data-paprika-id="${id}"]`);
      const box = await loc.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, "nó com textura não tem bounding box visível");
      const styles = await loc.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          backgroundRepeat: cs.backgroundRepeat,
          backgroundImage: cs.backgroundImage,
          backgroundSize: cs.backgroundSize,
        };
      });
      assert.ok(styles.backgroundRepeat.includes("repeat"), `backgroundRepeat esperado incluir repeat: ${styles.backgroundRepeat}`);
      assert.ok(styles.backgroundImage.includes("url("), `backgroundImage sem url(): ${styles.backgroundImage}`);
      assert.ok(styles.backgroundSize.includes("24px"), `backgroundSize sem tileSize 24px: ${styles.backgroundSize}`);
    });
    const errors = (this.data.texturePageErrors as string[] | undefined) ?? [];
    assert.deepEqual(errors, [], `erros de página durante renderização de textura/ruído: ${errors.join("; ")}`);
  },
);

// ---------------------------------------------------------------- 3. Transformações 3D e perspectiva (PAP-A-104)

When(
  "o agente cria um palco plano {string} com o filho {string}",
  async function (this: PaprikaWorld, stageName: string, childName: string) {
    this.data.stage3dId = "bdd-v22-stage3d";
    this.data.card3dId = "bdd-v22-card3d";
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: this.data.stage3dId,
          name: stageName,
          x: 920,
          y: 440,
          width: 320,
          height: 220,
          clip: false,
          fill: "#111827",
          children: [
            {
              type: "rect",
              id: this.data.card3dId,
              name: childName,
              x: 60,
              y: 40,
              width: 180,
              height: 140,
              fill: "#3b82f6",
            },
          ],
        },
      ],
    });
    await waitForNodeVisible(this, this.data.stage3dId as string);
    await waitForNodeVisible(this, this.data.card3dId as string);
  },
);

When(
  "o agente aplica perspectiva {int} e rotação 3D no {string} e no {string}",
  async function (this: PaprikaWorld, perspective: number, _stageName: string, _childName: string) {
    await callOk(this, "update_nodes", {
      updates: [
        {
          id: this.data.stage3dId as string,
          props: { perspective, transformStyle: "preserve-3d" },
        },
        {
          id: this.data.card3dId as string,
          props: { rotateX: 15, rotateY: -30, translateZ: 40, backfaceVisible: false },
        },
      ],
    });
  },
);

Then(
  "o canvas aplica perspectiva {int}px no {string} e transformação 3D no {string}",
  async function (this: PaprikaWorld, perspective: number, _stageName: string, _childName: string) {
    const stageId = this.data.stage3dId as string;
    const cardId = this.data.card3dId as string;
    await pollUntil(async () => {
      const stageStyle = await this.page.locator(`[data-paprika-id="${stageId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { perspective: cs.perspective, transformStyle: cs.transformStyle };
      });
      assert.equal(stageStyle.perspective, `${perspective}px`, `perspective no DOM: ${stageStyle.perspective}`);
      assert.equal(stageStyle.transformStyle, "preserve-3d", `transformStyle no DOM: ${stageStyle.transformStyle}`);

      const cardStyle = await this.page.locator(`[data-paprika-id="${cardId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          inlineTransform: (el as HTMLElement).style.transform,
          computedTransform: cs.transform,
          backfaceVisibility: cs.backfaceVisibility,
        };
      });
      assert.ok(cardStyle.inlineTransform.includes("rotateX(15deg)"), `transform sem rotateX: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.inlineTransform.includes("rotateY(-30deg)"), `transform sem rotateY: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.inlineTransform.includes("translateZ(40px)"), `transform sem translateZ: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.computedTransform.startsWith("matrix3d("), `computed transform não é matrix3d: ${cardStyle.computedTransform}`);
      assert.equal(cardStyle.backfaceVisibility, "hidden", `backfaceVisibility esperado hidden: ${cardStyle.backfaceVisibility}`);
    });
  },
);

Then(
  "a perspectiva do {string} e a transformação 3D do {string} são revertidas",
  async function (this: PaprikaWorld, _stageName: string, _childName: string) {
    const stageId = this.data.stage3dId as string;
    const cardId = this.data.card3dId as string;
    await pollUntil(async () => {
      const stageNode = await nodeById(this, stageId);
      const cardNode = await nodeById(this, cardId);
      assert.equal(stageNode.perspective, undefined, `perspective ainda no doc: ${stageNode.perspective}`);
      assert.equal(cardNode.rotateX, undefined, `rotateX ainda no doc: ${cardNode.rotateX}`);
      assert.equal(cardNode.rotateY, undefined, `rotateY ainda no doc: ${cardNode.rotateY}`);

      const stagePersp = await this.page
        .locator(`[data-paprika-id="${stageId}"]`)
        .evaluate((el) => getComputedStyle(el).perspective);
      const cardTransform = await this.page
        .locator(`[data-paprika-id="${cardId}"]`)
        .evaluate((el) => getComputedStyle(el).transform);
      assert.equal(stagePersp, "none", `perspective não reverteu no DOM: ${stagePersp}`);
      assert.equal(cardTransform, "none", `transform não reverteu no DOM: ${cardTransform}`);
    });
  },
);

// ---------------------------------------------------------------- 4. Tipografia avançada

When(
  "o agente cria um texto {string} com eixos variáveis, recursos OpenType e lineHeight {string}",
  async function (this: PaprikaWorld, name: string, lineHeight: string) {
    const id = "bdd-v22-type";
    this.data.typeId = id;
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "text",
          id,
          name,
          x: 920,
          y: 700,
          width: 320,
          height: "hug",
          text: "0123456789 fi fl",
          fontFamily: "Fraunces, serif",
          fontSize: 28,
          fontWeight: 600,
          fontStyle: "italic",
          lineHeight,
          fontAxes: { opsz: 32, GRAD: 50 },
          fontFeatures: { liga: true, tnum: 1, ss01: 2, kern: false },
          color: "#111827",
        },
      ],
    });
    await waitForNodeVisible(this, id);
  },
);

Then(
  "o nó {string} persiste fontAxes, fontFeatures, itálico e lineHeight {string} no documento",
  async function (this: PaprikaWorld, _name: string, lineHeight: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.typeId as string);
      assert.equal(node.fontStyle, "italic");
      assert.equal(node.lineHeight, lineHeight);
      assert.deepEqual(node.fontAxes, { opsz: 32, GRAD: 50 });
      assert.deepEqual(node.fontFeatures, { liga: true, tnum: 1, ss01: 2, kern: false });
    });
  },
);

Then(
  "o canvas renderiza o nó {string} com variação de fonte, recursos OpenType e line-height normal",
  async function (this: PaprikaWorld, _name: string) {
    const id = this.data.typeId as string;
    await pollUntil(async () => {
      const styles = await this.page.locator(`[data-paprika-id="${id}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          fontStyle: cs.fontStyle,
          inlineLineHeight: (el as HTMLElement).style.lineHeight,
          fontVariationSettings: cs.fontVariationSettings,
          fontFeatureSettings: cs.fontFeatureSettings,
        };
      });
      assert.equal(styles.fontStyle, "italic", `fontStyle no canvas: ${styles.fontStyle}`);
      assert.equal(styles.inlineLineHeight, "normal", `line-height inline no canvas: ${styles.inlineLineHeight}`);
      assert.ok(styles.fontVariationSettings.includes('"opsz" 32'), `fontVariationSettings sem opsz 32: ${styles.fontVariationSettings}`);
      assert.ok(styles.fontVariationSettings.includes('"GRAD" 50'), `fontVariationSettings sem GRAD 50: ${styles.fontVariationSettings}`);
      assert.ok(styles.fontFeatureSettings.includes('"tnum"'), `fontFeatureSettings sem tnum: ${styles.fontFeatureSettings}`);
      assert.ok(styles.fontFeatureSettings.includes('"ss01" 2'), `fontFeatureSettings sem ss01 2: ${styles.fontFeatureSettings}`);
    });
  },
);

// ---------------------------------------------------------------- 5. Pixel art v2.2 (PAP-A-116)

async function readSpriteRows(world: PaprikaWorld, id: string, w: number, h: number): Promise<string[]> {
  const res = await callOk(world, "get_pixels", {
    id,
    frame: 0,
    region: { x: 0, y: 0, w, h },
  });
  const rows = res.structuredContent?.rows as string[] | undefined;
  assert.ok(Array.isArray(rows) && rows.length === h, `get_pixels sem rows esperadas: ${textOf(res)}`);
  return rows;
}

When(
  "o agente cria um sprite v2.2 {string} e aplica transform_pixels outline e shift",
  async function (this: PaprikaWorld, name: string) {
    const created = await callOk(this, "create_sprite", {
      name,
      gridWidth: 6,
      gridHeight: 6,
      colorMode: "indexed",
      palette: ["#00000000", "#111111", "#e06040"],
      layers: ["Base"],
      x: 920,
      y: 800,
    });
    const spriteId = created.structuredContent?.spriteId as string;
    const layerIds = created.structuredContent?.layerIds as string[];
    assert.ok(spriteId && layerIds?.[0], "create_sprite não retornou spriteId/layerIds");
    this.data.v22SpriteId = spriteId;
    this.data.v22SpriteLayerId = layerIds[0];
    await waitForNodeVisible(this, spriteId);

    // Pinta o centro (2,2) com índice 2, cria contorno 4-conectado com índice 1 e desloca +1 em X.
    await callOk(this, "paint_pixels", { id: layerIds[0], frame: 0, points: [[2, 2, 2]] });
    const out = await callOk(this, "transform_pixels", {
      id: layerIds[0],
      frame: 0,
      action: "outline",
      color: 1,
      connectivity: 4,
    });
    assert.equal(out.structuredContent?.changed, 4, `outline deveria alterar 4 pixels: ${textOf(out)}`);

    const shifted = await callOk(this, "transform_pixels", {
      id: layerIds[0],
      frame: 0,
      action: "shift",
      dx: 1,
      dy: 0,
      wrap: true,
    });
    assert.ok((shifted.structuredContent?.changed as number) > 0, `shift não moveu pixels: ${textOf(shifted)}`);
  },
);

Then(
  "os pixels transformados do sprite {string} refletem o contorno deslocado",
  async function (this: PaprikaWorld, _name: string) {
    await pollUntil(async () => {
      const rows = await readSpriteRows(this, this.data.v22SpriteLayerId as string, 6, 6);
      // Cruz centrada originalmente em (2,2) foi deslocada para (3,2):
      // linha 1: ...1..  | linha 2: ..121.  | linha 3: ...1..
      assert.equal(rows[1], "...1..", `linha 1 inesperada: ${rows.join(" / ")}`);
      assert.equal(rows[2], "..121.", `linha 2 inesperada: ${rows.join(" / ")}`);
      assert.equal(rows[3], "...1..", `linha 3 inesperada: ${rows.join(" / ")}`);
    });
  },
);

When(
  "o agente transforma o sprite {string} em componente, instancia e agrupa com outro sprite",
  async function (this: PaprikaWorld, _name: string) {
    const spriteId = this.data.v22SpriteId as string;
    const layerId = this.data.v22SpriteLayerId as string;
    await callOk(this, "create_component", { id: spriteId });

    const instId = "bdd-v22-sprite-inst";
    this.data.v22SpriteInstId = instId;
    await callOk(this, "create_instance", { componentId: spriteId, id: instId, scale: 1 });
    await waitForNodeVisible(this, instId);

    // Pinta novo pixel no mestre em (0,0) e valida propagação para a instância.
    await callOk(this, "paint_pixels", { id: layerId, frame: 0, points: [[0, 0, 2]] });

    const sibling = await callOk(this, "create_sprite", {
      name: "Moeda",
      gridWidth: 4,
      gridHeight: 4,
      colorMode: "indexed",
      palette: ["#00000000", "#facc15"],
      layers: ["Base"],
      x: 1120,
      y: 800,
    });
    const siblingId = sibling.structuredContent?.spriteId as string;
    this.data.v22SpriteSiblingId = siblingId;
    await waitForNodeVisible(this, siblingId);

    this.data.v22SpriteGroupId = "bdd-v22-sprite-group";
    await callOk(this, "group_nodes", {
      action: "group",
      ids: [instId, siblingId],
      id: this.data.v22SpriteGroupId,
      name: "Grupo Sprites",
    });
    await waitForNodeVisible(this, this.data.v22SpriteGroupId as string);
  },
);

Then(
  "a instância do sprite {string} acompanha novas pinturas no mestre e permanece no grupo",
  async function (this: PaprikaWorld, _name: string) {
    const masterId = this.data.v22SpriteId as string;
    const instId = this.data.v22SpriteInstId as string;
    const groupId = this.data.v22SpriteGroupId as string;
    const siblingId = this.data.v22SpriteSiblingId as string;

    await pollUntil(async () => {
      const masterRows = await readSpriteRows(this, masterId, 6, 6);
      const instRows = await readSpriteRows(this, instId, 6, 6);
      assert.deepEqual(instRows, masterRows, "pixels da instância não acompanharam o sprite mestre");
      assert.notEqual(instRows[0]?.[0], ".", "pixel (0,0) pintado no mestre não propagou");

      const instNode = await nodeById(this, instId);
      assert.equal(instNode.type, "sprite");
      assert.equal(instNode.instanceOf, masterId);

      const groupNode = await nodeById(this, groupId);
      assert.equal(groupNode.type, "group");
      assert.deepEqual(groupNode.children, [instId, siblingId]);
    });
  },
);

When(
  "o agente cria um sprite {string} com camadas, grupo e slice e faz round-trip em Aseprite",
  async function (this: PaprikaWorld, name: string) {
    const created = await callOk(this, "create_sprite", {
      name,
      gridWidth: 4,
      gridHeight: 4,
      colorMode: "indexed",
      palette: ["#00000000", "#112233", "#e06040"],
      frames: 2,
      layers: ["Base", "Shade"],
      tags: [{ name: "idle", from: 0, to: 1, direction: "pingpong", repeat: 2 }],
      x: 920,
      y: 960,
    });
    const spriteId = created.structuredContent?.spriteId as string;
    const layerIds = created.structuredContent?.layerIds as string[];
    assert.ok(spriteId && layerIds?.length === 2, "create_sprite não retornou 2 camadas");

    await callOk(this, "paint_pixels", { id: layerIds[0]!, frame: 0, points: [[0, 0, 1], [1, 0, 2]] });
    await callOk(this, "paint_pixels", { id: layerIds[1]!, frame: 0, points: [[0, 0, 2]] });
    await callOk(this, "update_nodes", {
      updates: [{ id: layerIds[1]!, props: { blendMode: "multiply", opacity: 0.5 } }],
    });
    await callOk(this, "edit_sprite_meta", {
      id: spriteId,
      layerGroups: [{ id: "grp_char", name: "Personagem", parentId: null, visible: true }],
      assignLayers: [
        { layerId: layerIds[0]!, groupId: "grp_char" },
        { layerId: layerIds[1]!, groupId: "grp_char" },
      ],
      slices: [
        { id: "sl_hit", name: "espada", x: 1, y: 0, w: 2, h: 3, kind: "hitbox", pivot: { x: 2, y: 3 } },
      ],
    });

    const exp = await callOk(this, "export_sprite", { id: spriteId, format: "ase" });
    const resource = exp.content?.find((c) => c.type === "resource")?.resource;
    assert.ok(resource?.blob && resource.uri?.endsWith(".aseprite"), `export_sprite ase sem blob .aseprite: ${textOf(exp)}`);

    const imp = await callOk(this, "import_sprite", {
      src: `data:application/octet-stream;base64,${resource.blob}`,
      name: `${name}RT`,
    });
    this.data.aseRtSpriteId = imp.structuredContent?.spriteId as string;
    this.data.aseRtLayerIds = imp.structuredContent?.layerIds as string[];
    assert.ok(this.data.aseRtSpriteId, `import_sprite não retornou spriteId: ${textOf(imp)}`);
    await waitForNodeVisible(this, this.data.aseRtSpriteId as string);
  },
);

Then(
  "o sprite reimportado aparece no canvas preservando camadas, blendMode, grupos e slices",
  async function (this: PaprikaWorld) {
    const rtId = this.data.aseRtSpriteId as string;
    const rtLayers = this.data.aseRtLayerIds as string[];
    await waitForNodeVisible(this, rtId);
    await pollUntil(async () => {
      const sprite = await nodeById(this, rtId);
      assert.equal(sprite.type, "sprite");
      assert.equal(sprite.gridWidth, 4);
      assert.equal(sprite.gridHeight, 4);
      assert.equal(rtLayers.length, 2, `esperava 2 camadas reimportadas, obtido ${rtLayers.length}`);

      const shade = await nodeById(this, rtLayers[1]!);
      assert.equal(shade.blendMode, "multiply", `blendMode da camada Shade: ${shade.blendMode}`);

      assert.ok(
        Array.isArray(sprite.layerGroups) && sprite.layerGroups.some((g: { name?: string }) => g.name === "Personagem"),
        `layerGroups não preservado: ${JSON.stringify(sprite.layerGroups)}`,
      );
      assert.ok(
        Array.isArray(sprite.slices) && sprite.slices.some((s: { name?: string }) => s.name === "espada"),
        `slices não preservado: ${JSON.stringify(sprite.slices)}`,
      );
    });
  },
);

// ---------------------------------------------------------------- 6. Overview top header (PAP-A-076)

Then(
  "o cabeçalho do overview exibe a marca {string}, a versão e o status do MCP",
  async function (this: PaprikaWorld, brand: string) {
    const verRes = await this.session!.external.fetch("/api/version");
    assert.equal(verRes.status, 200, `/api/version retornou ${verRes.status}`);
    const verJson = (await verRes.json()) as { version?: string; mcpPath?: string };
    assert.ok(verJson.version, "/api/version sem version");
    assert.equal(verJson.mcpPath, "/mcp", `mcpPath inesperado: ${verJson.mcpPath}`);

    const header = this.page.getByRole("banner", { name: "Cabeçalho da visão geral" });
    await header.waitFor({ state: "visible", timeout: 10_000 });
    await header.getByRole("img", { name: brand }).waitFor({ state: "visible", timeout: 10_000 });
    await header.getByRole("button", { name: /^Sobre o Paprika/ }).waitFor({ state: "visible", timeout: 10_000 });
    await header
      .getByRole("button", { name: "Conectar agente pelo MCP em /mcp" })
      .waitFor({ state: "visible", timeout: 10_000 });

    const pillText = (await header.getByTestId("overview-status-pill").textContent()) ?? "";
    const shortVer = verJson.version.split("+", 1)[0] ?? verJson.version;
    assert.ok(pillText.includes(`v${shortVer}`), `pill de status sem versão v${shortVer}: "${pillText}"`);
    assert.ok(pillText.includes("MCP em /mcp"), `pill de status sem "MCP em /mcp": "${pillText}"`);
  },
);

Then("o rodapé da barra lateral não duplica versão, idioma nem tema", async function (this: PaprikaWorld) {
  const sidebar = this.page.getByRole("complementary", { name: "Menu de workspaces" });
  await sidebar.waitFor({ state: "visible", timeout: 10_000 });
  assert.equal(await sidebar.getByRole("button", { name: /^Sobre o Paprika/ }).count(), 0);
  assert.equal(await sidebar.getByRole("button", { name: /^Idioma:/ }).count(), 0);
  assert.equal(await sidebar.getByRole("radiogroup", { name: "Tema" }).count(), 0);
});

When(
  "eu abro os diálogos de status MCP e de versão pelo cabeçalho do overview",
  async function (this: PaprikaWorld) {
    const header = this.page.getByRole("banner", { name: "Cabeçalho da visão geral" });
    await header.getByRole("button", { name: "Conectar agente pelo MCP em /mcp" }).click();
    const connectDialog = this.page.getByRole("dialog", { name: "Conectar seu agente" });
    await connectDialog.waitFor({ state: "visible", timeout: 10_000 });
    this.data.connectDialogOpened = true;
    await this.page.keyboard.press("Escape");
    await connectDialog.waitFor({ state: "hidden", timeout: 10_000 });

    await header.getByRole("button", { name: /^Sobre o Paprika/ }).click();
    const aboutDialog = this.page.getByRole("dialog", { name: "Sobre o Paprika" });
    await aboutDialog.waitFor({ state: "visible", timeout: 10_000 });
    this.data.aboutDialogOpened = true;
    await this.page.keyboard.press("Escape");
    await aboutDialog.waitFor({ state: "hidden", timeout: 10_000 });
  },
);

Then(
  "os diálogos {string} e {string} abrem corretamente",
  async function (this: PaprikaWorld, _connectTitle: string, _aboutTitle: string) {
    assert.equal(this.data.connectDialogOpened, true, "diálogo Conectar seu agente não abriu");
    assert.equal(this.data.aboutDialogOpened, true, "diálogo Sobre o Paprika não abriu");
  },
);

// ---------------------------------------------------------------- 7a. Pins relacionados e snapshots de região (PAP-A-044)

When(
  "um frame {string} é criado e dois pins relacionados são registrados nele",
  async function (this: PaprikaWorld, name: string) {
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-v22-pin-card",
          name,
          x: 920,
          y: 1120,
          width: 360,
          height: 180,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "bdd-v22-pin-badge",
              name: "Selo Pin",
              x: 24,
              y: 20,
              width: 120,
              height: 36,
              fill: "#e23b2e",
              radius: 8,
            },
          ],
        },
      ],
    });
    await waitForNodeVisible(this, "bdd-v22-pin-card");

    const wsRes = await this.session!.external.fetch("/api/workspaces");
    assert.equal(wsRes.status, 200);
    const { active: workspaceId } = (await wsRes.json()) as { active: string };
    this.data.pinWorkspaceId = workspaceId;

    const p1Res = await this.session!.external.fetch("/api/pins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        nodeId: "bdd-v22-pin-badge",
        region: { x: 24, y: 20, width: 120, height: 36 },
        text: "Aumentar contraste do selo",
      }),
    });
    assert.equal(p1Res.status, 201, `POST /api/pins p1 falhou (${p1Res.status})`);
    const p1 = ((await p1Res.json()) as {
      pin: { id: string; n: number; snapshot?: { url: string; width: number; height: number; size: number } };
    }).pin;
    this.data.pin1 = p1;

    const p2Res = await this.session!.external.fetch("/api/pins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        nodeId: "bdd-v22-pin-card",
        relatedPinId: p1.id,
        region: { x: 10, y: 10, width: 200, height: 90 },
        text: "Ajustar aqui também",
      }),
    });
    assert.equal(p2Res.status, 201, `POST /api/pins p2 falhou (${p2Res.status})`);
    const p2 = ((await p2Res.json()) as {
      pin: { id: string; relatedPinId?: string; relatedPin?: { id: string; text: string } };
    }).pin;
    this.data.pin2 = p2;
  },
);

Then("o snapshot PNG da região do primeiro pin está acessível pela API", async function (this: PaprikaWorld) {
  const p1 = this.data.pin1 as {
    id: string;
    snapshot?: { url: string; width: number; height: number; size: number };
  };
  assert.ok(p1.snapshot, "primeiro pin não retornou snapshot automático de região");
  assert.equal(p1.snapshot.url, `/api/pins/${p1.id}/snapshot`);
  assert.ok(p1.snapshot.width > 0 && p1.snapshot.height > 0, `dimensões inválidas: ${JSON.stringify(p1.snapshot)}`);

  const snapRes = await this.session!.external.fetch(p1.snapshot.url);
  assert.equal(snapRes.status, 200, `GET snapshot falhou (${snapRes.status})`);
  assert.equal(snapRes.headers.get("content-type"), "image/png");
  const bytes = (await snapRes.arrayBuffer()).byteLength;
  assert.equal(bytes, p1.snapshot.size, `tamanho do PNG (${bytes}) difere de snapshot.size (${p1.snapshot.size})`);
});

When("o agente consulta list_pins com imagens e assume o pin relacionado", async function (this: PaprikaWorld) {
  const workspaceId = this.data.pinWorkspaceId as string;
  const p2 = this.data.pin2 as { id: string };
  this.data.listedPins = await callOk(this, "list_pins", { workspaceId, includeImages: true });
  this.data.claimedPin = await callOk(this, "act_on_pin", { action: "claim", id: p2.id });
});

Then("o agente recebe o snapshot embutido e a referência ao pin original", async function (this: PaprikaWorld) {
  const p1 = this.data.pin1 as { id: string };
  const listed = this.data.listedPins as ToolResult;
  const claimed = this.data.claimedPin as ToolResult;

  const listedImages = listed.content?.filter((c) => c.type === "image") ?? [];
  assert.ok(listedImages.length >= 2, `esperava ao menos 2 snapshots embutidos em list_pins, obtido ${listedImages.length}`);

  const claimedPin = claimed.structuredContent?.pin as
    | { relatedPinId?: string; relatedPin?: { id?: string; text?: string } }
    | undefined;
  assert.equal(claimedPin?.relatedPinId, p1.id, `relatedPinId divergente: ${JSON.stringify(claimedPin)}`);
  assert.equal(claimedPin?.relatedPin?.text, "Aumentar contraste do selo");
  assert.ok(
    claimed.content?.some((c) => c.type === "image"),
    "act_on_pin claim não retornou imagem do snapshot de região",
  );
});

// ---------------------------------------------------------------- 7b. Conversão forma→frame com undo (PAP-A-069 / RF-01)

When(
  "o agente cria uma elipse {string} e a converte em frame via convert_to_frame",
  async function (this: PaprikaWorld, name: string) {
    const id = "bdd-v22-oval";
    this.data.convertId = id;
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "ellipse",
          id,
          name,
          x: 920,
          y: 1340,
          width: 140,
          height: 80,
          fill: "#c43d27",
        },
      ],
    });
    await waitForNodeVisible(this, id);

    const before = await nodeById(this, id);
    assert.equal(before.type, "ellipse", `tipo inicial esperado ellipse, obtido ${before.type}`);

    await callOk(this, "apply_ops", {
      ops: [{ op: "convert_to_frame", id }],
    });
  },
);

Then(
  "o nó {string} passa a ser um frame com contorno {string} no documento e no canvas",
  async function (this: PaprikaWorld, _name: string, contour: string) {
    const id = this.data.convertId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.type, "frame", `tipo após convert_to_frame: ${node.type}`);
      assert.equal(node.contour, contour, `contour esperado "${contour}", obtido "${node.contour}"`);
      assert.equal(node.width, 140);
      assert.equal(node.height, 80);

      const domType = await this.page.locator(`[data-paprika-id="${id}"]`).getAttribute("data-paprika-type");
      assert.equal(domType, "frame", `data-paprika-type no DOM deveria ser frame, está "${domType}"`);
    });
  },
);

Then(
  "o nó {string} volta a ser uma elipse no documento e no canvas",
  async function (this: PaprikaWorld, _name: string) {
    const id = this.data.convertId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.type, "ellipse", `tipo após undo deveria ser ellipse, está "${node.type}"`);
      assert.equal(node.contour, undefined, `contour deveria ter sumido após undo: ${node.contour}`);

      const domType = await this.page.locator(`[data-paprika-id="${id}"]`).getAttribute("data-paprika-type");
      assert.equal(domType, "ellipse", `data-paprika-type no DOM deveria voltar a ellipse, está "${domType}"`);
    });
  },
);
