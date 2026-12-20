import type { SpriteSliceKind } from "@paprika/core";
import { Crosshair, Grid2x2, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { NumberField } from "@/components/ui/number-field";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import type { PixelMetaProps } from "./types";

const SLICE_KINDS: readonly SpriteSliceKind[] = [
  "slice",
  "hitbox",
  "hurtbox",
  "anchor",
];

export function PixelMeta({
  gridWidth,
  gridHeight,
  layerName,
  isTilemapLayer,
  slices,
  tilesets,
  onAddSlice,
  onUpdateSlice,
  onDeleteSlice,
  onExtractTileset,
}: PixelMetaProps) {
  const { t } = useTranslation();
  const [tileW, setTileW] = useState(() => Math.min(8, Math.max(1, gridWidth)));
  const [tileH, setTileH] = useState(() => Math.min(8, Math.max(1, gridHeight)));
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const handleDelete = (id: string, index: number) => {
    const next = slices[index + 1] ?? slices[index - 1];
    onDeleteSlice(id);
    queueMicrotask(() => {
      if (next) {
        rowRefs.current.get(next.id)?.querySelector<HTMLElement>("input,button")?.focus();
      } else {
        addBtnRef.current?.focus();
      }
    });
  };

  return (
    <section
      aria-label={t("frontends.pixelEditor.meta.title")}
      data-testid="pixel-meta"
      className="flex flex-col gap-4 p-3"
    >
      {/* Slices & Hitboxes */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold tracking-[0.8px] text-label uppercase">
            {t("frontends.pixelEditor.meta.slicesTitle", {
              count: slices.length,
            })}
          </h2>
          <div className="flex items-center gap-1">
            <Button
              ref={addBtnRef}
              size="sm"
              variant="secondary"
              onClick={() => onAddSlice("slice")}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              {t("frontends.pixelEditor.meta.addSlice")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onAddSlice("hitbox")}
            >
              <Crosshair className="size-3.5" aria-hidden="true" />
              {t("frontends.pixelEditor.meta.addHitbox")}
            </Button>
          </div>
        </div>
        {slices.length === 0 ? (
          <p className="text-xs text-muted">
            {t("frontends.pixelEditor.meta.slicesEmpty")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {slices.map((sl, index) => (
              <div
                key={sl.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(sl.id, el);
                  else rowRefs.current.delete(sl.id);
                }}
                data-slice-row={sl.id}
                className="flex flex-col gap-2 rounded-md border border-line bg-surface p-2"
              >
                <div className="flex items-center gap-1.5">
                  <TextField
                    aria-label={t("frontends.pixelEditor.meta.sliceName")}
                    value={sl.name}
                    onChange={(e) =>
                      onUpdateSlice(sl.id, { name: e.target.value })
                    }
                    className="h-7 min-w-0 flex-1 text-xs"
                  />
                  <Select
                    aria-label={t("frontends.pixelEditor.meta.sliceKind")}
                    value={sl.kind}
                    onValueChange={(v) => {
                      if (v) onUpdateSlice(sl.id, { kind: v as SpriteSliceKind });
                    }}
                    options={SLICE_KINDS.map((k) => ({
                      value: k,
                      label: t(`frontends.pixelEditor.meta.kinds.${k}`),
                    }))}
                    className="h-7 w-24"
                  />
                  <IconButton
                    aria-label={t("frontends.pixelEditor.meta.deleteSlice", {
                      name: sl.name,
                    })}
                    size="xs"
                    onClick={() => handleDelete(sl.id, index)}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.sliceX")}
                    prefix="X"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-gridWidth}
                    max={gridWidth}
                    step={1}
                    value={sl.x}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, { x: Math.round(v ?? 0) })
                    }
                  />
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.sliceY")}
                    prefix="Y"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-gridHeight}
                    max={gridHeight}
                    step={1}
                    value={sl.y}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, { y: Math.round(v ?? 0) })
                    }
                  />
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.sliceW")}
                    prefix="W"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={1}
                    max={gridWidth}
                    step={1}
                    value={sl.w}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, { w: Math.max(1, Math.round(v ?? 1)) })
                    }
                  />
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.sliceH")}
                    prefix="H"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={1}
                    max={gridHeight}
                    step={1}
                    value={sl.h}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, { h: Math.max(1, Math.round(v ?? 1)) })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.pivotX")}
                    prefix="PX"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-gridWidth}
                    max={gridWidth}
                    step={1}
                    value={sl.pivot?.x ?? Math.round(sl.x + sl.w / 2)}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, {
                        pivot: {
                          x: Math.round(v ?? 0),
                          y: sl.pivot?.y ?? Math.round(sl.y + sl.h / 2),
                        },
                      })
                    }
                  />
                  <NumberField
                    aria-label={t("frontends.pixelEditor.meta.pivotY")}
                    prefix="PY"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-gridHeight}
                    max={gridHeight}
                    step={1}
                    value={sl.pivot?.y ?? Math.round(sl.y + sl.h / 2)}
                    onValueCommit={(v) =>
                      onUpdateSlice(sl.id, {
                        pivot: {
                          x: sl.pivot?.x ?? Math.round(sl.x + sl.w / 2),
                          y: Math.round(v ?? 0),
                        },
                      })
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tilesets & Tilemaps */}
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-bold tracking-[0.8px] text-label uppercase">
            <Grid2x2 className="size-3.5" aria-hidden="true" />
            {t("frontends.pixelEditor.meta.tilesetsTitle", {
              count: tilesets.length,
            })}
          </h2>
          {isTilemapLayer ? (
            <Pill>{t("frontends.pixelEditor.meta.tilemapBadge")}</Pill>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <NumberField
            aria-label={t("frontends.pixelEditor.meta.tileWidth")}
            prefix="TW"
            suffix="px"
            incrementLabel={t("frontends.pixelEditor.rig.inc")}
            decrementLabel={t("frontends.pixelEditor.rig.dec")}
            min={1}
            max={256}
            step={1}
            value={tileW}
            onValueCommit={(v) =>
              setTileW(Math.min(256, Math.max(1, Math.round(v ?? 8))))
            }
          />
          <NumberField
            aria-label={t("frontends.pixelEditor.meta.tileHeight")}
            prefix="TH"
            suffix="px"
            incrementLabel={t("frontends.pixelEditor.rig.inc")}
            decrementLabel={t("frontends.pixelEditor.rig.dec")}
            min={1}
            max={256}
            step={1}
            value={tileH}
            onValueCommit={(v) =>
              setTileH(Math.min(256, Math.max(1, Math.round(v ?? 8))))
            }
          />
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onExtractTileset(tileW, tileH)}
        >
          {t("frontends.pixelEditor.meta.extractTileset", { layer: layerName })}
        </Button>
        {tilesets.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {tilesets.map((ts) => (
              <div
                key={ts.id}
                data-tileset-row={ts.id}
                className="flex items-center justify-between rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                <span className="truncate font-semibold text-fg">{ts.name}</span>
                <span className="shrink-0 text-muted tabular-nums">
                  {t("frontends.pixelEditor.meta.tilesetSummary", {
                    w: ts.tileWidth,
                    h: ts.tileHeight,
                    count: ts.tileCount,
                  })}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted">
            {t("frontends.pixelEditor.meta.tilesetsEmpty")}
          </p>
        )}
      </div>
    </section>
  );
}
