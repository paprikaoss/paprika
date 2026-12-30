import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ExternalServer } from "../../../e2e/test/harness.js";
import { PaprikaWorld } from "../world.js";
import { pressMod } from "./editor-common.js";

type BrowserContext = Awaited<ReturnType<NonNullable<PaprikaWorld["session"]>["browser"]["newContext"]>>;
type Page = NonNullable<PaprikaWorld["session"]>["page"];

/**
 * BDD steps for team collaboration (RF-07 — qa/features/team-collaboration.feature
 * and the remote peer scenario in qa/features/author-aware-undo-history.feature).
 *
 * Exercises real `server/bin/paprika serve --team` instances wired to a lightweight
 * loopback sidecar (stdio JSON-lines protocol from `docs/en-US/team-sync.md`) via
 * `PAPRIKA_SYNC`. This validates the full real Go stack (`team.Service`,
 * `/api/team/*`, `WriteGuard`, `ErrReadOnly`, `SetAgentScope`, `ApplyRemote`,
 * HTTP 403, MCP, and browser UI) without relying on an external network or the
 * Rust `paprika-sync` binary in the CI `bdd` job.
 */

type RoleName = "admin" | "editor" | "commenter" | "viewer";

type ToolCallResult = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
};

interface PeerRecord {
  id: string;
  name: string;
  addr: { id: string; addrs: string[] };
  agentCap: string | null;
  stream?: ServerResponse;
}

interface MemberRecord {
  key: string;
  name: string;
  role: RoleName;
  addedBy: string;
  at: number;
}

interface InviteRecord {
  secretHash: string;
  role: RoleName;
  expiresAt: number;
  used: boolean;
  revoked: boolean;
}

interface DocRecord {
  id: string;
  state: Record<string, any>;
  unshared: boolean;
  envelopes: number;
}

interface TeamRecord {
  id: string;
  name: string;
  founder: string;
  members: Map<string, MemberRecord>;
  invites: InviteRecord[];
}

interface LoopbackHub {
  url: string;
  sidecarPath: string;
  dir: string;
  close(): Promise<void>;
}

interface PeerInstance {
  name: string;
  server: ExternalServer;
  localDocId: string;
  clients: Client[];
  tokens: Map<string, string>;
}

interface TeamState {
  hub?: LoopbackHub;
  peers: Map<string, PeerInstance>;
  contexts: BrowserContext[];
  sharedDocId?: string;
  lastInvite?: { link: string; expiresAt: number; role: string; team: string; fingerprint: string };
  lastInspect?: { team: string; name: string; fingerprint: string; expiresAt: number; expired: boolean };
  lastJoinFailure?: { status: number; body: string };
  lastAgentToken?: string;
  lastPeerEdit?: { nodeId: string; name: string; opacity: number; chatText: string };
  historyPeerPage?: Page;
  historyAna?: PeerInstance;
  historyBruno?: PeerInstance;
}

const VALID_ROLES = new Set<string>(["admin", "editor", "commenter", "viewer"]);
const ROLE_RANK: Record<string, number> = { viewer: 1, commenter: 2, editor: 3, admin: 4 };

// Dynamic import: avoids CJS require() of ESM/vitest modules by cucumber-js (pitfall #1).
async function harnessModule() {
  return import("../../../e2e/test/harness.js");
}

async function seededCanvasModule() {
  return import("../../../e2e/test/e2e/seededCanvas.js");
}

async function localeModule() {
  return import("../../../e2e/test/e2e/locale.js");
}

async function mcpClientClass() {
  const mod = await import("@modelcontextprotocol/sdk/client/index.js");
  return mod.Client;
}

function teamState(world: PaprikaWorld): TeamState {
  if (!world.data.team) {
    world.data.team = {
      peers: new Map(),
      contexts: [],
    } satisfies TeamState;
  }
  return world.data.team as TeamState;
}

