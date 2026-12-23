// Steps BDD para Tokens Computados, Cópia entre Workspaces, Tokens Escalados e Frames Responsivos (RF-03).
// Spec: qa/features/tokens-responsivos.feature.
// Contratos reais:
// - PR #723: set_tokens (calc(), color-mix(), fromWorkspaceId, names, overwrite), GET /api/workspaces/:id/tokens, CopyTokensDialog.
// - PR #725: scaleGeometry em instâncias escaladas de componentes com $tokens de tamanho.
// - PR #727: set_tokens type="container"|"breakpoint", responsive rules, containerName, get_bounds e export_code (@container).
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
  assert.ok(!res.isError, `${tool} falhou: ${toolText(res)}`);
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
  assert.ok(id, `create_workspace não retornou id para "${name}": ${JSON.stringify(data)}`);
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
        name: "Painel Responsivo",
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
          { type: "text", id: "respTitle", name: "Título", text: "Painel", fontSize: 28, color: "#111827" },
          { type: "rect", id: "respHero", name: "Principal", width: 200, height: 80, fill: "#c43d27" },
          { type: "rect", id: "respSide", name: "Lateral", width: 120, height: 80, fill: "#1e2336" },
        ],
      },
    ],
  });
  await waitForVisibleNode(world, id);
}

After({ tags: "@responsivo" }, async function (this: PaprikaWorld) {
  const extraIds = Array.isArray(this.data.respExtraWorkspaces)
    ? [...(this.data.respExtraWorkspaces as string[])]
    : [];
  this.data.respExtraWorkspaces = [];
  if (!this.session || extraIds.length === 0) return;

  for (const id of extraIds) {
    try {
      await callRaw(this, "delete_workspace", { id });
    } catch (err) {
      console.error(`[bdd][responsivo] falha ao limpar workspace extra "${id}":`, err);
    }
  }
});

// ---------------------------------------------------------------- Cenário 1: calc() e color-mix() (#723)

When(
  "o agente define tokens computados calc e color-mix com modo {string}",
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
  "o agente cria cartões claro e escuro usando esses tokens computados",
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
          name: "Cartão Claro",
          x: 900,
          y: 80,
          width: 220,
          height: 120,
          fill: "$accent.soft",
          radius: "$space.md",
          layout: { mode: "column", gap: "$space.lg", padding: "$space.md" },
          children: [
            { type: "text", id: "bdd-calc-light-lbl", text: "Claro", fontSize: 16, color: "#111827" },
          ],
        },
        {
          type: "frame",
          id: darkId,
          name: "Cartão Escuro",
          x: 1160,
          y: 80,
          width: 220,
          height: 120,
          mode: "dark",
          fill: "$accent.soft",
          radius: "$space.lg",
          children: [
            { type: "text", id: "bdd-calc-dark-lbl", text: "Escuro", fontSize: 16, color: "#f8fafc" },
          ],
        },
      ],
    });
    await waitForVisibleNode(this, lightId);
    await waitForVisibleNode(this, darkId);
  },
);

Then(
  "get_nodes com resolve retorna os valores computados para os modos claro e escuro",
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

    assert.ok(light?.resolved, `get_nodes não devolveu resolved para ${lightId}`);
    assert.ok(dark?.resolved, `get_nodes não devolveu resolved para ${darkId}`);
    assert.equal(light.resolved.radius, 16, `radius claro esperado 16, obtido ${String(light.resolved.radius)}`);
    assert.equal(light.resolved.fill, "color-mix(in srgb, #e23b2e 25%, #ffffff)");
    assert.equal(dark.resolved.mode, "dark");
    assert.equal(dark.resolved.radius, 24, `radius escuro esperado 24, obtido ${String(dark.resolved.radius)}`);
    assert.equal(dark.resolved.fill, "color-mix(in srgb, #ff6b57 25%, #141827)");
  },
);

Then(
  "os cartões renderizam no canvas com raio, gap e padding resolvidos pelos tokens calc",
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
      assert.equal(lightStyle.borderRadius, "16px", `borderRadius claro: ${lightStyle.borderRadius}`);
      assert.equal(lightStyle.gap, "24px", `gap claro: ${lightStyle.gap}`);
      assert.equal(lightStyle.paddingTop, "16px", `padding claro: ${lightStyle.paddingTop}`);
      assert.equal(darkStyle.borderRadius, "24px", `borderRadius escuro: ${darkStyle.borderRadius}`);
    });
  },
);

