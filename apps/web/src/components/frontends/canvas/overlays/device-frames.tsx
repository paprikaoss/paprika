import { resolveDeviceBezel, type DeviceBezelGeometry, type DeviceFrameSpec, type Document, type Node } from "@paprika/core";
import { memo, useCallback, useSyncExternalStore } from "react";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";

type FrameNode = Extract<Node, { type: "frame" }>;

/**
 * Resolves a user-supplied custom bezel `assetId` against `doc.assets` (or a direct safe URL/data URI).
 * Hook for future custom bezel uploads and libraries (PAP-A-107).
 */
export function resolveCustomBezelAsset(doc: Document, spec: DeviceFrameSpec): { assetSrc?: string } | null {
  const id = spec.assetId?.trim();
  if (!id) return null;
  if (id.startsWith("$")) {
    const key = id.slice(1);
    const src = doc.assets?.[key];
    return src ? { assetSrc: src } : null;
  }
  if (id.startsWith("data:image/") || id.startsWith("https://")) {
    return { assetSrc: id };
  }
  return null;
}

/** SVG path for a rounded rectangle (clockwise) usable in even-odd cutout paths. */
function roundedRectPath(x: number, y: number, w: number, h: number, rTop: number, rBottom = rTop): string {
  const rt = Math.max(0, Math.min(rTop, w / 2, h / 2));
  const rb = Math.max(0, Math.min(rBottom, w / 2, h / 2));
  return [
    `M ${x + rt} ${y}`,
    `H ${x + w - rt}`,
    rt > 0 ? `A ${rt} ${rt} 0 0 1 ${x + w} ${y + rt}` : "",
    `V ${y + h - rb}`,
    rb > 0 ? `A ${rb} ${rb} 0 0 1 ${x + w - rb} ${y + h}` : "",
    `H ${x + rb}`,
    rb > 0 ? `A ${rb} ${rb} 0 0 1 ${x} ${y + h - rb}` : "",
    `V ${y + rt}`,
    rt > 0 ? `A ${rt} ${rt} 0 0 1 ${x + rt} ${y}` : "",
    "Z",
  ]
    .filter(Boolean)
    .join(" ");
}

function BezelStand({ bezel, outerW, outerH, padX }: { bezel: DeviceBezelGeometry; outerW: number; outerH: number; padX: number }) {
  if (bezel.stand === "notebook") {
    const deckW = outerW + padX * 2;
    const deckH = 22;
    const lipW = Math.min(140, outerW * 0.16);
    const lipX = (deckW - lipW) / 2;
    return (
      <g data-device-stand="notebook">
        <path
          d={`M 4 ${outerH} H ${deckW - 4} Q ${deckW} ${outerH} ${deckW} ${outerH + 4} V ${outerH + deckH - 8} Q ${deckW} ${outerH + deckH} ${deckW - 18} ${outerH + deckH} H 18 Q 0 ${outerH + deckH} 0 ${outerH + deckH - 8} V ${outerH + 4} Q 0 ${outerH} 4 ${outerH} Z`}
          fill="var(--color-bezel-stand)"
          stroke="var(--color-bezel-edge)"
          strokeWidth={1.5}
        />
        <rect x={lipX} y={outerH} width={lipW} height={6} rx={3} fill="var(--color-bezel)" />
      </g>
    );
  }
  if (bezel.stand === "desktop") {
    const cx = padX + outerW / 2;
    const neckW = Math.max(76, Math.min(180, outerW * 0.14));
    const neckH = bezel.kind === "desktop-mac" ? 86 : 74;
    const baseW = Math.max(180, Math.min(360, outerW * 0.28));
    const baseH = 14;
    const topHalf = neckW * 0.42;
    const botHalf = neckW * 0.56;
    return (
      <g data-device-stand="desktop">
        <path
          d={`M ${cx - topHalf} ${outerH} H ${cx + topHalf} L ${cx + botHalf} ${outerH + neckH} H ${cx - botHalf} Z`}
          fill="var(--color-bezel-stand)"
          stroke="var(--color-bezel-edge)"
          strokeWidth={1.5}
        />
        <rect
          x={cx - baseW / 2}
          y={outerH + neckH - 2}
          width={baseW}
          height={baseH}
          rx={6}
          fill="var(--color-bezel-stand)"
          stroke="var(--color-bezel-edge)"
          strokeWidth={1.5}
        />
      </g>
    );
  }
  return null;
}

