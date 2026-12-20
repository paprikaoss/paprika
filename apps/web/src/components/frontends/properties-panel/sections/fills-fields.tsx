import { hasExplicitFills, nodeGradient, type BlendMode, type Document, type Gradient, type Node, type PaintLayer } from "@paprika/core";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IconToggle } from "@/components/ui/icon-toggle";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { BlendModeField } from "../fields/blend-mode-field";
import { ColorValueField } from "../fields/color-value-field";
import { OpacityField } from "../fields/opacity-field";
import type { SetProps } from "../types";
import { freshGradient, GradientControls, GradientEditor, GradientKindControl } from "./gradient-fields";

const KINDS = ["solid", "linear", "radial", "conic"] as const;
const MAX_FILLS = 8;

const DEFAULT_BASE_COLOR = "rgb(200, 64, 31)";
const DEFAULT_OVERLAY_COLOR = "rgba(255, 255, 255, 0.25)";

export type FillsFieldsProps = {
  doc: Document;
  node: Exclude<Node, { type: "group" | "connector" | "page" }>;
  mode?: string;
  set: SetProps;
  noConic?: boolean;
};

function isPlainSingleLayer(layer: PaintLayer): boolean {
  const opacity = layer.opacity ?? 1;
  const visible = layer.visible ?? true;
  const blendMode = layer.blendMode ?? "normal";
  return visible && opacity === 1 && blendMode === "normal";
}

function layerKind(layer: PaintLayer): (typeof KINDS)[number] {
  return layer.kind === "solid" ? "solid" : layer.gradient.type;
}

function switchLayerKind(layer: PaintLayer, next: (typeof KINDS)[number]): PaintLayer {
  const meta = {
    opacity: layer.opacity ?? 1,
    visible: layer.visible ?? true,
    blendMode: layer.blendMode ?? ("normal" as BlendMode),
  };
  if (next === "solid") {
    const color = layer.kind === "solid" ? layer.color : (layer.gradient.stops[0]?.color ?? DEFAULT_BASE_COLOR);
    return { kind: "solid", color, ...meta };
  }
  const gradient: Gradient =
    layer.kind === "gradient"
      ? { ...layer.gradient, type: next }
      : freshGradient(next, layer.color);
  return { kind: "gradient", gradient, ...meta };
}

