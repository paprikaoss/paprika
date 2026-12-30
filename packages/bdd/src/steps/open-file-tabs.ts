// BDD step definitions for open-file tabs strip, quick switcher, per-tab
// session state (PR #772), and the overview official X (@paprikaoss) link
// (PR #773).
//
// Seeded browser sessions run with pt-BR locale (`pinLocale` in seededCanvas.ts);
// selectors follow apps/web/src/i18n/locales/frontends/{fileTabs,overview,zoomBar}.ts
// and packages/e2e/test/e2e/open-file-tabs.e2e.test.ts.

import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { selectLayerViaPanel } from "./editor-common.js";
import { PaprikaWorld } from "../world.js";

const POLL_TIMEOUT_MS = 12_000;
const POLL_INTERVAL_MS = 150;

interface TabFileRef {
  id: string;
  name: string;
  kind: "workspace" | "library";
}

async function pollUntil<T>(
  fn: () => Promise<T> | T,
  predicate: (value: T) => boolean,
  description: string,
  timeoutMs = POLL_TIMEOUT_MS,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastValue: T | undefined;
  for (;;) {
    lastValue = await fn();
    if (predicate(lastValue)) return lastValue;
    if (Date.now() > deadline) {
      throw new Error(`poll timeout waiting for ${description} (last value: ${JSON.stringify(lastValue)})`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

function getFileRegistry(world: PaprikaWorld): Map<string, TabFileRef> {
  const existing = world.data.tabFiles;
  if (existing instanceof Map) return existing as Map<string, TabFileRef>;
  const map = new Map<string, TabFileRef>();
  world.data.tabFiles = map;
  return map;
}

function getCreatedWorkspaces(world: PaprikaWorld): string[] {
  if (!Array.isArray(world.data.tabCreatedWorkspaceIds)) {
    world.data.tabCreatedWorkspaceIds = [];
  }
  return world.data.tabCreatedWorkspaceIds as string[];
}

function getCreatedLibraries(world: PaprikaWorld): string[] {
  if (!Array.isArray(world.data.tabCreatedLibraryIds)) {
    world.data.tabCreatedLibraryIds = [];
  }
  return world.data.tabCreatedLibraryIds as string[];
}

async function registerDemoWorkspace(world: PaprikaWorld): Promise<TabFileRef> {
  const registry = getFileRegistry(world);
  const existing = registry.get("Demo Paprika");
  if (existing) return existing;

  const res = await world.session!.external.fetch("/api/workspaces");
  assert.equal(res.status, 200, `GET /api/workspaces failed (${res.status})`);
  const body = (await res.json()) as { workspaces: Array<{ id: string; name: string }> };
  const demo = body.workspaces.find((ws) => ws.name === "Demo Paprika");
  assert.ok(demo, `workspace "Demo Paprika" not found in server list`);
  const ref: TabFileRef = { id: demo.id, name: demo.name, kind: "workspace" };
  registry.set(demo.name, ref);
  return ref;
}

async function createWorkspace(world: PaprikaWorld, name: string): Promise<TabFileRef> {
  const res = await world.session!.external.fetch("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 201, `POST /api/workspaces "${name}" failed (${res.status})`);
  const body = (await res.json()) as { workspace: { id: string; name: string } };
  const ref: TabFileRef = { id: body.workspace.id, name: body.workspace.name, kind: "workspace" };
  getFileRegistry(world).set(name, ref);
  getCreatedWorkspaces(world).push(ref.id);
  return ref;
}

async function createLibrary(world: PaprikaWorld, name: string): Promise<TabFileRef> {
  const res = await world.session!.external.fetch("/api/libraries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 201, `POST /api/libraries "${name}" failed (${res.status})`);
  const body = (await res.json()) as { library: { id: string; name: string } };
  const ref: TabFileRef = { id: body.library.id, name: body.library.name, kind: "library" };
  getFileRegistry(world).set(name, ref);
  getCreatedLibraries(world).push(ref.id);
  return ref;
}

async function resolveFileRef(world: PaprikaWorld, name: string): Promise<TabFileRef> {
  const registry = getFileRegistry(world);
  const cached = registry.get(name);
  if (cached) return cached;
  if (name === "Demo Paprika") return registerDemoWorkspace(world);
  throw new Error(`unknown file reference "${name}" in open-file-tabs scenario`);
}

function tabStrip(world: PaprikaWorld) {
  return world.page.getByTestId("file-tabs-strip");
}

function tabItem(world: PaprikaWorld, id: string) {
  return tabStrip(world).locator(`li[data-file-tab="${id}"]`);
}

function tabButton(world: PaprikaWorld, id: string) {
  return tabItem(world, id).getByRole("button").first();
}

function switcherFilterInput(world: PaprikaWorld) {
  return world.page.getByRole("searchbox", { name: "Filtrar workspaces e bibliotecas" });
}

async function openQuickSwitcherPopover(world: PaprikaWorld) {
  await world.page.getByTestId("file-tabs-add").click();
  const filter = switcherFilterInput(world);
  await filter.waitFor({ state: "visible", timeout: 10_000 });
  return filter;
}

async function openFileFromQuickSwitcher(world: PaprikaWorld, name: string) {
  const target = await resolveFileRef(world, name);
  await openQuickSwitcherPopover(world);
  const item = world.page.locator(`[data-switcher-item="${target.id}"]`);
  await item.waitFor({ state: "visible", timeout: 10_000 });
  await item.click();
  await pollUntil(
    () => world.page.url(),
    (url) => url.includes(`/w/${target.id}`),
    `URL containing /w/${target.id}`,
  );
  await pollUntil(
    () => tabButton(world, target.id).getAttribute("aria-current"),
    (val) => val === "page",
    `tab "${name}" active`,
  );
}

async function readZoomPercent(world: PaprikaWorld): Promise<string> {
  const toolbar = world.page.getByRole("toolbar", { name: "Zoom" });
  const output = toolbar.locator("output").first();
  await output.waitFor({ state: "visible", timeout: 10_000 });
  return (await output.innerText()).trim();
}

// ---------------------------------------------------------------- Cleanup

After({ tags: "@tabs" }, async function (this: PaprikaWorld) {
  if (!this.session) return;

  const extraLibraries = getCreatedLibraries(this);
  for (const id of extraLibraries) {
    try {
      const res = await this.session.external.fetch(`/api/workspaces/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.status !== 200 && res.status !== 204 && res.status !== 404) {
        console.error(`[bdd] open-file-tabs cleanup failed for library ${id}: HTTP ${res.status}`);
      }
    } catch (err) {
      console.error(`[bdd] open-file-tabs cleanup error for library ${id}:`, err);
    }
  }

  const extraWorkspaces = getCreatedWorkspaces(this);
  for (const id of extraWorkspaces) {
    try {
      const res = await this.session.external.fetch(`/api/workspaces/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.status !== 200 && res.status !== 204 && res.status !== 404) {
        console.error(`[bdd] open-file-tabs cleanup failed for workspace ${id}: HTTP ${res.status}`);
      }
    } catch (err) {
      console.error(`[bdd] open-file-tabs cleanup error for workspace ${id}:`, err);
    }
  }
});

// ---------------------------------------------------------------- Given

Given(
  "additional workspace {string} exists for tab testing",
  async function (this: PaprikaWorld, workspaceName: string) {
    await registerDemoWorkspace(this);
    await createWorkspace(this, workspaceName);
  },
);

Given(
  "additional workspace {string} and component library {string} exist for tab testing",
  async function (this: PaprikaWorld, workspaceName: string, libraryName: string) {
    await registerDemoWorkspace(this);
    await createWorkspace(this, workspaceName);
    await createLibrary(this, libraryName);
  },
);

Given(
  "the open-file tab strip has {string}, {string}, and library {string} open with {string} active",
  async function (
    this: PaprikaWorld,
    firstWs: string,
    secondWs: string,
    libraryName: string,
    activeName: string,
  ) {
    await this.page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 15_000 });
    await tabStrip(this).waitFor({ state: "visible", timeout: 10_000 });
    const first = await resolveFileRef(this, firstWs);
    await pollUntil(
      () => tabButton(this, first.id).getAttribute("aria-current"),
      (val) => val === "page",
      `initial tab "${firstWs}" active`,
    );

    await openFileFromQuickSwitcher(this, secondWs);
    await openFileFromQuickSwitcher(this, libraryName);

    const activeRef = await resolveFileRef(this, activeName);
    await tabButton(this, activeRef.id).click();
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${activeRef.id}`),
      `URL containing /w/${activeRef.id}`,
    );
    await pollUntil(
      () => tabButton(this, activeRef.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${activeName}" active`,
    );
  },
);

// ---------------------------------------------------------------- When

When(
  "I open workspace {string} from the tab quick switcher",
  async function (this: PaprikaWorld, name: string) {
    await openFileFromQuickSwitcher(this, name);
  },
);

When(
  "I open library {string} from the tab quick switcher",
  async function (this: PaprikaWorld, name: string) {
    await openFileFromQuickSwitcher(this, name);
  },
);

When(
  "I click the open-file tab {string}",
  async function (this: PaprikaWorld, name: string) {
    const target = await resolveFileRef(this, name);
    await tabButton(this, target.id).click();
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${target.id}`),
      `URL containing /w/${target.id}`,
    );
    await pollUntil(
      () => tabButton(this, target.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${name}" active`,
    );
  },
);

When(
  "I cycle open-file tabs forward and backward with keyboard shortcuts",
  async function (this: PaprikaWorld) {
    await this.page.locator("body").focus();
    await this.page.keyboard.press("Control+Shift+]");
    const mobile = await resolveFileRef(this, "Mobile App");
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${mobile.id}`),
      `Ctrl+Shift+] switching to Mobile App`,
    );
    this.data.tabAfterForward = await tabStrip(this)
      .locator('li[data-active] button')
      .first()
      .innerText();

    await this.page.locator("body").focus();
    await this.page.keyboard.press("Control+Shift+[");
    const demo = await resolveFileRef(this, "Demo Paprika");
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${demo.id}`),
      `Ctrl+Shift+[ returning to Demo Paprika`,
    );
    this.data.tabAfterBackward = await tabStrip(this)
      .locator('li[data-active] button')
      .first()
      .innerText();
  },
);

