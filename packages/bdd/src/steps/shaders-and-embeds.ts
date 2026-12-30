// BDD steps for v2.4 Procedural Shader Fills, Surface Filters, and Native EmbedNode
// (qa/features/shaders-and-embeds.feature; PRs #752 and #756).
//
// Contracts and references:
// - PR #752: PaintLayer kinds "mesh" | "halftone" | "warp" and filter/backdropFilter
//   fields texture | glass | distortion (packages/core/src/schema.ts,
//   server/internal/core/schema.go, apps/web/src/components/frontends/_shared/shader-filter-defs.tsx).
// - PR #756: EmbedNode type "embed" with kind "video" | "lottie" | "rive",
//   server/contract/mcp.json, apps/web/src/components/frontends/_shared/embed-view.tsx,
//   apps/web/src/components/frontends/properties-panel/sections/embed-section.tsx.
import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { ensureAgent, revealLayer } from "./editor-common.js";

// Minimal valid synthetic payloads matching PR #756 tests (packages/core/test/embed.test.ts
// and packages/e2e/test/e2e/embeds.e2e.test.ts).
const SAMPLE_POSTER_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const SAMPLE_LOTTIE_JSON = JSON.stringify({
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 60,
  w: 120,
  h: 120,
  layers: [
    {
      ty: 4,
      nm: "Orb",
      ip: 0,
      op: 60,
      ks: {
        p: { a: 0, k: [60, 60] },
        a: { a: 0, k: [0, 0] },
        s: { a: 0, k: [100, 100] },
        r: { a: 0, k: 0 },
        o: { a: 0, k: 100 },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "el", p: { a: 0, k: [0, 0] }, s: { a: 0, k: [64, 64] } },
            { ty: "fl", c: { a: 0, k: [0.85, 0.24, 0.15, 1] }, o: { a: 0, k: 100 } },
          ],
        },
      ],
    },
  ],
});

const SAMPLE_LOTTIE_URI = `data:application/json;base64,${Buffer.from(SAMPLE_LOTTIE_JSON, "utf8").toString("base64")}`;
const SAMPLE_RIVE_URI = `data:application/octet-stream;base64,${Buffer.from([0x52, 0x49, 0x56, 0x45, 7, 0, 1, 2]).toString("base64")}`;
// Minimal synthetic MP4 ftyp header data URI (keeps video embed self-contained without external network fetches).
const SAMPLE_VIDEO_URI = `data:video/mp4;base64,${Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
  0x00, 0x00, 0x00, 0x00, 0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
]).toString("base64")}`;

const MALFORMED_LOTTIE_URI = `data:application/json;base64,${Buffer.from("{not-valid-lottie-json", "utf8").toString("base64")}`;
const MALFORMED_RIVE_URI = `data:application/octet-stream;base64,${Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]).toString("base64")}`;

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

type RejectionRecord = {
  label: string;
  isError: boolean;
  message: string;
};

type ShadersMediaState = {
  pageErrors: string[];
  consoleErrors: string[];
  onPageError?: (err: Error) => void;
  onConsole?: (msg: { type: () => string; text: () => string }) => void;
  filterRejections: RejectionRecord[];
  embedRejections: RejectionRecord[];
};

function getState(world: PaprikaWorld): ShadersMediaState {
  if (!world.data.shadersMedia) {
    world.data.shadersMedia = {
      pageErrors: [],
      consoleErrors: [],
      filterRejections: [],
      embedRejections: [],
    } satisfies ShadersMediaState;
  }
  return world.data.shadersMedia as ShadersMediaState;
}

function textOf(result: ToolResult): string {
  const blocks = result.content ?? [];
  return blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text ?? "")
    .join("\n");
}

async function callToolRaw(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const client = await ensureAgent(world);
  return (await client.callTool({ name: tool, arguments: args })) as ToolResult;
}

async function callToolOk(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const res = await callToolRaw(world, tool, args);
  assert.ok(!res.isError, `MCP tool "${tool}" failed unexpectedly: ${textOf(res)}`);
  return res;
}

async function docNodes(world: PaprikaWorld): Promise<Record<string, Record<string, any>>> {
  const doc = (await world.doc()) as unknown as { nodes?: Record<string, Record<string, any>> };
  assert.ok(doc && typeof doc.nodes === "object" && doc.nodes !== null, "document has no nodes map");
  return doc.nodes;
}

function getNode(nodes: Record<string, Record<string, any>>, id: string): Record<string, any> | undefined {
  return Object.hasOwn(nodes, id) ? nodes[id] : undefined;
}

