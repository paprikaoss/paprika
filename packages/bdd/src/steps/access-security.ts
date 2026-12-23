import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ExternalServer } from "../../../e2e/test/harness.js";
import { PaprikaWorld } from "../world.js";

type BrowserContext = Awaited<ReturnType<NonNullable<PaprikaWorld["session"]>["browser"]["newContext"]>>;

/**
 * BDD steps for access security (RF-09 / Gap G6).
 * Exercises the real Go binary `server/bin/paprika` in isolated instances
 * (`--port 0` in temporary directories), with guaranteed cleanup in the `After` hook.
 */

type ToolCallResult = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
};

interface SecurityState {
  servers: ExternalServer[];
  contexts: BrowserContext[];
  dirs: string[];
  setupServer?: ExternalServer;
  setupLink?: string;
  setupLinkStderr?: string;
  setupPassword?: string;
  backoffServer?: ExternalServer;
  backoffFirstStatus?: number;
  backoffFirstRetryAfter?: number;
  totpServer?: ExternalServer;
  totpSecret?: Buffer;
  totpEnabledStep?: number;
  totpUsedCode?: string;
  totpUnlockStatus?: number;
  totpUnlockCookie?: string;
  keyFilePath?: string;
  keyFileOriginal?: string;
  keyFileResult?: { status: number; stdout: string; stderr: string };
  keyFileNewPath?: string;
  agentToken?: string;
  agentClient?: Client;
  lastReadResult?: ToolCallResult;
  lastWriteResult?: ToolCallResult;
  lastCommentResults?: { chat: ToolCallResult; pin: ToolCallResult };
  versionBeforeWrite?: number;
  unauthMcpStatus?: number;
  unauthMcpWwwAuth?: string;
  healthStatus?: number;
  healthBody?: unknown;
}

function secState(world: PaprikaWorld): SecurityState {
  if (!world.data.security) {
    world.data.security = {
      servers: [],
      contexts: [],
      dirs: [],
    } satisfies SecurityState;
  }
  return world.data.security as SecurityState;
}

