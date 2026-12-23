import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PaprikaWorld } from "../world.js";

interface RawToolResult {
  isError?: boolean;
  content: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

interface ListedTool {
  name: string;
  description?: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  execution?: unknown;
  inputSchema?: {
    properties?: Record<string, { description?: string }>;
  };
}

interface RpcResponse {
  status: number;
  body: {
    result?: Record<string, unknown>;
    error?: { code?: number; message?: string };
  };
}

const repoRoot = resolve(import.meta.dirname, "../../../..");

const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "bdd-mcp-unificado", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {},
} as const;

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function ensureUnifiedAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-mcp-unificado", world.clients);
  }
  return world.agent;
}

async function ensureHttpBearer(world: PaprikaWorld): Promise<string> {
  if (typeof world.data.v23Bearer !== "string") {
    const { createAgentToken } = await harnessModule();
    world.data.v23Bearer = await createAgentToken(world.url, "bdd-mcp-unificado-http");
  }
  return world.data.v23Bearer as string;
}

async function callRaw(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<RawToolResult> {
  const client = await ensureUnifiedAgent(world);
  return (await client.callTool({ name: tool, arguments: args })) as RawToolResult;
}

async function callOk(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<RawToolResult> {
  const res = await callRaw(world, tool, args);
  const text = textOf(res);
  assert.ok(!res.isError, `${tool} falhou: ${text}`);
  return res;
}

function textOf(res: RawToolResult): string {
  return res.content.map((c) => c.text ?? "").join("\n");
}

async function rpc2026(
  world: PaprikaWorld,
  method: string,
  params: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
  capabilities?: Record<string, unknown>,
): Promise<RpcResponse> {
  const token = await ensureHttpBearer(world);
  const meta = capabilities
    ? { ...MODERN_META, "io.modelcontextprotocol/clientCapabilities": capabilities }
    : MODERN_META;
  const headers: Record<string, string> = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
    ...extraHeaders,
  };
  const res = await fetch(`${world.url}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }),
  });
  const body = (await res.json()) as RpcResponse["body"];
  return { status: res.status, body };
}

async function fetchCoverPng(world: PaprikaWorld, workspaceId: string): Promise<{ status: number; contentType: string; bytes: Buffer }> {
  const res = await world.session!.external.fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/cover`);
  const contentType = res.headers.get("content-type") ?? "";
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, contentType, bytes };
}

