import { safeHref, type Document, type Node } from "./schema.js";
import type { NodeInput, Op } from "./ops.js";

export type LiveDataFormat = "json" | "csv" | "tsv";
export type LiveDataFormatInput = "auto" | LiveDataFormat;
export type LiveDataProperty = "text" | "src" | "fill" | "href";
export type LiveDataBindingKind = "template" | "explicit" | "name-match";
export type LiveDataApplyMode = "fill" | "repeat";

export interface LiveDataDataset {
  format: LiveDataFormat;
  columns: string[];
  rows: Record<string, string>[];
  totalRows: number;
  truncated: boolean;
  detectedPath?: string;
}

export interface LiveDataBinding {
  nodeId: string;
  nodeName: string;
  nodeType: Node["type"];
  property: LiveDataProperty;
  field: string;
  kind: LiveDataBindingKind;
  matched: boolean;
  template?: string;
  sampleValue?: string;
}

export interface LiveDataInspection {
  bindings: LiveDataBinding[];
  containerMode: "single" | "list" | "multi";
  itemCount: number;
  canRepeat: boolean;
}

export interface LiveDataApplyOptions {
  mode?: LiveDataApplyMode;
  startRow?: number;
  maxRepeat?: number;
  cycle?: boolean;
  /** Optional explicit mapping overrides from nodeId -> dataset column name (empty string disables). */
  overrides?: Readonly<Record<string, string>>;
}

export interface LiveDataApplyResult {
  ops: Op[];
  updatedNodes: number;
  createdNodes: number;
  rowsApplied: number;
  warnings: string[];
}

export const LIVE_DATA_DEFAULT_MAX_ROWS = 500;
export const LIVE_DATA_DEFAULT_MAX_REPEAT = 25;
export const LIVE_DATA_HARD_MAX_REPEAT = 100;

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const WELL_KNOWN_ARRAY_KEYS = ["data", "items", "results", "rows", "records", "entries", "values", "products", "users", "list"];
const EXPLICIT_PREFIXES = new Set(["fill", "color", "href", "src", "text", "data"]);
const EXPLICIT_FIELD_RE = /^[A-Za-z0-9_.\-[\] ]+$/;
const IMAGE_SRC_RE = /^(?:https?:|data:image\/|\$[\w.-]+$)/;
const COLOR_FORBIDDEN_RE = /[;{}<>]/;
const COLOR_HINT_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(|var\(--|\$[A-Za-z0-9_.-]+)$/i;

/** Linear-time mustache scanner (`{{field}}`) avoiding regex backtracking on adversarial inputs. */
function extractMustacheFields(text: string): string[] {
  const fields: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    const start = text.indexOf("{{", pos);
    if (start === -1) break;
    const end = text.indexOf("}}", start + 2);
    if (end === -1) break;
    const innerStart = Math.max(start, text.lastIndexOf("{{", end - 2));
    const inner = text.slice(innerStart + 2, end);
    if (!inner.includes("{") && !inner.includes("}")) {
      const field = inner.trim();
      if (field && !fields.includes(field)) fields.push(field);
    }
    pos = end + 2;
  }
  return fields;
}

/** Linear-time mustache replacer matching `extractMustacheFields`. */
function replaceMustacheFields(template: string, replacer: (full: string, field: string) => string): string {
  let out = "";
  let pos = 0;
  while (pos < template.length) {
    const start = template.indexOf("{{", pos);
    if (start === -1) {
      out += template.slice(pos);
      break;
    }
    const end = template.indexOf("}}", start + 2);
    if (end === -1) {
      out += template.slice(pos);
      break;
    }
    const innerStart = Math.max(start, template.lastIndexOf("{{", end - 2));
    const inner = template.slice(innerStart + 2, end);
    if (!inner.includes("{") && !inner.includes("}")) {
      out += template.slice(pos, innerStart);
      const field = inner.trim();
      const full = template.slice(innerStart, end + 2);
      out += field ? replacer(full, field) : full;
    } else {
      out += template.slice(pos, end + 2);
    }
    pos = end + 2;
  }
  return out;
}

