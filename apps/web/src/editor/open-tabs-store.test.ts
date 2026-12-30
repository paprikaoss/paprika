import { afterEach, describe, expect, it } from "vitest";
import { createOpenTabsStore, MAX_OPEN_TABS, normalizeTabIds, readPersistedTabIds } from "./open-tabs-store";

afterEach(() => {
  window.localStorage.removeItem("paprika.openTabs");
});

describe("open-tabs-store", () => {
  it("normalizes, deduplicates, and caps persisted opaque workspace IDs", () => {
    const ids = Array.from({ length: MAX_OPEN_TABS + 5 }, (_, i) => `ws-${i}`);
    expect(normalizeTabIds(["", "ws-0", ...ids])).toHaveLength(MAX_OPEN_TABS);

    window.localStorage.setItem("paprika.openTabs", JSON.stringify(["ws-a", "ws-b", "ws-a"]));
    expect(readPersistedTabIds()).toEqual(["ws-a", "ws-b"]);

    window.localStorage.setItem("paprika.openTabs", JSON.stringify([{ id: "ws-a", name: "secret" }]));
    expect(readPersistedTabIds()).toEqual([]);
  });

  it("opens, closes with adjacent tab selection, prunes missing IDs, and persists only IDs", () => {
    const { store, actions } = createOpenTabsStore([]);
    actions.ensureOpen("ws-1");
    actions.ensureOpen("ws-2");
    actions.ensureOpen("ws-3");
    expect(store.state.openIds).toEqual(["ws-1", "ws-2", "ws-3"]);
    expect(JSON.parse(window.localStorage.getItem("paprika.openTabs") ?? "[]")).toEqual(["ws-1", "ws-2", "ws-3"]);

    // Closing an inactive tab keeps the active tab unchanged.
    expect(actions.close("ws-1", "ws-2")).toBe("ws-2");
    expect(store.state.openIds).toEqual(["ws-2", "ws-3"]);

    // Closing the active tab picks the right neighbor when available, else the left neighbor, else null.
    expect(actions.close("ws-2", "ws-2")).toBe("ws-3");
    expect(actions.close("ws-3", "ws-3")).toBeNull();
    expect(window.localStorage.getItem("paprika.openTabs")).toBeNull();
  });

  it("saves, restores, and clears per-tab in-memory session snapshots without writing them to localStorage", () => {
    const { store, actions } = createOpenTabsStore(["ws-1", "ws-2"]);
    actions.saveSnapshot("ws-1", {
      pageId: "page-2",
      designSystemOpen: false,
      zoom: 1.5,
      camera: { x: 40, y: -20, zoom: 1.5 },
      selection: ["node-a", "node-b"],
    });

    const snap = actions.getSnapshot("ws-1");
    expect(snap).toEqual({
      pageId: "page-2",
      designSystemOpen: false,
      zoom: 1.5,
      camera: { x: 40, y: -20, zoom: 1.5 },
      selection: ["node-a", "node-b"],
    });
    expect(window.localStorage.getItem("paprika.openTabs")).toBeNull();

    // Closing removes the tab's snapshot too.
    actions.close("ws-1", "ws-2");
    expect(actions.getSnapshot("ws-1")).toBeNull();

    actions.prune(new Set(["ws-99"]), "ws-2");
    expect(store.state.openIds).toEqual(["ws-2"]);
  });
});
