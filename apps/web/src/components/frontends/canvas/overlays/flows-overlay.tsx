import { collectPageFlowLinks, collectPageFlowStarts, layout, type Interaction, type LayoutBox } from "@paprika/core";
import { Play } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";

type EdgeAnchors = {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  mx: number;
  my: number;
  angle: number;
};

function computeFlowCurve(src: LayoutBox, dst: LayoutBox): EdgeAnchors {
  const srcCx = src.x + src.width / 2;
  const srcCy = src.y + src.height / 2;
  const dstCx = dst.x + dst.width / 2;
  const dstCy = dst.y + dst.height / 2;
  const dx = dstCx - srcCx;
  const dy = dstCy - srcCy;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (Math.abs(dx) >= Math.abs(dy) * 0.6) {
    const right = dx >= 0;
    sx = right ? src.x + src.width : src.x;
    sy = srcCy;
    tx = right ? dst.x : dst.x + dst.width;
    ty = dstCy;
    const pull = Math.max(48, Math.min(180, Math.abs(tx - sx) * 0.48));
    c1x = sx + (right ? pull : -pull);
    c1y = sy;
    c2x = tx + (right ? -pull : pull);
    c2y = ty;
  } else {
    const down = dy >= 0;
    sx = srcCx;
    sy = down ? src.y + src.height : src.y;
    tx = dstCx;
    ty = down ? dst.y : dst.y + dst.height;
    const pull = Math.max(48, Math.min(180, Math.abs(ty - sy) * 0.48));
    c1x = sx;
    c1y = sy + (down ? pull : -pull);
    c2x = tx;
    c2y = ty + (down ? -pull : pull);
  }

  // Midpoint of cubic Bezier at t = 0.5
  const mx = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx;
  const my = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty;
  const angle = Math.atan2(ty - c2y, tx - c2x) * (180 / Math.PI);
  return { sx, sy, tx, ty, c1x, c1y, c2x, c2y, mx, my, angle };
}

function badgeLabelOf(interaction: Interaction): string {
  const trigger = interaction.trigger === "key" && interaction.key ? interaction.key : interaction.trigger;
  if (interaction.action === "open-overlay") return `${trigger} · overlay`;
  if (interaction.action === "scroll-to") return `${trigger} · scroll`;
  if (interaction.action === "swap-variant") return `${trigger} · variant`;
  return trigger;
}

/**
 * Interactive flow noodles and Flow Start play pills rendered in world coordinates (PAP-A-221).
 * Subscribes only to `index.subscribeFlows`, so documents with no flows incur zero React commits and render null.
 */
export function FlowsOverlay() {
  const rt = useCanvasRuntime();
  const showFlows = useCanvasState((s) => s.showFlows);
  const flowsVersion = useSyncExternalStore(rt.index.subscribeFlows, rt.index.flowsVersion, rt.index.flowsVersion);

  if (!showFlows || flowsVersion === 0) return null;

  const doc = rt.doc();
  const pageId = rt.pageId();
  const starts = collectPageFlowStarts(doc, pageId);
  const links = collectPageFlowLinks(doc, pageId);
  if (starts.length === 0 && links.length === 0) return null;

  const boxes = layout(doc, pageId ? { rootId: pageId } : {});

  return (
    <div data-flows-overlay="" className="pointer-events-none absolute inset-0 overflow-visible">
      {links.length > 0 ? (
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={1} height={1}>
          {links.map((link) => {
            const src = boxes[link.sourceId];
            const dst = boxes[link.targetId];
            if (!src || !dst) return null;
            const c = computeFlowCurve(src, dst);
            return (
              <g key={link.id} data-flow-link={link.id} data-flow-action={link.interaction.action}>
                <path
                  d={`M ${c.sx} ${c.sy} C ${c.c1x} ${c.c1y}, ${c.c2x} ${c.c2y}, ${c.tx} ${c.ty}`}
                  fill="none"
                  stroke="var(--color-select)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray={link.interaction.action === "open-overlay" ? "6 4" : undefined}
                />
                <circle cx={c.sx} cy={c.sy} r={4.5} fill="var(--color-select)" stroke="var(--color-bg)" strokeWidth={1.5} />
                <polygon
                  points="-9,-4.5 1,0 -9,4.5"
                  fill="var(--color-select)"
                  transform={`translate(${c.tx}, ${c.ty}) rotate(${c.angle})`}
                />
              </g>
            );
          })}
        </svg>
      ) : null}

      {links.map((link) => {
        const src = boxes[link.sourceId];
        const dst = boxes[link.targetId];
        if (!src || !dst) return null;
        const c = computeFlowCurve(src, dst);
        return (
          <div
            key={`badge:${link.id}`}
            data-flow-badge={link.id}
            className="pointer-events-none absolute inline-flex items-center justify-center rounded-full border border-select bg-panel px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-select-ink select-none"
            style={{
              left: c.mx,
              top: c.my,
              transformOrigin: "center center",
              transform: "translate(-50%, -50%) scale(calc(1 / var(--view-zoom)))",
            }}
          >
            {badgeLabelOf(link.interaction)}
          </div>
        );
      })}

      {starts.map((entry) => {
        const box = boxes[entry.frameId];
        if (!box) return null;
        return (
          <button
            key={entry.frameId}
            type="button"
            data-flow-start-pill={entry.frameId}
            aria-label={rt.text("flows.startLabel", { name: entry.name })}
            className="pointer-events-auto absolute inline-flex cursor-pointer items-center justify-center gap-1 rounded-full bg-select-pill px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-on-select-pill shadow-sm transition-transform duration-(--motion-fast) ease-(--motion-ease-out) hover:scale-[1.03] motion-reduce:transition-none"
            style={{
              left: box.x,
              top: box.y,
              transformOrigin: "0 100%",
              transform: "translateY(calc(-100% - 26px / var(--view-zoom))) scale(calc(1 / var(--view-zoom)))",
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              rt.startPresent(entry.frameId);
            }}
          >
            <Play aria-hidden="true" className="size-3 fill-current" />
            <span>{entry.name}</span>
          </button>
        );
      })}
    </div>
  );
}
