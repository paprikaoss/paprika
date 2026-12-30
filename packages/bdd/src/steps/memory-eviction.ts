import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ExternalServer } from "../../../e2e/test/harness.js";
import { PaprikaWorld } from "../world.js";

/**
 * Black-box BDD steps for R-112 (container memory bounds, aside-cache eviction,
 * and large-workspace stability) against the real Go binary `server/bin/paprika`.
 */

type ToolResult = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
};

interface WorkspaceRecord {
  id: string;
  name: string;
  nodeId: string;
  initialName: string;
  updatedName: string;
}

interface MemoryState {
  servers: ExternalServer[];
  procs: ChildProcess[];
  clients: Client[];
  dirs: string[];

  server?: ExternalServer;
  gomemlimit?: string;
  restartedProc?: ChildProcess;
  restartedUrl?: string;
  restartedCookie?: string;
  persistedNodeId?: string;

  activeWsId?: string;
  asideRecords: WorkspaceRecord[];
  agent?: Client;

  largeWsId?: string;
  largeTargetNodeId?: string;
  largeExpectedCount?: number;
}

function memState(world: PaprikaWorld): MemoryState {
  if (!world.data.memoryEviction) {
    world.data.memoryEviction = {
      servers: [],
      procs: [],
      clients: [],
      dirs: [],
      asideRecords: [],
    } satisfies MemoryState;
  }
  return world.data.memoryEviction as MemoryState;
}

async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function toolText(result: ToolResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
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

async function spawnServeWithEnv(
  serverBin: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ proc: ChildProcess; url: string; getLog: () => string }> {
  const proc = spawn(serverBin, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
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
      const idx = log.indexOf("canvas: http://");
      if (idx >= 0) {
        const tail = log.slice(idx + "canvas: ".length);
        const end = tail.search(/\s/);
        const candidate = end >= 0 ? tail.slice(0, end) : tail;
        if (candidate.startsWith("http://")) {
          clearTimeout(timer);
          ok(candidate);
        }
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`paprika serve exited prematurely (${code}):\n${log}`));
    });
  });
  return { proc, url, getLog: () => log };
}

async function terminateProcess(proc: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (proc.exitCode !== null) {
    return { code: proc.exitCode, signal: proc.signalCode };
  }
  return new Promise((resolve) => {
    const killTimer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }, 8_000);
    proc.once("exit", (code, signal) => {
      clearTimeout(killTimer);
      resolve({ code, signal });
    });
    proc.kill("SIGTERM");
  });
}

function buildSyntheticDocument(totalNodes: number): {
  doc: Record<string, unknown>;
  targetNodeId: string;
} {
  assert.ok(totalNodes >= 2, "synthetic document needs at least 2 nodes");
  const rootId = "mem_root_frame";
  const childCount = totalNodes - 1;
  const childIds: string[] = [];
  const entries: Array<[string, Record<string, unknown>]> = [];

  for (let i = 0; i < childCount; i++) {
    const id = `mem_n_${i}`;
    childIds.push(id);
    entries.push([
      id,
      {
        id,
        name: `Item ${i}`,
        type: "rect",
        parentId: rootId,
        x: (i % 50) * 24,
        y: Math.floor(i / 50) * 24,
        width: 20,
        height: 20,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        fill: "#3b82f6",
        radius: 2,
      },
    ]);
  }

  entries.unshift([
    rootId,
    {
      id: rootId,
      name: "Memory Root Frame",
      type: "frame",
      parentId: null,
      x: 0,
      y: 0,
      width: 1400,
      height: 1200,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      fill: "#ffffff",
      radius: 0,
      clip: false,
      children: childIds,
    },
  ]);

  return {
    doc: {
      format: "paprika/1",
      id: "memlarge01",
      name: `Synthetic ${totalNodes} Nodes`,
      tokens: {},
      rootIds: [rootId],
      nodes: Object.fromEntries(entries),
    },
    targetNodeId: childIds[childIds.length - 1]!,
  };
}

