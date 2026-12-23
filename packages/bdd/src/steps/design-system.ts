// BDD steps for Components, Design System, and Libraries (RF-03).
// Spec: qa/features/components-design-system.feature.
// Contracts: server/contract/mcp.json, server/internal/server/http.go (409 loadedBy),
// apps/web/src/components/frontends/design-system/* and pages-panel/*.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, ensureAgent, nodeById } from "./editor-common.js";

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, any>;
};

function toolText(res: ToolResult): string {
  return res.content?.find((c) => c.type === "text")?.text ?? "";
}

function toolJson<T = Record<string, any>>(res: ToolResult): T {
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

async function waitForVisibleNode(world: PaprikaWorld, id: string) {
  await world.page.waitForSelector(`[data-paprika-id="${id}"]`, {
    state: "visible",
    timeout: 15_000,
  });
}

async function createMasterComponent(
  world: PaprikaWorld,
  name: string,
  text: string,
  fill: string,
) {
  const compId = "bdd-ds-btn";
  const labelId = "bdd-ds-btn-label";
  world.data.dsCompId = compId;
  world.data.dsCompLabelId = labelId;

  await callOk(world, "create_nodes", {
    nodes: [
      {
        type: "frame",
        id: compId,
        name,
        x: 900,
        y: 100,
        width: 160,
        height: 48,
        fill,
        radius: 8,
        layout: { mode: "row", padding: [10, 16], align: "center", justify: "center" },
        children: [
          {
            type: "text",
            id: labelId,
            name: "Label",
            text,
            fontSize: 14,
            fontWeight: 600,
            color: "#ffffff",
            width: "hug",
            height: "hug",
          },
        ],
      },
    ],
  });
  await callOk(world, "create_component", { id: compId });
  await waitForVisibleNode(world, compId);
}

async function instantiateMasterComponent(world: PaprikaWorld, instanceName: string) {
  const instId = "bdd-ds-inst";
  const res = await callOk(world, "create_instance", {
    componentId: world.data.dsCompId as string,
    id: instId,
    name: instanceName,
    x: 1120,
    y: 100,
  });
  const payload = toolJson<{ copies?: Record<string, string> }>(res);
  const copies = new Map(Object.entries(payload.copies ?? {}));
  const copyLabelId = copies.get(world.data.dsCompLabelId as string);
  assert.ok(copyLabelId, `create_instance did not return label copy: ${JSON.stringify(payload)}`);
  world.data.dsInstId = instId;
  world.data.dsInstLabelId = copyLabelId;
  await waitForVisibleNode(world, instId);
}

// ---------------------------------------------------------------- Scenarios 1 and 2: Components, instances, overrides, and detach

When(
  "the agent creates component {string} with text {string} and fill {string}",
  async function (this: PaprikaWorld, name: string, text: string, fill: string) {
    await createMasterComponent(this, name, text, fill);
  },
);

When(
  "the agent instantiates component {string} as {string}",
  async function (this: PaprikaWorld, _componentName: string, instanceName: string) {
    await instantiateMasterComponent(this, instanceName);
  },
);

Given(
  "component {string} with text {string} and fill {string} and instance {string} exist",
  async function (this: PaprikaWorld, name: string, text: string, fill: string, instanceName: string) {
    await createMasterComponent(this, name, text, fill);
    await instantiateMasterComponent(this, instanceName);
  },
);

Then(
  "instance {string} appears on the canvas linked to component {string}",
  async function (this: PaprikaWorld, instanceName: string, _componentName: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await waitForVisibleNode(this, instId);
    await waitForVisibleNode(this, copyLabelId);
    const inst = await nodeById(this, instId);
    assert.equal(inst.instanceOf, this.data.dsCompId, `instance "${instanceName}" is not linked to master`);
    assert.equal(inst.name, instanceName);
  },
);

When(
  "the agent changes the master component fill to {string} and text to {string}",
  async function (this: PaprikaWorld, fill: string, text: string) {
    await callOk(this, "update_nodes", {
      updates: [
        { id: this.data.dsCompId as string, props: { fill } },
        { id: this.data.dsCompLabelId as string, props: { text } },
      ],
    });
  },
);

Then(
  "instance {string} receives fill {string} and text {string}",
  async function (this: PaprikaWorld, _instanceName: string, fill: string, text: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(String(inst.fill).toLowerCase(), fill.toLowerCase(), "fill did not propagate to instance");
      assert.equal(copy.text, text, "text did not propagate to instance child");
      const domText = await this.page.locator(`[data-paprika-id="${copyLabelId}"]`).textContent();
      assert.ok(domText?.includes(text), `instance child DOM shows "${domText}", expected "${text}"`);
    });
  },
);

