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
  // external.fetch injects the session cookie (the e2e server requires unlock).
  const res = await world.session!.external.fetch("/api/workspaces");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { active: string; workspaces: WsInfo[] };
  return body.workspaces;
}

async function workspaceIdByName(world: PaprikaWorld, name: string): Promise<string> {
  const list = await listWorkspaces(world);
  const ws = list.find((w) => w.name === name);
  assert.ok(ws, `workspace "${name}" not found (existing: ${list.map((w) => w.name).join(", ")})`);
  return ws!.id;
}

async function poll<T>(fn: () => Promise<T> | T, predicate: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (predicate(value)) return value;
    if (Date.now() > deadline) throw new Error("poll timeout: expected condition was not reached");
    await new Promise((r) => setTimeout(r, 200));
  }
}

// ---------------------------------------------------------------- Background

Given(
  "the Paprika server is running with the {string} fixture",
  async function (this: PaprikaWorld, fixture: string) {
    assert.equal(fixture, "demo", "this BDD harness only covers the demo fixture");
  },
);

Given("there are workspaces in the database", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.ok(list.length >= 1, "the demo fixture did not create any workspace");
});

Given("I am on the overview screen", async function (this: PaprikaWorld) {
  await this.page.goto(this.url);
  await this.page.waitForSelector("[data-workspace-id]");
});

Given("the workspace card {string} is focused", async function (this: PaprikaWorld, name: string) {
  this.data.focusedWsName = name;
  // The button with the workspace name sits inside the [data-workspace-id] card (repo e2e pattern).
  const id = await workspaceIdByName(this, name);
  await this.page.locator(`[data-workspace-id="${id}"]`).getByRole("button", { name, exact: true }).focus();
});

Given("a workspace {string} exists", async function (this: PaprikaWorld, name: string) {
  const res = await this.session!.external.fetch("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 201, `creating workspace "${name}" failed (${res.status})`);
  const body = (await res.json()) as { workspace: WsInfo };
  this.data.createdWsId = body.workspace.id;
  this.data.createdWsName = name;
});

Given("there is only one workspace in the database", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.equal(
    list.length,
    1,
    `expected exactly 1 workspace, found ${list.length}: ${list.map((w) => w.name).join(", ")}`,
  );
  this.data.onlyWsId = list[0]!.id;
});

// ---------------------------------------------------------------- When

When("I click the workspace card {string}", async function (this: PaprikaWorld, name: string) {
  const id = await workspaceIdByName(this, name);
  await this.page.locator(`[data-workspace-id="${id}"]`).click();
});

When("I press F2", async function (this: PaprikaWorld) {
  await this.page.keyboard.press("F2");
});

When("I type {string} and confirm", async function (this: PaprikaWorld, newName: string) {
  this.data.newName = newName;
  const field = this.page.getByLabel("Novo nome do workspace");
  await field.fill(newName);
  await field.press("Enter");
  await field.waitFor({ state: "hidden", timeout: 10_000 });
});

When("I press Delete on the focused card", async function (this: PaprikaWorld) {
  await this.page.keyboard.press("Delete");
});

When("I cancel", async function (this: PaprikaWorld) {
  await this.page.getByRole("button", { name: "Cancelar" }).click();
  await this.page.getByRole("alertdialog").waitFor({ state: "hidden", timeout: 10_000 });
});

When("I repeat Delete and type the name to confirm", async function (this: PaprikaWorld) {
  // After canceling, focus leaves the card: refocus the card button before pressing Delete (repo e2e pattern).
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

When(/^I try to delete it via the API using DELETE \/api\/workspaces\/<id>$/, async function (this: PaprikaWorld) {
  const res = await this.session!.external.fetch(`/api/workspaces/${this.data.onlyWsId}`, { method: "DELETE" });
  this.data.deleteStatus = res.status;
});

Given(/^I send an invalid SVG import to POST \/api\/workspaces\/import$/, async function (this: PaprikaWorld) {
  this.data.countBefore = (await listWorkspaces(this)).length;
  const res = await this.session!.external.fetch("/api/workspaces/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "svg", svg: "not-an-svg" }),
  });
  this.data.importStatus = res.status;
});

// ---------------------------------------------------------------- Then

// Steps with "/" use literal regexes: in Cucumber Expressions "/" is an alternation separator.
Then(/^the canvas opens at \/w\/<workspaceId>$/, async function (this: PaprikaWorld) {
  await this.page.waitForURL((url) => /^\/w\/[\w-]+$/.test(url.pathname), { timeout: 15_000 });
});

Then("the card shows {string}", async function (this: PaprikaWorld, text: string) {
  await poll(
    () => this.page.locator("[data-workspace-id]").allTextContents(),
    (texts) => texts.some((t) => t.includes(text)),
  );
});

Then("the API lists the workspace with the new name", async function (this: PaprikaWorld) {
  await poll(
    () => listWorkspaces(this),
    (ws) => ws.some((w) => w.name === this.data.newName),
  );
});

Then("a confirmation dialog is displayed", async function (this: PaprikaWorld) {
  await this.page.getByRole("alertdialog").waitFor({ state: "visible", timeout: 10_000 });
});

Then("the workspace still exists", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.ok(
    list.some((w) => w.id === this.data.createdWsId),
    "workspace disappeared even though confirmation was canceled",
  );
});

