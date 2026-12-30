import type { DesignSystem } from "@paprika/core";
import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api, jsonRequest } from "../api";
import { useLiveClient } from "../live/hooks";
import { createRefreshThrottle, librariesKey, refreshWorkspaces, type PreviewShape } from "./workspaces";

/** `GET /api/libraries` rows (`LibraryInfo` in `server/internal/server/libraries.go`). */
export type ServerLibrary = {
  id: string;
  name: string;
  description: string;
  components: number;
  version: number;
  publishedAt: number;
  unpublishedChanges: boolean;
  loadedBy: number;
  loaded: boolean;
  loadedVersion: number;
  updatedAt: number;
  active: boolean;
  archived: boolean;
  favorited?: boolean;
  folderId?: string;
  cover: string | null;
  preview: PreviewShape[];
  /** A library from outside: read only, with where it came from. */
  readOnly?: boolean;
  origin?: { source: string; publisher: string; keyFingerprint: string };
  /** Published design system of the loaded version (populated for `?workspaceId=`). */
  designSystem?: DesignSystem | null;
};

export type ServerComponentChange = { key: string; name: string };

/** `LibrarySummary`: what changed in a library since its last published version. */
export type ServerLibrarySummary = {
  added: ServerComponentChange[];
  changed: ServerComponentChange[];
  removed: ServerComponentChange[];
  tokensChanged: string[];
  rulesChanged: boolean;
};

/** `GET /api/libraries/:id/publish`: what publishing now would send out (`ready` is false while no component is shared). */
export type ServerPublishPreview = {
  publish: { libraryId: string; version: number; dryRun: boolean; summary: ServerLibrarySummary; components: number; notComponents?: ServerComponentChange[] };
  ready: boolean;
};

/** `TokenConflict`: a token the library has with another value than this workspace's. */
export type ServerTokenConflict = { token: string; local: unknown; library: unknown };

export type ServerConflictPolicy = "prefix" | "keep-local";

/** `LibraryLoad` (`GET`/`POST /api/libraries/:id/load`). */
export type ServerLibraryLoad = {
  library: ServerLibrary;
  version: number;
  alreadyLoaded: boolean;
  dryRun?: boolean;
  onConflict?: ServerConflictPolicy;
  conflicts: ServerTokenConflict[];
};

/** `ComponentHit` (`GET /api/components`): a local component (`source: "local"`) or one of a library's latest version. */
export type ServerComponentHit = {
  source: "local" | "library";
  libraryId?: string;
  libraryName?: string;
  version?: number;
  loaded: boolean;
  key: string;
  name: string;
  description: string;
  props: { name: string; type: string; options?: string[] }[] | null;
  slots: string[] | null;
  link: string;
};

export { librariesKey };

export const librariesQuery = () =>
  queryOptions({
    queryKey: librariesKey,
    queryFn: async ({ signal }): Promise<ServerLibrary[]> => (await api<{ libraries?: ServerLibrary[] }>("/api/libraries?includeArchived=1", { signal })).libraries ?? [],
  });

export const useLibraries = (enabled = true) => useQuery({ ...librariesQuery(), enabled });

/** The library with this id, or `null` when the document is a workspace (read from the list, which the overview has already fetched). */
export const useLibrary = (id: string | null) =>
  useQuery({ ...librariesQuery(), enabled: id !== null, select: (list: ServerLibrary[]) => list.find((library) => library.id === id) ?? null });

/** The libraries with `loaded`/`loadedVersion` filled for workspace `workspaceId`. */
export const workspaceLibrariesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...librariesKey, "for", workspaceId] as const,
    queryFn: async ({ signal }): Promise<ServerLibrary[]> =>
      (await api<{ libraries?: ServerLibrary[] }>(`/api/libraries?workspaceId=${encodeURIComponent(workspaceId)}`, { signal })).libraries ?? [],
  });

export const useWorkspaceLibraries = (workspaceId: string | null) => useQuery({ ...workspaceLibrariesQuery(workspaceId ?? ""), enabled: workspaceId !== null });