async function pollUntil<T>(
  fn: () => Promise<T | null>,
  timeoutMs: number,
  intervalMs: number,
  failureMessage: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(failureMessage);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

After({ tags: "@mcp-v23" }, async function (this: PaprikaWorld) {
  const controllers = this.data.v23AbortControllers as AbortController[] | undefined;
  if (!controllers) return;
  for (const ac of controllers) {
    try {
      ac.abort();
    } catch (err) {
      console.error("[bdd] falha ao abortar controlador em @mcp-v23:", err);
    }
  }
});

// ---------------------------------------------------------------- Cenário 1: Superfície unificada (73 tools)

When(/^o agente consulta a lista de ferramentas via tools\/list$/, async function (this: PaprikaWorld) {
  const client = await ensureUnifiedAgent(this);
  const listed = await client.listTools();
  this.data.v23Tools = listed.tools as unknown as ListedTool[];
});

Then(
  /^tools\/list expõe exatamente 73 ferramentas unificadas com annotations completas e descrição em todos os parâmetros$/,
  async function (this: PaprikaWorld) {
    const tools = this.data.v23Tools as ListedTool[] | undefined;
    assert.ok(tools, "tools/list não foi executado");

    const contract = JSON.parse(
      readFileSync(join(repoRoot, "server/contract/mcp.json"), "utf8"),
    ) as { tools: ListedTool[] };

    assert.equal(contract.tools.length, 73, `contrato mcp.json deveria ter 73 tools, tem ${contract.tools.length}`);
    assert.equal(tools.length, contract.tools.length, `tools/list retornou ${tools.length}, esperado ${contract.tools.length}`);

    const listedNames = tools.map((t) => t.name).sort();
    const contractNames = contract.tools.map((t) => t.name).sort();
    assert.deepEqual(listedNames, contractNames, "nomes expostos em tools/list divergem de server/contract/mcp.json");

    for (const tool of tools) {
      assert.equal(tool.execution, undefined, `${tool.name} não deve declarar campo execution removido`);
      const ann = tool.annotations;
      assert.ok(ann, `${tool.name} não expõe annotations`);
      assert.equal(typeof ann.readOnlyHint, "boolean", `${tool.name} sem readOnlyHint booleano`);
      assert.equal(typeof ann.destructiveHint, "boolean", `${tool.name} sem destructiveHint booleano`);
      assert.equal(typeof ann.idempotentHint, "boolean", `${tool.name} sem idempotentHint booleano`);
      assert.equal(typeof ann.openWorldHint, "boolean", `${tool.name} sem openWorldHint booleano`);
      if (ann.readOnlyHint) {
        assert.equal(ann.destructiveHint, false, `${tool.name} read-only deve ter destructiveHint=false`);
        assert.equal(ann.idempotentHint, true, `${tool.name} read-only deve ter idempotentHint=true`);
      }

      const props = tool.inputSchema?.properties ?? {};
      for (const [paramName, schema] of Object.entries(props)) {
        assert.ok(
          typeof schema?.description === "string" && schema.description.trim().length > 0,
          `${tool.name}.${paramName} sem description no inputSchema`,
        );
      }
    }
  },
);

Then(
  /^ferramentas legadas absorvidas ficam ocultas em tools\/list mas continuam compatíveis como aliases$/,
  async function (this: PaprikaWorld) {
    const tools = this.data.v23Tools as ListedTool[];
    const listedSet = new Set(tools.map((t) => t.name));

    const absorbedLegacy = [
      "set_workspace_cover",
      "wait_for_pins",
      "wait_for_chat",
      "import_svg",
      "import_html",
      "export_image",
      "round_path_corners",
      "normalize_paths",
      "undo",
      "redo",
      "open_workspace",
      "load_library",
      "create_component",
    ];
    for (const legacy of absorbedLegacy) {
      assert.equal(listedSet.has(legacy), false, `alias legado "${legacy}" não deve aparecer em tools/list`);
    }

    // Confirma que uma ferramenta unificada (wait_for_events) e seu alias oculto (wait_for_pins) funcionam.
    const unified = await callOk(this, "wait_for_events", { channels: ["pins"], since: 0, timeoutMs: 0 });
    assert.ok(unified.structuredContent, "wait_for_events deveria retornar structuredContent");

    const aliasRes = await callOk(this, "wait_for_pins", { since: 0, timeoutMs: 0 });
    assert.ok(aliasRes.structuredContent && "pins" in aliasRes.structuredContent, "alias oculto wait_for_pins deveria funcionar");
  },
);

Then("chamar uma ferramenta inexistente retorna erro claro no MCP", async function (this: PaprikaWorld) {
  let rejected = false;
  let detail = "";
  try {
    const res = await callRaw(this, "ferramenta_legada_inexistente_v23", {});
    if (res.isError) {
      rejected = true;
      detail = textOf(res);
    }
  } catch (err) {
    rejected = true;
    detail = err instanceof Error ? err.message : String(err);
  }
  assert.equal(rejected, true, "chamar ferramenta inexistente deveria falhar no MCP");
  assert.ok(detail.length > 0, "erro de ferramenta inexistente deveria trazer mensagem clara");
});

// ---------------------------------------------------------------- Cenário 2: Batch endurecido + openBatch

When("o agente valida um batch apply_ops com dryRun e referências simbólicas", async function (this: PaprikaWorld) {
  this.data.dryVersionBefore = await this.session!.external.version();
  const histBefore = await callOk(this, "get_history", { limit: 20 });
  this.data.dryHistBefore = (histBefore.structuredContent?.entries as unknown[] | undefined)?.length ?? 0;

  this.data.dryRes = await callOk(this, "apply_ops", {
    dryRun: true,
    ops: [
      { op: "create", ref: "dryCard", node: { type: "frame", width: 200, height: 100, fill: "#ffffff" } },
      { op: "create", ref: "dryTitle", parentId: "$ref:dryCard", node: { type: "text", text: "Preview" } },
    ],
  });
});

Then("o documento e o histórico permanecem intactos após o dryRun", async function (this: PaprikaWorld) {
  const dryRes = this.data.dryRes as RawToolResult;
  const sc = dryRes.structuredContent as { dryRun?: boolean; refs?: Record<string, string> } | undefined;
  assert.equal(sc?.dryRun, true, `dryRun deveria ser true: ${JSON.stringify(sc)}`);
  const refs = new Map(Object.entries(sc?.refs ?? {}));
  const dryCardId = refs.get("dryCard");
  assert.ok(dryCardId, "dryRun deveria resolver e retornar ref dryCard");

  const versionAfter = await this.session!.external.version();
  assert.equal(versionAfter, this.data.dryVersionBefore, "dryRun não pode alterar a versão do documento");

  const doc = (await this.doc()) as unknown as { nodes: Record<string, unknown> };
  assert.equal(Object.hasOwn(doc.nodes, dryCardId), false, "nó de dryRun não pode existir no documento");

  const histAfter = await callOk(this, "get_history", { limit: 20 });
  const lenAfter = (histAfter.structuredContent?.entries as unknown[] | undefined)?.length ?? 0;
  assert.equal(lenAfter, this.data.dryHistBefore, "dryRun não pode adicionar entrada no histórico");
});

When("o agente envia um batch apply_ops com campo desconhecido que aciona dica estruturada", async function (this: PaprikaWorld) {
  this.data.atomicVersionBefore = await this.session!.external.version();
  this.data.atomicRes = await callRaw(this, "apply_ops", {
    ops: [
      { op: "create", node: { type: "rect", id: "bdd-atomic-valid", width: 40, height: 40, fill: "#224488" } },
      { op: "create", node: { type: "rect", id: "bdd-atomic-bad", width: 40, height: 40, cornerRadius: 8 } },
    ],
  });
});

Then(
  "o batch com erro falha de forma atômica sem aplicar mutações parciais e sugere o campo correto",
  async function (this: PaprikaWorld) {
    const res = this.data.atomicRes as RawToolResult;
    assert.equal(res.isError, true, "batch com campo desconhecido cornerRadius deveria falhar");

    const errs = res.structuredContent?.errors as
      | Array<{ opIndex?: number; field?: string; code?: string; suggestion?: string }>
      | undefined;
    const text = textOf(res);
    if (errs && errs.length > 0) {
      assert.equal(errs[0]?.opIndex, 1, `erro deveria apontar para opIndex 1: ${JSON.stringify(errs)}`);
      assert.equal(errs[0]?.field, "cornerRadius");
      assert.equal(errs[0]?.code, "unknown_field");
      assert.ok((errs[0]?.suggestion ?? "").includes("radius"), `dica deveria sugerir radius: ${JSON.stringify(errs)}`);
    } else {
      assert.ok(text.includes("cornerRadius") && text.includes("radius"), `erro deveria sugerir radius: ${text}`);
    }

    const versionAfter = await this.session!.external.version();
    assert.equal(versionAfter, this.data.atomicVersionBefore, "batch com erro não pode alterar versão do documento");
    const doc = (await this.doc()) as unknown as { nodes: Record<string, unknown> };
    assert.equal(Object.hasOwn(doc.nodes, "bdd-atomic-valid"), false, "operação anterior válida foi vazada em batch falho");
  },
);

When(
  "o agente executa múltiplas mutações agrupadas no mesmo openBatch com referências simbólicas",
  async function (this: PaprikaWorld) {
    this.data.openBatchKey = "bdd-v23-batch";
    this.data.openBatchLabel = "Lote Unificado BDD";

    const first = await callOk(this, "apply_ops", {
      batch: this.data.openBatchKey,
      historyLabel: this.data.openBatchLabel,
      compact: true,
      ops: [
        {
          op: "create",
          ref: "hero",
          node: {
            type: "frame",
            name: "Hero Batch",
            x: 900,
            y: 60,
            width: 240,
            height: 120,
            fill: "#ffffff",
            children: [{ type: "rect", ref: "badge", name: "Badge", x: 16, y: 16, width: 48, height: 24, fill: "#2563eb" }],
          },
        },
        {
          op: "create",
          ref: "headline",
          parentId: "$ref:hero",
          node: { type: "text", x: 16, y: 56, text: "Lote V23" },
        },
      ],
    });

    const refs = new Map(Object.entries((first.structuredContent?.refs as Record<string, string> | undefined) ?? {}));
    const heroId = refs.get("hero");
    const badgeId = refs.get("badge");
    const headlineId = refs.get("headline");
    assert.ok(heroId && badgeId && headlineId, `refs simbólicas incompletas: ${JSON.stringify(first.structuredContent)}`);

    const histAfterFirst = await callOk(this, "get_history", { limit: 20 });
    const obFirst = histAfterFirst.structuredContent?.openBatch as { key?: string; actor?: string; label?: string } | undefined;
    assert.ok(obFirst, `get_history deveria expor openBatch após a primeira chamada: ${JSON.stringify(histAfterFirst.structuredContent)}`);
    assert.equal(obFirst.key, this.data.openBatchKey);
    assert.equal(obFirst.label, this.data.openBatchLabel);
    this.data.openBatchHistCount = (histAfterFirst.structuredContent?.entries as unknown[] | undefined)?.length ?? 0;

    // Segunda mutação no mesmo openBatch: deve agrupar no mesmo passo de histórico (sem criar nova entrada).
    await callOk(this, "update_nodes", {
      batch: this.data.openBatchKey,
      updates: [
        { id: badgeId, props: { fill: "#16a34a" } },
        { id: headlineId, props: { opacity: 0.85 } },
      ],
    });

    this.data.openBatchNodeIds = [heroId, badgeId, headlineId];
  },
);

Then(
  "get_history expõe o openBatch ativo e o undo via step_history desfaz todas as mutações de uma só vez encerrando o openBatch",
  async function (this: PaprikaWorld) {
    const ids = this.data.openBatchNodeIds as readonly string[];
    const docBeforeUndo = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
    const badge = docBeforeUndo.nodes[ids[1]!];
    assert.equal(badge?.fill, "#16a34a", "segunda mutação do openBatch não foi aplicada");

    const histBefore = await callOk(this, "get_history", { limit: 20 });
    const entriesBefore = (histBefore.structuredContent?.entries as unknown[] | undefined)?.length ?? 0;
    assert.equal(
      entriesBefore,
      this.data.openBatchHistCount,
      "segunda mutação com o mesmo batch deveria agrupar na mesma entrada do histórico",
    );
    const ob = histBefore.structuredContent?.openBatch as { key?: string; actor?: string; label?: string } | undefined;
    assert.ok(ob, `get_history deveria expor openBatch: ${JSON.stringify(histBefore.structuredContent)}`);
    assert.equal(ob.key, this.data.openBatchKey);
    assert.equal(ob.label, this.data.openBatchKey);
    assert.ok(typeof ob.actor === "string" && ob.actor.length > 0, "openBatch.actor ausente");

    // Um único undo deve desfazer tanto o apply_ops quanto o update_nodes do mesmo batch.
    await callOk(this, "step_history", { direction: "undo" });

    const docAfterUndo = (await this.doc()) as unknown as { nodes: Record<string, unknown> };
    for (const id of ids) {
      assert.equal(Object.hasOwn(docAfterUndo.nodes, id), false, `nó "${id}" do openBatch não foi desfeito no undo único`);
    }

    const histAfter = await callOk(this, "get_history", { limit: 10 });
    assert.equal(
      histAfter.structuredContent?.openBatch,
      undefined,
      `openBatch deveria ser encerrado após undo: ${JSON.stringify(histAfter.structuredContent)}`,
    );
  },
);

When("o agente executa um batch apply_ops em modo best_effort com uma operação inválida", async function (this: PaprikaWorld) {
  this.data.bestEffortRes = await callOk(this, "apply_ops", {
    mode: "best_effort",
    ops: [
      { op: "create", ref: "beBox", node: { type: "rect", id: "bdd-be-box", x: 920, y: 240, width: 60, height: 40, fill: "#0f766e" } },
      { op: "update", id: "no-inexistente-bdd", props: { opacity: 0.4 } },
      { op: "update", id: "$ref:beBox", props: { fill: "#0d9488" } },
    ],
  });
});

Then("as operações válidas são aplicadas com relatório estruturado das falhas", async function (this: PaprikaWorld) {
  const res = this.data.bestEffortRes as RawToolResult;
  const sc = res.structuredContent as {
    succeeded?: number;
    failed?: Array<{ opIndex?: number; code?: string }>;
  };
  assert.equal(sc?.succeeded, 2, `esperava 2 operações bem-sucedidas em best_effort: ${JSON.stringify(sc)}`);
  assert.equal(sc?.failed?.length, 1, `esperava 1 falha reportada: ${JSON.stringify(sc)}`);
  assert.equal(sc.failed[0]?.opIndex, 1);
  assert.equal(sc.failed[0]?.code, "not_found");

  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(doc.nodes["bdd-be-box"]?.fill, "#0d9488", "atualização via $ref após falha em best_effort não foi aplicada");
});

// ---------------------------------------------------------------- Cenário 3: Paginação & extensões MCP 2026-07-28

Given("que existem múltiplos retângulos e workspaces para percorrer de forma paginada", async function (this: PaprikaWorld) {
  const rectIds = ["bdd-pg-0", "bdd-pg-1", "bdd-pg-2", "bdd-pg-3", "bdd-pg-4"];
  this.data.pagRectIds = rectIds;
  await callOk(this, "create_nodes", {
    place: "free",
    nodes: [
      {
        type: "frame",
        id: "bdd-pg-frame",
        name: "Frame Paginação",
        width: 400,
        height: 120,
        children: rectIds.map((id, i) => ({
          type: "rect",
          id,
          name: `PagItem ${i}`,
          x: 10 + i * 70,
          y: 20,
          width: 50,
          height: 50,
          fill: "#6366f1",
        })),
      },
    ],
  });

  const wsA = await callOk(this, "create_workspace", { name: "Pag WS Alpha" });
  const wsB = await callOk(this, "create_workspace", { name: "Pag WS Beta" });
  const wsAId = (wsA.structuredContent?.workspace as { id?: string } | undefined)?.id;
  const wsBId = (wsB.structuredContent?.workspace as { id?: string } | undefined)?.id;
  assert.ok(wsAId && wsBId, "create_workspace não retornou IDs esperados");
  this.data.pagWorkspaceIds = [wsAId, wsBId];
});

When("o agente percorre find_nodes e list_workspaces usando limit e nextCursor até o fim", async function (this: PaprikaWorld) {
  const seenNodes: string[] = [];
  let nodeCursor: string | undefined;
  let firstNodeCursor: string | undefined;

  for (let page = 0; page < 10; page++) {
    const res = await callOk(this, "find_nodes", {
      within: "bdd-pg-frame",
      type: "rect",
      limit: 2,
      ...(nodeCursor ? { cursor: nodeCursor } : {}),
    });
    const nodes = (res.structuredContent?.nodes as Array<{ id: string }> | undefined) ?? [];
    for (const n of nodes) seenNodes.push(n.id);
    const next = res.structuredContent?.nextCursor as string | undefined;
    if (!firstNodeCursor && next) firstNodeCursor = next;
    if (!next) break;
    nodeCursor = next;
  }

  const seenWorkspaces: string[] = [];
  let wsCursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = await callOk(this, "list_workspaces", {
      limit: 1,
      ...(wsCursor ? { cursor: wsCursor } : {}),
    });
    const list = (res.structuredContent?.workspaces as Array<{ id: string }> | undefined) ?? [];
    for (const w of list) seenWorkspaces.push(w.id);
    const next = res.structuredContent?.nextCursor as string | undefined;
    if (!next) break;
    wsCursor = next;
  }

  this.data.pagSeenNodes = seenNodes;
  this.data.pagFirstNodeCursor = firstNodeCursor;
  this.data.pagSeenWorkspaces = seenWorkspaces;
});

