import {
  applyPresentInteraction,
  applyPresentVariantOverrides,
  collectPageFlowStarts,
  collectPageRootFrames,
  computeSmartAnimatePairs,
  createPresentState,
  easingCssTiming,
  interactionsOf,
  nodeStyle,
  resolveAsset,
  resolvePresentStartFrame,
  sampleFrameAnimation,
  variantHidden,
  type AnimatedNodeProps,
  type Document,
  type FlowTransitionKind,
  type FrameNode,
  type Interaction,
  type Node,
  type OverlayPosition,
  type PresentState,
  type SmartAnimatePair,
} from "@paprika/core";
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw, Sparkles, X } from "lucide-react";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { collectShaderFilters, EmbedView, ShaderFilterDefs } from "../_shared";
import { IconButton } from "@/components/ui/icon-button";
import { Select, type SelectOption } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type PresentBezelMode = "none" | "mobile" | "tablet" | "notebook" | "desktop" | "custom";

const BASE_BEZEL_MODES: readonly Exclude<PresentBezelMode, "custom">[] = ["none", "mobile", "tablet", "notebook", "desktop"];

type CustomPresentBezel = {
  readonly src: string;
  readonly inset: { top: number; right: number; bottom: number; left: number };
};

function resolveCustomPresentBezel(doc: Document, frame: FrameNode | undefined): CustomPresentBezel | null {
  const df = frame?.deviceFrame;
  if (!df || df.kind !== "custom" || !df.assetId) return null;
  const id = df.assetId.trim();
  let src: string | undefined;
  if (id.startsWith("$")) src = doc.assets?.[id.slice(1)];
  else if (id.startsWith("data:image/") || id.startsWith("https://")) src = id;
  if (!src) return null;
  return {
    src,
    inset: {
      top: df.inset?.top ?? 24,
      right: df.inset?.right ?? 16,
      bottom: df.inset?.bottom ?? 24,
      left: df.inset?.left ?? 16,
    },
  };
}

function inferBezelFromFrame(frame: FrameNode | undefined): PresentBezelMode {
  const kind = frame?.deviceFrame?.kind;
  if (!kind) return "none";
  if (kind === "ios-phone" || kind === "android-phone") return "mobile";
  if (kind === "ios-tablet" || kind === "android-tablet") return "tablet";
  if (kind === "notebook") return "notebook";
  if (kind === "desktop-mac" || kind === "desktop-pc") return "desktop";
  if (kind === "custom") return "custom";
  return "none";
}

function overlayAlignmentClass(position: OverlayPosition): string {
  switch (position) {
    case "top":
      return "items-start justify-center pt-6";
    case "bottom":
      return "items-end justify-center pb-6";
    case "top-left":
      return "items-start justify-start p-6";
    case "top-right":
      return "items-start justify-end p-6";
    case "center":
    default:
      return "items-center justify-center p-6";
  }
}

