import {
  spritePlaySequence,
  spriteRaster,
  type Document,
} from "@paprika/core";
import { Pause, Play, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/icon-button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { cn } from "@/lib/utils";
import { PIXEL_PREVIEW_SCALES, type PixelPreviewScale } from "./types";

export type PixelPreviewProps = {
  doc: Document;
  spriteId: string;
  tag: string | null;
  speed?: number;
  scale: PixelPreviewScale;
  onScaleChange: (scale: PixelPreviewScale) => void;
  onClose: () => void;
  className?: string;
};

const CHECKER_STYLE = {
  backgroundImage:
    "repeating-conic-gradient(var(--surface) 0% 25%, var(--bg) 0% 50%)",
  backgroundSize: "12px 12px",
} as const;

export function PixelPreview({
  doc,
  spriteId,
  tag,
  speed = 1,
  scale,
  onScaleChange,
  onClose,
  className,
}: PixelPreviewProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(true);
  const [step, setStep] = useState(0);

  const sprite = doc.nodes[spriteId];
  const sequence = useMemo(() => {
    if (sprite?.type !== "sprite") return null;
    try {
      return spritePlaySequence(doc, spriteId, tag ?? undefined);
    } catch {
      return spritePlaySequence(doc, spriteId);
    }
  }, [doc, sprite, spriteId, tag]);

  const totalSteps = sequence?.frames.length ?? 0;
  const clampedStep = totalSteps > 0 ? step % totalSteps : 0;
  const frameIndex = sequence?.frames[clampedStep] ?? 0;

  useEffect(() => {
    setStep(0);
  }, [spriteId, tag]);

  useEffect(() => {
    if (!playing || !sequence || sequence.frames.length <= 1) return;
    const ms =
      sprite?.type === "sprite"
        ? (sprite.frames[frameIndex]?.duration ?? 100)
        : 100;
    const delay = Math.max(10, Math.round(ms / Math.max(0.1, speed)));
    const timer = setTimeout(() => {
      setStep((s) => (s + 1) % sequence.frames.length);
    }, delay);
    return () => clearTimeout(timer);
  }, [playing, sequence, sprite, frameIndex, speed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || sprite?.type !== "sprite") return;
    const raster = spriteRaster(doc, spriteId, frameIndex);
    if (canvas.width !== raster.width || canvas.height !== raster.height) {
      canvas.width = raster.width;
      canvas.height = raster.height;
    }
    // Keep pixel upload in software so WebKitGTK does not promote a compositing layer over the stage.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, raster.width, raster.height);
    if (typeof ImageData !== "undefined") {
      ctx.putImageData(
        new ImageData(
          new Uint8ClampedArray(raster.data),
          raster.width,
          raster.height,
        ),
        0,
        0,
      );
    }
  }, [doc, sprite, spriteId, frameIndex]);

  if (sprite?.type !== "sprite" || !sequence) return null;

  const baseUnit = sprite.gridWidth <= 16 && sprite.gridHeight <= 16 ? 2 : 1;
  const displayWidth = sprite.gridWidth * scale * baseUnit;
  const displayHeight = sprite.gridHeight * scale * baseUnit;
  const effectiveFps =
    sequence.totalDurationMs > 0
      ? Math.round(
          ((sequence.frames.length * 1000 * speed) / sequence.totalDurationMs) *
            10,
        ) / 10
      : 0;
  const heading = sequence.tag
    ? sequence.tag.name
    : t("frontends.pixelEditor.preview.allFrames");

  return (
    <aside
      data-testid="pixel-preview"
      aria-label={t("frontends.pixelEditor.preview.title")}
      className={cn(
        "flex w-64 flex-col gap-2 rounded-lg border border-line bg-panel p-2.5 shadow-popover",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-fg">
          {heading}
        </span>
        <SegmentedControl
          size="sm"
          aria-label={t("frontends.pixelEditor.preview.scale")}
          value={String(scale)}
          onValueChange={(next) => {
            const parsed = Number(next) as PixelPreviewScale;
            if ((PIXEL_PREVIEW_SCALES as readonly number[]).includes(parsed)) {
              onScaleChange(parsed);
            }
          }}
        >
          {PIXEL_PREVIEW_SCALES.map((s) => (
            <SegmentedControlItem key={s} value={String(s)} className="px-1.5">
              {`${s}×`}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <IconButton
          size="xs"
          aria-label={t(
            playing
              ? "frontends.pixelEditor.preview.pause"
              : "frontends.pixelEditor.preview.play",
          )}
          disabled={totalSteps <= 1}
          onClick={() => setPlaying((p) => !p)}
        >
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </IconButton>
        <IconButton
          size="xs"
          aria-label={t("frontends.pixelEditor.preview.close")}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div
        className="flex min-h-32 max-h-52 items-center justify-center overflow-auto rounded-md border border-line p-2"
        style={CHECKER_STYLE}
      >
        <canvas
          ref={canvasRef}
          data-testid="pixel-preview-canvas"
          width={sprite.gridWidth}
          height={sprite.gridHeight}
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
            imageRendering: "pixelated",
          }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted tabular-nums">
        <span>
          {t("frontends.pixelEditor.preview.status", {
            step: clampedStep + 1,
            total: totalSteps,
            fps: effectiveFps,
          })}
        </span>
        <span className="font-semibold text-select-soft-ink">
          {t("frontends.pixelEditor.preview.live")}
        </span>
      </div>
    </aside>
  );
}
