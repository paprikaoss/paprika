// Steps BDD de Componentes, Design System e Bibliotecas (RF-03).
// Spec: qa/features/componentes-design-system.feature.
// Contratos: server/contract/mcp.json, server/internal/server/http.go (409 loadedBy),
// apps/web/src/components/frontends/design-system/* e pages-panel/*.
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
  assert.ok(!res.isError, `${tool} falhou: ${toolText(res)}`);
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
            name: "Rótulo",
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
  const copyLabelId = payload.copies?.[world.data.dsCompLabelId as string];
  assert.ok(copyLabelId, `create_instance não retornou cópia do rótulo: ${JSON.stringify(payload)}`);
  world.data.dsInstId = instId;
  world.data.dsInstLabelId = copyLabelId;
  await waitForVisibleNode(world, instId);
}

// ---------------------------------------------------------------- Cenários 1 e 2: Componentes, instâncias, overrides e detach

When(
  "o agente cria o componente {string} com texto {string} e fill {string}",
  async function (this: PaprikaWorld, name: string, text: string, fill: string) {
    await createMasterComponent(this, name, text, fill);
  },
);

When(
  "o agente instancia o componente {string} como {string}",
  async function (this: PaprikaWorld, _componentName: string, instanceName: string) {
    await instantiateMasterComponent(this, instanceName);
  },
);

Given(
  "que existem o componente {string} com texto {string} e fill {string} e a instância {string}",
  async function (this: PaprikaWorld, name: string, text: string, fill: string, instanceName: string) {
    await createMasterComponent(this, name, text, fill);
    await instantiateMasterComponent(this, instanceName);
  },
);

Then(
  "a instância {string} aparece no canvas vinculada ao componente {string}",
  async function (this: PaprikaWorld, instanceName: string, _componentName: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await waitForVisibleNode(this, instId);
    await waitForVisibleNode(this, copyLabelId);
    const inst = await nodeById(this, instId);
    assert.equal(inst.instanceOf, this.data.dsCompId, `instância "${instanceName}" não vinculada ao mestre`);
    assert.equal(inst.name, instanceName);
  },
);

When(
  "o agente altera o fill do componente mestre para {string} e o texto para {string}",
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
  "a instância {string} recebe o fill {string} e o texto {string}",
  async function (this: PaprikaWorld, _instanceName: string, fill: string, text: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(String(inst.fill).toLowerCase(), fill.toLowerCase(), "fill não propagou para a instância");
      assert.equal(copy.text, text, "texto não propagou para o filho da instância");
      const domText = await this.page.locator(`[data-paprika-id="${copyLabelId}"]`).textContent();
      assert.ok(domText?.includes(text), `DOM do filho da instância mostra "${domText}", esperado "${text}"`);
    });
  },
);

When(
  "o agente sobrescreve o texto do filho da instância para {string} e a cor para {string}",
  async function (this: PaprikaWorld, text: string, color: string) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsInstLabelId as string, props: { text, color } }],
    });
  },
);

When(
  "o agente altera o texto do componente mestre para {string} e o tamanho da fonte para {int}",
  async function (this: PaprikaWorld, text: string, fontSize: number) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsCompLabelId as string, props: { text, fontSize } }],
    });
  },
);

Then(
  "o filho da instância preserva o texto {string} e a cor {string} e herda fontSize {int}",
  async function (this: PaprikaWorld, text: string, color: string, fontSize: number) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    const sourceLabelId = this.data.dsCompLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(copy.text, text, "override de texto não foi preservado");
      assert.equal(String(copy.color).toLowerCase(), color.toLowerCase(), "override de cor não foi preservado");
      assert.equal(copy.fontSize, fontSize, "propriedade não sobrescrita (fontSize) deveria propagar do mestre");
      assert.deepEqual(inst.overrides?.[sourceLabelId], { text, color });
      const domText = await this.page.locator(`[data-paprika-id="${copyLabelId}"]`).textContent();
      assert.ok(domText?.includes(text), `DOM deveria exibir override "${text}", mostrou "${domText}"`);
    });
  },
);

When(
  "o agente executa detach na instância {string}",
  async function (this: PaprikaWorld, _instanceName: string) {
    const instId = this.data.dsInstId as string;
    const res = await callOk(this, "detach", { target: "instances", ids: [instId] });
    const out = toolJson<{ detached?: string[] }>(res);
    assert.ok(out.detached?.includes(instId), `detach não retornou "${instId}": ${JSON.stringify(out)}`);
  },
);

