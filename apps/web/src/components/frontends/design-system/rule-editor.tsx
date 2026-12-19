import { DESIGN_SCALE_PROPS, DESIGN_TOKEN_PROPS, type DesignCheck, type DesignRule } from "@paprika/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useAsyncAction } from "@/lib/use-async-action";
import type { DsRuleOptions } from "./types";

const kinds = ["none", "token-only", "scale", "font", "prefer-component"] as const;
type Kind = (typeof kinds)[number];
const MAX_TEXT = 500;

type Draft = { text: string; kind: Kind; tokenProps: string[]; scaleProps: string[]; collection: string; fonts: string[]; component: string; match: string };

function draftOf(rule: DesignRule | null, options: DsRuleOptions): Draft {
  const c = rule?.check;
  return {
    text: rule?.text ?? "",
    kind: c?.kind ?? "none",
    tokenProps: c?.kind === "token-only" ? [...c.props] : ["fill", "stroke", "color"],
    scaleProps: c?.kind === "scale" ? [...c.props] : ["gap", "padding"],
    collection: c?.kind === "scale" ? (c.collection ?? "") : (options.collections[0] ?? ""),
    fonts: c?.kind === "font" ? [...c.tokens] : [],
    component: c?.kind === "prefer-component" ? c.component : (options.components[0]?.id ?? ""),
    match: c?.kind === "prefer-component" ? c.match : "",
  };
}

/** The check the draft describes, or a reason (an i18n key) why it is not complete yet. */
type Missing = "missingText" | "missingProps" | "missingCollection" | "missingFonts" | "missingComponent" | "missingMatch";

function checkOf(d: Draft): { check?: DesignCheck; missing?: Missing } {
  switch (d.kind) {
    case "none":
      return {};
    case "token-only":
      return d.tokenProps.length ? { check: { kind: "token-only", props: d.tokenProps as never } } : { missing: "missingProps" };
    case "scale":
      if (!d.scaleProps.length) return { missing: "missingProps" };
      if (!d.collection) return { missing: "missingCollection" };
      return { check: { kind: "scale", props: d.scaleProps as never, collection: d.collection } };
    case "font":
      return d.fonts.length ? { check: { kind: "font", tokens: d.fonts } } : { missing: "missingFonts" };
    case "prefer-component":
      if (!d.component) return { missing: "missingComponent" };
      if (!d.match.trim()) return { missing: "missingMatch" };
      return { check: { kind: "prefer-component", component: d.component, match: d.match.trim() } };
  }
}

const toggle = (list: string[], value: string, on: boolean) => (on ? (list.includes(value) ? list : [...list, value]) : list.filter((v) => v !== value));

export type RuleEditorProps = {
  rule: DesignRule | null;
  id: string;
  options: DsRuleOptions;
  lintCount?: number;
  onSave: (rule: DesignRule, previousId: string | null) => Promise<void>;
  onCancel: () => void;
};

