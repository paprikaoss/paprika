import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ExternalServer } from "../../../e2e/test/harness.js";
import { PaprikaWorld } from "../world.js";

/**
 * Steps BDD de distribuição, hardening e CLI (RF-12 / Gap G9).
 * Exercita o binário Go real `server/bin/paprika` em instâncias e diretórios
 * temporários isolados, sem depender de `this.session` (compatível com `@cli`
 * sem browser), com limpeza garantida no hook `After`.
 */

type ToolCallResult = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
};

interface RawHttpResult {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

interface SpawnedProcess {
  proc: ChildProcess;
  url: string;
  getLog: () => string;
}

interface DistributionState {
  servers: ExternalServer[];
  procs: ChildProcess[];
  clients: Client[];
  dirs: string[];

  // DNS rebinding
  rebindingServer?: ExternalServer;
  foreignHostRes?: RawHttpResult;
  foreignOriginRes?: RawHttpResult;
  wrongPortRes?: RawHttpResult;
  loopbackRes?: RawHttpResult;

  // Bind não-loopback + key-file hardening
  nonLoopbackProc?: SpawnedProcess;
  nonLoopbackPort?: number;
  looseKeyResult?: { status: number; stdout: string; stderr: string };
  unconfiguredKeyResult?: { status: number; stdout: string; stderr: string };

  // PAPRIKA_IMPORT_DIRS
  importServer?: ExternalServer;
  importClient?: Client;
  importAllowedFile?: string;
  importOutsideFile?: string;
  importSymlinkFile?: string;
  importAllowedRes?: ToolCallResult;
  importOutsideRes?: ToolCallResult;
  importTraversalRes?: ToolCallResult;
  importSymlinkRes?: ToolCallResult;

  // SIGTERM graceful shutdown & persistence
  sigtermServer?: ExternalServer;
  sigtermDb?: string;
  sigtermKeyFile?: string;
  sigtermExitCode?: number | null;
  sigtermExitSignal?: NodeJS.Signals | null;
  sigtermDurationMs?: number;
  sigtermWalExistsAfterStop?: boolean;
  sigtermRestarted?: SpawnedProcess;
  sigtermRestartedCookie?: string;

  // CLI round-trip import / list / export
  cliOriginalNodes?: Map<string, string>;
  cliListedDocs?: Array<{ id: string; name: string }>;
  cliReimportedNodes?: Map<string, string>;

  // paprika mcp sem token
  mcpNoTokenResult?: { status: number; stdout: string; stderr: string };
}

// PNG 1x1 válido (68 bytes) para validar import_image sem fixtures extras.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);

function distState(world: PaprikaWorld): DistributionState {
  if (!world.data.distribuicao) {
    world.data.distribuicao = {
      servers: [],
      procs: [],
      clients: [],
      dirs: [],
    } satisfies DistributionState;
  }
  return world.data.distribuicao as DistributionState;
}

// Import dinâmico: evita require() de módulos ESM/vitest pelo cucumber-js (pitfall #1).
async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function portOf(url: string): number {
  const port = Number(new URL(url).port);
  assert.ok(Number.isInteger(port) && port > 0, `porta inválida em ${url}`);
  return port;
}

function toolResultText(result: ToolCallResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

function runPaprikaSync(
  serverBin: string,
  args: string[],
  opts: { input?: string; stripAgentToken?: boolean } = {},
): { status: number; stdout: string; stderr: string } {
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env };
  if (opts.stripAgentToken) {
    delete mergedEnv.PAPRIKA_AGENT_TOKEN;
  }
  const res = spawnSync(serverBin, args, {
    encoding: "utf8",
    input: opts.input,
    env: mergedEnv,
    stdio: [opts.input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
  if (res.error) throw res.error;
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function rawLoopbackRequest(
  port: number,
  path: string,
  headers: Record<string, string>,
  method = "GET",
): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          });
        });
      },
    );
    req.setTimeout(10_000, () => {
      req.destroy(new Error(`timeout em requisição HTTP ${method} ${path}`));
    });
    req.on("error", reject);
    req.end();
  });
}

