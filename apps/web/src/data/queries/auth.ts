import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { ApiError, api, fetchTeamStatus, jsonRequest } from "../api";

/** `GET /api/auth/state` (`login.stateBody` in `server/internal/server/login.go`). */
export type AuthState =
  | { login: false }
  | {
      login: true;
      state: "setup" | "locked" | "unlocked";
      authenticated: boolean;
      setup?: { claimed: boolean; expired: boolean; mine?: boolean; from?: string; expiresAt?: string; pending: boolean; minPassword: number; plainDatabase?: boolean; docker?: boolean };
      recoveryCodesLeft?: number;
      profile?: { name: string };
      encryption?: EncryptionState;
      twoFactor?: boolean;
      desktop?: DesktopState;
    };

/** Only for the desktop app window (`desktopBodyLocked` in `server/internal/server/login_desktop.go`). */
export type DesktopState = { keychain: "macos" | "windows" | "secret-service" | "none"; remembered: boolean; rememberFailed: boolean };

/** `encryptionBody` in `server/internal/server/login_encrypt.go`. */
export type EncryptionState = { state: "plain" | "encrypted" | "migrating"; canEncrypt: boolean; plainCopy: string | null };

/** The 401 the unlock answers after the right password while two-step verification is on (`checkTwoFactor`, `login_totp.go`). */
export const twoFactorRequired = "two-factor code required";

export const isTwoFactorRequired = (error: unknown) => error instanceof ApiError && error.status === 401 && error.message === twoFactorRequired;

export type SignedInAuthState = Extract<AuthState, { login: true }>;

export function isOwnerSignedIn(state: AuthState | undefined): state is SignedInAuthState {
  return state?.login === true && state.state === "unlocked" && state.authenticated;
}

export type UnlockResult = { state: "unlocked"; recoveryCodesLeft: number; remembered?: boolean };

export const authKey = ["auth", "state"] as const;

export const authStateQuery = () =>
  queryOptions({
    queryKey: authKey,
    queryFn: ({ signal }) => api<AuthState>("/api/auth/state", { signal }),
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

export const useAuthState = () => useQuery(authStateQuery());

/** The first setup and the unlock. A success that opens the app drops every other cached answer: they were 423s or 401s. */
export function useAuthActions() {
  const client = useQueryClient();
  return useMemo(() => {
    const opened = async (result: UnlockResult) => {
      await client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      await client.invalidateQueries({ queryKey: authKey });
      return result;
    };
    return {
      setup: (name: string, password: string) => api<{ codes: string[] }>("/api/auth/setup", jsonRequest("POST", { name, password })),
      confirm: async (code: string) => opened(await api<UnlockResult>("/api/auth/setup/confirm", jsonRequest("POST", { code }))),
      unlock: async (password: string, options: { totp?: string; remember?: boolean } = {}) =>
        opened(await api<UnlockResult>("/api/auth/unlock", jsonRequest("POST", { password, ...options }))),
      unlockWithCode: async (code: string, newPassword: string) =>
        opened(await api<UnlockResult>("/api/auth/unlock", jsonRequest("POST", { code, newPassword }))),
      refresh: () => client.invalidateQueries({ queryKey: authKey }),
    };
  }, [client]);
}

/** Two-step verification and encryption of an old plain database; both the first setup and Settings › Security use them. */
export function useSecurityActions() {
  const client = useQueryClient();
  return useMemo(() => {
    const refresh = () => client.invalidateQueries({ queryKey: authKey });
    return {
      startTwoFactor: () => api<{ secret: string; uri: string }>("/api/auth/2fa/setup", jsonRequest("POST", {})),
      enableTwoFactor: async (code: string) => {
        await api("/api/auth/2fa/enable", jsonRequest("POST", { code }));
        await refresh();
      },
      disableTwoFactor: async (password: string) => {
        await api("/api/auth/2fa/disable", jsonRequest("POST", { password }));
        await refresh();
      },
      encrypt: async (password: string) => {
        try {
          return await api<{ encryption: EncryptionState; importedAgent: boolean }>("/api/auth/encrypt", jsonRequest("POST", { password }));
        } finally {
          await client.invalidateQueries();
        }
      },
      rememberHere: async (password: string) => {
        await api("/api/auth/desktop/remember", jsonRequest("POST", { password }));
        await refresh();
      },
      forgetHere: async () => {
        await api("/api/auth/desktop/forget", jsonRequest("POST", {}));
        await refresh();
      },
      deletePlainCopy: async () => {
        await api("/api/auth/plain-copy/delete", jsonRequest("POST", {}));
        await refresh();
      },
    };
  }, [client]);
}

/** One row of `GET /api/auth/agents` (`AgentToken.json` in `server/internal/server/agents.go`); the secret never comes back. */
export type AgentTokenRow = {
  id: string;
  name: string;
  hint: string;
  scope: "viewer" | "commenter" | "editor";
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
  active: boolean;
};

/** One row of `GET /api/auth/sessions` (`server/internal/server/sessions.go`). */
export type SessionRow = { id: string; agent: string; from: string; createdAt: string; lastSeenAt: string; current: boolean };

export const agentsKey = ["auth", "agents"] as const;
export const sessionsKey = ["auth", "sessions"] as const;
export const teamStatusKey = ["auth", "team"] as const;

export const agentsQuery = () =>
  queryOptions({
    queryKey: agentsKey,
    queryFn: async ({ signal }) => (await api<{ agents: AgentTokenRow[] }>("/api/auth/agents", { signal })).agents,
    staleTime: 15 * 1000,
  });

export const sessionsQuery = () =>
  queryOptions({
    queryKey: sessionsKey,
    queryFn: async ({ signal }) => (await api<{ sessions: SessionRow[] }>("/api/auth/sessions", { signal })).sessions,
    staleTime: 15 * 1000,
    refetchInterval: 60 * 1000,
  });

/** The team status for the settings page, which has no socket of its own; `null` without team mode. */
export const settingsTeamQuery = () =>
  queryOptions({
    queryKey: teamStatusKey,
    queryFn: async ({ signal }) => (await fetchTeamStatus(signal)) ?? null,
    staleTime: 30 * 1000,
  });

export type VersionedBackupRow = {
  file: string;
  fromVersion: string;
  toVersion: string;
  kind: "pre-update" | "migration";
  createdAt: string;
  sizeBytes: number;
  usedForRollback?: boolean;
};

/** `GET /api/backup/status` (`backup.Status` in `server/internal/backup/schedule.go`). */
export type BackupStatusRow = {
  configured: boolean;
  destination?: string;
  everySeconds?: number;
  retention?: { daily: number; weekly: number };
  running?: boolean;
  waiting?: string;
  next?: string;
  last?: { at: string; ok: boolean; file?: string; size?: number; error?: string };
  versioned?: VersionedBackupRow[];
};

export const backupStatusKey = ["backup", "status"] as const;

/** Every 30 s, and every 2 s while a backup runs. */
export const backupStatusQuery = () =>
  queryOptions({
    queryKey: backupStatusKey,
    queryFn: ({ signal }) => api<BackupStatusRow>("/api/backup/status", { signal }),
    staleTime: 10 * 1000,
    refetchInterval: (query) => (query.state.data?.running ? 2 * 1000 : 30 * 1000),
  });

/** `POST /api/backup/run`: moves the next scheduled backup to now. */
export function useBackupActions() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      runNow: async () => {
        const status = await api<BackupStatusRow>("/api/backup/run", jsonRequest("POST", {}));
        client.setQueryData(backupStatusKey, status);
      },
      createPreUpdate: async (toVersion: string, fromVersion?: string) => {
        const entry = await api<VersionedBackupRow>(
          "/api/backup/pre-update",
          jsonRequest("POST", { toVersion, ...(fromVersion ? { fromVersion } : {}) }),
        );
        await client.invalidateQueries({ queryKey: backupStatusKey });
        return entry;
      },
    }),
    [client],
  );
}

