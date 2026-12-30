import { Home, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, focusRing } from "@/lib/utils";
import type { FileSwitcherEntry, FileTabEntry, FileTabsProps } from "./types";

function dotTone(tab: FileTabEntry, active: boolean) {
  if (tab.kind === "library") return "bg-select";
  return active ? "bg-action" : "bg-muted/60";
}

function matchesQuery(name: string, query: string): boolean {
  if (!query) return true;
  return name.toLocaleLowerCase().includes(query);
}

export function FileTabs({
  tabs,
  activeId,
  workspaces,
  libraries,
  loadingSwitcher = false,
  switcherOpen: controlledOpen,
  onSwitcherOpenChange,
  onSelect,
  onClose,
  onOpen,
  onHome,
  className,
}: FileTabsProps) {
  const { t } = useTranslation();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onSwitcherOpenChange?.(next);
    },
    [controlledOpen, onSwitcherOpenChange],
  );

  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const addRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHighlightedIndex(0);
      return;
    }
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredWorkspaces = useMemo(
    () => workspaces.filter((item) => matchesQuery(item.name || t("frontends.fileTabs.untitled"), normalizedQuery)),
    [workspaces, normalizedQuery, t],
  );
  const filteredLibraries = useMemo(
    () => libraries.filter((item) => matchesQuery(item.name || t("frontends.fileTabs.untitled"), normalizedQuery)),
    [libraries, normalizedQuery, t],
  );
  const flatItems = useMemo<FileSwitcherEntry[]>(
    () => [...filteredWorkspaces, ...filteredLibraries],
    [filteredWorkspaces, filteredLibraries],
  );

  useEffect(() => {
    setHighlightedIndex(0);
  }, [normalizedQuery]);

  const focusTab = useCallback((id: string) => {
    tabRefs.current.get(id)?.focus();
  }, []);

  const handleClose = useCallback(
    (id: string) => {
      const index = tabs.findIndex((tab) => tab.id === id);
      const next = index >= 0 ? (tabs[index + 1] ?? tabs[index - 1] ?? null) : null;
      onClose(id);
      if (next) queueMicrotask(() => focusTab(next.id));
      else queueMicrotask(() => addRef.current?.focus());
    },
    [tabs, onClose, focusTab],
  );

  const onTabKeyDown = useCallback(
    (index: number, tab: FileTabEntry) => (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        const next = tabs[(index + 1) % tabs.length];
        if (next) focusTab(next.id);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        const prev = tabs[(index - 1 + tabs.length) % tabs.length];
        if (prev) focusTab(prev.id);
      } else if (event.key === "Home") {
        event.preventDefault();
        const first = tabs[0];
        if (first) focusTab(first.id);
      } else if (event.key === "End") {
        event.preventDefault();
        const last = tabs[tabs.length - 1];
        if (last) focusTab(last.id);
      } else if (event.key === "Delete") {
        event.preventDefault();
        handleClose(tab.id);
      }
    },
    [tabs, focusTab, handleClose],
  );

  const onTabAuxClick = useCallback(
    (id: string) => (event: MouseEvent<HTMLButtonElement>) => {
      if (event.button !== 1) return;
      event.preventDefault();
      handleClose(id);
    },
    [handleClose],
  );

  const handleOpenFromSwitcher = useCallback(
    (id: string) => {
      setOpen(false);
      onOpen(id);
    },
    [setOpen, onOpen],
  );

  const onSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (flatItems.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlightedIndex((i) => (i + 1) % flatItems.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlightedIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const target = flatItems[highlightedIndex] ?? flatItems[0];
        if (target) handleOpenFromSwitcher(target.id);
      }
    },
    [flatItems, highlightedIndex, handleOpenFromSwitcher],
  );

  const activeTabIndex = Math.max(0, tabs.findIndex((tab) => tab.id === activeId));

  return (
    <nav
      aria-label={t("frontends.fileTabs.region")}
      data-testid="file-tabs-strip"
      className={cn(
        "relative z-3 flex h-8 shrink-0 items-center gap-1.5 border-b border-line bg-bg pe-3 ps-2 select-none",
        className,
      )}
    >
      <Tooltip content={t("frontends.fileTabs.home")} side="bottom">
        <IconButton
          size="sm"
          aria-label={t("frontends.fileTabs.home")}
          data-testid="file-tabs-home"
          onClick={onHome}
          className="size-6 shrink-0 rounded-md bg-surface/80 text-muted hover:bg-hover hover:text-fg [&_svg]:size-3.5"
        >
          <Home aria-hidden="true" />
        </IconButton>
      </Tooltip>

      <ul
        aria-label={t("frontends.fileTabs.tablist")}
        className="flex min-w-0 list-none items-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const label = tab.name || t("frontends.fileTabs.untitled");
          const isLibrary = tab.kind === "library";
          return (
            <li
              key={tab.id}
              data-file-tab={tab.id}
              data-active={active ? "" : undefined}
              className={cn(
                "group flex h-7 shrink-0 items-center gap-1 pe-1 ps-2.5 text-xs transition-colors motion-reduce:transition-none",
                active
                  ? "rounded-t-md border-x border-t-2 border-x-line border-t-action bg-panel font-semibold text-fg"
                  : "rounded-md border border-transparent bg-surface/80 font-medium text-muted hover:bg-hover hover:text-fg",
              )}
            >
              <button
                ref={(node) => {
                  if (node) tabRefs.current.set(tab.id, node);
                  else tabRefs.current.delete(tab.id);
                }}
                type="button"
                aria-current={active ? "page" : undefined}
                tabIndex={index === activeTabIndex ? 0 : -1}
                onClick={() => onSelect(tab.id)}
                onAuxClick={onTabAuxClick(tab.id)}
                onKeyDown={onTabKeyDown(index, tab)}
                className={cn("flex min-w-0 max-w-48 cursor-pointer items-center gap-1.5 rounded-xs py-0.5 text-start", focusRing)}
              >
                <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dotTone(tab, active))} />
                <span className="truncate">{label}</span>
                {isLibrary ? (
                  <span className="shrink-0 font-normal text-muted">· {t("frontends.fileTabs.librarySuffix")}</span>
                ) : null}
              </button>
              <button
                type="button"
                aria-label={t("frontends.fileTabs.closeTab", { name: label })}
                data-testid={`file-tab-close-${tab.id}`}
                onClick={(event) => {
                  event.stopPropagation();
                  handleClose(tab.id);
                }}
                className={cn(
                  "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs text-muted hover:bg-hover hover:text-fg [&_svg]:size-3",
                  focusRing,
                )}
              >
                <X aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>

      <Popover
        open={open}
        onOpenChange={setOpen}
        align="start"
        side="bottom"
        sideOffset={6}
        tooltip={t("frontends.fileTabs.openSwitcher")}
        contentProps={{
          className: "w-72 gap-2.5 p-2.5",
          "aria-label": t("frontends.fileTabs.switcherTitle"),
        }}
        trigger={
          <button
            ref={addRef}
            type="button"
            aria-label={t("frontends.fileTabs.openSwitcher")}
            data-testid="file-tabs-add"
            className={cn(
              "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-select bg-select-soft text-select-soft-ink hover:bg-hover [&_svg]:size-3.5",
              focusRing,
            )}
          >
            <Plus aria-hidden="true" />
          </button>
        }
      >
        <SearchField
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown}
          aria-label={t("frontends.fileTabs.filterLabel")}
          placeholder={t("frontends.fileTabs.filterPlaceholder")}
          clearLabel={query ? t("frontends.fileTabs.clearFilter") : undefined}
          className="h-8"
        />

        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pe-0.5">
          {loadingSwitcher && flatItems.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">{t("frontends.fileTabs.loading")}</p>
          ) : flatItems.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">{t("frontends.fileTabs.noMatches")}</p>
          ) : (
            <>
              {filteredWorkspaces.length > 0 ? (
                <section aria-label={t("frontends.fileTabs.workspacesHeading")} className="flex flex-col gap-0.5">
                  <div className="px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t("frontends.fileTabs.workspacesHeading")}
                  </div>
                  {filteredWorkspaces.map((item, idx) => {
                    const isHighlighted = idx === highlightedIndex;
                    const label = item.name || t("frontends.fileTabs.untitled");
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-switcher-item={item.id}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => handleOpenFromSwitcher(item.id)}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm text-fg transition-colors motion-reduce:transition-none",
                          isHighlighted ? "bg-surface" : "hover:bg-surface/70",
                          item.id === activeId && "font-semibold",
                          focusRing,
                        )}
                      >
                        <span className="truncate">{label}</span>
                        {item.open ? (
                          <span className="shrink-0 text-xs font-semibold text-select-ink">
                            {t("frontends.fileTabs.openBadge")}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </section>
              ) : null}

              {filteredLibraries.length > 0 ? (
                <section aria-label={t("frontends.fileTabs.librariesHeading")} className="flex flex-col gap-0.5">
                  <div className="px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t("frontends.fileTabs.librariesHeading")}
                  </div>
                  {filteredLibraries.map((item, idx) => {
                    const flatIdx = filteredWorkspaces.length + idx;
                    const isHighlighted = flatIdx === highlightedIndex;
                    const label = item.name || t("frontends.fileTabs.untitled");
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-switcher-item={item.id}
                        onMouseEnter={() => setHighlightedIndex(flatIdx)}
                        onClick={() => handleOpenFromSwitcher(item.id)}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm text-select-ink transition-colors motion-reduce:transition-none",
                          isHighlighted ? "bg-surface" : "hover:bg-surface/70",
                          item.id === activeId && "font-semibold",
                          focusRing,
                        )}
                      >
                        <span className="truncate">{label}</span>
                        {item.open ? (
                          <span className="shrink-0 text-xs font-semibold text-select-ink">
                            {t("frontends.fileTabs.openBadge")}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </section>
              ) : null}
            </>
          )}
        </div>

        <div className="border-t border-line pt-2">
          <button
            type="button"
            data-testid="file-tabs-browse-all"
            onClick={() => {
              setOpen(false);
              onHome();
            }}
            className={cn(
              "w-full cursor-pointer rounded-md px-2 py-1 text-start text-xs font-semibold text-select-ink hover:bg-surface",
              focusRing,
            )}
          >
            {t("frontends.fileTabs.browseAll")}
          </button>
        </div>
      </Popover>

      <span className="ms-auto hidden shrink-0 text-xs text-muted lg:inline">{t("frontends.fileTabs.shortcutHint")}</span>
    </nav>
  );
}
