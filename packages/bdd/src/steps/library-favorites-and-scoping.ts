// BDD steps for v2.4 Component Library Favorites & Project Scoping (PRs #753 and #754).
// Spec: qa/features/library-favorites-and-scoping.feature.
// Contracts:
//   - server/contract/mcp.json (create_library, list_libraries, manage_library, search_components,
//     create_instance, manage_folder, manage_workspace, get_history)
//   - server/internal/server/libraries_http.go (/api/libraries, /api/libraries/:id/favorite,
//     /api/libraries/:id/folder, /api/libraries/:id/load, /api/workspaces/:id/instances)
//   - apps/web/src/components/frontends/overview/{overview,library-item,sidebar}.tsx
//   - apps/web/src/components/frontends/library-load/library-load-dialog.tsx
// Seeded UI locale is pt-BR (see qa/README.md).
import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, ensureAgent } from "./editor-common.js";

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

type LibraryRecord = {
  id: string;
  name: string;
  folderId?: string;
  favorited?: boolean;
  loaded?: boolean;
  loadedBy?: number;
  version?: number;
};

type ComponentHit = {
  key: string;
  name: string;
  libraryId?: string;
};

type HistorySnapshot = {
  entries: number;
  steps: number;
  canUndo: boolean;
  canRedo: boolean;
};

type LibraryV24State = {
  projects: Map<string, string>;
  workspaces: Map<string, string>;
  libraries: Map<string, { id: string; compKey: string; pageId: string }>;
  pages: Map<string, string>;
  createdWorkspaces: Set<string>;
  createdLibraries: Set<string>;
  historyBeforeFavorite?: {
    library: HistorySnapshot;
    activeWorkspace: HistorySnapshot;
    activeDocVersion: number;
  };
  nextKeySeq: number;
};

function getState(world: PaprikaWorld): LibraryV24State {
  let state = world.data.libV24 as LibraryV24State | undefined;
  if (!state) {
    state = {
      projects: new Map<string, string>(),
      workspaces: new Map<string, string>(),
      libraries: new Map<string, { id: string; compKey: string; pageId: string }>(),
      pages: new Map<string, string>(),
      createdWorkspaces: new Set<string>(),
      createdLibraries: new Set<string>(),
      nextKeySeq: 1,
    };
    world.data.libV24 = state;
  }
  return state;
}

function toolText(res: ToolResult): string {
  return (res.content ?? []).map((c) => c.text ?? "").join("\n");
}

function toolJson<T>(res: ToolResult): T {
  if (res.structuredContent) return res.structuredContent as T;
  return JSON.parse(toolText(res)) as T;
}

async function callRaw(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const client = await ensureAgent(world);
  return (await client.callTool({ name: tool, arguments: args })) as ToolResult;
}

async function callOk<T = Record<string, unknown>>(
  world: PaprikaWorld,
  tool: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res = (await callAgentTool(world, tool, args)) as ToolResult;
  assert.ok(!res.isError, `${tool} failed: ${toolText(res)}`);
  return toolJson<T>(res);
}

async function pollUntil(fn: () => Promise<void>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      await fn();
      return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastErr;
}

async function resolveWorkspaceId(world: PaprikaWorld, name: string): Promise<string> {
  const state = getState(world);
  const tracked = state.workspaces.get(name);
  if (tracked) return tracked;
  const res = await world.session!.external.fetch("/api/workspaces");
  assert.equal(res.status, 200, `GET /api/workspaces failed (${res.status})`);
  const body = (await res.json()) as { workspaces: Array<{ id: string; name: string }> };
  const found = body.workspaces.find((w) => w.name === name);
  assert.ok(found, `workspace "${name}" not found`);
  state.workspaces.set(name, found.id);
  return found.id;
}

function requireProjectId(world: PaprikaWorld, name: string): string {
  const id = getState(world).projects.get(name);
  assert.ok(id, `project "${name}" was not created in this scenario`);
  return id;
}

function requireLibrary(world: PaprikaWorld, name: string): { id: string; compKey: string; pageId: string } {
  const entry = getState(world).libraries.get(name);
  assert.ok(entry, `library "${name}" was not created in this scenario`);
  return entry;
}

async function readHistorySnapshot(world: PaprikaWorld, workspaceId?: string): Promise<HistorySnapshot> {
  const args: Record<string, unknown> = { limit: 200 };
  if (workspaceId) args.workspaceId = workspaceId;
  const out = await callOk<{
    entries?: unknown[];
    steps?: unknown[];
    canUndo?: boolean;
    canRedo?: boolean;
  }>(world, "get_history", args);
  return {
    entries: Array.isArray(out.entries) ? out.entries.length : 0,
    steps: Array.isArray(out.steps) ? out.steps.length : 0,
    canUndo: Boolean(out.canUndo),
    canRedo: Boolean(out.canRedo),
  };
}

async function createAndPublishLibrary(
  world: PaprikaWorld,
  libName: string,
  compName: string,
  folderId?: string,
): Promise<{ id: string; compKey: string; pageId: string }> {
  const state = getState(world);
  const args: Record<string, unknown> = {
    name: libName,
    description: `BDD library ${libName}`,
  };
  if (folderId) args.folderId = folderId;

  const created = await callOk<{ library: LibraryRecord; pageId: string }>(world, "create_library", args);
  const libId = created.library.id;
  const pageId = created.pageId;
  const compKey = `v24Comp${state.nextKeySeq++}`;

  state.createdLibraries.add(libId);
  state.libraries.set(libName, { id: libId, compKey, pageId });

  await callOk(world, "create_nodes", {
    workspaceId: libId,
    parentId: pageId,
    nodes: [
      {
        type: "frame",
        id: compKey,
        name: compName,
        width: 140,
        height: 44,
        fill: "#c8372d",
        radius: 8,
        component: true,
        children: [
          {
            type: "text",
            id: `${compKey}Lbl`,
            text: compName,
            color: "#ffffff",
          },
        ],
      },
    ],
  });

  const pub = await callOk<{ version: number }>(world, "publish_library", {
    libraryId: libId,
    notes: `Initial publish of ${libName}`,
  });
  assert.equal(pub.version, 1, `expected publish v1 for "${libName}", got ${pub.version}`);
  return { id: libId, compKey, pageId };
}

