import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, jsonRequest } from "../api";
import { librariesKey } from "./libraries";

/** Who turned a feature on, when, and which version of the consent text (`consentOut` in `community_http.go`). */
export type CommunityConsent = { by: string; at: number; version: number; current: boolean };

type FeatureState = {
  on: boolean;
  /** The version of the consent text in force: the consent screen sends it back. */
  version: number;
  consent: CommunityConsent | null;
  /** False for a member who is not a team admin: the switches are read only. */
  canChange: boolean;
};

export type PublishedOutside = {
  libraryId: string;
  name: string;
  handle: string;
  license: string;
  author: string;
  publishedAt: number;
  withdrawnAt?: number;
  followers: number;
};

export type FollowedOutside = {
  actor: string;
  acct: string;
  state: string;
  libraryId?: string;
  lastVersion: number;
  lastError?: string;
  polledAt?: number;
  withdrawnAt?: number;
};

export type FederationBlockEntry = { kind: "domain" | "actor"; value: string; at: number };

/** A library this instance announces in Explore (`ExplorePublished` in `server/internal/server/explore.go`). */
export type AnnouncedInExplore = { libraryId: string; name: string; tags: string[]; license?: string; publishedAt: number; announcedAt?: number; announcedVersion?: number };

/** A blocked publisher or library in Explore; `source` is the block list it came from ("" or absent: the person's own). */
export type ExploreBlockEntry = { kind: "publisher" | "library"; value: string; reason?: string; source?: string; addedAt?: number };

/** A signed block list this instance follows (`BlocklistSubscription`). */
export type BlocklistEntry = { url: string; key: string; name?: string; addedAt: number; fetchedAt?: number; issued?: number; entries: number; lastError?: string };

/** One entry heard on the Explore topic (`GET /api/explore`): metadata only, never the package, and untrusted. */
export type ExploreEntry = {
  exploreId: string;
  publisher: string;
  library: string;
  version: number;
  name: string;
  description?: string;
  tags?: string[];
  license?: string;
  components: number;
  actor?: string;
  ticket?: string;
  size?: number;
  time: number;
  expires: number;
  untrusted: true;
  installed: boolean;
};

/** `GET /api/community` (`communityEnv.state` in `server/internal/server/community_http.go`, ADR 0020 section 7). */
export type CommunityState = {
  explore: FeatureState & {
    running: boolean;
    neighbors: number;
    bootstrap?: string;
    published?: AnnouncedInExplore[];
    blocks?: ExploreBlockEntry[];
    blocklists?: BlocklistEntry[];
    /** Live entries in the local index. */
    heard?: number;
  };
  federation: FeatureState & {
    listening: string;
    publicUrl: string;
    listenAddr?: string;
    defaultListenAddr?: string;
    listenError?: string;
    published: PublishedOutside[];
    following: FollowedOutside[];
    blocks: FederationBlockEntry[];
    queued: number;
  };
};

export type CommunityFeature = "explore" | "federation";

export const communityKey = ["community"] as const;

export const communityQuery = () =>
  queryOptions({
    queryKey: communityKey,
    queryFn: async ({ signal }) => {
      const state = await api<Partial<CommunityState> | null>("/api/community", { signal });
      // An older server (or a test double) answers something else: no community state, so the items stay "soon".
      if (!state || typeof state.explore !== "object" || typeof state.federation !== "object" || !state.explore || !state.federation) throw new Error("no community state");
      return state as CommunityState;
    },
    staleTime: 30 * 1000,
    retry: false,
  });

export const useCommunity = (enabled = true) => useQuery({ ...communityQuery(), enabled });

export const exploreKey = ["explore"] as const;

/** `GET /api/explore`: the local index, searched offline (nothing leaves the instance). */
export const exploreQuery = (q: string, tag: string) =>
  queryOptions({
    queryKey: [...exploreKey, q, tag],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (tag) params.set("tag", tag);
      const query = params.toString();
      const res = await api<{ entries: ExploreEntry[] }>(`/api/explore${query ? `?${query}` : ""}`, { signal });
      return res.entries ?? [];
    },
    staleTime: 30 * 1000,
    placeholderData: (previous) => previous,
  });