/** Linear-time parser for explicit layer bindings (`{{field}}`, `#field`, `<prefix>:<field>`). */
function parseExplicitLayerBinding(rawName: string): { prefix: string; field: string } | null {
  let prefix = "";
  let field = "";
  if (rawName.startsWith("{{") && rawName.endsWith("}}") && rawName.length > 4) {
    const inner = rawName.slice(2, -2);
    if (inner.includes("{") || inner.includes("}")) return null;
    field = inner.trim();
  } else if (rawName.startsWith("#")) {
    field = rawName.slice(1).trim();
  } else {
    const colon = rawName.indexOf(":");
    if (colon <= 0) return null;
    const candidatePrefix = rawName.slice(0, colon).trim().toLowerCase();
    if (!EXPLICIT_PREFIXES.has(candidatePrefix)) return null;
    prefix = candidatePrefix;
    field = rawName.slice(colon + 1).trim();
  }
  if (!field || !EXPLICIT_FIELD_RE.test(field)) return null;
  return { prefix, field };
}

/**
 * Normalizes a Google Sheets share/edit/pubhtml URL into a direct CSV export URL.
 * Non-Google-Sheets URLs are returned unchanged.
 */
export function normalizeLiveDataUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (parsed.hostname.toLowerCase() !== "docs.google.com") return trimmed;
  const match = parsed.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (!match) return trimmed;
  const sheetId = match[1];
  // Already an export URL — preserve as-is.
  if (parsed.pathname.includes("/export")) return trimmed;
  let gid = parsed.searchParams.get("gid") ?? "";
  if (!gid && parsed.hash) {
    const hashMatch = parsed.hash.match(/gid=(\d+)/);
    if (hashMatch?.[1]) gid = hashMatch[1];
  }
  const out = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export`);
  out.searchParams.set("format", "csv");
  if (gid && /^\d+$/.test(gid)) out.searchParams.set("gid", gid);
  return out.toString();
}

export function normalizeFieldKey(key: string): string {
  const snake = key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  let start = 0;
  let end = snake.length;
  while (start < end && snake[start] === "_") start++;
  while (end > start && snake[end - 1] === "_") end--;
  return snake.slice(start, end);
}

function resolveJsonPath(root: unknown, path: string): unknown {
  const trimmed = path.trim();
  if (!trimmed) return root;
  const segments: string[] = [];
  const tokenRe = /([^.[\]]+)|\[(\d+|"[^"]*"|'[^']*')\]/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    const seg = match[1] ?? (match[2] ?? "").replace(/^['"]|['"]$/g, "");
    if (!seg) continue;
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      throw new Error(`invalid JSON path segment "${seg}"`);
    }
    segments.push(seg);
  }
  let cur: unknown = root;
  for (const seg of segments) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else {
      const rec = cur as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, seg)) return undefined;
      cur = rec[seg];
    }
  }
  return cur;
}

function scalarToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => (item !== null && typeof item === "object" ? JSON.stringify(item) : scalarToString(item)))
      .filter((s) => s.length > 0)
      .join(", ");
  }
  return JSON.stringify(value);
}

function flattenObject(obj: Record<string, unknown>, prefix = "", depth = 0, out: Record<string, string> = {}): Record<string, string> {
  if (depth > 4) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_PATH_SEGMENTS.has(k)) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      flattenObject(v as Record<string, unknown>, key, depth + 1, out);
    } else {
      out[key] = scalarToString(v);
    }
  }
  return out;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function extractJsonRows(parsed: unknown, jsonPath?: string): { items: unknown[]; detectedPath?: string } {
  if (jsonPath && jsonPath.trim()) {
    const resolved = resolveJsonPath(parsed, jsonPath);
    if (resolved === undefined) throw new Error(`JSON path "${jsonPath.trim()}" not found`);
    if (Array.isArray(resolved)) return { items: resolved, detectedPath: jsonPath.trim() };
    if (isPlainRecord(resolved)) return { items: [resolved], detectedPath: jsonPath.trim() };
    return { items: [{ value: resolved }], detectedPath: jsonPath.trim() };
  }
  if (Array.isArray(parsed)) return { items: parsed };
  if (isPlainRecord(parsed)) {
    for (const key of WELL_KNOWN_ARRAY_KEYS) {
      const candidate = parsed[key];
      if (Array.isArray(candidate) && candidate.length > 0 && isPlainRecord(candidate[0])) {
        return { items: candidate, detectedPath: key };
      }
    }
    for (const [key, candidate] of Object.entries(parsed)) {
      if (Array.isArray(candidate) && candidate.length > 0 && isPlainRecord(candidate[0])) {
        return { items: candidate, detectedPath: key };
      }
    }
    return { items: [parsed] };
  }
  throw new Error("JSON root must be an object or array of objects");
}

function detectDelimiter(text: string): "," | "\t" | ";" {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  let inQuotes = false;
  const counts: Record<"," | "\t" | ";", number> = { ",": 0, "\t": 0, ";": 0 };
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (ch === "," || ch === "\t" || ch === ";")) {
      counts[ch]++;
    }
  }
  if (counts["\t"] > counts[","] && counts["\t"] >= counts[";"]) return "\t";
  if (counts[";"] > counts[","] && counts[";"] > counts["\t"]) return ";";
  return ",";
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.length > 1 || (row[0] ?? "").trim() !== "") rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.length > 1 || (row[0] ?? "").trim() !== "") rows.push(row);
  }
  return rows;
}

/**
 * Parses raw JSON, CSV, or TSV text into a normalized tabular LiveDataDataset.
 */
export function parseLiveDataText(
  raw: string,
  opts: { format?: LiveDataFormatInput; jsonPath?: string; maxRows?: number } = {},
): LiveDataDataset {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) throw new Error("data source is empty");

  const maxRows = Math.max(1, Math.min(opts.maxRows ?? LIVE_DATA_DEFAULT_MAX_ROWS, 5000));
  const wanted = opts.format ?? "auto";

  const tryJson = wanted === "json" || (wanted === "auto" && (cleaned.startsWith("{") || cleaned.startsWith("[")));
  if (tryJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      if (wanted === "json") {
        throw new Error(`invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
      }
      parsed = undefined;
    }
    if (parsed !== undefined) {
      const { items, detectedPath } = extractJsonRows(parsed, opts.jsonPath);
      if (items.length === 0) throw new Error("JSON dataset contains no rows");
      const totalRows = items.length;
      const truncated = totalRows > maxRows;
      const slice = truncated ? items.slice(0, maxRows) : items;
      const colSet = new Set<string>();
      const rows: Record<string, string>[] = slice.map((item) => {
        const flat = isPlainRecord(item) ? flattenObject(item) : { value: scalarToString(item) };
        for (const k of Object.keys(flat)) colSet.add(k);
        return flat;
      });
      const columns = [...colSet];
      if (columns.length === 0) throw new Error("JSON rows have no fields");
      return { format: "json", columns, rows, totalRows, truncated, ...(detectedPath ? { detectedPath } : {}) };
    }
  }

  const delimiter = wanted === "tsv" ? "\t" : wanted === "csv" ? "," : detectDelimiter(cleaned);
  const format: LiveDataFormat = delimiter === "\t" ? "tsv" : "csv";
  const grid = parseDelimited(cleaned, delimiter);
  if (grid.length < 2) {
    throw new Error(`${format.toUpperCase()} needs a header row and at least one data row`);
  }

  const headerCounts = new Map<string, number>();
  const headerRow = grid[0] ?? [];
  const columns = headerRow.map((rawHeader, idx) => {
    const base = rawHeader.trim() || `col_${idx + 1}`;
    const seen = headerCounts.get(base) ?? 0;
    headerCounts.set(base, seen + 1);
    return seen === 0 ? base : `${base}_${seen + 1}`;
  });

  const dataGrid = grid.slice(1);
  const totalRows = dataGrid.length;
  const truncated = totalRows > maxRows;
  const slice = truncated ? dataGrid.slice(0, maxRows) : dataGrid;
  const rows: Record<string, string>[] = slice.map((cells) => {
    const rec: Record<string, string> = {};
    for (let i = 0; i < columns.length; i++) {
      const colName = columns[i];
      if (colName !== undefined) rec[colName] = (cells[i] ?? "").trim();
    }
    return rec;
  });
  return { format, columns, rows, totalRows, truncated };
}