Then(
  "todos os itens são percorridos sem duplicação nem perda e cursores inválidos ou de outro filtro são rejeitados",
  async function (this: PaprikaWorld) {
    const expectedNodes = this.data.pagRectIds as string[];
    const seenNodes = this.data.pagSeenNodes as string[];
    assert.equal(seenNodes.length, expectedNodes.length, `find_nodes paginado retornou ${seenNodes.length}, esperado ${expectedNodes.length}`);
    assert.equal(new Set(seenNodes).size, expectedNodes.length, `find_nodes paginado trouxe duplicatas: ${JSON.stringify(seenNodes)}`);
    assert.deepEqual([...seenNodes].sort(), [...expectedNodes].sort());

    const seenWorkspaces = this.data.pagSeenWorkspaces as string[];
    assert.equal(new Set(seenWorkspaces).size, seenWorkspaces.length, `list_workspaces paginado trouxe duplicatas: ${JSON.stringify(seenWorkspaces)}`);
    for (const id of this.data.pagWorkspaceIds as string[]) {
      assert.ok(seenWorkspaces.includes(id), `workspace "${id}" não apareceu na paginação de list_workspaces`);
    }

    // Cursor malformado deve falhar.
    const badCursor = await callRaw(this, "find_nodes", {
      within: "bdd-pg-frame",
      type: "rect",
      cursor: "cursor-invalido-nao-base64",
    });
    assert.equal(badCursor.isError, true, "cursor malformado deveria ser rejeitado");

    // Reusar cursor em consulta com filtro diferente deve falhar (query fingerprint mismatch).
    const firstCursor = this.data.pagFirstNodeCursor as string | undefined;
    assert.ok(firstCursor, "esperava nextCursor na primeira página de find_nodes");
    const mismatchCursor = await callRaw(this, "find_nodes", {
      within: "bdd-pg-frame",
      type: "frame",
      cursor: firstCursor,
    });
    assert.equal(mismatchCursor.isError, true, "reuso de cursor em outro filtro deveria ser rejeitado");
  },
);