Then("the workspace is deleted", async function (this: PaprikaWorld) {
  await poll(
    () => listWorkspaces(this),
    (ws) => !ws.some((w) => w.id === this.data.createdWsId),
  );
  await this.page.waitForSelector(`[data-workspace-id="${this.data.createdWsId}"]`, { state: "detached" });
});

Then("the operation is rejected with 409", async function (this: PaprikaWorld) {
  assert.equal(this.data.deleteStatus, 409, `expected 409, got ${this.data.deleteStatus}`);
});

Then("the import fails with 400", async function (this: PaprikaWorld) {
  assert.equal(this.data.importStatus, 400, `expected 400, got ${this.data.importStatus}`);
});

Then("no partial workspace is created in the database", async function (this: PaprikaWorld) {
  const after = (await listWorkspaces(this)).length;
  assert.equal(
    after,
    this.data.countBefore,
    `failed import left an orphan workspace (${after} vs ${this.data.countBefore})`,
  );
});

// ---------------------------------------------------------------- All/Favorites/Archived filter
//
// Repo e2e pattern (packages/e2e/test/e2e/canvas.e2e.test.ts, specs PAP-A-077..080):
// radiogroup "Filtrar workspaces" with radios "Todos"/"Favoritos"/"Arquivados"
// (apps/web/src/i18n/locales/frontends/overview.ts, filter.all/favorites/archived);
// favorite via card "Favoritar" button (hover) and archive via "Mais ações" -> "Arquivar"
// in the card menu.

const FILTER_RADIOS = new Map<string, string>([
  ["All", "Todos"],
  ["Favorites", "Favoritos"],
  ["Archived", "Arquivados"],
]);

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

Given("there are favorited and archived workspaces", async function (this: PaprikaWorld) {
  // Extra workspace (via API), which goes into the archived list.
  const res = await this.session!.external.fetch("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "BDD Filter" }),
  });
  assert.equal(res.status, 201, `creating workspace "BDD Filter" failed (${res.status})`);
  const extraId = ((await res.json()) as { workspace: WsInfo }).workspace.id;

  // Active workspace from the fixture (opened by the page) goes into the favorites list.
  const favId = await activeWorkspaceId(this);

  // Reload so the new card appears deterministically.
  await this.page.reload();
  await this.page.waitForSelector(`[data-workspace-id="${extraId}"]`, { timeout: 10_000 });

  // Favorite the active card (e2e pattern: hover -> "Favoritar" -> aria-pressed=true).
  const favCard = this.page.locator(`[data-workspace-id="${favId}"]`);
  await favCard.hover();
  await favCard.getByRole("button", { name: "Favoritar" }).click();
  await favCard
    .getByRole("button", { pressed: true })
    .first()
    .waitFor({ state: "visible", timeout: 5_000 });

  // Archive the extra workspace via the card menu.
  const extraCard = this.page.locator(`[data-workspace-id="${extraId}"]`);
  await extraCard.getByRole("button", { name: "Mais ações" }).click();
  await this.page.getByRole("menuitem", { name: "Arquivar" }).click();
  await extraCard.waitFor({ state: "detached", timeout: 10_000 });

  this.data.favIds = [favId];
  this.data.archIds = [extraId];
});

// Step name is specific ("workspace filter") because history.ts registers
// "I enable the {string} filter" for the history panel radiogroup ("Filtrar histórico").
When(
  "I enable the workspace filter {string}",
  async function (this: PaprikaWorld, filter: string) {
    const label = FILTER_RADIOS.get(filter);
    assert.ok(label, `unknown filter: "${filter}" (use All/Favorites/Archived)`);
    const group = this.page.getByRole("radiogroup", { name: "Filtrar workspaces" });
    await group.getByRole("radio", { name: label }).click();
  },
);

