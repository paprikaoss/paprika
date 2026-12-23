// BDD steps for Advanced Vectors (PR #744) and Vector Snapping + Hand-Drawn Style (PR #741).
// Contracts verified in server/contract/mcp.json, packages/core/src/{mirror,shapeBuilder,vectorNetwork,sketch}.ts,
// and apps/web/src/components/frontends/canvas/{snap,gestures/path-edit,overlays/path-edit}.ts(x).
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
  assert.ok(!res.isError, `MCP tool ${tool} failed: ${text}`);
  return res;
}

function textOf(res: ToolResult): string {
  return res.content?.find((c) => c.type === "text")?.text ?? "";
}

function jsonOf<T>(res: ToolResult): T {
  const raw = textOf(res);
  assert.ok(raw.length > 0, "MCP response missing JSON text content");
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

After({ tags: "@vectors" }, async function (this: PaprikaWorld) {
  if (!this.session) return;
  try {
    await this.page.keyboard.up("Shift").catch(() => undefined);
    await this.page.keyboard.up("Control").catch(() => undefined);
    await this.page.mouse.up().catch(() => undefined);
  } catch (err) {
    console.error("[bdd][vectors] failed to release keyboard/mouse in After hook:", err);
  }
});

// ---------------------------------------------------------------- 1. Horizontal in-place mirror_nodes (#744)

When(
  "the agent creates an arc path with rotation and an ordered row frame for mirroring",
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
          name: "Arc Arrow",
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
          name: "Mirror Row",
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
  "the agent calls mirror_nodes horizontally on the path and frame in a single call",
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
  "the mirrored path has inverted arc geometry, negated rotation, and reflected position in the document",
  async function (this: PaprikaWorld) {
    const pathId = this.data.mirrorPathId as string;
    // Group bounding box: minX=900 (arrow 900..940), maxX=1120 (row 980..1120).
    // Horizontal mirror of path: newX = 900 + (1120 - 940) = 1080.
    // Horizontal mirror of d: M0 0 L30 0 A10 10 0 0 1 40 10 -> M40 0 L10 0 A10 10 0 0 0 0 10.
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      assert.equal(node.d, "M40 0 L10 0 A10 10 0 0 0 0 10", `unexpected mirrored d: ${String(node.d)}`);
      assert.equal(node.rotation, -15, `expected rotation -15, got ${String(node.rotation)}`);
      assert.equal(node.x, 1080, `expected reflected x position 1080, got ${String(node.x)}`);
    });
  },
);

Then("the row frame children have their order reversed in the document", async function (this: PaprikaWorld) {
  const frameId = this.data.mirrorFrameId as string;
  // Horizontal mirror of row frame: newX = 900 + (1120 - 1120) = 900; children reversed.
  await pollUntil(async () => {
    const frame = await nodeById(this, frameId);
    assert.deepEqual(frame.children, ["bdd-mir-c2", "bdd-mir-c1"]);
    assert.equal(frame.x, 900, `expected frame x position 900, got ${String(frame.x)}`);
  });
});

