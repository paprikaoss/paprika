// BDD steps for v2.1 / v2.2 surfaces (qa/features/surfaces-2-2.feature).
// Contracts verified in server/contract/mcp.json and real selectors in
// apps/web/src/components/frontends/overview/overview-header.tsx and canvas/node-view.tsx.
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
  assert.ok(!res.isError, `MCP tool ${tool} failed: ${text}`);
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

// ---------------------------------------------------------------- 1. Blend modes & multiple fills (PAP-A-102)

When(
  "the agent creates a card {string} with multiple fills and blendMode {string}",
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
  "node {string} persists multiple fills and blendMode {string} in the document",
  async function (this: PaprikaWorld, _name: string, blendMode: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.blendId as string);
      assert.equal(node.blendMode, blendMode, `expected blendMode "${blendMode}", got "${node.blendMode}"`);
      assert.ok(Array.isArray(node.fills) && node.fills.length === 2, `expected 2 fills, got ${JSON.stringify(node.fills)}`);
      assert.equal(node.fills[0]?.kind, "gradient");
      assert.equal(node.fills[1]?.kind, "solid");
      assert.equal(node.fills[1]?.blendMode, "overlay");
    });
  },
);

Then(
  "the canvas renders node {string} with mixBlendMode {string} and fill layers",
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
      assert.equal(styles.mixBlendMode, blendMode, `mixBlendMode on canvas: ${styles.mixBlendMode}`);
      assert.ok(
        styles.backgroundImage.includes("linear-gradient") && styles.backgroundImage.split("linear-gradient").length >= 3,
        `backgroundImage missing multiple layers: ${styles.backgroundImage}`,
      );
      assert.ok(
        styles.backgroundBlendMode.includes("overlay"),
        `backgroundBlendMode missing "overlay": ${styles.backgroundBlendMode}`,
      );
    });
  },
);

When(
  "the agent exports node {string} in HTML and Tailwind",
  async function (this: PaprikaWorld, _name: string) {
    const rootId = this.data.blendId as string;
    this.data.blendHtml = textOf(await callOk(this, "export_code", { rootId, format: "html" }));
    this.data.blendTailwind = textOf(await callOk(this, "export_code", { rootId, format: "tailwind" }));
  },
);

Then("the exports preserve the node's blendMode and fill layers", async function (this: PaprikaWorld) {
  const html = String(this.data.blendHtml ?? "");
  const tw = String(this.data.blendTailwind ?? "");
  assert.ok(html.includes("mix-blend-mode:multiply"), `HTML missing mix-blend-mode:multiply: ${html.slice(0, 400)}`);
  assert.ok(html.includes("background-blend-mode:overlay, normal"), `HTML missing background-blend-mode: ${html.slice(0, 400)}`);
  assert.ok(tw.includes("mix-blend-multiply"), `Tailwind missing mix-blend-multiply: ${tw.slice(0, 400)}`);
  assert.ok(tw.includes("backgroundBlendMode"), `Tailwind missing backgroundBlendMode: ${tw.slice(0, 400)}`);
});

// ---------------------------------------------------------------- 2. Image, tile pattern, and noise fills (PAP-A-103)

When(
  "the agent registers a texture and creates a card {string} with a tiled image fill and procedural noise",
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
  "node {string} persists the image and noise fills in the document",
  async function (this: PaprikaWorld, _name: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, this.data.textureId as string);
      assert.ok(Array.isArray(node.fills) && node.fills.length === 3, `expected 3 fills, got ${JSON.stringify(node.fills)}`);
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
  "the canvas renders node {string} with pattern repeat and without page errors",
  async function (this: PaprikaWorld, _name: string) {
    const id = this.data.textureId as string;
    await pollUntil(async () => {
      const loc = this.page.locator(`[data-paprika-id="${id}"]`);
      const box = await loc.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, "textured node has no visible bounding box");
      const styles = await loc.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          backgroundRepeat: cs.backgroundRepeat,
          backgroundImage: cs.backgroundImage,
          backgroundSize: cs.backgroundSize,
        };
      });
      assert.ok(styles.backgroundRepeat.includes("repeat"), `expected backgroundRepeat to include repeat: ${styles.backgroundRepeat}`);
      assert.ok(styles.backgroundImage.includes("url("), `backgroundImage missing url(): ${styles.backgroundImage}`);
      assert.ok(styles.backgroundSize.includes("24px"), `backgroundSize missing tileSize 24px: ${styles.backgroundSize}`);
    });
    const errors = (this.data.texturePageErrors as string[] | undefined) ?? [];
    assert.deepEqual(errors, [], `page errors while rendering texture/noise: ${errors.join("; ")}`);
  },
);

