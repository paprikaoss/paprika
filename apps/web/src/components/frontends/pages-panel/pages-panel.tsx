import { createMenuController } from "@ui-sdk/react/menu";
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SectionHeader } from "@/components/ui/section-header";
import { Tooltip } from "@/components/ui/tooltip";
import { booleanCodec } from "@/lib/persist";
import { usePersistedState } from "@/lib/use-persisted-state";
import { cn } from "@/lib/utils";
import { PageItem } from "@/components/ui/page-item";
import { DesignSystemIcon } from "@/components/ui/design-system-icon";
import { PageRow } from "./page-row";
import { initialPagesPanelState, PagesPanelRegion } from "./store";
import type { PageEntry, PagesPanelProps } from "./types";

export function PagesPanel(props: PagesPanelProps) {
  return (
    <PagesPanelRegion.Provider initial={initialPagesPanelState}>
      <PagesPanelView {...props} />
    </PagesPanelRegion.Provider>
  );
}

type PendingFocus = { removedId: string; targetId: string | null };

function PagesPanelView({
  pages,
  activePageId = null,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onCopyLink,
  onMoveToLibrary,
  designSystem,
  open,
  defaultOpen = true,
  onOpenChange,
  storageKey,
  listMaxHeight = 104,
  fill = false,
  headingId,
  badge,
  emptyLabel,
  className,
}: PagesPanelProps) {
  const { t } = useTranslation();
  const store = PagesPanelRegion.useRegionStore();
  const actions = PagesPanelRegion.useRegionActions();
  const deletingId = PagesPanelRegion.useRegion((s) => s.deletingId);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const createButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const [menu] = useState(() => createMenuController<string>());
  const [storedOpen, setStoredOpen] = usePersistedState(storageKey, defaultOpen, booleanCodec);
  const isOpen = open ?? storedOpen;

  const changeOpen = (next: boolean) => {
    if (open === undefined) setStoredOpen(next);
    onOpenChange?.(next);
  };

  const deletePage = (id: string) => {
    const index = pages.findIndex((page) => page.id === id);
    const neighbour = pages[index + 1] ?? pages[index - 1];
    pendingFocus.current = { removedId: id, targetId: neighbour?.id ?? null };
    onDelete(id);
  };
  const requestDelete = (page: PageEntry) => {
    if (page.hasContent) actions.askDelete(page.id);
    else deletePage(page.id);
  };

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || deletingId !== null || pages.some((page) => page.id === pending.removedId)) return;
    pendingFocus.current = null;
    const neighbour = pending.targetId === null ? undefined : buttons.current.get(pending.targetId);
    (neighbour ?? createButton.current)?.focus();
  }, [pages, deletingId]);

  useEffect(() => {
    const renamingId = store.get().renamingId;
    if (renamingId !== null && !pages.some((page) => page.id === renamingId)) actions.stopRename();
  }, [pages, store, actions]);

  const pageIdOf = (target: EventTarget) => (target instanceof Element ? target.closest<HTMLElement>("[data-page-id]")?.dataset.pageId : undefined);
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    const id = pageIdOf(event.target);
    if (!id || renamingOf(id)) return;
    event.preventDefault();
    void menu.open({ payload: id, anchor: { x: event.clientX, y: event.clientY } });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu")) return;
    const id = pageIdOf(event.target);
    const button = id ? buttons.current.get(id) : undefined;
    if (!id || !button || event.target !== button) return;
    event.preventDefault();
    void menu.open({ payload: id, anchor: button });
  };
  const renamingOf = (id: string) => store.get().renamingId === id;
  const onMenuAction = (value: unknown) => {
    const id = menu.getPayload();
    if (!id) return;
    if (value === "rename") actions.startRename(id);
    else if (value === "copy-link") onCopyLink?.(id);
    else if (value === "move-library") onMoveToLibrary?.(id);
  };

  const deleting = pages.find((page) => page.id === deletingId);
  const canDelete = pages.length > 1;

  return (
    <SectionHeader
      className={cn("flex min-h-0 flex-col group-data-sized/section:flex-1", fill && "flex-1", className)}
      panelClassName={cn("flex min-h-0 flex-col group-data-sized/section:flex-1", fill && "flex-1")}
      headingId={headingId}
      title={t("frontends.pagesPanel.title")}
      badge={badge}
      headingLevel={2}
      open={isOpen}
      onOpenChange={changeOpen}
      actions={
        <Tooltip content={t("frontends.pagesPanel.newPage")} side="bottom">
          <IconButton ref={createButton} size="xs" aria-label={t("frontends.pagesPanel.newPage")} onClick={onCreate}>
            <Plus aria-hidden="true" />
          </IconButton>
        </Tooltip>
      }
    >
      <ScrollArea
        className={cn("max-h-(--pages-list-max) group-data-sized/section:max-h-none group-data-sized/section:flex-1", fill && "max-h-none flex-1")}
        style={{ "--pages-list-max": `${listMaxHeight}px` } as CSSProperties}
        viewportClassName="max-h-[inherit]"
      >
        {designSystem ? (
          <div className="pe-3.5 pb-0.5 ps-2">
            <PageItem
              data-testid="design-system-entry"
              name={t("frontends.pagesPanel.designSystem")}
              active={designSystem.active}
              icon={<DesignSystemIcon className={cn("size-3.5 shrink-0", designSystem.active ? "text-fg" : "text-select")} />}
              renameLabel={t("frontends.pagesPanel.renamePage")}
              deleteLabel={t("frontends.pagesPanel.deletePage", { name: t("frontends.pagesPanel.designSystem") })}
              onSelect={designSystem.onOpen}
            />
          </div>
        ) : null}
        {pages.length === 0 ? (
          <p className="px-3 pb-2 text-sm text-muted">{emptyLabel ?? t("frontends.pagesPanel.empty")}</p>
        ) : (
          <div role="list" aria-label={t("frontends.pagesPanel.pageList")} className="flex flex-col gap-0.5 pe-3.5 pb-2 ps-2" onContextMenu={onContextMenu} onKeyDown={onKeyDown}>
            {pages.map((page) => (
              <PageRow
                key={page.id}
                page={page}
                active={page.id === activePageId}
                canDelete={canDelete}
                buttons={buttons}
                onOpen={onOpen}
                onRename={onRename}
                onRequestDelete={requestDelete}
              />
            ))}
          </div>
        )}
      </ScrollArea>
      <Menu controller={menu} pendingAnnouncement={t("common.working")} onAction={onMenuAction}>
        <MenuContent aria-label={t("frontends.pagesPanel.menuLabel")}>
          <MenuItem value="rename" shortcut="f2">
            {t("frontends.pagesPanel.rename")}
          </MenuItem>
          {onCopyLink ? (
            <>
              <MenuSeparator />
              <MenuItem value="copy-link" data-testid="copy-page-link">
                {t("frontends.pagesPanel.copyLink")}
              </MenuItem>
            </>
          ) : null}
          {onMoveToLibrary ? (
            <>
              <MenuSeparator />
              <MenuItem value="move-library" data-testid="move-page-to-library">
                {t("frontends.pagesPanel.moveToLibrary")}
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      {deleting ? (
        <AlertDialog
          open
          onOpenChange={(next) => {
            if (!next) actions.cancelDelete();
          }}
          pendingAnnouncement={t("common.working")}
          title={t("frontends.pagesPanel.deleteTitle", { name: deleting.name })}
          description={t("frontends.pagesPanel.deleteDescription")}
          confirmLabel={t("frontends.pagesPanel.deleteConfirm")}
          cancelLabel={t("frontends.pagesPanel.deleteCancel")}
          onConfirm={() => deletePage(deleting.id)}
        />
      ) : null}
    </SectionHeader>
  );
}
