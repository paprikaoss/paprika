// BDD steps for Computed Tokens, Cross-Workspace Copy, Scaled Tokens, and Responsive Frames (RF-03).
// Spec: qa/features/responsive-tokens.feature.
// Real contracts:
// - PR #723: set_tokens (calc(), color-mix(), fromWorkspaceId, names, overwrite), GET /api/workspaces/:id/tokens, CopyTokensDialog.
// - PR #725: scaleGeometry on scaled component instances with size $tokens.
// - PR #727: set_tokens type="container"|"breakpoint", responsive rules, containerName, get_bounds, and export_code (@container).
import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, ensureAgent, nodeById } from "./editor-common.js";

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

type TokenBundlePayload = {
  paprikaTokens?: number;
  tokens?: Record<string, string | number>;
  modes?: Record<string, Record<string, string | number>>;
  tokenMeta?: Record<string, { type?: string; collection?: string }>;
};

type BoundsResult = {
  boxes?: Record<string, { x: number; y: number; width: number; height: number }>;
};

function toolText(res: ToolResult): string {
  return res.content?.find((c) => c.type === "text")?.text ?? "";
}

function toolJson<T = Record<string, unknown>>(res: ToolResult): T {
  if (res.structuredContent) return res.structuredContent as T;
  return JSON.parse(toolText(res)) as T;
}

async function callRaw(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const client = await ensureAgent(world);
  return (await client.callTool({ name: tool, arguments: args })) as ToolResult;
}

async function callOk(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const res = (await callAgentTool(world, tool, args)) as ToolResult;
  assert.ok(!res.isError, `${tool} failed: ${toolText(res)}`);
  return res;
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
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw lastErr;
}

async function waitForVisibleNode(world: PaprikaWorld, id: string): Promise<void> {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, {
    state: "visible",
    timeout: 15_000,
  });
}

function trackExtraWorkspace(world: PaprikaWorld, id: string): void {
  const list = Array.isArray(world.data.respExtraWorkspaces)
    ? (world.data.respExtraWorkspaces as string[])
    : [];
  if (!list.includes(id)) list.push(id);
  world.data.respExtraWorkspaces = list;
}

async function createWorkspace(world: PaprikaWorld, name: string): Promise<string> {
  const res = await callOk(world, "create_workspace", { name });
  const data = toolJson<{ workspace?: { id?: string } }>(res);
  const id = data.workspace?.id;
  assert.ok(id, `create_workspace did not return id for "${name}": ${JSON.stringify(data)}`);
  trackExtraWorkspace(world, id);
  return id;
}

function mapEntries<T>(record: Record<string, T> | undefined): Map<string, T> {
  return new Map(Object.entries(record ?? {}));
}

async function createResponsiveSetup(world: PaprikaWorld): Promise<void> {
  await callOk(world, "set_tokens", {
    type: "container",
    collection: "containers",
    tokens: { "cnt.sm": 320, "cnt.lg": 1200 },
  });
  await callOk(world, "set_tokens", {
    type: "breakpoint",
    collection: "breakpoints",
    tokens: { "bp.mobile": 640 },
  });
}

async function createResponsiveBoard(world: PaprikaWorld, id: string, width: number): Promise<void> {
  await callOk(world, "create_nodes", {
    nodes: [
      {
        type: "frame",
        id,
        name: "Responsive Board",
        x: 920,
        y: 80,
        width,
        height: "hug",
        minWidth: "$cnt.sm",
        maxWidth: "$cnt.lg",
        containerName: "board",
        fill: "#ffffff",
        layout: { mode: "row", gap: 20, padding: 20, align: "center", justify: "between" },
        responsive: [
          {
            name: "mobile",
            maxWidth: "$bp.mobile",
            layout: { mode: "column", gap: 8, padding: 12, align: "stretch", justify: "start" },
            children: {
              respSide: { visible: false },
              respTitle: { fontSize: 18 },
              respHero: { width: "fill" },
            },
          },
        ],
        children: [
          { type: "text", id: "respTitle", name: "Title", text: "Board", fontSize: 28, color: "#111827" },
          { type: "rect", id: "respHero", name: "Hero", width: 200, height: 80, fill: "#c43d27" },
          { type: "rect", id: "respSide", name: "Side", width: 120, height: 80, fill: "#1e2336" },
        ],
      },
    ],
  });
  await waitForVisibleNode(world, id);
}

After({ tags: "@responsive" }, async function (this: PaprikaWorld) {
  const extraIds = Array.isArray(this.data.respExtraWorkspaces)
    ? [...(this.data.respExtraWorkspaces as string[])]
    : [];
  this.data.respExtraWorkspaces = [];
  if (!this.session || extraIds.length === 0) return;

  for (const id of extraIds) {
    try {
      await callRaw(this, "delete_workspace", { id });
    } catch (err) {
      console.error(`[bdd][responsive] failed to clean up extra workspace "${id}":`, err);
    }
  }
});

// ---------------------------------------------------------------- Scenario 1: calc() and color-mix() (#723)

When(
  "the agent defines computed calc and color-mix tokens with mode {string}",
  async function (this: PaprikaWorld, mode: string) {
    await callOk(this, "set_tokens", {
      type: "length",
      collection: "spacing",
      tokens: {
        "space.base": 8,
        "space.md": "calc($space.base * 2)",
        "space.lg": "calc($space.md + $space.base)",
      },
    });
    await callOk(this, "set_tokens", {
      type: "color",
      collection: "brand",
      tokens: {
        bg: "#ffffff",
        accent: "#e23b2e",
        "accent.soft": "color-mix(in srgb, $accent 25%, $bg)",
      },
    });
    await callOk(this, "set_tokens", {
      mode,
      tokens: {
        bg: "#141827",
        accent: "#ff6b57",
      },
    });
  },
);

