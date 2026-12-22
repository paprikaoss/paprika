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
 * Steps BDD de segurança de acesso (RF-09 / Gap G6).
 * Exercita o binário Go real `server/bin/paprika` em instâncias isoladas
 * (`--port 0` em diretórios temporários), com limpeza garantida no hook `After`.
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

// Import dinâmico: evita require() de módulos ESM/vitest pelo cucumber-js (pitfall #1).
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
    if (idx === -1) throw new Error(`caractere Base32 inválido: ${ch}`);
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
  assert.ok(Number.isInteger(port) && port > 0, `porta inválida em ${url}`);
  return port;
}

// ---------------------------------------------------------------- Cenário 1: setup-link

When("solicito um setup-link em uma instância com login", async function (this: PaprikaWorld) {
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
  assert.equal(cli.status, 0, `setup-link falhou (${cli.status}): ${cli.stdout}${cli.stderr}`);
  state.setupLink = cli.stdout.trim();
  state.setupLinkStderr = cli.stderr;
});

Then("recebo um link de uso único com validade de 10 minutos", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.setupLink, "setup-link não retornou URL");
  assert.ok(state.setupServer, "servidor de setup não iniciado");

  const port = portOf(state.setupServer.url);
  assert.match(
    state.setupLink,
    new RegExp(`^http://localhost:${port}/\\?setup=[A-Za-z0-9_-]+$`),
    `link inesperado: ${state.setupLink}`,
  );
  assert.match(state.setupLinkStderr ?? "", /uma vez/i, `stderr sem aviso de uso único: ${state.setupLinkStderr}`);
  assert.match(state.setupLinkStderr ?? "", /10 minutos/i, `stderr sem validade de 10 minutos: ${state.setupLinkStderr}`);
});

