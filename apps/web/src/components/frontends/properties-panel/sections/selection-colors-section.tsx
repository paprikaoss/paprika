import type { Document, Op } from "@paprika/core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ColorValueField } from "../fields/color-value-field";
import { PanelSection } from "../panel-section";
import { collectSelectionColors, replaceSelectionColorOps } from "../selection-colors";
import type { ApplyResult } from "../types";

export type SelectionColorsSectionProps = {
  doc: Document;
  ids: readonly string[];
  onApply: (ops: Op[], label: string) => ApplyResult;
  defaultOpen?: boolean;
};

export function SelectionColorsSection({ doc, ids, onApply, defaultOpen = true }: SelectionColorsSectionProps) {
  const { t } = useTranslation();
  const entries = useMemo(() => collectSelectionColors(doc, ids), [doc, ids]);
  if (entries.length === 0) return null;

  const replace = (fromColor: string, toColor: string | null) => {
    if (!toColor) return;
    const ops = replaceSelectionColorOps(doc, ids, fromColor, toColor);
    if (ops.length > 0) onApply(ops, t("frontends.propertiesPanel.ops.selectionColor"));
  };

  return (
    <PanelSection id="selection-colors" title={t("frontends.propertiesPanel.selectionColors.title")} defaultOpen={defaultOpen}>
      <div className="flex flex-col gap-2" data-testid="selection-colors-list">
        {entries.map((entry) => (
          <div key={entry.value} className="flex items-center gap-2" data-testid="selection-color-row">
            <ColorValueField
              doc={doc}
              mode={entry.mode}
              label={t("frontends.propertiesPanel.selectionColors.replace", { color: entry.value })}
              value={entry.value}
              clearable={false}
              onCommit={(next) => replace(entry.value, next)}
              className="min-w-0 flex-1"
            />
            <span
              aria-label={t("frontends.propertiesPanel.selectionColors.uses", { count: entry.count })}
              className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-surface px-1.5 text-xs font-semibold tabular-nums text-muted"
            >
              {entry.count}
            </span>
          </div>
        ))}
      </div>
    </PanelSection>
  );
}
