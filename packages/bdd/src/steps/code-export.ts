// BDD steps for code export (qa/features/code-export.feature).
// Contracts: server/contract/mcp.json (export_code, import_html); handlers in
// server/internal/server/mcp.go — export_code returns code as a text block
// (textResult); import_html with computed=true appends the warning
// "styles were resolved from <style> rules and written inline" and returns
// {created, version, warnings} in structuredContent (importWrite; the computed
// parser — var(), rem, specificity, unapplied :hover state — is the same as in
// htmlcomputed_test.go). Output markers: render.go ("<!doctype html>",
// "export function <Component>()"), svgExport.go ("<svg"), exportfonts.go
// (link -> fonts.googleapis.com/css2). Nothing is invented here.
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { ensureAgent, seededCanvasModule } from "./editor-common.js";

async function callToolFull(world: PaprikaWorld, tool: string, args: Record<string, unknown>) {
  const { callTool } = await seededCanvasModule();
  const client = await ensureAgent(world);
  return (await callTool(client, tool, args)) as Record<string, any>;
}

function textBlocks(result: Record<string, any>): Array<{ type?: string; text?: string }> {
  return (result.content ?? []) as Array<{ type?: string; text?: string }>;
}

async function getNodes(world: PaprikaWorld, ids: string[]): Promise<Array<Record<string, any>>> {
  const result = await callToolFull(world, "get_nodes", { ids });
  const nodes = (result.structuredContent as { nodes?: Array<Record<string, any>> } | undefined)?.nodes;
  assert.ok(nodes?.length, `get_nodes returned no nodes for ${JSON.stringify(ids)}`);
  return nodes;
}

/** IDs may arrive as strings or objects with id (defensive against server shapes). */
function asIds(values: unknown[]): string[] {
  return values
    .map((v) => (typeof v === "string" ? v : ((v as { id?: string }).id ?? "")))
    .filter((id) => id.length > 0);
}

Given(
  "frame {string} has device frame {string} with asset {string}",
  async function (this: PaprikaWorld, frame: string, kind: string, assetId: string) {
    await callToolFull(this, "update_nodes", {
      ids: [frame],
      props: { deviceFrame: { kind, assetId } },
    });
  },
);

When(
  "the agent exports code for frame {string} in format {string}",
  async function (this: PaprikaWorld, frame: string, format: string) {
    const result = await callToolFull(this, "export_code", { rootId: frame, format });
    const code = textBlocks(result).find((c) => c.type === "text")?.text ?? "";
    assert.ok(code.length > 0, `empty ${JSON.stringify(format)} export for ${JSON.stringify(frame)}`);
    this.data.lastExport = code;
  },
);

When(
  "the agent exports code for frame {string} in format {string} with fonts {string}",
  async function (this: PaprikaWorld, frame: string, format: string, fonts: string) {
    // fonts: "link" | "embed" | "none" — PAP-A-155 (exportfonts.go).
    const result = await callToolFull(this, "export_code", { rootId: frame, format, fonts });
    const code = textBlocks(result).find((c) => c.type === "text")?.text ?? "";
    assert.ok(code.length > 0, `empty ${JSON.stringify(format)} export for ${JSON.stringify(frame)}`);
    this.data.lastExport = code;
  },
);

Then("the export contains {string}", async function (this: PaprikaWorld, snippet: string) {
  const code = this.data.lastExport as string | undefined;
  assert.ok(code, "no export was run in this scenario");
  assert.ok(code.includes(snippet), `export does not contain ${JSON.stringify(snippet)}`);
});

Then("the export does not contain {string}", async function (this: PaprikaWorld, snippet: string) {
  const code = this.data.lastExport as string | undefined;
  assert.ok(code, "no export was run in this scenario");
  assert.ok(!code.includes(snippet), `export unexpectedly contains ${JSON.stringify(snippet)}`);
});

When(
  "the agent imports the following HTML with the style resolver:",
  async function (this: PaprikaWorld, html: string) {
    const result = await callToolFull(this, "import_html", { html, computed: true });
    const sc = result.structuredContent as { created?: unknown[]; warnings?: string[] } | undefined;
    assert.ok(sc, `import_html missing structuredContent: ${JSON.stringify(result)}`);
    const created = asIds(sc.created ?? []);
    assert.ok(created.length > 0, `import_html created no nodes: ${JSON.stringify(sc)}`);
    this.data.importCreated = created;
    this.data.importWarnings = sc.warnings ?? [];
  },
);

Then(
  "the report states that styles were resolved from <style> rules",
  async function (this: PaprikaWorld) {
    const warnings = (this.data.importWarnings ?? []) as string[];
    assert.ok(
      warnings.some((w) => w.includes("resolved from <style> rules")),
      `computed styles warning missing: ${JSON.stringify(warnings)}`,
    );
  },
);

Then("the imported frame has width {int}", async function (this: PaprikaWorld, width: number) {
  const ids = (this.data.importCreated ?? []) as string[];
  const nodes = await getNodes(this, ids);
  const frame = nodes.find((n) => n.type === "frame");
  assert.ok(frame, `no frame among created nodes: ${JSON.stringify(nodes.map((n) => n.type))}`);
  assert.equal(frame.width, width, `imported frame width is ${frame.width}, expected ${width}`);
});

Then(
  "the text {string} has color {string} and size {int}",
  async function (this: PaprikaWorld, text: string, color: string, size: number) {
    const ids = (this.data.importCreated ?? []) as string[];
    const nodes = await getNodes(this, ids);
    const children = asIds(nodes.flatMap((n) => (n.children ?? []) as unknown[]));
    assert.ok(children.length > 0, "imported nodes have no children");
    const targets = await getNodes(this, children);
    const target = targets.find((n) => n.text === text);
    assert.ok(target, `no text ${JSON.stringify(text)} among children`);
    assert.equal(target.color, color, `resolved color is ${target.color}, expected ${color}`);
    assert.equal(target.fontSize, size, `fontSize is ${target.fontSize}, expected ${size}`);
  },
);
