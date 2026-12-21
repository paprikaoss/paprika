import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { ExportImage } from "@/components/ui/export-image";
import { NumberField } from "@/components/ui/number-field";
import { Select } from "@/components/ui/select";
import { imageFileName, scaledSize } from "./download";
import { spriteFileNames, spriteFormatOf, spriteFormats, spriteFormatValue, spriteJsonFormats, spriteLayouts, spriteMaxPadding, spriteScales, spriteSummary, type ExportSprite, type SpriteFormat, type SpriteState } from "./sprite";
import type { ExportImageFormat, ExportOption, ExportSize } from "./types";

export type ImageState = {
  format: string;
  scale: number;
  custom: ExportSize | null;
  keepRatio: boolean;
  transparent: boolean;
  scope: string | null;
  frame: string | null;
  sprite: SpriteState;
};

export type ImagePanelProps = {
  state: ImageState;
  formats: readonly ExportImageFormat[];
  scales: readonly number[];
  scopes: readonly ExportOption[];
  frames?: readonly ExportOption[];
  sprite?: ExportSprite;
  size?: ExportSize;
  fileName: string;
  onChange: (patch: Partial<ImageState>) => void;
  onExport: () => unknown;
};

export function frameFileName(base: string, frames: readonly ExportOption[], frame: string | null): string {
  if (frames.length === 0) return base;
  return `${base}-f${Number(frame ?? frames[0]?.value ?? 0) + 1}`;
}

export function currentSize(state: ImageState, size: ExportSize | undefined): ExportSize | null {
  if (!size) return null;
  return state.custom ?? scaledSize(size, state.scale);
}

const allTags = "\u0000all";

