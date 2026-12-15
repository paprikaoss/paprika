import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { relativeParts } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import type { SettingsFailure } from "./types";

export function Card({ title, description, children, className, labelledBy, aside, leading }: { title: ReactNode; description?: ReactNode; children?: ReactNode; className?: string; labelledBy: string; aside?: ReactNode; leading?: ReactNode }) {
  return (
    <section aria-labelledby={labelledBy} className={cn("flex min-w-0 flex-col gap-3.5 rounded-xl border border-line bg-panel p-5", className)}>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {leading}
            <h3 id={labelledBy} className="truncate text-[15px] font-bold text-fg">
              {title}
            </h3>
          </div>
          {aside}
        </div>
        {description ? <p className="text-sm leading-[1.45] text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function useFailureText() {
  const { t } = useTranslation();
  return (failure: SettingsFailure | undefined) => {
    if (!failure) return undefined;
    if (failure.kind === "rate-limited") return t("frontends.settings.errors.rate-limited", { seconds: failure.retryAfter ?? 1 });
    if (failure.kind === "other") return failure.message ?? t("frontends.settings.errors.other");
    return t(`frontends.settings.errors.${failure.kind}`);
  };
}

export function useWhen(now: number) {
  const { t, i18n } = useTranslation();
  const date = (iso: string) => {
    const at = new Date(iso);
    const sameYear = at.getFullYear() === new Date(now).getFullYear();
    return new Intl.DateTimeFormat(i18n.resolvedLanguage, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" }).format(at);
  };
  const ago = (iso: string) => {
    const parts = relativeParts(Date.parse(iso), now);
    if (parts.unit === "now") return t("frontends.settings.when.now");
    return t(`frontends.settings.when.${parts.unit}`, { count: parts.count });
  };
  return { date, ago };
}
