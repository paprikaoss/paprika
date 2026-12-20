import { modeOf, type Document, type Node } from "@paprika/core";
import { useTranslation } from "react-i18next";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";
import { BorderFields } from "./border-fields";
import { ContourControl, ContourPathRow, contourOf, EllipseNote } from "./contour-fields";
import { FillsFields } from "./fills-fields";
import { hasCornerRadius, hasPlainRadius, RadiusFields } from "./radius-fields";

export type AppearanceSectionProps = {
  doc: Document;
  node: Exclude<Node, { type: "group" | "connector" | "page" }>;
  set: SetProps;
  onError?: (message: string) => void;
};

export function AppearanceSection({ doc, node, set, onError }: AppearanceSectionProps) {
  const { t } = useTranslation();
  const mode = modeOf(doc, node);
  const contour = node.type === "frame" ? contourOf(node) : undefined;
  const pathContour = node.type === "frame" && contour === "path" ? node.contourPath : undefined;
  const radius = contour !== "ellipse" && contour !== "path" && (hasCornerRadius(node) || hasPlainRadius(node));
  return (
    <PanelSection id="appearance" title={t("frontends.propertiesPanel.fill.title")} defaultOpen>
      <FillsFields doc={doc} node={node} mode={mode} set={set} noConic={!!pathContour} />
      {node.type === "frame" ? <ContourControl node={node} set={set} /> : null}
      {contour === "ellipse" ? <EllipseNote /> : null}
      {node.type === "frame" && pathContour ? <ContourPathRow doc={doc} node={node} contourPath={pathContour} set={set} onError={onError} /> : null}
      {radius ? <RadiusFields node={node} set={set} /> : null}
      <BorderFields doc={doc} node={node} mode={mode} set={set} />
    </PanelSection>
  );
}
