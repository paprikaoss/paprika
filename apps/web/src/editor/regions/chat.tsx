import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatDock, type ChatActivityNotice, type ChatNodeCitation, type ChatRecipientGroup, type ChatSendInput } from "@/components/frontends/chat";
import { agentLabel, pageOfNode, presenceActors } from "@/adapters/agents";
import { chatActors, toChatActivity, toChatEntries } from "@/adapters/chat";
import { pinPeople } from "@/adapters/pins";
import { headerTeam, toTeamStatus } from "@/adapters/team";
import { useLive, useLiveActions, useLiveClient, useLiveEvent, type LiveState } from "@/data/live";
import { useChat, useChatActions, useChatLiveSync, type ServerChatMessage } from "@/data/queries/chat";
import { useSingleKeyShortcuts } from "@/lib/single-key-shortcuts";
import { useAgentTones, useAssignTones } from "../collab";
import { useEditor, useEditorActions } from "../editor-store";
import { usePinLinks } from "../use-node-link";

const NO_MESSAGES: readonly ServerChatMessage[] = [];
const TYPING_TTL_MS = 4000;

/** Scalar summary of the first active non-waiting agent once chat has activity, so unrelated canvas presence never re-renders the collapsed pill. */
const answeringSignature = (s: LiveState): string => {
  if (s.chatRev === 0) return "";
  for (const a of s.agents) {
    if (!a.actor.startsWith("agent:")) continue;
    if (a.tool === "wait_for_chat" || a.tool === "wait_for_pins") continue;
    return `${a.actor}|${a.tool}`;
  }
  return "";
};

const EMPTY_RECIPIENTS: readonly ChatRecipientGroup[] = [];