// Dynamic import: avoids CJS require() of ESM/vitest modules by cucumber-js (pitfall #1).
async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function localeModule() {
  return import("../../../e2e/test/e2e/locale.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function runPaprika(serverBin: string, args: string[], input?: string): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(serverBin, args, {
    encoding: "utf8",
    input,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
  if (res.error) throw res.error;
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function extractCookieValue(res: Response, name: string): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const header of setCookies) {
    const pair = header.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return "";
}

function decodeBase32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = input.toUpperCase().replace(/=+$/, "").replace(/[\s-]+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error(`invalid Base32 character: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function totpStep(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / 30);
}

function totpCode(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step), 0);
  const sum = createHmac("sha1", secret).update(msg).digest();
  const off = sum[sum.length - 1]! & 0x0f;
  const bin = ((sum[off]! & 0x7f) << 24) | (sum[off + 1]! << 16) | (sum[off + 2]! << 8) | sum[off + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

function toolResultText(result: ToolCallResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

function portOf(url: string): number {
  const port = Number(new URL(url).port);
  assert.ok(Number.isInteger(port) && port > 0, `invalid port in ${url}`);
  return port;
}

// ---------------------------------------------------------------- Scenario 1: setup-link

When("I request a setup-link on a login-protected instance", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { startServer, serverBin } = await harnessModule();
  const { webDist } = await seededCanvasModule();

  const srv = await startServer({ fresh: true, webRoot: webDist });
  state.servers.push(srv);
  state.setupServer = srv;

  const port = portOf(srv.url);
  const stateRes = await fetch(`${srv.url}/api/auth/state`);
  assert.equal(stateRes.status, 200);
  const authState = (await stateRes.json()) as { login: boolean; state: string };
  assert.equal(authState.login, true);
  assert.equal(authState.state, "setup");

  const cli = runPaprika(serverBin, ["setup-link", "--port", String(port)]);
  assert.equal(cli.status, 0, `setup-link failed (${cli.status}): ${cli.stdout}${cli.stderr}`);
  state.setupLink = cli.stdout.trim();
  state.setupLinkStderr = cli.stderr;
});

Then("I receive a single-use link valid for 10 minutes", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.setupLink, "setup-link did not return a URL");
  assert.ok(state.setupServer, "setup server not started");

  const port = portOf(state.setupServer.url);
  const expectedPrefix = `http://localhost:${port}/?setup=`;
  assert.ok(state.setupLink.startsWith(expectedPrefix), `unexpected setup link: ${state.setupLink}`);
  assert.match(state.setupLink.slice(expectedPrefix.length), /^[A-Za-z0-9_-]+$/, `unexpected setup token: ${state.setupLink}`);
  assert.match(state.setupLinkStderr ?? "", /uma vez/i, `stderr missing single-use notice: ${state.setupLinkStderr}`);
  assert.match(state.setupLinkStderr ?? "", /10 minutos/i, `stderr missing 10-minute TTL notice: ${state.setupLinkStderr}`);
});

Then("I complete the password setup in the browser", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.setupServer && state.setupLink, "setup-link not prepared");
  assert.ok(this.session, "browser not initialized by hook");

  const { serverBin } = await harnessModule();
  const { pinLocale } = await localeModule();

  const context = await this.session.browser.newContext({ viewport: { width: 1280, height: 800 } });
  state.contexts.push(context);
  const page = await context.newPage();
  await pinLocale(page, "pt-BR");

  // Open the single-use link in the browser (redirects to / and sets the paprika_setup cookie).
  await page.goto(state.setupLink);
  await page.getByRole("heading", { name: "Crie o perfil do dono" }).waitFor({ state: "visible", timeout: 15_000 });

  // The same link is already consumed: a second anonymous visit does not receive a setup cookie.
  const reuseRes = await fetch(state.setupLink, { redirect: "manual" });
  assert.equal(extractCookieValue(reuseRes, "paprika_setup"), "", "single-use link must not reserve setup twice");

  // Requesting a new setup-link while setup is already reserved must fail.
  const secondLink = runPaprika(serverBin, ["setup-link", "--port", String(portOf(state.setupServer.url))]);
  assert.notEqual(secondLink.status, 0, "second setup-link should fail while setup is already reserved");

  // Complete the owner creation wizard and confirm a recovery code.
  const password = "bdd-setup-password-2026";
  state.setupPassword = password;
  await page.getByLabel("Seu nome", { exact: true }).fill("BDD Operator");
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByLabel("Repita a senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.getByRole("heading", { name: "Guarde os códigos de recuperação" }).waitFor({ state: "visible", timeout: 15_000 });
  const firstCode = (await page.getByRole("list", { name: "Códigos de recuperação" }).locator("code").first().innerText()).trim();
  assert.ok(firstCode.length >= 10, `unexpected recovery code: ${firstCode}`);
  await page.getByLabel("Digite um dos códigos para continuar", { exact: true }).fill(firstCode);
  await page.getByRole("button", { name: "Continuar" }).click();

  // Optional wizard steps: 2FA (Skip), Automatic backup (Continue), Agent (Skip).
  await page.getByRole("heading", { name: "Verificação em duas etapas" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Pular" }).click();
  await page.getByRole("heading", { name: "Backup automático" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("heading", { name: "Conecte um agente (opcional)" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Pular" }).click();

  await page.getByRole("button", { name: /Novo workspace/ }).waitFor({ state: "visible", timeout: 15_000 });

  // Active HttpOnly session, unlocked state, and keyring with 0600 permissions.
  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => c.name === "paprika_session");
  assert.ok(sessionCookie?.value, "paprika_session cookie not issued after setup");
  assert.equal(sessionCookie.httpOnly, true, "paprika_session cookie must be HttpOnly");

  const finalStateRes = await fetch(`${state.setupServer.url}/api/auth/state`, {
    headers: { Cookie: `paprika_session=${sessionCookie.value}` },
  });
  const finalState = (await finalStateRes.json()) as { state: string; authenticated: boolean };
  assert.equal(finalState.state, "unlocked");
  assert.equal(finalState.authenticated, true);

  const keysPath = `${state.setupServer.db}.keys`;
  assert.equal(existsSync(keysPath), true, `keyring ${keysPath} was not written`);
  assert.equal(statSync(keysPath).mode & 0o777, 0o600, "keyring must have 0600 permissions");
});

// ---------------------------------------------------------------- Scenario 2: 5 failures -> 429 with increasing backoff

When("the wrong password is entered 5 times in a row", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { startServer } = await harnessModule();

  const srv = await startServer();
  state.servers.push(srv);
  state.backoffServer = srv;

  // Lock the instance to exercise the real unlock flow.
  const lockRes = await srv.fetch("/api/auth/lock", { method: "POST" });
  assert.equal(lockRes.status, 200, `failed to lock instance: ${lockRes.status}`);

  for (let i = 0; i < 5; i++) {
    const res = await fetch(`${srv.url}/api/auth/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: `wrong-password-${i}-xxxx` }),
    });
    assert.equal(res.status, 401, `attempt ${i + 1} should return 401, got ${res.status}`);
  }

  // Immediate 6th attempt should hit 429 lockout with Retry-After >= 1.
  const blocked = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "another-wrong-password-xxxx" }),
  });
  state.backoffFirstStatus = blocked.status;
  state.backoffFirstRetryAfter = Number(blocked.headers.get("retry-after") ?? "0");
});

Then("login returns 429 with increasing backoff", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.backoffServer, "backoff server not started");
  assert.equal(state.backoffFirstStatus, 429, `expected 429 after 5 failures, got ${state.backoffFirstStatus}`);
  const firstWait = state.backoffFirstRetryAfter ?? 0;
  assert.ok(firstWait >= 1, `invalid initial Retry-After: ${firstWait}`);

  // Wait for the first backoff window to expire, fail once more, and confirm backoff grows.
  await new Promise((r) => setTimeout(r, firstWait * 1000 + 200));

  const sixthFail = await fetch(`${state.backoffServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "sixth-wrong-password-xxxx" }),
  });
  assert.equal(sixthFail.status, 401, `after waiting ${firstWait}s, next failure should return 401, got ${sixthFail.status}`);

  const secondBlocked = await fetch(`${state.backoffServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "seventh-blocked-attempt" }),
  });
  assert.equal(secondBlocked.status, 429, `expected 429 after 6th failure, got ${secondBlocked.status}`);
  const secondWait = Number(secondBlocked.headers.get("retry-after") ?? "0");
  assert.ok(secondWait > firstWait, `backoff should increase: first=${firstWait}s, second=${secondWait}s`);
});

// ---------------------------------------------------------------- Scenario 3: 6-digit / 30s TOTP + replay rejection

Given("TOTP two-factor authentication is enabled on the instance", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { startServer, E2E_OWNER_PASSWORD } = await harnessModule();

  const srv = await startServer();
  state.servers.push(srv);
  state.totpServer = srv;

  const setupRes = await srv.fetch("/api/auth/2fa/setup", { method: "POST" });
  assert.equal(setupRes.status, 200, `2fa/setup failed: ${setupRes.status}`);
  const { secret: encodedSecret, uri } = (await setupRes.json()) as { secret: string; uri: string };
  assert.match(uri, /^otpauth:\/\/totp\/Paprika:/, `invalid otpauth URI: ${uri}`);

  const secret = decodeBase32(encodedSecret);
  assert.equal(secret.length, 20, "TOTP secret must be 20 bytes");
  state.totpSecret = secret;

  // Enable using the previous step (step - 1, accepted within +-1 skew),
  // leaving the current step free for immediate unlock without waiting 30s.
  let enabledStep = totpStep(Date.now()) - 1;
  let enableRes = await srv.fetch("/api/auth/2fa/enable", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: totpCode(secret, enabledStep) }),
  });
  if (enableRes.status === 401) {
    // If the clock crossed a 30s boundary right during the call, recalculate once.
    enabledStep = totpStep(Date.now()) - 1;
    enableRes = await srv.fetch("/api/auth/2fa/enable", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: totpCode(secret, enabledStep) }),
    });
  }
  if (enableRes.status !== 200) {
    assert.fail(`2fa/enable failed: ${enableRes.status} ${await enableRes.text()}`);
  }
  state.totpEnabledStep = enabledStep;

  // Lock the instance and confirm password-only and out-of-window codes are rejected.
  const lockRes = await srv.fetch("/api/auth/lock", { method: "POST" });
  assert.equal(lockRes.status, 200);

  const noCodeRes = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD }),
  });
  assert.equal(noCodeRes.status, 401);
  const noCodeBody = (await noCodeRes.json()) as { twoFactor?: boolean };
  assert.equal(noCodeBody.twoFactor, true, "unlock without TOTP must signal twoFactor: true");

  const staleCode = totpCode(secret, enabledStep - 5);
  const staleRes = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: staleCode }),
  });
  assert.equal(staleRes.status, 401, "TOTP code outside the 30s window should be rejected");
});

When("I submit the current TOTP code", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer && state.totpSecret && state.totpEnabledStep !== undefined, "TOTP not initialized");
  const { E2E_OWNER_PASSWORD } = await harnessModule();

  const currentStep = Math.max(state.totpEnabledStep + 1, totpStep(Date.now()));
  const code = totpCode(state.totpSecret, currentStep);
  assert.match(code, /^\d{6}$/, `TOTP code must have 6 digits: ${code}`);
  state.totpUsedCode = code;

  const unlockRes = await fetch(`${state.totpServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: code }),
  });
  state.totpUnlockStatus = unlockRes.status;
  state.totpUnlockCookie = extractCookieValue(unlockRes, "paprika_session");
});

Then("the second factor is accepted", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer, "TOTP server not started");
  assert.equal(state.totpUnlockStatus, 200, `unlock with current TOTP failed: ${state.totpUnlockStatus}`);
  assert.ok(state.totpUnlockCookie, "paprika_session cookie not issued after TOTP unlock");

  const docRes = await fetch(`${state.totpServer.url}/api/document`, {
    headers: { Cookie: `paprika_session=${state.totpUnlockCookie}` },
  });
  assert.equal(docRes.status, 200, "TOTP-authenticated session should access /api/document");
});