When(
  "o agente altera o fill do componente mestre para {string}",
  async function (this: PaprikaWorld, fill: string) {
    await callOk(this, "update_nodes", {
      updates: [{ id: this.data.dsCompId as string, props: { fill } }],
    });
  },
);

Then(
  "a instância desvinculada vira frame independente e não recebe o fill {string}",
  async function (this: PaprikaWorld, forbiddenFill: string) {
    const instId = this.data.dsInstId as string;
    const copyLabelId = this.data.dsInstLabelId as string;
    await pollUntil(async () => {
      const inst = await nodeById(this, instId);
      const copy = await nodeById(this, copyLabelId);
      assert.equal(inst.type, "frame", "instância desvinculada deveria permanecer frame");
      assert.equal(inst.instanceOf, undefined, "instância desvinculada ainda tem instanceOf");
      assert.equal(copy.sourceId, undefined, "filho desvinculado ainda tem sourceId");
      assert.notEqual(
        String(inst.fill).toLowerCase(),
        forbiddenFill.toLowerCase(),
        `frame independente recebeu alteração do antigo mestre (${forbiddenFill})`,
      );
    });
  },
);

// ---------------------------------------------------------------- Cenários 3 e 4: Página fixa Design system e regras pela UI

Given(
  "que o agente configurou o token de cor {string} com {string} e a regra {string} no design system",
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
          text: "Cores de interface devem usar tokens oficiais do design system.",
          check: { kind: "token-only", props: ["fill", "color"] },
        },
      ],
    });
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    this.data.dsNodeCountBefore = Object.keys(doc.nodes ?? {}).length;
  },
);

When(
  'eu abro a página fixa "Design system" no painel de páginas',
  async function (this: PaprikaWorld) {
    const entry = this.page.getByTestId("design-system-entry");
    await entry.waitFor({ state: "visible", timeout: 15_000 });
    await entry.locator("button").first().click();
    await this.page.getByTestId("design-system-page").waitFor({ state: "visible", timeout: 15_000 });
  },
);

Then(
  'a entrada "Design system" não pode ser renomeada nem excluída',
  async function (this: PaprikaWorld) {
    const entry = this.page.getByTestId("design-system-entry");
    await entry.waitFor({ state: "visible", timeout: 5_000 });

    // Não possui data-page-id (fora da lista de páginas reordenáveis/editáveis) nem botão de excluir.
    assert.equal(await entry.getAttribute("data-page-id"), null, "Design system não deve ter data-page-id");
    assert.equal(await entry.locator("[data-page-delete]").count(), 0, "Design system não deve oferecer botão de exclusão");

    // Duplo clique não abre input de renome.
    await entry.locator("button").first().dblclick();
    assert.equal(await entry.locator("input").count(), 0, "duplo clique em Design system não deve abrir renome");

    // Menu de contexto de página não abre para a entrada fixa.
    await entry.locator("button").first().click({ button: "right" });
    assert.equal(
      await this.page.getByRole("menu", { name: "Ações da página" }).count(),
      0,
      "clique direito em Design system não deve abrir menu de página",
    );
  },
);

Then(
  'a página "Design system" exibe o token {string} e a regra {string} sem criar nós no documento',
  async function (this: PaprikaWorld, tokenName: string, ruleId: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      assert.equal(await pageView.locator(`[data-token="${tokenName}"]`).isVisible(), true, `token "${tokenName}" não visível`);
      assert.equal(await pageView.locator(`[data-rule="${ruleId}"]`).isVisible(), true, `regra "${ruleId}" não visível`);
    });
    const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
    const countAfter = Object.keys(doc.nodes ?? {}).length;
    assert.equal(
      countAfter,
      this.data.dsNodeCountBefore,
      `abrir Design system não deveria criar nós (antes=${this.data.dsNodeCountBefore}, depois=${countAfter})`,
    );
  },
);

When(
  "eu crio e salvo uma regra pela interface com o texto {string} e checagem token-only",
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
  'a regra {string} aparece listada na página "Design system" com checagem token-only',
  async function (this: PaprikaWorld, ruleText: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const row = pageView.locator("[data-rule]").filter({ hasText: ruleText }).first();
      assert.equal(await row.isVisible(), true, `regra "${ruleText}" não apareceu na página Design system`);
      const content = (await row.textContent()) ?? "";
      assert.ok(content.includes("token-only"), `regra listada sem badge token-only: ${content}`);
    });
  },
);

