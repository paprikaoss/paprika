import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PaprikaWorld } from "../world.js";

type WsInfo = { id: string; name: string };

async function listWorkspaces(world: PaprikaWorld): Promise<WsInfo[]> {
  // external.fetch injeta o cookie de sessão (o servidor dos e2e exige unlock).
  const res = await world.session!.external.fetch("/api/workspaces");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { active: string; workspaces: WsInfo[] };
  return body.workspaces;
}

async function workspaceIdByName(world: PaprikaWorld, name: string): Promise<string> {
  const list = await listWorkspaces(world);
  const ws = list.find((w) => w.name === name);
  assert.ok(ws, `workspace "${name}" não encontrado (existentes: ${list.map((w) => w.name).join(", ")})`);
  return ws!.id;
}

async function poll<T>(fn: () => Promise<T> | T, predicate: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (predicate(value)) return value;
    if (Date.now() > deadline) throw new Error("poll timeout: a condição esperada não foi alcançada");
    await new Promise((r) => setTimeout(r, 200));
  }
}

// ---------------------------------------------------------------- Contexto

Given(
  "que o servidor Paprika está rodando com a fixture {string}",
  async function (this: PaprikaWorld, fixture: string) {
    assert.equal(fixture, "demo", "este esqueleto BDD só cobre a fixture demo");
  },
);

Given("que existem workspaces no banco", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.ok(list.length >= 1, "a fixture demo não criou nenhum workspace");
});

Given("que estou na tela de overview", async function (this: PaprikaWorld) {
  await this.page.goto(this.url);
  await this.page.waitForSelector("[data-workspace-id]");
});

Given("que o card do workspace {string} está focado", async function (this: PaprikaWorld, name: string) {
  this.data.focusedWsName = name;
  // O botão com nome do workspace fica dentro do card [data-workspace-id] (padrão do e2e do repo).
  const id = await workspaceIdByName(this, name);
  await this.page.locator(`[data-workspace-id="${id}"]`).getByRole("button", { name, exact: true }).focus();
});

Given("que existe um workspace {string}", async function (this: PaprikaWorld, name: string) {
  const res = await this.session!.external.fetch("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 201, `criação do workspace "${name}" falhou (${res.status})`);
  const body = (await res.json()) as { workspace: WsInfo };
  this.data.createdWsId = body.workspace.id;
  this.data.createdWsName = name;
});

Given("que existe um único workspace no banco", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.equal(
    list.length,
    1,
    `esperava exatamente 1 workspace, encontrei ${list.length}: ${list.map((w) => w.name).join(", ")}`,
  );
  this.data.onlyWsId = list[0]!.id;
});

// ---------------------------------------------------------------- Quando

When("eu clico no card do workspace {string}", async function (this: PaprikaWorld, name: string) {
  const id = await workspaceIdByName(this, name);
  await this.page.locator(`[data-workspace-id="${id}"]`).click();
});

When("eu pressiono F2", async function (this: PaprikaWorld) {
  await this.page.keyboard.press("F2");
});

When("eu digito {string} e confirmo", async function (this: PaprikaWorld, novoNome: string) {
  this.data.novoNome = novoNome;
  const field = this.page.getByLabel("Novo nome do workspace");
  await field.fill(novoNome);
  await field.press("Enter");
  await field.waitFor({ state: "hidden", timeout: 10_000 });
});

When("eu pressiono Delete no card focado", async function (this: PaprikaWorld) {
  await this.page.keyboard.press("Delete");
});

When("eu cancelo", async function (this: PaprikaWorld) {
  await this.page.getByRole("button", { name: "Cancelar" }).click();
  await this.page.getByRole("alertdialog").waitFor({ state: "hidden", timeout: 10_000 });
});

When("eu repito Delete e digito o nome para confirmar", async function (this: PaprikaWorld) {
  // Após cancelar, o foco sai do card: refoca o botão do card antes do Delete (padrão do e2e do repo).
  await this.page
    .locator(`[data-workspace-id="${this.data.createdWsId}"]`)
    .getByRole("button", { name: this.data.createdWsName, exact: true })
    .focus();
  await this.page.keyboard.press("Delete");
  const dialog = this.page.getByRole("alertdialog");
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  await dialog.getByLabel(/Digite/).fill(this.data.createdWsName);
  await dialog.getByRole("button", { name: "Excluir workspace" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 10_000 });
});

