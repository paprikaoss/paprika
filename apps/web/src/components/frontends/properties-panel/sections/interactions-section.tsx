import {
  ANIMATION_EASINGS,
  collectPageRootFrames,
  findOwningRootFrame,
  interactionsOf,
  nextInteractionId,
  type AnimationEasing,
  type Document,
  type FlowTransitionKind,
  type Interaction,
  type InteractionAction,
  type InteractionTrigger,
  type Node,
  type OverlayPosition,
} from "@paprika/core";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { Select, type SelectOption } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type InteractionsSectionProps = {
  doc: Document;
  node: Exclude<Node, { type: "page" | "connector" | "sprite_layer" }>;
  set: SetProps;
};

const TRIGGERS: readonly InteractionTrigger[] = ["click", "hover", "press", "key"];
const ACTIONS: readonly InteractionAction[] = ["navigate", "back", "open-overlay", "close-overlay", "swap-variant", "scroll-to"];
const POSITIONS: readonly OverlayPosition[] = ["center", "top", "bottom", "top-left", "top-right"];
const TRANSITIONS: readonly FlowTransitionKind[] = ["instant", "dissolve", "slide-left", "slide-right", "push-left", "push-right", "smart-animate"];

function pageIdOf(doc: Document, node: Node): string | null {
  let cur: Node | undefined = node;
  for (let depth = 0; cur && depth < 128; depth++) {
    if (cur.type === "page") return cur.id;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return null;
}

function listPageTargetNodes(doc: Document, pageId: string | null): SelectOption[] {
  const frames = collectPageRootFrames(doc, pageId);
  const options: SelectOption[] = [];
  const stack: Node[] = [...frames].reverse();
  const seen = new Set<string>();
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur.id)) continue;
    seen.add(cur.id);
    if ("visible" in cur && !cur.visible) continue;
    options.push({ value: cur.id, label: cur.name ? `${cur.name} (${cur.id})` : cur.id });
    if ("children" in cur && Array.isArray(cur.children)) {
      for (let i = cur.children.length - 1; i >= 0; i--) {
        const child = doc.nodes[cur.children[i]!];
        if (child) stack.push(child);
      }
    }
  }
  return options;
}

