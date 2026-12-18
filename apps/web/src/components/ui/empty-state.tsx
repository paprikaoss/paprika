import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type EmptyStateSize = "md" | "sm";

export type EmptyStateProps = Omit<ComponentProps<"div">, "title"> & {
  illustration?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  size?: EmptyStateSize;
};

export function EmptyState({ className, illustration, title, description, action, size = "md", role = "status", ...props }: EmptyStateProps) {
  const sm = size === "sm";
  return (
    <div
      role={role}
      data-empty-state=""
      data-size={size}
      className={cn(
        "flex w-full flex-col items-center border border-line bg-bg text-center",
        sm ? "gap-2.5 rounded-lg px-5 py-6" : "gap-3.5 rounded-xl px-6 py-8",
        className,
      )}
      {...props}
    >
      {illustration}
      <p className={cn("font-semibold text-fg", sm ? "text-sm" : "text-base")}>{title}</p>
      {description ? <p className={cn("max-w-md leading-[1.45] text-muted", sm ? "text-xs" : "text-sm")}>{description}</p> : null}
      {action}
    </div>
  );
}
