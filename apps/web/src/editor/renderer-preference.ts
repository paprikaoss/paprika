import { readPersisted, writePersisted } from "@/lib/persist";
import { readCaptureParams } from "./capture";
import { hasDesktopNativeGpu } from "./desktop-gpu-transport";
import type { EditorRenderer } from "./editor-store";

/** `paprika.renderer` in localStorage, the key of the old app (its `wasmLayer.ts`), so the canvas ported later inherits the choice. */
const key = "renderer";

export const hasWebGpu = () => typeof navigator !== "undefined" && "gpu" in navigator && Boolean((navigator as { gpu?: unknown }).gpu);

/**
 * `dom`, `cpu`, `gpu` and Linux desktop `native-gpu` (ADR 0026) are the modes.
 * A person who picks `gpu` or `native-gpu` (URL) and has none is told (the canvas reports the failure and goes to the CPU).
 * A capture (`?capture=...`) is always `cpu`, so it never depends on the machine's GPU.
 */
export function parseRenderer(value: string | null, capture: boolean = false): EditorRenderer | null {
  if (value === "gpu") return capture ? "cpu" : "gpu";
  if (value === "native-gpu") return capture ? "cpu" : "native-gpu";
  if (value === "dom" || value === "cpu") return value;
  return null;
}

/** `?renderer=` wins, then the saved choice, then DOM. Never throws (private windows, blocked storage). */
export function readRendererPreference(): EditorRenderer {
  let capture = false;
  try {
    capture = readCaptureParams() !== null;
    const fromUrl = typeof window === "undefined" ? null : parseRenderer(new URLSearchParams(window.location.search).get("renderer"), capture);
    if (fromUrl) return fromUrl;
  } catch {
    // fall through to the saved choice
  }
  // A saved gpu without WebGPU (or native-gpu without desktop Vulkan) cannot start: open on CPU instead of warning every time.
  const saved = parseRenderer(readPersisted(key), capture);
  if (saved === "gpu" && !hasWebGpu()) return "cpu";
  if (saved === "native-gpu" && !hasDesktopNativeGpu()) return "cpu";
  return saved ?? "dom";
}

export function writeRendererPreference(renderer: EditorRenderer) {
  writePersisted(key, renderer);
}