Then(
  'a página "Design system" exibe os tokens computados {string} e {string} com o modo {string}',
  async function (this: PaprikaWorld, calcToken: string, colorToken: string, mode: string) {
    const pageView = this.page.getByTestId("design-system-page");
    await pollUntil(async () => {
      const calcRow = pageView.locator(`[data-token="${calcToken}"]`);
      const colorRow = pageView.locator(`[data-token="${colorToken}"]`);
      assert.equal(await calcRow.isVisible(), true, `token "${calcToken}" não visível`);
      assert.equal(await colorRow.isVisible(), true, `token "${colorToken}" não visível`);
      const calcText = (await calcRow.textContent()) ?? "";
      assert.ok(calcText.includes("16"), `linha de "${calcToken}" sem valor resolvido 16: ${calcText}`);
      assert.ok(
        calcText.includes("calc($space.base * 2)"),
        `linha de "${calcToken}" sem expressão calc(): ${calcText}`,
      );
      const header = pageView.locator("th").filter({ hasText: mode }).first();
      assert.equal(await header.isVisible(), true, `coluna do modo "${mode}" não visível`);
      const swatches = colorRow.locator("span[aria-label]");
      assert.ok((await swatches.count()) >= 2, `esperados swatches claro e ${mode} em "${colorToken}"`);
      const lightLabel = (await swatches.nth(0).getAttribute("aria-label")) ?? "";
      const darkLabel = (await swatches.nth(1).getAttribute("aria-label")) ?? "";
      assert.ok(lightLabel.includes("#e23b2e") && lightLabel.includes("#ffffff"), `swatch claro inesperado: ${lightLabel}`);
      assert.ok(darkLabel.includes("#ff6b57") && darkLabel.includes("#141827"), `swatch escuro inesperado: ${darkLabel}`);
    });
  },
);

When(
  "o agente exporta o cartão claro em HTML com variáveis CSS",
  async function (this: PaprikaWorld) {
    const lightId = this.data.calcLightId as string;
    const res = await callOk(this, "export_code", {
      rootId: lightId,
      format: "html",
      cssVariables: true,
    });
    const html = toolText(res);
    assert.ok(html.length > 0, "export HTML com cssVariables veio vazio");
    this.data.calcExportHtml = html;
  },
);

Then(
  "o HTML exportado preserva as expressões CSS calc e color-mix com referências var",
  async function (this: PaprikaWorld) {
    const html = String(this.data.calcExportHtml ?? "");
    assert.ok(
      html.includes("--space\\.md:calc(var(--space\\.base) * 2)"),
      `HTML sem --space.md calc(var(...)): ${html.slice(0, 600)}`,
    );
    assert.ok(
      html.includes("--space\\.lg:calc(var(--space\\.md) + var(--space\\.base))"),
      `HTML sem --space.lg calc(var(...)): ${html.slice(0, 600)}`,
    );
    assert.ok(
      html.includes("--accent\\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))"),
      `HTML sem --accent.soft color-mix(var(...)): ${html.slice(0, 600)}`,
    );
  },
);

// ---------------------------------------------------------------- Cenário 2: rejeição de ciclos e expressões inválidas (#723)

When(
  "o agente tenta registrar tokens com calc cíclico, divisão por zero, unidade inválida e color-mix inválido",
  async function (this: PaprikaWorld) {
    const attempts = [
      {
        label: "ciclo calc()",
        res: await callRaw(this, "set_tokens", {
          type: "length",
          tokens: { "ciclo.a": "calc($ciclo.b + 1)", "ciclo.b": "calc($ciclo.a + 1)" },
        }),
      },
      {
        label: "divisão por zero",
        res: await callRaw(this, "set_tokens", {
          tokens: { "calc.zero": "calc(10 / 0)" },
        }),
      },
      {
        label: "unidade não suportada em calc()",
        res: await callRaw(this, "set_tokens", {
          type: "length",
          tokens: { "calc.unit": "calc(12em + 4)" },
        }),
      },
      {
        label: "espaço de cor inválido em color-mix()",
        res: await callRaw(this, "set_tokens", {
          tokens: { "mix.space": "color-mix(in bogus, #ffffff 50%, #000000)" },
        }),
      },
      {
        label: "referência inexistente em color-mix()",
        res: await callRaw(this, "set_tokens", {
          type: "color",
          tokens: { "mix.missing": "color-mix(in srgb, $nao_existe 50%, #ffffff)" },
        }),
      },
    ];
    this.data.invalidTokenAttempts = attempts;
  },
);

