import { ArrowUp, ChevronDown, Crosshair, MessageSquare, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Select } from "@/components/ui/select";
import { cn, focusRing } from "@/lib/utils";
import { ChatMessageRow } from "./chat-message-row";
import { MAX_CHAT_CITATIONS, MAX_CHAT_TEXT, type ChatDockProps, type ChatNodeCitation } from "./types";

const ANY_AGENT = "__any__";
const toSelect = (value: string) => (value === "" ? ANY_AGENT : value);
const fromSelect = (value: string | null) => (value === null || value === ANY_AGENT ? "" : value);

export function ChatDock({
  open,
  onOpenChange,
  messages,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  unreadCount = 0,
  connectedAgents,
  recipients,
  defaultTo = "",
  selectedNodes = [],
  activity = [],
  readOnly = false,
  sending = false,
  error = null,
  shortcut,
  toolbarAtBottom = false,
  links,
  now,
  onSend,
  onTypingChange,
  onSelectNode,
  onConnectAgent,
  className,
}: ChatDockProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [to, setTo] = useState(defaultTo);
  const [cited, setCited] = useState<ChatNodeCitation[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const typingActiveRef = useRef(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const prevCountRef = useRef(messages.length);
  const wasOpenRef = useRef(open);
  const currentNow = now ?? Date.now();

  const selectGroups = useMemo(
    () =>
      recipients.map((group) => ({
        label: group.label,
        options: group.options.map((opt) => ({ value: toSelect(opt.value), label: opt.label })),
      })),
    [recipients],
  );

  // Scroll to bottom when opening or when a new message is appended (not when older messages prepend).
  useEffect(() => {
    const el = listRef.current;
    if (!open || !el) return;
    if (!wasOpenRef.current || messages.length > prevCountRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevCountRef.current = messages.length;
  }, [open, messages.length]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (!readOnly) inputRef.current?.focus();
    } else if (!open && wasOpenRef.current) {
      triggerRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open, readOnly]);

  const stopTyping = useCallback(() => {
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = undefined;
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      onTypingChange?.(false);
    }
  }, [onTypingChange]);

  useEffect(() => () => stopTyping(), [stopTyping]);

  const handleDraftChange = (next: string) => {
    const clamped = next.length > MAX_CHAT_TEXT ? next.slice(0, MAX_CHAT_TEXT) : next;
    setDraft(clamped);
    setLocalError(null);
    if (!onTypingChange) return;
    if (clamped.trim().length > 0) {
      if (!typingActiveRef.current) {
        typingActiveRef.current = true;
        onTypingChange(true);
      }
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        typingActiveRef.current = false;
        onTypingChange(false);
      }, 3000);
    } else {
      stopTyping();
    }
  };

  const handleCiteSelection = () => {
    if (selectedNodes.length === 0) return;
    setCited((prev) => {
      const seen = new Set(prev.map((n) => n.id));
      const added = selectedNodes.filter((n) => !seen.has(n.id));
      if (added.length === 0) return prev;
      return [...prev, ...added].slice(0, MAX_CHAT_CITATIONS);
    });
    inputRef.current?.focus();
  };

  const handleRemoveCitation = (id: string) => {
    setCited((prev) => prev.filter((n) => n.id !== id));
  };

  const canSend = !readOnly && !sending && draft.trim().length > 0;

  const submit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || readOnly || sending) return;
    setLocalError(null);
    stopTyping();
    try {
      await onSend({ text: trimmed, to, nodeIds: cited.map((n) => n.id) });
      setDraft("");
      setCited([]);
      inputRef.current?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(t("frontends.chat.sendError", { message: msg }));
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onOpenChange(false);
    }
  };

  const primaryActivity = activity[0] ?? null;
  const positionClass = toolbarAtBottom ? "bottom-16" : "bottom-3";

  if (!open) {
    return (
      <div className={cn("pointer-events-none absolute inset-x-0 z-10 flex justify-start px-3", positionClass, className)}>
        <button
          ref={triggerRef}
          type="button"
          data-chat-trigger=""
          aria-expanded="false"
          onClick={() => onOpenChange(true)}
          className={cn(
            "pointer-events-auto inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-line bg-panel ps-3.5 pe-3 text-sm font-semibold text-fg shadow-popover transition-[background-color,box-shadow,transform] duration-(--motion-base) ease-(--motion-ease-out) hover:bg-surface motion-reduce:transition-none",
            focusRing,
          )}
        >
          <span className="sr-only">{t("frontends.chat.openLabel")}</span>
          <MessageSquare aria-hidden="true" className="size-4 shrink-0 text-fg" />
          <span aria-hidden="true">{t("frontends.chat.title")}</span>
          {unreadCount > 0 ? (
            <span
              data-chat-unread=""
              aria-hidden="true"
              className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-action px-1.5 text-xs font-bold text-on-action"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
          {primaryActivity ? (
            <span aria-hidden="true" className="inline-flex h-5.5 items-center gap-1.5 rounded-full bg-yellow-soft px-2 text-xs font-semibold text-yellow-soft-ink">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-yellow motion-safe:animate-pulse" />
              <span className="max-w-44 truncate">
                {primaryActivity.kind === "answering"
                  ? t("frontends.chat.answeringShort", { name: primaryActivity.name })
                  : t("frontends.chat.typing", { name: primaryActivity.name })}
              </span>
            </span>
          ) : null}
          {shortcut && shortcut.length > 0 ? (
            <span aria-hidden="true" className="inline-flex items-center gap-0.5">
              {shortcut.map((part, idx) => (
                <Kbd key={`${idx}-${part}`}>{part}</Kbd>
              ))}
            </span>
          ) : null}
        </button>
      </div>
    );
  }

  const shownError = localError ?? error;

  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4", positionClass, className)}>
      <section
        role="region"
        aria-label={t("frontends.chat.title")}
        data-chat-dock=""
        className="pointer-events-auto flex max-h-[min(460px,56vh)] w-[min(520px,calc(100%-2rem))] flex-col overflow-hidden rounded-dialog border border-line bg-panel text-fg shadow-popover motion-safe:animate-[paprika-panel-in_var(--motion-base)_var(--motion-ease-out)]"
      >
        {/* Header */}
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface ps-3.5 pe-2.5">
          <MessageSquare aria-hidden="true" className="size-4 shrink-0 text-fg" />
          <h2 className="text-sm font-bold text-fg">{t("frontends.chat.title")}</h2>
          {readOnly ? (
            <span className="inline-flex h-5.5 items-center rounded-full border border-line bg-panel px-2 text-xs font-semibold text-muted">
              {t("frontends.chat.roleViewer")}
            </span>
          ) : connectedAgents > 0 ? (
            <span className="inline-flex h-5.5 items-center gap-1.5 rounded-full bg-green-soft px-2 text-xs font-semibold text-green-soft-ink">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-green" />
              {t("frontends.chat.agentsConnected", { count: connectedAgents })}
            </span>
          ) : (
            <span className="inline-flex h-5.5 items-center rounded-full border border-line bg-panel px-2 text-xs font-semibold text-muted">
              {t("frontends.chat.noAgentsConnected")}
            </span>
          )}
          <div className="ms-auto flex items-center gap-1.5">
            {shortcut && shortcut.length > 0 ? (
              <span aria-hidden="true" className="inline-flex items-center gap-0.5">
                {shortcut.map((part, idx) => (
                  <Kbd key={`${idx}-${part}`}>{part}</Kbd>
                ))}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={t("frontends.chat.collapseLabel")}
              onClick={() => onOpenChange(false)}
              className={cn(
                "inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors duration-(--motion-fast) ease-(--motion-ease-out) hover:bg-hover hover:text-fg motion-reduce:transition-none",
                focusRing,
              )}
            >
              <ChevronDown aria-hidden="true" className="size-4" />
            </button>
          </div>
        </header>

        {/* Scrollable message stream or empty state */}
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto bg-panel">
          {hasMore && onLoadMore ? (
            <div className="border-b border-line px-3.5 py-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void onLoadMore()}
                className={cn(
                  "cursor-pointer text-xs font-semibold text-select-ink hover:underline disabled:cursor-not-allowed disabled:opacity-60",
                  focusRing,
                )}
              >
                {loadingMore ? t("frontends.chat.loadingEarlier") : t("frontends.chat.loadEarlier")}
              </button>
            </div>
          ) : null}

          {messages.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 px-6 py-7 text-center">
              <p className="text-base font-semibold text-fg">{t("frontends.chat.emptyTitle")}</p>
              <p className="max-w-md text-xs leading-relaxed text-muted">{t("frontends.chat.emptyBody")}</p>
              {connectedAgents === 0 && onConnectAgent ? (
                <Button variant="primary" size="sm" onClick={onConnectAgent} className="mt-1">
                  {t("frontends.chat.connectAgent")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div role="log" aria-live="polite" aria-relevant="additions">
              {messages.map((msg) => (
                <ChatMessageRow key={msg.id} message={msg} now={currentNow} links={links} onSelectNode={onSelectNode} />
              ))}
            </div>
          )}
        </div>

        {/* Ephemeral live typing / answering strip */}
        {activity.length > 0 ? (
          <div
            role="status"
            aria-live="polite"
            data-chat-activity=""
            className="flex shrink-0 items-center gap-2 border-t border-line bg-yellow-soft px-3.5 py-1.5 text-xs font-semibold text-yellow-soft-ink"
          >
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-yellow motion-safe:animate-pulse" />
            <span className="truncate">
              {activity
                .map((item) =>
                  item.kind === "typing"
                    ? t("frontends.chat.typing", { name: item.name })
                    : item.tool
                      ? t("frontends.chat.answeringWithTool", { name: item.name, tool: item.tool })
                      : t("frontends.chat.answering", { name: item.name }),
                )
                .join(" · ")}
            </span>
          </div>
        ) : null}

        {/* Composer or read-only viewer strip */}
        {readOnly ? (
          <div data-chat-readonly="" className="shrink-0 border-t border-line bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-muted">
            {t("frontends.chat.viewerNotice")}
          </div>
        ) : (
          <div className="flex shrink-0 flex-col gap-2 border-t border-line bg-surface p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-muted">{t("frontends.chat.toLabel")}</span>
              <Select
                aria-label={t("frontends.chat.toLabel")}
                options={[]}
                groups={selectGroups}
                value={toSelect(to)}
                onValueChange={(next) => setTo(fromSelect(next))}
                className="w-44"
                fieldClassName="h-7 w-44 text-xs"
              />
              <button
                type="button"
                data-chat-cite=""
                disabled={selectedNodes.length === 0}
                title={selectedNodes.length === 0 ? t("frontends.chat.citeSelectionDisabled") : t("frontends.chat.citeSelection")}
                onClick={handleCiteSelection}
                className={cn(
                  "ms-auto inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 text-xs font-semibold text-fg transition-colors duration-(--motion-fast) ease-(--motion-ease-out) hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
                  focusRing,
                )}
              >
                <Crosshair aria-hidden="true" className="size-3.5 shrink-0 text-select-ink" />
                <span>{t("frontends.chat.citeSelection")}</span>
              </button>
            </div>

            {cited.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {cited.map((node) => (
                  <span
                    key={node.id}
                    data-chat-cited={node.id}
                    className="inline-flex h-6 items-center gap-1 rounded-full border border-select bg-select-soft ps-2 pe-1 text-xs font-semibold text-fg"
                  >
                    <span className="max-w-36 truncate">{node.name || node.id}</span>
                    <button
                      type="button"
                      aria-label={t("frontends.chat.removeCitation", { name: node.name || node.id })}
                      onClick={() => handleRemoveCitation(node.id)}
                      className={cn("inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-muted hover:text-fg", focusRing)}
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <div className="flex items-end gap-2 rounded-popup border border-line bg-panel ps-3 pe-2 py-2 focus-within:border-select">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <textarea
                  ref={inputRef}
                  rows={1}
                  aria-label={t("frontends.chat.inputLabel")}
                  value={draft}
                  maxLength={MAX_CHAT_TEXT}
                  disabled={sending}
                  placeholder={to === "people" || to.startsWith("person:") ? t("frontends.chat.placeholderPeople") : t("frontends.chat.placeholder")}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={handleKeyDown}
                  className="max-h-24 min-h-6 w-full resize-none bg-transparent text-sm leading-snug text-fg outline-none placeholder:text-muted"
                />
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                  <span>{t("frontends.chat.hint")}</span>
                  <span data-chat-counter="">{t("frontends.chat.counter", { count: draft.length, max: MAX_CHAT_TEXT })}</span>
                </div>
              </div>
              <button
                type="button"
                data-chat-send=""
                disabled={!canSend}
                aria-label={sending ? t("frontends.chat.sending") : t("frontends.chat.send")}
                onClick={() => void submit()}
                className={cn(
                  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-action text-on-action transition-colors duration-(--motion-fast) ease-(--motion-ease-out) hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none",
                  focusRing,
                )}
              >
                <ArrowUp aria-hidden="true" className="size-4" />
              </button>
            </div>

            {shownError ? (
              <p role="alert" className="text-xs font-medium text-red-ink">
                {shownError}
              </p>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