Then(
  "the path and row frame fully restore their original geometry, positions, rotation, and order",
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

// ---------------------------------------------------------------- 2. Vertical mirror_nodes with copy (#744)

When("the agent creates an asymmetric path for a vertical mirrored copy", async function (this: PaprikaWorld) {
  const id = "bdd-mir-vert";
  this.data.mirrorVertId = id;
  await callOk(this, "create_nodes", {
    place: "none",
    nodes: [
      {
        type: "path",
        id,
        name: "Flag",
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
  "the agent calls mirror_nodes vertically with copy and gap {int}",
  async function (this: PaprikaWorld, gap: number) {
    const id = this.data.mirrorVertId as string;
    const res = await callOk(this, "mirror_nodes", {
      ids: [id],
      axis: "vertical",
      copy: true,
      gap,
    });
    const payload = jsonOf<{ ids: string[] }>(res);
    assert.equal(payload.ids.length, 1, `expected 1 mirrored copy, got ${JSON.stringify(payload)}`);
    this.data.mirrorVertCopyId = payload.ids[0];
    this.data.mirrorVertGap = gap;
  },
);

Then(
  "the vertically mirrored copy appears positioned below with inverted geometry in the document and on the canvas",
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
      assert.equal(copy.d, "M0 40 L80 40 L40 0 Z", `unexpected vertical geometry: ${String(copy.d)}`);
    });
  },
);

Then("the vertically mirrored copy is removed from the document and canvas", async function (this: PaprikaWorld) {
  const copyId = this.data.mirrorVertCopyId as string;
  await waitForNode(this, copyId, "detached");
  await pollUntil(async () => {
    const nodes = await getDocNodes(this);
    assert.ok(!nodes.has(copyId), `copy "${copyId}" still present in document after undo`);
  });
});

// ---------------------------------------------------------------- 3. shape_builder (#744)

When("the agent creates two overlapping rectangles for shape_builder", async function (this: PaprikaWorld) {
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

When("the agent inspects the regions via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", { ids, action: "inspect" });
  this.data.sbInspect = jsonOf<ShapeBuilderInspectResult>(res);
});

Then(
  "shape_builder reports {int} elementary regions without modifying the document",
  async function (this: PaprikaWorld, expectedTotal: number) {
    const info = this.data.sbInspect as ShapeBuilderInspectResult;
    assert.equal(info.total, expectedTotal, `expected ${expectedTotal} regions, got ${info.total}`);
    assert.equal(info.regions.length, expectedTotal);
    const sources = info.regions.map((r) => [...r.sources]);
    assert.deepEqual(sources, [["bdd-sb-a"], ["bdd-sb-a", "bdd-sb-b"], ["bdd-sb-b"]]);
    const nodes = await getDocNodes(this);
    assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"), "inspect must not modify the document");
  },
);

When("the agent subtracts the center region and merges the remaining ones via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", {
    ids,
    action: "build",
    remove: [1],
    merge: true,
    name: "SB Cutout",
  });
  const payload = jsonOf<{ paths: string[] }>(res);
  assert.equal(payload.paths.length, 1, `expected 1 generated path, got ${JSON.stringify(payload)}`);
  this.data.sbBuiltId = payload.paths[0];
});

Then("the vector result replaces the original rectangles in the document and on the canvas", async function (this: PaprikaWorld) {
  const builtId = this.data.sbBuiltId as string;
  await waitForNode(this, builtId);
  await waitForNode(this, "bdd-sb-a", "detached");
  await waitForNode(this, "bdd-sb-b", "detached");
  await pollUntil(async () => {
    const nodes = await getDocNodes(this);
    assert.ok(!nodes.has("bdd-sb-a"), "bdd-sb-a should have been removed");
    assert.ok(!nodes.has("bdd-sb-b"), "bdd-sb-b should have been removed");
    const built = nodes.get(builtId);
    assert.ok(built, `node "${builtId}" not found in document`);
    assert.equal(built.type, "path");
    assert.equal(built.width, 150);
    assert.equal(built.height, 100);
  });
});

Then(
  "the two original shape_builder rectangles return to the document and canvas",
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

When("the agent merges two adjacent regions preserving the sources via shape_builder", async function (this: PaprikaWorld) {
  const ids = [...(this.data.sbIds as readonly string[])];
  const res = await callOk(this, "shape_builder", {
    ids,
    action: "build",
    keep: [0, 1],
    merge: true,
    keepSources: true,
    name: "Adjacent Union",
  });
  const payload = jsonOf<{ paths: string[] }>(res);
  assert.equal(payload.paths.length, 1);
  this.data.sbKeptId = payload.paths[0];
});

Then(
  "the newly merged path coexists with the original rectangles and is removed on undo",
  async function (this: PaprikaWorld) {
    const keptId = this.data.sbKeptId as string;
    await waitForNode(this, keptId);
    await pollUntil(async () => {
      const nodes = await getDocNodes(this);
      assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"), "sources should be preserved with keepSources");
      const kept = nodes.get(keptId);
      assert.ok(kept, `merged path "${keptId}" missing`);
      assert.equal(kept.type, "path");
      assert.equal(kept.width, 100);
      assert.equal(kept.height, 100);
    });
    await callOk(this, "step_history", { direction: "undo" });
    await waitForNode(this, keptId, "detached");
    await pollUntil(async () => {
      const nodes = await getDocNodes(this);
      assert.ok(!nodes.has(keptId), "merged path should be removed after undo");
      assert.ok(nodes.has("bdd-sb-a") && nodes.has("bdd-sb-b"));
    });
  },
);

// ---------------------------------------------------------------- 4. Vector networks (#744)

When(
  "the agent creates a vector network with a closed region, T-junction, and Bezier curve",
  async function (this: PaprikaWorld) {
    const id = "bdd-vnet-1";
    this.data.vnetId = id;
    await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "path",
          id,
          name: "Vector Network",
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
  "the vector network persists vertices, segments, and region with a compiled path in the document and on the canvas",
  async function (this: PaprikaWorld) {
    const id = this.data.vnetId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      const net = node.network as
        | { vertices?: unknown[]; segments?: unknown[]; regions?: unknown[] }
        | undefined;
      assert.ok(net, "network property not persisted on path");
      assert.equal(net.vertices?.length, 6);
      assert.equal(net.segments?.length, 6);
      assert.equal(net.regions?.length, 1);
      const d = String(node.d ?? "");
      assert.ok(d.includes("Z"), `compiled path should contain Z close command: ${d}`);
      assert.ok(d.includes("C"), `compiled path should contain cubic curve C: ${d}`);
      assert.equal(node.width, 140);
      assert.equal(node.height, 100);
      const box = await this.page.locator(`[data-paprika-id="${id}"]`).boundingBox();
      assert.ok(box && box.width > 10 && box.height > 10, "vector network not rendered with visible dimensions on canvas");
    });
  },
);

When("the agent updates the vector network vertices", async function (this: PaprikaWorld) {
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
  "the compiled path and dimensions of the vector network are recalculated in the document",
  async function (this: PaprikaWorld) {
    const id = this.data.vnetId as string;
    await pollUntil(async () => {
      const node = await nodeById(this, id);
      assert.equal(node.width, 110);
      assert.equal(node.height, 60);
      const d = String(node.d ?? "");
      assert.ok(d.includes("Z") && d.includes("C"), `unexpected recompiled path: ${d}`);
      assert.ok(d.includes("110"), `recompiled path does not reflect updated vertex (x=110): ${d}`);
    });
  },
);

Then("export_code in SVG for the vector network preserves the compiled geometry", async function (this: PaprikaWorld) {
  const id = this.data.vnetId as string;
  const res = await callOk(this, "export_code", { rootId: id, format: "svg" });
  const svg = textOf(res);
  assert.ok(svg.includes("<svg"), `SVG export_code missing <svg> tag: ${svg.slice(0, 120)}`);
  const d = extractFirstPathDFromSvg(svg);
  assert.ok(d, `SVG export_code missing d attribute on <path>: ${svg.slice(0, 200)}`);
  assert.ok(d.includes("Z") && d.includes("C"), `exported SVG missing closed region/curve from vector network: ${d}`);
});

Then(
  "the agent receives an error when sending a vector network with an invalid segment index",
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
    assert.ok(res.isError, "expected MCP error when sending an out-of-range segment index");
    const msg = textOf(res);
    assert.ok(msg.toLowerCase().includes("out of range") || msg.toLowerCase().includes("invalid"), `unexpected error message: ${msg}`);
  },
);

// ---------------------------------------------------------------- 5. Hand-drawn style (#741)

When(
  "the agent creates a diagram and a path with hand-drawn style and configured roughness",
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
        { id: "bdd-hd-start", text: "Start", shape: "note", x: 900, y: 700, width: 160, height: 80 },
        { id: "bdd-hd-end", text: "End", shape: "rect", x: 1140, y: 700, width: 160, height: 80 },
      ],
      edges: [{ from: "bdd-hd-start", to: "bdd-hd-end", id: "bdd-hd-edge", label: "next" }],
    });
    await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "path",
          id: "bdd-hd-path",
          name: "Sketch Box",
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