function BezelNotch({ bezel, screenX, screenY, screenW }: { bezel: DeviceBezelGeometry; screenX: number; screenY: number; screenW: number }) {
  const cx = screenX + screenW / 2;
  if (bezel.notch === "pill") {
    const pillW = Math.min(112, screenW * 0.34);
    const pillH = 26;
    return (
      <g data-device-notch="pill">
        <rect x={cx - pillW / 2} y={screenY + 12} width={pillW} height={pillH} rx={pillH / 2} fill="var(--color-bezel-inner)" />
        <circle cx={cx + pillW * 0.24} cy={screenY + 12 + pillH / 2} r={4.5} fill="var(--color-bezel-hardware)" />
      </g>
    );
  }
  if (bezel.notch === "hole") {
    return (
      <g data-device-notch="hole">
        <circle cx={cx} cy={screenY + 18} r={7.5} fill="var(--color-bezel-inner)" />
        <circle cx={cx} cy={screenY + 18} r={3.5} fill="var(--color-bezel-hardware)" />
      </g>
    );
  }
  if (bezel.notch === "camera-dot" && bezel.inset.top >= 12) {
    return (
      <g data-device-notch="camera-dot">
        <circle cx={cx} cy={bezel.inset.top / 2} r={4} fill="var(--color-bezel-inner)" stroke="var(--color-bezel-edge)" strokeWidth={1} />
      </g>
    );
  }
  return null;
}

function SafeAreaGuides({ bezel, screenX, screenY, screenW, screenH }: { bezel: DeviceBezelGeometry; screenX: number; screenY: number; screenW: number; screenH: number }) {
  const topH = Math.min(bezel.safeTop, screenH * 0.35);
  const botH = Math.min(bezel.safeBottom, screenH * 0.35);
  const showHomeBar = bezel.kind === "ios-phone" || bezel.kind === "android-phone" || bezel.kind === "ios-tablet" || bezel.kind === "android-tablet";
  const barW = Math.min(134, screenW * 0.36);
  return (
    <g data-device-safe-area="">
      {topH > 0 ? (
        <>
          <rect x={screenX} y={screenY} width={screenW} height={topH} fill="var(--color-red)" fillOpacity={0.12} />
          <line
            x1={screenX}
            y1={screenY + topH}
            x2={screenX + screenW}
            y2={screenY + topH}
            stroke="var(--color-red)"
            strokeOpacity={0.65}
            strokeWidth={1}
            strokeDasharray="6 4"
          />
        </>
      ) : null}
      {botH > 0 ? (
        <>
          <rect x={screenX} y={screenY + screenH - botH} width={screenW} height={botH} fill="var(--color-red)" fillOpacity={0.12} />
          <line
            x1={screenX}
            y1={screenY + screenH - botH}
            x2={screenX + screenW}
            y2={screenY + screenH - botH}
            stroke="var(--color-red)"
            strokeOpacity={0.65}
            strokeWidth={1}
            strokeDasharray="6 4"
          />
          {showHomeBar ? (
            <rect
              x={screenX + (screenW - barW) / 2}
              y={screenY + screenH - Math.max(10, botH * 0.36)}
              width={barW}
              height={4.5}
              rx={2.25}
              fill="var(--color-red)"
              fillOpacity={0.65}
            />
          ) : null}
        </>
      ) : null}
    </g>
  );
}

