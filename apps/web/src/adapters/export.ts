import { canvasBounds, collectPageRootFrames, exportAngular, exportCssModules, exportFontPlan, exportReact, exportSVG, exportSvelte, exportTailwind, findAnimatedFrameForNode, renderHTML, renderTailwindHTML, rootBounds, type Document, type ExportFontFile, type ExportFontsMode, type FrameNode, type TextWidthMeasurer } from "@paprika/core";
import type { ExportCodeFile, ExportCodeFormat, ExportImageFormat, ExportSize, ExportSprite, ExportVideoFrame } from "@/components/frontends/export-dialog";

export type ExportScope = "selection" | "page";

export const exportScales: readonly number[] = [1, 2, 3, 4];

/**
 * Every format the server exports (`export_image` and `export_code`). SVG and the code are made here with
 * `@paprika/core`; PNG, JPEG, WebP, AVIF and PDF come from the server (`/api/image`), which reads the workspace by id.
 */
export const exportImageFormats: readonly ExportImageFormat[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WEBP" },
  { value: "avif", label: "AVIF" },
  { value: "pdf", label: "PDF", vector: true },
  { value: "svg", label: "SVG", vector: true },
];
export const serverImageFormats: ReadonlySet<string> = new Set(["png", "jpeg", "webp", "avif", "pdf"]);
export const exportCodeFormats: readonly ExportCodeFormat[] = [
  { value: "react", label: "React", extension: ".tsx" },
  { value: "html", label: "HTML", extension: ".html" },
  { value: "svg", label: "SVG", extension: ".svg" },
  { value: "tailwind", label: "Tailwind", extension: ".tsx" },
  { value: "tailwind-html", label: "Tailwind HTML", extension: ".html" },
  { value: "css-modules", label: "CSS Modules", extension: ".tsx" },
  { value: "angular", label: "Angular", extension: ".component.ts" },
  { value: "svelte", label: "Svelte", extension: ".svelte" },
];

/** The page in view: the one of the editor state, or the first page of the document (`null` when the document has none). */
export function activePageId(doc: Document, pageId: string | null): string | null {
  const openable = (id: string) => {
    const node = doc.nodes[id];
    return node?.type === "page" && !node.system;
  };
  if (pageId && openable(pageId)) return pageId;
  return doc.rootIds.find(openable) ?? null;
}

/** The node an export of the selection takes: the primary (last selected) one that is still in the document. */
export function selectedExportId(doc: Document, selection: readonly string[]): string | null {
  for (let i = selection.length - 1; i >= 0; i -= 1) {
    const id = selection[i]!;
    if (doc.nodes[id]) return id;
  }
  return null;
}

/** Root to ask the server for: the selected node, or the page (`null` = the whole canvas when the document has no pages). */
export function exportRootId(doc: Document, scope: string | null, selection: readonly string[], pageId: string | null): string | null {
  if (scope !== "page") {
    const selected = selectedExportId(doc, selection);
    if (selected) return selected;
  }
  return activePageId(doc, pageId);
}

export type SpriteFrame = { index: number; tags: string[] };

export function exportSpriteFrames(doc: Document, selection: readonly string[]): SpriteFrame[] {
  const id = selectedExportId(doc, selection);
  const node = id ? doc.nodes[id] : undefined;
  if (node?.type !== "sprite" || node.frames.length < 2) return [];
  return node.frames.map((_, index) => ({ index, tags: node.tags.filter((tag) => tag.from <= index && index <= tag.to).map((tag) => tag.name) }));
}

export function exportSprite(doc: Document, selection: readonly string[]): (ExportSprite & { id: string }) | undefined {
  const id = selectedExportId(doc, selection);
  const node = id ? doc.nodes[id] : undefined;
  if (!id || node?.type !== "sprite") return undefined;
  return {
    id,
    gridWidth: node.gridWidth,
    gridHeight: node.gridHeight,
    durations: node.frames.map((frame) => frame.duration ?? 100),
    tags: node.tags.map(({ name, from, to, direction }) => ({ name, from, to, direction: direction ?? "forward" })),
    hasRig: Boolean(node.rig && node.rig.bones.length > 0),
  };
}

export const hasExportSelection = (doc: Document, selection: readonly string[]) => selectedExportId(doc, selection) !== null;

/** Animated frames on the active page (with the currently selected frame's owning animated frame placed first). */
export function exportVideoFrames(doc: Document, selection: readonly string[], pageId: string | null): ExportVideoFrame[] {
  const page = activePageId(doc, pageId);
  const candidates: FrameNode[] = [];
  const seen = new Set<string>();
  const addFrame = (frame: FrameNode | null | undefined) => {
    if (!frame || frame.type !== "frame" || !frame.animation || frame.animation.tracks.length === 0) return;
    if (seen.has(frame.id)) return;
    seen.add(frame.id);
    candidates.push(frame);
  };
  const selectedId = selectedExportId(doc, selection);
  if (selectedId) {
    addFrame(findAnimatedFrameForNode(doc, selectedId));
  }
  for (const frame of collectPageRootFrames(doc, page)) {
    addFrame(frame);
  }
  return candidates.map((frame) => {
    const size = exportSize(doc, frame.id, page);
    return {
      id: frame.id,
      name: frame.name || frame.id,
      width: size.width,
      height: size.height,
      durationMs: Math.max(100, Math.round(frame.animation!.durationMs)),
      loop: Boolean(frame.animation!.loop),
      trackCount: frame.animation!.tracks.length,
    };
  });
}

