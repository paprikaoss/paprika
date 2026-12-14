import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { api, jsonRequest } from "../api";
import { useLive, useLiveEvent } from "../live";

export type ServerChatNodeRef = {
  id: string;
  name?: string;
  type?: string;
  pageId?: string;
  missing?: boolean;
};

export type ServerChatMessage = {
  id: string;
  seq: number;
  workspaceId: string;
  author: string;
  to: string;
  text: string;
  nodeIds?: string[];
  nodes?: ServerChatNodeRef[];
  createdAt: number;
  rev: number;
};

export type ServerChatList = {
  messages: ServerChatMessage[];
  rev: number;
  hasMore: boolean;
};

export type NewServerChatMessage = {
  workspaceId: string;
  text: string;
  to?: string;
  nodeIds?: readonly string[];
};

export const chatKey = (workspaceId: string) => ["chat", workspaceId] as const;

export async function fetchChatPage(
  workspaceId: string,
  opts: { limit?: number; before?: number; signal?: AbortSignal } = {},
): Promise<ServerChatList> {
  const params = new URLSearchParams({ workspaceId });
  if (opts.limit) params.set("limit", String(opts.limit));
  if (opts.before) params.set("before", String(opts.before));
  const data = await api<Partial<ServerChatList>>(`/api/chat?${params.toString()}`, { signal: opts.signal });
  return {
    messages: data.messages ?? [],
    rev: data.rev ?? 0,
    hasMore: data.hasMore ?? false,
  };
}

export const chatQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: chatKey(workspaceId),
    enabled: workspaceId !== "",
    queryFn: ({ signal }) => fetchChatPage(workspaceId, { limit: 50, signal }),
  });

export const useChat = (workspaceId: string) => useQuery(chatQuery(workspaceId));

/** Refetches chat when the server announces a `chat` revision over `/ws` or when the socket reconnects. */
export function useChatLiveSync(workspaceId: string) {
  const client = useQueryClient();
  useLiveEvent((event) => {
    if (event.type === "chat" && (event.workspaceId === "" || event.workspaceId === workspaceId)) {
      void client.invalidateQueries({ queryKey: chatKey(workspaceId) });
    }
  });
  const connected = useLive((s) => s.connected);
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current) void client.invalidateQueries({ queryKey: chatKey(workspaceId) });
    wasConnected.current = connected;
  }, [connected, client, workspaceId]);
}

export function useChatActions(workspaceId: string) {
  const client = useQueryClient();
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: chatKey(workspaceId) }), [client, workspaceId]);
  const post = useMutation({
    mutationFn: (input: NewServerChatMessage) =>
      api<{ message: ServerChatMessage; rev: number }>(
        "/api/chat",
        jsonRequest("POST", {
          workspaceId: input.workspaceId,
          text: input.text,
          to: input.to ?? "",
          ...(input.nodeIds && input.nodeIds.length > 0 ? { nodeIds: [...input.nodeIds] } : {}),
        }),
      ).then((r) => r.message),
    onSuccess: (created) => {
      client.setQueryData<ServerChatList>(chatKey(workspaceId), (prev) => {
        if (!prev) return { messages: [created], rev: created.rev, hasMore: false };
        if (prev.messages.some((m) => m.id === created.id)) return prev;
        return { ...prev, messages: [...prev.messages, created], rev: Math.max(prev.rev, created.rev) };
      });
      void refresh();
    },
  });

  const loadOlder = useCallback(
    async (beforeSeq: number) => {
      const older = await fetchChatPage(workspaceId, { limit: 50, before: beforeSeq });
      client.setQueryData<ServerChatList>(chatKey(workspaceId), (prev) => {
        if (!prev) return older;
        const seen = new Set(prev.messages.map((m) => m.id));
        const merged = [...older.messages.filter((m) => !seen.has(m.id)), ...prev.messages];
        return { messages: merged, rev: Math.max(prev.rev, older.rev), hasMore: older.hasMore };
      });
      return older;
    },
    [client, workspaceId],
  );

  return {
    post: post.mutateAsync,
    posting: post.isPending,
    loadOlder,
  };
}
