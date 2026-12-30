// Spacing handles steps (qa/features/spacing-handles.feature).
// Behavior validated against overlays/spacing-handles.tsx +
// gestures/spacing-handle.ts and the handle-hints.e2e.test.ts spec
// ([data-spacing="padding-top"], [data-spacing="gap-0"], hint "Padding superior").
// Each scenario creates a controlled frame via the MCP agent (padding 0, gap 0,
// 2 children) — payload in the handle-hints spec format.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { agentUpdate, callAgentTool, nodeById, selectLayerViaPanel } from "./editor-common.js";

const FRAME_ID = "bdd-spacing-frame";
const COMP_ID = "bdd-spacing-component";
const INSTANCE_ID = "bdd-spacing-instance";

/** Creates the controlled frame (auto-layout, padding 0, gap 0, 2 children) and selects it.
 *  The frame sits at x:600/y:400 — free area of the fixture (login 0..390, plano
 *  460..780x0..360) — and the camera fits all content ("Enquadrar") because the
 *  initial camera only fits the fixture: otherwise the frame would fall outside
 *  [data-viewport] (x=249..1119 with inspector open) and spacing bars would end up
 *  under the right panel (run 4 diagnosis). */
async function spacingFrame(world: PaprikaWorld) {
  await callAgentTool(world, "create_nodes", {
    nodes: [
      {
        type: "frame",
        id: FRAME_ID,
        name: "BDD Spacing Frame",
        x: 600,
        y: 400,
        width: 320,
        height: 200,
        fill: "#1e2336",
        // Row: gap bar is vertical and dragging right edits gap
        // (same axis as handle-hints spec, frame "h-row").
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
  // The "Enquadrar" button (Zoom toolbar; zoomBarPtBR.fit) fits the camera to all
  // content — may animate, hence the extra settle wait.
  const fitButton = world.page.getByRole("button", { name: "Enquadrar" });
  assert.ok(
    (await fitButton.count()) >= 1,
    'fit button (aria-label "Enquadrar") was not found on the canvas',
  );
  await fitButton.first().click();
  // Wait for selection box and spacing bars before computing coordinates
  // (handle model is computed after selection commit — useLayoutEffect in spacing-handles.tsx).
  await world.page.locator(`[data-selection-box="${FRAME_ID}"]`).waitFor({ state: "attached", timeout: 10_000 });
  await world.page.locator('[data-spacing="padding-top"]').waitFor({ state: "visible", timeout: 10_000 });
  await world.page.waitForTimeout(500);
  // Ensure zoom >= 1 so every 1px world spacing step maps to >=1 integer CSS pixel
  // (WebKit truncates fractional pointer coords, so zoom < 1 can skip integer values like 8).
  const zoomInButton = world.page.getByRole("button", { name: "Aumentar zoom" }).first();
  for (let i = 0; i < 3; i++) {
    const z = await canvasZoom(world, '[data-spacing="padding-top"]');
    if (z >= 1) break;
    await zoomInButton.click();
    await world.page.waitForTimeout(200);
  }
}

async function spacingFrameNode(world: PaprikaWorld): Promise<Record<string, any>> {
  return nodeById(world, FRAME_ID);
}

/**
 * Effective canvas zoom. The camera publishes `--view-zoom` on the overlay
 * (view-store.ts:81); the spacing gesture converts screen px to world px
 * (/ zoom), so drag delta is scaled to hit the expected value.
 */
async function canvasZoom(world: PaprikaWorld, selector: string): Promise<number> {
  return world.page.locator(selector).first().evaluate((el) => {
    const raw = getComputedStyle(el).getPropertyValue("--view-zoom").trim();
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : 1;
  });
}

/**
 * The spacing hint only exists in the DOM while the pointer is over the bar
 * (150ms after pointerenter — HINT_DELAY_MS in handle-hint.tsx). The reference
 * spec (handle-hints.e2e.test.ts) polls the hint TEXT, not Playwright visibility.
 */
async function spacingHintText(world: PaprikaWorld): Promise<string | null> {
  return world.page.evaluate(() => {
    const el = document.querySelector('[data-testid="spacing-hint"]');
    const text = el?.textContent?.trim() ?? "";
    return text.length > 0 ? text : null;
  });
}

/**
 * Bar center validated via elementFromPoint (spec cursorAt pattern):
 * if another element covers the point, re-read boundingBox (the camera may
 * have moved between reading and hovering).
 */
async function barCenter(world: PaprikaWorld, selector: string) {
  const page = world.page;
  let lastDiag = "";
  let prev: { x: number; y: number } | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box, `bar ${selector} is not visible on the canvas`);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Stability check: camera may still be settling (animated fit);
    // while center moves, re-read without spending a hit-test.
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
        if (!el) return `null (point outside viewport) | ${JSON.stringify(info)}`;
        if (el.closest(sel)) return "HIT";
        return `top: ${info.top} | ${JSON.stringify(info)}`;
      },
      [cx, cy, selector] as const,
    );
    if (diag === "HIT") return { cx, cy };
    lastDiag = `attempt ${attempt + 1}: point=(${Math.round(cx)},${Math.round(cy)}) box=(${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)}x${Math.round(box.height)}) ${diag}`;
    await page.waitForTimeout(150);
  }
  throw new Error(`no unobstructed point over ${selector} — ${lastDiag}`);
}