When(/^o agente consulta server\/discover e as extensões MCP 2026-07-28 via HTTP$/, async function (this: PaprikaWorld) {
  const discover = await rpc2026(this, "server/discover");
  const skillsList = await rpc2026(this, "skills/list");
  const skills = (skillsList.body.result?.skills as Array<{ uri: string; resources?: Array<{ digest?: string }> }> | undefined) ?? [];
  const firstUri = skills[0]?.uri ?? "";

  const skillGet = firstUri ? await rpc2026(this, "skills/get", { uri: firstUri }, { "Mcp-Name": firstUri }) : null;
  const skillRead = firstUri ? await rpc2026(this, "resources/read", { uri: firstUri }, { "Mcp-Name": firstUri }) : null;
  const dirUri = "skill://paprika/design-workflow";
  const dirRead = await rpc2026(this, "resources/directory/read", { uri: dirUri }, { "Mcp-Name": dirUri });

  const wsId = ((await this.doc()) as unknown as { id: string }).id;
  const dsUri = `paprika://workspace/${wsId}/design-system`;
  const dsRead = await rpc2026(this, "resources/read", { uri: dsUri }, { "Mcp-Name": dsUri });

  const eventsList = await rpc2026(this, "events/list");
  const bootPoll = await rpc2026(
    this,
    "events/poll",
    { name: "document.changed", cursor: null },
    { "Mcp-Name": "document.changed" },
  );
  const bootCursor = String(bootPoll.body.result?.cursor ?? "");

  // Gera um evento real de documento para confirmar entrega incremental no poll.
  await callOk(this, "create_nodes", {
    place: "free",
    nodes: [{ type: "rect", id: "bdd-ev-rect", name: "Evento 2026", width: 40, height: 40, fill: "#ec4899" }],
  });
  const nextPoll = await rpc2026(
    this,
    "events/poll",
    { name: "document.changed", cursor: bootCursor, maxEvents: 10 },
    { "Mcp-Name": "document.changed" },
  );

  const tasksNoCap = await rpc2026(this, "tasks/get", { taskId: "task_inexistente" }, { "Mcp-Name": "task_inexistente" });
  const tasksWithCap = await rpc2026(
    this,
    "tasks/get",
    { taskId: "task_inexistente" },
    { "Mcp-Name": "task_inexistente" },
    { extensions: { "io.modelcontextprotocol/tasks": {} } },
  );

  this.data.ext2026 = {
    discover,
    skillsList,
    skillGet,
    skillRead,
    dirRead,
    dsRead,
    eventsList,
    bootPoll,
    nextPoll,
    tasksNoCap,
    tasksWithCap,
  };
});

