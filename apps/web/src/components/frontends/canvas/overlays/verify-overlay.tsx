import { AlertTriangle, Check, Eye } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { cn, focusRing } from "@/lib/utils";
import { useCollab, type CanvasVerifyOverlay } from "../collab";
import { coveredBox } from "../geometry";
import { useCanvasRuntime } from "../runtime";
import { ring } from "./stroke";
import { useDocVersion } from "./use-doc-version";

const BADGE_SCALE = { transformOrigin: "left bottom", scale: "calc(1 / var(--view-zoom))" } as const;

function VerifyOverlayActive({ items, onToggle }: { items: readonly CanvasVerifyOverlay[]; onToggle?: (frameId: string) => void }) {
  const rt = useCanvasRuntime();
  const docVersion = useDocVersion();
  const pageId = rt.pageId();
  const refs = useRef(new Map<string, { frame: HTMLElement | null; badge: HTMLElement | null }>());

  const shown = items.filter((item) => !item.pageId || item.pageId === pageId);

  useLayoutEffect(() => {
    for (const item of shown) {
      const el = refs.current.get(item.frameId);
      if (!el) continue;
      const measured = rt.measure(item.frameId);
      const box = measured ? coveredBox(measured) : null;
      const visible = box !== null && box.width > 0 && box.height > 0;
      if (el.frame) {
        el.frame.style.display = visible ? "block" : "none";
        if (box) {
          el.frame.style.left = `${box.x}px`;
          el.frame.style.top = `${box.y}px`;
          el.frame.style.width = `${box.width}px`;
          el.frame.style.height = `${box.height}px`;
        }
      }
      if (el.badge) {
        el.badge.style.display = visible ? "block" : "none";
        if (box) {
          el.badge.style.left = `${box.x}px`;
          el.badge.style.top = `${box.y}px`;
        }
      }
    }
  }, [rt, shown, docVersion]);

  if (shown.length === 0) return null;

  return (
    <div data-verify-overlay className="pointer-events-none absolute inset-0">
      {shown.map((item) => {
        const score = `${(item.similarity * 100).toFixed(1)}%`;
        const borderColor = item.ok ? "var(--color-green)" : "var(--color-red)";
        const bind = (key: "frame" | "badge") => (node: HTMLElement | null) => {
          const entry = refs.current.get(item.frameId) ?? { frame: null, badge: null };
          entry[key] = node;
          if (!entry.frame && !entry.badge) refs.current.delete(item.frameId);
          else refs.current.set(item.frameId, entry);
        };
        return (
          <div key={item.frameId}>
            <div
              ref={bind("frame")}
              data-verify-frame={item.frameId}
              className="pointer-events-none absolute overflow-hidden"
              style={{ display: "none", ...ring(2, borderColor) }}
            >
              {item.overlayActive && item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt=""
                  draggable={false}
                  data-verify-overlay-img={item.frameId}
                  style={{ opacity: item.opacity }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-fill"
                />
              ) : null}
            </div>
            <div
              ref={bind("badge")}
              style={{ display: "none", ...BADGE_SCALE }}
              className="pointer-events-none absolute z-10 -translate-y-[calc(100%+6px)]"
            >
              <div
                data-verify-frame-badge={item.frameId}
                className={cn(
                  "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold shadow-sm",
                  item.ok
                    ? "border-green bg-green-soft text-green-soft-ink"
                    : "border-red bg-red-soft text-red-soft-ink",
                )}
              >
                {item.ok ? (
                  <Check aria-hidden="true" className="size-3 shrink-0" />
                ) : (
                  <AlertTriangle aria-hidden="true" className="size-3 shrink-0" />
                )}
                <span className="whitespace-nowrap">
                  {item.screen} · {item.modeLabel}
                </span>
                <span className="font-bold tabular-nums">{score}</span>
                {item.imageUrl && onToggle ? (
                  <button
                    type="button"
                    aria-label={item.toggleLabel}
                    aria-pressed={item.overlayActive}
                    data-verify-frame-toggle={item.frameId}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggle(item.frameId);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold transition-colors",
                      focusRing,
                      item.overlayActive
                        ? "bg-action text-on-action"
                        : "border border-line bg-panel text-muted hover:text-fg",
                    )}
                  >
                    <Eye aria-hidden="true" className="size-3" />
                    <span>{item.layerLabel}</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Renders per-frame visual verification score badges and diff/capture overlays in world coordinates (PAP-A-153).
 * Returns null without subscribing to document mutations when no verification report is active.
 */
export function VerifyOverlay() {
  const rt = useCanvasRuntime();
  const items = useCollab(rt.collab, (c) => c.verify);
  const onToggle = useCollab(rt.collab, (c) => c.onVerifyToggle);
  if (items.length === 0) return null;
  return <VerifyOverlayActive items={items} onToggle={onToggle} />;
}
