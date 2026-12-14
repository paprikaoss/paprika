import { ArrowUpRight } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { cn, focusRing } from "@/lib/utils";
import { splitChatLinks } from "./split-links";
import type { ChatLinks } from "./types";

export function ChatText({ text, links }: { text: string; links?: ChatLinks }) {
  const { t } = useTranslation();
  const parts = useMemo(() => (links ? splitChatLinks(text) : null), [text, links]);
  if (!parts || !links) return <>{text}</>;
  return (
    <>
      {parts.map((part, index) => {
        const label = part.href ? links.describe(part.href) : null;
        if (!part.href || label === null) return <span key={index}>{part.text}</span>;
        const href = part.href;
        return (
          <button
            key={index}
            type="button"
            data-chat-link=""
            title={href}
            aria-label={t("frontends.chat.openLink", { name: label })}
            onClick={() => links.open(href)}
            className={cn(
              "inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-select bg-select-soft py-px ps-1.5 pe-2 align-baseline text-xs font-semibold text-fg transition-colors duration-(--motion-fast) ease-(--motion-ease-out) hover:bg-select-soft/75 motion-reduce:transition-none forced-colors:border-[LinkText]",
              focusRing,
            )}
          >
            <ArrowUpRight aria-hidden="true" className="size-3 shrink-0 stroke-[2.5] text-select-ink" />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </>
  );
}
