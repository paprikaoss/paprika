import {
  ANIMATION_EASINGS,
  captureNodeKeyframe,
  findAnimatedFrameForNode,
  removeTrackKeyframe,
  upsertTrackKeyframe,
  type AnimationEasing,
  type Document,
  type FrameAnimation,
  type Node,
  type Op,
} from "@paprika/core";
import { Clapperboard, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { Select, type SelectOption } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { PanelSection } from "../panel-section";
import type { ApplyResult } from "../types";

export type AnimationSectionProps = {
  doc: Document;
  node: Exclude<Node, { type: "page" | "connector" | "sprite_layer" }>;
  onApply: (ops: Op[], label: string) => ApplyResult;
  onOpenTimeline?: (frameId: string) => void;
  getAnimationTimeMs?: () => number;
};

export function AnimationSection({ doc, node, onApply, onOpenTimeline, getAnimationTimeMs }: AnimationSectionProps) {
  const { t } = useTranslation();
  const rootFrame = findAnimatedFrameForNode(doc, node.id);
  if (!rootFrame) return null;

  const isRootFrame = rootFrame.id === node.id;
  const animation = rootFrame.animation;
  const track = animation?.tracks.find((item) => item.nodeId === node.id);

  const easingOptions: SelectOption[] = ANIMATION_EASINGS.map((value) => ({
    value,
    label: t(`frontends.propertiesPanel.animation.easings.${value}`),
  }));

  const commitAnimation = (next: FrameAnimation | null) => {
    void onApply([{ op: "update", id: rootFrame.id, props: { animation: next } }], t("frontends.propertiesPanel.ops.animation"));
  };

  const toggleEnabled = (checked: boolean) => {
    commitAnimation(checked ? { durationMs: 1200, loop: false, tracks: [] } : null);
  };

  const updateDuration = (raw: string) => {
    if (!animation) return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const durationMs = Math.min(60_000, Math.max(100, Math.round(parsed)));
    commitAnimation({ ...animation, durationMs });
  };

  const toggleLoop = (checked: boolean) => {
    if (!animation) return;
    commitAnimation({ ...animation, loop: checked });
  };

  const captureKeyframe = () => {
    const base: FrameAnimation = animation ?? { durationMs: 1200, loop: false, tracks: [] };
    const existingKfs = base.tracks.find((item) => item.nodeId === node.id)?.keyframes ?? [];
    const requested = getAnimationTimeMs ? getAnimationTimeMs() : 0;
    let atMs = Math.min(base.durationMs, Math.max(0, Math.round(requested)));
    if (getAnimationTimeMs === undefined && existingKfs.some((k) => Math.abs(k.atMs - atMs) <= 1)) {
      const last = existingKfs[existingKfs.length - 1]?.atMs ?? 0;
      atMs = Math.min(base.durationMs, last + 400);
    }
    const kf = captureNodeKeyframe(doc, node.id, atMs, "ease-out");
    if (!kf) return;
    commitAnimation(upsertTrackKeyframe(base, node.id, kf));
  };

  const updateKeyframeEasing = (atMs: number, easing: AnimationEasing) => {
    if (!animation || !track) return;
    const nextTracks = animation.tracks.map((item) => {
      if (item.id !== track.id) return item;
      return {
        ...item,
        keyframes: item.keyframes.map((k) => (Math.abs(k.atMs - atMs) <= 1 ? { ...k, easing } : k)),
      };
    });
    commitAnimation({ ...animation, tracks: nextTracks });
  };

  const deleteKeyframe = (atMs: number) => {
    if (!animation || !track) return;
    commitAnimation(removeTrackKeyframe(animation, track.id, atMs));
  };

  return (
    <PanelSection
      id="animation"
      title={t("frontends.propertiesPanel.animation.title")}
      defaultOpen={Boolean(animation && (isRootFrame || track))}
    >
      {isRootFrame ? (
        <div className="flex flex-col gap-2">
          <Switch
            data-animation-toggle=""
            checked={Boolean(animation)}
            onCheckedChange={toggleEnabled}
            label={t("frontends.propertiesPanel.animation.enable")}
            labelClassName="text-sm"
          />
          {!animation ? <InlineNotice>{t("frontends.propertiesPanel.animation.empty")}</InlineNotice> : null}
          {animation ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <PropertyRow title={t("frontends.propertiesPanel.animation.duration")} columns={1}>
                  <TextField
                    type="number"
                    min={100}
                    max={60000}
                    step={100}
                    aria-label={t("frontends.propertiesPanel.animation.duration")}
                    data-animation-duration=""
                    value={String(animation.durationMs)}
                    onChange={(event) => updateDuration(event.target.value)}
                    className="h-7.5 text-sm"
                  />
                </PropertyRow>
                <div className="flex items-end pb-1">
                  <Switch
                    data-animation-loop=""
                    checked={Boolean(animation.loop)}
                    onCheckedChange={toggleLoop}
                    label={t("frontends.propertiesPanel.animation.loop")}
                    labelClassName="text-xs"
                  />
                </div>
              </div>
              {onOpenTimeline ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-open-timeline=""
                  onClick={() => onOpenTimeline(rootFrame.id)}
                  className="w-full justify-center"
                >
                  <Clapperboard aria-hidden="true" className="size-3.5" />
                  {t("frontends.propertiesPanel.animation.openTimeline")}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {animation || !isRootFrame ? (
        <div className="flex flex-col gap-2">
          {!isRootFrame && !animation ? (
            <InlineNotice>{t("frontends.propertiesPanel.animation.empty")}</InlineNotice>
          ) : null}

          {animation && (!track || track.keyframes.length === 0) ? (
            <InlineNotice>{t("frontends.propertiesPanel.animation.emptyTrack")}</InlineNotice>
          ) : null}

          {track && track.keyframes.length > 0 ? (
            <div className="flex flex-col gap-1.5" data-animation-keyframes="">
              {track.keyframes.map((kf) => (
                <div
                  key={kf.atMs}
                  data-animation-keyframe={String(kf.atMs)}
                  className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1.5"
                >
                  <span className="min-w-[52px] font-mono text-xs text-fg">
                    {t("frontends.propertiesPanel.animation.atMs", { ms: Math.round(kf.atMs) })}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Select
                      aria-label={t("frontends.propertiesPanel.animation.easing")}
                      value={kf.easing ?? "ease-out"}
                      items={easingOptions}
                      options={easingOptions}
                      onValueChange={(next) => {
                        if (next) updateKeyframeEasing(kf.atMs, next as AnimationEasing);
                      }}
                      className="h-7 text-xs"
                    />
                  </div>
                  <IconButton
                    size="xs"
                    data-remove-keyframe={String(kf.atMs)}
                    aria-label={t("frontends.propertiesPanel.animation.removeKeyframe", { ms: Math.round(kf.atMs) })}
                    onClick={() => deleteKeyframe(kf.atMs)}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-capture-keyframe=""
              onClick={captureKeyframe}
              className="flex-1 justify-center"
            >
              <Plus aria-hidden="true" className="size-3.5" />
              {t("frontends.propertiesPanel.animation.capture")}
            </Button>
            {!isRootFrame && onOpenTimeline && animation ? (
              <IconButton
                size="sm"
                data-open-timeline=""
                aria-label={t("frontends.propertiesPanel.animation.openTimeline")}
                onClick={() => onOpenTimeline(rootFrame.id)}
              >
                <Clapperboard aria-hidden="true" />
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </PanelSection>
  );
}