Then("the document persists handDrawn and roughness on the shapes, connector, and path", async function (this: PaprikaWorld) {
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
  "the canvas and SVG export_code render deterministic organic curves for the hand-drawn style",
  async function (this: PaprikaWorld) {
    const shapeId = this.data.hdShapeA as string;
    const pathId = this.data.hdPath as string;
    const rawD = this.data.hdRawD as string;

    // handDrawn: true falls back to DOM rendering (wasmFallbackRule "hand-drawn"), exposing <path d="...">.
    await pollUntil(async () => {
      const shapeD = await this.page.locator(`[data-paprika-id="${shapeId}"] svg path`).first().getAttribute("d");
      assert.ok(shapeD && shapeD.includes("C"), `hand-drawn shape should render C curves in DOM: ${String(shapeD)}`);
      const pathD = await this.page.locator(`svg[data-paprika-id="${pathId}"] path`).first().getAttribute("d");
      assert.ok(pathD && pathD.includes("C") && pathD !== rawD, `hand-drawn path should render C curves: ${String(pathD)}`);
      this.data.hdRenderedD = pathD;
    });

    // Determinism: two consecutive SVG exports must match byte-for-byte and contain C curves.
    const svg1 = textOf(await callOk(this, "export_code", { rootId: shapeId, format: "svg" }));
    const svg2 = textOf(await callOk(this, "export_code", { rootId: shapeId, format: "svg" }));
    assert.equal(svg1, svg2, "hand-drawn SVG export should be deterministic for the same node");
    const exportedD = extractFirstPathDFromSvg(svg1);
    assert.ok(exportedD && exportedD.includes("C"), `exported hand-drawn SVG missing C curves: ${String(exportedD)}`);
  },
);

When("the agent disables hand-drawn style on the path and undoes with step_history", async function (this: PaprikaWorld) {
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

Then("the path restores its previous hand-drawn style in the document and on the canvas", async function (this: PaprikaWorld) {
  const pathId = this.data.hdPath as string;
  const expectedRenderedD = this.data.hdRenderedD as string;
  await pollUntil(async () => {
    const node = await nodeById(this, pathId);
    assert.equal(node.handDrawn, true);
    assert.equal(node.roughness, 1.8);
    const renderedD = await this.page.locator(`svg[data-paprika-id="${pathId}"] path`).first().getAttribute("d");
    assert.equal(renderedD, expectedRenderedD, "deterministic hand-drawn stroke should return identically after undo");
  });
});

// ---------------------------------------------------------------- 6. Vector point & half-pixel snapping (#741)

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
  "a dedicated page exists with a reference rectangle and a 1px-stroke path",
  async function (this: PaprikaWorld) {
    const created = jsonOf<{ page: string }>(await callOk(this, "create_page", { name: "Vector Snap" }));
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
          name: "Snap Ref",
          x: 320,
          y: 100,
          width: 100,
          height: 120,
          fill: "#242B42",
        },
        {
          type: "path",
          id: "bdd-vsnap-path",
          name: "1px Snap Path",
          x: 100,
          y: 100,
          d: "M0 0 L120 0 L120 120 Z",
          fill: "#dbeafe",
          stroke: { color: "#111111", width: 1 },
        },
      ],
    });

    // Open the page with ?renderer=dom for stable hit-testing and DOM inspection (same pattern as smart-snap.e2e.test.ts).
    const activeRes = (await (await this.session!.external.fetch("/api/workspaces")).json()) as { active: string };
    await this.page.goto(`${this.url}/w/${encodeURIComponent(activeRes.active)}?renderer=dom`);
    await this.page.waitForSelector('[data-testid="snap-toggle"]');
    await this.page.getByRole("button", { name: "Vector Snap" }).click();
    await waitForNode(this, "bdd-vsnap-path");
    await waitForNode(this, "bdd-vsnap-ref");
    // Fit nodes in the canvas viewport and zoom >= 1.5x so screen pixels map to sub-pixels in world space
    // (allowing us to exercise the .5 half-pixel grid).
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