async function pollUntil(fn: () => Promise<void>, timeoutMs = 15_000): Promise<void> {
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

async function waitForNode(
  world: PaprikaWorld,
  id: string,
  state: "visible" | "detached" = "visible",
): Promise<void> {
  await world.page.waitForSelector(`[data-canvas-world] [data-paprika-id="${id}"]`, {
    state,
    timeout: 15_000,
  });
}

// Clean up any extra page listeners registered by @shaders-media scenarios.
After({ tags: "@shaders-media" }, async function (this: PaprikaWorld) {
  try {
    const state = this.data.shadersMedia as ShadersMediaState | undefined;
    if (state && this.session?.page) {
      if (state.onPageError) {
        this.session.page.off("pageerror", state.onPageError);
        state.onPageError = undefined;
      }
      if (state.onConsole) {
        this.session.page.off("console", state.onConsole);
        state.onConsole = undefined;
      }
    }
  } catch (err) {
    console.error("[bdd:shaders-media] cleanup failed:", err);
  }
});

// ---------------------------------------------------------------- Monitoring

Given("shader and media console error monitoring is active", async function (this: PaprikaWorld) {
  const state = getState(this);
  state.pageErrors = [];
  state.consoleErrors = [];
  if (state.onPageError) this.page.off("pageerror", state.onPageError);
  if (state.onConsole) this.page.off("console", state.onConsole);

  state.onPageError = (err: Error) => {
    state.pageErrors.push(err.message);
  };
  state.onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error") {
      state.consoleErrors.push(msg.text());
    }
  };
  this.page.on("pageerror", state.onPageError);
  this.page.on("console", state.onConsole);
});

// ---------------------------------------------------------------- Procedural shader fills (PR #752)

When(
  "the agent creates color tokens and a shader board with mesh, halftone, and warp fills",
  async function (this: PaprikaWorld) {
    await callToolOk(this, "set_tokens", {
      type: "color",
      tokens: { "sh.warm": "#ee4a35", "sh.cool": "#1fa3b5" },
    });
    await callToolOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "shaderBoard",
          name: "ShaderBoard",
          x: 520,
          y: 120,
          width: 320,
          height: 200,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "shMesh",
              name: "MeshAndHalftone",
              x: 16,
              y: 16,
              width: 120,
              height: 120,
              fills: [
                {
                  kind: "mesh",
                  smoothness: 2,
                  points: [
                    { x: 0.2, y: 0.2, color: "$sh.warm" },
                    { x: 0.8, y: 0.8, color: "$sh.cool" },
                  ],
                },
                {
                  kind: "halftone",
                  shape: "dot",
                  size: 10,
                  density: 0.4,
                  angle: 45,
                  color: "#ffffff",
                  opacity: 0.35,
                  blendMode: "overlay",
                },
              ],
            },
            {
              type: "rect",
              id: "shWarp",
              name: "WarpCard",
              x: 152,
              y: 16,
              width: 120,
              height: 120,
              fills: [
                {
                  kind: "warp",
                  style: "swirl",
                  colors: ["$sh.warm", "$sh.cool"],
                  amplitude: 0.6,
                  frequency: 2.5,
                  seed: 5,
                },
              ],
            },
          ],
        },
      ],
    });
    await waitForNode(this, "shaderBoard");
    await waitForNode(this, "shMesh");
    await waitForNode(this, "shWarp");
  },
);

Then(
  "the document persists the mesh, halftone, and warp fill layers on the shader board",
  async function (this: PaprikaWorld) {
    const nodes = await docNodes(this);
    const meshNode = getNode(nodes, "shMesh");
    const warpNode = getNode(nodes, "shWarp");
    assert.ok(meshNode, 'node "shMesh" missing from document');
    assert.ok(warpNode, 'node "shWarp" missing from document');

    const meshFills = meshNode.fills as Array<Record<string, any>>;
    assert.equal(meshFills.length, 2, "shMesh should persist 2 fill layers");
    assert.equal(meshFills[0]?.kind, "mesh");
    assert.equal(meshFills[0]?.smoothness, 2);
    assert.equal(meshFills[0]?.points?.length, 2);
    assert.equal(meshFills[0]?.points?.[0]?.color, "$sh.warm");
    assert.equal(meshFills[1]?.kind, "halftone");
    assert.equal(meshFills[1]?.shape, "dot");
    assert.equal(meshFills[1]?.size, 10);
    assert.equal(meshFills[1]?.density, 0.4);
    assert.equal(meshFills[1]?.angle, 45);
    assert.equal(meshFills[1]?.blendMode, "overlay");

    const warpFills = warpNode.fills as Array<Record<string, any>>;
    assert.equal(warpFills.length, 1, "shWarp should persist 1 fill layer");
    assert.equal(warpFills[0]?.kind, "warp");
    assert.equal(warpFills[0]?.style, "swirl");
    assert.deepEqual(warpFills[0]?.colors, ["$sh.warm", "$sh.cool"]);
    assert.equal(warpFills[0]?.amplitude, 0.6);
    assert.equal(warpFills[0]?.frequency, 2.5);
    assert.equal(warpFills[0]?.seed, 5);
  },
);

