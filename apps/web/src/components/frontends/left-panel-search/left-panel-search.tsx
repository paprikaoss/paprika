import { formatForDisplay } from "@tanstack/react-hotkeys";
import {
  ArrowUpRight,
  Circle,
  Component,
  Diamond,
  Film,
  Folder,
  Frame,
  Image,
  MoveUpRight,
  PenTool,
  Shapes,
  Square,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeader } from "@/components/ui/section-header";
import { cn, focusRing } from "@/lib/utils";
import type { CrossPageMatchKind, CrossPageMatchesProps, LeftPanelSearchBarProps } from "./types";

const kindIcons: Record<CrossPageMatchKind, LucideIcon> = {
  frame: Frame,
  rect: Square,
  ellipse: Circle,
  text: Type,
  image: Image,
  embed: Film,
  path: PenTool,
  group: Folder,
  component: Component,
  instance: Diamond,
  shape: Shapes,
  connector: MoveUpRight,
};

export function LeftPanelSearchBar({
  value,
  onValueChange,
  inputRef,
  onSubmitFirstMatch,
  onEscape,
  className,
}: LeftPanelSearchBarProps) {
  const { t } = useTranslation();
  const hasValue = value.length > 0;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (hasValue) onValueChange("");
      else onEscape?.();
      return;
    }
    if (event.key === "Enter" && value.trim().length > 0) {
      event.preventDefault();
      onSubmitFirstMatch?.();
    }
  };

  return (
    <div className={cn("shrink-0 border-b border-line px-2.5 py-2", className)}>
      <SearchField
        ref={inputRef}
        aria-label={t("frontends.leftPanelSearch.label")}
        placeholder={t("frontends.leftPanelSearch.placeholder")}
        shortcut={hasValue ? undefined : formatForDisplay("Mod+K", { parts: true })}
        clearLabel={t("frontends.leftPanelSearch.clear")}
        value={value}
        onValueChange={(next) => onValueChange(next)}
        onKeyDown={onKeyDown}
        className="h-8"
      />
    </div>
  );
}

export function CrossPageMatches({ items, total, onSelect, headingId, className }: CrossPageMatchesProps) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const remaining = Math.max(0, total - items.length);

  return (
    <div className={cn("flex max-h-[36%] min-h-0 shrink-0 flex-col border-t border-line", className)}>
      <SectionHeader
        className="flex min-h-0 flex-1 flex-col"
        panelClassName="flex min-h-0 flex-1 flex-col"
        title={t("frontends.leftPanelSearch.otherPages")}
        badge={String(total)}
        headingId={headingId}
        headingLevel={2}
        open
      >
        <ScrollArea className="min-h-0 flex-1">
          <div
            role="list"
            aria-label={t("frontends.leftPanelSearch.otherPagesList")}
            className="flex flex-col gap-1 pb-2 pe-3.5 ps-2"
          >
            {items.map((item) => {
              const Icon = kindIcons[item.kind];
              return (
                <div key={`${item.pageId}:${item.id}`} role="listitem">
                  <button
                    type="button"
                    aria-label={t("frontends.leftPanelSearch.jumpToMatch", { name: item.name, page: item.pageName })}
                    onClick={() => onSelect(item)}
                    className={cn(
                      "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md bg-surface/60 px-2 text-start text-sm text-fg transition-colors hover:bg-surface",
                      focusRing,
                    )}
                  >
                    <Icon aria-hidden="true" className="size-3.5 shrink-0 text-select" />
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className="max-w-24 shrink-0 truncate rounded-full bg-panel px-1.5 py-0.5 text-xs font-medium text-muted">
                      {item.pageName}
                    </span>
                    <ArrowUpRight aria-hidden="true" className="size-3 shrink-0 text-muted" />
                  </button>
                </div>
              );
            })}
            {remaining > 0 ? (
              <p className="px-2 pt-0.5 text-xs text-muted">
                {t("frontends.leftPanelSearch.moreInOtherPages", { count: remaining })}
              </p>
            ) : null}
          </div>
        </ScrollArea>
      </SectionHeader>
    </div>
  );
}