When(
  "the agent creates light and dark cards using those computed tokens",
  async function (this: PaprikaWorld) {
    const lightId = "bdd-calc-light";
    const darkId = "bdd-calc-dark";
    this.data.calcLightId = lightId;
    this.data.calcDarkId = darkId;

    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: lightId,
          name: "Light Card",
          x: 900,
          y: 80,
          width: 220,
          height: 120,
          fill: "$accent.soft",
          radius: "$space.md",
          layout: { mode: "column", gap: "$space.lg", padding: "$space.md" },
          children: [
            { type: "text", id: "bdd-calc-light-lbl", text: "Light", fontSize: 16, color: "#111827" },
          ],
        },
        {
          type: "frame",
          id: darkId,
          name: "Dark Card",
          x: 1160,
          y: 80,
          width: 220,
          height: 120,
          mode: "dark",
          fill: "$accent.soft",
          radius: "$space.lg",
          children: [
            { type: "text", id: "bdd-calc-dark-lbl", text: "Dark", fontSize: 16, color: "#f8fafc" },
          ],
        },
      ],
    });
    await waitForVisibleNode(this, lightId);
    await waitForVisibleNode(this, darkId);
  },
);

Then(
  "get_nodes with resolve returns computed values for light and dark modes",
  async function (this: PaprikaWorld) {
    const lightId = this.data.calcLightId as string;
    const darkId = this.data.calcDarkId as string;
    const res = await callOk(this, "get_nodes", { ids: [lightId, darkId], resolve: true });
    const payload = toolJson<{
      nodes?: Array<{ id: string; resolved?: Record<string, unknown> }>;
    }>(res);
    const byId = new Map((payload.nodes ?? []).map((n) => [n.id, n]));
    const light = byId.get(lightId);
    const dark = byId.get(darkId);

    assert.ok(light?.resolved, `get_nodes did not return resolved for ${lightId}`);
    assert.ok(dark?.resolved, `get_nodes did not return resolved for ${darkId}`);
    assert.equal(light.resolved.radius, 16, `expected light radius 16, got ${String(light.resolved.radius)}`);
    assert.equal(light.resolved.fill, "color-mix(in srgb, #e23b2e 25%, #ffffff)");
    assert.equal(dark.resolved.mode, "dark");
    assert.equal(dark.resolved.radius, 24, `expected dark radius 24, got ${String(dark.resolved.radius)}`);
    assert.equal(dark.resolved.fill, "color-mix(in srgb, #ff6b57 25%, #141827)");
  },
);

Then(
  "the cards render on the canvas with radius, gap, and padding resolved from calc tokens",
  async function (this: PaprikaWorld) {
    const lightId = this.data.calcLightId as string;
    const darkId = this.data.calcDarkId as string;
    await pollUntil(async () => {
      const lightStyle = await this.page.locator(`[data-paprika-id="${lightId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { borderRadius: cs.borderRadius, gap: cs.rowGap || cs.gap, paddingTop: cs.paddingTop };
      });
      const darkStyle = await this.page.locator(`[data-paprika-id="${darkId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { borderRadius: cs.borderRadius };
      });
      assert.equal(lightStyle.borderRadius, "16px", `light borderRadius: ${lightStyle.borderRadius}`);
      assert.equal(lightStyle.gap, "24px", `light gap: ${lightStyle.gap}`);
      assert.equal(lightStyle.paddingTop, "16px", `light padding: ${lightStyle.paddingTop}`);
      assert.equal(darkStyle.borderRadius, "24px", `dark borderRadius: ${darkStyle.borderRadius}`);
    });
  },
);

Then(
  'the "Design system" page displays computed tokens {string} and {string} with mode {string}',
  async function (this: PaprikaWorld, calcToken: string, colorToken: string, mode: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const calcRow = pageView.locator(`[data-token="${calcToken}"]`);
      const colorRow = pageView.locator(`[data-token="${colorToken}"]`);
      assert.equal(await calcRow.isVisible(), true, `token "${calcToken}" not visible`);
      assert.equal(await colorRow.isVisible(), true, `token "${colorToken}" not visible`);
      const calcText = (await calcRow.textContent()) ?? "";
      assert.ok(calcText.includes("16"), `row for "${calcToken}" missing resolved value 16: ${calcText}`);
      assert.ok(
        calcText.includes("calc($space.base * 2)"),
        `row for "${calcToken}" missing calc() expression: ${calcText}`,
      );
      const header = pageView.locator("th").filter({ hasText: mode }).first();
      assert.equal(await header.isVisible(), true, `"${mode}" mode column not visible`);
      const swatches = colorRow.locator("span[aria-label]");
      assert.ok((await swatches.count()) >= 2, `expected light and ${mode} swatches on "${colorToken}"`);
      const lightLabel = (await swatches.nth(0).getAttribute("aria-label")) ?? "";
      const darkLabel = (await swatches.nth(1).getAttribute("aria-label")) ?? "";
      assert.ok(lightLabel.includes("#e23b2e") && lightLabel.includes("#ffffff"), `unexpected light swatch: ${lightLabel}`);
      assert.ok(darkLabel.includes("#ff6b57") && darkLabel.includes("#141827"), `unexpected dark swatch: ${darkLabel}`);
    });
  },
);

When(
  "the agent exports the light card to HTML with CSS variables",
  async function (this: PaprikaWorld) {
    const lightId = this.data.calcLightId as string;
    const res = await callOk(this, "export_code", {
      rootId: lightId,
      format: "html",
      cssVariables: true,
    });
    const html = toolText(res);
    assert.ok(html.length > 0, "HTML export with cssVariables was empty");
    this.data.calcExportHtml = html;
  },
);

Then(
  "the exported HTML preserves CSS calc and color-mix expressions with var references",
  async function (this: PaprikaWorld) {
    const html = String(this.data.calcExportHtml ?? "");
    assert.ok(
      html.includes("--space\\.md:calc(var(--space\\.base) * 2)"),
      `HTML missing --space.md calc(var(...)): ${html.slice(0, 600)}`,
    );
    assert.ok(
      html.includes("--space\\.lg:calc(var(--space\\.md) + var(--space\\.base))"),
      `HTML missing --space.lg calc(var(...)): ${html.slice(0, 600)}`,
    );
    assert.ok(
      html.includes("--accent\\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))"),
      `HTML missing --accent.soft color-mix(var(...)): ${html.slice(0, 600)}`,
    );
  },
);

