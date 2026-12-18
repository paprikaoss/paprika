import type { Document } from "@paprika/core";
import type { CanvasAgent, CanvasBuildStep, CanvasPeerCursor, CanvasPin } from "@/components/frontends/canvas";
import type { RawTeamStatus } from "@/data/live/protocol";
import type { ServerPin } from "@/data/queries/pins";
import { agentIdentities, AGENT_IDLE_MS, type PresenceLike } from "./active-agents";
import { toneFor, toolActivity, type AgentTones } from "./agents";

/** The part of a peer cursor entry (`PeerCursor` of the live store) that this adapter reads. */
export type PeerCursorLike = { peer: string; name: string; workspaceId: string; pageId: string | null; x: number; y: number; at: number };

/** How long an agent that has gone quiet is still drawn on the canvas (the old canvas' `AGENT_TTL_MS`, as the live store's). */
export const AGENT_SHOW_MS = 120_000;
/** How long a remote team member's cursor stays bright before fading to idle. */
export const CURSOR_IDLE_MS = 5_000;
/** How long a remote team member's cursor stays on screen without movement. */
export const CURSOR_SHOW_MS = 15_000;

export { AGENT_IDLE_MS };

const sameStrings = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, i) => value === b[i]);

const sameAgent = (a: CanvasAgent, b: CanvasAgent) =>
  a.id === b.id && a.name === b.name && a.tone === b.tone && a.tool === b.tool && a.verb === b.verb && a.activity === b.activity && a.idle === b.idle && sameStrings(a.nodes, b.nodes);

/**
 * The agents the canvas draws: the ones heard from in the last two minutes, in order of arrival, with the name and tone the
 * roster gives them, what they are doing in words (`verbOf`) and whether they have gone idle (15 s). An agent whose drawing did not
 * change keeps its object, so a heartbeat (only `at` moves) changes nothing the canvas sees.
 */
export function toCanvasAgents(
  agents: readonly (PresenceLike & { tool: string })[],
  tones: AgentTones,
  now: number,
  verbOf: (tool: string) => string,
  previous: readonly CanvasAgent[] = [],
): readonly CanvasAgent[] {
  const names = agentIdentities(agents, tones);
  const before = new Map(previous.map((agent) => [agent.id, agent]));
  const out: CanvasAgent[] = [];
  for (const presence of agents) {
    if (now - presence.at >= AGENT_SHOW_MS) continue;
    const identity = names.get(presence.agent);
    if (!identity) continue;
    const next: CanvasAgent = {
      id: presence.agent,
      name: identity.name,
      tone: identity.tone,
      tool: presence.tool,
      verb: verbOf(presence.tool),
      activity: toolActivity(presence.tool),
      nodes: presence.nodes,
      idle: now - presence.at > AGENT_IDLE_MS,
    };
    const had = before.get(next.id);
    out.push(had && sameAgent(had, next) ? had : next);
  }
  return out.length === previous.length && out.every((agent, i) => agent === previous[i]) ? previous : out;
}

const sameCursor = (a: CanvasPeerCursor, b: CanvasPeerCursor) =>
  a.id === b.id && a.name === b.name && a.tone === b.tone && a.pageId === b.pageId && a.x === b.x && a.y === b.y && a.idle === b.idle;

/** Current display names of team members indexed by their public key, from raw sidecar status. */
export function teamMemberNames(raw: RawTeamStatus | null | undefined): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (!raw || typeof raw !== "object") return out;
  const team = raw.team;
  if (team && typeof team === "object") {
    const members = (team as Record<string, unknown>).members;
    if (Array.isArray(members)) {
      for (const m of members) {
        if (!m || typeof m !== "object") continue;
        const rec = m as Record<string, unknown>;
        if (typeof rec.key === "string" && typeof rec.name === "string" && rec.name) out.set(rec.key, rec.name);
      }
    }
  }
  const peers = raw.peers;
  if (Array.isArray(peers)) {
    for (const p of peers) {
      if (!p || typeof p !== "object") continue;
      const rec = p as Record<string, unknown>;
      if (typeof rec.id === "string" && typeof rec.name === "string" && rec.name && !out.has(rec.id)) out.set(rec.id, rec.name);
    }
  }
  return out;
}

