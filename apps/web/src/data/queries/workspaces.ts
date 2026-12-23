import type { TokenBundle } from "@paprika/core";
import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api, ApiError, isGatewayStatus, jsonRequest, noServer, workspacePath } from "../api";
import { useLiveClient } from "../live/hooks";

export type PreviewShape = { x: number; y: number; w: number; h: number; fill: string };

/** `GET /api/workspaces` rows (`WorkspaceInfo` in `server/internal/server/store.go`). */
export type ServerWorkspace = {
  id: string;
  name: string;
  nodes: number;
  updatedAt: number;
  lastOpenedAt?: number;
  active: boolean;
  cover: string | null;
  archived: boolean;
  favorited?: boolean;
  folderId: string;
  preview: PreviewShape[];
  error?: string;
};

export type ServerFolder = { id: string; name: string; updatedAt: number };

export type WorkspaceList = { active: string; workspaces: ServerWorkspace[]; folders: ServerFolder[] };

export const workspacesKey = ["workspaces"] as const;

/** Libraries are documents too: whatever refreshes the workspace list refreshes them (`refreshWorkspaces`). A key of its own, so the list's optimistic edits never touch it. */
export const librariesKey = ["libraries"] as const;

/** Both the active and the archived workspaces in one list: the overview filters by view locally (`includeArchived=1`). */
export const workspacesQuery = () =>
  queryOptions({
    queryKey: [...workspacesKey, "all"] as const,
    queryFn: async ({ signal }): Promise<WorkspaceList> => {
      const data = await api<Partial<WorkspaceList>>("/api/workspaces?includeArchived=1", { signal });
      return { active: data.active ?? "", workspaces: data.workspaces ?? [], folders: data.folders ?? [] };
    },
  });

export const useWorkspaces = (enabled = true) => useQuery({ ...workspacesQuery(), enabled });

export type ImportWorkspacePayload =
  | { kind: "document"; document: unknown; name?: string; folderId?: string | null }
  | { kind: "svg"; svg: string; name?: string; folderId?: string | null }
  | { kind: "html"; html: string; name?: string; folderId?: string | null };

/** `POST /api/workspaces/:id/open`: makes it the active workspace of the server (the editor navigates first, then calls this). */
export const openWorkspace = (id: string) => api<{ workspace: ServerWorkspace; version: number }>(`${workspacePath(id)}/open`, jsonRequest("POST"));

/** `GET /api/workspaces/:id/tokens`: fetches the portable token bundle (tokens, modes, metadata) of another workspace. */
export const fetchWorkspaceTokens = (id: string, signal?: AbortSignal) => api<TokenBundle>(`${workspacePath(id)}/tokens`, { signal });

/** `GET /api/workspaces/:id/raw`: fetches the raw stored document JSON even when the workspace is damaged. */
export async function fetchRawWorkspace(id: string, signal?: AbortSignal): Promise<Blob> {
  const path = `${workspacePath(id)}/raw`;
  let response: Response;
  try {
    response = await fetch(path, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("network", noServer(), 0, path);
  }
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("json")) {
    if (isGatewayStatus(response.status)) throw new ApiError("network", noServer(), response.status, path);
    let message = response.statusText || `HTTP ${response.status}`;
    if (type.includes("json")) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (typeof body?.error === "string" && body.error) message = body.error;
    }
    throw new ApiError("http", message, response.status, path);
  }
  return response.blob();
}

export const refreshWorkspaces = (client: QueryClient) =>
  client.invalidateQueries({ predicate: (query) => query.queryKey[0] === workspacesKey[0] || query.queryKey[0] === librariesKey[0] });

/**
 * Mutations of the overview. Every one invalidates the list when it settles (success or not, so the list is the
 * server's truth); renaming also edits the name in the cached list at once.
 */
