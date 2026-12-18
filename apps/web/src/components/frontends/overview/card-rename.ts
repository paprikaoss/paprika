import { useHotkey } from "@tanstack/react-hotkeys";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { OverviewRegion } from "./store";

/**
 * What a card needs to rename in place and to give its open button to the grid's focus map: F2 starts, Enter or blur commits,
 * Escape cancels, and the focus goes back to the card's button when it was inside the card. Delete asks to delete when allowed.
 */
export function useCardRename(
  id: string,
  name: string,
  buttons: RefObject<Map<string, HTMLButtonElement>>,
  onRename: (id: string, name: string) => void,
  onRequestDelete: ((id: string) => void) | null,
  canRename = true,
) {
  const actions = OverviewRegion.useRegionActions();
  const renaming = OverviewRegion.useRegion((s) => s.renamingId === id);
  const item = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const settled = useRef(false);
  const returnFocus = useRef(false);

  const openRef = useCallback(
    (element: HTMLButtonElement | null) => {
      button.current = element;
      if (element) buttons.current.set(id, element);
      else buttons.current.delete(id);
    },
    [buttons, id],
  );

  useLayoutEffect(() => {
    if (renaming || !returnFocus.current) return;
    returnFocus.current = false;
    button.current?.focus();
  }, [renaming]);

  const startRename = () => {
    settled.current = false;
    actions.startRename(id);
  };

  const finishRename = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    returnFocus.current = item.current?.contains(document.activeElement) ?? false;
    actions.stopRename();
    const next = value?.trim();
    if (next && next !== name) onRename(id, next);
  };

  useHotkey("F2", startRename, { target: item, enabled: canRename && !renaming });
  useHotkey("Delete", () => onRequestDelete?.(id), { target: item, enabled: !renaming && onRequestDelete !== null });

  return { item, openRef, renaming, startRename, finishRename };
}
