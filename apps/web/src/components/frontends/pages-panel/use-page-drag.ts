import { bindDrag, bindDragPreview, createAutoScroll, dragThreshold } from "@ui-sdk/core";
import { useCallback, useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { PagesPanelRegion } from "./store";
import type { PageDropPosition, PageEntry, PageMove } from "./types";

type Target = { targetId: string; position: PageDropPosition };

export type PageDragOptions = {
  pages: readonly PageEntry[];
  wrapper: RefObject<HTMLElement | null>;
  overlay: RefObject<HTMLElement | null>;
  onReorder?: (move: PageMove) => void;
};

/** Returns true when dropping `movingId` before/after `targetId` would change the visible page order. */
export function canDropPage(pages: readonly PageEntry[], movingId: string, targetId: string, position: PageDropPosition): boolean {
  if (movingId === targetId) return false;
  const from = pages.findIndex((page) => page.id === movingId);
  const to = pages.findIndex((page) => page.id === targetId);
  if (from < 0 || to < 0) return false;
  if (position === "before" && to === from + 1) return false;
  if (position === "after" && to === from - 1) return false;
  return true;
}

export function usePageDrag({ pages, wrapper, overlay, onReorder }: PageDragOptions) {
  const store = PagesPanelRegion.useRegionStore();
  const actions = PagesPanelRegion.useRegionActions();
  const latest = useRef({ pages, onReorder });
  latest.current = { pages, onReorder };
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

  const hideOverlay = useCallback(() => {
    const el = overlay.current;
    if (el) el.dataset.mode = "none";
  }, [overlay]);

  const showOverlay = useCallback(
    (rowEl: HTMLElement, position: PageDropPosition) => {
      const el = overlay.current;
      const box = wrapper.current;
      if (!el || !box) return;
      const rect = rowEl.getBoundingClientRect();
      const base = box.getBoundingClientRect();
      const rtl = getComputedStyle(box).direction === "rtl";
      const start = rtl ? base.right - rect.right : rect.left - base.left;
      const top = rect.top - base.top;
      el.style.setProperty("--drop-start", `${start}px`);
      el.style.setProperty("--drop-top", `${position === "before" ? top : top + rect.height}px`);
      el.dataset.mode = "line";
    },
    [overlay, wrapper],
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
      const { pages: current, onReorder: reorder } = latest.current;
      if (!reorder || current.length < 2 || store.get().renamingId !== null) return;
      const source = event.target instanceof Element ? event.target : null;
      const rowEl = source?.closest<HTMLElement>("[data-page-id]");
      if (!rowEl || source?.closest("input, [data-page-delete]")) return;
      const id = rowEl.dataset.pageId as string;
      if (!current.some((page) => page.id === id)) return;

      let preview: ReturnType<typeof bindDragPreview> | null = null;
      let target: Target | null = null;
      let started = false;
      let last = { x: event.clientX, y: event.clientY };
      const scroll = createAutoScroll({ edge: 28, speed: 12, ignore: () => preview?.el, onScroll: () => aim(last.x, last.y) });

      function aim(x: number, y: number) {
        const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-page-id]");
        const hitId = hit && wrapper.current?.contains(hit) ? (hit.dataset.pageId as string) : null;
        if (!hit || !hitId) {
          target = null;
          hideOverlay();
          return;
        }
        const box = hit.getBoundingClientRect();
        const ratio = box.height > 0 ? (y - box.top) / box.height : 0.5;
        const position: PageDropPosition = ratio < 0.5 ? "before" : "after";
        if (!canDropPage(latest.current.pages, id, hitId, position)) {
          target = null;
          hideOverlay();
          return;
        }
        target = { targetId: hitId, position };
        showOverlay(hit, position);
      }

      const end = () => {
        scroll.stop();
        preview?.remove();
        preview = null;
        hideOverlay();
        actions.endDrag();
        stop.current = null;
      };

      const release = bindDrag(rowEl, event.nativeEvent, {
        threshold: dragThreshold,
        cancelOnEscape: true,
        onStart: () => {
          started = true;
          suppressClick.current = true;
          actions.startDrag(id);
          preview = bindDragPreview(rowEl, { x: event.clientX, y: event.clientY });
          preview.el.classList.add("opacity-80", "shadow-pin", "rounded-md", "bg-surface");
        },
        onMove: ({ x, y }) => {
          last = { x, y };
          preview?.move(x, y);
          scroll.update(x, y);
          aim(x, y);
        },
        onEnd: (_event, canceled) => {
          const drop = target;
          end();
          if (started) {
            if (clearClickTimer.current !== null) clearTimeout(clearClickTimer.current);
            clearClickTimer.current = setTimeout(() => {
              suppressClick.current = false;
              clearClickTimer.current = null;
            }, 0);
          }
          if (canceled || !drop) return;
          const now = latest.current.pages;
          if (!canDropPage(now, id, drop.targetId, drop.position)) return;
          latest.current.onReorder?.({ id, ...drop });
        },
      });
      stop.current = () => {
        release();
        end();
      };
    },
    [actions, hideOverlay, showOverlay, store, wrapper],
  );

  return { onPointerDown, onClickCapture };
}