async function createProject(world: PaprikaWorld, name: string): Promise<string> {
  const state = getState(world);
  const existing = state.projects.get(name);
  if (existing) return existing;
  const res = await callOk<{ folder: { id: string; name: string } }>(world, "manage_folder", {
    action: "create",
    name,
  });
  state.projects.set(name, res.folder.id);
  return res.folder.id;
}

async function createWorkspaceInProject(world: PaprikaWorld, wsName: string, projectName?: string): Promise<string> {
  const state = getState(world);
  const created = await callOk<{ workspace: { id: string; name: string }; pageId?: string }>(
    world,
    "create_workspace",
    { name: wsName, page: "Screen" },
  );
  const wsId = created.workspace.id;
  state.createdWorkspaces.add(wsId);
  state.workspaces.set(wsName, wsId);

  if (projectName) {
    const folderId = requireProjectId(world, projectName);
    await callOk(world, "manage_workspace", {
      action: "move",
      id: wsId,
      folderId,
    });
  }
  return wsId;
}

async function fetchHttpLibraries(world: PaprikaWorld, workspaceId?: string): Promise<LibraryRecord[]> {
  const path = workspaceId
    ? `/api/libraries?workspaceId=${encodeURIComponent(workspaceId)}`
    : "/api/libraries";
  const res = await world.session!.external.fetch(path);
  assert.equal(res.status, 200, `GET ${path} failed (${res.status})`);
  const body = (await res.json()) as { libraries: LibraryRecord[] };
  return body.libraries;
}

async function openLoadLibraryDialog(world: PaprikaWorld, wsName: string) {
  const wsId = await resolveWorkspaceId(world, wsName);
  await world.page.goto(`${world.url}/w/${wsId}`);
  const panelHeading = world.page.getByRole("heading", { name: "Bibliotecas", level: 2 });
  await panelHeading.waitFor({ state: "visible", timeout: 15_000 });
  const toggleBtn = panelHeading.getByRole("button");
  if ((await toggleBtn.getAttribute("aria-expanded")) !== "true") {
    await toggleBtn.click();
  }
  const loadBtn = world.page.getByRole("button", { name: "Carregar biblioteca…" });
  await loadBtn.waitFor({ state: "visible", timeout: 10_000 });
  await loadBtn.click();
  const dialog = world.page.getByRole("dialog", { name: "Carregar biblioteca" });
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  return dialog;
}

// ---------------------------------------------------------------- Cleanup hook

After({ tags: "@libraries-v24" }, async function (this: PaprikaWorld) {
  const state = this.data.libV24 as LibraryV24State | undefined;
  if (!state || !this.session) return;

  try {
    // 1. Delete extra consumer workspaces first so they do not hold library_loads locks.
    for (const wsId of state.createdWorkspaces) {
      try {
        await this.session.external.fetch(`/api/workspaces/${encodeURIComponent(wsId)}`, {
          method: "DELETE",
        });
      } catch (err) {
        console.error(`[bdd] @libraries-v24 failed deleting workspace ${wsId}:`, err);
      }
    }

    // 2. Unload any library from remaining workspaces (such as Demo Paprika) if needed, then delete libraries.
    const remainingRes = await this.session.external.fetch("/api/workspaces");
    const remainingWs = remainingRes.ok
      ? (((await remainingRes.json()) as { workspaces?: Array<{ id: string }> }).workspaces ?? [])
      : [];

    for (const libId of state.createdLibraries) {
      try {
        const del = await this.session.external.fetch(`/api/workspaces/${encodeURIComponent(libId)}`, {
          method: "DELETE",
        });
        if (del.status === 409 && this.agent) {
          for (const ws of remainingWs) {
            const first = await callRaw(this, "manage_library", {
              action: "unload",
              libraryId: libId,
              workspaceId: ws.id,
            });
            if (!first.isError) {
              const sc = first.structuredContent as { unloaded?: boolean; confirmToken?: string } | undefined;
              if (!sc?.unloaded && sc?.confirmToken) {
                await callRaw(this, "manage_library", {
                  action: "unload",
                  libraryId: libId,
                  workspaceId: ws.id,
                  confirmToken: sc.confirmToken,
                });
              }
            }
          }
          await this.session.external.fetch(`/api/workspaces/${encodeURIComponent(libId)}`, {
            method: "DELETE",
          });
        }
      } catch (err) {
        console.error(`[bdd] @libraries-v24 failed deleting library ${libId}:`, err);
      }
    }
  } catch (err) {
    console.error("[bdd] @libraries-v24 cleanup failed:", err);
  } finally {
    this.data.libV24 = undefined;
  }
});

// ---------------------------------------------------------------- Given steps

Given(
  "a published component library {string} with component {string} exists",
  async function (this: PaprikaWorld, libName: string, compName: string) {
    await createAndPublishLibrary(this, libName, compName);
  },
);

