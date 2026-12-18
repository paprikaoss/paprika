import type { PinAuthor, PinEntry, PinRecipient, PinReference, PinReplyEntry, PinTarget } from "@/components/frontends/pins";
import type { RawTeamStatus } from "@/data/live/protocol";
import type { ServerPin, ServerPinReference } from "@/data/queries/pins";
import { agentLabel, toneFor, type AgentTones } from "./agents";

export type { AgentTones };

/** Who can receive a comment besides the agents: the team members (by node key) and which of them is this device. */
export type PinPeople = { team: boolean; self: string | null; members: readonly { id: string; name: string }[] };

export const NO_PEOPLE: PinPeople = { team: false, self: null, members: [] };

/** The people of the team status of the sidecar (`team.members`, each with `key`, `name` and `you`); no team gives `NO_PEOPLE`. */
export function pinPeople(raw: RawTeamStatus | null | undefined): PinPeople {
  const team = raw && typeof raw === "object" ? (raw as Record<string, unknown>).team : null;
  if (!team || typeof team !== "object") return NO_PEOPLE;
  const list = (team as Record<string, unknown>).members;
  const members: { id: string; name: string }[] = [];
  let self: string | null = null;
  for (const member of Array.isArray(list) ? list : []) {
    if (!member || typeof member !== "object") continue;
    const { key, name, you } = member as Record<string, unknown>;
    if (typeof key !== "string" || !key) continue;
    members.push({ id: key, name: typeof name === "string" && name ? name : key.slice(0, 8) });
    if (you === true) self = key;
  }
  return { team: true, self, members };
}

/** A comment is for this person when it names them or everyone on the team (in solo mode, the notes). */
export const pinForMe = (to: string | undefined, people: PinPeople) => to === "people" || (people.self !== null && to === `person:${people.self}`);

export function pinRecipient(to: string | undefined, tones: AgentTones, people: PinPeople): PinRecipient {
  if (!to) return { kind: "any-agent" };
  if (to === "people") return { kind: "everyone", team: people.team };
  if (to.startsWith("agent:")) return { kind: "agent", name: agentLabel(to), tone: toneFor(to, tones) };
  const id = to.replace(/^person:/, "");
  const member = people.members.find((candidate) => candidate.id === id);
  return { kind: "person", name: member?.name ?? id.slice(0, 8), you: id === people.self, tone: toneFor(to, tones) };
}

const authorOf = (actor: string, tones: AgentTones): PinAuthor => (actor === "user" ? { name: "user", you: true } : { name: agentLabel(actor), tone: toneFor(actor, tones) });

export function pinTarget(pin: ServerPin): PinTarget {
  if (pin.nodeId) return pin.nodeMissing ? { kind: "missing" } : { kind: "node", name: pin.nodeName || pin.nodeId };
  return { kind: "area", width: pin.region.width, height: pin.region.height };
}

function repliesOf(pin: ServerPin, tones: AgentTones): PinReplyEntry[] {
  if (pin.replies && pin.replies.length > 0) return pin.replies.map((reply) => ({ id: reply.id, author: authorOf(reply.author, tones), text: reply.text, createdAt: reply.createdAt }));
  // A pin answered through the single `reply` field (older agents): shown as one message from whoever closed or claimed it.
  if (pin.reply) return [{ id: `${pin.id}:reply`, author: authorOf(pin.resolvedBy || pin.claimedBy || "user", tones), text: pin.reply, createdAt: pin.updatedAt }];
  return [];
}

function formatRefSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hostAndPath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/$/, "") : "";
    return `${parsed.host}${path}`;
  } catch {
    return rawUrl;
  }
}

export function toPinReference(ref: ServerPinReference): PinReference {
  if (ref.kind === "image") {
    const dims = ref.width && ref.height ? `${ref.width}×${ref.height}` : "";
    const size = formatRefSize(ref.size);
    const detail = [dims, size].filter(Boolean).join(" · ");
    return {
      id: ref.id,
      kind: "image",
      name: ref.name || "image",
      ...(detail ? { detail } : {}),
      url: ref.url,
      thumbnailSrc: ref.url,
    };
  }
  const summary = hostAndPath(ref.url);
  return {
    id: ref.id,
    kind: "link",
    name: ref.label || summary || ref.url,
    ...(ref.label ? { detail: summary } : {}),
    url: ref.url,
  };
}

function referencesOf(pin: ServerPin): PinReference[] | undefined {
  if (!pin.references || pin.references.length === 0) return undefined;
  return pin.references.map(toPinReference);
}

const cache = new WeakMap<ServerPin, { key: string; entry: PinEntry }>();

function pinCacheKey(pin: ServerPin, tones: AgentTones, people: PinPeople): string {
  const actors = [pin.author, pin.claimedBy, ...(pin.replies?.map((reply) => reply.author) ?? []), pin.resolvedBy, pin.to];
  const actorTones = actors.map((actor) => (actor ? (tones[actor] ?? "") : "")).join("|");
  const memberNames = people.members.map((member) => member.name).join(",");
  return `${actorTones}|${people.team}|${people.self ?? ""}|${memberNames}`;
}

/** Server pin to panel entry; the same pin with the same tones gives the same object (a refetch of unchanged pins re-renders no row). */
export function toPinEntry(pin: ServerPin, tones: AgentTones, people: PinPeople = NO_PEOPLE): PinEntry {
  const key = pinCacheKey(pin, tones, people);
  const hit = cache.get(pin);
  if (hit && hit.key === key) return hit.entry;
  const references = referencesOf(pin);
  const entry: PinEntry = {
    id: pin.id,
    number: pin.n,
    status: pin.status,
    text: pin.text,
    author: authorOf(pin.author, tones),
    createdAt: pin.createdAt,
    target: pinTarget(pin),
    ...(pin.claimedBy ? { claimedBy: { name: agentLabel(pin.claimedBy), tone: toneFor(pin.claimedBy, tones) } } : {}),
    replies: repliesOf(pin, tones),
    ...(references ? { references } : {}),
    to: pinRecipient(pin.to, tones, people),
    forMe: pinForMe(pin.to, people),
  };
  cache.set(pin, { key, entry });
  return entry;
}

export const toPinEntries = (pins: readonly ServerPin[], tones: AgentTones, people: PinPeople = NO_PEOPLE): PinEntry[] => pins.map((pin) => toPinEntry(pin, tones, people));

/** Actors (`agent:<name>`, and the people a comment is for as `person:<id>`) that appear in the pins, so the container can give them a tone. */
export function pinActors(pins: readonly ServerPin[]): string[] {
  const out = new Set<string>();
  for (const pin of pins) {
    for (const actor of [pin.author, pin.claimedBy, pin.resolvedBy, pin.to, ...(pin.replies?.map((reply) => reply.author) ?? [])]) if (actor && actor !== "user" && actor !== "people") out.add(actor);
  }
  return [...out];
}
