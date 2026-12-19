import { readPersisted, writePersisted } from "@/lib/persist";
import { readCaptureParams } from "./capture";
import { hasDesktopNativeGpu } from "./desktop-gpu-transport";
import type { EditorRenderer } from "./editor-store";
import { wasmAvailable } from "./wasm-module";

/** `paprika.renderer` in localStorage: `"auto"` (default) or `"dom"` (compatibility mode). */
const key = "renderer";

export type RendererPreferenceChoice = "auto" | "dom";

export const hasWebGpu = () => typeof navigator !== "undefined" && "gpu" in navigator && Boolean((navigator as { gpu?: unknown }).gpu);

const unavailableGpus = new Set<"gpu" | "native-gpu">();

/** Remembers a failed hardware GPU probe for this page session so toggling Auto -> DOM -> Auto never re-probes a missing adapter. */
export function markGpuUnavailable(mode: "gpu" | "native-gpu") {
  unavailableGpus.add(mode);
}

/** Test-only helper to clear cached GPU probe failures between test cases. */
export function resetGpuAvailabilityForTests() {
  unavailableGpus.clear();
}

/**
 * Picks the best canvas backend automatically: Linux hardware Vulkan -> browser hardware WebGPU -> DOM.
 * Single-threaded WASM CPU (`vello_cpu`) is never chosen automatically because browser-composited DOM is
 * faster on pan/zoom and single-node writes; `cpu` remains available for deterministic `?capture=` and `?renderer=cpu`.
 */
export function resolveAutoRenderer(wasmBuilt: boolean = wasmAvailable): EditorRenderer {
  if (hasDesktopNativeGpu() && !unavailableGpus.has("native-gpu")) return "native-gpu";
  if (wasmBuilt && hasWebGpu() && !unavailableGpus.has("gpu")) return "gpu";
  return "dom";
}

function resolveDefaultRenderer(wasmBuilt: boolean, capture: boolean): EditorRenderer {
  if (capture) return wasmBuilt ? "cpu" : "dom";
  return resolveAutoRenderer(wasmBuilt);
}

/**
 * Parses explicit renderer overrides (`?renderer=` in E2E/perf/capture harnesses) or saved preferences.
 * A capture (`?capture=...`) forces `cpu` for GPU/auto modes so captures never depend on host GPU drivers.
 */
export function parseRenderer(value: string | null, capture: boolean = false, wasmBuilt: boolean = wasmAvailable): EditorRenderer | null {
  if (value === "auto") return resolveDefaultRenderer(wasmBuilt, capture);
  if (value === "gpu" || value === "native-gpu") return capture ? "cpu" : value;
  if (value === "dom" || value === "cpu") return value;
  return null;
}

/** User-facing menu selection (`"auto"` or `"dom"`), matching `?renderer=` first, then `paprika.renderer`. */
export function readRendererMode(): RendererPreferenceChoice {
  try {
    if (typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("renderer");
      if (param === "dom") return "dom";
      if (param === "auto" || param === "cpu" || param === "gpu" || param === "native-gpu") return "auto";
    }
  } catch {
    // fall through to the saved choice
  }
  return readPersisted(key) === "dom" ? "dom" : "auto";
}

/** True when `?renderer=` explicitly requested this exact backend (e.g. `?renderer=gpu` in tests). */
export function isExplicitRendererUrl(mode: EditorRenderer): boolean {
  try {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("renderer") === mode;
  } catch {
    return false;
  }
}

/** `?renderer=` wins, then saved Compatibility mode (`dom`), otherwise Automatic. Never throws. */
export function readRendererPreference(wasmBuilt: boolean = wasmAvailable): EditorRenderer {
  let capture = false;
  try {
    capture = readCaptureParams() !== null;
    const fromUrl = typeof window === "undefined" ? null : parseRenderer(new URLSearchParams(window.location.search).get("renderer"), capture, wasmBuilt);
    if (fromUrl) return fromUrl;
  } catch {
    // fall through to the saved choice
  }
  const saved = readPersisted(key);
  if (saved === "dom") return "dom";
  return resolveDefaultRenderer(wasmBuilt, capture);
}

export function writeRendererPreference(choice: RendererPreferenceChoice) {
  writePersisted(key, choice);
}