Given(
  "projects {string} and {string} exist with workspaces {string} and {string}",
  async function (this: PaprikaWorld, projA: string, projB: string, wsA: string, wsB: string) {
    await createProject(this, projA);
    await createProject(this, projB);
    await createWorkspaceInProject(this, wsA, projA);
    await createWorkspaceInProject(this, wsB, projB);
  },
);

Given(
  "workspace {string} exists in project {string}",
  async function (this: PaprikaWorld, wsName: string, projName: string) {
    await createWorkspaceInProject(this, wsName, projName);
  },
);

Given(
  "a published library {string} scoped to project {string} with component {string} exists",
  async function (this: PaprikaWorld, libName: string, projName: string, compName: string) {
    const folderId = requireProjectId(this, projName);
    const created = await createAndPublishLibrary(this, libName, compName, folderId);
    const libs = await fetchHttpLibraries(this);
    const found = libs.find((l) => l.id === created.id);
    assert.equal(found?.folderId, folderId, `library "${libName}" was not scoped to project "${projName}"`);
  },
);

Given(
  "workspace {string} has component pages {string} and {string}",
  async function (this: PaprikaWorld, wsName: string, pageA: string, pageB: string) {
    const state = getState(this);
    const wsId = await resolveWorkspaceId(this, wsName);
    const pageAId = `v24PageA${state.nextKeySeq++}`;
    const pageBId = `v24PageB${state.nextKeySeq++}`;

    await callOk(this, "apply_ops", {
      workspaceId: wsId,
      ops: [
        { op: "create", parentId: null, node: { id: pageAId, type: "page", name: pageA } },
        {
          op: "create",
          parentId: pageAId,
          node: {
            id: `${pageAId}Comp`,
            type: "frame",
            name: "Extracted Button",
            width: 120,
            height: 40,
            fill: "#2563eb",
            component: true,
          },
        },
        { op: "create", parentId: null, node: { id: pageBId, type: "page", name: pageB } },
        {
          op: "create",
          parentId: pageBId,
          node: {
            id: `${pageBId}Comp`,
            type: "frame",
            name: "Extracted Icon",
            width: 32,
            height: 32,
            fill: "#16a34a",
            component: true,
          },
        },
      ],
    });

    state.pages.set(pageA, pageAId);
    state.pages.set(pageB, pageBId);
  },
);

// ---------------------------------------------------------------- Scenario 1: Favorites MCP/HTTP & undo history

When(
  "the agent favorites library {string} via MCP",
  async function (this: PaprikaWorld, libName: string) {
    const state = getState(this);
    const lib = requireLibrary(this, libName);
    const activeWsId = await resolveWorkspaceId(this, "Demo Paprika");

    // Capture undo history & version before favoriting so we prove favoriting does not pollute undo history.
    state.historyBeforeFavorite = {
      library: await readHistorySnapshot(this, lib.id),
      activeWorkspace: await readHistorySnapshot(this, activeWsId),
      activeDocVersion: await this.session!.external.version(),
    };

    const res = await callOk<{ favorited: boolean; library: LibraryRecord }>(this, "manage_library", {
      action: "favorite",
      libraryId: lib.id,
    });
    assert.equal(res.favorited, true, "manage_library favorite did not return favorited=true");
    assert.equal(res.library.favorited, true, "manage_library library payload missing favorited=true");
  },
);

Then(
  "library {string} is reported as favorited in MCP and HTTP listings",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);

    const mcpListed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", {});
    const mcpRow = mcpListed.libraries.find((l) => l.id === lib.id);
    assert.ok(mcpRow, `library "${libName}" missing from MCP list_libraries`);
    assert.equal(mcpRow.favorited, true, `MCP list_libraries reported favorited=${String(mcpRow.favorited)}`);

    const httpListed = await fetchHttpLibraries(this);
    const httpRow = httpListed.find((l) => l.id === lib.id);
    assert.ok(httpRow, `library "${libName}" missing from GET /api/libraries`);
    assert.equal(httpRow.favorited, true, `GET /api/libraries reported favorited=${String(httpRow.favorited)}`);
  },
);

Then(
  "favoriting library {string} did not add undo history entries",
  async function (this: PaprikaWorld, libName: string) {
    const state = getState(this);
    const lib = requireLibrary(this, libName);
    const activeWsId = await resolveWorkspaceId(this, "Demo Paprika");
    const before = state.historyBeforeFavorite;
    assert.ok(before, "baseline history snapshot was not recorded");

    const libAfter = await readHistorySnapshot(this, lib.id);
    const wsAfter = await readHistorySnapshot(this, activeWsId);
    const versionAfter = await this.session!.external.version();

    assert.deepEqual(libAfter, before.library, "favoriting polluted the library undo history");
    assert.deepEqual(wsAfter, before.activeWorkspace, "favoriting polluted the active workspace undo history");
    assert.equal(versionAfter, before.activeDocVersion, "favoriting unexpectedly bumped active document version");
  },
);

When(
  "library {string} is unfavorited via HTTP and favorited again via HTTP",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);

    const delRes = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(lib.id)}/favorite`, {
      method: "DELETE",
    });
    assert.equal(delRes.status, 200, `DELETE favorite expected 200, got ${delRes.status}`);
    const delBody = (await delRes.json()) as { library: LibraryRecord };
    assert.equal(delBody.library.favorited, false, "DELETE favorite should set favorited=false");

    const mcpCheck = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", {});
    assert.equal(
      mcpCheck.libraries.find((l) => l.id === lib.id)?.favorited,
      false,
      "MCP list_libraries did not reflect unfavorite after HTTP DELETE",
    );

    const postRes = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(lib.id)}/favorite`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ favorited: true }),
    });
    assert.equal(postRes.status, 200, `POST favorite expected 200, got ${postRes.status}`);
    const postBody = (await postRes.json()) as { library: LibraryRecord };
    assert.equal(postBody.library.favorited, true, "POST favorite should set favorited=true");
  },
);