When("I toggle focus mode on and off in the editor", async function (this: PaprikaWorld) {
  await this.page.locator("body").focus();
  await this.page.keyboard.press("Control+\\");
  await pollUntil(
    () => tabStrip(this).isVisible(),
    (visible) => visible === false,
    "tab strip hidden in focus mode",
  );
  this.data.stripHiddenInFocusMode = true;

  await this.page.keyboard.press("Control+\\");
  await pollUntil(
    () => tabStrip(this).isVisible(),
    (visible) => visible === true,
    "tab strip restored after exiting focus mode",
  );
  this.data.stripRestoredAfterFocusMode = true;
});

When(
  "I close the background open-file tab {string} via its close button",
  async function (this: PaprikaWorld, name: string) {
    const target = await resolveFileRef(this, name);
    const closeBtn = this.page.getByTestId(`file-tab-close-${target.id}`);
    const ariaLabel = await closeBtn.getAttribute("aria-label");
    assert.equal(ariaLabel, `Fechar ${target.name}`, `unexpected close button aria-label: ${ariaLabel}`);
    await closeBtn.click();
  },
);

When("I close the active open-file tab with Alt+W", async function (this: PaprikaWorld) {
  await this.page.locator("body").focus();
  await this.page.keyboard.press("Alt+w");
});