// ---------------------------------------------------------------- 3. 3D transforms and perspective (PAP-A-104)

When(
  "the agent creates a flat stage {string} with child {string}",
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
  "the agent applies perspective {int} and 3D rotation to {string} and {string}",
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
  "the canvas applies {int}px perspective to {string} and a 3D transform to {string}",
  async function (this: PaprikaWorld, perspective: number, _stageName: string, _childName: string) {
    const stageId = this.data.stage3dId as string;
    const cardId = this.data.card3dId as string;
    await pollUntil(async () => {
      const stageStyle = await this.page.locator(`[data-paprika-id="${stageId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { perspective: cs.perspective, transformStyle: cs.transformStyle };
      });
      assert.equal(stageStyle.perspective, `${perspective}px`, `DOM perspective: ${stageStyle.perspective}`);
      assert.equal(stageStyle.transformStyle, "preserve-3d", `DOM transformStyle: ${stageStyle.transformStyle}`);

      const cardStyle = await this.page.locator(`[data-paprika-id="${cardId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          inlineTransform: (el as HTMLElement).style.transform,
          computedTransform: cs.transform,
          backfaceVisibility: cs.backfaceVisibility,
        };
      });
      assert.ok(cardStyle.inlineTransform.includes("rotateX(15deg)"), `transform missing rotateX: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.inlineTransform.includes("rotateY(-30deg)"), `transform missing rotateY: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.inlineTransform.includes("translateZ(40px)"), `transform missing translateZ: ${cardStyle.inlineTransform}`);
      assert.ok(cardStyle.computedTransform.startsWith("matrix3d("), `computed transform is not matrix3d: ${cardStyle.computedTransform}`);
      assert.equal(cardStyle.backfaceVisibility, "hidden", `expected backfaceVisibility hidden: ${cardStyle.backfaceVisibility}`);
    });
  },
);

Then(
  "the perspective on {string} and the 3D transform on {string} are reverted",
  async function (this: PaprikaWorld, _stageName: string, _childName: string) {
    const stageId = this.data.stage3dId as string;
    const cardId = this.data.card3dId as string;
    await pollUntil(async () => {
      const stageNode = await nodeById(this, stageId);
      const cardNode = await nodeById(this, cardId);
      assert.equal(stageNode.perspective, undefined, `perspective still in doc: ${stageNode.perspective}`);
      assert.equal(cardNode.rotateX, undefined, `rotateX still in doc: ${cardNode.rotateX}`);
      assert.equal(cardNode.rotateY, undefined, `rotateY still in doc: ${cardNode.rotateY}`);

      const stagePersp = await this.page
        .locator(`[data-paprika-id="${stageId}"]`)
        .evaluate((el) => getComputedStyle(el).perspective);
      const cardTransform = await this.page
        .locator(`[data-paprika-id="${cardId}"]`)
        .evaluate((el) => getComputedStyle(el).transform);
      assert.equal(stagePersp, "none", `perspective did not revert in DOM: ${stagePersp}`);
      assert.equal(cardTransform, "none", `transform did not revert in DOM: ${cardTransform}`);
    });
  },
);

// ---------------------------------------------------------------- 4. Advanced typography

