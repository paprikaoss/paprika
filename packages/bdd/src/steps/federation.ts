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
 * Steps BDD de Federation, Explore opt-in e pacotes assinados `.paprika-lib` (RF-09 / Gap G7).
 * Exercita o binário Go real `server/bin/paprika` em instâncias e bancos isolados,
 * sem depender de `this.session` (compatível com `@cli` sem browser), com limpeza
 * garantida no hook `After`.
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

// Import dinâmico: evita require() de módulos ESM/vitest pelo cucumber-js (pitfall #1).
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

// ---------------------------------------------------------------- Contexto comum

Given("que iniciei uma instância isolada com login para testar comunidade", async function (this: PaprikaWorld) {
  const state = fedState(this);
  await ensureCommunityServer(state);
});

// ---------------------------------------------------------------- Cenário 1: desligados por padrão

When("consulto as superfícies de Federation e Explore sem consentimento", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const { serverBin } = await harnessModule();

  const comm = await fetchJson(srv, "/api/community");
  assert.equal(comm.status, 200, `GET /api/community falhou: ${comm.status}`);
  state.initialCommunity = comm.body as unknown as CommunityPayload;

  state.followOffRes = await fetchJson(srv, "/api/federation/follow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ acct: "@marca@example.org" }),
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
    arguments: { actor: "@marca@example.org" },
  })) as ToolCallResult;

  // Verifica também CLI em banco novo isolado: status = false e recusa com frase errada.
  const cliDir = mkdtempSync(join(tmpdir(), "paprika-bdd-fedcli-"));
  state.dirs.push(cliDir);
  const cliDb = join(cliDir, "plain.db");

  const fedStatus = runPaprikaSync(serverBin, ["federation", "status", "--db", cliDb]);
  assert.equal(fedStatus.status, 0, `federation status falhou: ${fedStatus.stderr}`);
  state.cliFedStatusOff = JSON.parse(fedStatus.stdout) as Record<string, unknown>;

  const expStatus = runPaprikaSync(serverBin, ["explore", "status", "--db", cliDb]);
  assert.equal(expStatus.status, 0, `explore status falhou: ${expStatus.stderr}`);
  state.cliExpStatusOff = JSON.parse(expStatus.stdout) as Record<string, unknown>;

  state.cliBadConsentRes = runPaprikaSync(serverBin, ["federation", "consent", "--db", cliDb], "sim\n");
});

Then("o estado de comunidade indica ambos desligados e as rotas HTTP respondem 409", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(
    state.initialCommunity && state.followOffRes && state.exploreGetOffRes && state.exploreInstallOffRes,
    "respostas de estado inicial ausentes",
  );

  assert.equal(state.initialCommunity.federation.on, false, "federation deve iniciar desligado");
  assert.equal(state.initialCommunity.explore.on, false, "explore deve iniciar desligado");
  assert.equal(state.initialCommunity.federation.canChange, true, "sessão do dono deve poder alterar comunidade");

  for (const [label, cap] of [
    ["POST /api/federation/follow", state.followOffRes],
    ["GET /api/explore", state.exploreGetOffRes],
    ["POST /api/explore/install", state.exploreInstallOffRes],
  ] as const) {
    assert.equal(cap.status, 409, `${label} deveria retornar 409 enquanto desligado, retornou ${cap.status}`);
    assert.equal(cap.body.off, true, `${label} deveria sinalizar off: true: ${JSON.stringify(cap.body)}`);
  }
});

Then("as ferramentas MCP de Federation e Explore são recusadas enquanto desligadas", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.mcpExploreOffRes && state.mcpFollowOffRes, "resultados MCP ausentes");

  assert.equal(state.mcpExploreOffRes.isError, true, "search_explore deveria falhar com Explore desligado");
  assert.ok(
    toolResultText(state.mcpExploreOffRes).toLowerCase().includes("agents cannot"),
    `search_explore não orientou consentimento humano: ${toolResultText(state.mcpExploreOffRes)}`,
  );

  assert.equal(state.mcpFollowOffRes.isError, true, "follow_library deveria falhar com Federation desligado");
  assert.ok(
    toolResultText(state.mcpFollowOffRes).toLowerCase().includes("agents cannot"),
    `follow_library não orientou consentimento humano: ${toolResultText(state.mcpFollowOffRes)}`,
  );
});