Then("reusing the same TOTP code is rejected", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer && state.totpUsedCode, "previous TOTP code missing");
  const { E2E_OWNER_PASSWORD } = await harnessModule();

  const replayRes = await fetch(`${state.totpServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: state.totpUsedCode }),
  });
  assert.equal(replayRes.status, 401, `reusing the same TOTP code should return 401, got ${replayRes.status}`);
});

// ---------------------------------------------------------------- Scenario 4: key-file never overwrites

When("I run key-file with --out pointing to an existing file", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { serverBin, E2E_OWNER_PASSWORD } = await harnessModule();
  assert.ok(this.session, "session not initialized");

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-keyfile-"));
  state.dirs.push(dir);

  const existingPath = join(dir, "existing-key.key");
  const originalContent = "sentinel-original-key-do-not-overwrite\n";
  writeFileSync(existingPath, originalContent, { mode: 0o600 });

  state.keyFilePath = existingPath;
  state.keyFileOriginal = originalContent;
  state.keyFileResult = runPaprika(
    serverBin,
    ["key-file", "--db", this.session.external.db, "--out", existingPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );

  // Also verify that a fresh destination writes properly with 0600 permissions.
  const freshPath = join(dir, "fresh-key.key");
  const createRes = runPaprika(
    serverBin,
    ["key-file", "--db", this.session.external.db, "--out", freshPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(createRes.status, 0, `key-file on fresh path failed (${createRes.status}): ${createRes.stdout}${createRes.stderr}`);
  state.keyFileNewPath = freshPath;
});

Then("the key-file command fails without overwriting the file", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.keyFileResult && state.keyFilePath && state.keyFileOriginal !== undefined, "key-file was not run");

  assert.notEqual(state.keyFileResult.status, 0, "key-file should fail when --out already exists");
  assert.match(
    `${state.keyFileResult.stdout}${state.keyFileResult.stderr}`,
    /já existe/i,
    `expected 'já existe' message missing: ${state.keyFileResult.stdout}${state.keyFileResult.stderr}`,
  );
  assert.equal(readFileSync(state.keyFilePath, "utf8"), state.keyFileOriginal, "existing file was modified");

  assert.ok(state.keyFileNewPath && existsSync(state.keyFileNewPath), "new key-file output was not created");
  assert.equal(statSync(state.keyFileNewPath).mode & 0o777, 0o600, "new key-file must have 0600 permissions");
});

// ---------------------------------------------------------------- Scenarios 5 and 6: viewer / commenter agent tokens

Given("I created an agent token {string} with scope {string}", async function (this: PaprikaWorld, name: string, scope: string) {
  const state = secState(this);
  assert.ok(this.session, "session not initialized");
  assert.ok(scope === "viewer" || scope === "commenter" || scope === "editor", `invalid scope: ${scope}`);

  const { mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const res = await this.session.external.fetch("/api/auth/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, scope }),
  });
  if (res.status !== 201) {
    assert.fail(`agent token creation failed: ${res.status} ${await res.text()}`);
  }
  const payload = (await res.json()) as { token: string; agent: { name: string; scope: string } };
  assert.ok(payload.token.startsWith("ppk_"), `agent token must start with ppk_: ${payload.token.slice(0, 8)}`);
  assert.equal(payload.agent.scope, scope);
  state.agentToken = payload.token;

  const client = new Client({ name, version: "0" });
  await client.connect(mcpTransport(this.url, { Authorization: `Bearer ${payload.token}` }));
  this.clients.push(client);
  state.agentClient = client;
});

When("the token-authenticated agent calls get_document_outline", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.agentClient, "agent MCP client not connected");
  state.lastReadResult = (await state.agentClient.callTool({
    name: "get_document_outline",
    arguments: {},
  })) as ToolCallResult;
});

Then("the MCP read call is accepted", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.lastReadResult, "no read call recorded");
  assert.notEqual(state.lastReadResult.isError, true, `read rejected: ${toolResultText(state.lastReadResult)}`);
  assert.match(toolResultText(state.lastReadResult), /Demo Paprika/, "outline did not return the expected workspace");
});

When("the token-authenticated agent posts a chat message and replies to a pin", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(this.session && state.agentClient, "session or MCP agent not connected");

  // Create a real pin as the owner so the commenter agent can reply to its thread.
  const pinRes = await this.session.external.fetch("/api/pins", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      nodeId: "login",
      region: { x: 10, y: 10, width: 40, height: 40 },
      text: "Review button contrast",
    }),
  });
  if (pinRes.status !== 201) {
    assert.fail(`failed to create pin: ${pinRes.status} ${await pinRes.text()}`);
  }
  const { pin } = (await pinRes.json()) as { pin: { id: string } };
  assert.ok(pin?.id, "created pin missing id");

  const chat = (await state.agentClient.callTool({
    name: "post_chat",
    arguments: { text: "Comment sent by the commenter agent" },
  })) as ToolCallResult;

  const pinReply = (await state.agentClient.callTool({
    name: "act_on_pin",
    arguments: { action: "reply", id: pin.id, text: "Reply from commenter agent on pin" },
  })) as ToolCallResult;

  state.lastCommentResults = { chat, pin: pinReply };
});

Then("the MCP comment actions are accepted", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.lastCommentResults, "comment actions not recorded");
  assert.notEqual(
    state.lastCommentResults.chat.isError,
    true,
    `post_chat failed for commenter: ${toolResultText(state.lastCommentResults.chat)}`,
  );
  assert.notEqual(
    state.lastCommentResults.pin.isError,
    true,
    `act_on_pin failed for commenter: ${toolResultText(state.lastCommentResults.pin)}`,
  );
});

When("the token-authenticated agent attempts to call create_nodes", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(this.session && state.agentClient, "session or MCP agent not connected");

  state.versionBeforeWrite = await this.session.external.version();
  state.lastWriteResult = (await state.agentClient.callTool({
    name: "create_nodes",
    arguments: {
      nodes: [{ type: "rect", name: "Blocked Mutation", x: 20, y: 20, width: 80, height: 40 }],
    },
  })) as ToolCallResult;
});

Then("the MCP write is rejected by the {string} scope", async function (this: PaprikaWorld, scope: string) {
  const state = secState(this);
  assert.ok(this.session && state.lastWriteResult, "write attempt not recorded");
  assert.equal(state.lastWriteResult.isError, true, `create_nodes should be rejected for scope ${scope}`);
  const resultText = toolResultText(state.lastWriteResult);
  assert.ok(
    resultText.toLowerCase().includes(scope.toLowerCase()),
    `rejection message does not name scope ${scope}: ${resultText}`,
  );
  assert.equal(await this.session.external.version(), state.versionBeforeWrite, "document must not have been modified");
});

// ---------------------------------------------------------------- Scenario 7: /mcp 401 vs /api/health and paprika health

When("I send an unauthenticated request to the MCP endpoint", async function (this: PaprikaWorld) {
  const state = secState(this);
  const res = await fetch(`${this.url}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  state.unauthMcpStatus = res.status;
  state.unauthMcpWwwAuth = res.headers.get("www-authenticate") ?? "";
});