When(
  "the agent creates a text {string} with variable axes, OpenType features, and lineHeight {string}",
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
  "node {string} persists fontAxes, fontFeatures, italic, and lineHeight {string} in the document",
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
  "the canvas renders node {string} with font variation settings, OpenType features, and normal line-height",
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
      assert.equal(styles.fontStyle, "italic", `fontStyle on canvas: ${styles.fontStyle}`);
      assert.equal(styles.inlineLineHeight, "normal", `inline line-height on canvas: ${styles.inlineLineHeight}`);
      assert.ok(styles.fontVariationSettings.includes('"opsz" 32'), `fontVariationSettings missing opsz 32: ${styles.fontVariationSettings}`);
      assert.ok(styles.fontVariationSettings.includes('"GRAD" 50'), `fontVariationSettings missing GRAD 50: ${styles.fontVariationSettings}`);
      assert.ok(styles.fontFeatureSettings.includes('"tnum"'), `fontFeatureSettings missing tnum: ${styles.fontFeatureSettings}`);
      assert.ok(styles.fontFeatureSettings.includes('"ss01" 2'), `fontFeatureSettings missing ss01 2: ${styles.fontFeatureSettings}`);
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
  assert.ok(Array.isArray(rows) && rows.length === h, `get_pixels missing expected rows: ${textOf(res)}`);
  return rows;
}

When(
  "the agent creates a v2.2 sprite {string} and applies transform_pixels outline and shift",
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
    assert.ok(spriteId && layerIds?.[0], "create_sprite did not return spriteId/layerIds");
    this.data.v22SpriteId = spriteId;
    this.data.v22SpriteLayerId = layerIds[0];
    await waitForNodeVisible(this, spriteId);

    // Paint center (2,2) with index 2, add 4-connected outline with index 1, and shift +1 in X.
    await callOk(this, "paint_pixels", { id: layerIds[0], frame: 0, points: [[2, 2, 2]] });
    const out = await callOk(this, "transform_pixels", {
      id: layerIds[0],
      frame: 0,
      action: "outline",
      color: 1,
      connectivity: 4,
    });
    assert.equal(out.structuredContent?.changed, 4, `outline should change 4 pixels: ${textOf(out)}`);

    const shifted = await callOk(this, "transform_pixels", {
      id: layerIds[0],
      frame: 0,
      action: "shift",
      dx: 1,
      dy: 0,
      wrap: true,
    });
    assert.ok((shifted.structuredContent?.changed as number) > 0, `shift did not move pixels: ${textOf(shifted)}`);
  },
);

Then(
  "the transformed pixels of sprite {string} reflect the shifted outline",
  async function (this: PaprikaWorld, _name: string) {
    await pollUntil(async () => {
      const rows = await readSpriteRows(this, this.data.v22SpriteLayerId as string, 6, 6);
      // Cross originally centered at (2,2) was shifted to (3,2):
      // row 1: ...1..  | row 2: ..121.  | row 3: ...1..
      assert.equal(rows[1], "...1..", `unexpected row 1: ${rows.join(" / ")}`);
      assert.equal(rows[2], "..121.", `unexpected row 2: ${rows.join(" / ")}`);
      assert.equal(rows[3], "...1..", `unexpected row 3: ${rows.join(" / ")}`);
    });
  },
);

When(
  "the agent turns sprite {string} into a component, instantiates it, and groups it with another sprite",
  async function (this: PaprikaWorld, _name: string) {
    const spriteId = this.data.v22SpriteId as string;
    const layerId = this.data.v22SpriteLayerId as string;
    await callOk(this, "create_component", { id: spriteId });

    const instId = "bdd-v22-sprite-inst";
    this.data.v22SpriteInstId = instId;
    await callOk(this, "create_instance", { componentId: spriteId, id: instId, scale: 1 });
    await waitForNodeVisible(this, instId);

    // Paint a new pixel on the master at (0,0) and verify propagation to the instance.
    await callOk(this, "paint_pixels", { id: layerId, frame: 0, points: [[0, 0, 2]] });

    const sibling = await callOk(this, "create_sprite", {
      name: "Coin",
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
      name: "Sprites Group",
    });
    await waitForNodeVisible(this, this.data.v22SpriteGroupId as string);
  },
);

