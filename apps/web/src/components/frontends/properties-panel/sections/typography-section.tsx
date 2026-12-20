import { modeOf, resolvedFontWeight, type Document, type FontAxes, type FontFeatures, type Node } from "@paprika/core";
import { Bold, Italic, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IconToggle } from "@/components/ui/icon-toggle";
import { PropertyRow } from "@/components/ui/property-row";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { TextField } from "@/components/ui/text-field";
import { parseNumeric } from "@/lib/numeric-input";
import { ColorValueField } from "../fields/color-value-field";
import { CommitTextField } from "../fields/commit-text-field";
import { TokenNumberField } from "../fields/token-number-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type FontPickerSlot = (props: { value: string; onValueChange: (family: string) => void }) => ReactNode;

export type TypographySectionProps = {
  doc: Document;
  node: Extract<Node, { type: "text" | "shape" }>;
  set: SetProps;
  renderFontPicker?: FontPickerSlot;
};

const ALIGNMENTS = ["left", "center", "right"] as const;
const OPENTYPE_FEATURES = ["liga", "tnum", "onum", "smcp", "zero", "ss01", "kern"] as const;
const AXIS_PRESETS = [
  { tag: "opsz", initial: 16 },
  { tag: "wdth", initial: 100 },
  { tag: "slnt", initial: -10 },
  { tag: "wght", initial: 500 },
  { tag: "GRAD", initial: 0 },
  { tag: "ital", initial: 1 },
] as const;
const AXIS_TAG_RE = /^[A-Za-z0-9_ +-]{4}$/;