Then("only favorited workspaces are displayed", async function (this: PaprikaWorld) {
  const favIds = this.data.favIds as string[];
  await poll(
    () => visibleCardIds(this),
    (ids) => ids.length === favIds.length && favIds.every((id) => ids.includes(id)),
  );
});

Then("only archived workspaces are displayed", async function (this: PaprikaWorld) {
  const archIds = this.data.archIds as string[];
  await poll(
    () => visibleCardIds(this),
    (ids) => ids.length === archIds.length && archIds.every((id) => ids.includes(id)),
  );
});

// ---------------------------------------------------------------- Damaged workspace
//
// Starts an isolated Go server in a temporary folder over a plaintext SQLite DB
// (imported via `paprika import`), injects corruption directly into the second
// workspace record (image node referencing missing asset "$gone", same pattern as
// store_invalid_test.go), completes initial setup/unlock, and validates the Damaged
// card in a real browser.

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
    const timer = setTimeout(() => rejectUrl(new Error(`isolated server failed to start:\n${log}`)), 15_000);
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
      rejectUrl(new Error(`isolated server exited (${code}):\n${log}`));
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

Given("a workspace has a corrupted document", async function (this: PaprikaWorld) {
  const { serverBin, repoRoot, E2E_OWNER_PASSWORD } = await harnessModule();
  const { webDist } = await seededCanvasModule();

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-damaged-"));
  const db = join(dir, "plain.db");
  const fixture = join(repoRoot, "packages/e2e/fixtures/demo.paprika.json");
  const badId = "ws-corrupt-bdd";
  const badName = "Damaged Workspace";

  try {
    // 1. Import a valid workspace + copy with a distinct ID into a plaintext SQLite DB.
    execFileSync(serverBin, ["import", fixture, "--db", db], { stdio: ["ignore", "pipe", "pipe"] });
    const rawDoc = JSON.parse(readFileSync(fixture, "utf8")) as Record<string, unknown>;
    rawDoc.id = badId;
    rawDoc.name = badName;
    const badFile = join(dir, "bad.paprika.json");
    writeFileSync(badFile, JSON.stringify(rawDoc));
    execFileSync(serverBin, ["import", badFile, "--db", db], { stdio: ["ignore", "pipe", "pipe"] });

    // 2. Corrupt the second workspace directly in SQLite (same corruption as store_invalid_test.go).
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

    // 3. Start isolated Go server and complete owner setup to obtain a session cookie.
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
    assert.ok(setupVal, "isolated server did not issue paprika_setup cookie");
    const setupCookie = `paprika_setup=${setupVal}`;

    const setupRes = await fetch(`${url}/api/auth/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", Cookie: setupCookie },
      body: JSON.stringify({ name: "BDD Owner", password: E2E_OWNER_PASSWORD }),
    });
    assert.equal(setupRes.status, 200, `isolated server setup failed (${setupRes.status})`);
    const { codes } = (await setupRes.json()) as { codes: string[] };

    const confirmRes = await fetch(`${url}/api/auth/setup/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", Cookie: setupCookie },
      body: JSON.stringify({ code: codes[0] }),
    });
    assert.equal(confirmRes.status, 200, `setup confirmation failed (${confirmRes.status})`);
    const sessionVal = extractCookieValue(confirmRes, "paprika_session");
    assert.ok(sessionVal, "setup confirmation did not issue paprika_session cookie");
    state.cookie = `paprika_session=${sessionVal}`;

    // 4. Authenticate browser on the isolated server and open the overview screen.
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

Then("the card displays the {string} state with an error preview", async function (this: PaprikaWorld, _state: string) {
  const state = this.data.damagedServer as DamagedServerState | undefined;
  assert.ok(state, "damaged workspace server was not initialized");
  const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);
  await card.waitFor({ state: "visible", timeout: 10_000 });
  assert.notEqual(
    await card.getAttribute("data-damaged"),
    null,
    "damaged workspace card is missing the data-damaged attribute",
  );
  const text = await card.innerText();
  assert.ok(
    text.includes("Danificado") || text.includes("Damaged"),
    `damaged badge missing on card: ${JSON.stringify(text)}`,
  );
  assert.ok(
    text.includes("Documento não pode ser aberto") || text.includes("Document cannot be opened"),
    `error preview missing on card: ${JSON.stringify(text)}`,
  );
});

Then("opening and drag-and-drop are disabled", async function (this: PaprikaWorld) {
  const state = this.data.damagedServer as DamagedServerState | undefined;
  assert.ok(state, "damaged workspace server was not initialized");
  const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);

  // The damaged card does not render an open button (nor navigate on click) and keeps data-damaged
  // (guard in use-workspace-drag.ts that blocks starting drag-and-drop).
  assert.equal(await card.getByRole("button", { name: state.badName, exact: true }).count(), 0);
  assert.notEqual(await card.getAttribute("data-damaged"), null);
  assert.notEqual(await card.getAttribute("draggable"), "true");

  const urlBefore = this.page.url();
  await card.click({ position: { x: 40, y: 40 } });
  await this.page.waitForTimeout(300);
  assert.equal(this.page.url(), urlBefore, "clicking a damaged card should not open the canvas");

  // Also confirm on the server that opening the damaged workspace is rejected with 422.
  const openRes = await fetch(`${state.url}/api/workspaces/${encodeURIComponent(state.badId)}/open`, {
    method: "POST",
    headers: { Cookie: state.cookie },
  });
  assert.equal(openRes.status, 422, `POST /open on damaged workspace should return 422, got ${openRes.status}`);
});