Then(
  "the instance of sprite {string} tracks new paintings on the master and remains in the group",
  async function (this: PaprikaWorld, _name: string) {
    const masterId = this.data.v22SpriteId as string;
    const instId = this.data.v22SpriteInstId as string;
    const groupId = this.data.v22SpriteGroupId as string;
    const siblingId = this.data.v22SpriteSiblingId as string;

    await pollUntil(async () => {
      const masterRows = await readSpriteRows(this, masterId, 6, 6);
      const instRows = await readSpriteRows(this, instId, 6, 6);
      assert.deepEqual(instRows, masterRows, "instance pixels did not track master sprite");
      assert.notEqual(instRows[0]?.[0], ".", "pixel (0,0) painted on master did not propagate");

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
  "the agent creates a sprite {string} with layers, group, and slice and performs an Aseprite round-trip",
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
    assert.ok(spriteId && layerIds?.length === 2, "create_sprite did not return 2 layers");

    await callOk(this, "paint_pixels", { id: layerIds[0]!, frame: 0, points: [[0, 0, 1], [1, 0, 2]] });
    await callOk(this, "paint_pixels", { id: layerIds[1]!, frame: 0, points: [[0, 0, 2]] });
    await callOk(this, "update_nodes", {
      updates: [{ id: layerIds[1]!, props: { blendMode: "multiply", opacity: 0.5 } }],
    });
    await callOk(this, "edit_sprite_meta", {
      id: spriteId,
      layerGroups: [{ id: "grp_char", name: "Character", parentId: null, visible: true }],
      assignLayers: [
        { layerId: layerIds[0]!, groupId: "grp_char" },
        { layerId: layerIds[1]!, groupId: "grp_char" },
      ],
      slices: [
        { id: "sl_hit", name: "sword", x: 1, y: 0, w: 2, h: 3, kind: "hitbox", pivot: { x: 2, y: 3 } },
      ],
    });

    const exp = await callOk(this, "export_sprite", { id: spriteId, format: "ase" });
    const resource = exp.content?.find((c) => c.type === "resource")?.resource;
    assert.ok(resource?.blob && resource.uri?.endsWith(".aseprite"), `export_sprite ase missing .aseprite blob: ${textOf(exp)}`);

    const imp = await callOk(this, "import_sprite", {
      src: `data:application/octet-stream;base64,${resource.blob}`,
      name: `${name}RT`,
    });
    this.data.aseRtSpriteId = imp.structuredContent?.spriteId as string;
    this.data.aseRtLayerIds = imp.structuredContent?.layerIds as string[];
    assert.ok(this.data.aseRtSpriteId, `import_sprite did not return spriteId: ${textOf(imp)}`);
    await waitForNodeVisible(this, this.data.aseRtSpriteId as string);
  },
);

Then(
  "the reimported sprite appears on the canvas preserving layers, blendMode, groups, and slices",
  async function (this: PaprikaWorld) {
    const rtId = this.data.aseRtSpriteId as string;
    const rtLayers = this.data.aseRtLayerIds as string[];
    await waitForNodeVisible(this, rtId);
    await pollUntil(async () => {
      const sprite = await nodeById(this, rtId);
      assert.equal(sprite.type, "sprite");
      assert.equal(sprite.gridWidth, 4);
      assert.equal(sprite.gridHeight, 4);
      assert.equal(rtLayers.length, 2, `expected 2 reimported layers, got ${rtLayers.length}`);

      const shade = await nodeById(this, rtLayers[1]!);
      assert.equal(shade.blendMode, "multiply", `Shade layer blendMode: ${shade.blendMode}`);

      assert.ok(
        Array.isArray(sprite.layerGroups) && sprite.layerGroups.some((g: { name?: string }) => g.name === "Character"),
        `layerGroups not preserved: ${JSON.stringify(sprite.layerGroups)}`,
      );
      assert.ok(
        Array.isArray(sprite.slices) && sprite.slices.some((s: { name?: string }) => s.name === "sword"),
        `slices not preserved: ${JSON.stringify(sprite.slices)}`,
      );
    });
  },
);

// ---------------------------------------------------------------- 6. Overview top header (PAP-A-076)

Then(
  "the overview header displays the {string} brand, version, and MCP status",
  async function (this: PaprikaWorld, brand: string) {
    const verRes = await this.session!.external.fetch("/api/version");
    assert.equal(verRes.status, 200, `/api/version returned ${verRes.status}`);
    const verJson = (await verRes.json()) as { version?: string; mcpPath?: string };
    assert.ok(verJson.version, "/api/version missing version");
    assert.equal(verJson.mcpPath, "/mcp", `unexpected mcpPath: ${verJson.mcpPath}`);

    const header = this.page.getByRole("banner", { name: "Cabeçalho da visão geral" });
    await header.waitFor({ state: "visible", timeout: 10_000 });
    await header.getByRole("img", { name: brand }).waitFor({ state: "visible", timeout: 10_000 });
    await header.getByRole("button", { name: /^Sobre o Paprika/ }).waitFor({ state: "visible", timeout: 10_000 });
    await header
      .getByRole("button", { name: "Conectar agente pelo MCP em /mcp" })
      .waitFor({ state: "visible", timeout: 10_000 });

    const pillText = (await header.getByTestId("overview-status-pill").textContent()) ?? "";
    const shortVer = verJson.version.split("+", 1)[0] ?? verJson.version;
    assert.ok(pillText.includes(`v${shortVer}`), `status pill missing version v${shortVer}: "${pillText}"`);
    assert.ok(pillText.includes("MCP em /mcp"), `status pill missing "MCP em /mcp": "${pillText}"`);
  },
);

Then("the sidebar footer does not duplicate version, language, or theme", async function (this: PaprikaWorld) {
  const sidebar = this.page.getByRole("complementary", { name: "Menu de workspaces" });
  await sidebar.waitFor({ state: "visible", timeout: 10_000 });
  assert.equal(await sidebar.getByRole("button", { name: /^Sobre o Paprika/ }).count(), 0);
  assert.equal(await sidebar.getByRole("button", { name: /^Idioma:/ }).count(), 0);
  assert.equal(await sidebar.getByRole("radiogroup", { name: "Tema" }).count(), 0);
});

When(
  "I open the MCP status and version dialogs from the overview header",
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
  "the {string} and {string} dialogs open properly",
  async function (this: PaprikaWorld, _connectTitle: string, _aboutTitle: string) {
    assert.equal(this.data.connectDialogOpened, true, "Connect your agent dialog did not open");
    assert.equal(this.data.aboutDialogOpened, true, "About Paprika dialog did not open");
  },
);

// ---------------------------------------------------------------- 7a. Related pins and region snapshots (PAP-A-044)

When(
  "a frame {string} is created and two related pins are registered on it",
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
              name: "Pin Badge",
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
        text: "Increase badge contrast",
      }),
    });
    assert.equal(p1Res.status, 201, `POST /api/pins p1 failed (${p1Res.status})`);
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
        text: "Adjust here as well",
      }),
    });
    assert.equal(p2Res.status, 201, `POST /api/pins p2 failed (${p2Res.status})`);
    const p2 = ((await p2Res.json()) as {
      pin: { id: string; relatedPinId?: string; relatedPin?: { id: string; text: string } };
    }).pin;
    this.data.pin2 = p2;
  },
);

