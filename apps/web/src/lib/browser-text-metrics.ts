import type { TextMeasureSpan, TextWidthMeasurer } from "@paprika/core";

const GENERIC_FAMILIES = new Set([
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
]);

const MAX_CACHE_ENTRIES = 4096;

export interface FontFaceLike {
  readonly family: string;
  readonly status: string;
}

export interface FontFaceSetLike extends Iterable<FontFaceLike> {
  check(font: string, text?: string): boolean;
}

export interface CanvasMeasureContext {
  font: string;
  measureText(text: string): { readonly width: number };
}

export interface BrowserTextEnv {
  fonts?: FontFaceSetLike | null;
  createContext?: () => CanvasMeasureContext | null;
}

export interface BrowserTextMeasurer {
  measureWidth: TextWidthMeasurer;
  clearCache: () => void;
}

function normalizeFamily(name: string): string {
  return name.trim().replace(/^["']|["']$/g, "").toLowerCase();
}

function firstFamilyName(stack: string | undefined): string {
  if (!stack) return "";
  const first = stack.split(",")[0] ?? "";
  return first.trim().replace(/^["']|["']$/g, "");
}

function quoteFamily(name: string): string {
  const escaped = name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function defaultFonts(): FontFaceSetLike | null {
  if (typeof document === "undefined" || !document.fonts) return null;
  return document.fonts as unknown as FontFaceSetLike;
}

function defaultCreateContext(): CanvasMeasureContext | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  return canvas.getContext("2d");
}

function hasLoadedFamily(fonts: FontFaceSetLike, normalizedFamily: string): boolean {
  for (const face of fonts) {
    if (face.status === "loaded" && normalizeFamily(face.family) === normalizedFamily) {
      return true;
    }
  }
  return false;
}

/**
 * Creates a per-instance browser text width measurer backed by Canvas 2D `measureText`.
 *
 * Pre-font-load policy (PAP-A-133): before the node's web font is loaded in `document.fonts`
 * (or when the family is unknown / unregistered / in a non-browser runtime), `measureWidth`
 * returns `null` so `@paprika/core` falls back to its deterministic built-in tables instead
 * of measuring an arbitrary system fallback font.
 */
export function createBrowserTextMeasurer(env: BrowserTextEnv = {}): BrowserTextMeasurer {
  let ctx: CanvasMeasureContext | null | undefined;
  const cache = new Map<string, number>();

  const getContext = (): CanvasMeasureContext | null => {
    if (ctx !== undefined) return ctx;
    const factory = env.createContext ?? defaultCreateContext;
    ctx = factory() ?? null;
    return ctx;
  };

  const measureWidth: TextWidthMeasurer = (span: TextMeasureSpan): number | null => {
    const rawPrimary = firstFamilyName(span.fontFamily);
    const normalized = rawPrimary.toLowerCase();
    if (!normalized || GENERIC_FAMILIES.has(normalized)) return null;

    const fonts = env.fonts !== undefined ? env.fonts : defaultFonts();
    if (!fonts || !hasLoadedFamily(fonts, normalized)) return null;

    const style = span.italic ? "italic " : "";
    const quotedPrimary = quoteFamily(rawPrimary);
    const probeFont = `${style}${span.fontWeight} ${span.fontSize}px ${quotedPrimary}`;
    if (!fonts.check(probeFont, span.text)) return null;

    const cssFont = `${style}${span.fontWeight} ${span.fontSize}px ${span.fontFamily || quotedPrimary}`;
    const cacheKey = `${cssFont}\0${span.text}`;
    const hit = cache.get(cacheKey);
    if (hit !== undefined) return hit;

    const context = getContext();
    if (!context) return null;
    context.font = cssFont;
    const width = context.measureText(span.text).width;
    if (!Number.isFinite(width)) return null;
    if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
    cache.set(cacheKey, width);
    return width;
  };

  return {
    measureWidth,
    clearCache: () => cache.clear(),
  };
}
