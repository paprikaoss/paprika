import type { ChatActivityNotice, ChatAgentTone, ChatMessageEntry, ChatNodeCitation } from "@/components/frontends/chat";
import type { ServerChatMessage } from "@/data/queries/chat";
import { agentLabel, toneFor, type AgentPresence, type AgentTones } from "./agents";
import type { PinPeople } from "./pins";

function toneNumber(tone: string): ChatAgentTone {
  if (tone === "agent-2") return 2;
  if (tone === "agent-3") return 3;
  if (tone === "agent-4") return 4;
  return 1;
}

function initialsOf(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return trimmed.slice(0, 1).toUpperCase();
}

export type ChatLabels = {
  you: string;
  anyAgent: string;
  people: string;
  note: string;
};

function recipientLabel(to: string, people: PinPeople, labels: ChatLabels): string {
  if (!to) return labels.anyAgent;
  if (to === "people") return people.team ? labels.people : labels.note;
  if (to.startsWith("agent:")) return agentLabel(to);
  if (to.startsWith("person:")) {
    const id = to.slice("person:".length);
    const member = people.members.find((m) => m.id === id);
    return member?.name ?? id.slice(0, 8);
  }
  return to;
}

function authorLabelOf(author: string, people: PinPeople, labels: ChatLabels): string {
  if (author === "user") return labels.you;
  if (author.startsWith("agent:")) return agentLabel(author);
  if (author.startsWith("person:")) {
    const id = author.slice("person:".length);
    if (people.self && id === people.self) return labels.you;
    const member = people.members.find((m) => m.id === id);
    return member?.name ?? id.slice(0, 8);
  }
  return author;
}

export function chatActors(messages: readonly ServerChatMessage[]): string[] {
  const out: string[] = [];
  for (const msg of messages) {
    if (msg.author.startsWith("agent:") && !out.includes(msg.author)) out.push(msg.author);
    if (msg.to.startsWith("agent:") && !out.includes(msg.to)) out.push(msg.to);
  }
  return out;
}

export function toChatEntries(
  messages: readonly ServerChatMessage[],
  tones: AgentTones,
  people: PinPeople,
  labels: ChatLabels,
): ChatMessageEntry[] {
  return messages.map((msg) => {
    const isAgent = msg.author.startsWith("agent:");
    const authorLabel = authorLabelOf(msg.author, people, labels);
    const nodes: ChatNodeCitation[] = (msg.nodes ?? []).map((n) => ({
      id: n.id,
      name: n.name || n.id,
      ...(n.pageId ? { pageId: n.pageId } : {}),
      ...(n.missing ? { missing: true } : {}),
    }));
    return {
      id: msg.id,
      seq: msg.seq,
      author: msg.author,
      authorLabel,
      initials: initialsOf(authorLabel),
      isAgent,
      ...(isAgent ? { tone: toneNumber(toneFor(msg.author, tones)) } : {}),
      to: msg.to,
      toLabel: recipientLabel(msg.to, people, labels),
      text: msg.text,
      nodes,
      createdAt: msg.createdAt,
    };
  });
}

const ACTIVE_AGENT_WINDOW_MS = 10_000;

/** Active agents currently executing tools + peers typing in the workspace chat. */
export function toChatActivity(
  agents: readonly AgentPresence[],
  typingActors: readonly string[],
  now: number,
  people: PinPeople,
  youLabel: string,
): ChatActivityNotice[] {
  const out: ChatActivityNotice[] = [];
  const seenAgents = new Set<string>();
  for (const agent of agents) {
    if (!agent.actor.startsWith("agent:")) continue;
    if (now - agent.at > ACTIVE_AGENT_WINDOW_MS) continue;
    if (seenAgents.has(agent.actor)) continue;
    seenAgents.add(agent.actor);
    out.push({
      kind: "answering",
      name: agentLabel(agent.actor),
      ...(agent.tool && agent.tool !== "wait_for_events" && agent.tool !== "wait_for_chat" && agent.tool !== "wait_for_pins" ? { tool: agent.tool } : {}),
    });
  }
  for (const actor of typingActors) {
    const name = authorLabelOf(actor, people, { you: youLabel, anyAgent: "", people: "", note: "" });
    out.push({ kind: "typing", name });
  }
  return out;
}
