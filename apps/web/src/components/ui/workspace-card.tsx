import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Archive, ImagePlus } from "lucide-react";
import { useEffect, useRef, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import { Pill } from "./pill";
import { Tag } from "./tag";

export type WorkspaceCardProps = Omit<ComponentProps<"div">, "children" | "title" | "onSelect"> & {
  name: string;
  meta: ReactNode;
  /** Before the name (a library shows its icon). */
  icon?: ReactNode;
  /** After the name, in place of the archived pill (a library shows its version). */
  badge?: ReactNode;
  /** A second line under `meta`. */
  detail?: ReactNode;
  preview: ReactNode;
  active?: boolean;
  activeLabel?: string;
  damaged?: boolean;
  damagedLabel?: string;
  selected?: boolean;
  dragging?: boolean;
  archivedLabel?: string;
  dropping?: boolean;
  droppingLabel?: string;
  renaming?: boolean;
  renameLabel: string;
  openRef?: Ref<HTMLButtonElement>;
  favorite?: ReactNode;
  favoriteVisible?: boolean;
  selection?: ReactNode;
  selectionVisible?: boolean;
  menu?: ReactNode;
  onOpen?: () => void;
  /** Optional click interceptor for modifier multi-select: return `true` to handle the click instead of opening. */
  onOpenClick?: (event: MouseEvent<HTMLElement>) => boolean;
  onRename?: (name: string) => void;
  onRenameCancel?: () => void;
};

const openFocus =
  "has-[[data-card-open]:focus-visible]:outline-2 has-[[data-card-open]:focus-visible]:outline-offset-2 has-[[data-card-open]:focus-visible]:outline-select";

export function WorkspaceCard({
  className,
  name,
  meta,
  icon,
  badge,
  detail,
  preview,
  active = false,
  activeLabel,
  damaged = false,
  damagedLabel,
  selected = false,
  dragging = false,
  archivedLabel,
  dropping = false,
  droppingLabel,
  renaming = false,
  renameLabel,
  openRef,
  favorite,
  favoriteVisible = false,
  selection,
  selectionVisible = false,
  menu,
  onOpen,
  onOpenClick,
  onRename,
  onRenameCancel,
  ...props
}: WorkspaceCardProps) {
  const settled = useRef(false);
  useEffect(() => {
    if (renaming) settled.current = false;
  }, [renaming]);
  const finish = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    if (value === null) onRenameCancel?.();
    else onRename?.(value);
  };
  const commit = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      // The commit hands focus back to the card's button inside this keydown: without this the same Enter would then click it and open the workspace.
      event.preventDefault();
      finish(event.currentTarget.value);
    }
    if (event.key === "Escape") finish(null);
  };
  return (
    <div
      data-active={active ? "" : undefined}
      data-damaged={damaged ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-dropping={dropping ? "" : undefined}
      className={cn(
        "group/card relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition-colors motion-reduce:transition-none",
        // The 2 px frame of the states is the border plus this 1 px overlay: an overlay (not an inset ring on the card) so the preview, which is painted above the card's own shadow, does not cover it.
        "after:pointer-events-none after:absolute after:inset-0 after:z-20 after:rounded-[inherit] after:content-['']",
        "hover:border-select hover:after:shadow-[inset_0_0_0_1px_var(--color-select)] focus-within:border-select focus-within:after:shadow-[inset_0_0_0_1px_var(--color-select)]",
        "data-active:border-green data-active:after:shadow-[inset_0_0_0_1px_var(--color-green)] data-damaged:border-red-ink data-damaged:after:shadow-[inset_0_0_0_1px_var(--color-red-ink)] data-damaged:hover:border-red-ink data-damaged:hover:after:shadow-[inset_0_0_0_1px_var(--color-red-ink)] data-selected:border-select data-selected:after:shadow-[inset_0_0_0_1px_var(--color-select)] data-dragging:opacity-50 data-dropping:border-dashed data-dropping:border-select data-dropping:after:shadow-[inset_0_0_0_1px_var(--color-select)]",
        "forced-colors:hover:border-[Highlight] forced-colors:data-active:border-[Highlight] forced-colors:data-selected:border-[Highlight]",
        openFocus,
        className,
      )}
      {...props}
    >
      <div className="relative h-42 shrink-0 overflow-hidden bg-canvas">
        {preview}
        {active && activeLabel && !damaged ? <Tag tone="green" className="absolute start-2.5 top-2.5">{activeLabel}</Tag> : null}
        {favorite ? (
          <span
            className={cn(
              "absolute end-2.5 top-2.5 z-10 flex transition-opacity motion-reduce:transition-none",
              favoriteVisible ? "opacity-100" : "opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            {favorite}
          </span>
        ) : null}
        {selection ? (
          <span
            className={cn(
              "absolute start-2.5 bottom-3 z-10 flex transition-opacity motion-reduce:transition-none",
              selectionVisible ? "opacity-100" : "opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            {selection}
          </span>
        ) : null}
        {menu ? (
          <span
            className={cn(
              "absolute end-3 bottom-3 z-10 flex transition-opacity motion-reduce:transition-none",
              damaged
                ? "opacity-100"
                : "opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            {menu}
          </span>
        ) : null}
        {dropping ? (
          <span className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-select-soft text-sm font-semibold text-select-soft-ink">
            <ImagePlus aria-hidden="true" className="size-6" />
            {droppingLabel}
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1 px-3.5 pt-3 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          {icon ? <span className="flex shrink-0 text-select [&_svg]:size-4">{icon}</span> : null}
          {renaming ? (
            <Input
              autoFocus
              aria-label={renameLabel}
              defaultValue={name}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={commit}
              onBlur={(event) => finish(event.currentTarget.value)}
              className="-my-0.5 h-7 min-w-0 flex-1 rounded-sm border-[1.5px] border-select bg-field-bg px-1.5 text-base font-semibold text-fg outline-none forced-colors:border-[Highlight]"
            />
          ) : damaged ? (
            <span className="min-w-0 flex-1 truncate text-start text-base leading-5 font-semibold text-fg">{name}</span>
          ) : (
            <ButtonPrimitive
              ref={openRef}
              pendingAnnouncement=""
              data-card-open=""
              onClick={(event) => {
                if (onOpenClick?.(event)) return;
                onOpen?.();
              }}
              className="min-w-0 flex-1 cursor-pointer truncate text-start text-base leading-5 font-semibold text-fg outline-none after:absolute after:inset-0 after:content-['']"
            >
              {name}
            </ButtonPrimitive>
          )}
          {damaged && damagedLabel ? (
            <Tag tone="red" className="h-5.5 shrink-0">
              {damagedLabel}
            </Tag>
          ) : null}
          {archivedLabel ? (
            <Pill icon={<Archive aria-hidden="true" className="size-3" />} className="h-5.5 shrink-0">
              {archivedLabel}
            </Pill>
          ) : null}
          {badge}
        </div>
        <span className="truncate text-sm text-muted">{meta}</span>
        {detail ? <span className="truncate text-sm text-muted">{detail}</span> : null}
      </div>
    </div>
  );
}