Then("the MCP endpoint responds 401 requiring Bearer", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.equal(state.unauthMcpStatus, 401, `expected 401 on unauthenticated /mcp, got ${state.unauthMcpStatus}`);
  assert.match(state.unauthMcpWwwAuth ?? "", /Bearer/i, `WWW-Authenticate missing Bearer: ${state.unauthMcpWwwAuth}`);
});

When("I query the health endpoint without authentication", async function (this: PaprikaWorld) {
  const state = secState(this);
  const res = await fetch(`${this.url}/api/health`);
  state.healthStatus = res.status;
  state.healthBody = await res.json();
});

Then("the health endpoint responds only with ok true", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.equal(state.healthStatus, 200, `expected 200 on /api/health, got ${state.healthStatus}`);
  assert.deepEqual(state.healthBody, { ok: true }, `unauthenticated health must not expose extra metadata: ${JSON.stringify(state.healthBody)}`);
});

Then("the paprika health command confirms the instance is healthy", async function (this: PaprikaWorld) {
  const { serverBin } = await harnessModule();
  const port = portOf(this.url);
  const res = runPaprika(serverBin, ["health", "--port", String(port)]);
  assert.equal(res.status, 0, `paprika health failed (${res.status}): ${res.stdout}${res.stderr}`);
});

// ---------------------------------------------------------------- Cleanup

After(async function (this: PaprikaWorld) {
  const state = this.data.security as SecurityState | undefined;
  if (!state) return;

  for (const context of state.contexts) {
    try {
      await context.close();
    } catch (err) {
      console.error("[bdd] security browser context cleanup failed:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] security server cleanup failed:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] security temp directory cleanup failed:", err);
    }
  }
});