Then(
  "the shader board nodes render procedural PNG fills on the canvas with zero console or page errors",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    await pollUntil(async () => {
      const styles = await this.page.evaluate(() => {
        const meshEl = document.querySelector('[data-canvas-world] [data-paprika-id="shMesh"]');
        const warpEl = document.querySelector('[data-canvas-world] [data-paprika-id="shWarp"]');
        const meshCs = meshEl ? getComputedStyle(meshEl) : null;
        const warpCs = warpEl ? getComputedStyle(warpEl) : null;
        return {
          mesh: meshCs
            ? {
                bgImage: meshCs.backgroundImage,
                bgRepeat: meshCs.backgroundRepeat,
                bgBlendMode: meshCs.backgroundBlendMode,
              }
            : null,
          warp: warpCs
            ? {
                bgImage: warpCs.backgroundImage,
                bgRepeat: warpCs.backgroundRepeat,
                bgBlendMode: warpCs.backgroundBlendMode,
              }
            : null,
        };
      });
      assert.ok(styles.mesh, "shMesh element not rendered on canvas");
      assert.ok(styles.warp, "shWarp element not rendered on canvas");
      assert.ok(
        styles.mesh.bgImage.includes("data:image/png;base64,"),
        `shMesh missing procedural PNG backgroundImage: ${styles.mesh.bgImage}`,
      );
      assert.ok(
        styles.mesh.bgRepeat.includes("repeat"),
        `shMesh halftone layer should repeat: ${styles.mesh.bgRepeat}`,
      );
      assert.ok(
        styles.mesh.bgBlendMode.includes("overlay"),
        `shMesh halftone layer should use overlay blend mode: ${styles.mesh.bgBlendMode}`,
      );
      assert.ok(
        styles.warp.bgImage.includes("data:image/png;base64,"),
        `shWarp missing procedural PNG backgroundImage: ${styles.warp.bgImage}`,
      );
    });
    assert.deepEqual(state.pageErrors, [], `unexpected page errors: ${JSON.stringify(state.pageErrors)}`);
    assert.deepEqual(state.consoleErrors, [], `unexpected console errors: ${JSON.stringify(state.consoleErrors)}`);
  },
);

Then(
  "render_screenshot in SVG for {string} preserves the procedural pattern fills",
  async function (this: PaprikaWorld, rootId: string) {
    const res = await callToolOk(this, "render_screenshot", { rootId, format: "svg" });
    const svg = String(res.structuredContent?.svg ?? textOf(res));
    assert.ok(svg.includes("data:image/png;base64,"), `SVG screenshot missing procedural PNG URI for "${rootId}"`);
    assert.ok(svg.includes('patternUnits="userSpaceOnUse"'), `SVG screenshot missing halftone pattern for "${rootId}"`);
  },
);

Then("the shader board is removed from the document and canvas", async function (this: PaprikaWorld) {
  await waitForNode(this, "shaderBoard", "detached");
  const nodes = await docNodes(this);
  assert.ok(!getNode(nodes, "shaderBoard"), "shaderBoard still present in document after undo");
  assert.ok(!getNode(nodes, "shMesh"), "shMesh still present in document after undo");
  assert.ok(!getNode(nodes, "shWarp"), "shWarp still present in document after undo");
});

When("the agent creates a mesh shader node backed by color tokens", async function (this: PaprikaWorld) {
  await callToolOk(this, "set_tokens", {
    type: "color",
    tokens: { "sh.warm": "#ee4a35", "sh.cool": "#1fa3b5" },
  });
  await callToolOk(this, "create_nodes", {
    nodes: [
      {
        type: "rect",
        id: "shDetachNode",
        name: "DetachableShader",
        x: 520,
        y: 120,
        width: 140,
        height: 100,
        fills: [
          {
            kind: "mesh",
            smoothness: 2,
            points: [
              { x: 0.15, y: 0.2, color: "$sh.warm" },
              { x: 0.85, y: 0.8, color: "$sh.cool" },
            ],
          },
        ],
      },
    ],
  });
  await waitForNode(this, "shDetachNode");
});

When(
  "the agent adds a warp fill layer to the mesh shader node and detaches tokens",
  async function (this: PaprikaWorld) {
    await callToolOk(this, "update_nodes", {
      updates: [
        {
          id: "shDetachNode",
          props: {
            fills: [
              {
                kind: "mesh",
                smoothness: 2,
                points: [
                  { x: 0.15, y: 0.2, color: "$sh.warm" },
                  { x: 0.85, y: 0.8, color: "$sh.cool" },
                ],
              },
              {
                kind: "warp",
                style: "fluid",
                colors: ["$sh.warm", "$sh.cool"],
                amplitude: 0.5,
                frequency: 2,
                seed: 3,
                opacity: 0.6,
              },
            ],
          },
        },
      ],
    });
    await callToolOk(this, "detach", { target: "tokens", ids: ["shDetachNode"] });
  },
);

Then(
  "the shader fill layers persist resolved hex colors instead of token references",
  async function (this: PaprikaWorld) {
    const nodes = await docNodes(this);
    const node = getNode(nodes, "shDetachNode");
    assert.ok(node, 'node "shDetachNode" missing from document');
    const fills = node.fills as Array<Record<string, any>>;
    assert.equal(fills[0]?.points?.[0]?.color, "#ee4a35");
    assert.equal(fills[0]?.points?.[1]?.color, "#1fa3b5");
    assert.deepEqual(fills[1]?.colors, ["#ee4a35", "#1fa3b5"]);
  },
);