function buildColumnLookup(columns: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const col of columns) {
    map.set(col, col);
    const lower = col.toLowerCase();
    if (!map.has(lower)) map.set(lower, col);
    const norm = normalizeFieldKey(col);
    if (norm && !map.has(norm)) map.set(norm, col);
  }
  return map;
}

function lookupColumn(field: string, colLookup: Map<string, string>): string | undefined {
  return colLookup.get(field) ?? colLookup.get(field.toLowerCase()) ?? colLookup.get(normalizeFieldKey(field));
}

function defaultPropertyForNode(node: Node): LiveDataProperty | null {
  if (node.type === "text" || node.type === "shape") return "text";
  if (node.type === "image") return "src";
  if (node.type === "rect" || node.type === "ellipse" || node.type === "frame" || node.type === "path") return "fill";
  return null;
}

function detectNodeBindings(
  node: Node,
  colLookup: Map<string, string> | null,
  overrides?: Readonly<Record<string, string>>,
): LiveDataBinding[] {
  const out: LiveDataBinding[] = [];
  const override = overrides?.[node.id];

  if (override !== undefined) {
    if (override === "") return out;
    const prop = defaultPropertyForNode(node);
    if (!prop) return out;
    const matchedCol = colLookup ? lookupColumn(override, colLookup) : undefined;
    out.push({
      nodeId: node.id,
      nodeName: node.name ?? node.id,
      nodeType: node.type,
      property: prop,
      field: matchedCol ?? override,
      kind: "explicit",
      matched: Boolean(matchedCol),
    });
    return out;
  }

  // 1. Mustache template in text / shape text content.
  if ((node.type === "text" || node.type === "shape") && typeof node.text === "string" && node.text.includes("{{")) {
    const fields = extractMustacheFields(node.text);
    if (fields.length > 0) {
      const matched = colLookup ? fields.some((f) => Boolean(lookupColumn(f, colLookup))) : false;
      out.push({
        nodeId: node.id,
        nodeName: node.name ?? node.id,
        nodeType: node.type,
        property: "text",
        field: fields.join(", "),
        kind: "template",
        matched,
        template: node.text,
      });
      return out;
    }
  }

  // 2. Explicit layer name binding ({{field}}, #field, data:field, fill:field, color:field, href:field, src:field, text:field).
  const rawName = (node.name ?? "").trim();
  if (rawName) {
    const explicit = parseExplicitLayerBinding(rawName);
    if (explicit) {
      const { prefix, field } = explicit;
      let property: LiveDataProperty | null = null;
      if (prefix === "fill" || prefix === "color") property = "fill";
      else if (prefix === "href") property = "href";
      else if (prefix === "src") property = node.type === "image" ? "src" : null;
      else if (prefix === "text") property = node.type === "text" || node.type === "shape" ? "text" : null;
      else property = defaultPropertyForNode(node);

      if (property && field) {
        const matchedCol = colLookup ? lookupColumn(field, colLookup) : undefined;
        out.push({
          nodeId: node.id,
          nodeName: rawName,
          nodeType: node.type,
          property,
          field: matchedCol ?? field,
          kind: "explicit",
          matched: Boolean(matchedCol),
        });
        return out;
      }
    }

    // 3. Implicit layer-name match for text, shape, and image nodes when dataset is available.
    if (colLookup && (node.type === "text" || node.type === "shape" || node.type === "image")) {
      const matchedCol = lookupColumn(rawName, colLookup);
      if (matchedCol) {
        out.push({
          nodeId: node.id,
          nodeName: rawName,
          nodeType: node.type,
          property: node.type === "image" ? "src" : "text",
          field: matchedCol,
          kind: "name-match",
          matched: true,
        });
      }
    }
  }

  return out;
}

