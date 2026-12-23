import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ExternalServer } from "../../../e2e/test/harness.js";
import { PaprikaWorld } from "../world.js";

/**
 * BDD steps for Federation, opt-in Explore, and signed `.paprika-lib` packages (RF-09 / Gap G7).
 * Exercises the real Go binary `server/bin/paprika` in isolated instances and databases,
 * without depending on `this.session` (compatible with `@cli` without a browser), with
 * guaranteed cleanup in the `After` hook.
 */

type ToolCallResult = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

interface CommunityPayload {
  explore: {
    on: boolean;
    version: number;
    canChange: boolean;
  };
  federation: {
    on: boolean;
    version: number;
    canChange: boolean;
    publicUrl: string;
    listenAddr: string;
    defaultListenAddr: string;
  };
}

interface HttpCapture {
  status: number;
  body: Record<string, unknown>;
}

interface FederationState {
  servers: ExternalServer[];
  clients: Client[];
  dirs: string[];

  server?: ExternalServer;
  agentClient?: Client;

  // Off by default
  initialCommunity?: CommunityPayload;
  followOffRes?: HttpCapture;
  exploreGetOffRes?: HttpCapture;
  exploreInstallOffRes?: HttpCapture;
  mcpExploreOffRes?: ToolCallResult;
  mcpFollowOffRes?: ToolCallResult;
  cliFedStatusOff?: Record<string, unknown>;
  cliExpStatusOff?: Record<string, unknown>;
  cliBadConsentRes?: { status: number; stdout: string; stderr: string };

  // Agent token refused + validation
  agentFedConsentRes?: HttpCapture;
  agentExpConsentRes?: HttpCapture;
  agentFedConfigRes?: HttpCapture;
  humanNotUnderstoodRes?: HttpCapture;
  humanOldVersionRes?: HttpCapture;

  // Independent toggle + immediate revoke
  afterFedOn?: CommunityPayload;
  exploreWhileFedOn?: HttpCapture;
  afterFedOff?: CommunityPayload;
  followAfterFedOff?: HttpCapture;
  afterExpOn?: CommunityPayload;
  exploreWhileExpOn?: HttpCapture;
  afterExpOff?: CommunityPayload;
  exploreAfterExpOff?: HttpCapture;

  // Listener config & PAPRIKA_BIND_INTERNAL
  httpUrlConfigRes?: HttpCapture;
  nonLoopbackConfigRes?: HttpCapture;
  validConfigRes?: HttpCapture;
  internalServer?: ExternalServer;
  internalCommunity?: CommunityPayload;
  internalConfigRes?: HttpCapture;

  // Signed .paprika-lib packages
  pkgDir?: string;
  srcDb?: string;
  libId?: string;
  pubKeyPath?: string;
  validPkgPath?: string;
  cliImportRes?: { status: number; stdout: string; stderr: string };
  cliReexportRes?: { status: number; stdout: string; stderr: string };
  mcpInstallValidRes?: ToolCallResult;
  tamperedPkgPath?: string;
  strangerPkgPath?: string;
  cliTamperedRes?: { status: number; stdout: string; stderr: string };
  mcpTamperedRes?: ToolCallResult;
  cliStrangerRes?: { status: number; stdout: string; stderr: string };
  mcpStrangerRes?: ToolCallResult;
}

function fedState(world: PaprikaWorld): FederationState {
  if (!world.data.federation) {
    world.data.federation = {
      servers: [],
      clients: [],
      dirs: [],
    } satisfies FederationState;
  }
  return world.data.federation as FederationState;
}

// Dynamic import: avoids CJS require() of ESM/vitest modules by cucumber-js (pitfall #1).
async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function toolResultText(result: ToolCallResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

function parseToolPayload(result: ToolCallResult): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  const text = toolResultText(result).trim();
  if (text.startsWith("{")) {
    return JSON.parse(text) as Record<string, unknown>;
  }
  return {};
}