Then(
  /^skills, resources, events\/poll e validação de capability de tasks respondem conforme o protocolo 2026-07-28$/,
  async function (this: PaprikaWorld) {
    const ext = this.data.ext2026 as {
      discover: RpcResponse;
      skillsList: RpcResponse;
      skillGet: RpcResponse | null;
      skillRead: RpcResponse | null;
      dirRead: RpcResponse;
      dsRead: RpcResponse;
      eventsList: RpcResponse;
      bootPoll: RpcResponse;
      nextPoll: RpcResponse;
      tasksNoCap: RpcResponse;
      tasksWithCap: RpcResponse;
    };

    assert.equal(ext.discover.status, 200);
    const caps = ext.discover.body.result?.capabilities as { extensions?: Record<string, unknown> } | undefined;
    const extensions = new Map(Object.entries(caps?.extensions ?? {}));
    assert.ok(extensions.has("io.modelcontextprotocol/skills"), "server/discover sem extensão skills");
    assert.ok(extensions.has("io.modelcontextprotocol/events"), "server/discover sem extensão events");
    assert.ok(extensions.has("io.modelcontextprotocol/tasks"), "server/discover sem extensão tasks");

    // Skills & resources
    assert.equal(ext.skillsList.status, 200);
    const skills = ext.skillsList.body.result?.skills as Array<{ uri: string; resources?: Array<{ digest?: string }> }>;
    assert.equal(skills.length, 6, `esperava 6 skills embarcadas, recebi ${skills.length}`);
    assert.ok(skills[0]!.uri.startsWith("skill://paprika/") && skills[0]!.uri.endsWith("/SKILL.md"));
    assert.match(skills[0]!.resources?.[0]?.digest ?? "", /^sha256:[0-9a-f]{64}$/);

    assert.equal(ext.skillGet?.status, 200);
    assert.equal(ext.skillRead?.status, 200);
    const skillContents = ext.skillRead?.body.result?.contents as Array<{ text?: string }>;
    assert.ok((skillContents[0]?.text ?? "").includes("---"), "conteúdo do SKILL.md sem frontmatter");

    assert.equal(ext.dirRead.status, 200);
    const dirResources = ext.dirRead.body.result?.resources as Array<{ uri: string }>;
    assert.ok(dirResources.some((r) => r.uri.endsWith("/SKILL.md")), "resources/directory/read não listou SKILL.md");

    assert.equal(ext.dsRead.status, 200);
    const dsContents = ext.dsRead.body.result?.contents as Array<{ text?: string }>;
    const dsParsed = JSON.parse(dsContents[0]?.text ?? "{}") as Record<string, unknown>;
    assert.ok(Object.hasOwn(dsParsed, "tokens"), "resource design-system sem campo tokens");

    // Events
    assert.equal(ext.eventsList.status, 200);
    const eventNames = ((ext.eventsList.body.result?.events as Array<{ name: string }>) ?? []).map((e) => e.name).sort();
    assert.deepEqual(eventNames, [
      "chat.message",
      "document.changed",
      "library.published",
      "pin.activity",
      "workspace.op",
    ]);

    assert.equal(ext.bootPoll.status, 200);
    assert.equal(ext.bootPoll.body.result?.resultType, "complete");
    assert.ok(typeof ext.bootPoll.body.result?.cursor === "string" && (ext.bootPoll.body.result.cursor as string).length > 0);

    assert.equal(ext.nextPoll.status, 200);
    const delivered = (ext.nextPoll.body.result?.events as Array<{ name?: string }>) ?? [];
    assert.ok(delivered.length >= 1, `events/poll não entregou document.changed: ${JSON.stringify(ext.nextPoll.body)}`);
    assert.equal(delivered[0]?.name, "document.changed");

    // Tasks capability gate
    assert.equal(ext.tasksNoCap.body.error?.code, -32021, `tasks/get sem capability deveria falhar -32021: ${JSON.stringify(ext.tasksNoCap.body)}`);
    assert.equal(ext.tasksWithCap.body.error?.code, -32602, `tasks/get com capability e ID desconhecido deveria falhar -32602: ${JSON.stringify(ext.tasksWithCap.body)}`);
  },
);

// ---------------------------------------------------------------- Cenário 4: sql_query somente leitura

Given("que o documento possui tokens, páginas, nós e um segundo workspace isolado", async function (this: PaprikaWorld) {
  await callOk(this, "set_tokens", { tokens: { "sql.brand": "#ff3300", "sql.gap": 12 } });
  await callOk(this, "set_tokens", { mode: "dark", tokens: { "sql.brand": "#0f172a" } });
  await callOk(this, "create_page", { name: "Página SQL" });
  await callOk(this, "create_nodes", {
    nodes: [
      { type: "frame", id: "bdd-sql-card", name: "SQL Card", x: 900, y: 60, width: 200, height: 100, fill: "$sql.brand" },
      { type: "text", id: "bdd-sql-title", name: "SQL Title", x: 920, y: 80, text: "Relatório SQL" },
    ],
  });

  const secretWs = await callOk(this, "create_workspace", { name: "Workspace Secreto SQL" });
  const secretWsId = (secretWs.structuredContent?.workspace as { id?: string } | undefined)?.id;
  assert.ok(secretWsId, "create_workspace não retornou id");
  await callOk(this, "create_nodes", {
    workspaceId: secretWsId,
    nodes: [{ type: "text", id: "bdd-sql-secret", name: "SegredoOutroWS", text: "Confidencial" }],
  });
});

