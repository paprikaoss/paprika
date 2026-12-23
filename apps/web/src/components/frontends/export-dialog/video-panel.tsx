import { planFrameAnimationVideo, VIDEO_MAX_FRAMES, VIDEO_MAX_SIDE } from "@paprika/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { videoExtension, videoFileName } from "./download";
import type { ExportVideoFormat, ExportVideoFrame } from "./types";

export const videoFormats: readonly ExportVideoFormat[] = ["mp4", "webm", "gif", "animated-webp"];
export const videoFpsOptions: readonly number[] = [12, 15, 24, 30, 60];
export const videoScaleOptions: readonly number[] = [0.5, 1, 1.5, 2];

export type VideoState = {
  frameId: string;
  format: ExportVideoFormat;
  fps: number;
  scale: number;
  loop: boolean;
};

export type VideoPanelProps = {
  frames: readonly ExportVideoFrame[];
  state: VideoState;
  onChange: (patch: Partial<VideoState>) => void;
  onExport: () => Promise<void> | void;
};

function computeVideoDimensions(frame: ExportVideoFrame, scale: number, format: ExportVideoFormat) {
  const maxAllowed = frame.width > 0 && frame.height > 0
    ? Math.min(VIDEO_MAX_SIDE / frame.width, VIDEO_MAX_SIDE / frame.height)
    : scale;
  const effectiveScale = maxAllowed > 0 && scale > maxAllowed ? Math.max(0.25, maxAllowed) : scale;
  let width = Math.max(1, Math.round(frame.width * effectiveScale));
  let height = Math.max(1, Math.round(frame.height * effectiveScale));
  if (format === "mp4" || format === "webm") {
    if (width % 2 !== 0) width += 1;
    if (height % 2 !== 0) height += 1;
  }
  return { width, height };
}

export function VideoPanel({ frames, state, onChange, onExport }: VideoPanelProps) {
  const { t, i18n } = useTranslation();
  const [exporting, setExporting] = useState(false);

  const frame = frames.find((item) => item.id === state.frameId) ?? frames[0];
  if (!frame) {
    return (
      <p className="rounded-lg border border-line bg-surface p-3 text-xs leading-[1.5] text-muted" role="status">
        {t("frontends.exportDialog.video.empty")}
      </p>
    );
  }

  const secondsFormatter = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const plan = planFrameAnimationVideo({ durationMs: frame.durationMs, loop: frame.loop, tracks: [] }, state.fps, state.loop);
  const dims = computeVideoDimensions(frame, state.scale, state.format);
  const outputName = videoFileName(frame.name, state.format);
  const ext = `.${videoExtension(state.format)}`;

  const frameOptions = frames.map((item) => ({
    value: item.id,
    label: t("frontends.exportDialog.video.frameOption", {
      name: item.name,
      seconds: secondsFormatter.format(item.durationMs / 1000),
      tracks: item.trackCount,
    }),
  }));

  const scaleOptions = videoScaleOptions.map((scale) => {
    const d = computeVideoDimensions(frame, scale, state.format);
    return {
      value: String(scale),
      label: `${scale}× (${d.width}×${d.height})`,
    };
  });

  const handleExport = async () => {
    if (exporting || plan.exceedsCap) return;
    setExporting(true);
    try {
      await onExport();
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3" data-video-export-panel="">
      <Select
        label={t("frontends.exportDialog.video.frame")}
        options={frameOptions}
        value={frame.id}
        onValueChange={(next) => {
          if (!next) return;
          const picked = frames.find((item) => item.id === next);
          onChange({ frameId: next, ...(picked ? { loop: picked.loop } : {}) });
        }}
      />

      <div className="flex flex-col gap-1.5">
        <span className="text-xs leading-[1.4] font-semibold text-muted">{t("frontends.exportDialog.video.format")}</span>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={t("frontends.exportDialog.video.format")}>
          {videoFormats.map((fmt) => {
            const active = state.format === fmt;
            return (
              <button
                key={fmt}
                type="button"
                aria-pressed={active}
                data-video-format={fmt}
                onClick={() => onChange({ format: fmt })}
                className={cn(
                  "h-8 rounded-md border px-2.5 text-xs font-semibold transition-colors",
                  active
                    ? "border-accent bg-fg text-bg"
                    : "border-line bg-surface text-fg hover:bg-canvas",
                )}
              >
                {t(`frontends.exportDialog.video.formats.${fmt}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Select
          label={t("frontends.exportDialog.video.fps")}
          options={videoFpsOptions.map((fps) => ({ value: String(fps), label: t("frontends.exportDialog.video.fpsOption", { fps }) }))}
          value={String(state.fps)}
          onValueChange={(next) => next && onChange({ fps: Number(next) })}
        />
        <Select
          label={t("frontends.exportDialog.video.scale")}
          options={scaleOptions}
          value={String(state.scale)}
          onValueChange={(next) => next && onChange({ scale: Number(next) })}
        />
      </div>

      <Checkbox
        label={t("frontends.exportDialog.video.loop")}
        checked={state.loop}
        onCheckedChange={(next) => onChange({ loop: next === true })}
      />

      <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface px-3 py-2.5" role="status">
        <p className="text-xs font-semibold text-fg">
          {t("frontends.exportDialog.video.summary", {
            file: outputName,
            frames: plan.frameCount,
            seconds: secondsFormatter.format(plan.durationMs / 1000),
            fps: plan.fps,
            width: dims.width,
            height: dims.height,
          })}
        </p>
        {plan.exceedsCap ? (
          <p className="text-xs leading-[1.4] text-danger">
            {t("frontends.exportDialog.video.capWarning", { frames: plan.frameCount, max: VIDEO_MAX_FRAMES })}
          </p>
        ) : (
          <p className="text-xs leading-[1.4] text-muted">
            {t("frontends.exportDialog.video.note", { max: VIDEO_MAX_FRAMES })}
          </p>
        )}
      </div>

      <Button
        type="button"
        variant="primary"
        disabled={exporting || plan.exceedsCap}
        onClick={() => void handleExport()}
        data-video-export-submit=""
        className="w-full"
      >
        {exporting
          ? t("frontends.exportDialog.video.exporting")
          : t("frontends.exportDialog.video.exportAction", { extension: ext })}
      </Button>
    </div>
  );
}
