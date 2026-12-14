export type ChatAgentTone = 1 | 2 | 3 | 4;

export type ChatNodeCitation = {
  id: string;
  name: string;
  pageId?: string;
  missing?: boolean;
};

export type ChatMessageEntry = {
  id: string;
  seq: number;
  author: string;
  authorLabel: string;
  initials: string;
  isAgent: boolean;
  tone?: ChatAgentTone;
  to: string;
  toLabel: string;
  text: string;
  nodes: readonly ChatNodeCitation[];
  createdAt: number;
};

export type ChatRecipientOption = {
  value: string;
  label: string;
};

export type ChatRecipientGroup = {
  label: string;
  options: readonly ChatRecipientOption[];
};

export type ChatActivityNotice = {
  kind: "answering" | "typing";
  name: string;
  tool?: string;
};

export type ChatLinks = {
  describe: (href: string) => string | null;
  open: (href: string) => void;
};

export type ChatSendInput = {
  text: string;
  to: string;
  nodeIds: readonly string[];
};

export type ChatDockProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messages: readonly ChatMessageEntry[];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void | Promise<void>;
  unreadCount?: number;
  connectedAgents: number;
  recipients: readonly ChatRecipientGroup[];
  defaultTo?: string;
  selectedNodes?: readonly ChatNodeCitation[];
  activity?: readonly ChatActivityNotice[];
  readOnly?: boolean;
  sending?: boolean;
  error?: string | null;
  shortcut?: readonly string[];
  /** True when the stage toolbar is docked at the bottom edge so the chat shifts clear of it. */
  toolbarAtBottom?: boolean;
  links?: ChatLinks;
  now?: number;
  onSend: (input: ChatSendInput) => void | Promise<void>;
  onTypingChange?: (typing: boolean) => void;
  onSelectNode?: (node: ChatNodeCitation) => void;
  onConnectAgent?: () => void;
  className?: string;
};

export const MAX_CHAT_TEXT = 4000;
export const MAX_CHAT_CITATIONS = 12;