When("o agente executa consultas SELECT com e sem limit via sql_query", async function (this: PaprikaWorld) {
  const nodesRes = await callOk(this, "sql_query", {
    query: "SELECT id, type, name FROM nodes WHERE id IN ('bdd-sql-card', 'bdd-sql-title', 'bdd-sql-secret') ORDER BY id",
  });
  const limitedRes = await callOk(this, "sql_query", {
    query: "SELECT id FROM nodes WHERE id IN ('bdd-sql-card', 'bdd-sql-title') ORDER BY id",
    limit: 1,
  });
  const tokensRes = await callOk(this, "sql_query", {
    query: "SELECT name, mode, value FROM tokens WHERE name = 'sql.brand' ORDER BY mode",
  });
  const pagesRes = await callOk(this, "sql_query", {
    query: "SELECT name FROM pages ORDER BY ord",
  });

  const internalErrors: boolean[] = [];
  for (const table of ["documents", "meta", "owner_auth", "agent_tokens"]) {
    const res = await callRaw(this, "sql_query", { query: `SELECT * FROM ${table}` });
    internalErrors.push(Boolean(res.isError));
  }

  this.data.sqlReads = { nodesRes, limitedRes, tokensRes, pagesRes, internalErrors };
});

Then(
  "sql_query retorna linhas estruturadas do workspace ativo respeitando truncamento e sem vazar outros workspaces nem tabelas internas",
  async function (this: PaprikaWorld) {
    const reads = this.data.sqlReads as {
      nodesRes: RawToolResult;
      limitedRes: RawToolResult;
      tokensRes: RawToolResult;
      pagesRes: RawToolResult;
      internalErrors: boolean[];
    };

    const nodesSc = reads.nodesRes.structuredContent as {
      columns: string[];
      rows: unknown[][];
      rowCount: number;
      truncated: boolean;
    };
    assert.deepEqual(nodesSc.columns, ["id", "type", "name"]);
    assert.deepEqual(nodesSc.rows, [
      ["bdd-sql-card", "frame", "SQL Card"],
      ["bdd-sql-title", "text", "SQL Title"],
    ]);
    assert.equal(nodesSc.rowCount, 2);
    assert.equal(nodesSc.truncated, false);

    const limSc = reads.limitedRes.structuredContent as { rowCount: number; truncated: boolean; rows: unknown[][] };
    assert.equal(limSc.rowCount, 1);
    assert.equal(limSc.truncated, true);
    assert.deepEqual(limSc.rows, [["bdd-sql-card"]]);

    const tokSc = reads.tokensRes.structuredContent as { rows: unknown[][] };
    assert.deepEqual(tokSc.rows, [
      ["sql.brand", "", "#ff3300"],
      ["sql.brand", "dark", "#0f172a"],
    ]);

    const pageSc = reads.pagesRes.structuredContent as { rows: unknown[][] };
    assert.ok(pageSc.rows.length >= 2, `esperava >= 2 páginas na tabela pages: ${JSON.stringify(pageSc.rows)}`);

    assert.ok(
      reads.internalErrors.every((failed) => failed === true),
      `tabelas internas do SQLite persistente não podem ser acessíveis via sql_query: ${JSON.stringify(reads.internalErrors)}`,
    );
  },
);

When("o agente tenta executar comandos SQL de escrita e PRAGMA destrutivo via sql_query", async function (this: PaprikaWorld) {
  this.data.sqlVersionBefore = await this.session!.external.version();
  const statements = [
    "INSERT INTO nodes(id, type, name, visible, component, children_count, json) VALUES('x','rect','x',1,0,0,'{}')",
    "UPDATE nodes SET name = 'hacked' WHERE id = 'bdd-sql-card'",
    "DELETE FROM nodes WHERE id = 'bdd-sql-card'",
    "DROP TABLE nodes",
    "PRAGMA user_version = 42",
  ];

  const results: Array<{ sql: string; isError: boolean; text: string }> = [];
  for (const sql of statements) {
    const res = await callRaw(this, "sql_query", { query: sql });
    results.push({ sql, isError: Boolean(res.isError), text: textOf(res) });
  }
  this.data.sqlWriteAttempts = results;
});

Then("todas as mutações SQL são recusadas mantendo o documento intacto", async function (this: PaprikaWorld) {
  const attempts = this.data.sqlWriteAttempts as Array<{ sql: string; isError: boolean; text: string }>;
  for (const item of attempts) {
    assert.equal(item.isError, true, `comando SQL "${item.sql}" deveria ter sido recusado, mas retornou: ${item.text}`);
  }

  const versionAfter = await this.session!.external.version();
  assert.equal(versionAfter, this.data.sqlVersionBefore, "tentativas SQL não podem alterar a versão do documento");
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(doc.nodes["bdd-sql-card"]?.name, "SQL Card", "nó bdd-sql-card foi alterado indevidamente");
});

// ---------------------------------------------------------------- Cenário 5: create_nodes pageId + get_nodes resolve

Given("que existem duas páginas no documento e tokens com valores distintos para o modo dark", async function (this: PaprikaWorld) {
  await callOk(this, "set_tokens", {
    tokens: {
      "res.bg": "#ffffff",
      "res.fg": "#111827",
      "res.rad": 12,
      "res.fs": 18,
      "res.gap": 16,
    },
  });
  await callOk(this, "set_tokens", {
    mode: "dark",
    tokens: {
      "res.bg": "#0f172a",
      "res.fg": "#f8fafc",
    },
  });

  // No documento demo (sem páginas iniciais), create_page embrulha os nós raiz na Página 1 e cria a Página 2.
  const p2Res = await callOk(this, "create_page", { name: "Página Alvo V23" });
  const page2Id = String(p2Res.structuredContent?.page ?? "");
  assert.ok(page2Id.length > 0, "create_page não retornou ID da segunda página");

  const doc = (await this.doc()) as unknown as { rootIds: string[]; nodes: Record<string, Record<string, unknown>> };
  const pageIds = doc.rootIds.filter((id) => doc.nodes[id]?.type === "page");
  assert.ok(pageIds.length >= 2, `esperava ao menos 2 páginas, encontrei ${JSON.stringify(pageIds)}`);
  this.data.resPage1Id = pageIds[0]!;
  this.data.resPage2Id = page2Id;
});