async function spawnRawServe(
  serverBin: string,
  args: string[],
  env?: Record<string, string>,
): Promise<SpawnedProcess> {
  const proc = spawn(serverBin, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: env ? { ...process.env, ...env } : process.env,
  });
  let log = "";
  const url = await new Promise<string>((ok, fail) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      fail(new Error(`paprika serve não subiu em 15s:\n${log}`));
    }, 15_000);
    proc.stderr?.on("data", (buf: Buffer) => {
      log += buf.toString();
      const m = /canvas: (http:\/\/[^\s]+)/.exec(log);
      if (m?.[1]) {
        clearTimeout(timer);
        ok(m[1]);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`paprika serve saiu prematuramente (${code}):\n${log}`));
    });
  });
  return { proc, url, getLog: () => log };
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

function extractNodeSummary(rawJson: string): Map<string, string> {
  const parsed = JSON.parse(rawJson) as { nodes?: Record<string, { type?: string; name?: string }> };
  const map = new Map<string, string>();
  if (parsed.nodes && typeof parsed.nodes === "object") {
    for (const [id, node] of Object.entries(parsed.nodes)) {
      map.set(id, `${node?.type ?? ""}:${node?.name ?? ""}`);
    }
  }
  return map;
}

// ---------------------------------------------------------------- Cenário 1: DNS rebinding

Given("que iniciei uma instância isolada do servidor para testes de distribuição", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { startServer } = await harnessModule();
  const srv = await startServer();
  state.servers.push(srv);
  state.rebindingServer = srv;
});

When("envio requisições HTTP com Host estrangeiro, Origin estrangeiro e porta divergente", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.rebindingServer, "servidor de distribuição não iniciado");
  const port = portOf(state.rebindingServer.url);
  const wrongPort = port === 4777 ? 8080 : 4777;

  state.foreignHostRes = await rawLoopbackRequest(port, "/api/health", {
    Host: `evil.example:${port}`,
  });
  state.foreignOriginRes = await rawLoopbackRequest(port, "/api/health", {
    Host: `127.0.0.1:${port}`,
    Origin: `http://evil.example:${port}`,
  });
  state.wrongPortRes = await rawLoopbackRequest(port, "/api/health", {
    Host: `localhost:${wrongPort}`,
  });
  state.loopbackRes = await rawLoopbackRequest(port, "/api/health", {
    Host: `127.0.0.1:${port}`,
    Origin: `http://localhost:${port}`,
  });
});

Then("todas as requisições com Host ou Origin fora do loopback recebem 403", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.foreignHostRes && state.foreignOriginRes && state.wrongPortRes, "respostas de DNS rebinding ausentes");

  for (const [label, res] of [
    ["Host estrangeiro", state.foreignHostRes],
    ["Origin estrangeiro", state.foreignOriginRes],
    ["porta divergente", state.wrongPortRes],
  ] as const) {
    assert.equal(res.status, 403, `${label} deveria retornar 403, retornou ${res.status}: ${res.body}`);
    assert.ok(
      res.body.toLowerCase().includes("host/origin not allowed"),
      `${label} não informou motivo esperado: ${res.body}`,
    );
  }
});

Then("uma requisição de loopback recebe 200 com cabeçalhos de hardening", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.loopbackRes, "resposta de loopback ausente");
  assert.equal(state.loopbackRes.status, 200, `loopback deveria retornar 200: ${state.loopbackRes.body}`);
  assert.deepEqual(JSON.parse(state.loopbackRes.body), { ok: true });
  assert.equal(state.loopbackRes.headers["x-content-type-options"], "nosniff");
  assert.equal(state.loopbackRes.headers["x-frame-options"], "DENY");
  assert.equal(state.loopbackRes.headers["referrer-policy"], "no-referrer");
});

// ---------------------------------------------------------------- Cenário 2: bind não-loopback + key-file hardening