// ---------------------------------------------------------------- Scenario 2: rejecting cycles and invalid expressions (#723)

When(
  "the agent attempts to register tokens with cyclic calc, division by zero, invalid unit, and invalid color-mix",
  async function (this: PaprikaWorld) {
    const attempts = [
      {
        label: "calc() cycle",
        res: await callRaw(this, "set_tokens", {
          type: "length",
          tokens: { "cycle.a": "calc($cycle.b + 1)", "cycle.b": "calc($cycle.a + 1)" },
        }),
      },
      {
        label: "division by zero",
        res: await callRaw(this, "set_tokens", {
          tokens: { "calc.zero": "calc(10 / 0)" },
        }),
      },
      {
        label: "unsupported unit in calc()",
        res: await callRaw(this, "set_tokens", {
          type: "length",
          tokens: { "calc.unit": "calc(12em + 4)" },
        }),
      },
      {
        label: "invalid color space in color-mix()",
        res: await callRaw(this, "set_tokens", {
          tokens: { "mix.space": "color-mix(in bogus, #ffffff 50%, #000000)" },
        }),
      },
      {
        label: "missing reference in color-mix()",
        res: await callRaw(this, "set_tokens", {
          type: "color",
          tokens: { "mix.missing": "color-mix(in srgb, $does_not_exist 50%, #ffffff)" },
        }),
      },
    ];
    this.data.invalidTokenAttempts = attempts;
  },
);

Then(
  "all invalid computed token definitions are rejected with an error",
  async function (this: PaprikaWorld) {
    const attempts = (this.data.invalidTokenAttempts ?? []) as Array<{ label: string; res: ToolResult }>;
    assert.equal(attempts.length, 5);
    for (const attempt of attempts) {
      assert.equal(
        attempt.res.isError,
        true,
        `expected rejection for "${attempt.label}", but got: ${toolText(attempt.res)}`,
      );
    }
  },
);

Then(
  "none of the invalid computed tokens are written to the document",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { tokens?: Record<string, unknown> };
    const tokens = mapEntries(doc.tokens);
    for (const forbidden of ["cycle.a", "cycle.b", "calc.zero", "calc.unit", "mix.space", "mix.missing"]) {
      assert.equal(tokens.has(forbidden), false, `invalid token "${forbidden}" should not exist in document`);
    }
  },
);

// ---------------------------------------------------------------- Scenario 3: cross-workspace token copy + undo (#723)

Given(
  "the agent prepared source workspace {string} with computed tokens and mode {string} and destination {string} with a conflict on {string}",
  async function (
    this: PaprikaWorld,
    srcName: string,
    mode: string,
    dstName: string,
    conflictToken: string,
  ) {
    const srcId = await createWorkspace(this, srcName);
    const dstId = await createWorkspace(this, dstName);
    this.data.copySrcId = srcId;
    this.data.copyDstId = dstId;
    this.data.copyConflictToken = conflictToken;

    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      type: "length",
      collection: "spacing",
      tokens: { "sp.base": 8, "sp.lg": "calc($sp.base * 3)" },
    });
    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      type: "color",
      collection: "brand",
      tokens: {
        [conflictToken]: "#ffffff",
        accent: "#e23b2e",
        "accent.soft": `color-mix(in srgb, $accent 25%, $${conflictToken})`,
      },
    });
    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      mode,
      tokens: { [conflictToken]: "#141827", accent: "#ff6b57" },
    });

    await callOk(this, "set_tokens", {
      workspaceId: dstId,
      type: "color",
      collection: "local",
      tokens: { [conflictToken]: "#000000" },
    });
  },
);

