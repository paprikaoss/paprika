import { ignoresLayout, type Document, type Node } from "@paprika/core";
import { Link2, Unlink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconToggle } from "@/components/ui/icon-toggle";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { Switch } from "@/components/ui/switch";
import { lockedSize } from "@/lib/numeric-input";
import { BlendModeField } from "../fields/blend-mode-field";
import { NumericField } from "../fields/numeric-field";
import { OpacityField } from "../fields/opacity-field";
import { flexParentMode, isFlowChild } from "../node-helpers";
import { PanelSection } from "../panel-section";
import { useRatioLock } from "../ratio-lock-context";
import type { SetProps } from "../types";
import { GridCellFields, gridParentOf } from "./grid-fields";

export type PositionSectionProps = {
  doc: Document;
  node: Exclude<Node, { type: "page" | "connector" | "sprite_layer" }>;
  set: SetProps;
  resizable?: boolean;
  extra?: ReactNode;
};

export function PositionSection({ doc, node, set, resizable = true, extra }: PositionSectionProps) {
  const { t } = useTranslation();
  const ratioControl = useRatioLock();
  const [localLocked, setLocalLocked] = useState(false);
  const locked = ratioControl ? ratioControl.locked : localLocked;
  const setLocked = (next: boolean) => {
    if (ratioControl) ratioControl.onChange(next);
    else setLocalLocked(next);
  };
  const flow = isFlowChild(doc, node);
  const ignored = ignoresLayout(node);
  const flexMode = !ignored ? flexParentMode(doc, node) : null;
  const grid = !ignored ? gridParentOf(doc, node) : null;
  const width = "width" in node ? node.width : undefined;
  const height = "height" in node ? node.height : undefined;
  const mainIsFill = flexMode === "row" ? width === "fill" : flexMode === "column" ? height === "fill" : false;
  const layoutGrow = "layoutGrow" in node && typeof node.layoutGrow === "number" ? node.layoutGrow : 0;

  const commitSize = (side: "width" | "height") => (value: number | string) => {
    if (locked && typeof value === "number" && typeof width === "number" && typeof height === "number") {
      const next = lockedSize(side, value, { width, height });
      if (next) {
        set(next, t("frontends.propertiesPanel.ops.resize"));
        return;
      }
    }
    set({ [side]: value }, t("frontends.propertiesPanel.ops.resize"));
  };

  const sizeKeywords = ["hug", "fill"] as const;
  const move = t("frontends.propertiesPanel.ops.move");

  return (
    <PanelSection id="position" title={t("frontends.propertiesPanel.position.title")} defaultOpen>
      <PropertyRow title={t("frontends.propertiesPanel.position.location")} hideTitle>
        <NumericField label="X" prefix="X" unit="px" value={node.x} onCommit={(v) => set({ x: v }, move)} />
        <NumericField label="Y" prefix="Y" unit="px" value={node.y} onCommit={(v) => set({ y: v }, move)} />
      </PropertyRow>
      {resizable && width !== undefined && height !== undefined ? (
        <div className="flex items-start gap-2">
          <PropertyRow title={t("frontends.propertiesPanel.position.size")} hideTitle className="flex-1">
            <NumericField label={t("frontends.propertiesPanel.position.width")} prefix={t("frontends.propertiesPanel.position.widthPrefix")} unit="px" value={width} keywords={sizeKeywords} min={0} onCommit={commitSize("width")} />
            <NumericField label={t("frontends.propertiesPanel.position.height")} prefix={t("frontends.propertiesPanel.position.heightPrefix")} unit="px" value={height} keywords={sizeKeywords} min={0} onCommit={commitSize("height")} />
          </PropertyRow>
          <IconToggle
            bordered
            pressed={locked}
            onPressedChange={(pressed) => setLocked(pressed)}
            aria-label={locked ? t("frontends.propertiesPanel.position.unlockRatio") : t("frontends.propertiesPanel.position.lockRatio")}
            data-testid="ratio-lock-toggle"
            className="size-9"
          >
            {locked ? <Link2 aria-hidden="true" /> : <Unlink aria-hidden="true" />}
          </IconToggle>
        </div>
      ) : null}
      {grid ? (
        <GridCellFields
          grid={grid}
          gridColumn={"gridColumn" in node ? node.gridColumn : undefined}
          gridRow={"gridRow" in node ? node.gridRow : undefined}
          onChange={(props) => set(props, t("frontends.propertiesPanel.ops.gridCell"))}
        />
      ) : null}
      {flexMode ? (
        <div className="flex flex-col gap-2" data-testid="layout-grow-control">
          <PropertyRow title={t("frontends.propertiesPanel.position.grow")} columns={1}>
            <NumericField
              label={t("frontends.propertiesPanel.position.grow")}
              prefix={t("frontends.propertiesPanel.position.growPrefix")}
              value={layoutGrow}
              min={0}
              max={1000}
              disabled={mainIsFill}
              onCommit={(v) => {
                if (typeof v === "number") set({ layoutGrow: v > 0 ? v : null }, t("frontends.propertiesPanel.ops.grow"));
              }}
              onClear={() => set({ layoutGrow: null }, t("frontends.propertiesPanel.ops.grow"))}
            />
          </PropertyRow>
          {mainIsFill ? (
            <InlineNotice>
              {t(flexMode === "row" ? "frontends.propertiesPanel.position.growDisabledWidth" : "frontends.propertiesPanel.position.growDisabledHeight")}
            </InlineNotice>
          ) : null}
        </div>
      ) : null}
      <PropertyRow title={t("frontends.propertiesPanel.position.rotationOpacity")} hideTitle>
        {"rotation" in node ? (
          <NumericField label={t("frontends.propertiesPanel.position.rotation")} prefix="R" unit="°" value={node.rotation} onCommit={(v) => set({ rotation: v }, t("frontends.propertiesPanel.ops.rotate"))} />
        ) : (
          <span />
        )}
        <OpacityField label={t("frontends.propertiesPanel.position.opacity")} value={node.opacity} onCommit={(v) => set({ opacity: v }, t("frontends.propertiesPanel.ops.opacity"))} />
      </PropertyRow>
      {"rotation" in node ? (
        <div className="flex flex-col gap-2 border-t border-line pt-2.5" data-testid="transform-3d-controls">
          <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.position.transform3d")}</span>
          <PropertyRow title={t("frontends.propertiesPanel.position.transform3d")} hideTitle>
            <NumericField
              label={t("frontends.propertiesPanel.position.rotateX")}
              prefix="RX"
              unit="°"
              min={-3600}
              max={3600}
              value={node.rotateX ?? 0}
              onCommit={(v) => {
                if (typeof v === "number") set({ rotateX: v === 0 ? null : v }, t("frontends.propertiesPanel.ops.transform3d"));
              }}
            />
            <NumericField
              label={t("frontends.propertiesPanel.position.rotateY")}
              prefix="RY"
              unit="°"
              min={-3600}
              max={3600}
              value={node.rotateY ?? 0}
              onCommit={(v) => {
                if (typeof v === "number") set({ rotateY: v === 0 ? null : v }, t("frontends.propertiesPanel.ops.transform3d"));
              }}
            />
          </PropertyRow>
          <PropertyRow title={t("frontends.propertiesPanel.position.translateZ")} hideTitle>
            <NumericField
              label={t("frontends.propertiesPanel.position.translateZ")}
              prefix="Z"
              unit="px"
              min={-10000}
              max={10000}
              value={node.translateZ ?? 0}
              onCommit={(v) => {
                if (typeof v === "number") set({ translateZ: v === 0 ? null : v }, t("frontends.propertiesPanel.ops.transform3d"));
              }}
            />
            {node.type === "frame" ? (
              <NumericField
                label={t("frontends.propertiesPanel.position.perspective")}
                prefix="P"
                unit="px"
                min={1}
                max={100000}
                value={node.perspective}
                onCommit={(v) => {
                  if (typeof v === "number") set({ perspective: v }, t("frontends.propertiesPanel.ops.transform3d"));
                }}
                onClear={() => set({ perspective: null }, t("frontends.propertiesPanel.ops.transform3d"))}
              />
            ) : (
              <span />
            )}
          </PropertyRow>
          {node.type === "frame" ? (
            <Switch
              label={t("frontends.propertiesPanel.position.preserve3d")}
              description={t("frontends.propertiesPanel.position.preserve3dHint")}
              checked={node.transformStyle === "preserve-3d"}
              onCheckedChange={(next) => set({ transformStyle: next ? "preserve-3d" : null }, t("frontends.propertiesPanel.ops.transform3d"))}
            />
          ) : null}
          <Switch
            label={t("frontends.propertiesPanel.position.hideBackface")}
            description={t("frontends.propertiesPanel.position.hideBackfaceHint")}
            checked={node.backfaceVisible === false}
            onCheckedChange={(next) => set({ backfaceVisible: next ? false : null }, t("frontends.propertiesPanel.ops.transform3d"))}
          />
        </div>
      ) : null}
      <BlendModeField value={node.blendMode} onValueChange={(blendMode) => set({ blendMode: blendMode === "normal" ? null : blendMode }, t("frontends.propertiesPanel.ops.blendMode"))} />
      {extra}
      {flow ? (
        <Switch
          label={t("frontends.propertiesPanel.position.ignoreLayout")}
          description={ignored ? t("frontends.propertiesPanel.position.ignoreOn") : t("frontends.propertiesPanel.position.ignoreOff")}
          checked={ignored}
          onCheckedChange={(next) => set({ layoutPositioning: next ? "absolute" : null }, t("frontends.propertiesPanel.ops.ignoreLayout"))}
        />
      ) : null}
    </PanelSection>
  );
}
