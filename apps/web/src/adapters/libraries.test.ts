import { describe, expect, it } from "vitest";
import type { ServerLibrary, ServerLibrarySummary, ServerLibraryUpdate } from "@/data/queries/libraries";
import { libraryChangeCount, toComponentGroups, toLibraryChanges, toLibraryEntry, toLibraryUpdate, toLoadableLibraries, toUpdateVersions } from "./libraries";

const summary: ServerLibrarySummary = {
  added: [{ key: "a", name: "Date field" }],
  changed: [{ key: "b", name: "" }],
  removed: [{ key: "c", name: "Old label" }],
  tokensChanged: ["red.strong"],
  rulesChanged: true,
};

describe("libraries adapter", () => {
  it("lists the changes in order (components, tokens, rules), naming a nameless component by its key", () => {
    expect(toLibraryChanges(summary)).toEqual([
      { kind: "added", name: "Date field" },
      { kind: "changed", name: "b" },
      { kind: "removed", name: "Old label" },
      { kind: "token", name: "red.strong" },
      { kind: "rules" },
    ]);
    expect(toLibraryChanges(summary)).toBe(toLibraryChanges(summary));
    expect(libraryChangeCount(summary)).toBe(5);
    expect(libraryChangeCount({ added: [], changed: [], removed: [], tokensChanged: [], rulesChanged: false })).toBe(0);
  });

  it("gives the same overview entry for the same server row and maps favorited and projectId", () => {
    const row = { id: "l", name: "Brand", description: "", components: 2, version: 1, publishedAt: 1, unpublishedChanges: false, loadedBy: 0, loaded: false, loadedVersion: 0, updatedAt: 1, active: false, archived: false, favorited: true, folderId: "p1", cover: null, preview: [] } satisfies ServerLibrary;
    expect(toLibraryEntry(row)).toBe(toLibraryEntry(row));
    expect(toLibraryEntry(row)).toMatchObject({ id: "l", name: "Brand", version: 1, favorited: true, projectId: "p1" });
    const unfav = { ...row, id: "l2", favorited: undefined };
    expect(toLibraryEntry(unfav)).toMatchObject({ id: "l2", favorited: false });
    expect(toLoadableLibraries([row], "w1", new Map([["p1", "Suflex"]]))).toEqual([
      { id: "l", name: "Brand", version: 1, components: 2, loaded: false, favorited: true, projectName: "Suflex" },
    ]);
  });

  it("sorts loadable libraries published first, then favorited, then by name", () => {
    const base = { description: "", components: 2, publishedAt: 1, unpublishedChanges: false, loadedBy: 0, loaded: false, loadedVersion: 0, updatedAt: 1, active: false, archived: false, cover: null, preview: [] };
    const list: ServerLibrary[] = [
      { ...base, id: "a", name: "Alpha", version: 1, favorited: false },
      { ...base, id: "z", name: "Zeta", version: 1, favorited: true },
      { ...base, id: "b", name: "Beta", version: 2, favorited: true },
      { ...base, id: "d", name: "Draft Fav", version: 0, favorited: true },
      { ...base, id: "self", name: "Self", version: 1, favorited: true },
      { ...base, id: "arch", name: "Archived", version: 1, archived: true, favorited: true },
    ];
    expect(toLoadableLibraries(list, "self").map((l) => [l.id, l.favorited])).toEqual([
      ["b", true],
      ["z", true],
      ["a", false],
      ["d", true],
    ]);
  });

  it("turns the updates into the versions on offer and the dialog's content", () => {
    const update: ServerLibraryUpdate = {
      libraryId: "l",
      libraryName: "Brand",
      current: 1,
      latest: 3,
      skipped: 0,
      available: true,
      notes: [{ version: 2, notes: "" }, { version: 3, notes: "Rounder." }],
      summary,
      affected: [{ key: "b", name: "", instances: 4 }, { key: "c", name: "Old label", instances: 1 }],
      instances: 5,
      removedHere: [{ key: "c", name: "Old label" }],
      lostOverrides: [{ instance: "i1", path: "Button › Icon", reason: "gone" }],
    };
    expect(toUpdateVersions([update, { ...update, libraryId: "skipped", available: false }])).toEqual(new Map([["l", 3]]));
    expect(toLibraryUpdate(update)).toEqual({
      libraryName: "Brand",
      current: 1,
      latest: 3,
      components: [{ name: "b", instances: 4 }, { name: "Old label", instances: 1, removed: true }],
      instances: 5,
      added: 1,
      tokens: ["red.strong"],
      notes: update.notes,
      lostOverrides: [{ path: "Button › Icon", reason: "gone" }],
    });
    const row = { id: "l", name: "Brand", description: "", components: 2, version: 3, publishedAt: 1, unpublishedChanges: false, loadedBy: 1, loaded: true, loadedVersion: 1, updatedAt: 1, active: false, archived: false, cover: null, preview: [] } satisfies ServerLibrary;
    expect(toComponentGroups([], [row], "Here", toUpdateVersions([update]))[0]).toMatchObject({ id: "l", title: "Brand · v1", update: 3 });
    expect(toComponentGroups([], [row], "Here")[0]).not.toHaveProperty("update");
  });
});
