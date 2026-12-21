import {
  frameComposer,
  rigWorldBones,
  spriteOnionRaster,
  spriteRaster,
  type Document,
  type FrameComposer,
  type SpriteOnionOptions,
  type SpriteRaster,
} from "@paprika/core";
import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { useOverlayValue } from "../overlay-bus";
import {
  UI_PIXEL,
  UI_PIXEL_SELECTION_PREVIEW,
  type PixelDraft,
  type PixelSelectionPreview,
} from "../pixel/draft";
import { selectionOutlinePath } from "../pixel/stroke";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import { placeBox, placeScreenBox } from "./place";
import { screenRing } from "./stroke";
import { useDocVersion } from "./use-doc-version";

const LAYER_CSS: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  imageRendering: "pixelated",
};

// `willReadFrequently` keeps pixel-edit upload canvases in software so WebKitGTK does not promote them to accelerated
// compositing layers that overlap-promote `[data-canvas-overlays]` (or hide sibling grid/ring layers) when zoomed.
const PIXEL_CTX_OPTS: CanvasRenderingContext2DSettings = { willReadFrequently: true };

type Live = {
  doc: Document;
  spriteId: string;
  frame: number;
  composer: FrameComposer;
  image: ImageData;
  drawn: Set<number>;
};

function paintDraft(
  canvas: HTMLCanvasElement | null,
  live: Live,
  draft: PixelDraft,
) {
  const ctx = canvas?.getContext("2d", PIXEL_CTX_OPTS);
  if (!canvas || !ctx) return;
  const { composer, image, drawn } = live;
  const W = composer.width;
  let x0 = W;
  let y0 = composer.height;
  let x1 = -1;
  let y1 = -1;
  const touch = (key: number) => {
    const x = key % W;
    const y = (key - x) / W;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    return { x, y };
  };
  for (const key of drawn) {
    if (draft.stroke.cells.has(key)) continue;
    touch(key);
    image.data.set(composer.data.subarray(key * 4, key * 4 + 4), key * 4);
  }
  drawn.clear();
  for (const [key, value] of draft.stroke.cells) {
    const { x, y } = touch(key);
    composer.pixel(x, y, draft.layerId, value, image.data);
    drawn.add(key);
  }
  if (x1 < 0) return;
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== composer.height) canvas.height = composer.height;
  ctx.putImageData(image, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

type Drawn = {
  doc: Document;
  spriteId: string;
  frame: number;
  raster: SpriteRaster;
};

function draw(
  canvas: HTMLCanvasElement | null,
  doc: Document,
  spriteId: string,
  frame: number | null,
): Drawn | null {
  const ctx = canvas?.getContext("2d", PIXEL_CTX_OPTS);
  if (!canvas || !ctx) return null;
  if (frame === null) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return null;
  }
  let raster: SpriteRaster;
  try {
    raster = spriteRaster(doc, spriteId, frame);
  } catch {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return null;
  }
  if (canvas.width !== raster.width) canvas.width = raster.width;
  if (canvas.height !== raster.height) canvas.height = raster.height;
  ctx.putImageData(
    new ImageData(
      new Uint8ClampedArray(raster.data),
      raster.width,
      raster.height,
    ),
    0,
    0,
  );
  return { doc, spriteId, frame, raster };
}