function toolResultText(result: ToolCallResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function fingerprintOf(id: string): string {
  const up = id.toUpperCase();
  const chunks: string[] = [];
  for (let i = 0; i < Math.min(16, up.length); i += 4) {
    chunks.push(up.slice(i, i + 4));
  }
  return chunks.join(" · ");
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function safeGet(obj: Record<string, any> | null | undefined, key: unknown): any {
  if (!obj || typeof obj !== "object" || !isSafeKey(key)) return undefined;
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function safeSet(obj: Record<string, any>, key: unknown, value: any): void {
  if (!isSafeKey(key)) return;
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function safeDelete(obj: Record<string, any>, key: unknown): void {
  if (!isSafeKey(key)) return;
  if (Object.hasOwn(obj, key)) {
    delete obj[key];
  }
}

function sanitizeJsonValue(value: unknown): any {
  if (Array.isArray(value)) return value.map((item) => sanitizeJsonValue(item));
  if (value && typeof value === "object") {
    const out: Record<string, any> = Object.create(null) as Record<string, any>;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSafeKey(k)) {
        safeSet(out, k, sanitizeJsonValue(v));
      }
    }
    return out;
  }
  return value;
}

function deepClone<T>(v: T): T {
  return sanitizeJsonValue(JSON.parse(JSON.stringify(v))) as T;
}

function assertIncludesCI(haystack: string, needle: string, message: string): void {
  assert.ok(haystack.toLowerCase().includes(needle.toLowerCase()), message);
}

async function poll<T>(fn: () => Promise<T>, predicate: (value: T) => boolean, label: string, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (predicate(last)) return last;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(
    `timed out waiting for "${label}" (last value=${JSON.stringify(last)}${lastErr ? `, error=${String(lastErr)}` : ""})`,
  );
}

// ---------------------------------------------------------------- Loopback sidecar & hub

function applyChangesToDocState(state: Record<string, any>, changes: Array<Record<string, any>>) {
  if (!state.nodes || typeof state.nodes !== "object") state.nodes = Object.create(null);
  if (!Array.isArray(state.rootIds)) state.rootIds = [];
  if (!state.tokens || typeof state.tokens !== "object") state.tokens = Object.create(null);
  if (!state.modes || typeof state.modes !== "object") state.modes = Object.create(null);
  if (!state.pins || typeof state.pins !== "object") state.pins = Object.create(null);
  if (!state.replies || typeof state.replies !== "object") state.replies = Object.create(null);
  if (!state.chat || typeof state.chat !== "object") state.chat = Object.create(null);

  const removeFromParent = (id: string, parentId: string | null | undefined) => {
    if (!parentId) {
      state.rootIds = (state.rootIds as string[]).filter((x) => x !== id);
      return;
    }
    const parent = safeGet(state.nodes, parentId);
    if (parent && Array.isArray(parent.children)) {
      parent.children = (parent.children as string[]).filter((x) => x !== id);
    }
  };

  const addToParent = (id: string, parentId: string | null | undefined) => {
    if (!parentId) {
      if (!(state.rootIds as string[]).includes(id)) (state.rootIds as string[]).push(id);
      return;
    }
    const parent = safeGet(state.nodes, parentId);
    if (parent) {
      if (!Array.isArray(parent.children)) parent.children = [];
      if (!(parent.children as string[]).includes(id)) (parent.children as string[]).push(id);
    }
  };

  for (const ch of changes) {
    switch (ch.k) {
      case "create": {
        const id = String(ch.id ?? "");
        if (!isSafeKey(id)) break;
        const parentId = ch.parent == null ? null : String(ch.parent);
        if (parentId !== null && !isSafeKey(parentId)) break;
        const fields = (ch.fields ?? {}) as Record<string, any>;
        const nodeObj: Record<string, any> = Object.create(null);
        for (const [k, v] of Object.entries(fields)) {
          if (isSafeKey(k)) safeSet(nodeObj, k, deepClone(v));
        }
        safeSet(nodeObj, "id", id);
        safeSet(nodeObj, "parentId", parentId);
        safeSet(state.nodes, id, nodeObj);
        addToParent(id, parentId);
        break;
      }
      case "move": {
        const id = String(ch.id ?? "");
        const node = safeGet(state.nodes, id);
        if (!node) break;
        const nextParent = ch.parent == null ? null : String(ch.parent);
        if (nextParent !== null && !isSafeKey(nextParent)) break;
        removeFromParent(id, node.parentId);
        safeSet(node, "parentId", nextParent);
        addToParent(id, nextParent);
        break;
      }
      case "set": {
        const id = String(ch.id ?? "");
        const node = safeGet(state.nodes, id);
        if (!node) break;
        const fields = (ch.fields ?? {}) as Record<string, any>;
        for (const [k, v] of Object.entries(fields)) {
          if (!isSafeKey(k)) continue;
          if (v === null) safeDelete(node, k);
          else safeSet(node, k, deepClone(v));
        }
        break;
      }
      case "order": {
        const children = Array.isArray(ch.children) ? ch.children.filter((x: unknown): x is string => isSafeKey(x)) : [];
        if (!ch.parent) {
          state.rootIds = children;
        } else {
          const parent = safeGet(state.nodes, String(ch.parent));
          if (parent) safeSet(parent, "children", children);
        }
        break;
      }
      case "delete": {
        const id = String(ch.id ?? "");
        const node = safeGet(state.nodes, id);
        if (node) removeFromParent(id, node.parentId);
        safeDelete(state.nodes, id);
        break;
      }
      case "tokens": {
        const mode = typeof ch.mode === "string" ? ch.mode : "";
        let target: Record<string, any>;
        if (mode) {
          if (!isSafeKey(mode)) break;
          let existingMode = safeGet(state.modes, mode);
          if (!existingMode || typeof existingMode !== "object") {
            existingMode = Object.create(null);
            safeSet(state.modes, mode, existingMode);
          }
          target = existingMode;
        } else {
          target = state.tokens;
        }
        for (const [k, v] of Object.entries((ch.set ?? {}) as Record<string, any>)) {
          if (!isSafeKey(k)) continue;
          if (v === null) safeDelete(target, k);
          else safeSet(target, k, deepClone(v));
        }
        break;
      }
      case "name": {
        if (typeof ch.value === "string") state.name = ch.value;
        break;
      }
      case "meta": {
        if (!isSafeKey(ch.key)) break;
        if (!state.meta || typeof state.meta !== "object") state.meta = Object.create(null);
        if (ch.value === null) safeDelete(state.meta, ch.key);
        else safeSet(state.meta, ch.key, deepClone(ch.value));
        break;
      }
      case "pin": {
        if (!isSafeKey(ch.id)) break;
        if (ch.value === null) safeDelete(state.pins, ch.id);
        else safeSet(state.pins, ch.id, deepClone(ch.value));
        break;
      }
      case "reply": {
        if (!isSafeKey(ch.id)) break;
        if (ch.value === null) safeDelete(state.replies, ch.id);
        else safeSet(state.replies, ch.id, deepClone(ch.value));
        break;
      }
      case "chat": {
        if (!isSafeKey(ch.id)) break;
        if (ch.value === null) safeDelete(state.chat, ch.id);
        else safeSet(state.chat, ch.id, deepClone(ch.value));
        break;
      }
      default:
        break;
    }
  }
}

function buildSidecarStubScript(): string {
  return `#!${process.execPath}
const http = require("node:http");
const readline = require("node:readline");
const crypto = require("node:crypto");

const hubUrl = process.env.PAPRIKA_BDD_TEAM_HUB;
if (!hubUrl) {
  process.stderr.write("PAPRIKA_BDD_TEAM_HUB missing\\n");
  process.exit(2);
}

const args = process.argv.slice(2);
let name = "peer";
let keyStdin = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--name" && i + 1 < args.length) name = args[++i];
  else if (args[i] === "--key-stdin") keyStdin = true;
}

function postJson(path, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, hubUrl);
    const data = Buffer.from(JSON.stringify(body), "utf8");
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: "POST",
        headers: { "content-type": "application/json", "content-length": data.length },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

let eventReq = null;
function shutdown() {
  try { eventReq && eventReq.destroy(); } catch {}
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

(async () => {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const iter = rl[Symbol.asyncIterator]();

  let id = crypto.randomBytes(32).toString("hex");
  if (keyStdin) {
    const first = await iter.next();
    if (first.done) shutdown();
    const parsed = JSON.parse(first.value);
    if (parsed && typeof parsed.key === "string" && parsed.key.length > 0) {
      id = crypto.createHash("sha256").update(parsed.key).digest("hex");
    }
  }

  const reg = await postJson("/register", { id, name });
  const u = new URL("/events?id=" + encodeURIComponent(id), hubUrl);
  await new Promise((resolve, reject) => {
    eventReq = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: "GET" },
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          buf += chunk;
          let idx;
          while ((idx = buf.indexOf("\\n")) !== -1) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (line) process.stdout.write(line + "\\n");
          }
        });
        resolve();
      },
    );
    eventReq.on("error", (err) => reject(err));
    eventReq.end();
  });

  emit({ t: "ready", id, addr: reg.addr });

  while (true) {
    const next = await iter.next();
    if (next.done) break;
    const raw = next.value.trim();
    if (!raw) continue;
    let cmd;
    try {
      cmd = JSON.parse(raw);
    } catch (err) {
      emit({ t: "reply", id: null, ok: false, error: "invalid JSON: " + err.message });
      continue;
    }
    try {
      const reply = await postJson("/cmd?id=" + encodeURIComponent(id), cmd);
      emit(reply);
    } catch (err) {
      emit({ t: "reply", id: cmd.id ?? null, ok: false, error: String(err && err.message ? err.message : err) });
    }
  }
  shutdown();
})().catch((err) => {
  process.stderr.write("loopback sidecar error: " + (err && err.stack ? err.stack : String(err)) + "\\n");
  process.exit(1);
});
`;
}

async function readReqJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

async function createLoopbackHub(): Promise<LoopbackHub> {
  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-team-"));
  const sidecarPath = join(dir, "paprika-sync-bdd");
  writeFileSync(sidecarPath, buildSidecarStubScript(), { mode: 0o755 });
  chmodSync(sidecarPath, 0o755);

  const peers = new Map<string, PeerRecord>();
  const docs = new Map<string, DocRecord>();
  let team: TeamRecord | null = null;
  let seqCounter = 0;

  const pushEvent = (peer: PeerRecord, ev: Record<string, any>) => {
    if (peer.stream && !peer.stream.writableEnded && !peer.stream.destroyed) {
      peer.stream.write(`${JSON.stringify(ev)}\n`);
    }
  };

  const buildStatusFor = (me: PeerRecord) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const activeDocs = [...docs.values()]
      .filter((d) => !d.unshared)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((d) => ({ id: d.id, envelopes: d.envelopes, authors: 1 }));

    let teamPayload: Record<string, any> | null = null;
    if (team && team.members.has(me.id)) {
      const myMember = team.members.get(me.id)!;
      const isAdmin = myMember.role === "admin";
      const members = [...team.members.values()].map((m) => ({
        key: m.key,
        name: m.name,
        fingerprint: fingerprintOf(m.key),
        addedBy: m.addedBy,
        at: m.at,
        founder: m.key === team!.founder,
        role: m.role,
        you: m.key === me.id,
        agents: [],
        rotated: false,
      }));
      const activeInvites = team.invites
        .filter((inv) => !inv.revoked && !inv.used && inv.expiresAt >= nowSec)
        .map((inv) => ({ expires: inv.expiresAt }));
      teamPayload = {
        id: team.id,
        name: team.name,
        members,
        removed: [],
        invites: activeInvites,
        member: true,
        role: myMember.role,
        canRemove: isAdmin,
        canInvite: isAdmin,
        canChangeRoles: isAdmin,
        agentCap: me.agentCap,
      };
    }

    const otherPeers = [...peers.values()]
      .filter((p) => p.id !== me.id && team?.members.has(p.id) && team?.members.has(me.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        state: "direct",
        rttMs: 1,
        connectedFor: 1,
        app: "2.2.0",
        format: "paprika/1",
      }));

    return {
      id: me.id,
      name: me.name,
      fingerprint: fingerprintOf(me.id),
      app: "2.2.0",
      format: "paprika/1",
      teamFormat: "paprika-team/2",
      team: teamPayload,
      peers: otherPeers,
      docs: teamPayload ? activeDocs : [],
      rejected: 0,
      lastRejected: null,
    };
  };

  const broadcastStatus = (targets?: Iterable<PeerRecord>) => {
    for (const p of targets ?? peers.values()) {
      pushEvent(p, { t: "status", status: buildStatusFor(p) });
    }
  };

  type CommandOutcome = { ok: true; result: any } | { ok: false; error: string };
  const ok = (result: any): CommandOutcome => ({ ok: true, result });
  const fail = (error: string): CommandOutcome => ({ ok: false, error });

  const parseInviteLink = (
    raw: string,
  ):
    | { ok: true; value: { teamId: string; name: string; addr: { id: string; addrs: string[] }; secret: string; expiresAt: number } }
    | { ok: false; error: string } => {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed.startsWith("paprika://join/")) return { ok: false, error: "invalid invite link" };
    let u: URL;
    try {
      u = new URL(trimmed);
    } catch {
      return { ok: false, error: "invalid invite link" };
    }
    const teamId = u.pathname.replace(/^\/+/, "") || u.hostname;
    const name = u.searchParams.get("n") ?? "";
    const addrB64 = u.searchParams.get("a") ?? "";
    const secret = u.searchParams.get("s") ?? "";
    const expiresAt = Number(u.searchParams.get("e") ?? "0");
    if (!teamId || !addrB64 || !secret || !Number.isFinite(expiresAt) || expiresAt <= 0) {
      return { ok: false, error: "incomplete invite link" };
    }
    let addr: { id: string; addrs: string[] };
    try {
      addr = JSON.parse(Buffer.from(addrB64, "base64url").toString("utf8")) as { id: string; addrs: string[] };
    } catch {
      return { ok: false, error: "invalid invite link" };
    }
    return { ok: true, value: { teamId, name, addr, secret, expiresAt } };
  };

  const handleCommand = (peer: PeerRecord, cmd: Record<string, any>): CommandOutcome => {
    const nowSec = Math.floor(Date.now() / 1000);
    switch (cmd.t) {
      case "status":
        return ok(buildStatusFor(peer));
      case "addr":
        return ok(peer.addr);
      case "presence":
        return ok(null);
      case "docs":
        if (!team || !team.members.has(peer.id)) return ok([]);
        return ok([...docs.values()].filter((d) => !d.unshared).map((d) => d.id));
      case "state": {
        const docId = String(cmd.doc ?? "");
        const rec = docs.get(docId);
        if (!rec || rec.unshared) return fail(`workspace ${docId} is not shared`);
        return ok(deepClone(rec.state));
      }
      case "team.create": {
        const name = String(cmd.name ?? "").trim();
        if (!name) return fail("team name is required");
        if (team && team.members.has(peer.id)) return fail(`this instance is already in the team ${team.name}`);
        const teamId = randomBytes(16).toString("hex");
        team = {
          id: teamId,
          name,
          founder: peer.id,
          members: new Map([
            [peer.id, { key: peer.id, name: peer.name, role: "admin", addedBy: peer.id, at: nowSec }],
          ]),
          invites: [],
        };
        broadcastStatus([peer]);
        return ok({ team: team.id, name: team.name });
      }
      case "invite.create": {
        if (!team || !team.members.has(peer.id)) return fail("create or join a team first");
        if (team.members.get(peer.id)!.role !== "admin") return fail("only an admin invites");
        const ttlSecs = Number(cmd.ttlSecs ?? 3600);
        const role = String(cmd.role ?? "editor");
        if (!VALID_ROLES.has(role)) return fail(`unknown role ${role}`);
        if (role === "admin") {
          return fail("an invite cannot make an admin: invite as editor, then change the role");
        }
        const secret = randomBytes(16).toString("hex");
        const expiresAt = nowSec + ttlSecs;
        team.invites.push({
          secretHash: sha256Hex(secret),
          role: role as RoleName,
          expiresAt,
          used: false,
          revoked: false,
        });
        const addrEnc = Buffer.from(JSON.stringify(peer.addr), "utf8").toString("base64url");
        const link = `paprika://join/${team.id}?n=${encodeURIComponent(team.name)}&a=${addrEnc}&s=${secret}&e=${expiresAt}`;
        broadcastStatus([peer]);
        return ok({
          link,
          expiresAt,
          team: team.id,
          fingerprint: fingerprintOf(team.id),
          role,
        });
      }
      case "invite.revoke": {
        if (!team || !team.members.has(peer.id)) return fail("create or join a team first");
        if (team.members.get(peer.id)!.role !== "admin") return fail("only an admin revokes invites");
        let revoked = 0;
        for (const inv of team.invites) {
          if (!inv.revoked && !inv.used) {
            inv.revoked = true;
            revoked++;
          }
        }
        broadcastStatus([peer]);
        return ok({ revoked });
      }
      case "invite.inspect": {
        const parsedRes = parseInviteLink(String(cmd.link ?? ""));
        if (!parsedRes.ok) return parsedRes;
        const parsed = parsedRes.value;
        return ok({
          team: parsed.teamId,
          name: parsed.name,
          inviter: parsed.addr.id,
          inviterFingerprint: fingerprintOf(parsed.addr.id),
          fingerprint: fingerprintOf(parsed.teamId),
          expiresAt: parsed.expiresAt,
          expired: parsed.expiresAt < nowSec,
        });
      }
      case "join": {
        const parsedRes = parseInviteLink(String(cmd.link ?? ""));
        if (!parsedRes.ok) return parsedRes;
        const parsed = parsedRes.value;
        if (!team || team.id !== parsed.teamId) return fail("team not found");
        const hash = sha256Hex(parsed.secret);
        const inv = team.invites.find((i) => i.secretHash === hash);
        if (!inv) return fail("unknown invite");
        if (inv.revoked) return fail("invite revoked");
        if (inv.used) return fail("invite already used");
        if (inv.expiresAt < nowSec) return fail("invite expired");
        inv.used = true;
        team.members.set(peer.id, {
          key: peer.id,
          name: peer.name,
          role: inv.role,
          addedBy: parsed.addr.id,
          at: nowSec,
        });
        broadcastStatus();
        for (const d of docs.values()) {
          if (!d.unshared) {
            pushEvent(peer, {
              t: "remote",
              doc: d.id,
              state: deepClone(d.state),
              by: [peers.get(team.founder)?.name ?? "admin"],
            });
          }
        }
        return ok({ team: team.id, name: team.name, role: inv.role });
      }
      case "share": {
        const docId = String(cmd.doc ?? "");
        if (!docId) return fail("doc is required");
        if (team) {
          const m = team.members.get(peer.id);
          if (!m) return fail("only a team member can share workspaces");
          if (ROLE_RANK[m.role]! < ROLE_RANK.editor!) return fail("only an editor or admin can share workspaces");
        }
        const existing = docs.get(docId);
        if (existing && !existing.unshared) return fail(`workspace ${docId} is already shared`);
        const state = deepClone(cmd.state ?? {});
        docs.set(docId, { id: docId, state, unshared: false, envelopes: 1 });
        broadcastStatus();
        for (const other of peers.values()) {
          if (other.id !== peer.id && team?.members.has(other.id)) {
            pushEvent(other, { t: "remote", doc: docId, state: deepClone(state), by: [peer.name] });
          }
        }
        return ok({ doc: docId, reshared: Boolean(existing) });
      }
      case "unshare": {
        const docId = String(cmd.doc ?? "");
        const rec = docs.get(docId);
        if (!rec || rec.unshared) return fail(`workspace ${docId} is not shared`);
        rec.unshared = true;
        broadcastStatus();
        return ok({ doc: docId, shared: false });
      }
      case "agents.cap": {
        const rawRole = typeof cmd.role === "string" ? cmd.role.trim() : "";
        if (rawRole === "") {
          peer.agentCap = null;
        } else {
          if (!VALID_ROLES.has(rawRole) || rawRole === "admin") {
            return fail("an agent can be capped at editor, commenter or viewer");
          }
          peer.agentCap = rawRole;
        }
        broadcastStatus([peer]);
        return ok({ agentCap: peer.agentCap });
      }
      case "member.role": {
        if (!team || !team.members.has(peer.id)) return fail("create or join a team first");
        if (team.members.get(peer.id)!.role !== "admin") return fail("only an admin changes roles");
        const key = String(cmd.key ?? "");
        const role = String(cmd.role ?? "");
        if (!VALID_ROLES.has(role)) return fail(`unknown role ${role}`);
        const target = team.members.get(key);
        if (!target) return fail("member not found");
        target.role = role as RoleName;
        broadcastStatus();
        return ok({ key, role });
      }
      case "local": {
        const docId = String(cmd.doc ?? "");
        const rec = docs.get(docId);
        if (!rec || rec.unshared) return ok({ shared: false });
        const changes = Array.isArray(cmd.changes) ? (cmd.changes as Array<Record<string, any>>) : [];
        applyChangesToDocState(rec.state, changes);
        rec.envelopes++;
        seqCounter++;
        for (const other of peers.values()) {
          if (other.id !== peer.id && team?.members.has(other.id)) {
            pushEvent(other, { t: "remote", doc: docId, state: deepClone(rec.state), by: [peer.name] });
          }
        }
        return ok({ shared: true, seq: seqCounter });
      }
      default:
        return fail(`unknown command ${String(cmd.t)}`);
    }
  };

  const server: Server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "POST" && u.pathname === "/register") {
        const body = await readReqJson(req);
        const id = String(body.id);
        const name = String(body.name || "peer");
        const addr = { id, addrs: ["127.0.0.1:0"] };
        peers.set(id, { id, name, addr, agentCap: null });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ addr }));
        return;
      }
      if (req.method === "GET" && u.pathname === "/events") {
        const id = u.searchParams.get("id") ?? "";
        const peer = peers.get(id);
        if (!peer) {
          res.writeHead(404);
          res.end();
          return;
        }
        peer.stream = res;
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
        res.write("\n");
        req.on("close", () => {
          if (peer.stream === res) peer.stream = undefined;
        });
        return;
      }
      if (req.method === "POST" && u.pathname === "/cmd") {
        const id = u.searchParams.get("id") ?? "";
        const peer = peers.get(id);
        const cmd = await readReqJson(req);
        if (!peer) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ t: "reply", id: cmd.id ?? null, ok: false, error: "peer not registered" }));
          return;
        }
        try {
          const outcome = handleCommand(peer, cmd);
          res.writeHead(200, { "content-type": "application/json" });
          if (outcome.ok) {
            res.end(JSON.stringify({ t: "reply", id: cmd.id ?? null, ok: true, result: outcome.result }));
          } else {
            res.end(JSON.stringify({ t: "reply", id: cmd.id ?? null, ok: false, error: outcome.error }));
          }
        } catch (err) {
          console.error("[bdd-team-hub] unexpected command error:", err);
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ t: "reply", id: cmd.id ?? null, ok: false, error: "internal_error" }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (err) {
      console.error("[bdd-team-hub] request handler error:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: "internal_error" }));
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object", "loopback hub did not return a port");
  const url = `http://127.0.0.1:${address.port}`;

  return {
    url,
    sidecarPath,
    dir,
    async close() {
      for (const peer of peers.values()) {
        try {
          peer.stream?.end();
        } catch {
          // best effort
        }
      }
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------------- Instance & MCP helpers

async function ensureHub(world: PaprikaWorld): Promise<LoopbackHub> {
  const state = teamState(world);
  if (!state.hub) state.hub = await createLoopbackHub();
  return state.hub;
}

async function startTeamPeer(world: PaprikaWorld, name: string, seedFixture?: string): Promise<PeerInstance> {
  const state = teamState(world);
  const existing = state.peers.get(name);
  if (existing) return existing;

  const hub = await ensureHub(world);
  const { startServer } = await harnessModule();
  const { repoRoot, webDist } = await seededCanvasModule();

  const seed = seedFixture ? join(repoRoot, "packages/e2e/fixtures", `${seedFixture}.paprika.json`) : undefined;
  const server = await startServer({
    seed,
    webRoot: webDist,
    env: {
      PAPRIKA_SYNC: hub.sidecarPath,
      PAPRIKA_BDD_TEAM_HUB: hub.url,
    },
    args: ["--team", "--team-name", name, "--team-no-relay", "--team-bind", "127.0.0.1:0"],
  });

  // Wait for the sidecar to connect and `/api/team` to respond 200 JSON.
  await poll(
    async () => {
      const r = await server.fetch("/api/team");
      return r.status;
    },
    (status) => status === 200,
    `${name}: GET /api/team 200`,
  );

  const wsRes = await server.fetch("/api/workspaces");
  assert.equal(wsRes.status, 200, `${name}: GET /api/workspaces failed (${wsRes.status})`);
  const wsBody = (await wsRes.json()) as { active: string };
  assert.ok(wsBody.active, `${name}: active workspace missing`);

  const peer: PeerInstance = {
    name,
    server,
    localDocId: wsBody.active,
    clients: [],
    tokens: new Map(),
  };
  state.peers.set(name, peer);
  return peer;
}

function requirePeer(world: PaprikaWorld, name: string): PeerInstance {
  const peer = teamState(world).peers.get(name);
  assert.ok(peer, `team instance "${name}" was not started`);
  return peer;
}

async function getTeamStatus(peer: PeerInstance): Promise<any> {
  const res = await peer.server.fetch("/api/team");
  assert.equal(res.status, 200, `${peer.name}: GET /api/team returned ${res.status}`);
  return res.json();
}

async function createAndConnectAgent(
  peer: PeerInstance,
  tokenName: string,
  scope: "viewer" | "commenter" | "editor",
): Promise<{ token: string; client: Client }> {
  const { mcpTransport } = await harnessModule();
  const Client = await mcpClientClass();

  const res = await peer.server.fetch("/api/auth/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: tokenName, scope }),
  });
  if (res.status !== 201) {
    assert.fail(`${peer.name}: creating token ${tokenName} (${scope}) failed: ${res.status} ${await res.text()}`);
  }
  const { token } = (await res.json()) as { token: string };
  assert.ok(token.startsWith("ppk_"), `unexpected token: ${token.slice(0, 8)}`);
  peer.tokens.set(tokenName, token);

  const client = new Client({ name: tokenName, version: "0" });
  await client.connect(mcpTransport(peer.server.url, { Authorization: `Bearer ${token}` }));
  peer.clients.push(client);
  return { token, client };
}

async function openWorkspace(peer: PeerInstance, docId: string) {
  const res = await peer.server.fetch(`/api/workspaces/${encodeURIComponent(docId)}/open`, { method: "POST" });
  if (res.status !== 200) {
    assert.fail(`${peer.name}: opening workspace ${docId} failed: ${res.status} ${await res.text()}`);
  }
  // Wait for the syncer's async open reconcile to settle the document version before testing writes.
  let stable = await peer.server.version();
  let sameTicks = 0;
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline && sameTicks < 3) {
    await new Promise((r) => setTimeout(r, 40));
    const cur = await peer.server.version();
    if (cur === stable) sameTicks++;
    else {
      stable = cur;
      sameTicks = 0;
    }
  }
}

async function postRectOp(peer: PeerInstance, actor = "user", label = "bdd test") {
  return peer.server.fetch("/api/ops", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      actor,
      label,
      ops: [{ op: "create", node: { type: "rect", name: `Block ${actor}`, x: 24, y: 24, width: 90, height: 48 } }],
    }),
  });
}