Then("a CLI recusa ativar o consentimento sem a frase exata de aceite", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliFedStatusOff && state.cliExpStatusOff && state.cliBadConsentRes, "saídas da CLI ausentes");

  assert.equal(state.cliFedStatusOff.on, false, "CLI federation status deveria iniciar off");
  assert.equal(state.cliExpStatusOff.on, false, "CLI explore status deveria iniciar off");
  assert.notEqual(state.cliBadConsentRes.status, 0, "federation consent com frase 'sim' deveria falhar");
  assert.ok(
    `${state.cliBadConsentRes.stdout}${state.cliBadConsentRes.stderr}`.toLowerCase().includes("aceite"),
    `erro de consentimento inesperado: ${state.cliBadConsentRes.stderr}`,
  );
});

// ---------------------------------------------------------------- Cenário 2: agente não ativa consentimento

When("um agente autenticado por token tenta ativar Federation, Explore ou alterar configuração", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);

  const commRes = await fetchJson(srv, "/api/community");
  const comm = commRes.body as unknown as CommunityPayload;
  const fedVersion = comm.federation.version;
  const expVersion = comm.explore.version;

  // Usa o token ppk_... de agente editor junto com a URL da instância (e também com Cookie+Authorization).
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

  // Validação humana (sem Authorization): understood=false (422) e versão antiga (409).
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

Then("todas as tentativas com token de agente são recusadas com 403", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.server && state.agentFedConsentRes && state.agentExpConsentRes && state.agentFedConfigRes);

  for (const [label, cap] of [
    ["consent Federation com token", state.agentFedConsentRes],
    ["consent Explore com token", state.agentExpConsentRes],
    ["config Federation com token", state.agentFedConfigRes],
  ] as const) {
    assert.equal(cap.status, 403, `${label} deveria retornar 403, retornou ${cap.status}: ${JSON.stringify(cap.body)}`);
    const errText = String(cap.body.error ?? "").toLowerCase();
    assert.ok(
      errText.includes("only a person") || errText.includes("agents"),
      `${label} retornou mensagem inesperada: ${errText}`,
    );
  }

  // Estado permanece desligado após todas as tentativas do agente.
  const after = (await fetchJson(state.server, "/api/community")).body as unknown as CommunityPayload;
  assert.equal(after.federation.on, false, "Federation não pode ter sido ligado por agente");
  assert.equal(after.explore.on, false, "Explore não pode ter sido ligado por agente");
});

Then("a validação humana recusa consentimento sem confirmação ou com versão antiga do texto", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.humanNotUnderstoodRes && state.humanOldVersionRes);
  assert.equal(state.humanNotUnderstoodRes.status, 422, "understood: false deveria retornar 422");
  assert.equal(state.humanOldVersionRes.status, 409, "versão divergente do texto deveria retornar 409");
});

// ---------------------------------------------------------------- Cenário 3: consentimento independente e revogação

When("o dono aceita apenas o consentimento de Federation", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const comm = (await fetchJson(srv, "/api/community")).body as unknown as CommunityPayload;

  const res = await fetchJson(srv, "/api/community/federation/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: comm.federation.version, understood: true }),
  });
  assert.equal(res.status, 200, `consentimento humano de Federation falhou: ${res.status} ${JSON.stringify(res.body)}`);
  state.afterFedOn = res.body as unknown as CommunityPayload;
  state.exploreWhileFedOn = await fetchJson(srv, "/api/explore");
});

Then("Federation fica ativo enquanto Explore permanece desligado e bloqueado", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.afterFedOn && state.exploreWhileFedOn);
  assert.equal(state.afterFedOn.federation.on, true, "Federation deveria estar ativo");
  assert.equal(state.afterFedOn.explore.on, false, "Explore deveria permanecer desligado");
  assert.equal(state.exploreWhileFedOn.status, 409, "GET /api/explore deveria continuar 409");
});