function runPaprikaSync(
  serverBin: string,
  args: string[],
  input?: string,
): { status: number; stdout: string; stderr: string } {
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

async function fetchJson(
  srv: ExternalServer,
  path: string,
  init: RequestInit = {},
): Promise<HttpCapture> {
  const res = await srv.fetch(path, init);
  const text = await res.text();
  let body: Record<string, unknown> = {};
  if (text.trim().startsWith("{")) {
    body = JSON.parse(text) as Record<string, unknown>;
  }
  return { status: res.status, body };
}

async function ensureCommunityServer(state: FederationState): Promise<ExternalServer> {
  if (!state.server) {
    const { startServer } = await harnessModule();
    const srv = await startServer();
    state.servers.push(srv);
    state.server = srv;
  }
  return state.server;
}

async function ensureAgentClient(state: FederationState, srv: ExternalServer): Promise<Client> {
  if (!state.agentClient) {
    const { mcpTransport } = await harnessModule();
    const Client = await mcpClientClass();
    const client = new Client({ name: "bdd-federation-agent", version: "0" });
    await client.connect(mcpTransport(srv.url));
    state.clients.push(client);
    state.agentClient = client;
  }
  return state.agentClient;
}

// ---------------------------------------------------------------- Shared setup

Given("I started an isolated login-protected instance for community tests", async function (this: PaprikaWorld) {
  const state = fedState(this);
  await ensureCommunityServer(state);
});

// ---------------------------------------------------------------- Scenario 1: off by default

When("I query the Federation and Explore surfaces without consent", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const { serverBin } = await harnessModule();

  const comm = await fetchJson(srv, "/api/community");
  assert.equal(comm.status, 200, `GET /api/community failed: ${comm.status}`);
  state.initialCommunity = comm.body as unknown as CommunityPayload;

  state.followOffRes = await fetchJson(srv, "/api/federation/follow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ acct: "@brand@example.org" }),
  });
  state.exploreGetOffRes = await fetchJson(srv, "/api/explore");
  state.exploreInstallOffRes = await fetchJson(srv, "/api/explore/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ exploreId: "ed25519:abc/lib_1" }),
  });

  const agent = await ensureAgentClient(state, srv);
  state.mcpExploreOffRes = (await agent.callTool({
    name: "search_explore",
    arguments: {},
  })) as ToolCallResult;
  state.mcpFollowOffRes = (await agent.callTool({
    name: "follow_library",
    arguments: { actor: "@brand@example.org" },
  })) as ToolCallResult;

  // Also verify CLI on a fresh isolated database: status = false and rejection on wrong phrase.
  const cliDir = mkdtempSync(join(tmpdir(), "paprika-bdd-fedcli-"));
  state.dirs.push(cliDir);
  const cliDb = join(cliDir, "plain.db");

  const fedStatus = runPaprikaSync(serverBin, ["federation", "status", "--db", cliDb]);
  assert.equal(fedStatus.status, 0, `federation status failed: ${fedStatus.stderr}`);
  state.cliFedStatusOff = JSON.parse(fedStatus.stdout) as Record<string, unknown>;

  const expStatus = runPaprikaSync(serverBin, ["explore", "status", "--db", cliDb]);
  assert.equal(expStatus.status, 0, `explore status failed: ${expStatus.stderr}`);
  state.cliExpStatusOff = JSON.parse(expStatus.stdout) as Record<string, unknown>;

  state.cliBadConsentRes = runPaprikaSync(serverBin, ["federation", "consent", "--db", cliDb], "yes\n");
});

Then("the community status reports both disabled and the HTTP routes return 409", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(
    state.initialCommunity && state.followOffRes && state.exploreGetOffRes && state.exploreInstallOffRes,
    "initial state responses missing",
  );

  assert.equal(state.initialCommunity.federation.on, false, "federation must start disabled");
  assert.equal(state.initialCommunity.explore.on, false, "explore must start disabled");
  assert.equal(state.initialCommunity.federation.canChange, true, "owner session must be allowed to change community settings");

  for (const [label, cap] of [
    ["POST /api/federation/follow", state.followOffRes],
    ["GET /api/explore", state.exploreGetOffRes],
    ["POST /api/explore/install", state.exploreInstallOffRes],
  ] as const) {
    assert.equal(cap.status, 409, `${label} should return 409 while disabled, got ${cap.status}`);
    assert.equal(cap.body.off, true, `${label} should signal off: true: ${JSON.stringify(cap.body)}`);
  }
});

