import {
  hasExplicitFills,
  nodeGradient,
  type BlendMode,
  type Document,
  type Gradient,
  type HalftoneShape,
  type ImageFillFit,
  type MeshPoint,
  type Node,
  type PaintLayer,
  type WarpStyle,
} from "@paprika/core";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IconToggle } from "@/components/ui/icon-toggle";
import { Switch } from "@/components/ui/switch";
import { BlendModeField } from "../fields/blend-mode-field";
import { ChoiceField } from "../fields/choice-field";
import { ColorValueField } from "../fields/color-value-field";
import { CommitTextField } from "../fields/commit-text-field";
import { NumericField } from "../fields/numeric-field";
import { OpacityField } from "../fields/opacity-field";
import type { SetProps } from "../types";
import { freshGradient, GradientControls, GradientEditor, GradientKindControl } from "./gradient-fields";

const LAYER_KINDS = ["solid", "linear", "radial", "conic", "image", "noise", "mesh", "halftone", "warp"] as const;
type LayerKind = (typeof LAYER_KINDS)[number];
const IMAGE_FITS: readonly ImageFillFit[] = ["cover", "contain", "tile"];
const HALFTONE_SHAPES: readonly HalftoneShape[] = ["dot", "line", "diamond"];
const WARP_STYLES: readonly WarpStyle[] = ["fluid", "wave", "swirl"];
const MAX_FILLS = 8;

const DEFAULT_BASE_COLOR = "rgb(200, 64, 31)";
const DEFAULT_ACCENT_COLOR = "rgb(255, 194, 51)";
const DEFAULT_COOL_COLOR = "rgb(31, 163, 181)";
const DEFAULT_INK_COLOR = "rgb(30, 35, 54)";
const DEFAULT_OVERLAY_COLOR = "rgba(255, 255, 255, 0.25)";
// Tiny 2x2 subtle neutral PNG placeholder for newly added image fills.
const DEFAULT_IMAGE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==";

export type FillsFieldsProps = {
  doc: Document;
  node: Exclude<Node, { type: "group" | "connector" | "page" }>;
  mode?: string;
  set: SetProps;
  noConic?: boolean;
};

function isPlainSingleLayer(layer: PaintLayer): boolean {
  if (layer.kind !== "solid" && layer.kind !== "gradient") return false;
  const opacity = layer.opacity ?? 1;
  const visible = layer.visible ?? true;
  const blendMode = layer.blendMode ?? "normal";
  return visible && opacity === 1 && blendMode === "normal";
}

function layerKind(layer: PaintLayer): LayerKind {
  if (layer.kind === "gradient") return layer.gradient.type;
  return layer.kind;
}

function defaultImageSrc(doc: Document): string {
  const first = doc.assets ? Object.keys(doc.assets)[0] : undefined;
  return first ? `$${first}` : DEFAULT_IMAGE_PNG;
}

function defaultMeshPoints(): MeshPoint[] {
  return [
    { x: 0.15, y: 0.2, color: DEFAULT_BASE_COLOR },
    { x: 0.85, y: 0.25, color: DEFAULT_ACCENT_COLOR },
    { x: 0.5, y: 0.85, color: DEFAULT_COOL_COLOR },
  ];
}

function defaultMeshLayer(): PaintLayer {
  return {
    kind: "mesh",
    points: defaultMeshPoints(),
    smoothness: 2,
    opacity: 1,
    blendMode: "normal",
    visible: true,
  };
}