// ---------------------------------------------------------------- Steps: Scenario 1

Given("{string} started Paprika in team mode with workspace {string}", async function (this: PaprikaWorld, name: string, fixture: string) {
  await startTeamPeer(this, name, fixture);
});

When("{string} creates team {string} and shares the active workspace", async function (this: PaprikaWorld, name: string, teamName: string) {
  const state = teamState(this);
  const peer = requirePeer(this, name);

  const createRes = await peer.server.fetch("/api/team", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: teamName }),
  });
  if (createRes.status !== 200) {
    assert.fail(`${name}: creating team failed (${createRes.status}): ${await createRes.text()}`);
  }

  const shareRes = await peer.server.fetch("/api/team/share", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ doc: peer.localDocId }),
  });
  if (shareRes.status !== 200) {
    assert.fail(`${name}: sharing workspace failed (${shareRes.status}): ${await shareRes.text()}`);
  }
  state.sharedDocId = peer.localDocId;

  await poll(
    () => getTeamStatus(peer),
    (st) => st.team?.name === teamName && Array.isArray(st.docs) && st.docs.some((d: { id: string }) => d.id === peer.localDocId),
    `${name}: status with team ${teamName} and shared doc`,
  );
});

When(
  "{string} issues an invite with role {string} and TTL of {int} seconds",
  async function (this: PaprikaWorld, name: string, role: string, ttlSecs: number) {
    const state = teamState(this);
    const peer = requirePeer(this, name);

    // Invites with the admin role must never be permitted by business rules.
    const adminRes = await peer.server.fetch("/api/team/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ttlSecs, role: "admin" }),
    });
    assert.equal(adminRes.status, 400, `invite with role=admin should be rejected with 400, got ${adminRes.status}`);

    const res = await peer.server.fetch("/api/team/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ttlSecs, role }),
    });
    if (res.status !== 200) {
      assert.fail(`${name}: issuing invite failed (${res.status}): ${await res.text()}`);
    }
    state.lastInvite = (await res.json()) as NonNullable<TeamState["lastInvite"]>;
  },
);