Then("concluo a configuração da senha no navegador", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.setupServer && state.setupLink, "setup-link não preparado");
  assert.ok(this.session, "browser não inicializado pelo hook");

  const { serverBin } = await harnessModule();
  const { pinLocale } = await localeModule();

  const context = await this.session.browser.newContext({ viewport: { width: 1280, height: 800 } });
  state.contexts.push(context);
  const page = await context.newPage();
  await pinLocale(page, "pt-BR");

  // Abre o link de uso único no navegador (redireciona para / e grava o cookie paprika_setup).
  await page.goto(state.setupLink);
  await page.getByRole("heading", { name: "Crie o perfil do dono" }).waitFor({ state: "visible", timeout: 15_000 });

  // O mesmo link já foi consumido: segunda visita anônima não recebe cookie de setup.
  const reuseRes = await fetch(state.setupLink, { redirect: "manual" });
  assert.equal(extractCookieValue(reuseRes, "paprika_setup"), "", "link de uso único não pode reservar o setup duas vezes");

  // Novo setup-link enquanto o setup está reservado deve ser recusado.
  const secondLink = runPaprika(serverBin, ["setup-link", "--port", String(portOf(state.setupServer.url))]);
  assert.notEqual(secondLink.status, 0, "segundo setup-link deveria falhar com setup já reservado");

  // Preenche o wizard de criação do dono e confirma um código de recuperação.
  const password = "bdd-setup-password-2026";
  state.setupPassword = password;
  await page.getByLabel("Seu nome", { exact: true }).fill("Operador BDD");
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByLabel("Repita a senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.getByRole("heading", { name: "Guarde os códigos de recuperação" }).waitFor({ state: "visible", timeout: 15_000 });
  const firstCode = (await page.getByRole("list", { name: "Códigos de recuperação" }).locator("code").first().innerText()).trim();
  assert.ok(firstCode.length >= 10, `código de recuperação inesperado: ${firstCode}`);
  await page.getByLabel("Digite um dos códigos para continuar", { exact: true }).fill(firstCode);
  await page.getByRole("button", { name: "Continuar" }).click();

  // Etapas opcionais: 2FA (Pular), Backup automático (Continuar), Agente (Pular).
  await page.getByRole("heading", { name: "Verificação em duas etapas" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Pular" }).click();
  await page.getByRole("heading", { name: "Backup automático" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("heading", { name: "Conecte um agente (opcional)" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("button", { name: "Pular" }).click();

  await page.getByRole("button", { name: /Novo workspace/ }).waitFor({ state: "visible", timeout: 15_000 });

  // Sessão HttpOnly ativa, estado destravado e chaveiro com permissão 0600.
  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => c.name === "paprika_session");
  assert.ok(sessionCookie?.value, "cookie paprika_session não emitido após setup");
  assert.equal(sessionCookie.httpOnly, true, "cookie paprika_session deve ser HttpOnly");

  const finalStateRes = await fetch(`${state.setupServer.url}/api/auth/state`, {
    headers: { Cookie: `paprika_session=${sessionCookie.value}` },
  });
  const finalState = (await finalStateRes.json()) as { state: string; authenticated: boolean };
  assert.equal(finalState.state, "unlocked");
  assert.equal(finalState.authenticated, true);

  const keysPath = `${state.setupServer.db}.keys`;
  assert.equal(existsSync(keysPath), true, `chaveiro ${keysPath} não foi gravado`);
  assert.equal(statSync(keysPath).mode & 0o777, 0o600, "chaveiro deve ter permissão 0600");
});

// ---------------------------------------------------------------- Cenário 2: 5 falhas → 429 com backoff crescente

When("erra a senha 5 vezes seguidas", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { startServer } = await harnessModule();

  const srv = await startServer();
  state.servers.push(srv);
  state.backoffServer = srv;

  // Trava a instância para exercitar o fluxo de desbloqueio real.
  const lockRes = await srv.fetch("/api/auth/lock", { method: "POST" });
  assert.equal(lockRes.status, 200, `falha ao travar instância: ${lockRes.status}`);

  for (let i = 0; i < 5; i++) {
    const res = await fetch(`${srv.url}/api/auth/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: `senha-incorreta-${i}-xxxx` }),
    });
    assert.equal(res.status, 401, `tentativa ${i + 1} deveria retornar 401, retornou ${res.status}`);
  }

  // 6ª tentativa imediata deve bater no bloqueio 429 com Retry-After >= 1.
  const blocked = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "outra-senha-errada-xxxx" }),
  });
  state.backoffFirstStatus = blocked.status;
  state.backoffFirstRetryAfter = Number(blocked.headers.get("retry-after") ?? "0");
});

Then("o login retorna 429 com backoff crescente", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.backoffServer, "servidor de backoff não iniciado");
  assert.equal(state.backoffFirstStatus, 429, `esperava 429 após 5 falhas, recebeu ${state.backoffFirstStatus}`);
  const firstWait = state.backoffFirstRetryAfter ?? 0;
  assert.ok(firstWait >= 1, `Retry-After inicial inválido: ${firstWait}`);

  // Aguarda a primeira janela de backoff expirar, erra mais uma vez e confirma que o backoff cresce.
  await new Promise((r) => setTimeout(r, firstWait * 1000 + 200));

  const sixthFail = await fetch(`${state.backoffServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "sexta-senha-errada-xxxx" }),
  });
  assert.equal(sixthFail.status, 401, `após esperar ${firstWait}s, nova falha deveria retornar 401, retornou ${sixthFail.status}`);

  const secondBlocked = await fetch(`${state.backoffServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "setima-tentativa-bloqueada" }),
  });
  assert.equal(secondBlocked.status, 429, `esperava 429 após a 6ª falha, recebeu ${secondBlocked.status}`);
  const secondWait = Number(secondBlocked.headers.get("retry-after") ?? "0");
  assert.ok(secondWait > firstWait, `backoff deveria crescer: primeiro=${firstWait}s, segundo=${secondWait}s`);
});

// ---------------------------------------------------------------- Cenário 3: TOTP 6 dígitos / 30 s + rejeição de reuso

Given("que a verificação em duas etapas TOTP está ativa na instância", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { startServer, E2E_OWNER_PASSWORD } = await harnessModule();

  const srv = await startServer();
  state.servers.push(srv);
  state.totpServer = srv;

  const setupRes = await srv.fetch("/api/auth/2fa/setup", { method: "POST" });
  assert.equal(setupRes.status, 200, `2fa/setup falhou: ${setupRes.status}`);
  const { secret: encodedSecret, uri } = (await setupRes.json()) as { secret: string; uri: string };
  assert.match(uri, /^otpauth:\/\/totp\/Paprika:/, `URI otpauth inválida: ${uri}`);

  const secret = decodeBase32(encodedSecret);
  assert.equal(secret.length, 20, "segredo TOTP deve ter 20 bytes");
  state.totpSecret = secret;

  // Habilita usando o passo anterior (step - 1, aceito dentro do skew ±1),
  // deixando o passo atual (step) livre para o unlock imediato sem esperar 30s.
  let enabledStep = totpStep(Date.now()) - 1;
  let enableRes = await srv.fetch("/api/auth/2fa/enable", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: totpCode(secret, enabledStep) }),
  });
  if (enableRes.status === 401) {
    // Se o relógio virou uma fronteira de 30s exatamente durante a chamada, recalcula uma vez.
    enabledStep = totpStep(Date.now()) - 1;
    enableRes = await srv.fetch("/api/auth/2fa/enable", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: totpCode(secret, enabledStep) }),
    });
  }
  if (enableRes.status !== 200) {
    assert.fail(`2fa/enable falhou: ${enableRes.status} ${await enableRes.text()}`);
  }
  state.totpEnabledStep = enabledStep;

  // Trava a instância e confirma que senha sozinha e código fora da janela são recusados.
  const lockRes = await srv.fetch("/api/auth/lock", { method: "POST" });
  assert.equal(lockRes.status, 200);

  const noCodeRes = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD }),
  });
  assert.equal(noCodeRes.status, 401);
  const noCodeBody = (await noCodeRes.json()) as { twoFactor?: boolean };
  assert.equal(noCodeBody.twoFactor, true, "unlock sem TOTP deve sinalizar twoFactor: true");

  const staleCode = totpCode(secret, enabledStep - 5);
  const staleRes = await fetch(`${srv.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: staleCode }),
  });
  assert.equal(staleRes.status, 401, "código TOTP fora da janela de 30s deveria ser recusado");
});