function SpriteFields({ sprite, format, state, fileName, formatField, onChange, onExport }: { sprite: ExportSprite; format: SpriteFormat; state: SpriteState; fileName: string; formatField: ReactNode; onChange: (patch: Partial<SpriteState>) => void; onExport: () => unknown }) {
  const { t, i18n } = useTranslation();
  const tagOptions = [
    { value: allTags, label: t("frontends.exportDialog.image.sprite.all", { count: sprite.durations.length }) },
    ...sprite.tags.map((tag) => ({
      value: tag.name,
      label: t("frontends.exportDialog.image.sprite.tag", {
        name: tag.name,
        from: tag.from + 1,
        to: tag.to + 1,
        direction: t(`frontends.exportDialog.image.sprite.directions.${tag.direction}`, { defaultValue: tag.direction }),
      }),
    })),
  ];
  const summary = spriteSummary(sprite, format, state, fileName);
  const files = spriteFileNames(fileName, format, state.json);
  const footer =
    summary.kind === "sheet" || summary.kind === "filmstrip"
      ? t("frontends.exportDialog.image.sprite.sheetSummary", summary)
      : summary.kind === "ase"
        ? t("frontends.exportDialog.image.sprite.aseSummary", summary)
        : summary.kind === "frames"
          ? t("frontends.exportDialog.image.sprite.framesSummary", summary)
          : t("frontends.exportDialog.image.sprite.animationSummary", { ...summary, seconds: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(summary.ms / 1000) });
  const beforeScale = (
    <>
      <Select
        label={t("frontends.exportDialog.image.sprite.frames")}
        options={tagOptions}
        value={state.tag ?? allTags}
        onValueChange={(next) => next && onChange({ tag: next === allTags ? null : next })}
      />
      {format === "sheet" || format === "filmstrip" ? (
        <div className="flex items-end gap-2">
          <Select
            label={t("frontends.exportDialog.image.sprite.layout")}
            options={spriteLayouts.map((value) => ({ value, label: t(`frontends.exportDialog.image.sprite.layouts.${value}`) }))}
            value={state.layout}
            onValueChange={(next) => next && onChange({ layout: next })}
            fieldClassName="flex-1"
          />
          <NumberField
            label={t("frontends.exportDialog.image.sprite.padding")}
            incrementLabel={t("frontends.exportDialog.image.sprite.paddingIncrement")}
            decrementLabel={t("frontends.exportDialog.image.sprite.paddingDecrement")}
            suffix="px"
            min={0}
            max={spriteMaxPadding}
            step={1}
            value={state.padding}
            onValueCommit={(value) => onChange({ padding: Math.min(spriteMaxPadding, Math.max(0, Math.round(value ?? 0))) })}
            fieldClassName="w-28"
          />
        </div>
      ) : null}
    </>
  );
  const afterScale =
    format === "sheet" ? (
      <Select
        label={t("frontends.exportDialog.image.sprite.json")}
        options={spriteJsonFormats.map((value) => ({ value, label: t(`frontends.exportDialog.image.sprite.jsonFormats.${value}`) }))}
        value={state.json}
        onValueChange={(next) => next && onChange({ json: next })}
      />
    ) : format === "gif" || format === "webp" ? (
      <Checkbox label={t("frontends.exportDialog.image.sprite.loop")} checked={state.loop} onCheckedChange={(next) => onChange({ loop: next === true })} />
    ) : format === "filmstrip" ? (
      <div className="flex flex-col gap-2">
        <Checkbox label={t("frontends.exportDialog.image.sprite.playOrder")} checked={state.playOrder} onCheckedChange={(next) => onChange({ playOrder: next === true })} />
        <Checkbox label={t("frontends.exportDialog.image.sprite.onion")} checked={state.onion} onCheckedChange={(next) => onChange({ onion: next === true })} />
        {sprite.hasRig ? (
          <Checkbox label={t("frontends.exportDialog.image.sprite.showRig")} checked={state.showRig} onCheckedChange={(next) => onChange({ showRig: next === true })} />
        ) : null}
      </div>
    ) : null;
  return (
    <div className="flex flex-col gap-3">
      <ExportImage
        className="w-full"
        formats={[]}
        format={format}
        onFormatChange={() => undefined}
        formatField={formatField}
        beforeScale={beforeScale}
        afterScale={afterScale}
        scales={spriteScales.map((scale) => ({ value: String(scale), label: `${scale}x` }))}
        scale={String(state.scale)}
        onScaleChange={(next) => onChange({ scale: Number(next) })}
        fileName={files.join(" + ")}
        onExport={onExport}
        labels={{
          format: t("frontends.exportDialog.image.format"),
          scale: t("frontends.exportDialog.image.scale"),
          file: t("frontends.exportDialog.image.file"),
          vectorNote: t("frontends.exportDialog.image.vectorNote"),
          exportAction: t("frontends.exportDialog.image.exportAction"),
          pendingAnnouncement: t("frontends.exportDialog.pending"),
        }}
      />
      <p role="status" className="text-xs leading-[1.45] text-muted">
        {footer}
      </p>
      <p className="text-xs leading-[1.45] text-muted">{t("frontends.exportDialog.image.sprite.scaleNote")}</p>
    </div>
  );
}

