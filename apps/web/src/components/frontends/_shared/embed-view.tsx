import { buildCodePreviewUrlWithProps, resolveAsset, type Document, type EmbedNode } from "@paprika/core";
import { Clapperboard, Code2, Film, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/reduced-motion";

// ---------------------------------------------------------------------------
// Lightweight zero-dependency Lottie JSON vector renderer (shapes & solids)
// ---------------------------------------------------------------------------

type LottieKeyframe = { t?: number; s?: number[] | number; e?: number[] | number };
type LottieProp = { a?: number; k?: unknown };
type LottieBezier = { v?: [number, number][]; i?: [number, number][]; o?: [number, number][]; c?: boolean };
type LottieShapeItem = {
  ty?: string;
  it?: LottieShapeItem[];
  p?: LottieProp;
  s?: LottieProp;
  r?: LottieProp;
  o?: LottieProp;
  a?: LottieProp;
  c?: LottieProp;
  w?: LottieProp;
  ks?: LottieProp;
  d?: number;
};
type LottieLayer = {
  ty?: number;
  nm?: string;
  hd?: boolean;
  ip?: number;
  op?: number;
  sw?: number;
  sh?: number;
  sc?: string;
  ks?: { p?: LottieProp; a?: LottieProp; s?: LottieProp; r?: LottieProp; o?: LottieProp };
  shapes?: LottieShapeItem[];
};
export type ParsedLottie = {
  w: number;
  h: number;
  fr: number;
  ip: number;
  op: number;
  layers: LottieLayer[];
};

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function parseInlineLottie(src: string): ParsedLottie | null {
  if (!src.startsWith("data:application/json")) return null;
  const comma = src.indexOf(",");
  if (comma < 0) return null;
  const meta = src.slice(0, comma);
  const payload = src.slice(comma + 1);
  let text = "";
  try {
    if (meta.includes(";base64")) {
      const bytes = decodeBase64Bytes(payload);
      if (!bytes) return null;
      text = new TextDecoder().decode(bytes);
    } else {
      text = decodeURIComponent(payload);
    }
    const raw = JSON.parse(text) as Partial<ParsedLottie>;
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.layers)) return null;
    const w = typeof raw.w === "number" && raw.w > 0 ? raw.w : 100;
    const h = typeof raw.h === "number" && raw.h > 0 ? raw.h : 100;
    const fr = typeof raw.fr === "number" && raw.fr > 0 ? raw.fr : 30;
    const ip = typeof raw.ip === "number" ? raw.ip : 0;
    const op = typeof raw.op === "number" && raw.op > ip ? raw.op : ip + fr;
    return { w, h, fr, ip, op, layers: raw.layers };
  } catch {
    return null;
  }
}

export type ParsedRiveHeader = {
  valid: boolean;
  major: number;
  minor: number;
};

export function parseInlineRiveHeader(src: string): ParsedRiveHeader | null {
  if (!src.startsWith("data:application/octet-stream") && !src.startsWith("data:application/x-rive")) return null;
  const comma = src.indexOf(",");
  if (comma < 0 || !src.slice(0, comma).includes(";base64")) return null;
  const bytes = decodeBase64Bytes(src.slice(comma + 1));
  if (!bytes || bytes.length < 6) return { valid: false, major: 0, minor: 0 };
  const valid = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x56 && bytes[3] === 0x45;
  return { valid, major: bytes[4] ?? 0, minor: bytes[5] ?? 0 };
}

function toNums(v: unknown, fallback: number[]): number[] {
  if (typeof v === "number") return [v];
  if (Array.isArray(v) && v.every((x) => typeof x === "number")) return v as number[];
  return fallback;
}

function evalLottieProp(prop: LottieProp | undefined, frame: number, fallback: number[]): number[] {
  if (!prop || prop.k === undefined) return fallback;
  if (prop.a !== 1) return toNums(prop.k, fallback);
  if (!Array.isArray(prop.k) || prop.k.length === 0) return fallback;
  const kfs = prop.k as LottieKeyframe[];
  let prev = kfs[0]!;
  for (let i = 0; i < kfs.length; i++) {
    const kf = kfs[i]!;
    const t = kf.t ?? 0;
    if (frame <= t) {
      if (i === 0) return toNums(kf.s, fallback);
      const t0 = prev.t ?? 0;
      const s0 = toNums(prev.s, fallback);
      const s1 = toNums(kf.s ?? prev.e, s0);
      const ratio = t > t0 ? Math.min(1, Math.max(0, (frame - t0) / (t - t0))) : 1;
      return s0.map((v0, idx) => v0 + ((s1[idx] ?? v0) - v0) * ratio);
    }
    prev = kf;
  }
  return toNums(prev.s ?? prev.e, fallback);
}