Then(
  "the shader fill layers restore their color token references in the document",
  async function (this: PaprikaWorld) {
    const nodes = await docNodes(this);
    const node = getNode(nodes, "shDetachNode");
    assert.ok(node, 'node "shDetachNode" missing from document');
    const fills = node.fills as Array<Record<string, any>>;
    assert.equal(fills[0]?.points?.[0]?.color, "$sh.warm");
    assert.equal(fills[0]?.points?.[1]?.color, "$sh.cool");
    assert.deepEqual(fills[1]?.colors, ["$sh.warm", "$sh.cool"]);
  },
);

Then(
  "invalid procedural shader fill payloads are rejected with an actionable error",
  async function (this: PaprikaWorld) {
    const cases: Array<{ label: string; fills: unknown[] }> = [
      {
        label: "mesh with 1 point",
        fills: [{ kind: "mesh", points: [{ x: 0.2, y: 0.2, color: "#ffffff" }] }],
      },
      {
        label: "warp with 1 color",
        fills: [{ kind: "warp", colors: ["#ffffff"], style: "fluid" }],
      },
      {
        label: "halftone with density above max",
        fills: [{ kind: "halftone", density: 1.5, color: "#000000" }],
      },
    ];
    for (const c of cases) {
      const res = await callToolRaw(this, "create_nodes", {
        nodes: [
          {
            type: "rect",
            id: "shInvalidNode",
            name: "InvalidShader",
            x: 0,
            y: 0,
            width: 80,
            height: 80,
            fills: c.fills,
          },
        ],
      });
      const msg = textOf(res);
      assert.equal(res.isError, true, `expected MCP error for ${c.label}`);
      assert.ok(msg.trim().length > 0, `expected actionable error text for ${c.label}`);
    }
    const nodes = await docNodes(this);
    assert.ok(!getNode(nodes, "shInvalidNode"), "invalid shader node must not be persisted");
  },
);

// ---------------------------------------------------------------- Surface filters (PR #752)

When(
  "the agent creates a filter board with texture, glass, and distortion surface filters",
  async function (this: PaprikaWorld) {
    await callToolOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "filterBoard",
          name: "FilterBoard",
          x: 520,
          y: 120,
          width: 280,
          height: 180,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "fxSurface",
              name: "SurfaceFilterCard",
              x: 20,
              y: 20,
              width: 140,
              height: 120,
              fill: "#ee4a35",
              filter: { texture: 0.4, glass: 0.5, distortion: 0.2 },
              backdropFilter: { blur: 6, glass: 0.3 },
            },
          ],
        },
      ],
    });
    await waitForNode(this, "filterBoard");
    await waitForNode(this, "fxSurface");
  },
);

Then(
  "the document persists the surface filter and backdropFilter parameters on the filter board",
  async function (this: PaprikaWorld) {
    const nodes = await docNodes(this);
    const fxNode = getNode(nodes, "fxSurface");
    assert.ok(fxNode, 'node "fxSurface" missing from document');
    assert.deepEqual(fxNode.filter, { texture: 0.4, glass: 0.5, distortion: 0.2 });
    assert.deepEqual(fxNode.backdropFilter, { blur: 6, glass: 0.3 });
  },
);

Then(
  "the canvas mounts SVG shader filter definitions for {string} with zero console or page errors",
  async function (this: PaprikaWorld, filterId: string) {
    const state = getState(this);
    await pollUntil(async () => {
      const result = await this.page.evaluate((expectedId: string) => {
        const defsSvg = document.querySelector("svg[data-paprika-shader-defs]");
        const filterEl = defsSvg?.querySelector(`filter[id="${expectedId}"]`) ?? null;
        const target = document.querySelector('[data-canvas-world] [data-paprika-id="fxSurface"]');
        const cs = target ? getComputedStyle(target) : null;
        return {
          hasDefsSvg: Boolean(defsSvg),
          hasFilterEl: Boolean(filterEl),
          hasTurbulence: Boolean(filterEl?.querySelector("feTurbulence")),
          hasDisplacement: Boolean(filterEl?.querySelector("feDisplacementMap")),
          hasDiffuseLighting: Boolean(filterEl?.querySelector("feDiffuseLighting")),
          cssFilter: cs?.filter ?? "",
          cssBackdrop: cs?.backdropFilter ?? "",
        };
      }, filterId);

      assert.ok(result.hasDefsSvg, "SVG shader filter defs container not mounted");
      assert.ok(result.hasFilterEl, `SVG <filter id="${filterId}"> not mounted`);
      assert.ok(result.hasTurbulence, `SVG filter "${filterId}" missing feTurbulence`);
      assert.ok(result.hasDisplacement, `SVG filter "${filterId}" missing feDisplacementMap`);
      assert.ok(result.hasDiffuseLighting, `SVG filter "${filterId}" missing feDiffuseLighting`);
      assert.ok(
        result.cssFilter.includes(filterId),
        `fxSurface computed filter "${result.cssFilter}" does not reference "${filterId}"`,
      );
      assert.ok(
        result.cssBackdrop.includes("blur(6px)") && result.cssBackdrop.includes("paprika-fx-t0-g30-d0"),
        `fxSurface computed backdropFilter "${result.cssBackdrop}" missing expected blur + glass filter`,
      );
    });
    assert.deepEqual(state.pageErrors, [], `unexpected page errors: ${JSON.stringify(state.pageErrors)}`);
    assert.deepEqual(state.consoleErrors, [], `unexpected console errors: ${JSON.stringify(state.consoleErrors)}`);
  },
);