When("I enter path point editing on the canvas", async function (this: PaprikaWorld) {
  const pathId = this.data.snapPathId as string;
  await selectLayerViaPanel(this, pathId);
  await pollUntil(async () => {
    const sel = await this.page.locator(`[data-selection-box="${pathId}"]`).count();
    assert.equal(sel, 1, "path selection box did not appear");
  });
  // Double-clicking the filled region of the selected path activates startPathEdit (gestures/path-edit.ts).
  const box = await this.page.locator(`[data-canvas-world] [data-paprika-id="${pathId}"]`).boundingBox();
  assert.ok(box, "path boundingBox not found");
  await this.page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.25);
  await this.page.waitForSelector('svg[data-path-edit] [data-path-anchor="0:1"]', {
    state: "visible",
    timeout: 10_000,
  });
});

When(
  "I drag a path anchor close to the reference rectangle edge",
  async function (this: PaprikaWorld) {
    // Anchor 0:1 is at local (120, 0) => world (220, 100).
    // Reference rectangle left edge is at world x=320 => deltaX = +100.
    // Drag to +98.5 (1.5px short of the edge, well within snap threshold) and verify guides + snap to local x=220 (world 320).
    const z = await canvasZoom(this);
    const anchor = this.page.locator('svg[data-path-edit] [data-path-anchor="0:1"]');
    const aBox = await anchor.boundingBox();
    assert.ok(aBox, "anchor 0:1 not found");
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
      assert.equal(state.display, "block", "smart-guides did not become visible while dragging anchor");
      assert.ok(state.guides >= 1, `expected at least 1 alignment guide, got ${state.guides}`);
      guideCount = state.guides;
    }, 8_000);
    this.data.snapGuideCount = guideCount;

    await this.page.mouse.up();
  },
);

