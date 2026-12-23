import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { PaprikaWorld } from "../world.js";

// Dynamic import: avoids vitest require() by cucumber-js (see hooks.ts).
// Three levels up: src/steps -> src -> packages/bdd -> packages.
async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function ensureAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-agent", world.clients);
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

// ---------------------------------------------------------------- Background

Given("the canvas is open on the home page", async function (this: PaprikaWorld) {
  // openSeededCanvas already opened the canvas on the active workspace of the demo fixture.
  await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]');
});

// ---------------------------------------------------------------- When

When(
  "the agent calls create_nodes with a rectangle named {string}",
  async function (this: PaprikaWorld, name: string) {
    this.data.cardId = "bdd-card";
    await callToolText(this, "create_nodes", {
      nodes: [{ type: "rect", id: this.data.cardId, name, width: 200, height: 120, fill: "#ff6600" }],
    });
    await waitForNode(this, this.data.cardId);
  },
);

When(
  "the agent calls create_nodes with a batch grouping 5 rectangles",
  async function (this: PaprikaWorld) {
    const ids: readonly string[] = ["bdd-b1", "bdd-b2", "bdd-b3", "bdd-b4", "bdd-b5"] as const;
    this.data.batchIds = ids;
    await callToolText(this, "create_nodes", {
      nodes: ids.map((id: string, i: number) => ({
        type: "rect",
        id,
        name: `Batch ${i + 1}`,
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
  "the agent calls create_nodes creating a frame {string}",
  async function (this: PaprikaWorld, name: string) {
    this.data.frameId = "bdd-header";
    await callToolText(this, "create_nodes", {
      nodes: [{ type: "frame", id: this.data.frameId, name, width: 320, height: 120, fill: "#ffffff" }],
    });
    await waitForNode(this, this.data.frameId);
  },
);

When(
  "the agent calls step_history with direction {string}",
  async function (this: PaprikaWorld, direction: string) {
    await callToolText(this, "step_history", { direction });
  },
);

When("the agent calls get_document_outline", async function (this: PaprikaWorld) {
  this.data.outline = await callToolText(this, "get_document_outline", {});
});

// ---------------------------------------------------------------- Then

Then(
  "the node {string} appears on the canvas",
  async function (this: PaprikaWorld, _name: string) {
    await waitForNode(this, this.data.cardId);
  },
);

Then(
  "get_document_outline lists the node {string}",
  async function (this: PaprikaWorld, name: string) {
    const outline = await callToolText(this, "get_document_outline", {});
    assert.ok(outline.includes(name), `get_document_outline does not list "${name}"`);
  },
);

Then(
  "the 5 rectangles disappear at once",
  async function (this: PaprikaWorld) {
    for (const id of this.data.batchIds as readonly string[]) {
      await waitForNode(this, id, "detached");
    }
  },
);

Then(
  "the frame {string} is removed from the canvas",
  async function (this: PaprikaWorld, _name: string) {
    await waitForNode(this, this.data.frameId, "detached");
  },
);

Then(
  "the response starts with the line 'workspace <id> \"<name>\"'",
  async function (this: PaprikaWorld) {
    const first = String(this.data.outline).split("\n")[0] ?? "";
    assert.match(first, /^workspace \S+ ".+"/, `unexpected first line: ${first}`);
  },
);

Then(
  "it includes the line {string} indicating wasm or dom",
  async function (this: PaprikaWorld, prefix: string) {
    assert.ok(String(this.data.outline).includes(prefix), `outline missing line "${prefix}"`);
  },
);

// ---------------------------------------------------------------- Agent presence on the canvas
//
// The canvas draws [data-testid="agent-cursor"] per roster agent
// (apps/web/src/editor/canvas-collab.tsx): presence heard within the last 120s (AGENT_SHOW_MS);
// idle after 15s (AGENT_IDLE_MS) gets data-idle + 45% opacity. The 2s ticker
// (COLLAB_TICK_MS) re-evaluates idle even without new messages. release_nodes clears presence
// on the server (server/internal/server/presence_release_test.go) and the cursor leaves the DOM.
// Only tool calls targeting nodes draw the cursor (PresenceTargets): structured.created or the
// keys ids/id/rootId/componentId/within/parentId in args.

async function cursorBoxOf(world: PaprikaWorld, agentId: string): Promise<{ x: number; y: number } | null> {
  // Do NOT measure the [data-testid="agent-cursor"] container: it is the static AgentMark root
  // (0x0 box, flow position, never moves). The cursor arrow is the svg inside the child
  // positioned via style.translate at the BOTTOM RIGHT corner of the union of the agent's boxes
  // (agent-cursors.tsx, tipX/tipY). viewBox "0 0 18 22" identifies the arrow unambiguously
  // (the tag icon is also an svg).
  const el = world.page
    .locator(`[data-testid="agent-cursor"][data-agent="${agentId}"] svg[viewBox="0 0 18 22"]`)
    .first();
  if ((await el.count()) === 0) return null;
  return await el.boundingBox(); // null when display:none (cursor hidden by overlay)
}

async function waitForCursorBox(world: PaprikaWorld, agentId: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const box = await cursorBoxOf(world, agentId);
    if (box) return box;
    if (Date.now() > deadline) throw new Error(`agent cursor "${agentId}" did not become visible on the canvas`);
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
      throw new Error(`agent cursor "${agentId}" did not move from ${JSON.stringify(from)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

Given(
  "the agent called a targeted tool, such as get_nodes",
  async function (this: PaprikaWorld) {
    // get_nodes uses the "ids" key in args — PresenceTargets resolves the target and draws the cursor
    // at the node corner ("login" is a root frame in the fixture, visible on the home page).
    await callToolText(this, "get_nodes", { ids: ["login"] });
    const el = this.page.locator('[data-testid="agent-cursor"]').first();
    await el.waitFor({ state: "attached", timeout: 10_000 });
    this.data.agentCursorId = await el.getAttribute("data-agent");
    assert.ok(this.data.agentCursorId, "agent cursor missing data-agent attribute");
  },
);

When("the agent stops calling tools for 15 seconds", async function (this: PaprikaWorld) {
  await this.page.waitForTimeout(16_000);
});

Then("the agent cursor fades on the canvas", async function (this: PaprikaWorld) {
  await this.page
    .locator(`[data-testid="agent-cursor"][data-agent="${this.data.agentCursorId}"][data-idle]`)
    .waitFor({ state: "attached", timeout: 20_000 });
});

When("the agent calls release_nodes", async function (this: PaprikaWorld) {
  await callToolText(this, "release_nodes", {});
});

Then("the agent presence is cleared immediately", async function (this: PaprikaWorld) {
  const sel = `[data-testid="agent-cursor"][data-agent="${this.data.agentCursorId}"]`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    if ((await this.page.locator(sel).count()) === 0) return;
    if (Date.now() > deadline) {
      throw new Error(`presence "${String(this.data.agentCursorId)}" still on canvas after release_nodes`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
});

When(
  "the agent calls a targeted read tool, such as get_nodes, on two different nodes",
  async function (this: PaprikaWorld) {
    await ensureAgent(this);
    // Pick two nodes ACTUALLY rendered on the current page (via [data-paprika-id]).
    // rootIds may include frames from other pages — the cursor is only drawn for
    // nodes with a box on the current page (PresenceTargets + visibleBox in agent-cursors.tsx).
    // The cursor sits at the BOTTOM RIGHT corner of the union of boxes (tipX/tipY), so pair
    // comparison uses bottom-right corners (>2px) to guarantee visible movement.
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
    assert.ok(idA && idB, "no pair of rendered nodes on the current page with distinct bottom-right corners");

    await callToolText(this, "get_nodes", { ids: [idA] });
    const el = this.page.locator('[data-testid="agent-cursor"]').first();
    await el.waitFor({ state: "attached", timeout: 10_000 });
    this.data.agentCursorId = await el.getAttribute("data-agent");
    this.data.cursorBoxA = await waitForCursorBox(this, String(this.data.agentCursorId), 10_000);

    // Second tool call with another target: cursor moves to node B's corner.
    await callToolText(this, "get_nodes", { ids: [idB] });
    this.data.cursorBoxB = await waitForCursorBoxMoved(
      this,
      String(this.data.agentCursorId),
      this.data.cursorBoxA as { x: number; y: number },
      10_000,
    );
  },
);

Then("the agent presence cursor moves on the canvas", async function (this: PaprikaWorld) {
  const a = this.data.cursorBoxA as { x: number; y: number } | null;
  const b = this.data.cursorBoxB as { x: number; y: number } | null;
  assert.ok(a && b, `expected before/after positions, got A=${JSON.stringify(a)} B=${JSON.stringify(b)}`);
  assert.ok(
    Math.abs(a!.x - b!.x) > 2 || Math.abs(a!.y - b!.y) > 2,
    `cursor did not move between the two tool calls: A=${JSON.stringify(a)} B=${JSON.stringify(b)}`,
  );
});

// ---------------------------------------------------------------- G4: combine_paths / layoutGrow
// combine_paths: server/contract/mcp.json ({ids, operation, id}); the result is
// a path and inputs are consumed (boolean_test.go covers geometry in Go; here
// we prove MCP -> document -> undo wiring). layoutGrow: packages/core/src/
// style.ts — child with layoutGrow:1 fills remaining space of the row frame;
// width is verified via the rendered boundingBox, not the declared value.

When(
  "the agent creates two overlapping rectangles {string} and {string}",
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
  "the agent calls combine_paths with operation {string}",
  async function (this: PaprikaWorld, operation: string) {
    this.data.combineResult = await callToolText(this, "combine_paths", {
      ids: [...(this.data.unionIds as readonly string[])],
      operation,
      id: "bdd-union-result",
    });
  },
);

Then(
  "a single node of type {string} remains",
  async function (this: PaprikaWorld, type: string) {
    const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const result = doc.nodes["bdd-union-result"];
    assert.ok(result, "resulting node from combine_paths does not exist in the document");
    assert.equal(result.type, type, `result should have type "${type}", got "${result.type}"`);
    for (const id of this.data.unionIds as readonly string[]) {
      assert.ok(!Object.hasOwn(doc.nodes, id), `input "${id}" should have been consumed by the union`);
    }
  },
);

Then(
  "get_document_outline no longer lists the original rectangles",
  async function (this: PaprikaWorld) {
    const outline = await callToolText(this, "get_document_outline", {});
    for (const id of this.data.unionIds as readonly string[]) {
      assert.ok(!outline.includes(id), `get_document_outline still lists "${id}" after union`);
    }
  },
);

Then(
  "the two rectangles return to the canvas",
  async function (this: PaprikaWorld) {
    for (const id of this.data.unionIds as readonly string[]) {
      await waitForNode(this, id);
    }
  },
);

When(
  "the agent creates a row frame {string} with two 100px children and layoutGrow 1 on the second",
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
            { type: "rect", id: "bdd-grow-a", name: "Fixed", x: 0, y: 0, width: 100, height: 80, fill: "#339966" },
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
  "the agent sets layoutGrow {int} on the layoutGrow child",
  async function (this: PaprikaWorld, grow: number) {
    // Contract: layoutGrow (number >= 0, omit = 0) — 0 turns off flex-grow and
    // the child returns to its intrinsic main-axis size.
    await callToolText(this, "update_nodes", {
      updates: [{ id: this.data.growChildId as string, props: { layoutGrow: grow } }],
    });
  },
);

Then(
  "the layoutGrow child measures {int}px wide",
  async function (this: PaprikaWorld, width: number) {
    const id = this.data.growChildId as string;
    const frameId = "bdd-grow-frame";
    // Canvas zoom may not be 100% (fit-to-content): absolute boundingBox depends
    // on zoom. Compare the ratio of child width to the 400px row frame, which is
    // zoom-invariant.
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
    assert.ok(childBox && frameBox, `nodes "${id}"/"${frameId}" were not rendered on the canvas`);
    const ratio = childBox.width / frameBox.width;
    assert.ok(
      Math.abs(ratio - expectedRatio) <= 0.01,
      `layoutGrow child should occupy ${(expectedRatio * 100).toFixed(0)}% of the 400px ` +
        `row frame (child ${childBox.width.toFixed(1)}px / frame ${frameBox.width.toFixed(1)}px ` +
        `= ${(ratio * 100).toFixed(1)}%)`,
    );
  },
);