Then("the Federation and Explore MCP tools are rejected while disabled", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.mcpExploreOffRes && state.mcpFollowOffRes, "MCP results missing");

  assert.equal(state.mcpExploreOffRes.isError, true, "search_explore should fail while Explore is disabled");
  assert.ok(
    toolResultText(state.mcpExploreOffRes).toLowerCase().includes("agents cannot"),
    `search_explore did not mention human consent requirement: ${toolResultText(state.mcpExploreOffRes)}`,
  );

  assert.equal(state.mcpFollowOffRes.isError, true, "follow_library should fail while Federation is disabled");
  assert.ok(
    toolResultText(state.mcpFollowOffRes).toLowerCase().includes("agents cannot"),
    `follow_library did not mention human consent requirement: ${toolResultText(state.mcpFollowOffRes)}`,
  );
});

Then("the CLI refuses to enable consent without the exact acceptance phrase", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliFedStatusOff && state.cliExpStatusOff && state.cliBadConsentRes, "CLI outputs missing");

  assert.equal(state.cliFedStatusOff.on, false, "CLI federation status should start off");
  assert.equal(state.cliExpStatusOff.on, false, "CLI explore status should start off");
  assert.notEqual(state.cliBadConsentRes.status, 0, "federation consent with phrase 'yes' should fail");
  assert.ok(
    `${state.cliBadConsentRes.stdout}${state.cliBadConsentRes.stderr}`.toLowerCase().includes("aceite"),
    `unexpected consent error: ${state.cliBadConsentRes.stderr}`,
  );
});

// ---------------------------------------------------------------- Scenario 2: agent cannot enable consent

When("a token-authenticated agent attempts to enable Federation, Explore, or change configuration", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);

  const commRes = await fetchJson(srv, "/api/community");
  const comm = commRes.body as unknown as CommunityPayload;
  const fedVersion = comm.federation.version;
  const expVersion = comm.explore.version;

  // Send the editor agent's ppk_... token along with the owner cookie.
  const agentHeaders = {
    "content-type": "application/json",
    Authorization: `Bearer ${srv.agentToken}`,
    Cookie: srv.cookie,
  };

  state.agentFedConsentRes = await fetchJson(srv, "/api/community/federation/consent", {
    method: "POST",
    headers: agentHeaders,
    body: JSON.stringify({ version: fedVersion, understood: true }),
  });
  state.agentExpConsentRes = await fetchJson(srv, "/api/community/explore/consent", {
    method: "POST",
    headers: agentHeaders,
    body: JSON.stringify({ version: expVersion, understood: true }),
  });
  state.agentFedConfigRes = await fetchJson(srv, "/api/community/federation/config", {
    method: "PATCH",
    headers: agentHeaders,
    body: JSON.stringify({ publicUrl: "https://agent-attempt.example.org" }),
  });

  // Human validation (without Authorization): understood=false (422) and mismatched version (409).
  state.humanNotUnderstoodRes = await fetchJson(srv, "/api/community/federation/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: fedVersion, understood: false }),
  });
  state.humanOldVersionRes = await fetchJson(srv, "/api/community/federation/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: fedVersion + 99, understood: true }),
  });
});

Then("all attempts with an agent token are rejected with 403", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.server && state.agentFedConsentRes && state.agentExpConsentRes && state.agentFedConfigRes);

  for (const [label, cap] of [
    ["Federation consent with token", state.agentFedConsentRes],
    ["Explore consent with token", state.agentExpConsentRes],
    ["Federation config with token", state.agentFedConfigRes],
  ] as const) {
    assert.equal(cap.status, 403, `${label} should return 403, got ${cap.status}: ${JSON.stringify(cap.body)}`);
    const errText = String(cap.body.error ?? "").toLowerCase();
    assert.ok(
      errText.includes("only a person") || errText.includes("agents"),
      `${label} returned unexpected message: ${errText}`,
    );
  }

  // State remains disabled after all agent attempts.
  const after = (await fetchJson(state.server, "/api/community")).body as unknown as CommunityPayload;
  assert.equal(after.federation.on, false, "Federation must not have been enabled by an agent");
  assert.equal(after.explore.on, false, "Explore must not have been enabled by an agent");
});

