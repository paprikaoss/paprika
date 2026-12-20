import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { chmod, copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserContext, Page } from "playwright";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Document } from "@paprika/core";

export const repoRoot = resolve(import.meta.dirname, "../../..");

export const serverBin = resolve(process.env.PAPRIKA_SERVER_BIN || join(repoRoot, "server/bin/paprika"));
if (!existsSync(serverBin)) throw new Error(`servidor Go não encontrado em ${serverBin}: rode \`pnpm go:build\``);

export const E2E_OWNER_PASSWORD = "e2e-owner-password-1234";

export interface ServerAuth {
  cookie: string;
  sessionValue: string;
  sessionCookie: { name: "paprika_session"; value: string; url: string };
  agentToken: string;
  agentTokens: Map<string, string>;
  authHeaders: Record<string, string>;
  mcpHeaders: Record<string, string>;
}

export interface ExternalServer {
  url: string;
  dir: string;
  db: string;
  keyFile: string;
  proc: ChildProcess;
  cookie: string;
  sessionCookie: { name: "paprika_session"; value: string; url: string };
  agentToken: string;
  authHeaders: Record<string, string>;
  mcpHeaders: Record<string, string>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  doc(): Promise<Document>;
  version(): Promise<number>;
  stop(): Promise<void>;
  stdioCommand(): { command: string; args: string[]; env: Record<string, string> };
  /** What the server wrote to stderr so far, for the report of a failed test. */
  log(): string;
}

const activeAuth = new Map<string, ServerAuth>();

export function serverAuth(url: string): ServerAuth | undefined {
  try {
    return activeAuth.get(new URL(url).origin);
  } catch {
    return undefined;
  }
}

export async function authenticateContext(context: BrowserContext, url: string): Promise<void> {
  const auth = serverAuth(url);
  if (!auth?.sessionValue) return;
  await context.addCookies([auth.sessionCookie]);
}

export async function authenticatePage(page: Page, url: string): Promise<void> {
  await authenticateContext(page.context(), url);
}