Then("invalid library favorite requests are rejected over HTTP and MCP", async function (this: PaprikaWorld) {
  const state = getState(this);
  const demoWsId = await resolveWorkspaceId(this, "Demo Paprika");
  const anyLib = state.libraries.values().next().value as { id: string } | undefined;
  assert.ok(anyLib, "expected at least one library for validation checks");

  const wsHttp = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(demoWsId)}/favorite`, {
    method: "POST",
  });
  assert.equal(wsHttp.status, 400, `favoriting a workspace via /api/libraries should return 400, got ${wsHttp.status}`);

  const missingHttp = await this.session!.external.fetch("/api/libraries/nonexistent-lib-v24/favorite", {
    method: "POST",
  });
  assert.equal(missingHttp.status, 404, `favoriting a missing library should return 404, got ${missingHttp.status}`);

  const badTypeHttp = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(anyLib.id)}/favorite`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ favorited: "yes" }),
  });
  assert.equal(badTypeHttp.status, 400, `invalid favorited type should return 400, got ${badTypeHttp.status}`);

  const wsMcp = await callRaw(this, "manage_library", { action: "favorite", libraryId: demoWsId });
  assert.equal(wsMcp.isError, true, "MCP favorite on regular workspace should fail");
  assert.ok(toolText(wsMcp).toLowerCase().includes("not a library"), `unexpected MCP error: ${toolText(wsMcp)}`);

  const badArgMcp = await callRaw(this, "manage_library", {
    action: "favorite",
    libraryId: anyLib.id,
    version: 1,
  });
  assert.equal(badArgMcp.isError, true, "MCP favorite with extraneous version arg should fail");
  assert.ok(toolText(badArgMcp).toLowerCase().includes("does not take"), `unexpected MCP error: ${toolText(badArgMcp)}`);
});

// ---------------------------------------------------------------- Scenario 2: UI favorite filter, reload, Load dialog sort

When(
  "I open the libraries overview and favorite library {string} from its card",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    await this.page.goto(`${this.url}/?view=libraries`);
    const card = this.page.locator(`li[data-library-id="${lib.id}"]`);
    await card.waitFor({ state: "visible", timeout: 15_000 });
    await card.getByRole("button", { name: "Favoritar" }).click();
    await pollUntil(async () => {
      const btn = card.getByRole("button", { name: "Remover favorito" });
      assert.equal(await btn.getAttribute("aria-pressed"), "true");
    });
  },
);

Then(
  "filtering the libraries overview by Favorites shows only {string}",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    const filter = this.page.getByRole("radiogroup", { name: "Filtrar bibliotecas" });
    await filter.getByRole("radio", { name: "Favoritos" }).click();
    await pollUntil(async () => {
      const list = this.page.getByRole("list", { name: "Bibliotecas" });
      assert.equal(await list.locator("li").count(), 1);
      assert.equal(await list.locator(`li[data-library-id="${lib.id}"]`).count(), 1);
    });
  },
);

Then(
  "the sidebar Favorites view lists library {string} even after reloading the browser",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    await this.page.getByRole("button", { name: /Favoritos/ }).click();
    await pollUntil(async () => {
      const favList = this.page.getByRole("list", { name: "Bibliotecas favoritas" });
      assert.equal(await favList.locator(`li[data-library-id="${lib.id}"]`).count(), 1);
    });

    await this.page.reload();
    await this.page.getByRole("button", { name: /Favoritos/ }).click();
    await pollUntil(async () => {
      const favList = this.page.getByRole("list", { name: "Bibliotecas favoritas" });
      assert.equal(await favList.locator(`li[data-library-id="${lib.id}"]`).count(), 1);
    });
  },
);

When(
  "I open the load library dialog in workspace {string}",
  async function (this: PaprikaWorld, wsName: string) {
    await openLoadLibraryDialog(this, wsName);
  },
);

Then(
  "{string} appears before {string} with a favorite indicator",
  async function (this: PaprikaWorld, firstLib: string, secondLib: string) {
    const dialog = this.page.getByRole("dialog", { name: "Carregar biblioteca" });
    await pollUntil(async () => {
      const items = await dialog.getByRole("list", { name: "Bibliotecas" }).getByRole("listitem").allTextContents();
      const firstIdx = items.findIndex((text) => text.includes(firstLib));
      const secondIdx = items.findIndex((text) => text.includes(secondLib));
      assert.ok(firstIdx >= 0, `"${firstLib}" missing from Load library dialog: ${JSON.stringify(items)}`);
      assert.ok(secondIdx >= 0, `"${secondLib}" missing from Load library dialog: ${JSON.stringify(items)}`);
      assert.ok(
        firstIdx < secondIdx,
        `expected favorited "${firstLib}" (index ${firstIdx}) before "${secondLib}" (index ${secondIdx})`,
      );
      const favRow = dialog.getByRole("list", { name: "Bibliotecas" }).getByRole("listitem").nth(firstIdx);
      assert.equal(
        await favRow.getByRole("img", { name: "Biblioteca favorita" }).count(),
        1,
        `favorite star indicator missing on "${firstLib}" row`,
      );
    });
  },
);