Then(
  /^the invite link follows the paprika:\/\/join format with role "([^"]+)" and a future expiration$/,
  async function (this: PaprikaWorld, expectedRole: string) {
    const inv = teamState(this).lastInvite;
    assert.ok(inv, "no invite was issued");
    assert.match(inv.link, /^paprika:\/\/join\/[0-9a-f]+\?n=[^&]+&a=[^&]+&s=[^&]+&e=\d+$/, `invalid invite link format: ${inv.link}`);
    assert.equal(inv.role, expectedRole, `invite role mismatch: ${inv.role}`);
    assert.ok(inv.expiresAt > Math.floor(Date.now() / 1000), `expiration should be in the future: ${inv.expiresAt}`);
    assert.ok(inv.fingerprint.length > 0, "team fingerprint missing from invite");
  },
);

When("{string} inspects the invite issued by {string}", async function (this: PaprikaWorld, inviteeName: string, _inviterName: string) {
  const state = teamState(this);
  assert.ok(state.lastInvite, "no issued invite to inspect");
  const invitee = await startTeamPeer(this, inviteeName);

  const res = await invitee.server.fetch("/api/team/invites/inspect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ link: state.lastInvite.link }),
  });
  if (res.status !== 200) {
    assert.fail(`${inviteeName}: inspect failed (${res.status}): ${await res.text()}`);
  }
  state.lastInspect = (await res.json()) as NonNullable<TeamState["lastInspect"]>;
});

