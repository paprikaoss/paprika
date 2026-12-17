import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AgentStack } from "@/components/ui/agent-stack";
import { PageItem } from "@/components/ui/page-item";
import { Spinner } from "@/components/ui/spinner";
import { PagesPanelRegion } from "./store";
import type { PageEntry } from "./types";

export type PageRowProps = {
  page: PageEntry;
  active: boolean;
  canDelete: boolean;
  canReorder: boolean;
  buttons: RefObject<Map<string, HTMLButtonElement>>;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRequestDelete: (page: PageEntry) => void;
  onMoveStep: (id: string, direction: "up" | "down") => void;
};

export function PageRow({ page, active, canDelete, canReorder, buttons, onOpen, onRename, onRequestDelete, onMoveStep }: PageRowProps) {
  const { t } = useTranslation();
  const actions = PagesPanelRegion.useRegionActions();
  const renaming = PagesPanelRegion.useRegion((s) => s.renamingId === page.id);
  const dragging = PagesPanelRegion.useRegion((s) => s.draggingId === page.id);
  const row = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const settled = useRef(false);
  const returnFocus = useRef(false);

  const selectRef = useCallback(
    (element: HTMLButtonElement | null) => {
      button.current = element;
      if (element) buttons.current.set(page.id, element);
      else buttons.current.delete(page.id);
    },
    [buttons, page.id],
  );

  useLayoutEffect(() => {
    if (renaming || !returnFocus.current) return;
    returnFocus.current = false;
    button.current?.focus();
  }, [renaming]);

  const startRename = () => {
    settled.current = false;
    actions.startRename(page.id);
  };

  const finishRename = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    returnFocus.current = row.current?.contains(document.activeElement) ?? false;
    actions.stopRename();
    const name = value?.trim();
    if (name && name !== page.name) onRename(page.id, name);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (renaming || event.nativeEvent.isComposing) return;
    if (event.key === "F2") {
      event.preventDefault();
      startRename();
      return;
    }
    if (canReorder && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target === button.current) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        onMoveStep(page.id, event.key === "ArrowUp" ? "up" : "down");
      }
    }
  };

  return (
    <PageItem
      ref={row}
      selectRef={selectRef}
      role="listitem"
      data-page-id={page.id}
      data-motion-key={page.id}
      name={page.name}
      active={active}
      renaming={renaming}
      dragging={dragging}
      renameLabel={t("frontends.pagesPanel.renamePage")}
      deleteLabel={t("frontends.pagesPanel.deletePage", { name: page.name })}
      aria-busy={page.loading || undefined}
      agents={
        page.loading ? (
          <Spinner label={t("frontends.pagesPanel.loadingPage", { name: page.name })} className="size-3.5" />
        ) : page.agents ? (
          <AgentStack count={page.agents} label={t("frontends.pagesPanel.agentsOnPage", { count: page.agents })} />
        ) : undefined
      }
      onSelect={() => onOpen(page.id)}
      onDoubleClick={startRename}
      onKeyDown={onKeyDown}
      onRename={finishRename}
      onRenameCancel={() => finishRename(null)}
      onDelete={canDelete ? () => onRequestDelete(page) : undefined}
    />
  );
}