Then(
  "render_screenshot in SVG for {string} includes the surface filter primitives",
  async function (this: PaprikaWorld, rootId: string) {
    const res = await callToolOk(this, "render_screenshot", { rootId, format: "svg" });
    const svg = String(res.structuredContent?.svg ?? textOf(res));
    // SVG export generates per-node <filter id="fx-<nodeId>"> (server/internal/core/svgeffects.go).
    assert.ok(svg.includes('id="fx-fxSurface"'), `SVG screenshot missing node filter id for "${rootId}"`);
    assert.ok(svg.includes("feDisplacementMap"), `SVG screenshot missing feDisplacementMap for "${rootId}"`);
    assert.ok(svg.includes("feDiffuseLighting"), `SVG screenshot missing feDiffuseLighting for "${rootId}"`);
  },
);

Then(
  "the filter board and its SVG shader filter definitions are removed from the document and canvas",
  async function (this: PaprikaWorld) {
    await waitForNode(this, "filterBoard", "detached");
    await pollUntil(async () => {
      const count = await this.page.locator('svg[data-paprika-shader-defs] filter[id="paprika-fx-t40-g50-d20"]').count();
      assert.equal(count, 0, "SVG shader filter def still mounted after undo");
    });
    const nodes = await docNodes(this);
    assert.ok(!getNode(nodes, "filterBoard"), "filterBoard still present in document after undo");
    assert.ok(!getNode(nodes, "fxSurface"), "fxSurface still present in document after undo");
  },
);

When("the agent creates a plain target rectangle for surface filter validation", async function (this: PaprikaWorld) {
  await callToolOk(this, "create_nodes", {
    nodes: [
      {
        type: "rect",
        id: "filterTarget",
        name: "FilterTarget",
        x: 520,
        y: 120,
        width: 120,
        height: 80,
        fill: "#339966",
      },
    ],
  });
  await waitForNode(this, "filterTarget");
});

When(
  "the agent attempts to apply invalid surface filter parameters to the target rectangle",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    state.filterRejections = [];
    const attempts: Array<{ label: string; filter: Record<string, unknown> }> = [
      { label: "glass above 1", filter: { glass: 2 } },
      { label: "negative distortion", filter: { distortion: -0.5 } },
      { label: "texture above 1", filter: { texture: 1.25 } },
      { label: "empty filter object", filter: {} },
    ];
    for (const attempt of attempts) {
      const res = await callToolRaw(this, "update_nodes", {
        updates: [{ id: "filterTarget", props: { filter: attempt.filter } }],
      });
      state.filterRejections.push({
        label: attempt.label,
        isError: Boolean(res.isError),
        message: textOf(res),
      });
    }
  },
);

Then("every invalid surface filter attempt is rejected with an actionable error", async function (this: PaprikaWorld) {
  const state = getState(this);
  assert.ok(state.filterRejections.length >= 4, "no invalid surface filter attempts were recorded");
  for (const r of state.filterRejections) {
    assert.equal(r.isError, true, `expected rejection for "${r.label}", got success`);
    assert.ok(r.message.trim().length > 0, `expected actionable error message for "${r.label}"`);
  }
  const emptyAttempt = state.filterRejections.find((r) => r.label === "empty filter object");
  assert.ok(
    emptyAttempt && emptyAttempt.message.includes("filter"),
    `empty filter rejection should mention filter requirements: ${emptyAttempt?.message ?? ""}`,
  );
});

Then("the surface filter target rectangle remains without a filter in the document", async function (this: PaprikaWorld) {
  const nodes = await docNodes(this);
  const target = getNode(nodes, "filterTarget");
  assert.ok(target, 'node "filterTarget" missing from document');
  assert.equal(target.filter, undefined, `expected no persisted filter, got ${JSON.stringify(target.filter)}`);
});

// ---------------------------------------------------------------- Native EmbedNode (PR #756)

When(
  "the agent creates an embed board with video, lottie, and rive nodes",
  async function (this: PaprikaWorld) {
    await callToolOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "embedBoard",
          name: "Embeds Board",
          x: 520,
          y: 120,
          width: 480,
          height: 240,
          fill: "#ffffff",
          flowStart: { name: "Embeds Flow" },
          children: [
            {
              type: "embed",
              id: "embVid",
              name: "Product Video",
              kind: "video",
              src: SAMPLE_VIDEO_URI,
              poster: SAMPLE_POSTER_PNG,
              fit: "cover",
              autoplay: false,
              loop: true,
              muted: true,
              controls: true,
              speed: 1.5,
              title: "Product walkthrough",
              x: 16,
              y: 24,
              width: 140,
              height: 120,
              radius: 8,
            },
            {
              type: "embed",
              id: "embLottie",
              name: "Spinner Lottie",
              kind: "lottie",
              src: SAMPLE_LOTTIE_URI,
              fit: "contain",
              autoplay: true,
              loop: true,
              speed: 1,
              title: "Loading orb",
              x: 170,
              y: 24,
              width: 140,
              height: 120,
            },
            {
              type: "embed",
              id: "embRive",
              name: "Hero Rive",
              kind: "rive",
              src: SAMPLE_RIVE_URI,
              artboard: "HeroArtboard",
              stateMachine: "HoverMachine",
              speed: 1,
              title: "Mascot rig",
              x: 324,
              y: 24,
              width: 140,
              height: 120,
            },
          ],
        },
      ],
    });
    await waitForNode(this, "embedBoard");
    await waitForNode(this, "embVid");
    await waitForNode(this, "embLottie");
    await waitForNode(this, "embRive");
  },
);