const ChatExpanded = memo(function ChatExpanded({
  docId,
  shortcut,
  toolbarAtBottom,
  typingActors,
  onClose,
}: {
  docId: string;
  shortcut?: readonly string[];
  toolbarAtBottom: boolean;
  typingActors: readonly string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const query = useChat(docId);
  const actions = useChatActions(docId);
  const liveActions = useLiveActions();
  const liveClient = useLiveClient();
  const { select, setPage, focus, openDialog } = useEditorActions();
  const links = usePinLinks();

  const messages = query.data?.messages ?? NO_MESSAGES;
  const hasMore = query.data?.hasMore ?? false;
  const [loadingMore, setLoadingMore] = useState(false);

  const agents = useLive((s) => s.agents);
  const team = useLive((s) => s.team);
  const selection = useEditor((s) => s.selection);
  const tones = useAgentTones();
  useAssignTones(useMemo(() => chatActors(messages), [messages]));

  const people = useMemo(() => pinPeople(team), [team]);
  const readOnly = useMemo(() => headerTeam(toTeamStatus(team, { docId }))?.access === "viewer", [team, docId]);

  const labels = useMemo(
    () => ({
      you: t("frontends.chat.you"),
      anyAgent: t("frontends.chat.toAnyAgent"),
      people: t("frontends.chat.toPeople"),
      note: t("frontends.chat.toNote"),
    }),
    [t],
  );

  const entries = useMemo(() => toChatEntries(messages, tones, people, labels), [messages, tones, people, labels]);

  const recipients = useMemo<ChatRecipientGroup[]>(() => {
    const actors = new Set(presenceActors(agents).filter((a) => a.startsWith("agent:")));
    for (const msg of messages) {
      if (msg.author.startsWith("agent:")) actors.add(msg.author);
      if (msg.to.startsWith("agent:")) actors.add(msg.to);
    }
    const members = people.members.filter((m) => m.id !== people.self);
    return [
      {
        label: t("frontends.chat.groupAgents"),
        options: [{ value: "", label: t("frontends.chat.toAnyAgent") }, ...[...actors].map((a) => ({ value: a, label: agentLabel(a) }))],
      },
      {
        label: t("frontends.chat.groupPeople"),
        options: [
          { value: "people", label: people.team ? t("frontends.chat.toPeople") : t("frontends.chat.toNote") },
          ...members.map((m) => ({ value: `person:${m.id}`, label: m.name })),
        ],
      },
    ];
  }, [agents, messages, people, t]);

  const selectedNodes = useMemo<ChatNodeCitation[]>(() => {
    const doc = liveClient.store.state.doc;
    if (!doc || selection.length === 0) return [];
    const out: ChatNodeCitation[] = [];
    for (const id of selection) {
      const node = doc.nodes[id];
      if (!node) continue;
      out.push({ id, name: node.name || id, pageId: pageOfNode(doc, id) ?? undefined });
    }
    return out;
  }, [selection, liveClient]);

  const activity = useMemo<ChatActivityNotice[]>(
    () => toChatActivity(agents, typingActors, Date.now(), people, t("frontends.chat.you")),
    [agents, typingActors, people, t],
  );

  const connectedAgents = useMemo(
    () => new Set(agents.map((a) => a.actor).filter((a) => a.startsWith("agent:"))).size,
    [agents],
  );

  const onSend = useCallback(
    async (input: ChatSendInput) => {
      await actions.post({ workspaceId: docId, text: input.text, to: input.to, nodeIds: input.nodeIds });
    },
    [actions, docId],
  );

  const onLoadMore = useCallback(async () => {
    const first = messages[0];
    if (!first || loadingMore) return;
    setLoadingMore(true);
    try {
      await actions.loadOlder(first.seq);
    } finally {
      setLoadingMore(false);
    }
  }, [actions, messages, loadingMore]);

  const onSelectNode = useCallback(
    (node: ChatNodeCitation) => {
      const doc = liveClient.store.state.doc;
      const pageId = node.pageId ?? (doc ? pageOfNode(doc, node.id) : null);
      if (pageId) setPage(pageId);
      select([node.id]);
      focus({ nodes: [node.id] });
    },
    [liveClient, setPage, select, focus],
  );

  const onTypingChange = useCallback(
    (typing: boolean) => liveActions.sendChatTyping(typing, docId),
    [liveActions, docId],
  );

  const onConnectAgent = useCallback(() => openDialog("connectAgent"), [openDialog]);

  return (
    <ChatDock
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      messages={entries}
      hasMore={hasMore}
      loadingMore={loadingMore}
      onLoadMore={onLoadMore}
      connectedAgents={connectedAgents}
      recipients={recipients}
      selectedNodes={selectedNodes}
      activity={activity}
      readOnly={readOnly}
      sending={actions.posting}
      shortcut={shortcut}
      toolbarAtBottom={toolbarAtBottom}
      links={links}
      onSend={onSend}
      onTypingChange={onTypingChange}
      onSelectNode={onSelectNode}
      onConnectAgent={onConnectAgent}
    />
  );
});

/**
 * Floating workspace chat channel at the bottom center of the canvas (PAP-A-159, ADR 0025).
 * While collapsed, stays lightweight: zero `/api/chat` fetches and zero subscriptions to `doc.nodes`, `selection`, or `team`.
 */
export const ChatRegion = memo(function ChatRegion() {
  const docId = useLive((s) => s.doc?.id ?? "");
  const open = useEditor((s) => s.dialogs.chat);
  const toolbarAtBottom = useEditor((s) => s.toolbarDock === "bottom");
  const { openDialog, closeDialog } = useEditorActions();
  const [keys] = useSingleKeyShortcuts();
  const format = useFormatForDisplay();
  const shortcut = useMemo(() => (keys ? format("Shift+C", { parts: true }) : undefined), [format, keys]);
  const [unread, setUnread] = useState(0);
  const [typingActors, setTypingActors] = useState<string[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useChatLiveSync(docId);

  // Reset unread count when opened or workspace changes.
  useEffect(() => {
    if (open) setUnread(0);
  }, [open, docId]);

  useEffect(() => {
    setUnread(0);
    setTypingActors([]);
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
  }, [docId]);

  useEffect(
    () => () => {
      for (const timer of timersRef.current.values()) clearTimeout(timer);
      timersRef.current.clear();
    },
    [],
  );

  useLiveEvent((event) => {
    if (event.type === "chat") {
      if ((event.workspaceId === "" || event.workspaceId === docId) && !open) {
        setUnread((n) => n + 1);
      }
      return;
    }
    if (event.type === "chat_activity" && (event.workspaceId === "" || event.workspaceId === docId)) {
      const existing = timersRef.current.get(event.actor);
      if (existing) clearTimeout(existing);
      if (event.state === "typing") {
        setTypingActors((prev) => (prev.includes(event.actor) ? prev : [...prev, event.actor]));
        const timer = setTimeout(() => {
          timersRef.current.delete(event.actor);
          setTypingActors((prev) => prev.filter((a) => a !== event.actor));
        }, TYPING_TTL_MS);
        timersRef.current.set(event.actor, timer);
      } else {
        timersRef.current.delete(event.actor);
        setTypingActors((prev) => prev.filter((a) => a !== event.actor));
      }
    }
  });

  const answering = useLive(answeringSignature);
  const collapsedActivity = useMemo<ChatActivityNotice[]>(() => {
    const out: ChatActivityNotice[] = [];
    if (answering) {
      const [actor, tool] = answering.split("|");
      if (actor) out.push({ kind: "answering", name: agentLabel(actor), ...(tool ? { tool } : {}) });
    }
    for (const actor of typingActors) out.push({ kind: "typing", name: actor });
    return out;
  }, [answering, typingActors]);

  const onOpen = useCallback(() => openDialog("chat"), [openDialog]);
  const onClose = useCallback(() => closeDialog("chat"), [closeDialog]);
  const noopSend = useCallback(() => undefined, []);

  if (!docId) return null;

  if (open) {
    return (
      <ChatExpanded
        docId={docId}
        shortcut={shortcut}
        toolbarAtBottom={toolbarAtBottom}
        typingActors={typingActors}
        onClose={onClose}
      />
    );
  }

  return (
    <ChatDock
      open={false}
      onOpenChange={(next) => {
        if (next) onOpen();
      }}
      messages={[]}
      unreadCount={unread}
      connectedAgents={0}
      recipients={EMPTY_RECIPIENTS}
      activity={collapsedActivity}
      shortcut={shortcut}
      toolbarAtBottom={toolbarAtBottom}
      onSend={noopSend}
    />
  );
});