Then(
  "alignment guides appear during the drag and the anchor snaps to the rectangle edge",
  async function (this: PaprikaWorld) {
    assert.ok((this.data.snapGuideCount as number) >= 1, "no alignment guide recorded during drag");
    const pathId = this.data.snapPathId as string;
    // Left edge of bdd-vsnap-ref is world x=320; path.x=100 => anchor 0:1 should snap exactly to local x=220.
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      const pts = parseMoveAndLinePoints(String(node.d ?? ""));
      assert.ok(pts.length >= 2, `insufficient points in d="${String(node.d)}"`);
      const worldX = (node.x as number) + pts[1]!.x;
      assert.equal(worldX, 320, `anchor 0:1 should snap to edge x=320, got worldX=${worldX} (d="${String(node.d)}")`);
    });
  },
);

When(
  "I drag the 1px-stroke path anchor to a free position without alignment",
  async function (this: PaprikaWorld) {
    const z = await canvasZoom(this);
    assert.ok(z >= 1.5, `zoom too low to test half-pixel snapping: ${z}`);

    const pathId = this.data.snapPathId as string;
    const beforeNode = await nodeById(this, pathId);
    const beforeD = String(beforeNode.d ?? "");
    const pts = parseMoveAndLinePoints(beforeD);
    assert.ok(pts.length >= 2, `insufficient points before free drag: ${beforeD}`);
    this.data.beforeFreeD = beforeD;

    const anchor = this.page.locator('svg[data-path-edit] [data-path-anchor="0:1"]');
    const aBox = await anchor.boundingBox();
    assert.ok(aBox, "anchor 0:1 not found for free drag");
    const cx = Math.round(aBox.x + aBox.width / 2);
    const cy = Math.round(aBox.y + aBox.height / 2);

    // Free zone: ~ -55px in X (world ~265, far from 100/220/320/370/420) and ~ -18px in Y (far from 100/160/220).
    // Since stroke.width=1 (odd centered), preferHalfPixel(node) is true and the free axis snaps to .5.
    const dxScreen = pickHalfPixelScreenDelta(pts[1]!.x, -55, z);
    const dyScreen = pickHalfPixelScreenDelta(pts[1]!.y, -18, z);

    await this.page.mouse.move(cx, cy);
    await this.page.mouse.down();
    await this.page.mouse.move(cx + dxScreen, cy + dyScreen, { steps: 6 });
    await this.page.mouse.up();
  },
);