When(
  "the agent overrides the instance child text to {string} and color to {string}",
  async function (this: PaprikaWorld, text: string, color: string) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsInstLabelId as string, props: { text, color } }],
    });
  },
);

When(
  "the agent changes the master component text to {string} and font size to {int}",
  async function (this: PaprikaWorld, text: string, fontSize: number) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsCompLabelId as string, props: { text, fontSize } }],
    });
  },
);

Then(
  "the instance child preserves text {string} and color {string} and inherits fontSize {int}",
  async function (this: PaprikaWorld, text: string, color: string, fontSize: number) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    const sourceLabelId = this.data.dsCompLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(copy.text, text, "text override was not preserved");
      assert.equal(String(copy.color).toLowerCase(), color.toLowerCase(), "color override was not preserved");
      assert.equal(copy.fontSize, fontSize, "non-overridden property (fontSize) should propagate from master");
      const overrides = new Map(Object.entries((inst.overrides ?? {}) as Record<string, unknown>));
      assert.deepEqual(overrides.get(sourceLabelId), { text, color });
      const domText = await this.page.locator(`[data-paprika-id="${copyLabelId}"]`).textContent();
      assert.ok(domText?.includes(text), `DOM should display override "${text}", showed "${domText}"`);
    });
  },
);

When(
  "the agent runs detach on instance {string}",
  async function (this: PaprikaWorld, _instanceName: string) {
    const instId = this.data.dsInstId as string;
    const res = await callOk(this, "detach", { target: "instances", ids: [instId] });
    const out = toolJson<{ detached?: string[] }>(res);
    assert.ok(out.detached?.includes(instId), `detach did not return "${instId}": ${JSON.stringify(out)}`);
  },
);

When(
  "the agent changes the master component fill to {string}",
  async function (this: PaprikaWorld, fill: string) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsCompId as string, props: { fill } }],
    });
  },
);

Then(
  "the detached instance becomes an independent frame and does not receive fill {string}",
  async function (this: PaprikaWorld, forbiddenFill: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(inst.type, "frame", "detached instance should remain a frame");
      assert.equal(inst.instanceOf, undefined, "detached instance still has instanceOf");
      assert.equal(copy.sourceId, undefined, "detached child still has sourceId");
      assert.notEqual(
        String(inst.fill).toLowerCase(),
        forbiddenFill.toLowerCase(),
        `independent frame received edit from former master (${forbiddenFill})`,
      );
    });
  },
);

// ---------------------------------------------------------------- Scenarios 3 and 4: Fixed Design system page and rules via UI

Given(
  "the agent configured color token {string} with {string} and rule {string} in the design system",
  async function (this: PaprikaWorld, tokenName: string, color: string, ruleId: string) {
    await callOk(this, "set_tokens", {
      tokens: { [tokenName]: color },
      type: "color",
      collection: "brand",
    });
    await callOk(this, "set_design_rules", {
      rules: [
        {
          id: ruleId,
          text: "Interface colors must use official design system tokens.",
          check: { kind: "token-only", props: ["fill", "color"] },
        },
      ],
    });
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    this.data.dsNodeCountBefore = Object.keys(doc.nodes ?? {}).length;
  },
);

When(
  'I open the fixed "Design system" page in the pages panel',
  async function (this: PaprikaWorld) {
    const entry = this.page.getByTestId("design-system-entry");
    await entry.waitFor({ state: "visible", timeout: 15_000 });
    await entry.locator("button").first().click();
    await this.page.getByTestId("design-system-page").waitFor({ state: "visible", timeout: 15_000 });
  },
);

