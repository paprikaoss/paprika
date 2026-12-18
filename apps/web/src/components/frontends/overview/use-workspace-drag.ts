import { bindDrag, bindDragPreview, createAutoScroll, dragThreshold } from "@ui-sdk/core";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

export const rootDropId = "__none__";

export type WorkspaceDragOptions = {
  root: RefObject<HTMLElement | null>;
  selectedIds: ReadonlySet<string>;
  canDrag: boolean;
  dragLabel: (count: number) => string;
  onDropMove: (ids: readonly string[], projectId: string | null) => void;
};

/**
 * Pointer drag-and-drop from workspace cards onto sidebar projects (and the root "Workspaces" nav item).
 * Uses `@ui-sdk/core`'s `bindDrag`, `bindDragPreview` and `createAutoScroll` with zero React commits during
 * `pointermove`: hovered drop targets are highlighted via a DOM attribute and committed once on `onEnd`.
 */
export function useWorkspaceDrag({ root, selectedIds, canDrag, dragLabel, onDropMove }: WorkspaceDragOptions) {
  const [draggingIds, setDraggingIds] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef({ selectedIds, canDrag, dragLabel, onDropMove });
  latest.current = { selectedIds, canDrag, dragLabel, onDropMove };
  const stop = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const clearClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      stop.current?.();
      if (clearClickTimer.current !== null) clearTimeout(clearClickTimer.current);
    },
    [],
  );

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    if (clearClickTimer.current !== null) {
      clearTimeout(clearClickTimer.current);
      clearClickTimer.current = null;
    }
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      suppressClick.current = false;
      if (event.button !== 0 || !event.isPrimary) return;
      if (!latest.current.canDrag) return;
      const source = event.target instanceof Element ? event.target : null;
      const cardEl = source?.closest<HTMLElement>("li[data-workspace-id]");
      if (!cardEl || !root.current?.contains(cardEl)) return;
      if (cardEl.hasAttribute("data-damaged")) return;
      if (source?.closest("input, textarea, [data-card-select], [data-card-favorite], [aria-haspopup]")) return;
      const id = cardEl.dataset.workspaceId;
      if (!id) return;

      let preview: ReturnType<typeof bindDragPreview> | null = null;
      let hoveredEl: HTMLElement | null = null;
      let targetProjectId: string | null = null;
      let started = false;
      let movingIds: string[] = [id];
      let last = { x: event.clientX, y: event.clientY };

      const clearHover = () => {
        if (hoveredEl) {
          delete hoveredEl.dataset.dropTarget;
          hoveredEl = null;
        }
        targetProjectId = null;
      };

      const aim = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-project-drop-id]");
        const dropId = hit && root.current?.contains(hit) ? hit.dataset.projectDropId : undefined;
        if (!hit || !dropId) {
          clearHover();
          return;
        }
        if (hoveredEl !== hit) {
          if (hoveredEl) delete hoveredEl.dataset.dropTarget;
          hoveredEl = hit;
          hit.dataset.dropTarget = "true";
        }
        targetProjectId = dropId;
      };

      const scroll = createAutoScroll({ edge: 28, speed: 12, ignore: () => preview?.el, onScroll: () => aim(last.x, last.y) });

      const end = () => {
        scroll.stop();
        clearHover();
        preview?.remove();
        preview = null;
        if (started) setDraggingIds(new Set());
        stop.current = null;
      };

      const release = bindDrag(cardEl, event.nativeEvent, {
        threshold: dragThreshold,
        cancelOnEscape: true,
        onStart: () => {
          started = true;
          suppressClick.current = true;
          const sel = latest.current.selectedIds;
          movingIds = sel.has(id) && sel.size > 1 ? [...sel] : [id];
          setDraggingIds(new Set(movingIds));
          preview = bindDragPreview(cardEl, { x: event.clientX, y: event.clientY });
          preview.el.classList.add("opacity-85", "shadow-popover", "rounded-xl");
          if (movingIds.length > 1) {
            const badge = document.createElement("div");
            badge.textContent = latest.current.dragLabel(movingIds.length);
            badge.className = "pointer-events-none absolute top-2 end-2 rounded-full bg-select-pill px-2.5 py-0.5 text-xs font-semibold text-on-select-pill shadow-sm";
            preview.el.style.position = "fixed";
            preview.el.appendChild(badge);
          }
        },
        onMove: ({ x, y }) => {
          last = { x, y };
          preview?.move(x, y);
          scroll.update(x, y);
          aim(x, y);
        },
        onEnd: (_event, canceled) => {
          const drop = targetProjectId;
          const ids = movingIds;
          end();
          if (started) {
            if (clearClickTimer.current !== null) clearTimeout(clearClickTimer.current);
            clearClickTimer.current = setTimeout(() => {
              suppressClick.current = false;
              clearClickTimer.current = null;
            }, 0);
          }
          if (canceled || !drop) return;
          latest.current.onDropMove(ids, drop === rootDropId ? null : drop);
        },
      });

      stop.current = () => {
        release();
        end();
      };
    },
    [root],
  );

  return { draggingIds, onPointerDown, onClickCapture };
}