Then(
  "the document persists the video, lottie, and rive EmbedNode configurations",
  async function (this: PaprikaWorld) {
    const nodes = await docNodes(this);
    const vid = getNode(nodes, "embVid");
    const lot = getNode(nodes, "embLottie");
    const riv = getNode(nodes, "embRive");
    assert.ok(vid && lot && riv, "one or more EmbedNode children missing from document");

    assert.equal(vid.type, "embed");
    assert.equal(vid.kind, "video");
    assert.equal(vid.src, SAMPLE_VIDEO_URI);
    assert.equal(vid.poster, SAMPLE_POSTER_PNG);
    assert.equal(vid.fit, "cover");
    assert.equal(vid.autoplay, false);
    assert.equal(vid.loop, true);
    assert.equal(vid.muted, true);
    assert.equal(vid.controls, true);
    assert.equal(vid.speed, 1.5);
    assert.equal(vid.width, 140);
    assert.equal(vid.height, 120);

    assert.equal(lot.type, "embed");
    assert.equal(lot.kind, "lottie");
    assert.equal(lot.src, SAMPLE_LOTTIE_URI);
    assert.equal(lot.fit, "contain");
    assert.equal(lot.title, "Loading orb");

    assert.equal(riv.type, "embed");
    assert.equal(riv.kind, "rive");
    assert.equal(riv.artboard, "HeroArtboard");
    assert.equal(riv.stateMachine, "HoverMachine");
    assert.equal(riv.title, "Mascot rig");
  },
);

Then(
  "the video, lottie, and rive embeds render on the canvas with accurate bounds and zero page errors",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    const world = this.page.locator("[data-canvas-world]");

    const canvasVideo = world.locator('[data-paprika-id="embVid"] video[data-paprika-embed="video"]');
    await canvasVideo.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await canvasVideo.getAttribute("src"), SAMPLE_VIDEO_URI);
    assert.equal(await canvasVideo.getAttribute("poster"), SAMPLE_POSTER_PNG);
    assert.equal(
      await canvasVideo.evaluate((el) => (el as HTMLVideoElement).controls),
      false,
      "canvas video must hide native controls when not in interactive Present mode",
    );

    const lottieSvg = world.locator('[data-paprika-id="embLottie"] svg[data-lottie-player]');
    await lottieSvg.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await lottieSvg.locator("ellipse").count(), 1, "Lottie SVG player should render the vector ellipse");

    const riveCard = world.locator('[data-paprika-id="embRive"] [data-paprika-embed="rive"]');
    await riveCard.waitFor({ state: "visible", timeout: 10_000 });
    const riveText = (await riveCard.textContent()) ?? "";
    assert.ok(riveText.includes("RIVE v7.0"), `Rive card missing parsed header version: ${riveText}`);
    assert.ok(riveText.includes("HeroArtboard"), `Rive card missing artboard: ${riveText}`);
    assert.ok(riveText.includes("HoverMachine"), `Rive card missing stateMachine: ${riveText}`);

    // Verify zoom-invariant bounding box ratios relative to the 480x240 parent frame.
    const boardBox = (await world.locator('[data-paprika-id="embedBoard"]').boundingBox()) as {
      width: number;
      height: number;
    } | null;
    assert.ok(boardBox && boardBox.width > 0 && boardBox.height > 0, "embedBoard has no rendered boundingBox");
    const expectedWidthRatio = 140 / 480;
    const expectedHeightRatio = 120 / 240;
    for (const id of ["embVid", "embLottie", "embRive"]) {
      const box = (await world.locator(`[data-paprika-id="${id}"]`).boundingBox()) as {
        width: number;
        height: number;
      } | null;
      assert.ok(box && box.width > 0 && box.height > 0, `embed "${id}" has empty boundingBox`);
      const wRatio: number = box.width / boardBox.width;
      const hRatio: number = box.height / boardBox.height;
      assert.ok(
        Math.abs(wRatio - expectedWidthRatio) <= 0.02,
        `embed "${id}" width ratio ${wRatio.toFixed(3)} differs from expected ${expectedWidthRatio.toFixed(3)}`,
      );
      assert.ok(
        Math.abs(hRatio - expectedHeightRatio) <= 0.02,
        `embed "${id}" height ratio ${hRatio.toFixed(3)} differs from expected ${expectedHeightRatio.toFixed(3)}`,
      );
    }

    assert.deepEqual(state.pageErrors, [], `unexpected page errors: ${JSON.stringify(state.pageErrors)}`);
  },
);