When("o dono desliga Federation e depois liga e desliga Explore", async function (this: PaprikaWorld) {
  const state = fedState(this);
  const srv = await ensureCommunityServer(state);
  const comm = (await fetchJson(srv, "/api/community")).body as unknown as CommunityPayload;

  const fedOff = await fetchJson(srv, "/api/community/federation/off", { method: "POST" });
  assert.equal(fedOff.status, 200);
  state.afterFedOff = fedOff.body as unknown as CommunityPayload;
  state.followAfterFedOff = await fetchJson(srv, "/api/federation/follow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ acct: "@marca@example.org" }),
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

Then("cada desligamento bloqueia imediatamente a superfície correspondente", async function (this: PaprikaWorld) {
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
  assert.equal(state.afterExpOn.federation.on, false, "ligar Explore não pode religar Federation");
  assert.equal(state.exploreWhileExpOn.status, 200, "GET /api/explore deveria retornar 200 com Explore ligado");

  assert.equal(state.afterExpOff.explore.on, false);
  assert.equal(state.exploreAfterExpOff.status, 409);
  assert.equal(state.exploreAfterExpOff.body.off, true);
});

// ---------------------------------------------------------------- Cenário 4: listener HTTPS + loopback / PAPRIKA_BIND_INTERNAL

When("tento salvar configuração de federação com HTTP puro ou bind não-loopback", async function (this: PaprikaWorld) {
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

Then("a configuração inválida é recusada com 422 e o bind loopback HTTPS é aceito", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.httpUrlConfigRes && state.nonLoopbackConfigRes && state.validConfigRes);

  assert.equal(state.httpUrlConfigRes.status, 422, `HTTP público deveria falhar 422: ${JSON.stringify(state.httpUrlConfigRes.body)}`);
  assert.equal(
    state.nonLoopbackConfigRes.status,
    422,
    `bind 0.0.0.0 sem PAPRIKA_BIND_INTERNAL deveria falhar 422: ${JSON.stringify(state.nonLoopbackConfigRes.body)}`,
  );
  assert.equal(state.validConfigRes.status, 200, `config loopback HTTPS deveria retornar 200`);
  const payload = state.validConfigRes.body as unknown as CommunityPayload;
  assert.equal(payload.federation.publicUrl, "https://design.example.org");
  assert.equal(payload.federation.listenAddr, "127.0.0.1:4779");
});

When("inicio outra instância com PAPRIKA_BIND_INTERNAL ativo", async function (this: PaprikaWorld) {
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

Then("o endereço de escuta não-loopback 0.0.0.0:4778 passa a ser aceito", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.internalCommunity && state.internalConfigRes);

  assert.equal(state.internalCommunity.federation.defaultListenAddr, "0.0.0.0:4778");
  assert.equal(state.internalConfigRes.status, 200, `0.0.0.0:4778 deveria ser aceito com PAPRIKA_BIND_INTERNAL=1`);
  const updated = state.internalConfigRes.body as unknown as CommunityPayload;
  assert.equal(updated.federation.listenAddr, "0.0.0.0:4778");
});

// ---------------------------------------------------------------- Cenários 5 e 6: pacotes assinados .paprika-lib

Given("que publiquei uma biblioteca local e exportei o pacote assinado {string}", async function (this: PaprikaWorld, sufixo: string) {
  const state = fedState(this);
  const { startServer, serverBin, E2E_OWNER_PASSWORD } = await harnessModule();

  const pkgDir = mkdtempSync(join(tmpdir(), "paprika-bdd-libpkg-"));
  state.dirs.push(pkgDir);
  state.pkgDir = pkgDir;

  // Sobe uma instância para criar, popular com um componente e publicar v1 da biblioteca.
  const srcSrv = await startServer();
  state.servers.push(srcSrv);

  const createLib = await fetchJson(srcSrv, "/api/libraries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Kit Assinado BDD", description: "Componentes verificados" }),
  });
  assert.equal(createLib.status, 201, `falha ao criar biblioteca: ${JSON.stringify(createLib.body)}`);
  const libObj = createLib.body.library as { id?: string } | undefined;
  const libId = libObj?.id;
  assert.ok(libId, "id da biblioteca não retornado");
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
        nodes: [{ type: "frame", id: "btn_bdd", name: "Botão BDD", width: 120, height: 40, component: true }],
      },
    })) as ToolCallResult;
    assert.notEqual(createNodeRes.isError, true, `create_nodes na biblioteca falhou: ${toolResultText(createNodeRes)}`);
  } finally {
    await editor.close();
  }

  const pubRes = await fetchJson(srcSrv, `/api/libraries/${encodeURIComponent(libId)}/publish`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ notes: "v1 inicial" }),
  });
  assert.equal(pubRes.status, 200, `publish da biblioteca falhou: ${pubRes.status} ${JSON.stringify(pubRes.body)}`);

  // Exporta o pacote assinado via CLI usando chave ed25519 dedicada (criada com permissão 0600).
  const pubKeyPath = join(pkgDir, "publisher.key");
  const pkgPath = join(pkgDir, `kit-assinado${sufixo}`);
  const exp = runPaprikaSync(
    serverBin,
    ["lib", "export", libId, "--db", srcSrv.db, "--key", pubKeyPath, "-o", pkgPath, "--license", "MIT", "--author", "QA BDD"],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(exp.status, 0, `paprika lib export falhou (${exp.status}): ${exp.stdout}${exp.stderr}`);
  assert.equal(existsSync(pkgPath), true, `pacote ${pkgPath} não foi gravado`);
  assert.equal(statSync(pubKeyPath).mode & 0o777, 0o600, "chave de publicador deve ter permissão 0600");

  state.srcDb = srcSrv.db;
  state.pubKeyPath = pubKeyPath;
  state.validPkgPath = pkgPath;
});