When(
  "I unfavorite library {string} from the libraries overview",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    await this.page.goto(`${this.url}/?view=libraries`);
    const card = this.page.locator(`li[data-library-id="${lib.id}"]`);
    await card.waitFor({ state: "visible", timeout: 15_000 });
    await card.getByRole("button", { name: "Remover favorito" }).click();
    await pollUntil(async () => {
      const btn = card.getByRole("button", { name: "Favoritar" });
      assert.equal(await btn.getAttribute("aria-pressed"), "false");
    });
  },
);

Then(
  "library {string} is no longer favorited in the UI or API",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    await this.page.getByRole("button", { name: /Favoritos/ }).click();
    await pollUntil(async () => {
      assert.equal(await this.page.getByRole("list", { name: "Bibliotecas favoritas" }).count(), 0);
    });

    const httpListed = await fetchHttpLibraries(this);
    assert.equal(
      httpListed.find((l) => l.id === lib.id)?.favorited,
      false,
      `API still reports "${libName}" as favorited`,
    );
  },
);

// ---------------------------------------------------------------- Scenario 3: Project scoping isolation

Then(
  "workspace {string} can list, search, load, and instantiate {string} from library {string}",
  async function (this: PaprikaWorld, wsName: string, compName: string, libName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const lib = requireLibrary(this, libName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    assert.ok(
      listed.libraries.some((l) => l.id === lib.id),
      `workspace "${wsName}" cannot see scoped library "${libName}"`,
    );

    const searched = await callOk<{ components: ComponentHit[] }>(this, "search_components", {
      workspaceId: wsId,
      query: compName,
      includeLocal: false,
    });
    assert.ok(
      searched.components.some((c) => c.libraryId === lib.id && c.key === lib.compKey),
      `workspace "${wsName}" search did not find "${compName}" in "${libName}"`,
    );

    const loaded = await callOk<{ version: number }>(this, "manage_library", {
      action: "load",
      libraryId: lib.id,
      workspaceId: wsId,
    });
    assert.equal(loaded.version, 1);

    const inst = await callOk<{ instance: string; component?: string }>(this, "create_instance", {
      workspaceId: wsId,
      libraryId: lib.id,
      componentId: lib.compKey,
      id: `inst-${lib.compKey}-ok`,
      x: 40,
      y: 40,
    });
    assert.equal(inst.instance, `inst-${lib.compKey}-ok`);
    assert.ok(inst.component, "create_instance did not return linked component id");
  },
);

Then(
  "workspaces {string} and {string} cannot see {string} in library listings or component search",
  async function (this: PaprikaWorld, wsNameA: string, wsNameB: string, libName: string) {
    const lib = requireLibrary(this, libName);

    for (const wsName of [wsNameA, wsNameB]) {
      const wsId = await resolveWorkspaceId(this, wsName);

      const mcpList = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
      assert.equal(
        mcpList.libraries.some((l) => l.id === lib.id),
        false,
        `workspace "${wsName}" should not see out-of-scope library "${libName}" via MCP`,
      );

      const httpList = await fetchHttpLibraries(this, wsId);
      assert.equal(
        httpList.some((l) => l.id === lib.id),
        false,
        `workspace "${wsName}" should not see out-of-scope library "${libName}" via HTTP`,
      );

      const searchAll = await callOk<{ components: ComponentHit[] }>(this, "search_components", {
        workspaceId: wsId,
        query: "Alpha",
        includeLocal: false,
      });
      assert.equal(
        searchAll.components.some((c) => c.libraryId === lib.id),
        false,
        `workspace "${wsName}" search returned out-of-scope library "${libName}"`,
      );

      const searchExplicit = await callOk<{ components: ComponentHit[] }>(this, "search_components", {
        workspaceId: wsId,
        libraryIds: [lib.id],
        includeLocal: false,
      });
      assert.equal(
        searchExplicit.components.length,
        0,
        `explicit libraryIds search from "${wsName}" leaked out-of-scope components`,
      );
    }
  },
);

Then(
  "workspaces {string} and {string} are rejected when loading or instantiating {string} over MCP and HTTP",
  async function (this: PaprikaWorld, wsNameA: string, wsNameB: string, libName: string) {
    const lib = requireLibrary(this, libName);

    for (const wsName of [wsNameA, wsNameB]) {
      const wsId = await resolveWorkspaceId(this, wsName);

      const mcpLoad = await callRaw(this, "manage_library", {
        action: "load",
        libraryId: lib.id,
        workspaceId: wsId,
      });
      assert.equal(mcpLoad.isError, true, `MCP load of "${libName}" from "${wsName}" should fail`);
      assert.ok(toolText(mcpLoad).toLowerCase().includes("scoped to project"), `unexpected error: ${toolText(mcpLoad)}`);

      const mcpInst = await callRaw(this, "create_instance", {
        workspaceId: wsId,
        libraryId: lib.id,
        componentId: lib.compKey,
      });
      assert.equal(mcpInst.isError, true, `MCP create_instance of "${libName}" from "${wsName}" should fail`);
      assert.ok(toolText(mcpInst).toLowerCase().includes("scoped to project"), `unexpected error: ${toolText(mcpInst)}`);

      const httpLoad = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(lib.id)}/load`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: wsId }),
      });
      assert.equal(httpLoad.status, 403, `HTTP load of "${libName}" from "${wsName}" expected 403, got ${httpLoad.status}`);

      const httpInst = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(wsId)}/instances`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ componentId: lib.compKey, libraryId: lib.id }),
      });
      assert.equal(
        httpInst.status,
        403,
        `HTTP create instance of "${libName}" from "${wsName}" expected 403, got ${httpInst.status}`,
      );
    }
  },
);