/** Whether the workspace is shared in a team (or peers are connected without a team file), so sending pointer coordinates makes sense. */
export function isTeamWorkspaceShared(raw: RawTeamStatus | null | undefined, docId: string): boolean {
  if (!raw || typeof raw !== "object" || !docId) return false;
  const team = raw.team;
  if (!team || typeof team !== "object") {
    const peers = raw.peers;
    return Array.isArray(peers) && peers.length > 0;
  }
  if ((team as Record<string, unknown>).member === false) return false;
  const docs = raw.docs;
  if (!Array.isArray(docs)) return false;
  return docs.some((d) => d && typeof d === "object" && (d as Record<string, unknown>).id === docId);
}

/**
 * Remote team members' live cursors on the workspace and page in view. Keeps object identity when nothing visible changed so
 * ticks do not re-render cursors unnecessarily.
 */
export function toCanvasCursors(
  cursors: readonly PeerCursorLike[],
  docId: string,
  pageId: string | null,
  names: ReadonlyMap<string, string>,
  tones: AgentTones,
  now: number,
  previous: readonly CanvasPeerCursor[] = [],
): readonly CanvasPeerCursor[] {
  if (!docId || cursors.length === 0) return previous.length === 0 ? previous : [];
  const before = new Map(previous.map((c) => [c.id, c]));
  const out: CanvasPeerCursor[] = [];
  for (const cursor of cursors) {
    if (now - cursor.at >= CURSOR_SHOW_MS) continue;
    if (cursor.workspaceId !== docId) continue;
    if ((cursor.pageId ?? null) !== (pageId ?? null)) continue;
    const next: CanvasPeerCursor = {
      id: cursor.peer,
      name: names.get(cursor.peer) || cursor.name || cursor.peer.slice(0, 8),
      tone: toneFor(`person:${cursor.peer}`, tones),
      pageId: cursor.pageId ?? null,
      x: cursor.x,
      y: cursor.y,
      idle: now - cursor.at > CURSOR_IDLE_MS,
    };
    const had = before.get(next.id);
    out.push(had && sameCursor(had, next) ? had : next);
  }
  return out.length === previous.length && out.every((cursor, i) => cursor === previous[i]) ? previous : out;
}

const samePin = (a: CanvasPin, b: CanvasPin) =>
  a.id === b.id && a.number === b.number && a.status === b.status && a.tone === b.tone && a.nodeId === b.nodeId && a.pageId === b.pageId && a.label === b.label && a.region.x === b.region.x && a.region.y === b.region.y && a.region.width === b.region.width && a.region.height === b.region.height;

/** The pins the canvas draws: the ones not resolved (a resolved pin leaves the canvas), with the tone of the agent that claimed it, or of the person a comment is for. */
export function toCanvasPins(pins: readonly ServerPin[], tones: AgentTones, label: (number: number) => string, previous: readonly CanvasPin[] = []): readonly CanvasPin[] {
  const before = new Map(previous.map((pin) => [pin.id, pin]));
  const out: CanvasPin[] = [];
  for (const pin of pins) {
    if (pin.status === "resolved") continue;
    const next: CanvasPin = {
      id: pin.id,
      number: pin.n,
      status: pin.status,
      ...(pin.status === "claimed" && pin.claimedBy ? { tone: toneFor(pin.claimedBy, tones) } : pin.to?.startsWith("person:") ? { tone: toneFor(pin.to, tones) } : {}),
      nodeId: pin.nodeId && !pin.nodeMissing ? pin.nodeId : null,
      pageId: pin.pageId ?? null,
      region: pin.region,
      label: label(pin.n),
    };
    const had = before.get(next.id);
    out.push(had && samePin(had, next) ? had : next);
  }
  return out.length === previous.length && out.every((pin, i) => pin === previous[i]) ? previous : out;
}