export async function createAgentToken(url: string, name: string, scope: "viewer" | "commenter" | "editor" = "editor"): Promise<string> {
  const auth = serverAuth(url);
  if (!auth) throw new Error(`no active test server auth for ${url}`);
  const key = `${scope}:${name}`;
  const cached = auth.agentTokens.get(key);
  if (cached) return cached;
  const res = await fetch(`${url.replace(/\/$/, "")}/api/auth/agents`, {
    method: "POST",
    headers: { "content-type": "application/json", ...auth.authHeaders },
    body: JSON.stringify({ name, scope }),
  });
  if (!res.ok) throw new Error(`createAgentToken(${name}) failed: ${res.status} ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };
  auth.agentTokens.set(key, token);
  return token;
}

export function mcpTransport(url: string, headers: Record<string, string> = {}): StreamableHTTPClientTransport {
  const auth = serverAuth(url);
  const merged = { ...(auth?.mcpHeaders ?? {}), ...headers };
  return new StreamableHTTPClientTransport(new URL(`${url.replace(/\/$/, "")}/mcp`), {
    requestInit: Object.keys(merged).length > 0 ? { headers: merged } : undefined,
  });
}

function extractCookieValue(res: Response, name: string): string {
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const header of setCookies) {
    const pair = header.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return "";
}

async function spawnPaprika(args: string[], env?: Record<string, string>): Promise<{ proc: ChildProcess; url: string; getLog: () => string }> {
  const proc = spawn(serverBin, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: env ? { ...process.env, ...env } : process.env,
  });
  let log = "";
  const url = await new Promise<string>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`servidor não subiu:\n${log}`)), 15_000);
    proc.stderr!.on("data", (b: Buffer) => {
      log += b.toString();
      const m = /canvas: (http:\/\/[^\s]+)/.exec(log);
      if (m) {
        clearTimeout(timer);
        ok(m[1]!);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`servidor saiu (${code}):\n${log}`));
    });
  });
  return { proc, url, getLog: () => log };
}

async function stopProc(proc: ChildProcess) {
  if (proc.exitCode === null) {
    const exited = new Promise((ok) => proc.once("exit", ok));
    proc.kill("SIGTERM");
    await exited;
  }
}

interface EncryptedTemplate {
  dir: string;
  db: string;
  keys: string;
  keyFile: string;
  agentToken: string;
  defaultDocId: string;
}

let templatePromise: Promise<EncryptedTemplate> | null = null;
let templateDirToClean: string | null = null;

process.on("exit", () => {
  if (templateDirToClean) {
    try {
      rmSync(templateDirToClean, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
});

async function ensureEncryptedTemplate(): Promise<EncryptedTemplate> {
  if (!templatePromise) {
    templatePromise = (async () => {
      const dir = await mkdtemp(join(tmpdir(), "paprika-e2e-tpl-"));
      templateDirToClean = dir;
      const db = join(dir, "doc.db");
      const keys = `${db}.keys`;
      const keyFile = join(dir, "doc.key");
      const { proc, url, getLog } = await spawnPaprika(["serve", "--db", db, "--port", "0", "--backup-every", "0"]);
      try {
        const home = await fetch(`${url}/`);
        const setupVal = extractCookieValue(home, "paprika_setup");
        if (!setupVal) throw new Error("template setup did not receive paprika_setup cookie");
        const setupCookie = `paprika_setup=${setupVal}`;
        const setupRes = await fetch(`${url}/api/auth/setup`, {
          method: "POST",
          headers: { "content-type": "application/json", Cookie: setupCookie },
          body: JSON.stringify({ name: "E2E Owner", password: E2E_OWNER_PASSWORD }),
        });
        if (!setupRes.ok) throw new Error(`template setup failed: ${setupRes.status} ${await setupRes.text()}`);
        const { codes } = (await setupRes.json()) as { codes: string[] };
        const confirmRes = await fetch(`${url}/api/auth/setup/confirm`, {
          method: "POST",
          headers: { "content-type": "application/json", Cookie: setupCookie },
          body: JSON.stringify({ code: codes[0] }),
        });
        if (!confirmRes.ok) throw new Error(`template confirm failed: ${confirmRes.status} ${await confirmRes.text()}`);
        const sessionVal = extractCookieValue(confirmRes, "paprika_session");
        if (!sessionVal) throw new Error("template confirm did not issue paprika_session cookie");
        const sessionCookie = `paprika_session=${sessionVal}`;
        const agentRes = await fetch(`${url}/api/auth/agents`, {
          method: "POST",
          headers: { "content-type": "application/json", Cookie: sessionCookie },
          body: JSON.stringify({ name: "parity", scope: "editor" }),
        });
        if (!agentRes.ok) throw new Error(`template create agent failed: ${agentRes.status} ${await agentRes.text()}`);
        const { token: agentToken } = (await agentRes.json()) as { token: string };
        const wsRes = await fetch(`${url}/api/workspaces`, { headers: { Cookie: sessionCookie } });
        const { active: defaultDocId } = (await wsRes.json()) as { active: string };
        await stopProc(proc);
        if (existsSync(`${db}-wal`)) {
          throw new Error(`template database still has uncheckpointed WAL after shutdown:\n${getLog()}`);
        }
        execFileSync(serverBin, ["key-file", "--db", db, "--out", keyFile], {
          input: `${E2E_OWNER_PASSWORD}\n`,
          stdio: ["pipe", "pipe", "pipe"],
        });
        await chmod(keyFile, 0o600);
        return { dir, db, keys, keyFile, agentToken, defaultDocId };
      } catch (err) {
        await stopProc(proc);
        throw err;
      }
    })();
  }
  return templatePromise;
}

export async function startServer(
  opts: { seed?: string; webRoot?: string; env?: Record<string, string>; args?: string[]; fresh?: boolean } = {},
): Promise<ExternalServer> {
  const dir = await mkdtemp(join(tmpdir(), "paprika-e2e-"));
  const file = join(dir, "doc.paprika.json");
  const db = join(dir, "doc.db");
  const keyFile = join(dir, "doc.key");
  const web = opts.webRoot;

  const hasBackupFlag = (opts.args ?? []).some((a) => a === "--backup-every" || a.startsWith("--backup-every="));
  const backupArgs = hasBackupFlag ? [] : ["--backup-every", "0"];

  if (opts.fresh) {
    const args = ["serve", "--db", db, "--port", "0", ...backupArgs, ...(web ? ["--web", web] : []), ...(opts.args ?? [])];
    const { proc, url, getLog } = await spawnPaprika(args, opts.env);
    return {
      url,
      dir,
      db,
      keyFile: "",
      proc,
      cookie: "",
      sessionCookie: { name: "paprika_session", value: "", url },
      agentToken: "",
      authHeaders: {},
      mcpHeaders: {},
      fetch: (path, init) => fetch(path.startsWith("http") ? path : `${url}${path}`, init),
      doc: async () => ((await (await fetch(`${url}/api/document`)).json()) as { doc: Document }).doc,
      version: async () => ((await (await fetch(`${url}/api/document`)).json()) as { version: number }).version,
      stdioCommand: () => ({ command: serverBin, args: ["mcp", "--url", `${url}/mcp`], env: { ...(process.env as Record<string, string>) } }),
      log: getLog,
      stop: async () => {
        await stopProc(proc);
        await rm(dir, { recursive: true, force: true });
      },
    };
  }

  const tpl = await ensureEncryptedTemplate();
  await copyFile(tpl.db, db);
  await copyFile(tpl.keys, `${db}.keys`);
  await copyFile(tpl.keyFile, keyFile);
  await chmod(keyFile, 0o600);

  if (opts.seed) {
    await copyFile(opts.seed, file);
    execFileSync(serverBin, ["import", file, "--db", db, "--replace"], {
      input: `${E2E_OWNER_PASSWORD}\n`,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  const args = ["serve", "--db", db, "--key-file", keyFile, "--port", "0", ...backupArgs, ...(web ? ["--web", web] : []), ...(opts.args ?? [])];
  const { proc, url, getLog } = await spawnPaprika(args, opts.env);

  const unlockRes = await fetch(`${url}/api/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: E2E_OWNER_PASSWORD }),
  });
  if (!unlockRes.ok) {
    await stopProc(proc);
    await rm(dir, { recursive: true, force: true });
    throw new Error(`harness unlock failed: ${unlockRes.status} ${await unlockRes.text()}\n${getLog()}`);
  }
  const sessionValue = extractCookieValue(unlockRes, "paprika_session");
  if (!sessionValue) {
    await stopProc(proc);
    await rm(dir, { recursive: true, force: true });
    throw new Error(`harness unlock missing session cookie\n${getLog()}`);
  }
  const cookie = `paprika_session=${sessionValue}`;
  const authHeaders: Record<string, string> = { Cookie: cookie };
  const mcpHeaders: Record<string, string> = { Authorization: `Bearer ${tpl.agentToken}` };
  const sessionCookie = { name: "paprika_session" as const, value: sessionValue, url };

  if (opts.seed) {
    // Drop the template's blank default workspace so seeded tests observe only the seeded workspace.
    const wsList = (await (await fetch(`${url}/api/workspaces`, { headers: authHeaders })).json()) as { workspaces: { id: string }[]; active: string };
    if (wsList.workspaces.length > 1 && wsList.active !== tpl.defaultDocId && wsList.workspaces.some((w) => w.id === tpl.defaultDocId)) {
      await fetch(`${url}/api/workspaces/${encodeURIComponent(tpl.defaultDocId)}`, { method: "DELETE", headers: authHeaders });
    }
  }

  const origin = new URL(url).origin;
  const agentTokens = new Map<string, string>([["editor:parity", tpl.agentToken]]);
  activeAuth.set(origin, { cookie, sessionValue, sessionCookie, agentToken: tpl.agentToken, agentTokens, authHeaders, mcpHeaders });

  const authedFetch = (path: string, init: RequestInit = {}) => {
    const target = path.startsWith("http") ? path : `${url}${path}`;
    const headers = new Headers(init.headers);
    if (!headers.has("Cookie") && !headers.has("Authorization")) headers.set("Cookie", cookie);
    return fetch(target, { ...init, headers });
  };
  const getJSON = async () => (await (await authedFetch("/api/document")).json()) as { doc: Document; version: number };

  return {
    url,
    dir,
    db,
    keyFile,
    proc,
    cookie,
    sessionCookie,
    agentToken: tpl.agentToken,
    authHeaders,
    mcpHeaders,
    fetch: authedFetch,
    doc: async () => (await getJSON()).doc,
    version: async () => (await getJSON()).version,
    stdioCommand: () => ({
      command: serverBin,
      args: ["mcp", "--url", `${url}/mcp`],
      env: { ...(process.env as Record<string, string>), PAPRIKA_AGENT_TOKEN: tpl.agentToken },
    }),
    log: getLog,
    stop: async () => {
      activeAuth.delete(origin);
      await stopProc(proc);
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export async function waitFor(cond: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error("timeout esperando condição");
    await new Promise((r) => setTimeout(r, 20));
  }
}
