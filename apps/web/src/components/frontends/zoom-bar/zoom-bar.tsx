import { ChevronDown, ChevronUp, Magnet, Maximize2, Minimize2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { NumberField } from "@/components/ui/number-field";
import { Popover } from "@/components/ui/popover";
import { ToolbarButton, ToolbarToggle } from "@/components/ui/toolbar-button";
import { ToolbarSeparator } from "@/components/ui/toolbar-group";
import { Tooltip } from "@/components/ui/tooltip";
import { ZoomControl } from "@/components/ui/zoom-control";
import type { ZoomBarProps, ZoomNudgeStep } from "./types";

const clampStep = (raw: number | null, max: number, fallback: number): number => {
  if (raw === null || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(1, Math.round(raw)));
};

function NudgeStepPopover({ nudge, onChange }: { nudge: ZoomNudgeStep; onChange: (next: ZoomNudgeStep) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<{ small?: number | null; big?: number | null }>({});
  const [seen, setSeen] = useState(`${nudge.small}:${nudge.big}`);
  const current = `${nudge.small}:${nudge.big}`;
  if (seen !== current) {
    setSeen(current);
    setDraft({});
  }

  const commitSmall = (raw: number | null) => {
    setDraft((prev) => ({ ...prev, small: undefined }));
    const next = clampStep(raw, 100, nudge.small);
    if (next !== nudge.small) onChange({ small: next, big: nudge.big });
  };
  const commitBig = (raw: number | null) => {
    setDraft((prev) => ({ ...prev, big: undefined }));
    const next = clampStep(raw, 200, nudge.big);
    if (next !== nudge.big) onChange({ small: nudge.small, big: next });
  };

  return (
    <Popover
      side="top"
      align="end"
      title={t("frontends.zoomBar.nudgeTitle")}
      description={t("frontends.zoomBar.nudgeSaved")}
      trigger={
        <ToolbarButton
          aria-label={t("frontends.zoomBar.nudgeButton", { small: nudge.small, big: nudge.big })}
          data-testid="nudge-step-trigger"
          className="h-7 w-auto px-2 text-xs font-semibold tabular-nums text-fg"
        >
          {`${nudge.small}/${nudge.big} px`}
        </ToolbarButton>
      }
    >
      <div className="grid grid-cols-2 items-end gap-3">
        <NumberField
          label={t("frontends.zoomBar.nudgeSmall")}
          incrementLabel={t("frontends.zoomBar.nudgeSmallIncrement")}
          decrementLabel={t("frontends.zoomBar.nudgeSmallDecrement")}
          suffix="px"
          min={1}
          max={100}
          step={1}
          value={draft.small !== undefined ? draft.small : nudge.small}
          inputClassName="tabular-nums"
          boxProps={{ "data-testid": "nudge-small-field" }}
          onValueChange={(value) => setDraft((prev) => ({ ...prev, small: value }))}
          onValueCommit={commitSmall}
        />
        <NumberField
          label={t("frontends.zoomBar.nudgeBig")}
          incrementLabel={t("frontends.zoomBar.nudgeBigIncrement")}
          decrementLabel={t("frontends.zoomBar.nudgeBigDecrement")}
          suffix="px"
          min={1}
          max={200}
          step={1}
          value={draft.big !== undefined ? draft.big : nudge.big}
          inputClassName="tabular-nums"
          boxProps={{ "data-testid": "nudge-big-field" }}
          onValueChange={(value) => setDraft((prev) => ({ ...prev, big: value }))}
          onValueCommit={commitBig}
        />
      </div>
      {nudge.small !== 1 || nudge.big !== 10 ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="nudge-reset"
          onClick={() => {
            setDraft({});
            onChange({ small: 1, big: 10 });
          }}
        >
          {t("frontends.zoomBar.nudgeReset")}
        </Button>
      ) : null}
    </Popover>
  );
}

export function ZoomBar({
  zoom,
  minZoom,
  maxZoom,
  onZoomOut,
  onZoomIn,
  onFit,
  snap = true,
  onSnapChange,
  nudge,
  onNudgeChange,
  focusMode = false,
  onFocusModeChange,
  renderers,
  renderer,
  switching = false,
  onRendererChange,
  className,
}: ZoomBarProps) {
  const { t } = useTranslation();
  const percent = Math.round(zoom * 100);
  const active = renderers?.find((option) => option.id === renderer);
  const label = switching ? t("frontends.zoomBar.switching") : (active?.shortLabel ?? active?.label ?? t("frontends.zoomBar.renderer"));
  const hasRenderers = Boolean(renderers && renderers.length > 0);
  const hasNudge = Boolean(nudge && onNudgeChange);
  const hasControls = Boolean(onSnapChange || hasNudge || onFocusModeChange);
  const hasTrailing = Boolean(hasControls || hasRenderers);

  return (
    <ZoomControl
      className={className}
      label={t("frontends.zoomBar.label")}
      value={`${percent}%`}
      zoomOutLabel={t("frontends.zoomBar.zoomOut")}
      zoomInLabel={t("frontends.zoomBar.zoomIn")}
      fitLabel={t("frontends.zoomBar.fit")}
      zoomOutDisabled={minZoom !== undefined && zoom <= minZoom}
      zoomInDisabled={maxZoom !== undefined && zoom >= maxZoom}
      onZoomOut={onZoomOut}
      onZoomIn={onZoomIn}
      onFit={onFit}
      trailing={
        hasTrailing ? (
          <>
            {onSnapChange ? (
              <Tooltip content={t(snap ? "frontends.zoomBar.snapTooltipOn" : "frontends.zoomBar.snapTooltipOff")}>
                <ToolbarToggle
                  pressed={snap}
                  onPressedChange={(pressed) => onSnapChange(pressed)}
                  aria-label={t(snap ? "frontends.zoomBar.snapOn" : "frontends.zoomBar.snapOff")}
                  data-testid="snap-toggle"
                  className="h-7 w-7 [&_svg]:size-3.5"
                >
                  <Magnet aria-hidden="true" />
                </ToolbarToggle>
              </Tooltip>
            ) : null}
            {hasNudge ? <NudgeStepPopover nudge={nudge!} onChange={onNudgeChange!} /> : null}
            {onFocusModeChange ? (
              <Tooltip content={t(focusMode ? "frontends.zoomBar.focusTooltipOn" : "frontends.zoomBar.focusTooltipOff")}>
                <ToolbarToggle
                  pressed={focusMode}
                  onPressedChange={(pressed) => onFocusModeChange(pressed)}
                  aria-label={t(focusMode ? "frontends.zoomBar.focusOn" : "frontends.zoomBar.focusOff")}
                  data-testid="focus-mode-toggle"
                  className="h-7 w-7 [&_svg]:size-3.5"
                >
                  {focusMode ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                </ToolbarToggle>
              </Tooltip>
            ) : null}
            {hasControls && hasRenderers ? <ToolbarSeparator /> : null}
            {hasRenderers ? (
              <Menu pendingAnnouncement={t("common.working")}>
                <MenuTrigger
                  render={
                    <ToolbarButton
                      aria-label={t("frontends.zoomBar.rendererMenu", { renderer: label })}
                      aria-busy={switching || undefined}
                      className="group/renderer h-7 w-auto gap-1.5 border-field px-2.5 text-sm font-semibold text-fg aria-expanded:border-[1.5px] aria-expanded:border-select [&_svg]:size-3.5"
                    />
                  }
                >
                  <span aria-hidden="true" className="inline-flex size-3.5 items-center justify-center [&_svg]:size-3.5">
                    {active?.icon}
                  </span>
                  {label}
                  <ChevronDown aria-hidden="true" className="text-muted group-aria-expanded/renderer:hidden" />
                  <ChevronUp aria-hidden="true" className="hidden group-aria-expanded/renderer:block" />
                </MenuTrigger>
                <MenuContent side="top" align="end" className="min-w-60">
                  <MenuGroup>
                    <MenuGroupLabel>{t("frontends.zoomBar.renderer")}</MenuGroupLabel>
                    <MenuRadioGroup value={renderer ?? ""} onValueChange={(next) => typeof next === "string" && next !== renderer && onRendererChange?.(next)}>
                      {renderers!.map((option) => (
                        <MenuRadioItem key={option.id} value={option.id} closeOnSelect disabled={option.disabled || switching}>
                          {option.disabled && option.reason ? t("frontends.zoomBar.unavailable", { label: option.label, reason: option.reason }) : option.label}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                </MenuContent>
              </Menu>
            ) : null}
          </>
        ) : null
      }
    />
  );
}
