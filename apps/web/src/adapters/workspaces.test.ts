import { describe, expect, it } from "vitest";
import type { ServerWorkspace } from "@/data/queries/workspaces";
import { openFailureOf, toProjectEntries, toWorkspaceEntries, toWorkspaceEntry } from "./workspaces";

const ws = (id: string, extra: Partial<ServerWorkspace> = {}): ServerWorkspace => ({
  id,
  name: `Name ${id}`,
  nodes: 5,
  updatedAt: 100,
  active: false,
  cover: null,
  archived: false,
  folderId: "",
  preview: [],
  ...extra,
});

describe("workspaces adapter", () => {
  it("maps the server row to the overview entry (folder id becomes projectId, empty means none)", () => {
    const entry = toWorkspaceEntry(ws("a", { active: true, favorited: true, lastOpenedAt: 250, folderId: "f1", cover: "/api/workspaces/a/cover?v=1" }), true);
    expect(entry).toEqual({
      id: "a",
      name: "Name a",
      nodes: 5,
      updatedAt: 100,
      lastOpenedAt: 250,
      active: true,
      archived: false,
      favorited: true,
      projectId: "f1",
      cover: "/api/workspaces/a/cover?v=1",
      canArchive: true,
      canDelete: true,
    });
    expect(toWorkspaceEntry(ws("b"), true)).toMatchObject({ projectId: null, favorited: false, lastOpenedAt: 0 });
  });

  it("returns the same entry for the same server object, so an unchanged row does not render again", () => {
    const row = ws("a");
    expect(toWorkspaceEntry(row, true)).toBe(toWorkspaceEntry(row, true));
    expect(toWorkspaceEntry(row, true)).not.toBe(toWorkspaceEntry(row, false));
    expect(toWorkspaceEntries([row, ws("b")])[0]).toBe(toWorkspaceEntries([row, ws("c")])[0]);
  });

  it("forbids archiving and deleting the last workspace that is not archived (the server refuses it)", () => {
    const [only] = toWorkspaceEntries([ws("a")]);
    expect(only).toMatchObject({ canArchive: false, canDelete: false });
    const [first, second] = toWorkspaceEntries([ws("a"), ws("b")]);
    expect(first).toMatchObject({ canArchive: true, canDelete: true });
    expect(second).toMatchObject({ canArchive: true, canDelete: true });
  });

  it("lets an archived workspace be restored and deleted while one stays open", () => {
    const [archived] = toWorkspaceEntries([ws("a", { archived: true }), ws("b")]);
    expect(archived).toMatchObject({ archived: true, canArchive: true, canDelete: true });
  });

  it("maps folders to projects", () => {
    expect(toProjectEntries([{ id: "f", name: "Apps", updatedAt: 1 }])).toEqual([{ id: "f", name: "Apps" }]);
  });

  it("when every workspace is archived none can be deleted, but restoring (canArchive on an archived one) stays allowed", () => {
    const [entry] = toWorkspaceEntries([ws("a", { archived: true })]);
    expect(entry?.canDelete).toBe(false);
    expect(entry?.canArchive).toBe(true);
  });

  it("preserves the server validation error on damaged workspaces", () => {
    const damaged = toWorkspaceEntry(ws("bad", { error: "nodes.hero: missing type" }), true);
    expect(damaged.error).toBe("nodes.hero: missing type");
    expect(toWorkspaceEntry(ws("ok"), true).error).toBeUndefined();
  });
});

describe("openFailureOf", () => {
  it("classifies by HTTP status (404, 422) and by the socket's refusal text", () => {
    expect(openFailureOf(Object.assign(new Error("x"), { status: 404 }))).toBe("notFound");
    expect(openFailureOf(Object.assign(new Error("x"), { status: 422 }))).toBe("invalid");
    expect(openFailureOf(new Error('workspace "a" does not exist. Workspaces: b "B"'))).toBe("notFound");
    expect(openFailureOf(new Error('workspace "a" is invalid in the database and cannot be opened: []'))).toBe("invalid");
  });

  it("is null for any other failure", () => {
    expect(openFailureOf(Object.assign(new Error("boom"), { status: 500 }))).toBeNull();
    expect(openFailureOf(new Error("offline"))).toBeNull();
    expect(openFailureOf(undefined)).toBeNull();
  });
});