When("inicio o servidor com bind não-loopback em uma instância nova", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { serverBin, startServer } = await harnessModule();

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-nonloopback-"));
  state.dirs.push(dir);
  const freshDb = join(dir, "fresh.db");

  const spawned = await spawnRawServe(serverBin, [
    "serve",
    "--host",
    "0.0.0.0",
    "--port",
    "0",
    "--db",
    freshDb,
    "--backup-every",
    "0",
  ]);
  state.procs.push(spawned.proc);
  state.nonLoopbackProc = spawned;
  state.nonLoopbackPort = portOf(spawned.url);

  // Também prepara um key-file com permissão frouxa (0644) contra uma instância configurada
  // e valida a recusa em instância não configurada.
  const configured = await startServer();
  state.servers.push(configured);
  const looseKey = join(dir, "frouxa.key");
  writeFileSync(looseKey, readFileSync(configured.keyFile));
  chmodSync(looseKey, 0o644);

  state.looseKeyResult = runPaprikaSync(serverBin, [
    "serve",
    "--db",
    configured.db,
    "--key-file",
    looseKey,
    "--port",
    "0",
    "--backup-every",
    "0",
  ]);

  const unconfiguredDb = join(dir, "sem-setup.db");
  state.unconfiguredKeyResult = runPaprikaSync(serverBin, [
    "serve",
    "--db",
    unconfiguredDb,
    "--key-file",
    configured.keyFile,
    "--port",
    "0",
    "--backup-every",
    "0",
  ]);
});

Then("a API permanece bloqueada para acesso anônimo e recusa Host estrangeiro", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.nonLoopbackPort, "porta do servidor 0.0.0.0 ausente");
  const port = state.nonLoopbackPort;

  const docRes = await rawLoopbackRequest(port, "/api/document", { Host: `127.0.0.1:${port}` });
  assert.equal(docRes.status, 423, `esperava 423 em /api/document sem login, recebeu ${docRes.status}: ${docRes.body}`);

  const wsRes = await rawLoopbackRequest(port, "/api/workspaces", { Host: `127.0.0.1:${port}` });
  assert.equal(wsRes.status, 423, `esperava 423 em /api/workspaces sem login, recebeu ${wsRes.status}: ${wsRes.body}`);

  const healthRes = await rawLoopbackRequest(port, "/api/health", { Host: `127.0.0.1:${port}` });
  assert.equal(healthRes.status, 200);
  assert.deepEqual(JSON.parse(healthRes.body), { ok: true });

  const foreignRes = await rawLoopbackRequest(port, "/api/health", { Host: `evil.example:${port}` });
  assert.equal(foreignRes.status, 403, `Host estrangeiro deveria retornar 403 em 0.0.0.0, recebeu ${foreignRes.status}`);
});

Then("o servidor recusa arquivo de chave com permissão frouxa ou instância não configurada", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.looseKeyResult && state.unconfiguredKeyResult, "resultados de key-file ausentes");

  assert.notEqual(state.looseKeyResult.status, 0, "serve deveria recusar key-file 0644");
  const looseText = `${state.looseKeyResult.stdout}${state.looseKeyResult.stderr}`.toLowerCase();
  assert.ok(looseText.includes("600"), `erro de key-file frouxo deveria mencionar chmod 600: ${looseText}`);

  assert.notEqual(state.unconfiguredKeyResult.status, 0, "serve deveria recusar key-file em instância não configurada");
  const unconfText = `${state.unconfiguredKeyResult.stdout}${state.unconfiguredKeyResult.stderr}`.toLowerCase();
  assert.ok(
    unconfText.includes("já configurada") || unconfText.includes("chaveiro"),
    `erro de instância não configurada inesperado: ${unconfText}`,
  );
});

// ---------------------------------------------------------------- Cenário 3: PAPRIKA_IMPORT_DIRS