// ---------------------------------------------------------------- Scenario 1: GOMEMLIMIT startup & persistence

Given(
  "I started an isolated memory-bounded server with GOMEMLIMIT {string}",
  async function (this: PaprikaWorld, limit: string) {
    const state = memState(this);
    const { startServer } = await harnessModule();
    const srv = await startServer({ env: { GOMEMLIMIT: limit } });
    state.servers.push(srv);
    state.server = srv;
    state.gomemlimit = limit;
  },
);

Then(
  "the memory-bounded server is healthy and skips the cgroup auto-limit log",
  async function (this: PaprikaWorld) {
    const state = memState(this);
    assert.ok(state.server, "memory-bounded server was not started");
    const res = await state.server.fetch("/api/health");
    assert.equal(res.status, 200, `expected 200 from /api/health, got ${res.status}`);
    const body = (await res.json()) as { storage?: string; ok?: boolean };
    assert.ok(
      body.storage === "sqlite" || body.ok === true,
      `unexpected /api/health payload: ${JSON.stringify(body)}`,
    );
    const log = state.server.log();
    assert.ok(
      !log.includes("memória: limite do container"),
      `GOMEMLIMIT override should suppress cgroup auto-limit log, got:\n${log}`,
    );
  },
);

When(
  "I apply a node write to the memory-bounded server and restart it cleanly",
  async function (this: PaprikaWorld) {
    const state = memState(this);
    const srv = state.server;
    assert.ok(srv, "memory-bounded server was not started");

    const nodeId = "mem_persist_rect";
    state.persistedNodeId = nodeId;
    const opRes = await srv.fetch("/api/ops", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        label: "memory limit persistence write",
        ops: [
          {
            op: "create",
            node: {
              type: "rect",
              id: nodeId,
              name: "GOMEMLIMIT Persisted Node",
              x: 40,
              y: 40,
              width: 100,
              height: 60,
              fill: "#22c55e",
            },
          },
        ],
      }),
    });
    const opBody = await opRes.text();
    assert.equal(opRes.status, 200, `POST /api/ops failed: ${opRes.status} ${opBody}`);

    const dbPath = srv.db;
    const keyFile = srv.keyFile;
    const dir = srv.dir;
    // Terminate without removing dir so we can restart on the same encrypted DB.
    const exit = await terminateProcess(srv.proc);
    assert.equal(exit.code, 0, `expected clean exit 0 on SIGTERM, got code=${exit.code} signal=${exit.signal}`);
    assert.ok(!existsSync(`${dbPath}-wal`), "WAL file should be checkpointed on SIGTERM");
    // Remove srv from state.servers (already stopped) and track dir for After cleanup.
    state.servers = state.servers.filter((s) => s !== srv);
    state.dirs.push(dir);

    const { serverBin, E2E_OWNER_PASSWORD } = await harnessModule();
    const restarted = await spawnServeWithEnv(
      serverBin,
      ["serve", "--db", dbPath, "--port", "0", "--backup-every", "0"],
      {
        PAPRIKA_KEY_FILE: keyFile,
        GOMEMLIMIT: state.gomemlimit ?? "128MiB",
      },
    );
    state.procs.push(restarted.proc);
    state.restartedProc = restarted.proc;
    state.restartedUrl = restarted.url;

    const loginRes = await fetch(`${restarted.url}/api/auth/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: E2E_OWNER_PASSWORD }),
    });
    assert.equal(loginRes.status, 200, `unlock after restart failed: ${loginRes.status}`);
    const sessionVal = extractCookieValue(loginRes, "paprika_session");
    assert.ok(sessionVal, "unlock after restart did not return paprika_session cookie");
    state.restartedCookie = `paprika_session=${sessionVal}`;
  },
);

Then("the written node survives restart under GOMEMLIMIT", async function (this: PaprikaWorld) {
  const state = memState(this);
  assert.ok(state.restartedUrl && state.restartedCookie && state.persistedNodeId);
  const healthRes = await fetch(`${state.restartedUrl}/api/health`);
  assert.equal(healthRes.status, 200, `restarted /api/health returned ${healthRes.status}`);
  const docRes = await fetch(`${state.restartedUrl}/api/document`, {
    headers: { Cookie: state.restartedCookie },
  });
  assert.equal(docRes.status, 200, `restarted /api/document returned ${docRes.status}`);
  const payload = (await docRes.json()) as { doc?: { nodes?: Record<string, { name?: string }> } };
  const nodes = payload.doc?.nodes;
  assert.ok(nodes && Object.hasOwn(nodes, state.persistedNodeId), "persisted node missing after restart");
  const entry = new Map(Object.entries(nodes)).get(state.persistedNodeId);
  assert.equal(entry?.name, "GOMEMLIMIT Persisted Node");
});

// ---------------------------------------------------------------- Scenario 2: Multi-workspace LRU aside eviction

Given(
  "I started an isolated memory-bounded server with {int} additional non-active workspaces",
  async function (this: PaprikaWorld, count: number) {
    const state = memState(this);
    const { startServer, createAgentToken, mcpTransport } = await harnessModule();
    const ClientCtor = await mcpClientClass();

    const srv = await startServer({ env: { GOMEMLIMIT: "128MiB" } });
    state.servers.push(srv);
    state.server = srv;

    const listRes = await srv.fetch("/api/workspaces");
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { active: string };
    state.activeWsId = listData.active;

    state.asideRecords = [];
    for (let i = 1; i <= count; i++) {
      const wsName = `Aside WS ${i}`;
      const createRes = await srv.fetch("/api/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: wsName }),
      });
      assert.equal(createRes.status, 201, `failed creating workspace ${wsName}: ${createRes.status}`);
      const created = (await createRes.json()) as { workspace: { id: string; name: string } };
      state.asideRecords.push({
        id: created.workspace.id,
        name: wsName,
        nodeId: `aside_node_${i}`,
        initialName: `Initial Node ${i}`,
        updatedName: `Updated Node ${i}`,
      });
    }

    const token = await createAgentToken(srv.url, "memory-evict-agent", "editor");
    const client = new ClientCtor({ name: "memory-evict-agent", version: "0" });
    await client.connect(mcpTransport(srv.url, { Authorization: `Bearer ${token}` }));
    state.clients.push(client);
    state.agent = client;
  },
);

When(
  "an MCP agent creates and updates a node in each of the {int} non-active workspaces",
  async function (this: PaprikaWorld, count: number) {
    const state = memState(this);
    assert.ok(state.agent, "MCP agent not connected");
    assert.equal(state.asideRecords.length, count, `expected ${count} aside workspaces`);

    for (const rec of state.asideRecords) {
      const createRes = (await state.agent.callTool({
        name: "create_nodes",
        arguments: {
          workspaceId: rec.id,
          historyLabel: `create ${rec.nodeId}`,
          nodes: [
            {
              type: "rect",
              id: rec.nodeId,
              name: rec.initialName,
              x: 20,
              y: 20,
              width: 80,
              height: 40,
              fill: "#6366f1",
            },
          ],
        },
      })) as ToolResult;
      assert.ok(!createRes.isError, `create_nodes failed for ${rec.name}: ${toolText(createRes)}`);

      const updateRes = (await state.agent.callTool({
        name: "update_nodes",
        arguments: {
          workspaceId: rec.id,
          historyLabel: `update ${rec.nodeId}`,
          updates: [{ id: rec.nodeId, props: { name: rec.updatedName, opacity: 0.5 } }],
        },
      })) as ToolResult;
      assert.ok(!updateRes.isError, `update_nodes failed for ${rec.name}: ${toolText(updateRes)}`);
    }

    // Confirm the active workspace never changed during aside writes (ensuring all 5 went through `s.aside`).
    const wsRes = await state.server!.fetch("/api/workspaces");
    const wsData = (await wsRes.json()) as { active: string };
    assert.equal(wsData.active, state.activeWsId, "active workspace should remain unchanged during aside writes");
  },
);

Then(
  "the earliest evicted workspace reloads its latest write from SQLite",
  async function (this: PaprikaWorld) {
    const state = memState(this);
    assert.ok(state.agent && state.asideRecords.length >= 3);
    const earliest = state.asideRecords[0]!;

    const readRes = (await state.agent.callTool({
      name: "get_nodes",
      arguments: { workspaceId: earliest.id, ids: [earliest.nodeId] },
    })) as ToolResult;
    assert.ok(!readRes.isError, `get_nodes failed on evicted workspace: ${toolText(readRes)}`);
    const parsed = JSON.parse(toolText(readRes)) as {
      nodes?: Array<{ id?: string; name?: string; opacity?: number }>;
    };
    const node = parsed.nodes?.find((n) => n.id === earliest.nodeId);
    assert.ok(node, `evicted workspace ${earliest.id} lost node ${earliest.nodeId}`);
    assert.equal(node.name, earliest.updatedName, "evicted workspace lost latest name update");
    assert.equal(node.opacity, 0.5, "evicted workspace lost latest opacity update");
  },
);

Then(
  "undoing the latest step on the evicted workspace reverts only the update",
  async function (this: PaprikaWorld) {
    const state = memState(this);
    assert.ok(state.agent && state.asideRecords.length >= 1);
    const earliest = state.asideRecords[0]!;

    const undoRes = (await state.agent.callTool({
      name: "step_history",
      arguments: { workspaceId: earliest.id, direction: "undo" },
    })) as ToolResult;
    assert.ok(!undoRes.isError, `step_history undo failed: ${toolText(undoRes)}`);
    const undoBody = JSON.parse(toolText(undoRes)) as { applied?: boolean; undone?: boolean };
    assert.equal(undoBody.applied, true, "undo should apply on reloaded evicted workspace");
    assert.equal(undoBody.undone, true, "undone flag should be true");

    const afterRes = (await state.agent.callTool({
      name: "get_nodes",
      arguments: { workspaceId: earliest.id, ids: [earliest.nodeId] },
    })) as ToolResult;
    assert.ok(!afterRes.isError, `get_nodes after undo failed: ${toolText(afterRes)}`);
    const parsed = JSON.parse(toolText(afterRes)) as {
      nodes?: Array<{ id?: string; name?: string; opacity?: number }>;
    };
    const node = parsed.nodes?.find((n) => n.id === earliest.nodeId);
    assert.ok(node, "node should still exist after undoing only the update step");
    assert.equal(node.name, earliest.initialName, "name should revert to initial value after single undo");
    assert.equal(node.opacity, 1, "opacity should revert to 1 after single undo");
  },
);

Then(
  "switching the active workspace across all {int} workspaces preserves every document",
  async function (this: PaprikaWorld, totalCount: number) {
    const state = memState(this);
    const srv = state.server;
    assert.ok(srv && state.activeWsId);
    assert.equal(state.asideRecords.length + 1, totalCount);

    for (const rec of state.asideRecords) {
      const openRes = await srv.fetch(`/api/workspaces/${encodeURIComponent(rec.id)}/open`, {
        method: "POST",
      });
      assert.equal(openRes.status, 200, `failed opening workspace ${rec.id}: ${openRes.status}`);
      const doc = (await srv.doc()) as unknown as {
        id: string;
        nodes: Record<string, { name?: string }>;
      };
      assert.equal(doc.id, rec.id, "opened document id mismatch");
      const expectedName = rec === state.asideRecords[0] ? rec.initialName : rec.updatedName;
      const nodeMap = new Map(Object.entries(doc.nodes));
      assert.equal(
        nodeMap.get(rec.nodeId)?.name,
        expectedName,
        `workspace ${rec.name} node mismatch after switching active workspace`,
      );
    }

    const backRes = await srv.fetch(`/api/workspaces/${encodeURIComponent(state.activeWsId)}/open`, {
      method: "POST",
    });
    assert.equal(backRes.status, 200, `failed switching back to original active workspace: ${backRes.status}`);
    const origDoc = (await srv.doc()) as unknown as { id: string };
    assert.equal(origDoc.id, state.activeWsId);
  },
);

// ---------------------------------------------------------------- Scenario 3: Large 2,000-node workspace stability

When(
  "I import and open a synthetic workspace with {int} nodes",
  async function (this: PaprikaWorld, totalNodes: number) {
    const state = memState(this);
    const srv = state.server;
    assert.ok(srv, "memory-bounded server was not started");

    const { doc, targetNodeId } = buildSyntheticDocument(totalNodes);
    state.largeTargetNodeId = targetNodeId;
    state.largeExpectedCount = totalNodes;

    const impRes = await srv.fetch("/api/workspaces/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `Large ${totalNodes}`,
        document: doc,
      }),
    });
    const impText = await impRes.text();
    assert.equal(impRes.status, 201, `import failed (${impRes.status}): ${impText}`);
    const imported = JSON.parse(impText) as { workspace: { id: string; nodes: number } };
    assert.equal(imported.workspace.nodes, totalNodes, "imported workspace node count mismatch");
    state.largeWsId = imported.workspace.id;

    const openRes = await srv.fetch(`/api/workspaces/${encodeURIComponent(state.largeWsId)}/open`, {
      method: "POST",
    });
    assert.equal(openRes.status, 200, `open large workspace failed: ${openRes.status}`);
  },
);

Then(
  "the document endpoint returns all {int} nodes and accepts a live update",
  async function (this: PaprikaWorld, totalNodes: number) {
    const state = memState(this);
    const srv = state.server;
    assert.ok(srv && state.largeTargetNodeId);

    const doc = (await srv.doc()) as unknown as { nodes: Record<string, { name?: string }> };
    const nodeCount = Object.keys(doc.nodes).length;
    assert.equal(nodeCount, totalNodes, `expected ${totalNodes} nodes from /api/document, got ${nodeCount}`);

    const opRes = await srv.fetch("/api/ops", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        label: "large workspace live update",
        ops: [
          {
            op: "update",
            id: state.largeTargetNodeId,
            props: { name: "Large Target Updated", opacity: 0.75 },
          },
        ],
      }),
    });
    assert.equal(opRes.status, 200, `live update on large workspace failed: ${opRes.status}`);

    const updatedDoc = (await srv.doc()) as unknown as {
      nodes: Record<string, { name?: string; opacity?: number }>;
    };
    const updatedNode = new Map(Object.entries(updatedDoc.nodes)).get(state.largeTargetNodeId);
    assert.equal(updatedNode?.name, "Large Target Updated");
    assert.equal(updatedNode?.opacity, 0.75);

    const healthRes = await srv.fetch("/api/health");
    assert.equal(healthRes.status, 200, `/api/health after large write returned ${healthRes.status}`);
  },
);

Then(
  "sending SIGTERM shuts down the large-workspace server cleanly with no lingering WAL",
  async function (this: PaprikaWorld) {
    const state = memState(this);
    const srv = state.server;
    assert.ok(srv, "memory-bounded server missing");

    const dbPath = srv.db;
    const dir = srv.dir;
    const exit = await terminateProcess(srv.proc);
    assert.equal(exit.code, 0, `expected exit code 0 on SIGTERM, got code=${exit.code} signal=${exit.signal}`);
    assert.ok(!existsSync(`${dbPath}-wal`), "WAL file lingered after SIGTERM shutdown");

    state.servers = state.servers.filter((s) => s !== srv);
    state.dirs.push(dir);
  },
);

// ---------------------------------------------------------------- Teardown

After(async function (this: PaprikaWorld) {
  const state = this.data.memoryEviction as MemoryState | undefined;
  if (!state) return;

  await Promise.allSettled(state.clients.map((c) => c.close().catch(() => undefined)));
  await Promise.allSettled(state.procs.map((p) => terminateProcess(p).catch(() => undefined)));
  await Promise.allSettled(state.servers.map((s) => s.stop().catch(() => undefined)));
  for (const dir of state.dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
});
