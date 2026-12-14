import { Popover as PopoverPrimitive, PopoverClose, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { popupBase, popupMotionClasses } from "./overlay-surface";
import { Tooltip } from "./tooltip";
import { slot } from "@/lib/utils";

export const popoverSurfaceClasses = `w-80 max-w-[calc(100vw-2rem)] ${popupBase} p-4 ${popupMotionClasses} forced-colors:border-2`;

export type PopoverProps = Omit<ComponentProps<typeof PopoverPrimitive>, "children"> & {
  trigger: ReactElement;
  children?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  side?: ComponentProps<typeof PopoverContent>["side"];
  align?: ComponentProps<typeof PopoverContent>["align"];
  sideOffset?: number;
  contentProps?: Omit<ComponentProps<typeof PopoverContent>, "children" | "side" | "align" | "sideOffset">;
  /** A tooltip on the trigger (an icon-only trigger names itself with it). */
  tooltip?: ReactNode;
};

export function Popover({ trigger, title, description, children, side = "bottom", align = "start", sideOffset = 8, contentProps, tooltip, ...props }: PopoverProps) {
  const { className, ...rest } = contentProps ?? {};
  return (
    <PopoverPrimitive {...props}>
      {tooltip ? (
        <Tooltip content={tooltip} side="bottom">
          <PopoverTrigger render={trigger} />
        </Tooltip>
      ) : (
        <PopoverTrigger render={trigger} />
      )}
      <PopoverContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={slot(`${popoverSurfaceClasses} flex flex-col gap-3`, className)}
        {...rest}
      >
        {title || description ? (
          <div className="flex flex-col gap-1">
            {title ? <PopoverTitle className="text-base font-bold text-fg">{title}</PopoverTitle> : null}
            {description ? <PopoverDescription className="text-sm leading-normal text-muted">{description}</PopoverDescription> : null}
          </div>
        ) : null}
        {children}
      </PopoverContent>
    </PopoverPrimitive>
  );
}

export { PopoverClose };
