import type { ComponentProps, HTMLAttributes, PointerEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SelectionSize } from "./selection-size";

export type SelectionCorner = "nw" | "ne" | "sw" | "se";
export type SelectionHandleKey = SelectionCorner | "rotate";

const corners: Record<SelectionCorner, string> = {
  nw: "-top-[4px] -left-[4px] cursor-nwse-resize",
  ne: "-top-[4px] -right-[4px] cursor-nesw-resize",
  sw: "-bottom-[4px] -left-[4px] cursor-nesw-resize",
  se: "-right-[4px] -bottom-[4px] cursor-nwse-resize",
};

const edges: Record<SelectionCorner, [string, string]> = {
  nw: ["-top-[1.5px] left-[4px] h-[3px] w-[calc(100%-8px)]", "top-[4px] -left-[1.5px] h-[calc(100%-8px)] w-[3px]"],
  ne: ["-top-[1.5px] left-[4px] h-[3px] w-[calc(100%-8px)]", "top-[4px] -right-[1.5px] h-[calc(100%-8px)] w-[3px]"],
  sw: ["-bottom-[1.5px] left-[4px] h-[3px] w-[calc(100%-8px)]", "top-[4px] -left-[1.5px] h-[calc(100%-8px)] w-[3px]"],
  se: ["-bottom-[1.5px] left-[4px] h-[3px] w-[calc(100%-8px)]", "top-[4px] -right-[1.5px] h-[calc(100%-8px)] w-[3px]"],
};

const OUTLINE_CLIP =
  "polygon(4px 0, calc(100% - 4px) 0, calc(100% - 4px) 4px, 100% 4px, 100% calc(100% - 4px), calc(100% - 4px) calc(100% - 4px), calc(100% - 4px) 100%, 4px 100%, 4px calc(100% - 4px), 0 calc(100% - 4px), 0 4px, 4px 4px)";

const ROTATE_PATH = "M19 12A7 7 0 1 1 12 5M12 5l3-3M12 5l3 3";
const rotateCursorSvg = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' fill='none' stroke-linecap='round'><path d='${ROTATE_PATH}' stroke='white' stroke-width='4'/><path d='${ROTATE_PATH}' stroke='black' stroke-width='2'/></svg>`;
export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(rotateCursorSvg)}") 12 12, grab`;

export type SelectionHandlesProps = Omit<ComponentProps<"div">, "children"> & {
  size?: ReactNode;
  onHandlePointerDown?: (corner: SelectionCorner, event: PointerEvent<HTMLSpanElement>) => void;
  /** A rotation knob above the top edge (`data-rotate-handle`); `label` is its tooltip. */
  rotate?: { label: string; onPointerDown?: (event: PointerEvent<HTMLSpanElement>) => void };
  /** The handle under the pointer or the keyboard focus: its edges (a corner) or its arc (the knob) light up. */
  hot?: SelectionHandleKey | null;
  /** Extra props for each handle, such as the hover events of a hint. */
  bindHandle?: (key: SelectionHandleKey) => HTMLAttributes<HTMLSpanElement>;
};

export function SelectionHandles({ className, size, onHandlePointerDown, rotate, hot = null, bindHandle, ...props }: SelectionHandlesProps) {
  return (
    <div className={cn("pointer-events-none absolute", className)} {...props}>
      <span aria-hidden="true" style={{ clipPath: OUTLINE_CLIP }} className="absolute -inset-[0.75px] border-[1.5px] border-select-brand forced-colors:border-[Highlight]" />
      {hot && hot !== "rotate"
        ? edges[hot].map((edge) => (
            <span
              key={edge}
              data-handle-edge={hot}
              aria-hidden="true"
              className={cn(
                "absolute bg-select-brand [animation:paprika-fade-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none forced-colors:bg-[Highlight]",
                edge,
              )}
            />
          ))
        : null}
      {(Object.keys(corners) as SelectionCorner[]).map((corner) => (
        <span
          key={corner}
          data-handle={corner}
          data-hot={hot === corner || undefined}
          aria-hidden="true"
          {...bindHandle?.(corner)}
          onPointerDown={(event) => {
            bindHandle?.(corner).onPointerDown?.(event);
            onHandlePointerDown?.(corner, event);
          }}
          className={cn(
            "pointer-events-auto absolute size-2 rounded-xs border-[1.5px] border-select-brand bg-transparent transition-[transform,background-color] duration-(--motion-fast) ease-(--motion-ease-out) hover:scale-125 data-hot:scale-125 data-hot:bg-select-brand motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:data-hot:scale-100 forced-colors:border-[Highlight] forced-colors:bg-[Canvas]",
            corners[corner],
          )}
        />
      ))}
      {rotate ? (
        <>
          <span aria-hidden="true" className="absolute -top-[15px] left-1/2 h-[15px] w-[1.5px] -translate-x-1/2 bg-select-brand forced-colors:bg-[Highlight]" />
          {hot === "rotate" ? (
            <svg
              data-rotate-arc=""
              aria-hidden="true"
              viewBox="0 0 60 22"
              className="absolute -top-[46px] left-1/2 h-[22px] w-[60px] -translate-x-1/2 overflow-visible fill-none stroke-select-brand [animation:paprika-fade-in_var(--motion-fast)_var(--motion-ease-out)] motion-reduce:animate-none forced-colors:stroke-[Highlight]"
            >
              <path d="M2 20A32 32 0 0 1 58 20" strokeWidth={2} strokeLinecap="round" />
            </svg>
          ) : null}
          <span
            data-rotate-handle=""
            data-hot={hot === "rotate" || undefined}
            aria-hidden="true"
            title={rotate.label}
            {...bindHandle?.("rotate")}
            onPointerDown={(event) => {
              bindHandle?.("rotate").onPointerDown?.(event);
              rotate.onPointerDown?.(event);
            }}
            style={{ cursor: ROTATE_CURSOR }}
            className="group pointer-events-auto absolute -top-[29px] left-1/2 flex size-3.5 -translate-x-1/2 items-center justify-center rounded-full border-[1.5px] border-select-brand bg-transparent transition-[transform,background-color] duration-(--motion-fast) ease-(--motion-ease-out) hover:scale-115 data-hot:scale-115 data-hot:bg-select-brand motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:data-hot:scale-100 forced-colors:border-[Highlight] forced-colors:bg-[Canvas]"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-2.5 fill-none stroke-select-brand group-data-hot:stroke-on-select-brand forced-colors:stroke-[Highlight]">
              <path d={ROTATE_PATH} strokeWidth={3} strokeLinecap="round" />
            </svg>
          </span>
        </>
      ) : null}
      {size ? <SelectionSize className="absolute top-full left-1/2 mt-2.5 -translate-x-1/2">{size}</SelectionSize> : null}
    </div>
  );
}