function switchLayerKind(doc: Document, layer: PaintLayer, next: LayerKind): PaintLayer {
  const meta = {
    opacity: layer.opacity ?? 1,
    visible: layer.visible ?? true,
    blendMode: layer.blendMode ?? ("normal" as BlendMode),
  };
  if (next === "solid") {
    const color =
      layer.kind === "solid"
        ? layer.color
        : layer.kind === "gradient"
          ? (layer.gradient.stops[0]?.color ?? DEFAULT_BASE_COLOR)
          : layer.kind === "mesh"
            ? (layer.points[0]?.color ?? DEFAULT_BASE_COLOR)
            : layer.kind === "halftone"
              ? layer.color
              : layer.kind === "warp"
                ? (layer.colors[0] ?? DEFAULT_BASE_COLOR)
                : DEFAULT_BASE_COLOR;
    return { kind: "solid", color, ...meta };
  }
  if (next === "image") {
    if (layer.kind === "image") return layer;
    return { kind: "image", src: defaultImageSrc(doc), fit: "cover", ...meta };
  }
  if (next === "noise") {
    if (layer.kind === "noise") return layer;
    return { kind: "noise", amount: 0.25, scale: 1, monochrome: true, seed: 1, ...meta };
  }
  if (next === "mesh") {
    if (layer.kind === "mesh") return layer;
    return { kind: "mesh", points: defaultMeshPoints(), smoothness: 2, ...meta };
  }
  if (next === "halftone") {
    if (layer.kind === "halftone") return layer;
    return { kind: "halftone", color: DEFAULT_INK_COLOR, size: 12, density: 0.45, angle: 45, shape: "dot", ...meta };
  }
  if (next === "warp") {
    if (layer.kind === "warp") return layer;
    return { kind: "warp", colors: [DEFAULT_BASE_COLOR, DEFAULT_ACCENT_COLOR, DEFAULT_COOL_COLOR], style: "fluid", amplitude: 0.45, frequency: 2, seed: 1, ...meta };
  }
  const seedColor = layer.kind === "solid" ? layer.color : undefined;
  const gradient: Gradient =
    layer.kind === "gradient"
      ? { ...layer.gradient, type: next }
      : freshGradient(next, seedColor);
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
      else if (only.kind === "gradient") set({ fills: null, fill: null, gradient: only.gradient }, label);
      return;
    }
    set({ fills: next, fill: null, gradient: null }, label);
  };

  const explicitFills = "fills" in node && hasExplicitFills(node) ? node.fills : undefined;

  const baseLayers = (): PaintLayer[] => {
    if (gradient) return [{ kind: "gradient", gradient, opacity: 1, blendMode: "normal", visible: true }];
    if (fill) return [{ kind: "solid", color: fill, opacity: 1, blendMode: "normal", visible: true }];
    return [];
  };

  if (!explicitFills) {
    const appendLayer = (layer: PaintLayer) => {
      const base = baseLayers();
      set({ fills: [...base, layer], fill: null, gradient: null }, label);
    };

    const addSecondFill = () => {
      const base = baseLayers();
      const added: PaintLayer = {
        kind: "solid",
        color: base.length > 0 ? DEFAULT_OVERLAY_COLOR : DEFAULT_BASE_COLOR,
        opacity: 1,
        blendMode: "normal",
        visible: true,
      };
      set({ fills: [...base, added], fill: null, gradient: null }, label);
    };

    const addImageFill = () =>
      appendLayer({ kind: "image", src: defaultImageSrc(doc), fit: "cover", opacity: 1, blendMode: "normal", visible: true });

    const addNoiseFill = () =>
      appendLayer({ kind: "noise", amount: 0.25, scale: 1, monochrome: true, seed: 1, opacity: 1, blendMode: "overlay", visible: true });

    const addShaderFill = () => appendLayer(defaultMeshLayer());

    return (
      <div className="flex flex-col gap-2">
        <GradientKindControl node={node} fill={fill} set={set} noConic={noConic} />
        {gradient ? (
          <GradientEditor doc={doc} node={node} mode={mode} set={set} />
        ) : (
          <ColorValueField doc={doc} mode={mode} showLabel label={t("frontends.propertiesPanel.fill.color")} value={fill} onCommit={(value) => set({ fill: value }, label)} />
        )}
        <div className="grid grid-cols-2 gap-1.5">
          <Button ref={addButton} type="button" variant="secondary" size="sm" onClick={addSecondFill}>
            <Plus aria-hidden="true" />
            {t("frontends.propertiesPanel.fill.addFill")}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addImageFill}>
            {t("frontends.propertiesPanel.fill.addImageFill")}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addNoiseFill}>
            {t("frontends.propertiesPanel.fill.addNoiseFill")}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addShaderFill}>
            {t("frontends.propertiesPanel.fill.addShaderFill")}
          </Button>
        </div>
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
          const kindOptions = LAYER_KINDS.filter((k) => !(noConic && k === "conic" && kind !== "conic")).map((k) => ({
            value: k,
            label: t(`frontends.propertiesPanel.fill.kinds.${k}`),
          }));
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
              <ChoiceField
                label={t("frontends.propertiesPanel.fill.kind")}
                hideLabel
                value={kind}
                options={kindOptions}
                onValueChange={(next) => updateLayer(index, switchLayerKind(doc, layer, next as LayerKind))}
              />
              {layer.kind === "solid" ? (
                <ColorValueField
                  doc={doc}
                  mode={mode}
                  label={t("frontends.propertiesPanel.fill.layerN", { index: num })}
                  value={layer.color}
                  clearable={false}
                  onCommit={(color) => color && updateLayer(index, { ...layer, color })}
                />
              ) : layer.kind === "gradient" ? (
                <GradientControls
                  doc={doc}
                  mode={mode}
                  gradient={layer.gradient}
                  onChange={(next) => updateLayer(index, { ...layer, gradient: next })}
                />
              ) : layer.kind === "image" ? (
                <div className="flex flex-col gap-2">
                  <CommitTextField
                    label={t("frontends.propertiesPanel.fill.imageSrc")}
                    placeholder={t("frontends.propertiesPanel.fill.imageSrcHint")}
                    value={layer.src.startsWith("data:") ? "" : layer.src}
                    onCommit={(src) => {
                      const trimmed = src.trim();
                      if (trimmed) updateLayer(index, { ...layer, src: trimmed });
                    }}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <ChoiceField
                      label={t("frontends.propertiesPanel.fill.imageFit")}
                      value={layer.fit ?? "cover"}
                      options={IMAGE_FITS.map((fit) => ({
                        value: fit,
                        label: t(`frontends.propertiesPanel.fill.imageFits.${fit}`),
                      }))}
                      onValueChange={(fit) => updateLayer(index, { ...layer, fit: fit as ImageFillFit })}
                    />
                    {layer.fit === "tile" ? (
                      <NumericField
                        label={t("frontends.propertiesPanel.fill.tileSize")}
                        unit="px"
                        min={4}
                        max={4096}
                        value={layer.tileSize}
                        onCommit={(v) => updateLayer(index, { ...layer, tileSize: Number(v) })}
                        onClear={() => {
                          const next = { ...layer };
                          delete next.tileSize;
                          updateLayer(index, next);
                        }}
                      />
                    ) : (
                      <span />
                    )}
                  </div>
                </div>
              ) : layer.kind === "noise" ? (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.noiseAmount")}
                      unit="%"
                      min={0}
                      max={100}
                      value={Math.round((layer.amount ?? 0.25) * 100)}
                      onCommit={(pct) => updateLayer(index, { ...layer, amount: Number(pct) / 100 })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.noiseScale")}
                      unit="×"
                      min={0.25}
                      max={8}
                      value={layer.scale ?? 1}
                      onCommit={(scale) => updateLayer(index, { ...layer, scale: Number(scale) })}
                    />
                  </div>
                  <div className="grid grid-cols-2 items-end gap-2">
                    <Switch
                      label={t("frontends.propertiesPanel.fill.noiseMonochrome")}
                      checked={layer.monochrome !== false}
                      onCheckedChange={(monochrome) => updateLayer(index, { ...layer, monochrome })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.noiseSeed")}
                      min={0}
                      max={999999}
                      value={layer.seed ?? 1}
                      onCommit={(seed) => updateLayer(index, { ...layer, seed: Math.round(Number(seed)) })}
                    />
                  </div>
                </div>
              ) : layer.kind === "mesh" ? (
                <div className="flex flex-col gap-2">
                  <ul className="flex flex-col gap-1.5">
                    {layer.points.map((pt, pi) => (
                      <li key={pi} className="flex flex-col gap-1 rounded border border-line p-1.5">
                        <div className="flex items-center gap-1">
                          <div className="min-w-0 flex-1">
                            <ColorValueField
                              doc={doc}
                              mode={mode}
                              label={t("frontends.propertiesPanel.fill.meshPoint", { index: pi + 1 })}
                              value={pt.color}
                              clearable={false}
                              onCommit={(color) =>
                                color &&
                                updateLayer(index, {
                                  ...layer,
                                  points: layer.points.map((item, j) => (j === pi ? { ...item, color } : item)),
                                })
                              }
                            />
                          </div>
                          {layer.points.length > 2 ? (
                            <IconButton
                              size="sm"
                              aria-label={t("frontends.propertiesPanel.fill.removeMeshPoint", { index: pi + 1 })}
                              onClick={() => {
                                addButton.current?.focus();
                                updateLayer(index, { ...layer, points: layer.points.filter((_, j) => j !== pi) });
                              }}
                            >
                              <Trash2 aria-hidden="true" />
                            </IconButton>
                          ) : null}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <NumericField
                            label={t("frontends.propertiesPanel.fill.meshPointX", { index: pi + 1 })}
                            prefix="X"
                            min={0}
                            max={1}
                            value={pt.x}
                            onCommit={(x) =>
                              updateLayer(index, {
                                ...layer,
                                points: layer.points.map((item, j) => (j === pi ? { ...item, x: Number(x) } : item)),
                              })
                            }
                          />
                          <NumericField
                            label={t("frontends.propertiesPanel.fill.meshPointY", { index: pi + 1 })}
                            prefix="Y"
                            min={0}
                            max={1}
                            value={pt.y}
                            onCommit={(y) =>
                              updateLayer(index, {
                                ...layer,
                                points: layer.points.map((item, j) => (j === pi ? { ...item, y: Number(y) } : item)),
                              })
                            }
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="grid grid-cols-2 items-end gap-2">
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.meshSmoothness")}
                      min={0.5}
                      max={6}
                      value={layer.smoothness ?? 2}
                      onCommit={(smoothness) => updateLayer(index, { ...layer, smoothness: Number(smoothness) })}
                    />
                    {layer.points.length < 16 ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          updateLayer(index, {
                            ...layer,
                            points: [...layer.points, { x: 0.5, y: 0.5, color: DEFAULT_ACCENT_COLOR }],
                          })
                        }
                      >
                        <Plus aria-hidden="true" />
                        {t("frontends.propertiesPanel.fill.addMeshPoint")}
                      </Button>
                    ) : (
                      <span />
                    )}
                  </div>
                </div>
              ) : layer.kind === "halftone" ? (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <ChoiceField
                      label={t("frontends.propertiesPanel.fill.halftoneShape")}
                      value={layer.shape ?? "dot"}
                      options={HALFTONE_SHAPES.map((s) => ({
                        value: s,
                        label: t(`frontends.propertiesPanel.fill.halftoneShapes.${s}`),
                      }))}
                      onValueChange={(shape) => updateLayer(index, { ...layer, shape: shape as HalftoneShape })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.halftoneSize")}
                      unit="px"
                      min={4}
                      max={64}
                      value={layer.size ?? 12}
                      onCommit={(size) => updateLayer(index, { ...layer, size: Number(size) })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.halftoneDensity")}
                      unit="%"
                      min={5}
                      max={95}
                      value={Math.round((layer.density ?? 0.45) * 100)}
                      onCommit={(pct) => updateLayer(index, { ...layer, density: Number(pct) / 100 })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.halftoneAngle")}
                      unit="°"
                      min={-180}
                      max={180}
                      value={layer.angle ?? 45}
                      onCommit={(angle) => updateLayer(index, { ...layer, angle: Number(angle) })}
                    />
                  </div>
                  <ColorValueField
                    doc={doc}
                    mode={mode}
                    showLabel
                    label={t("frontends.propertiesPanel.fill.halftoneColor")}
                    value={layer.color}
                    clearable={false}
                    onCommit={(color) => color && updateLayer(index, { ...layer, color })}
                  />
                  <ColorValueField
                    doc={doc}
                    mode={mode}
                    showLabel
                    label={t("frontends.propertiesPanel.fill.halftoneBg")}
                    value={layer.background}
                    onCommit={(background) => {
                      const next = { ...layer };
                      if (background) next.background = background;
                      else delete next.background;
                      updateLayer(index, next);
                    }}
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <ChoiceField
                      label={t("frontends.propertiesPanel.fill.warpStyle")}
                      value={layer.style ?? "fluid"}
                      options={WARP_STYLES.map((s) => ({
                        value: s,
                        label: t(`frontends.propertiesPanel.fill.warpStyles.${s}`),
                      }))}
                      onValueChange={(style) => updateLayer(index, { ...layer, style: style as WarpStyle })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.noiseSeed")}
                      min={0}
                      max={999999}
                      value={layer.seed ?? 1}
                      onCommit={(seed) => updateLayer(index, { ...layer, seed: Math.round(Number(seed)) })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.warpAmplitude")}
                      min={0}
                      max={2}
                      value={layer.amplitude ?? 0.45}
                      onCommit={(amplitude) => updateLayer(index, { ...layer, amplitude: Number(amplitude) })}
                    />
                    <NumericField
                      label={t("frontends.propertiesPanel.fill.warpFrequency")}
                      min={0.5}
                      max={8}
                      value={layer.frequency ?? 2}
                      onCommit={(frequency) => updateLayer(index, { ...layer, frequency: Number(frequency) })}
                    />
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {layer.colors.map((col, ci) => (
                      <li key={ci} className="flex items-center gap-1">
                        <div className="min-w-0 flex-1">
                          <ColorValueField
                            doc={doc}
                            mode={mode}
                            label={t("frontends.propertiesPanel.fill.warpColor", { index: ci + 1 })}
                            value={col}
                            clearable={false}
                            onCommit={(nextColor) =>
                              nextColor &&
                              updateLayer(index, {
                                ...layer,
                                colors: layer.colors.map((item, j) => (j === ci ? nextColor : item)),
                              })
                            }
                          />
                        </div>
                        {layer.colors.length > 2 ? (
                          <IconButton
                            size="sm"
                            aria-label={t("frontends.propertiesPanel.fill.removeWarpColor", { index: ci + 1 })}
                            onClick={() => {
                              addButton.current?.focus();
                              updateLayer(index, { ...layer, colors: layer.colors.filter((_, j) => j !== ci) });
                            }}
                          >
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {layer.colors.length < 4 ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => updateLayer(index, { ...layer, colors: [...layer.colors, DEFAULT_COOL_COLOR] })}
                    >
                      <Plus aria-hidden="true" />
                      {t("frontends.propertiesPanel.fill.addWarpColor")}
                    </Button>
                  ) : null}
                </div>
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
        <div className="grid grid-cols-2 gap-1.5">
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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => commitFills([...fills, { kind: "image", src: defaultImageSrc(doc), fit: "cover", opacity: 1, blendMode: "normal", visible: true }])}
          >
            {t("frontends.propertiesPanel.fill.addImageFill")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => commitFills([...fills, { kind: "noise", amount: 0.25, scale: 1, monochrome: true, seed: 1, opacity: 1, blendMode: "overlay", visible: true }])}
          >
            {t("frontends.propertiesPanel.fill.addNoiseFill")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => commitFills([...fills, defaultMeshLayer()])}
          >
            {t("frontends.propertiesPanel.fill.addShaderFill")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