When("o agente cria nós diretamente na segunda página via pageId sem trocar a página ativa", async function (this: PaprikaWorld) {
  const page1Id = this.data.resPage1Id as string;
  const page2Id = this.data.resPage2Id as string;

  // Criação na Página 2 via pageId explícito (sem trocar a página ativa).
  await callOk(this, "create_nodes", {
    pageId: page2Id,
    nodes: [
      {
        type: "frame",
        id: "bdd-res-light-frame",
        name: "Light Frame",
        x: 40,
        y: 40,
        width: 240,
        height: 120,
        fill: "$res.bg",
        radius: "$res.rad",
        layout: { mode: "column", gap: "$res.gap" },
        children: [
          { type: "text", id: "bdd-res-light-text", name: "Light Text", text: "Claro", color: "$res.fg", fontSize: "$res.fs" },
        ],
      },
      {
        type: "frame",
        id: "bdd-res-dark-frame",
        name: "Dark Frame",
        mode: "dark",
        x: 320,
        y: 40,
        width: 240,
        height: 120,
        fill: "$res.bg",
        children: [
          { type: "text", id: "bdd-res-dark-text", name: "Dark Text", text: "Escuro", color: "$res.fg", fontSize: "$res.fs" },
        ],
      },
    ],
  });

  // Criação omitindo parentId e pageId deve continuar indo para a página padrão (Página 1).
  await callOk(this, "create_nodes", {
    nodes: [{ type: "rect", id: "bdd-res-default-p1", name: "Default P1", x: 900, y: 80, width: 40, height: 40, fill: "#22c55e" }],
  });

  // Combinações inválidas: parentId + pageId simultâneos e pageId apontando para não-página.
  const bothErr = await callRaw(this, "create_nodes", {
    parentId: page1Id,
    pageId: page2Id,
    nodes: [{ type: "rect", id: "bdd-res-both", width: 20, height: 20 }],
  });
  const nonPageErr = await callRaw(this, "create_nodes", {
    pageId: "bdd-res-light-frame",
    nodes: [{ type: "rect", id: "bdd-res-nonpage", width: 20, height: 20 }],
  });

  this.data.pageIdInvalidResults = { bothErr, nonPageErr };
});

Then("os nós ficam na segunda página e combinações inválidas de pageId são rejeitadas", async function (this: PaprikaWorld) {
  const page1Id = this.data.resPage1Id as string;
  const page2Id = this.data.resPage2Id as string;
  const doc = (await this.doc()) as unknown as { nodes: Record<string, Record<string, unknown>> };

  assert.equal(doc.nodes["bdd-res-light-frame"]?.parentId, page2Id, "bdd-res-light-frame deveria ter parentId igual à Página 2");
  assert.equal(doc.nodes["bdd-res-dark-frame"]?.parentId, page2Id, "bdd-res-dark-frame deveria ter parentId igual à Página 2");
  assert.equal(doc.nodes["bdd-res-default-p1"]?.parentId, page1Id, "create_nodes sem pageId deveria permanecer na Página 1 ativa/padrão");

  // O canvas permanece na página inicial (nó "login" ainda visível no viewport).
  await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 5_000 });

  const invalid = this.data.pageIdInvalidResults as { bothErr: RawToolResult; nonPageErr: RawToolResult };
  assert.equal(invalid.bothErr.isError, true, "passar parentId e pageId juntos deveria falhar");
  assert.equal(invalid.nonPageErr.isError, true, "passar pageId de um nó que não é página deveria falhar");
});

When("o agente consulta os nós via get_nodes sem e com resolve true", async function (this: PaprikaWorld) {
  this.data.getNodesPlain = await callOk(this, "get_nodes", {
    ids: ["bdd-res-light-frame"],
  });
  this.data.getNodesResolved = await callOk(this, "get_nodes", {
    ids: ["bdd-res-light-frame", "bdd-res-light-text", "bdd-res-dark-frame", "bdd-res-dark-text"],
    resolve: true,
  });
});

Then(
  "get_nodes omite resolved por padrão e com resolve true retorna os estilos computados respeitando o modo dark",
  async function (this: PaprikaWorld) {
    const plainNodes = (this.data.getNodesPlain as RawToolResult).structuredContent?.nodes as Array<Record<string, unknown>>;
    assert.equal(plainNodes.length, 1);
    assert.equal(Object.hasOwn(plainNodes[0]!, "resolved"), false, "get_nodes sem resolve não deve incluir resolved");

    const resolvedNodes = (this.data.getNodesResolved as RawToolResult).structuredContent?.nodes as Array<{
      id: string;
      resolved?: Record<string, unknown>;
    }>;
    assert.equal(resolvedNodes.length, 4);

    const byId = new Map(resolvedNodes.map((n) => [n.id, n.resolved]));
    const lightFrame = byId.get("bdd-res-light-frame");
    const lightText = byId.get("bdd-res-light-text");
    const darkFrame = byId.get("bdd-res-dark-frame");
    const darkText = byId.get("bdd-res-dark-text");

    assert.equal(lightFrame?.fill, "#ffffff");
    assert.equal(lightFrame?.radius, 12);
    assert.equal((lightFrame?.layout as { gap?: number } | undefined)?.gap, 16);

    assert.equal(lightText?.color, "#111827");
    assert.equal(lightText?.fontSize, 18);

    assert.equal(darkFrame?.mode, "dark");
    assert.equal(darkFrame?.fill, "#0f172a");

    assert.equal(darkText?.mode, "dark");
    assert.equal(darkText?.color, "#f8fafc");
    assert.equal(darkText?.fontSize, 18);
  },
);