Then("the invite preview shows team {string} as valid", async function (this: PaprikaWorld, expectedTeam: string) {
  const preview = teamState(this).lastInspect;
  assert.ok(preview, "no invite preview recorded");
  assert.equal(preview.name, expectedTeam);
  assert.equal(preview.expired, false, "newly issued invite should not be expired");
  assert.ok(preview.fingerprint.length > 0, "invite preview should include fingerprint");
});

When("{string} revokes all active team invites", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);
  const res = await peer.server.fetch("/api/team/invites", { method: "DELETE" });
  if (res.status !== 200) {
    assert.fail(`${name}: revoking invites failed (${res.status}): ${await res.text()}`);
  }
  const body = (await res.json()) as { revoked: number };
  assert.ok(body.revoked >= 1, `expected at least 1 revoked invite, got ${body.revoked}`);

  const st = await getTeamStatus(peer);
  assert.deepEqual(st.team?.invites, [], "active invite list should be empty after revocation");
});

When("{string} tries to join the team with the revoked invite", async function (this: PaprikaWorld, name: string) {
  const state = teamState(this);
  assert.ok(state.lastInvite, "invite missing");
  const peer = await startTeamPeer(this, name);

  const res = await peer.server.fetch("/api/team/join", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ link: state.lastInvite.link }),
  });
  state.lastJoinFailure = { status: res.status, body: await res.text() };
});

Then("joining the team is rejected reporting a revoked invite", async function (this: PaprikaWorld) {
  const state = teamState(this);
  assert.ok(state.lastJoinFailure, "join attempt not recorded");
  assert.equal(state.lastJoinFailure.status, 400, `expected 400 when using a revoked invite, got ${state.lastJoinFailure.status}`);
  assert.match(state.lastJoinFailure.body, /revoked/i, `error message does not mention revocation: ${state.lastJoinFailure.body}`);

  const bruno = requirePeer(this, "Bruno");
  const st = await getTeamStatus(bruno);
  assert.equal(st.team, null, "instance with a revoked invite must not have joined the team");
});

// ---------------------------------------------------------------- Steps: Shared setup + Roles (Scenarios 2, 3, 5)