When(/^tento excluí-lo pela API via DELETE \/api\/workspaces\/<id>$/, async function (this: PaprikaWorld) {
  const res = await this.session!.external.fetch(`/api/workspaces/${this.data.onlyWsId}`, { method: "DELETE" });
  this.data.deleteStatus = res.status;
});

When(/^que envio uma importação SVG inválida para POST \/api\/workspaces\/import$/, async function (this: PaprikaWorld) {
  this.data.countBefore = (await listWorkspaces(this)).length;
  const res = await this.session!.external.fetch("/api/workspaces/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "svg", svg: "not-an-svg" }),
  });
  this.data.importStatus = res.status;
});

// ---------------------------------------------------------------- Então

// Steps com "/" usam regex literal: em Cucumber Expression "/" é separador de alternância.
Then(/^o canvas abre em \/w\/<workspaceId>$/, async function (this: PaprikaWorld) {
  await this.page.waitForURL((url) => /^\/w\/[\w-]+$/.test(url.pathname), { timeout: 15_000 });
});

Then("o card mostra {string}", async function (this: PaprikaWorld, texto: string) {
  await poll(
    () => this.page.locator("[data-workspace-id]").allTextContents(),
    (texts) => texts.some((t) => t.includes(texto)),
  );
});

Then("a API lista o workspace com o novo nome", async function (this: PaprikaWorld) {
  await poll(
    () => listWorkspaces(this),
    (ws) => ws.some((w) => w.name === this.data.novoNome),
  );
});

Then("um diálogo de confirmação é exibido", async function (this: PaprikaWorld) {
  await this.page.getByRole("alertdialog").waitFor({ state: "visible", timeout: 10_000 });
});

Then("o workspace continua existindo", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.ok(
    list.some((w) => w.id === this.data.createdWsId),
    "o workspace sumiu mesmo com a confirmação cancelada",
  );
});

Then("o workspace é excluído", async function (this: PaprikaWorld) {
  await poll(
    () => listWorkspaces(this),
    (ws) => !ws.some((w) => w.id === this.data.createdWsId),
  );
  await this.page.waitForSelector(`[data-workspace-id="${this.data.createdWsId}"]`, { state: "detached" });
});

Then("a operação é recusada com 409", async function (this: PaprikaWorld) {
  assert.equal(this.data.deleteStatus, 409, `esperava 409, recebi ${this.data.deleteStatus}`);
});

Then("a importação falha com 400", async function (this: PaprikaWorld) {
  assert.equal(this.data.importStatus, 400, `esperava 400, recebi ${this.data.importStatus}`);
});

Then("nenhum workspace parcial é criado no banco", async function (this: PaprikaWorld) {
  const after = (await listWorkspaces(this)).length;
  assert.equal(
    after,
    this.data.countBefore,
    `a importação falhou mas deixou workspace órfão (${after} vs ${this.data.countBefore})`,
  );
});

// ---------------------------------------------------------------- Filtro All/Favorites/Archived
//
// Padrão do e2e do repo (packages/e2e/test/e2e/canvas.e2e.test.ts, specs PAP-A-077..080):
// radiogroup "Filtrar workspaces" com os radios "Todos"/"Favoritos"/"Arquivados"
// (apps/web/src/i18n/locales/frontends/overview.ts, filter.all/favorites/archived);
// favorito pelo botão "Favoritar" do card (hover) e arquivamento por
// "Mais ações" → "Arquivar" no menu do card.

const FILTER_RADIOS: Record<string, string> = {
  All: "Todos",
  Favorites: "Favoritos",
  Archived: "Arquivados",
};

async function activeWorkspaceId(world: PaprikaWorld): Promise<string> {
  const res = await world.session!.external.fetch("/api/workspaces");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { active: string };
  return body.active;
}

async function visibleCardIds(world: PaprikaWorld): Promise<string[]> {
  return world.page.locator("[data-workspace-id]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-workspace-id") ?? ""),
  );
}

