import { applyOps } from "./ops.js";
import { pageRoots, type Document, type FrameNode, type Interaction, type Node, type OverlayPosition, type FlowTransition } from "./schema.js";

export type FlowStartEntry = {
  readonly frameId: string;
  readonly name: string;
};

export type FlowLink = {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly interaction: Interaction;
};

/** Returns the interactions attached to any interactive node (or empty array). */
export function interactionsOf(node: Node | undefined | null): readonly Interaction[] {
  if (!node || !("interactions" in node) || !Array.isArray(node.interactions)) return [];
  return node.interactions;
}

/** Walks up `parentId` to return the top-level root frame owning `nodeId` on its page (or null). */
export function findOwningRootFrame(doc: Document, nodeId: string): FrameNode | null {
  let cur: Node | undefined = doc.nodes[nodeId];
  let lastFrame: FrameNode | null = null;
  for (let depth = 0; cur && depth < 128; depth++) {
    if (cur.type === "frame") lastFrame = cur;
    const parent: Node | undefined = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    if (!parent || parent.type === "page") break;
    cur = parent;
  }
  return lastFrame;
}

/** Walks up `parentId` to return the nearest component instance frame owning `nodeId` (or null). */
export function findOwningInstance(doc: Document, nodeId: string): FrameNode | null {
  let cur: Node | undefined = doc.nodes[nodeId];
  for (let depth = 0; cur && depth < 128; depth++) {
    if (cur.type === "frame" && cur.instanceOf) return cur;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return null;
}

function safePageRoots(doc: Document, pageId?: string | null): readonly string[] {
  try {
    return pageRoots(doc, pageId ?? undefined);
  } catch {
    return [];
  }
}

/** Collects all top-level frames on the given page (defaults to first page). */
export function collectPageRootFrames(doc: Document, pageId?: string | null): FrameNode[] {
  const roots = safePageRoots(doc, pageId);
  const frames: FrameNode[] = [];
  for (const id of roots) {
    const node = doc.nodes[id];
    if (node?.type === "frame" && node.visible) frames.push(node);
  }
  return frames;
}

/** Collects all frames marked as `flowStart` on the active page. */
export function collectPageFlowStarts(doc: Document, pageId?: string | null): FlowStartEntry[] {
  const frames = collectPageRootFrames(doc, pageId);
  const starts: FlowStartEntry[] = [];
  for (const frame of frames) {
    if (frame.flowStart) {
      starts.push({
        frameId: frame.id,
        name: frame.flowStart.name?.trim() || frame.name || frame.id,
      });
    }
  }
  return starts;
}

/** Collects all visual flow links on the active page (interactions pointing to an existing target node). */
export function collectPageFlowLinks(doc: Document, pageId?: string | null): FlowLink[] {
  const roots = safePageRoots(doc, pageId);
  const links: FlowLink[] = [];
  const stack = [...roots].reverse();
  const visited = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = doc.nodes[id];
    if (!node || ("visible" in node && !node.visible)) continue;
    for (const interaction of interactionsOf(node)) {
      if (interaction.targetId && doc.nodes[interaction.targetId]) {
        links.push({
          id: `${node.id}:${interaction.id}`,
          sourceId: node.id,
          targetId: interaction.targetId,
          interaction,
        });
      }
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
  }
  return links;
}

/** Fast check for whether the active page has any flow starts or interactions (zero-cost overlay early return). */
export function hasPageFlows(doc: Document, pageId?: string | null): boolean {
  const roots = safePageRoots(doc, pageId);
  const stack = [...roots].reverse();
  const visited = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = doc.nodes[id];
    if (!node || ("visible" in node && !node.visible)) continue;
    if (node.type === "frame" && node.flowStart) return true;
    if (interactionsOf(node).length > 0) return true;
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children) stack.push(child);
    }
  }
  return false;
}

/** Picks the best starting root frame for Present / Demo mode. */
export function resolvePresentStartFrame(doc: Document, pageId?: string | null, preferredFrameId?: string | null): string | null {
  if (preferredFrameId) {
    const preferred = findOwningRootFrame(doc, preferredFrameId);
    if (preferred) return preferred.id;
  }
  const starts = collectPageFlowStarts(doc, pageId);
  if (starts.length > 0) return starts[0]!.frameId;
  const links = collectPageFlowLinks(doc, pageId);
  if (links.length > 0) {
    const owner = findOwningRootFrame(doc, links[0]!.sourceId);
    if (owner) return owner.id;
  }
  const frames = collectPageRootFrames(doc, pageId);
  return frames[0]?.id ?? null;
}