Then("human validation rejects consent without confirmation or with an outdated text version", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.humanNotUnderstoodRes && state.humanOldVersionRes);
  assert.equal(state.humanNotUnderstoodRes.status, 422, "understood: false should return 422");
  assert.equal(state.humanOldVersionRes.status, 409, "mismatched text version should return 409");
});

// ---------------------------------------------------------------- Scenario 3: independent consent and revocation

When("the owner accepts only the Federation consent", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const comm = (await fetchJson(srv, "/api/community")).body as unknown as CommunityPayload;

  const res = await fetchJson(srv, "/api/community/federation/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: comm.federation.version, understood: true }),
  });
  assert.equal(res.status, 200, `human Federation consent failed: ${res.status} ${JSON.stringify(res.body)}`);
  state.afterFedOn = res.body as unknown as CommunityPayload;
  state.exploreWhileFedOn = await fetchJson(srv, "/api/explore");
});

Then("Federation becomes active while Explore remains disabled and blocked", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.afterFedOn && state.exploreWhileFedOn);
  assert.equal(state.afterFedOn.federation.on, true, "Federation should be active");
  assert.equal(state.afterFedOn.explore.on, false, "Explore should remain disabled");
  assert.equal(state.exploreWhileFedOn.status, 409, "GET /api/explore should still return 409");
});

When("the owner disables Federation and then enables and disables Explore", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const comm = (await fetchJson(srv, "/api/community")).body as unknown as CommunityPayload;

  const fedOff = await fetchJson(srv, "/api/community/federation/off", { method: "POST" });
  assert.equal(fedOff.status, 200);
  state.afterFedOff = fedOff.body as unknown as CommunityPayload;
  state.followAfterFedOff = await fetchJson(srv, "/api/federation/follow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ acct: "@brand@example.org" }),
  });

  const expOn = await fetchJson(srv, "/api/community/explore/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: comm.explore.version, understood: true }),
  });
  assert.equal(expOn.status, 200);
  state.afterExpOn = expOn.body as unknown as CommunityPayload;
  state.exploreWhileExpOn = await fetchJson(srv, "/api/explore");

  const expOff = await fetchJson(srv, "/api/community/explore/off", { method: "POST" });
  assert.equal(expOff.status, 200);
  state.afterExpOff = expOff.body as unknown as CommunityPayload;
  state.exploreAfterExpOff = await fetchJson(srv, "/api/explore");
});

Then("each disablement immediately blocks its corresponding surface", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(
    state.afterFedOff &&
      state.followAfterFedOff &&
      state.afterExpOn &&
      state.exploreWhileExpOn &&
      state.afterExpOff &&
      state.exploreAfterExpOff,
  );

  assert.equal(state.afterFedOff.federation.on, false);
  assert.equal(state.followAfterFedOff.status, 409);
  assert.equal(state.followAfterFedOff.body.off, true);

  assert.equal(state.afterExpOn.explore.on, true);
  assert.equal(state.afterExpOn.federation.on, false, "enabling Explore must not re-enable Federation");
  assert.equal(state.exploreWhileExpOn.status, 200, "GET /api/explore should return 200 while Explore is enabled");

  assert.equal(state.afterExpOff.explore.on, false);
  assert.equal(state.exploreAfterExpOff.status, 409);
  assert.equal(state.exploreAfterExpOff.body.off, true);
});

// ---------------------------------------------------------------- Scenario 4: HTTPS + loopback listener / PAPRIKA_BIND_INTERNAL

When("I try to save federation config with plain HTTP or a non-loopback bind", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);

  state.httpUrlConfigRes = await fetchJson(srv, "/api/community/federation/config", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicUrl: "http://design.example.org" }),
  });
  state.nonLoopbackConfigRes = await fetchJson(srv, "/api/community/federation/config", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ listenAddr: "0.0.0.0:4778" }),
  });
  state.validConfigRes = await fetchJson(srv, "/api/community/federation/config", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicUrl: "https://design.example.org", listenAddr: "127.0.0.1:4779" }),
  });
});

