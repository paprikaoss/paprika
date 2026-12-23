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
 * BDD steps for distribution, hardening, and document CLI (RF-12 / Gap G9).
 * Exercises the real Go binary `server/bin/paprika` in isolated instances and
 * temporary directories without depending on `this.session` (compatible with
 * `@cli` without a browser), with guaranteed cleanup in the `After` hook.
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

  // Non-loopback bind + key-file hardening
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

  // paprika mcp without token
  mcpNoTokenResult?: { status: number; stdout: string; stderr: string };
}

// Valid 1x1 PNG (68 bytes) to validate import_image without extra fixtures.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);

function distState(world: PaprikaWorld): DistributionState {
  if (!world.data.distribution) {
    world.data.distribution = {
      servers: [],
      procs: [],
      clients: [],
      dirs: [],
    } satisfies DistributionState;
  }
  return world.data.distribution as DistributionState;
}

// Dynamic import: avoids CJS require() of ESM/vitest modules by cucumber-js (pitfall #1).
async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function portOf(url: string): number {
  const port = Number(new URL(url).port);
  assert.ok(Number.isInteger(port) && port > 0, `invalid port in ${url}`);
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
      req.destroy(new Error(`HTTP request timed out: ${method} ${path}`));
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
      fail(new Error(`paprika serve did not start within 15s:\n${log}`));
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
      fail(new Error(`paprika serve exited prematurely (${code}):\n${log}`));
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

// ---------------------------------------------------------------- Scenario 1: DNS rebinding

Given("I started an isolated server instance for distribution tests", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { startServer } = await harnessModule();
  const srv = await startServer();
  state.servers.push(srv);
  state.rebindingServer = srv;
});

When("I send HTTP requests with a foreign Host, a foreign Origin, and a mismatched port", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.rebindingServer, "distribution server not started");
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

Then("all requests with a non-loopback Host or Origin receive 403", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.foreignHostRes && state.foreignOriginRes && state.wrongPortRes, "DNS rebinding responses missing");

  for (const [label, res] of [
    ["foreign Host", state.foreignHostRes],
    ["foreign Origin", state.foreignOriginRes],
    ["mismatched port", state.wrongPortRes],
  ] as const) {
    assert.equal(res.status, 403, `${label} should return 403, got ${res.status}: ${res.body}`);
    assert.ok(
      res.body.toLowerCase().includes("host/origin not allowed"),
      `${label} did not report expected reason: ${res.body}`,
    );
  }
});

Then("a loopback request receives 200 with hardening headers", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.loopbackRes, "loopback response missing");
  assert.equal(state.loopbackRes.status, 200, `loopback should return 200: ${state.loopbackRes.body}`);
  assert.deepEqual(JSON.parse(state.loopbackRes.body), { ok: true });
  assert.equal(state.loopbackRes.headers["x-content-type-options"], "nosniff");
  assert.equal(state.loopbackRes.headers["x-frame-options"], "DENY");
  assert.equal(state.loopbackRes.headers["referrer-policy"], "no-referrer");
});

// ---------------------------------------------------------------- Scenario 2: non-loopback bind + key-file hardening

When("I start the server with a non-loopback bind on a fresh instance", async function (this: PaprikaWorld) {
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

  // Also prepare a key-file with loose permissions (0644) against a configured instance
  // and verify rejection on an unconfigured instance.
  const configured = await startServer();
  state.servers.push(configured);
  const looseKey = join(dir, "loose.key");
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

  const unconfiguredDb = join(dir, "unconfigured.db");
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

Then("the API remains locked against anonymous access and rejects a foreign Host", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.nonLoopbackPort, "0.0.0.0 server port missing");
  const port = state.nonLoopbackPort;

  const docRes = await rawLoopbackRequest(port, "/api/document", { Host: `127.0.0.1:${port}` });
  assert.equal(docRes.status, 423, `expected 423 on unauthenticated /api/document, got ${docRes.status}: ${docRes.body}`);

  const wsRes = await rawLoopbackRequest(port, "/api/workspaces", { Host: `127.0.0.1:${port}` });
  assert.equal(wsRes.status, 423, `expected 423 on unauthenticated /api/workspaces, got ${wsRes.status}: ${wsRes.body}`);

  const healthRes = await rawLoopbackRequest(port, "/api/health", { Host: `127.0.0.1:${port}` });
  assert.equal(healthRes.status, 200);
  assert.deepEqual(JSON.parse(healthRes.body), { ok: true });

  const foreignRes = await rawLoopbackRequest(port, "/api/health", { Host: `evil.example:${port}` });
  assert.equal(foreignRes.status, 403, `foreign Host should return 403 on 0.0.0.0, got ${foreignRes.status}`);
});