Then(
  "the source workspace token bundle endpoint returns the portable TokenBundle",
  async function (this: PaprikaWorld) {
    const srcId = this.data.copySrcId as string;
    const resp = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(srcId)}/tokens`);
    assert.equal(resp.status, 200, `GET /api/workspaces/${srcId}/tokens returned ${resp.status}`);
    const bundle = (await resp.json()) as TokenBundlePayload;
    assert.equal(bundle.paprikaTokens, 1);
    const tokens = mapEntries(bundle.tokens);
    assert.equal(tokens.get("sp.lg"), "calc($sp.base * 3)");
    assert.equal(tokens.get("accent.soft"), "color-mix(in srgb, $accent 25%, $bg)");
    const dark = mapEntries(bundle.modes?.dark);
    assert.equal(dark.get("accent"), "#ff6b57");
    const meta = mapEntries(bundle.tokenMeta);
    assert.equal(meta.get("sp.lg")?.collection, "spacing");
    assert.equal(meta.get("sp.lg")?.type, "length");
  },
);

When(
  "the agent copies tokens from the source workspace to the destination without overwriting conflicts",
  async function (this: PaprikaWorld) {
    const res = await callOk(this, "set_tokens", {
      workspaceId: this.data.copyDstId as string,
      fromWorkspaceId: this.data.copySrcId as string,
      historyLabel: "Copy tokens without overwriting",
    });
    this.data.copySkipResult = toolJson<{ copied?: string[]; skipped?: string[]; modes?: string[] }>(res);
  },
);

Then(
  "the copy skips {string}, copies the remaining tokens and mode {string}, and preserves metadata",
  async function (this: PaprikaWorld, conflictToken: string, mode: string) {
    const out = this.data.copySkipResult as { copied?: string[]; skipped?: string[]; modes?: string[] };
    assert.deepEqual(out.skipped, [conflictToken]);
    for (const expected of ["sp.base", "sp.lg", "accent", "accent.soft"]) {
      assert.ok(out.copied?.includes(expected), `token "${expected}" missing from copied: ${JSON.stringify(out.copied)}`);
    }
    assert.ok(out.modes?.includes(mode), `mode "${mode}" missing from modes: ${JSON.stringify(out.modes)}`);

    const dsRes = await callOk(this, "get_design_system", {
      workspaceId: this.data.copyDstId as string,
      include: ["tokens"],
    });
    const ds = toolJson<{
      tokens?: Array<{ name: string; value: string | number; type?: string; collection?: string; modes?: Record<string, string | number> }>;
    }>(dsRes);
    const byName = new Map((ds.tokens ?? []).map((t) => [t.name, t]));
    assert.equal(byName.get(conflictToken)?.value, "#000000", "conflict should keep original value in destination");
    assert.equal(byName.get("sp.lg")?.value, "calc($sp.base * 3)");
    assert.equal(byName.get("sp.lg")?.collection, "spacing");
    assert.equal(byName.get("sp.lg")?.type, "length");
    assert.equal(mapEntries(byName.get("accent")?.modes).get(mode), "#ff6b57");
  },
);

When(
  "the agent copies token {string} again to the destination with overwrite enabled",
  async function (this: PaprikaWorld, tokenName: string) {
    const res = await callOk(this, "set_tokens", {
      workspaceId: this.data.copyDstId as string,
      fromWorkspaceId: this.data.copySrcId as string,
      names: [tokenName],
      overwrite: true,
      historyLabel: "Overwrite conflicting token",
    });
    this.data.copyOverwriteResult = toolJson<{ copied?: string[]; skipped?: string[] }>(res);
  },
);

Then(
  "token {string} and its {string} mode are overwritten in the destination workspace",
  async function (this: PaprikaWorld, tokenName: string, mode: string) {
    const out = this.data.copyOverwriteResult as { copied?: string[]; skipped?: string[] };
    assert.deepEqual(out.copied, [tokenName]);
    assert.deepEqual(out.skipped ?? [], []);

    const dsRes = await callOk(this, "get_design_system", {
      workspaceId: this.data.copyDstId as string,
      include: ["tokens"],
    });
    const ds = toolJson<{
      tokens?: Array<{ name: string; value: string | number; modes?: Record<string, string | number> }>;
    }>(dsRes);
    const byName = new Map((ds.tokens ?? []).map((t) => [t.name, t]));
    assert.equal(byName.get(tokenName)?.value, "#ffffff");
    assert.equal(mapEntries(byName.get(tokenName)?.modes).get(mode), "#141827");
  },
);

When(
  "the agent undoes the token copies in the destination workspace via step_history",
  async function (this: PaprikaWorld) {
    const dstId = this.data.copyDstId as string;
    await callOk(this, "step_history", { workspaceId: dstId, direction: "undo" });
    // Confirm intermediate step (reverting bg overwrite) before undoing the first copy.
    const midRes = await callOk(this, "get_design_system", { workspaceId: dstId, include: ["tokens"] });
    const mid = toolJson<{ tokens?: Array<{ name: string; value: string | number }> }>(midRes);
    const midMap = new Map((mid.tokens ?? []).map((t) => [t.name, t.value]));
    assert.equal(midMap.get("bg"), "#000000", "first undo should restore bg to #000000");
    assert.equal(midMap.get("sp.lg"), "calc($sp.base * 3)", "first undo should keep the first copy");

    await callOk(this, "step_history", { workspaceId: dstId, direction: "undo" });
  },
);

Then(
  "the destination workspace returns to its previous state with {string} preserved and without the copied tokens",
  async function (this: PaprikaWorld, conflictToken: string) {
    const dsRes = await callOk(this, "get_design_system", {
      workspaceId: this.data.copyDstId as string,
      include: ["tokens"],
    });
    const ds = toolJson<{ tokens?: Array<{ name: string; value: string | number }> }>(dsRes);
    const byName = new Map((ds.tokens ?? []).map((t) => [t.name, t.value]));
    assert.equal(byName.get(conflictToken), "#000000");
    assert.equal(byName.has("sp.lg"), false, "sp.lg should be removed by undoing the first copy");
    assert.equal(byName.has("accent.soft"), false, "accent.soft should be removed by undoing the first copy");
  },
);

// ---------------------------------------------------------------- Scenario 4: CopyTokensDialog UI on the Design system page (#723)

Given(
  "another workspace {string} exists with computed tokens and mode {string} and the current workspace already defines {string}",
  async function (this: PaprikaWorld, srcName: string, mode: string, conflictToken: string) {
    const srcId = await createWorkspace(this, srcName);
    this.data.uiCopySrcId = srcId;
    this.data.uiCopySrcName = srcName;

    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      type: "length",
      collection: "spacing",
      tokens: { "ui.base": 6, "ui.double": "calc($ui.base * 2)" },
    });
    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      type: "color",
      collection: "brand",
      tokens: { [conflictToken]: "#ffffff", "ui.brand": "#c43d27" },
    });
    await callOk(this, "set_tokens", {
      workspaceId: srcId,
      mode,
      tokens: { "ui.brand": "#ff7a5c" },
    });

    await callOk(this, "set_tokens", {
      type: "color",
      collection: "local",
      tokens: { [conflictToken]: "#050505" },
    });
  },
);

When(
  "I import tokens from workspace {string} via the dialog without overwriting conflicts",
  async function (this: PaprikaWorld, _srcName: string) {
    const pageView = this.page.getByTestId("design-system-page");
    const importBtn = pageView.getByRole("button", { name: "Importar tokens…" });
    await importBtn.waitFor({ state: "visible", timeout: 10_000 });
    await importBtn.click();

    const dialog = this.page.getByRole("dialog", { name: "Importar tokens" });
    await dialog.waitFor({ state: "visible", timeout: 10_000 });

    // Wait for the other workspace's token bundle to load and show the conflict summary (pt-BR UI).
    await pollUntil(async () => {
      const text = (await dialog.textContent()) ?? "";
      assert.ok(text.includes("3 novos · 1 ignorados"), `expected summary did not appear in dialog: ${text}`);
      assert.ok(text.includes("1 modo"), `mode summary did not appear in dialog: ${text}`);
    });

    const confirmBtn = dialog.getByRole("button", { name: "Importar 3 tokens" });
    await confirmBtn.click();
    await dialog.waitFor({ state: "hidden", timeout: 10_000 });
  },
);

Then(
  "the new computed tokens and mode {string} exist in the current workspace while preserving the local value of {string}",
  async function (this: PaprikaWorld, mode: string, conflictToken: string) {
    await pollUntil(async () => {
      const doc = (await this.doc()) as unknown as {
        tokens?: Record<string, string | number>;
        modes?: Record<string, Record<string, string | number>>;
      };
      const tokens = mapEntries(doc.tokens);
      assert.equal(tokens.get(conflictToken), "#050505", `local value of "${conflictToken}" should remain intact`);
      assert.equal(tokens.get("ui.base"), 6);
      assert.equal(tokens.get("ui.double"), "calc($ui.base * 2)");
      assert.equal(tokens.get("ui.brand"), "#c43d27");
      const modeTokens = mapEntries(mapEntries(doc.modes).get(mode));
      assert.equal(modeTokens.get("ui.brand"), "#ff7a5c");
    });
  },
);

// ---------------------------------------------------------------- Scenario 5: scaled size tokens (#725)

Given(
  "the agent configured size tokens with mode {string} and a master component using those tokens",
  async function (this: PaprikaWorld, mode: string) {
    const compId = "bdd-scale-badge";
    const lblId = "bdd-scale-lbl";
    this.data.scaleCompId = compId;
    this.data.scaleLblId = lblId;

    await callOk(this, "set_tokens", {
      type: "length",
      collection: "sizes",
      tokens: {
        "sz.gap": 8,
        "sz.pad": 12,
        "sz.sw": 2,
        "sz.rad": 6,
      },
    });
    await callOk(this, "set_tokens", {
      type: "fontSize",
      collection: "sizes",
      tokens: { "sz.fs": 16 },
    });
    await callOk(this, "set_tokens", {
      mode,
      tokens: { "sz.fs": 12, "sz.gap": 4 },
    });

    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: compId,
          name: "Scalable Badge",
          component: true,
          x: 900,
          y: 80,
          width: 100,
          height: 40,
          fill: "#1e293b",
          radius: "$sz.rad",
          stroke: { color: "#94a3b8", width: "$sz.sw" },
          layout: { mode: "row", gap: "$sz.gap", padding: "$sz.pad", align: "center", justify: "center" },
          children: [
            {
              type: "text",
              id: lblId,
              name: "Badge Label",
              text: "New",
              fontSize: "$sz.fs",
              color: "#ffffff",
              width: "hug",
              height: "hug",
            },
          ],
        },
      ],
    });
    await waitForVisibleNode(this, compId);
  },
);

When(
  "the agent instantiates the master component with scale {int} in base mode and in mode {string}",
  async function (this: PaprikaWorld, scale: number, mode: string) {
    const compId = this.data.scaleCompId as string;
    const lblId = this.data.scaleLblId as string;
    const baseInstId = "bdd-scale-big";
    const modeInstId = "bdd-scale-compact";

    const resBase = await callOk(this, "create_instance", {
      componentId: compId,
      id: baseInstId,
      name: "Badge 2x Base",
      x: 1080,
      y: 80,
      scale,
    });
    const baseCopies = mapEntries(toolJson<{ copies?: Record<string, string> }>(resBase).copies);
    const baseCopyLbl = baseCopies.get(lblId);
    assert.ok(baseCopyLbl, "base create_instance did not return text copy");

    const resMode = await callOk(this, "create_instance", {
      componentId: compId,
      id: modeInstId,
      name: "Badge 2x Compact",
      x: 1080,
      y: 200,
      scale,
    });
    await callOk(this, "update_nodes", {
      updates: [{ id: modeInstId, props: { mode } }],
    });
    const modeCopies = mapEntries(toolJson<{ copies?: Record<string, string> }>(resMode).copies);
    const modeCopyLbl = modeCopies.get(lblId);
    assert.ok(modeCopyLbl, "compact create_instance did not return text copy");

    this.data.scaleBaseInstId = baseInstId;
    this.data.scaleBaseLblId = baseCopyLbl;
    this.data.scaleModeInstId = modeInstId;
    this.data.scaleModeLblId = modeCopyLbl;

    await waitForVisibleNode(this, baseInstId);
    await waitForVisibleNode(this, modeInstId);
  },
);

Then(
  "the scaled instances compute dimensions, stroke, gap, padding, and fontSize multiplied by {int} in the document and on the canvas",
  async function (this: PaprikaWorld, factor: number) {
    const baseInstId = this.data.scaleBaseInstId as string;
    const baseLblId = this.data.scaleBaseLblId as string;
    const modeInstId = this.data.scaleModeInstId as string;
    const modeLblId = this.data.scaleModeLblId as string;

    await pollUntil(async () => {
      const big = await nodeById(this, baseInstId);
      const bigLbl = await nodeById(this, baseLblId);
      const compact = await nodeById(this, modeInstId);
      const compactLbl = await nodeById(this, modeLblId);

      assert.equal(big.width, 100 * factor);
      assert.equal(big.height, 40 * factor);
      assert.equal(big.radius, 6 * factor);
      assert.equal(big.stroke?.width, 2 * factor);
      assert.equal(big.layout?.gap, 8 * factor);
      assert.equal(big.layout?.padding, 12 * factor);
      assert.equal(bigLbl.fontSize, 16 * factor);

      assert.equal(compact.layout?.gap, 4 * factor);
      assert.equal(compactLbl.fontSize, 12 * factor);

      // Verify server-computed bounds and styles applied in the canvas DOM.
      const boundsRes = await callOk(this, "get_bounds", { ids: [baseInstId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const bigBox = boxes.get(baseInstId);
      assert.ok(bigBox, "get_bounds did not return scaled instance box");
      assert.equal(bigBox.width, 100 * factor);
      assert.equal(bigBox.height, 40 * factor);

      const domStyle = await this.page.locator(`[data-paprika-id="${baseInstId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { borderRadius: cs.borderRadius, paddingTop: cs.paddingTop, gap: cs.columnGap || cs.gap };
      });
      const lblFont = await this.page
        .locator(`[data-paprika-id="${baseLblId}"]`)
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(domStyle.borderRadius, `${6 * factor}px`);
      assert.equal(domStyle.paddingTop, `${12 * factor}px`);
      assert.equal(domStyle.gap, `${8 * factor}px`);
      assert.equal(lblFont, `${16 * factor}px`);
    });
  },
);

