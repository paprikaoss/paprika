import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ProfileProps = Omit<ComponentProps<"div">, "children"> & {
  name: string;
  detail: string;
  avatar: ReactNode;
  action?: ReactNode;
};

export function Profile({ className, name, detail, avatar, action, ...props }: ProfileProps) {
  return (
    <div className={cn("flex h-12 w-full items-center gap-2.5 rounded-lg ps-2 pe-1.5 text-start", className)} {...props}>
      {avatar}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm leading-none font-semibold text-fg">{name}</span>
        <span className="truncate text-xs leading-none text-muted">{detail}</span>
      </span>
      {action ? <span className="shrink-0">{action}</span> : null}
    </div>
  );
}
