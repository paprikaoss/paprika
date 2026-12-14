import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { api, jsonRequest } from "../api";
import { useLiveEvent } from "../live";

export type ServerVerifyDecision = {
  outcome: "approved" | "rejected";
  note?: string;
  actor?: string;
  decidedAt: string;
};

export type ServerVerifyFailure = {
  kind: "score" | "cheat" | "regression" | "contrast" | string;
  code: string;
  message: string;
};

export type ServerVerifyContrast = {
  label: string;
  nodeId?: string;
  foreground: string;
  background: string;
  ratio: number;
  minRatio: number;
  largeText?: boolean;
  pass: boolean;
};

export type ServerVerifyDiff = {
  width: number;
  height: number;
  compared: number;
  masked: number;
  maskedPerMask?: number[];
  scored: number;
  diffPixels: number;
  antiAliased: number;
  sizeMismatch: number;
  similarity: number;
  maxDelta: number;
};

export type ServerVerifyScreen = {
  screen: string;
  mode: "light" | "dark" | string;
  frameId: string;
  frameHash?: string;
  captureUrl?: string;
  diffUrl?: string;
  ok: boolean;
  similarity: number;
  diff?: ServerVerifyDiff;
  contrast?: ServerVerifyContrast[];
  failures?: ServerVerifyFailure[];
};

export type ServerVerifyRoundSummary = {
  total: number;
  passed: number;
  failed: number;
  cheating: number;
  regressions: number;
  contrastFailures: number;
};

export type ServerVerifyRound = {
  schemaVersion: number;
  round: number;
  timestamp: string;
  ok: boolean;
  minSimilarity: number;
  comparatorHash?: string;
  summary: ServerVerifyRoundSummary;
  globalFailures?: ServerVerifyFailure[];
  screens: ServerVerifyScreen[];
};

export type ServerVerifySession = {
  schemaVersion: number;
  maxRounds: number;
  status: "passed" | "needs_human" | string;
  latestRound: number;
  timestamp: string;
  rounds: ServerVerifyRound[];
  decision?: ServerVerifyDecision;
};

export type ServerVerifyResponse = {
  session: ServerVerifySession | null;
  rev: number;
};

export const verifyKey = (workspaceId: string) => ["verify", workspaceId] as const;

export async function fetchVerifySession(workspaceId: string): Promise<ServerVerifyResponse> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  try {
    return await api<ServerVerifyResponse>(`/api/verify/report${qs}`);
  } catch {
    return { session: null, rev: 0 };
  }
}

export const verifyQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: verifyKey(workspaceId),
    queryFn: () => fetchVerifySession(workspaceId),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });

export function useVerifySession(workspaceId: string) {
  return useQuery({ ...verifyQuery(workspaceId), enabled: workspaceId.length > 0 });
}

export function useVerifyLiveSync(workspaceId: string) {
  const client = useQueryClient();
  useLiveEvent(
    useCallback(
      (event) => {
        if (event.type !== "verify") return;
        if (workspaceId && event.workspaceId !== workspaceId) return;
        void client.invalidateQueries({ queryKey: verifyKey(workspaceId) });
      },
      [client, workspaceId],
    ),
  );
  useEffect(() => {
    if (!workspaceId) return;
    void client.prefetchQuery(verifyQuery(workspaceId));
  }, [client, workspaceId]);
}

export function useVerifyActions(workspaceId: string) {
  const client = useQueryClient();
  const decideMutation = useMutation({
    mutationFn: (input: { outcome: "approved" | "rejected"; note?: string }) =>
      api<ServerVerifyResponse>("/api/verify/decision", jsonRequest("POST", { workspaceId, ...input })),
    onSuccess: (data) => {
      client.setQueryData(verifyKey(workspaceId), data);
    },
  });
  const clearMutation = useMutation({
    mutationFn: () => api<{ ok: boolean; rev: number }>(`/api/verify/report?workspaceId=${encodeURIComponent(workspaceId)}`, { method: "DELETE" }),
    onSuccess: (data) => {
      client.setQueryData<ServerVerifyResponse>(verifyKey(workspaceId), { session: null, rev: data.rev });
    },
  });

  const decide = useCallback(
    (outcome: "approved" | "rejected", note?: string) => decideMutation.mutateAsync({ outcome, note }),
    [decideMutation],
  );
  const clear = useCallback(() => clearMutation.mutateAsync(), [clearMutation]);
  return { decide, clear, deciding: decideMutation.isPending, clearing: clearMutation.isPending };
}
