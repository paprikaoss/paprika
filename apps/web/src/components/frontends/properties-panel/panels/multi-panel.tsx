import {
  alignOps,
  combinePathsOps,
  distributeOps,
  groupOps,
  newId,
  ungroupOps,
  wrapOps,
  type AlignEdge,
  type BooleanOp,
  type Document,
  type Op,
} from "@paprika/core";
import {
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignHorizontalSpaceBetween,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalSpaceBetween,
  Frame,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorMessageOr } from "@/lib/use-async-action";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { PanelSection } from "../panel-section";
import { combinableIds } from "../node-helpers";
import { ArrangeSection } from "../sections/arrange-section";
import { SelectionColorsSection } from "../sections/selection-colors-section";
import type { ApplyResult, PropertiesPanelShortcuts } from "../types";
import { SectionList } from "../section-list";

export type MultiPanelProps = {
  doc: Document;
  ids: readonly string[];
  onApply: (ops: Op[], label: string) => ApplyResult;
  onSelect: (ids: string[]) => void;
  onError?: (message: string) => void;
  shortcuts?: PropertiesPanelShortcuts;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> => typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
const hint = (keys?: readonly string[]) => (keys?.length ? keys.join("+") : undefined);

const EDGES: { edge: AlignEdge; icon: ReactNode }[] = [
  { edge: "left", icon: <AlignHorizontalJustifyStart aria-hidden="true" /> },
  { edge: "center", icon: <AlignHorizontalJustifyCenter aria-hidden="true" /> },
  { edge: "right", icon: <AlignHorizontalJustifyEnd aria-hidden="true" /> },
  { edge: "top", icon: <AlignVerticalJustifyStart aria-hidden="true" /> },
  { edge: "middle", icon: <AlignVerticalJustifyCenter aria-hidden="true" /> },
  { edge: "bottom", icon: <AlignVerticalJustifyEnd aria-hidden="true" /> },
];

const BOOLEAN_OPS: readonly { op: BooleanOp; labelKey: "combineUnion" | "combineSubtract" | "combineIntersect" | "combineExclude"; d: string }[] = [
  { op: "union", labelKey: "combineUnion", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4h4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-4H5a2 2 0 0 1-2-2Z" },
  { op: "subtract", labelKey: "combineSubtract", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4H9v6H5a2 2 0 0 1-2-2Z M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z" },
  { op: "intersect", labelKey: "combineIntersect", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2Z" },
  { op: "exclude", labelKey: "combineExclude", d: "M4 4h10v10H4Z M10 10h10v10H10Z" },
];

function BooleanIcon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function MultiPanel({ doc, ids, shortcuts, onApply, onSelect, onError }: MultiPanelProps) {
  const { t } = useTranslation();
  const attempt = (action: () => void) => {
    try {
      action();
    } catch (error) {
      onError?.(errorMessageOr(error, t("frontends.propertiesPanel.unknownError")));
    }
  };
  const groups = ids.filter((id) => doc.nodes[id]?.type === "group");
  const ids_ = [...ids];
  const combineTargets = combinableIds(doc, ids_);

  // Selecting what an operation created only makes sense once the owner has accepted it.
  const applyThenSelect = (ops: Op[], label: string, next: () => string[]) => {
    const select = () => onSelect(next());
    const result = onApply(ops, label);
    if (isThenable(result)) result.then(select, (error: unknown) => onError?.(errorMessageOr(error, t("frontends.propertiesPanel.unknownError"))));
    else select();
  };

  const group = () =>
    attempt(() => {
      groupOps(doc, ids_);
      const id = newId();
      applyThenSelect([{ op: "group", ids: ids_, id }], t("frontends.propertiesPanel.ops.group"), () => [id]);
    });
  const ungroup = () =>
    attempt(() => {
      const { released } = ungroupOps(doc, groups);
      applyThenSelect([{ op: "ungroup", ids: groups }], t("frontends.propertiesPanel.ops.ungroup"), () => released);
    });
  const wrap = () =>
    attempt(() => {
      const id = newId();
      wrapOps(doc, ids_);
      applyThenSelect([{ op: "wrap", ids: ids_, id }], t("frontends.propertiesPanel.ops.wrap"), () => [id]);
    });
  const align = (edge: AlignEdge) =>
    attempt(() => {
      if (alignOps(doc, ids_, edge).ops.length) onApply([{ op: "align", ids: ids_, edge }], t(`frontends.propertiesPanel.align.${edge}`));
    });
  const distribute = (axis: "horizontal" | "vertical") =>
    attempt(() => {
      if (distributeOps(doc, ids_, axis).ops.length) onApply([{ op: "distribute", ids: ids_, axis }], t(`frontends.propertiesPanel.align.distribute.${axis}`));
    });
  const combine = (operation: BooleanOp, labelKey: "combineUnion" | "combineSubtract" | "combineIntersect" | "combineExclude") =>
    attempt(() => {
      if (!combineTargets) return;
      combinePathsOps(doc, { ids: combineTargets, operation });
      const id = newId();
      applyThenSelect([{ op: "combine_paths", ids: combineTargets, operation, id }], t(`frontends.propertiesPanel.ops.${labelKey}`), () => [id]);
    });

  return (
    <SectionList data-testid="multi-panel">
      <div className="flex flex-col gap-2 px-3.5 pt-1 pb-3.5">
        <h2 className="text-sm font-semibold text-fg">{t("frontends.propertiesPanel.multi.selected", { count: ids.length })}</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" title={hint(shortcuts?.group)} onClick={group}>
            {t("frontends.propertiesPanel.multi.group")}
          </Button>
          {groups.length > 0 ? (
            <Button type="button" variant="secondary" size="sm" title={hint(shortcuts?.ungroup)} onClick={ungroup}>
              {t("frontends.propertiesPanel.multi.ungroup")}
            </Button>
          ) : null}
          <Button type="button" size="sm" title={hint(shortcuts?.wrap)} onClick={wrap}>
            <Frame aria-hidden="true" />
            {t("frontends.propertiesPanel.multi.wrap")}
          </Button>
        </div>
      </div>
      {combineTargets ? (
        <PanelSection id="combine" title={t("frontends.propertiesPanel.combine.title")} defaultOpen>
          <div className="grid grid-cols-2 gap-1.5">
            {BOOLEAN_OPS.map(({ op, labelKey, d }) => (
              <Button
                key={op}
                type="button"
                variant="secondary"
                size="sm"
                className="justify-start"
                data-testid={`boolean-${op}`}
                onClick={() => combine(op, labelKey)}
              >
                <BooleanIcon d={d} />
                {t(`frontends.propertiesPanel.combine.${op}`)}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted">{t("frontends.propertiesPanel.combine.hint")}</p>
        </PanelSection>
      ) : null}
      <PanelSection id="align" title={t("frontends.propertiesPanel.align.title")} defaultOpen>
        <div className="flex flex-wrap gap-1.5">
          {EDGES.map(({ edge, icon }) => (
            <IconButton key={edge} size="sm" bordered aria-label={t(`frontends.propertiesPanel.align.${edge}`)} title={t(`frontends.propertiesPanel.align.${edge}`)} onClick={() => align(edge)}>
              {icon}
            </IconButton>
          ))}
          <IconButton size="sm" bordered disabled={ids.length < 3} aria-label={t("frontends.propertiesPanel.align.distribute.horizontal")} title={t("frontends.propertiesPanel.align.distribute.horizontal")} onClick={() => distribute("horizontal")}>
            <AlignHorizontalSpaceBetween aria-hidden="true" />
          </IconButton>
          <IconButton size="sm" bordered disabled={ids.length < 3} aria-label={t("frontends.propertiesPanel.align.distribute.vertical")} title={t("frontends.propertiesPanel.align.distribute.vertical")} onClick={() => distribute("vertical")}>
            <AlignVerticalSpaceBetween aria-hidden="true" />
          </IconButton>
        </div>
      </PanelSection>
      <SelectionColorsSection doc={doc} ids={ids} onApply={onApply} defaultOpen />
      <ArrangeSection ids={ids} onApply={onApply} defaultOpen />
      <p className="border-t border-line px-3.5 py-3.5 text-xs text-muted">{t("frontends.propertiesPanel.multi.hint")}</p>
    </SectionList>
  );
}