/** Edits one local rule in place: its text, the kind of check and the fields of that kind. One undo step on save. */
export function RuleEditor({ rule, id, options, lintCount, onSave, onCancel }: RuleEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => draftOf(rule, options));
  const [showMissing, setShowMissing] = useState(false);
  const action = useAsyncAction();
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    action.clearError();
  };
  const { check, missing } = checkOf(draft);
  const text = draft.text.trim();
  const problem: Missing | undefined = !text ? "missingText" : missing;
  const headingId = `ds-rule-edit-${id}`;

  const save = () => {
    if (problem) {
      setShowMissing(true);
      return;
    }
    const next: DesignRule = check ? { id, text, check } : { id, text };
    void action.run(() => onSave(next, rule?.id ?? null));
  };

  return (
    <form
      aria-labelledby={headingId}
      data-testid="ds-rule-editor"
      className="flex flex-col gap-3 rounded-lg border-2 border-select bg-bg p-3"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 break-all font-mono text-xs text-muted">{id}</span>
        <h4 id={headingId} className="min-w-0 flex-1 text-sm font-bold text-fg">
          {rule ? t("frontends.designSystem.editor.editing") : t("frontends.designSystem.editor.creating")}
        </h4>
        {lintCount !== undefined ? <span className="shrink-0 text-xs text-muted">{t("frontends.designSystem.rules.findingsNow", { count: lintCount })}</span> : null}
      </div>
      <TextArea
        autoFocus
        label={t("frontends.designSystem.editor.text")}
        value={draft.text}
        maxLength={MAX_TEXT}
        counter={`${draft.text.length}/${MAX_TEXT}`}
        onChange={(event) => set({ text: event.target.value })}
      />
      <span id={`${headingId}-check`} className="text-xs font-bold tracking-[0.8px] text-muted uppercase">
        {t("frontends.designSystem.editor.check")}
      </span>
      <RadioGroup aria-labelledby={`${headingId}-check`} value={draft.kind} onValueChange={(next) => typeof next === "string" && set({ kind: next as Kind })} className="gap-1.5">
        {kinds.map((kind) => (
          <Radio key={kind} value={kind} labelClassName="text-sm" label={t(`frontends.designSystem.editor.kinds.${kind}`)} />
        ))}
      </RadioGroup>
      {draft.kind === "token-only" || draft.kind === "scale" ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="pb-1 text-xs font-bold tracking-[0.8px] text-muted uppercase">{t("frontends.designSystem.editor.props")}</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {(draft.kind === "token-only" ? DESIGN_TOKEN_PROPS : DESIGN_SCALE_PROPS).map((prop) => {
              const list = draft.kind === "token-only" ? draft.tokenProps : draft.scaleProps;
              return (
                <Checkbox
                  key={prop}
                  label={prop}
                  checked={list.includes(prop)}
                  onCheckedChange={(on) => set(draft.kind === "token-only" ? { tokenProps: toggle(draft.tokenProps, prop, on === true) } : { scaleProps: toggle(draft.scaleProps, prop, on === true) })}
                />
              );
            })}
          </div>
        </fieldset>
      ) : null}
      {draft.kind === "scale" ? (
        options.collections.length ? (
          <Select
            label={t("frontends.designSystem.editor.scale")}
            options={options.collections.map((c) => ({ value: c, label: `${c}.*` }))}
            value={draft.collection || null}
            onValueChange={(next) => next && set({ collection: next })}
          />
        ) : (
          <InlineNotice tone="warning">{t("frontends.designSystem.editor.noCollections")}</InlineNotice>
        )
      ) : null}
      {draft.kind === "font" ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="pb-1 text-xs font-bold tracking-[0.8px] text-muted uppercase">{t("frontends.designSystem.editor.fonts")}</legend>
          {options.fontTokens.length ? (
            options.fontTokens.map((name) => <Checkbox key={name} label={name} checked={draft.fonts.includes(name)} onCheckedChange={(on) => set({ fonts: toggle(draft.fonts, name, on === true) })} />)
          ) : (
            <InlineNotice tone="warning">{t("frontends.designSystem.editor.noFonts")}</InlineNotice>
          )}
        </fieldset>
      ) : null}
      {draft.kind === "prefer-component" ? (
        options.components.length ? (
          <>
            <Select
              label={t("frontends.designSystem.editor.component")}
              options={options.components.map((c) => ({ value: c.id, label: c.name }))}
              value={draft.component || null}
              onValueChange={(next) => next && set({ component: next })}
            />
            <TextField label={t("frontends.designSystem.editor.match")} description={t("frontends.designSystem.editor.matchHint")} value={draft.match} maxLength={80} onChange={(event) => set({ match: event.target.value })} />
          </>
        ) : (
          <InlineNotice tone="warning">{t("frontends.designSystem.editor.noComponents")}</InlineNotice>
        )
      ) : null}
      {showMissing && problem ? <InlineNotice tone="error">{t(`frontends.designSystem.editor.${problem}`)}</InlineNotice> : null}
      {action.error !== null ? <InlineNotice tone="error">{action.errorText(t("frontends.designSystem.editor.saveFailed"))}</InlineNotice> : null}
      <div className="flex items-center gap-2 border-t border-line pt-3">
        <span className="flex-1 text-xs text-muted">{t("frontends.designSystem.editor.oneUndo")}</span>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          {t("frontends.designSystem.editor.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={action.pending}>
          {t("frontends.designSystem.editor.save")}
        </Button>
      </div>
    </form>
  );
}