export function ImagePanel({ state, formats, scales, scopes, frames = [], sprite, size, fileName, onChange, onExport }: ImagePanelProps) {
  const { t } = useTranslation();
  const formatField = sprite ? (
    <Select
      label={t("frontends.exportDialog.image.format")}
      options={formats.map(({ value, label }) => ({ value, label }))}
      groups={[{ label: t("frontends.exportDialog.image.sprite.group"), options: spriteFormats.map((value) => ({ value: spriteFormatValue(value), label: t(`frontends.exportDialog.image.sprite.formats.${value}`) })) }]}
      value={state.format}
      onValueChange={(next) => next && onChange({ format: next })}
    />
  ) : undefined;
  const format = formats.find((option) => option.value === state.format);
  const vector = format?.vector === true;
  const shown = vector ? null : currentSize(state, size);
  const [draft, setDraft] = useState<{ width?: number | null; height?: number | null }>({});

  const spriteFormat = spriteFormatOf(state.format);
  if (sprite && spriteFormat) {
    return (
      <SpriteFields
        sprite={sprite}
        format={spriteFormat}
        state={state.sprite}
        fileName={fileName}
        formatField={formatField}
        onChange={(patch) => onChange({ sprite: { ...state.sprite, ...patch } })}
        onExport={onExport}
      />
    );
  }

  const setWidth = (value: number | null) => {
    setDraft((current) => ({ ...current, width: undefined }));
    if (value === null || value < 1 || !size || !shown) return;
    const width = Math.round(value);
    const height = state.keepRatio ? Math.max(1, Math.round((width * size.height) / size.width)) : shown.height;
    onChange({ custom: { width, height } });
  };
  const setHeight = (value: number | null) => {
    setDraft((current) => ({ ...current, height: undefined }));
    if (value === null || value < 1 || !size || !shown) return;
    const height = Math.round(value);
    const width = state.keepRatio ? Math.max(1, Math.round((height * size.width) / size.height)) : shown.width;
    onChange({ custom: { width, height } });
  };

  return (
    <div className="flex flex-col gap-3">
      {scopes.length > 0 ? (
        <Select
          label={t("frontends.exportDialog.image.scope")}
          options={[...scopes]}
          value={state.scope ?? scopes[0]?.value}
          onValueChange={(next) => next && onChange({ scope: next })}
        />
      ) : null}
      {frames.length > 0 ? (
        <Select
          label={t("frontends.exportDialog.image.frame")}
          options={[...frames]}
          value={state.frame ?? frames[0]?.value}
          onValueChange={(next) => next && onChange({ frame: next })}
        />
      ) : null}
      {shown && size ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs leading-[1.4] font-semibold text-muted">{t("frontends.exportDialog.image.size")}</span>
          <div className="flex items-start gap-2">
            <NumberField
              aria-label={t("frontends.exportDialog.image.width")}
              prefix={t("frontends.exportDialog.image.width")}
              incrementLabel={t("frontends.exportDialog.image.widthIncrement")}
              decrementLabel={t("frontends.exportDialog.image.widthDecrement")}
              min={1}
              step={1}
              value={draft.width !== undefined ? draft.width : shown.width}
              onValueChange={(value) => setDraft((current) => ({ ...current, width: value }))}
              onValueCommit={setWidth}
              fieldClassName="flex-1"
            />
            <NumberField
              aria-label={t("frontends.exportDialog.image.height")}
              prefix={t("frontends.exportDialog.image.height")}
              incrementLabel={t("frontends.exportDialog.image.heightIncrement")}
              decrementLabel={t("frontends.exportDialog.image.heightDecrement")}
              min={1}
              step={1}
              value={draft.height !== undefined ? draft.height : shown.height}
              onValueChange={(value) => setDraft((current) => ({ ...current, height: value }))}
              onValueCommit={setHeight}
              fieldClassName="flex-1"
            />
          </div>
          <Checkbox label={t("frontends.exportDialog.image.keepRatio")} checked={state.keepRatio} onCheckedChange={(next) => onChange({ keepRatio: next === true })} />
        </div>
      ) : null}
      <ExportImage
        className="w-full"
        formats={formats}
        format={state.format}
        onFormatChange={(next) => onChange({ format: next })}
        formatField={formatField}
        vector={vector}
        scales={scales.map((scale) => ({ value: String(scale), label: `${scale}x` }))}
        scale={state.custom ? "" : String(state.scale)}
        onScaleChange={(next) => onChange({ scale: Number(next), custom: null })}
        fileName={imageFileName(frameFileName(fileName, frames, state.frame), state.format, state.scale, !vector && !state.custom)}
        dimensions={shown ? `${shown.width} × ${shown.height}` : undefined}
        onExport={onExport}
        labels={{
          format: t("frontends.exportDialog.image.format"),
          scale: t("frontends.exportDialog.image.scale"),
          file: t("frontends.exportDialog.image.file"),
          vectorNote: t("frontends.exportDialog.image.vectorNote"),
          exportAction: t("frontends.exportDialog.image.exportAction"),
          pendingAnnouncement: t("frontends.exportDialog.pending"),
        }}
      />
      {format?.transparent ? (
        <Checkbox label={t("frontends.exportDialog.image.transparent")} checked={state.transparent} onCheckedChange={(next) => onChange({ transparent: next === true })} />
      ) : null}
      {shown && !vector ? <p className="text-xs leading-[1.45] text-muted">{t("frontends.exportDialog.image.sizeNote")}</p> : null}
    </div>
  );
}