When(
  "the agent changes font token {string} to {int}",
  async function (this: PaprikaWorld, tokenRef: string, nextValue: number) {
    const tokenName = tokenRef.startsWith("$") ? tokenRef.slice(1) : tokenRef;
    await callOk(this, "set_tokens", { tokens: { [tokenName]: nextValue } });
  },
);

Then(
  "the scaled instance text in base mode automatically rescales to fontSize {int}",
  async function (this: PaprikaWorld, expectedFontSize: number) {
    const baseLblId = this.data.scaleBaseLblId as string;
    await pollUntil(async () => {
      const lbl = await nodeById(this, baseLblId);
      assert.equal(lbl.fontSize, expectedFontSize, `expected fontSize ${expectedFontSize}, got ${String(lbl.fontSize)}`);
      const domFont = await this.page
        .locator(`[data-paprika-id="${baseLblId}"]`)
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(domFont, `${expectedFontSize}px`, `expected DOM fontSize ${expectedFontSize}px, got ${domFont}`);
    });
  },
);

// ---------------------------------------------------------------- Scenarios 6 and 7: responsive frames and @container (#727)

Given(
  "the agent configured container and breakpoint tokens and validated invalid bounds constraints",
  async function (this: PaprikaWorld) {
    await createResponsiveSetup(this);

    // Color token to validate rejection in minWidth and responsive.maxWidth.
    await callOk(this, "set_tokens", { type: "color", tokens: { "resp.color": "#c43d27" } });

    const nonPositiveBp = await callRaw(this, "set_tokens", {
      type: "breakpoint",
      tokens: { "bp.invalid": 0 },
    });
    assert.equal(nonPositiveBp.isError, true, "breakpoint <= 0 should be rejected");

    const colorAsMinWidth = await callRaw(this, "create_nodes", {
      nodes: [{ type: "frame", id: "bdd-resp-bad-color", width: 400, height: 100, minWidth: "$resp.color" }],
    });
    assert.equal(colorAsMinWidth.isError, true, "color token in minWidth should be rejected");

    const colorAsResponsiveMax = await callRaw(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-resp-bad-rule-color",
          width: 800,
          height: 100,
          responsive: [{ name: "invalid-color", maxWidth: "$resp.color" }],
        },
      ],
    });
    assert.equal(colorAsResponsiveMax.isError, true, "color token in responsive.maxWidth should be rejected");

    const invertedBounds = await callRaw(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-resp-bad-bounds",
          width: 800,
          height: 100,
          minWidth: 1200,
          maxWidth: 640,
        },
      ],
    });
    assert.equal(
      invertedBounds.isError,
      true,
      `minWidth > maxWidth should be rejected, got: ${toolText(invertedBounds)}`,
    );

    const invertedTokenBounds = await callRaw(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-resp-bad-token-bounds",
          width: 800,
          height: 100,
          minWidth: "$cnt.lg",
          maxWidth: "$cnt.sm",
        },
      ],
    });
    assert.equal(
      invertedTokenBounds.isError,
      true,
      `minWidth ($cnt.lg) > maxWidth ($cnt.sm) should be rejected, got: ${toolText(invertedTokenBounds)}`,
    );
    assert.ok(
      toolText(invertedTokenBounds).includes("minWidth cannot be greater than maxWidth"),
      `unexpected error for inverted token bounds: ${toolText(invertedTokenBounds)}`,
    );

    const invertedRuleBounds = await callRaw(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-resp-bad-rule-bounds",
          width: 800,
          height: 100,
          responsive: [{ name: "inverted", minWidth: "$cnt.lg", maxWidth: "$bp.mobile" }],
        },
      ],
    });
    assert.equal(
      invertedRuleBounds.isError,
      true,
      `responsive rule minWidth > maxWidth should be rejected, got: ${toolText(invertedRuleBounds)}`,
    );
    assert.ok(
      toolText(invertedRuleBounds).includes("responsive[0]: minWidth cannot be greater than maxWidth"),
      `unexpected error for inverted responsive rule bounds: ${toolText(invertedRuleBounds)}`,
    );
  },
);