Then(
  "a regra {string} persiste no documento e é retornada por get_design_system",
  async function (this: PaprikaWorld, ruleText: string) {
    await pollUntil(async () => {
      const doc = (await this.doc()) as unknown as {
        designSystem?: { rules?: Array<{ id: string; text: string; check?: { kind: string } }> };
      };
      const inDoc = doc.designSystem?.rules?.find((r) => r.text === ruleText);
      assert.ok(inDoc, `regra "${ruleText}" não persistiu em doc.designSystem.rules`);
      assert.equal(inDoc.check?.kind, "token-only");
    });

    const dsRes = await callOk(this, "get_design_system", { include: ["rules"] });
    const ds = toolJson<{ rules?: Array<{ id: string; text: string; source?: string; check?: { kind: string } }> }>(dsRes);
    const inApi = ds.rules?.find((r) => r.text === ruleText);
    assert.ok(inApi, `get_design_system não retornou a regra "${ruleText}": ${JSON.stringify(ds.rules)}`);
    assert.equal(inApi.source, "local");
    assert.equal(inApi.check?.kind, "token-only");
  },
);

// ---------------------------------------------------------------- Cenários 5 e 6: Tokens via MCP (propose_tokens e set_tokens)

When(
  "o agente chama propose_tokens para CSS, Tailwind e JSON DTCG",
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
  "propose_tokens devolve propostas válidas para os 3 formatos sem alterar o documento",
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
      "propose_tokens não deve gravar no documento",
    );
  },
);

When(
  "o agente chama propose_tokens com caminhos de filesystem {string} e {string}",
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
  "propose_tokens recusa os caminhos de filesystem com erro",
  async function (this: PaprikaWorld) {
    const refusals = this.data.proposeRefusals as ToolResult[];
    assert.ok(refusals.length >= 2);
    for (const res of refusals) {
      assert.equal(res.isError, true, `propose_tokens deveria recusar caminho: ${toolText(res)}`);
      assert.ok(
        toolText(res).toLowerCase().includes("not a path"),
        `erro de caminho inesperado: ${toolText(res)}`,
      );
    }
  },
);

