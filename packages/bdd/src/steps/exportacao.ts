// Steps BDD da exportação de código (qa/features/exportacao.feature).
// Contratos: server/contract/mcp.json (export_code, import_html); handlers em
// server/internal/server/mcp.go — export_code devolve o código como bloco de
// texto (textResult); import_html com computed=true acrescenta o aviso
// "styles were resolved from <style> rules and written inline" e devolve
// {created, version, warnings} em structuredContent (importWrite; o parser
// computed — var(), rem, especificidade, estado :hover não aplicado — é o
// mesmo de htmlcomputed_test.go). Marcadores de saída: render.go ("<"
// "!doctype html>", "export function <Componente>()"), svgExport.go ("<svg"),
// exportfonts.go (link → fonts.googleapis.com/css2). Nada é inventado aqui.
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
  assert.ok(nodes?.length, `get_nodes não devolveu nós para ${JSON.stringify(ids)}`);
  return nodes;
}

/** ids podem vir como string ou objeto com id (defensivo contra shapes do server). */
function asIds(values: unknown[]): string[] {
  return values
    .map((v) => (typeof v === "string" ? v : ((v as { id?: string }).id ?? "")))
    .filter((id) => id.length > 0);
}

Given(
  "que o frame {string} tem o device frame {string} com o asset {string}",
  async function (this: PaprikaWorld, frame: string, kind: string, assetId: string) {
    await callToolFull(this, "update_nodes", {
      ids: [frame],
      props: { deviceFrame: { kind, assetId } },
    });
  },
);

When(
  "o agente exporta o código do frame {string} no formato {string}",
  async function (this: PaprikaWorld, frame: string, format: string) {
    const result = await callToolFull(this, "export_code", { rootId: frame, format });
    const code = textBlocks(result).find((c) => c.type === "text")?.text ?? "";
    assert.ok(code.length > 0, `export ${JSON.stringify(format)} vazio para ${JSON.stringify(frame)}`);
    this.data.lastExport = code;
  },
);

When(
  "o agente exporta o código do frame {string} no formato {string} com fontes {string}",
  async function (this: PaprikaWorld, frame: string, format: string, fonts: string) {
    // fonts: "link" | "embed" | "none" — PAP-A-155 (exportfonts.go).
    const result = await callToolFull(this, "export_code", { rootId: frame, format, fonts });
    const code = textBlocks(result).find((c) => c.type === "text")?.text ?? "";
    assert.ok(code.length > 0, `export ${JSON.stringify(format)} vazio para ${JSON.stringify(frame)}`);
    this.data.lastExport = code;
  },
);

Then("o export contém {string}", async function (this: PaprikaWorld, trecho: string) {
  const code = this.data.lastExport as string | undefined;
  assert.ok(code, "nenhum export foi executado neste cenário");
  assert.ok(code.includes(trecho), `export não contém ${JSON.stringify(trecho)}`);
});

Then("o export não contém {string}", async function (this: PaprikaWorld, trecho: string) {
  const code = this.data.lastExport as string | undefined;
  assert.ok(code, "nenhum export foi executado neste cenário");
  assert.ok(!code.includes(trecho), `export contém indevidamente ${JSON.stringify(trecho)}`);
});

When(
  "o agente importa o HTML a seguir com o resolvedor de estilos:",
  async function (this: PaprikaWorld, html: string) {
    const result = await callToolFull(this, "import_html", { html, computed: true });
    const sc = result.structuredContent as { created?: unknown[]; warnings?: string[] } | undefined;
    assert.ok(sc, `import_html sem structuredContent: ${JSON.stringify(result)}`);
    const created = asIds(sc.created ?? []);
    assert.ok(created.length > 0, `import_html não criou nós: ${JSON.stringify(sc)}`);
    this.data.importCreated = created;
    this.data.importWarnings = sc.warnings ?? [];
  },
);

Then(
  "o relatório informa que os estilos foram resolvidos das regras <style>",
  async function (this: PaprikaWorld) {
    const warnings = (this.data.importWarnings ?? []) as string[];
    assert.ok(
      warnings.some((w) => w.includes("resolved from <style> rules")),
      `aviso computed ausente: ${JSON.stringify(warnings)}`,
    );
  },
);

Then("o frame importado tem largura {int}", async function (this: PaprikaWorld, largura: number) {
  const ids = (this.data.importCreated ?? []) as string[];
  const nodes = await getNodes(this, ids);
  const frame = nodes.find((n) => n.type === "frame");
  assert.ok(frame, `nenhum frame entre os nós criados: ${JSON.stringify(nodes.map((n) => n.type))}`);
  assert.equal(frame.width, largura, `largura do frame importado é ${frame.width}, esperada ${largura}`);
});

Then(
  "o texto {string} tem a cor {string} e o tamanho {int}",
  async function (this: PaprikaWorld, texto: string, cor: string, tamanho: number) {
    const ids = (this.data.importCreated ?? []) as string[];
    const nodes = await getNodes(this, ids);
    const filhos = asIds(nodes.flatMap((n) => (n.children ?? []) as unknown[]));
    assert.ok(filhos.length > 0, "nós importados sem filhos");
    const alvos = await getNodes(this, filhos);
    const alvo = alvos.find((n) => n.text === texto);
    assert.ok(alvo, `nenhum texto ${JSON.stringify(texto)} entre os filhos`);
    assert.equal(alvo.color, cor, `cor resolvida é ${alvo.color}, esperada ${cor}`);
    assert.equal(alvo.fontSize, tamanho, `fontSize é ${alvo.fontSize}, esperado ${tamanho}`);
  },
);