function collectSubtreeBindings(
  doc: Document,
  rootId: string,
  colLookup: Map<string, string> | null,
  overrides?: Readonly<Record<string, string>>,
): LiveDataBinding[] {
  const result: LiveDataBinding[] = [];
  const visited = new Set<string>();
  const walk = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = doc.nodes[id];
    if (!node) return;
    if (node.type !== "page") {
      result.push(...detectNodeBindings(node, colLookup, overrides));
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const childId of node.children) walk(childId);
    }
  };
  walk(rootId);
  return result;
}

function resolveTargetItems(
  doc: Document,
  targetIds: readonly string[],
  colLookup: Map<string, string> | null,
  overrides?: Readonly<Record<string, string>>,
): { mode: "single" | "list" | "multi"; items: string[] } {
  const valid = targetIds.filter((id) => Boolean(doc.nodes[id]));
  if (valid.length === 0) return { mode: "single", items: [] };
  if (valid.length > 1) return { mode: "multi", items: valid };

  const firstId = valid[0];
  const root = firstId ? doc.nodes[firstId] : undefined;
  if (root && (root.type === "frame" || root.type === "group" || root.type === "page") && Array.isArray(root.children) && root.children.length >= 2) {
    // 1. Container of repeated sub-containers (e.g., list/grid of cards).
    const containerChildren = root.children.filter((cid: string) => {
      const child = doc.nodes[cid];
      if (!child || (child.type !== "frame" && child.type !== "group")) return false;
      return collectSubtreeBindings(doc, cid, colLookup, overrides).some((b) => colLookup === null || b.matched);
    });
    if (containerChildren.length >= 2) {
      return { mode: "list", items: containerChildren };
    }
    // 2. Container of repeated leaf items sharing the exact same bound field (e.g., a vertical list of `#name` texts).
    const leafChildBindings = root.children
      .map((cid: string) => {
        const child = doc.nodes[cid];
        return { cid, bindings: child ? detectNodeBindings(child, colLookup, overrides).filter((b) => colLookup === null || b.matched) : [] };
      })
      .filter((entry) => entry.bindings.length === 1);
    if (leafChildBindings.length >= 2) {
      const firstField = leafChildBindings[0]?.bindings[0]?.field;
      if (firstField && leafChildBindings.every((entry) => entry.bindings[0]?.field === firstField)) {
        return { mode: "list", items: leafChildBindings.map((entry) => entry.cid) };
      }
    }
  }
  return { mode: "single", items: valid };
}