When("informo o código TOTP vigente", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer && state.totpSecret && state.totpEnabledStep !== undefined, "TOTP não inicializado");
  const { E2E_OWNER_PASSWORD } = await harnessModule();

  const currentStep = Math.max(state.totpEnabledStep + 1, totpStep(Date.now()));
  const code = totpCode(state.totpSecret, currentStep);
  assert.match(code, /^\d{6}$/, `código TOTP deve ter 6 dígitos: ${code}`);
  state.totpUsedCode = code;

  const unlockRes = await fetch(`${state.totpServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: code }),
  });
  state.totpUnlockStatus = unlockRes.status;
  state.totpUnlockCookie = extractCookieValue(unlockRes, "paprika_session");
});

Then("o segundo fator é aceito", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer, "servidor TOTP não iniciado");
  assert.equal(state.totpUnlockStatus, 200, `unlock com TOTP vigente falhou: ${state.totpUnlockStatus}`);
  assert.ok(state.totpUnlockCookie, "cookie paprika_session não emitido após unlock com TOTP");

  const docRes = await fetch(`${state.totpServer.url}/api/document`, {
    headers: { Cookie: `paprika_session=${state.totpUnlockCookie}` },
  });
  assert.equal(docRes.status, 200, "sessão autenticada com TOTP deveria acessar /api/document");
});

Then("o reuso do mesmo código TOTP é rejeitado", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.totpServer && state.totpUsedCode, "código TOTP anterior ausente");
  const { E2E_OWNER_PASSWORD } = await harnessModule();

  const replayRes = await fetch(`${state.totpServer.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD, totp: state.totpUsedCode }),
  });
  assert.equal(replayRes.status, 401, `reuso do mesmo código TOTP deveria retornar 401, retornou ${replayRes.status}`);
});

// ---------------------------------------------------------------- Cenário 4: key-file nunca sobrescreve