Then(
  "MCP list_libraries with all or folderId for {string} still discovers {string}",
  async function (this: PaprikaWorld, projName: string, libName: string) {
    const folderId = requireProjectId(this, projName);
    const lib = requireLibrary(this, libName);
    const betaWsId = await resolveWorkspaceId(this, "Beta App");

    const allRes = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", {
      workspaceId: betaWsId,
      all: true,
    });
    assert.ok(
      allRes.libraries.some((l) => l.id === lib.id),
      `list_libraries with all:true did not include "${libName}"`,
    );

    const folderRes = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", {
      workspaceId: betaWsId,
      folderId,
    });
    assert.ok(
      folderRes.libraries.some((l) => l.id === lib.id),
      `list_libraries with folderId="${folderId}" did not include "${libName}"`,
    );
    assert.ok(
      folderRes.libraries.every((l) => l.folderId === folderId),
      `list_libraries with folderId returned libraries from another scope: ${JSON.stringify(folderRes.libraries)}`,
    );
  },
);

// ---------------------------------------------------------------- Scenarios 4 & 5: Moving workspaces, un-scoping, 409

When(
  "workspace {string} moves into project {string}",
  async function (this: PaprikaWorld, wsName: string, projName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const folderId = requireProjectId(this, projName);
    await callOk(this, "manage_workspace", {
      action: "move",
      id: wsId,
      folderId,
    });
  },
);

When(
  "workspace {string} moves back to project {string}",
  async function (this: PaprikaWorld, wsName: string, projName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const folderId = requireProjectId(this, projName);
    const res = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(wsId)}/folder`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    assert.equal(res.status, 200, `POST /api/workspaces/${wsId}/folder expected 200, got ${res.status}`);
  },
);

Then(
  "workspace {string} can list and load library {string}",
  async function (this: PaprikaWorld, wsName: string, libName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const lib = requireLibrary(this, libName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    assert.ok(
      listed.libraries.some((l) => l.id === lib.id),
      `workspace "${wsName}" cannot list "${libName}"`,
    );

    const loaded = await callOk<{ version: number }>(this, "manage_library", {
      action: "load",
      libraryId: lib.id,
      workspaceId: wsId,
    });
    assert.equal(loaded.version, 1);
  },
);

Then(
  "workspace {string} keeps its loaded library {string} and can still instantiate {string}",
  async function (this: PaprikaWorld, wsName: string, libName: string, _compName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const lib = requireLibrary(this, libName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    const entry = listed.libraries.find((l) => l.id === lib.id);
    assert.ok(entry?.loaded, `workspace "${wsName}" should still see already-loaded "${libName}"`);

    const inst = await callOk<{ instance: string; component?: string }>(this, "create_instance", {
      workspaceId: wsId,
      libraryId: lib.id,
      componentId: lib.compKey,
      id: `inst-retained-${lib.compKey}`,
      x: 60,
      y: 60,
    });
    assert.equal(inst.instance, `inst-retained-${lib.compKey}`);
    assert.ok(inst.component, "create_instance did not return linked component id");
  },
);

Then(
  "deleting library {string} is rejected with 409 listing {string}",
  async function (this: PaprikaWorld, libName: string, wsName: string) {
    const lib = requireLibrary(this, libName);
    const wsId = await resolveWorkspaceId(this, wsName);

    const res = await this.session!.external.fetch(`/api/workspaces/${encodeURIComponent(lib.id)}`, {
      method: "DELETE",
    });
    assert.equal(res.status, 409, `deleting in-use library "${libName}" expected 409, got ${res.status}`);
    const body = (await res.json()) as { loadedBy?: Array<{ id: string; name: string }> };
    assert.ok(
      body.loadedBy?.some((u) => u.id === wsId && u.name === wsName),
      `409 loadedBy did not list "${wsName}" (${wsId}): ${JSON.stringify(body)}`,
    );
  },
);

When(
  "workspace {string} unloads library {string}",
  async function (this: PaprikaWorld, wsName: string, libName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const lib = requireLibrary(this, libName);

    const first = await callOk<{ unloaded?: boolean; confirmToken?: string }>(this, "manage_library", {
      action: "unload",
      libraryId: lib.id,
      workspaceId: wsId,
    });
    if (!first.unloaded) {
      assert.ok(first.confirmToken, "unload did not return confirmToken");
      const second = await callOk<{ unloaded?: boolean }>(this, "manage_library", {
        action: "unload",
        libraryId: lib.id,
        workspaceId: wsId,
        confirmToken: first.confirmToken,
      });
      assert.equal(second.unloaded, true, "unload confirmation did not complete");
    }
  },
);

Then(
  "workspace {string} can no longer see or reload library {string}",
  async function (this: PaprikaWorld, wsName: string, libName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const lib = requireLibrary(this, libName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    assert.equal(
      listed.libraries.some((l) => l.id === lib.id),
      false,
      `workspace "${wsName}" still lists "${libName}" after unloading outside project`,
    );

    const reload = await callRaw(this, "manage_library", {
      action: "load",
      libraryId: lib.id,
      workspaceId: wsId,
    });
    assert.equal(reload.isError, true, `reloading out-of-scope "${libName}" from "${wsName}" should fail`);
    assert.ok(toolText(reload).toLowerCase().includes("scoped to project"), `unexpected error: ${toolText(reload)}`);
  },
);

When(
  "the agent un-scopes library {string} to global via MCP",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    const moved = await callOk<{ folderId: string }>(this, "manage_library", {
      action: "move",
      libraryId: lib.id,
      folderId: null,
    });
    assert.equal(moved.folderId, "", "un-scoping library to global should set folderId to empty string");
  },
);

When(
  "library {string} is scoped back to project {string} via HTTP",
  async function (this: PaprikaWorld, libName: string, projName: string) {
    const lib = requireLibrary(this, libName);
    const folderId = requireProjectId(this, projName);
    const res = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(lib.id)}/folder`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    assert.equal(res.status, 200, `POST /api/libraries/${lib.id}/folder expected 200, got ${res.status}`);
    const body = (await res.json()) as { library: LibraryRecord };
    assert.equal(body.library.folderId, folderId);
  },
);