Then(
  'the "Design system" entry cannot be renamed or deleted',
  async function (this: PaprikaWorld) {
    const entry = this.page.getByTestId("design-system-entry");
    await entry.waitFor({ state: "visible", timeout: 5_000 });

    // Has no data-page-id (outside the reorderable/editable pages list) and no delete button.
    assert.equal(await entry.getAttribute("data-page-id"), null, "Design system must not have data-page-id");
    assert.equal(await entry.locator("[data-page-delete]").count(), 0, "Design system must not offer a delete button");

    // Double-clicking does not open a rename input.
    await entry.locator("button").first().dblclick();
    assert.equal(await entry.locator("input").count(), 0, "double-clicking Design system must not open rename input");

    // Page context menu does not open for the fixed entry.
    await entry.locator("button").first().click({ button: "right" });
    assert.equal(
      await this.page.getByRole("menu", { name: "Ações da página" }).count(),
      0,
      "right-clicking Design system must not open page menu",
    );
  },
);

Then(
  'the "Design system" page displays token {string} and rule {string} without creating document nodes',
  async function (this: PaprikaWorld, tokenName: string, ruleId: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      assert.equal(await pageView.locator(`[data-token="${tokenName}"]`).isVisible(), true, `token "${tokenName}" not visible`);
      assert.equal(await pageView.locator(`[data-rule="${ruleId}"]`).isVisible(), true, `rule "${ruleId}" not visible`);
    });
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    const countAfter = Object.keys(doc.nodes ?? {}).length;
    assert.equal(
      countAfter,
      this.data.dsNodeCountBefore,
      `opening Design system should not create nodes (before=${this.data.dsNodeCountBefore}, after=${countAfter})`,
    );
  },
);

When(
  "I create and save a rule via the UI with text {string} and check token-only",
  async function (this: PaprikaWorld, ruleText: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pageView.getByRole("button", { name: "Nova regra" }).click();
    const editor = this.page.getByTestId("ds-rule-editor");
    await editor.waitFor({ state: "visible", timeout: 10_000 });
    await editor.getByRole("textbox", { name: "Texto" }).fill(ruleText);
    await editor.getByRole("radio", { name: /token-only/ }).click();
    await editor.getByRole("button", { name: "Salvar regra" }).click();
    await editor.waitFor({ state: "hidden", timeout: 10_000 });
  },
);

Then(
  'rule {string} appears listed on the "Design system" page with check token-only',
  async function (this: PaprikaWorld, ruleText: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const row = pageView.locator("[data-rule]").filter({ hasText: ruleText }).first();
      assert.equal(await row.isVisible(), true, `rule "${ruleText}" did not appear on the Design system page`);
      const content = (await row.textContent()) ?? "";
      assert.ok(content.includes("token-only"), `listed rule missing token-only badge: ${content}`);
    });
  },
);

Then(
  "rule {string} persists in the document and is returned by get_design_system",
  async function (this: PaprikaWorld, ruleText: string) {
    await pollUntil(async () => {
      const doc = (await this.doc()) as unknown as {
        designSystem?: { rules?: Array<{ id: string; text: string; check?: { kind: string } }> };
      };
      const inDoc = doc.designSystem?.rules?.find((r) => r.text === ruleText);
      assert.ok(inDoc, `rule "${ruleText}" did not persist in doc.designSystem.rules`);
      assert.equal(inDoc.check?.kind, "token-only");
    });

    const dsRes = await callOk(this, "get_design_system", { include: ["rules"] });
    const ds = toolJson<{ rules?: Array<{ id: string; text: string; source?: string; check?: { kind: string } }> }>(dsRes);
    const inApi = ds.rules?.find((r) => r.text === ruleText);
    assert.ok(inApi, `get_design_system did not return rule "${ruleText}": ${JSON.stringify(ds.rules)}`);
    assert.equal(inApi.source, "local");
    assert.equal(inApi.check?.kind, "token-only");
  },
);

// ---------------------------------------------------------------- Scenarios 5 and 6: Tokens via MCP (propose_tokens and set_tokens)