Given(
  "{string} shared workspace {string} in team {string} with {string} as {string}",
  async function (this: PaprikaWorld, ownerName: string, fixture: string, teamName: string, memberName: string, role: string) {
    const state = teamState(this);
    const owner = await startTeamPeer(this, ownerName, fixture);
    const member = await startTeamPeer(this, memberName);

    const createRes = await owner.server.fetch("/api/team", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: teamName }),
    });
    assert.equal(createRes.status, 200, `${ownerName}: POST /api/team failed (${createRes.status})`);

    const shareRes = await owner.server.fetch("/api/team/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ doc: owner.localDocId }),
    });
    assert.equal(shareRes.status, 200, `${ownerName}: POST /api/team/share failed (${shareRes.status})`);
    state.sharedDocId = owner.localDocId;

    const invRes = await owner.server.fetch("/api/team/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ttlSecs: 900, role }),
    });
    assert.equal(invRes.status, 200, `${ownerName}: POST /api/team/invites failed (${invRes.status})`);
    const inv = (await invRes.json()) as { link: string };

    const joinRes = await member.server.fetch("/api/team/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ link: inv.link }),
    });
    if (joinRes.status !== 200) {
      assert.fail(`${memberName}: POST /api/team/join failed (${joinRes.status}): ${await joinRes.text()}`);
    }

    // Wait for the shared workspace to arrive and the role to reflect in the member's status.
    await poll(
      () => getTeamStatus(member),
      (st) => st.team?.role === role && Array.isArray(st.docs) && st.docs.some((d: { id: string }) => d.id === owner.localDocId),
      `${memberName}: status with role ${role} and doc ${owner.localDocId}`,
    );
    await poll(
      async () => {
        const r = await member.server.fetch("/api/workspaces");
        return (await r.json()) as { workspaces: Array<{ id: string }> };
      },
      (ws) => ws.workspaces.some((w) => w.id === owner.localDocId),
      `${memberName}: shared workspace materialized`,
    );
  },
);

When("{string} opens the shared team workspace", async function (this: PaprikaWorld, name: string) {
  const state = teamState(this);
  assert.ok(state.sharedDocId, "no shared workspace recorded");
  const peer = requirePeer(this, name);
  await openWorkspace(peer, state.sharedDocId);
});

Then(
  "HTTP canvas writes for {string} are rejected with {int} citing {string}",
  async function (this: PaprikaWorld, name: string, expectedStatus: number, expectedRole: string) {
    const peer = requirePeer(this, name);
    const versionBefore = await peer.server.version();

    const opsRes = await postRectOp(peer, "user", "blocked write");
    const opsText = await opsRes.text();
    assert.equal(opsRes.status, expectedStatus, `POST /api/ops should return ${expectedStatus}, got ${opsRes.status}: ${opsText}`);
    assertIncludesCI(opsText, expectedRole, `/api/ops error does not cite "${expectedRole}": ${opsText}`);

    const renameRes = await peer.server.fetch(`/api/workspaces/${encodeURIComponent(teamState(this).sharedDocId!)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Blocked Rename" }),
    });
    const renameText = await renameRes.text();
    assert.equal(renameRes.status, expectedStatus, `PATCH workspace should return ${expectedStatus}, got ${renameRes.status}`);
    assertIncludesCI(renameText, expectedRole, `rename error does not cite "${expectedRole}": ${renameText}`);

    assert.equal(await peer.server.version(), versionBefore, "shared document version must not change after rejection");
  },
);

Then(
  "creating a pin and sending chat over HTTP for {string} are also rejected with {int} citing {string}",
  async function (this: PaprikaWorld, name: string, expectedStatus: number, expectedRole: string) {
    const peer = requirePeer(this, name);

    const pinRes = await peer.server.fetch("/api/pins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        nodeId: "login",
        region: { x: 10, y: 10, width: 32, height: 32 },
        text: "Pin blocked for viewer",
      }),
    });
    const pinText = await pinRes.text();
    assert.equal(pinRes.status, expectedStatus, `POST /api/pins should return ${expectedStatus}, got ${pinRes.status}: ${pinText}`);
    assertIncludesCI(pinText, expectedRole, `/api/pins error does not cite "${expectedRole}": ${pinText}`);

    const chatRes = await peer.server.fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Chat blocked for viewer" }),
    });
    const chatText = await chatRes.text();
    assert.equal(chatRes.status, expectedStatus, `POST /api/chat should return ${expectedStatus}, got ${chatRes.status}: ${chatText}`);
    assertIncludesCI(chatText, expectedRole, `/api/chat error does not cite "${expectedRole}": ${chatText}`);
  },
);

Then(
  "an {string} MCP agent connected to {string} can read the outline but has create_nodes rejected citing {string}",
  async function (this: PaprikaWorld, scope: string, name: string, expectedRole: string) {
    const peer = requirePeer(this, name);
    assert.ok(scope === "viewer" || scope === "commenter" || scope === "editor", `invalid scope: ${scope}`);
    const { client } = await createAndConnectAgent(peer, `bdd-${scope}-agent`, scope);

    const outline = (await client.callTool({ name: "get_document_outline", arguments: {} })) as ToolCallResult;
    assert.notEqual(outline.isError, true, `get_document_outline failed: ${toolResultText(outline)}`);
    assert.match(toolResultText(outline), /Demo Paprika/, "outline should show the shared workspace");

    const write = (await client.callTool({
      name: "create_nodes",
      arguments: { nodes: [{ type: "rect", name: "Blocked MCP", x: 12, y: 12, width: 60, height: 40 }] },
    })) as ToolCallResult;
    assert.equal(write.isError, true, `create_nodes should be rejected for role ${expectedRole}`);
    assertIncludesCI(
      toolResultText(write),
      expectedRole,
      `MCP error does not cite "${expectedRole}": ${toolResultText(write)}`,
    );
  },
);

When("{string} opens their unshared local workspace", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);
  assert.notEqual(peer.localDocId, teamState(this).sharedDocId, "local workspace cannot share the same id as the shared workspace");
  await openWorkspace(peer, peer.localDocId);
});

Then("{string} can edit the local workspace via HTTP and via the MCP agent", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);

  const opsRes = await postRectOp(peer, "user", "allowed local edit");
  assert.equal(opsRes.status, 200, `HTTP write on local workspace should return 200, got ${opsRes.status}: ${await opsRes.text()}`);

  const client = peer.clients[peer.clients.length - 1] ?? (await createAndConnectAgent(peer, "local-editor-agent", "editor")).client;
  const write = (await client.callTool({
    name: "create_nodes",
    arguments: { nodes: [{ type: "rect", name: "Local MCP Block", x: 40, y: 40, width: 80, height: 40 }] },
  })) as ToolCallResult;
  assert.notEqual(write.isError, true, `create_nodes on unshared local workspace failed: ${toolResultText(write)}`);
});

// ---------------------------------------------------------------- Steps: Scenario 3 (commenter)

Then("{string} can create a pin and send a chat message via HTTP and MCP", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);

  const pinRes = await peer.server.fetch("/api/pins", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      nodeId: "login",
      region: { x: 14, y: 14, width: 36, height: 36 },
      text: "HTTP comment from commenter",
    }),
  });
  if (pinRes.status !== 201) {
    assert.fail(`POST /api/pins for commenter failed (${pinRes.status}): ${await pinRes.text()}`);
  }
  const { pin } = (await pinRes.json()) as { pin: { id: string } };
  assert.ok(pin?.id, "created pin missing id");

  const chatRes = await peer.server.fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "HTTP message from commenter" }),
  });
  if (chatRes.status !== 201) {
    assert.fail(`POST /api/chat for commenter failed (${chatRes.status}): ${await chatRes.text()}`);
  }

  const { client } = await createAndConnectAgent(peer, "commenter-check-agent", "editor");
  const mcpChat = (await client.callTool({
    name: "post_chat",
    arguments: { text: "MCP message on commenter account" },
  })) as ToolCallResult;
  assert.notEqual(mcpChat.isError, true, `MCP post_chat failed for commenter: ${toolResultText(mcpChat)}`);

  const mcpPin = (await client.callTool({
    name: "act_on_pin",
    arguments: { action: "reply", id: pin.id, text: "MCP reply on commenter account" },
  })) as ToolCallResult;
  assert.notEqual(mcpPin.isError, true, `act_on_pin reply failed for commenter: ${toolResultText(mcpPin)}`);
});

Then(
  "HTTP canvas writes and workspace rename for {string} are rejected with {int} citing {string}",
  async function (this: PaprikaWorld, name: string, expectedStatus: number, expectedRole: string) {
    const peer = requirePeer(this, name);
    const versionBefore = await peer.server.version();

    const opsRes = await postRectOp(peer, "user", "blocked canvas");
    const opsText = await opsRes.text();
    assert.equal(opsRes.status, expectedStatus, `POST /api/ops returned ${opsRes.status}: ${opsText}`);
    assertIncludesCI(opsText, expectedRole, `/api/ops error does not cite "${expectedRole}": ${opsText}`);

    const renameRes = await peer.server.fetch(`/api/workspaces/${encodeURIComponent(teamState(this).sharedDocId!)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Blocked Rename" }),
    });
    const renameText = await renameRes.text();
    assert.equal(renameRes.status, expectedStatus, `PATCH workspace returned ${renameRes.status}: ${renameText}`);
    assertIncludesCI(renameText, expectedRole, `rename error does not cite "${expectedRole}": ${renameText}`);

    assert.equal(await peer.server.version(), versionBefore, "document version should not change");
  },
);

