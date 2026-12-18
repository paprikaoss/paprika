import { describe, expect, it } from "vitest";
import type { CommunityState } from "@/data/queries/community";
import { shortKey, toExploreAnnounced, toCommunityStatus, toCommunitySummary, toExploreCards, toExploreInfo, toFederationInfo, toPublishableLibraries } from "./community";

const feature = { on: false, version: 2, consent: null, canChange: true };
const state: CommunityState = {
  explore: { ...feature, version: 1, running: false, neighbors: 0 },
  federation: { ...feature, on: true, listening: "127.0.0.1:4778", publicUrl: "https://p.example", published: [], following: [], blocks: [], queued: 3 },
};

describe("community adapters", () => {
  it("says soon without a state, and on or off with one", () => {
    expect(toCommunityStatus(undefined)).toEqual({ explore: "soon", federation: "soon" });
    expect(toCommunityStatus(state)).toEqual({ explore: "off", federation: "on" });
  });

  it("maps the federation state for the page and the settings card", () => {
    expect(toFederationInfo(state)).toMatchObject({ on: true, listening: "127.0.0.1:4778", queued: 3, following: [] });
    expect(toCommunitySummary(state).federation).toEqual({
      on: true,
      canChange: true,
      consent: null,
      listening: "127.0.0.1:4778",
      publicUrl: "https://p.example",
      listenAddr: "",
      defaultListenAddr: "",
      listenError: "",
    });
  });

  it("offers only local libraries that are not archived", () => {
    const base = { description: "", components: 1, publishedAt: 0, unpublishedChanges: false, loadedBy: 0, loaded: false, loadedVersion: 0, updatedAt: 0, active: false, cover: null, preview: [] };
    const libs = toPublishableLibraries([
      { ...base, id: "a", name: "A", version: 2, archived: false },
      { ...base, id: "b", name: "B", version: 1, archived: true },
      { ...base, id: "c", name: "C", version: 1, archived: false, readOnly: true },
    ]);
    expect(libs).toEqual([{ id: "a", name: "A", version: 2 }]);
  });

  it("maps Explore: the settings card keeps only the person's own blocks, and lists get a name", () => {
    const explore: CommunityState["explore"] = {
      ...state.explore,
      on: true,
      neighbors: 14,
      heard: 3,
      published: [{ libraryId: "l", name: "Marca", tags: [], publishedAt: 1 }],
      blocks: [
        { kind: "publisher", value: "ed25519:abc", reason: "spam" },
        { kind: "library", value: "ed25519:x/l", source: "https://lists.example.org/p.json" },
      ],
      blocklists: [{ url: "https://lists.example.org/p.json", key: "ed25519:k", addedAt: 1, entries: 12 }],
    };
    const summary = toCommunitySummary({ ...state, explore }).explore;
    expect(summary).toMatchObject({ on: true, announced: 1, peers: 14 });
    expect(summary.blocks).toEqual([{ kind: "publisher", value: "ed25519:abc", reason: "spam" }]);
    expect(summary.blocklists).toEqual([{ url: "https://lists.example.org/p.json", name: "lists.example.org", entries: 12, fetchedAt: undefined, lastError: undefined }]);
    expect(toExploreInfo({ ...state, explore })).toMatchObject({ on: true, neighbors: 14, heard: 3 });
    expect(toExploreAnnounced({ ...state, explore })).toEqual([{ libraryId: "l", tags: [], license: "", announcedAt: undefined }]);
  });

  it("maps Explore entries to cards: short keys, seconds to milliseconds, installable only with a ticket", () => {
    expect(shortKey("ed25519:W33l7xOiLJXOxPbNY9KG1VdBdUFcAVrJzCLnxKhX9Gs")).toBe("W33L…X9GS");
    const [card, follow] = toExploreCards([
      { exploreId: "p/l", publisher: "ed25519:W33l7xOiLJXOxPbNY9KG1VdBdUFcAVrJzCLnxKhX9Gs", library: "l", version: 4, name: "Ícones", components: 312, ticket: "t", size: 10, time: 100, expires: 200, untrusted: true, installed: false },
      { exploreId: "p/m", publisher: "ed25519:k", library: "m", version: 1, name: "Mapas", components: 1, actor: "https://geo.social/a", time: 1, expires: 2, untrusted: true, installed: true },
    ]);
    expect(card).toMatchObject({ id: "p/l", publisherShort: "W33L…X9GS", announcedAt: 100000, installable: true, tags: [], description: "" });
    expect(follow).toMatchObject({ installable: false, installed: true, actor: "https://geo.social/a" });
  });
});
