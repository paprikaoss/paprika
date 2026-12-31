import { newId } from "./id.js";
import { applyOps, type NodeInput, type Op } from "./ops.js";
import { firstPage, pageRoots, type Document, type Node } from "./schema.js";

export interface ScriptLogEntry {
  level: "log" | "warn";
  message: string;
}

export interface ScriptPreviewSummary {
  created: number;
  updated: number;
  deleted: number;
  other: number;
}

export interface ScriptRunOptions {
  selection?: readonly string[];
  pageId?: string | null;
  maxSteps?: number;
  maxOps?: number;
}

export interface ScriptRunResult {
  ok: boolean;
  ops: Op[];
  logs: ScriptLogEntry[];
  error?: string;
  steps: number;
  durationMs: number;
  summary: ScriptPreviewSummary;
}

export interface PaprikaScriptPreset {
  id: string;
  name: string;
  description: string;
  category: "selection" | "layout" | "tokens" | "text" | "audit";
  source: string;
}

export const SCRIPT_DEFAULT_MAX_STEPS = 50_000;
export const SCRIPT_HARD_MAX_STEPS = 100_000;
export const SCRIPT_DEFAULT_MAX_OPS = 500;
const SCRIPT_MAX_LOGS = 200;
const SCRIPT_MAX_DEPTH = 48;
const SCRIPT_MAX_SOURCE_CHARS = 128_000;

const BLOCKED_PROPS = new Set(["__proto__", "constructor", "prototype", "__defineGetter__", "__defineSetter__"]);

export const PAPRIKA_SCRIPT_PRESETS: readonly PaprikaScriptPreset[] = [
  {
    id: "batch-rename",
    name: "Batch rename selection",
    description: "Number selected layers sequentially (Card 01, Card 02…)",
    category: "selection",
    source: `// Rename selected nodes sequentially with a zero-padded index
const prefix = "Card";
if (paprika.selection.length === 0) {
  paprika.warn("Select one or more layers first.");
} else {
  let i = 1;
  for (const node of paprika.selection) {
    const num = String(i).padStart(2, "0");
    paprika.update(node.id, { name: prefix + " " + num });
    i = i + 1;
  }
  paprika.log("Renamed " + paprika.selection.length + " layer(s).");
}`,
  },
  {
    id: "snap-8px",
    name: "Snap to 8 px grid",
    description: "Round frame coordinates, gaps, and numeric corner radii to 8 px multiples",
    category: "layout",
    source: `// Snap x, y, and numeric radius on selected nodes (or active page roots) to an 8 px grid
const step = 8;
const snap = (v) => Math.round(v / step) * step;
const targets = paprika.selection.length > 0 ? paprika.selection : paprika.children();
let count = 0;
for (const node of targets) {
  const patch = { x: snap(node.x), y: snap(node.y) };
  if (typeof node.radius === "number") {
    patch.radius = snap(node.radius);
  }
  paprika.update(node.id, patch);
  count = count + 1;
}
paprika.log("Snapped " + count + " node(s) to " + step + " px grid.");`,
  },
  {
    id: "token-swatches",
    name: "Generate token swatches",
    description: "Create a labeled color swatch row from the document's color tokens",
    category: "tokens",
    source: `// Build a swatch frame for every hex/color token in the document
const entries = Object.entries(paprika.doc.tokens).filter((pair) => {
  const v = String(pair[1]);
  return v.startsWith("#") || v.startsWith("rgb") || v.startsWith("hsl") || v.startsWith("oklch");
});
if (entries.length === 0) {
  paprika.warn("No color tokens found in this document.");
} else {
  const children = entries.slice(0, 24).map((pair) => ({
    type: "frame",
    name: pair[0],
    width: 120,
    height: 88,
    radius: 8,
    fill: "#ffffff",
    layout: { mode: "column", gap: 6, padding: 8 },
    children: [
      { type: "rect", name: "Swatch", width: "fill", height: 40, radius: 6, fill: "$" + pair[0] },
      { type: "text", name: "Name", text: pair[0], fontSize: 11, fontWeight: 600, color: "#111827" },
    ],
  }));
  paprika.create({
    type: "frame",
    name: "Color Token Swatches",
    x: 40,
    y: 40,
    width: "hug",
    height: "hug",
    fill: "#f8fafc",
    radius: 12,
    layout: { mode: "row", gap: 12, padding: 16, wrap: true },
    children: children,
  });
  paprika.log("Created swatch board for " + children.length + " token(s).");
}`,
  },
  {
    id: "find-replace-text",
    name: "Find & replace text",
    description: "Replace matching text across the selection or the entire document",
    category: "text",
    source: `// Edit search and replacement strings below, then Dry run or Run & apply
const findText = "Lorem";
const replaceWith = "Paprika";
const pool = paprika.selection.length > 0 ? paprika.selection : paprika.nodes("text");
let updated = 0;
for (const node of pool) {
  if ((node.type === "text" || node.type === "shape") && typeof node.text === "string" && node.text.includes(findText)) {
    paprika.update(node.id, { text: node.text.replaceAll(findText, replaceWith) });
    updated = updated + 1;
  }
}
paprika.log("Replaced text in " + updated + " node(s).");`,
  },
  {
    id: "audit-stats",
    name: "Audit document stats",
    description: "Read-only console summary of node counts by type, hidden layers, and tokens",
    category: "audit",
    source: `// Read-only audit: logs document node breakdown without creating ops
const all = paprika.nodes();
const byType = {};
let hidden = 0;
for (const n of all) {
  byType[n.type] = (byType[n.type] ?? 0) + 1;
  if (n.visible === false) hidden = hidden + 1;
}
paprika.log("Document: " + paprika.doc.name + " (" + all.length + " nodes, " + Object.keys(paprika.doc.tokens).length + " tokens)");
paprika.log("Hidden nodes: " + hidden);
for (const pair of Object.entries(byType)) {
  paprika.log("  " + pair[0] + ": " + pair[1]);
}`,
  },
];