function BezelFrame({ mode, customBezel, children }: { mode: PresentBezelMode; customBezel?: CustomPresentBezel | null; children: ReactNode }) {
  if (mode === "none") return <>{children}</>;
  if (mode === "custom" && customBezel) {
    return (
      <div
        data-present-bezel="custom"
        className="relative inline-flex"
        style={{
          paddingTop: customBezel.inset.top,
          paddingRight: customBezel.inset.right,
          paddingBottom: customBezel.inset.bottom,
          paddingLeft: customBezel.inset.left,
        }}
      >
        <div className="relative z-0 overflow-hidden bg-frame">{children}</div>
        <img
          src={customBezel.src}
          alt=""
          aria-hidden="true"
          data-present-custom-bezel-img=""
          className="pointer-events-none absolute inset-0 z-10 size-full object-fill select-none"
        />
      </div>
    );
  }
  if (mode === "custom") return <>{children}</>;
  if (mode === "mobile") {
    return (
      <div
        data-present-bezel="mobile"
        className="relative inline-flex flex-col items-center rounded-[42px] border-2 border-field bg-code p-3.5 shadow-dialog"
      >
        <div aria-hidden="true" className="mb-2 h-2.5 w-20 rounded-full bg-fg/20" />
        <div className="overflow-hidden rounded-[28px] border border-line bg-frame">{children}</div>
        <div aria-hidden="true" className="mt-2 h-1 w-24 rounded-full bg-fg/20" />
      </div>
    );
  }
  if (mode === "tablet") {
    return (
      <div
        data-present-bezel="tablet"
        className="relative inline-flex flex-col items-center rounded-[30px] border-2 border-field bg-code p-5 shadow-dialog"
      >
        <div aria-hidden="true" className="mb-2 size-2 rounded-full bg-fg/25" />
        <div className="overflow-hidden rounded-[16px] border border-line bg-frame">{children}</div>
      </div>
    );
  }
  if (mode === "notebook") {
    return (
      <div data-present-bezel="notebook" className="inline-flex flex-col items-center">
        <div className="flex flex-col items-center rounded-t-[20px] rounded-b-sm border-2 border-field bg-code px-4 pt-4 pb-3 shadow-dialog">
          <div aria-hidden="true" className="mb-2 size-2 rounded-full bg-fg/25" />
          <div className="overflow-hidden rounded-sm border border-line bg-frame">{children}</div>
        </div>
        <div aria-hidden="true" className="h-4 w-[112%] max-w-full rounded-b-xl border border-field bg-surface shadow-md" />
      </div>
    );
  }
  return (
    <div data-present-bezel="desktop" className="inline-flex flex-col items-center">
      <div className="flex flex-col items-center rounded-[18px] border-2 border-field bg-code p-4 pb-7 shadow-dialog">
        <div className="overflow-hidden rounded-xs border border-line bg-frame">{children}</div>
      </div>
      <div aria-hidden="true" className="h-10 w-24 border-x border-field bg-surface" />
      <div aria-hidden="true" className="h-3 w-52 rounded-full border border-field bg-surface shadow-md" />
    </div>
  );
}

type ActiveTransition = {
  readonly fromFrameId: string;
  readonly toFrameId: string;
  readonly kind: Exclude<FlowTransitionKind, "instant">;
  readonly durationMs: number;
  readonly easing: string;
  readonly phase: "start" | "run";
  readonly smartMap: ReadonlyMap<string, SmartAnimatePair>;
};

type RenderNodeProps = {
  doc: Document;
  node: Node;
  isRoot?: boolean;
  highlightHotspots: boolean;
  animatedOverrides?: Readonly<Record<string, AnimatedNodeProps>>;
  smartTransition?: { phase: "start" | "run"; durationMs: number; easing: string; map: ReadonlyMap<string, SmartAnimatePair> } | null;
  onTrigger: (interaction: Interaction, sourceId: string) => void;
};