Then(
  /^the restricted menu offers Export stored JSON, Archive\/Restore, and Delete$/,
  async function (this: PaprikaWorld) {
    const state = this.data.damagedServer as DamagedServerState | undefined;
    assert.ok(state, "damaged workspace server was not initialized");
    const card = this.page.locator(`[data-workspace-id="${state.badId}"]`);
    await card.getByRole("button", { name: "Mais ações" }).click();

    const menu = this.page.getByRole("menu");
    await menu.waitFor({ state: "visible", timeout: 5_000 });
    const labels = (await menu.getByRole("menuitem").allTextContents()).map((s) => s.trim());

    assert.ok(
      labels.some((l) => l.includes("Exportar JSON armazenado") || l.includes("Export stored JSON")),
      `Export stored JSON item missing from menu: ${JSON.stringify(labels)}`,
    );
    assert.ok(
      labels.some((l) => l.includes("Arquivar") || l.includes("Restaurar") || l.includes("Archive") || l.includes("Restore")),
      `Archive/Restore item missing from menu: ${JSON.stringify(labels)}`,
    );
    assert.ok(
      labels.some((l) => l.includes("Excluir") || l.includes("Delete")),
      `Delete item missing from menu: ${JSON.stringify(labels)}`,
    );
    // Healthy workspace actions must not appear in the restricted menu.
    for (const forbidden of ["Abrir", "Renomear", "Favoritar", "Adicionar capa", "Trocar capa"]) {
      assert.ok(
        !labels.some((l) => l.includes(forbidden)),
        `action "${forbidden}" should not be in the restricted menu: ${JSON.stringify(labels)}`,
      );
    }

    // Validate the recovery route GET /api/workspaces/:id/raw.
    const rawRes = await fetch(`${state.url}/api/workspaces/${encodeURIComponent(state.badId)}/raw`, {
      headers: { Cookie: state.cookie },
    });
    assert.equal(rawRes.status, 200, `GET /raw should return 200, got ${rawRes.status}`);
    const cd = rawRes.headers.get("content-disposition") ?? "";
    assert.ok(cd.includes(".paprika.json"), `unexpected content-disposition: ${cd}`);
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
      console.error("[bdd] damaged server cleanup failed:", err);
    }
  }
});

// ---------------------------------------------------------------- MCP: delete_workspace and set_workspace_cover