Then(
  "workspace {string} keeps its loaded library {string} while {string} is blocked with 403",
  async function (this: PaprikaWorld, loadedWsName: string, libName: string, blockedWsName: string) {
    const loadedWsId = await resolveWorkspaceId(this, loadedWsName);
    const blockedWsId = await resolveWorkspaceId(this, blockedWsName);
    const lib = requireLibrary(this, libName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: loadedWsId });
    assert.equal(
      listed.libraries.find((l) => l.id === lib.id)?.loaded,
      true,
      `workspace "${loadedWsName}" lost its existing load of "${libName}"`,
    );

    const blocked = await this.session!.external.fetch(`/api/libraries/${encodeURIComponent(lib.id)}/load`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: blockedWsId }),
    });
    assert.equal(blocked.status, 403, `expected 403 for "${blockedWsName}" loading re-scoped library, got ${blocked.status}`);
  },
);

// ---------------------------------------------------------------- Scenario 6: Move pages to new library inherits scope

When(
  "the agent extracts page {string} from {string} into a new library {string} with default scope",
  async function (this: PaprikaWorld, pageName: string, wsName: string, libName: string) {
    const state = getState(this);
    const wsId = await resolveWorkspaceId(this, wsName);
    const pageId = state.pages.get(pageName);
    assert.ok(pageId, `page "${pageName}" was not created in this scenario`);

    const res = await callOk<{ library: LibraryRecord; pageId?: string }>(this, "create_library", {
      name: libName,
      fromWorkspace: wsId,
      pages: [pageId],
    });
    state.createdLibraries.add(res.library.id);
    state.libraries.set(libName, { id: res.library.id, compKey: `${pageId}Comp`, pageId: res.pageId ?? pageId });
  },
);