When(
  "the agent calls propose_tokens for CSS, Tailwind, and DTCG JSON",
  async function (this: PaprikaWorld) {
    this.data.versionBeforePropose = await this.session!.external.version();

    const cssRes = await callOk(this, "propose_tokens", {
      content: `:root { --color-bg: #ffffff; --space-md: 16px; --color-ink: var(--color-bg); }
.dark { --color-bg: #111111; }`,
    });
    const twRes = await callOk(this, "propose_tokens", {
      format: "tailwind",
      content: `module.exports = { theme: { extend: { colors: { brand: '#c43d27' }, borderRadius: { md: '12px' } } } }`,
    });
    const dtcgRes = await callOk(this, "propose_tokens", {
      content: JSON.stringify({
        color: { bg: { $value: "#000000" } },
        size: { md: { $value: 16 } },
      }),
    });

    this.data.proposeCss = toolJson(cssRes);
    this.data.proposeTw = toolJson(twRes);
    this.data.proposeDtcg = toolJson(dtcgRes);
  },
);

Then(
  "propose_tokens returns valid proposals for all 3 formats without modifying the document",
  async function (this: PaprikaWorld) {
    const css = this.data.proposeCss as { format: string; proposals: Array<Record<string, any>> };
    const tw = this.data.proposeTw as { format: string; proposals: Array<Record<string, any>> };
    const dtcg = this.data.proposeDtcg as { format: string; proposals: Array<Record<string, any>> };

    assert.equal(css.format, "css");
    assert.deepEqual(css.proposals[0], {
      op: "set_tokens",
      tokens: { "color-bg": "#ffffff", "space-md": 16, "color-ink": "$color-bg" },
    });
    assert.deepEqual(css.proposals[1], {
      op: "set_tokens",
      mode: "dark",
      tokens: { "color-bg": "#111111" },
    });

    assert.equal(tw.format, "tailwind");
    assert.deepEqual(tw.proposals[0], {
      op: "set_tokens",
      tokens: { "color.brand": "#c43d27", "radius.md": 12 },
    });

    assert.equal(dtcg.format, "json");
    assert.deepEqual(dtcg.proposals[0]?.tokens, { "color.bg": "#000000", "size.md": 16 });

    const versionAfter = await this.session!.external.version();
    assert.equal(
      versionAfter,
      this.data.versionBeforePropose,
      "propose_tokens must not write to the document",
    );
  },
);

When(
  "the agent calls propose_tokens with filesystem paths {string} and {string}",
  async function (this: PaprikaWorld, pathA: string, pathB: string) {
    const results: ToolResult[] = [];
    for (const content of [pathA, pathB]) {
      const res = await callRaw(this, "propose_tokens", { content });
      results.push(res);
    }
    this.data.proposeRefusals = results;
  },
);

Then(
  "propose_tokens rejects the filesystem paths with an error",
  async function (this: PaprikaWorld) {
    const refusals = this.data.proposeRefusals as ToolResult[];
    assert.ok(refusals.length >= 2);
    for (const res of refusals) {
      assert.equal(res.isError, true, `propose_tokens should reject path: ${toolText(res)}`);
      assert.ok(
        toolText(res).toLowerCase().includes("not a path"),
        `unexpected path error: ${toolText(res)}`,
      );
    }
  },
);

When(
  "the agent sets color token {string} to {string} in collection {string} with mode {string} {string}",
  async function (this: PaprikaWorld, name: string, value: string, collection: string, mode: string, modeValue: string) {
    await callOk(this, "set_tokens", {
      tokens: { [name]: value },
      type: "color",
      collection,
    });
    await callOk(this, "set_tokens", {
      mode,
      tokens: { [name]: modeValue },
    });
    this.data.tokenModeExpected = { name, value, collection, mode, modeValue };
  },
);

When(
  "the agent creates a rectangle using token {string} as fill",
  async function (this: PaprikaWorld, tokenRef: string) {
    const id = "bdd-ds-token-rect";
    this.data.tokenRectId = id;
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "rect",
          id,
          name: "Token Rectangle",
          x: 900,
          y: 260,
          width: 140,
          height: 64,
          fill: tokenRef,
        },
      ],
    });
    await waitForVisibleNode(this, id);
  },
);