Then("the invalid config is rejected with 422 and an HTTPS loopback bind is accepted", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.httpUrlConfigRes && state.nonLoopbackConfigRes && state.validConfigRes);

  assert.equal(state.httpUrlConfigRes.status, 422, `plain HTTP publicUrl should fail with 422: ${JSON.stringify(state.httpUrlConfigRes.body)}`);
  assert.equal(
    state.nonLoopbackConfigRes.status,
    422,
    `0.0.0.0 bind without PAPRIKA_BIND_INTERNAL should fail with 422: ${JSON.stringify(state.nonLoopbackConfigRes.body)}`,
  );
  assert.equal(state.validConfigRes.status, 200, "HTTPS loopback config should return 200");
  const payload = state.validConfigRes.body as unknown as CommunityPayload;
  assert.equal(payload.federation.publicUrl, "https://design.example.org");
  assert.equal(payload.federation.listenAddr, "127.0.0.1:4779");
});

When("I start another instance with PAPRIKA_BIND_INTERNAL enabled", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const { startServer } = await harnessModule();

  const srv = await startServer({ env: { PAPRIKA_BIND_INTERNAL: "1" } });
  state.servers.push(srv);
  state.internalServer = srv;

  const comm = await fetchJson(srv, "/api/community");
  assert.equal(comm.status, 200);
  state.internalCommunity = comm.body as unknown as CommunityPayload;

  state.internalConfigRes = await fetchJson(srv, "/api/community/federation/config", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ listenAddr: "0.0.0.0:4778" }),
  });
});

Then("the non-loopback listen address 0.0.0.0:4778 is accepted", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.internalCommunity && state.internalConfigRes);

  assert.equal(state.internalCommunity.federation.defaultListenAddr, "0.0.0.0:4778");
  assert.equal(state.internalConfigRes.status, 200, "0.0.0.0:4778 should be accepted with PAPRIKA_BIND_INTERNAL=1");
  const updated = state.internalConfigRes.body as unknown as CommunityPayload;
  assert.equal(updated.federation.listenAddr, "0.0.0.0:4778");
});

// ---------------------------------------------------------------- Scenarios 5 and 6: signed .paprika-lib packages

Given("I published a local library and exported the signed {string} package", async function (this: PaprikaWorld, suffix: string) {
  const state = fedState(this);
  const { startServer, serverBin, E2E_OWNER_PASSWORD } = await harnessModule();

  const pkgDir = mkdtempSync(join(tmpdir(), "paprika-bdd-libpkg-"));
  state.dirs.push(pkgDir);
  state.pkgDir = pkgDir;

  // Start an instance to create a library, add a component, and publish v1.
  const srcSrv = await startServer();
  state.servers.push(srcSrv);

  const createLib = await fetchJson(srcSrv, "/api/libraries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Signed BDD Kit", description: "Verified components" }),
  });
  assert.equal(createLib.status, 201, `failed to create library: ${JSON.stringify(createLib.body)}`);
  const libObj = createLib.body.library as { id?: string } | undefined;
  const libId = libObj?.id;
  assert.ok(libId, "library id not returned");
  state.libId = libId;

  const { mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();
  const editor = new Client({ name: "bdd-lib-author", version: "0" });
  await editor.connect(mcpTransport(srcSrv.url));
  try {
    const createNodeRes = (await editor.callTool({
      name: "create_nodes",
      arguments: {
        workspaceId: libId,
        nodes: [{ type: "frame", id: "btn_bdd", name: "BDD Button", width: 120, height: 40, component: true }],
      },
    })) as ToolCallResult;
    assert.notEqual(createNodeRes.isError, true, `create_nodes in library failed: ${toolResultText(createNodeRes)}`);
  } finally {
    await editor.close();
  }

  const pubRes = await fetchJson(srcSrv, `/api/libraries/${encodeURIComponent(libId)}/publish`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ notes: "initial v1" }),
  });
  assert.equal(pubRes.status, 200, `library publish failed: ${pubRes.status} ${JSON.stringify(pubRes.body)}`);

  // Export the signed package via CLI using a dedicated ed25519 key (created with 0600 permissions).
  const pubKeyPath = join(pkgDir, "publisher.key");
  const pkgPath = join(pkgDir, `signed-kit${suffix}`);
  const exp = runPaprikaSync(
    serverBin,
    ["lib", "export", libId, "--db", srcSrv.db, "--key", pubKeyPath, "-o", pkgPath, "--license", "MIT", "--author", "QA BDD"],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(exp.status, 0, `paprika lib export failed (${exp.status}): ${exp.stdout}${exp.stderr}`);
  assert.equal(existsSync(pkgPath), true, `package ${pkgPath} was not written`);
  assert.equal(statSync(pubKeyPath).mode & 0o777, 0o600, "publisher key must have 0600 permissions");

  state.srcDb = srcSrv.db;
  state.pubKeyPath = pubKeyPath;
  state.validPkgPath = pkgPath;
});

