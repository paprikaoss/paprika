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
    world.agent = await connectAgent(world.url, "bdd-mcp-advanced", world.clients);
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
  assert.ok(!res.isError, `${tool} failed: ${text}`);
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
  const n = new Map(Object.entries(doc.nodes)).get(id);
  assert.ok(n, `node "${id}" not found in document`);
  return {
    x: Number(n.x ?? 0),
    y: Number(n.y ?? 0),
    width: Number(n.width ?? 0),
    height: Number(n.height ?? 0),
  };
}

// ---------------------------------------------------------------- Deterministic in-memory PNG (zero deps)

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

// ---------------------------------------------------------------- Scenario 1: create_nodes with place and overlap

When(
  "the agent creates frames using place modes free, right, and below",
  async function (this: PaprikaWorld) {
    const docBefore = (await this.doc()) as unknown as {
      rootIds: string[];
      nodes: Record<string, Record<string, unknown>>;
    };
    const nodesMap = new Map(Object.entries(docBefore.nodes));
    // Capture existing root boxes before creating the new frames.
    const existingIds = docBefore.rootIds.filter((id) => nodesMap.get(id)?.type !== "page");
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
  "the new frames are positioned without overlapping each other or existing content",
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

    // None of the created frames may overlap existing nodes or each other.
    for (const item of created) {
      for (const prev of existing) {
        assert.ok(
          !boxesOverlap(item.box, prev),
          `${item.id} (${JSON.stringify(item.box)}) overlaps existing content (${JSON.stringify(prev)})`,
        );
      }
    }
    for (let i = 0; i < created.length; i++) {
      for (let j = i + 1; j < created.length; j++) {
        assert.ok(
          !boxesOverlap(created[i]!.box, created[j]!.box),
          `${created[i]!.id} overlaps ${created[j]!.id}`,
        );
      }
    }

    // Verify expected direction: right to the right of free, below under the bottom of free/right.
    assert.ok(
      rightBox.x >= freeBox.x + freeBox.width,
      `place: "right" should sit to the right of free (right.x=${rightBox.x}, free end=${freeBox.x + freeBox.width})`,
    );
    const maxBottomBeforeBelow = Math.max(
      ...existing.map((b) => b.y + b.height),
      freeBox.y + freeBox.height,
      rightBox.y + rightBox.height,
    );
    assert.ok(
      belowBox.y >= maxBottomBeforeBelow,
      `place: "below" should sit below content (below.y=${belowBox.y}, maxBottom=${maxBottomBeforeBelow})`,
    );
  },
);