When(
  "I select node {string} and zoom in on {string}",
  async function (this: PaprikaWorld, nodeId: string, workspaceName: string) {
    const target = await resolveFileRef(this, workspaceName);
    await pollUntil(
      () => tabButton(this, target.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${workspaceName}" active before recording session state`,
    );

    await selectLayerViaPanel(this, nodeId);
    await pollUntil(
      () => this.page.locator(`[data-layer-id="${nodeId}"]`).getAttribute("aria-selected"),
      (val) => val === "true",
      `node "${nodeId}" selected in layers panel`,
    );

    const zoomBefore = await readZoomPercent(this);
    const zoomInBtn = this.page.getByRole("button", { name: "Aumentar zoom" });
    await zoomInBtn.click();
    await zoomInBtn.click();

    const zoomAfter = await pollUntil(
      () => readZoomPercent(this),
      (val) => val !== zoomBefore && val.endsWith("%"),
      "zoom percentage to update after zooming in",
    );
    // Allow camera onSettled debounce to flush the view snapshot before switching tabs.
    await this.page.waitForTimeout(300);
    this.data.recordedZoom = zoomAfter;
    this.data.recordedSelectionId = nodeId;
  },
);

When(
  "I create and activate a second page in {string}",
  async function (this: PaprikaWorld, workspaceName: string) {
    const target = await resolveFileRef(this, workspaceName);
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${target.id}`),
      `URL at /w/${target.id}`,
    );

    const newPageBtn = this.page.getByRole("button", { name: "Nova página" });
    await newPageBtn.waitFor({ state: "visible", timeout: 10_000 });
    const pagesList = this.page.getByRole("list", { name: "Páginas" }).getByRole("listitem");

    // A newly created empty workspace has 0 pages (unlike a populated workspace where the
    // first click adopts existing root nodes as Page 1 and adds Page 2), so add pages until 2 exist.
    while ((await pagesList.count()) < 2) {
      const before = await pagesList.count();
      await newPageBtn.click();
      await pollUntil(
        () => pagesList.count(),
        (count) => count > before,
        `page count to increase past ${before}`,
      );
    }

    const secondPageBtn = pagesList.nth(1).getByRole("button").first();
    await secondPageBtn.click();
    await pollUntil(
      () => secondPageBtn.getAttribute("aria-current"),
      (val) => val === "page",
      "second page to become active",
    );
  },
);

When("I open the tab quick switcher", async function (this: PaprikaWorld) {
  await openQuickSwitcherPopover(this);
});

When(
  "I type {string} into the quick switcher filter",
  async function (this: PaprikaWorld, query: string) {
    const filter = switcherFilterInput(this);
    await filter.fill(query);
  },
);

When("I press Escape to clear the filter and dismiss the quick switcher", async function (this: PaprikaWorld) {
  const filter = switcherFilterInput(this);
  // First Escape clears the non-empty searchbox value; second Escape dismisses the popover.
  await filter.press("Escape");
  if (await filter.isVisible()) {
    await pollUntil(
      () => filter.inputValue(),
      (val) => val === "",
      "quick switcher filter cleared on first Escape",
    );
    await filter.press("Escape");
  }
});

When(
  "I open the tab quick switcher, filter for {string}, and press Enter",
  async function (this: PaprikaWorld, query: string) {
    const filter = await openQuickSwitcherPopover(this);
    await filter.fill(query);
    await pollUntil(
      () => this.page.locator("[data-switcher-item]").count(),
      (count) => count >= 1,
      `at least one switcher item matching "${query}"`,
    );
    await filter.press("Enter");
  },
);

When("I reload the editor page", async function (this: PaprikaWorld) {
  await this.page.reload({ waitUntil: "domcontentloaded" });
  await tabStrip(this).waitFor({ state: "visible", timeout: 15_000 });
});

// ---------------------------------------------------------------- Then

Then(
  "the open-file tab strip shows {string} as the active tab",
  async function (this: PaprikaWorld, name: string) {
    const target = await resolveFileRef(this, name);
    await tabStrip(this).waitFor({ state: "visible", timeout: 10_000 });
    await pollUntil(
      () => tabButton(this, target.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${name}" marked aria-current="page"`,
    );
    const label = (await tabButton(this, target.id).innerText()).trim();
    assert.ok(label.includes(name), `expected active tab text to include "${name}", got "${label}"`);
  },
);

