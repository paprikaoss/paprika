export type PageEntry = {
  id: string;
  name: string;
  agents?: number;
  hasContent?: boolean;
  /** The page is open and its content is on its way from the server (ADR 0008). */
  loading?: boolean;
};

export type PageDropPosition = "before" | "after";

export type PageMove = {
  id: string;
  targetId: string;
  position: PageDropPosition;
};

export type PagesPanelProps = {
  pages: readonly PageEntry[];
  activePageId?: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** Reorders a page relative to another page. Absent when reordering is disabled (e.g. while filtering). */
  onReorder?: (move: PageMove) => void;
  onCopyLink?: (id: string) => void;
  /** "Move to a new library" (ADR 0007), opened on the page the menu was for. Absent in a library. */
  onMoveToLibrary?: (id: string) => void;
  /** The Design system entry (ADR 0019): pinned above the pages; it cannot be renamed, deleted or moved. Absent when the workspace has none. */
  designSystem?: { active: boolean; onOpen: () => void };
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  storageKey?: string;
  listMaxHeight?: number;
  fill?: boolean;
  headingId?: string;
  /** Optional count badge shown next to the section title (e.g. "2 / 14" while filtering). */
  badge?: string;
  /** Custom empty-state message when `pages` is empty (e.g. while filtering). */
  emptyLabel?: string;
  className?: string;
};