function PresentNodeView({ doc, node, isRoot = false, highlightHotspots, animatedOverrides, smartTransition, onTrigger }: RenderNodeProps) {
  if (node.type === "page" || node.type === "connector" || node.type === "sprite_layer" || node.type === "sprite") return null;
  if (!node.visible || variantHidden(doc, node)) return null;

  const baseCss = { ...nodeStyle(doc, node, isRoot ? { asRoot: true } : undefined) } as CSSProperties;
  if (isRoot) {
    baseCss.position = "relative";
    baseCss.left = 0;
    baseCss.top = 0;
    baseCss.margin = 0;
  }

  const anim = animatedOverrides?.[node.id];
  if (anim) {
    if (anim.x !== undefined && !isRoot) baseCss.left = anim.x;
    if (anim.y !== undefined && !isRoot) baseCss.top = anim.y;
    if (anim.width !== undefined) baseCss.width = anim.width;
    if (anim.height !== undefined) baseCss.height = anim.height;
    if (anim.opacity !== undefined) baseCss.opacity = anim.opacity;
    if (anim.rotation !== undefined || anim.scale !== undefined) {
      const rot = anim.rotation !== undefined ? anim.rotation : "rotation" in node && typeof node.rotation === "number" ? node.rotation : 0;
      const sc = anim.scale ?? 1;
      const parts: string[] = [];
      if (rot) parts.push(`rotate(${rot}deg)`);
      if (sc !== 1) parts.push(`scale(${sc})`);
      baseCss.transform = parts.length > 0 ? parts.join(" ") : "none";
    }
  }

  if (smartTransition && !isRoot) {
    const pair = smartTransition.map.get(node.id);
    if (pair) {
      if (smartTransition.phase === "start") {
        const parts: string[] = [];
        if (pair.dx || pair.dy) parts.push(`translate(${pair.dx}px, ${pair.dy}px)`);
        if (pair.scaleX !== 1 || pair.scaleY !== 1) parts.push(`scale(${pair.scaleX}, ${pair.scaleY})`);
        if (pair.dRotation) parts.push(`rotate(${pair.dRotation}deg)`);
        if (parts.length > 0) baseCss.transform = parts.join(" ");
        baseCss.opacity = pair.fromOpacity;
      } else {
        baseCss.transition = `transform ${smartTransition.durationMs}ms ${smartTransition.easing}, opacity ${smartTransition.durationMs}ms ${smartTransition.easing}`;
      }
    }
  }

  const interactions = interactionsOf(node);
  const clickInts = interactions.filter((i) => i.trigger === "click");
  const hoverInts = interactions.filter((i) => i.trigger === "hover");
  const pressInts = interactions.filter((i) => i.trigger === "press");
  const isInteractive = clickInts.length > 0 || hoverInts.length > 0 || pressInts.length > 0;

  const interactiveProps = {
    "data-present-node": node.id,
    "data-present-hotspot": isInteractive ? "true" : undefined,
    onClick:
      clickInts.length > 0
        ? (event: React.MouseEvent) => {
            event.stopPropagation();
            for (const item of clickInts) onTrigger(item, node.id);
          }
        : undefined,
    onMouseEnter:
      hoverInts.length > 0
        ? () => {
            for (const item of hoverInts) onTrigger(item, node.id);
          }
        : undefined,
    onPointerDown:
      pressInts.length > 0
        ? (event: React.PointerEvent) => {
            event.stopPropagation();
            for (const item of pressInts) onTrigger(item, node.id);
          }
        : undefined,
    role: clickInts.length > 0 ? ("button" as const) : undefined,
    tabIndex: clickInts.length > 0 ? 0 : undefined,
    onKeyDown:
      clickInts.length > 0
        ? (event: React.KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              for (const item of clickInts) onTrigger(item, node.id);
            }
          }
        : undefined,
  };

  const hotspotClass = cn(
    isInteractive && "cursor-pointer",
    isInteractive && highlightHotspots && "ring-2 ring-select ring-offset-1 ring-offset-transparent",
  );

  if (node.type === "text") {
    return (
      <div style={baseCss} className={hotspotClass} {...interactiveProps}>
        {node.text}
      </div>
    );
  }

  if (node.type === "image") {
    const resolved = resolveAsset(doc, node.src);
    return (
      <img
        src={resolved}
        alt={node.decorative ? "" : node.alt || node.name}
        style={baseCss}
        className={hotspotClass}
        {...interactiveProps}
      />
    );
  }

  if (node.type === "embed") {
    return (
      <div style={baseCss} className={hotspotClass} {...interactiveProps}>
        <EmbedView doc={doc} node={node} interactive />
      </div>
    );
  }

  if (node.type === "path") {
    const vb = node.viewBox ? node.viewBox.join(" ") : `0 0 ${Math.max(1, Number(node.width) || 100)} ${Math.max(1, Number(node.height) || 100)}`;
    return (
      <div style={baseCss} className={hotspotClass} {...interactiveProps}>
        <svg viewBox={vb} preserveAspectRatio={node.preserveAspectRatio === "none" ? "none" : undefined} className="size-full overflow-visible">
          <path
            d={node.d}
            fill={node.fill ?? "none"}
            fillRule={node.fillRule}
            stroke={node.stroke?.color}
            strokeWidth={typeof node.stroke?.width === "number" ? node.stroke.width : undefined}
            strokeLinecap={node.strokeCap}
            strokeLinejoin={node.strokeJoin}
          />
        </svg>
      </div>
    );
  }

  if (node.type === "shape") {
    return (
      <div style={baseCss} className={cn("flex items-center justify-center", hotspotClass)} {...interactiveProps}>
        <span>{node.text}</span>
      </div>
    );
  }

  const children = "children" in node && Array.isArray(node.children) ? node.children : [];
  return (
    <div style={baseCss} className={hotspotClass} {...interactiveProps}>
      {children.map((childId) => {
        const child = doc.nodes[childId];
        if (!child) return null;
        return (
          <PresentNodeView
            key={child.id}
            doc={doc}
            node={child}
            highlightHotspots={highlightHotspots}
            animatedOverrides={animatedOverrides}
            smartTransition={smartTransition}
            onTrigger={onTrigger}
          />
        );
      })}
    </div>
  );
}