Then(
  "the URL and tab strip switch to {string} while keeping {string} open",
  async function (this: PaprikaWorld, activeName: string, inactiveName: string) {
    const active = await resolveFileRef(this, activeName);
    const inactive = await resolveFileRef(this, inactiveName);

    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${active.id}`),
      `URL containing /w/${active.id}`,
    );
    await pollUntil(
      () => tabButton(this, active.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${activeName}" active`,
    );
    await pollUntil(
      () => tabButton(this, inactive.id).getAttribute("aria-current"),
      (val) => val === null,
      `tab "${inactiveName}" inactive but present`,
    );
    assert.equal(await tabItem(this, inactive.id).count(), 1, `expected "${inactiveName}" tab to stay open`);
  },
);

Then(
  "the canvas displays the workspace {string}",
  async function (this: PaprikaWorld, name: string) {
    const target = await resolveFileRef(this, name);
    await this.page
      .locator(`[role="region"][data-workspace="${target.id}"]`)
      .waitFor({ state: "visible", timeout: 10_000 });
    await pollUntil(
      () => this.page.title(),
      (title) => title.includes(name),
      `document.title containing "${name}"`,
    );
    if (name !== "Demo Paprika") {
      assert.equal(
        await this.page.locator('[data-paprika-id="login"]').count(),
        0,
        `Demo Paprika node "login" should not remain on canvas for "${name}"`,
      );
    }
  },
);