function drawOnion(
  canvas: HTMLCanvasElement | null,
  doc: Document,
  spriteId: string,
  frame: number,
  options: SpriteOnionOptions | null,
) {
  const ctx = canvas?.getContext("2d", PIXEL_CTX_OPTS);
  if (!canvas || !ctx) return;
  if (!options) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  let raster: SpriteRaster;
  try {
    raster = spriteOnionRaster(doc, spriteId, frame, options);
  } catch {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (canvas.width !== raster.width) canvas.width = raster.width;
  if (canvas.height !== raster.height) canvas.height = raster.height;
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

export function PixelEditOverlay() {
  const rt = useCanvasRuntime();
  const pixel = useCanvasState((s) => s.pixel);
  const draft = useOverlayValue<PixelDraft>(UI_PIXEL);
  const selectionPreview = useOverlayValue<PixelSelectionPreview>(
    UI_PIXEL_SELECTION_PREVIEW,
  );
  const version = useDocVersion();
  const box = useRef<HTMLDivElement>(null);
  const border = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLCanvasElement>(null);
  const onion = useRef<HTMLCanvasElement>(null);
  const live = useRef<Live | null>(null);
  const shown = useRef<Drawn | null>(null);
  const doc = rt.doc();
  const sprite = pixel ? doc.nodes[pixel.spriteId] : undefined;
  const grid =
    sprite?.type === "sprite"
      ? { w: sprite.gridWidth, h: sprite.gridHeight }
      : null;

  const place = useCallback(() => {
    const measured = pixel ? rt.measure(pixel.spriteId) : null;
    placeBox(box.current, measured);
    placeScreenBox(border.current, measured);
  }, [rt, pixel, version]);

  useLayoutEffect(place, [place]);
  useEffect(place, [place]);

  useLayoutEffect(() => {
    if (!pixel || !grid) return;
    const mine =
      draft && draft.layerId === pixel.layerId && draft.frame === pixel.frame
        ? draft
        : null;
    if (!mine) {
      live.current = null;
      shown.current = draw(main.current, doc, pixel.spriteId, pixel.frame);
      return;
    }
    let state = live.current;
    if (
      !state ||
      state.doc !== doc ||
      state.spriteId !== pixel.spriteId ||
      state.frame !== pixel.frame
    ) {
      try {
        const last = shown.current;
        const raster =
          last &&
          last.doc === doc &&
          last.spriteId === pixel.spriteId &&
          last.frame === pixel.frame
            ? last.raster
            : undefined;
        const composer = frameComposer(
          doc,
          pixel.spriteId,
          pixel.frame,
          raster,
        );
        state = {
          doc,
          spriteId: pixel.spriteId,
          frame: pixel.frame,
          composer,
          image: new ImageData(
            new Uint8ClampedArray(composer.data),
            composer.width,
            composer.height,
          ),
          drawn: new Set(),
        };
      } catch {
        return;
      }
      live.current = state;
    }
    paintDraft(main.current, state, mine);
  }, [doc, pixel, draft, grid]);

  useLayoutEffect(() => {
    if (!pixel || !grid) return;
    if (!pixel.onion) {
      drawOnion(onion.current, doc, pixel.spriteId, pixel.frame, null);
      return;
    }
    const s = pixel.onionSettings;
    const tag =
      sprite?.type === "sprite"
        ? sprite.tags.find(
            (t) =>
              pixel.frame >= Math.min(t.from, t.to) &&
              pixel.frame <= Math.max(t.from, t.to),
          )?.name
        : undefined;
    drawOnion(onion.current, doc, pixel.spriteId, pixel.frame, {
      before: s?.before ?? 1,
      after: s?.after ?? 1,
      opacity: s?.opacity ?? 0.35,
      tint: s?.tint ?? true,
      loop: s?.loop ?? false,
      includeCurrent: false,
      ...(s?.loop && tag ? { tag } : {}),
    });
  }, [doc, pixel, grid, sprite]);

  if (!pixel || !grid) return null;
  const line = "color-mix(in srgb, var(--color-fg) 22%, transparent)";
  const width = "calc(1px / var(--view-zoom, 1))";
  const bones =
    (pixel.rig ?? true) && sprite?.type === "sprite" && sprite.rig && sprite.rig.bones.length > 0
      ? rigWorldBones(sprite.rig, pixel.frame)
      : null;
  const rJoint = Math.max(0.28, Math.min(grid.w, grid.h) * 0.024);
  const rTip = rJoint * 0.85;
  return (
    <>
    <div
      ref={box}
      data-testid="pixel-edit"
      data-pixel-edit={pixel.spriteId}
      aria-hidden
      className="pointer-events-none absolute hidden"
      style={{
        transformOrigin: "center",
        backgroundImage:
          "repeating-conic-gradient(var(--color-checker) 0 25%, var(--color-checker-bg) 0 50%)",
        backgroundSize: `calc(200% / ${grid.w}) calc(200% / ${grid.h})`,
      }}
    >
      <canvas
        ref={onion}
        data-pixel-onion=""
        style={LAYER_CSS}
      />
      <canvas
        ref={main}
        data-pixel-frame={pixel.frame}
        style={LAYER_CSS}
      />
      {pixel.grid && (
        <div
          data-pixel-grid=""
          style={{
            ...LAYER_CSS,
            backgroundImage: `linear-gradient(to right, ${line} ${width}, transparent ${width}), linear-gradient(to bottom, ${line} ${width}, transparent ${width})`,
            backgroundSize: `calc(100% / ${grid.w}) calc(100% / ${grid.h})`,
          }}
        />
      )}
      {(pixel.symmetryX || pixel.symmetryY) && (
        <svg
          data-pixel-symmetry=""
          viewBox={`0 0 ${grid.w} ${grid.h}`}
          preserveAspectRatio="none"
          style={LAYER_CSS}
        >
          {pixel.symmetryX && (
            <line
              data-pixel-symmetry-x=""
              x1={grid.w / 2}
              y1={0}
              x2={grid.w / 2}
              y2={grid.h}
              stroke="var(--color-select-brand)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {pixel.symmetryY && (
            <line
              data-pixel-symmetry-y=""
              x1={0}
              y1={grid.h / 2}
              x2={grid.w}
              y2={grid.h / 2}
              stroke="var(--color-accent)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
      {(pixel.selection || selectionPreview) && (
        <svg
          data-pixel-selection=""
          viewBox={`0 0 ${grid.w} ${grid.h}`}
          preserveAspectRatio="none"
          style={LAYER_CSS}
        >
          {selectionPreview?.kind === "rect" ? (
            <rect
              x={Math.min(selectionPreview.a.x, selectionPreview.b.x)}
              y={Math.min(selectionPreview.a.y, selectionPreview.b.y)}
              width={
                Math.abs(selectionPreview.b.x - selectionPreview.a.x) + 1
              }
              height={
                Math.abs(selectionPreview.b.y - selectionPreview.a.y) + 1
              }
              fill="color-mix(in srgb, var(--color-select-brand) 14%, transparent)"
              stroke="var(--color-select-brand)"
              strokeWidth={1.5}
              strokeDasharray="4 2"
              vectorEffect="non-scaling-stroke"
            />
          ) : selectionPreview?.kind === "lasso" &&
            selectionPreview.points.length >= 2 ? (
            <polyline
              points={selectionPreview.points
                .map((pt) => `${pt.x + 0.5},${pt.y + 0.5}`)
                .join(" ")}
              fill="color-mix(in srgb, var(--color-select-brand) 14%, transparent)"
              stroke="var(--color-select-brand)"
              strokeWidth={1.5}
              strokeDasharray="4 2"
              vectorEffect="non-scaling-stroke"
            />
          ) : (() => {
              const sel =
                selectionPreview?.kind === "move"
                  ? selectionPreview.selection
                  : pixel.selection;
              if (!sel || sel.width !== grid.w || sel.height !== grid.h)
                return null;
              const dx =
                selectionPreview?.kind === "move" ? selectionPreview.dx : 0;
              const dy =
                selectionPreview?.kind === "move" ? selectionPreview.dy : 0;
              const d = selectionOutlinePath(sel, dx, dy);
              if (!d) return null;
              return (
                <g>
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--color-panel)"
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--color-select-brand)"
                    strokeWidth={1.5}
                    strokeDasharray="4 2"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })()}
        </svg>
      )}
      {sprite?.type === "sprite" &&
        sprite.slices &&
        sprite.slices.length > 0 && (
          <svg
            data-pixel-slices=""
            viewBox={`0 0 ${grid.w} ${grid.h}`}
            preserveAspectRatio="none"
            style={{ ...LAYER_CSS, overflow: "visible" }}
          >
            {sprite.slices.map((sl) => {
              const stroke =
                sl.kind === "hitbox"
                  ? "var(--color-red-ink)"
                  : sl.kind === "hurtbox"
                    ? "var(--color-accent)"
                    : "var(--color-select-brand)";
              const pivSize = Math.max(0.4, Math.min(grid.w, grid.h) * 0.04);
              return (
                <g key={sl.id} data-pixel-slice={sl.id}>
                  <rect
                    x={sl.x}
                    y={sl.y}
                    width={sl.w}
                    height={sl.h}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={1.5}
                    strokeDasharray={sl.kind === "anchor" ? "2 2" : undefined}
                    vectorEffect="non-scaling-stroke"
                  />
                  {sl.pivot && (
                    <>
                      <line
                        x1={sl.pivot.x - pivSize}
                        y1={sl.pivot.y}
                        x2={sl.pivot.x + pivSize}
                        y2={sl.pivot.y}
                        stroke={stroke}
                        strokeWidth={1.75}
                        vectorEffect="non-scaling-stroke"
                      />
                      <line
                        x1={sl.pivot.x}
                        y1={sl.pivot.y - pivSize}
                        x2={sl.pivot.x}
                        y2={sl.pivot.y + pivSize}
                        stroke={stroke}
                        strokeWidth={1.75}
                        vectorEffect="non-scaling-stroke"
                      />
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      {bones && (
        <svg
          data-pixel-rig=""
          viewBox={`0 0 ${grid.w} ${grid.h}`}
          preserveAspectRatio="none"
          style={{ ...LAYER_CSS, overflow: "visible" }}
        >
          {bones.map((b) => {
            const selected = pixel.boneId === b.id;
            const stroke = selected ? "var(--color-select-brand)" : "var(--color-fg)";
            return (
              <g key={b.id} data-pixel-bone={b.id} data-selected={selected ? "true" : undefined}>
                <line
                  x1={b.x}
                  y1={b.y}
                  x2={b.tipX}
                  y2={b.tipY}
                  stroke="var(--color-panel)"
                  strokeWidth={selected ? 4.5 : 3.5}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={b.x}
                  y1={b.y}
                  x2={b.tipX}
                  y2={b.tipY}
                  stroke={stroke}
                  strokeWidth={selected ? 2.5 : 1.75}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={b.x}
                  cy={b.y}
                  r={rJoint}
                  fill="var(--color-panel)"
                  stroke={stroke}
                  strokeWidth={selected ? 2.25 : 1.5}
                  vectorEffect="non-scaling-stroke"
                />
                {b.length > 0 && (
                  <circle
                    cx={b.tipX}
                    cy={b.tipY}
                    r={rTip}
                    fill={stroke}
                    stroke="var(--color-panel)"
                    strokeWidth={1.25}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
    <div
      ref={border}
      data-pixel-border=""
      aria-hidden
      className="pointer-events-none absolute hidden"
      style={screenRing(1.5, "var(--color-select-brand)")}
    />
    </>
  );
}