When(
  "the agent creates responsive frame {string} with width {int} and a mobile rule below {string}",
  async function (this: PaprikaWorld, id: string, width: number, _bpRef: string) {
    this.data.respBoardId = id;
    await createResponsiveBoard(this, id, width);
  },
);

Then(
  "at desktop width {int} frame {string} displays row layout, container {string}, and visible child {string}",
  async function (this: PaprikaWorld, width: number, frameId: string, containerName: string, sideId: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, frameId);
      assert.equal(node.width, width);

      const boundsRes = await callOk(this, "get_bounds", { ids: ["respHero", sideId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const heroBox = boxes.get("respHero");
      const sideBox = boxes.get(sideId);
      assert.ok(heroBox, "respHero should have bounds on desktop");
      assert.ok(sideBox, `${sideId} should be visible and laid out on desktop`);
      assert.ok(
        sideBox.x > heroBox.x,
        `in row layout, ${sideId}.x (${sideBox.x}) should be to the right of respHero.x (${heroBox.x})`,
      );

      const frameStyle = await this.page.locator(`[data-paprika-id="${frameId}"]`).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          flexDirection: cs.flexDirection,
          containerType: cs.containerType,
          containerName: cs.containerName,
        };
      });
      assert.equal(frameStyle.flexDirection, "row");
      assert.equal(frameStyle.containerType, "inline-size");
      assert.equal(frameStyle.containerName, containerName);

      const sideDisplay = await this.page
        .locator(`[data-paprika-id="${sideId}"]`)
        .evaluate((el) => getComputedStyle(el).display);
      assert.notEqual(sideDisplay, "none");

      const titleSize = await this.page
        .locator('[data-paprika-id="respTitle"]')
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(titleSize, "28px");
    });

    // Stamp a live-document marker to guarantee BUG-6 assertions below run over
    // live WebSocket updates in the same page instance without any page reload.
    await this.page.evaluate(() => {
      document.documentElement.setAttribute("data-bdd-resp-live-ws", "1");
    });
  },
);

