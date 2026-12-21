import { TokenMeta, TokenTypeName, type Document } from "./schema.js";
import type { Op } from "./ops.js";

/**
 * Portable JSON bundle for copying design tokens, modes, and token metadata between files/workspaces.
 * Library provenance (`library`) is stripped so copied tokens become editable local tokens in the target.
 */
export type TokenBundle = {
  paprikaTokens: 1;
  tokens: Record<string, string | number>;
  modes?: Record<string, Record<string, string | number>>;
  tokenMeta?: Record<string, { type?: TokenTypeName; collection?: string }>;
};

export type CopyTokensPlan = {
  ops: Op[];
  copied: string[];
  skipped: string[];
  modes: string[];
};

const VALID_TOKEN_TYPES = new Set<string>(TokenTypeName.options);

export function exportTokenBundle(doc: Document, names?: readonly string[]): TokenBundle {
  const filter = names && names.length > 0 ? new Set(names) : null;
  const tokens: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(doc.tokens)) {
    if (filter && !filter.has(k)) continue;
    tokens[k] = v;
  }

  const modes: Record<string, Record<string, string | number>> = {};
  for (const [modeName, entries] of Object.entries(doc.modes ?? {})) {
    const picked: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(entries)) {
      if (filter && !filter.has(k)) continue;
      picked[k] = v;
    }
    if (Object.keys(picked).length > 0) modes[modeName] = picked;
  }

  const tokenMeta: Record<string, { type?: TokenTypeName; collection?: string }> = {};
  for (const [k, meta] of Object.entries(doc.tokenMeta ?? {})) {
    if (filter && !filter.has(k)) continue;
    if (!(k in tokens) && !Object.values(modes).some((m) => k in m)) continue;
    const clean: { type?: TokenTypeName; collection?: string } = {};
    if (meta.type) clean.type = meta.type;
    if (meta.collection) clean.collection = meta.collection;
    if (clean.type || clean.collection) tokenMeta[k] = clean;
  }

  return {
    paprikaTokens: 1,
    tokens,
    ...(Object.keys(modes).length > 0 ? { modes } : {}),
    ...(Object.keys(tokenMeta).length > 0 ? { tokenMeta } : {}),
  };
}

export function parseTokenBundle(input: unknown): { bundle: TokenBundle } | { error: string } {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { error: "invalid JSON" };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "expected a JSON object with a tokens map" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.paprikaTokens !== undefined && obj.paprikaTokens !== 1) {
    return { error: `unsupported paprikaTokens version: ${String(obj.paprikaTokens)}` };
  }
  const tokensRaw = obj.tokens;
  if (!tokensRaw || typeof tokensRaw !== "object" || Array.isArray(tokensRaw)) {
    return { error: "missing tokens object" };
  }
  const tokens: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(tokensRaw as Record<string, unknown>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") return { error: `invalid token name "${k}"` };
    if (typeof v !== "string" && (typeof v !== "number" || !Number.isFinite(v))) {
      return { error: `token "${k}" must be a string or finite number` };
    }
    tokens[k] = v;
  }

  const modes: Record<string, Record<string, string | number>> = {};
  if (obj.modes !== undefined) {
    if (!obj.modes || typeof obj.modes !== "object" || Array.isArray(obj.modes)) {
      return { error: "modes must be an object" };
    }
    for (const [modeName, entries] of Object.entries(obj.modes as Record<string, unknown>)) {
      if (modeName === "__proto__" || modeName === "constructor" || modeName === "prototype") {
        return { error: `invalid mode name "${modeName}"` };
      }
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
        return { error: `mode "${modeName}" must be an object` };
      }
      const modeMap: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(entries as Record<string, unknown>)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") return { error: `invalid token name "${k}"` };
        if (typeof v !== "string" && (typeof v !== "number" || !Number.isFinite(v))) {
          return { error: `mode "${modeName}" token "${k}" must be a string or finite number` };
        }
        modeMap[k] = v;
      }
      if (Object.keys(modeMap).length > 0) modes[modeName] = modeMap;
    }
  }

  const tokenMeta: Record<string, { type?: TokenTypeName; collection?: string }> = {};
  if (obj.tokenMeta !== undefined) {
    if (!obj.tokenMeta || typeof obj.tokenMeta !== "object" || Array.isArray(obj.tokenMeta)) {
      return { error: "tokenMeta must be an object" };
    }
    for (const [k, m] of Object.entries(obj.tokenMeta as Record<string, unknown>)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") return { error: `invalid tokenMeta key "${k}"` };
      if (!m || typeof m !== "object" || Array.isArray(m)) return { error: `tokenMeta["${k}"] must be an object` };
      const parsed = TokenMeta.safeParse(m);
      if (!parsed.success) {
        return { error: `invalid tokenMeta for "${k}"` };
      }
      const clean: { type?: TokenTypeName; collection?: string } = {};
      if (parsed.data.type && VALID_TOKEN_TYPES.has(parsed.data.type)) clean.type = parsed.data.type;
      if (parsed.data.collection) clean.collection = parsed.data.collection;
      if (clean.type || clean.collection) tokenMeta[k] = clean;
    }
  }

  return {
    bundle: {
      paprikaTokens: 1,
      tokens,
      ...(Object.keys(modes).length > 0 ? { modes } : {}),
      ...(Object.keys(tokenMeta).length > 0 ? { tokenMeta } : {}),
    },
  };
}