// ---------------------------------------------------------------------------
// Lexer (linear O(n) scan, zero regex backtracking)
// ---------------------------------------------------------------------------

type TokKind = "num" | "str" | "ident" | "kw" | "op" | "punc" | "eof";
interface Tok {
  kind: TokKind;
  value: string;
  line: number;
}

const KEYWORDS = new Set([
  "let", "const", "var", "if", "else", "for", "of", "while", "break", "continue",
  "return", "function", "true", "false", "null", "undefined", "typeof",
]);

const THREE_CHAR_OPS = new Set(["===", "!=="]);
const TWO_CHAR_OPS = new Set(["==", "!=", "<=", ">=", "&&", "||", "??", "+=", "-=", "*=", "/=", "++", "--", "=>", "?."]);

function isIdentStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}
function isIdentPart(c: number): boolean {
  return isIdentStart(c) || (c >= 48 && c <= 57);
}
function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function tokenize(source: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source.charCodeAt(i);
    // Whitespace
    if (ch === 32 || ch === 9 || ch === 13) {
      i++;
      continue;
    }
    if (ch === 10) {
      line++;
      i++;
      continue;
    }
    // Comments
    if (ch === 47 && i + 1 < n) {
      const next = source.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < n && source.charCodeAt(i) !== 10) i++;
        continue;
      }
      if (next === 42) {
        i += 2;
        while (i + 1 < n && !(source.charCodeAt(i) === 42 && source.charCodeAt(i + 1) === 47)) {
          if (source.charCodeAt(i) === 10) line++;
          i++;
        }
        if (i + 1 >= n) throw new Error(`Unterminated block comment at line ${line}`);
        i += 2;
        continue;
      }
    }
    // Strings (' or ")
    if (ch === 34 || ch === 39) {
      const quote = ch;
      const startLine = line;
      i++;
      let s = "";
      while (i < n && source.charCodeAt(i) !== quote) {
        const c = source.charCodeAt(i);
        if (c === 10) throw new Error(`Unterminated string literal at line ${startLine}`);
        if (c === 92 && i + 1 < n) {
          i++;
          const esc = source[i];
          if (esc === "n") s += "\n";
          else if (esc === "t") s += "\t";
          else if (esc === "r") s += "\r";
          else s += esc ?? "";
          i++;
        } else {
          s += source[i] ?? "";
          i++;
        }
      }
      if (i >= n) throw new Error(`Unterminated string literal at line ${startLine}`);
      i++;
      out.push({ kind: "str", value: s, line: startLine });
      continue;
    }
    // Numbers
    if (isDigit(ch) || (ch === 46 && i + 1 < n && isDigit(source.charCodeAt(i + 1)))) {
      const start = i;
      let sawDot = false;
      while (i < n) {
        const c = source.charCodeAt(i);
        if (isDigit(c)) i++;
        else if (c === 46 && !sawDot) {
          sawDot = true;
          i++;
        } else break;
      }
      out.push({ kind: "num", value: source.slice(start, i), line });
      continue;
    }
    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(source.charCodeAt(i))) i++;
      const word = source.slice(start, i);
      out.push({ kind: KEYWORDS.has(word) ? "kw" : "ident", value: word, line });
      continue;
    }
    // Operators (3, 2, 1 char)
    const s3 = source.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(s3)) {
      out.push({ kind: "op", value: s3, line });
      i += 3;
      continue;
    }
    const s2 = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(s2)) {
      out.push({ kind: "op", value: s2, line });
      i += 2;
      continue;
    }
    const c1 = source[i] ?? "";
    if ("+-*/%<>=!&|?:".includes(c1)) {
      out.push({ kind: "op", value: c1, line });
      i++;
      continue;
    }
    if ("(){}[],.;".includes(c1)) {
      out.push({ kind: "punc", value: c1, line });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${c1}" at line ${line}`);
  }
  out.push({ kind: "eof", value: "", line });
  return out;
}

// ---------------------------------------------------------------------------
// AST Nodes & Recursive-Descent Parser
// ---------------------------------------------------------------------------

type Stmt =
  | { t: "block"; body: Stmt[] }
  | { t: "var"; kind: string; name: string; init: Expr | null }
  | { t: "expr"; expr: Expr }
  | { t: "if"; test: Expr; cons: Stmt; alt: Stmt | null }
  | { t: "while"; test: Expr; body: Stmt }
  | { t: "for"; init: Stmt | null; test: Expr | null; update: Expr | null; body: Stmt }
  | { t: "forOf"; varKind: string; name: string; iterable: Expr; body: Stmt }
  | { t: "fn"; name: string; params: string[]; body: Stmt[] }
  | { t: "return"; arg: Expr | null }
  | { t: "break" }
  | { t: "continue" };

type Expr =
  | { t: "lit"; value: unknown }
  | { t: "ident"; name: string }
  | { t: "arr"; items: Expr[] }
  | { t: "obj"; props: { key: string; value: Expr }[] }
  | { t: "arrow"; params: string[]; body: Expr | Stmt[] }
  | { t: "unary"; op: string; arg: Expr }
  | { t: "update"; op: string; arg: Expr; prefix: boolean }
  | { t: "bin"; op: string; left: Expr; right: Expr }
  | { t: "logic"; op: string; left: Expr; right: Expr }
  | { t: "cond"; test: Expr; cons: Expr; alt: Expr }
  | { t: "assign"; op: string; left: Expr; right: Expr }
  | { t: "member"; obj: Expr; prop: Expr; computed: boolean; optional: boolean }
  | { t: "call"; callee: Expr; args: Expr[] };

