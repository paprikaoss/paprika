import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BrandMark } from "@/components/ui/brand-mark";
import { NoticeCard } from "@/components/ui/notice-card";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import type { AppT } from "@/i18n/resources";
import { countdown, passwordStrength } from "./model";
import type { AuthFailure, OnboardingStep } from "./types";

export const clock = (iso: string | undefined, language: string | undefined) =>
  iso ? new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";

export function AuthPage({ title, intro, before, children, labelledBy, wide }: { title: ReactNode; intro?: ReactNode; before?: ReactNode; children: ReactNode; labelledBy: string; wide?: boolean }) {
  return (
    <main className="flex min-h-(--app-height,100dvh) items-start justify-center bg-bg px-4 py-10 sm:items-center print:block print:bg-transparent print:p-0">
      <section
        aria-labelledby={labelledBy}
        className={cn("flex max-w-full flex-col gap-4.5 rounded-[14px] border border-line bg-panel p-7 text-fg shadow-popover print:border-0 print:shadow-none", wide ? "w-110" : "w-100")}
      >
        <BrandMark height={26} className="print:hidden" />
        {before}
        <div className="flex flex-col gap-1.5">
          <h1 id={labelledBy} className="text-xl font-bold tracking-tight">
            {title}
          </h1>
          {intro ? <p className="text-sm leading-[1.45] text-muted print:hidden">{intro}</p> : null}
        </div>
        {children}
      </section>
    </main>
  );
}

export function Steps({ steps, current }: { steps: readonly OnboardingStep[]; current: OnboardingStep }) {
  const { t } = useTranslation();
  const at = steps.indexOf(current);
  return (
    <ol aria-label={t("frontends.auth.steps.label")} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 print:hidden">
      {steps.map((step, i) => {
        const label = t(`frontends.auth.steps.${step}`);
        const done = i < at;
        const here = i === at;
        return (
          <li key={step} aria-current={here ? "step" : undefined} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                "flex size-5 items-center justify-center rounded-full text-[11px] font-bold",
                done || here ? "bg-action text-on-action" : "border border-line bg-surface text-muted",
              )}
            >
              {done ? <Check className="size-3" /> : i + 1}
            </span>
            <span className={cn("text-xs", here ? "font-bold text-fg" : "font-medium text-muted")}>
              {label}
              {done ? <span className="sr-only">{t("frontends.auth.steps.doneSuffix")}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function ClaimLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 rounded-lg bg-select-soft px-2.5 py-2 text-xs leading-[1.4] text-select-soft-ink">
      <span aria-hidden="true" className="size-1.75 shrink-0 rounded-full bg-select" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function Meter({ password, min }: { password: string; min: number }) {
  const { t } = useTranslation();
  const strength = passwordStrength(password, min);
  const length = [...password].length;
  const fill = { red: "bg-red-ink", yellow: "bg-yellow-ink", green: "bg-green-ink", none: "bg-line" }[strength.tone];
  return (
    <div className="flex flex-col gap-1.5">
      <div aria-hidden="true" className="flex gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn("h-1 flex-1 rounded-full", i < strength.level ? fill : "bg-line")} />
        ))}
      </div>
      <p aria-live="polite" className="text-[11px] text-muted">
        {t(`frontends.auth.strength.${strength.key}`, { count: length, min })}
      </p>
    </div>
  );
}

export function failureText(t: AppT, failure: AuthFailure | undefined) {
  if (!failure || failure.kind === "rate-limited") return undefined;
  if (failure.kind === "other") return failure.message ?? t("frontends.auth.errors.other");
  return t(`frontends.auth.errors.${failure.kind}`);
}

/** Seconds left of a 429, counted from the moment it arrived; the button comes back by itself at zero. */
export function useWait(now?: number) {
  const current = useNow(now);
  const [wait, setWait] = useState<{ until: number; seconds: number }>();
  const left = wait ? Math.max(0, Math.min(wait.seconds, Math.ceil((wait.until - current) / 1000))) : 0;
  return { left, start: (seconds: number) => setWait({ until: Date.now() + seconds * 1000, seconds }), clear: () => setWait(undefined) };
}

export function RateLimit({ left }: { left: number }) {
  const { t } = useTranslation();
  if (left <= 0) return null;
  return (
    <NoticeCard variant="band" status="danger" title={t("frontends.auth.rateLimit.title")} role="alert">
      {t("frontends.auth.rateLimit.text", { time: countdown(left) })}
    </NoticeCard>
  );
}