/** The number the next pin will have. */
export const nextPinNumber = (pins: readonly ServerPin[]) => pins.reduce((max, pin) => Math.max(max, pin.n), 0) + 1;

// The build replay (the old canvas' `agents.ts`): what an agent just created is walked one node at a time, so the person sees it being drawn.

export const BUILD_STEP_MS = 120;
export const BUILD_TICK_MS = 40;
export const BUILD_WALK_CAP_MS = 2000;

export type BuildWalk = { actor: string; ids: string[]; index: number; stepMs: number; stride: number; nextAt: number };

/** A walk of at most two seconds: 120 ms a node, or a stride over the nodes every 40 ms when there are too many for that. */
export function buildPace(remaining: number): { stepMs: number; stride: number } {
  if (remaining * BUILD_STEP_MS <= BUILD_WALK_CAP_MS) return { stepMs: BUILD_STEP_MS, stride: 1 };
  const slots = Math.floor(BUILD_WALK_CAP_MS / BUILD_TICK_MS);
  return { stepMs: BUILD_TICK_MS, stride: Math.ceil(remaining / slots) };
}

/** Nodes of `next` that `prev` did not have, in the order of the document (a page is not one). Another document: none. */
export function createdInOrder(prev: Document | null, next: Document): string[] {
  if (!prev || prev.id !== next.id) return [];
  const out: string[] = [];
  const stack: string[] = [...next.rootIds].reverse();
  while (stack.length > 0) {
    const id = stack.pop() as string;
    const node = next.nodes[id];
    if (!node) continue;
    if (!prev.nodes[id] && node.type !== "page") out.push(id);
    if ("children" in node) for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i] as string);
  }
  return out;
}

export function appendBuild(list: readonly BuildWalk[], actor: string, created: readonly string[], now: number): BuildWalk[] {
  if (created.length === 0) return [...list];
  const prev = list.find((walk) => walk.actor === actor);
  const have = new Set(prev?.ids);
  const fresh = created.filter((id) => !have.has(id));
  if (fresh.length === 0) return [...list];
  const ids = prev ? [...prev.ids, ...fresh] : fresh;
  const index = prev ? prev.index : 0;
  const walk: BuildWalk = { actor, ids, index, ...buildPace(ids.length - index), nextAt: prev ? prev.nextAt : now + buildPace(ids.length - index).stepMs };
  return prev ? list.map((w) => (w === prev ? walk : w)) : [...list, walk];
}

/** Moves every walk to where `now` puts it; a walk that has gone past its last node ends. */
export function stepBuild(list: readonly BuildWalk[], now: number): BuildWalk[] {
  const out: BuildWalk[] = [];
  for (const walk of list) {
    if (now < walk.nextAt) {
      out.push(walk);
      continue;
    }
    const steps = Math.floor((now - walk.nextAt) / walk.stepMs) + 1;
    const index = walk.index + steps * walk.stride;
    if (index >= walk.ids.length) continue;
    out.push({ ...walk, index, nextAt: walk.nextAt + steps * walk.stepMs });
  }
  return out;
}

/** The node each walk is on now, with the tone of the agent that builds it; the same array while nothing moved. */
export function buildSteps(walks: readonly BuildWalk[], tones: AgentTones, previous: readonly CanvasBuildStep[] = []): readonly CanvasBuildStep[] {
  const next: CanvasBuildStep[] = [];
  for (const walk of walks) {
    const id = walk.ids[walk.index];
    if (id) next.push({ id, tone: toneFor(walk.actor, tones) });
  }
  return next.length === previous.length && next.every((step, i) => step.id === previous[i]?.id && step.tone === previous[i]?.tone) ? previous : next;
}