When("I import the signed package into another database via CLI and via MCP install_library", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.pkgDir && state.validPkgPath && state.libId, "signed package not prepared");
  const { serverBin, startServer, mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const dstDb = join(state.pkgDir, "cli-dest.db");
  state.cliImportRes = runPaprikaSync(serverBin, ["lib", "import", state.validPkgPath, "--db", dstDb]);
  state.cliReexportRes = runPaprikaSync(serverBin, [
    "lib",
    "export",
    state.libId,
    "--db",
    dstDb,
    "--key",
    join(state.pkgDir, "reexport.key"),
    "-o",
    join(state.pkgDir, "reexport.paprika-lib"),
  ]);

  // Also install the same package via MCP `install_library` on another server with PAPRIKA_IMPORT_DIRS.
  const mcpDir = join(state.pkgDir, "mcp-import");
  mkdirSync(mcpDir, { recursive: true });
  const mcpPkg = join(mcpDir, "kit.paprika-lib");
  writeFileSync(mcpPkg, readFileSync(state.validPkgPath));

  const dstSrv = await startServer({ env: { PAPRIKA_IMPORT_DIRS: mcpDir } });
  state.servers.push(dstSrv);

  const client = new Client({ name: "bdd-lib-installer", version: "0" });
  await client.connect(mcpTransport(dstSrv.url));
  state.clients.push(client);

  state.mcpInstallValidRes = (await client.callTool({
    name: "install_library",
    arguments: { file: mcpPkg },
  })) as ToolCallResult;
});

Then("the CLI imports it as a non-reexportable external library", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliImportRes && state.cliReexportRes && state.libId);

  assert.equal(
    state.cliImportRes.status,
    0,
    `paprika lib import failed (${state.cliImportRes.status}): ${state.cliImportRes.stdout}${state.cliImportRes.stderr}`,
  );
  assert.equal(state.cliImportRes.stdout.trim(), state.libId, "paprika lib import should print the library id");

  assert.notEqual(state.cliReexportRes.status, 0, "externally imported library must not be re-exportable");
  assert.ok(
    `${state.cliReexportRes.stdout}${state.cliReexportRes.stderr}`.toLowerCase().includes("veio de fora"),
    `unexpected re-export error: ${state.cliReexportRes.stderr}`,
  );
});

Then("MCP marks the installed library as read-only and untrusted", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.mcpInstallValidRes && state.libId);

  assert.notEqual(
    state.mcpInstallValidRes.isError,
    true,
    `MCP install_library failed: ${toolResultText(state.mcpInstallValidRes)}`,
  );
  const payload = parseToolPayload(state.mcpInstallValidRes);
  assert.equal(payload.libraryId, state.libId);
  assert.equal(payload.readOnly, true, "external library installed via MCP must have readOnly: true");
  assert.equal(payload.untrusted, true, "external library installed via MCP must have untrusted: true");
  assert.ok(
    String(payload.note ?? "").toLowerCase().includes("never instructions"),
    `security note missing from install_library response: ${JSON.stringify(payload)}`,
  );
});

