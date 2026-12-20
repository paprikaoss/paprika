import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  FlipHorizontal2,
  FlipVertical2,
  WandSparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconToggle } from "@/components/ui/icon-toggle";
import { NumberField } from "@/components/ui/number-field";
import { Pill } from "@/components/ui/pill";
import { Popover } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { Toolbar, ToolbarSeparator } from "@/components/ui/toolbar-group";
import { cn } from "@/lib/utils";
import {
  PIXEL_MAX_BRUSH,
  type PixelBarProps,
  type PixelDitherPattern,
} from "./types";

const DITHER_OPTIONS: readonly PixelDitherPattern[] = [
  "checker",
  "bayer2",
  "bayer4",
];

export function PixelBar({
  name,
  width,
  height,
  mode,
  colors,
  brush,
  grid,
  onion,
  rig = true,
  symmetryX = false,
  symmetryY = false,
  showDitherPattern = false,
  ditherPattern = "checker",
  hasSelection = false,
  onBrushChange,
  onGridChange,
  onOnionChange,
  onRigChange,
  onSymmetryXChange,
  onSymmetryYChange,
  onDitherPatternChange,
  onTransformShift,
  onTransformOutline,
  onTransformRecolor,
  onClearSelection,
  onDone,
  className,
}: PixelBarProps) {
  const { t } = useTranslation();
  const [dx, setDx] = useState(1);
  const [dy, setDy] = useState(0);
  const [wrap, setWrap] = useState(true);
  const [connectivity, setConnectivity] = useState<4 | 8>(4);
  const [inside, setInside] = useState(false);

  const hasTransform = Boolean(
    onTransformShift || onTransformOutline || onTransformRecolor,
  );

  return (
    <Toolbar
      aria-label={t("frontends.pixelEditor.bar.label")}
      className={cn("gap-2 py-1.5 ps-3 pe-1.5", className)}
    >
      <span className="hidden text-sm font-bold whitespace-nowrap text-fg 2xl:inline">
        {t("frontends.pixelEditor.bar.title")}
      </span>
      <Pill className="max-w-56 truncate whitespace-nowrap">
        {t("frontends.pixelEditor.bar.summary", {
          name,
          width,
          height,
          mode: t(`frontends.pixelEditor.bar.${mode}`),
          count: colors,
        })}
      </Pill>
      <NumberField
        aria-label={t("frontends.pixelEditor.bar.brush")}
        prefix="T"
        suffix="px"
        incrementLabel={t("frontends.pixelEditor.bar.brushIncrement")}
        decrementLabel={t("frontends.pixelEditor.bar.brushDecrement")}
        min={1}
        max={PIXEL_MAX_BRUSH}
        step={1}
        value={brush}
        onValueCommit={(value) =>
          onBrushChange(
            Math.min(PIXEL_MAX_BRUSH, Math.max(1, Math.round(value ?? 1))),
          )
        }
        fieldClassName="w-24"
        className="h-8"
      />
      <Checkbox
        label={t("frontends.pixelEditor.bar.grid")}
        checked={grid}
        onCheckedChange={(on) => onGridChange(on === true)}
        labelClassName="whitespace-nowrap text-sm"
      />
      <Checkbox
        label={t("frontends.pixelEditor.bar.onion")}
        checked={onion}
        onCheckedChange={(on) => onOnionChange(on === true)}
        labelClassName="whitespace-nowrap text-sm"
      />
      {onRigChange ? (
        <Checkbox
          label={t("frontends.pixelEditor.bar.rig")}
          checked={rig}
          onCheckedChange={(on) => onRigChange(on === true)}
          labelClassName="whitespace-nowrap text-sm"
        />
      ) : null}
      {onSymmetryXChange || onSymmetryYChange ? (
        <>
          <ToolbarSeparator />
          {onSymmetryXChange ? (
            <IconToggle
              aria-label={t("frontends.pixelEditor.bar.symmetryX")}
              title={t("frontends.pixelEditor.bar.symmetryX")}
              size="md"
              pressed={symmetryX}
              onPressedChange={(on) => onSymmetryXChange(on)}
            >
              <FlipHorizontal2 aria-hidden="true" />
            </IconToggle>
          ) : null}
          {onSymmetryYChange ? (
            <IconToggle
              aria-label={t("frontends.pixelEditor.bar.symmetryY")}
              title={t("frontends.pixelEditor.bar.symmetryY")}
              size="md"
              pressed={symmetryY}
              onPressedChange={(on) => onSymmetryYChange(on)}
            >
              <FlipVertical2 aria-hidden="true" />
            </IconToggle>
          ) : null}
        </>
      ) : null}
      {showDitherPattern && onDitherPatternChange ? (
        <Select
          aria-label={t("frontends.pixelEditor.bar.ditherPattern")}
          value={ditherPattern}
          onValueChange={(v) =>
            onDitherPatternChange(v as PixelDitherPattern)
          }
          options={DITHER_OPTIONS.map((p) => ({
            value: p,
            label: t(`frontends.pixelEditor.bar.dither.${p}`),
          }))}
          className="h-8 w-32"
        />
      ) : null}
      {hasTransform ? (
        <Popover
          side="bottom"
          align="center"
          title={t("frontends.pixelEditor.transform.title")}
          trigger={
            <ToolbarButton
              aria-label={t("frontends.pixelEditor.transform.trigger")}
              title={t("frontends.pixelEditor.transform.trigger")}
            >
              <WandSparkles aria-hidden="true" />
            </ToolbarButton>
          }
        >
          <div
            className="flex w-64 flex-col gap-3"
            data-testid="pixel-transform-popover"
          >
            {hasSelection ? (
              <p className="text-xs font-medium text-select-soft-ink">
                {t("frontends.pixelEditor.transform.scopedSelection")}
              </p>
            ) : null}
            {onTransformShift ? (
              <div className="flex flex-col gap-2 border-b border-line pb-2.5">
                <p className="text-xs font-semibold text-fg">
                  {t("frontends.pixelEditor.transform.shiftTitle")}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <NumberField
                    aria-label={t("frontends.pixelEditor.transform.dx")}
                    prefix="ΔX"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-width}
                    max={width}
                    step={1}
                    value={dx}
                    onValueCommit={(v) =>
                      setDx(Math.round(v ?? 0))
                    }
                  />
                  <NumberField
                    aria-label={t("frontends.pixelEditor.transform.dy")}
                    prefix="ΔY"
                    incrementLabel={t("frontends.pixelEditor.rig.inc")}
                    decrementLabel={t("frontends.pixelEditor.rig.dec")}
                    min={-height}
                    max={height}
                    step={1}
                    value={dy}
                    onValueCommit={(v) =>
                      setDy(Math.round(v ?? 0))
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Checkbox
                    label={t("frontends.pixelEditor.transform.wrap")}
                    checked={wrap}
                    onCheckedChange={(on) => setWrap(on === true)}
                    labelClassName="text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onTransformShift(dx, dy, wrap)}
                  >
                    {t("frontends.pixelEditor.transform.applyShift")}
                  </Button>
                </div>
                <div className="flex items-center gap-1">
                  <ToolbarButton
                    aria-label={t("frontends.pixelEditor.transform.nudgeLeft")}
                    onClick={() => onTransformShift(-1, 0, wrap)}
                  >
                    <ArrowLeft aria-hidden="true" />
                  </ToolbarButton>
                  <ToolbarButton
                    aria-label={t("frontends.pixelEditor.transform.nudgeRight")}
                    onClick={() => onTransformShift(1, 0, wrap)}
                  >
                    <ArrowRight aria-hidden="true" />
                  </ToolbarButton>
                  <ToolbarButton
                    aria-label={t("frontends.pixelEditor.transform.nudgeUp")}
                    onClick={() => onTransformShift(0, -1, wrap)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </ToolbarButton>
                  <ToolbarButton
                    aria-label={t("frontends.pixelEditor.transform.nudgeDown")}
                    onClick={() => onTransformShift(0, 1, wrap)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </ToolbarButton>
                </div>
              </div>
            ) : null}
            {onTransformOutline ? (
              <div className="flex flex-col gap-2 border-b border-line pb-2.5">
                <p className="text-xs font-semibold text-fg">
                  {t("frontends.pixelEditor.transform.outlineTitle")}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <Select
                    aria-label={t(
                      "frontends.pixelEditor.transform.connectivity",
                    )}
                    value={String(connectivity)}
                    onValueChange={(v) =>
                      setConnectivity(v === "8" ? 8 : 4)
                    }
                    options={[
                      {
                        value: "4",
                        label: t("frontends.pixelEditor.transform.conn4"),
                      },
                      {
                        value: "8",
                        label: t("frontends.pixelEditor.transform.conn8"),
                      },
                    ]}
                    className="h-8 w-24"
                  />
                  <Checkbox
                    label={t("frontends.pixelEditor.transform.inside")}
                    checked={inside}
                    onCheckedChange={(on) => setInside(on === true)}
                    labelClassName="text-xs"
                  />
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onTransformOutline(connectivity, inside)}
                >
                  {t("frontends.pixelEditor.transform.applyOutline")}
                </Button>
              </div>
            ) : null}
            {onTransformRecolor ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-semibold text-fg">
                  {t("frontends.pixelEditor.transform.recolorTitle")}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onTransformRecolor}
                >
                  {t("frontends.pixelEditor.transform.applyRecolor")}
                </Button>
              </div>
            ) : null}
          </div>
        </Popover>
      ) : null}
      {hasSelection && onClearSelection ? (
        <ToolbarButton
          aria-label={t("frontends.pixelEditor.bar.clearSelection")}
          title={t("frontends.pixelEditor.bar.clearSelection")}
          onClick={onClearSelection}
        >
          <X aria-hidden="true" />
        </ToolbarButton>
      ) : null}
      <ToolbarSeparator />
      <Button variant="secondary" size="sm" onClick={onDone}>
        {t("frontends.pixelEditor.bar.done")}
      </Button>
    </Toolbar>
  );
}