/**
 * Hovers the bar until the hint appears (handle-hints spec pattern: poll hint
 * text), then drags in steps. pointerdown on the handle starts the spacing
 * gesture (stepSpacing, packages/core); pointerup commits as a single step.
 * dx/dy are world px; alt enables 4-side symmetric editing.
 */
async function dragSpacingBar(world: PaprikaWorld, selector: string, dx: number, dy: number, alt = false) {
  const page = world.page;
  const { cx, cy } = await barCenter(world, selector);
  const startX = Math.round(cx);
  const startY = Math.round(cy);
  const zoom = await canvasZoom(world, selector);
  let hint: string | null = null;
  for (let attempt = 0; attempt < 3 && !hint; attempt++) {
    if (attempt > 0) {
      // Leave and re-enter to force clean pointerleave/pointerenter.
      await page.mouse.move(startX - 30, startY - 30);
    }
    await page.mouse.move(startX, startY);
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && !hint) {
      hint = await spacingHintText(world);
      if (!hint) await page.waitForTimeout(100);
    }
  }
  assert.ok(
    hint,
    `spacing hint did not appear when hovering ${selector} (bar outside canvas or covered?)`,
  );
  const versionBefore = await world.session!.external.version();
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.down();
  // Round both start and target to integer CSS pixels: WebKit truncates
  // fractional pointer coordinates, which otherwise drops ~1 world px on zoomed drags.
  await page.mouse.move(startX + Math.round(dx * zoom), startY + Math.round(dy * zoom), { steps: 5 });
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
  // Wait for the async WebSocket commit to reflect in the server version before
  // the next step (prevents races between drag, Ctrl+Z, and HTTP reads).
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if ((await world.session!.external.version()) > versionBefore) return;
    await page.waitForTimeout(50);
  }
}

// ---------------------------------------------------------------- Given

Given(
  "the canvas is open with an auto-layout frame selected",
  async function (this: PaprikaWorld) {
    await spacingFrame(this);
  },
);

Given("the selected frame is locked", async function (this: PaprikaWorld) {
  await agentUpdate(this, FRAME_ID, { locked: true });
  const node = await spacingFrameNode(this);
  assert.equal(node.locked, true, `frame ${FRAME_ID} should be locked`);
  // Keep the frame selected to confirm hiding comes from lock, not deselection.
  await selectLayerViaPanel(this, FRAME_ID);
});