export function createWorkspaceActions(client: QueryClient) {
  const settled = () => refreshWorkspaces(client);
  const run = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } finally {
      void settled();
    }
  };
  const one = (id: string) => workspacePath(id);
  return {
    create: (name: string, folderId?: string | null) =>
      run(async () => (await api<{ workspace: ServerWorkspace }>("/api/workspaces", jsonRequest("POST", folderId ? { name, folderId } : { name }))).workspace),
    importWorkspace: (payload: ImportWorkspacePayload) =>
      run(() => api<{ workspace: ServerWorkspace; warnings?: string[] }>("/api/workspaces/import", jsonRequest("POST", payload))),
    rename: async (id: string, name: string) => {
      await client.cancelQueries({ queryKey: workspacesKey });
      const before = client.getQueriesData<WorkspaceList>({ queryKey: workspacesKey });
      const previous = before.map(([, data]) => data?.workspaces.find((w) => w.id === id)?.name).find((value) => value !== undefined);
      client.setQueriesData<WorkspaceList>({ queryKey: workspacesKey }, (data) =>
        data ? { ...data, workspaces: data.workspaces.map((w) => (w.id === id ? { ...w, name } : w)) } : data,
      );
      try {
        return await run(async () => (await api<{ workspace: ServerWorkspace }>(one(id), jsonRequest("PATCH", { name }))).workspace);
      } catch (error) {
        // The list is refetched when the request settles, but if that fails too the optimistic name must not stay: put back the old one
        // (only where the name is still the one this call wrote, so a newer name from someone else is kept).
        if (previous !== undefined) {
          client.setQueriesData<WorkspaceList>({ queryKey: workspacesKey }, (data) =>
            data ? { ...data, workspaces: data.workspaces.map((w) => (w.id === id && w.name === name ? { ...w, name: previous } : w)) } : data,
          );
        }
        throw error;
      }
    },
    remove: (id: string) => run(() => api<{ deleted: string; active: string }>(one(id), jsonRequest("DELETE"))),
    archive: (id: string) => run(() => api<{ workspace: ServerWorkspace }>(`${one(id)}/archive`, jsonRequest("POST"))),
    unarchive: (id: string) => run(() => api<{ workspace: ServerWorkspace }>(`${one(id)}/unarchive`, jsonRequest("POST"))),
    favorite: async (id: string, favorited: boolean) => {
      await client.cancelQueries({ queryKey: workspacesKey });
      const before = client.getQueriesData<WorkspaceList>({ queryKey: workspacesKey });
      const previous = before.map(([, data]) => data?.workspaces.find((w) => w.id === id)?.favorited).find((value) => value !== undefined);
      client.setQueriesData<WorkspaceList>({ queryKey: workspacesKey }, (data) =>
        data ? { ...data, workspaces: data.workspaces.map((w) => (w.id === id ? { ...w, favorited } : w)) } : data,
      );
      try {
        return await run(async () => (await api<{ workspace: ServerWorkspace }>(`${one(id)}/favorite`, jsonRequest("POST", { favorited }))).workspace);
      } catch (error) {
        if (previous !== undefined) {
          client.setQueriesData<WorkspaceList>({ queryKey: workspacesKey }, (data) =>
            data ? { ...data, workspaces: data.workspaces.map((w) => (w.id === id && w.favorited === favorited ? { ...w, favorited: previous } : w)) } : data,
          );
        }
        throw error;
      }
    },
    setCover: (id: string, body: Blob) => run(() => api<{ workspace: ServerWorkspace }>(`${one(id)}/cover`, { method: "PUT", body })),
    clearCover: (id: string) => run(() => api<{ workspace: ServerWorkspace }>(`${one(id)}/cover`, jsonRequest("DELETE"))),
    move: (id: string, folderId: string | null) => run(() => api<{ workspace: ServerWorkspace }>(`${one(id)}/folder`, jsonRequest("POST", { folderId }))),
    createFolder: (name: string) => run(async () => (await api<{ folder: ServerFolder }>("/api/folders", jsonRequest("POST", { name }))).folder),
  };
}

export type WorkspaceActions = ReturnType<typeof createWorkspaceActions>;

/** Stable for the life of the query client. */
export function useWorkspaceActions(): WorkspaceActions {
  const client = useQueryClient();
  return useMemo(() => createWorkspaceActions(client), [client]);
}

export const refreshIntervalMs = 500;

export type RefreshThrottle = { request: () => void; now: () => void; cancel: () => void };

/**
 * `now()` runs `run` at once; `request()` runs it at once when `ms` have passed since the last run, else once at the
 * end of the interval (a burst of requests is one run per interval, the last one never lost).
 */
export function createRefreshThrottle(run: () => void, ms: number, clock: () => number = Date.now): RefreshThrottle {
  let last = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    clearTimeout(timer);
    timer = undefined;
    last = clock();
    run();
  };
  return {
    now: fire,
    request: () => {
      if (timer !== undefined) return;
      const wait = ms - (clock() - last);
      if (wait <= 0) fire();
      else timer = setTimeout(fire, wait);
    },
    cancel: () => {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Keeps the list current without rendering anything: refetches when the active workspace changes, when a
 * workspace is created, renamed or deleted by anyone (`workspaceOp`), after a reconnection, and, at most every
 * 500 ms, while the active document's version moves (node count and preview change). Subscribes to the store
 * itself, so a stream of deltas re-renders nothing.
 */
export function useWorkspacesFollow() {
  const live = useLiveClient();
  const queries = useQueryClient();
  useEffect(() => {
    const throttle = createRefreshThrottle(() => void refreshWorkspaces(queries), refreshIntervalMs);
    const read = () => {
      const { doc, version, connected } = live.store.state;
      return { id: doc?.id ?? null, version, connected };
    };
    let seen = read();
    const stopStore = live.store.subscribe(() => {
      const next = read();
      const before = seen;
      seen = next;
      if (next.connected && !before.connected) throttle.now();
      else if (before.id !== null && next.id !== before.id) throttle.now();
      else if (next.id !== null && next.id === before.id && next.version !== before.version) throttle.request();
    });
    const stopEvents = live.subscribe((event) => {
      if (event.type === "workspaceOp") throttle.now();
    });
    return () => {
      stopStore.unsubscribe();
      stopEvents();
      throttle.cancel();
    };
  }, [live, queries]);
}