Then("the server rejects a key file with loose permissions or an unconfigured instance", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.looseKeyResult && state.unconfiguredKeyResult, "key-file results missing");

  assert.notEqual(state.looseKeyResult.status, 0, "serve should reject a 0644 key-file");
  const looseText = `${state.looseKeyResult.stdout}${state.looseKeyResult.stderr}`.toLowerCase();
  assert.ok(looseText.includes("600"), `loose key-file error should mention chmod 600: ${looseText}`);

  assert.notEqual(state.unconfiguredKeyResult.status, 0, "serve should reject key-file on an unconfigured instance");
  const unconfText = `${state.unconfiguredKeyResult.stdout}${state.unconfiguredKeyResult.stderr}`.toLowerCase();
  assert.ok(
    unconfText.includes("já configurada") || unconfText.includes("chaveiro"),
    `unexpected unconfigured instance error: ${unconfText}`,
  );
});

// ---------------------------------------------------------------- Scenario 3: PAPRIKA_IMPORT_DIRS

Given("I started an instance with PAPRIKA_IMPORT_DIRS restricted to an allowed directory", async function (this: PaprikaWorld) {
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

When("the agent imports an image from inside the allowed directory", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.importClient && state.importAllowedFile, "MCP client or allowed file missing");

  state.importAllowedRes = (await state.importClient.callTool({
    name: "import_image",
    arguments: { src: state.importAllowedFile, name: "Allowed Image" },
  })) as ToolCallResult;
});

Then("the local import from the allowed directory succeeds", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.importServer && state.importAllowedRes, "allowed import result missing");
  assert.notEqual(
    state.importAllowedRes.isError,
    true,
    `import_image inside PAPRIKA_IMPORT_DIRS failed: ${toolResultText(state.importAllowedRes)}`,
  );
  const doc = await state.importServer.doc();
  const found = Object.values(doc.nodes).some((n) => n.name === "Allowed Image");
  assert.equal(found, true, "node 'Allowed Image' was not saved in the document");
});

When("the agent attempts to import images from outside the directory, via traversal, and via symlink", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(
    state.importClient && state.importOutsideFile && state.importSymlinkFile,
    "MCP client or test paths missing",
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

Then("all import attempts outside PAPRIKA_IMPORT_DIRS are rejected", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(
    state.importOutsideRes && state.importTraversalRes && state.importSymlinkRes,
    "PAPRIKA_IMPORT_DIRS rejection results missing",
  );

  for (const [label, res] of [
    ["absolute path outside allowed directory", state.importOutsideRes],
    ["path traversal (..)", state.importTraversalRes],
    ["symlink escaping allowed directory", state.importSymlinkRes],
  ] as const) {
    assert.equal(res.isError, true, `${label} should have been rejected`);
    const text = toolResultText(res).toLowerCase();
    assert.ok(
      text.includes("outside the allowed directories"),
      `${label} returned unexpected error: ${text}`,
    );
  }
});

// ---------------------------------------------------------------- Scenario 4: SIGTERM graceful shutdown & persistence

Given("I started a persistent instance and saved the {string} node", async function (this: PaprikaWorld, name: string) {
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
        nodes: [{ type: "rect", name, x: 40, y: 40, width: 120, height: 60 }],
      },
    })) as ToolCallResult;
    assert.notEqual(res.isError, true, `create_nodes failed: ${toolResultText(res)}`);
  } finally {
    await client.close();
  }

  const doc = await srv.doc();
  assert.ok(
    Object.values(doc.nodes).some((n) => n.name === name),
    `node ${JSON.stringify(name)} not found before SIGTERM`,
  );
});

When("I send SIGTERM to the server process", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.sigtermServer && state.sigtermDb, "persistent server not started");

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

Then("the server exits with code 0 in under 3 seconds without a lingering WAL", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.equal(
    state.sigtermExitCode,
    0,
    `expected exit code 0 on SIGTERM, got code=${state.sigtermExitCode} signal=${state.sigtermExitSignal}`,
  );
  assert.ok(
    (state.sigtermDurationMs ?? Infinity) < 3_000,
    `shutdown took ${state.sigtermDurationMs}ms (limit 3000ms)`,
  );
  assert.equal(state.sigtermWalExistsAfterStop, false, "-wal file remained on disk after SIGTERM");
});

When("I restart the server on the same encrypted database", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.sigtermDb && state.sigtermKeyFile, "database/key-file for restart missing");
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
  assert.equal(unlockRes.status, 200, `post-restart unlock failed: ${unlockRes.status}`);
  const sessionVal = extractCookieValue(unlockRes, "paprika_session");
  assert.ok(sessionVal, "paprika_session cookie not issued after restart");
  state.sigtermRestartedCookie = `paprika_session=${sessionVal}`;
});

Then("the {string} node survives restart and paprika health confirms health", async function (this: PaprikaWorld, name: string) {
  const state = distState(this);
  assert.ok(state.sigtermRestarted && state.sigtermRestartedCookie, "restarted server not available");
  const { serverBin } = await harnessModule();

  const docRes = await fetch(`${state.sigtermRestarted.url}/api/document`, {
    headers: { Cookie: state.sigtermRestartedCookie },
  });
  assert.equal(docRes.status, 200, `post-restart GET /api/document failed: ${docRes.status}`);
  const payload = (await docRes.json()) as { doc: { nodes: Record<string, { name?: string }> } };
  const survived = Object.values(payload.doc.nodes).some((n) => n.name === name);
  assert.equal(survived, true, `node ${JSON.stringify(name)} did not survive restart`);

  const health = runPaprikaSync(serverBin, ["health", "--port", String(portOf(state.sigtermRestarted.url))]);
  assert.equal(health.status, 0, `paprika health failed after restart: ${health.stdout}${health.stderr}`);
});

