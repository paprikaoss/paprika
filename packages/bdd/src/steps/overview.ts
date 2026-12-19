import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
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