// ---------------------------------------------------------------- Cenário 6: Capas live e exportadas

Given("que existe um frame dedicado para capa do workspace", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { id: string };
  this.data.coverWsId = doc.id;
  await callOk(this, "create_nodes", {
    place: "free",
    nodes: [
      {
        type: "frame",
        id: "bdd-cover-hero",
        name: "Capa Live Hero",
        width: 240,
        height: 120,
        fill: "#dc2626",
        children: [
          { type: "rect", id: "bdd-cover-accent", x: 20, y: 20, width: 80, height: 80, fill: "#fef08a" },
        ],
      },
    ],
  });
});

When("o agente configura a capa do workspace em modo live via manage_workspace e edita o frame", async function (this: PaprikaWorld) {
  const wsId = this.data.coverWsId as string;

  const setRes = await callOk(this, "manage_workspace", {
    action: "set_cover",
    id: wsId,
    rootId: "bdd-cover-hero",
    fit: "contain",
    background: "#f4f4f5",
    live: true,
  });
  this.data.liveSetRes = setRes.structuredContent;

  const cover1 = await fetchCoverPng(this, wsId);
  this.data.cover1 = cover1;

  // Edita a cor do frame para disparar a atualização debounced (750ms) da capa live.
  await callOk(this, "update_nodes", {
    updates: [
      { id: "bdd-cover-hero", props: { fill: "#16a34a" } },
      { id: "bdd-cover-accent", props: { fill: "#1d4ed8" } },
    ],
  });

  const cover2 = await pollUntil(
    async () => {
      const current = await fetchCoverPng(this, wsId);
      if (current.status === 200 && current.bytes.length > 0 && !current.bytes.equals(cover1.bytes)) {
        return current;
      }
      return null;
    },
    10_000,
    200,
    "capa live não foi atualizada automaticamente após editar o frame",
  );
  this.data.cover2 = cover2;
});

Then("a capa inicial é servida como PNG e atualiza automaticamente após a edição do frame", async function (this: PaprikaWorld) {
  const liveSet = this.data.liveSetRes as { live?: boolean } | undefined;
  assert.equal(liveSet?.live, true, `manage_workspace set_cover deveria retornar live=true: ${JSON.stringify(liveSet)}`);

  const cover1 = this.data.cover1 as { status: number; contentType: string; bytes: Buffer };
  const cover2 = this.data.cover2 as { status: number; contentType: string; bytes: Buffer };

  assert.equal(cover1.status, 200);
  assert.ok(cover1.contentType.includes("image/png"), `content-type inesperado na capa 1: ${cover1.contentType}`);
  assert.ok(cover1.bytes.length > 8 && cover1.bytes[0] === 0x89 && cover1.bytes[1] === 0x50, "capa 1 não é PNG válido");

  assert.equal(cover2.status, 200);
  assert.ok(cover2.contentType.includes("image/png"), `content-type inesperado na capa 2: ${cover2.contentType}`);
  assert.equal(cover2.bytes.equals(cover1.bytes), false, "capa live deveria mudar após editar o frame");
});

When("o workspace com capa é exportado e reimportado como um novo workspace", async function (this: PaprikaWorld) {
  const wsId = this.data.coverWsId as string;
  const rawRes = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(wsId)}/raw`);
  assert.equal(rawRes.status, 200, `GET /api/workspaces/${wsId}/raw falhou com status ${rawRes.status}`);
  const exported = (await rawRes.json()) as Record<string, unknown>;
  this.data.exportedCoverUrl = exported.cover;

  const impRes = await callOk(this, "import_document", {
    document: exported,
    name: "Workspace Capa Importada BDD",
  });
  const importedId = (impRes.structuredContent?.workspace as { id?: string } | undefined)?.id;
  assert.ok(importedId, `import_document não retornou id do workspace: ${JSON.stringify(impRes.structuredContent)}`);
  this.data.importedCoverWsId = importedId;
  this.data.importedCover = await fetchCoverPng(this, importedId);
});

Then(
  "o novo workspace preserva a mesma capa PNG e combinações inválidas ou limpeza de capa funcionam como esperado",
  async function (this: PaprikaWorld) {
    const cover2 = this.data.cover2 as { bytes: Buffer };
    const exportedCoverUrl = this.data.exportedCoverUrl as string | undefined;
    assert.ok(
      typeof exportedCoverUrl === "string" && exportedCoverUrl.startsWith("data:image/png;base64,"),
      "JSON exportado deveria incluir cover como data:image/png;base64,...",
    );

    const importedCover = this.data.importedCover as { status: number; contentType: string; bytes: Buffer };
    assert.equal(importedCover.status, 200, "workspace reimportado deveria expor a capa preservada");
    assert.ok(importedCover.contentType.includes("image/png"));
    assert.equal(
      importedCover.bytes.equals(cover2.bytes),
      true,
      "bytes PNG da capa reimportada divergem da capa exportada",
    );

    // Combinações inválidas devem ser recusadas.
    const wsId = this.data.coverWsId as string;
    const liveClear = await callRaw(this, "manage_workspace", {
      action: "set_cover",
      id: wsId,
      live: true,
      clear: true,
    });
    assert.equal(liveClear.isError, true, "live + clear deveria falhar");

    const liveImage = await callRaw(this, "manage_workspace", {
      action: "set_cover",
      id: wsId,
      live: true,
      image: TINY_PNG_BASE64,
    });
    assert.equal(liveImage.isError, true, "live + image deveria falhar");

    // Limpeza desativa o modo live e remove a capa servida por HTTP.
    const cleared = await callOk(this, "manage_workspace", {
      action: "set_cover",
      id: wsId,
      clear: true,
    });
    assert.equal(cleared.structuredContent?.live, false, "clear deveria desativar live=false");

    const afterClear = await fetchCoverPng(this, wsId);
    assert.equal(afterClear.status, 404, `capa limpa deveria retornar 404, retornou ${afterClear.status}`);
  },
);