function resolveBindingValue(
  binding: LiveDataBinding,
  row: Record<string, string>,
  colLookup: Map<string, string>,
): { value: string; matched: boolean } {
  if (binding.kind === "template" && binding.template !== undefined) {
    let anyMatched = false;
    const value = replaceMustacheFields(binding.template, (full, rawField) => {
      const col = lookupColumn(rawField, colLookup);
      if (!col) return full;
      anyMatched = true;
      return row[col] ?? "";
    });
    return { value, matched: anyMatched };
  }
  const col = lookupColumn(binding.field, colLookup);
  if (!col) return { value: "", matched: false };
  return { value: row[col] ?? "", matched: true };
}

function validatePropValue(
  binding: LiveDataBinding,
  value: string,
): { props: Record<string, unknown> } | { warning: string } {
  switch (binding.property) {
    case "text":
      return { props: { text: value } };
    case "src": {
      const trimmed = value.trim();
      if (!trimmed || !IMAGE_SRC_RE.test(trimmed)) {
        return { warning: `skipped image "${binding.nodeName}": value "${trimmed.slice(0, 48)}" is not http(s), data:image/, or $asset` };
      }
      return { props: { src: trimmed } };
    }
    case "fill": {
      const trimmed = value.trim();
      if (!trimmed || COLOR_FORBIDDEN_RE.test(trimmed) || !COLOR_HINT_RE.test(trimmed)) {
        return { warning: `skipped fill "${binding.nodeName}": value "${trimmed.slice(0, 48)}" is not a valid color or token` };
      }
      return { props: { fill: trimmed } };
    }
    case "href": {
      const trimmed = value.trim();
      if (!trimmed || !safeHref(trimmed)) {
        return { warning: `skipped href "${binding.nodeName}": value "${trimmed.slice(0, 48)}" is not a safe URL` };
      }
      return { props: { href: trimmed } };
    }
  }
}

/**
 * Inspects selected target node(s) and returns all discovered data bindings plus
 * sample values from row 0 of the dataset (when provided).
 */