// ---------------------------------------------------------------- Scenario 5: CLI round-trip import/list/export

When("I run a full CLI import, list, and export round-trip with the demo document", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { repoRoot, serverBin } = await harnessModule();

  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-roundtrip-"));
  state.dirs.push(dir);
  const db1 = join(dir, "source.db");
  const db2 = join(dir, "target.db");
  const exportedPath = join(dir, "exported.paprika.json");
  const demoPath = join(repoRoot, "packages/e2e/fixtures/demo.paprika.json");

  state.cliOriginalNodes = extractNodeSummary(readFileSync(demoPath, "utf8"));

  const imp1 = runPaprikaSync(serverBin, ["import", demoPath, "--db", db1]);
  assert.equal(imp1.status, 0, `initial paprika import failed: ${imp1.stdout}${imp1.stderr}`);
  const importedId = imp1.stdout.trim();
  assert.ok(importedId.length > 0, "paprika import did not print the document id");

  const list1 = runPaprikaSync(serverBin, ["list", "--db", db1]);
  assert.equal(list1.status, 0, `paprika list failed: ${list1.stdout}${list1.stderr}`);
  const docs = JSON.parse(list1.stdout) as Array<{ id: string; name: string }>;
  assert.ok(
    docs.some((d) => d.id === importedId && d.name === "Demo Paprika"),
    `paprika list did not include the imported document: ${list1.stdout}`,
  );
  state.cliListedDocs = docs;

  const exp = runPaprikaSync(serverBin, ["export", "--db", db1, "--doc", importedId, "-o", exportedPath]);
  assert.equal(exp.status, 0, `paprika export failed: ${exp.stdout}${exp.stderr}`);
  assert.equal(existsSync(exportedPath), true, "exported file was not written");

  const imp2 = runPaprikaSync(serverBin, ["import", exportedPath, "--db", db2]);
  assert.equal(imp2.status, 0, `reimport failed: ${imp2.stdout}${imp2.stderr}`);

  const reExport = runPaprikaSync(serverBin, ["export", "--db", db2]);
  assert.equal(reExport.status, 0, `export from second database failed: ${reExport.stdout}${reExport.stderr}`);
  state.cliReimportedNodes = extractNodeSummary(reExport.stdout);
});

Then("the listed and reimported document preserves all original nodes", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.cliOriginalNodes && state.cliReimportedNodes && state.cliListedDocs, "round-trip data missing");
  assert.ok(state.cliOriginalNodes.size > 0, "demo fixture contains no nodes");
  assert.equal(
    state.cliReimportedNodes.size,
    state.cliOriginalNodes.size,
    `node count mismatch: original=${state.cliOriginalNodes.size}, round-trip=${state.cliReimportedNodes.size}`,
  );
  for (const [id, summary] of state.cliOriginalNodes.entries()) {
    assert.equal(
      state.cliReimportedNodes.get(id),
      summary,
      `node ${id} diverged after round-trip: expected ${summary}, got ${state.cliReimportedNodes.get(id)}`,
    );
  }
});

// ---------------------------------------------------------------- Scenario 6: paprika mcp without token

When("I run paprika mcp without PAPRIKA_AGENT_TOKEN set", async function (this: PaprikaWorld) {
  const state = distState(this);
  const { serverBin } = await harnessModule();

  state.mcpNoTokenResult = runPaprikaSync(serverBin, ["mcp", "--url", "http://127.0.0.1:4777/mcp"], {
    stripAgentToken: true,
  });
});

Then("the paprika mcp command fails instructing to set PAPRIKA_AGENT_TOKEN", async function (this: PaprikaWorld) {
  const state = distState(this);
  assert.ok(state.mcpNoTokenResult, "paprika mcp result missing");
  assert.notEqual(state.mcpNoTokenResult.status, 0, "paprika mcp without token should fail");
  const combined = `${state.mcpNoTokenResult.stdout}${state.mcpNoTokenResult.stderr}`;
  assert.ok(
    combined.includes("PAPRIKA_AGENT_TOKEN"),
    `error message did not instruct setting PAPRIKA_AGENT_TOKEN: ${combined}`,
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
  const state = this.data.distribution as DistributionState | undefined;
  if (!state) return;

  for (const client of state.clients) {
    try {
      await client.close();
    } catch (err) {
      console.error("[bdd] distribution MCP client cleanup failed:", err);
    }
  }
  for (const proc of state.procs) {
    try {
      await stopChildProc(proc);
    } catch (err) {
      console.error("[bdd] distribution process cleanup failed:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] distribution server cleanup failed:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] distribution temp directory cleanup failed:", err);
    }
  }
});