Then(
  "render_screenshot in SVG for {string} contains the LOTTIE and RIVE fallback markers",
  async function (this: PaprikaWorld, rootId: string) {
    const res = await callToolOk(this, "render_screenshot", { rootId, format: "svg" });
    const svg = String(res.structuredContent?.svg ?? textOf(res));
    assert.ok(svg.includes("LOTTIE"), `SVG screenshot missing LOTTIE marker for "${rootId}"`);
    assert.ok(svg.includes("RIVE"), `SVG screenshot missing RIVE marker for "${rootId}"`);
  },
);

Then("the embed board is removed from the document and canvas", async function (this: PaprikaWorld) {
  await waitForNode(this, "embedBoard", "detached");
  const nodes = await docNodes(this);
  assert.ok(!getNode(nodes, "embedBoard"), "embedBoard still present in document after undo");
  assert.ok(!getNode(nodes, "embVid"), "embVid still present in document after undo");
  assert.ok(!getNode(nodes, "embLottie"), "embLottie still present in document after undo");
  assert.ok(!getNode(nodes, "embRive"), "embRive still present in document after undo");
});

When("I select the Rive embed in the layers panel", async function (this: PaprikaWorld) {
  await revealLayer(this, "embRive");
  await this.page.locator('[data-layer-id="embRive"]').click({ position: { x: 70, y: 14 } });
});

Then(
  "the embed properties panel highlights the {string} embed kind",
  async function (this: PaprikaWorld, kind: string) {
    const btn = this.page.locator(`[data-embed-kind="${kind}"]`);
    await btn.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await btn.getAttribute("aria-pressed"), "true", `expected [data-embed-kind="${kind}"] pressed`);
  },
);

When("I open Present mode for the embed board", async function (this: PaprikaWorld) {
  await this.page.getByTestId("present-button").click();
  await this.page.getByTestId("present-player").waitFor({ state: "visible", timeout: 10_000 });
});

Then(
  "Present mode displays interactive video controls alongside the Lottie and Rive embeds",
  async function (this: PaprikaWorld) {
    const player = this.page.getByTestId("present-player");
    const presentVideo = player.locator('video[data-paprika-embed="video"]');
    await presentVideo.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(
      await presentVideo.evaluate((el) => (el as HTMLVideoElement).controls),
      true,
      "Present mode video should enable native controls when controls=true",
    );
    await player.locator("svg[data-lottie-player]").waitFor({ state: "visible", timeout: 10_000 });
    await player.locator('[data-paprika-embed="rive"]').waitFor({ state: "visible", timeout: 10_000 });
  },
);

When("I exit Present mode", async function (this: PaprikaWorld) {
  const player = this.page.getByTestId("present-player");
  await player.locator("[data-present-exit]").click();
  await pollUntil(async () => {
    assert.equal(await player.count(), 0, "present-player did not close");
  });
});

When("the agent updates the Rive embed artboard, stateMachine, and speed", async function (this: PaprikaWorld) {
  await callToolOk(this, "update_nodes", {
    updates: [
      {
        id: "embRive",
        props: {
          artboard: "IdleArtboard",
          stateMachine: "IdleMachine",
          speed: 2,
        },
      },
    ],
  });
});

Then("the document and canvas reflect the updated Rive embed configuration", async function (this: PaprikaWorld) {
  const nodes = await docNodes(this);
  const riv = getNode(nodes, "embRive");
  assert.ok(riv, 'node "embRive" missing from document');
  assert.equal(riv.artboard, "IdleArtboard");
  assert.equal(riv.stateMachine, "IdleMachine");
  assert.equal(riv.speed, 2);

  await pollUntil(async () => {
    const text =
      (await this.page
        .locator('[data-canvas-world] [data-paprika-id="embRive"] [data-paprika-embed="rive"]')
        .textContent()) ?? "";
    assert.ok(text.includes("IdleArtboard"), `canvas Rive card missing updated artboard: ${text}`);
    assert.ok(text.includes("IdleMachine"), `canvas Rive card missing updated stateMachine: ${text}`);
  });
});

Then("the Rive embed restores its original artboard, stateMachine, and speed", async function (this: PaprikaWorld) {
  const nodes = await docNodes(this);
  const riv = getNode(nodes, "embRive");
  assert.ok(riv, 'node "embRive" missing from document');
  assert.equal(riv.artboard, "HeroArtboard");
  assert.equal(riv.stateMachine, "HoverMachine");
  assert.equal(riv.speed, 1);

  await pollUntil(async () => {
    const text =
      (await this.page
        .locator('[data-canvas-world] [data-paprika-id="embRive"] [data-paprika-embed="rive"]')
        .textContent()) ?? "";
    assert.ok(text.includes("HeroArtboard"), `canvas Rive card did not restore artboard: ${text}`);
    assert.ok(text.includes("HoverMachine"), `canvas Rive card did not restore stateMachine: ${text}`);
  });
});

