import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ComponentProps, ElementType, ReactNode } from "react";
import { cn, focusRing } from "@/lib/utils";

const titles = {
  panel: "text-xs font-bold tracking-[0.8px] text-muted uppercase",
  inspector: "text-sm font-semibold text-fg group-data-closed/section:text-muted",
};

export type SectionHeaderProps = Omit<ComponentProps<typeof Collapsible>, "children" | "title" | "className"> & {
  className?: string;
  title: ReactNode;
  badge?: ReactNode;
  variant?: keyof typeof titles;
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  actions?: ReactNode;
  children?: ReactNode;
  panelClassName?: string;
  headingId?: string;
};

export function SectionHeader({ className, title, badge, variant = "panel", headingLevel, actions, children, panelClassName, headingId, ...props }: SectionHeaderProps) {
  const Heading: ElementType = headingLevel ? `h${headingLevel}` : "div";
  const pill = badge ? (
    <span className="shrink-0 rounded-full bg-surface px-1.5 py-0.5 text-xs font-semibold tabular-nums text-muted">
      {badge}
    </span>
  ) : null;
  if (!children) {
    return (
      <div className={className}>
        <div className="flex h-9 shrink-0 items-center gap-1.5 pe-2 ps-2.5">
          <Heading id={headingId} className={cn("min-w-0 flex-1 truncate", titles[variant])}>{title}</Heading>
          {pill}
          {actions ? <div className="flex h-6 shrink-0 items-center gap-0.5">{actions}</div> : null}
        </div>
      </div>
    );
  }
  return (
    <Collapsible className={className} {...props}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 pe-2 ps-2.5">
        <Heading id={headingId} className="flex h-full min-w-0 flex-1">
          <CollapsibleTrigger
            className={cn(
              "group/section flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md",
              focusRing,
            )}
          >
            <ChevronDown aria-hidden="true" className="hidden size-3.5 shrink-0 stroke-[1.75] text-muted group-data-open/section:block" />
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 stroke-[1.75] text-muted group-data-open/section:hidden" />
            <span className={cn("truncate text-left", titles[variant])}>{title}</span>
          </CollapsibleTrigger>
        </Heading>
        {pill}
        {actions ? <div className="flex h-6 shrink-0 items-center gap-0.5">{actions}</div> : null}
      </div>
      <CollapsiblePanel className={panelClassName}>{children}</CollapsiblePanel>
    </Collapsible>
  );
}
