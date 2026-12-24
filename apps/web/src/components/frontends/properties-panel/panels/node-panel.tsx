import type { Node } from "@paprika/core";
import { useTranslation } from "react-i18next";
import { IdentityHeader } from "../identity-header";
import { AnimationSection } from "../sections/animation-section";
import { AppearanceSection } from "../sections/appearance-section";
import { ArrangeSection } from "../sections/arrange-section";
import { BindSection } from "../sections/bind-section";
import { ComponentSection } from "../sections/component-section";
import { ConstraintsSection } from "../sections/constraints-section";
import { ContentSection } from "../sections/content-section";
import { DeviceSection } from "../sections/device-section";
import { EffectsSection } from "../sections/effects-section";
import { EmbedSection } from "../sections/embed-section";
import { InteractionsSection } from "../sections/interactions-section";
import { LayoutSection } from "../sections/layout-section";
import { NotesSection } from "../sections/notes-section";
import { ImageSection } from "../sections/image-section";
import { PositionSection } from "../sections/position-section";
import { ResponsiveSection } from "../sections/responsive-section";
import { SelectionColorsSection } from "../sections/selection-colors-section";
import { ShapeSection } from "../sections/shape-section";
import { ThemeModeSection } from "../sections/theme-mode-section";
import { TokenUsesSection } from "../sections/token-uses-section";
import { TypographySection } from "../sections/typography-section";
import { VectorSection } from "../sections/vector-section";
import { WebSection } from "../sections/web-section";
import type { NodePanelBase } from "./shared";
import { SectionList } from "../section-list";

type Plain = Exclude<Node, { type: "page" | "group" | "connector" | "sprite_layer" }>;

export function NodePanel({ doc, node, set, onApply, onSelect, onError, renderFontPicker, shortcuts, onOpenTimeline, getAnimationTimeMs }: NodePanelBase<Plain>) {
  const { t } = useTranslation();
  return (
    <SectionList key={node.id} data-testid="node-panel">
      <IdentityHeader kind={node.type} id={node.id} name={node.name} onRename={(name) => set({ name }, t("frontends.propertiesPanel.ops.rename"))} />
      <PositionSection doc={doc} node={node} set={set} />
      {node.type === "frame" ? <DeviceSection doc={doc} node={node} set={set} onApply={onApply} /> : null}
      <ConstraintsSection doc={doc} node={node} set={set} />
      <ContentSection doc={doc} node={node} onApply={onApply} shortcut={shortcuts?.center} />
      <AppearanceSection doc={doc} node={node} set={set} onError={onError} />
      {node.type === "text" || node.type === "shape" ? <TypographySection doc={doc} node={node} set={set} renderFontPicker={renderFontPicker} /> : null}
      {node.type === "shape" ? <ShapeSection node={node} set={set} /> : null}
      {node.type === "image" ? <ImageSection node={node} set={set} /> : null}
      {node.type === "embed" ? <EmbedSection node={node} set={set} /> : null}
      {node.type === "path" ? <VectorSection node={node} set={set} /> : null}
      {node.type === "frame" ? <LayoutSection doc={doc} node={node} set={set} /> : null}
      {node.type === "frame" ? <ResponsiveSection doc={doc} node={node} set={set} /> : null}
      <EffectsSection doc={doc} node={node} set={set} />
      {node.type === "frame" || node.type === "sprite" ? <ComponentSection node={node} set={set} onApply={onApply} onSelect={onSelect} /> : null}
      {node.type === "frame" ? (
        <>
          <WebSection doc={doc} node={node} set={set} />
          <ThemeModeSection doc={doc} node={node} set={set} />
        </>
      ) : null}
      <TokenUsesSection node={node} onApply={onApply} />
      {node.type === "frame" && node.children.length > 0 ? <SelectionColorsSection doc={doc} ids={[node.id]} onApply={onApply} defaultOpen={false} /> : null}
      <BindSection doc={doc} node={node} set={set} />
      <InteractionsSection doc={doc} node={node} set={set} />
      <AnimationSection doc={doc} node={node} onApply={onApply} onOpenTimeline={onOpenTimeline} getAnimationTimeMs={getAnimationTimeMs} />
      <ArrangeSection ids={[node.id]} onApply={onApply} />
      <NotesSection notes={node.notes} set={set} />
    </SectionList>
  );
}