Then(
  "the tab strip shows library tab {string} as active",
  async function (this: PaprikaWorld, libraryName: string) {
    const lib = await resolveFileRef(this, libraryName);
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${lib.id}`),
      `URL containing /w/${lib.id}`,
    );
    const btn = tabButton(this, lib.id);
    await pollUntil(
      () => btn.getAttribute("aria-current"),
      (val) => val === "page",
      `library tab "${libraryName}" active`,
    );
    const text = (await btn.innerText()).trim();
    assert.ok(
      text.includes(libraryName) && text.includes("Biblioteca"),
      `expected library tab text to include "${libraryName}" and "Biblioteca", got "${text}"`,
    );
  },
);

Then(
  "the URL and tab strip switch back to {string} with its canvas nodes visible",
  async function (this: PaprikaWorld, name: string) {
    const target = await resolveFileRef(this, name);
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${target.id}`),
      `URL containing /w/${target.id}`,
    );
    await pollUntil(
      () => tabButton(this, target.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${name}" active`,
    );
    await this.page
      .locator('[data-testid="viewport"] [data-paprika-id="login"]')
      .waitFor({ state: "visible", timeout: 10_000 });
  },
);

Then(
  "cycling forward activates {string} and cycling backward returns to {string}",
  async function (this: PaprikaWorld, forwardName: string, backwardName: string) {
    const afterForward = String(this.data.tabAfterForward ?? "").trim();
    const afterBackward = String(this.data.tabAfterBackward ?? "").trim();
    assert.ok(
      afterForward.includes(forwardName),
      `expected forward cycle to activate "${forwardName}", got "${afterForward}"`,
    );
    assert.ok(
      afterBackward.includes(backwardName),
      `expected backward cycle to return to "${backwardName}", got "${afterBackward}"`,
    );
  },
);

Then(
  "the open-file tab strip hides in focus mode and reappears when focus mode ends",
  async function (this: PaprikaWorld) {
    assert.equal(this.data.stripHiddenInFocusMode, true, "tab strip was not hidden in focus mode");
    assert.equal(this.data.stripRestoredAfterFocusMode, true, "tab strip did not reappear after focus mode");
    assert.equal(await tabStrip(this).isVisible(), true);
  },
);

Then(
  "{string} is removed from the tab strip while {string} stays active",
  async function (this: PaprikaWorld, closedName: string, activeName: string) {
    const closed = await resolveFileRef(this, closedName);
    const active = await resolveFileRef(this, activeName);
    await pollUntil(
      () => tabItem(this, closed.id).count(),
      (count) => count === 0,
      `tab "${closedName}" removed`,
    );
    assert.ok(
      this.page.url().includes(`/w/${active.id}`),
      `expected URL to stay on "${activeName}" (/w/${active.id}), got ${this.page.url()}`,
    );
    assert.equal(await tabButton(this, active.id).getAttribute("aria-current"), "page");
  },
);