Given("que há workspaces favoritos e arquivados", async function (this: PaprikaWorld) {
  // Workspace extra (via API), que vai para a lista de arquivados.
  const res = await this.session!.external.fetch("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "BDD Filtro" }),
  });
  assert.equal(res.status, 201, `criação do workspace "BDD Filtro" falhou (${res.status})`);
  const extraId = ((await res.json()) as { workspace: WsInfo }).workspace.id;

  // Workspace ativo da fixture (o que a página abre) vai para a lista de favoritos.
  const favId = await activeWorkspaceId(this);

  // Recarrega para o card novo aparecer de forma determinística.
  await this.page.reload();
  await this.page.waitForSelector(`[data-workspace-id="${extraId}"]`, { timeout: 10_000 });

  // Favorita o card ativo (padrão do e2e: hover → "Favoritar" → aria-pressed=true).
  const favCard = this.page.locator(`[data-workspace-id="${favId}"]`);
  await favCard.hover();
  await favCard.getByRole("button", { name: "Favoritar" }).click();
  await favCard
    .getByRole("button", { pressed: true })
    .first()
    .waitFor({ state: "visible", timeout: 5_000 });

  // Arquiva o workspace extra pelo menu do card.
  const extraCard = this.page.locator(`[data-workspace-id="${extraId}"]`);
  await extraCard.getByRole("button", { name: "Mais ações" }).click();
  await this.page.getByRole("menuitem", { name: "Arquivar" }).click();
  await extraCard.waitFor({ state: "detached", timeout: 10_000 });

  this.data.favIds = [favId];
  this.data.archIds = [extraId];
});

// O nome do step é específico ("de workspaces") porque
// history.ts já registra "eu ativo o filtro {string}" para o filtro
// do painel de histórico (radiogroup "Filtrar histórico").
When(
  "eu ativo o filtro de workspaces {string}",
  async function (this: PaprikaWorld, filtro: string) {
    const label = FILTER_RADIOS[filtro];
    assert.ok(label, `filtro desconhecido: "${filtro}" (use All/Favorites/Archived)`);
    const group = this.page.getByRole("radiogroup", { name: "Filtrar workspaces" });
    await group.getByRole("radio", { name: label }).click();
  },
);

Then("apenas os workspaces favoritados são exibidos", async function (this: PaprikaWorld) {
  const favIds = this.data.favIds as string[];
  await poll(
    () => visibleCardIds(this),
    (ids) => ids.length === favIds.length && favIds.every((id) => ids.includes(id)),
  );
});

Then("apenas os workspaces arquivados são exibidos", async function (this: PaprikaWorld) {
  const archIds = this.data.archIds as string[];
  await poll(
    () => visibleCardIds(this),
    (ids) => ids.length === archIds.length && archIds.every((id) => ids.includes(id)),
  );
});

// ---------------------------------------------------------------- Workspace danificado (Damaged)
//
// Sobe um servidor Go isolado em pasta temporária sobre um banco SQLite em texto puro
// (importado via `paprika import`), injeta corrupção direta no registro do segundo
// workspace (nó image referenciando asset "$gone", mesmo padrão de store_invalid_test.go),
// faz o setup/unlock inicial e valida o card Damaged no navegador real.

interface DamagedServerState {
  dir: string;
  url: string;
  cookie: string;
  badId: string;
  badName: string;
  proc: ChildProcess;
}

async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

function extractCookieValue(res: Response, name: string): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  for (const header of setCookies) {
    const pair = header.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return "";
}

async function spawnIsolatedServer(
  serverBin: string,
  args: string[],
): Promise<{ proc: ChildProcess; url: string }> {
  const proc = spawn(serverBin, args, { stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  const url = await new Promise<string>((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error(`servidor isolado não subiu:\n${log}`)), 15_000);
    proc.stderr!.on("data", (chunk: Buffer) => {
      log += chunk.toString();
      const match = /canvas: (http:\/\/[^\s]+)/.exec(log);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[1]!);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`servidor isolado saiu (${code}):\n${log}`));
    });
  });
  return { proc, url };
}

async function stopIsolatedServer(state: DamagedServerState): Promise<void> {
  if (state.proc.exitCode === null) {
    const exited = new Promise<void>((done) => {
      const timer = setTimeout(() => {
        state.proc.kill("SIGKILL");
        done();
      }, 5_000);
      state.proc.once("exit", () => {
        clearTimeout(timer);
        done();
      });
    });
    state.proc.kill("SIGTERM");
    await exited;
  }
  rmSync(state.dir, { recursive: true, force: true });
}