Then(
  "get_design_system returns token {string} with value {string}, collection {string}, and mode {string} {string}",
  async function (this: PaprikaWorld, name: string, value: string, collection: string, mode: string, modeValue: string) {
    const res = await callOk(this, "get_design_system", { include: ["tokens"] });
    const out = toolJson<{
      tokens?: Array<{ name: string; value: unknown; type?: string; collection?: string; modes?: Record<string, unknown>; source?: string }>;
    }>(res);
    const tok = out.tokens?.find((t) => t.name === name);
    assert.ok(tok, `token "${name}" not found in get_design_system: ${JSON.stringify(out.tokens)}`);
    assert.equal(tok.value, value);
    assert.equal(tok.type, "color");
    assert.equal(tok.collection, collection);
    const modes = new Map(Object.entries(tok.modes ?? {}));
    assert.equal(modes.get(mode), modeValue);
    assert.equal(tok.source, "local");

    const rect = await nodeById(this, this.data.tokenRectId as string);
    assert.equal(rect.fill, `$${name}`);
  },
);

Then(
  'the "Design system" page displays token {string} with the {string} mode column',
  async function (this: PaprikaWorld, name: string, mode: string) {
    const expected = this.data.tokenModeExpected as { value: string; modeValue: string };
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const row = pageView.locator(`[data-token="${name}"]`);
      assert.equal(await row.isVisible(), true, `token row "${name}" not visible`);
      assert.equal(await row.getByLabel(expected.value).count(), 1, `base swatch ${expected.value} missing`);
      assert.equal(await row.getByLabel(expected.modeValue).count(), 1, `${mode} mode swatch (${expected.modeValue}) missing`);
      const table = row.locator("xpath=ancestor::table[1]");
      const header = (await table.locator("thead").textContent()) ?? "";
      assert.ok(header.includes(mode), `tokens table header does not show column "${mode}": "${header}"`);
    });
  },
);

// ---------------------------------------------------------------- Scenario 7: Full library lifecycle

Given(
  "the agent created and published library {string} with component {string}",
  async function (this: PaprikaWorld, libName: string, compName: string) {
    const created = await callOk(this, "create_library", {
      name: libName,
      description: "Library created in RF-03 BDD scenario",
    });
    const { library, pageId } = toolJson<{ library: { id: string }; pageId: string }>(created);
    this.data.libId = library.id;
    this.data.libName = libName;
    this.data.libCompKey = "bddKitBtn";

    await callOk(this, "set_tokens", {
      workspaceId: library.id,
      tokens: { kitAccent: "#c8372d" },
      type: "color",
    });
    await callOk(this, "create_nodes", {
      workspaceId: library.id,
      parentId: pageId,
      nodes: [
        {
          type: "frame",
          id: "bddKitBtn",
          name: compName,
          width: 140,
          height: 44,
          fill: "$kitAccent",
          radius: 8,
          component: true,
          children: [{ type: "text", id: "bddKitBtnLbl", text: "Confirm", color: "#ffffff" }],
        },
      ],
    });
    const pub = await callOk(this, "publish_library", {
      libraryId: library.id,
      notes: "Initial BDD version",
    });
    const pubOut = toolJson<{ version: number; summary?: { added?: Array<{ key: string }> } }>(pub);
    assert.equal(pubOut.version, 1, `publish_library should publish v1, returned ${pubOut.version}`);
    assert.ok(
      pubOut.summary?.added?.some((a) => a.key === "bddKitBtn"),
      `publish_library did not list bddKitBtn in added: ${JSON.stringify(pubOut.summary)}`,
    );
  },
);

When(
  "the agent searches {string} with search_components",
  async function (this: PaprikaWorld, query: string) {
    const res = await callOk(this, "search_components", { query, includeLocal: false });
    this.data.searchResult = toolJson<{ components?: Array<{ key: string; name: string; libraryId: string }> }>(res);
  },
);

