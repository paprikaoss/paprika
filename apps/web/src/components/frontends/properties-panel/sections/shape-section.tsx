import { DEFAULT_ROUGHNESS, MAX_ROUGHNESS, MIN_ROUGHNESS, type Node } from "@paprika/core";
import { useTranslation } from "react-i18next";
import { PropertyRow } from "@/components/ui/property-row";
import { ChoiceField } from "../fields/choice-field";
import { NumericField } from "../fields/numeric-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type ShapeSectionProps = {
  node: Extract<Node, { type: "shape" }>;
  set: SetProps;
};

const SHAPES = ["rect", "ellipse", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note"] as const;

export function ShapeSection({ node, set }: ShapeSectionProps) {
  const { t } = useTranslation();
  const yesNo = [
    { value: "true", label: t("frontends.propertiesPanel.layout.values.true") },
    { value: "false", label: t("frontends.propertiesPanel.layout.values.false") },
  ];
  return (
    <PanelSection id="shape" title={t("frontends.propertiesPanel.shape.title")} defaultOpen>
      <ChoiceField
        label={t("frontends.propertiesPanel.shape.kind")}
        value={node.shape}
        options={SHAPES.map((shape) => ({ value: shape, label: t(`frontends.propertiesPanel.shape.kinds.${shape}`) }))}
        onValueChange={(shape) => set({ shape }, t("frontends.propertiesPanel.ops.shape"))}
      />
      <PropertyRow title={t("frontends.propertiesPanel.sketch.handDrawn")} hideTitle columns={node.handDrawn ? 2 : 1}>
        <ChoiceField
          label={t("frontends.propertiesPanel.sketch.handDrawn")}
          value={String(Boolean(node.handDrawn))}
          options={yesNo}
          onValueChange={(value) => set({ handDrawn: value === "true" ? true : null }, t("frontends.propertiesPanel.ops.handDrawn"))}
        />
        {node.handDrawn ? (
          <NumericField
            label={t("frontends.propertiesPanel.sketch.roughness")}
            prefix={t("frontends.propertiesPanel.sketch.roughnessPrefix")}
            min={MIN_ROUGHNESS}
            max={MAX_ROUGHNESS}
            step={0.1}
            value={node.roughness ?? DEFAULT_ROUGHNESS}
            onCommit={(roughness) => typeof roughness === "number" && set({ roughness }, t("frontends.propertiesPanel.ops.handDrawn"))}
          />
        ) : null}
      </PropertyRow>
    </PanelSection>
  );
}