Given("que um workspace está com o documento corrompido", async function (this: PaprikaWorld) {
  const { serverBin, repoRoot, E2E_OWNER_PASSWORD } = await harnessModule();
  const { webDist } = await seededCanvasModule();

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-damaged-"));
  const db = join(dir, "plain.db");
  const fixture = join(repoRoot, "packages/e2e/fixtures/demo.paprika.json");
  const badId = "ws-corrupt-bdd";
  const badName = "Workspace Corrompido";

  try {
    // 1. Importa workspace válido + cópia com ID distinto em SQLite texto puro.
    execFileSync(serverBin, ["import", fixture, "--db", db], { stdio: ["ignore", "pipe", "pipe"] });
    const rawDoc = JSON.parse(readFileSync(fixture, "utf8")) as Record<string, unknown>;
    rawDoc.id = badId;
    rawDoc.name = badName;
    const badFile = join(dir, "bad.paprika.json");
    writeFileSync(badFile, JSON.stringify(rawDoc));
    execFileSync(serverBin, ["import", badFile, "--db", db], { stdio: ["ignore", "pipe", "pipe"] });

    // 2. Corrompe o segundo workspace direto no SQLite (mesma corrupção de store_invalid_test.go).
    const sqlite = new DatabaseSync(db);
    try {
      sqlite
        .prepare("UPDATE documents SET root_ids = '[\"bad\"]', updated_at = updated_at + 1000 WHERE id = ?")
        .run(badId);
      sqlite.prepare("DELETE FROM nodes WHERE doc_id = ?").run(badId);
      sqlite
        .prepare(
          "INSERT INTO nodes(doc_id, id, ord, parent_id, type, name, data) VALUES (?, 'bad', 0, NULL, 'image', 'bad', ?)",
        )
        .run(
          badId,
          '{"id":"bad","type":"image","name":"bad","parentId":null,"src":"$gone","width":8,"height":8}',
        );
    } finally {
      sqlite.close();
    }

    // 3. Sobe servidor Go isolado e conclui setup de dono para obter cookie de sessão.
    const { proc, url } = await spawnIsolatedServer(serverBin, [
      "serve",
      "--db",
      db,
      "--port",
      "0",
      "--web",
      webDist,
      "--backup-every",
      "0",
    ]);

    const state: DamagedServerState = { dir, url, cookie: "", badId, badName, proc };
    this.data.damagedServer = state;

    const home = await fetch(`${url}/`);
    const setupVal = extractCookieValue(home, "paprika_setup");
    assert.ok(setupVal, "servidor isolado não emitiu cookie paprika_setup");
    const setupCookie = `paprika_setup=${setupVal}`;

    const setupRes = await fetch(`${url}/api/auth/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", Cookie: setupCookie },
      body: JSON.stringify({ name: "BDD Owner", password: E2E_OWNER_PASSWORD }),
    });
    assert.equal(setupRes.status, 200, `setup do servidor isolado falhou (${setupRes.status})`);
    const { codes } = (await setupRes.json()) as { codes: string[] };

    const confirmRes = await fetch(`${url}/api/auth/setup/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", Cookie: setupCookie },
      body: JSON.stringify({ code: codes[0] }),
    });
    assert.equal(confirmRes.status, 200, `confirmação de setup falhou (${confirmRes.status})`);
    const sessionVal = extractCookieValue(confirmRes, "paprika_session");
    assert.ok(sessionVal, "confirmação de setup não emitiu cookie paprika_session");
    state.cookie = `paprika_session=${sessionVal}`;

    // 4. Autentica o navegador no servidor isolado e abre a tela de overview.
    await this.page.context().addCookies([{ name: "paprika_session", value: sessionVal, url }]);
    await this.page.goto(url);
    await this.page.waitForSelector(`[data-workspace-id="${badId}"]`, { timeout: 15_000 });
  } catch (err) {
    if (!this.data.damagedServer) {
      rmSync(dir, { recursive: true, force: true });
    }
    throw err;
  }
});