Then(
  "todas as definições inválidas de tokens computados são recusadas com erro",
  async function (this: PaprikaWorld) {
    const attempts = (this.data.invalidTokenAttempts ?? []) as Array<{ label: string; res: ToolResult }>;
    assert.equal(attempts.length, 5);
    for (const attempt of attempts) {
      assert.equal(
        attempt.res.isError,
        true,
        `esperava rejeição para "${attempt.label}", mas obteve: ${toolText(attempt.res)}`,
      );
    }
  },
);

Then(
  "nenhum dos tokens computados inválidos é gravado no documento",
  async function (this: PaprikaWorld) {
    const doc = (await this.doc()) as unknown as { tokens?: Record<string, unknown> };
    const tokens = mapEntries(doc.tokens);
    for (const forbidden of ["ciclo.a", "ciclo.b", "calc.zero", "calc.unit", "mix.space", "mix.missing"]) {
      assert.equal(tokens.has(forbidden), false, `token inválido "${forbidden}" não deveria existir no documento`);
    }
  },
);

// ---------------------------------------------------------------- Cenário 3: cópia de tokens entre workspaces + undo (#723)

Given(
  "que o agente preparou o workspace origem {string} com tokens computados e modo {string} e o destino {string} com conflito em {string}",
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
  "o endpoint de pacote de tokens do workspace origem devolve o TokenBundle portátil",
  async function (this: PaprikaWorld) {
    const srcId = this.data.copySrcId as string;
    const resp = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(srcId)}/tokens`);
    assert.equal(resp.status, 200, `GET /api/workspaces/${srcId}/tokens retornou ${resp.status}`);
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
  "o agente copia tokens do workspace origem para o destino sem sobrescrever conflitos",
  async function (this: PaprikaWorld) {
    const res = await callOk(this, "set_tokens", {
      workspaceId: this.data.copyDstId as string,
      fromWorkspaceId: this.data.copySrcId as string,
      historyLabel: "Copiar tokens sem sobrescrever",
    });
    this.data.copySkipResult = toolJson<{ copied?: string[]; skipped?: string[]; modes?: string[] }>(res);
  },
);

Then(
  "a cópia ignora {string}, copia os demais tokens e o modo {string} preservando metadados",
  async function (this: PaprikaWorld, conflictToken: string, mode: string) {
    const out = this.data.copySkipResult as { copied?: string[]; skipped?: string[]; modes?: string[] };
    assert.deepEqual(out.skipped, [conflictToken]);
    for (const expected of ["sp.base", "sp.lg", "accent", "accent.soft"]) {
      assert.ok(out.copied?.includes(expected), `token "${expected}" ausente em copied: ${JSON.stringify(out.copied)}`);
    }
    assert.ok(out.modes?.includes(mode), `modo "${mode}" ausente em modes: ${JSON.stringify(out.modes)}`);

    const dsRes = await callOk(this, "get_design_system", {
      workspaceId: this.data.copyDstId as string,
      include: ["tokens"],
    });
    const ds = toolJson<{
      tokens?: Array<{ name: string; value: string | number; type?: string; collection?: string; modes?: Record<string, string | number> }>;
    }>(dsRes);
    const byName = new Map((ds.tokens ?? []).map((t) => [t.name, t]));
    assert.equal(byName.get(conflictToken)?.value, "#000000", "conflito deveria manter valor original no destino");
    assert.equal(byName.get("sp.lg")?.value, "calc($sp.base * 3)");
    assert.equal(byName.get("sp.lg")?.collection, "spacing");
    assert.equal(byName.get("sp.lg")?.type, "length");
    assert.equal(mapEntries(byName.get("accent")?.modes).get(mode), "#ff6b57");
  },
);

When(
  "o agente copia novamente o token {string} para o destino com sobrescrita habilitada",
  async function (this: PaprikaWorld, tokenName: string) {
    const res = await callOk(this, "set_tokens", {
      workspaceId: this.data.copyDstId as string,
      fromWorkspaceId: this.data.copySrcId as string,
      names: [tokenName],
      overwrite: true,
      historyLabel: "Sobrescrever token conflitante",
    });
    this.data.copyOverwriteResult = toolJson<{ copied?: string[]; skipped?: string[] }>(res);
  },
);

Then(
  "o token {string} e seu modo {string} são sobrescritos no workspace destino",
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
  "o agente desfaz as cópias de tokens no workspace destino via step_history",
  async function (this: PaprikaWorld) {
    const dstId = this.data.copyDstId as string;
    await callOk(this, "step_history", { workspaceId: dstId, direction: "undo" });
    // Confirma o passo intermediário (reversão da sobrescrita de bg) antes de desfazer a primeira cópia.
    const midRes = await callOk(this, "get_design_system", { workspaceId: dstId, include: ["tokens"] });
    const mid = toolJson<{ tokens?: Array<{ name: string; value: string | number }> }>(midRes);
    const midMap = new Map((mid.tokens ?? []).map((t) => [t.name, t.value]));
    assert.equal(midMap.get("bg"), "#000000", "primeiro undo deveria restaurar bg para #000000");
    assert.equal(midMap.get("sp.lg"), "calc($sp.base * 3)", "primeiro undo deveria manter a primeira cópia");

    await callOk(this, "step_history", { workspaceId: dstId, direction: "undo" });
  },
);

Then(
  "o workspace destino volta ao estado anterior com {string} preservado e sem os tokens copiados",
  async function (this: PaprikaWorld, conflictToken: string) {
    const dsRes = await callOk(this, "get_design_system", {
      workspaceId: this.data.copyDstId as string,
      include: ["tokens"],
    });
    const ds = toolJson<{ tokens?: Array<{ name: string; value: string | number }> }>(dsRes);
    const byName = new Map((ds.tokens ?? []).map((t) => [t.name, t.value]));
    assert.equal(byName.get(conflictToken), "#000000");
    assert.equal(byName.has("sp.lg"), false, "sp.lg deveria ter sido removido pelo undo da primeira cópia");
    assert.equal(byName.has("accent.soft"), false, "accent.soft deveria ter sido removido pelo undo da primeira cópia");
  },
);

// ---------------------------------------------------------------- Cenário 4: UI CopyTokensDialog na página Design system (#723)

Given(
  "que existe outro workspace {string} com tokens computados e modo {string} e o workspace atual já define {string}",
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
  "eu importo os tokens do workspace {string} pelo diálogo sem sobrescrever conflitos",
  async function (this: PaprikaWorld, _srcName: string) {
    const pageView = this.page.getByTestId("design-system-page");
    const importBtn = pageView.getByRole("button", { name: "Importar tokens…" });
    await importBtn.waitFor({ state: "visible", timeout: 10_000 });
    await importBtn.click();

    const dialog = this.page.getByRole("dialog", { name: "Importar tokens" });
    await dialog.waitFor({ state: "visible", timeout: 10_000 });

    // Aguarda o carregamento do pacote de tokens do outro workspace e o resumo de conflitos.
    await pollUntil(async () => {
      const text = (await dialog.textContent()) ?? "";
      assert.ok(text.includes("3 novos · 1 ignorados"), `resumo esperado não apareceu no diálogo: ${text}`);
      assert.ok(text.includes("1 modo"), `resumo de modo não apareceu no diálogo: ${text}`);
    });

    const confirmBtn = dialog.getByRole("button", { name: "Importar 3 tokens" });
    await confirmBtn.click();
    await dialog.waitFor({ state: "hidden", timeout: 10_000 });
  },
);

Then(
  "os novos tokens computados e o modo {string} passam a existir no workspace atual preservando o valor local de {string}",
  async function (this: PaprikaWorld, mode: string, conflictToken: string) {
    await pollUntil(async () => {
      const doc = (await this.doc()) as unknown as {
        tokens?: Record<string, string | number>;
        modes?: Record<string, Record<string, string | number>>;
      };
      const tokens = mapEntries(doc.tokens);
      assert.equal(tokens.get(conflictToken), "#050505", `valor local de "${conflictToken}" deveria permanecer intacto`);
      assert.equal(tokens.get("ui.base"), 6);
      assert.equal(tokens.get("ui.double"), "calc($ui.base * 2)");
      assert.equal(tokens.get("ui.brand"), "#c43d27");
      const modeTokens = mapEntries(mapEntries(doc.modes).get(mode));
      assert.equal(modeTokens.get("ui.brand"), "#ff7a5c");
    });
  },
);

// ---------------------------------------------------------------- Cenário 5: tokens de tamanho escalados (#725)

Given(
  "que o agente configurou tokens de tamanho com modo {string} e um componente mestre usando esses tokens",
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
          name: "Selo Escalável",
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
              name: "Rótulo Selo",
              text: "Novo",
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
  "o agente instancia o componente mestre com escala {int} no modo base e no modo {string}",
  async function (this: PaprikaWorld, scale: number, mode: string) {
    const compId = this.data.scaleCompId as string;
    const lblId = this.data.scaleLblId as string;
    const baseInstId = "bdd-scale-big";
    const modeInstId = "bdd-scale-compact";

    const resBase = await callOk(this, "create_instance", {
      componentId: compId,
      id: baseInstId,
      name: "Selo 2x Base",
      x: 1080,
      y: 80,
      scale,
    });
    const baseCopies = mapEntries(toolJson<{ copies?: Record<string, string> }>(resBase).copies);
    const baseCopyLbl = baseCopies.get(lblId);
    assert.ok(baseCopyLbl, "create_instance base não retornou cópia do texto");

    const resMode = await callOk(this, "create_instance", {
      componentId: compId,
      id: modeInstId,
      name: "Selo 2x Compact",
      x: 1080,
      y: 200,
      scale,
    });
    await callOk(this, "update_nodes", {
      updates: [{ id: modeInstId, props: { mode } }],
    });
    const modeCopies = mapEntries(toolJson<{ copies?: Record<string, string> }>(resMode).copies);
    const modeCopyLbl = modeCopies.get(lblId);
    assert.ok(modeCopyLbl, "create_instance compact não retornou cópia do texto");

    this.data.scaleBaseInstId = baseInstId;
    this.data.scaleBaseLblId = baseCopyLbl;
    this.data.scaleModeInstId = modeInstId;
    this.data.scaleModeLblId = modeCopyLbl;

    await waitForVisibleNode(this, baseInstId);
    await waitForVisibleNode(this, modeInstId);
  },
);

Then(
  "as instâncias escaladas calculam dimensões, borda, gap, padding e fontSize multiplicados por {int} no documento e no canvas",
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

      // Verifica bounds computados pelo servidor e estilos aplicados no DOM do canvas.
      const boundsRes = await callOk(this, "get_bounds", { ids: [baseInstId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const bigBox = boxes.get(baseInstId);
      assert.ok(bigBox, "get_bounds não retornou caixa da instância escalada");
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
  "o agente altera o token de fonte {string} para {int}",
  async function (this: PaprikaWorld, tokenRef: string, nextValue: number) {
    const tokenName = tokenRef.startsWith("$") ? tokenRef.slice(1) : tokenRef;
    await callOk(this, "set_tokens", { tokens: { [tokenName]: nextValue } });
  },
);

Then(
  "o texto da instância escalada no modo base é reescalado automaticamente para fontSize {int}",
  async function (this: PaprikaWorld, expectedFontSize: number) {
    const baseLblId = this.data.scaleBaseLblId as string;
    await pollUntil(async () => {
      const lbl = await nodeById(this, baseLblId);
      assert.equal(lbl.fontSize, expectedFontSize, `fontSize esperado ${expectedFontSize}, obtido ${String(lbl.fontSize)}`);
      const domFont = await this.page
        .locator(`[data-paprika-id="${baseLblId}"]`)
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(domFont, `${expectedFontSize}px`, `fontSize no DOM esperado ${expectedFontSize}px, obtido ${domFont}`);
    });
  },
);

// ---------------------------------------------------------------- Cenários 6 e 7: frames responsivos e @container (#727)

Given(
  "que o agente configurou tokens container e breakpoint e validou as restrições de bounds inválidos",
  async function (this: PaprikaWorld) {
    await createResponsiveSetup(this);

    // Token de cor para validar rejeição em minWidth e responsive.maxWidth.
    await callOk(this, "set_tokens", { type: "color", tokens: { "resp.cor": "#c43d27" } });

    const nonPositiveBp = await callRaw(this, "set_tokens", {
      type: "breakpoint",
      tokens: { "bp.invalido": 0 },
    });
    assert.equal(nonPositiveBp.isError, true, "breakpoint <= 0 deveria ser recusado");

    const colorAsMinWidth = await callRaw(this, "create_nodes", {
      nodes: [{ type: "frame", id: "bdd-resp-bad-color", width: 400, height: 100, minWidth: "$resp.cor" }],
    });
    assert.equal(colorAsMinWidth.isError, true, "token de cor em minWidth deveria ser recusado");

    const colorAsResponsiveMax = await callRaw(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bdd-resp-bad-rule-color",
          width: 800,
          height: 100,
          responsive: [{ name: "cor-invalida", maxWidth: "$resp.cor" }],
        },
      ],
    });
    assert.equal(colorAsResponsiveMax.isError, true, "token de cor em responsive.maxWidth deveria ser recusado");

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
      `minWidth > maxWidth deveria ser recusado, mas retornou: ${toolText(invertedBounds)}`,
    );
  },
);

When(
  "o agente cria o frame responsivo {string} com largura {int} e regra mobile abaixo de {string}",
  async function (this: PaprikaWorld, id: string, width: number, _bpRef: string) {
    this.data.respBoardId = id;
    await createResponsiveBoard(this, id, width);
  },
);

Then(
  "na largura desktop {int} o frame {string} exibe layout em linha, contêiner {string} e o filho {string} visível",
  async function (this: PaprikaWorld, width: number, frameId: string, containerName: string, sideId: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, frameId);
      assert.equal(node.width, width);

      const boundsRes = await callOk(this, "get_bounds", { ids: ["respHero", sideId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const heroBox = boxes.get("respHero");
      const sideBox = boxes.get(sideId);
      assert.ok(heroBox, "respHero deveria ter bounds no desktop");
      assert.ok(sideBox, `${sideId} deveria estar visível e posicionado no desktop`);
      assert.ok(
        sideBox.x > heroBox.x,
        `no layout row, ${sideId}.x (${sideBox.x}) deveria ficar à direita de respHero.x (${heroBox.x})`,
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
  },
);

When(
  "o agente redimensiona o frame {string} para largura {int} atravessando o breakpoint",
  async function (this: PaprikaWorld, frameId: string, width: number) {
    await callOk(this, "update_nodes", {
      updates: [{ id: frameId, props: { width } }],
      historyLabel: "Redimensionar frame responsivo para mobile",
    });
  },
);

Then(
  "na largura mobile {int} o frame {string} alterna para coluna, ajusta o título para {int}px, estica {string} e oculta {string}",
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
      assert.equal(boxes.get(sideId), undefined, `${sideId} deveria ficar oculto (sem bounds) no mobile`);
      const titleBox = boxes.get("respTitle");
      const heroBox = boxes.get(heroId);
      assert.ok(titleBox && heroBox, "respTitle e respHero devem permanecer posicionados no mobile");
      assert.ok(
        heroBox.y > titleBox.y,
        `no layout column, ${heroId}.y (${heroBox.y}) deveria ficar abaixo de respTitle.y (${titleBox.y})`,
      );
      // Largura 500 - 2 * 12px padding = 476px (width: "fill").
      assert.equal(heroBox.width, width - 24, `largura fill esperada ${width - 24}, obtida ${heroBox.width}`);

      const frameDir = await this.page
        .locator(`[data-paprika-id="${frameId}"]`)
        .evaluate((el) => getComputedStyle(el).flexDirection);
      assert.equal(frameDir, "column");
    });

    // Achado de QA (PR #727): render-index.ts marca "width" como OWN_ONLY, logo
    // overrides de filhos (fontSize/display:none) refletem no DOM após remount/reload.
    await this.page.reload();
    await waitForVisibleNode(this, frameId);
    await pollUntil(async () => {
      const titleSize = await this.page
        .locator('[data-paprika-id="respTitle"]')
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(titleSize, `${expectedTitlePx}px`);

      const sideDisplay = await this.page
        .locator(`[data-paprika-id="${sideId}"]`)
        .evaluate((el) => getComputedStyle(el).display);
      assert.equal(sideDisplay, "none");
    });
  },
);

When(
  "o agente desfaz o redimensionamento do frame responsivo via step_history",
  async function (this: PaprikaWorld) {
    await callOk(this, "step_history", { direction: "undo" });
  },
);

Then(
  "o frame {string} volta para largura {int} em linha com {string} visível novamente",
  async function (this: PaprikaWorld, frameId: string, width: number, sideId: string) {
    await pollUntil(async () => {
      const node = await nodeById(this, frameId);
      assert.equal(node.width, width);

      const boundsRes = await callOk(this, "get_bounds", { ids: ["respHero", sideId] });
      const boxes = mapEntries(toolJson<BoundsResult>(boundsRes).boxes);
      const heroBox = boxes.get("respHero");
      const sideBox = boxes.get(sideId);
      assert.ok(heroBox && sideBox, `${sideId} deveria voltar a ter bounds após undo`);
      assert.ok(sideBox.x > heroBox.x, `${sideId} deveria voltar ao lado direito de respHero após undo`);

      const frameDir = await this.page
        .locator(`[data-paprika-id="${frameId}"]`)
        .evaluate((el) => getComputedStyle(el).flexDirection);
      assert.equal(frameDir, "row");
    });

    await this.page.reload();
    await waitForVisibleNode(this, frameId);
    await pollUntil(async () => {
      const sideDisplay = await this.page
        .locator(`[data-paprika-id="${sideId}"]`)
        .evaluate((el) => getComputedStyle(el).display);
      assert.notEqual(sideDisplay, "none");

      const titleSize = await this.page
        .locator('[data-paprika-id="respTitle"]')
        .evaluate((el) => getComputedStyle(el).fontSize);
      assert.equal(titleSize, "28px");
    });
  },
);

Given(
  "que o agente configurou tokens container e breakpoint e criou o frame responsivo {string}",
  async function (this: PaprikaWorld, id: string) {
    this.data.respBoardId = id;
    await createResponsiveSetup(this);
    await createResponsiveBoard(this, id, 1000);
  },
);

When(
  "o agente exporta o frame responsivo {string} nos formatos HTML, React e Tailwind",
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
  "o export HTML do frame responsivo declara container-type, limites do contêiner e regra @container para {int}px",
  async function (this: PaprikaWorld, maxPx: number) {
    const html = String(this.data.respHtml ?? "");
    assert.ok(html.includes("container-type:inline-size"), "HTML sem container-type:inline-size");
    assert.ok(html.includes("container-name:board"), "HTML sem container-name:board");
    assert.ok(html.includes("min-width:320px"), "HTML sem min-width:320px do token $cnt.sm");
    assert.ok(html.includes("max-width:1200px"), "HTML sem max-width:1200px do token $cnt.lg");
    assert.ok(
      html.includes(`@container board (max-width:${maxPx}px)`),
      `HTML sem @container board (max-width:${maxPx}px)`,
    );
    assert.ok(html.includes("flex-direction:column!important"), "HTML sem flex-direction:column!important na regra @container");
    assert.ok(
      html.includes('[data-paprika-id="respSide"]{display:none!important}'),
      "HTML sem override display:none para respSide",
    );
    assert.ok(
      html.includes('[data-paprika-id="respTitle"]{font-size:18px!important}'),
      "HTML sem override font-size:18px para respTitle",
    );
  },
);

Then(
  "o export React do frame responsivo exporta responsiveCss com @container e atributos do contêiner",
  async function (this: PaprikaWorld) {
    const react = String(this.data.respReact ?? "");
    assert.ok(react.includes("export const responsiveCss ="), "React sem export const responsiveCss");
    assert.ok(react.includes("@container board (max-width:640px)"), "React sem @container board (max-width:640px)");
    assert.ok(react.includes('containerType: "inline-size"'), 'React sem containerType: "inline-size"');
    assert.ok(react.includes('containerName: "board"'), 'React sem containerName: "board"');
    assert.ok(react.includes('data-paprika-id="respBoard"'), 'React sem data-paprika-id="respBoard"');
  },
);

Then(
  "o export Tailwind do frame responsivo declara @container nomeado e exporta responsiveCss",
  async function (this: PaprikaWorld) {
    const tw = String(this.data.respTailwind ?? "");
    assert.ok(tw.includes("@container/board"), "Tailwind sem classe @container/board");
    assert.ok(tw.includes("export const responsiveCss ="), "Tailwind sem export const responsiveCss");
    assert.ok(tw.includes("@container board (max-width:640px)"), "Tailwind sem @container board (max-width:640px)");
  },
);