Then(
  "search_components finds component {string} from library {string}",
  async function (this: PaprikaWorld, compName: string, _libName: string) {
    const out = this.data.searchResult as { components?: Array<{ key: string; name: string; libraryId: string }> };
    const hit = out.components?.find(
      (c) => c.libraryId === this.data.libId && c.key === this.data.libCompKey,
    );
    assert.ok(hit, `component "${compName}" not found in search_components: ${JSON.stringify(out.components)}`);
    assert.equal(hit.name, compName);
  },
);

When(
  "the agent loads library {string} into workspace {string} and instantiates {string}",
  async function (this: PaprikaWorld, _libName: string, wsName: string, _compName: string) {
    const wsRes = await callOk(this, "create_workspace", { name: wsName, page: "Screen" });
    const wsId = toolJson<{ workspace: { id: string } }>(wsRes).workspace.id;
    this.data.consumerWsId = wsId;
    this.data.consumerWsName = wsName;

    const loaded = await callOk(this, "load_library", {
      libraryId: this.data.libId as string,
      workspaceId: wsId,
    });
    assert.equal(toolJson<{ version: number }>(loaded).version, 1);

    const inst = await callOk(this, "create_instance", {
      libraryId: this.data.libId as string,
      componentId: this.data.libCompKey as string,
      workspaceId: wsId,
      id: "bddAppBtn",
      x: 80,
      y: 80,
    });
    const instOut = toolJson<{ component: string }>(inst);
    this.data.linkedCopyId = instOut.component;
  },
);

Then(
  "workspace {string} displays the library instance with a read-only copy",
  async function (this: PaprikaWorld, _wsName: string) {
    const wsId = this.data.consumerWsId as string;
    const copyId = this.data.linkedCopyId as string;

    // Linked copy on the Libraries page is read-only.
    const outlineRes = await callOk(this, "get_document_outline", { workspaceId: wsId, depth: 0 });
    assert.ok(toolText(outlineRes).includes("Libraries"), "Libraries page missing from consumer workspace outline");

    const refused = await callRaw(this, "update_nodes", {
      workspaceId: wsId,
      updates: [{ id: copyId, props: { width: 20 } }],
    });
    assert.equal(refused.isError, true, "direct editing of the linked copy should fail");
    assert.ok(
      toolText(refused).toLowerCase().includes("read-only copy"),
      `expected "read-only copy" error, got: ${toolText(refused)}`,
    );

    // Verify in the browser that the selected instance shows its library source (pt-BR UI).
    await this.page.goto(`${this.url}/w/${wsId}?node=bddAppBtn`);
    const source = this.page.getByTestId("library-source");
    await pollUntil(async () => {
      const text = (await source.textContent()) ?? "";
      assert.ok(
        text.includes(`De: ${this.data.libName} v1`),
        `unexpected library source label: "${text}"`,
      );
    });
  },
);

When(
  "I try to delete library {string} while it is loaded",
  async function (this: PaprikaWorld, _libName: string) {
    const res = await this.session!.external.fetch(`/api/workspaces/${this.data.libId}`, {
      method: "DELETE",
    });
    this.data.deleteLibStatus = res.status;
    this.data.deleteLibBody = (await res.json()) as {
      error?: string;
      loadedBy?: Array<{ id: string; name: string }>;
    };
  },
);

Then(
  "library deletion is rejected with 409 listing {string} in loadedBy",
  async function (this: PaprikaWorld, wsName: string) {
    assert.equal(
      this.data.deleteLibStatus,
      409,
      `expected status 409 when deleting loaded library, got ${this.data.deleteLibStatus}`,
    );
    const body = this.data.deleteLibBody as {
      error?: string;
      loadedBy?: Array<{ id: string; name: string }>;
    };
    assert.ok(Array.isArray(body.loadedBy), `409 response missing loadedBy array: ${JSON.stringify(body)}`);
    const user = body.loadedBy.find(
      (u) => u.id === this.data.consumerWsId && u.name === wsName,
    );
    assert.ok(
      user,
      `loadedBy does not list "${wsName}" (${this.data.consumerWsId}): ${JSON.stringify(body.loadedBy)}`,
    );
  },
);
