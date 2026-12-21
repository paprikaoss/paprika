import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, jsonRequest } from "../api";

export type ServerRollback = {
  failedVersion: string;
  restoredVersion: string;
  reason: string;
  at: string;
  backupFile?: string;
};

/** `GET /api/version` (`UpdateChecker.Status` in `server/internal/server/updatecheck.go`). */
export type ServerVersion = {
  version: string;
  install: string;
  channel?: string;
  mcpPath?: string;
  sidecars?: { render: boolean; sync: boolean };
  rollback?: ServerRollback;
  check: { enabled: boolean; locked: string };
  latest?: { version: string; url: string; publishedAt?: string };
  checkedAt?: string;
  error?: string;
  updateAvailable: boolean;
};

export const versionKey = ["version"] as const;

export const versionQuery = () =>
  queryOptions({
    queryKey: versionKey,
    queryFn: ({ signal }) => api<ServerVersion>("/api/version", { signal }),
    staleTime: 60 * 60 * 1000,
    refetchInterval: 60 * 60 * 1000,
    retry: false,
  });

export const useVersion = () => useQuery(versionQuery());

/** The commands of the About dialog: every command answers the new status, which replaces the cached one. */
export function useVersionActions() {
  const client = useQueryClient();
  return useMemo(() => {
    const store = (status: ServerVersion) => {
      client.setQueryData(versionKey, status);
      return status;
    };
    return {
      setEnabled: async (enabled: boolean) => store(await api<ServerVersion>("/api/version/check", jsonRequest("PUT", { enabled }))),
      setChannel: async (channel: "stable" | "beta") => store(await api<ServerVersion>("/api/version/channel", jsonRequest("PUT", { channel }))),
      dismissRollback: async () => store(await api<ServerVersion>("/api/version/rollback", jsonRequest("DELETE"))),
      checkNow: async () => store(await api<ServerVersion>("/api/version/check", jsonRequest("POST"))),
    };
  }, [client]);
}