export function planCopyTokensOps(
  targetDoc: Document,
  bundle: TokenBundle,
  opts: { overwrite?: boolean; names?: readonly string[] } = {},
): CopyTokensPlan {
  const overwrite = opts.overwrite === true;
  const filter = opts.names && opts.names.length > 0 ? new Set(opts.names) : null;

  const existing = new Set<string>(Object.keys(targetDoc.tokens));
  for (const m of Object.values(targetDoc.modes ?? {})) {
    for (const k of Object.keys(m)) existing.add(k);
  }

  const allSourceNames = new Set<string>(Object.keys(bundle.tokens));
  for (const m of Object.values(bundle.modes ?? {})) {
    for (const k of Object.keys(m)) allSourceNames.add(k);
  }

  const copied: string[] = [];
  const skipped: string[] = [];
  const allowed = new Set<string>();
  for (const name of allSourceNames) {
    if (filter && !filter.has(name)) continue;
    if (!overwrite && existing.has(name)) {
      skipped.push(name);
      continue;
    }
    allowed.add(name);
    copied.push(name);
  }

  if (allowed.size === 0) {
    return { ops: [], copied, skipped, modes: [] };
  }

  const ops: Op[] = [];

  // Write all base tokens first (untyped) so cross-references, `calc()`, and `color-mix()` chains
  // across different types/collections resolve cleanly before per-group metadata is applied.
  const baseTokens: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(bundle.tokens)) {
    if (allowed.has(k)) baseTokens[k] = v;
  }
  if (Object.keys(baseTokens).length > 0) {
    ops.push({ op: "set_tokens", tokens: baseTokens });
  }

  // Write modes next so mode-only tokens also exist before metadata assignment.
  const copiedModes: string[] = [];
  for (const [modeName, entries] of Object.entries(bundle.modes ?? {})) {
    const modeTokens: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(entries)) {
      if (allowed.has(k)) modeTokens[k] = v;
    }
    if (Object.keys(modeTokens).length > 0) {
      copiedModes.push(modeName);
      ops.push({ op: "set_tokens", mode: modeName, tokens: modeTokens });
    }
  }

  // Group metadata by (type, collection) so each group becomes one compact `set_tokens` op.
  const metaGroups = new Map<string, { type?: TokenTypeName; collection?: string; tokens: Record<string, string | number> }>();
  for (const name of allowed) {
    const meta = bundle.tokenMeta?.[name];
    if (!meta || (!meta.type && !meta.collection)) continue;
    const baseVal = bundle.tokens[name];
    if (baseVal === undefined) continue;
    const key = `${meta.type ?? ""}\0${meta.collection ?? ""}`;
    let group = metaGroups.get(key);
    if (!group) {
      group = { ...(meta.type ? { type: meta.type } : {}), ...(meta.collection ? { collection: meta.collection } : {}), tokens: {} };
      metaGroups.set(key, group);
    }
    group.tokens[name] = baseVal;
  }
  for (const group of metaGroups.values()) {
    ops.push({
      op: "set_tokens",
      tokens: group.tokens,
      ...(group.type ? { type: group.type } : {}),
      ...(group.collection ? { collection: group.collection } : {}),
    });
  }

  return { ops, copied, skipped, modes: copiedModes };
}