interface RawToolResult {
  isError?: boolean;
  content: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

async function ensureOverviewAgent(world: PaprikaWorld) {
  if (!world.agent) {
    const { connectAgent } = await seededCanvasModule();
    world.agent = await connectAgent(world.url, "bdd-overview-agent", world.clients);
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
  "the agent requests delete_workspace without a token for {string}",
  async function (this: PaprikaWorld, name: string) {
    const id = await workspaceIdByName(this, name);
    this.data.mcpDeleteTargetId = id;
    this.data.mcpDeleteTargetName = name;
    this.data.mcpDeleteAsk = await callOverviewToolRaw(this, "delete_workspace", { id });
  },
);

Then("MCP returns a single-use confirmation token and keeps the workspace", async function (this: PaprikaWorld) {
  const ask = this.data.mcpDeleteAsk as RawToolResult | undefined;
  assert.ok(ask, "delete_workspace (step 1) was not called");
  assert.ok(!ask.isError, `delete_workspace step 1 failed: ${toolText(ask)}`);
  assert.equal(ask.structuredContent?.needsConfirmation, true, "expected needsConfirmation: true");
  const token = String(ask.structuredContent?.confirmToken ?? "");
  assert.match(token, /^[0-9a-f]{32}$/, `unexpected confirmToken: ${JSON.stringify(token)}`);
  this.data.mcpDeleteToken = token;

  const list = await listWorkspaces(this);
  assert.ok(
    list.some((w) => w.id === this.data.mcpDeleteTargetId),
    "workspace was deleted before token confirmation",
  );
});

When("the agent tries to reuse that token on another workspace", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  const other = list.find((w) => w.id !== this.data.mcpDeleteTargetId);
  assert.ok(other, "no other workspace available to test token scope");
  this.data.mcpDeleteOtherId = other.id;
  this.data.mcpDeleteWrongScope = await callOverviewToolRaw(this, "delete_workspace", {
    id: other.id,
    confirmToken: this.data.mcpDeleteToken,
  });
});

Then("deletion with a token from another scope is rejected", async function (this: PaprikaWorld) {
  const wrong = this.data.mcpDeleteWrongScope as RawToolResult | undefined;
  assert.ok(wrong, "delete_workspace with another scope was not executed");
  assert.equal(wrong.isError, true, `should reject token from another workspace: ${toolText(wrong)}`);
  assert.match(toolText(wrong), /not valid/i, `unexpected message: ${toolText(wrong)}`);
  const list = await listWorkspaces(this);
  assert.equal(list.length, 2, "no workspace should have been deleted with an out-of-scope token");
});

When("the agent confirms delete_workspace with the issued token", async function (this: PaprikaWorld) {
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
  "the workspace {string} is deleted and reusing the token fails",
  async function (this: PaprikaWorld, _name: string) {
    const confirm = this.data.mcpDeleteConfirm as RawToolResult | undefined;
    assert.ok(confirm && !confirm.isError, `delete_workspace confirmation failed: ${confirm ? toolText(confirm) : ""}`);
    const list = await listWorkspaces(this);
    assert.ok(
      !list.some((w) => w.id === this.data.mcpDeleteTargetId),
      "target workspace still exists after confirmation",
    );
    const reuse = this.data.mcpDeleteReuse as RawToolResult | undefined;
    assert.ok(reuse, "token reuse attempt was not executed");
    assert.equal(reuse.isError, true, `reusing the token should fail: ${toolText(reuse)}`);
    assert.match(toolText(reuse), /confirmToken is not valid|not valid/i, `unexpected reuse error: ${toolText(reuse)}`);
  },
);

When("the agent tries to delete the only remaining workspace via MCP", async function (this: PaprikaWorld) {
  const list = await listWorkspaces(this);
  assert.equal(list.length, 1, `expected exactly 1 remaining workspace, found ${list.length}`);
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

Then("deleting the last workspace via MCP is rejected", async function (this: PaprikaWorld) {
  const res = this.data.mcpDeleteLastResult as RawToolResult | undefined;
  assert.ok(res, "attempt to delete last workspace was not executed");
  assert.equal(res.isError, true, `deleting the last workspace should fail: ${toolText(res)}`);
  const list = await listWorkspaces(this);
  assert.equal(list.length, 1, "the last workspace cannot be deleted");
  assert.equal(list[0]!.id, this.data.mcpLastWsId);
});

const VALID_1X1_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

When(
  "the agent sets a valid PNG image as the active workspace cover via set_workspace_cover",
  async function (this: PaprikaWorld) {
    const id = await activeWorkspaceId(this);
    this.data.coverWsId = id;
    this.data.coverPngResult = await callOverviewToolRaw(this, "set_workspace_cover", {
      id,
      image: `data:image/png;base64,${VALID_1X1_PNG_BASE64}`,
    });
  },
);

Then(/^the workspace cover is saved and served as image\/png$/, async function (this: PaprikaWorld) {
  const res = this.data.coverPngResult as RawToolResult | undefined;
  assert.ok(res && !res.isError, `set_workspace_cover with PNG failed: ${res ? toolText(res) : ""}`);
  const ws = res.structuredContent?.workspace as { cover?: string | null } | undefined;
  assert.ok(ws?.cover, `cover missing in set_workspace_cover response: ${JSON.stringify(res.structuredContent)}`);

  const imgRes = await this.session!.external.fetch(ws.cover);
  assert.equal(imgRes.status, 200, `GET ${ws.cover} failed (${imgRes.status})`);
  assert.equal(imgRes.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await imgRes.arrayBuffer());
  assert.ok(bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
});

When(
  "the agent tries to set an SVG as the active workspace cover via set_workspace_cover",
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

Then("MCP rejects the SVG as a cover", async function (this: PaprikaWorld) {
  const res = this.data.coverSvgResult as RawToolResult | undefined;
  assert.ok(res, "set_workspace_cover with SVG was not called");
  assert.equal(res.isError, true, `SVG should be rejected as a cover: ${toolText(res)}`);
});