/** Collects all `trigger: "key"` interactions inside a root frame subtree. */
function collectKeyInteractions(doc: Document, rootFrameId: string): { sourceId: string; interaction: Interaction }[] {
  const out: { sourceId: string; interaction: Interaction }[] = [];
  const stack = [rootFrameId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = doc.nodes[id];
    if (!n || ("visible" in n && !n.visible)) continue;
    for (const interaction of interactionsOf(n)) {
      if (interaction.trigger === "key") out.push({ sourceId: id, interaction });
    }
    if ("children" in n && Array.isArray(n.children)) {
      for (const child of n.children) stack.push(child);
    }
  }
  return out;
}

export type PresentPlayerProps = {
  doc: Document;
  pageId: string | null;
  initialFrameId?: string | null;
  onClose: () => void;
};

export function PresentPlayer({ doc, pageId, initialFrameId, onClose }: PresentPlayerProps) {
  const { t } = useTranslation();
  const rootFrames = useMemo(() => collectPageRootFrames(doc, pageId), [doc, pageId]);
  const flowStarts = useMemo(() => collectPageFlowStarts(doc, pageId), [doc, pageId]);
  const resolvedStart = useMemo(
    () => resolvePresentStartFrame(doc, pageId, initialFrameId),
    [doc, pageId, initialFrameId],
  );

  const [state, setState] = useState<PresentState>(() => createPresentState(resolvedStart ?? ""));
  const [showHotspots, setShowHotspots] = useState(false);
  const [hotspotFlash, setHotspotFlash] = useState(false);
  const [bezelOverride, setBezelOverride] = useState<PresentBezelMode | null>(null);
  const [transition, setTransition] = useState<ActiveTransition | null>(null);
  const [animatedOverrides, setAnimatedOverrides] = useState<Readonly<Record<string, AnimatedNodeProps>>>({});
  const [animRunKey, setAnimRunKey] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const prevFrameIdRef = useRef<string>(state.activeFrameId);

  const effectiveDoc = useMemo(
    () => applyPresentVariantOverrides(doc, state.variantOverrides),
    [doc, state.variantOverrides],
  );

  const activeFrame = effectiveDoc.nodes[state.activeFrameId] as FrameNode | undefined;
  const customBezel = useMemo(() => resolveCustomPresentBezel(effectiveDoc, activeFrame), [effectiveDoc, activeFrame]);
  const inferredBezel = inferBezelFromFrame(activeFrame);
  const activeBezel: PresentBezelMode = bezelOverride ?? (inferredBezel === "custom" && !customBezel ? "none" : inferredBezel);
  const currentIdx = rootFrames.findIndex((f) => f.id === state.activeFrameId);
  const canBack = state.overlays.length > 0 || state.history.length > 0;

  // Screen transition driver (dissolve, slide, push, smart-animate)
  useEffect(() => {
    const prevId = prevFrameIdRef.current;
    const nextId = state.activeFrameId;
    prevFrameIdRef.current = nextId;
    if (!prevId || !nextId || prevId === nextId) return;
    const spec = state.lastTransition;
    if (!spec || spec.kind === "instant" || prefersReducedMotion()) {
      setTransition(null);
      return;
    }
    const durationMs = Math.max(40, spec.durationMs ?? 300);
    const easing = easingCssTiming(spec.easing);
    const smartMap = new Map<string, SmartAnimatePair>();
    if (spec.kind === "smart-animate") {
      for (const pair of computeSmartAnimatePairs(effectiveDoc, prevId, nextId)) {
        smartMap.set(pair.toId, pair);
      }
    }
    setTransition({ fromFrameId: prevId, toFrameId: nextId, kind: spec.kind, durationMs, easing, phase: "start", smartMap });
    const raf = requestAnimationFrame(() => {
      setTransition((cur) => (cur && cur.toFrameId === nextId ? { ...cur, phase: "run" } : cur));
    });
    const timer = window.setTimeout(() => {
      setTransition((cur) => (cur && cur.toFrameId === nextId ? null : cur));
    }, durationMs + 40);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [state.activeFrameId, state.lastTransition, effectiveDoc]);

  // Active frame keyframe animation playback (respects prefers-reduced-motion)
  useEffect(() => {
    const anim = activeFrame?.animation;
    if (!activeFrame || !anim || anim.tracks.length === 0) {
      setAnimatedOverrides({});
      return;
    }
    const duration = Math.max(100, anim.durationMs);
    if (prefersReducedMotion()) {
      setAnimatedOverrides(sampleFrameAnimation(effectiveDoc, activeFrame.id, duration));
      return;
    }
    let raf = 0;
    const start = performance.now();
    setAnimatedOverrides(sampleFrameAnimation(effectiveDoc, activeFrame.id, 0));
    const tick = (now: number) => {
      const elapsed = now - start;
      if (elapsed >= duration && !anim.loop) {
        setAnimatedOverrides(sampleFrameAnimation(effectiveDoc, activeFrame.id, duration));
        return;
      }
      setAnimatedOverrides(sampleFrameAnimation(effectiveDoc, activeFrame.id, elapsed));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeFrame, effectiveDoc, animRunKey]);

  const triggerInteraction = useCallback(
    (interaction: Interaction, sourceId: string) => {
      setState((prev) => applyPresentInteraction(doc, prev, interaction, sourceId));
    },
    [doc],
  );

  const goBack = useCallback(() => {
    setState((prev) => applyPresentInteraction(doc, prev, { id: "_hud_back", trigger: "click", action: "back" }, prev.activeFrameId));
  }, [doc]);

  const restart = useCallback(() => {
    setTransition(null);
    setAnimRunKey((k) => k + 1);
    setState((prev) => createPresentState(prev.startFrameId));
  }, []);

  const jumpToFrame = useCallback((frameId: string | null) => {
    if (!frameId) return;
    setState(createPresentState(frameId));
  }, []);

  // Reset scroll to top-start when switching frames unless jumping to a scroll target
  useEffect(() => {
    if (!state.scrollTargetId && stageRef.current) {
      stageRef.current.scrollTo?.({ top: 0, left: 0 });
    }
  }, [state.activeFrameId, state.scrollTargetId]);

  // Scroll-to target support
  useEffect(() => {
    if (!state.scrollTargetId || !stageRef.current) return;
    const el = stageRef.current.querySelector<HTMLElement>(`[data-present-node="${state.scrollTargetId}"]`);
    el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [state.scrollTargetId, state.scrollNonce]);

  // Brief hotspot flash when user clicks empty background
  const flashHotspots = useCallback(() => {
    if (showHotspots) return;
    setHotspotFlash(true);
  }, [showHotspots]);

  useEffect(() => {
    if (!hotspotFlash) return;
    const timer = window.setTimeout(() => setHotspotFlash(false), 600);
    return () => window.clearTimeout(timer);
  }, [hotspotFlash]);

  // Keyboard interactions + Escape handling
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const topOverlay = state.overlays[state.overlays.length - 1];
      const scopeId = topOverlay ? topOverlay.frameId : state.activeFrameId;
      const keyHandlers = scopeId ? collectKeyInteractions(effectiveDoc, scopeId) : [];
      const matched = keyHandlers.filter((entry) => entry.interaction.key?.toLowerCase() === event.key.toLowerCase());
      if (matched.length > 0) {
        event.preventDefault();
        for (const entry of matched) triggerInteraction(entry.interaction, entry.sourceId);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (state.overlays.length > 0) {
          setState((prev) => ({ ...prev, overlays: prev.overlays.slice(0, -1) }));
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [effectiveDoc, state.activeFrameId, state.overlays, triggerInteraction, onClose]);

  const flowOptions: SelectOption[] = useMemo(() => {
    const startIds = new Set(flowStarts.map((s) => s.frameId));
    const opts: SelectOption[] = flowStarts.map((s) => ({ value: s.frameId, label: s.name }));
    for (const f of rootFrames) {
      if (!startIds.has(f.id)) opts.push({ value: f.id, label: f.name || f.id });
    }
    return opts;
  }, [flowStarts, rootFrames]);

  const bezelOptions: SelectOption[] = useMemo(() => {
    const modes: PresentBezelMode[] = customBezel ? [...BASE_BEZEL_MODES, "custom"] : [...BASE_BEZEL_MODES];
    return modes.map((value) => ({ value, label: t(`frontends.presentPlayer.bezels.${value}`) }));
  }, [t, customBezel]);

  const highlightHotspots = showHotspots || hotspotFlash;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("frontends.presentPlayer.dialogLabel")}
      data-testid="present-player"
      className="fixed inset-0 z-50 flex flex-col bg-bg text-fg"
    >
      {/* Top HUD */}
      <div data-present-header="" className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <div className="flex items-center gap-2">
          {flowOptions.length > 0 ? (
            <Select
              aria-label={t("frontends.presentPlayer.flowSelect")}
              value={state.activeFrameId || null}
              items={flowOptions}
              options={flowOptions}
              onValueChange={jumpToFrame}
              className="h-8 min-w-40 text-sm"
              boxProps={{ "data-present-flow-select": "" }}
            />
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-present-back=""
            aria-disabled={!canBack || undefined}
            className={cn("inline-flex items-center justify-center gap-1.5", !canBack && "opacity-50")}
            onClick={canBack ? goBack : undefined}
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            {t("frontends.presentPlayer.back")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-present-restart=""
            className="inline-flex items-center justify-center gap-1.5"
            onClick={restart}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            {t("frontends.presentPlayer.restart")}
          </Button>
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-present-hotspots=""
            aria-pressed={showHotspots}
            aria-label={t("frontends.presentPlayer.hotspotsToggle")}
            className={cn(
              "inline-flex items-center justify-center gap-1.5",
              showHotspots && "border-select bg-select-soft text-select-soft-ink",
            )}
            onClick={() => setShowHotspots((v) => !v)}
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            {t(showHotspots ? "frontends.presentPlayer.hotspotsOn" : "frontends.presentPlayer.hotspotsOff")}
          </Button>

          <Select
            aria-label={t("frontends.presentPlayer.bezelLabel")}
            value={activeBezel}
            items={bezelOptions}
            options={bezelOptions}
            onValueChange={(next) => {
              if (next) setBezelOverride(next as PresentBezelMode);
            }}
            className="h-8 min-w-32 text-sm"
            boxProps={{ "data-present-bezel-select": "" }}
          />

          <Button
            type="button"
            variant="primary"
            size="sm"
            data-present-exit=""
            className="inline-flex items-center justify-center gap-1.5"
            onClick={onClose}
          >
            <X aria-hidden="true" className="size-3.5" />
            {t("frontends.presentPlayer.exit")}
          </Button>
        </div>
      </div>

      {/* Interactive Stage */}
      <div
        ref={stageRef}
        data-present-stage=""
        className="relative flex min-h-0 flex-1 overflow-auto bg-canvas scroll-px-8 scroll-py-12"
        onClick={flashHotspots}
      >
        <div data-present-stage-content="" className="m-auto shrink-0 px-8 py-12">
          {activeFrame ? (
            <BezelFrame mode={activeBezel} customBezel={customBezel}>
              <div
                data-present-active-frame={activeFrame.id}
                data-present-transition={transition?.kind ?? undefined}
                className="relative overflow-hidden"
              >
              {/* Outgoing frame during transition */}
              {transition && effectiveDoc.nodes[transition.fromFrameId]?.type === "frame" ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={(() => {
                    const dur = `${transition.durationMs}ms ${transition.easing}`;
                    if (transition.kind === "push-left") {
                      return {
                        transform: transition.phase === "start" ? "translateX(0%)" : "translateX(-100%)",
                        transition: transition.phase === "run" ? `transform ${dur}` : undefined,
                      };
                    }
                    if (transition.kind === "push-right") {
                      return {
                        transform: transition.phase === "start" ? "translateX(0%)" : "translateX(100%)",
                        transition: transition.phase === "run" ? `transform ${dur}` : undefined,
                      };
                    }
                    if (transition.kind === "smart-animate" || transition.kind === "dissolve") {
                      return {
                        opacity: transition.phase === "start" ? 1 : 0,
                        transition: transition.phase === "run" ? `opacity ${dur}` : undefined,
                      };
                    }
                    return undefined;
                  })()}
                >
                  <PresentNodeView
                    doc={effectiveDoc}
                    node={effectiveDoc.nodes[transition.fromFrameId]!}
                    isRoot
                    highlightHotspots={false}
                    onTrigger={triggerInteraction}
                  />
                </div>
              ) : null}

              {/* Active incoming frame */}
              <ShaderFilterDefs filters={collectShaderFilters(effectiveDoc)} />
              <div
                style={(() => {
                  if (!transition) return undefined;
                  const dur = `${transition.durationMs}ms ${transition.easing}`;
                  if (transition.kind === "dissolve") {
                    return {
                      opacity: transition.phase === "start" ? 0 : 1,
                      transition: transition.phase === "run" ? `opacity ${dur}` : undefined,
                    };
                  }
                  if (transition.kind === "slide-left" || transition.kind === "push-left") {
                    return {
                      transform: transition.phase === "start" ? "translateX(100%)" : "translateX(0%)",
                      transition: transition.phase === "run" ? `transform ${dur}` : undefined,
                    };
                  }
                  if (transition.kind === "slide-right" || transition.kind === "push-right") {
                    return {
                      transform: transition.phase === "start" ? "translateX(-100%)" : "translateX(0%)",
                      transition: transition.phase === "run" ? `transform ${dur}` : undefined,
                    };
                  }
                  return undefined;
                })()}
              >
                <PresentNodeView
                  doc={effectiveDoc}
                  node={activeFrame}
                  isRoot
                  highlightHotspots={highlightHotspots}
                  animatedOverrides={animatedOverrides}
                  smartTransition={
                    transition && transition.kind === "smart-animate"
                      ? {
                          phase: transition.phase,
                          durationMs: transition.durationMs,
                          easing: transition.easing,
                          map: transition.smartMap,
                        }
                      : null
                  }
                  onTrigger={triggerInteraction}
                />
              </div>

              {/* Active overlays */}
              {state.overlays.map((overlay) => {
                const overlayFrame = effectiveDoc.nodes[overlay.frameId] as FrameNode | undefined;
                if (!overlayFrame) return null;
                return (
                  <div
                    key={overlay.frameId}
                    data-present-overlay={overlay.frameId}
                    className={cn("absolute inset-0 z-10 flex bg-overlay", overlayAlignmentClass(overlay.position))}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (overlay.closeOnOutsideClick) {
                        setState((prev) => ({
                          ...prev,
                          overlays: prev.overlays.filter((o) => o.frameId !== overlay.frameId),
                        }));
                      }
                    }}
                  >
                    <div onClick={(event) => event.stopPropagation()}>
                      <PresentNodeView
                        doc={effectiveDoc}
                        node={overlayFrame}
                        isRoot
                        highlightHotspots={highlightHotspots}
                        onTrigger={triggerInteraction}
                      />
                    </div>
                  </div>
                );
              })}
              </div>
            </BezelFrame>
          ) : (
            <p className="text-base text-muted">{t("frontends.presentPlayer.empty")}</p>
          )}
        </div>
      </div>

      {/* Bottom screen bar */}
      {rootFrames.length > 0 && activeFrame ? (
        <div data-present-footer="" className="flex h-11 shrink-0 items-center justify-center gap-3 border-t border-line bg-panel px-4">
          <IconButton
            size="xs"
            bordered
            data-present-prev=""
            aria-label={t("frontends.presentPlayer.prevScreen")}
            {...(currentIdx <= 0 ? { "aria-disabled": "true", "data-disabled": "" } : {})}
            onClick={() => {
              if (currentIdx > 0) jumpToFrame(rootFrames[currentIdx - 1]!.id);
            }}
          >
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          <span data-present-screen-counter="" className="text-xs font-semibold text-fg">
            {t("frontends.presentPlayer.screenCounter", {
              current: Math.max(1, currentIdx + 1),
              total: rootFrames.length,
              name: activeFrame.name || activeFrame.id,
            })}
          </span>
          <IconButton
            size="xs"
            bordered
            data-present-next=""
            aria-label={t("frontends.presentPlayer.nextScreen")}
            {...(currentIdx < 0 || currentIdx >= rootFrames.length - 1 ? { "aria-disabled": "true", "data-disabled": "" } : {})}
            onClick={() => {
              if (currentIdx >= 0 && currentIdx < rootFrames.length - 1) jumpToFrame(rootFrames[currentIdx + 1]!.id);
            }}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}