export function inspectLiveDataBindings(
  doc: Document,
  targetIds: readonly string[],
  dataset?: LiveDataDataset | null,
  startRow = 0,
  overrides?: Readonly<Record<string, string>>,
): LiveDataInspection {
  const colLookup = dataset ? buildColumnLookup(dataset.columns) : null;
  const { mode, items } = resolveTargetItems(doc, targetIds, colLookup, overrides);
  const sampleRow = dataset && dataset.rows.length > 0 ? (dataset.rows[Math.max(0, Math.min(startRow, dataset.rows.length - 1))] ?? null) : null;

  const inspectIds = mode === "list" && items[0] !== undefined ? [items[0]] : items;
  const bindings: LiveDataBinding[] = [];
  for (const id of inspectIds) {
    for (const b of collectSubtreeBindings(doc, id, colLookup, overrides)) {
      if (sampleRow && colLookup) {
        const resolved = resolveBindingValue(b, sampleRow, colLookup);
        bindings.push({ ...b, matched: resolved.matched, sampleValue: resolved.matched ? resolved.value : undefined });
      } else {
        bindings.push(b);
      }
    }
  }

  const singleTargetId = targetIds.length === 1 ? targetIds[0] : undefined;
  const singleTarget = singleTargetId ? doc.nodes[singleTargetId] : undefined;
  const canRepeat = Boolean(singleTarget && singleTarget.type !== "page");

  return {
    bindings,
    containerMode: mode,
    itemCount: items.length,
    canRepeat,
  };
}

function cloneNodeToInput(
  doc: Document,
  nodeId: string,
  row: Record<string, string>,
  colLookup: Map<string, string>,
  overrides: Readonly<Record<string, string>> | undefined,
  warnings: string[],
  offset?: { dx: number; dy: number },
): { input: NodeInput; nodeCount: number } {
  const node = doc.nodes[nodeId];
  if (!node) throw new Error(`missing node "${nodeId}"`);
  const raw = { ...(node as unknown as Record<string, unknown>) };
  delete raw.id;
  delete raw.parentId;
  delete raw.children;
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) delete raw[k];
  }

  if (offset) {
    if (typeof raw.x === "number") raw.x = Math.round((raw.x + offset.dx) * 100) / 100;
    if (typeof raw.y === "number") raw.y = Math.round((raw.y + offset.dy) * 100) / 100;
  }

  const bindings = detectNodeBindings(node, colLookup, overrides);
  for (const b of bindings) {
    const resolved = resolveBindingValue(b, row, colLookup);
    if (!resolved.matched) continue;
    const validated = validatePropValue(b, resolved.value);
    if ("warning" in validated) {
      warnings.push(validated.warning);
    } else {
      Object.assign(raw, validated.props);
    }
  }

  let nodeCount = 1;
  if ("children" in node && Array.isArray(node.children) && node.children.length > 0) {
    const children: NodeInput[] = [];
    for (const cid of node.children) {
      if (!doc.nodes[cid]) continue;
      const cloned = cloneNodeToInput(doc, cid, row, colLookup, overrides, warnings);
      children.push(cloned.input);
      nodeCount += cloned.nodeCount;
    }
    raw.children = children;
  }

  return { input: raw as NodeInput, nodeCount };
}