Given(
  "the selected node is a component instance",
  async function (this: PaprikaWorld) {
    // Create an unlocked local component with auto-layout and instantiate it on the canvas
    // to validate that being an instance alone hides spacing bars.
    await callAgentTool(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: COMP_ID,
          name: "BDD Spacing Component",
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
      name: "BDD Spacing Instance",
      x: 900,
      y: 660,
    });
    await this.page.waitForSelector(`[data-paprika-id="${INSTANCE_ID}"]`, { timeout: 15_000 });
    const inst = await nodeById(this, INSTANCE_ID);
    assert.equal(inst.instanceOf, COMP_ID, `node ${INSTANCE_ID} should be an instance of ${COMP_ID}`);
    assert.ok(!inst.locked, `instance ${INSTANCE_ID} should not be locked`);
    await selectLayerViaPanel(this, INSTANCE_ID);
    await this.page
      .locator(`[data-selection-box="${INSTANCE_ID}"]`)
      .waitFor({ state: "attached", timeout: 10_000 });
  },
);

// ---------------------------------------------------------------- When

When(
  "I drag the top padding bar by {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="padding-top"]', 0, px);
  },
);

When(
  "I hold Alt and drag the top padding bar by {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="padding-top"]', 0, px, true);
  },
);

When(
  "I drag the gap bar to the right by {int}px",
  async function (this: PaprikaWorld, px: number) {
    await dragSpacingBar(this, '[data-spacing="gap-0"]', px, 0);
  },
);

When("I click the padding bar without dragging", async function (this: PaprikaWorld) {
  this.data.versionBeforeClick = await this.session!.external.version();
  await this.page.locator('[data-spacing="padding-top"]').click();
});

// ---------------------------------------------------------------- Then

/**
 * Normalizes `layout.padding` to [top, right, bottom, left]. Core accepts
 * a scalar (all sides), [vertical, horizontal], or a 4-tuple (schema.ts:90)
 * and persists the canonical form: Alt drag (all 4 equal) saves a scalar.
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
 * Polls the frame node on the server until the predicate holds (or timeout),
 * avoiding races between async WS commits (drag / Ctrl+Z) and subsequent HTTP reads.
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

Then("the frame top padding is {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => paddingOf(n)[0] === px);
  const padding = paddingOf(node);
  assert.equal(padding[0], px, `top padding should be ${px}, got ${JSON.stringify(node.layout?.padding)}`);
});

Then("the other three sides remain 0", async function (this: PaprikaWorld) {
  const node = await spacingFrameNode(this);
  const padding = paddingOf(node);
  assert.deepEqual(padding.slice(1), [0, 0, 0], `other sides should remain 0: ${JSON.stringify(node.layout?.padding)}`);
});

Then("all four padding sides are {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => {
    const p = paddingOf(n);
    return p[0] === px && p[1] === px && p[2] === px && p[3] === px;
  });
  const padding = paddingOf(node);
  assert.deepEqual(padding, [px, px, px, px], `all four sides should be ${px}: ${JSON.stringify(node.layout?.padding)}`);
});

Then("padding returns to its original value in a single undo", async function (this: PaprikaWorld) {
  const node = await pollSpacingFrame(this, (n) => paddingOf(n)[0] === 0);
  const padding = paddingOf(node);
  assert.equal(
    padding[0],
    0,
    `top padding should return to 0 after a single undo: ${JSON.stringify(node.layout?.padding)}`,
  );
});

Then("the frame layout.gap is {int}", async function (this: PaprikaWorld, px: number) {
  const node = await pollSpacingFrame(this, (n) => n.layout?.gap === px);
  assert.equal(node.layout?.gap, px, `gap should be ${px}, got ${node.layout?.gap}`);
});

Then("the document version does not change", async function (this: PaprikaWorld) {
  const version = await this.session!.external.version();
  assert.equal(version, this.data.versionBeforeClick, "document version should not change");
});

Then("the spacing bars are not displayed", async function (this: PaprikaWorld) {
  await this.page
    .locator('[data-testid="spacing-handles"]')
    .waitFor({ state: "detached", timeout: 10_000 });
  const bars = await this.page.locator("[data-spacing]").count();
  assert.equal(bars, 0, `spacing bars should be hidden, but ${bars} remain visible`);
});
