import type { CodePropValue, EmbedKind, EmbedNode } from "@paprika/core";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconButton } from "@/components/ui/icon-button";
import { TextField } from "@/components/ui/text-field";
import { ChoiceField } from "../fields/choice-field";
import { CommitTextField } from "../fields/commit-text-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type EmbedSectionProps = {
  node: EmbedNode;
  set: SetProps;
};

const EMBED_KINDS: readonly EmbedKind[] = ["video", "lottie", "rive", "code"];
const SPEED_OPTIONS = ["0.5", "1", "1.5", "2"] as const;

const ACCEPT_BY_KIND: Record<EmbedKind, string> = {
  video: "video/mp4,video/webm,video/ogg,.mp4,.webm,.ogv",
  lottie: "application/json,.json",
  rive: ".riv,application/octet-stream",
  code: ".tsx,.jsx,.html,.htm",
};

function inferKindFromFile(file: File, fallback: EmbedKind): EmbedKind {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".json") || file.type.includes("json")) return "lottie";
  if (lower.endsWith(".riv") || file.type.includes("rive")) return "rive";
  if (lower.endsWith(".mp4") || lower.endsWith(".webm") || lower.endsWith(".ogv") || file.type.startsWith("video/")) return "video";
  return fallback;
}

export function EmbedSection({ node, set }: EmbedSectionProps) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropType, setNewPropType] = useState<"string" | "number" | "boolean">("string");
  const [newPropVal, setNewPropVal] = useState("");
  const label = t("frontends.propertiesPanel.ops.embed");
  const inlineSrc = node.src.startsWith("data:");
  const inlinePoster = Boolean(node.poster?.startsWith("data:"));
  const isCode = node.kind === "code";
  const codeProps = node.props ?? {};

  const updateCodeProp = (key: string, value: CodePropValue) => {
    set({ props: { ...codeProps, [key]: value } }, label);
  };

  const removeCodeProp = (key: string) => {
    const next = { ...codeProps };
    delete next[key];
    set({ props: Object.keys(next).length > 0 ? next : null }, label);
  };

  const addCodeProp = () => {
    const k = newPropKey.trim();
    if (!k) return;
    let parsed: CodePropValue = newPropVal;
    if (newPropType === "boolean") parsed = newPropVal.trim().toLowerCase() === "true";
    else if (newPropType === "number") parsed = Number.isFinite(Number(newPropVal)) ? Number(newPropVal) : 0;
    set({ props: { ...codeProps, [k]: parsed } }, label);
    setNewPropKey("");
    setNewPropVal("");
  };

  const onFilePick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || file.size > 3_500_000) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      let uri = reader.result;
      const detectedKind = inferKindFromFile(file, node.kind);
      if (detectedKind === "rive" && !uri.startsWith("data:application/octet-stream") && !uri.startsWith("data:application/x-rive")) {
        const comma = uri.indexOf(",");
        if (comma > 0) uri = `data:application/octet-stream;base64,${uri.slice(comma + 1)}`;
      } else if (detectedKind === "lottie" && !uri.startsWith("data:application/json")) {
        const comma = uri.indexOf(",");
        if (comma > 0) uri = `data:application/json;base64,${uri.slice(comma + 1)}`;
      }
      set({ kind: detectedKind, src: uri }, label);
    };
    reader.readAsDataURL(file);
  };

  return (
    <PanelSection id="embed" title={t("frontends.propertiesPanel.embed.title")} defaultOpen>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label={t("frontends.propertiesPanel.embed.kind")}>
        {EMBED_KINDS.map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            variant={node.kind === kind ? "primary" : "secondary"}
            aria-pressed={node.kind === kind}
            data-embed-kind={kind}
            onClick={() => set({ kind }, label)}
            className="h-7 px-2 text-xs"
          >
            {t(`frontends.propertiesPanel.embed.kinds.${kind}`)}
          </Button>
        ))}
      </div>

      <div className="flex items-end gap-1.5">
        <div className="min-w-0 flex-1">
          <CommitTextField
            label={t("frontends.propertiesPanel.embed.source")}
            placeholder={t("frontends.propertiesPanel.embed.sourceHint")}
            value={inlineSrc ? t("frontends.propertiesPanel.embed.inline") : node.src}
            disabled={inlineSrc}
            onCommit={(src) => src.trim() && set({ src: src.trim() }, label)}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => fileRef.current?.click()}
          className="h-8 shrink-0 px-2.5 text-xs"
        >
          {t("frontends.propertiesPanel.embed.upload")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT_BY_KIND[node.kind]}
          aria-label={t("frontends.propertiesPanel.embed.upload")}
          onChange={onFilePick}
          className="hidden"
        />
      </div>

      {isCode ? (
        <div className="flex flex-col gap-2">
          <CommitTextField
            label={t("frontends.propertiesPanel.embed.component")}
            placeholder="Button"
            value={node.component ?? ""}
            onCommit={(component) => set({ component: component.trim() || null }, label)}
          />
          <CommitTextField
            label={t("frontends.propertiesPanel.embed.modulePath")}
            placeholder="src/components/Button.tsx"
            value={node.modulePath ?? ""}
            onCommit={(modulePath) => set({ modulePath: modulePath.trim() || null }, label)}
          />
          <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface p-2">
            <span className="text-xs font-semibold text-fg">{t("frontends.propertiesPanel.embed.codeProps")}</span>
            {Object.entries(codeProps).map(([k, v]) => (
              <div key={k} className="flex items-center gap-1.5">
                <span className="w-20 shrink-0 truncate font-mono text-xs text-muted" title={k}>
                  {k}
                </span>
                <div className="min-w-0 flex-1">
                  {typeof v === "boolean" ? (
                    <Checkbox
                      label={v ? "true" : "false"}
                      checked={v}
                      onCheckedChange={(checked) => updateCodeProp(k, checked === true)}
                    />
                  ) : (
                    <CommitTextField
                      label={k}
                      value={v === null ? "" : String(v)}
                      onCommit={(next) => {
                        if (typeof v === "number" && next.trim() !== "" && Number.isFinite(Number(next))) {
                          updateCodeProp(k, Number(next));
                        } else {
                          updateCodeProp(k, next);
                        }
                      }}
                    />
                  )}
                </div>
                <IconButton size="sm" aria-label={t("frontends.propertiesPanel.embed.removeProp", { name: k })} onClick={() => removeCodeProp(k)}>
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </IconButton>
              </div>
            ))}
            <div className="flex items-end gap-1 pt-1">
              <TextField
                fieldClassName="min-w-0 flex-1"
                aria-label={t("frontends.propertiesPanel.embed.propName")}
                placeholder={t("frontends.propertiesPanel.embed.propName")}
                value={newPropKey}
                onChange={(e) => setNewPropKey(e.target.value)}
              />
              <TextField
                fieldClassName="min-w-0 flex-1"
                aria-label={t("frontends.propertiesPanel.embed.propValue")}
                placeholder={t("frontends.propertiesPanel.embed.propValue")}
                value={newPropVal}
                onChange={(e) => setNewPropVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addCodeProp();
                }}
              />
              <ChoiceField
                label={t("frontends.propertiesPanel.embed.propType")}
                value={newPropType}
                options={[
                  { value: "string", label: "str" },
                  { value: "number", label: "num" },
                  { value: "boolean", label: "bool" },
                ]}
                onValueChange={(next) => (next === "string" || next === "number" || next === "boolean") && setNewPropType(next)}
              />
              <IconButton size="sm" aria-label={t("frontends.propertiesPanel.embed.addProp")} disabled={!newPropKey.trim()} onClick={addCodeProp}>
                <Plus aria-hidden="true" className="size-3.5" />
              </IconButton>
            </div>
          </div>
        </div>
      ) : null}

      {!isCode ? (
        <>
          <CommitTextField
            label={t("frontends.propertiesPanel.embed.poster")}
            placeholder={t("frontends.propertiesPanel.embed.posterHint")}
            value={inlinePoster ? t("frontends.propertiesPanel.embed.inlinePoster") : (node.poster ?? "")}
            disabled={inlinePoster}
            onCommit={(poster) => set({ poster: poster.trim() || null }, label)}
          />

          <div className="grid grid-cols-2 gap-2">
            <ChoiceField
              label={t("frontends.propertiesPanel.embed.fit")}
              value={node.fit}
              options={[
                { value: "cover", label: t("frontends.propertiesPanel.embed.fits.cover") },
                { value: "contain", label: t("frontends.propertiesPanel.embed.fits.contain") },
                { value: "fill", label: t("frontends.propertiesPanel.embed.fits.fill") },
              ]}
              onValueChange={(fit) => set({ fit }, label)}
            />
            <ChoiceField
              label={t("frontends.propertiesPanel.embed.speed")}
              value={SPEED_OPTIONS.includes(String(node.speed) as (typeof SPEED_OPTIONS)[number]) ? String(node.speed) : "1"}
              options={SPEED_OPTIONS.map((v) => ({ value: v, label: `${v}×` }))}
              onValueChange={(v) => set({ speed: Number(v) }, label)}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Checkbox
              label={t("frontends.propertiesPanel.embed.autoplay")}
              checked={node.autoplay}
              onCheckedChange={(checked) => set({ autoplay: checked === true }, label)}
            />
            <Checkbox
              label={t("frontends.propertiesPanel.embed.loop")}
              checked={node.loop}
              onCheckedChange={(checked) => set({ loop: checked === true }, label)}
            />
            {node.kind === "video" ? (
              <>
                <Checkbox
                  label={t("frontends.propertiesPanel.embed.muted")}
                  checked={node.muted}
                  onCheckedChange={(checked) => set({ muted: checked === true }, label)}
                />
                <Checkbox
                  label={t("frontends.propertiesPanel.embed.controls")}
                  checked={node.controls}
                  onCheckedChange={(checked) => set({ controls: checked === true }, label)}
                />
              </>
            ) : null}
          </div>

          {node.kind === "rive" ? (
            <div className="grid grid-cols-2 gap-2">
              <CommitTextField
                label={t("frontends.propertiesPanel.embed.artboard")}
                placeholder="Hero"
                value={node.artboard ?? ""}
                onCommit={(artboard) => set({ artboard: artboard.trim() || null }, label)}
              />
              <CommitTextField
                label={t("frontends.propertiesPanel.embed.stateMachine")}
                placeholder="State Machine 1"
                value={node.stateMachine ?? ""}
                onCommit={(stateMachine) => set({ stateMachine: stateMachine.trim() || null }, label)}
              />
            </div>
          ) : null}
        </>
      ) : null}

      <CommitTextField
        label={t("frontends.propertiesPanel.embed.accessibleTitle")}
        placeholder={t("frontends.propertiesPanel.embed.accessibleTitleHint")}
        value={node.title}
        onCommit={(title) => set({ title }, label)}
      />
    </PanelSection>
  );
}