export function exportSize(doc: Document, rootId: string | null, pageId: string | null): ExportSize {
  try {
    const bounds = rootId ? rootBounds(doc, rootId) : canvasBounds(doc, pageId ?? undefined);
    return { width: Math.max(1, Math.round(bounds.width)), height: Math.max(1, Math.round(bounds.height)) };
  } catch {
    return { width: 1, height: 1 };
  }
}

/** File name without extension: the node's name, else the document's. */
export function exportFileName(doc: Document, rootId: string | null): string {
  const name = (rootId ? doc.nodes[rootId]?.name : "") || doc.name || "paprika";
  return name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "paprika";
}

/** The frame the code export takes: the selected node, else the first frame of the page (`exportReact` refuses pages). */
export function codeRootId(doc: Document, selection: readonly string[], pageId: string | null): string | null {
  const selected = selectedExportId(doc, selection);
  if (selected && doc.nodes[selected]?.type !== "page") return selected;
  const page = activePageId(doc, pageId);
  const roots = page ? (doc.nodes[page] as { children?: string[] } | undefined)?.children ?? [] : doc.rootIds;
  return roots.find((id) => doc.nodes[id]?.type === "frame") ?? null;
}

/**
 * The code of a frame in one of `exportCodeFormats`, with `@paprika/core` (the same exporters `export_code` runs). A
 * format that writes several files (CSS Modules, Angular) returns them in order, each with its own name; the others
 * return the text alone, and the dialog names it after the node.
 */
const toFontFiles = (files?: readonly ExportFontFile[]): ExportCodeFile[] =>
  (files ?? []).map((file) => ({ name: file.path, text: file.src }));

export function exportCode(
  doc: Document,
  rootId: string,
  format: string,
  tokens: boolean,
  measureWidth?: TextWidthMeasurer,
  fonts?: ExportFontsMode,
): string | ExportCodeFile[] {
  const opts = { cssVariables: tokens, ...(fonts ? { fonts } : {}) };
  switch (format) {
    case "html": {
      const html = renderHTML(doc, { rootId, ...opts }).html;
      const fontFiles = fonts === "link" ? toFontFiles(exportFontPlan(doc, { rootId, fonts }).files) : [];
      return fontFiles.length > 0 ? [{ name: `${exportFileName(doc, rootId)}.html`, text: html }, ...fontFiles] : html;
    }
    case "svg":
      return exportSVG(doc, { rootId, measureWidth }).svg;
    case "tailwind": {
      const code = exportTailwind(doc, rootId, opts);
      const fontFiles = fonts === "link" ? toFontFiles(exportFontPlan(doc, { rootId, fonts }).files) : [];
      return fontFiles.length > 0 ? [{ name: `${exportFileName(doc, rootId)}.tsx`, text: code }, ...fontFiles] : code;
    }
    case "tailwind-html": {
      const html = renderTailwindHTML(doc, { rootId, ...opts }).html;
      const fontFiles = fonts === "link" ? toFontFiles(exportFontPlan(doc, { rootId, fonts }).files) : [];
      return fontFiles.length > 0 ? [{ name: `${exportFileName(doc, rootId)}.html`, text: html }, ...fontFiles] : html;
    }
    case "css-modules": {
      const out = exportCssModules(doc, rootId, opts);
      return [
        { name: out.fileName.replace(/\.module\.css$/, ".tsx"), text: out.component },
        { name: out.fileName, text: out.css },
        ...toFontFiles(out.fontFiles),
      ];
    }
    case "angular": {
      const out = exportAngular(doc, rootId, opts);
      return [
        { name: `${out.fileBase}.component.ts`, text: out.typescript },
        { name: `${out.fileBase}.component.html`, text: out.template },
        { name: `${out.fileBase}.component.css`, text: out.styles },
        ...toFontFiles(out.fontFiles),
      ];
    }
    case "svelte": {
      const out = exportSvelte(doc, rootId, opts);
      return [{ name: out.fileName, text: out.source }, ...toFontFiles(out.fontFiles)];
    }
    default: {
      const code = exportReact(doc, rootId, opts);
      const fontFiles = fonts === "link" ? toFontFiles(exportFontPlan(doc, { rootId, fonts }).files) : [];
      return fontFiles.length > 0 ? [{ name: `${exportFileName(doc, rootId)}.tsx`, text: code }, ...fontFiles] : code;
    }
  }
}

/** The SVG of a node or page, made here with the same `exportSVG` the server runs for `/api/svg` (so the workspace the server has open is not touched). */
export function exportSvgText(doc: Document, rootId: string | null, measureWidth?: TextWidthMeasurer): string {
  return exportSVG(doc, { ...(rootId ? { rootId } : {}), measureWidth }).svg;
}