export function FillsFields({ doc, node, mode, set, noConic = false }: FillsFieldsProps) {
  const { t } = useTranslation();
  const addButton = useRef<HTMLButtonElement>(null);
  const fill = "fill" in node ? (node.fill as string | undefined) : undefined;
  const gradient = nodeGradient(node);
  const label = t("frontends.propertiesPanel.ops.fill");

  const commitFills = (next: PaintLayer[]) => {
    if (next.length === 0) {
      set({ fills: null, fill: null, gradient: null }, label);
      return;
    }
    if (next.length === 1 && isPlainSingleLayer(next[0]!)) {
      const only = next[0]!;
      if (only.kind === "solid") set({ fills: null, fill: only.color, gradient: null }, label);
      else set({ fills: null, fill: null, gradient: only.gradient }, label);
      return;
    }
    set({ fills: next, fill: null, gradient: null }, label);
  };

  const explicitFills = "fills" in node && hasExplicitFills(node) ? node.fills : undefined;

  if (!explicitFills) {
    const addSecondFill = () => {
      const base: PaintLayer[] = [];
      if (gradient) base.push({ kind: "gradient", gradient, opacity: 1, blendMode: "normal", visible: true });
      else if (fill) base.push({ kind: "solid", color: fill, opacity: 1, blendMode: "normal", visible: true });
      const added: PaintLayer = {
        kind: "solid",
        color: base.length > 0 ? DEFAULT_OVERLAY_COLOR : DEFAULT_BASE_COLOR,
        opacity: 1,
        blendMode: "normal",
        visible: true,
      };
      set({ fills: [...base, added], fill: null, gradient: null }, label);
    };

    return (
      <div className="flex flex-col gap-2">
        <GradientKindControl node={node} fill={fill} set={set} noConic={noConic} />
        {gradient ? (
          <GradientEditor doc={doc} node={node} mode={mode} set={set} />
        ) : (
          <ColorValueField doc={doc} mode={mode} showLabel label={t("frontends.propertiesPanel.fill.color")} value={fill} onCommit={(value) => set({ fill: value }, label)} />
        )}
        <Button ref={addButton} type="button" variant="secondary" size="sm" onClick={addSecondFill}>
          <Plus aria-hidden="true" />
          {t("frontends.propertiesPanel.fill.addFill")}
        </Button>
      </div>
    );
  }

  const fills: PaintLayer[] = explicitFills;
  const updateLayer = (index: number, next: PaintLayer) => commitFills(fills.map((item, i) => (i === index ? next : item)));
  const moveLayer = (from: number, to: number) => {
    if (to < 0 || to >= fills.length || from === to) return;
    const next = [...fills];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    commitFills(next);
  };
  const removeLayer = (index: number) => {
    addButton.current?.focus();
    commitFills(fills.filter((_, i) => i !== index));
  };

  // Display top-to-bottom (topmost painted layer first).
  const displayOrder = fills.map((_, i) => i).reverse();

  return (
    <div className="flex flex-col gap-2" data-testid="fills-stack">
      <ul className="flex flex-col gap-2">
        {displayOrder.map((index) => {
          const layer = fills[index]!;
          const num = index + 1;
          const visible = layer.visible !== false;
          const kind = layerKind(layer);
          const isTop = index === fills.length - 1;
          const isBottom = index === 0;
          return (
            <li
              key={index}
              role="group"
              aria-label={t("frontends.propertiesPanel.fill.layerN", { index: num })}
              className="flex flex-col gap-2 rounded-md border border-line p-2"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.fill.layerN", { index: num })}</span>
                <div className="flex items-center gap-1">
                  <IconButton
                    size="sm"
                    aria-label={t("frontends.propertiesPanel.fill.moveUp", { index: num })}
                    disabled={isTop}
                    onClick={() => moveLayer(index, index + 1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    size="sm"
                    aria-label={t("frontends.propertiesPanel.fill.moveDown", { index: num })}
                    disabled={isBottom}
                    onClick={() => moveLayer(index, index - 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </IconButton>
                  <IconToggle
                    size="sm"
                    pressed={visible}
                    onPressedChange={(next) => updateLayer(index, { ...layer, visible: next })}
                    aria-label={t(visible ? "frontends.propertiesPanel.fill.hideLayer" : "frontends.propertiesPanel.fill.showLayer", { index: num })}
                  >
                    {visible ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                  </IconToggle>
                  <IconButton
                    size="sm"
                    aria-label={t("frontends.propertiesPanel.fill.removeLayer", { index: num })}
                    onClick={() => removeLayer(index)}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
              <SegmentedControl
                aria-label={t("frontends.propertiesPanel.fill.kind")}
                stretch
                value={kind}
                onValueChange={(next) => {
                  if (next === null || next === kind || (noConic && next === "conic")) return;
                  updateLayer(index, switchLayerKind(layer, next as (typeof KINDS)[number]));
                }}
              >
                {KINDS.map((k) => (
                  <SegmentedControlItem key={k} value={k} disabled={noConic && k === "conic" && kind !== "conic"}>
                    {t(`frontends.propertiesPanel.fill.kinds.${k}`)}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              {layer.kind === "solid" ? (
                <ColorValueField
                  doc={doc}
                  mode={mode}
                  label={t("frontends.propertiesPanel.fill.layerN", { index: num })}
                  value={layer.color}
                  clearable={false}
                  onCommit={(color) => color && updateLayer(index, { ...layer, color })}
                />
              ) : (
                <GradientControls
                  doc={doc}
                  mode={mode}
                  gradient={layer.gradient}
                  onChange={(next) => updateLayer(index, { ...layer, gradient: next })}
                />
              )}
              <div className="grid grid-cols-2 gap-2">
                <OpacityField
                  label={t("frontends.propertiesPanel.fill.layerOpacity", { index: num })}
                  value={layer.opacity ?? 1}
                  onCommit={(opacity) => updateLayer(index, { ...layer, opacity })}
                />
                <BlendModeField
                  label={t("frontends.propertiesPanel.fill.layerBlendMode", { index: num })}
                  value={layer.blendMode ?? "normal"}
                  onValueChange={(blendMode) => updateLayer(index, { ...layer, blendMode })}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {fills.length < MAX_FILLS ? (
        <Button
          ref={addButton}
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => commitFills([...fills, { kind: "solid", color: DEFAULT_OVERLAY_COLOR, opacity: 1, blendMode: "normal", visible: true }])}
        >
          <Plus aria-hidden="true" />
          {t("frontends.propertiesPanel.fill.addFill")}
        </Button>
      ) : null}
    </div>
  );
}