Then("o card exibe o estado {string} com preview de erro", async function (this: PaprikaWorld, _estado: string) {
  const state = this.data.damagedServer as DamagedServerState | undefined;
  assert.ok(state, "servidor com workspace corrompido não foi inicializado");
  const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);
  await card.waitFor({ state: "visible", timeout: 10_000 });
  assert.notEqual(
    await card.getAttribute("data-damaged"),
    null,
    "card do workspace corrompido não possui atributo data-damaged",
  );
  const text = await card.innerText();
  assert.ok(
    text.includes("Danificado") || text.includes("Damaged"),
    `badge de estado danificado ausente no card: ${JSON.stringify(text)}`,
  );
  assert.ok(
    text.includes("Documento não pode ser aberto") || text.includes("Document cannot be opened"),
    `preview de erro ausente no card: ${JSON.stringify(text)}`,
  );
});

Then("abrir e drag-and-drop ficam desabilitados", async function (this: PaprikaWorld) {
  const state = this.data.damagedServer as DamagedServerState | undefined;
  assert.ok(state, "servidor com workspace corrompido não foi inicializado");
  const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);

  // O card danificado não oferece botão de abrir (nem navega ao clicar) e mantém data-damaged
  // (guarda de use-workspace-drag.ts que impede iniciar drag-and-drop).
  assert.equal(await card.getByRole("button", { name: state.badName, exact: true }).count(), 0);
  assert.notEqual(await card.getAttribute("data-damaged"), null);
  assert.notEqual(await card.getAttribute("draggable"), "true");

  const urlBefore = this.page.url();
  await card.click({ position: { x: 40, y: 40 } });
  await this.page.waitForTimeout(300);
  assert.equal(this.page.url(), urlBefore, "clicar no card danificado não deveria abrir o canvas");

  // Confirma também no servidor que abrir o workspace danificado é recusado com 422.
  const openRes = await fetch(`${state.url}/api/workspaces/${encodeURIComponent(state.badId)}/open`, {
    method: "POST",
    headers: { Cookie: state.cookie },
  });
  assert.equal(openRes.status, 422, `POST /open em workspace danificado deveria retornar 422, veio ${openRes.status}`);
});

Then(
  /^o menu restrito oferece Export stored JSON, Archive\/Restore e Delete$/,
  async function (this: PaprikaWorld) {
    const state = this.data.damagedServer as DamagedServerState | undefined;
    assert.ok(state, "servidor com workspace corrompido não foi inicializado");
    const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);
    await card.getByRole("button", { name: "Mais ações" }).click();

    const menu = this.page.getByRole("menu");
    await menu.waitFor({ state: "visible", timeout: 5_000 });
    const labels = (await menu.getByRole("menuitem").allTextContents()).map((s) => s.trim());

    assert.ok(
      labels.some((l) => l.includes("Exportar JSON armazenado") || l.includes("Export stored JSON")),
      `item Export stored JSON ausente no menu: ${JSON.stringify(labels)}`,
    );
    assert.ok(
      labels.some((l) => l.includes("Arquivar") || l.includes("Restaurar") || l.includes("Archive") || l.includes("Restore")),
      `item Archive/Restore ausente no menu: ${JSON.stringify(labels)}`,
    );
    assert.ok(
      labels.some((l) => l.includes("Excluir") || l.includes("Delete")),
      `item Delete ausente no menu: ${JSON.stringify(labels)}`,
    );
    // Ações de workspace saudável não devem aparecer no menu restrito.
    for (const forbidden of ["Abrir", "Renomear", "Favoritar", "Adicionar capa", "Trocar capa"]) {
      assert.ok(
        !labels.some((l) => l.includes(forbidden)),
        `ação "${forbidden}" não deveria estar no menu restrito: ${JSON.stringify(labels)}`,
      );
    }

    // Valida a rota de recuperação GET /api/workspaces/:id/raw.
    const rawRes = await fetch(`${state.url}/api/workspaces/${encodeURIComponent(state.badId)}/raw`, {
      headers: { Cookie: state.cookie },
    });
    assert.equal(rawRes.status, 200, `GET /raw deveria retornar 200, veio ${rawRes.status}`);
    const cd = rawRes.headers.get("content-disposition") ?? "";
    assert.ok(cd.includes(".paprika.json"), `content-disposition inesperado: ${cd}`);
    const rawBody = (await rawRes.json()) as { id?: string; nodes?: { bad?: { src?: string } } };
    assert.equal(rawBody.id, state.badId);
    assert.equal(rawBody.nodes?.bad?.src, "$gone");
  },
);