/** What loading library `id` into `workspaceId` would bring: the tokens in conflict and the policy already chosen. */
export const libraryLoadPreviewQuery = (id: string, workspaceId: string) =>
  queryOptions({
    queryKey: [...librariesKey, "load", id, workspaceId] as const,
    queryFn: async ({ signal }) =>
      (await api<{ load: ServerLibraryLoad }>(`/api/libraries/${encodeURIComponent(id)}/load?workspaceId=${encodeURIComponent(workspaceId)}`, { signal })).load,
  });

/** Components to use in `workspaceId`: its own and those of the libraries (the latest version of each), matching `q`. */
export const componentsQuery = (workspaceId: string, q: string) =>
  queryOptions({
    queryKey: [...librariesKey, "components", workspaceId, q] as const,
    queryFn: async ({ signal }) =>
      (await api<{ components?: ServerComponentHit[] }>(`/api/components?workspaceId=${encodeURIComponent(workspaceId)}&limit=100&q=${encodeURIComponent(q)}`, { signal })).components ?? [],
  });

export const useComponents = (workspaceId: string | null, q: string, enabled = true) =>
  useQuery({ ...componentsQuery(workspaceId ?? "", q), enabled: enabled && workspaceId !== null, placeholderData: (previous) => previous });

/** `GET /api/workspaces/:id/library-updates` rows (`libraryUpdateView` in `server/internal/server/libraries_http.go`). */
export type ServerLibraryUpdate = {
  libraryId: string;
  libraryName: string;
  current: number;
  latest: number;
  skipped: number;
  available: boolean;
  notes: { version: number; notes: string }[];
  summary: ServerLibrarySummary;
  affected: { key: string; name: string; instances: number }[];
  instances: number;
  removedHere: { key: string; name: string }[];
  lostOverrides: { instance: string; path: string; reason: string }[];
};

