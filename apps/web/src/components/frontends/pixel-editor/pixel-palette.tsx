import { ArrowLeftRight, Plus, Sparkles } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ColorField } from "@/components/ui/color-field";
import { ColorPicker } from "@/components/ui/color-picker";
import { IconButton } from "@/components/ui/icon-button";
import { Select } from "@/components/ui/select";
import { colorPickerLabels } from "../_shared/color-labels";
import { cn } from "@/lib/utils";
import type { PixelPaletteProps, PixelSwatch } from "./types";

const CHECKER: CSSProperties = {
  backgroundImage:
    "repeating-conic-gradient(var(--color-checker) 0 25%, var(--color-checker-bg) 0 50%)",
  backgroundSize: "8px 8px",
};

const fill = (swatch: PixelSwatch | undefined): CSSProperties =>
  swatch?.color ? { backgroundColor: swatch.color } : CHECKER;

export function PixelPalette({
  swatches,
  primary,
  secondary,
  tokenRamps,
  onPrimaryChange,
  onSecondaryChange,
  onSwap,
  onColorCommit,
  onAdd,
  onApplyTokenRamp,
}: PixelPaletteProps) {
  const { t } = useTranslation();
  const [selectedRamp, setSelectedRamp] = useState<string>("");
  const activeRamp =
    tokenRamps && tokenRamps.length > 0
      ? (tokenRamps.find((r) => r.prefix === selectedRamp) ?? tokenRamps[0]!)
      : null;
  const name = (swatch: PixelSwatch) => {
    if (swatch.index === null)
      return t("frontends.pixelEditor.palette.transparent");
    return swatch.name
      ? t("frontends.pixelEditor.palette.named", {
          index: swatch.index,
          name: swatch.name,
        })
      : t("frontends.pixelEditor.palette.color", { index: swatch.index });
  };
  const find = (index: number | null) =>
    swatches.find((s) => s.index === index);
  const picked = find(primary);
  const editable =
    picked && picked.index !== null && picked.color !== null ? picked : null;
  const shown = editable?.value?.startsWith("#")
    ? editable.value
    : (editable?.color ?? "");
  const chip = (index: number | null, label: string, className: string) => {
    const swatch = find(index);
    return (
      <span
        role="img"
        aria-label={`${label}: ${swatch ? name(swatch) : t("frontends.pixelEditor.palette.transparent")}`}
        data-pixel-chip={label}
        className={cn(
          "absolute size-9 rounded-md border-2 border-panel shadow-popover",
          className,
        )}
        style={fill(swatch)}
      />
    );
  };
  return (
    <section
      aria-label={t("frontends.pixelEditor.palette.title")}
      data-testid="pixel-palette"
      className="flex flex-col gap-3 p-3"
    >
      <h2 className="text-xs font-bold tracking-[0.8px] text-label uppercase">
        {t("frontends.pixelEditor.palette.title")}
      </h2>
      <div className="flex items-center gap-3">
        <div className="relative size-14 shrink-0">
          {chip(
            secondary,
            t("frontends.pixelEditor.palette.secondary"),
            "end-0 bottom-0",
          )}
          {chip(
            primary,
            t("frontends.pixelEditor.palette.primary"),
            "start-0 top-0",
          )}
        </div>
        <IconButton
          aria-label={t("frontends.pixelEditor.palette.swap")}
          size="sm"
          onClick={onSwap}
        >
          <ArrowLeftRight aria-hidden="true" />
        </IconButton>
        <p className="text-sm font-semibold text-fg">
          {find(primary)
            ? name(find(primary)!)
            : t("frontends.pixelEditor.palette.transparent")}
        </p>
      </div>
      <div
        role="group"
        aria-label={t("frontends.pixelEditor.palette.label")}
        className="grid grid-cols-[repeat(auto-fill,minmax(28px,1fr))] gap-1"
      >
        {swatches.map((swatch) => {
          const isPrimary = swatch.index === primary;
          const isSecondary = swatch.index === secondary;
          return (
            <button
              key={swatch.index ?? "transparent"}
              type="button"
              aria-label={name(swatch)}
              aria-pressed={isPrimary}
              title={name(swatch)}
              data-pixel-swatch={swatch.index ?? "transparent"}
              data-secondary={isSecondary || undefined}
              onClick={() => onPrimaryChange(swatch.index)}
              onContextMenu={(event) => {
                event.preventDefault();
                onSecondaryChange(swatch.index);
              }}
              className={cn(
                "aspect-square cursor-pointer rounded-sm border border-swatch-line outline-offset-1 focus-visible:outline-2 focus-visible:outline-select",
                isPrimary && "outline-2 outline-solid outline-select-brand",
                isSecondary &&
                  !isPrimary &&
                  "outline-2 outline-dashed outline-select-brand",
              )}
              style={fill(swatch)}
            />
          );
        })}
        {onAdd ? (
          <IconButton
            aria-label={t("frontends.pixelEditor.palette.add")}
            title={t("frontends.pixelEditor.palette.add")}
            size="sm"
            bordered
            className="aspect-square size-auto"
            onClick={onAdd}
          >
            <Plus aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        {t("frontends.pixelEditor.palette.hint")}
      </p>
      {onColorCommit && editable ? (
        <div className="flex flex-col gap-2" data-testid="pixel-entry">
          <ColorField
            value={shown}
            label={t("frontends.pixelEditor.palette.entry", {
              name: name(editable),
            })}
            emptyLabel={t("frontends.pixelEditor.palette.transparent")}
            popoverLabel={t("frontends.pixelEditor.palette.entry", {
              name: name(editable),
            })}
          >
            <ColorPicker
              key={editable.index}
              labels={colorPickerLabels(t)}
              defaultValue={shown}
              onValueCommit={(next) => onColorCommit(editable.index!, next)}
            />
          </ColorField>
          <p className="text-xs text-muted">
            {t("frontends.pixelEditor.palette.entryHint")}
          </p>
        </div>
      ) : null}
      {activeRamp && tokenRamps && onApplyTokenRamp ? (
        <div
          className="flex flex-col gap-2 border-t border-line pt-3"
          data-testid="pixel-token-ramp"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold tracking-[0.8px] text-label uppercase">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>{t("frontends.pixelEditor.palette.tokenRampTitle")}</span>
          </div>
          {tokenRamps.length > 1 ? (
            <Select
              aria-label={t("frontends.pixelEditor.palette.tokenRampGroup")}
              value={activeRamp.prefix}
              onValueChange={(v) => {
                if (v !== null) setSelectedRamp(v);
              }}
              options={tokenRamps.map((r) => ({
                value: r.prefix,
                label: r.prefix
                  ? t("frontends.pixelEditor.palette.tokenRampNamed", {
                      prefix: r.prefix,
                      count: r.count,
                    })
                  : t("frontends.pixelEditor.palette.tokenRampAll", {
                      count: r.count,
                    }),
              }))}
              className="h-8 w-full"
            />
          ) : (
            <p className="text-xs text-muted">
              {activeRamp.prefix
                ? t("frontends.pixelEditor.palette.tokenRampNamed", {
                    prefix: activeRamp.prefix,
                    count: activeRamp.count,
                  })
                : t("frontends.pixelEditor.palette.tokenRampAll", {
                    count: activeRamp.count,
                  })}
            </p>
          )}
          <div className="flex flex-wrap gap-1" aria-hidden="true">
            {activeRamp.colors.slice(0, 12).map((hex, i) => (
              <span
                key={`${hex}-${i}`}
                className="size-4 rounded-xs border border-swatch-line"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              onClick={() => onApplyTokenRamp(activeRamp.prefix, false)}
            >
              {t("frontends.pixelEditor.palette.tokenRampAppend")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onApplyTokenRamp(activeRamp.prefix, true)}
            >
              {t("frontends.pixelEditor.palette.tokenRampReplace")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