After(async function (this: PaprikaWorld) {
  const state = this.data.damagedServer as DamagedServerState | undefined;
  if (state) {
    this.data.damagedServer = undefined;
    try {
      await stopIsolatedServer(state);
    } catch (err) {
      console.error("[bdd] cleanup servidor damaged falhou:", err);
    }
  }
});

// ---------------------------------------------------------------- MCP: delete_workspace e set_workspace_cover

interface RawToolResult {
  isError?: boolean;
  content: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

async function ensureOverviewAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-overview-agente", world.clients);
  }
  return world.agent;
}

async function callOverviewToolRaw(
  world: PaprikaWorld,
  name: string,
  args: Record<string, unknown>,
): Promise<RawToolResult> {
  const client = await ensureOverviewAgent(world);
  return (await client.callTool({ name, arguments: args })) as RawToolResult;
}

function toolText(res: RawToolResult): string {
  return res.content.map((c) => c.text ?? "").join("\n");
}

When(
  "o agente solicita delete_workspace sem token para {string}",
  async function (this: PaprikaWorld, name: string) {
    const id = await workspaceIdByName(this, name);
    this.data.mcpDeleteTargetId = id;
    this.data.mcpDeleteTargetName = name;
    this.data.mcpDeleteAsk = await callOverviewToolRaw(this, "delete_workspace", { id });
  },
);

Then("o MCP devolve um token de confirmação de uso único e mantém o workspace", async function (this: PaprikaWorld) {
  const ask = this.data.mcpDeleteAsk as RawToolResult | undefined;
  assert.ok(ask, "delete_workspace (passo 1) não foi chamado");
  assert.ok(!ask.isError, `passo 1 de delete_workspace falhou: ${toolText(ask)}`);
  assert.equal(ask.structuredContent?.needsConfirmation, true, "esperava needsConfirmation: true");
  const token = String(ask.structuredContent?.confirmToken ?? "");
  assert.match(token, /^[0-9a-f]{32}$/, `confirmToken inesperado: ${JSON.stringify(token)}`);
  this.data.mcpDeleteToken = token;

  const list = await listWorkspaces(this);
  assert.ok(
    list.some((w) => w.id === this.data.mcpDeleteTargetId),
    "workspace foi removido antes da confirmação com token",
  );
});

When("o agente tenta reutilizar esse token em outro workspace", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  const other = list.find((w) => w.id !== this.data.mcpDeleteTargetId);
  assert.ok(other, "não há outro workspace para testar escopo do token");
  this.data.mcpDeleteOtherId = other.id;
  this.data.mcpDeleteWrongScope = await callOverviewToolRaw(this, "delete_workspace", {
    id: other.id,
    confirmToken: this.data.mcpDeleteToken,
  });
});

Then("a exclusão com token de outro escopo é recusada", async function (this: PaprikaWorld) {
  const wrong = this.data.mcpDeleteWrongScope as RawToolResult | undefined;
  assert.ok(wrong, "chamada de delete_workspace com outro escopo não foi executada");
  assert.equal(wrong.isError, true, `deveria recusar token de outro workspace: ${toolText(wrong)}`);
  assert.match(toolText(wrong), /not valid/i, `mensagem inesperada: ${toolText(wrong)}`);
  const list = await listWorkspaces(this);
  assert.equal(list.length, 2, "nenhum workspace deveria ter sido excluído com token de outro escopo");
});

When("o agente confirma delete_workspace com o token emitido", async function (this: PaprikaWorld) {
  this.data.mcpDeleteConfirm = await callOverviewToolRaw(this, "delete_workspace", {
    id: this.data.mcpDeleteTargetId,
    confirmToken: this.data.mcpDeleteToken,
  });
  this.data.mcpDeleteReuse = await callOverviewToolRaw(this, "delete_workspace", {
    id: this.data.mcpDeleteTargetId,
    confirmToken: this.data.mcpDeleteToken,
  });
});

