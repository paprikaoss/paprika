import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn, focusRing } from "@/lib/utils";
import { ChatText } from "./chat-text";
import type { ChatAgentTone, ChatLinks, ChatMessageEntry, ChatNodeCitation } from "./types";

const toneAvatar: Record<ChatAgentTone, string> = {
  1: "bg-agent-1 text-agent-1-ink",
  2: "bg-agent-2 text-agent-2-ink",
  3: "bg-agent-3 text-agent-3-ink",
  4: "bg-agent-4 text-agent-4-ink",
};

export function ChatMessageRow({
  message,
  now,
  links,
  onSelectNode,
}: {
  message: ChatMessageEntry;
  now: number;
  links?: ChatLinks;
  onSelectNode?: (node: ChatNodeCitation) => void;
}) {
  const { t } = useTranslation();
  const avatarClasses = message.isAgent ? toneAvatar[message.tone ?? 1] : "bg-action text-on-action";
  const diff = Math.max(0, Math.floor((now - message.createdAt) / 1000));
  const timeLabel =
    diff < 60
      ? t("frontends.chat.justNow")
      : diff < 3600
        ? t("frontends.chat.minutesAgo", { count: Math.floor(diff / 60) })
        : diff < 86400
          ? t("frontends.chat.hoursAgo", { count: Math.floor(diff / 3600) })
          : t("frontends.chat.daysAgo", { count: Math.floor(diff / 86400) });

  return (
    <article data-chat-message={message.id} className="flex flex-col gap-1.5 border-b border-line px-3.5 py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn("inline-flex size-5.5 shrink-0 items-center justify-center rounded-full text-xs font-bold select-none", avatarClasses)}
        >
          {message.initials}
        </span>
        <span className="text-sm font-semibold text-fg">{message.authorLabel}</span>
        {message.isAgent ? (
          <span className="inline-flex h-5 items-center rounded-full border border-line bg-surface px-2 text-xs font-semibold text-muted">
            {t("frontends.chat.agentBadge")}
          </span>
        ) : null}
        <span className="inline-flex h-5 items-center rounded-full border border-line bg-surface px-2 text-xs font-semibold text-muted">
          {t("frontends.chat.toPrefix", { name: message.toLabel })}
        </span>
        <span className="ms-auto text-xs text-muted">{timeLabel}</span>
      </div>
      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-fg">
        <ChatText text={message.text} links={links} />
      </p>
      {message.nodes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {message.nodes.map((node) =>
            node.missing ? (
              <span
                key={node.id}
                className="inline-flex h-5.5 items-center gap-1 rounded-full border border-line bg-surface px-2 text-xs font-medium text-muted line-through"
                title={t("frontends.chat.nodeMissing")}
              >
                {node.name || node.id}
              </span>
            ) : (
              <button
                key={node.id}
                type="button"
                data-chat-node-chip={node.id}
                aria-label={t("frontends.chat.openNode", { name: node.name || node.id })}
                onClick={() => onSelectNode?.(node)}
                className={cn(
                  "inline-flex h-5.5 max-w-full cursor-pointer items-center gap-1 rounded-full border border-select bg-select-soft ps-1.5 pe-2 text-xs font-semibold text-fg transition-colors duration-(--motion-fast) ease-(--motion-ease-out) hover:bg-select-soft/75 motion-reduce:transition-none",
                  focusRing,
                )}
              >
                <ArrowUpRight aria-hidden="true" className="size-3 shrink-0 stroke-[2.5] text-select-ink" />
                <span className="truncate">{node.name || node.id}</span>
              </button>
            ),
          )}
        </div>
      ) : null}
    </article>
  );
}