export function TypographySection({ doc, node, set, renderFontPicker }: TypographySectionProps) {
  const { t } = useTranslation();
  const mode = modeOf(doc, node);
  const isText = node.type === "text";
  const label = t("frontends.propertiesPanel.ops.typography");
  const setNumber = (key: string) => (value: number | string) => set({ [key]: value }, label);

  const isBold = resolvedFontWeight(doc, node.fontWeight, mode) >= 600;
  const isItalic = node.fontStyle === "italic";
  const isAutoLineHeight = node.lineHeight === "auto";

  const activeFeatures: FontFeatures = node.fontFeatures ?? {};
  const activeAxes: FontAxes = node.fontAxes ?? {};
  const axisEntries = Object.entries(activeAxes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const [addingAxis, setAddingAxis] = useState(false);
  const [customTag, setCustomTag] = useState("");
  const [customTagError, setCustomTagError] = useState(false);
  const addAxisRef = useRef<HTMLButtonElement>(null);

  const toggleFeature = (tag: string, pressed: boolean) => {
    const next: FontFeatures = { ...activeFeatures };
    if (pressed) next[tag] = true;
    else delete next[tag];
    set({ fontFeatures: Object.keys(next).length ? next : null }, label);
  };

  const setAxisValue = (tag: string, value: number) => {
    const clamped = Math.min(10_000, Math.max(-10_000, value));
    set({ fontAxes: { ...activeAxes, [tag]: clamped } }, label);
  };

  const removeAxis = (tag: string) => {
    const next: FontAxes = { ...activeAxes };
    delete next[tag];
    set({ fontAxes: Object.keys(next).length ? next : null }, label);
    requestAnimationFrame(() => addAxisRef.current?.focus());
  };

  const addAxis = (tag: string, initial: number) => {
    if (!AXIS_TAG_RE.test(tag)) {
      setCustomTagError(true);
      return;
    }
    setCustomTagError(false);
    setCustomTag("");
    setAddingAxis(false);
    set({ fontAxes: { ...activeAxes, [tag]: activeAxes[tag] ?? initial } }, label);
  };

  const unusedPresets = AXIS_PRESETS.filter((p) => activeAxes[p.tag] === undefined);

  return (
    <PanelSection id="typography" title={t("frontends.propertiesPanel.typography.title")} defaultOpen={isText}>
      {isText || node.type === "shape" ? (
        <CommitTextField
          label={t("frontends.propertiesPanel.typography.content")}
          multiline
          value={node.text}
          onCommit={(text) => set({ text, ...(isText && text !== node.text && node.runs?.length ? { runs: null } : {}) }, t("frontends.propertiesPanel.ops.editText"))}
        />
      ) : null}
      {isText && node.runs?.length ? <p className="text-xs text-muted">{t("frontends.propertiesPanel.typography.runs", { count: node.runs.length })}</p> : null}
      <ColorValueField
        doc={doc}
        mode={mode}
        label={t("frontends.propertiesPanel.typography.color")}
        value={node.color}
        clearable={false}
        onCommit={(color) => color && set({ color }, label)}
      />
      {renderFontPicker ? (
        renderFontPicker({ value: node.fontFamily, onValueChange: (fontFamily) => set({ fontFamily }, label) })
      ) : (
        <CommitTextField label={t("frontends.propertiesPanel.typography.family")} value={node.fontFamily} onCommit={(fontFamily) => fontFamily.trim() && set({ fontFamily: fontFamily.trim() }, label)} />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.typography.style")}</span>
        <div className="flex items-center gap-1">
          <IconToggle
            aria-label={t("frontends.propertiesPanel.typography.bold")}
            size="sm"
            bordered
            pressed={isBold}
            onPressedChange={(pressed) => set({ fontWeight: pressed ? 700 : 400 }, label)}
          >
            <Bold aria-hidden="true" className="size-3.5" />
          </IconToggle>
          <IconToggle
            aria-label={t("frontends.propertiesPanel.typography.italic")}
            size="sm"
            bordered
            pressed={isItalic}
            onPressedChange={(pressed) => set({ fontStyle: pressed ? "italic" : null }, label)}
          >
            <Italic aria-hidden="true" className="size-3.5" />
          </IconToggle>
          <IconToggle
            aria-label={t("frontends.propertiesPanel.typography.autoLineHeight")}
            size="sm"
            bordered
            className="w-auto px-2 font-mono text-2xs"
            pressed={isAutoLineHeight}
            onPressedChange={(pressed) => set({ lineHeight: pressed ? "auto" : isText ? 1.4 : 1.3 }, label)}
          >
            {t("frontends.propertiesPanel.typography.autoShort")}
          </IconToggle>
        </div>
      </div>
      <PropertyRow title={t("frontends.propertiesPanel.typography.metrics")} hideTitle>
        <TokenNumberField label={t("frontends.propertiesPanel.typography.size")} value={node.fontSize} onCommit={setNumber("fontSize")} />
        <TokenNumberField label={t("frontends.propertiesPanel.typography.weight")} value={node.fontWeight} hint={t("frontends.propertiesPanel.typography.weightHint")} onCommit={setNumber("fontWeight")} />
        <TokenNumberField label={t("frontends.propertiesPanel.typography.lineHeight")} value={node.lineHeight} allowAuto onCommit={setNumber("lineHeight")} />
        {isText ? <TokenNumberField label={t("frontends.propertiesPanel.typography.letterSpacing")} value={node.letterSpacing} onCommit={setNumber("letterSpacing")} /> : <span />}
      </PropertyRow>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.typography.align")}</span>
        <SegmentedControl
          aria-label={t("frontends.propertiesPanel.typography.align")}
          stretch
          value={node.textAlign}
          onValueChange={(textAlign) => textAlign && textAlign !== node.textAlign && set({ textAlign }, label)}
        >
          {ALIGNMENTS.map((value) => (
            <SegmentedControlItem key={value} value={value}>
              {t(`frontends.propertiesPanel.typography.alignValues.${value}`)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.typography.openType")}</span>
        <div className="flex flex-wrap gap-1">
          {OPENTYPE_FEATURES.map((tag) => (
            <IconToggle
              key={tag}
              aria-label={t(`frontends.propertiesPanel.typography.featureNames.${tag}`)}
              size="sm"
              bordered
              className="w-auto px-2 font-mono text-2xs"
              pressed={Boolean(activeFeatures[tag])}
              onPressedChange={(pressed) => toggleFeature(tag, pressed)}
            >
              {tag}
            </IconToggle>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-label">{t("frontends.propertiesPanel.typography.axes")}</span>
          <IconButton
            ref={addAxisRef}
            aria-label={t("frontends.propertiesPanel.typography.addAxis")}
            size="sm"
            bordered
            onClick={() => {
              setAddingAxis((open) => !open);
              setCustomTagError(false);
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
          </IconButton>
        </div>
        {axisEntries.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {axisEntries.map(([tag, val]) => (
              <div key={tag} className="grid grid-cols-[3.5rem_1fr_auto] items-end gap-1.5">
                <span className="pb-1.5 font-mono text-xs text-muted">{tag}</span>
                <CommitTextField
                  label={t("frontends.propertiesPanel.typography.axisValue", { tag })}
                  hideLabel
                  value={String(val)}
                  validate={(raw) => parseNumeric(raw) !== undefined}
                  onCommit={(raw) => {
                    const parsed = parseNumeric(raw);
                    if (parsed !== undefined) setAxisValue(tag, parsed);
                  }}
                />
                <IconButton
                  aria-label={t("frontends.propertiesPanel.typography.removeAxis", { tag })}
                  size="sm"
                  onClick={() => removeAxis(tag)}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </IconButton>
              </div>
            ))}
          </div>
        ) : null}
        {addingAxis ? (
          <div className="flex flex-col gap-1.5 rounded-md border border-field bg-surface p-2">
            {unusedPresets.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {unusedPresets.map((preset) => (
                  <Button
                    key={preset.tag}
                    variant="secondary"
                    size="sm"
                    className="h-6 px-2 font-mono text-2xs"
                    aria-label={t(`frontends.propertiesPanel.typography.axisNames.${preset.tag}`)}
                    onClick={() => addAxis(preset.tag, preset.initial)}
                  >
                    {preset.tag}
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="flex items-end gap-1.5">
              <TextField
                label={t("frontends.propertiesPanel.typography.axisTag")}
                placeholder={t("frontends.propertiesPanel.typography.axisTagHint")}
                value={customTag}
                maxLength={4}
                error={customTagError ? t("frontends.propertiesPanel.typography.axisTagInvalid") : undefined}
                invalid={customTagError || undefined}
                className="h-7 px-2 font-mono text-xs"
                fieldClassName="flex-1"
                onChange={(e) => {
                  setCustomTag(e.target.value);
                  if (customTagError) setCustomTagError(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addAxis(customTag, 0);
                  }
                }}
              />
              <Button variant="secondary" size="sm" className="h-7 px-2.5 text-xs" onClick={() => addAxis(customTag, 0)}>
                {t("frontends.propertiesPanel.typography.addAxis")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      {isText ? (
        <CommitTextField
          label={t("frontends.propertiesPanel.typography.link")}
          placeholder={t("frontends.propertiesPanel.typography.linkHint")}
          value={node.href ?? ""}
          onCommit={(href) => set({ href: href.trim() || null }, t("frontends.propertiesPanel.ops.link"))}
        />
      ) : null}
    </PanelSection>
  );
}
