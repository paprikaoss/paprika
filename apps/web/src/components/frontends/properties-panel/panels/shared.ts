import type { Document, Node, Op } from "@paprika/core";
import type { FontPickerSlot } from "../sections/typography-section";
import type { ApplyResult, PropertiesPanelLibrary, PropertiesPanelShortcuts, SetProps } from "../types";

export type PanelBase = {
  doc: Document;
  onApply: (ops: Op[], label: string) => ApplyResult;
  onSelect: (ids: string[]) => void;
  onError?: (message: string) => void;
  renderFontPicker?: FontPickerSlot;
  shortcuts?: PropertiesPanelShortcuts;
  library?: PropertiesPanelLibrary;
  onOpenTimeline?: (frameId: string) => void;
  getAnimationTimeMs?: () => number;
};

export type NodePanelBase<N extends Node> = PanelBase & {
  node: N;
  set: SetProps;
};