/** The loaded libraries of `workspaceId` with the newer version each offers. Under the libraries key, so a publish by anyone refreshes it. */
export const libraryUpdatesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...librariesKey, "updates", workspaceId] as const,
    queryFn: async ({ signal }) =>
      (await api<{ libraries?: ServerLibraryUpdate[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/library-updates`, { signal })).libraries ?? [],
  });

export const useLibraryUpdates = (workspaceId: string | null, enabled = true) => useQuery({ ...libraryUpdatesQuery(workspaceId ?? ""), enabled: enabled && workspaceId !== null });

/** `LibraryMove` (`POST /api/libraries` with `fromWorkspace` and `pages`). */
export type ServerLibraryMove = {
  version: number;
  workspaceId: string;
  workspaceVersion: number;
  pages: string[];
  components: string[];
  retargeted: string[];
  tokens: string[];
};

export type NewInstance = { componentId: string; libraryId?: string; parentId?: string | null; x?: number; y?: number };

export const libraryPublishQuery = (id: string) =>
  queryOptions({
    queryKey: [...librariesKey, id, "publish"] as const,
    queryFn: ({ signal }) => api<ServerPublishPreview>(`/api/libraries/${encodeURIComponent(id)}/publish`, { signal }),
  });

export const useLibraryPublishPreview = (id: string | null) => useQuery({ ...libraryPublishQuery(id ?? ""), enabled: id !== null });

export function createLibraryActions(client: QueryClient) {
  return {
    create: async (name: string, folderId?: string | null) => {
      try {
        return (await api<{ library: ServerLibrary }>("/api/libraries", jsonRequest("POST", folderId ? { name, folderId } : { name }))).library;
      } finally {
        void refreshWorkspaces(client);
      }
    },
    /** Moves pages of `workspaceId` into a new library, published as v1 and loaded there (one undo step in the workspace). */
    move: async (name: string, workspaceId: string, pages: string[], folderId?: string | null) => {
      try {
        const body = folderId === undefined ? { name, fromWorkspace: workspaceId, pages } : { name, fromWorkspace: workspaceId, pages, folderId };
        return await api<{ library: ServerLibrary; move: ServerLibraryMove }>("/api/libraries", jsonRequest("POST", body));
      } finally {
        void refreshWorkspaces(client);
      }
    },
    load: async (id: string, workspaceId: string, onConflict?: ServerConflictPolicy) => {
      try {
        return (await api<{ load: ServerLibraryLoad }>(`/api/libraries/${encodeURIComponent(id)}/load`, jsonRequest("POST", { workspaceId, ...(onConflict ? { onConflict } : {}) }))).load;
      } finally {
        void refreshWorkspaces(client);
      }
    },
    /** `POST /api/workspaces/:id/instances`: an instance of a local component, or of a library's (which brings its linked copy first, in the same undo step). */
    createInstance: async (workspaceId: string, instance: NewInstance) => {
      try {
        return (await api<{ instance: { instance: string; component?: string } }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/instances`, jsonRequest("POST", instance))).instance;
      } finally {
        void refreshWorkspaces(client);
      }
    },
    /** Accepts a newer version of library `id` in `workspaceId` (one undo step there), or skips it (`skip: true`). */
    update: async (workspaceId: string, id: string, change: { version?: number; skip?: boolean }) => {
      try {
        return (await api<{ update: { from: number; to: number; skipped: boolean } }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/library-updates/${encodeURIComponent(id)}`, jsonRequest("POST", change))).update;
      } finally {
        void refreshWorkspaces(client);
      }
    },
    publish: async (id: string, notes: string) => {
      try {
        return (await api<{ publish: ServerPublishPreview["publish"] }>(`/api/libraries/${encodeURIComponent(id)}/publish`, jsonRequest("POST", { notes }))).publish;
      } finally {
        void refreshWorkspaces(client);
      }
    },
    favorite: async (id: string, favorited: boolean) => {
      const listMatcher = {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          query.queryKey[0] === librariesKey[0] && (query.queryKey.length === 1 || query.queryKey[1] === "for"),
      };
      await client.cancelQueries(listMatcher);
      const before = client.getQueriesData<ServerLibrary[]>(listMatcher);
      const previous = before
        .map(([, data]) => (Array.isArray(data) ? data.find((library) => library.id === id)?.favorited : undefined))
        .find((value) => value !== undefined);
      client.setQueriesData<ServerLibrary[]>(listMatcher, (data) =>
        Array.isArray(data) ? data.map((library) => (library.id === id ? { ...library, favorited } : library)) : data,
      );
      try {
        return (await api<{ library: ServerLibrary }>(`/api/libraries/${encodeURIComponent(id)}/favorite`, jsonRequest("POST", { favorited }))).library;
      } catch (error) {
        if (previous !== undefined) {
          client.setQueriesData<ServerLibrary[]>(listMatcher, (data) =>
            Array.isArray(data) ? data.map((library) => (library.id === id && library.favorited === favorited ? { ...library, favorited: previous } : library)) : data,
          );
        }
        throw error;
      } finally {
        void refreshWorkspaces(client);
      }
    },
  };
}

export type LibraryActions = ReturnType<typeof createLibraryActions>;

export function useLibraryActions(): LibraryActions {
  const client = useQueryClient();
  return useMemo(() => createLibraryActions(client), [client]);
}

/** How often an open library recounts its changes while it is edited. */
export const libraryRecountMs = 1500;

/**
 * While a library is open (`id`), recounts what changed since its last version as its document moves: the preview
 * and the list row are refetched at most every `libraryRecountMs`, and at once after a publish by anyone
 * (`workspaceOp`). Subscribes to the store itself, so a stream of deltas re-renders nothing.
 */
export function useLibraryFollow(id: string | null) {
  const live = useLiveClient();
  const queries = useQueryClient();
  useEffect(() => {
    if (id === null) return;
    const refresh = () => {
      void queries.invalidateQueries({ queryKey: libraryPublishQuery(id).queryKey });
      void queries.invalidateQueries({ queryKey: librariesQuery().queryKey, exact: true });
    };
    const throttle = createRefreshThrottle(refresh, libraryRecountMs);
    let version = live.store.state.version;
    const stopStore = live.store.subscribe(() => {
      const { doc, version: next } = live.store.state;
      if (doc?.id !== id || next === version) return;
      version = next;
      throttle.request();
    });
    const stopEvents = live.subscribe((event) => {
      if (event.type === "workspaceOp" && event.op.workspaceId === id) throttle.now();
    });
    return () => {
      stopStore.unsubscribe();
      stopEvents();
      throttle.cancel();
    };
  }, [id, live, queries]);
}