When("rodo key-file com --out apontando para arquivo existente", async function (this: PaprikaWorld) {
  const state = secState(this);
  const { serverBin, E2E_OWNER_PASSWORD } = await harnessModule();
  assert.ok(this.session, "sessão não inicializada");

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-keyfile-"));
  state.dirs.push(dir);

  const existingPath = join(dir, "chave-existente.key");
  const originalContent = "sentinela-chave-original-nao-sobrescrever\n";
  writeFileSync(existingPath, originalContent, { mode: 0o600 });

  state.keyFilePath = existingPath;
  state.keyFileOriginal = originalContent;
  state.keyFileResult = runPaprika(
    serverBin,
    ["key-file", "--db", this.session.external.db, "--out", existingPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );

  // Também valida que um destino novo grava corretamente com permissão 0600.
  const freshPath = join(dir, "chave-nova.key");
  const createRes = runPaprika(
    serverBin,
    ["key-file", "--db", this.session.external.db, "--out", freshPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(createRes.status, 0, `key-file em caminho novo falhou (${createRes.status}): ${createRes.stdout}${createRes.stderr}`);
  state.keyFileNewPath = freshPath;
});

Then("o comando falha sem sobrescrever o arquivo", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.keyFileResult && state.keyFilePath && state.keyFileOriginal !== undefined, "key-file não foi executado");

  assert.notEqual(state.keyFileResult.status, 0, "key-file deveria falhar quando --out já existe");
  assert.match(
    `${state.keyFileResult.stdout}${state.keyFileResult.stderr}`,
    /já existe/i,
    `mensagem esperada 'já existe' ausente: ${state.keyFileResult.stdout}${state.keyFileResult.stderr}`,
  );
  assert.equal(readFileSync(state.keyFilePath, "utf8"), state.keyFileOriginal, "arquivo existente foi modificado");

  assert.ok(state.keyFileNewPath && existsSync(state.keyFileNewPath), "arquivo novo de key-file não foi criado");
  assert.equal(statSync(state.keyFileNewPath).mode & 0o777, 0o600, "key-file novo deve ter permissão 0600");
});

// ---------------------------------------------------------------- Cenários 5 e 6: tokens de agente viewer / commenter

Given("que criei um token de agente {string} com escopo {string}", async function (this: PaprikaWorld, name: string, scope: string) {
  const state = secState(this);
  assert.ok(this.session, "sessão não inicializada");
  assert.ok(scope === "viewer" || scope === "commenter" || scope === "editor", `escopo inválido: ${scope}`);

  const { mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const res = await this.session.external.fetch("/api/auth/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, scope }),
  });
  if (res.status !== 201) {
    assert.fail(`criação do token de agente falhou: ${res.status} ${await res.text()}`);
  }
  const payload = (await res.json()) as { token: string; agent: { name: string; scope: string } };
  assert.ok(payload.token.startsWith("ppk_"), `token de agente deve começar com ppk_: ${payload.token.slice(0, 8)}`);
  assert.equal(payload.agent.scope, scope);
  state.agentToken = payload.token;

  const client = new Client({ name, version: "0" });
  await client.connect(mcpTransport(this.url, { Authorization: `Bearer ${payload.token}` }));
  this.clients.push(client);
  state.agentClient = client;
});

When("o agente autenticado por token chama get_document_outline", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.agentClient, "cliente MCP do agente não conectado");
  state.lastReadResult = (await state.agentClient.callTool({
    name: "get_document_outline",
    arguments: {},
  })) as ToolCallResult;
});

Then("a chamada de leitura no MCP é aceita", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.lastReadResult, "nenhuma chamada de leitura registrada");
  assert.notEqual(state.lastReadResult.isError, true, `leitura recusada: ${toolResultText(state.lastReadResult)}`);
  assert.match(toolResultText(state.lastReadResult), /Demo Paprika/, "outline não retornou o workspace esperado");
});

When("o agente autenticado por token envia uma mensagem no chat e responde a um pin", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(this.session && state.agentClient, "sessão ou agente MCP não conectado");

  // Cria um pin real como dono para que o agente commenter responda ao thread.
  const pinRes = await this.session.external.fetch("/api/pins", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      nodeId: "login",
      region: { x: 10, y: 10, width: 40, height: 40 },
      text: "Revisar contraste do botão",
    }),
  });
  if (pinRes.status !== 201) {
    assert.fail(`falha ao criar pin: ${pinRes.status} ${await pinRes.text()}`);
  }
  const { pin } = (await pinRes.json()) as { pin: { id: string } };
  assert.ok(pin?.id, "pin criado sem id");

  const chat = (await state.agentClient.callTool({
    name: "post_chat",
    arguments: { text: "Comentário enviado pelo agente commenter" },
  })) as ToolCallResult;

  const pinReply = (await state.agentClient.callTool({
    name: "act_on_pin",
    arguments: { action: "reply", id: pin.id, text: "Resposta do agente commenter no pin" },
  })) as ToolCallResult;

  state.lastCommentResults = { chat, pin: pinReply };
});

