import type { CanvasRuntime, PixelSelection } from "../types";
import type { Cell, Stroke } from "./stroke";

export const UI_PIXEL = "pixelStroke";
export const UI_PIXEL_SELECTION_PREVIEW = "pixelSelectionPreview";

export type PixelDraft = { layerId: string; frame: number; stroke: Stroke };

export type PixelSelectionPreview =
  | { kind: "rect"; a: Cell; b: Cell }
  | { kind: "lasso"; points: readonly Cell[] }
  | { kind: "move"; selection: PixelSelection; dx: number; dy: number };

export const readDraft = (
  rt: Pick<CanvasRuntime, "overlay">,
): PixelDraft | null => rt.overlay.get<PixelDraft>(UI_PIXEL) ?? null;
export const writeDraft = (
  rt: Pick<CanvasRuntime, "overlay">,
  draft: PixelDraft | null,
) => rt.overlay.set(UI_PIXEL, draft);

export const writeSelectionPreview = (
  rt: Pick<CanvasRuntime, "overlay">,
  preview: PixelSelectionPreview | null,
) => rt.overlay.set(UI_PIXEL_SELECTION_PREVIEW, preview);