Then(
  "{string} is removed from the tab strip and {string} becomes active",
  async function (this: PaprikaWorld, closedName: string, nextActiveName: string) {
    const closed = await resolveFileRef(this, closedName);
    const nextActive = await resolveFileRef(this, nextActiveName);
    await pollUntil(
      () => tabItem(this, closed.id).count(),
      (count) => count === 0,
      `tab "${closedName}" removed`,
    );
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${nextActive.id}`),
      `URL switching to neighbor "${nextActiveName}"`,
    );
    await pollUntil(
      () => tabButton(this, nextActive.id).getAttribute("aria-current"),
      (val) => val === "page",
      `neighbor tab "${nextActiveName}" active`,
    );
  },
);

Then(
  "the browser returns to the overview screen with no persisted open tabs",
  async function (this: PaprikaWorld) {
    await pollUntil(
      () => new URL(this.page.url()).pathname,
      (pathname) => pathname === "/",
      "navigation back to overview /",
    );
    await this.page.waitForSelector("[data-workspace-id]", { timeout: 10_000 });
    const stored = await this.page.evaluate(() => window.localStorage.getItem("paprika.openTabs"));
    assert.equal(stored, null, `expected paprika.openTabs to be cleared after closing last tab, got ${stored}`);
  },
);

Then(
  "{string} restores node {string} as selected and preserves its zoom level",
  async function (this: PaprikaWorld, workspaceName: string, nodeId: string) {
    const target = await resolveFileRef(this, workspaceName);
    await pollUntil(
      () => tabButton(this, target.id).getAttribute("aria-current"),
      (val) => val === "page",
      `tab "${workspaceName}" active`,
    );
    await pollUntil(
      () => this.page.locator(`[data-layer-id="${nodeId}"]`).getAttribute("aria-selected"),
      (val) => val === "true",
      `node "${nodeId}" selection restored`,
    );
    const expectedZoom = String(this.data.recordedZoom ?? "");
    assert.ok(expectedZoom.endsWith("%"), `recorded zoom missing: ${expectedZoom}`);
    await pollUntil(
      () => readZoomPercent(this),
      (val) => val === expectedZoom,
      `zoom percentage restored to ${expectedZoom}`,
    );
  },
);

Then(
  "{string} restores its second page as active",
  async function (this: PaprikaWorld, workspaceName: string) {
    const target = await resolveFileRef(this, workspaceName);
    await pollUntil(
      () => this.page.url(),
      (url) => url.includes(`/w/${target.id}`),
      `URL at /w/${target.id}`,
    );
    const secondPageBtn = this.page
      .getByRole("list", { name: "Páginas" })
      .getByRole("listitem")
      .nth(1)
      .getByRole("button")
      .first();
    await pollUntil(
      () => secondPageBtn.getAttribute("aria-current"),
      (val) => val === "page",
      `second page restored as active in "${workspaceName}"`,
    );
  },
);

Then(
  "the quick switcher search field is focused and marks {string} as open",
  async function (this: PaprikaWorld, openName: string) {
    const openRef = await resolveFileRef(this, openName);
    const filter = switcherFilterInput(this);
    await pollUntil(
      () => filter.evaluate((el) => document.activeElement === el),
      (focused) => focused === true,
      "quick switcher search field focus",
    );
    const openItem = this.page.locator(`[data-switcher-item="${openRef.id}"]`);
    await openItem.waitFor({ state: "visible", timeout: 10_000 });
    const text = (await openItem.innerText()).trim();
    assert.ok(
      text.includes(openName) && text.includes("Aberto"),
      `expected switcher entry for "${openName}" to show "Aberto" badge, got "${text}"`,
    );
  },
);

Then("the quick switcher shows the empty state with no matches", async function (this: PaprikaWorld) {
  await pollUntil(
    () => this.page.locator("[data-switcher-item]").count(),
    (count) => count === 0,
    "zero matching items in quick switcher",
  );
  await this.page
    .getByText("Nenhum workspace ou biblioteca encontrado.")
    .waitFor({ state: "visible", timeout: 5_000 });
});

Then(
  "the quick switcher closes without leaving {string}",
  async function (this: PaprikaWorld, workspaceName: string) {
    const current = await resolveFileRef(this, workspaceName);
    await switcherFilterInput(this).waitFor({ state: "hidden", timeout: 5_000 });
    assert.ok(
      this.page.url().includes(`/w/${current.id}`),
      `dismissing switcher unexpectedly navigated away from "${workspaceName}" (${this.page.url()})`,
    );
  },
);

Then(
  "persisted open-file tabs store only opaque IDs without names or session snapshots",
  async function (this: PaprikaWorld) {
    const raw = await this.page.evaluate(() => window.localStorage.getItem("paprika.openTabs"));
    assert.ok(raw, "expected paprika.openTabs in localStorage");
    const parsed: unknown = JSON.parse(raw);
    assert.ok(Array.isArray(parsed), `expected paprika.openTabs to be an array, got ${raw}`);

    const demo = await resolveFileRef(this, "Demo Paprika");
    const mobile = await resolveFileRef(this, "Mobile App");
    const uiKit = await resolveFileRef(this, "UI Kit");
    assert.deepEqual(parsed, [demo.id, mobile.id, uiKit.id]);

    for (const forbidden of ["Demo Paprika", "Mobile App", "UI Kit", "zoom", "camera", "selection", "pageId"]) {
      assert.ok(
        !raw.includes(forbidden),
        `paprika.openTabs must not persist "${forbidden}": ${raw}`,
      );
    }
  },
);

Then(
  "the open-file tab strip restores {string}, {string}, and library {string} with {string} active",
  async function (
    this: PaprikaWorld,
    firstWs: string,
    secondWs: string,
    libraryName: string,
    activeName: string,
  ) {
    const first = await resolveFileRef(this, firstWs);
    const second = await resolveFileRef(this, secondWs);
    const lib = await resolveFileRef(this, libraryName);
    const active = await resolveFileRef(this, activeName);

    for (const ref of [first, second, lib]) {
      await pollUntil(
        () => tabButton(this, ref.id).innerText(),
        (text) => text.includes(ref.name),
        `restored tab "${ref.name}" after reload`,
      );
    }
    await pollUntil(
      () => tabButton(this, active.id).getAttribute("aria-current"),
      (val) => val === "page",
      `active tab "${activeName}" restored after reload`,
    );
  },
);

Then(
  "the tab strip exposes accessible navigation semantics and roving keyboard navigation with Delete close",
  async function (this: PaprikaWorld) {
    const nav = this.page.getByRole("navigation", { name: "Arquivos abertos" });
    await nav.waitFor({ state: "visible", timeout: 10_000 });
    const list = nav.getByRole("list", { name: "Arquivos abertos" });
    await list.waitFor({ state: "visible", timeout: 5_000 });

    const homeBtn = nav.getByRole("button", { name: "Todos os workspaces" });
    await homeBtn.waitFor({ state: "visible", timeout: 5_000 });

    const demo = await resolveFileRef(this, "Demo Paprika");
    const mobile = await resolveFileRef(this, "Mobile App");
    const uiKit = await resolveFileRef(this, "UI Kit");

    const demoBtn = tabButton(this, demo.id);
    const mobileBtn = tabButton(this, mobile.id);
    const uiKitBtn = tabButton(this, uiKit.id);

    // Roving tabindex: only the active tab ("Mobile App") is in the Tab order.
    assert.equal(await mobileBtn.getAttribute("tabindex"), "0");
    assert.equal(await demoBtn.getAttribute("tabindex"), "-1");
    assert.equal(await uiKitBtn.getAttribute("tabindex"), "-1");

    // ArrowRight -> UI Kit, Home -> Demo Paprika, End -> UI Kit, ArrowLeft -> Mobile App.
    await mobileBtn.focus();
    await this.page.keyboard.press("ArrowRight");
    assert.equal(await uiKitBtn.evaluate((el) => document.activeElement === el), true, "ArrowRight should focus UI Kit");

    await this.page.keyboard.press("Home");
    assert.equal(await demoBtn.evaluate((el) => document.activeElement === el), true, "Home should focus Demo Paprika");

    await this.page.keyboard.press("End");
    assert.equal(await uiKitBtn.evaluate((el) => document.activeElement === el), true, "End should focus UI Kit");

    await this.page.keyboard.press("ArrowLeft");
    assert.equal(await mobileBtn.evaluate((el) => document.activeElement === el), true, "ArrowLeft should focus Mobile App");

    // End -> UI Kit, then Delete closes the focused tab and moves focus to its remaining neighbor.
    await this.page.keyboard.press("End");
    await this.page.keyboard.press("Delete");
    await pollUntil(
      () => tabItem(this, uiKit.id).count(),
      (count) => count === 0,
      "UI Kit tab closed via Delete key",
    );
    await pollUntil(
      () => mobileBtn.evaluate((el) => document.activeElement === el),
      (focused) => focused === true,
      "focus moved to neighbor tab after Delete close",
    );
  },
);

Then(
  "the overview sidebar displays the official X link for {string} pointing to {string} with safe external attributes",
  async function (this: PaprikaWorld, handle: string, expectedHref: string) {
    const sidebar = this.page.getByRole("complementary", { name: "Menu de workspaces" });
    await sidebar.waitFor({ state: "visible", timeout: 10_000 });

    const expectedAccessibleName = `Seguir ${handle} no X`;
    const link = sidebar.getByRole("link", { name: expectedAccessibleName });
    await link.waitFor({ state: "visible", timeout: 10_000 });

    const href = await link.getAttribute("href");
    const target = await link.getAttribute("target");
    const rel = (await link.getAttribute("rel")) ?? "";
    const relTokens = rel.split(" ").filter(Boolean);
    const visibleText = (await link.innerText()).trim();

    assert.equal(href, expectedHref, `unexpected X link href: ${href}`);
    assert.equal(target, "_blank", `expected target="_blank", got ${target}`);
    assert.ok(relTokens.includes("noopener"), `expected rel to contain noopener, got "${rel}"`);
    assert.ok(relTokens.includes("noreferrer"), `expected rel to contain noreferrer, got "${rel}"`);
    assert.ok(visibleText.includes(handle), `expected visible text to include "${handle}", got "${visibleText}"`);
  },
);