export function InteractionsSection({ doc, node, set }: InteractionsSectionProps) {
  const { t } = useTranslation();
  const interactions = interactionsOf(node);
  const isRootFrame = node.type === "frame" && (!node.parentId || doc.nodes[node.parentId]?.type === "page");
  const flowStart = node.type === "frame" ? node.flowStart : undefined;
  const pageId = pageIdOf(doc, node);
  const rootFrames = collectPageRootFrames(doc, pageId);
  const ownRoot = findOwningRootFrame(doc, node.id);

  const frameOptions: SelectOption[] = rootFrames.map((f) => ({
    value: f.id,
    label: f.name ? `${f.name} (${Math.round(Number(f.width) || 0)}×${Math.round(Number(f.height) || 0)})` : f.id,
  }));
  const nodeOptions = listPageTargetNodes(doc, pageId);

  const triggerOptions: SelectOption[] = TRIGGERS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.interactions.triggers.${value}`),
  }));
  const actionOptions: SelectOption[] = ACTIONS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.interactions.actions.${value}`),
  }));
  const positionOptions: SelectOption[] = POSITIONS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.interactions.positions.${value}`),
  }));
  const transitionOptions: SelectOption[] = TRANSITIONS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.interactions.transitions.${value}`),
  }));
  const easingOptions: SelectOption[] = ANIMATION_EASINGS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.interactions.easings.${value}`),
  }));

  const commitInteractions = (next: readonly Interaction[]) => {
    set({ interactions: next.length === 0 ? null : [...next] }, t("frontends.propertiesPanel.ops.interactions"));
  };

  const addInteraction = () => {
    const otherFrame = rootFrames.find((f) => f.id !== ownRoot?.id);
    const created: Interaction = otherFrame
      ? {
          id: nextInteractionId(interactions),
          trigger: "click",
          action: "navigate",
          targetId: otherFrame.id,
          transition: { kind: "instant" },
        }
      : {
          id: nextInteractionId(interactions),
          trigger: "click",
          action: "back",
        };
    commitInteractions([...interactions, created]);
  };

  const patchInteraction = (id: string, patch: Partial<Interaction>) => {
    commitInteractions(
      interactions.map((item) => {
        if (item.id !== id) return item;
        const merged: Interaction = { ...item, ...patch };
        if (merged.trigger !== "key") delete merged.key;
        if (merged.action === "back" || merged.action === "close-overlay") {
          delete merged.targetId;
          delete merged.overlayPosition;
          delete merged.closeOnOutsideClick;
          delete merged.variantProps;
        }
        if (merged.action !== "open-overlay") {
          delete merged.overlayPosition;
          delete merged.closeOnOutsideClick;
        }
        if (merged.action !== "swap-variant") {
          delete merged.variantProps;
        }
        return merged;
      }),
    );
  };

  const removeInteraction = (id: string) => {
    commitInteractions(interactions.filter((item) => item.id !== id));
  };

  const toggleFlowStart = (checked: boolean) => {
    if (!isRootFrame) return;
    set(
      { flowStart: checked ? { name: node.name || t("frontends.propertiesPanel.interactions.flowNamePlaceholder") } : null },
      t("frontends.propertiesPanel.ops.flowStart"),
    );
  };

  const renameFlowStart = (name: string) => {
    if (!isRootFrame || !flowStart) return;
    set({ flowStart: { name: name.trim() || undefined } }, t("frontends.propertiesPanel.ops.flowStart"));
  };

  return (
    <PanelSection
      id="interactions"
      title={t("frontends.propertiesPanel.interactions.title")}
      defaultOpen={interactions.length > 0 || Boolean(flowStart)}
    >
      {isRootFrame ? (
        <div className="flex flex-col gap-2">
          <Switch
            data-flow-start-toggle=""
            checked={Boolean(flowStart)}
            onCheckedChange={toggleFlowStart}
            label={t("frontends.propertiesPanel.interactions.flowStart")}
            labelClassName="text-sm"
          />
          {flowStart ? (
            <PropertyRow title={t("frontends.propertiesPanel.interactions.flowName")} columns={1}>
              <TextField
                aria-label={t("frontends.propertiesPanel.interactions.flowName")}
                data-flow-start-name=""
                value={flowStart.name ?? ""}
                placeholder={t("frontends.propertiesPanel.interactions.flowNamePlaceholder")}
                onChange={(event) => renameFlowStart(event.target.value)}
                className="h-7.5 text-sm"
              />
            </PropertyRow>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        {interactions.length === 0 ? (
          <InlineNotice>{t("frontends.propertiesPanel.interactions.empty")}</InlineNotice>
        ) : null}

        {interactions.map((interaction, idx) => {
          const needsFrameTarget = interaction.action === "navigate" || interaction.action === "open-overlay";
          const needsNodeTarget = interaction.action === "scroll-to" || interaction.action === "swap-variant";
          const targetOptions = needsFrameTarget ? frameOptions : nodeOptions;
          const variantEntries = Object.entries(interaction.variantProps ?? {});
          const firstPropKey = variantEntries[0]?.[0] ?? "";
          const firstPropValue = variantEntries[0]?.[1] ?? "";

          return (
            <div
              key={interaction.id}
              data-interaction-row={interaction.id}
              className="flex flex-col gap-2 rounded-md border border-line bg-surface p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted">#{idx + 1}</span>
                <IconButton
                  size="xs"
                  data-remove-interaction={interaction.id}
                  aria-label={t("frontends.propertiesPanel.interactions.remove")}
                  onClick={() => removeInteraction(interaction.id)}
                >
                  <Trash2 aria-hidden="true" />
                </IconButton>
              </div>

              <PropertyRow title={t("frontends.propertiesPanel.interactions.trigger")} columns={1}>
                <Select
                  aria-label={t("frontends.propertiesPanel.interactions.trigger")}
                  value={interaction.trigger}
                  items={triggerOptions}
                  options={triggerOptions}
                  onValueChange={(next) => {
                    if (!next) return;
                    const trigger = next as InteractionTrigger;
                    patchInteraction(interaction.id, { trigger, ...(trigger === "key" ? { key: interaction.key ?? "Enter" } : {}) });
                  }}
                  className="h-7.5 text-sm"
                  boxProps={{ "data-interaction-trigger": interaction.id }}
                />
              </PropertyRow>

              {interaction.trigger === "key" ? (
                <PropertyRow title={t("frontends.propertiesPanel.interactions.key")} columns={1}>
                  <TextField
                    aria-label={t("frontends.propertiesPanel.interactions.key")}
                    data-interaction-key={interaction.id}
                    value={interaction.key ?? ""}
                    placeholder={t("frontends.propertiesPanel.interactions.keyPlaceholder")}
                    onChange={(event) => patchInteraction(interaction.id, { key: event.target.value || "Enter" })}
                    className="h-7.5 text-sm"
                  />
                </PropertyRow>
              ) : null}

              <PropertyRow title={t("frontends.propertiesPanel.interactions.action")} columns={1}>
                <Select
                  aria-label={t("frontends.propertiesPanel.interactions.action")}
                  value={interaction.action}
                  items={actionOptions}
                  options={actionOptions}
                  onValueChange={(next) => {
                    if (!next) return;
                    const action = next as InteractionAction;
                    const patch: Partial<Interaction> = { action };
                    if (action === "open-overlay") {
                      patch.overlayPosition = interaction.overlayPosition ?? "center";
                      patch.closeOnOutsideClick = interaction.closeOnOutsideClick ?? true;
                    }
                    if (action === "swap-variant" && !interaction.variantProps) {
                      patch.variantProps = { state: "active" };
                    }
                    patchInteraction(interaction.id, patch);
                  }}
                  className="h-7.5 text-sm"
                  boxProps={{ "data-interaction-action": interaction.id }}
                />
              </PropertyRow>

              {needsFrameTarget || needsNodeTarget ? (
                <PropertyRow title={t("frontends.propertiesPanel.interactions.target")} columns={1}>
                  <Select
                    aria-label={t("frontends.propertiesPanel.interactions.target")}
                    value={interaction.targetId ?? null}
                    placeholder={t("frontends.propertiesPanel.interactions.targetPlaceholder")}
                    items={targetOptions}
                    options={targetOptions}
                    onValueChange={(next) => patchInteraction(interaction.id, { targetId: next ?? undefined })}
                    className="h-7.5 text-sm"
                    boxProps={{ "data-interaction-target": interaction.id }}
                  />
                </PropertyRow>
              ) : null}

              {interaction.action === "open-overlay" ? (
                <>
                  <PropertyRow title={t("frontends.propertiesPanel.interactions.overlayPosition")} columns={1}>
                    <Select
                      aria-label={t("frontends.propertiesPanel.interactions.overlayPosition")}
                      value={interaction.overlayPosition ?? "center"}
                      items={positionOptions}
                      options={positionOptions}
                      onValueChange={(next) => {
                        if (next) patchInteraction(interaction.id, { overlayPosition: next as OverlayPosition });
                      }}
                      className="h-7.5 text-sm"
                    />
                  </PropertyRow>
                  <Switch
                    checked={interaction.closeOnOutsideClick ?? true}
                    onCheckedChange={(checked) => patchInteraction(interaction.id, { closeOnOutsideClick: checked })}
                    label={t("frontends.propertiesPanel.interactions.closeOnOutsideClick")}
                    labelClassName="text-xs"
                  />
                </>
              ) : null}

              {interaction.action === "swap-variant" ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <TextField
                    aria-label={t("frontends.propertiesPanel.interactions.variantProp")}
                    value={firstPropKey}
                    placeholder="state"
                    onChange={(event) => {
                      const key = event.target.value.trim();
                      if (key) patchInteraction(interaction.id, { variantProps: { [key]: firstPropValue || "on" } });
                    }}
                    className="h-7.5 text-xs"
                  />
                  <TextField
                    aria-label={t("frontends.propertiesPanel.interactions.variantValue")}
                    value={firstPropValue}
                    placeholder="on"
                    onChange={(event) => {
                      const key = firstPropKey || "state";
                      patchInteraction(interaction.id, { variantProps: { [key]: event.target.value } });
                    }}
                    className="h-7.5 text-xs"
                  />
                </div>
              ) : null}

              {interaction.action === "navigate" || interaction.action === "open-overlay" ? (
                <>
                  <PropertyRow title={t("frontends.propertiesPanel.interactions.transition")} columns={1}>
                    <Select
                      aria-label={t("frontends.propertiesPanel.interactions.transition")}
                      value={interaction.transition?.kind ?? "instant"}
                      items={transitionOptions}
                      options={transitionOptions}
                      onValueChange={(next) => {
                        if (!next) return;
                        const kind = next as FlowTransitionKind;
                        patchInteraction(interaction.id, {
                          transition:
                            kind === "instant"
                              ? { kind: "instant" }
                              : {
                                  kind,
                                  durationMs: interaction.transition?.durationMs ?? 300,
                                  easing: interaction.transition?.easing ?? "ease-out",
                                },
                        });
                      }}
                      className="h-7.5 text-sm"
                      boxProps={{ "data-interaction-transition": interaction.id }}
                    />
                  </PropertyRow>
                  {(interaction.transition?.kind ?? "instant") !== "instant" ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      <PropertyRow title={t("frontends.propertiesPanel.interactions.transitionDuration")} columns={1}>
                        <TextField
                          type="number"
                          min={0}
                          max={5000}
                          step={20}
                          aria-label={t("frontends.propertiesPanel.interactions.transitionDuration")}
                          data-interaction-duration={interaction.id}
                          value={String(interaction.transition?.durationMs ?? 300)}
                          onChange={(event) => {
                            const parsed = Number(event.target.value);
                            if (!Number.isFinite(parsed)) return;
                            const durationMs = Math.min(5000, Math.max(0, Math.round(parsed)));
                            patchInteraction(interaction.id, {
                              transition: {
                                kind: interaction.transition?.kind ?? "dissolve",
                                durationMs,
                                easing: interaction.transition?.easing ?? "ease-out",
                              },
                            });
                          }}
                          className="h-7.5 text-xs"
                        />
                      </PropertyRow>
                      <PropertyRow title={t("frontends.propertiesPanel.interactions.transitionEasing")} columns={1}>
                        <Select
                          aria-label={t("frontends.propertiesPanel.interactions.transitionEasing")}
                          value={interaction.transition?.easing ?? "ease-out"}
                          items={easingOptions}
                          options={easingOptions}
                          onValueChange={(next) => {
                            if (!next) return;
                            patchInteraction(interaction.id, {
                              transition: {
                                kind: interaction.transition?.kind ?? "dissolve",
                                durationMs: interaction.transition?.durationMs ?? 300,
                                easing: next as AnimationEasing,
                              },
                            });
                          }}
                          className="h-7.5 text-xs"
                          boxProps={{ "data-interaction-easing": interaction.id }}
                        />
                      </PropertyRow>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          );
        })}

        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-add-interaction=""
          onClick={addInteraction}
          className="w-full justify-center"
        >
          <Plus aria-hidden="true" className="size-3.5" />
          {t("frontends.propertiesPanel.interactions.add")}
        </Button>
      </div>
    </PanelSection>
  );
}