When(
  "the agent creates an intentionally overlapping frame with place none",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const target = nodeBox(doc, "bdd-place-free");
    this.data.overlapResult = await callOk(this, "create_nodes", {
      place: "none",
      nodes: [
        {
          type: "frame",
          id: "bdd-place-overlap",
          name: "Intentional Overlap",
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
  "the MCP response includes an overlap warning with a suggested free spot",
  async function (this: PaprikaWorld) {
    const res = this.data.overlapResult as RawToolResult | undefined;
    assert.ok(res, "overlapping create_nodes was not called");
    const out = textOf(res);
    assert.ok(out.includes("overlaps"), `response missing overlap warning: ${out}`);
    assert.ok(out.includes("nearest free spot"), `response missing suggested free spot: ${out}`);
  },
);

// ---------------------------------------------------------------- Scenario 2: draw_diagram and relayout with 1 undo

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
  "the agent calls draw_diagram with shapes and elbow and straight connectors",
  async function (this: PaprikaWorld) {
    this.data.diagBlocker = { x: 1040, y: 160, width: 80, height: 40 } satisfies Box;
    await callOk(this, "draw_diagram", {
      nodes: [
        { id: "bdd-diag-a", text: "Start", shape: "ellipse", x: 1000, y: 0, width: 160, height: 80 },
        { id: "bdd-diag-b", text: "End", shape: "diamond", x: 1000, y: 300, width: 160, height: 80 },
        { id: "bdd-diag-block", text: "Obstacle", shape: "rect", x: 1040, y: 160, width: 80, height: 40 },
      ],
      edges: [
        { from: "bdd-diag-a", to: "bdd-diag-b", id: "bdd-edge-elbow", route: "elbow", label: "yes" },
        { from: "bdd-diag-a", to: "bdd-diag-b", id: "bdd-edge-straight", route: "straight" },
      ],
    });
    for (const id of ["bdd-diag-a", "bdd-diag-b", "bdd-diag-block", "bdd-edge-elbow", "bdd-edge-straight"]) {
      await waitForNode(this, id);
    }
  },
);

Then(
  "the shapes and connectors appear on the canvas with the elbow routing around the obstacle",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const elbow = doc.nodes["bdd-edge-elbow"] as { x: number; y: number; d: string; route: string; label?: string };
    const straight = doc.nodes["bdd-edge-straight"] as { x: number; y: number; d: string; route: string };
    const blocker = this.data.diagBlocker as Box;

    assert.equal(elbow.route, "elbow");
    assert.equal(elbow.label, "yes");
    assert.equal(straight.route, "straight");
    assert.equal(routeHitsBox(elbow, blocker), false, "elbow connector should route around the obstacle");
    assert.equal(routeHitsBox(straight, blocker), true, "straight connector should cross the obstacle");
  },
);

When(
  "the agent calls draw_diagram with relayout true moving a shape",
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
  "the shape and connectors update in a single history step",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    assert.equal(doc.nodes["bdd-diag-a"]?.y, 24, "relayout did not move shape bdd-diag-a to y=24");

    const elbow = doc.nodes["bdd-edge-elbow"] as { x: number; y: number; d: string };
    const blocker = this.data.diagBlocker as Box;
    assert.equal(routeHitsBox(elbow, blocker), false, "after relayout, elbow must still route around the obstacle");

    const histAfter = JSON.parse(textOf(await callOk(this, "get_history", { limit: 20 }))) as {
      entries: unknown[];
    };
    assert.equal(
      histAfter.entries.length,
      (this.data.diagHistoryBefore as number) + 1,
      `relayout should count as 1 history step (${histAfter.entries.length} vs ${this.data.diagHistoryBefore})`,
    );
  },
);

When("the agent undoes the relayout via step_history", async function (this: PaprikaWorld) {
  await callOk(this, "step_history", { direction: "undo" });
});

Then("the diagram shape returns to its pre-relayout position", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(
    doc.nodes["bdd-diag-a"]?.y,
    this.data.diagAYBefore,
    `relayout undo did not restore y=${this.data.diagAYBefore}`,
  );
});

// ---------------------------------------------------------------- Scenario 3: fit_to_reference

