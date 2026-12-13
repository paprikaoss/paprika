import type { AgentColor } from "@/components/ui/agent-tone";
import type { PinStatus } from "@/components/ui/pin";

export type { PinStatus };

export type PinFilter = "open" | "resolved" | "all";

export type PinAudience = "mine" | "agents" | "all";

export type PinRecipient =
  | { kind: "any-agent" }
  | { kind: "agent"; name: string; tone?: AgentColor }
  | { kind: "everyone"; team: boolean }
  | { kind: "person"; name: string; you?: boolean; tone?: AgentColor };

export type PinTarget = { kind: "node"; name: string } | { kind: "area"; width: number; height: number } | { kind: "missing" };

export type PinAuthor = { name: string; you?: boolean; tone?: AgentColor };

export type PinReplyEntry = {
  id: string;
  author: PinAuthor;
  text: string;
  createdAt: number;
};

export type PinEntry = {
  id: string;
  number: number;
  status: PinStatus;
  text: string;
  author: PinAuthor;
  createdAt: number;
  target: PinTarget;
  claimedBy?: { name: string; tone: AgentColor };
  replies: readonly PinReplyEntry[];
  references?: readonly PinReference[];
  to: PinRecipient;
  forMe: boolean;
};

export type PinClock = { now?: number; clock?: () => number };

export type PinsPanelProps = PinClock & {
  pins: readonly PinEntry[];
  filter?: PinFilter;
  defaultFilter?: PinFilter;
  onFilterChange?: (filter: PinFilter) => void;
  audience?: PinAudience;
  defaultAudience?: PinAudience;
  onAudienceChange?: (audience: PinAudience) => void;
  selectedId?: string | null;
  onSelectPin: (id: string) => void;
  onClose?: () => void;
  shortcut?: readonly string[];
  className?: string;
};

export type PinLinks = { describe: (href: string) => string | null; open: (href: string) => void };

export type PinCardProps = PinClock & {
  pin: PinEntry;
  links?: PinLinks;
  onReply: (text: string) => Promise<unknown>;
  onSetStatus: (status: "open" | "resolved") => Promise<unknown>;
  onDelete: () => Promise<unknown>;
  recipients?: readonly PinRecipientGroup[];
  recipientValue?: string;
  onSetRecipient?: (value: string) => Promise<unknown>;
  onShow?: () => void;
  onClose?: () => void;
  maxLength?: number;
  className?: string;
};

export type PinRecipientOption = { value: string; label: string };

export type PinRecipientGroup = { label: string; options: readonly PinRecipientOption[] };

export type PinReference = {
  id: string;
  kind: "image" | "link";
  name: string;
  detail?: string;
  url?: string;
  thumbnailSrc?: string;
};

export type NewPinInput = { text: string; recipient: string; attachRegion: boolean };

export type NewPinFormProps = {
  number: number;
  target: PinTarget;
  recipients?: readonly PinRecipientGroup[];
  defaultRecipient?: string;
  references?: readonly PinReference[];
  maxReferences?: number;
  onSubmit: (input: NewPinInput) => Promise<unknown>;
  onCancel: () => void;
  onAttachReference?: () => void;
  onAttachImage?: (file: File) => Promise<unknown>;
  onAddLink?: (input: { url: string; label?: string }) => void;
  onRemoveReference?: (id: string) => void;
  referenceError?: string | null;
  /** Labels of the submit shortcut shown as hints (for example `["Ctrl", "Enter"]` or `["⌘", "Enter"]`); the owner formats them for the platform. Hidden when absent. */
  submitShortcut?: readonly string[];
  maxLength?: number;
  defaultAttachRegion?: boolean;
  /** Hides the "attach a crop of the area" checkbox, for an owner that cannot attach one (default: shown). */
  showAttachRegion?: boolean;
  /** Hides the "click the canvas to change" hint, for an owner without a canvas to click (default: shown). */
  showChangeHint?: boolean;
  className?: string;
};
