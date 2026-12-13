import { ExternalLink, File, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn, focusRing } from "@/lib/utils";
import { IconButton } from "./icon-button";

export type AttachedReferenceProps = Omit<ComponentProps<"div">, "children"> & {
  name: string;
  detail?: string;
  icon?: ReactNode;
  thumbnailSrc?: string;
  thumbnailAlt?: string;
  href?: string;
  openLabel?: string;
  removeLabel?: string;
  onRemove?: () => void;
};

export function AttachedReference({
  className,
  name,
  detail,
  icon,
  thumbnailSrc,
  thumbnailAlt,
  href,
  openLabel,
  removeLabel,
  onRemove,
  ...props
}: AttachedReferenceProps) {
  const lead = thumbnailSrc ? (
    <img src={thumbnailSrc} alt={thumbnailAlt ?? name} className="size-7 shrink-0 rounded border border-line bg-surface object-cover" />
  ) : (
    <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded bg-surface text-muted [&_svg]:size-3.5 [&_svg]:stroke-[1.75]">
      {icon ?? <File />}
    </span>
  );

  const meta = (
    <span className="flex min-w-0 flex-1 flex-col leading-tight">
      <span className="truncate text-sm font-semibold text-fg">{name}</span>
      {detail ? <span className="truncate text-xs text-muted">{detail}</span> : null}
    </span>
  );

  return (
    <div
      className={cn("flex min-h-10 w-full items-center gap-2 rounded-md border border-line bg-bg py-1.5 pe-1.5 ps-2", className)}
      {...props}
    >
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={openLabel ?? name}
          className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-sm no-underline hover:opacity-90", focusRing)}
        >
          {lead}
          {meta}
          <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center text-muted">
            <ExternalLink className="size-3.5" />
          </span>
        </a>
      ) : (
        <>
          {lead}
          {meta}
        </>
      )}
      {onRemove && removeLabel ? (
        <IconButton size="sm" aria-label={removeLabel} data-ref-remove="" onClick={onRemove}>
          <X aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  );
}
