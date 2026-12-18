import type { CommunityStatus } from "@/components/frontends/overview";
import type { CommunityFeatureSummary } from "@/components/frontends/settings";
import type { ExploreAnnounced, ExploreCard, ExploreInfo, FederationInfo, PublishableLibrary } from "@/components/frontends/community";
import type { CommunityState, ExploreEntry } from "@/data/queries/community";
import type { ServerLibrary } from "@/data/queries/libraries";

/** The sidebar state of Explore and Federations: "soon" without a community state (an older server). */
export function toCommunityStatus(state: CommunityState | undefined): { explore: CommunityStatus; federation: CommunityStatus } {
  const status = (f: { on: boolean } | undefined): CommunityStatus => (!f ? "soon" : f.on ? "on" : "off");
  return { explore: status(state?.explore), federation: status(state?.federation) };
}

/** Settings > Community: both cards, Explore with its block lists and the person's own blocks. */
export function toCommunitySummary(state: CommunityState): { explore: CommunityFeatureSummary; federation: CommunityFeatureSummary } {
  const e = state.explore;
  const f = state.federation;
  return {
    explore: {
      on: e.on,
      canChange: e.canChange,
      consent: e.consent,
      announced: (e.published ?? []).length,
      peers: e.neighbors,
      bootstrap: e.bootstrap ?? "",
      blocklists: (e.blocklists ?? []).map((list) => ({ url: list.url, name: list.name || hostOf(list.url), entries: list.entries, fetchedAt: list.fetchedAt, lastError: list.lastError })),
      blocks: (e.blocks ?? []).filter((block) => !block.source).map((block) => ({ kind: block.kind, value: block.value, reason: block.reason })),
    },
    federation: {
      on: f.on,
      canChange: f.canChange,
      consent: f.consent,
      listening: f.listening,
      publicUrl: f.publicUrl ?? "",
      listenAddr: f.listenAddr ?? "",
      defaultListenAddr: f.defaultListenAddr ?? "",
      listenError: f.listenError ?? "",
    },
  };
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** What this instance announces in Explore, for the "Your libraries" tab. */
export function toExploreAnnounced(state: CommunityState): ExploreAnnounced[] {
  return (state.explore.published ?? []).map((entry) => ({ libraryId: entry.libraryId, tags: entry.tags ?? [], license: entry.license ?? "", announcedAt: entry.announcedAt || undefined }));
}

export function toExploreInfo(state: CommunityState): ExploreInfo {
  const e = state.explore;
  return { on: e.on, version: e.version, consent: e.consent, canChange: e.canChange, running: e.running, neighbors: e.neighbors, heard: e.heard ?? 0 };
}

/** "ed25519:W33l7xOi…X9Gs" → "W33L…X9GS": enough of the key to tell publishers apart at a glance. */
export function shortKey(publisher: string) {
  const key = publisher.includes(":") ? publisher.slice(publisher.indexOf(":") + 1) : publisher;
  return key.length <= 10 ? key : `${key.slice(0, 4)}…${key.slice(-4)}`.toUpperCase();
}

export function toExploreCards(entries: readonly ExploreEntry[]): ExploreCard[] {
  return entries.map((entry) => ({
    id: entry.exploreId,
    name: entry.name,
    description: entry.description ?? "",
    publisher: entry.publisher,
    publisherShort: shortKey(entry.publisher),
    license: entry.license ?? "",
    version: entry.version,
    components: entry.components,
    size: entry.size ?? 0,
    tags: entry.tags ?? [],
    announcedAt: entry.time * 1000,
    installed: entry.installed,
    installable: Boolean(entry.ticket),
    actor: entry.actor ?? "",
  }));
}

export function toFederationInfo(state: CommunityState): FederationInfo {
  const f = state.federation;
  return {
    on: f.on,
    version: f.version,
    consent: f.consent,
    canChange: f.canChange,
    listening: f.listening ?? "",
    publicUrl: f.publicUrl ?? "",
    published: f.published ?? [],
    following: f.following ?? [],
    blocks: f.blocks ?? [],
    queued: f.queued ?? 0,
  };
}

/** The local libraries that can be published outside: not archived, not from outside. */
export function toPublishableLibraries(libraries: readonly ServerLibrary[]): PublishableLibrary[] {
  return libraries.filter((library) => !library.archived && !library.readOnly).map((library) => ({ id: library.id, name: library.name, version: library.version }));
}