Then(
  "library {string} is scoped to project {string} and loaded in {string}",
  async function (this: PaprikaWorld, libName: string, projName: string, wsName: string) {
    const lib = requireLibrary(this, libName);
    const folderId = requireProjectId(this, projName);
    const wsId = await resolveWorkspaceId(this, wsName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    const entry = listed.libraries.find((l) => l.id === lib.id);
    assert.ok(entry, `extracted library "${libName}" missing from "${wsName}"`);
    assert.equal(entry.folderId, folderId, `expected inherited folderId "${folderId}", got "${entry.folderId}"`);
    assert.equal(entry.loaded, true, `expected extracted library "${libName}" to be loaded in "${wsName}"`);
  },
);

When(
  "the agent extracts page {string} from {string} into a new library {string} with global scope",
  async function (this: PaprikaWorld, pageName: string, wsName: string, libName: string) {
    const state = getState(this);
    const wsId = await resolveWorkspaceId(this, wsName);
    const pageId = state.pages.get(pageName);
    assert.ok(pageId, `page "${pageName}" was not created in this scenario`);

    const res = await callOk<{ library: LibraryRecord; pageId?: string }>(this, "create_library", {
      name: libName,
      fromWorkspace: wsId,
      pages: [pageId],
      folderId: null,
    });
    state.createdLibraries.add(res.library.id);
    state.libraries.set(libName, { id: res.library.id, compKey: `${pageId}Comp`, pageId: res.pageId ?? pageId });
  },
);

Then(
  "library {string} is global and visible to workspace {string}",
  async function (this: PaprikaWorld, libName: string, wsName: string) {
    const lib = requireLibrary(this, libName);
    const wsId = await resolveWorkspaceId(this, wsName);

    const listed = await callOk<{ libraries: LibraryRecord[] }>(this, "list_libraries", { workspaceId: wsId });
    const entry = listed.libraries.find((l) => l.id === lib.id);
    assert.ok(entry, `global library "${libName}" is not visible to "${wsName}"`);
    assert.equal(entry.folderId ?? "", "", `expected global library "${libName}" to have empty folderId`);
  },
);

Then(
  "extracting a page from {string} into project {string} is rejected",
  async function (this: PaprikaWorld, wsName: string, projName: string) {
    const wsId = await resolveWorkspaceId(this, wsName);
    const targetFolderId = requireProjectId(this, projName);
    const extraPageId = "v24CrossProjPage";

    await callOk(this, "apply_ops", {
      workspaceId: wsId,
      ops: [
        { op: "create", parentId: null, node: { id: extraPageId, type: "page", name: "Cross Page" } },
        {
          op: "create",
          parentId: extraPageId,
          node: {
            id: "v24CrossComp",
            type: "frame",
            name: "Cross Card",
            width: 100,
            height: 60,
            component: true,
          },
        },
      ],
    });

    const refused = await callRaw(this, "create_library", {
      name: "Wrong Project Lib",
      fromWorkspace: wsId,
      pages: [extraPageId],
      folderId: targetFolderId,
    });
    assert.equal(refused.isError, true, "extracting a page into a different project should fail");
  },
);

// ---------------------------------------------------------------- Scenario 7: UI scoping badges, project section, move & Load dialog

When("I open the libraries overview", async function (this: PaprikaWorld) {
  await this.page.goto(`${this.url}/?view=libraries`);
  await this.page.getByRole("heading", { name: "Bibliotecas", level: 1 }).waitFor({
    state: "visible",
    timeout: 15_000,
  });
});

Then(
  "library card {string} shows the project badge {string} and {string} shows no project badge",
  async function (this: PaprikaWorld, scopedName: string, projName: string, globalName: string) {
    const scoped = requireLibrary(this, scopedName);
    const globalLib = requireLibrary(this, globalName);

    const scopedCard = this.page.locator(`li[data-library-id="${scoped.id}"]`);
    const globalCard = this.page.locator(`li[data-library-id="${globalLib.id}"]`);
    await scopedCard.waitFor({ state: "visible", timeout: 10_000 });
    await globalCard.waitFor({ state: "visible", timeout: 10_000 });

    await pollUntil(async () => {
      const scopedText = (await scopedCard.textContent()) ?? "";
      const globalText = (await globalCard.textContent()) ?? "";
      assert.ok(scopedText.includes(projName), `scoped card missing project badge "${projName}": ${scopedText}`);
      assert.ok(!globalText.includes(projName), `global card unexpectedly shows "${projName}": ${globalText}`);
    });
  },
);

When(
  "I select project {string} in the overview sidebar",
  async function (this: PaprikaWorld, projName: string) {
    const projNav = this.page.getByRole("navigation", { name: "Projetos" });
    await projNav.getByRole("button", { name: projName }).first().click();
    await this.page.getByRole("heading", { level: 1, name: projName }).waitFor({
      state: "visible",
      timeout: 10_000,
    });
  },
);

Then(
  "the project libraries section shows {string} and omits {string}",
  async function (this: PaprikaWorld, includedName: string, omittedName: string) {
    const included = requireLibrary(this, includedName);
    const omitted = requireLibrary(this, omittedName);

    await this.page.getByRole("heading", { level: 2, name: "Bibliotecas do projeto" }).waitFor({
      state: "visible",
      timeout: 10_000,
    });
    await pollUntil(async () => {
      const list = this.page.getByRole("list", { name: "Bibliotecas" });
      assert.equal(await list.locator(`li[data-library-id="${included.id}"]`).count(), 1);
      assert.equal(await list.locator(`li[data-library-id="${omitted.id}"]`).count(), 0);
    });
  },
);

Then(
  "the load library dialog lists {string} with scope {string} alongside {string}",
  async function (this: PaprikaWorld, scopedName: string, projName: string, globalName: string) {
    const dialog = this.page.getByRole("dialog", { name: "Carregar biblioteca" });
    await pollUntil(async () => {
      const items = await dialog.getByRole("list", { name: "Bibliotecas" }).getByRole("listitem").allTextContents();
      const scopedRow = items.find((t) => t.includes(scopedName));
      assert.ok(scopedRow, `"${scopedName}" missing from Load library dialog: ${JSON.stringify(items)}`);
      assert.ok(
        scopedRow.includes(`Projeto ${projName}`),
        `expected scope "Projeto ${projName}" on "${scopedName}", got "${scopedRow}"`,
      );
      assert.ok(
        items.some((t) => t.includes(globalName)),
        `"${globalName}" missing from Load library dialog: ${JSON.stringify(items)}`,
      );
    });
  },
);

Then(
  "the load library dialog lists {string} and omits {string}",
  async function (this: PaprikaWorld, includedName: string, omittedName: string) {
    const dialog = this.page.getByRole("dialog", { name: "Carregar biblioteca" });
    await pollUntil(async () => {
      const items = await dialog.getByRole("list", { name: "Bibliotecas" }).getByRole("listitem").allTextContents();
      assert.ok(
        items.some((t) => t.includes(includedName)),
        `"${includedName}" missing from Load library dialog: ${JSON.stringify(items)}`,
      );
      assert.equal(
        items.some((t) => t.includes(omittedName)),
        false,
        `out-of-scope "${omittedName}" unexpectedly appeared in Load library dialog: ${JSON.stringify(items)}`,
      );
    });
  },
);

When(
  "I move library {string} to no project from the libraries overview card menu",
  async function (this: PaprikaWorld, libName: string) {
    const lib = requireLibrary(this, libName);
    await this.page.goto(`${this.url}/?view=libraries`);
    const card = this.page.locator(`li[data-library-id="${lib.id}"]`);
    await card.waitFor({ state: "visible", timeout: 15_000 });
    await card.getByRole("button", { name: "Mais ações" }).click();
    const moveTrigger = this.page.getByRole("menuitem", { name: "Mover para projeto" });
    await moveTrigger.waitFor({ state: "visible", timeout: 5_000 });
    await moveTrigger.hover();
    const noProjItem = this.page.getByRole("menuitemradio", { name: "Sem projeto" });
    await noProjItem.waitFor({ state: "visible", timeout: 5_000 });
    await noProjItem.click();
  },
);

Then(
  "library {string} is global in the API and appears in the load library dialog for {string}",
  async function (this: PaprikaWorld, libName: string, wsName: string) {
    const lib = requireLibrary(this, libName);
    await pollUntil(async () => {
      const libs = await fetchHttpLibraries(this);
      const row = libs.find((l) => l.id === lib.id);
      assert.ok(row, `library "${libName}" missing from API`);
      assert.equal(row.folderId ?? "", "", `library "${libName}" still has folderId "${row.folderId}"`);
    });

    const dialog = await openLoadLibraryDialog(this, wsName);
    await pollUntil(async () => {
      const items = await dialog.getByRole("list", { name: "Bibliotecas" }).getByRole("listitem").allTextContents();
      assert.ok(
        items.some((t) => t.includes(libName)),
        `un-scoped "${libName}" did not appear in Load library dialog for "${wsName}": ${JSON.stringify(items)}`,
      );
    });
  },
);