function lottieColorCss(vals: number[]): string {
  const r = Math.round(Math.min(1, Math.max(0, vals[0] ?? 0)) * 255);
  const g = Math.round(Math.min(1, Math.max(0, vals[1] ?? 0)) * 255);
  const b = Math.round(Math.min(1, Math.max(0, vals[2] ?? 0)) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

function bezierToSvgPath(b: LottieBezier): string {
  const verts = b.v ?? [];
  if (verts.length === 0) return "";
  const ins = b.i ?? [];
  const outs = b.o ?? [];
  const parts: string[] = [`M ${verts[0]![0]} ${verts[0]![1]}`];
  for (let idx = 1; idx < verts.length; idx++) {
    const p0 = verts[idx - 1]!;
    const p1 = verts[idx]!;
    const o0 = outs[idx - 1] ?? [0, 0];
    const i1 = ins[idx] ?? [0, 0];
    parts.push(`C ${p0[0] + o0[0]} ${p0[1] + o0[1]} ${p1[0] + i1[0]} ${p1[1] + i1[1]} ${p1[0]} ${p1[1]}`);
  }
  if (b.c && verts.length > 1) {
    const p0 = verts[verts.length - 1]!;
    const p1 = verts[0]!;
    const o0 = outs[verts.length - 1] ?? [0, 0];
    const i1 = ins[0] ?? [0, 0];
    parts.push(`C ${p0[0] + o0[0]} ${p0[1] + o0[1]} ${p1[0] + i1[0]} ${p1[1] + i1[1]} ${p1[0]} ${p1[1]} Z`);
  }
  return parts.join(" ");
}

function lottieTransformAttr(ks: LottieLayer["ks"] | LottieShapeItem | undefined, frame: number): { transform: string; opacity: number } {
  const p = evalLottieProp(ks?.p, frame, [0, 0]);
  const a = evalLottieProp(ks?.a, frame, [0, 0]);
  const s = evalLottieProp(ks?.s, frame, [100, 100]);
  const r = evalLottieProp(ks?.r, frame, [0])[0] ?? 0;
  const o = Math.min(1, Math.max(0, (evalLottieProp(ks?.o, frame, [100])[0] ?? 100) / 100));
  const sx = (s[0] ?? 100) / 100;
  const sy = (s[1] ?? s[0] ?? 100) / 100;
  return {
    transform: `translate(${p[0] ?? 0} ${p[1] ?? 0}) rotate(${r}) scale(${sx} ${sy}) translate(${-(a[0] ?? 0)} ${-(a[1] ?? 0)})`,
    opacity: o,
  };
}

function renderLottieItems(items: readonly LottieShapeItem[], frame: number, keyPrefix: string): React.ReactNode[] {
  let fill = "none";
  let fillOpacity = 1;
  let stroke = "none";
  let strokeWidth = 0;
  let strokeOpacity = 1;
  let groupTransform: LottieShapeItem | undefined;
  const geoms: LottieShapeItem[] = [];
  const groups: LottieShapeItem[] = [];

  for (const item of items) {
    switch (item.ty) {
      case "fl":
        fill = lottieColorCss(evalLottieProp(item.c, frame, [0, 0, 0]));
        fillOpacity = (evalLottieProp(item.o, frame, [100])[0] ?? 100) / 100;
        break;
      case "st":
        stroke = lottieColorCss(evalLottieProp(item.c, frame, [0, 0, 0]));
        strokeWidth = evalLottieProp(item.w, frame, [1])[0] ?? 1;
        strokeOpacity = (evalLottieProp(item.o, frame, [100])[0] ?? 100) / 100;
        break;
      case "tr":
        groupTransform = item;
        break;
      case "gr":
        groups.push(item);
        break;
      case "rc":
      case "el":
      case "sh":
        geoms.push(item);
        break;
    }
  }

  const out: React.ReactNode[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (Array.isArray(g.it)) {
      out.push(<g key={`${keyPrefix}-g-${i}`}>{renderLottieItems(g.it, frame, `${keyPrefix}-g-${i}`)}</g>);
    }
  }
  for (let i = 0; i < geoms.length; i++) {
    const item = geoms[i]!;
    if (item.ty === "rc") {
      const p = evalLottieProp(item.p, frame, [0, 0]);
      const s = evalLottieProp(item.s, frame, [0, 0]);
      const r = evalLottieProp(item.r, frame, [0])[0] ?? 0;
      const w = s[0] ?? 0;
      const h = s[1] ?? 0;
      out.push(
        <rect
          key={`${keyPrefix}-rc-${i}`}
          x={(p[0] ?? 0) - w / 2}
          y={(p[1] ?? 0) - h / 2}
          width={Math.max(0, w)}
          height={Math.max(0, h)}
          rx={r}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeOpacity={strokeOpacity}
        />,
      );
    } else if (item.ty === "el") {
      const p = evalLottieProp(item.p, frame, [0, 0]);
      const s = evalLottieProp(item.s, frame, [0, 0]);
      out.push(
        <ellipse
          key={`${keyPrefix}-el-${i}`}
          cx={p[0] ?? 0}
          cy={p[1] ?? 0}
          rx={Math.max(0, (s[0] ?? 0) / 2)}
          ry={Math.max(0, (s[1] ?? 0) / 2)}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeOpacity={strokeOpacity}
        />,
      );
    } else if (item.ty === "sh" && item.ks?.k && typeof item.ks.k === "object" && !Array.isArray(item.ks.k)) {
      const d = bezierToSvgPath(item.ks.k as LottieBezier);
      if (d) {
        out.push(
          <path
            key={`${keyPrefix}-sh-${i}`}
            d={d}
            fill={fill}
            fillOpacity={fillOpacity}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeOpacity={strokeOpacity}
          />,
        );
      }
    }
  }
  if (groupTransform) {
    const tr = lottieTransformAttr(groupTransform, frame);
    return [
      <g key={`${keyPrefix}-tr`} transform={tr.transform} opacity={tr.opacity}>
        {out}
      </g>,
    ];
  }
  return out;
}

function LottieSvgPlayer({
  lottie,
  fit,
  autoplay,
  loop,
  speed,
  reducedMotion,
  title,
}: {
  lottie: ParsedLottie;
  fit: EmbedNode["fit"];
  autoplay: boolean;
  loop: boolean;
  speed: number;
  reducedMotion: boolean;
  title: string;
}) {
  const [frame, setFrame] = useState(lottie.ip);
  const span = Math.max(1, lottie.op - lottie.ip);

  useEffect(() => {
    setFrame(lottie.ip);
    if (!autoplay || reducedMotion || span <= 0) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsedSec = ((now - start) / 1000) * speed;
      const offset = elapsedSec * lottie.fr;
      if (loop) {
        setFrame(lottie.ip + (offset % span));
      } else if (offset >= span) {
        setFrame(lottie.op);
        return;
      } else {
        setFrame(lottie.ip + offset);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [lottie, autoplay, loop, speed, reducedMotion, span]);

  const preserve = fit === "cover" ? "xMidYMid slice" : fit === "contain" ? "xMidYMid meet" : "none";
  // Render layers bottom-to-top (Lottie lists top layer first)
  const visibleLayers = [...lottie.layers].reverse();

  return (
    <svg
      viewBox={`0 0 ${lottie.w} ${lottie.h}`}
      preserveAspectRatio={preserve}
      role="img"
      aria-label={title || "Lottie animation"}
      data-lottie-player=""
      className="block size-full"
    >
      {visibleLayers.map((layer, idx) => {
        if (layer.hd) return null;
        const ip = layer.ip ?? lottie.ip;
        const op = layer.op ?? lottie.op;
        if (frame < ip || frame > op) return null;
        const tr = lottieTransformAttr(layer.ks, frame);
        if (layer.ty === 1 && layer.sc) {
          return (
            <g key={`l-${idx}`} transform={tr.transform} opacity={tr.opacity}>
              <rect width={layer.sw ?? lottie.w} height={layer.sh ?? lottie.h} fill={layer.sc} />
            </g>
          );
        }
        if (layer.ty === 4 && Array.isArray(layer.shapes)) {
          return (
            <g key={`l-${idx}`} transform={tr.transform} opacity={tr.opacity}>
              {renderLottieItems(layer.shapes, frame, `l-${idx}`)}
            </g>
          );
        }
        return null;
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Unified EmbedView (Canvas & Present mode)
// ---------------------------------------------------------------------------

export type EmbedViewProps = {
  doc: Document;
  node: EmbedNode;
  interactive?: boolean;
};

export function EmbedView({ doc, node, interactive = false }: EmbedViewProps) {
  const reducedMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const resolvedSrc = resolveAsset(doc, node.src);
  const resolvedPoster = node.poster ? resolveAsset(doc, node.poster) : "";
  const codeIframeSrc = useMemo(
    () => (node.kind === "code" ? buildCodePreviewUrlWithProps(resolvedSrc, node.props) : ""),
    [node.kind, resolvedSrc, node.props],
  );

  const parsedLottie = useMemo(
    () => (node.kind === "lottie" ? parseInlineLottie(resolvedSrc) : null),
    [node.kind, resolvedSrc],
  );
  const parsedRive = useMemo(
    () => (node.kind === "rive" ? parseInlineRiveHeader(resolvedSrc) : null),
    [node.kind, resolvedSrc],
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = node.speed;
  }, [node.speed, resolvedSrc]);

  const postCodeProps = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: "paprika:props", component: node.component ?? "", props: node.props ?? {} }, "*");
    } catch {
      // Sandboxed opaque iframe origin may ignore postMessage until loaded.
    }
  };

  useEffect(() => {
    if (node.kind !== "code") return;
    postCodeProps();
  }, [node.kind, node.component, node.props]);

  if (node.kind === "code") {
    return (
      <div className="relative size-full overflow-hidden bg-panel" data-paprika-embed="code" data-component={node.component ?? ""}>
        <iframe
          ref={iframeRef}
          src={codeIframeSrc}
          title={node.title || node.component || node.name || "Code component"}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          onLoad={postCodeProps}
          className={interactive ? "size-full border-0" : "pointer-events-none size-full border-0"}
        />
      </div>
    );
  }

  if (node.kind === "video") {
    return (
      <video
        ref={videoRef}
        src={resolvedSrc}
        poster={resolvedPoster || undefined}
        autoPlay={node.autoplay && !reducedMotion}
        loop={node.loop}
        muted={node.muted}
        controls={interactive && node.controls}
        playsInline
        aria-label={node.title || node.name || "Embedded video"}
        data-paprika-embed="video"
        style={{ width: "100%", height: "100%", objectFit: node.fit, display: "block" }}
      />
    );
  }

  if (node.kind === "lottie" && parsedLottie && parsedLottie.layers.length > 0) {
    return (
      <div className="size-full overflow-hidden" data-paprika-embed="lottie">
        <LottieSvgPlayer
          lottie={parsedLottie}
          fit={node.fit}
          autoplay={node.autoplay}
          loop={node.loop}
          speed={node.speed}
          reducedMotion={reducedMotion}
          title={node.title || node.name}
        />
      </div>
    );
  }

  if (resolvedPoster) {
    return (
      <div className="relative size-full overflow-hidden" data-paprika-embed={node.kind}>
        <img
          src={resolvedPoster}
          alt={node.title || node.name}
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: node.fit, display: "block" }}
        />
      </div>
    );
  }

  const metaParts: string[] = [];
  if (node.kind === "lottie" && parsedLottie) {
    metaParts.push(`${parsedLottie.w}×${parsedLottie.h} · ${Math.round(parsedLottie.fr)} fps`);
  }
  if (node.kind === "rive") {
    if (parsedRive?.valid) metaParts.push(`RIVE v${parsedRive.major}.${parsedRive.minor}`);
    if (node.artboard) metaParts.push(node.artboard);
    if (node.stateMachine) metaParts.push(node.stateMachine);
  }
  const Icon = node.kind === "lottie" ? Sparkles : node.kind === "rive" ? Clapperboard : node.kind === "code" ? Code2 : Film;

  return (
    <div
      className="flex size-full flex-col items-center justify-center gap-1.5 bg-surface p-3 text-center text-fg select-none"
      data-paprika-embed={node.kind}
      aria-label={node.title || node.name || node.kind}
    >
      <div className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-1 text-xs font-semibold tracking-wide uppercase">
        <Icon aria-hidden="true" className="size-3.5 text-accent" />
        <span>{node.kind}</span>
      </div>
      {node.title || node.name ? <span className="max-w-full truncate text-xs font-medium text-fg">{node.title || node.name}</span> : null}
      {metaParts.length > 0 ? <span className="max-w-full truncate text-xs text-muted">{metaParts.join(" · ")}</span> : null}
    </div>
  );
}
