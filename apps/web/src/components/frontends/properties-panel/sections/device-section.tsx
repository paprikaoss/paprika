import {
  DEVICE_PRESETS,
  getDevicePreset,
  matchDevicePreset,
  type DeviceCategory,
  type DeviceFrameInset,
  type DeviceFrameKind,
  type DeviceFrameSpec,
  type Document,
  type FrameNode,
  type Op,
} from "@paprika/core";
import { ArrowLeftRight, Ban, ImagePlus, Laptop, Monitor, Smartphone, Tablet, Upload } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select, type SelectOption, type SelectOptionGroup } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { Tooltip } from "@/components/ui/tooltip";
import { PanelSection } from "../panel-section";
import type { ApplyResult, SetProps } from "../types";
import { CustomBezelDialog, listWorkspaceBezelAssets, resolveCustomBezelSrc } from "./custom-bezel-dialog";

export type DeviceSectionProps = {
  doc: Document;
  node: FrameNode;
  set: SetProps;
  onApply?: (ops: Op[], label: string) => ApplyResult;
};

type BezelCategory = "none" | DeviceCategory | "custom";

const BEZEL_CATEGORIES: readonly { id: BezelCategory; icon: ReactNode }[] = [
  { id: "none", icon: <Ban aria-hidden="true" /> },
  { id: "mobile", icon: <Smartphone aria-hidden="true" /> },
  { id: "tablet", icon: <Tablet aria-hidden="true" /> },
  { id: "notebook", icon: <Laptop aria-hidden="true" /> },
  { id: "desktop", icon: <Monitor aria-hidden="true" /> },
  { id: "custom", icon: <ImagePlus aria-hidden="true" /> },
];

const DEFAULT_KIND_FOR_CATEGORY: Record<DeviceCategory, Exclude<DeviceFrameKind, "custom">> = {
  mobile: "ios-phone",
  tablet: "ios-tablet",
  notebook: "notebook",
  desktop: "desktop-mac",
};

type PlatformKind = "ios-phone" | "android-phone" | "ios-tablet" | "android-tablet" | "desktop-mac" | "desktop-pc";

const PLATFORM_VARIANTS: Partial<Record<DeviceCategory, readonly [PlatformKind, PlatformKind]>> = {
  mobile: ["ios-phone", "android-phone"],
  tablet: ["ios-tablet", "android-tablet"],
  desktop: ["desktop-mac", "desktop-pc"],
};

function categoryOfKind(kind: DeviceFrameKind | undefined): BezelCategory {
  switch (kind) {
    case undefined:
      return "none";
    case "ios-phone":
    case "android-phone":
      return "mobile";
    case "ios-tablet":
    case "android-tablet":
      return "tablet";
    case "notebook":
      return "notebook";
    case "desktop-mac":
    case "desktop-pc":
      return "desktop";
    case "custom":
      return "custom";
  }
}

const PRESET_GROUPS_ORDER: readonly DeviceCategory[] = ["mobile", "tablet", "notebook", "desktop"];
const DEFAULT_CUSTOM_INSET: DeviceFrameInset = { top: 24, right: 16, bottom: 24, left: 16 };