Then(
  "o workspace {string} é excluído e reutilizar o token falha",
  async function (this: PaprikaWorld, _name: string) {
    const confirm = this.data.mcpDeleteConfirm as RawToolResult | undefined;
    assert.ok(confirm && !confirm.isError, `confirmação de delete_workspace falhou: ${confirm ? toolText(confirm) : ""}`);
    const list = await listWorkspaces(this);
    assert.ok(
      !list.some((w) => w.id === this.data.mcpDeleteTargetId),
      "workspace alvo ainda existe após confirmação",
    );
    const reuse = this.data.mcpDeleteReuse as RawToolResult | undefined;
    assert.ok(reuse, "tentativa de reuso de token não foi executada");
    assert.equal(reuse.isError, true, `reutilizar o token deveria falhar: ${toolText(reuse)}`);
    assert.match(toolText(reuse), /confirmToken is not valid|not valid/i, `erro inesperado no reuso: ${toolText(reuse)}`);
  },
);

When("o agente tenta excluir o único workspace restante via MCP", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.equal(list.length, 1, `esperava exatamente 1 workspace restante, encontrei ${list.length}`);
  const lastId = list[0]!.id;
  this.data.mcpLastWsId = lastId;
  const first = await callOverviewToolRaw(this, "delete_workspace", { id: lastId });
  if (!first.isError && first.structuredContent?.confirmToken) {
    this.data.mcpDeleteLastResult = await callOverviewToolRaw(this, "delete_workspace", {
      id: lastId,
      confirmToken: String(first.structuredContent.confirmToken),
    });
  } else {
    this.data.mcpDeleteLastResult = first;
  }
});

Then("a exclusão do último workspace via MCP é recusada", async function (this: PaprikaWorld) {
  const res = this.data.mcpDeleteLastResult as RawToolResult | undefined;
  assert.ok(res, "tentativa de excluir último workspace não foi executada");
  assert.equal(res.isError, true, `excluir o último workspace deveria falhar: ${toolText(res)}`);
  const list = await listWorkspaces(this);
  assert.equal(list.length, 1, "o último workspace não pode ser removido");
  assert.equal(list[0]!.id, this.data.mcpLastWsId);
});

const VALID_1X1_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

When(
  "o agente define uma imagem PNG válida como capa do workspace ativo via set_workspace_cover",
  async function (this: PaprikaWorld) {
    const id = await activeWorkspaceId(this);
    this.data.coverWsId = id;
    this.data.coverPngResult = await callOverviewToolRaw(this, "set_workspace_cover", {
      id,
      image: `data:image/png;base64,${VALID_1X1_PNG_BASE64}`,
    });
  },
);

Then(/^a capa do workspace é gravada e servida como image\/png$/, async function (this: PaprikaWorld) {
  const res = this.data.coverPngResult as RawToolResult | undefined;
  assert.ok(res && !res.isError, `set_workspace_cover com PNG falhou: ${res ? toolText(res) : ""}`);
  const ws = res.structuredContent?.workspace as { cover?: string | null } | undefined;
  assert.ok(ws?.cover, `capa ausente na resposta de set_workspace_cover: ${JSON.stringify(res.structuredContent)}`);

  const imgRes = await this.session!.external.fetch(ws.cover);
  assert.equal(imgRes.status, 200, `GET ${ws.cover} falhou (${imgRes.status})`);
  assert.equal(imgRes.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await imgRes.arrayBuffer());
  assert.ok(bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
});

When(
  "o agente tenta definir um SVG como capa do workspace ativo via set_workspace_cover",
  async function (this: PaprikaWorld) {
    const id = (this.data.coverWsId as string | undefined) ?? (await activeWorkspaceId(this));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>';
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
    this.data.coverSvgResult = await callOverviewToolRaw(this, "set_workspace_cover", {
      id,
      image: svgDataUrl,
    });
  },
);

Then("o MCP recusa o SVG como capa", async function (this: PaprikaWorld) {
  const res = this.data.coverSvgResult as RawToolResult | undefined;
  assert.ok(res, "set_workspace_cover com SVG não foi chamado");
  assert.equal(res.isError, true, `SVG deveria ser recusado como capa: ${toolText(res)}`);
});
