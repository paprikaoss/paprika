import type { Document, Op } from "@paprika/core";

/** Values the panel itself sent last, per node and top-level prop: a live value equal to one of them is the panel's own echo, not a newer change. */
export type OwnWrites = Map<string, Record<string, unknown>>;

/** A field the person changed that someone else also changed after the panel showed it: the newer value was kept. */
export type PanelConflict = { id: string; path: readonly (string | number)[] };

export type PanelRebase = {
  /** The ops to send: each `update` carries only what the person changed, merged into the live node. */
  ops: Op[];
  conflicts: PanelConflict[];
  /** The person's value on every conflicting field (everything else as it is live): what "apply anyway" sends. */
  forced: Op[];
};

const NONE = Symbol("none");
type Maybe = unknown | typeof NONE;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Deep equality on JSON values, where a missing key and `undefined` are the same thing. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => sameValue(item, b[i]));
  }
  if (isRecord(a) && isRecord(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameValue(a[key], b[key])) return false;
    return true;
  }
  return false;
}

const at = (value: Maybe, key: string | number): Maybe => {
  if (value === NONE) return NONE;
  if (Array.isArray(value)) return typeof key === "number" ? value[key] : NONE;
  return isRecord(value) ? value[key as string] : NONE;
};

type Merged = { value: unknown; forced: unknown };

/**
 * Three-way merge of one value: `base` is what the panel showed, `mine` what the control sent (rebuilt from `base`), `theirs`
 * what the document holds now. What the person did not change keeps the live value; what only the person changed takes
 * theirs; when both changed the same leaf, the live value stays and the path is reported, unless the live value is the
 * panel's own earlier write (`own`).
 */
function merge(base: unknown, mine: unknown, theirs: unknown, own: Maybe, path: (string | number)[], conflicts: PanelConflict["path"][]): Merged {
  if (sameValue(mine, base)) return { value: theirs, forced: theirs };
  if (sameValue(theirs, base) || sameValue(theirs, mine)) return { value: mine, forced: mine };
  if (isRecord(base) && isRecord(mine) && isRecord(theirs)) {
    const value: Record<string, unknown> = {};
    const forced: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine), ...Object.keys(base)])) {
      const inner = merge(base[key], mine[key], theirs[key], at(own, key), [...path, key], conflicts);
      if (inner.value !== undefined) value[key] = inner.value;
      if (inner.forced !== undefined) forced[key] = inner.forced;
    }
    return { value, forced };
  }
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs) && base.length === mine.length && base.length === theirs.length) {
    const parts = base.map((item, i) => merge(item, mine[i], theirs[i], at(own, i), [...path, i], conflicts));
    return { value: parts.map((part) => part.value), forced: parts.map((part) => part.forced) };
  }
  if (own !== NONE && sameValue(own, theirs)) return { value: mine, forced: mine };
  conflicts.push(path);
  return { value: theirs, forced: mine };
}

/**
 * Rebases the ops a properties control built from the document it was shown (`shown`) onto the live document. Only
 * `update` ops are touched; a node that is missing from either document passes through as it is (the server answers).
 */
export function toPatchKeys(op: Op, current: Record<string, unknown> | undefined): Op {
  if (op.op !== "update" || !current) return op;
  const props: Record<string, unknown> = {};
  let changed = false;
  for (const [key, value] of Object.entries(op.props as Record<string, unknown>)) {
    const now = current[key];
    if (!isRecord(value) || !isRecord(now) || key.includes(".")) {
      props[key] = value;
      continue;
    }
    changed = true;
    for (const sub of new Set([...Object.keys(now), ...Object.keys(value)])) {
      if (!sameValue(value[sub], now[sub])) props[`${key}.${sub}`] = value[sub] === undefined ? null : value[sub];
    }
  }
  return changed ? ({ ...op, props } as Op) : op;
}

export function rebasePanelOps(ops: readonly Op[], shown: Document | null, live: Document | null, own?: OwnWrites): PanelRebase {
  const out: Op[] = [];
  const forced: Op[] = [];
  const conflicts: PanelConflict[] = [];
  for (const op of ops) {
    if (op.op !== "update" || op.id === undefined || !shown || !live || shown === live) {
      out.push(op);
      continue;
    }
    const id = op.id;
    const before = shown.nodes[id] as unknown as Record<string, unknown> | undefined;
    const now = live.nodes[id] as unknown as Record<string, unknown> | undefined;
    if (!before || !now || before === now) {
      out.push(op);
      continue;
    }
    const mine = op.props as Record<string, unknown>;
    const ownNode = own?.get(id);
    const props: Record<string, unknown> = {};
    const forcedProps: Record<string, unknown> = {};
    for (const key of Object.keys(mine)) {
      const found: PanelConflict["path"][] = [];
      const merged = merge(before[key], mine[key], now[key], ownNode && Object.hasOwn(ownNode, key) ? ownNode[key] : NONE, [key], found);
      // The person did not change this one: the live value is already there.
      if (!sameValue(merged.value, now[key])) props[key] = merged.value === undefined ? null : merged.value;
      if (found.length > 0) {
        forcedProps[key] = merged.forced === undefined ? null : merged.forced;
        for (const path of found) conflicts.push({ id, path });
      }
    }
    if (Object.keys(props).length > 0) out.push({ ...op, props } as Op);
    if (Object.keys(forcedProps).length > 0) forced.push({ op: "update", id, props: forcedProps } as Op);
  }
  return { ops: out, conflicts, forced };
}

/** Records what `ops` will write, so the echo of a write the panel has not shown yet is not taken for someone else's change. */
export function rememberWrites(own: OwnWrites, ops: readonly Op[]) {
  for (const op of ops) {
    if (op.op !== "update") continue;
    const ids = op.id !== undefined ? [op.id] : (op.ids ?? []);
    for (const id of ids) {
      const entry = own.get(id) ?? {};
      for (const [key, value] of Object.entries(op.props as Record<string, unknown>)) {
        const dot = key.indexOf(".");
        if (dot < 0) {
          entry[key] = value;
          continue;
        }
        const field = key.slice(0, dot);
        const prev = entry[field];
        entry[field] = { ...(isRecord(prev) ? prev : {}), [key.slice(dot + 1)]: value };
      }
      own.set(id, entry);
    }
  }
}