const DeviceFrameOverlayItem = memo(function DeviceFrameOverlayItem({ id }: { id: string }) {
  const rt = useCanvasRuntime();
  const subscribe = useCallback((listener: () => void) => rt.index.subscribe(id, listener), [rt, id]);
  const read = useCallback(() => rt.index.snapshot(id), [rt, id]);
  const { node } = useSyncExternalStore(subscribe, read, read);
  const patch = useCanvasState((s) => s.preview[id]);

  if (!node || node.type !== "frame" || !node.visible || !node.deviceFrame) return null;

  const frame = node as FrameNode;
  const spec = frame.deviceFrame;
  if (!spec) return null;

  const x = patch?.x ?? frame.x;
  const y = patch?.y ?? frame.y;
  const w = typeof (patch?.width ?? frame.width) === "number" ? ((patch?.width ?? frame.width) as number) : 0;
  const h = typeof (patch?.height ?? frame.height) === "number" ? ((patch?.height ?? frame.height) as number) : 0;
  if (w <= 0 || h <= 0) return null;

  const bezel = resolveDeviceBezel(spec, (s) => resolveCustomBezelAsset(rt.doc(), s));
  const { inset } = bezel;
  const outerW = w + inset.left + inset.right;
  const outerH = h + inset.top + inset.bottom;

  const padX = bezel.stand === "notebook" ? Math.max(44, Math.round(w * 0.07)) : 0;
  const standExtraH = bezel.stand === "notebook" ? 26 : bezel.stand === "desktop" ? 104 : 0;
  const svgW = outerW + padX * 2;
  const svgH = outerH + standExtraH;

  const screenX = padX + inset.left;
  const screenY = inset.top;
  const bottomOuterRadius = bezel.stand === "notebook" ? 4 : bezel.outerRadius;
  const outerPath = roundedRectPath(padX, 0, outerW, outerH, bezel.outerRadius, bottomOuterRadius);
  const innerPath = roundedRectPath(screenX, screenY, w, h, bezel.screenRadius);
  const shellPath = `${outerPath} ${innerPath}`;

  const rotation = frame.rotation ?? 0;
  const originX = screenX + w / 2;
  const originY = screenY + h / 2;
  const showSideButtons = bezel.kind === "ios-phone" || bezel.kind === "android-phone";

  return (
    <div
      data-device-frame={id}
      data-device-kind={spec.kind}
      data-device-safe-area={spec.safeArea ? "on" : undefined}
      className="pointer-events-none absolute select-none"
      style={{
        left: x - inset.left - padX,
        top: y - inset.top,
        width: svgW,
        height: svgH,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: rotation ? `${originX}px ${originY}px` : undefined,
      }}
    >
      <svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} className="block overflow-visible">
        {spec.kind === "custom" ? (
          bezel.customAssetSrc ? (
            <image
              data-device-custom-asset={spec.assetId}
              href={bezel.customAssetSrc}
              x={padX}
              y={0}
              width={outerW}
              height={outerH}
              preserveAspectRatio="none"
            />
          ) : (
            <path
              data-device-custom-placeholder=""
              d={shellPath}
              fillRule="evenodd"
              fill="var(--color-bezel)"
              fillOpacity={0.22}
              stroke="var(--color-bezel-edge)"
              strokeWidth={1.5}
              strokeDasharray="8 6"
            />
          )
        ) : (
          <>
            {/* Hardware side keys on phone bezels */}
            {showSideButtons ? (
              <g fill="var(--color-bezel-hardware)">
                <rect x={padX - 3} y={Math.min(outerH * 0.24, 170)} width={3} height={46} rx={1.5} />
                <rect x={padX - 3} y={Math.min(outerH * 0.24, 170) + 58} width={3} height={46} rx={1.5} />
                <rect x={padX + outerW} y={Math.min(outerH * 0.28, 200)} width={3} height={68} rx={1.5} />
              </g>
            ) : null}
            {/* Original Paprika geometric bezel body with even-odd viewport cutout */}
            <path d={shellPath} fillRule="evenodd" fill="var(--color-bezel)" />
            <path d={outerPath} fill="none" stroke="var(--color-bezel-edge)" strokeWidth={2} />
            <path d={innerPath} fill="none" stroke="var(--color-bezel-inner)" strokeWidth={1.5} />
            {/* Subtle chin indicator on desktop-mac */}
            {bezel.kind === "desktop-mac" ? (
              <circle cx={padX + outerW / 2} cy={outerH - inset.bottom / 2} r={7} fill="var(--color-bezel-hardware)" />
            ) : null}
            <BezelNotch bezel={bezel} screenX={screenX} screenY={screenY} screenW={w} />
            <BezelStand bezel={bezel} outerW={outerW} outerH={outerH} padX={padX} />
          </>
        )}
        {spec.safeArea ? <SafeAreaGuides bezel={bezel} screenX={screenX} screenY={screenY} screenW={w} screenH={h} /> : null}
      </svg>
    </div>
  );
});

/** Decorative device bezels and safe-area guides rendered around root frames that opt into `deviceFrame` (PAP-A-107). */
export function DeviceFramesOverlay() {
  const { index } = useCanvasRuntime();
  const roots = useSyncExternalStore(index.subscribeRoots, index.roots, index.roots);
  return (
    <>
      {roots.map((id) => (
        <DeviceFrameOverlayItem key={id} id={id} />
      ))}
    </>
  );
}