Then("the PNG region snapshot of the first pin is accessible via the API", async function (this: PaprikaWorld) {
  const p1 = this.data.pin1 as {
    id: string;
    snapshot?: { url: string; width: number; height: number; size: number };
  };
  assert.ok(p1.snapshot, "first pin did not return an automatic region snapshot");
  assert.equal(p1.snapshot.url, `/api/pins/${p1.id}/snapshot`);
  assert.ok(p1.snapshot.width > 0 && p1.snapshot.height > 0, `invalid snapshot dimensions: ${JSON.stringify(p1.snapshot)}`);

  const snapRes = await this.session!.external.fetch(p1.snapshot.url);
  assert.equal(snapRes.status, 200, `GET snapshot failed (${snapRes.status})`);
  assert.equal(snapRes.headers.get("content-type"), "image/png");
  const bytes = (await snapRes.arrayBuffer()).byteLength;
  assert.equal(bytes, p1.snapshot.size, `PNG byte length (${bytes}) differs from snapshot.size (${p1.snapshot.size})`);
});

When("the agent queries list_pins with images and claims the related pin", async function (this: PaprikaWorld) {
  const workspaceId = this.data.pinWorkspaceId as string;
  const p2 = this.data.pin2 as { id: string };
  this.data.listedPins = await callOk(this, "list_pins", { workspaceId, includeImages: true });
  this.data.claimedPin = await callOk(this, "act_on_pin", { action: "claim", id: p2.id });
});