Given("que iniciei uma instância com PAPRIKA_IMPORT_DIRS restrito a uma pasta permitida", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { startServer, mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const baseDir = mkdtempSync(join(tmpdir(), "paprika-bdd-impdirs-"));
  state.dirs.push(baseDir);

  const allowedDir = join(baseDir, "allowed");
  const outsideDir = join(baseDir, "outside");
  mkdirSync(allowedDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  const allowedFile = join(allowedDir, "ok.png");
  const outsideFile = join(outsideDir, "secret.png");
  const escapeLink = join(allowedDir, "escape.png");
  writeFileSync(allowedFile, TINY_PNG);
  writeFileSync(outsideFile, TINY_PNG);
  symlinkSync(outsideFile, escapeLink);

  state.importAllowedFile = allowedFile;
  state.importOutsideFile = outsideFile;
  state.importSymlinkFile = escapeLink;

  const srv = await startServer({ env: { PAPRIKA_IMPORT_DIRS: allowedDir } });
  state.servers.push(srv);
  state.importServer = srv;

  const client = new Client({ name: "bdd-import-dirs", version: "0" });
  await client.connect(mcpTransport(srv.url));
  state.clients.push(client);
  state.importClient = client;
});

When("o agente importa uma imagem de dentro da pasta permitida", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.importClient && state.importAllowedFile, "cliente MCP ou arquivo permitido ausente");

  state.importAllowedRes = (await state.importClient.callTool({
    name: "import_image",
    arguments: { src: state.importAllowedFile, name: "Imagem Permitida" },
  })) as ToolCallResult;
});

Then("a importação local da pasta permitida conclui com sucesso", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.importServer && state.importAllowedRes, "resultado de importação permitida ausente");
  assert.notEqual(
    state.importAllowedRes.isError,
    true,
    `import_image em PAPRIKA_IMPORT_DIRS falhou: ${toolResultText(state.importAllowedRes)}`,
  );
  const doc = await state.importServer.doc();
  const found = Object.values(doc.nodes).some((n) => n.name === "Imagem Permitida");
  assert.equal(found, true, "nó 'Imagem Permitida' não foi gravado no documento");
});

When("o agente tenta importar imagens de fora da pasta, por traversal e por symlink", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(
    state.importClient && state.importOutsideFile && state.importSymlinkFile,
    "cliente MCP ou caminhos de teste ausentes",
  );

  state.importOutsideRes = (await state.importClient.callTool({
    name: "import_image",
    arguments: { src: state.importOutsideFile },
  })) as ToolCallResult;

  state.importTraversalRes = (await state.importClient.callTool({
    name: "import_image",
    arguments: { src: "../outside/secret.png" },
  })) as ToolCallResult;

  state.importSymlinkRes = (await state.importClient.callTool({
    name: "import_image",
    arguments: { src: state.importSymlinkFile },
  })) as ToolCallResult;
});

Then("todas as tentativas fora de PAPRIKA_IMPORT_DIRS são recusadas", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(
    state.importOutsideRes && state.importTraversalRes && state.importSymlinkRes,
    "resultados das recusas de PAPRIKA_IMPORT_DIRS ausentes",
  );

  for (const [label, res] of [
    ["caminho absoluto fora da pasta", state.importOutsideRes],
    ["path traversal (..)", state.importTraversalRes],
    ["symlink escapando da pasta", state.importSymlinkRes],
  ] as const) {
    assert.equal(res.isError, true, `${label} deveria ter sido recusado`);
    const text = toolResultText(res).toLowerCase();
    assert.ok(
      text.includes("outside the allowed directories"),
      `${label} retornou erro inesperado: ${text}`,
    );
  }
});

// ---------------------------------------------------------------- Cenário 4: SIGTERM graceful shutdown & persistence

Given("que iniciei uma instância persistente e gravei o nó {string}", async function (this: PaprikaWorld, nome: string) {
  const state = distState(this);
  const { startServer, mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const srv = await startServer();
  state.servers.push(srv);
  state.sigtermServer = srv;
  state.sigtermDb = srv.db;
  state.sigtermKeyFile = srv.keyFile;

  const client = new Client({ name: "bdd-sigterm", version: "0" });
  await client.connect(mcpTransport(srv.url));
  try {
    const res = (await client.callTool({
      name: "create_nodes",
      arguments: {
        nodes: [{ type: "rect", name: nome, x: 40, y: 40, width: 120, height: 60 }],
      },
    })) as ToolCallResult;
    assert.notEqual(res.isError, true, `create_nodes falhou: ${toolResultText(res)}`);
  } finally {
    await client.close();
  }

  const doc = await srv.doc();
  assert.ok(
    Object.values(doc.nodes).some((n) => n.name === nome),
    `nó ${JSON.stringify(nome)} não encontrado antes do SIGTERM`,
  );
});

When("envio SIGTERM ao processo do servidor", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.sigtermServer && state.sigtermDb, "servidor persistente não iniciado");

  const proc = state.sigtermServer.proc;
  const startedAt = Date.now();
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    proc.once("exit", (code, signal) => resolve({ code, signal }));
  });
  proc.kill("SIGTERM");
  const result = await exited;

  state.sigtermDurationMs = Date.now() - startedAt;
  state.sigtermExitCode = result.code;
  state.sigtermExitSignal = result.signal;
  state.sigtermWalExistsAfterStop = existsSync(`${state.sigtermDb}-wal`);
});