Then("as ações de comentário no MCP são aceitas", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(state.lastCommentResults, "ações de comentário não registradas");
  assert.notEqual(
    state.lastCommentResults.chat.isError,
    true,
    `post_chat falhou para commenter: ${toolResultText(state.lastCommentResults.chat)}`,
  );
  assert.notEqual(
    state.lastCommentResults.pin.isError,
    true,
    `act_on_pin falhou para commenter: ${toolResultText(state.lastCommentResults.pin)}`,
  );
});

When("o agente autenticado por token tenta chamar create_nodes", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.ok(this.session && state.agentClient, "sessão ou agente MCP não conectado");

  state.versionBeforeWrite = await this.session.external.version();
  state.lastWriteResult = (await state.agentClient.callTool({
    name: "create_nodes",
    arguments: {
      nodes: [{ type: "rect", name: "Mutação bloqueada", x: 20, y: 20, width: 80, height: 40 }],
    },
  })) as ToolCallResult;
});

Then("a escrita no MCP é recusada pelo escopo {string}", async function (this: PaprikaWorld, scope: string) {
  const state = secState(this);
  assert.ok(this.session && state.lastWriteResult, "tentativa de escrita não registrada");
  assert.equal(state.lastWriteResult.isError, true, `create_nodes deveria ser recusado para escopo ${scope}`);
  assert.match(
    toolResultText(state.lastWriteResult),
    new RegExp(scope, "i"),
    `mensagem de recusa não nomeia o escopo ${scope}: ${toolResultText(state.lastWriteResult)}`,
  );
  assert.equal(await this.session.external.version(), state.versionBeforeWrite, "documento não pode ter sido alterado");
});

// ---------------------------------------------------------------- Cenário 7: /mcp 401 vs /api/health e paprika health

When("faço uma requisição sem autenticação ao endpoint MCP", async function (this: PaprikaWorld) {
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

Then("o endpoint MCP responde 401 exigindo Bearer", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.equal(state.unauthMcpStatus, 401, `esperava 401 em /mcp sem token, recebeu ${state.unauthMcpStatus}`);
  assert.match(state.unauthMcpWwwAuth ?? "", /Bearer/i, `WWW-Authenticate sem Bearer: ${state.unauthMcpWwwAuth}`);
});

When("consulto o endpoint de health sem autenticação", async function (this: PaprikaWorld) {
  const state = secState(this);
  const res = await fetch(`${this.url}/api/health`);
  state.healthStatus = res.status;
  state.healthBody = await res.json();
});

Then("o endpoint de health responde apenas ok true", async function (this: PaprikaWorld) {
  const state = secState(this);
  assert.equal(state.healthStatus, 200, `esperava 200 em /api/health, recebeu ${state.healthStatus}`);
  assert.deepEqual(state.healthBody, { ok: true }, `health sem auth não pode expor metadados extras: ${JSON.stringify(state.healthBody)}`);
});

Then("o comando paprika health confirma que a instância está saudável", async function (this: PaprikaWorld) {
  const { serverBin } = await harnessModule();
  const port = portOf(this.url);
  const res = runPaprika(serverBin, ["health", "--port", String(port)]);
  assert.equal(res.status, 0, `paprika health falhou (${res.status}): ${res.stdout}${res.stderr}`);
});

// ---------------------------------------------------------------- Cleanup

After(async function (this: PaprikaWorld) {
  const state = this.data.security as SecurityState | undefined;
  if (!state) return;

  for (const context of state.contexts) {
    try {
      await context.close();
    } catch (err) {
      console.error("[bdd] cleanup contexto de segurança falhou:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] cleanup servidor de segurança falhou:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] cleanup diretório de segurança falhou:", err);
    }
  }
});