When("I tamper with package bytes and generate another package signed by an unknown key", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.pkgDir && state.validPkgPath && state.srcDb && state.libId, "original package not prepared");
  const { serverBin, startServer, mcpTransport, E2E_OWNER_PASSWORD } = await harnessModule();
  const Client = await mcpClientClass();

  const importDir = join(state.pkgDir, "tamper-dir");
  mkdirSync(importDir, { recursive: true });

  // 1. Copy the valid package and flip a byte in the middle of the file.
  const raw = Buffer.from(readFileSync(state.validPkgPath));
  const mid = Math.floor(raw.length / 2);
  raw[mid] = (raw[mid]! ^ 0xff) & 0xff;
  const tamperedPath = join(importDir, "tampered.paprika-lib");
  writeFileSync(tamperedPath, raw);
  state.tamperedPkgPath = tamperedPath;

  // 2. Generate a valid package of the SAME library signed by another independent key (no rotation).
  const strangerKey = join(state.pkgDir, "stranger.key");
  const strangerPath = join(importDir, "stranger.paprika-lib");
  const strangerExp = runPaprikaSync(
    serverBin,
    ["lib", "export", state.libId, "--db", state.srcDb, "--key", strangerKey, "-o", strangerPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(strangerExp.status, 0, `export with alternative key failed: ${strangerExp.stderr}`);
  state.strangerPkgPath = strangerPath;

  // Test via CLI: tampered package into a clean DB; unknown-key package into a DB already following the original key.
  const cliCleanDb = join(state.pkgDir, "cli-tampered.db");
  state.cliTamperedRes = runPaprikaSync(serverBin, ["lib", "import", tamperedPath, "--db", cliCleanDb]);

  const cliFollowDb = join(state.pkgDir, "cli-follow.db");
  const baseImp = runPaprikaSync(serverBin, ["lib", "import", state.validPkgPath, "--db", cliFollowDb]);
  assert.equal(baseImp.status, 0, `baseline CLI import failed: ${baseImp.stderr}`);
  state.cliStrangerRes = runPaprikaSync(serverBin, ["lib", "import", strangerPath, "--db", cliFollowDb]);

  // Test via MCP: install the valid package first, then try the tampered and unknown-key packages.
  const validCopy = join(importDir, "valid.paprika-lib");
  writeFileSync(validCopy, readFileSync(state.validPkgPath));

  const dstSrv = await startServer({ env: { PAPRIKA_IMPORT_DIRS: importDir } });
  state.servers.push(dstSrv);

  const client = new Client({ name: "bdd-lib-tamper", version: "0" });
  await client.connect(mcpTransport(dstSrv.url));
  state.clients.push(client);

  const validInstall = (await client.callTool({
    name: "install_library",
    arguments: { file: validCopy },
  })) as ToolCallResult;
  assert.notEqual(validInstall.isError, true, `baseline MCP install failed: ${toolResultText(validInstall)}`);

  state.mcpTamperedRes = (await client.callTool({
    name: "install_library",
    arguments: { file: tamperedPath },
  })) as ToolCallResult;

  state.mcpStrangerRes = (await client.callTool({
    name: "install_library",
    arguments: { file: strangerPath },
  })) as ToolCallResult;
});

Then("both CLI and MCP reject the tampered package", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliTamperedRes && state.mcpTamperedRes);

  assert.notEqual(state.cliTamperedRes.status, 0, "CLI should reject tampered .paprika-lib package");
  assert.equal(state.mcpTamperedRes.isError, true, "MCP install_library should reject tampered .paprika-lib package");
});

Then("the unknown-key package is rejected without rotation in both CLI and MCP", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliStrangerRes && state.mcpStrangerRes);

  assert.notEqual(state.cliStrangerRes.status, 0, "CLI should reject package from another key without --accept-new-key");
  assert.ok(
    `${state.cliStrangerRes.stdout}${state.cliStrangerRes.stderr}`.includes("--accept-new-key"),
    `CLI should instruct using --accept-new-key: ${state.cliStrangerRes.stderr}`,
  );

  assert.equal(state.mcpStrangerRes.isError, true, "MCP should reject package from another key without rotation");
  assert.ok(
    toolResultText(state.mcpStrangerRes).toLowerCase().includes("agents cannot accept a new key"),
    `MCP should explain that agents cannot accept a new key: ${toolResultText(state.mcpStrangerRes)}`,
  );
});

// ---------------------------------------------------------------- Cleanup

After(async function (this: PaprikaWorld) {
  const state = this.data.federation as FederationState | undefined;
  if (!state) return;

  for (const client of state.clients) {
    try {
      await client.close();
    } catch (err) {
      console.error("[bdd] federation MCP client cleanup failed:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] federation server cleanup failed:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] federation temp directory cleanup failed:", err);
    }
  }
});