Then("the coordinate saved on the path follows the half-pixel grid", async function (this: PaprikaWorld) {
  const pathId = this.data.snapPathId as string;
  const beforeD = this.data.beforeFreeD as string;
  await pollUntil(async () => {
    const node = await nodeById(this, pathId);
    const d = String(node.d ?? "");
    assert.notEqual(d, beforeD, "path was not updated after free anchor drag");
    const pts = parseMoveAndLinePoints(d);
    assert.ok(pts.length >= 2, `insufficient points in d="${d}"`);
    const p1 = pts[1]!;
    assert.ok(
      isHalfPixelGrid(p1.x) && isHalfPixelGrid(p1.y),
      `anchor coordinates (${p1.x}, ${p1.y}) are off the half-pixel grid (d="${d}")`,
    );
    assert.ok(
      hasHalfPixelFraction(p1.x) || hasHalfPixelFraction(p1.y),
      `expected at least one half-pixel (.5) coordinate for 1px stroke, got (${p1.x}, ${p1.y}) in d="${d}"`,
    );
  });
});

When(
  "I disable snap in the zoom bar and drag the anchor near the reference edge",
  async function (this: PaprikaWorld) {
    const toggle = this.page.getByTestId("snap-toggle");
    await toggle.click();
    await pollUntil(async () => {
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    });

    // Ensure we are still in path point editing mode (clicking the zoom bar preserves selection,
    // but re-enter if it exited).
    const anchorSel = 'svg[data-path-edit] [data-path-anchor="0:1"]';
    if ((await this.page.locator(anchorSel).count()) === 0) {
      const pathId = this.data.snapPathId as string;
      await selectLayerViaPanel(this, pathId);
      const box = await this.page.locator(`[data-canvas-world] [data-paprika-id="${pathId}"]`).boundingBox();
      assert.ok(box, "path boundingBox missing when re-entering edit mode");
      await this.page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.25);
      await this.page.waitForSelector(anchorSel, { state: "visible", timeout: 10_000 });
    }

    const z = await canvasZoom(this);
    const nodeBefore = await nodeById(this, this.data.snapPathId as string);
    const ptsBefore = parseMoveAndLinePoints(String(nodeBefore.d ?? ""));
    const curWorldX = (nodeBefore.x as number) + ptsBefore[1]!.x;
    // Move to x ~= 317 (3px short of reference rectangle left edge x=320).
    const dxWorld = 317 - curWorldX;

    const aBox = await this.page.locator(anchorSel).boundingBox();
    assert.ok(aBox, "anchor 0:1 not found with snap disabled");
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
    // Restore snap enabled in UI state.
    await toggle.click();
  },
);

Then(
  "alignment guides do not appear during the drag with snap disabled",
  async function (this: PaprikaWorld) {
    const state = this.data.guidesWhileSnapOff as { display: string };
    assert.notEqual(state.display, "block", "smart-guides should not be visible with snap disabled");
    const pathId = this.data.snapPathId as string;
    const beforeD = this.data.beforeSnapOffD as string;
    await pollUntil(async () => {
      const node = await nodeById(this, pathId);
      const d = String(node.d ?? "");
      assert.notEqual(d, beforeD, "path was not updated after drag with snap disabled");
      const pts = parseMoveAndLinePoints(d);
      assert.ok(pts.length >= 2, `insufficient points in d="${d}"`);
      const worldX = (node.x as number) + pts[1]!.x;
      assert.ok(
        Math.abs(worldX - 320) >= 1,
        `anchor should not snap to edge x=320 with snap disabled (got worldX=${worldX})`,
      );
    });
  },
);
