import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const SCHEMA_VERSION = 1;
export const MANIFEST_SUFFIX = ".manifest.json";

const SCREEN_SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;

export type VerifyMode = "light" | "dark";

export interface VerifyMask {
  x: number;
  y: number;
  width: number;
  height: number;
  reason: string;
}

export interface CaptureSpec {
  scenario?: string;
  locale?: "en" | "pt-BR";
  selector?: string;
}

export interface ReferenceRecord {
  path: string;
  frameHash: string;
  pngHash: string;
  width: number;
  height: number;
  painter: string;
}

export interface ContrastCheck {
  name: string;
  foreground: string;
  background: string;
  large?: boolean;
  level?: "AA" | "AAA";
}

export interface VerifyManifest {
  schemaVersion: number;
  screen: string;
  mode: VerifyMode;
  workspace?: string;
  board?: string;
  db?: string;
  frameId: string;
  width: number;
  height: number;
  scale?: number;
  masks?: VerifyMask[];
  contrast?: ContrastCheck[];
  capture?: CaptureSpec;
  reference?: ReferenceRecord;
}

export interface LoadedVerifyManifest {
  path: string;
  dir: string;
  manifest: VerifyManifest;
}

export function effectiveScale(m: VerifyManifest): number {
  return m.scale && m.scale > 0 ? m.scale : 1;
}

export function expectedPixelSize(m: VerifyManifest): { width: number; height: number } {
  const sc = effectiveScale(m);
  return {
    width: Math.round(m.width * sc),
    height: Math.round(m.height * sc),
  };
}

export function validateManifest(m: VerifyManifest, sourcePath = "manifest"): void {
  if (m.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`${sourcePath}: unsupported schemaVersion ${String(m.schemaVersion)} (expected ${SCHEMA_VERSION})`);
  }
  if (typeof m.screen !== "string" || !SCREEN_SLUG_RE.test(m.screen)) {
    throw new Error(`${sourcePath}: invalid screen ${JSON.stringify(m.screen)} (expected lowercase slug [a-z0-9][a-z0-9_-]*)`);
  }
  if (m.mode !== "light" && m.mode !== "dark") {
    throw new Error(`${sourcePath}: invalid mode ${JSON.stringify(m.mode)} (expected "light" or "dark")`);
  }
  const hasBoard = typeof m.board === "string" && m.board.trim().length > 0;
  const hasDB = typeof m.db === "string" && m.db.trim().length > 0;
  if (hasBoard === hasDB) {
    throw new Error(`${sourcePath}: manifest must specify exactly one of "board" (.paprika.json) or "db" (SQLite)`);
  }
  if (typeof m.frameId !== "string" || m.frameId.trim().length === 0) {
    throw new Error(`${sourcePath}: frameId is required`);
  }
  if (!Number.isInteger(m.width) || !Number.isInteger(m.height) || m.width <= 0 || m.height <= 0) {
    throw new Error(`${sourcePath}: size ${String(m.width)}x${String(m.height)} must have positive integer width and height`);
  }
  if (m.scale !== undefined && (typeof m.scale !== "number" || Number.isNaN(m.scale) || m.scale < 0 || m.scale > 4)) {
    throw new Error(`${sourcePath}: scale ${String(m.scale)} must be between 0 and 4`);
  }
  if (m.masks !== undefined) {
    if (!Array.isArray(m.masks)) {
      throw new Error(`${sourcePath}: masks must be an array`);
    }
    for (let i = 0; i < m.masks.length; i++) {
      const mask = m.masks[i]!;
      if (!Number.isFinite(mask.width) || !Number.isFinite(mask.height) || mask.width <= 0 || mask.height <= 0) {
        throw new Error(`${sourcePath}: mask ${i} has non-positive size ${String(mask.width)}x${String(mask.height)}`);
      }
      if (!Number.isFinite(mask.x) || !Number.isFinite(mask.y) || mask.x < 0 || mask.y < 0) {
        throw new Error(`${sourcePath}: mask ${i} has negative origin (${String(mask.x)},${String(mask.y)})`);
      }
      if (typeof mask.reason !== "string" || mask.reason.trim().length === 0) {
        throw new Error(
          `${sourcePath}: mask ${i} (${mask.width}x${mask.height} at ${mask.x},${mask.y}) has no reason: every mask requires a written explanation`,
        );
      }
    }
  }
  if (m.capture !== undefined) {
    if (m.capture.scenario !== undefined && !SCREEN_SLUG_RE.test(m.capture.scenario)) {
      throw new Error(`${sourcePath}: invalid capture.scenario ${JSON.stringify(m.capture.scenario)}`);
    }
    if (m.capture.locale !== undefined && m.capture.locale !== "en" && m.capture.locale !== "pt-BR") {
      throw new Error(`${sourcePath}: invalid capture.locale ${JSON.stringify(m.capture.locale)} (expected "en" or "pt-BR")`);
    }
  }
}

export function loadManifest(filePath: string): LoadedVerifyManifest {
  const abs = resolve(filePath);
  const raw = readFileSync(abs, "utf8");
  const parsed = JSON.parse(raw) as VerifyManifest;
  validateManifest(parsed, abs);
  return { path: abs, dir: dirname(abs), manifest: parsed };
}

function collectManifestFiles(dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectManifestFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(MANIFEST_SUFFIX)) {
      out.push(full);
    }
  }
}

export function loadManifests(pathOrDir: string): LoadedVerifyManifest[] {
  const abs = resolve(pathOrDir);
  const st = statSync(abs);
  const files: string[] = [];
  if (st.isDirectory()) {
    collectManifestFiles(abs, files);
    if (files.length === 0) {
      throw new Error(`verify: no *${MANIFEST_SUFFIX} files found in ${abs}`);
    }
  } else {
    files.push(abs);
  }

  const loaded: LoadedVerifyManifest[] = [];
  const seen = new Map<string, string>();
  for (const f of files) {
    const item = loadManifest(f);
    const key = `${item.manifest.screen}|${item.manifest.mode}`;
    const prev = seen.get(key);
    if (prev) {
      throw new Error(`verify: duplicate manifest for screen "${item.manifest.screen}" mode "${item.manifest.mode}" (${prev} and ${f})`);
    }
    seen.set(key, f);
    loaded.push(item);
  }
  return loaded;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function readPngDimensions(buf: Buffer): { width: number; height: number } {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("verify: captured buffer is not a valid PNG");
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function sha256Hash(buf: Buffer): string {
  return `sha256:${createHash("sha256").update(buf).digest("hex")}`;
}
