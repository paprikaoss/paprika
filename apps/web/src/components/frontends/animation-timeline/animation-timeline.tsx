import {
  captureNodeKeyframe,
  removeTrackKeyframe,
  upsertTrackKeyframe,
  type Document,
  type FrameAnimation,
  type FrameNode,
  type Op,
} from "@paprika/core";
import { Clapperboard, Film, Pause, Play, Plus, Repeat, SkipBack, Trash2, X } from "lucide-react";
import { useCallback, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";

export type TimelineSpeed = 0.5 | 1 | 2;

const SPEEDS: readonly TimelineSpeed[] = [0.5, 1, 2];

export type AnimationTimelineProps = {
  doc: Document;
  frame: FrameNode;
  selectedNodeId: string | null;
  timeMs: number;
  playing: boolean;
  speed: TimelineSpeed;
  reducedMotion?: boolean;
  toolbarAtBottom?: boolean;
  onTimeChange: (ms: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onSpeedChange: (speed: TimelineSpeed) => void;
  onSelectNode: (nodeId: string) => void;
  onApply: (ops: Op[], label: string) => void;
  onExportVideo?: () => void;
  onClose: () => void;
  className?: string;
};

export function AnimationTimeline({
  doc,
  frame,
  selectedNodeId,
  timeMs,
  playing,
  speed,
  reducedMotion = false,
  toolbarAtBottom = false,
  onTimeChange,
  onPlayingChange,
  onSpeedChange,
  onSelectNode,
  onApply,
  onExportVideo,
  onClose,
  className,
}: AnimationTimelineProps) {
  const { t } = useTranslation();
  const rulerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const animation: FrameAnimation = frame.animation ?? { durationMs: 1200, loop: false, tracks: [] };
  const durationMs = Math.max(100, animation.durationMs);
  const clampedTime = Math.min(durationMs, Math.max(0, Math.round(timeMs)));
  const pct = (clampedTime / durationMs) * 100;

  const commitAnimation = useCallback(
    (next: FrameAnimation) => {
      onApply([{ op: "update", id: frame.id, props: { animation: next } }], t("frontends.animationTimeline.ops.update"));
    },
    [frame.id, onApply, t],
  );

  const scrubFromClientX = useCallback(
    (clientX: number) => {
      const rect = rulerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      onTimeChange(Math.round(ratio * durationMs));
    },
    [durationMs, onTimeChange],
  );

  const onRulerPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (playing) onPlayingChange(false);
    scrubFromClientX(event.clientX);
  };

  const onRulerPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    scrubFromClientX(event.clientX);
  };

  const onRulerPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const onRulerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 200 : 50;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onTimeChange(Math.min(durationMs, clampedTime + step));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onTimeChange(Math.max(0, clampedTime - step));
    } else if (event.key === "Home") {
      event.preventDefault();
      onTimeChange(0);
    } else if (event.key === "End") {
      event.preventDefault();
      onTimeChange(durationMs);
    } else if (event.key === " ") {
      event.preventDefault();
      onPlayingChange(!playing);
    }
  };

  const toggleLoop = () => {
    commitAnimation({ ...animation, loop: !animation.loop });
  };

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(speed);
    const next = SPEEDS[(idx + 1) % SPEEDS.length] ?? 1;
    onSpeedChange(next);
  };

  const captureSelected = () => {
    const targetId = selectedNodeId && doc.nodes[selectedNodeId] ? selectedNodeId : frame.id;
    const kf = captureNodeKeyframe(doc, targetId, clampedTime, "ease-out");
    if (!kf) return;
    commitAnimation(upsertTrackKeyframe(animation, targetId, kf));
  };

  const deleteKf = (trackId: string, atMs: number) => {
    commitAnimation(removeTrackKeyframe(animation, trackId, atMs));
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <section
      aria-label={t("frontends.animationTimeline.region")}
      data-animation-timeline=""
      className={cn(
        "pointer-events-auto absolute inset-x-4 z-20 mx-auto flex max-w-[760px] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-dialog",
        toolbarAtBottom ? "bottom-16" : "bottom-4",
        className,
      )}
    >
      {/* Transport & header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Clapperboard aria-hidden="true" className="size-4 shrink-0 text-accent" />
          <span className="truncate text-sm font-semibold text-fg">
            {frame.name || frame.id}
          </span>
          <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-xs text-muted" data-timeline-clock="">
            {clampedTime} / {durationMs} ms
          </span>
        </div>

        <div className="flex items-center gap-1">
          <IconButton
            size="xs"
            data-timeline-rewind=""
            aria-label={t("frontends.animationTimeline.rewind")}
            onClick={() => {
              onPlayingChange(false);
              onTimeChange(0);
            }}
          >
            <SkipBack aria-hidden="true" />
          </IconButton>

          <IconButton
            size="xs"
            data-timeline-play=""
            aria-label={playing ? t("frontends.animationTimeline.pause") : t("frontends.animationTimeline.play")}
            aria-pressed={playing}
            onClick={() => onPlayingChange(!playing)}
          >
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </IconButton>

          <IconButton
            size="xs"
            data-timeline-loop=""
            aria-label={t("frontends.animationTimeline.loop")}
            aria-pressed={Boolean(animation.loop)}
            onClick={toggleLoop}
            className={animation.loop ? "text-accent" : undefined}
          >
            <Repeat aria-hidden="true" />
          </IconButton>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-timeline-speed=""
            aria-label={t("frontends.animationTimeline.speed")}
            onClick={cycleSpeed}
            className="h-7 px-2 font-mono text-xs"
          >
            {speed}×
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-timeline-capture=""
            onClick={captureSelected}
            className="h-7 gap-1 px-2.5 text-xs"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            {t("frontends.animationTimeline.capture")}
          </Button>

          {onExportVideo && animation.tracks.length > 0 ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-timeline-export-video=""
              onClick={onExportVideo}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <Film aria-hidden="true" className="size-3.5" />
              {t("frontends.animationTimeline.exportVideo")}
            </Button>
          ) : null}

          <IconButton
            size="xs"
            data-timeline-close=""
            aria-label={t("frontends.animationTimeline.close")}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {reducedMotion ? (
        <div className="border-b border-line bg-canvas px-3 py-1 text-xs text-muted" data-timeline-reduced-motion="">
          {t("frontends.animationTimeline.reducedMotionNote")}
        </div>
      ) : null}

      {/* Ruler + Playhead scrubber */}
      <div className="grid grid-cols-[164px_1fr] items-center border-b border-line bg-surface/60">
        <div className="border-e border-line px-3 py-1.5 text-xs font-medium text-muted">
          {t("frontends.animationTimeline.title")}
        </div>
        <div
          ref={rulerRef}
          role="slider"
          tabIndex={0}
          aria-label={t("frontends.animationTimeline.scrubber")}
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={clampedTime}
          data-timeline-scrubber=""
          onPointerDown={onRulerPointerDown}
          onPointerMove={onRulerPointerMove}
          onPointerUp={onRulerPointerUp}
          onKeyDown={onRulerKeyDown}
          className="relative h-7 cursor-ew-resize select-none px-2 outline-none focus-visible:ring-2 focus-visible:ring-select"
        >
          {ticks.map((fraction) => (
            <span
              key={fraction}
              style={{ insetInlineStart: `${fraction * 100}%` }}
              className="pointer-events-none absolute top-1.5 -translate-x-1/2 font-mono text-[10px] text-muted"
            >
              {Math.round(fraction * durationMs)}
            </span>
          ))}
          <div
            aria-hidden="true"
            style={{ insetInlineStart: `${pct}%` }}
            className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent"
          />
        </div>
      </div>

      {/* Tracks list */}
      <div className="max-h-44 overflow-y-auto bg-panel">
        {animation.tracks.length === 0 ? (
          <div className="flex items-center justify-between gap-3 px-3 py-3 text-xs text-muted">
            <span>{t("frontends.animationTimeline.tracksEmpty")}</span>
            <Button type="button" variant="secondary" size="sm" onClick={captureSelected}>
              <Plus aria-hidden="true" className="size-3.5" />
              {t("frontends.animationTimeline.captureFirst")}
            </Button>
          </div>
        ) : (
          animation.tracks.map((track) => {
            const target = doc.nodes[track.nodeId];
            const label = target?.name || track.nodeId;
            const isSelected = selectedNodeId === track.nodeId;
            return (
              <div
                key={track.id}
                data-timeline-track={track.nodeId}
                className={cn(
                  "grid grid-cols-[164px_1fr] items-center border-b border-line/60 last:border-b-0",
                  isSelected && "bg-select/10",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectNode(track.nodeId)}
                  aria-label={t("frontends.animationTimeline.selectLayer", { name: label })}
                  className="truncate border-e border-line px-3 py-2 text-start text-xs font-medium text-fg hover:bg-surface"
                >
                  {label}
                </button>
                <div className="relative flex h-8 items-center px-2">
                  <div
                    aria-hidden="true"
                    style={{ insetInlineStart: `${pct}%` }}
                    className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-accent/50"
                  />
                  {track.keyframes.map((kf) => {
                    const kfPct = Math.min(100, Math.max(0, (kf.atMs / durationMs) * 100));
                    const active = Math.abs(kf.atMs - clampedTime) <= 8;
                    return (
                      <div
                        key={kf.atMs}
                        style={{ insetInlineStart: `${kfPct}%` }}
                        className="group absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center"
                      >
                        <button
                          type="button"
                          data-timeline-keyframe={`${track.nodeId}:${kf.atMs}`}
                          aria-label={t("frontends.animationTimeline.jumpKeyframe", { ms: Math.round(kf.atMs) })}
                          onClick={() => {
                            onPlayingChange(false);
                            onTimeChange(kf.atMs);
                            onSelectNode(track.nodeId);
                          }}
                          className={cn(
                            "size-2.5 rotate-45 border transition-transform hover:scale-125 focus-visible:outline-2 focus-visible:outline-select",
                            active ? "border-accent bg-accent" : "border-fg/70 bg-panel",
                          )}
                        />
                        <button
                          type="button"
                          aria-label={t("frontends.animationTimeline.removeKeyframe", { ms: Math.round(kf.atMs) })}
                          onClick={() => deleteKf(track.id, kf.atMs)}
                          className="ms-1 hidden rounded p-0.5 text-muted hover:text-danger group-hover:inline-flex group-focus-within:inline-flex"
                        >
                          <Trash2 aria-hidden="true" className="size-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