Then("the agent receives the embedded snapshot and the reference to the original pin", async function (this: PaprikaWorld) {
  const p1 = this.data.pin1 as { id: string };
  const listed = this.data.listedPins as ToolResult;
  const claimed = this.data.claimedPin as ToolResult;

  const listedImages = listed.content?.filter((c) => c.type === "image") ?? [];
  assert.ok(listedImages.length >= 2, `expected at least 2 embedded snapshots in list_pins, got ${listedImages.length}`);

  const claimedPin = claimed.structuredContent?.pin as
    | { relatedPinId?: string; relatedPin?: { id?: string; text?: string } }
    | undefined;
  assert.equal(claimedPin?.relatedPinId, p1.id, `relatedPinId mismatch: ${JSON.stringify(claimedPin)}`);
  assert.equal(claimedPin?.relatedPin?.text, "Increase badge contrast");
  assert.ok(
    claimed.content?.some((c) => c.type === "image"),
    "act_on_pin claim did not return region snapshot image",
  );
});

// ---------------------------------------------------------------- 7b. Shape-to-frame conversion with undo (PAP-A-069 / RF-01)

When(
  "the agent creates an ellipse {string} and converts it to a frame via convert_to_frame",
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
    assert.equal(before.type, "ellipse", `expected initial type ellipse, got ${before.type}`);

    await callOk(this, "apply_ops", {
      ops: [{ op: "convert_to_frame", id }],
    });
  },
);

Then(
  "node {string} becomes a frame with contour {string} in the document and on the canvas",
  async function (this: PaprikaWorld, _name: string, contour: string) {
    const id = this.data.convertId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.type, "frame", `type after convert_to_frame: ${node.type}`);
      assert.equal(node.contour, contour, `expected contour "${contour}", got "${node.contour}"`);
      assert.equal(node.width, 140);
      assert.equal(node.height, 80);

      const domType = await this.page.locator(`[data-paprika-id="${id}"]`).getAttribute("data-paprika-type");
      assert.equal(domType, "frame", `DOM data-paprika-type should be frame, got "${domType}"`);
    });
  },
);

Then(
  "node {string} reverts to an ellipse in the document and on the canvas",
  async function (this: PaprikaWorld, _name: string) {
    const id = this.data.convertId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.type, "ellipse", `type after undo should be ellipse, got "${node.type}"`);
      assert.equal(node.contour, undefined, `contour should be cleared after undo: ${node.contour}`);

      const domType = await this.page.locator(`[data-paprika-id="${id}"]`).getAttribute("data-paprika-type");
      assert.equal(domType, "ellipse", `DOM data-paprika-type should revert to ellipse, got "${domType}"`);
    });
  },
);