When(
  "the agent attempts to create EmbedNode nodes with unsafe schemes, missing assets, and invalid properties",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    state.embedRejections = [];
    const invalidNodes: Array<{ label: string; node: Record<string, unknown> }> = [
      {
        label: "javascript scheme",
        node: { type: "embed", id: "embBadJs", kind: "video", src: "javascript:alert(1)", x: 0, y: 0, width: 100, height: 100 },
      },
      {
        label: "file scheme",
        node: { type: "embed", id: "embBadFile", kind: "video", src: "file:///etc/passwd", x: 0, y: 0, width: 100, height: 100 },
      },
      {
        label: "data text/html scheme",
        node: {
          type: "embed",
          id: "embBadHtml",
          kind: "lottie",
          src: "data:text/html,<script>alert(1)</script>",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      },
      {
        label: "data svg scheme",
        node: {
          type: "embed",
          id: "embBadSvg",
          kind: "rive",
          src: "data:image/svg+xml,<svg/>",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      },
      {
        label: "missing $asset ref",
        node: {
          type: "embed",
          id: "embBadAsset",
          kind: "lottie",
          src: "$missing_embed_asset",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      },
      {
        label: "unsupported embed kind",
        node: {
          type: "embed",
          id: "embBadKind",
          kind: "flash",
          src: "https://example.com/legacy.swf",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      },
      {
        label: "out-of-range speed",
        node: {
          type: "embed",
          id: "embBadSpeed",
          kind: "video",
          src: SAMPLE_VIDEO_URI,
          speed: 10,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      },
    ];

    for (const item of invalidNodes) {
      const res = await callToolRaw(this, "create_nodes", { nodes: [item.node] });
      state.embedRejections.push({
        label: item.label,
        isError: Boolean(res.isError),
        message: textOf(res),
      });
    }
  },
);

Then(
  "every invalid EmbedNode request is rejected with an actionable error and nothing is persisted",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    assert.ok(state.embedRejections.length >= 7, "not all invalid EmbedNode cases were executed");
    for (const r of state.embedRejections) {
      assert.equal(r.isError, true, `expected MCP rejection for "${r.label}"`);
      assert.ok(r.message.trim().length > 0, `expected actionable error message for "${r.label}"`);
    }
    const missingAsset = state.embedRejections.find((r) => r.label === "missing $asset ref");
    assert.ok(
      missingAsset && missingAsset.message.includes("does not match an asset"),
      `missing asset rejection should explain set_assets requirement: ${missingAsset?.message ?? ""}`,
    );

    const nodes = await docNodes(this);
    for (const badId of [
      "embBadJs",
      "embBadFile",
      "embBadHtml",
      "embBadSvg",
      "embBadAsset",
      "embBadKind",
      "embBadSpeed",
    ]) {
      assert.ok(!getNode(nodes, badId), `rejected embed "${badId}" was unexpectedly persisted`);
    }
  },
);

When("the agent creates Lottie and Rive embeds with malformed inline payloads", async function (this: PaprikaWorld) {
  await callToolOk(this, "create_nodes", {
    nodes: [
      {
        type: "embed",
        id: "embMalformedLottie",
        name: "Malformed Lottie",
        kind: "lottie",
        src: MALFORMED_LOTTIE_URI,
        title: "Broken Lottie Payload",
        x: 520,
        y: 120,
        width: 140,
        height: 100,
      },
      {
        type: "embed",
        id: "embMalformedRive",
        name: "Malformed Rive",
        kind: "rive",
        src: MALFORMED_RIVE_URI,
        title: "Broken Rive Payload",
        x: 680,
        y: 120,
        width: 140,
        height: 100,
      },
    ],
  });
  await waitForNode(this, "embMalformedLottie");
  await waitForNode(this, "embMalformedRive");
});

Then(
  "the malformed embeds render safe fallback cards on the canvas with zero page errors",
  async function (this: PaprikaWorld) {
    const state = getState(this);
    const world = this.page.locator("[data-canvas-world]");

    const lottieFallback = world.locator('[data-paprika-id="embMalformedLottie"] [data-paprika-embed="lottie"]');
    await lottieFallback.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(
      await lottieFallback.locator("svg[data-lottie-player]").count(),
      0,
      "malformed Lottie JSON should fall back to card instead of mounting LottieSvgPlayer",
    );
    const lottieText = (await lottieFallback.textContent()) ?? "";
    assert.ok(lottieText.includes("Broken Lottie Payload"), `Lottie fallback card missing title: ${lottieText}`);

    const riveFallback = world.locator('[data-paprika-id="embMalformedRive"] [data-paprika-embed="rive"]');
    await riveFallback.waitFor({ state: "visible", timeout: 10_000 });
    const riveText = (await riveFallback.textContent()) ?? "";
    assert.ok(riveText.includes("Broken Rive Payload"), `Rive fallback card missing title: ${riveText}`);
    assert.ok(!riveText.includes("RIVE v"), `malformed Rive bytes should not display parsed RIVE version: ${riveText}`);

    assert.deepEqual(state.pageErrors, [], `unexpected page errors: ${JSON.stringify(state.pageErrors)}`);
  },
);

Then("the malformed embeds are removed from the document and canvas", async function (this: PaprikaWorld) {
  await waitForNode(this, "embMalformedLottie", "detached");
  await waitForNode(this, "embMalformedRive", "detached");
  const nodes = await docNodes(this);
  assert.ok(!getNode(nodes, "embMalformedLottie"), "embMalformedLottie still present after undo");
  assert.ok(!getNode(nodes, "embMalformedRive"), "embMalformedRive still present after undo");
});