class Parser {
  private pos = 0;
  constructor(private readonly toks: Tok[]) {}

  private peek(offset = 0): Tok {
    return this.toks[this.pos + offset] ?? this.toks[this.toks.length - 1]!;
  }
  private next(): Tok {
    const t = this.peek();
    if (t.kind !== "eof") this.pos++;
    return t;
  }
  private is(kind: TokKind, value?: string): boolean {
    const t = this.peek();
    return t.kind === kind && (value === undefined || t.value === value);
  }
  private match(kind: TokKind, value?: string): boolean {
    if (!this.is(kind, value)) return false;
    this.next();
    return true;
  }
  private expect(kind: TokKind, value?: string): Tok {
    const t = this.peek();
    if (t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw new Error(`Expected ${value ?? kind} at line ${t.line}, got "${t.value || t.kind}"`);
    }
    return this.next();
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.is("eof")) {
      if (this.match("punc", ";")) continue;
      body.push(this.parseStmt());
    }
    return body;
  }

  private parseStmt(): Stmt {
    if (this.is("punc", "{")) return this.parseBlock();
    if (this.is("kw", "let") || this.is("kw", "const") || this.is("kw", "var")) return this.parseVar(true);
    if (this.is("kw", "if")) return this.parseIf();
    if (this.is("kw", "while")) return this.parseWhile();
    if (this.is("kw", "for")) return this.parseFor();
    if (this.is("kw", "function")) return this.parseFnDecl();
    if (this.match("kw", "return")) {
      const arg = this.is("punc", ";") || this.is("punc", "}") || this.is("eof") ? null : this.parseExpr();
      this.match("punc", ";");
      return { t: "return", arg };
    }
    if (this.match("kw", "break")) {
      this.match("punc", ";");
      return { t: "break" };
    }
    if (this.match("kw", "continue")) {
      this.match("punc", ";");
      return { t: "continue" };
    }
    const expr = this.parseExpr();
    this.match("punc", ";");
    return { t: "expr", expr };
  }

  private parseBlock(): Stmt {
    this.expect("punc", "{");
    const body: Stmt[] = [];
    while (!this.is("punc", "}") && !this.is("eof")) {
      if (this.match("punc", ";")) continue;
      body.push(this.parseStmt());
    }
    this.expect("punc", "}");
    return { t: "block", body };
  }

  private parseVar(consumeSemi: boolean): Stmt {
    const kind = this.next().value;
    const name = this.expect("ident").value;
    let init: Expr | null = null;
    if (this.match("op", "=")) init = this.parseExpr();
    if (consumeSemi) this.match("punc", ";");
    return { t: "var", kind, name, init };
  }

  private parseIf(): Stmt {
    this.expect("kw", "if");
    this.expect("punc", "(");
    const test = this.parseExpr();
    this.expect("punc", ")");
    const cons = this.parseStmt();
    let alt: Stmt | null = null;
    if (this.match("kw", "else")) alt = this.parseStmt();
    return { t: "if", test, cons, alt };
  }

  private parseWhile(): Stmt {
    this.expect("kw", "while");
    this.expect("punc", "(");
    const test = this.parseExpr();
    this.expect("punc", ")");
    const body = this.parseStmt();
    return { t: "while", test, body };
  }

  private parseFor(): Stmt {
    this.expect("kw", "for");
    this.expect("punc", "(");
    if (
      (this.is("kw", "let") || this.is("kw", "const") || this.is("kw", "var")) &&
      this.peek(1).kind === "ident" &&
      this.peek(2).kind === "kw" &&
      this.peek(2).value === "of"
    ) {
      const varKind = this.next().value;
      const name = this.next().value;
      this.expect("kw", "of");
      const iterable = this.parseExpr();
      this.expect("punc", ")");
      const body = this.parseStmt();
      return { t: "forOf", varKind, name, iterable, body };
    }
    let init: Stmt | null = null;
    if (!this.is("punc", ";")) {
      init = this.is("kw", "let") || this.is("kw", "const") || this.is("kw", "var")
        ? this.parseVar(false)
        : { t: "expr", expr: this.parseExpr() };
    }
    this.expect("punc", ";");
    const test = this.is("punc", ";") ? null : this.parseExpr();
    this.expect("punc", ";");
    const update = this.is("punc", ")") ? null : this.parseExpr();
    this.expect("punc", ")");
    const body = this.parseStmt();
    return { t: "for", init, test, update, body };
  }

  private parseFnDecl(): Stmt {
    this.expect("kw", "function");
    const name = this.expect("ident").value;
    const params = this.parseParams();
    const block = this.parseBlock();
    return { t: "fn", name, params, body: block.t === "block" ? block.body : [] };
  }

  private parseParams(): string[] {
    this.expect("punc", "(");
    const params: string[] = [];
    while (!this.is("punc", ")") && !this.is("eof")) {
      params.push(this.expect("ident").value);
      if (!this.match("punc", ",")) break;
    }
    this.expect("punc", ")");
    return params;
  }

  private tryParseArrow(): Expr | null {
    const saved = this.pos;
    if (this.is("ident") && this.peek(1).kind === "op" && this.peek(1).value === "=>") {
      const param = this.next().value;
      this.next();
      return this.parseArrowBody([param]);
    }
    if (this.is("punc", "(")) {
      this.next();
      const params: string[] = [];
      let ok = true;
      while (!this.is("punc", ")")) {
        if (!this.is("ident")) {
          ok = false;
          break;
        }
        params.push(this.next().value);
        if (!this.match("punc", ",")) break;
      }
      if (ok && this.match("punc", ")") && this.match("op", "=>")) {
        return this.parseArrowBody(params);
      }
    }
    this.pos = saved;
    return null;
  }

  private parseArrowBody(params: string[]): Expr {
    if (this.is("punc", "{")) {
      const block = this.parseBlock();
      return { t: "arrow", params, body: block.t === "block" ? block.body : [] };
    }
    return { t: "arrow", params, body: this.parseExpr() };
  }

  private parseExpr(): Expr {
    return this.parseAssign();
  }

  private parseAssign(): Expr {
    const arrow = this.tryParseArrow();
    if (arrow) return arrow;
    const left = this.parseCond();
    if (this.is("op", "=") || this.is("op", "+=") || this.is("op", "-=") || this.is("op", "*=") || this.is("op", "/=")) {
      const op = this.next().value;
      const right = this.parseAssign();
      return { t: "assign", op, left, right };
    }
    return left;
  }

  private parseCond(): Expr {
    const test = this.parseNullish();
    if (this.match("op", "?")) {
      const cons = this.parseExpr();
      this.expect("op", ":");
      const alt = this.parseCond();
      return { t: "cond", test, cons, alt };
    }
    return test;
  }

  private parseNullish(): Expr {
    let left = this.parseOr();
    while (this.match("op", "??")) left = { t: "logic", op: "??", left, right: this.parseOr() };
    return left;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.match("op", "||")) left = { t: "logic", op: "||", left, right: this.parseAnd() };
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEq();
    while (this.match("op", "&&")) left = { t: "logic", op: "&&", left, right: this.parseEq() };
    return left;
  }

  private parseEq(): Expr {
    let left = this.parseRel();
    while (this.is("op", "===") || this.is("op", "!==") || this.is("op", "==") || this.is("op", "!=")) {
      const op = this.next().value;
      left = { t: "bin", op, left, right: this.parseRel() };
    }
    return left;
  }

  private parseRel(): Expr {
    let left = this.parseAdd();
    while (this.is("op", "<") || this.is("op", "<=") || this.is("op", ">") || this.is("op", ">=")) {
      const op = this.next().value;
      left = { t: "bin", op, left, right: this.parseAdd() };
    }
    return left;
  }

  private parseAdd(): Expr {
    let left = this.parseMul();
    while (this.is("op", "+") || this.is("op", "-")) {
      const op = this.next().value;
      left = { t: "bin", op, left, right: this.parseMul() };
    }
    return left;
  }

  private parseMul(): Expr {
    let left = this.parseUnary();
    while (this.is("op", "*") || this.is("op", "/") || this.is("op", "%")) {
      const op = this.next().value;
      left = { t: "bin", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.is("op", "++") || this.is("op", "--")) {
      const op = this.next().value;
      return { t: "update", op, arg: this.parseUnary(), prefix: true };
    }
    if (this.is("op", "!") || this.is("op", "-") || this.is("op", "+") || this.is("kw", "typeof")) {
      const op = this.next().value;
      return { t: "unary", op, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match("punc", ".")) {
        const t = this.next();
        if (t.kind !== "ident" && t.kind !== "kw") throw new Error(`Expected property name at line ${t.line}`);
        expr = { t: "member", obj: expr, prop: { t: "lit", value: t.value }, computed: false, optional: false };
      } else if (this.match("op", "?.")) {
        const t = this.next();
        if (t.kind !== "ident" && t.kind !== "kw") throw new Error(`Expected property name at line ${t.line}`);
        expr = { t: "member", obj: expr, prop: { t: "lit", value: t.value }, computed: false, optional: true };
      } else if (this.match("punc", "[")) {
        const prop = this.parseExpr();
        this.expect("punc", "]");
        expr = { t: "member", obj: expr, prop, computed: true, optional: false };
      } else if (this.match("punc", "(")) {
        const args: Expr[] = [];
        while (!this.is("punc", ")") && !this.is("eof")) {
          args.push(this.parseExpr());
          if (!this.match("punc", ",")) break;
        }
        this.expect("punc", ")");
        expr = { t: "call", callee: expr, args };
      } else if (this.is("op", "++") || this.is("op", "--")) {
        const op = this.next().value;
        expr = { t: "update", op, arg: expr, prefix: false };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.kind === "num") {
      this.next();
      return { t: "lit", value: Number(t.value) };
    }
    if (t.kind === "str") {
      this.next();
      return { t: "lit", value: t.value };
    }
    if (t.kind === "kw") {
      if (t.value === "true") { this.next(); return { t: "lit", value: true }; }
      if (t.value === "false") { this.next(); return { t: "lit", value: false }; }
      if (t.value === "null") { this.next(); return { t: "lit", value: null }; }
      if (t.value === "undefined") { this.next(); return { t: "lit", value: undefined }; }
    }
    if (t.kind === "ident") {
      this.next();
      return { t: "ident", name: t.value };
    }
    if (this.match("punc", "(")) {
      const expr = this.parseExpr();
      this.expect("punc", ")");
      return expr;
    }
    if (this.match("punc", "[")) {
      const items: Expr[] = [];
      while (!this.is("punc", "]") && !this.is("eof")) {
        items.push(this.parseExpr());
        if (!this.match("punc", ",")) break;
      }
      this.expect("punc", "]");
      return { t: "arr", items };
    }
    if (this.match("punc", "{")) {
      const props: { key: string; value: Expr }[] = [];
      while (!this.is("punc", "}") && !this.is("eof")) {
        const keyTok = this.next();
        if (keyTok.kind !== "ident" && keyTok.kind !== "str" && keyTok.kind !== "kw" && keyTok.kind !== "num") {
          throw new Error(`Expected object key at line ${keyTok.line}`);
        }
        if (this.match("op", ":")) {
          props.push({ key: keyTok.value, value: this.parseExpr() });
        } else if (keyTok.kind === "ident") {
          props.push({ key: keyTok.value, value: { t: "ident", name: keyTok.value } });
        } else {
          throw new Error(`Expected ":" after object key at line ${keyTok.line}`);
        }
        if (!this.match("punc", ",")) break;
      }
      this.expect("punc", "}");
      return { t: "obj", props };
    }
    throw new Error(`Unexpected token "${t.value || t.kind}" at line ${t.line}`);
  }
}

// ---------------------------------------------------------------------------
// Sandboxed Evaluator (step-limited, zero eval, zero prototype escape)
// ---------------------------------------------------------------------------

class Scope {
  private readonly vars = new Map<string, { value: unknown; isConst: boolean }>();
  constructor(private readonly parent: Scope | null = null) {}

  declare(name: string, value: unknown, isConst: boolean): void {
    this.vars.set(name, { value, isConst });
  }
  get(name: string): unknown {
    const slot = this.vars.get(name);
    if (slot) return slot.value;
    if (this.parent) return this.parent.get(name);
    throw new Error(`ReferenceError: "${name}" is not defined`);
  }
  set(name: string, value: unknown): unknown {
    const slot = this.vars.get(name);
    if (slot) {
      if (slot.isConst) throw new Error(`TypeError: assignment to constant "${name}"`);
      slot.value = value;
      return value;
    }
    if (this.parent) return this.parent.set(name, value);
    throw new Error(`ReferenceError: "${name}" is not defined`);
  }
}

type Signal = { s: "return"; value: unknown } | { s: "break" } | { s: "continue" };
type ScriptCallable = (...args: unknown[]) => unknown;

function safePropKey(key: unknown): string {
  const s = String(key);
  if (BLOCKED_PROPS.has(s)) throw new Error(`Access to property "${s}" is blocked in the script sandbox`);
  return s;
}

function cloneNodeSnapshot(node: Node): Record<string, unknown> {
  return structuredClone(node) as unknown as Record<string, unknown>;
}

function formatLogArg(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined) return "undefined";
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

class Evaluator {
  steps = 0;
  private depth = 0;

  constructor(private readonly maxSteps: number) {}

  private tick(): void {
    this.steps++;
    if (this.steps > this.maxSteps) {
      throw new Error(`Script exceeded execution limit (${this.maxSteps} steps)`);
    }
  }

  execStmts(stmts: Stmt[], scope: Scope): Signal | null {
    for (const st of stmts) {
      const sig = this.execStmt(st, scope);
      if (sig) return sig;
    }
    return null;
  }

  private execStmt(st: Stmt, scope: Scope): Signal | null {
    this.tick();
    switch (st.t) {
      case "block":
        return this.execStmts(st.body, new Scope(scope));
      case "var":
        scope.declare(st.name, st.init ? this.evalExpr(st.init, scope) : undefined, st.kind === "const");
        return null;
      case "expr":
        this.evalExpr(st.expr, scope);
        return null;
      case "if":
        if (this.evalExpr(st.test, scope)) return this.execStmt(st.cons, scope);
        if (st.alt) return this.execStmt(st.alt, scope);
        return null;
      case "while": {
        while (this.evalExpr(st.test, scope)) {
          this.tick();
          const sig = this.execStmt(st.body, new Scope(scope));
          if (sig) {
            if (sig.s === "break") break;
            if (sig.s === "return") return sig;
          }
        }
        return null;
      }
      case "for": {
        const loopScope = new Scope(scope);
        if (st.init) this.execStmt(st.init, loopScope);
        while (!st.test || this.evalExpr(st.test, loopScope)) {
          this.tick();
          const sig = this.execStmt(st.body, new Scope(loopScope));
          if (sig) {
            if (sig.s === "break") break;
            if (sig.s === "return") return sig;
          }
          if (st.update) this.evalExpr(st.update, loopScope);
        }
        return null;
      }
      case "forOf": {
        const iter = this.evalExpr(st.iterable, scope);
        if (!Array.isArray(iter) && typeof iter !== "string") {
          throw new Error("for..of target must be an array or string");
        }
        for (const item of iter) {
          this.tick();
          const iterScope = new Scope(scope);
          iterScope.declare(st.name, item, st.varKind === "const");
          const sig = this.execStmt(st.body, iterScope);
          if (sig) {
            if (sig.s === "break") break;
            if (sig.s === "return") return sig;
          }
        }
        return null;
      }
      case "fn": {
        const fn = this.makeCallable(st.params, st.body, scope);
        scope.declare(st.name, fn, false);
        return null;
      }
      case "return":
        return { s: "return", value: st.arg ? this.evalExpr(st.arg, scope) : undefined };
      case "break":
        return { s: "break" };
      case "continue":
        return { s: "continue" };
    }
  }

  private makeCallable(params: string[], body: Expr | Stmt[], closure: Scope): ScriptCallable {
    return (...args: unknown[]) => {
      if (this.depth >= SCRIPT_MAX_DEPTH) throw new Error("Maximum call stack depth exceeded");
      this.depth++;
      try {
        const callScope = new Scope(closure);
        for (let i = 0; i < params.length; i++) {
          callScope.declare(params[i]!, args[i], false);
        }
        if (Array.isArray(body)) {
          const sig = this.execStmts(body, callScope);
          return sig?.s === "return" ? sig.value : undefined;
        }
        return this.evalExpr(body, callScope);
      } finally {
        this.depth--;
      }
    };
  }

  private getMember(obj: unknown, key: string): unknown {
    if (obj === null || obj === undefined) throw new Error(`Cannot read property "${key}" of ${String(obj)}`);
    if (typeof obj === "string") {
      if (key === "length") return obj.length;
      const idx = Number(key);
      if (Number.isInteger(idx) && idx >= 0 && idx < obj.length) return obj[idx];
      switch (key) {
        case "trim": return () => obj.trim();
        case "toLowerCase": return () => obj.toLowerCase();
        case "toUpperCase": return () => obj.toUpperCase();
        case "startsWith": return (s: unknown) => obj.startsWith(String(s));
        case "endsWith": return (s: unknown) => obj.endsWith(String(s));
        case "includes": return (s: unknown) => obj.includes(String(s));
        case "indexOf": return (s: unknown) => obj.indexOf(String(s));
        case "slice": return (a?: unknown, b?: unknown) => obj.slice(Number(a ?? 0), b === undefined ? undefined : Number(b));
        case "split": return (sep: unknown) => obj.split(String(sep));
        case "replace": return (a: unknown, b: unknown) => obj.replace(String(a), String(b));
        case "replaceAll": return (a: unknown, b: unknown) => obj.replaceAll(String(a), String(b));
        case "padStart": return (len: unknown, fill?: unknown) => obj.padStart(Math.min(Number(len), 256), fill === undefined ? " " : String(fill));
        case "padEnd": return (len: unknown, fill?: unknown) => obj.padEnd(Math.min(Number(len), 256), fill === undefined ? " " : String(fill));
        case "repeat": return (n: unknown) => obj.repeat(Math.max(0, Math.min(Number(n), 256)));
      }
      return undefined;
    }
    if (typeof obj === "number") {
      if (key === "toFixed") return (d?: unknown) => obj.toFixed(Math.max(0, Math.min(Number(d ?? 0), 20)));
      return undefined;
    }
    if (Array.isArray(obj)) {
      if (key === "length") return obj.length;
      const idx = Number(key);
      if (Number.isInteger(idx) && idx >= 0) return obj[idx];
      switch (key) {
        case "map": return (fn: unknown) => obj.map((v, i) => { this.tick(); return (fn as ScriptCallable)(v, i, obj); });
        case "filter": return (fn: unknown) => obj.filter((v, i) => { this.tick(); return Boolean((fn as ScriptCallable)(v, i, obj)); });
        case "forEach": return (fn: unknown) => { obj.forEach((v, i) => { this.tick(); (fn as ScriptCallable)(v, i, obj); }); };
        case "find": return (fn: unknown) => obj.find((v, i) => { this.tick(); return Boolean((fn as ScriptCallable)(v, i, obj)); });
        case "some": return (fn: unknown) => obj.some((v, i) => { this.tick(); return Boolean((fn as ScriptCallable)(v, i, obj)); });
        case "every": return (fn: unknown) => obj.every((v, i) => { this.tick(); return Boolean((fn as ScriptCallable)(v, i, obj)); });
        case "includes": return (v: unknown) => obj.includes(v);
        case "indexOf": return (v: unknown) => obj.indexOf(v);
        case "slice": return (a?: unknown, b?: unknown) => obj.slice(Number(a ?? 0), b === undefined ? undefined : Number(b));
        case "join": return (sep?: unknown) => obj.join(sep === undefined ? "," : String(sep));
        case "push": return (...items: unknown[]) => obj.push(...items);
        case "pop": return () => obj.pop();
        case "concat": return (...items: unknown[]) => obj.concat(...items);
        case "reverse": return () => [...obj].reverse();
      }
      return undefined;
    }
    if (typeof obj === "object") {
      const rec = obj as Record<string, unknown>;
      return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
    }
    return undefined;
  }

  private evalExpr(expr: Expr, scope: Scope): unknown {
    this.tick();
    switch (expr.t) {
      case "lit":
        return expr.value;
      case "ident":
        return scope.get(expr.name);
      case "arr":
        return expr.items.map((item) => this.evalExpr(item, scope));
      case "obj": {
        const out: Record<string, unknown> = {};
        for (const p of expr.props) {
          const k = safePropKey(p.key);
          out[k] = this.evalExpr(p.value, scope);
        }
        return out;
      }
      case "arrow":
        return this.makeCallable(expr.params, expr.body, scope);
      case "unary": {
        const v = this.evalExpr(expr.arg, scope);
        if (expr.op === "!") return !v;
        if (expr.op === "-") return -Number(v);
        if (expr.op === "+") return +Number(v);
        if (expr.op === "typeof") return typeof v;
        throw new Error(`Unknown unary operator "${expr.op}"`);
      }
      case "update": {
        const delta = expr.op === "++" ? 1 : -1;
        if (expr.arg.t === "ident") {
          const prev = Number(scope.get(expr.arg.name));
          const next = prev + delta;
          scope.set(expr.arg.name, next);
          return expr.prefix ? next : prev;
        }
        throw new Error("Invalid update target");
      }
      case "logic": {
        const l = this.evalExpr(expr.left, scope);
        if (expr.op === "&&") return l ? this.evalExpr(expr.right, scope) : l;
        if (expr.op === "||") return l ? l : this.evalExpr(expr.right, scope);
        return l !== null && l !== undefined ? l : this.evalExpr(expr.right, scope);
      }
      case "cond":
        return this.evalExpr(expr.test, scope) ? this.evalExpr(expr.cons, scope) : this.evalExpr(expr.alt, scope);
      case "bin": {
        const l = this.evalExpr(expr.left, scope);
        const r = this.evalExpr(expr.right, scope);
        switch (expr.op) {
          case "+": return typeof l === "string" || typeof r === "string" ? String(l) + String(r) : Number(l) + Number(r);
          case "-": return Number(l) - Number(r);
          case "*": return Number(l) * Number(r);
          case "/": return Number(l) / Number(r);
          case "%": return Number(l) % Number(r);
          case "===": return l === r;
          case "!==": return l !== r;
          case "==": return l == r; // eslint-disable-line eqeqeq
          case "!=": return l != r; // eslint-disable-line eqeqeq
          case "<": return Number(l) < Number(r);
          case "<=": return Number(l) <= Number(r);
          case ">": return Number(l) > Number(r);
          case ">=": return Number(l) >= Number(r);
        }
        throw new Error(`Unknown binary operator "${expr.op}"`);
      }
      case "assign": {
        const rhs = this.evalExpr(expr.right, scope);
        const combine = (prev: unknown) => {
          if (expr.op === "=") return rhs;
          if (expr.op === "+=") return typeof prev === "string" || typeof rhs === "string" ? String(prev) + String(rhs) : Number(prev) + Number(rhs);
          if (expr.op === "-=") return Number(prev) - Number(rhs);
          if (expr.op === "*=") return Number(prev) * Number(rhs);
          if (expr.op === "/=") return Number(prev) / Number(rhs);
          return rhs;
        };
        if (expr.left.t === "ident") {
          return scope.set(expr.left.name, combine(expr.op === "=" ? undefined : scope.get(expr.left.name)));
        }
        if (expr.left.t === "member") {
          const target = this.evalExpr(expr.left.obj, scope);
          if (!target || typeof target !== "object") throw new Error("Cannot assign property on non-object");
          const key = safePropKey(expr.left.computed ? this.evalExpr(expr.left.prop, scope) : (expr.left.prop as { value: string }).value);
          const rec = target as Record<string, unknown>;
          rec[key] = combine(expr.op === "=" ? undefined : rec[key]);
          return rec[key];
        }
        throw new Error("Invalid assignment target");
      }
      case "member": {
        const obj = this.evalExpr(expr.obj, scope);
        if (expr.optional && (obj === null || obj === undefined)) return undefined;
        const key = safePropKey(expr.computed ? this.evalExpr(expr.prop, scope) : (expr.prop as { value: string }).value);
        return this.getMember(obj, key);
      }
      case "call": {
        const fn = this.evalExpr(expr.callee, scope);
        if (typeof fn !== "function") throw new Error("Value is not a function");
        const args = expr.args.map((a) => this.evalExpr(a, scope));
        return (fn as ScriptCallable)(...args);
      }
    }
  }
}

function summarizeOps(ops: readonly Op[]): ScriptPreviewSummary {
  const s: ScriptPreviewSummary = { created: 0, updated: 0, deleted: 0, other: 0 };
  for (const op of ops) {
    if (op.op === "create") s.created++;
    else if (op.op === "update") s.updated++;
    else if (op.op === "delete") s.deleted++;
    else s.other++;
  }
  return s;
}

/**
 * Executes a Paprika script in a zero-eval, step-limited sandbox and dry-run validates
 * all emitted ops via `applyOps(doc, ops)` before returning.
 */
export function runPaprikaScript(doc: Document, source: string, opts: ScriptRunOptions = {}): ScriptRunResult {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const elapsed = () => Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - started) * 100) / 100;

  if (source.length > SCRIPT_MAX_SOURCE_CHARS) {
    return {
      ok: false,
      ops: [],
      logs: [],
      error: `Script exceeds maximum length (${SCRIPT_MAX_SOURCE_CHARS} characters)`,
      steps: 0,
      durationMs: elapsed(),
      summary: { created: 0, updated: 0, deleted: 0, other: 0 },
    };
  }

  const maxSteps = Math.max(100, Math.min(opts.maxSteps ?? SCRIPT_DEFAULT_MAX_STEPS, SCRIPT_HARD_MAX_STEPS));
  const maxOps = Math.max(1, Math.min(opts.maxOps ?? SCRIPT_DEFAULT_MAX_OPS, 1000));
  const activePageId = opts.pageId ?? firstPage(doc)?.id ?? null;
  const selectionIds = (opts.selection ?? []).filter((id) => Boolean(doc.nodes[id]));
  const logs: ScriptLogEntry[] = [];
  const ops: Op[] = [];

  const pushOp = (op: Op) => {
    if (ops.length >= maxOps) throw new Error(`Script exceeded maximum op budget (${maxOps} ops)`);
    ops.push(op);
  };
  const pushLog = (level: "log" | "warn", args: unknown[]) => {
    if (logs.length >= SCRIPT_MAX_LOGS) return;
    logs.push({ level, message: args.map(formatLogArg).join(" ") });
  };

  const selectionSnapshots = selectionIds.map((id) => cloneNodeSnapshot(doc.nodes[id]!));

  const paprikaApi = {
    doc: {
      id: doc.id,
      name: doc.name,
      pageId: activePageId,
      tokens: structuredClone(doc.tokens),
      rootIds: [...doc.rootIds],
      nodeCount: Object.keys(doc.nodes).length,
    },
    pageId: activePageId,
    selectionIds: [...selectionIds],
    selection: selectionSnapshots,
    get: (id: unknown) => {
      const n = typeof id === "string" ? doc.nodes[id] : undefined;
      return n ? cloneNodeSnapshot(n) : null;
    },
    nodes: (typeFilter?: unknown) => {
      const wantType = typeof typeFilter === "string" ? typeFilter : null;
      const list: Record<string, unknown>[] = [];
      for (const n of Object.values(doc.nodes)) {
        if (n.type === "page") continue;
        if (wantType && n.type !== wantType) continue;
        list.push(cloneNodeSnapshot(n));
      }
      return list;
    },
    children: (parentId?: unknown) => {
      const pid = typeof parentId === "string" ? parentId : activePageId;
      const ids = pid
        ? (() => {
            const p = doc.nodes[pid];
            return p && "children" in p && Array.isArray(p.children) ? p.children : [];
          })()
        : pageRoots(doc, activePageId);
      return ids.map((id) => doc.nodes[id]).filter((n): n is Node => Boolean(n)).map(cloneNodeSnapshot);
    },
    find: (query: unknown) => {
      const list = Object.values(doc.nodes).filter((n) => n.type !== "page").map(cloneNodeSnapshot);
      if (typeof query === "function") {
        return list.filter((n) => Boolean((query as ScriptCallable)(n)));
      }
      if (query && typeof query === "object") {
        const f = query as Record<string, unknown>;
        return list.filter((n) => {
          if (typeof f.type === "string" && n.type !== f.type) return false;
          if (typeof f.name === "string" && !String(n.name ?? "").toLowerCase().includes(f.name.toLowerCase())) return false;
          if (typeof f.text === "string" && !String(n.text ?? "").toLowerCase().includes(f.text.toLowerCase())) return false;
          return true;
        });
      }
      return list;
    },
    create: (node: unknown, parentId?: unknown, index?: unknown) => {
      if (!node || typeof node !== "object") throw new Error("paprika.create(node) requires a node object");
      const pid = parentId === undefined ? activePageId : (parentId as string | null);
      pushOp({
        op: "create",
        node: structuredClone(node) as NodeInput,
        parentId: pid,
        ...(typeof index === "number" ? { index } : {}),
      });
    },
    update: (idOrIds: unknown, props: unknown) => {
      if (!props || typeof props !== "object" || Array.isArray(props)) {
        throw new Error("paprika.update(id, props) requires a props object");
      }
      const cleanProps = structuredClone(props) as Record<string, unknown>;
      if (Array.isArray(idOrIds)) {
        pushOp({ op: "update", ids: idOrIds.map(String), props: cleanProps });
      } else if (typeof idOrIds === "string") {
        pushOp({ op: "update", id: idOrIds, props: cleanProps });
      } else {
        throw new Error("paprika.update requires a node id or array of ids");
      }
    },
    delete: (idOrIds: unknown) => {
      if (Array.isArray(idOrIds)) {
        pushOp({ op: "delete", ids: idOrIds.map(String) });
      } else if (typeof idOrIds === "string") {
        pushOp({ op: "delete", id: idOrIds });
      } else {
        throw new Error("paprika.delete requires a node id or array of ids");
      }
    },
    move: (id: unknown, parentId: unknown, index?: unknown) => {
      if (typeof id !== "string") throw new Error("paprika.move requires a node id");
      pushOp({
        op: "move",
        id,
        parentId: parentId === null || typeof parentId === "string" ? parentId : null,
        ...(typeof index === "number" ? { index } : {}),
      });
    },
    setTokens: (tokens: unknown, mode?: unknown) => {
      if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) {
        throw new Error("paprika.setTokens(tokens) requires an object");
      }
      pushOp({
        op: "set_tokens",
        tokens: structuredClone(tokens) as Record<string, string | number | null>,
        ...(typeof mode === "string" && mode ? { mode } : {}),
      });
    },
    emit: (op: unknown) => {
      if (!op || typeof op !== "object") throw new Error("paprika.emit(op) requires an op object");
      pushOp(structuredClone(op) as Op);
    },
    newId: () => newId(),
    log: (...args: unknown[]) => pushLog("log", args),
    warn: (...args: unknown[]) => pushLog("warn", args),
  };

  const evaluator = new Evaluator(maxSteps);
  try {
    const tokens = tokenize(source);
    const ast = new Parser(tokens).parseProgram();
    const rootScope = new Scope();
    rootScope.declare("paprika", paprikaApi, true);
    rootScope.declare("console", { log: paprikaApi.log, warn: paprikaApi.warn }, true);
    rootScope.declare("Math", {
      abs: Math.abs, ceil: Math.ceil, floor: Math.floor, round: Math.round,
      min: Math.min, max: Math.max, pow: Math.pow, sqrt: Math.sqrt, PI: Math.PI,
    }, true);
    rootScope.declare("Object", {
      keys: (o: unknown) => (o && typeof o === "object" ? Object.keys(o) : []),
      values: (o: unknown) => (o && typeof o === "object" ? Object.values(o) : []),
      entries: (o: unknown) => (o && typeof o === "object" ? Object.entries(o) : []),
      fromEntries: (entries: unknown) => (Array.isArray(entries) ? Object.fromEntries(entries as [string, unknown][]) : {}),
    }, true);
    rootScope.declare("Array", { isArray: Array.isArray }, true);
    rootScope.declare("JSON", {
      stringify: (v: unknown) => JSON.stringify(v),
      parse: (s: unknown) => JSON.parse(String(s)),
    }, true);
    rootScope.declare("String", (v: unknown) => String(v), true);
    rootScope.declare("Number", (v: unknown) => Number(v), true);
    rootScope.declare("Boolean", (v: unknown) => Boolean(v), true);
    rootScope.declare("parseInt", (s: unknown, r?: unknown) => Number.parseInt(String(s), r === undefined ? 10 : Number(r)), true);
    rootScope.declare("parseFloat", (s: unknown) => Number.parseFloat(String(s)), true);
    rootScope.declare("isNaN", (v: unknown) => Number.isNaN(Number(v)), true);
    rootScope.declare("isFinite", (v: unknown) => Number.isFinite(Number(v)), true);

    evaluator.execStmts(ast, rootScope);

    // Dry-run validate all emitted ops against @paprika/core's applyOps before returning.
    if (ops.length > 0) {
      applyOps(doc, ops);
    }

    return {
      ok: true,
      ops,
      logs,
      steps: evaluator.steps,
      durationMs: elapsed(),
      summary: summarizeOps(ops),
    };
  } catch (err) {
    return {
      ok: false,
      ops: [],
      logs,
      error: err instanceof Error ? err.message : String(err),
      steps: evaluator.steps,
      durationMs: elapsed(),
      summary: { created: 0, updated: 0, deleted: 0, other: 0 },
    };
  }
}
