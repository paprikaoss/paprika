import { pageRoots, paintRootId, type Document, type FontAsset, type FontFormat, type Node } from "./schema.js";
import { modeOf, resolvedFontFamily, resolveValue } from "./style.js";

export type ExportFontsMode = "link" | "embed" | "none";

export interface ExportFontFile {
  path: string;
  fileName: string;
  family: string;
  weight: number;
  italic: boolean;
  format: FontFormat;
  src: string;
}

export interface ExportFontPlan {
  googleUrl: string;
  workspaceCss: string;
  css: string;
  headLinks: string;
  files: ExportFontFile[];
}

const FONT_CSS_FORMAT: Record<string, string> = {
  ttf: "truetype",
  otf: "opentype",
  woff: "woff",
  woff2: "woff2",
};

const SAFE_FONT_SRC = /^data:font\/(ttf|otf|woff|woff2);base64,[A-Za-z0-9+/=]+$/;

const SYSTEM_OR_GENERIC_FAMILIES = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "cursive",
  "fantasy",
  "emoji",
  "math",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
  "segoe ui",
  "helvetica neue",
  "helvetica",
  "arial",
  "times new roman",
  "times",
  "courier new",
  "courier",
  "georgia",
  "verdana",
  "tahoma",
  "trebuchet ms",
  "impact",
  "comic sans ms",
]);

function escapeCssStr(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r|\n/g, " ");
}

function escapeHtmlAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function primaryExternalFamily(stack: string): string {
  for (const part of stack.split(",")) {
    const clean = part.trim().replace(/^["']|["']$/g, "").trim();
    if (!clean) continue;
    if (SYSTEM_OR_GENERIC_FAMILIES.has(clean.toLowerCase())) continue;
    return clean;
  }
  return "";
}

function resolveWeightValue(doc: Document, raw: unknown, mode: string | undefined): number {
  const v = typeof raw === "string" && raw.startsWith("$") ? resolveValue(doc, raw, mode) : raw;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return 400;
  return Math.max(100, Math.min(900, Math.round(n)));
}

function collectScopeNodes(doc: Document, rootId?: string): Node[] {
  const roots: string[] = [];
  if (rootId) {
    const target = doc.nodes[paintRootId(doc, rootId)];
    if (target) {
      if (target.type === "page") roots.push(...pageRoots(doc, target.id));
      else roots.push(target.id);
    }
  } else {
    roots.push(...pageRoots(doc));
  }
  const seen = new Set<string>();
  const out: Node[] = [];
  const walk = (id: string) => {
    if (seen.has(id)) return;
    const node = doc.nodes[id];
    if (!node || ("visible" in node && node.visible === false)) return;
    seen.add(id);
    out.push(node);
    if ("children" in node && Array.isArray(node.children)) {
      for (const cid of node.children) walk(cid);
    }
  };
  for (const id of roots) walk(id);
  return out;
}

function trimDotsDashes(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && (s[start] === "." || s[start] === "-")) start++;
  while (end > start && (s[end - 1] === "." || s[end - 1] === "-")) end--;
  return s.slice(start, end);
}

function sanitizeExportFontFileName(raw: string | undefined, key: string, format: FontFormat): string {
  const base = (raw ?? "").trim().split(/[\\/]/).pop() ?? "";
  let clean = trimDotsDashes(base.replace(/[^A-Za-z0-9_.-]+/g, "-"));
  if (!clean) {
    clean = trimDotsDashes(key.replace(/[^A-Za-z0-9_.-]+/g, "-")) || "font";
  }
  const ext = `.${format}`;
  if (!clean.toLowerCase().endsWith(ext)) clean += ext;
  if (clean.length > 120) {
    clean = `${clean.slice(0, 120 - ext.length)}${ext}`;
  }
  return clean;
}

function buildGoogleFontsUrl(families: Map<string, Set<string>>): string {
  if (families.size === 0) return "";
  const names = [...families.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const params: string[] = [];
  for (const name of names) {
    const variants = [...(families.get(name) ?? [])]
      .map((v) => {
        const [it, w] = v.split(":");
        return { italic: it === "1", weight: Number(w) };
      })
      .sort((a, b) => Number(a.italic) - Number(b.italic) || a.weight - b.weight);
    const encoded = encodeURIComponent(name).replace(/%20/g, "+");
    const hasItalic = variants.some((v) => v.italic);
    if (hasItalic) {
      const tuples = variants.map((v) => `${v.italic ? 1 : 0},${v.weight}`).join(";");
      params.push(`family=${encoded}:ital,wght@${tuples}`);
    } else {
      const weights = variants.map((v) => String(v.weight)).join(";");
      params.push(`family=${encoded}:wght@${weights}`);
    }
  }
  return `https://fonts.googleapis.com/css2?${params.join("&")}&display=swap`;
}

/**
 * Computes the font declarations (`<link>`, `@import`, `@font-face`) and copied workspace font files
 * for a code export of `rootId` (or the page/canvas when omitted).
 */
export function exportFontPlan(
  doc: Document,
  opts: { rootId?: string; fonts?: ExportFontsMode } = {},
): ExportFontPlan {
  const mode = opts.fonts;
  if (!mode || mode === "none") {
    return { googleUrl: "", workspaceCss: "", css: "", headLinks: "", files: [] };
  }

  const usedVariants = new Map<string, { display: string; variants: Set<string> }>();
  const record = (family: string, italic: boolean, weight: number) => {
    const norm = family.toLowerCase();
    let entry = usedVariants.get(norm);
    if (!entry) {
      entry = { display: family, variants: new Set() };
      usedVariants.set(norm, entry);
    }
    entry.variants.add(`${italic ? 1 : 0}:${weight}`);
  };

  for (const node of collectScopeNodes(doc, opts.rootId)) {
    if (node.type === "text" && node.text.length > 0) {
      const m = modeOf(doc, node);
      const fam = primaryExternalFamily(resolvedFontFamily(doc, node.fontFamily, m));
      if (!fam) continue;
      const baseWeight = resolveWeightValue(doc, node.fontWeight, m);
      record(fam, node.fontStyle === "italic", baseWeight);
      if (node.runs?.length) {
        for (const run of node.runs) {
          const rw = run.fontWeight !== undefined ? resolveWeightValue(doc, run.fontWeight, m) : baseWeight;
          record(fam, Boolean(run.italic), rw);
        }
      }
    } else if (node.type === "shape" && node.text.length > 0) {
      const m = modeOf(doc, node);
      const fam = primaryExternalFamily(resolvedFontFamily(doc, node.fontFamily, m));
      if (!fam) continue;
      record(fam, node.fontStyle === "italic", resolveWeightValue(doc, node.fontWeight, m));
    } else if (node.type === "connector" && node.label && node.label.length > 0) {
      record("Inter", false, 400);
    }
  }

  const workspaceMatched = new Set<string>();
  const files: ExportFontFile[] = [];
  let workspaceCss = "";

  if (doc.fonts) {
    const usedNames = new Set<string>();
    for (const key of Object.keys(doc.fonts)) {
      const asset: FontAsset | undefined = doc.fonts[key];
      if (!asset || typeof asset.family !== "string" || !asset.family.trim()) continue;
      if (typeof asset.src !== "string" || !SAFE_FONT_SRC.test(asset.src)) continue;
      const fmt = FONT_CSS_FORMAT[asset.format];
      if (!fmt) continue;
      const fam = asset.family.trim();
      const norm = fam.toLowerCase();
      if (!usedVariants.has(norm)) continue;
      workspaceMatched.add(norm);

      const weight = typeof asset.weight === "number" && Number.isFinite(asset.weight) && asset.weight >= 100 && asset.weight <= 900 ? Math.round(asset.weight) : 400;
      const style = asset.italic ? "italic" : "normal";

      let fileName = sanitizeExportFontFileName(asset.fileName, key, asset.format);
      if (usedNames.has(fileName.toLowerCase())) {
        const dot = fileName.lastIndexOf(".");
        const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
        const ext = dot > 0 ? fileName.slice(dot) : "";
        let n = 2;
        while (usedNames.has(`${stem}-${n}${ext}`.toLowerCase())) n++;
        fileName = `${stem}-${n}${ext}`;
      }
      usedNames.add(fileName.toLowerCase());

      const relPath = `fonts/${fileName}`;
      const url = mode === "link" ? `./${relPath}` : asset.src;
      workspaceCss += `@font-face{font-family:"${escapeCssStr(fam)}";font-weight:${weight};font-style:${style};font-display:swap;src:url("${url}") format("${fmt}");}`;
      if (mode === "link") {
        files.push({ path: relPath, fileName, family: fam, weight, italic: Boolean(asset.italic), format: asset.format, src: asset.src });
      }
    }
  }

  const googleFamilies = new Map<string, Set<string>>();
  for (const [norm, entry] of usedVariants.entries()) {
    if (workspaceMatched.has(norm)) continue;
    googleFamilies.set(entry.display, entry.variants);
  }
  const googleUrl = buildGoogleFontsUrl(googleFamilies);
  const headLinks = googleUrl ? `<link rel="stylesheet" href="${escapeHtmlAttr(googleUrl)}">` : "";
  const cssParts: string[] = [];
  if (googleUrl) cssParts.push(`@import url("${escapeCssStr(googleUrl)}");`);
  if (workspaceCss) cssParts.push(workspaceCss);
  const css = cssParts.join("\n");

  return { googleUrl, workspaceCss, css, headLinks, files };
}
