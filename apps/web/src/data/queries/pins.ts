import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { api, jsonRequest } from "../api";
import { useLive, useLiveEvent } from "../live";

export type PinRegion = { x: number; y: number; width: number; height: number };
export type ServerPinStatus = "open" | "claimed" | "resolved";

export type ServerPinReply = { id: string; author: string; text: string; createdAt: number };

export type ServerPinReference = {
  id: string;
  kind: "image" | "link";
  name?: string;
  url: string;
  label?: string;
  mime?: string;
  width?: number;
  height?: number;
  size?: number;
};

export type NewServerPinReference =
  | { kind: "link"; url: string; label?: string }
  | { kind: "image"; id: string; name?: string };

export type ServerPinSnapshot = {
  url: string;
  width: number;
  height: number;
  size: number;
};

export type ServerRelatedPin = {
  id: string;
  n: number;
  status: ServerPinStatus | "deleted";
  text: string;
};

/** `Pin` of `server/internal/server/pins.go` (`GET /api/pins`). `author` and `claimedBy` are `"user"` or `"agent:<name>"`. */
export type ServerPin = {
  id: string;
  n: number;
  workspaceId: string;
  pageId?: string;
  nodeId?: string;
  nodeName?: string;
  nodeMissing?: boolean;
  relatedPinId?: string;
  relatedPin?: ServerRelatedPin;
  snapshot?: ServerPinSnapshot;
  region: PinRegion;
  text: string;
  author: string;
  /** Who the comment is for: `""` any agent, `"agent:<name>"`, `"people"` (everyone on the team, a note in solo mode) or `"person:<id>"`. */
  to?: string;
  status: ServerPinStatus;
  claimedBy?: string;
  reply?: string;
  replies?: ServerPinReply[];
  references?: ServerPinReference[];
  resolvedBy?: string;
  createdAt: number;
  updatedAt: number;
};

export type NewServerPin = {
  workspaceId: string;
  pageId?: string | null;
  nodeId?: string | null;
  relatedPinId?: string | null;
  region: PinRegion;
  text: string;
  to?: string;
  references?: readonly NewServerPinReference[];
};

export const pinsKey = (workspaceId: string) => ["pins", workspaceId] as const;

export const pinsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: pinsKey(workspaceId),
    // An empty id would ask for the ACTIVE workspace of the server, which is not necessarily the one in view.
    enabled: workspaceId !== "",
    queryFn: async ({ signal }): Promise<ServerPin[]> => {
      const data = await api<{ pins?: ServerPin[] }>(`/api/pins?workspaceId=${encodeURIComponent(workspaceId)}&status=all`, { signal });
      return data.pins ?? [];
    },
  });

export const usePins = (workspaceId: string) => useQuery(pinsQuery(workspaceId));

/** Pins not resolved (open or claimed), from the same cached query as the panel. */
export const useOpenPins = (workspaceId: string) => useQuery({ ...pinsQuery(workspaceId), select: (pins) => pins.filter((pin) => pin.status !== "resolved") }).data;

/** The server announces a pins revision over the socket: refetch the list of this workspace. Mount once per editor. */
export function usePinsLiveSync(workspaceId: string) {
  const client = useQueryClient();
  useLiveEvent((event) => {
    if (event.type === "pins") void client.invalidateQueries({ queryKey: pinsKey(workspaceId) });
  });
  // Revisions announced while the socket was down are lost, and a list that failed meanwhile keeps its error: ask again when the socket comes back.
  const connected = useLive((s) => s.connected);
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current) void client.invalidateQueries({ queryKey: pinsKey(workspaceId) });
    wasConnected.current = connected;
  }, [connected, client, workspaceId]);
}

export type PinActions = {
  create: (input: NewServerPin) => Promise<ServerPin>;
  uploadReferenceImage: (file: File) => Promise<ServerPinReference>;
  setStatus: (id: string, status: "open" | "resolved") => Promise<ServerPin>;
  reply: (id: string, text: string) => Promise<ServerPin>;
  setTo: (id: string, to: string) => Promise<ServerPin>;
  remove: (id: string) => Promise<void>;
};

/** Mutations of the pins of one workspace; every one refetches the list when it settles. Callbacks are stable. */
export function usePinActions(workspaceId: string): PinActions {
  const client = useQueryClient();
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: pinsKey(workspaceId) }), [client, workspaceId]);
  const create = useMutation({
    mutationFn: (input: NewServerPin) =>
      api<{ pin: ServerPin }>(
        "/api/pins",
        jsonRequest("POST", {
          workspaceId: input.workspaceId,
          pageId: input.pageId ?? undefined,
          nodeId: input.nodeId ?? undefined,
          region: input.region,
          text: input.text,
          to: input.to ?? "",
          ...(input.references && input.references.length > 0 ? { references: input.references } : {}),
        }),
      ).then((r) => r.pin),
    onSettled: refresh,
  });
  const uploadReferenceImage = useCallback(
    (file: File) =>
      api<{ reference: ServerPinReference }>(
        `/api/pin-references?workspaceId=${encodeURIComponent(workspaceId)}&name=${encodeURIComponent(file.name || "reference.png")}`,
        {
          method: "POST",
          headers: { "content-type": file.type || "application/octet-stream" },
          body: file,
        },
      ).then((r) => r.reference),
    [workspaceId],
  );
  const patch = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "open" | "resolved" }) => api<{ pin: ServerPin }>(`/api/pins/${encodeURIComponent(id)}`, jsonRequest("PATCH", { status })).then((r) => r.pin),
    onSettled: refresh,
  });
  const retarget = useMutation({
    mutationFn: ({ id, to }: { id: string; to: string }) => api<{ pin: ServerPin }>(`/api/pins/${encodeURIComponent(id)}`, jsonRequest("PATCH", { to })).then((r) => r.pin),
    onSettled: refresh,
  });
  const reply = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => api<{ pin: ServerPin }>(`/api/pins/${encodeURIComponent(id)}/replies`, jsonRequest("POST", { text })).then((r) => r.pin),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<{ deleted: string }>(`/api/pins/${encodeURIComponent(id)}`, jsonRequest("DELETE")).then(() => undefined),
    onSettled: refresh,
  });
  const { mutateAsync: createAsync } = create;
  const { mutateAsync: patchAsync } = patch;
  const { mutateAsync: replyAsync } = reply;
  const { mutateAsync: retargetAsync } = retarget;
  const { mutateAsync: removeAsync } = remove;
  return {
    create: createAsync,
    uploadReferenceImage,
    setStatus: useCallback((id, status) => patchAsync({ id, status }), [patchAsync]),
    reply: useCallback((id, text) => replyAsync({ id, text }), [replyAsync]),
    setTo: useCallback((id, to) => retargetAsync({ id, to }), [retargetAsync]),
    remove: removeAsync,
  };
}