Then(
  "an {string} MCP agent connected to {string} has create_nodes rejected citing {string}",
  async function (this: PaprikaWorld, scope: string, name: string, expectedRole: string) {
    const peer = requirePeer(this, name);
    assert.ok(scope === "viewer" || scope === "commenter" || scope === "editor", `invalid scope: ${scope}`);
    const { client } = await createAndConnectAgent(peer, `${scope}-cap-check-agent`, scope);

    const write = (await client.callTool({
      name: "create_nodes",
      arguments: { nodes: [{ type: "rect", name: "Blocked commenter", x: 10, y: 10, width: 50, height: 30 }] },
    })) as ToolCallResult;
    assert.equal(write.isError, true, `create_nodes should fail for ${expectedRole}`);
    assertIncludesCI(
      toolResultText(write),
      expectedRole,
      `MCP error does not cite "${expectedRole}": ${toolResultText(write)}`,
    );
  },
);

// ---------------------------------------------------------------- Steps: Scenario 4 (PUT /api/team/agents/cap)

When("{string} sets the instance agent cap to {string}", async function (this: PaprikaWorld, name: string, cap: string) {
  const peer = requirePeer(this, name);
  const res = await peer.server.fetch("/api/team/agents/cap", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: cap }),
  });
  if (res.status !== 200) {
    assert.fail(`PUT /api/team/agents/cap (${cap}) failed: ${res.status} ${await res.text()}`);
  }
  await poll(
    () => getTeamStatus(peer),
    (st) => st.team?.agentCap === cap,
    `${name}: status with agentCap=${cap}`,
  );
});

Then("team status reports agentCap {string}", async function (this: PaprikaWorld, expectedCap: string) {
  const ana = requirePeer(this, "Ana");
  const st = await getTeamStatus(ana);
  assert.equal(st.team?.agentCap, expectedCap);
});

Then(
  "a tokenless agent has canvas writes rejected with {int} by the {string} cap",
  async function (this: PaprikaWorld, expectedStatus: number, expectedCap: string) {
    const ana = requirePeer(this, "Ana");
    const res = await postRectOp(ana, "agent:tokenless", "mutation blocked by cap");
    const body = await res.text();
    assert.equal(res.status, expectedStatus, `expected ${expectedStatus} for tokenless agent, got ${res.status}: ${body}`);
    assert.match(body, /capped/i, `rejection message should mention cap: ${body}`);
    assertIncludesCI(body, expectedCap, `rejection message should cite "${expectedCap}": ${body}`);
  },
);

Then("{string} as a human can still edit the shared workspace", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);
  const res = await postRectOp(peer, "user", "human edit under cap");
  assert.equal(res.status, 200, `human write should remain allowed, got ${res.status}: ${await res.text()}`);
});

Then(
  "an agent token {string} with scope {string} on {string} has writes rejected citing {string}",
  async function (this: PaprikaWorld, tokenName: string, scope: string, peerName: string, expectedScope: string) {
    const state = teamState(this);
    const peer = requirePeer(this, peerName);
    assert.ok(scope === "viewer" || scope === "commenter" || scope === "editor", `invalid scope: ${scope}`);

    const { token, client } = await createAndConnectAgent(peer, tokenName, scope);
    state.lastAgentToken = token;

    const write = (await client.callTool({
      name: "create_nodes",
      arguments: { nodes: [{ type: "rect", name: "Blocked by token", x: 15, y: 15, width: 64, height: 32 }] },
    })) as ToolCallResult;
    assert.equal(write.isError, true, `create_nodes should fail for ${scope} token`);
    assertIncludesCI(
      toolResultText(write),
      expectedScope,
      `MCP error does not cite "${expectedScope}": ${toolResultText(write)}`,
    );
  },
);