When("importo o pacote assinado em outro banco pela CLI e pelo MCP install_library", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.pkgDir && state.validPkgPath && state.libId, "pacote assinado não preparado");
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

  // Também instala o mesmo pacote via MCP `install_library` em outro servidor com PAPRIKA_IMPORT_DIRS.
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

Then("a CLI importa como biblioteca externa não reexportável", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliImportRes && state.cliReexportRes && state.libId);

  assert.equal(
    state.cliImportRes.status,
    0,
    `paprika lib import falhou (${state.cliImportRes.status}): ${state.cliImportRes.stdout}${state.cliImportRes.stderr}`,
  );
  assert.equal(state.cliImportRes.stdout.trim(), state.libId, "paprika lib import deveria imprimir o id da biblioteca");

  assert.notEqual(state.cliReexportRes.status, 0, "biblioteca importada de fora não pode ser reexportada");
  assert.ok(
    `${state.cliReexportRes.stdout}${state.cliReexportRes.stderr}`.toLowerCase().includes("veio de fora"),
    `erro de reexportação inesperado: ${state.cliReexportRes.stderr}`,
  );
});

Then("o MCP marca a biblioteca instalada como somente leitura e untrusted", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.mcpInstallValidRes && state.libId);

  assert.notEqual(
    state.mcpInstallValidRes.isError,
    true,
    `install_library via MCP falhou: ${toolResultText(state.mcpInstallValidRes)}`,
  );
  const payload = parseToolPayload(state.mcpInstallValidRes);
  assert.equal(payload.libraryId, state.libId);
  assert.equal(payload.readOnly, true, "biblioteca externa instalada via MCP deve ter readOnly: true");
  assert.equal(payload.untrusted, true, "biblioteca externa instalada via MCP deve ter untrusted: true");
  assert.ok(
    String(payload.note ?? "").toLowerCase().includes("never instructions"),
    `nota de segurança ausente no retorno de install_library: ${JSON.stringify(payload)}`,
  );
});

