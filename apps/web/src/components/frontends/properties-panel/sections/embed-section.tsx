import type { EmbedKind, EmbedNode } from "@paprika/core";
import { useRef, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceField } from "../fields/choice-field";
import { CommitTextField } from "../fields/commit-text-field";
import { PanelSection } from "../panel-section";
import type { SetProps } from "../types";

export type EmbedSectionProps = {
  node: EmbedNode;
  set: SetProps;
};

const EMBED_KINDS: readonly EmbedKind[] = ["video", "lottie", "rive"];
const SPEED_OPTIONS = ["0.5", "1", "1.5", "2"] as const;

const ACCEPT_BY_KIND: Record<EmbedKind, string> = {
  video: "video/mp4,video/webm,video/ogg,.mp4,.webm,.ogv",
  lottie: "application/json,.json",
  rive: ".riv,application/octet-stream",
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
  const label = t("frontends.propertiesPanel.ops.embed");
  const inlineSrc = node.src.startsWith("data:");
  const inlinePoster = Boolean(node.poster?.startsWith("data:"));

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
      <div className="grid grid-cols-3 gap-1" role="group" aria-label={t("frontends.propertiesPanel.embed.kind")}>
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

      <CommitTextField
        label={t("frontends.propertiesPanel.embed.accessibleTitle")}
        placeholder={t("frontends.propertiesPanel.embed.accessibleTitleHint")}
        value={node.title}
        onCommit={(title) => set({ title }, label)}
      />
    </PanelSection>
  );
}