When(
  "o agente define o token de cor {string} como {string} na coleção {string} com modo {string} {string}",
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
  "o agente cria um retângulo usando o token {string} no fill",
  async function (this: PaprikaWorld, tokenRef: string) {
    const id = "bdd-ds-token-rect";
    this.data.tokenRectId = id;
    await callOk(this, "create_nodes", {
      nodes: [
        {
          type: "rect",
          id,
          name: "Retângulo com Token",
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
  "get_design_system retorna o token {string} com valor {string}, coleção {string} e modo {string} {string}",
  async function (this: PaprikaWorld, name: string, value: string, collection: string, mode: string, modeValue: string) {
    const res = await callOk(this, "get_design_system", { include: ["tokens"] });
    const out = toolJson<{
      tokens?: Array<{ name: string; value: unknown; type?: string; collection?: string; modes?: Record<string, unknown>; source?: string }>;
    }>(res);
    const tok = out.tokens?.find((t) => t.name === name);
    assert.ok(tok, `token "${name}" não encontrado em get_design_system: ${JSON.stringify(out.tokens)}`);
    assert.equal(tok.value, value);
    assert.equal(tok.type, "color");
    assert.equal(tok.collection, collection);
    assert.equal(tok.modes?.[mode], modeValue);
    assert.equal(tok.source, "local");

    const rect = await nodeById(this, this.data.tokenRectId as string);
    assert.equal(rect.fill, `$${name}`);
  },
);

Then(
  'a página "Design system" exibe o token {string} com a coluna do modo {string}',
  async function (this: PaprikaWorld, name: string, mode: string) {
    const expected = this.data.tokenModeExpected as { value: string; modeValue: string };
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const row = pageView.locator(`[data-token="${name}"]`);
      assert.equal(await row.isVisible(), true, `linha do token "${name}" não visível`);
      assert.equal(await row.getByLabel(expected.value).count(), 1, `swatch base ${expected.value} ausente`);
      assert.equal(await row.getByLabel(expected.modeValue).count(), 1, `swatch do modo ${mode} (${expected.modeValue}) ausente`);
      const table = row.locator("xpath=ancestor::table[1]");
      const header = (await table.locator("thead").textContent()) ?? "";
      assert.ok(header.includes(mode), `cabeçalho da tabela de tokens não exibe coluna "${mode}": "${header}"`);
    });
  },
);

// ---------------------------------------------------------------- Cenário 7: Ciclo completo de biblioteca

Given(
  "que o agente criou e publicou a biblioteca {string} com o componente {string}",
  async function (this: PaprikaWorld, libName: string, compName: string) {
    const created = await callOk(this, "create_library", {
      name: libName,
      description: "Biblioteca criada no cenário BDD de RF-03",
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
          children: [{ type: "text", id: "bddKitBtnLbl", text: "Confirmar", color: "#ffffff" }],
        },
      ],
    });
    const pub = await callOk(this, "publish_library", {
      libraryId: library.id,
      notes: "Versão inicial BDD",
    });
    const pubOut = toolJson<{ version: number; summary?: { added?: Array<{ key: string }> } }>(pub);
    assert.equal(pubOut.version, 1, `publish_library deveria publicar v1, retornou ${pubOut.version}`);
    assert.ok(
      pubOut.summary?.added?.some((a) => a.key === "bddKitBtn"),
      `publish_library não listou bddKitBtn em added: ${JSON.stringify(pubOut.summary)}`,
    );
  },
);

When(
  "o agente busca {string} com search_components",
  async function (this: PaprikaWorld, query: string) {
    const res = await callOk(this, "search_components", { query, includeLocal: false });
    this.data.searchResult = toolJson<{ components?: Array<{ key: string; name: string; libraryId: string }> }>(res);
  },
);

Then(
  "search_components encontra o componente {string} da biblioteca {string}",
  async function (this: PaprikaWorld, compName: string, _libName: string) {
    const out = this.data.searchResult as { components?: Array<{ key: string; name: string; libraryId: string }> };
    const hit = out.components?.find(
      (c) => c.libraryId === this.data.libId && c.key === this.data.libCompKey,
    );
    assert.ok(hit, `componente "${compName}" não encontrado em search_components: ${JSON.stringify(out.components)}`);
    assert.equal(hit.name, compName);
  },
);

When(
  "o agente carrega a biblioteca {string} no workspace {string} e instancia {string}",
  async function (this: PaprikaWorld, _libName: string, wsName: string, _compName: string) {
    const wsRes = await callOk(this, "create_workspace", { name: wsName, page: "Tela" });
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
  "o workspace {string} exibe a instância da biblioteca com cópia somente leitura",
  async function (this: PaprikaWorld, _wsName: string) {
    const wsId = this.data.consumerWsId as string;
    const copyId = this.data.linkedCopyId as string;

    // Cópia vinculada na página Libraries é read-only.
    const outlineRes = await callOk(this, "get_document_outline", { workspaceId: wsId, depth: 0 });
    assert.ok(toolText(outlineRes).includes("Libraries"), "página Libraries ausente no outline do workspace consumidor");

    const refused = await callRaw(this, "update_nodes", {
      workspaceId: wsId,
      updates: [{ id: copyId, props: { width: 20 } }],
    });
    assert.equal(refused.isError, true, "edição direta da cópia vinculada deveria falhar");
    assert.ok(
      toolText(refused).toLowerCase().includes("read-only copy"),
      `erro esperado "read-only copy", recebido: ${toolText(refused)}`,
    );

    // Verifica no browser que a instância selecionada exibe a origem da biblioteca.
    await this.page.goto(`${this.url}/w/${wsId}?node=bddAppBtn`);
    const source = this.page.getByTestId("library-source");
    await pollUntil(async () => {
      const text = (await source.textContent()) ?? "";
      assert.ok(
        text.includes(`De: ${this.data.libName} v1`),
        `origem da biblioteca inesperada: "${text}"`,
      );
    });
  },
);

When(
  "tento excluir a biblioteca {string} enquanto ela está carregada",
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
  "a exclusão da biblioteca é recusada com 409 listando {string} em loadedBy",
  async function (this: PaprikaWorld, wsName: string) {
    assert.equal(
      this.data.deleteLibStatus,
      409,
      `esperava status 409 ao excluir biblioteca carregada, recebi ${this.data.deleteLibStatus}`,
    );
    const body = this.data.deleteLibBody as {
      error?: string;
      loadedBy?: Array<{ id: string; name: string }>;
    };
    assert.ok(Array.isArray(body.loadedBy), `resposta 409 sem array loadedBy: ${JSON.stringify(body)}`);
    const user = body.loadedBy.find(
      (u) => u.id === this.data.consumerWsId && u.name === wsName,
    );
    assert.ok(
      user,
      `loadedBy não lista "${wsName}" (${this.data.consumerWsId}): ${JSON.stringify(body.loadedBy)}`,
    );
  },
);