When("adultero bytes do pacote e gero outro pacote assinado por uma chave desconhecida", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.pkgDir && state.validPkgPath && state.srcDb && state.libId, "pacote original não preparado");
  const { serverBin, startServer, mcpTransport, E2E_OWNER_PASSWORD } = await harnessModule();
  const Client = await mcpClientClass();

  const importDir = join(state.pkgDir, "tamper-dir");
  mkdirSync(importDir, { recursive: true });

  // 1. Copia o pacote válido e corrompe bytes no meio do arquivo.
  const raw = Buffer.from(readFileSync(state.validPkgPath));
  const mid = Math.floor(raw.length / 2);
  raw[mid] = (raw[mid]! ^ 0xff) & 0xff;
  const tamperedPath = join(importDir, "adulterado.paprika-lib");
  writeFileSync(tamperedPath, raw);
  state.tamperedPkgPath = tamperedPath;

  // 2. Gera um pacote válido da MESMA biblioteca assinado por outra chave independente (sem rotação).
  const strangerKey = join(state.pkgDir, "stranger.key");
  const strangerPath = join(importDir, "stranger.paprika-lib");
  const strangerExp = runPaprikaSync(
    serverBin,
    ["lib", "export", state.libId, "--db", state.srcDb, "--key", strangerKey, "-o", strangerPath],
    `${E2E_OWNER_PASSWORD}\n`,
  );
  assert.equal(strangerExp.status, 0, `export com chave alternativa falhou: ${strangerExp.stderr}`);
  state.strangerPkgPath = strangerPath;

  // Testa via CLI: pacote adulterado em banco limpo; pacote de chave desconhecida em banco que já segue a chave original.
  const cliCleanDb = join(state.pkgDir, "cli-tampered.db");
  state.cliTamperedRes = runPaprikaSync(serverBin, ["lib", "import", tamperedPath, "--db", cliCleanDb]);

  const cliFollowDb = join(state.pkgDir, "cli-follow.db");
  const baseImp = runPaprikaSync(serverBin, ["lib", "import", state.validPkgPath, "--db", cliFollowDb]);
  assert.equal(baseImp.status, 0, `importação base na CLI falhou: ${baseImp.stderr}`);
  state.cliStrangerRes = runPaprikaSync(serverBin, ["lib", "import", strangerPath, "--db", cliFollowDb]);

  // Testa via MCP: instala primeiro o pacote válido e depois tenta o adulterado e o de chave desconhecida.
  const validCopy = join(importDir, "valido.paprika-lib");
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
  assert.notEqual(validInstall.isError, true, `instalação base via MCP falhou: ${toolResultText(validInstall)}`);

  state.mcpTamperedRes = (await client.callTool({
    name: "install_library",
    arguments: { file: tamperedPath },
  })) as ToolCallResult;

  state.mcpStrangerRes = (await client.callTool({
    name: "install_library",
    arguments: { file: strangerPath },
  })) as ToolCallResult;
});

Then("tanto a CLI quanto o MCP rejeitam o pacote adulterado", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliTamperedRes && state.mcpTamperedRes);

  assert.notEqual(state.cliTamperedRes.status, 0, "CLI deveria rejeitar pacote .paprika-lib adulterado");
  assert.equal(state.mcpTamperedRes.isError, true, "MCP install_library deveria rejeitar pacote .paprika-lib adulterado");
});

Then("o pacote de chave desconhecida é rejeitado sem rotação tanto na CLI quanto no MCP", async function (this: PaprikaWorld) {
  const state = fedState(this);
  assert.ok(state.cliStrangerRes && state.mcpStrangerRes);

  assert.notEqual(state.cliStrangerRes.status, 0, "CLI deveria rejeitar pacote de outra chave sem --accept-new-key");
  assert.ok(
    `${state.cliStrangerRes.stdout}${state.cliStrangerRes.stderr}`.includes("--accept-new-key"),
    `CLI deveria orientar --accept-new-key: ${state.cliStrangerRes.stderr}`,
  );

  assert.equal(state.mcpStrangerRes.isError, true, "MCP deveria rejeitar pacote de outra chave sem rotação");
  assert.ok(
    toolResultText(state.mcpStrangerRes).toLowerCase().includes("agents cannot accept a new key"),
    `MCP deveria explicar que agentes não aceitam nova chave: ${toolResultText(state.mcpStrangerRes)}`,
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
      console.error("[bdd] cleanup cliente MCP federation falhou:", err);
    }
  }
  for (const srv of state.servers) {
    try {
      await srv.stop();
    } catch (err) {
      console.error("[bdd] cleanup servidor federation falhou:", err);
    }
  }
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] cleanup diretório federation falhou:", err);
    }
  }
});