export const backupDocsUrl = "https://github.com/paprikaoss/paprika/blob/main/server/README.md#backups";

export type AuthRefusal = { kind: "wrong-password" | "weak-password" | "rate-limited" | "conflict" | "other"; message?: string; retryAfter?: number };

/** What a refused settings request means for the page; a 401 on a step that asked for the password is a wrong password. */
export function authRefusal(error: unknown): AuthRefusal {
  if (!(error instanceof ApiError) || error.code !== "http") return { kind: "other", message: error instanceof Error ? error.message : undefined };
  switch (error.status) {
    case 401:
      return { kind: "wrong-password", message: error.message };
    case 400:
      return { kind: "weak-password", message: error.message };
    case 409:
      return { kind: "conflict", message: error.message };
    case 429:
      return { kind: "rate-limited", retryAfter: error.retryAfter ?? 1 };
    default:
      return { kind: "other", message: error.message };
  }
}

/** The settings page: profile, password, recovery codes, sessions, lock and agent tokens. */
export function useSettingsActions() {
  const client = useQueryClient();
  return useMemo(() => {
    const refresh = (key: readonly string[]) => client.invalidateQueries({ queryKey: key });
    return {
      renameProfile: async (name: string) => {
        await api("/api/auth/profile", jsonRequest("POST", { name }));
        await Promise.all([refresh(authKey), refresh(teamStatusKey)]);
      },
      changePassword: async (current: string, next: string) => {
        await api("/api/auth/password", jsonRequest("POST", { current, new: next }));
        await refresh(sessionsKey);
      },
      regenerateCodes: async (password: string) => {
        const result = await api<{ codes: string[] }>("/api/auth/recovery-codes", jsonRequest("POST", { password }));
        await refresh(authKey);
        return result.codes;
      },
      endSession: async (id: string) => {
        const result = await api<{ current: boolean }>(`/api/auth/sessions/${encodeURIComponent(id)}/end`, jsonRequest("POST", {}));
        await refresh(result.current ? authKey : sessionsKey);
      },
      endOtherSessions: async () => {
        await api("/api/auth/sessions/end-others", jsonRequest("POST", {}));
        await refresh(sessionsKey);
      },
      lock: async () => {
        await api("/api/auth/lock", jsonRequest("POST", {}));
        client.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
        await refresh(authKey);
      },
      createAgent: async (name: string, scope: AgentTokenRow["scope"], expiresInDays: number) => {
        const result = await api<{ token: string; agent: AgentTokenRow }>("/api/auth/agents", jsonRequest("POST", { name, scope, expiresInDays }));
        await refresh(agentsKey);
        return result;
      },
      revokeAgent: async (id: string) => {
        await api(`/api/auth/agents/${encodeURIComponent(id)}/revoke`, jsonRequest("POST", {}));
        await refresh(agentsKey);
      },
    };
  }, [client]);
}

/** Default HTTP path where the server exposes its MCP endpoint. */
export const defaultMcpPath = "/mcp";

/** The address an agent reaches this server's MCP at over HTTP, for the configuration shown with a new token. */
export const mcpEndpoint = () => (typeof location === "undefined" ? `http://127.0.0.1:4777${defaultMcpPath}` : `${location.origin}${defaultMcpPath}`);

/** The localhost address of this Paprika server, for the "Set up on this computer" link. */
export const localSetupUrl = () => {
  const port = typeof location !== "undefined" && location.port ? location.port : "4777";
  return `http://localhost:${port}/`;
};