Then("the agent cannot change the agent cap via the API", async function (this: PaprikaWorld) {
  const state = teamState(this);
  const ana = requirePeer(this, "Ana");
  assert.ok(state.lastAgentToken, "no agent token recorded");

  const res = await fetch(`${ana.server.url}/api/team/agents/cap`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${state.lastAgentToken}`,
    },
    body: JSON.stringify({ role: "" }),
  });
  const body = await res.text();
  assert.ok(
    res.status === 401 || res.status === 403,
    `agent must not be able to change /api/team/agents/cap (got ${res.status}: ${body})`,
  );
  assert.match(body, /unauthorized|owner|person|team settings/i, `unexpected message: ${body}`);
});

When("{string} clears the instance agent cap", async function (this: PaprikaWorld, name: string) {
  const peer = requirePeer(this, name);
  const res = await peer.server.fetch("/api/team/agents/cap", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: "" }),
  });
  if (res.status !== 200) {
    assert.fail(`clearing agentCap failed (${res.status}): ${await res.text()}`);
  }
  await poll(
    () => getTeamStatus(peer),
    (st) => st.team?.agentCap === null || st.team?.agentCap === undefined || st.team?.agentCap === "",
    `${name}: status with cleared agentCap`,
  );
});

Then("team status reports an empty agentCap and the tokenless agent can edit the canvas again", async function (this: PaprikaWorld) {
  const ana = requirePeer(this, "Ana");
  const st = await getTeamStatus(ana);
  assert.ok(!st.team?.agentCap, `agentCap should be empty, got ${JSON.stringify(st.team?.agentCap)}`);

  const res = await postRectOp(ana, "agent:tokenless", "mutation allowed after clearing cap");
  assert.equal(res.status, 200, `tokenless agent should be able to edit again, got ${res.status}: ${await res.text()}`);
});

// ---------------------------------------------------------------- Steps: Scenario 5 (2-peer sync)

When(
  "{string} updates node {string} in the shared workspace and sends a chat message",
  async function (this: PaprikaWorld, name: string, nodeId: string) {
    const state = teamState(this);
    const peer = requirePeer(this, name);
    const newName = `Edited by ${name}`;
    const newOpacity = 0.65;
    const chatText = `Hi team, ${name} updated node ${nodeId}!`;

    const opsRes = await peer.server.fetch("/api/ops", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        actor: "user",
        label: "remote adjustment",
        ops: [{ op: "update", id: nodeId, props: { name: newName, opacity: newOpacity } }],
      }),
    });
    if (opsRes.status !== 200) {
      assert.fail(`${name}: updating node ${nodeId} failed (${opsRes.status}): ${await opsRes.text()}`);
    }

    const chatRes = await peer.server.fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: chatText, nodeIds: [nodeId] }),
    });
    if (chatRes.status !== 201) {
      assert.fail(`${name}: sending chat failed (${chatRes.status}): ${await chatRes.text()}`);
    }

    state.lastPeerEdit = { nodeId, name: newName, opacity: newOpacity, chatText };
  },
);

Then(
  "{string} receives the update to node {string} and the chat message from {string}",
  async function (this: PaprikaWorld, receiverName: string, nodeId: string, _senderName: string) {
    const state = teamState(this);
    assert.ok(state.lastPeerEdit, "no peer edit recorded");
    const receiver = requirePeer(this, receiverName);
    const expected = state.lastPeerEdit;

    await poll(
      async () => {
        const doc = await receiver.server.doc();
        return safeGet(doc.nodes as Record<string, any>, nodeId);
      },
      (node) => node?.name === expected.name && node?.opacity === expected.opacity,
      `${receiverName}: receive update for node ${nodeId}`,
    );

    await poll(
      async () => {
        const r = await receiver.server.fetch("/api/chat");
        return (await r.json()) as { messages: Array<{ text: string }> };
      },
      (data) => data.messages.some((m) => m.text === expected.chatText),
      `${receiverName}: receive chat message`,
    );
  },
);

// ---------------------------------------------------------------- Steps: author-aware-undo-history.feature (peer outside history)

Given("two Paprika team instances with Ana and Bruno connected to the same workspace", async function (this: PaprikaWorld) {
  const state = teamState(this);

  const ana = await startTeamPeer(this, "Ana-hist", "demo");
  const bruno = await startTeamPeer(this, "Bruno-hist");
  state.historyAna = ana;
  state.historyBruno = bruno;

  const createRes = await ana.server.fetch("/api/team", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "History Studio" }),
  });
  assert.equal(createRes.status, 200);

  const shareRes = await ana.server.fetch("/api/team/share", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ doc: ana.localDocId }),
  });
  assert.equal(shareRes.status, 200);
  state.sharedDocId = ana.localDocId;

  const invRes = await ana.server.fetch("/api/team/invites", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ttlSecs: 900, role: "editor" }),
  });
  assert.equal(invRes.status, 200);
  const { link } = (await invRes.json()) as { link: string };

  const joinRes = await bruno.server.fetch("/api/team/join", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ link }),
  });
  assert.equal(joinRes.status, 200);

  await poll(
    async () => {
      const r = await bruno.server.fetch("/api/workspaces");
      return (await r.json()) as { workspaces: Array<{ id: string }> };
    },
    (ws) => ws.workspaces.some((w) => w.id === ana.localDocId),
    "Bruno-hist: receive shared workspace",
  );
  await openWorkspace(bruno, ana.localDocId);
});

Given("Ana has the shared workspace open on the canvas", async function (this: PaprikaWorld) {
  const state = teamState(this);
  assert.ok(this.session, "Playwright session not initialized by hook");
  assert.ok(state.historyAna, "Ana team instance not initialized");

  const { authenticateContext } = await harnessModule();
  const { pinLocale } = await localeModule();

  const context = await this.session.browser.newContext({ viewport: { width: 1440, height: 900 } });
  state.contexts.push(context);
  await authenticateContext(context, state.historyAna.server.url);
  const page = await context.newPage();
  await pinLocale(page, "pt-BR");
  await page.goto(`${state.historyAna.server.url}/w/${encodeURIComponent(state.historyAna.localDocId)}`);
  await page.waitForSelector('[data-testid="viewport"] [data-paprika-id="login"]', { timeout: 15_000 });
  state.historyPeerPage = page;
});

When("Bruno edits the {string} node remotely", async function (this: PaprikaWorld, nodeId: string) {
  const state = teamState(this);
  assert.ok(state.historyAna && state.historyBruno, "shared workspace in team mode not prepared");
  assert.match(nodeId, /^[A-Za-z0-9_-]+$/, `invalid nodeId: ${nodeId}`);

  const updatedName = "Login edited by remote peer";
  const updatedOpacity = 0.55;
  const opsRes = await state.historyBruno.server.fetch("/api/ops", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      actor: "user",
      label: "peer edit",
      ops: [{ op: "update", id: nodeId, props: { name: updatedName, opacity: updatedOpacity } }],
    }),
  });
  assert.equal(opsRes.status, 200, `remote peer failed to edit node: ${opsRes.status}`);

  await poll(
    async () => {
      const doc = await state.historyAna!.server.doc();
      return safeGet(doc.nodes as Record<string, any>, nodeId);
    },
    (node) => node?.name === updatedName && node?.opacity === updatedOpacity,
    "Ana-hist: receive remote peer edit",
  );

  state.lastPeerEdit = { nodeId, name: updatedName, opacity: updatedOpacity, chatText: "" };
});

Then("Ana sees the updated node on the canvas", async function (this: PaprikaWorld) {
  const state = teamState(this);
  assert.ok(state.historyPeerPage && state.lastPeerEdit, "peer canvas page or peer edit missing");
  const { nodeId, opacity } = state.lastPeerEdit;

  // Confirm the change arrived on the live canvas over WebSocket.
  await poll(
    () =>
      state.historyPeerPage!
        .locator(`[data-testid="viewport"] [data-paprika-id="${nodeId}"]`)
        .evaluate((el) => getComputedStyle(el).opacity),
    (op) => op === String(opacity),
    "Ana-hist: updated opacity on canvas",
  );
});

Then("Ana's history panel does not list Bruno's edit", async function (this: PaprikaWorld) {
  const state = teamState(this);
  assert.ok(state.historyPeerPage, "peer canvas page missing");

  const panel = state.historyPeerPage.locator('[data-testid="history-panel"]');
  if (!(await panel.isVisible())) {
    await pressMod(state.historyPeerPage, "h");
    await state.historyPeerPage.waitForSelector('[data-testid="history-panel"]', { timeout: 5_000 });
  }
  assert.equal(
    await panel.locator("[data-author]").count(),
    0,
    "remote peer edit must not create an undo step in local history",
  );
});

Then("local Ctrl+Z does not revert the peer's edit", async function (this: PaprikaWorld) {
  const state = teamState(this);
  assert.ok(state.historyPeerPage && state.historyAna && state.lastPeerEdit, "peer history state missing");

  await pressMod(state.historyPeerPage, "z");
  await state.historyPeerPage.waitForTimeout(200);
  const doc = await state.historyAna.server.doc();
  const node = safeGet(doc.nodes as Record<string, any>, state.lastPeerEdit.nodeId);
  assert.equal(
    node?.name,
    state.lastPeerEdit.name,
    "local Ctrl+Z must not undo the remote peer's edit",
  );
});

// ---------------------------------------------------------------- Cleanup

After(async function (this: PaprikaWorld) {
  const state = this.data.team as TeamState | undefined;
  if (!state) return;

  for (const context of state.contexts) {
    try {
      await context.close();
    } catch (err) {
      console.error("[bdd] team browser context cleanup failed:", err);
    }
  }
  for (const peer of state.peers.values()) {
    for (const client of peer.clients) {
      try {
        await client.close();
      } catch (err) {
        console.error(`[bdd] team MCP client cleanup (${peer.name}) failed:`, err);
      }
    }
    try {
      await peer.server.stop();
    } catch (err) {
      console.error(`[bdd] team server cleanup (${peer.name}) failed:`, err);
    }
  }
  if (state.hub) {
    try {
      await state.hub.close();
    } catch (err) {
      console.error("[bdd] team loopback hub cleanup failed:", err);
    }
  }
});
