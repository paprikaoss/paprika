import { collectPageRootFrames, findAnimatedFrameForNode, sampleFrameAnimation, type FrameNode, type Op } from "@paprika/core";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolvePageId } from "@/adapters/pages";
import { AnimationTimeline, type TimelineSpeed } from "@/components/frontends/animation-timeline";
import type { PreviewPatch } from "@/components/frontends/canvas";
import { useLive } from "@/data/live";
import { useEditor, useEditorActions } from "../editor-store";
import { useApplyOps } from "../use-apply";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const AnimationTimelineBody = memo(function AnimationTimelineBody() {
  const doc = useLive((s) => s.doc);
  const pageChoice = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const requestedFrameId = useEditor((s) => s.timelineFrameId);
  const timeMs = useEditor((s) => s.animationTimeMs);
  const toolbarAtBottom = useEditor((s) => s.toolbarDock === "bottom");
  const { select, closeTimeline, setAnimationTime, setAnimationPreview } = useEditorActions();
  const apply = useApplyOps();

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<TimelineSpeed>(1);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const pageId = useMemo(() => resolvePageId(doc, pageChoice), [doc, pageChoice]);
  const selectedId = selection[selection.length - 1] ?? null;

  const targetFrame: FrameNode | null = useMemo(() => {
    if (!doc) return null;
    if (selectedId) {
      const fromSelection = findAnimatedFrameForNode(doc, selectedId);
      if (fromSelection) return fromSelection;
    }
    if (requestedFrameId) {
      const explicit = doc.nodes[requestedFrameId];
      if (explicit?.type === "frame") return explicit;
    }
    const frames = collectPageRootFrames(doc, pageId);
    const animated = frames.find((f) => Boolean(f.animation));
    return animated ?? frames[0] ?? null;
  }, [doc, selectedId, requestedFrameId, pageId]);

  const timeRef = useRef(timeMs);
  timeRef.current = timeMs;

  const pushSample = useCallback(
    (ms: number) => {
      if (!doc || !targetFrame?.animation || targetFrame.animation.tracks.length === 0) {
        setAnimationPreview(null);
        return;
      }
      const sampled = sampleFrameAnimation(doc, targetFrame.id, ms);
      const keys = Object.keys(sampled);
      if (keys.length === 0) {
        setAnimationPreview(null);
        return;
      }
      const patches: Record<string, PreviewPatch> = {};
      for (const id of keys) patches[id] = sampled[id]!;
      setAnimationPreview(patches);
    },
    [doc, targetFrame, setAnimationPreview],
  );

  // Clean up ephemeral preview patches when closing/unmounting
  useEffect(() => () => setAnimationPreview(null), [setAnimationPreview]);

  // Playback loop via requestAnimationFrame (respects prefers-reduced-motion)
  useEffect(() => {
    if (!playing || !doc || !targetFrame?.animation) return;
    const anim = targetFrame.animation;
    const duration = Math.max(100, anim.durationMs);

    if (reducedMotion) {
      // Under reduced motion, jump cleanly to the final state without continuous animation.
      setAnimationTime(duration);
      pushSample(duration);
      setPlaying(false);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    if (timeRef.current >= duration) {
      timeRef.current = 0;
      setAnimationTime(0);
    }

    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(100, now - lastTs)) * speed;
      lastTs = now;
      let next = timeRef.current + dt;
      if (next >= duration) {
        if (anim.loop) {
          next = next % duration;
        } else {
          timeRef.current = duration;
          setAnimationTime(duration);
          pushSample(duration);
          setPlaying(false);
          return;
        }
      }
      timeRef.current = next;
      setAnimationTime(next);
      pushSample(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, speed, reducedMotion, doc, targetFrame, setAnimationTime, pushSample]);

  const onTimeChange = useCallback(
    (ms: number) => {
      timeRef.current = ms;
      setAnimationTime(ms);
      pushSample(ms);
    },
    [setAnimationTime, pushSample],
  );

  const onSelectNode = useCallback((nodeId: string) => select([nodeId]), [select]);
  const onApply = useCallback((ops: Op[], label: string) => void apply(ops, label), [apply]);
  const onClose = useCallback(() => {
    setPlaying(false);
    setAnimationPreview(null);
    closeTimeline();
  }, [setAnimationPreview, closeTimeline]);

  if (!doc || !targetFrame) return null;

  return (
    <AnimationTimeline
      doc={doc}
      frame={targetFrame}
      selectedNodeId={selectedId}
      timeMs={timeMs}
      playing={playing}
      speed={speed}
      reducedMotion={reducedMotion}
      toolbarAtBottom={toolbarAtBottom}
      onTimeChange={onTimeChange}
      onPlayingChange={setPlaying}
      onSpeedChange={setSpeed}
      onSelectNode={onSelectNode}
      onApply={onApply}
      onClose={onClose}
    />
  );
});

/** Outer shell subscribes only to `dialogs.timeline` so closed timeline costs zero subscriptions and zero React commits. */
export const AnimationTimelineRegion = memo(function AnimationTimelineRegion() {
  const open = useEditor((s) => s.dialogs.timeline);
  if (!open) return null;
  return <AnimationTimelineBody />;
});
