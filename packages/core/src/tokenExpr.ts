/**
 * Computed token expressions: `calc(...)` for numeric tokens and `color-mix(...)` with `$token`
 * references for color tokens. Pure and deterministic — mirrored in `server/internal/core/tokenexpr.go`.
 */

const TOKEN_REF_RE = /\$([A-Za-z0-9_.-]+)/g;

function hasOuterCall(s: string, prefix: string): boolean {
  const t = s.trim();
  if (t.length <= prefix.length + 1) return false;
  if (!t.slice(0, prefix.length).toLowerCase().startsWith(prefix) || !t.endsWith(")")) return false;
  let depth = 0;
  for (let i = prefix.length - 1; i < t.length; i++) {
    const c = t[i];
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0 && i < t.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export function isCalcExpr(v: unknown): boolean {
  return typeof v === "string" && hasOuterCall(v, "calc(");
}

export function isColorMixExpr(v: unknown): boolean {
  return typeof v === "string" && hasOuterCall(v, "color-mix(");
}

export function isComputedTokenExpr(v: unknown): boolean {
  return isCalcExpr(v) || isColorMixExpr(v);
}

export function tokenExprRefs(expr: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of expr.matchAll(TOKEN_REF_RE)) {
    const name = m[1]!;
    if (!seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

type CalcNode =
  | { kind: "num"; value: number; hasPx: boolean; raw: string }
  | { kind: "ref"; name: string }
  | { kind: "unary"; op: "+" | "-"; arg: CalcNode }
  | { kind: "bin"; op: "+" | "-" | "*" | "/"; left: CalcNode; right: CalcNode }
  | { kind: "group"; inner: CalcNode };

type CalcToken =
  | { kind: "num"; value: number; hasPx: boolean; raw: string }
  | { kind: "ref"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" }
  | { kind: "lparen" }
  | { kind: "rparen" };

function tokenizeCalc(body: string): CalcToken[] | undefined {
  const tokens: CalcToken[] = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      tokens.push({ kind: "op", op: ch });
      i++;
      continue;
    }
    if (ch === "$") {
      const start = i + 1;
      let end = start;
      while (end < n && /[A-Za-z0-9_.-]/.test(body[end]!)) end++;
      if (end === start) return undefined;
      tokens.push({ kind: "ref", name: body.slice(start, end) });
      i = end;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      const start = i;
      let dots = 0;
      while (i < n && ((body[i]! >= "0" && body[i]! <= "9") || body[i] === ".")) {
        if (body[i] === ".") dots++;
        i++;
      }
      if (dots > 1) return undefined;
      const raw = body.slice(start, i);
      if (raw === ".") return undefined;
      const value = Number(raw);
      if (!Number.isFinite(value)) return undefined;
      let hasPx = false;
      if (i + 2 <= n && body.slice(i, i + 2).toLowerCase() === "px") {
        // Must not be followed by another identifier character (e.g. `pxx`).
        if (i + 2 < n && /[A-Za-z0-9_%]/.test(body[i + 2]!)) return undefined;
        hasPx = true;
        i += 2;
      } else if (i < n && /[A-Za-z%]/.test(body[i]!)) {
        // Unsupported CSS unit in numeric calc() token (em, rem, %, vw, ...).
        return undefined;
      }
      tokens.push({ kind: "num", value, hasPx, raw });
      continue;
    }
    return undefined;
  }
  return tokens.length > 0 ? tokens : undefined;
}

function parseCalcAST(expr: string): CalcNode | undefined {
  if (!isCalcExpr(expr)) return undefined;
  const trimmed = expr.trim();
  const body = trimmed.slice(5, -1);
  const tokens = tokenizeCalc(body);
  if (!tokens) return undefined;
  let pos = 0;

  const parseExpr = (): CalcNode | undefined => {
    let left = parseTerm();
    if (!left) return undefined;
    while (pos < tokens.length) {
      const tok = tokens[pos]!;
      if (tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
        pos++;
        const right = parseTerm();
        if (!right) return undefined;
        left = { kind: "bin", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): CalcNode | undefined => {
    let left = parseUnary();
    if (!left) return undefined;
    while (pos < tokens.length) {
      const tok = tokens[pos]!;
      if (tok.kind === "op" && (tok.op === "*" || tok.op === "/")) {
        pos++;
        const right = parseUnary();
        if (!right) return undefined;
        left = { kind: "bin", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): CalcNode | undefined => {
    if (pos >= tokens.length) return undefined;
    const tok = tokens[pos]!;
    if (tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
      pos++;
      const arg = parseUnary();
      if (!arg) return undefined;
      return { kind: "unary", op: tok.op, arg };
    }
    return parsePrimary();
  };

  const parsePrimary = (): CalcNode | undefined => {
    if (pos >= tokens.length) return undefined;
    const tok = tokens[pos]!;
    if (tok.kind === "lparen") {
      pos++;
      const inner = parseExpr();
      if (!inner || pos >= tokens.length || tokens[pos]!.kind !== "rparen") return undefined;
      pos++;
      return { kind: "group", inner };
    }
    if (tok.kind === "num") {
      pos++;
      return tok;
    }
    if (tok.kind === "ref") {
      pos++;
      return tok;
    }
    return undefined;
  };

  const ast = parseExpr();
  if (!ast || pos !== tokens.length) return undefined;
  return ast;
}

function evalNode(node: CalcNode, resolveRef: (name: string) => number | undefined): number | undefined {
  switch (node.kind) {
    case "num":
      return node.value;
    case "ref": {
      const v = resolveRef(node.name);
      return typeof v === "number" && Number.isFinite(v) ? v : undefined;
    }
    case "unary": {
      const a = evalNode(node.arg, resolveRef);
      if (a === undefined) return undefined;
      return node.op === "-" ? -a : a;
    }
    case "group":
      return evalNode(node.inner, resolveRef);
    case "bin": {
      const l = evalNode(node.left, resolveRef);
      const r = evalNode(node.right, resolveRef);
      if (l === undefined || r === undefined) return undefined;
      let res: number;
      switch (node.op) {
        case "+":
          res = l + r;
          break;
        case "-":
          res = l - r;
          break;
        case "*":
          res = l * r;
          break;
        case "/":
          if (r === 0) return undefined;
          res = l / r;
          break;
      }
      return Number.isFinite(res) ? res : undefined;
    }
  }
}

export function evalCalcExpr(expr: string, resolveRef: (name: string) => number | undefined): number | undefined {
  const ast = parseCalcAST(expr);
  if (!ast) return undefined;
  const raw = evalNode(ast, resolveRef);
  if (raw === undefined || !Number.isFinite(raw)) return undefined;
  const snapped = Math.round(raw * 1e6) / 1e6;
  return Object.is(snapped, -0) ? 0 : snapped;
}

function formatCalcCSS(node: CalcNode, cssVar: (name: string) => string, isKnown: (name: string) => boolean, withPx: boolean, isScalarFactor: boolean): string {
  switch (node.kind) {
    case "num":
      if (node.hasPx) return `${node.raw}px`;
      return withPx && !isScalarFactor ? `${node.raw}px` : node.raw;
    case "ref":
      return isKnown(node.name) ? `var(${cssVar(node.name)})` : `$${node.name}`;
    case "unary":
      return `${node.op}${formatCalcCSS(node.arg, cssVar, isKnown, withPx, isScalarFactor)}`;
    case "group":
      return `(${formatCalcCSS(node.inner, cssVar, isKnown, withPx, isScalarFactor)})`;
    case "bin": {
      if (node.op === "*" || node.op === "/") {
        const leftHasRefOrPx = hasRefOrPx(node.left);
        const rightHasRefOrPx = hasRefOrPx(node.right);
        // Keep the scalar factor unitless so CSS `calc(var(--x) * 2)` and `calc(2 * var(--x))` stay valid.
        const leftScalar = isScalarFactor || (node.op === "*" && !leftHasRefOrPx && rightHasRefOrPx);
        const rightScalar = isScalarFactor || node.op === "/" || (node.op === "*" && leftHasRefOrPx && !rightHasRefOrPx);
        return `${formatCalcCSS(node.left, cssVar, isKnown, withPx, leftScalar)} ${node.op} ${formatCalcCSS(node.right, cssVar, isKnown, withPx, rightScalar)}`;
      }
      return `${formatCalcCSS(node.left, cssVar, isKnown, withPx, isScalarFactor)} ${node.op} ${formatCalcCSS(node.right, cssVar, isKnown, withPx, isScalarFactor)}`;
    }
  }
}

function hasRefOrPx(node: CalcNode): boolean {
  switch (node.kind) {
    case "ref":
      return true;
    case "num":
      return node.hasPx;
    case "unary":
      return hasRefOrPx(node.arg);
    case "group":
      return hasRefOrPx(node.inner);
    case "bin":
      return hasRefOrPx(node.left) || hasRefOrPx(node.right);
  }
}

export function calcToCSSVars(expr: string, cssVar: (name: string) => string, isKnown: (name: string) => boolean, withPx: boolean): string | undefined {
  const ast = parseCalcAST(expr);
  if (!ast) return undefined;
  return `calc(${formatCalcCSS(ast, cssVar, isKnown, withPx, false)})`;
}

export function expandColorMixRefs(expr: string, resolveRef: (name: string) => string | undefined): string | undefined {
  if (!isColorMixExpr(expr)) return undefined;
  let failed = false;
  const out = expr.trim().replace(TOKEN_REF_RE, (_match, name: string) => {
    const resolved = resolveRef(name);
    if (!resolved || resolved.includes("$")) {
      failed = true;
      return `$${name}`;
    }
    return resolved;
  });
  return failed ? undefined : out;
}

export function colorMixToCSSVars(expr: string, cssVar: (name: string) => string, isKnown: (name: string) => boolean): string | undefined {
  if (!isColorMixExpr(expr)) return undefined;
  return expr.trim().replace(TOKEN_REF_RE, (_match, name: string) => (isKnown(name) ? `var(${cssVar(name)})` : `$${name}`));
}
