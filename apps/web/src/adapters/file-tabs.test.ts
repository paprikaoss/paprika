import { describe, expect, it } from "vitest";
import type { ServerLibrary } from "@/data/queries/libraries";
import type { ServerWorkspace } from "@/data/queries/workspaces";
import { toFileTabEntries, toSwitcherEntries } from "./file-tabs";

const ws = (id: string, name: string, extra: Partial<ServerWorkspace> = {}): ServerWorkspace => ({
  id,
  name,
  nodes: 10,
  updatedAt: 1,
  active: false,
  cover: null,
  archived: false,
  folderId: "",
  preview: [],
  ...extra,
});

const lib = (id: string, name: string, extra: Partial<ServerLibrary> = {}): ServerLibrary => ({
  id,
  name,
  description: "",
  components: 2,
  version: 1,
  publishedAt: 1,
  unpublishedChanges: false,
  loadedBy: 0,
  loaded: false,
  loadedVersion: 0,
  updatedAt: 1,
  active: false,
  archived: false,
  cover: null,
  preview: [],
  ...extra,
});

describe("adapters/file-tabs", () => {
  it("resolves active and inactive workspace/library tabs and prefers the live active document name", () => {
    const tabs = toFileTabEntries({
      openIds: ["ws-1", "lib-1", "ws-2", "ws-archived", "ws-missing"],
      activeId: "ws-1",
      activeName: "Landing Renamed",
      activeIsLibrary: false,
      workspaces: [ws("ws-1", "Landing Old"), ws("ws-2", "Mobile"), ws("ws-archived", "Old", { archived: true })],
      libraries: [lib("lib-1", "UI Kit")],
    });

    expect(tabs).toEqual([
      { id: "ws-1", name: "Landing Renamed", kind: "workspace" },
      { id: "lib-1", name: "UI Kit", kind: "library" },
      { id: "ws-2", name: "Mobile", kind: "workspace" },
    ]);
  });

  it("keeps the active tab visible even before the server lists arrive", () => {
    const tabs = toFileTabEntries({
      openIds: ["lib-1"],
      activeId: "lib-1",
      activeName: "Brand System",
      activeIsLibrary: true,
    });
    expect(tabs).toEqual([{ id: "lib-1", name: "Brand System", kind: "library" }]);
  });

  it("builds switcher entries grouped by workspaces and libraries without duplicating library IDs", () => {
    const result = toSwitcherEntries(
      ["ws-1", "lib-1"],
      [ws("ws-1", "Landing"), ws("ws-2", "Mobile"), ws("lib-1", "UI Kit"), ws("ws-bad", "Broken", { error: "corrupt" }), ws("ws-old", "Archived", { archived: true })],
      [lib("lib-1", "UI Kit"), lib("lib-2", "Icons"), lib("lib-arch", "Old Lib", { archived: true })],
    );

    expect(result.workspaces).toEqual([
      { id: "ws-1", name: "Landing", kind: "workspace", open: true },
      { id: "ws-2", name: "Mobile", kind: "workspace", open: false },
    ]);
    expect(result.libraries).toEqual([
      { id: "lib-1", name: "UI Kit", kind: "library", open: true },
      { id: "lib-2", name: "Icons", kind: "library", open: false },
    ]);
  });
});