/** Generates a deterministic unique interaction id for a node. */
export function nextInteractionId(existing: readonly Interaction[]): string {
  const taken = new Set(existing.map((i) => i.id));
  for (let n = 1; n < 10_000; n++) {
    const candidate = `int_${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `int_${Date.now()}`;
}

export type PresentOverlay = {
  readonly frameId: string;
  readonly position: OverlayPosition;
  readonly closeOnOutsideClick: boolean;
};

export type PresentState = {
  readonly startFrameId: string;
  readonly activeFrameId: string;
  readonly history: readonly string[];
  readonly overlays: readonly PresentOverlay[];
  /** Ephemeral component instance propValues overrides applied during Present mode (never mutates saved doc). */
  readonly variantOverrides: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Last requested scroll-to target node id (consumed by Present player). */
  readonly scrollTargetId: string | null;
  readonly scrollNonce: number;
  readonly lastTransition: FlowTransition | null;
};

export function createPresentState(startFrameId: string): PresentState {
  return {
    startFrameId,
    activeFrameId: startFrameId,
    history: [],
    overlays: [],
    variantOverrides: {},
    scrollTargetId: null,
    scrollNonce: 0,
    lastTransition: null,
  };
}

/** Pure reducer executing an interaction inside Present / Demo mode. */
export function applyPresentInteraction(doc: Document, state: PresentState, interaction: Interaction, sourceNodeId: string): PresentState {
  switch (interaction.action) {
    case "navigate": {
      const targetId = interaction.targetId;
      if (!targetId) return state;
      const target = doc.nodes[targetId];
      if (!target || target.type !== "frame") return state;
      if (target.id === state.activeFrameId && state.overlays.length === 0) return state;
      return {
        ...state,
        activeFrameId: target.id,
        history: [...state.history, state.activeFrameId],
        overlays: [],
        scrollTargetId: null,
        lastTransition: interaction.transition ?? { kind: "instant" },
      };
    }
    case "back": {
      if (state.overlays.length > 0) {
        return {
          ...state,
          overlays: state.overlays.slice(0, -1),
          lastTransition: interaction.transition ?? { kind: "instant" },
        };
      }
      if (state.history.length === 0) return state;
      const prev = state.history[state.history.length - 1]!;
      return {
        ...state,
        activeFrameId: prev,
        history: state.history.slice(0, -1),
        overlays: [],
        scrollTargetId: null,
        lastTransition: interaction.transition ?? { kind: "instant" },
      };
    }
    case "open-overlay": {
      const targetId = interaction.targetId;
      if (!targetId) return state;
      const target = doc.nodes[targetId];
      if (!target || target.type !== "frame") return state;
      const nextOverlay: PresentOverlay = {
        frameId: target.id,
        position: interaction.overlayPosition ?? "center",
        closeOnOutsideClick: interaction.closeOnOutsideClick ?? true,
      };
      const filtered = state.overlays.filter((o) => o.frameId !== target.id);
      return {
        ...state,
        overlays: [...filtered, nextOverlay],
        lastTransition: interaction.transition ?? { kind: "dissolve", durationMs: 160 },
      };
    }
    case "close-overlay": {
      if (state.overlays.length === 0) return state;
      const next = interaction.targetId
        ? state.overlays.filter((o) => o.frameId !== interaction.targetId)
        : state.overlays.slice(0, -1);
      return {
        ...state,
        overlays: next,
        lastTransition: interaction.transition ?? { kind: "instant" },
      };
    }
    case "swap-variant": {
      const props = interaction.variantProps;
      if (!props || Object.keys(props).length === 0) return state;
      const instance =
        (interaction.targetId && doc.nodes[interaction.targetId]?.type === "frame"
          ? (doc.nodes[interaction.targetId] as FrameNode)
          : findOwningInstance(doc, sourceNodeId));
      if (!instance || !instance.instanceOf) return state;
      const prev = state.variantOverrides[instance.id] ?? {};
      return {
        ...state,
        variantOverrides: {
          ...state.variantOverrides,
          [instance.id]: { ...prev, ...props },
        },
        lastTransition: interaction.transition ?? { kind: "instant" },
      };
    }
    case "scroll-to": {
      const targetId = interaction.targetId;
      if (!targetId || !doc.nodes[targetId]) return state;
      return {
        ...state,
        scrollTargetId: targetId,
        scrollNonce: state.scrollNonce + 1,
        lastTransition: interaction.transition ?? { kind: "instant" },
      };
    }
  }
}

/** Applies ephemeral Present-mode `swap-variant` overrides onto an in-memory copy of `doc` (never mutates server). */
export function applyPresentVariantOverrides(
  doc: Document,
  variantOverrides: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Document {
  const entries = Object.entries(variantOverrides);
  if (entries.length === 0) return doc;
  const ops = [];
  for (const [instanceId, overrides] of entries) {
    const node = doc.nodes[instanceId];
    if (!node || node.type !== "frame" || !node.instanceOf) continue;
    ops.push({
      op: "update" as const,
      id: instanceId,
      props: {
        propValues: {
          ...(node.propValues ?? {}),
          ...overrides,
        },
      },
    });
  }
  if (ops.length === 0) return doc;
  try {
    return applyOps(doc, ops).doc;
  } catch {
    return doc;
  }
}