function numericDimension(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Builds atomic applyOps operations to populate existing layers ("fill") or
 * clone a template node across dataset rows ("repeat").
 */
export function buildLiveDataOps(
  doc: Document,
  targetIds: readonly string[],
  dataset: LiveDataDataset,
  opts: LiveDataApplyOptions = {},
): LiveDataApplyResult {
  if (dataset.rows.length === 0) {
    return { ops: [], updatedNodes: 0, createdNodes: 0, rowsApplied: 0, warnings: ["dataset has no rows"] };
  }
  const colLookup = buildColumnLookup(dataset.columns);
  const startRow = Math.max(0, Math.min(opts.startRow ?? 0, dataset.rows.length - 1));
  const mode: LiveDataApplyMode = opts.mode ?? "fill";
  const cycle = opts.cycle ?? true;
  const warnings: string[] = [];
  const ops: Op[] = [];

  if (mode === "repeat") {
    const templateId = targetIds.length === 1 ? targetIds[0] : undefined;
    if (!templateId) {
      throw new Error("repeat mode requires exactly one selected template node");
    }
    const template = doc.nodes[templateId];
    if (!template || template.type === "page") {
      throw new Error("cannot repeat a page or missing node");
    }

    const maxRepeat = Math.max(1, Math.min(opts.maxRepeat ?? LIVE_DATA_DEFAULT_MAX_REPEAT, LIVE_DATA_HARD_MAX_REPEAT));
    const available = dataset.rows.length - startRow;
    const count = Math.min(available, maxRepeat);
    if (available > maxRepeat) {
      warnings.push(`capped repeat to ${maxRepeat} of ${available} rows`);
    }

    // Row 0 updates the template in place.
    const row0 = dataset.rows[startRow];
    let updatedNodes = 0;
    if (row0) {
      for (const b of collectSubtreeBindings(doc, templateId, colLookup, opts.overrides)) {
        const resolved = resolveBindingValue(b, row0, colLookup);
        if (!resolved.matched) continue;
        const validated = validatePropValue(b, resolved.value);
        if ("warning" in validated) {
          warnings.push(validated.warning);
          continue;
        }
        ops.push({ op: "update", id: b.nodeId, props: validated.props });
        updatedNodes++;
      }
    }

    // Rows 1..count-1 clone the template into the same parent.
    const parentId = template.parentId ?? null;
    const parent = parentId ? doc.nodes[parentId] : undefined;
    const siblings = parent && "children" in parent && Array.isArray(parent.children) ? parent.children : doc.rootIds;
    const baseIndex = siblings.indexOf(templateId);
    const parentHasAutoLayout = Boolean(parent && "layout" in parent && parent.layout && parent.layout.mode && parent.layout.mode !== "none");
    const tmplW = numericDimension("width" in template ? template.width : undefined, 240);
    const tmplH = numericDimension("height" in template ? template.height : undefined, 160);
    const stepHorizontal = tmplW < tmplH * 0.85;
    const gap = 16;

    let createdNodes = 0;
    for (let i = 1; i < count; i++) {
      const row = dataset.rows[startRow + i];
      if (!row) continue;
      const offset = parentHasAutoLayout
        ? undefined
        : stepHorizontal
          ? { dx: i * (tmplW + gap), dy: 0 }
          : { dx: 0, dy: i * (tmplH + gap) };
      const { input, nodeCount } = cloneNodeToInput(doc, templateId, row, colLookup, opts.overrides, warnings, offset);
      const createOp: Op = {
        op: "create",
        node: input,
        parentId,
        ...(baseIndex >= 0 ? { index: baseIndex + i } : {}),
      };
      ops.push(createOp);
      createdNodes += nodeCount;
    }

    return { ops, updatedNodes, createdNodes, rowsApplied: count, warnings };
  }

  // Fill mode: populate existing target(s) or repeated child items in a container.
  const { items } = resolveTargetItems(doc, targetIds, colLookup, opts.overrides);
  let updatedNodes = 0;
  let rowsApplied = 0;

  for (let i = 0; i < items.length; i++) {
    const itemId = items[i];
    if (!itemId) continue;
    const rowIdx = startRow + i;
    if (!cycle && rowIdx >= dataset.rows.length) break;
    const row = dataset.rows[rowIdx % dataset.rows.length];
    if (!row) continue;
    const bindings = collectSubtreeBindings(doc, itemId, colLookup, opts.overrides);
    let itemUpdated = false;
    for (const b of bindings) {
      const resolved = resolveBindingValue(b, row, colLookup);
      if (!resolved.matched) continue;
      const validated = validatePropValue(b, resolved.value);
      if ("warning" in validated) {
        warnings.push(validated.warning);
        continue;
      }
      ops.push({ op: "update", id: b.nodeId, props: validated.props });
      updatedNodes++;
      itemUpdated = true;
    }
    if (itemUpdated) rowsApplied++;
  }

  return { ops, updatedNodes, createdNodes: 0, rowsApplied, warnings };
}
