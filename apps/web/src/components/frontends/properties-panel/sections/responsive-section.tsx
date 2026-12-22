import {
  matchingResponsiveRules,
  modeOf,
  resolveRuleBounds,
  tokenTypeOf,
  type Document,
  type FrameNode,
  type Layout,
  type ResponsiveRule,
} from "@paprika/core";
import { Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { PropertyRow } from "@/components/ui/property-row";
import { ChoiceField } from "../fields/choice-field";
import { CommitTextField } from "../fields/commit-text-field";
import { TokenNumberField } from "../fields/token-number-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

const CONTAINER_RE = /^[A-Za-z_][\w-]{0,63}$/;
const MAX_RULES = 8;

export type ResponsiveSectionProps = {
  doc: Document;
  node: FrameNode;
  set: SetProps;
};

function defaultBreakpointTarget(doc: Document): number | string {
  for (const name of Object.keys(doc.tokens)) {
    const kind = tokenTypeOf(doc, name);
    if (kind === "breakpoint" || kind === "container") return `$${name}`;
  }
  return 640;
}

function defaultRuleLayout(base: Layout | undefined): Layout {
  return {
    mode: base?.mode === "column" ? "row" : "column",
    gap: base?.gap ?? 12,
    padding: base?.padding ?? 12,
    align: base?.align ?? "stretch",
    justify: base?.justify ?? "start",
    wrap: base?.wrap ?? false,
  };
}

export function ResponsiveSection({ doc, node, set }: ResponsiveSectionProps) {
  const { t } = useTranslation();
  const addRef = useRef<HTMLButtonElement>(null);
  const rules = node.responsive ?? [];
  const activeSet = new Set(matchingResponsiveRules(doc, node));
  const mode = modeOf(doc, node);
  const label = t("frontends.propertiesPanel.ops.responsive");
  const modeOptions = (["column", "row", "grid", "none"] as const).map((k) => ({
    value: k,
    label: t(`frontends.propertiesPanel.layout.values.${k}` as never),
  }));

  const commitRules = (next: ResponsiveRule[]) => {
    set({ responsive: next.length ? next : null }, label);
  };

  const addRule = () => {
    if (rules.length >= MAX_RULES) return;
    const maxWidth = defaultBreakpointTarget(doc);
    const next: ResponsiveRule = {
      name: rules.length === 0 ? "mobile" : `bp-${rules.length + 1}`,
      maxWidth,
      layout: defaultRuleLayout(node.layout),
    };
    commitRules([...rules, next]);
  };

  const updateRule = (index: number, patch: Partial<ResponsiveRule>) => {
    const next = rules.map((r, i) => (i === index ? { ...r, ...patch } : r));
    commitRules(next);
  };

  const removeRule = (index: number) => {
    const next = rules.filter((_, i) => i !== index);
    commitRules(next);
    addRef.current?.focus();
  };

  return (
    <PanelSection id="responsive" title={t("frontends.propertiesPanel.responsive.title")} defaultOpen={!!node.containerName || rules.length > 0}>
      <CommitTextField
        label={t("frontends.propertiesPanel.responsive.containerName")}
        placeholder={t("frontends.propertiesPanel.responsive.containerNameHint")}
        value={node.containerName ?? ""}
        validate={(raw) => {
          const s = raw.trim();
          return s === "" || CONTAINER_RE.test(s);
        }}
        invalidMessage={t("frontends.propertiesPanel.responsive.containerNameInvalid")}
        onCommit={(raw) => set({ containerName: raw.trim() || null }, label)}
      />

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-xs font-medium text-muted">
          {t("frontends.propertiesPanel.responsive.breakpoints")} ({rules.length})
        </span>
        <Button
          ref={addRef}
          type="button"
          variant="secondary"
          size="sm"
          disabled={rules.length >= MAX_RULES}
          onClick={addRule}
          data-testid="responsive-add-rule"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {t("frontends.propertiesPanel.responsive.add")}
        </Button>
      </div>

      {rules.length === 0 ? (
        <p className="m-0 text-xs text-muted">{t("frontends.propertiesPanel.responsive.empty")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {rules.map((rule, index) => {
            const isActive = activeSet.has(rule);
            const bounds = resolveRuleBounds(doc, rule, mode);
            const previewW = bounds.max ?? bounds.min;
            const summary = [
              bounds.min !== undefined ? `≥ ${bounds.min}px` : null,
              bounds.max !== undefined ? `≤ ${bounds.max}px` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div
                key={`${rule.name ?? "rule"}-${index}`}
                data-testid={`responsive-rule-${index}`}
                data-active={isActive ? "true" : undefined}
                className={
                  isActive
                    ? "flex flex-col gap-2 rounded-md border border-accent bg-surface p-2"
                    : "flex flex-col gap-2 rounded-md border border-edge bg-surface p-2"
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-fg">{rule.name || summary || `#${index + 1}`}</span>
                    {isActive ? (
                      <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                        {t("frontends.propertiesPanel.responsive.active")}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {previewW !== undefined ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => set({ width: previewW }, t("frontends.propertiesPanel.ops.previewWidth"))}
                        data-testid={`responsive-preview-${index}`}
                      >
                        {previewW}px
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-1"
                      aria-label={t("frontends.propertiesPanel.responsive.remove")}
                      onClick={() => removeRule(index)}
                      data-testid={`responsive-remove-${index}`}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <PropertyRow title={t("frontends.propertiesPanel.responsive.breakpoints")} hideTitle>
                  <TokenNumberField
                    label={t("frontends.propertiesPanel.responsive.maxWidth")}
                    value={rule.maxWidth}
                    hint="640 / $bp.sm"
                    onCommit={(maxWidth) => updateRule(index, { maxWidth })}
                  />
                  <ChoiceField
                    label={t("frontends.propertiesPanel.responsive.layoutMode")}
                    value={rule.layout?.mode ?? "none"}
                    options={modeOptions}
                    onValueChange={(nextMode) => {
                      const base = rule.layout ?? defaultRuleLayout(node.layout);
                      if (nextMode === "grid") {
                        updateRule(index, { layout: { ...base, mode: "grid", columns: base.columns ?? ["1fr", "1fr"] } });
                      } else {
                        updateRule(index, { layout: { ...base, mode: nextMode as Layout["mode"] } });
                      }
                    }}
                  />
                </PropertyRow>
              </div>
            );
          })}
        </div>
      )}
    </PanelSection>
  );
}