export const useExplore = (q: string, tag: string, enabled: boolean) => useQuery({ ...exploreQuery(q, tag), enabled });

/** The community commands; the ones that answer the new state replace the cached one. */
export function useCommunityActions() {
  const client = useQueryClient();
  return useMemo(() => {
    const store = (state: CommunityState) => {
      client.setQueryData(communityKey, state);
      return state;
    };
    const refresh = () => client.invalidateQueries({ queryKey: communityKey });
    return {
      consent: async (feature: CommunityFeature, version: number) =>
        store(await api<CommunityState>(`/api/community/${feature}/consent`, jsonRequest("POST", { version, understood: true }))),
      turnOff: async (feature: CommunityFeature) => store(await api<CommunityState>(`/api/community/${feature}/off`, jsonRequest("POST"))),
      saveFederationConfig: async (publicUrl: string, listenAddr: string) =>
        store(await api<CommunityState>("/api/community/federation/config", jsonRequest("PATCH", { publicUrl, listenAddr }))),
      saveExploreConfig: async (bootstrap: string) =>
        store(await api<CommunityState>("/api/community/explore/config", jsonRequest("PATCH", { bootstrap }))),
      follow: async (acct: string) => {
        const res = await api<{ following: FollowedOutside; versions: number }>("/api/federation/follow", jsonRequest("POST", { acct }));
        await Promise.all([refresh(), client.invalidateQueries({ queryKey: librariesKey })]);
        return res;
      },
      unfollow: async (actor: string) => store(await api<CommunityState>("/api/federation/unfollow", jsonRequest("POST", { actor }))),
      poll: async (actor: string) => {
        const res = await api<{ versions: number }>("/api/federation/poll", jsonRequest("POST", { actor }));
        await Promise.all([refresh(), client.invalidateQueries({ queryKey: librariesKey })]);
        return res;
      },
      publish: async (libraryId: string, handle: string, license: string, author: string) =>
        store(await api<CommunityState>("/api/federation/publish", jsonRequest("POST", { libraryId, handle, license, author }))),
      withdraw: async (libraryId: string) => store(await api<CommunityState>("/api/federation/withdraw", jsonRequest("POST", { libraryId }))),
      block: async (kind: "domain" | "actor", value: string) => store(await api<CommunityState>("/api/federation/block", jsonRequest("POST", { kind, value }))),
      unblock: async (kind: "domain" | "actor", value: string) => store(await api<CommunityState>("/api/federation/unblock", jsonRequest("POST", { kind, value }))),
      install: async (exploreId: string) => {
        const res = await api<{ libraryId: string; name: string; version: number; updated: boolean; unchanged: boolean }>("/api/explore/install", jsonRequest("POST", { exploreId }));
        await Promise.all([client.invalidateQueries({ queryKey: exploreKey }), client.invalidateQueries({ queryKey: librariesKey })]);
        return res;
      },
      exploreBlock: async (kind: "publisher" | "library", value: string, reason = "") => {
        const state = store(await api<CommunityState>("/api/explore/block", jsonRequest("POST", { kind, value, reason })));
        await client.invalidateQueries({ queryKey: exploreKey });
        return state;
      },
      announce: async (libraryId: string, tags: string[], license: string) =>
        store(await api<CommunityState>("/api/explore/publish", jsonRequest("POST", { libraryId, tags, license }))),
      exploreWithdraw: async (libraryId: string) => store(await api<CommunityState>("/api/explore/withdraw", jsonRequest("POST", { libraryId }))),
      exploreUnblock: async (kind: "publisher" | "library", value: string) => store(await api<CommunityState>("/api/explore/unblock", jsonRequest("POST", { kind, value }))),
      subscribeBlocklist: async (url: string, key: string) => {
        const state = store(await api<CommunityState>("/api/explore/blocklists/subscribe", jsonRequest("POST", { url, key })));
        await client.invalidateQueries({ queryKey: exploreKey });
        return state;
      },
      unsubscribeBlocklist: async (url: string) => store(await api<CommunityState>("/api/explore/blocklists/unsubscribe", jsonRequest("POST", { url }))),
    };
  }, [client]);
}
