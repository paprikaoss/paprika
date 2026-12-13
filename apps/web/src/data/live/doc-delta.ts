import type { Document, Node } from "@paprika/core";
import type { DeltaMessage, MapPatch, NodeKeyPatch } from "./protocol";

export type DeltaResult = {
  doc: Document;
  /** Ids of the nodes the delta set (changed or created), straight from the message. */
  changed: string[];
  created: string[];
};

type Bag = Record<string, unknown>;

function patchMap(owned: Set<object>, parent: Bag, key: string, patch: MapPatch<unknown>): void {
  let map = parent[key] as Bag | undefined;
  if (!map) {
    map = {};
    parent[key] = map;
    owned.add(map);
  } else if (!owned.has(map)) {
    map = { ...map };
    parent[key] = map;
    owned.add(map);
  }
  if (patch.set) {
    for (const k of Object.keys(patch.set)) {
      Object.defineProperty(map, k, { value: patch.set[k], writable: true, enumerable: true, configurable: true });
    }
  }
  if (patch.del) for (const k of patch.del) if (Object.hasOwn(map, k)) Reflect.deleteProperty(map, k);
}

function patchedNode(node: Bag, patch: NodeKeyPatch): Bag {
  const out: Bag = { ...node };
  const put = (target: Bag, key: string, value: unknown) => Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
  const field = (name: string): Bag => {
    const current = Object.hasOwn(out, name) ? out[name] : undefined;
    const copy: Bag = current && typeof current === "object" && !Array.isArray(current) ? { ...(current as Bag) } : {};
    put(out, name, copy);
    return copy;
  };
  for (const [path, value] of Object.entries(patch.set ?? {})) {
    const dot = path.indexOf(".");
    if (dot < 0) put(out, path, value);
    else put(field(path.slice(0, dot)), path.slice(dot + 1), value);
  }
  for (const path of patch.del ?? []) {
    const dot = path.indexOf(".");
    if (dot < 0) Reflect.deleteProperty(out, path);
    else Reflect.deleteProperty(field(path.slice(0, dot)), path.slice(dot + 1));
  }
  return out;
}

/** At most this many ids are kept per activity entry: enough to frame a step, small for a long list. */
export const TOUCHED_LIMIT = 50;

/**
 * The nodes a step is about: the ones it created or, without any, the ones it changed less those that are only an
 * ancestor of another changed node (a parent rewritten because a child moved or was added says nothing on its own).
 */
export function touchedNodes(doc: Document, result: Pick<DeltaResult, "changed" | "created">): string[] {
  if (result.created.length > 0) return result.created.slice(0, TOUCHED_LIMIT);
  const nodes = (doc as unknown as { nodes: Record<string, { parentId?: string | null; type?: string } | undefined> }).nodes;
  const changed = result.changed.filter((id) => nodes[id] && nodes[id]?.type !== "page");
  const ancestors = new Set<string>();
  for (const id of changed) {
    let parent = nodes[id]?.parentId;
    for (let guard = 0; parent && guard < 1000; guard += 1) {
      ancestors.add(parent);
      parent = nodes[parent]?.parentId;
    }
  }
  return changed.filter((id) => !ancestors.has(id)).slice(0, TOUCHED_LIMIT);
}

/**
 * Copy-on-write: the document and every map the delta touches are copied once, every other object keeps its
 * identity (an untouched node is the same reference as before, which is what lets rows and panels skip rendering).
 * `owned` carries the copies made earlier in the same batch so a burst of deltas copies each map once.
 */
export function applyDelta(doc: Document, delta: DeltaMessage, owned: Set<object> = new Set()): DeltaResult {
  let next = doc as unknown as Bag;
  if (!owned.has(next)) {
    next = { ...next };
    owned.add(next);
  }
  const prevNodes = (doc as unknown as { nodes: Record<string, Node> }).nodes;
  const changed: string[] = [];
  const created: string[] = [];
  if (delta.nodes?.set) {
    for (const id of Object.keys(delta.nodes.set)) {
      changed.push(id);
      if (!prevNodes[id]) created.push(id);
    }
  }
  const keyPatches = delta.nodes?.patch;
  const nodes = delta.nodes && keyPatches ? { ...delta.nodes, set: { ...delta.nodes.set } } : delta.nodes;
  if (nodes && keyPatches) {
    for (const id of Object.keys(keyPatches)) {
      const prev = Object.hasOwn(prevNodes, id) ? (prevNodes[id] as unknown as Bag) : undefined;
      if (!prev) continue;
      Object.defineProperty(nodes.set!, id, { value: patchedNode(prev, keyPatches[id]!), writable: true, enumerable: true, configurable: true });
      changed.push(id);
    }
  }
  if (delta.name !== undefined) next.name = delta.name;
  if (delta.designSystem === null) delete next.designSystem;
  else if (delta.designSystem !== undefined) next.designSystem = delta.designSystem;
  if (delta.rootIds) next.rootIds = delta.rootIds;
  if (nodes) patchMap(owned, next, "nodes", nodes);
  if (delta.tokens) patchMap(owned, next, "tokens", delta.tokens);
  if (delta.modes) patchMap(owned, next, "modes", delta.modes);
  if (delta.tokenMeta) patchMap(owned, next, "tokenMeta", delta.tokenMeta);
  if (delta.assets) patchMap(owned, next, "assets", delta.assets);
  if (delta.fonts) patchMap(owned, next, "fonts", delta.fonts);
  return { doc: next as unknown as Document, changed, created };
}
