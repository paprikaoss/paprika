import { copyOwner, isInstance } from "@paprika/core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { clearSelectionOp, defaultLayer } from "@/components/frontends/canvas";
import { useLiveClient } from "@/data/live";
import { useEditorStore } from "./editor-store";
import { useApplyOps } from "./use-apply";

export function firstColor(
  transparent: number | null,
  count: number,
): number | null {
  for (let i = 0; i < count; i++) if (i !== transparent) return i;
  return null;
}

export function usePixelEdit() {
  const { t } = useTranslation();
  const live = useLiveClient().store;
  const editor = useEditorStore();
  const apply = useApplyOps();
  return useMemo(
    () => ({
      enter: (spriteId: string, layerId: string | null = null): boolean => {
        const doc = live.state.doc;
        const sprite = doc?.nodes[spriteId];
        if (!doc || sprite?.type !== "sprite" || isInstance(sprite) || copyOwner(doc, sprite)) return false;
        const layer = layerId ?? defaultLayer(doc, sprite);
        if (!layer) return false;
        const transparent =
          sprite.colorMode === "indexed"
            ? (sprite.transparentIndex ?? null)
            : null;
        const same =
          editor.state.pixel?.spriteId === spriteId ? editor.state.pixel : null;
        editor.actions.enterPixels({
          spriteId,
          layerId: layer,
          frame: same?.frame ?? 0,
          primary:
            same?.primary ?? firstColor(transparent, sprite.palette.length),
          secondary:
            same?.secondary ??
            (sprite.colorMode === "indexed" ? transparent : null),
        });
        return true;
      },
      exit: () => editor.actions.exitPixels(),
      step: (delta: number) => {
        const pixel = editor.state.pixel;
        const sprite = pixel
          ? live.state.doc?.nodes[pixel.spriteId]
          : undefined;
        if (!pixel || sprite?.type !== "sprite") return;
        const count = sprite.frames.length;
        editor.actions.setPixel({
          frame: (pixel.frame + delta + count) % count,
        });
      },
      clearSelectionPixels: () => {
        const pixel = editor.state.pixel;
        const doc = live.state.doc;
        if (!pixel || !pixel.selection || !doc) return false;
        const op = clearSelectionOp(
          doc,
          pixel.spriteId,
          pixel.layerId,
          pixel.frame,
          pixel.selection,
        );
        if (op) void apply([op], t("app.shell.labels.clearPixels"));
        return true;
      },
    }),
    [live, editor, apply, t],
  );
}