export function DeviceSection({ doc, node, set, onApply }: DeviceSectionProps) {
  const { t } = useTranslation();
  const [calibratorOpen, setCalibratorOpen] = useState(false);

  const isRoot = !node.parentId || doc.nodes[node.parentId]?.type === "page";
  const hasNumericSize = typeof node.width === "number" && typeof node.height === "number";
  const matched = hasNumericSize ? matchDevicePreset(node.width as number, node.height as number) : null;
  const spec = node.deviceFrame;
  const currentCategory = categoryOfKind(spec?.kind);
  const canSwap = hasNumericSize && node.width !== node.height;

  const savedBezels = useMemo(() => listWorkspaceBezelAssets(doc), [doc]);
  const savedBezelOptions: SelectOption[] = useMemo(
    () => savedBezels.map((a) => ({ value: a.assetId, label: a.key })),
    [savedBezels],
  );
  const resolvedCustomSrc = spec?.kind === "custom" ? resolveCustomBezelSrc(doc, spec.assetId) : null;
  const currentInset: DeviceFrameInset = {
    top: spec?.inset?.top ?? DEFAULT_CUSTOM_INSET.top,
    right: spec?.inset?.right ?? DEFAULT_CUSTOM_INSET.right,
    bottom: spec?.inset?.bottom ?? DEFAULT_CUSTOM_INSET.bottom,
    left: spec?.inset?.left ?? DEFAULT_CUSTOM_INSET.left,
  };

  const groups: SelectOptionGroup[] = PRESET_GROUPS_ORDER.map((category) => ({
    label: t(`frontends.propertiesPanel.device.groups.${category}`),
    options: DEVICE_PRESETS.filter((p) => p.category === category).map((preset) => ({
      value: preset.id,
      label: t(`frontends.propertiesPanel.device.presets.${preset.id}`),
    })),
  }));
  const presetItems = groups.flatMap((group) => group.options);

  const applyOpsFallback = (ops: Op[], label: string) => {
    if (onApply) return onApply(ops, label);
    const updateOp = ops.find((op): op is Extract<Op, { op: "update" }> => op.op === "update" && op.id === node.id);
    if (updateOp) set(updateOp.props, label);
  };

  const applyPreset = (presetId: string | null) => {
    if (!presetId) return;
    const preset = getDevicePreset(presetId);
    if (!preset) return;
    const nextProps: Record<string, unknown> = {
      width: preset.width,
      height: preset.height,
    };
    // Keep an active built-in bezel aligned with the chosen preset category/platform.
    if (spec && spec.kind !== "custom") {
      nextProps.deviceFrame = {
        kind: preset.bezel,
        ...(spec.safeArea ? { safeArea: true } : {}),
      } satisfies DeviceFrameSpec;
    }
    set(nextProps, t("frontends.propertiesPanel.ops.devicePreset"));
  };

  const swapOrientation = () => {
    if (!canSwap) return;
    set({ width: node.height, height: node.width }, t("frontends.propertiesPanel.ops.swapOrientation"));
  };

  const setBezelCategory = (next: string | null) => {
    if (!next || next === currentCategory) return;
    if (next === "none") {
      set({ deviceFrame: null }, t("frontends.propertiesPanel.ops.deviceFrame"));
      return;
    }
    if (next === "custom") {
      const firstSaved = savedBezels.find((b) => b.isBezelNamed) ?? savedBezels[0];
      if (firstSaved) {
        const nextSpec: DeviceFrameSpec = {
          kind: "custom",
          assetId: firstSaved.assetId,
          inset: DEFAULT_CUSTOM_INSET,
          ...(spec?.safeArea ? { safeArea: true } : {}),
        };
        set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
      } else {
        setCalibratorOpen(true);
      }
      return;
    }
    const category = next as DeviceCategory;
    const matchedInCategory = matched && matched.preset.category === category ? matched.preset.bezel : DEFAULT_KIND_FOR_CATEGORY[category];
    const nextSpec: DeviceFrameSpec = {
      kind: matchedInCategory,
      ...(spec?.safeArea ? { safeArea: true } : {}),
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const setPlatformKind = (next: string | null) => {
    if (!next || !spec || next === spec.kind) return;
    const nextSpec: DeviceFrameSpec = {
      kind: next as DeviceFrameKind,
      ...(spec.safeArea ? { safeArea: true } : {}),
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const pickSavedCustomAsset = (assetId: string | null) => {
    if (!assetId) return;
    const nextSpec: DeviceFrameSpec = {
      kind: "custom",
      assetId,
      inset: currentInset,
      ...(spec?.safeArea ? { safeArea: true } : {}),
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const updateCustomInsetSide = (side: keyof DeviceFrameInset, raw: string) => {
    if (!spec || spec.kind !== "custom") return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const value = Math.min(1000, Math.max(0, Math.round(parsed)));
    const nextSpec: DeviceFrameSpec = {
      ...spec,
      inset: { ...currentInset, [side]: value },
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const toggleSafeArea = (checked: boolean) => {
    if (!spec) return;
    const nextSpec: DeviceFrameSpec = {
      ...spec,
      safeArea: checked,
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const platformChoices =
    currentCategory !== "none" && currentCategory !== "custom" ? PLATFORM_VARIANTS[currentCategory] : undefined;

  return (
    <PanelSection id="device" title={t("frontends.propertiesPanel.device.title")} defaultOpen={isRoot || !!spec}>
      <PropertyRow title={t("frontends.propertiesPanel.device.preset")} columns={1}>
        <div className="flex items-center gap-1.5">
          <Select
            aria-label={t("frontends.propertiesPanel.device.preset")}
            value={matched?.preset.id ?? null}
            placeholder={t("frontends.propertiesPanel.device.presetCustom")}
            items={presetItems}
            options={[]}
            groups={groups}
            onValueChange={applyPreset}
            fieldClassName="min-w-0 flex-1"
            className="h-7.5 text-sm"
            boxProps={{ "data-device-preset": "" }}
          />
          <Tooltip content={t("frontends.propertiesPanel.device.swapOrientation")}>
            <IconButton
              size="sm"
              bordered
              {...(!canSwap ? { "aria-disabled": "true", "data-disabled": "" } : {})}
              data-device-swap=""
              aria-label={t("frontends.propertiesPanel.device.swapOrientation")}
              onClick={swapOrientation}
            >
              <ArrowLeftRight aria-hidden="true" />
            </IconButton>
          </Tooltip>
        </div>
      </PropertyRow>

      <PropertyRow title={t("frontends.propertiesPanel.device.bezel")} columns={1}>
        <SegmentedControl
          aria-label={t("frontends.propertiesPanel.device.bezel")}
          stretch
          size="sm"
          value={currentCategory}
          onValueChange={setBezelCategory}
        >
          {BEZEL_CATEGORIES.map(({ id, icon }) => {
            const label = t(`frontends.propertiesPanel.device.categories.${id}`);
            return (
              <Tooltip key={id} content={label}>
                <SegmentedControlItem value={id} iconOnly aria-label={label} data-device-bezel-category={id}>
                  {icon}
                </SegmentedControlItem>
              </Tooltip>
            );
          })}
        </SegmentedControl>
      </PropertyRow>

      {platformChoices && spec ? (
        <PropertyRow title={t("frontends.propertiesPanel.device.platform")} columns={1}>
          <SegmentedControl
            aria-label={t("frontends.propertiesPanel.device.platform")}
            stretch
            size="sm"
            value={spec.kind}
            onValueChange={setPlatformKind}
          >
            {platformChoices.map((kind) => (
              <SegmentedControlItem key={kind} value={kind} data-device-bezel-kind={kind}>
                {t(`frontends.propertiesPanel.device.platforms.${kind}`)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </PropertyRow>
      ) : null}

      {spec?.kind === "custom" ? (
        <div
          data-device-custom-panel=""
          className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5"
        >
          <div className="flex items-center gap-2">
            <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-canvas">
              {resolvedCustomSrc ? (
                <img src={resolvedCustomSrc} alt="" className="size-full object-contain" />
              ) : (
                <ImagePlus aria-hidden="true" className="size-4 text-muted" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-fg" data-device-custom-notice="">
                {spec.assetId
                  ? t("frontends.propertiesPanel.device.customActive", { asset: spec.assetId })
                  : t("frontends.propertiesPanel.device.customNoAsset")}
              </div>
              <div className="font-mono text-[11px] text-muted">
                {t("frontends.propertiesPanel.device.custom.insetSummary", {
                  top: currentInset.top,
                  right: currentInset.right,
                  bottom: currentInset.bottom,
                  left: currentInset.left,
                })}
              </div>
            </div>
          </div>

          {savedBezelOptions.length > 0 ? (
            <PropertyRow title={t("frontends.propertiesPanel.device.custom.savedLabel")} columns={1}>
              <Select
                aria-label={t("frontends.propertiesPanel.device.custom.savedLabel")}
                value={spec.assetId ?? null}
                placeholder={t("frontends.propertiesPanel.device.custom.savedPlaceholder")}
                items={savedBezelOptions}
                options={savedBezelOptions}
                onValueChange={pickSavedCustomAsset}
                className="h-7.5 text-sm"
                boxProps={{ "data-device-custom-saved-select": "" }}
              />
            </PropertyRow>
          ) : null}

          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ["top", "insetTop"],
                ["bottom", "insetBottom"],
                ["left", "insetLeft"],
                ["right", "insetRight"],
              ] as const
            ).map(([side, labelKey]) => (
              <PropertyRow key={side} title={t(`frontends.propertiesPanel.device.custom.${labelKey}`)} columns={1}>
                <TextField
                  type="number"
                  min={0}
                  max={1000}
                  step={1}
                  aria-label={t(`frontends.propertiesPanel.device.custom.${labelKey}`)}
                  data-device-custom-inset={side}
                  value={String(currentInset[side])}
                  onChange={(event) => updateCustomInsetSide(side, event.target.value)}
                  className="h-7 text-xs"
                />
              </PropertyRow>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-device-custom-open-calibrator=""
            onClick={() => setCalibratorOpen(true)}
            className="w-full justify-center"
          >
            <Upload aria-hidden="true" className="size-3.5" />
            {t("frontends.propertiesPanel.device.custom.openCalibrator")}
          </Button>
        </div>
      ) : null}

      {spec ? (
        <div className="flex flex-col gap-1.5">
          <Switch
            data-device-safe-area-toggle=""
            checked={!!spec.safeArea}
            onCheckedChange={toggleSafeArea}
            label={t("frontends.propertiesPanel.device.safeArea")}
            labelClassName="text-sm"
          />
          <InlineNotice>{t("frontends.propertiesPanel.device.canvasOnlyHint")}</InlineNotice>
        </div>
      ) : (
        <InlineNotice>{t("frontends.propertiesPanel.device.customHookHint")}</InlineNotice>
      )}

      <CustomBezelDialog
        open={calibratorOpen}
        onOpenChange={setCalibratorOpen}
        doc={doc}
        node={node}
        onApply={applyOpsFallback}
      />
    </PanelSection>
  );
}