When(
  "the agent resizes frame {string} to width {int} crossing the breakpoint",
  async function (this: PaprikaWorld, frameId: string, width: number) {
    await callOk(this, "update_nodes", {
      updates: [{ id: frameId, props: { width } }],
      historyLabel: "Resize responsive frame to mobile",
    });
  },
);

Then(
  "at mobile width {int} frame {string} switches to column, adjusts the title to {int}px, stretches {string}, and hides {string}",
  async function (
    this: PaprikaWorld,
    width: number,
    frameId: string,
    expectedTitlePx: number,
    heroId: string,
    sideId: string,
  ) {
    await pollUntil(async () => {
      const node = await nodeById(this, frameId);
      assert.equal(node.width, width);

      const boundsRes = await callOk(this, "get_bounds", { ids: ["respTitle", heroId, sideId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      assert.equal(boxes.get(sideId), undefined, `${sideId} should be hidden (no bounds) on mobile`);
      const titleBox = boxes.get("respTitle");
      const heroBox = boxes.get(heroId);
      assert.ok(titleBox && heroBox, "respTitle and respHero must stay laid out on mobile");
      assert.ok(
        heroBox.y > titleBox.y,
        `in column layout, ${heroId}.y (${heroBox.y}) should be below respTitle.y (${titleBox.y})`,
      );
      // Width 500 - 2 * 12px padding = 476px (width: "fill").
      assert.equal(heroBox.width, width - 24, `expected fill width ${width - 24}, got ${heroBox.width}`);

      const frameDir = await this.page
        .locator(`[data-paprika-id="${frameId}"]`)
        .evaluate((el) => getComputedStyle(el).flexDirection);
      assert.equal(frameDir, "column");

      const titleSize = await this.page
        .locator('[data-paprika-id="respTitle"]')
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(titleSize, `${expectedTitlePx}px`);

      const sideDisplay = await this.page
        .locator(`[data-paprika-id="${sideId}"]`)
        .evaluate((el) => getComputedStyle(el).display);
      assert.equal(sideDisplay, "none");

      const liveMarker = await this.page.evaluate(() =>
        document.documentElement.getAttribute("data-bdd-resp-live-ws"),
      );
      assert.equal(liveMarker, "1", "expected live WS update without page reload");
    });
  },
);

When(
  "the agent undoes the responsive frame resize via step_history",
  async function (this: PaprikaWorld) {
    await callOk(this, "step_history", { direction: "undo" });
  },
);

Then(
  "frame {string} returns to width {int} in row layout with {string} visible again",
  async function (this: PaprikaWorld, frameId: string, width: number, sideId: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, frameId);
      assert.equal(node.width, width);

      const boundsRes = await callOk(this, "get_bounds", { ids: ["respHero", sideId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const heroBox = boxes.get("respHero");
      const sideBox = boxes.get(sideId);
      assert.ok(heroBox && sideBox, `${sideId} should have bounds again after undo`);
      assert.ok(sideBox.x > heroBox.x, `${sideId} should return to the right of respHero after undo`);

      const frameDir = await this.page
        .locator(`[data-paprika-id="${frameId}"]`)
        .evaluate((el) => getComputedStyle(el).flexDirection);
      assert.equal(frameDir, "row");

      const sideDisplay = await this.page
        .locator(`[data-paprika-id="${sideId}"]`)
        .evaluate((el) => getComputedStyle(el).display);
      assert.notEqual(sideDisplay, "none");

      const titleSize = await this.page
        .locator('[data-paprika-id="respTitle"]')
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(titleSize, "28px");

      const liveMarker = await this.page.evaluate(() =>
        document.documentElement.getAttribute("data-bdd-resp-live-ws"),
      );
      assert.equal(liveMarker, "1", "expected live WS undo update without page reload");
    });
  },
);

// ---------------------------------------------------------------- BUG-5: incremental update_nodes validation (PR #770)

When(
  "the agent attempts incremental updates on {string} with inverted token bounds and invalid responsive rule bounds",
  async function (this: PaprikaWorld, frameId: string) {
    // Perform a benign update first so History is settled and subsequent mutations
    // exercise the incremental derivedScope.webSemanticsError fast path.
    await callOk(this, "update_nodes", {
      updates: [{ id: frameId, props: { name: "Responsive Incremental" } }],
    });

    const invertedTokenUpdate = await callRaw(this, "update_nodes", {
      updates: [
        {
          id: frameId,
          props: { minWidth: "$cnt.lg", maxWidth: "$cnt.sm" },
        },
      ],
    });

    const invertedTokenRuleUpdate = await callRaw(this, "update_nodes", {
      updates: [
        {
          id: frameId,
          props: {
            responsive: [{ name: "bad-token-rule", minWidth: "$cnt.lg", maxWidth: "$bp.mobile" }],
          },
        },
      ],
    });

    const invertedNumericRuleUpdate = await callRaw(this, "update_nodes", {
      updates: [
        {
          id: frameId,
          props: {
            responsive: [{ name: "bad-numeric-rule", minWidth: 900, maxWidth: 640 }],
          },
        },
      ],
    });

    this.data.respIncrementalRejections = {
      frameId,
      invertedTokenUpdate,
      invertedTokenRuleUpdate,
      invertedNumericRuleUpdate,
    };
  },
);

Then(
  "both incremental updates are rejected with actionable bounds errors",
  async function (this: PaprikaWorld) {
    const results = this.data.respIncrementalRejections as {
      frameId: string;
      invertedTokenUpdate: ToolResult;
      invertedTokenRuleUpdate: ToolResult;
      invertedNumericRuleUpdate: ToolResult;
    };
    assert.ok(results, "missing incremental update results");

    assert.equal(
      results.invertedTokenUpdate.isError,
      true,
      `incremental $token minWidth > maxWidth should be rejected, got: ${toolText(results.invertedTokenUpdate)}`,
    );
    const tokMsg = toolText(results.invertedTokenUpdate);
    assert.ok(
      tokMsg.includes("minWidth cannot be greater than maxWidth") && tokMsg.includes(results.frameId),
      `expected actionable bounds error for "${results.frameId}", got: ${tokMsg}`,
    );

    assert.equal(
      results.invertedTokenRuleUpdate.isError,
      true,
      `incremental $token responsive rule bounds should be rejected, got: ${toolText(results.invertedTokenRuleUpdate)}`,
    );
    const tokRuleMsg = toolText(results.invertedTokenRuleUpdate);
    assert.ok(
      tokRuleMsg.includes("responsive[0]: minWidth cannot be greater than maxWidth") &&
        tokRuleMsg.includes(results.frameId),
      `expected actionable responsive rule bounds error for "${results.frameId}", got: ${tokRuleMsg}`,
    );

    assert.equal(
      results.invertedNumericRuleUpdate.isError,
      true,
      `incremental numeric responsive rule bounds should be rejected, got: ${toolText(results.invertedNumericRuleUpdate)}`,
    );
    const numRuleMsg = toolText(results.invertedNumericRuleUpdate);
    assert.ok(
      numRuleMsg.includes("responsive[0]: minWidth cannot be greater than maxWidth") &&
        numRuleMsg.includes(results.frameId),
      `expected actionable numeric responsive rule bounds error for "${results.frameId}", got: ${numRuleMsg}`,
    );
  },
);

Then(
  "frame {string} keeps its original minWidth, maxWidth, and responsive rules unchanged",
  async function (this: PaprikaWorld, frameId: string) {
    const node = await nodeById(this, frameId);
    assert.equal(node.name, "Responsive Incremental");
    assert.equal(node.minWidth, "$cnt.sm", `minWidth mutated unexpectedly: ${String(node.minWidth)}`);
    assert.equal(node.maxWidth, "$cnt.lg", `maxWidth mutated unexpectedly: ${String(node.maxWidth)}`);
    const rules = Array.isArray(node.responsive)
      ? (node.responsive as Array<{ name?: string; minWidth?: unknown; maxWidth?: unknown }>)
      : [];
    assert.equal(rules.length, 1, `expected 1 responsive rule, got ${rules.length}`);
    assert.equal(rules[0]?.name, "mobile");
    assert.equal(rules[0]?.minWidth, undefined);
    assert.equal(rules[0]?.maxWidth, "$bp.mobile");
  },
);

Given(
  "the agent configured container and breakpoint tokens and created responsive frame {string}",
  async function (this: PaprikaWorld, id: string) {
    this.data.respBoardId = id;
    await createResponsiveSetup(this);
    await createResponsiveBoard(this, id, 1000);
  },
);

When(
  "the agent exports responsive frame {string} in HTML, React, and Tailwind formats",
  async function (this: PaprikaWorld, frameId: string) {
    const htmlRes = await callOk(this, "export_code", { rootId: frameId, format: "html" });
    const reactRes = await callOk(this, "export_code", { rootId: frameId, format: "react" });
    const twRes = await callOk(this, "export_code", { rootId: frameId, format: "tailwind" });

    this.data.respHtml = toolText(htmlRes);
    this.data.respReact = toolText(reactRes);
    this.data.respTailwind = toolText(twRes);
  },
);

Then(
  "the responsive frame HTML export declares container-type, container bounds, and an @container rule for {int}px",
  async function (this: PaprikaWorld, maxPx: number) {
    const html = String(this.data.respHtml ?? "");
    assert.ok(html.includes("container-type:inline-size"), "HTML missing container-type:inline-size");
    assert.ok(html.includes("container-name:board"), "HTML missing container-name:board");
    assert.ok(html.includes("min-width:320px"), "HTML missing min-width:320px from $cnt.sm token");
    assert.ok(html.includes("max-width:1200px"), "HTML missing max-width:1200px from $cnt.lg token");
    assert.ok(
      html.includes(`@container board (max-width:${maxPx}px)`),
      `HTML missing @container board (max-width:${maxPx}px)`,
    );
    assert.ok(html.includes("flex-direction:column!important"), "HTML missing flex-direction:column!important in @container rule");
    assert.ok(
      html.includes('[data-paprika-id="respSide"]{display:none!important}'),
      "HTML missing display:none override for respSide",
    );
    assert.ok(
      html.includes('[data-paprika-id="respTitle"]{font-size:18px!important}'),
      "HTML missing font-size:18px override for respTitle",
    );
  },
);

Then(
  "the responsive frame React export exports responsiveCss with @container and container attributes",
  async function (this: PaprikaWorld) {
    const react = String(this.data.respReact ?? "");
    assert.ok(react.includes("export const responsiveCss ="), "React missing export const responsiveCss");
    assert.ok(react.includes("@container board (max-width:640px)"), "React missing @container board (max-width:640px)");
    assert.ok(react.includes('containerType: "inline-size"'), 'React missing containerType: "inline-size"');
    assert.ok(react.includes('containerName: "board"'), 'React missing containerName: "board"');
    assert.ok(react.includes('data-paprika-id="respBoard"'), 'React missing data-paprika-id="respBoard"');
  },
);

Then(
  "the responsive frame Tailwind export declares named @container and exports responsiveCss",
  async function (this: PaprikaWorld) {
    const tw = String(this.data.respTailwind ?? "");
    assert.ok(tw.includes("@container/board"), "Tailwind missing @container/board class");
    assert.ok(tw.includes("export const responsiveCss ="), "Tailwind missing export const responsiveCss");
    assert.ok(tw.includes("@container board (max-width:640px)"), "Tailwind missing @container board (max-width:640px)");
  },
);
