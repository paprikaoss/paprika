import { knownKeys, type Node } from "./schema.js";

export const MAX_OPS = 1000;
export const MAX_EXPANDED_OPS = 2000;
export const MAX_CREATED_NODES = 5000;
export const MAX_COLLECTED_ERRORS = 20;
export const REF_PREFIX = "$ref:";
export const REF_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface OpErrorDetail {
  opIndex: number;
  op?: string;
  nodeId?: string;
  field?: string;
  code: string;
  message: string;
  suggestion?: string;
}

const FIELD_ALIASES: Record<string, string> = {
  cornerRadius: "radius",
  borderRadius: "radius",
  background: "fill",
  backgroundColor: "fill",
  bg: "fill",
  bgColor: "fill",
  border: "stroke",
  borderColor: "stroke",
  borderWidth: "stroke",
  fontColor: "color",
  textColor: "color",
  foreground: "color",
  content: "text",
  value: "text",
  label: "text",
  w: "width",
  h: "height",
  left: "x",
  top: "y",
  angle: "rotation",
  rotate: "rotation",
  hidden: "visible",
  boxShadow: "shadow",
  dropShadow: "shadow",
  flexGrow: "layoutGrow",
  grow: "layoutGrow",
  position: "layoutPositioning",
  positioning: "layoutPositioning",
  font: "fontFamily",
  size: "fontSize",
  weight: "fontWeight",
  leading: "lineHeight",
  tracking: "letterSpacing",
  alignText: "textAlign",
  colour: "color",
};

const LAYOUT_SUBFIELD_ALIASES: Record<string, string> = {
  align: "layout.align",
  justify: "layout.justify",
  gap: "layout.gap",
  padding: "layout.padding",
  direction: "layout.mode",
  wrap: "layout.wrap",
  columns: "layout.columns",
  rows: "layout.rows",
  columnGap: "layout.columnGap",
  rowGap: "layout.rowGap",
};

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n]!;
}

export function suggestField(nodeType: Node["type"], unknown: string): string | undefined {
  const allowed = knownKeys(nodeType);
  if (allowed.has("layout")) {
    const lay = LAYOUT_SUBFIELD_ALIASES[unknown];
    if (lay) return lay;
  }
  const alias = FIELD_ALIASES[unknown];
  if (alias && allowed.has(alias)) return alias;
  const low = unknown.toLowerCase();
  const candidates = [...allowed].sort();
  let best: string | undefined;
  let bestDist = 3;
  for (const k of candidates) {
    const d = levenshtein(low, k.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = k;
    }
  }
  return bestDist <= 2 ? best : undefined;
}

export function formatUnknownFieldError(nodeType: Node["type"], fields: readonly string[], plural: boolean): { message: string; suggestion?: string } {
  const base = `${plural ? "unknown fields" : "unknown field"} for ${nodeType}: ${fields.join(", ")}`;
  const suggestions: string[] = [];
  for (const f of fields) {
    const s = suggestField(nodeType, f);
    if (s && !suggestions.includes(s)) suggestions.push(s);
  }
  if (!suggestions.length) return { message: base };
  const hint = suggestions.length === 1 ? `did you mean "${suggestions[0]}"?` : `did you mean ${suggestions.map((s) => `"${s}"`).join(", ")}?`;
  return { message: base, suggestion: hint };
}

export function blameOpIndex(message: string, lastOpByNode: ReadonlyMap<string, number>, fallback: number): number {
  const re = /"([A-Za-z0-9_-]{1,64})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(message)) !== null) {
    const idx = lastOpByNode.get(m[1]!);
    if (idx !== undefined) return idx;
  }
  return fallback;
}

export function isRefString(v: unknown): v is string {
  return typeof v === "string" && v.startsWith(REF_PREFIX);
}

export function resolveRefValue(
  v: string,
  refs: Readonly<Record<string, string>>,
  onError: (code: string, message: string, suggestion?: string) => never,
): string {
  if (!v.startsWith(REF_PREFIX)) return v;
  const name = v.slice(REF_PREFIX.length);
  if (!name || name === "__proto__" || !REF_NAME_RE.test(name)) {
    onError("invalid_ref", `invalid ref "${v}": ref name must be [A-Za-z0-9_-]{1,64}`);
  }
  if (!Object.hasOwn(refs, name)) {
    const avail = Object.keys(refs);
    const suggestion = avail.length ? `available refs: ${avail.join(", ")}` : "declare a ref on an earlier create/group/add_page/combine_paths op";
    onError("unresolved_ref", `unresolved ref "${v}" (${suggestion})`, suggestion);
  }
  return refs[name]!;
}

export function resolveRefPath(
  v: string,
  refs: Readonly<Record<string, string>>,
  onError: (code: string, message: string, suggestion?: string) => never,
): string {
  if (!v.includes(REF_PREFIX)) return v;
  return v
    .split("/")
    .map((seg) => resolveRefValue(seg, refs, onError))
    .join("/");
}