Then("o servidor encerra com código 0 em menos de 3 segundos sem WAL pendente", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.equal(
    state.sigtermExitCode,
    0,
    `esperava exit code 0 no SIGTERM, recebeu code=${state.sigtermExitCode} signal=${state.sigtermExitSignal}`,
  );
  assert.ok(
    (state.sigtermDurationMs ?? Infinity) < 3_000,
    `encerramento levou ${state.sigtermDurationMs}ms (limite 3000ms)`,
  );
  assert.equal(state.sigtermWalExistsAfterStop, false, "arquivo -wal permaneceu no disco após SIGTERM");
});

When("reinicio o servidor no mesmo banco cifrado", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.sigtermDb && state.sigtermKeyFile, "banco/key-file para reinício ausentes");
  const { serverBin, E2E_OWNER_PASSWORD } = await harnessModule();

  const restarted = await spawnRawServe(serverBin, [
    "serve",
    "--db",
    state.sigtermDb,
    "--key-file",
    state.sigtermKeyFile,
    "--port",
    "0",
    "--backup-every",
    "0",
  ]);
  state.procs.push(restarted.proc);
  state.sigtermRestarted = restarted;

  const unlockRes = await fetch(`${restarted.url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD }),
  });
  assert.equal(unlockRes.status, 200, `unlock pós-reinício falhou: ${unlockRes.status}`);
  const sessionVal = extractCookieValue(unlockRes, "paprika_session");
  assert.ok(sessionVal, "cookie paprika_session não emitido após reinício");
  state.sigtermRestartedCookie = `paprika_session=${sessionVal}`;
});

Then("o nó {string} sobrevive ao reinício e paprika health confirma saúde", async function (this: PaprikaWorld, nome: string) {
  const state = distState(this);
  assert.ok(state.sigtermRestarted && state.sigtermRestartedCookie, "servidor reiniciado não disponível");
  const { serverBin } = await harnessModule();

  const docRes = await fetch(`${state.sigtermRestarted.url}/api/document`, {
    headers: { Cookie: state.sigtermRestartedCookie },
  });
  assert.equal(docRes.status, 200, `GET /api/document pós-reinício falhou: ${docRes.status}`);
  const payload = (await docRes.json()) as { doc: { nodes: Record<string, { name?: string }> } };
  const survived = Object.values(payload.doc.nodes).some((n) => n.name === nome);
  assert.equal(survived, true, `nó ${JSON.stringify(nome)} não sobreviveu ao reinício`);

  const health = runPaprikaSync(serverBin, ["health", "--port", String(portOf(state.sigtermRestarted.url))]);
  assert.equal(health.status, 0, `paprika health falhou pós-reinício: ${health.stdout}${health.stderr}`);
});

// ---------------------------------------------------------------- Cenário 5: CLI round-trip import/list/export

When("faço o round-trip completo de import, list e export via CLI com o documento de demonstração", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { repoRoot, serverBin } = await harnessModule();

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-roundtrip-"));
  state.dirs.push(dir);
  const db1 = join(dir, "origem.db");
  const db2 = join(dir, "destino.db");
  const exportedPath = join(dir, "exportado.paprika.json");
  const demoPath = join(repoRoot, "packages/e2e/fixtures/demo.paprika.json");

  state.cliOriginalNodes = extractNodeSummary(readFileSync(demoPath, "utf8"));

  const imp1 = runPaprikaSync(serverBin, ["import", demoPath, "--db", db1]);
  assert.equal(imp1.status, 0, `paprika import inicial falhou: ${imp1.stdout}${imp1.stderr}`);
  const importedId = imp1.stdout.trim();
  assert.ok(importedId.length > 0, "paprika import não imprimiu o id do documento");

  const list1 = runPaprikaSync(serverBin, ["list", "--db", db1]);
  assert.equal(list1.status, 0, `paprika list falhou: ${list1.stdout}${list1.stderr}`);
  const docs = JSON.parse(list1.stdout) as Array<{ id: string; name: string }>;
  assert.ok(
    docs.some((d) => d.id === importedId && d.name === "Demo Paprika"),
    `paprika list não listou o documento importado: ${list1.stdout}`,
  );
  state.cliListedDocs = docs;

  const exp = runPaprikaSync(serverBin, ["export", "--db", db1, "--doc", importedId, "-o", exportedPath]);
  assert.equal(exp.status, 0, `paprika export falhou: ${exp.stdout}${exp.stderr}`);
  assert.equal(existsSync(exportedPath), true, "arquivo exportado não foi gravado");

  const imp2 = runPaprikaSync(serverBin, ["import", exportedPath, "--db", db2]);
  assert.equal(imp2.status, 0, `reimportação falhou: ${imp2.stdout}${imp2.stderr}`);

  const reExport = runPaprikaSync(serverBin, ["export", "--db", db2]);
  assert.equal(reExport.status, 0, `export no segundo banco falhou: ${reExport.stdout}${reExport.stderr}`);
  state.cliReimportedNodes = extractNodeSummary(reExport.stdout);
});

Then("o documento listado e reimportado preserva todos os nós originais", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.cliOriginalNodes && state.cliReimportedNodes && state.cliListedDocs, "dados do round-trip ausentes");
  assert.ok(state.cliOriginalNodes.size > 0, "fixture de demonstração não contém nós");
  assert.equal(
    state.cliReimportedNodes.size,
    state.cliOriginalNodes.size,
    `contagem de nós divergiu: original=${state.cliOriginalNodes.size}, round-trip=${state.cliReimportedNodes.size}`,
  );
  for (const [id, summary] of state.cliOriginalNodes.entries()) {
    assert.equal(
      state.cliReimportedNodes.get(id),
      summary,
      `nó ${id} divergiu após round-trip: esperado ${summary}, obtido ${state.cliReimportedNodes.get(id)}`,
    );
  }
});

// ---------------------------------------------------------------- Cenário 6: paprika mcp sem token

When("executo paprika mcp sem PAPRIKA_AGENT_TOKEN definido", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { serverBin } = await harnessModule();

  state.mcpNoTokenResult = runPaprikaSync(serverBin, ["mcp", "--url", "http://127.0.0.1:4777/mcp"], {
    stripAgentToken: true,
  });
});

Then("o comando paprika mcp falha orientando a definir PAPRIKA_AGENT_TOKEN", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.mcpNoTokenResult, "resultado de paprika mcp ausente");
  assert.notEqual(state.mcpNoTokenResult.status, 0, "paprika mcp sem token deveria falhar");
  const combined = `${state.mcpNoTokenResult.stdout}${state.mcpNoTokenResult.stderr}`;
  assert.ok(
    combined.includes("PAPRIKA_AGENT_TOKEN"),
    `mensagem de erro não orientou PAPRIKA_AGENT_TOKEN: ${combined}`,
  );
});

// ---------------------------------------------------------------- Cleanup

async function stopChildProc(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.killed) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      resolve();
    }, 5_000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

After(async function (this: PaprikaWorld) {
  const state = this.data.distribuicao as DistributionState | undefined;
  if (!state) return;

  for (const client of state.clients) {
    try {
      await client.close();
    } catch (err) {
      console.error("[bdd] cleanup cliente MCP distribuição falhou:", err);
    }
  }
  for (const proc of state.procs) {
    try {
      await stopChildProc(proc);
    } catch (err) {
      console.error("[bdd] cleanup processo distribuição falhou:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] cleanup servidor distribuição falhou:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] cleanup diretório distribuição falhou:", err);
    }
  }
});
