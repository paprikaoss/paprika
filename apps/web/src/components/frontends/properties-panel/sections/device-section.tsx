import {
  DEVICE_PRESETS,
  getDevicePreset,
  matchDevicePreset,
  type DeviceCategory,
  type DeviceFrameKind,
  type DeviceFrameSpec,
  type Document,
  type FrameNode,
} from "@paprika/core";
import { ArrowLeftRight, Ban, Laptop, Monitor, Smartphone, Tablet } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/icon-button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select, type SelectOptionGroup } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type DeviceSectionProps = {
  doc: Document;
  node: FrameNode;
  set: SetProps;
};

type BezelCategory = "none" | DeviceCategory;

const BEZEL_CATEGORIES: readonly { id: BezelCategory; icon: ReactNode }[] = [
  { id: "none", icon: <Ban aria-hidden="true" /> },
  { id: "mobile", icon: <Smartphone aria-hidden="true" /> },
  { id: "tablet", icon: <Tablet aria-hidden="true" /> },
  { id: "notebook", icon: <Laptop aria-hidden="true" /> },
  { id: "desktop", icon: <Monitor aria-hidden="true" /> },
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

function categoryOfKind(kind: DeviceFrameKind | undefined): BezelCategory | null {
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
      return null;
  }
}

const PRESET_GROUPS_ORDER: readonly DeviceCategory[] = ["mobile", "tablet", "notebook", "desktop"];

export function DeviceSection({ doc, node, set }: DeviceSectionProps) {
  const { t } = useTranslation();
  const isRoot = !node.parentId || doc.nodes[node.parentId]?.type === "page";
  const hasNumericSize = typeof node.width === "number" && typeof node.height === "number";
  const matched = hasNumericSize ? matchDevicePreset(node.width as number, node.height as number) : null;
  const spec = node.deviceFrame;
  const currentCategory = categoryOfKind(spec?.kind);
  const canSwap = hasNumericSize && node.width !== node.height;

  const groups: SelectOptionGroup[] = PRESET_GROUPS_ORDER.map((category) => ({
    label: t(`frontends.propertiesPanel.device.groups.${category}`),
    options: DEVICE_PRESETS.filter((p) => p.category === category).map((preset) => ({
      value: preset.id,
      label: t(`frontends.propertiesPanel.device.presets.${preset.id}`),
    })),
  }));
  const presetItems = groups.flatMap((group) => group.options);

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

  const toggleSafeArea = (checked: boolean) => {
    if (!spec) return;
    const nextSpec: DeviceFrameSpec = {
      ...spec,
      safeArea: checked,
    };
    set({ deviceFrame: nextSpec }, t("frontends.propertiesPanel.ops.deviceFrame"));
  };

  const platformChoices = currentCategory && currentCategory !== "none" ? PLATFORM_VARIANTS[currentCategory] : undefined;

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
        <InlineNotice data-device-custom-notice="">
          {spec.assetId
            ? t("frontends.propertiesPanel.device.customActive", { asset: spec.assetId })
            : t("frontends.propertiesPanel.device.customNoAsset")}
        </InlineNotice>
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
    </PanelSection>
  );
}