Given(
  "a fitting frame exists with a rectangle misaligned relative to the reference",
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
              name: "Target",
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

When("the agent calls fit_to_reference with the reference image", async function (this: PaprikaWorld) {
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
  "the fit is applied improving rendered IoU deterministically",
  async function (this: PaprikaWorld) {
    const first = (this.data.fitFirst as RawToolResult).structuredContent as {
      applied: boolean;
      iou: { rendered: { before: number; after: number } };
    };
    const second = (this.data.fitSecond as RawToolResult).structuredContent as {
      applied: boolean;
      iou: { rendered: { before: number; after: number } };
    };

    assert.equal(first.applied, true, `fit_to_reference should have applied the fit: ${JSON.stringify(first)}`);
    assert.ok(
      first.iou.rendered.after > first.iou.rendered.before,
      `rendered IoU did not improve (${first.iou.rendered.before} -> ${first.iou.rendered.after})`,
    );
    assert.ok(
      first.iou.rendered.after >= 0.95,
      `rendered IoU after convergence below 0.95: ${first.iou.rendered.after}`,
    );

    // Determinism: a second call on the converged state measures the same initial IoU and does not rewrite.
    assert.equal(
      second.iou.rendered.before,
      first.iou.rendered.after,
      `deterministic IoU diverged (${second.iou.rendered.before} vs ${first.iou.rendered.after})`,
    );
    assert.equal(second.applied, false, "second run on converged state should not rewrite");
    assert.equal(this.data.fitVersionAfterSecond, this.data.fitVersionAfterFirst);
  },
);

Given(
  "a clipped frame exists whose adjustment would worsen rendered IoU",
  async function (this: PaprikaWorld) {
    // fit_to_reference's mask rasterizer does not model ancestor clip: true.
    // The reference forms a continuous step: lower band inside the clip (x=60..140, y=70..130)
    // joined to a taller block outside the clip (x=140..240, y=50..150).
    // With params: ["position"], moving the 80x100 rectangle right monotonically increases mask IoU
    // (from 60->160), but paprika-render clips everything past x=140, dropping rendered IoU to 0
    // and triggering the regression guard.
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
              name: "Clipped Window",
              x: 0,
              y: 0,
              width: 140,
              height: 200,
              clip: true,
              children: [
                {
                  type: "rect",
                  id: "bdd-fit-clip-rect",
                  name: "Clipped Target",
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

When("the agent calls fit_to_reference on the clipped rectangle", async function (this: PaprikaWorld) {
  this.data.fitClipResult = await callOk(this, "fit_to_reference", {
    rootId: "bdd-fit-clip-root",
    ids: ["bdd-fit-clip-rect"],
    params: ["position"],
    reference: this.data.fitClipRefPng as string,
  });
});

Then(
  "fit_to_reference does not overwrite the document when the change worsens the fit",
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

    assert.equal(sc.applied, false, `should not apply when rendered IoU worsens: ${JSON.stringify(sc)}`);
    assert.ok(
      sc.iou.rendered.after < sc.iou.rendered.before,
      `expected worse rendered IoU after mask proposal (${sc.iou.rendered.before} -> ${sc.iou.rendered.after})`,
    );
    assert.ok(
      sc.warnings.some((w) => w.includes("not applied") && w.includes("worse")),
      `regression rejection warning missing: ${JSON.stringify(sc.warnings)}`,
    );
    assert.equal(versionAfter, this.data.fitClipVersionBefore, "document version changed even though fit was not applied");
    assert.deepEqual(boxAfter, this.data.fitClipBoxBefore, "node geometry changed even though fit was not applied");
  },
);

// ---------------------------------------------------------------- Scenario 4: create_shape_path, round_path_corners, and normalize_paths

When(
  "the agent creates a star and a polygon with create_shape_path",
  async function (this: PaprikaWorld) {
    await callOk(this, "create_shape_path", {
      kind: "star",
      id: "bdd-star",
      name: "BDD Star",
      x: 1000,
      y: 120,
      points: 5,
      radius: 48,
      props: { fill: "#c43d27" },
    });
    await callOk(this, "create_shape_path", {
      kind: "polygon",
      id: "bdd-poly",
      name: "BDD Hexagon",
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

Then("both nodes are created as paths and displayed on the canvas", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(doc.nodes["bdd-star"]?.type, "path");
  assert.equal(doc.nodes["bdd-poly"]?.type, "path");
  this.data.polySharpD = String(doc.nodes["bdd-poly"]?.d ?? "");
  assert.ok(this.data.polySharpD.length > 0, "polygon created without path data d");
  assert.ok(!this.data.polySharpD.includes("A"), "polygon without cornerRadius should not contain arcs");
});

When(
  "the agent rounds the polygon corners with round_path_corners",
  async function (this: PaprikaWorld) {
    await callOk(this, "round_path_corners", {
      id: "bdd-poly",
      radius: 6,
    });
  },
);

Then(
  "the polygon path contains arcs and undo restores the sharp corners",
  async function (this: PaprikaWorld) {
    const docRounded = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const roundedD = String(docRounded.nodes["bdd-poly"]?.d ?? "");
    assert.ok(roundedD.includes("A"), `round_path_corners did not generate arc commands: ${roundedD}`);

    await callOk(this, "step_history", { direction: "undo" });
    const docUndone = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    assert.equal(
      docUndone.nodes["bdd-poly"]?.d,
      this.data.polySharpD,
      "round_path_corners undo did not restore original sharp corners",
    );
  },
);

When(
  "the agent normalizes offset paths with normalize_paths",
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
              name: "Offset Path",
              x: 0,
              y: 0,
              d: "M120 80 L180 80 L150 140 Z",
              normalize: false,
              fill: "#c43d27",
            },
            {
              type: "path",
              id: "bdd-norm-vb",
              name: "ViewBox Path",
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
  "the path bounding box hugs the ink, viewBox paths are skipped, and undo restores the original box",
  async function (this: PaprikaWorld) {
    const out = textOf(this.data.normResult as RawToolResult);
    assert.ok(out.includes("viewBox"), `normalize_paths should report skipping viewBox: ${out}`);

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
      "normalize_paths undo did not restore original bounding box",
    );
  },
);
